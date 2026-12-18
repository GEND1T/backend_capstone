import { ClassSerializerInterceptor, INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test, TestingModule } from '@nestjs/testing';
import { Role } from '@prisma/client';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CaslAbilityFactory } from '../../common/casl/casl-ability.factory.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../../common/guards/permissions.guard.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { RbacCacheService } from '../../core/rbac/rbac-cache.service.js';
import { JwtStrategy } from '../auth/strategies/jwt.strategy.js';
import { MaintenanceService } from '../maintenance/maintenance.service.js';
import { DiagnosticsController } from './diagnostics.controller.js';
import { DtcService } from './services/dtc.service.js';
import { VehicleHealthService } from './services/vehicle-health.service.js';

describe('DiagnosticsController (HTTP Pipeline & Auth/Ownership)', () => {
  let app: INestApplication<App>;
  let driverToken: string;
  let adminToken: string;

  const driverId = '11111111-1111-4111-8111-111111111111';
  const otherDriverId = '99999999-9999-4999-8999-999999999999';
  const adminId = '00000000-0000-4000-8000-000000000001';
  const vehicleId = '22222222-2222-4222-8222-222222222222';
  const foreignVehicleId = '33333333-3333-4333-8333-333333333333';
  const dtcId = '44444444-4444-4444-8444-444444444444';
  const alertId = '55555555-5555-4555-8555-555555555555';

  const prismaMock = {
    user: {
      findUnique: vi.fn(),
    },
    vehicle: {
      findUnique: vi.fn(),
    },
    dtcLog: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    anomalyAlert: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
  };

  const maintenanceServiceMock = {
    createAutoTicketIfNotExists: vi.fn(),
  };

  const vehicleHealthServiceMock = {
    recalculate: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    prismaMock.user.findUnique.mockImplementation(({ where }: { where: { id: string } }) => {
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
                  { permission: { name: 'diagnostic.view.own' } },
                  { permission: { name: 'diagnostic.create.own' } },
                  { permission: { name: 'diagnostic.edit.own' } },
                  { permission: { name: 'diagnostic.acknowledge.own' } },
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
    });

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        PassportModule.register({ defaultStrategy: 'jwt' }),
        JwtModule.register({ secret: 'test_jwt_secret' }),
      ],
      controllers: [DiagnosticsController],
      providers: [
        DtcService,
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
        { provide: MaintenanceService, useValue: maintenanceServiceMock },
        { provide: VehicleHealthService, useValue: vehicleHealthServiceMock },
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
      .get(`/api/v1/diagnostics/vehicles/${vehicleId}/dtc`)
      .expect(401);

    await request(app.getHttpServer())
      .post('/api/v1/diagnostics/dtc/sync')
      .send({ vehicleId, codes: ['P0300'] })
      .expect(401);
  });

  it('parses ?onlyUnresolved=false properly and returns vehicle DTCs for owner DRIVER', async () => {
    prismaMock.vehicle.findUnique.mockResolvedValue({ id: vehicleId, userId: driverId });
    prismaMock.dtcLog.findMany.mockResolvedValue([]);

    await request(app.getHttpServer())
      .get(`/api/v1/diagnostics/vehicles/${vehicleId}/dtc?onlyUnresolved=false`)
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(200);

    expect(prismaMock.dtcLog.findMany).toHaveBeenCalledWith({
      where: { vehicleId },
      orderBy: { detectedAt: 'desc' },
    });
  });

  it('parses ?onlyUnacknowledged=true&limit=25 properly for owner DRIVER', async () => {
    prismaMock.vehicle.findUnique.mockResolvedValue({ id: vehicleId, userId: driverId });
    prismaMock.anomalyAlert.findMany.mockResolvedValue([]);

    await request(app.getHttpServer())
      .get(`/api/v1/diagnostics/vehicles/${vehicleId}/alerts?onlyUnacknowledged=true&limit=25`)
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(200);

    expect(prismaMock.anomalyAlert.findMany).toHaveBeenCalledWith({
      where: { vehicleId, isAcknowledged: false },
      orderBy: { createdAt: 'desc' },
      take: 25,
    });
  });

  it('forbids DRIVER from syncing/resolving/acknowledging another user vehicle while allowing ADMIN', async () => {
    prismaMock.vehicle.findUnique.mockResolvedValue({
      id: foreignVehicleId,
      userId: otherDriverId,
    });

    await request(app.getHttpServer())
      .post('/api/v1/diagnostics/dtc/sync')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ vehicleId: foreignVehicleId, codes: ['P0300'] })
      .expect(403);

    prismaMock.dtcLog.findUnique.mockResolvedValue({
      id: dtcId,
      vehicleId: foreignVehicleId,
      code: 'P0300',
      description: 'Misfire',
      isResolved: false,
      detectedAt: new Date(),
      resolvedAt: null,
      vehicle: { userId: otherDriverId },
    });
    await request(app.getHttpServer())
      .patch(`/api/v1/diagnostics/dtc/${dtcId}/resolve`)
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(403);

    prismaMock.anomalyAlert.findUnique.mockResolvedValue({
      id: alertId,
      vehicleId: foreignVehicleId,
      isAcknowledged: false,
      vehicle: { userId: otherDriverId },
    });
    await request(app.getHttpServer())
      .patch(`/api/v1/diagnostics/alerts/${alertId}/acknowledge`)
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(403);

    prismaMock.anomalyAlert.update.mockResolvedValue({
      id: alertId,
      vehicleId: foreignVehicleId,
      tripId: null,
      source: 'RULE_ENGINE',
      severity: 'HIGH',
      title: 'Overheat',
      description: 'Test',
      metricsSnapshot: {},
      isAcknowledged: true,
      createdAt: new Date(),
    });
    vehicleHealthServiceMock.recalculate.mockResolvedValue({
      healthScore: 95,
      healthStatus: 'NORMAL',
    });

    await request(app.getHttpServer())
      .patch(`/api/v1/diagnostics/alerts/${alertId}/acknowledge`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
  });
});
