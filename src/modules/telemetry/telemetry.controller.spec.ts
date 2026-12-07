import { getQueueToken } from '@nestjs/bullmq';
import { ClassSerializerInterceptor, INestApplication, ValidationPipe } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test, TestingModule } from '@nestjs/testing';
import { TripStatus } from '@prisma/client';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { TelemetryGateway } from './gateways/telemetry.gateway.js';
import { TELEMETRY_QUEUE } from './telemetry.constants.js';
import { TelemetryController } from './telemetry.controller.js';
import { TelemetryService } from './telemetry.service.js';

describe('TelemetryController (HTTP Pipeline)', () => {
  let app: INestApplication<App>;

  const vehicleId = '550e8400-e29b-41d4-a716-446655440000';
  const tripId = '7b5c1a40-2d1a-4c32-9e77-1234567890ab';

  const prismaMock = {
    vehicle: {
      findUnique: vi.fn(),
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

  beforeEach(async () => {
    vi.clearAllMocks();
    prismaMock.$transaction.mockImplementation(
      async (callback: (tx: typeof prismaMock) => Promise<unknown>) => callback(prismaMock),
    );

    const moduleFixture: TestingModule = await Test.createTestingModule({
      controllers: [TelemetryController],
      providers: [
        TelemetryService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: RedisService, useValue: redisServiceMock },
        { provide: getQueueToken(TELEMETRY_QUEUE), useValue: queueMock },
        { provide: TelemetryGateway, useValue: gatewayMock },
      ],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    app.useGlobalInterceptors(new ClassSerializerInterceptor(app.get(Reflector)));
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('POST /api/v1/telemetry/trips/start validates UUID and creates ONGOING trip', async () => {
    prismaMock.vehicle.findUnique.mockResolvedValue({ id: vehicleId });
    prismaMock.tripSession.updateMany.mockResolvedValue({ count: 0 });
    prismaMock.tripSession.create.mockResolvedValue({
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
    });

    await request(app.getHttpServer())
      .post('/api/v1/telemetry/trips/start')
      .send({ vehicleId: 'invalid-uuid' })
      .expect(400);

    const res = await request(app.getHttpServer())
      .post('/api/v1/telemetry/trips/start')
      .send({ vehicleId })
      .expect(201);

    expect(res.body.id).toBe(tripId);
    expect(res.body.status).toBe(TripStatus.ONGOING);
  });

  it('POST /api/v1/telemetry/ingest validates nested DTO bounds and queues batch', async () => {
    redisServiceMock.setVehicleLiveTelemetry.mockResolvedValue(undefined);
    queueMock.add.mockResolvedValue({ id: 'batch-1' });

    await request(app.getHttpServer())
      .post('/api/v1/telemetry/ingest')
      .send({ logs: [{ vehicleId, engineRpm: 25000 }] })
      .expect(400);

    const res = await request(app.getHttpServer())
      .post('/api/v1/telemetry/ingest')
      .send({
        logs: [
          {
            vehicleId,
            tripId,
            engineRpm: 2100,
            vehicleSpeedKmh: 60,
          },
        ],
      })
      .expect(200);

    expect(res.body).toEqual({
      accepted: 1,
      queued: true,
      jobId: 'batch-1',
    });
  });

  it('GET /api/v1/telemetry/vehicles/:vehicleId/logs serializes BigInt id to string', async () => {
    prismaMock.vehicle.findUnique.mockResolvedValue({ id: vehicleId });
    prismaMock.telemetryLog.findMany.mockResolvedValue([
      {
        id: 1234567890123456789n,
        vehicleId,
        tripId,
        recordedAt: new Date('2026-12-04T03:00:00.000Z'),
        engineLoadPct: 45,
        coolantTempC: 91,
        engineRpm: 2400,
        vehicleSpeedKmh: 70,
        intakeAirTempC: null,
        massAirFlowGps: null,
        controlModuleVoltageV: 14.1,
        ambientAirTempC: null,
        throttlePositionPct: null,
        isAnomaly: false,
        anomalyScore: null,
      },
    ]);

    const res = await request(app.getHttpServer())
      .get(`/api/v1/telemetry/vehicles/${vehicleId}/logs?limit=10&tripId=${tripId}`)
      .expect(200);

    expect(res.body).toHaveLength(1);
    expect(res.body[0].id).toBe('1234567890123456789');
    expect(res.body[0].engineRpm).toBe(2400);
  });
});
