import {
  ClassSerializerInterceptor,
  Controller,
  Get,
  INestApplication,
  UnauthorizedException,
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
import { Public } from '../../common/decorators/public.decorator.js';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../../common/guards/permissions.guard.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { RbacCacheService } from '../../core/rbac/rbac-cache.service.js';
import { UserEntity } from '../users/entities/user.entity.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { JwtStrategy } from './strategies/jwt.strategy.js';

@Controller('rbac-probe')
class RbacProbeController {
  @Public()
  @Get('public')
  getPublic() {
    return { ok: true };
  }

  @Get('authenticated-only')
  getAuthenticatedOnly() {
    return { ok: true };
  }

  @RequirePermissions('vehicle.edit')
  @Get('vehicle-edit')
  getVehicleEdit() {
    return { ok: true };
  }

  @RequirePermissions('admin.view')
  @Get('admin-only')
  getAdminOnly() {
    return { ok: true };
  }
}

describe('AuthController & Global APP_GUARD Pipeline', () => {
  let app: INestApplication<App>;
  let rbacCacheService: RbacCacheService;
  let driverToken: string;
  let adminToken: string;
  let inactiveToken: string;

  const driverId = '11111111-1111-4111-8111-111111111111';
  const adminId = '00000000-0000-4000-8000-000000000001';
  const inactiveId = '22222222-2222-4222-8222-222222222222';

  const prismaMock = {
    user: {
      findUnique: vi.fn(),
    },
  };

  const authServiceMock = {
    register: vi.fn(),
    verifyEmail: vi.fn(),
    resendOtp: vi.fn(),
    login: vi.fn(),
    refresh: vi.fn(),
    logout: vi.fn(),
    logoutAll: vi.fn(),
    getProfile: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    prismaMock.user.findUnique.mockImplementation(({ where }: { where: { id: string } }) => {
      if (where.id === driverId) {
        return {
          id: driverId,
          email: 'driver@auto.local',
          name: 'Driver Dummy',
          role: Role.DRIVER,
          isActive: true,
          userRoles: [
            {
              role: {
                name: 'driver',
                rolePermissions: [
                  { permission: { name: 'vehicle.edit.own' } },
                  { permission: { name: 'vehicle.identify' } },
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
          name: 'Admin AUTO',
          role: Role.ADMIN,
          isActive: true,
          userRoles: [
            {
              role: {
                name: 'admin',
                rolePermissions: [
                  { permission: { name: 'all.manage' } },
                  { permission: { name: 'admin.view' } },
                ],
              },
            },
          ],
        };
      }
      if (where.id === inactiveId) {
        return {
          id: inactiveId,
          email: 'inactive@auto.local',
          name: 'Inactive User',
          role: Role.DRIVER,
          isActive: false,
          userRoles: [],
        };
      }
      return null;
    });

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        PassportModule.register({ defaultStrategy: 'jwt' }),
        JwtModule.register({ secret: 'test_jwt_secret' }),
      ],
      controllers: [AuthController, RbacProbeController],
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
        { provide: AuthService, useValue: authServiceMock },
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
    rbacCacheService = moduleFixture.get(RbacCacheService);
    driverToken = await jwtService.signAsync({ sub: driverId });
    adminToken = await jwtService.signAsync({ sub: adminId });
    inactiveToken = await jwtService.signAsync({ sub: inactiveId });
  });

  afterEach(async () => {
    await app.close();
  });

  it('allows @Public() auth & probe routes without Bearer token', async () => {
    authServiceMock.login.mockResolvedValue({
      accessToken: 'jwt-token',
      refreshToken: 'refresh-token',
      user: new UserEntity({
        id: driverId,
        name: 'Driver Dummy',
        email: 'driver@auto.local',
        role: Role.DRIVER,
        isActive: true,
        emailVerified: true,
        roles: ['driver'],
        permissions: ['vehicle.edit.own'],
      }),
    });

    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'driver@auto.local', password: 'Driver123!' })
      .expect(200);

    expect(loginRes.body.user.role).toBe('DRIVER');
    expect(loginRes.body.user.roles).toEqual(['driver']);
    expect(loginRes.body.user.permissions).toEqual(['vehicle.edit.own']);

    await request(app.getHttpServer()).get('/api/v1/rbac-probe/public').expect(200);
  });

  it('rejects unauthenticated and inactive users on protected routes with 401', async () => {
    await request(app.getHttpServer()).get('/api/v1/auth/me').expect(401);

    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${inactiveToken}`)
      .expect(401);
  });

  it('allows authenticated driver on routes without @RequirePermissions and enforces permissions + .own fallback', async () => {
    authServiceMock.getProfile.mockResolvedValue(
      new UserEntity({
        id: driverId,
        name: 'Driver Dummy',
        email: 'driver@auto.local',
        role: Role.DRIVER,
        isActive: true,
        emailVerified: true,
        roles: ['driver'],
        permissions: ['vehicle.edit.own', 'vehicle.identify'],
      }),
    );

    const meRes = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(200);
    expect(meRes.body.role).toBe('DRIVER');
    expect(meRes.body.roles).toEqual(['driver']);

    // No @RequirePermissions() -> passes for authenticated user
    await request(app.getHttpServer())
      .get('/api/v1/rbac-probe/authenticated-only')
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(200);

    // Requires vehicle.edit -> passes via vehicle.edit.own fallback
    await request(app.getHttpServer())
      .get('/api/v1/rbac-probe/vehicle-edit')
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(200);

    // Requires admin.view -> 403 Forbidden for driver, 200 for admin
    await request(app.getHttpServer())
      .get('/api/v1/rbac-probe/admin-only')
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .get('/api/v1/rbac-probe/admin-only')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
  });

  it('reflects updated role/permission immediately after cache invalidation without re-issuing JWT', async () => {
    // Initially driver lacks admin.view -> cached 403
    await request(app.getHttpServer())
      .get('/api/v1/rbac-probe/admin-only')
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(403);

    // Grant admin.view in DB and invalidate cache (same JWT token!)
    prismaMock.user.findUnique.mockImplementation(({ where }: { where: { id: string } }) => {
      if (where.id === driverId) {
        return {
          id: driverId,
          email: 'driver@auto.local',
          name: 'Driver Dummy',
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

    // Without invalidation, cached driver permissions still return 403
    await request(app.getHttpServer())
      .get('/api/v1/rbac-probe/admin-only')
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(403);

    // After invalidateUser, same JWT immediately passes with 200
    rbacCacheService.invalidateUser(driverId);

    await request(app.getHttpServer())
      .get('/api/v1/rbac-probe/admin-only')
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(200);
  });

  it('POST /auth/refresh is @Public(), validates DTO, forwards request metadata, and handles 401', async () => {
    await request(app.getHttpServer()).post('/api/v1/auth/refresh').send({}).expect(400);

    authServiceMock.refresh.mockResolvedValueOnce({
      accessToken: 'new-access-token',
      refreshToken: 'new-refresh-token',
      user: new UserEntity({
        id: driverId,
        name: 'Driver Dummy',
        email: 'driver@auto.local',
        role: Role.DRIVER,
        isActive: true,
        emailVerified: true,
        roles: ['driver'],
        permissions: ['vehicle.view.own'],
      }),
    });

    const okRes = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('User-Agent', 'AUTO-Mobile/1.0')
      .set('X-Forwarded-For', '203.0.113.10, 10.0.0.1')
      .send({ refreshToken: 'raw-refresh-token' })
      .expect(200);

    expect(okRes.body.accessToken).toBe('new-access-token');
    expect(okRes.body.refreshToken).toBe('new-refresh-token');
    expect(authServiceMock.refresh).toHaveBeenCalledWith(
      { refreshToken: 'raw-refresh-token' },
      expect.objectContaining({
        userAgent: 'AUTO-Mobile/1.0',
        ipAddress: '203.0.113.10',
      }),
    );

    authServiceMock.refresh.mockRejectedValueOnce(new UnauthorizedException('Token revoked'));

    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: 'reused-refresh-token' })
      .expect(401);
  });

  it('POST /auth/logout requires Bearer JWT, validates body, and revokes the provided token', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .send({ refreshToken: 'raw-refresh-token' })
      .expect(401);

    await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({})
      .expect(400);

    authServiceMock.logout.mockResolvedValueOnce({
      loggedOut: true,
      message: 'Logout berhasil. Refresh token telah dicabut.',
    });

    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ refreshToken: 'raw-refresh-token' })
      .expect(200);

    expect(res.body.loggedOut).toBe(true);
    expect(authServiceMock.logout).toHaveBeenCalledWith(driverId, {
      refreshToken: 'raw-refresh-token',
    });
  });

  it('POST /auth/logout-all requires Bearer JWT and revokes all user sessions', async () => {
    await request(app.getHttpServer()).post('/api/v1/auth/logout-all').expect(401);

    authServiceMock.logoutAll.mockResolvedValueOnce({
      loggedOut: true,
      revokedCount: 3,
      message: 'Semua sesi perangkat telah dihentikan.',
    });

    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(200);

    expect(res.body).toEqual({
      loggedOut: true,
      revokedCount: 3,
      message: 'Semua sesi perangkat telah dihentikan.',
    });
    expect(authServiceMock.logoutAll).toHaveBeenCalledWith(driverId);
  });
});
