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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CaslAbilityFactory } from '../../common/casl/casl-ability.factory.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../../common/guards/permissions.guard.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { RbacCacheService } from '../../core/rbac/rbac-cache.service.js';
import { JwtStrategy } from '../auth/strategies/jwt.strategy.js';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';

describe('UsersController (HTTP Pipeline, RBAC & User-Role Endpoints)', () => {
  let app: INestApplication<App>;
  let driverToken: string;
  let adminToken: string;

  const driverId = '11111111-1111-4111-8111-111111111111';
  const otherDriverId = '99999999-9999-4999-8999-999999999999';
  const adminId = '00000000-0000-4000-8000-000000000001';
  const roleId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

  const prismaMock = {
    user: {
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    rbacRole: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
    },
    userRole: {
      createMany: vi.fn(),
      findMany: vi.fn(),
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
          passwordHash: 'hash',
          phone: null,
          role: Role.DRIVER,
          fcmToken: null,
          emailVerified: true,
          isActive: true,
          createdAt: new Date(),
          updatedAt: new Date(),
          vehicles: [],
          userRoles: [
            {
              role: {
                name: 'driver',
                rolePermissions: [
                  { permission: { name: 'user.view.own' } },
                  { permission: { name: 'user.edit.own' } },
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
          passwordHash: 'hash',
          phone: null,
          role: Role.ADMIN,
          fcmToken: null,
          emailVerified: true,
          isActive: true,
          createdAt: new Date(),
          updatedAt: new Date(),
          vehicles: [],
          userRoles: [
            {
              role: {
                name: 'admin',
                rolePermissions: [
                  { permission: { name: 'all.manage' } },
                  { permission: { name: 'user.manage' } },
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
      controllers: [UsersController],
      providers: [
        UsersService,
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

  it('rejects unauthenticated requests with 401 and forbids driver from GET /users and DELETE /users/:id', async () => {
    await request(app.getHttpServer()).get('/api/v1/users').expect(401);

    await request(app.getHttpServer())
      .get('/api/v1/users')
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .delete(`/api/v1/users/${otherDriverId}`)
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(403);
  });

  it('enforces ABAC on GET/PATCH /users/:id (driver own allowed, foreign 403, admin allowed)', async () => {
    await request(app.getHttpServer())
      .get(`/api/v1/users/${driverId}`)
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .get(`/api/v1/users/${otherDriverId}`)
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .patch(`/api/v1/users/${otherDriverId}`)
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ name: 'Hacker' })
      .expect(403);

    prismaMock.user.update.mockResolvedValue({
      id: driverId,
      name: 'Driver Updated',
      email: 'driver@auto.local',
      passwordHash: 'hash',
      phone: null,
      role: Role.DRIVER,
      fcmToken: null,
      emailVerified: true,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const patchRes = await request(app.getHttpServer())
      .patch(`/api/v1/users/${driverId}`)
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ name: 'Driver Updated' })
      .expect(200);
    expect(patchRes.body.name).toBe('Driver Updated');
  });

  it('protects /users/:id/roles with user.manage and blocks admin self-lockout', async () => {
    await request(app.getHttpServer())
      .get(`/api/v1/users/${driverId}/roles`)
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/v1/users/${driverId}/roles`)
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ roleIds: [roleId] })
      .expect(403);

    prismaMock.rbacRole.findMany.mockResolvedValue([{ id: roleId, name: 'admin', isActive: true }]);
    prismaMock.userRole.createMany.mockResolvedValue({ count: 1 });
    prismaMock.userRole.findMany.mockResolvedValue([{ role: { name: 'admin' } }]);
    prismaMock.user.update.mockResolvedValue({ id: driverId, role: Role.ADMIN });

    await request(app.getHttpServer())
      .post(`/api/v1/users/${driverId}/roles`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ roleIds: [roleId] })
      .expect(200);

    // Anti-self-lockout: admin cannot deactivate self or remove own admin role
    await request(app.getHttpServer())
      .patch(`/api/v1/users/${adminId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: false })
      .expect(400);

    prismaMock.rbacRole.findUnique.mockResolvedValue({ id: roleId, name: 'admin' });
    prismaMock.userRole.findUnique.mockResolvedValue({ id: 'ur-self' });
    await request(app.getHttpServer())
      .delete(`/api/v1/users/${adminId}/roles/${roleId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
  });

  it('protects POST /users with user.manage, maps duplicate email to 409, and parses ?isActive=false properly', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({
        name: 'New User',
        email: 'new@auto.local',
        password: 'Password123!',
      })
      .expect(403);

    prismaMock.user.findUnique
      .mockResolvedValueOnce({
        id: adminId,
        email: 'admin@auto.local',
        name: 'Admin',
        role: Role.ADMIN,
        isActive: true,
        userRoles: [{ role: { name: 'admin', rolePermissions: [{ permission: { name: 'user.manage' } }] } }],
      })
      .mockResolvedValueOnce(null);
    prismaMock.rbacRole.findMany.mockResolvedValueOnce([
      { id: roleId, name: 'catalog_admin', isActive: true },
    ]);
    prismaMock.user.create.mockResolvedValueOnce({ id: '22222222-2222-4222-8222-222222222222' });
    prismaMock.userRole.createMany.mockResolvedValueOnce({ count: 1 });
    prismaMock.userRole.findMany.mockResolvedValueOnce([{ role: { name: 'catalog_admin' } }]);
    prismaMock.user.update.mockResolvedValueOnce({
      id: '22222222-2222-4222-8222-222222222222',
      role: Role.DRIVER,
    });
    prismaMock.user.findUniqueOrThrow.mockResolvedValueOnce({
      id: '22222222-2222-4222-8222-222222222222',
      name: 'New User',
      email: 'new@auto.local',
      passwordHash: 'secret',
      phone: null,
      role: Role.DRIVER,
      fcmToken: null,
      emailVerified: true,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
      _count: { vehicles: 0 },
      userRoles: [{ role: { name: 'catalog_admin' } }],
    });

    const createdRes = await request(app.getHttpServer())
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'New User',
        email: 'new@auto.local',
        password: 'Password123!',
        roleIds: [roleId],
      })
      .expect(201);

    expect(createdRes.body.passwordHash).toBeUndefined();
    expect(createdRes.body.emailVerified).toBe(true);
    expect(createdRes.body.roles).toEqual(['catalog_admin']);

    // Duplicate email -> 409
    prismaMock.user.findUnique.mockResolvedValueOnce({ id: 'existing-id' });
    await request(app.getHttpServer())
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Dup User',
        email: 'new@auto.local',
        password: 'Password123!',
      })
      .expect(409);

    // Ensure ?isActive=false stays false despite enableImplicitConversion: true
    prismaMock.user.findMany.mockResolvedValueOnce([]);
    await request(app.getHttpServer())
      .get('/api/v1/users?roleName=catalog_admin&isActive=false')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(prismaMock.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            {
              userRoles: {
                some: { role: { name: 'catalog_admin', isActive: true } },
              },
            },
            { isActive: false },
          ],
        },
      }),
    );
  });
});
