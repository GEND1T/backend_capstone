import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { TripStatus } from '@prisma/client';
import { Queue } from 'bullmq';
import { instanceToPlain } from 'class-transformer';
import {
  assertCan,
  CaslAbilityFactory,
  findVehicleAndAssertAbility,
  hasUnscopedAccess,
  subject,
} from '../../common/casl/casl-ability.factory.js';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface.js';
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
    private readonly caslAbilityFactory: CaslAbilityFactory,
  ) {}

  /**
   * Starts a new ONGOING trip session and marks any previous ONGOING trip for the vehicle as INTERRUPTED.
   */
  async startTrip(
    dto: StartTripDto,
    currentUser?: AuthenticatedUser,
  ): Promise<TripSessionResponseDto> {
    await findVehicleAndAssertAbility(
      this.prisma,
      this.caslAbilityFactory,
      dto.vehicleId,
      'ingest',
      'TelemetrySession',
      currentUser,
    );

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
  async endTrip(
    tripId: string,
    currentUser?: AuthenticatedUser,
  ): Promise<TripSessionResponseDto> {
    const trip = await this.prisma.tripSession.findUnique({
      where: { id: tripId },
      include: {
        vehicle: {
          select: { userId: true },
        },
      },
    });
    if (!trip) {
      throw new NotFoundException(`Trip with ID ${tripId} not found`);
    }

    if (currentUser && trip.vehicle) {
      const ability = this.caslAbilityFactory.createForUser(currentUser);
      assertCan(
        ability,
        'ingest',
        subject('TelemetrySession', { userId: trip.vehicle.userId }),
        'Anda tidak memiliki izin untuk mengakses kendaraan milik pengguna lain',
      );
    }

    const { vehicle: _vehicle, ...tripData } = trip;
    if (trip.status === TripStatus.COMPLETED) {
      return new TripSessionResponseDto(tripData);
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
  async ingestBatch(
    dto: BatchTelemetryDto,
    currentUser?: AuthenticatedUser,
  ): Promise<BatchIngestResponseDto> {
    if (currentUser) {
      const ability = this.caslAbilityFactory.createForUser(currentUser);
      if (!hasUnscopedAccess(ability, 'ingest', 'TelemetrySession')) {
        await this.assertBatchVehicleOwnership(dto.logs, ability);
      }
    }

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
    currentUser?: AuthenticatedUser,
  ): Promise<VehicleLiveTelemetrySnapshot | VehicleLiveStatusResponseDto> {
    let ownedVehicleRecord: { id: string; userId: string; lastSeenAt: Date | null } | null = null;
    if (currentUser) {
      const ability = this.caslAbilityFactory.createForUser(currentUser);
      if (!hasUnscopedAccess(ability, 'view', 'TelemetrySession')) {
        ownedVehicleRecord = await this.prisma.vehicle.findUnique({
          where: { id: vehicleId },
          select: { id: true, userId: true, lastSeenAt: true },
        });
        if (!ownedVehicleRecord) {
          throw new NotFoundException(`Vehicle with ID ${vehicleId} not found`);
        }
        assertCan(
          ability,
          'view',
          subject('TelemetrySession', { userId: ownedVehicleRecord.userId }),
          'Anda tidak memiliki izin untuk mengakses kendaraan milik pengguna lain',
        );
      }
    }

    const liveData = await this.redisService.getVehicleLiveTelemetry(vehicleId);
    if (liveData) {
      return liveData;
    }

    const vehicle =
      ownedVehicleRecord ??
      (await this.prisma.vehicle.findUnique({
        where: { id: vehicleId },
        select: { id: true, lastSeenAt: true },
      }));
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
    currentUser?: AuthenticatedUser,
  ): Promise<TelemetryEntity[]> {
    await findVehicleAndAssertAbility(
      this.prisma,
      this.caslAbilityFactory,
      vehicleId,
      'view',
      'TelemetrySession',
      currentUser,
    );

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

  private async assertBatchVehicleOwnership(
    logs: ObdPayloadDto[],
    ability: ReturnType<CaslAbilityFactory['createForUser']>,
  ): Promise<void> {
    const uniqueVehicleIds = Array.from(new Set(logs.map((log) => log.vehicleId)));
    if (uniqueVehicleIds.length === 0) {
      return;
    }

    const vehicles = await this.prisma.vehicle.findMany({
      where: { id: { in: uniqueVehicleIds } },
      select: { id: true, userId: true },
    });
    const vehicleOwnerMap = new Map(vehicles.map((vehicle) => [vehicle.id, vehicle.userId]));

    for (const vehicleId of uniqueVehicleIds) {
      const ownerUserId = vehicleOwnerMap.get(vehicleId);
      if (!ownerUserId) {
        throw new NotFoundException(`Vehicle with ID ${vehicleId} not found`);
      }
      assertCan(
        ability,
        'ingest',
        subject('TelemetrySession', { userId: ownerUserId }),
        'Anda tidak memiliki izin untuk mengakses kendaraan milik pengguna lain',
      );
    }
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
