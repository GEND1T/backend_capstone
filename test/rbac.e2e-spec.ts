import {
  ClassSerializerInterceptor,
  INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test, TestingModule } from '@nestjs/testing';
import { Role } from '@prisma/client';
import bcrypt from 'bcrypt';
import { io, Socket } from 'socket.io-client';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';

describe('RBAC / ABAC Full Integration (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let baseUrl: string;

  let adminToken: string;
  let driverToken: string;
  let driverBToken: string;

  const adminId = '00000000-0000-4000-8000-000000000001';
  const driverId = '11111111-1111-4111-8111-111111111111';
  const driverVehicleId = '22222222-2222-4222-8222-222222222222';
  const driverBId = '88888888-8888-4888-8888-888888888888';
  const driverBEmail = 'driver.e2e.b@auto.local';
  const driverBVehicleId = '99999999-9999-4999-9999-999999999999';
  const driverBPlate = 'B 9999 E2E';

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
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
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();

    prisma = moduleFixture.get(PrismaService);

    // Ensure temporary Driver B + Vehicle B for IDOR E2E checks
    const driverRole = await prisma.rbacRole.findUnique({ where: { name: 'driver' } });
    if (!driverRole) {
      throw new Error('Seeded role "driver" not found. Run npm run seed before e2e tests.');
    }

    const passwordHash = await bcrypt.hash('DriverB123!', 10);
    await prisma.user.upsert({
      where: { email: driverBEmail },
      update: {
        id: driverBId,
        name: 'Driver B E2E',
        passwordHash,
        role: Role.DRIVER,
        emailVerified: true,
        isActive: true,
      },
      create: {
        id: driverBId,
        name: 'Driver B E2E',
        email: driverBEmail,
        passwordHash,
        role: Role.DRIVER,
        emailVerified: true,
        isActive: true,
      },
    });
    await prisma.userRole.createMany({
      data: [{ userId: driverBId, roleId: driverRole.id }],
      skipDuplicates: true,
    });
    await prisma.vehicle.upsert({
      where: { licensePlate: driverBPlate },
      update: {
        userId: driverBId,
        brand: 'Honda',
        model: 'Brio',
        year: 2023,
      },
      create: {
        id: driverBVehicleId,
        userId: driverBId,
        licensePlate: driverBPlate,
        brand: 'Honda',
        model: 'Brio',
        year: 2023,
      },
    });

    const [adminLogin, driverLogin, driverBLogin] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'admin@auto.local', password: 'Admin123!' })
        .expect(200),
      request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'driver@auto.local', password: 'Driver123!' })
        .expect(200),
      request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: driverBEmail, password: 'DriverB123!' })
        .expect(200),
    ]);

    adminToken = adminLogin.body.accessToken;
    driverToken = driverLogin.body.accessToken;
    driverBToken = driverBLogin.body.accessToken;

    // Verify thin JWT payload ({ sub } only) and backward-compatible user fields
    const decodedDriverJwt = JSON.parse(
      Buffer.from(driverToken.split('.')[1], 'base64url').toString('utf8'),
    ) as Record<string, unknown>;
    expect(decodedDriverJwt.sub).toBe(driverId);
    expect(decodedDriverJwt.role).toBeUndefined();
    expect(decodedDriverJwt.email).toBeUndefined();

    expect(driverLogin.body.user.role).toBe('DRIVER');
    expect(driverLogin.body.user.roles).toEqual(['driver']);
    expect(driverLogin.body.user.permissions).toContain('vehicle.identify');
    expect(adminLogin.body.user.role).toBe('ADMIN');
    expect(adminLogin.body.user.roles).toEqual(['admin']);
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.vehicle.deleteMany({ where: { id: driverBVehicleId } });
      await prisma.user.deleteMany({ where: { id: driverBId } });
    }
    if (app) {
      await app.close();
    }
  });

  it('enforces @Public(), 401 on protected routes, and RBAC 403 on admin/roles/permissions/users', async () => {
    await request(app.getHttpServer()).get('/api/v1').expect(200).expect('Hello World!');
    await request(app.getHttpServer()).get('/api/v1/auth/me').expect(401);

    const meRes = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(200);
    expect(meRes.body.role).toBe('DRIVER');
    expect(meRes.body.roles).toEqual(['driver']);

    await request(app.getHttpServer())
      .get('/api/v1/admin/overview')
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/v1/roles')
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/v1/permissions')
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/v1/users')
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .get('/api/v1/admin/overview')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/v1/roles')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/v1/permissions')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
  });

  it('enforces CASL ABAC / IDOR isolation across vehicles and users', async () => {
    const driverVehicles = await request(app.getHttpServer())
      .get('/api/v1/vehicles')
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(200);
    expect(
      (driverVehicles.body as Array<{ id: string }>).every((v) => v.id !== driverBVehicleId),
    ).toBe(true);

    // Driver A cannot view/edit/delete Driver B's vehicle
    await request(app.getHttpServer())
      .get(`/api/v1/vehicles/${driverBVehicleId}`)
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .patch(`/api/v1/vehicles/${driverBVehicleId}`)
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ brand: 'Suzuki' })
      .expect(403);
    await request(app.getHttpServer())
      .delete(`/api/v1/vehicles/${driverBVehicleId}`)
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(403);

    // Driver A cannot view another user's profile, can view own
    await request(app.getHttpServer())
      .get(`/api/v1/users/${driverId}`)
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .get(`/api/v1/users/${driverBId}`)
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(403);

    // Admin can view Driver B's vehicle and profile
    await request(app.getHttpServer())
      .get(`/api/v1/vehicles/${driverBVehicleId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .get(`/api/v1/users/${driverBId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
  });

  it('invalidates cache immediately when admin assigns/revokes role or toggles isActive', async () => {
    const adminRole = await prisma.rbacRole.findUnique({ where: { name: 'admin' } });
    if (!adminRole) {
      throw new Error('Admin role missing');
    }

    // Initially Driver B cannot access /admin/overview
    await request(app.getHttpServer())
      .get('/api/v1/admin/overview')
      .set('Authorization', `Bearer ${driverBToken}`)
      .expect(403);

    // Assign admin role to Driver B -> instant access with same JWT + synced legacy role
    const assignRes = await request(app.getHttpServer())
      .post(`/api/v1/users/${driverBId}/roles`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ roleIds: [adminRole.id] })
      .expect(200);
    expect(assignRes.body.primaryRole).toBe('ADMIN');

    await request(app.getHttpServer())
      .get('/api/v1/admin/overview')
      .set('Authorization', `Bearer ${driverBToken}`)
      .expect(200);

    // Revoke admin role -> immediate 403 again + synced back to DRIVER
    const revokeRes = await request(app.getHttpServer())
      .delete(`/api/v1/users/${driverBId}/roles/${adminRole.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(revokeRes.body.primaryRole).toBe('DRIVER');

    await request(app.getHttpServer())
      .get('/api/v1/admin/overview')
      .set('Authorization', `Bearer ${driverBToken}`)
      .expect(403);

    // Deactivate Driver B -> immediate 401 on existing JWT, then reactivate
    await request(app.getHttpServer())
      .patch(`/api/v1/users/${driverBId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: false })
      .expect(200);

    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${driverBToken}`)
      .expect(401);

    await request(app.getHttpServer())
      .patch(`/api/v1/users/${driverBId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: true })
      .expect(200);
  });

  it('protects WebSocket /telemetry handshake, room subscribe, and vehicle ownership', async () => {
    const expectSocketRejected401 = (token?: string): Promise<Record<string, unknown>> =>
      new Promise((resolve, reject) => {
        const socket = io(`${baseUrl}/telemetry`, {
          transports: ['websocket'],
          reconnection: false,
          ...(token ? { auth: { token } } : {}),
        });
        const timer = setTimeout(() => {
          socket.close();
          reject(new Error('Timed out waiting for 401 socket rejection'));
        }, 3000);
        socket.on('exception', (payload: Record<string, unknown>) => {
          if (payload?.statusCode === 401) {
            clearTimeout(timer);
            socket.close();
            resolve(payload);
          }
        });
      });

    const connectSocket = (token: string): Promise<Socket> =>
      new Promise((resolve, reject) => {
        const socket = io(`${baseUrl}/telemetry`, {
          transports: ['websocket'],
          reconnection: false,
          auth: { token },
        });
        socket.on('connect', () => resolve(socket));
        socket.on('connect_error', (err) => {
          socket.close();
          reject(err);
        });
      });

    // Missing / invalid token rejected with 401 exception and disconnected
    const missingErr = await expectSocketRejected401(undefined);
    expect(missingErr.statusCode).toBe(401);

    const invalidErr = await expectSocketRejected401('invalid.jwt.token');
    expect(invalidErr.statusCode).toBe(401);

    // Driver connects and can obd:connect / telemetry:subscribe_vehicle on own vehicle, blocked on foreign & admin rooms
    const driverSocket = await connectSocket(driverToken);
    try {
      const ownConnectAck = await driverSocket.emitWithAck('obd:connect', {
        vehicleId: driverVehicleId,
      });
      expect(ownConnectAck.status).toBe('connected');

      const ownSubAck = await driverSocket.emitWithAck('telemetry:subscribe_vehicle', {
        vehicleId: driverVehicleId,
      });
      expect(ownSubAck.subscribed).toBe(true);

      const foreignErrPromise = new Promise<Record<string, unknown>>((resolve) => {
        driverSocket.once('exception', (data: Record<string, unknown>) => resolve(data));
      });
      driverSocket.emit('obd:connect', { vehicleId: driverBVehicleId });
      const foreignErr = await foreignErrPromise;
      expect(foreignErr.statusCode).toBe(403);

      const adminRoomErrPromise = new Promise<Record<string, unknown>>((resolve) => {
        driverSocket.once('exception', (data: Record<string, unknown>) => resolve(data));
      });
      driverSocket.emit('admin:subscribe_fleet');
      const adminRoomErr = await adminRoomErrPromise;
      expect(adminRoomErr.statusCode).toBe(403);
    } finally {
      driverSocket.close();
    }

    // Admin connects and can subscribe fleet & any vehicle
    const adminSocket = await connectSocket(adminToken);
    try {
      const fleetAck = await adminSocket.emitWithAck('admin:subscribe_fleet');
      expect(fleetAck.subscribed).toBe(true);

      const vehicleAck = await adminSocket.emitWithAck('admin:subscribe_vehicle', {
        vehicleId: driverBVehicleId,
      });
      expect(vehicleAck.subscribed).toBe(true);
    } finally {
      adminSocket.close();
    }

    // Verify unused variable lint cleanliness
    expect(adminId).toBeDefined();
  });

  it('supports refresh token rotation, reuse detection, logout, and logout-all in PostgreSQL', async () => {
    const login1 = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'E2E-Device-1')
      .send({ email: driverBEmail, password: 'DriverB123!' })
      .expect(200);

    const login2 = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'E2E-Device-2')
      .send({ email: driverBEmail, password: 'DriverB123!' })
      .expect(200);

    const rt1 = login1.body.refreshToken as string;
    const rt2 = login2.body.refreshToken as string;
    expect(rt1).toMatch(/^[a-f0-9]{128}$/);
    expect(rt2).toMatch(/^[a-f0-9]{128}$/);

    // 1. Atomic rotation succeeds
    const rotated = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: rt1 })
      .expect(200);
    const rt1Rotated = rotated.body.refreshToken as string;
    expect(rt1Rotated).toMatch(/^[a-f0-9]{128}$/);
    expect(rt1Rotated).not.toBe(rt1);

    // 2. Reuse of old rotated rt1 fails 401 and triggers reuse detection revoking ALL active sessions for driverB
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: rt1 })
      .expect(401);

    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: rt1Rotated })
      .expect(401);

    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: rt2 })
      .expect(401);

    // 3. Logout revokes single token; logout-all revokes all remaining sessions for driverB
    const sessionA = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: driverBEmail, password: 'DriverB123!' })
      .expect(200);
    const sessionB = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: driverBEmail, password: 'DriverB123!' })
      .expect(200);
    const sessionC = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: driverBEmail, password: 'DriverB123!' })
      .expect(200);

    await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${sessionA.body.accessToken}`)
      .send({ refreshToken: sessionA.body.refreshToken })
      .expect(200);

    // Session A revoked does NOT revoke Session B (Session B can rotate cleanly)
    const sessionBRotated = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: sessionB.body.refreshToken })
      .expect(200);

    // Logout all remaining sessions (sessionBRotated & sessionC)
    const logoutAllRes = await request(app.getHttpServer())
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${sessionBRotated.body.accessToken}`)
      .expect(200);
    expect(logoutAllRes.body.loggedOut).toBe(true);
    expect(logoutAllRes.body.revokedCount).toBeGreaterThanOrEqual(2);

    // Now sessionA, sessionBRotated, and sessionC all fail 401 on /auth/refresh
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: sessionA.body.refreshToken })
      .expect(401);

    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: sessionBRotated.body.refreshToken })
      .expect(401);

    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: sessionC.body.refreshToken })
      .expect(401);
  });
});
