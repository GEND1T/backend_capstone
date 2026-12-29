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
import { Role } from '@prisma/client';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { afterEach, beforeEach, describe, it, vi } from 'vitest';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../../common/guards/permissions.guard.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { RbacCacheService } from '../../core/rbac/rbac-cache.service.js';
import { JwtStrategy } from '../auth/strategies/jwt.strategy.js';
import { PermissionsController } from './permissions.controller.js';
import { PermissionsService } from './permissions.service.js';

describe('PermissionsController (HTTP Pipeline & RBAC)', () => {
  let app: INestApplication<App>;
  let driverToken: string;
  let viewerToken: string;
  let adminToken: string;

  const driverId = '11111111-1111-4111-8111-111111111111';
  const viewerId = '22222222-2222-4222-8222-222222222222';
  const adminId = '00000000-0000-4000-8000-000000000001';
  const permId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  const prismaMock = {
    user: { findUnique: vi.fn() },
    permission: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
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
                rolePermissions: [{ permission: { name: 'vehicle.view.own' } }],
              },
            },
          ],
        };
      }
      if (where.id === viewerId) {
        return {
          id: viewerId,
          email: 'viewer@auto.local',
          name: 'Perm Viewer',
          role: Role.DRIVER,
          isActive: true,
          userRoles: [
            {
              role: {
                name: 'auditor',
                rolePermissions: [{ permission: { name: 'permission.view' } }],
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
                rolePermissions: [{ permission: { name: 'permission.manage' } }],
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
      controllers: [PermissionsController],
      providers: [
        PermissionsService,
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
    viewerToken = await jwtService.signAsync({ sub: viewerId });
    adminToken = await jwtService.signAsync({ sub: adminId });
  });

  afterEach(async () => {
    await app.close();
  });

  it('forbids driver from accessing /permissions with 403 and rejects unauthenticated with 401', async () => {
    await request(app.getHttpServer()).get('/api/v1/permissions').expect(401);
    await request(app.getHttpServer())
      .get('/api/v1/permissions')
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(403);
  });

  it('validates permission format and allows admin with permission.manage to CRUD permissions', async () => {
    prismaMock.permission.findMany.mockResolvedValue([]);
    await request(app.getHttpServer())
      .get('/api/v1/permissions?module=vehicle')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    // Invalid permission name rejected by DTO regex
    await request(app.getHttpServer())
      .post('/api/v1/permissions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'badformat' })
      .expect(400);

    prismaMock.permission.create.mockResolvedValue({
      id: permId,
      name: 'vehicle.export.own',
      module: 'vehicle',
      description: 'Export own vehicles',
    });

    await request(app.getHttpServer())
      .post('/api/v1/permissions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'vehicle.export.own', description: 'Export own vehicles' })
      .expect(201);
  });

  it('allows permission.view to read /permissions while forbidding mutations', async () => {
    prismaMock.permission.findMany.mockResolvedValueOnce([]);
    await request(app.getHttpServer())
      .get('/api/v1/permissions')
      .set('Authorization', `Bearer ${viewerToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .post('/api/v1/permissions')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ name: 'vehicle.export' })
      .expect(403);
  });
});
