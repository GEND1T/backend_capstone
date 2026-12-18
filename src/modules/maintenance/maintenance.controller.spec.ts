import { ClassSerializerInterceptor, INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test, TestingModule } from '@nestjs/testing';
import { MaintenanceStatus, MaintenanceType, Role } from '@prisma/client';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CaslAbilityFactory } from '../../common/casl/casl-ability.factory.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../../common/guards/permissions.guard.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { RbacCacheService } from '../../core/rbac/rbac-cache.service.js';
import { JwtStrategy } from '../auth/strategies/jwt.strategy.js';
import { MaintenanceController } from './maintenance.controller.js';
import { MaintenanceService } from './maintenance.service.js';

describe('MaintenanceController (HTTP Pipeline & Auth/Ownership)', () => {
  let app: INestApplication<App>;
  let driverToken: string;
  let adminToken: string;

  const driverId = '11111111-1111-4111-8111-111111111111';
  const otherDriverId = '99999999-9999-4999-8999-999999999999';
  const adminId = '00000000-0000-4000-8000-000000000001';
  const vehicleId = '22222222-2222-4222-8222-222222222222';
  const foreignVehicleId = '33333333-3333-4333-8333-333333333333';
  const recordId = '55555555-5555-4555-8555-555555555555';

  const prismaMock = {
    user: {
      findUnique: vi.fn(),
    },
    vehicle: {
      findUnique: vi.fn(),
    },
    maintenanceRecord: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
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
                  { permission: { name: 'maintenance.view.own' } },
                  { permission: { name: 'maintenance.create.own' } },
                  { permission: { name: 'maintenance.edit.own' } },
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
      controllers: [MaintenanceController],
      providers: [
        MaintenanceService,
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
    await request(app.getHttpServer()).get('/api/v1/maintenance').expect(401);
    await request(app.getHttpServer())
      .get(`/api/v1/maintenance/vehicles/${vehicleId}`)
      .expect(401);
  });

  it('filters GET /maintenance by current DRIVER vehicles while allowing ADMIN full fleet query', async () => {
    prismaMock.maintenanceRecord.findMany.mockResolvedValue([]);

    await request(app.getHttpServer())
      .get('/api/v1/maintenance?status=PENDING')
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(200);

    expect(prismaMock.maintenanceRecord.findMany).toHaveBeenLastCalledWith({
      where: {
        status: MaintenanceStatus.PENDING,
        vehicle: { userId: driverId },
      },
      orderBy: { createdAt: 'desc' },
    });

    await request(app.getHttpServer())
      .get('/api/v1/maintenance?status=PENDING')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(prismaMock.maintenanceRecord.findMany).toHaveBeenLastCalledWith({
      where: {
        status: MaintenanceStatus.PENDING,
      },
      orderBy: { createdAt: 'desc' },
    });
  });

  it('enforces vehicle ownership on findByVehicle, create, and updateStatus', async () => {
    prismaMock.vehicle.findUnique.mockResolvedValue({
      id: foreignVehicleId,
      userId: otherDriverId,
    });

    await request(app.getHttpServer())
      .get(`/api/v1/maintenance/vehicles/${foreignVehicleId}`)
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/v1/maintenance')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({
        vehicleId: foreignVehicleId,
        type: MaintenanceType.OIL_CHANGE,
        title: 'Ganti Oli',
      })
      .expect(403);

    prismaMock.maintenanceRecord.findUnique.mockResolvedValue({
      id: recordId,
      vehicleId: foreignVehicleId,
      status: MaintenanceStatus.PENDING,
      completedAt: null,
      vehicle: { userId: otherDriverId },
    });
    await request(app.getHttpServer())
      .patch(`/api/v1/maintenance/${recordId}/status`)
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ status: MaintenanceStatus.COMPLETED })
      .expect(403);

    prismaMock.maintenanceRecord.update.mockResolvedValue({
      id: recordId,
      vehicleId: foreignVehicleId,
      type: MaintenanceType.OIL_CHANGE,
      status: MaintenanceStatus.COMPLETED,
      title: 'Ganti Oli',
      notes: null,
      triggeredByAlertId: null,
      targetOdometerKm: null,
      dueDate: null,
      completedAt: new Date('2026-12-07T08:00:00.000Z'),
      costEstimate: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await request(app.getHttpServer())
      .patch(`/api/v1/maintenance/${recordId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: MaintenanceStatus.COMPLETED })
      .expect(200);
  });
});
