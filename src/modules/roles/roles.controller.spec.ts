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
import { RolesController } from './roles.controller.js';
import { RolesService } from './roles.service.js';

describe('RolesController (HTTP Pipeline & RBAC)', () => {
  let app: INestApplication<App>;
  let driverToken: string;
  let viewerToken: string;
  let adminToken: string;

  const driverId = '11111111-1111-4111-8111-111111111111';
  const viewerId = '22222222-2222-4222-8222-222222222222';
  const adminId = '00000000-0000-4000-8000-000000000001';
  const roleId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const permId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  const prismaMock = {
    user: { findUnique: vi.fn() },
    rbacRole: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    userRole: {
      createMany: vi.fn(),
      findUnique: vi.fn(),
      delete: vi.fn(),
    },
    permission: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
    },
    rolePermission: {
      createMany: vi.fn(),
      deleteMany: vi.fn(),
      findUnique: vi.fn(),
      delete: vi.fn(),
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
          name: 'Role Viewer',
          role: Role.DRIVER,
          isActive: true,
          userRoles: [
            {
              role: {
                name: 'auditor',
                rolePermissions: [{ permission: { name: 'role.view' } }],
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
                rolePermissions: [{ permission: { name: 'role.manage' } }],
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
      controllers: [RolesController],
      providers: [
        RolesService,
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

  it('forbids driver from accessing /roles endpoints with 403 and rejects unauthenticated with 401', async () => {
    await request(app.getHttpServer()).get('/api/v1/roles').expect(401);
    await request(app.getHttpServer())
      .get('/api/v1/roles')
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .post('/api/v1/roles')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ name: 'custom' })
      .expect(403);
  });

  it('allows admin with role.manage to manage roles and role-permissions with DTO validation', async () => {
    prismaMock.rbacRole.findMany.mockResolvedValue([]);
    await request(app.getHttpServer())
      .get('/api/v1/roles')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    // Invalid uppercase role name rejected by DTO
    await request(app.getHttpServer())
      .post('/api/v1/roles')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'INVALID_UPPER' })
      .expect(400);

    prismaMock.rbacRole.create.mockResolvedValue({
      id: roleId,
      name: 'auditor',
      description: 'Auditor',
      isActive: true,
    });
    await request(app.getHttpServer())
      .post('/api/v1/roles')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'auditor', description: 'Auditor' })
      .expect(201);

    prismaMock.rbacRole.findUnique.mockResolvedValue({
      id: roleId,
      name: 'auditor',
      isActive: true,
      rolePermissions: [{ permission: { id: permId, name: 'vehicle.view', module: 'vehicle', description: null } }],
    });
    prismaMock.permission.findMany.mockResolvedValue([{ id: permId }]);
    prismaMock.rolePermission.createMany.mockResolvedValue({ count: 1 });

    await request(app.getHttpServer())
      .post(`/api/v1/roles/${roleId}/permissions`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ permissionIds: [permId] })
      .expect(200);
  });

  it('allows role.view to read /roles endpoints while forbidding mutations and supports PUT /roles/:id/permissions', async () => {
    prismaMock.rbacRole.findMany.mockResolvedValueOnce([]);
    await request(app.getHttpServer())
      .get('/api/v1/roles')
      .set('Authorization', `Bearer ${viewerToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .post('/api/v1/roles')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ name: 'nope' })
      .expect(403);

    await request(app.getHttpServer())
      .put(`/api/v1/roles/${roleId}/permissions`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ permissionIds: [] })
      .expect(403);

    // Manager can atomically replace permissions on custom role
    prismaMock.rbacRole.findUnique
      .mockResolvedValueOnce({ id: roleId, name: 'auditor' })
      .mockResolvedValueOnce({
        id: roleId,
        name: 'auditor',
        isActive: true,
        _count: { userRoles: 0, rolePermissions: 1 },
        rolePermissions: [
          { permission: { id: permId, name: 'vehicle.view', module: 'vehicle', description: null } },
        ],
      });
    prismaMock.permission.findMany.mockResolvedValueOnce([
      { id: permId, name: 'vehicle.view' },
    ]);
    prismaMock.rolePermission.deleteMany.mockResolvedValueOnce({ count: 0 });
    prismaMock.rolePermission.createMany.mockResolvedValueOnce({ count: 1 });

    await request(app.getHttpServer())
      .put(`/api/v1/roles/${roleId}/permissions`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ permissionIds: [permId] })
      .expect(200);
  });
});
