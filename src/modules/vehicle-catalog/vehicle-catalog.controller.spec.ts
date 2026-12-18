import {
  ClassSerializerInterceptor,
  INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test, TestingModule } from '@nestjs/testing';
import { FuelType, Role, VehicleVerificationStatus } from '@prisma/client';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CaslAbilityFactory } from '../../common/casl/casl-ability.factory.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../../common/guards/permissions.guard.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { RbacCacheService } from '../../core/rbac/rbac-cache.service.js';
import { JwtStrategy } from '../auth/strategies/jwt.strategy.js';
import { VehicleCatalogController } from './vehicle-catalog.controller.js';
import { VehicleCatalogService } from './vehicle-catalog.service.js';

describe('VehicleCatalogController (HTTP Pipeline & RBAC)', () => {
  let app: INestApplication<App>;
  let driverToken: string;
  let restrictedToken: string;
  let adminToken: string;

  const driverId = '11111111-1111-4111-8111-111111111111';
  const restrictedId = '33333333-3333-4333-8333-333333333333';
  const adminId = '00000000-0000-4000-8000-000000000001';
  const catalogId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const vehicleId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const ruleId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

  const prismaMock = {
    user: { findUnique: vi.fn() },
    vehicleCatalog: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    vinPrefixRule: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    vehicle: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    $transaction: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    prismaMock.$transaction.mockImplementation(
      async (callback: (tx: typeof prismaMock) => Promise<unknown>) => callback(prismaMock),
    );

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
                rolePermissions: [{ permission: { name: 'vehicle_catalog.view' } }],
              },
            },
          ],
        };
      }
      if (where.id === restrictedId) {
        return {
          id: restrictedId,
          email: 'restricted@auto.local',
          name: 'Restricted',
          role: Role.DRIVER,
          isActive: true,
          userRoles: [
            {
              role: {
                name: 'driver',
                rolePermissions: [{ permission: { name: 'vehicle.view.own' } }],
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
                rolePermissions: [
                  { permission: { name: 'vehicle_catalog.view' } },
                  { permission: { name: 'vehicle_catalog.manage' } },
                ],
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
      controllers: [VehicleCatalogController],
      providers: [
        JwtStrategy,
        RbacCacheService,
        CaslAbilityFactory,
        VehicleCatalogService,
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
    restrictedToken = await jwtService.signAsync({ sub: restrictedId });
    adminToken = await jwtService.signAsync({ sub: adminId });
  });

  afterEach(async () => {
    await app.close();
  });

  it('allows DRIVER to view active catalogs, rejects includeInactive=true (403) and admin mutations (403)', async () => {
    await request(app.getHttpServer()).get('/api/v1/vehicle-catalogs').expect(401);

    await request(app.getHttpServer())
      .get('/api/v1/vehicle-catalogs')
      .set('Authorization', `Bearer ${restrictedToken}`)
      .expect(403);

    prismaMock.vehicleCatalog.findMany.mockResolvedValueOnce([
      {
        id: catalogId,
        brand: 'Honda',
        model: 'Brio',
        variant: 'Satya 1.2 E CVT',
        engineCapacityCc: 1199,
        fuelType: FuelType.PETROL,
        transmission: 'CVT',
        visionClassName: 'Honda - Brio',
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);

    const driverListRes = await request(app.getHttpServer())
      .get('/api/v1/vehicle-catalogs?visionClassName=Honda%20-%20Brio')
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(200);
    expect(driverListRes.body).toHaveLength(1);

    // DRIVER passing includeInactive=true gets 403 Forbidden
    await request(app.getHttpServer())
      .get('/api/v1/vehicle-catalogs?includeInactive=true')
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(403);

    // DRIVER cannot invoke manage endpoints
    await request(app.getHttpServer())
      .post('/api/v1/vehicle-catalogs')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ brand: 'Toyota', model: 'Yaris', variant: 'GR', engineCapacityCc: 1496 })
      .expect(403);

    await request(app.getHttpServer())
      .get('/api/v1/vehicle-catalogs/pending-vehicles')
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/v1/vehicle-catalogs/resolve-vin')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ vehicleId, catalogId })
      .expect(403);
  });

  it('routes static pending-vehicles, resolve-vin, vin-rules, and soft-delete cleanly for ADMIN', async () => {
    prismaMock.vehicle.findMany.mockResolvedValueOnce([
      {
        id: vehicleId,
        userId: driverId,
        catalogId: null,
        licensePlate: 'B 8888 NEW',
        vin: 'MHKA4DA2KR0000001',
        brand: 'Daihatsu',
        model: 'Pending Verification',
        year: 2024,
        engineCapacityCc: null,
        verificationStatus: VehicleVerificationStatus.PENDING_CATALOG,
        currentOdometerKm: 0,
        healthScore: 100,
        healthStatus: 'NORMAL',
        lastSeenAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);

    const pendingRes = await request(app.getHttpServer())
      .get('/api/v1/vehicle-catalogs/pending-vehicles')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(pendingRes.body).toHaveLength(1);
    expect(pendingRes.body[0].verificationStatus).toBe('PENDING_CATALOG');

    prismaMock.vinPrefixRule.findUnique.mockResolvedValueOnce({ id: ruleId });
    prismaMock.vinPrefixRule.delete.mockResolvedValueOnce({ id: ruleId });
    await request(app.getHttpServer())
      .delete(`/api/v1/vehicle-catalogs/vin-rules/${ruleId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    prismaMock.vehicleCatalog.findUnique.mockResolvedValueOnce({ id: catalogId });
    prismaMock.vehicleCatalog.update.mockResolvedValueOnce({ id: catalogId, isActive: false });
    const softDel = await request(app.getHttpServer())
      .delete(`/api/v1/vehicle-catalogs/${catalogId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(softDel.body).toEqual({ deactivated: true, id: catalogId, isActive: false });
  });
});
