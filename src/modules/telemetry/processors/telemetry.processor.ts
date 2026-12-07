import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Job } from 'bullmq';
import { instanceToPlain } from 'class-transformer';
import { PrismaService } from '../../../core/prisma/prisma.service.js';
import {
  DiagnosticsService,
  TelemetryRowEvaluation,
} from '../../diagnostics/diagnostics.service.js';
import { AnomalyAlertEntity } from '../../diagnostics/entities/anomaly-alert.entity.js';
import { ObdPayloadDto } from '../dto/obd-payload.dto.js';
import { TelemetryGateway } from '../gateways/telemetry.gateway.js';
import { TELEMETRY_JOBS, TELEMETRY_QUEUE } from '../telemetry.constants.js';

type TelemetryJobPayload = ObdPayloadDto | { logs: ObdPayloadDto[] } | ObdPayloadDto[];

/**
 * BullMQ worker that evaluates OBD-II telemetry via DiagnosticsService,
 * persists rows into PostgreSQL, and broadcasts new anomaly alerts via WebSocket.
 */
@Processor(TELEMETRY_QUEUE)
export class TelemetryProcessor extends WorkerHost {
  private readonly logger = new Logger(TelemetryProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly diagnosticsService: DiagnosticsService,
    private readonly telemetryGateway: TelemetryGateway,
  ) {
    super();
  }

  async process(job: Job<TelemetryJobPayload>): Promise<{ inserted: number }> {
    const logs = this.extractLogsFromJob(job);
    if (logs.length === 0) {
      return { inserted: 0 };
    }

    try {
      const uniqueVehicleIds = Array.from(new Set(logs.map((item) => item.vehicleId)));
      const existingVehicles = await this.prisma.vehicle.findMany({
        where: { id: { in: uniqueVehicleIds } },
        select: { id: true },
      });
      const validVehicleIds = new Set(existingVehicles.map((v) => v.id));

      const unknownVehicleIds = uniqueVehicleIds.filter((id) => !validVehicleIds.has(id));
      if (unknownVehicleIds.length > 0) {
        this.logger.warn(
          `Skipping telemetry logs for unregistered vehicleId(s): ${unknownVehicleIds.join(', ')}`,
        );
      }

      const validLogs = logs.filter((item) => validVehicleIds.has(item.vehicleId));
      if (validLogs.length === 0) {
        return { inserted: 0 };
      }

      const validTripMap = await this.resolveValidTrips(validLogs);
      const latestSeenByVehicle = new Map<string, Date>();

      const normalizedEntries = validLogs.map((log) => {
        const recordedAt = log.recordedAt ? new Date(log.recordedAt) : new Date();
        const currentLatest = latestSeenByVehicle.get(log.vehicleId);
        if (!currentLatest || recordedAt > currentLatest) {
          latestSeenByVehicle.set(log.vehicleId, recordedAt);
        }

        const resolvedTripId =
          log.tripId && validTripMap.get(log.tripId) === log.vehicleId ? log.tripId : null;
        if (log.tripId && !resolvedTripId) {
          this.logger.warn(
            `Trip ${log.tripId} not found or mismatched for vehicle ${log.vehicleId}; storing log with tripId=null`,
          );
        }

        return { log, recordedAt, resolvedTripId };
      });

      const grouped = new Map<
        string,
        { vehicleId: string; tripId: string | null; indices: number[]; items: ObdPayloadDto[] }
      >();

      normalizedEntries.forEach((entry, index) => {
        const groupKey = `${entry.log.vehicleId}::${entry.resolvedTripId ?? ''}`;
        const existingGroup = grouped.get(groupKey);
        if (existingGroup) {
          existingGroup.indices.push(index);
          existingGroup.items.push(entry.log);
        } else {
          grouped.set(groupKey, {
            vehicleId: entry.log.vehicleId,
            tripId: entry.resolvedTripId,
            indices: [index],
            items: [entry.log],
          });
        }
      });

      const evaluationsByIndex: TelemetryRowEvaluation[] = Array.from(
        { length: normalizedEntries.length },
        () => ({ isAnomaly: false, anomalyScore: null }),
      );
      const createdAlertsToBroadcast: Array<{ vehicleId: string; alert: AnomalyAlertEntity }> = [];

      for (const group of grouped.values()) {
        const { evaluations, createdAlerts } =
          await this.diagnosticsService.evaluateTelemetryBatch(
            group.vehicleId,
            group.tripId,
            group.items,
          );

        group.indices.forEach((originalIdx, pos) => {
          evaluationsByIndex[originalIdx] = evaluations[pos] ?? {
            isAnomaly: false,
            anomalyScore: null,
          };
        });

        for (const alert of createdAlerts) {
          createdAlertsToBroadcast.push({ vehicleId: group.vehicleId, alert });
        }
      }

      const records: Prisma.TelemetryLogCreateManyInput[] = normalizedEntries.map(
        ({ log, recordedAt, resolvedTripId }, index) => {
          const evalRow = evaluationsByIndex[index];
          return {
            vehicleId: log.vehicleId,
            tripId: resolvedTripId,
            recordedAt,
            engineLoadPct: log.engineLoadPct ?? null,
            coolantTempC: log.coolantTempC ?? null,
            engineRpm: log.engineRpm ?? null,
            vehicleSpeedKmh: log.vehicleSpeedKmh ?? null,
            intakeAirTempC: log.intakeAirTempC ?? null,
            massAirFlowGps: log.massAirFlowGps ?? null,
            controlModuleVoltageV: log.controlModuleVoltageV ?? null,
            ambientAirTempC: log.ambientAirTempC ?? null,
            throttlePositionPct: log.throttlePositionPct ?? null,
            isAnomaly: evalRow.isAnomaly,
            anomalyScore: evalRow.anomalyScore,
          };
        },
      );

      const result = await this.prisma.telemetryLog.createMany({
        data: records,
      });

      await Promise.all(
        Array.from(latestSeenByVehicle.entries()).map(([vehicleId, lastSeenAt]) =>
          this.prisma.vehicle.update({
            where: { id: vehicleId },
            data: { lastSeenAt },
          }),
        ),
      );

      for (const { vehicleId, alert } of createdAlertsToBroadcast) {
        this.telemetryGateway.emitAnomalyAlert(vehicleId, instanceToPlain(alert));
      }

      return { inserted: result.count };
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === 'P2003' || error.code === 'P2025')
      ) {
        this.logger.error(
          `Relation error while persisting job ${job.id} (${error.code}): ${error.message}`,
        );
        return { inserted: 0 };
      }

      this.logger.error(
        `Unexpected error processing job ${job.id} (${job.name}): ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  private extractLogsFromJob(job: Job<TelemetryJobPayload>): ObdPayloadDto[] {
    if (job.name === TELEMETRY_JOBS.INGEST_SINGLE) {
      if (!job.data || Array.isArray(job.data) || 'logs' in job.data) {
        this.logger.warn(`Invalid payload shape for ${TELEMETRY_JOBS.INGEST_SINGLE} job ${job.id}`);
        return [];
      }
      return [job.data];
    }

    if (job.name === TELEMETRY_JOBS.INGEST_BATCH) {
      if (Array.isArray(job.data)) {
        return job.data;
      }
      if (job.data && 'logs' in job.data && Array.isArray(job.data.logs)) {
        return job.data.logs;
      }
      this.logger.warn(`Invalid payload shape for ${TELEMETRY_JOBS.INGEST_BATCH} job ${job.id}`);
      return [];
    }

    this.logger.warn(`Unhandled job name "${job.name}" in ${TELEMETRY_QUEUE}`);
    return [];
  }

  private async resolveValidTrips(logs: ObdPayloadDto[]): Promise<Map<string, string>> {
    const tripIds = Array.from(
      new Set(logs.map((item) => item.tripId).filter((id): id is string => Boolean(id))),
    );
    if (tripIds.length === 0) {
      return new Map();
    }

    const trips = await this.prisma.tripSession.findMany({
      where: { id: { in: tripIds } },
      select: { id: true, vehicleId: true },
    });

    return new Map(trips.map((trip) => [trip.id, trip.vehicleId]));
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): void {
    this.logger.error(
      `Telemetry job ${job?.id ?? 'unknown'} (${job?.name ?? 'unknown'}) failed: ${error.message}`,
    );
  }
}
