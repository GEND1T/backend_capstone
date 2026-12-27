import { getQueueToken } from '@nestjs/bullmq';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Role, TripStatus } from '@prisma/client';
import { instanceToPlain } from 'class-transformer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CaslAbilityFactory } from '../../common/casl/casl-ability.factory.js';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { TelemetryEntity } from './entities/telemetry.entity.js';
import { TelemetryGateway } from './gateways/telemetry.gateway.js';
import { TELEMETRY_JOBS, TELEMETRY_QUEUE } from './telemetry.constants.js';
import { TelemetryService } from './telemetry.service.js';

describe('TelemetryService', () => {
  let service: TelemetryService;

  const prismaMock = {
    vehicle: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    tripSession: {
      findUnique: vi.fn(),
      updateMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    telemetryLog: {
      aggregate: vi.fn(),
      count: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
    },
    $transaction: vi.fn(),
  };

  const redisServiceMock = {
    setVehicleLiveTelemetry: vi.fn(),
    getVehicleLiveTelemetry: vi.fn(),
    getOnlineVehicleIds: vi.fn(),
  };

  const queueMock = {
    add: vi.fn(),
  };

  const gatewayMock = {
    broadcastLiveTelemetry: vi.fn(),
  };

  const vehicleId = '550e8400-e29b-41d4-a716-446655440000';
  const tripId = '7b5c1a40-2d1a-4c32-9e77-1234567890ab';
  const driverUser: AuthenticatedUser = {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'driver@auto.local',
    name: 'Driver',
    role: Role.DRIVER,
    isActive: true,
    roles: ['driver'],
    permissions: ['telemetry.view.own', 'telemetry.ingest.own'],
  };
  const foreignUserId = '99999999-9999-4999-8999-999999999999';

  beforeEach(async () => {
    vi.clearAllMocks();

    prismaMock.$transaction.mockImplementation(
      async (callback: (tx: typeof prismaMock) => Promise<unknown>) => callback(prismaMock),
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TelemetryService,
        CaslAbilityFactory,
        { provide: PrismaService, useValue: prismaMock },
        { provide: RedisService, useValue: redisServiceMock },
        { provide: getQueueToken(TELEMETRY_QUEUE), useValue: queueMock },
        { provide: TelemetryGateway, useValue: gatewayMock },
      ],
    }).compile();

    service = module.get<TelemetryService>(TelemetryService);
  });

  describe('startTrip', () => {
    it('should close previous ONGOING trips as INTERRUPTED and create a new ONGOING trip', async () => {
      const createdTrip = {
        id: tripId,
        vehicleId,
        startTime: new Date('2026-12-04T03:00:00.000Z'),
        endTime: null,
        status: TripStatus.ONGOING,
        distanceKm: 0,
        avgSpeedKmh: null,
        maxSpeedKmh: null,
        maxRpm: null,
        maxCoolantTempC: null,
        anomalyCount: 0,
      };

      prismaMock.vehicle.findUnique.mockResolvedValue({ id: vehicleId, userId: driverUser.id });
      prismaMock.tripSession.updateMany.mockResolvedValue({ count: 1 });
      prismaMock.tripSession.create.mockResolvedValue(createdTrip);

      const result = await service.startTrip({ vehicleId }, driverUser);

      expect(prismaMock.vehicle.findUnique).toHaveBeenCalledWith({
        where: { id: vehicleId },
        select: { id: true, userId: true },
      });
      expect(prismaMock.tripSession.updateMany).toHaveBeenCalledWith({
        where: { vehicleId, status: TripStatus.ONGOING },
        data: { status: TripStatus.INTERRUPTED, endTime: expect.any(Date) },
      });
      expect(prismaMock.tripSession.create).toHaveBeenCalledWith({
        data: { vehicleId, status: TripStatus.ONGOING },
      });
      expect(result.id).toBe(tripId);
      expect(result.status).toBe(TripStatus.ONGOING);
    });

    it('should throw NotFoundException when vehicle does not exist', async () => {
      prismaMock.vehicle.findUnique.mockResolvedValue(null);

      await expect(service.startTrip({ vehicleId })).rejects.toThrow(NotFoundException);
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });

    it('should throw ForbiddenException when DRIVER starts trip on foreign vehicle', async () => {
      prismaMock.vehicle.findUnique.mockResolvedValue({ id: vehicleId, userId: foreignUserId });

      await expect(service.startTrip({ vehicleId }, driverUser)).rejects.toThrow(ForbiddenException);
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('endTrip', () => {
    it('should aggregate telemetry metrics and complete the trip', async () => {
      prismaMock.tripSession.findUnique.mockResolvedValue({
        id: tripId,
        vehicleId,
        status: TripStatus.ONGOING,
        startTime: new Date('2026-12-04T03:00:00.000Z'),
        endTime: null,
        distanceKm: 0,
        avgSpeedKmh: null,
        maxSpeedKmh: null,
        maxRpm: null,
        maxCoolantTempC: null,
        anomalyCount: 0,
      });
      prismaMock.telemetryLog.aggregate.mockResolvedValue({
        _avg: { vehicleSpeedKmh: 54.5 },
        _max: {
          vehicleSpeedKmh: 92,
          engineRpm: 3800,
          coolantTempC: 94.2,
        },
      });
      prismaMock.telemetryLog.count.mockResolvedValue(2);
      prismaMock.tripSession.update.mockResolvedValue({
        id: tripId,
        vehicleId,
        status: TripStatus.COMPLETED,
        startTime: new Date('2026-12-04T03:00:00.000Z'),
        endTime: new Date('2026-12-04T03:30:00.000Z'),
        distanceKm: 0,
        avgSpeedKmh: 54.5,
        maxSpeedKmh: 92,
        maxRpm: 3800,
        maxCoolantTempC: 94.2,
        anomalyCount: 2,
      });

      const result = await service.endTrip(tripId);

      expect(prismaMock.telemetryLog.aggregate).toHaveBeenCalledWith({
        where: { tripId },
        _avg: { vehicleSpeedKmh: true },
        _max: {
          vehicleSpeedKmh: true,
          engineRpm: true,
          coolantTempC: true,
        },
      });
      expect(prismaMock.tripSession.update).toHaveBeenCalledWith({
        where: { id: tripId },
        data: {
          status: TripStatus.COMPLETED,
          endTime: expect.any(Date),
          avgSpeedKmh: 54.5,
          maxSpeedKmh: 92,
          maxRpm: 3800,
          maxCoolantTempC: 94.2,
          anomalyCount: 2,
        },
      });
      expect(result.status).toBe(TripStatus.COMPLETED);
      expect(result.avgSpeedKmh).toBe(54.5);
      expect(result.maxRpm).toBe(3800);
    });

    it('should throw NotFoundException when trip does not exist', async () => {
      prismaMock.tripSession.findUnique.mockResolvedValue(null);

      await expect(service.endTrip(tripId)).rejects.toThrow(NotFoundException);
    });
  });

  describe('ingestBatch', () => {
    it('should cache latest item in Redis, broadcast live via WebSocket, and queue batch in BullMQ', async () => {
      const olderLog = {
        vehicleId,
        tripId,
        recordedAt: '2026-12-04T03:00:00.000Z',
        engineRpm: 1500,
        vehicleSpeedKmh: 40,
      };
      const newerLog = {
        vehicleId,
        tripId,
        recordedAt: '2026-12-04T03:00:05.000Z',
        engineRpm: 2600,
        vehicleSpeedKmh: 72,
      };

      redisServiceMock.setVehicleLiveTelemetry.mockResolvedValue(undefined);
      queueMock.add.mockResolvedValue({ id: 'job-42' });

      const result = await service.ingestBatch({ logs: [olderLog, newerLog] });

      expect(redisServiceMock.setVehicleLiveTelemetry).toHaveBeenCalledWith(vehicleId, newerLog);
      expect(gatewayMock.broadcastLiveTelemetry).toHaveBeenCalledWith(
        vehicleId,
        expect.objectContaining({
          vehicleId,
          engineRpm: 2600,
          vehicleSpeedKmh: 72,
          status: 'ONLINE',
        }),
      );
      expect(queueMock.add).toHaveBeenCalledWith(
        TELEMETRY_JOBS.INGEST_BATCH,
        { logs: [olderLog, newerLog] },
        { removeOnComplete: true, removeOnFail: 100 },
      );
      expect(result).toEqual({
        accepted: 2,
        queued: true,
        jobId: 'job-42',
      });
    });
  });

  describe('getVehicleLive', () => {
    it('should return Redis snapshot directly when vehicle is ONLINE', async () => {
      const snapshot = {
        vehicleId,
        status: 'ONLINE' as const,
        engineRpm: 2200,
        updatedAt: '2026-12-04T03:00:00.000Z',
      };
      redisServiceMock.getVehicleLiveTelemetry.mockResolvedValue(snapshot);

      const result = await service.getVehicleLive(vehicleId);

      expect(result).toEqual(snapshot);
      expect(prismaMock.vehicle.findUnique).not.toHaveBeenCalled();
    });

    it('should return OFFLINE status and latest PostgreSQL record when Redis cache is empty', async () => {
      const lastSeenAt = new Date('2026-12-04T02:50:00.000Z');
      const lastLog = {
        id: 101n,
        vehicleId,
        tripId,
        recordedAt: lastSeenAt,
        engineLoadPct: 35,
        coolantTempC: 88,
        engineRpm: 1800,
        vehicleSpeedKmh: 50,
        intakeAirTempC: 36,
        massAirFlowGps: 12.5,
        controlModuleVoltageV: 14.1,
        ambientAirTempC: 30,
        throttlePositionPct: 20,
        isAnomaly: false,
        anomalyScore: null,
      };

      redisServiceMock.getVehicleLiveTelemetry.mockResolvedValue(null);
      prismaMock.vehicle.findUnique.mockResolvedValue({ id: vehicleId, lastSeenAt });
      prismaMock.telemetryLog.findFirst.mockResolvedValue(lastLog);

      const result = await service.getVehicleLive(vehicleId);

      expect(result.status).toBe('OFFLINE');
      expect('lastTelemetry' in result && result.lastTelemetry).toBeInstanceOf(TelemetryEntity);
      const plain = instanceToPlain(result);
      expect(plain.lastTelemetry.id).toBe('101');
    });
  });

  describe('getVehicleLogs', () => {
    it('should return TelemetryEntity list and transform BigInt id to string', async () => {
      prismaMock.vehicle.findUnique.mockResolvedValue({ id: vehicleId });
      prismaMock.telemetryLog.findMany.mockResolvedValue([
        {
          id: 9007199254740993n,
          vehicleId,
          tripId,
          recordedAt: new Date('2026-12-04T03:00:00.000Z'),
          engineLoadPct: 40,
          coolantTempC: 90,
          engineRpm: 2500,
          vehicleSpeedKmh: 60,
          intakeAirTempC: null,
          massAirFlowGps: null,
          controlModuleVoltageV: 14.2,
          ambientAirTempC: null,
          throttlePositionPct: null,
          isAnomaly: false,
          anomalyScore: null,
        },
      ]);

      const logs = await service.getVehicleLogs(vehicleId, { limit: 50, tripId });

      expect(prismaMock.telemetryLog.findMany).toHaveBeenCalledWith({
        where: { vehicleId, tripId },
        orderBy: { recordedAt: 'desc' },
        take: 50,
      });
      expect(logs[0]).toBeInstanceOf(TelemetryEntity);
      const plain = instanceToPlain(logs);
      expect(plain[0].id).toBe('9007199254740993');
    });
  });
});
