import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test, TestingModule } from '@nestjs/testing';
import { Role } from '@prisma/client';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { afterEach, beforeEach, describe, it, vi } from 'vitest';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../../common/guards/permissions.guard.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { RbacCacheService } from '../../core/rbac/rbac-cache.service.js';
import { JwtStrategy } from '../auth/strategies/jwt.strategy.js';
import { AdminDashboardController } from './admin-dashboard.controller.js';
import { AdminDashboardService } from './admin-dashboard.service.js';

describe('AdminDashboardController (HTTP Pipeline & RBAC)', () => {
  let app: INestApplication<App>;
  let driverToken: string;
  let adminToken: string;

  const driverId = '11111111-1111-4111-8111-111111111111';
  const adminId = '00000000-0000-4000-8000-000000000001';

  const prismaMock = {
    user: {
      findUnique: vi.fn(),
    },
  };

  const adminDashboardServiceMock = {
    getOverview: vi.fn().mockResolvedValue({ totalVehicles: 1 }),
    getFleetLive: vi.fn().mockResolvedValue([]),
    getAnomaliesAnalytics: vi.fn().mockResolvedValue({ rangeDays: 7 }),
    getRecentAlerts: vi.fn().mockResolvedValue([]),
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
                rolePermissions: [{ permission: { name: 'admin.view' } }],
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
      controllers: [AdminDashboardController],
      providers: [
        JwtStrategy,
        RbacCacheService,
        {
          provide: ConfigService,
          useValue: {
            get: (key: string, defaultValue?: string) =>
              key === 'JWT_SECRET' ? 'test_jwt_secret' : defaultValue,
          },
        },
        { provide: PrismaService, useValue: prismaMock },
        { provide: AdminDashboardService, useValue: adminDashboardServiceMock },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
      ],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();

    const jwtService = moduleFixture.get(JwtService);
    driverToken = await jwtService.signAsync({ sub: driverId });
    adminToken = await jwtService.signAsync({ sub: adminId });
  });

  afterEach(async () => {
    await app.close();
  });

  it('rejects unauthenticated requests with 401 and forbids driver across all /admin routes with 403', async () => {
    await request(app.getHttpServer()).get('/api/v1/admin/overview').expect(401);

    await request(app.getHttpServer())
      .get('/api/v1/admin/overview')
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/v1/admin/fleet-live')
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/v1/admin/analytics/anomalies')
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/v1/admin/alerts/recent')
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(403);
  });

  it('allows admin with admin.view permission to access all /admin endpoints', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/admin/overview')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/v1/admin/fleet-live')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/v1/admin/analytics/anomalies')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/v1/admin/alerts/recent')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
  });
});
