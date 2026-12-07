import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { TripStatus } from '@prisma/client';
import { Queue } from 'bullmq';
import { instanceToPlain } from 'class-transformer';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { RedisService, VehicleLiveTelemetrySnapshot } from '../../core/redis/redis.service.js';
import { BatchTelemetryDto } from './dto/batch-telemetry.dto.js';
import { GetTelemetryLogsQueryDto } from './dto/get-telemetry-logs-query.dto.js';
import { ObdPayloadDto } from './dto/obd-payload.dto.js';
import { StartTripDto } from './dto/start-trip.dto.js';
import {
  BatchIngestResponseDto,
  TripSessionResponseDto,
  VehicleLiveStatusResponseDto,
} from './dto/telemetry-response.dto.js';
import { TelemetryEntity } from './entities/telemetry.entity.js';
import { TelemetryGateway } from './gateways/telemetry.gateway.js';
import { TELEMETRY_JOBS, TELEMETRY_QUEUE } from './telemetry.constants.js';

@Injectable()
export class TelemetryService {
  private readonly logger = new Logger(TelemetryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    @InjectQueue(TELEMETRY_QUEUE) private readonly telemetryQueue: Queue,
    private readonly telemetryGateway: TelemetryGateway,
  ) {}

  /**
   * Starts a new ONGOING trip session and marks any previous ONGOING trip for the vehicle as INTERRUPTED.
   */
  async startTrip(dto: StartTripDto): Promise<TripSessionResponseDto> {
    const vehicle = await this.prisma.vehicle.findUnique({
      where: { id: dto.vehicleId },
      select: { id: true },
    });
    if (!vehicle) {
      throw new NotFoundException(`Vehicle with ID ${dto.vehicleId} not found`);
    }

    const trip = await this.prisma.$transaction(async (tx) => {
      await tx.tripSession.updateMany({
        where: {
          vehicleId: dto.vehicleId,
          status: TripStatus.ONGOING,
        },
        data: {
          status: TripStatus.INTERRUPTED,
          endTime: new Date(),
        },
      });

      return tx.tripSession.create({
        data: {
          vehicleId: dto.vehicleId,
          status: TripStatus.ONGOING,
        },
      });
    });

    this.logger.log(`Started trip ${trip.id} for vehicle ${dto.vehicleId}`);
    return new TripSessionResponseDto(trip);
  }

  /**
   * Completes a trip session and aggregates speed, RPM, coolant temp, and anomaly statistics.
   */
  async endTrip(tripId: string): Promise<TripSessionResponseDto> {
    const trip = await this.prisma.tripSession.findUnique({
      where: { id: tripId },
    });
    if (!trip) {
      throw new NotFoundException(`Trip with ID ${tripId} not found`);
    }

    if (trip.status === TripStatus.COMPLETED) {
      return new TripSessionResponseDto(trip);
    }

    const [aggregation, anomalyCount] = await Promise.all([
      this.prisma.telemetryLog.aggregate({
        where: { tripId },
        _avg: {
          vehicleSpeedKmh: true,
        },
        _max: {
          vehicleSpeedKmh: true,
          engineRpm: true,
          coolantTempC: true,
        },
      }),
      this.prisma.telemetryLog.count({
        where: {
          tripId,
          isAnomaly: true,
        },
      }),
    ]);

    const updatedTrip = await this.prisma.tripSession.update({
      where: { id: tripId },
      data: {
        status: TripStatus.COMPLETED,
        endTime: new Date(),
        avgSpeedKmh: aggregation._avg.vehicleSpeedKmh ?? null,
        maxSpeedKmh: aggregation._max.vehicleSpeedKmh ?? null,
        maxRpm: aggregation._max.engineRpm ?? null,
        maxCoolantTempC: aggregation._max.coolantTempC ?? null,
        anomalyCount,
      },
    });

    this.logger.log(`Ended trip ${tripId} for vehicle ${trip.vehicleId}`);
    return new TripSessionResponseDto(updatedTrip);
  }

  /**
   * HTTP fallback/batch ingestion: caches the latest snapshot in Redis, broadcasts live via WS, and queues batch persistence.
   */
  async ingestBatch(dto: BatchTelemetryDto): Promise<BatchIngestResponseDto> {
    const fallbackNow = new Date().toISOString();
    const normalizedLogs: ObdPayloadDto[] = dto.logs.map((log) => {
      const plainLog = instanceToPlain(log) as Record<string, any>;
      return {
        ...plainLog,
        recordedAt: (plainLog.recordedAt as string | undefined) ?? fallbackNow,
      } as ObdPayloadDto;
    });

    const latestByVehicle = this.pickLatestLogsByVehicle(normalizedLogs);

    const sideEffects: Promise<unknown>[] = [];
    for (const [vehicleId, latestLog] of latestByVehicle.entries()) {
      const plainLatest = instanceToPlain(latestLog) as Record<string, any>;
      sideEffects.push(this.redisService.setVehicleLiveTelemetry(vehicleId, plainLatest));
      this.telemetryGateway.broadcastLiveTelemetry(vehicleId, {
        ...plainLatest,
        status: 'ONLINE',
        updatedAt: new Date().toISOString(),
      });
    }

    const queuePromise = this.telemetryQueue.add(
      TELEMETRY_JOBS.INGEST_BATCH,
      { logs: normalizedLogs },
      {
        removeOnComplete: true,
        removeOnFail: 100,
      },
    );

    const [, job] = await Promise.all([Promise.all(sideEffects), queuePromise]);

    return {
      accepted: normalizedLogs.length,
      queued: true,
      jobId: job?.id !== undefined ? String(job.id) : undefined,
    };
  }

  /**
   * Returns live telemetry from Redis when ONLINE, or falls back to OFFLINE + last PostgreSQL record.
   */
  async getVehicleLive(
    vehicleId: string,
  ): Promise<VehicleLiveTelemetrySnapshot | VehicleLiveStatusResponseDto> {
    const liveData = await this.redisService.getVehicleLiveTelemetry(vehicleId);
    if (liveData) {
      return liveData;
    }

    const vehicle = await this.prisma.vehicle.findUnique({
      where: { id: vehicleId },
      select: { id: true, lastSeenAt: true },
    });
    if (!vehicle) {
      throw new NotFoundException(`Vehicle with ID ${vehicleId} not found`);
    }

    const lastLog = await this.prisma.telemetryLog.findFirst({
      where: { vehicleId },
      orderBy: { recordedAt: 'desc' },
    });

    return new VehicleLiveStatusResponseDto({
      vehicleId,
      status: 'OFFLINE',
      lastSeenAt: vehicle.lastSeenAt,
      lastTelemetry: lastLog ? new TelemetryEntity(lastLog) : null,
    });
  }

  /**
   * Retrieves historical TelemetryLog entries wrapped in TelemetryEntity.
   */
  async getVehicleLogs(
    vehicleId: string,
    query: GetTelemetryLogsQueryDto,
  ): Promise<TelemetryEntity[]> {
    const vehicle = await this.prisma.vehicle.findUnique({
      where: { id: vehicleId },
      select: { id: true },
    });
    if (!vehicle) {
      throw new NotFoundException(`Vehicle with ID ${vehicleId} not found`);
    }

    const logs = await this.prisma.telemetryLog.findMany({
      where: {
        vehicleId,
        ...(query.tripId ? { tripId: query.tripId } : {}),
      },
      orderBy: { recordedAt: 'desc' },
      take: query.limit ?? 100,
    });

    return logs.map((log) => new TelemetryEntity(log));
  }

  private pickLatestLogsByVehicle(logs: ObdPayloadDto[]): Map<string, ObdPayloadDto> {
    const latestMap = new Map<string, { log: ObdPayloadDto; timestampMs: number }>();

    for (const log of logs) {
      const parsedTime = log.recordedAt ? Date.parse(log.recordedAt) : Date.now();
      const timestampMs = Number.isNaN(parsedTime) ? Date.now() : parsedTime;
      const existing = latestMap.get(log.vehicleId);

      if (!existing || timestampMs >= existing.timestampMs) {
        latestMap.set(log.vehicleId, { log, timestampMs });
      }
    }

    return new Map(Array.from(latestMap.entries(), ([vehicleId, entry]) => [vehicleId, entry.log]));
  }
}
