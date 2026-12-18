import { getQueueToken } from '@nestjs/bullmq';
import { ClassSerializerInterceptor, INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test, TestingModule } from '@nestjs/testing';
import { Role, TripStatus } from '@prisma/client';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CaslAbilityFactory } from '../../common/casl/casl-ability.factory.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../../common/guards/permissions.guard.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { RbacCacheService } from '../../core/rbac/rbac-cache.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { JwtStrategy } from '../auth/strategies/jwt.strategy.js';
import { TelemetryGateway } from './gateways/telemetry.gateway.js';
import { TELEMETRY_QUEUE } from './telemetry.constants.js';
import { TelemetryController } from './telemetry.controller.js';
import { TelemetryService } from './telemetry.service.js';

describe('TelemetryController (HTTP Pipeline & Auth/Ownership)', () => {
  let app: INestApplication<App>;
  let driverToken: string;
  let adminToken: string;

  const driverId = '11111111-1111-4111-8111-111111111111';
  const otherDriverId = '99999999-9999-4999-8999-999999999999';
  const adminId = '00000000-0000-4000-8000-000000000001';
  const vehicleId = '550e8400-e29b-41d4-a716-446655440000';
  const foreignVehicleId = '660e8400-e29b-41d4-a716-446655440001';
  const tripId = '7b5c1a40-2d1a-4c32-9e77-1234567890ab';

  const prismaMock = {
    user: {
      findUnique: vi.fn(),
    },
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

  beforeEach(async () => {
    vi.clearAllMocks();
    prismaMock.$transaction.mockImplementation(
      async (callback: (tx: typeof prismaMock) => Promise<unknown>) => callback(prismaMock),
    );
    prismaMock.user.findUnique.mockImplementation(
      ({ where }: { where: { id: string } }) => {
        if (where.id === driverId) {
          return {
            id: driverId,
            email: 'driver@auto.local',
            name: 'Driver',
            role: Role.DRIVER,
            isActive: true,
            userRoles: [
              {
                role: {
                  name: 'driver',
                  rolePermissions: [
                    { permission: { name: 'telemetry.view.own' } },
                    { permission: { name: 'telemetry.ingest.own' } },
                  ],
                },
              },
            ],
          };
        }
        if (where.id === adminId) {
          return {
            id: adminId,
            email: 'admin@auto.local',
            name: 'Admin',
            role: Role.ADMIN,
            isActive: true,
            userRoles: [
              {
                role: {
                  name: 'admin',
                  rolePermissions: [{ permission: { name: 'all.manage' } }],
                },
              },
            ],
          };
        }
        return null;
      },
    );

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        PassportModule.register({ defaultStrategy: 'jwt' }),
        JwtModule.register({ secret: 'test_jwt_secret' }),
      ],
      controllers: [TelemetryController],
      providers: [
        TelemetryService,
        JwtStrategy,
        RbacCacheService,
        CaslAbilityFactory,
        {
          provide: ConfigService,
          useValue: {
            get: (key: string, defaultValue?: string) =>
              key === 'JWT_SECRET' ? 'test_jwt_secret' : defaultValue,
          },
        },
        { provide: PrismaService, useValue: prismaMock },
        { provide: RedisService, useValue: redisServiceMock },
        { provide: getQueueToken(TELEMETRY_QUEUE), useValue: queueMock },
        { provide: TelemetryGateway, useValue: gatewayMock },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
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

    const jwtService = moduleFixture.get(JwtService);
    driverToken = await jwtService.signAsync({ sub: driverId });
    adminToken = await jwtService.signAsync({ sub: adminId });
  });

  afterEach(async () => {
    await app.close();
  });

  it('rejects unauthenticated requests with 401 Unauthorized', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/telemetry/trips/start')
      .send({ vehicleId })
      .expect(401);

    await request(app.getHttpServer())
      .get(`/api/v1/telemetry/vehicles/${vehicleId}/live`)
      .expect(401);
  });

  it('POST /api/v1/telemetry/trips/start validates UUID, enforces ownership, and creates ONGOING trip', async () => {
    prismaMock.vehicle.findUnique.mockResolvedValue({ id: vehicleId, userId: driverId });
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
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ vehicleId: 'invalid-uuid' })
      .expect(400);

    const res = await request(app.getHttpServer())
      .post('/api/v1/telemetry/trips/start')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ vehicleId })
      .expect(201);

    expect(res.body.id).toBe(tripId);
    expect(res.body.status).toBe(TripStatus.ONGOING);

    prismaMock.vehicle.findUnique.mockResolvedValueOnce({
      id: foreignVehicleId,
      userId: otherDriverId,
    });
    await request(app.getHttpServer())
      .post('/api/v1/telemetry/trips/start')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ vehicleId: foreignVehicleId })
      .expect(403);
  });

  it('PATCH /api/v1/telemetry/trips/:tripId/end rejects foreign DRIVER with 403 and allows ADMIN', async () => {
    prismaMock.tripSession.findUnique.mockResolvedValue({
      id: tripId,
      vehicleId: foreignVehicleId,
      status: TripStatus.ONGOING,
      startTime: new Date('2026-12-04T03:00:00.000Z'),
      endTime: null,
      distanceKm: 0,
      avgSpeedKmh: null,
      maxSpeedKmh: null,
      maxRpm: null,
      maxCoolantTempC: null,
      anomalyCount: 0,
      vehicle: { userId: otherDriverId },
    });

    await request(app.getHttpServer())
      .patch(`/api/v1/telemetry/trips/${tripId}/end`)
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(403);

    prismaMock.telemetryLog.aggregate.mockResolvedValue({
      _avg: { vehicleSpeedKmh: 50 },
      _max: { vehicleSpeedKmh: 80, engineRpm: 3000, coolantTempC: 90 },
    });
    prismaMock.telemetryLog.count.mockResolvedValue(0);
    prismaMock.tripSession.update.mockResolvedValue({
      id: tripId,
      vehicleId: foreignVehicleId,
      status: TripStatus.COMPLETED,
      startTime: new Date('2026-12-04T03:00:00.000Z'),
      endTime: new Date('2026-12-04T03:20:00.000Z'),
      distanceKm: 0,
      avgSpeedKmh: 50,
      maxSpeedKmh: 80,
      maxRpm: 3000,
      maxCoolantTempC: 90,
      anomalyCount: 0,
    });

    await request(app.getHttpServer())
      .patch(`/api/v1/telemetry/trips/${tripId}/end`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
  });

  it('POST /api/v1/telemetry/ingest validates batch ownership for DRIVER and allows own batch', async () => {
    prismaMock.vehicle.findMany.mockResolvedValue([{ id: vehicleId, userId: driverId }]);
    redisServiceMock.setVehicleLiveTelemetry.mockResolvedValue(undefined);
    queueMock.add.mockResolvedValue({ id: 'batch-1' });

    await request(app.getHttpServer())
      .post('/api/v1/telemetry/ingest')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ logs: [{ vehicleId, engineRpm: 25000 }] })
      .expect(400);

    const res = await request(app.getHttpServer())
      .post('/api/v1/telemetry/ingest')
      .set('Authorization', `Bearer ${driverToken}`)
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

    prismaMock.vehicle.findMany.mockResolvedValueOnce([
      { id: vehicleId, userId: driverId },
      { id: foreignVehicleId, userId: otherDriverId },
    ]);
    await request(app.getHttpServer())
      .post('/api/v1/telemetry/ingest')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({
        logs: [
          { vehicleId, engineRpm: 2000 },
          { vehicleId: foreignVehicleId, engineRpm: 2100 },
        ],
      })
      .expect(403);
  });

  it('GET /api/v1/telemetry/vehicles/:vehicleId/live and logs enforce ownership and serialize BigInt id', async () => {
    prismaMock.vehicle.findUnique.mockResolvedValueOnce({
      id: foreignVehicleId,
      userId: otherDriverId,
      lastSeenAt: null,
    });
    await request(app.getHttpServer())
      .get(`/api/v1/telemetry/vehicles/${foreignVehicleId}/live`)
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(403);

    prismaMock.vehicle.findUnique.mockResolvedValue({ id: vehicleId, userId: driverId });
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
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(200);

    expect(res.body).toHaveLength(1);
    expect(res.body[0].id).toBe('1234567890123456789');
    expect(res.body[0].engineRpm).toBe(2400);
  });
});
