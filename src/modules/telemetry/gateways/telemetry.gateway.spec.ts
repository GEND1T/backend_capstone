import { getQueueToken } from '@nestjs/bullmq';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { WsException } from '@nestjs/websockets';
import { Role } from '@prisma/client';
import { Socket } from 'socket.io';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CaslAbilityFactory } from '../../../common/casl/casl-ability.factory.js';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../../../core/prisma/prisma.service.js';
import { RbacCacheService } from '../../../core/rbac/rbac-cache.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import {
  TELEMETRY_EVENTS,
  TELEMETRY_JOBS,
  TELEMETRY_QUEUE,
  TELEMETRY_ROOMS,
} from '../telemetry.constants.js';
import { TelemetryGateway } from './telemetry.gateway.js';

describe('TelemetryGateway', () => {
  let gateway: TelemetryGateway;

  const redisServiceMock = {
    setVehicleLiveTelemetry: vi.fn(),
    getVehicleLiveTelemetry: vi.fn(),
  };

  const queueMock = {
    add: vi.fn(),
  };

  const jwtServiceMock = {
    verifyAsync: vi.fn(),
  };

  const prismaMock = {
    user: {
      findUnique: vi.fn(),
    },
    vehicle: {
      findUnique: vi.fn(),
    },
  };

  const roomEmitMock = vi.fn();
  const serverToMock = vi.fn(() => ({ emit: roomEmitMock }));

  const vehicleId = '550e8400-e29b-41d4-a716-446655440000';
  const foreignVehicleId = '660e8400-e29b-41d4-a716-446655440001';

  const driverUser: AuthenticatedUser = {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'driver@auto.local',
    name: 'Driver',
    role: Role.DRIVER,
    isActive: true,
    roles: ['driver'],
    permissions: ['telemetry.view.own', 'telemetry.ingest.own'],
  };

  const adminUser: AuthenticatedUser = {
    id: '00000000-0000-4000-8000-000000000001',
    email: 'admin@auto.local',
    name: 'Admin',
    role: Role.ADMIN,
    isActive: true,
    roles: ['admin'],
    permissions: ['all.manage', 'admin.view', 'telemetry.view', 'telemetry.ingest'],
  };

  const emitMock = vi.fn();
  const joinMock = vi.fn().mockResolvedValue(undefined);
  const disconnectMock = vi.fn();

  const createSocketMock = (options?: {
    user?: AuthenticatedUser;
    authToken?: string;
    authHeader?: string;
  }) =>
    ({
      id: 'socket-123',
      handshake: {
        auth: options?.authToken !== undefined ? { token: options.authToken } : {},
        headers: options?.authHeader !== undefined ? { authorization: options.authHeader } : {},
      },
      data: options?.user
        ? { user: options.user, authorizedVehicleIds: new Set<string>() }
        : {},
      emit: emitMock,
      join: joinMock,
      disconnect: disconnectMock,
    }) as unknown as Socket;

  beforeEach(async () => {
    vi.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TelemetryGateway,
        RbacCacheService,
        CaslAbilityFactory,
        { provide: RedisService, useValue: redisServiceMock },
        { provide: getQueueToken(TELEMETRY_QUEUE), useValue: queueMock },
        { provide: JwtService, useValue: jwtServiceMock },
        { provide: PrismaService, useValue: prismaMock },
      ],
    }).compile();

    gateway = module.get<TelemetryGateway>(TelemetryGateway);
    gateway.server = { to: serverToMock } as unknown as TelemetryGateway['server'];
  });

  describe('handleConnection (JWT Handshake Auth)', () => {
    it('rejects connection when token is missing', async () => {
      const client = createSocketMock();

      await gateway.handleConnection(client);

      expect(emitMock).toHaveBeenCalledWith(
        'exception',
        expect.objectContaining({ statusCode: 401 }),
      );
      expect(disconnectMock).toHaveBeenCalledWith(true);
    });

    it('rejects connection when JWT verification fails', async () => {
      const client = createSocketMock({ authToken: 'invalid-jwt' });
      jwtServiceMock.verifyAsync.mockRejectedValue(new Error('invalid signature'));

      await gateway.handleConnection(client);

      expect(disconnectMock).toHaveBeenCalledWith(true);
    });

    it('accepts thin { sub } handshake.auth.token and attaches RBAC user metadata + authorizedVehicleIds', async () => {
      const client = createSocketMock({ authToken: 'valid-driver-jwt' });
      jwtServiceMock.verifyAsync.mockResolvedValue({ sub: driverUser.id });
      prismaMock.user.findUnique.mockResolvedValue({
        id: driverUser.id,
        email: driverUser.email,
        name: driverUser.name,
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
      });

      await gateway.handleConnection(client);

      expect(disconnectMock).not.toHaveBeenCalled();
      expect((client.data as { user?: AuthenticatedUser }).user).toEqual(driverUser);
      expect(
        (client.data as { authorizedVehicleIds?: Set<string> }).authorizedVehicleIds,
      ).toBeInstanceOf(Set);
    });

    it('rejects connection when user isActive is false', async () => {
      const client = createSocketMock({ authToken: 'disabled-driver-jwt' });
      jwtServiceMock.verifyAsync.mockResolvedValue({ sub: driverUser.id });
      prismaMock.user.findUnique.mockResolvedValue({
        ...driverUser,
        isActive: false,
        userRoles: [],
      });

      await gateway.handleConnection(client);

      expect(emitMock).toHaveBeenCalledWith(
        'exception',
        expect.objectContaining({ statusCode: 401 }),
      );
      expect(disconnectMock).toHaveBeenCalledWith(true);
    });

    it('accepts fallback Authorization Bearer header', async () => {
      const client = createSocketMock({ authHeader: 'Bearer header-admin-jwt' });
      jwtServiceMock.verifyAsync.mockResolvedValue({ sub: adminUser.id });
      prismaMock.user.findUnique.mockResolvedValue({
        id: adminUser.id,
        email: adminUser.email,
        name: adminUser.name,
        role: Role.ADMIN,
        isActive: true,
        userRoles: [
          {
            role: {
              name: 'admin',
              rolePermissions: [
                { permission: { name: 'all.manage' } },
                { permission: { name: 'admin.view' } },
                { permission: { name: 'telemetry.view' } },
                { permission: { name: 'telemetry.ingest' } },
              ],
            },
          },
        ],
      });

      await gateway.handleConnection(client);

      expect(jwtServiceMock.verifyAsync).toHaveBeenCalledWith('header-admin-jwt');
      expect((client.data as { user?: AuthenticatedUser }).user).toEqual(adminUser);
    });
  });

  describe('OBD events & action-scoped CASL vehicle ownership', () => {
    it('registers metadata, caches ingest:<vehicleId>, and emits obd:connected for vehicle owner', async () => {
      const client = createSocketMock({ user: driverUser });
      prismaMock.vehicle.findUnique.mockResolvedValue({ id: vehicleId, userId: driverUser.id });

      const response = await gateway.handleObdConnect(client, { vehicleId });

      expect(client.data.vehicleId).toBe(vehicleId);
      expect(joinMock).toHaveBeenCalledWith(TELEMETRY_ROOMS.ownerVehicle(vehicleId));
      expect(
        (client.data as { authorizedVehicleIds: Set<string> }).authorizedVehicleIds.has(
          `ingest:${vehicleId}`,
        ),
      ).toBe(true);
      expect(emitMock).toHaveBeenCalledWith(
        TELEMETRY_EVENTS.OBD_CONNECTED,
        expect.objectContaining({
          status: 'connected',
          vehicleId,
          socketId: 'socket-123',
        }),
      );
      expect(response.vehicleId).toBe(vehicleId);
    });

    it('throws WsException when DRIVER connects to a vehicle owned by another user', async () => {
      const client = createSocketMock({ user: driverUser });
      prismaMock.vehicle.findUnique.mockResolvedValue({
        id: foreignVehicleId,
        userId: 'other-driver-uuid',
      });

      await expect(
        gateway.handleObdConnect(client, { vehicleId: foreignVehicleId }),
      ).rejects.toThrow(WsException);
    });

    it('does not let cached view:<vehicleId> bypass ingest permission check', async () => {
      const viewOnlyDriver: AuthenticatedUser = {
        ...driverUser,
        permissions: ['telemetry.view.own'],
      };
      const client = createSocketMock({ user: viewOnlyDriver });
      (client.data as { authorizedVehicleIds: Set<string> }).authorizedVehicleIds.add(
        `view:${vehicleId}`,
      );

      await expect(
        gateway.handleObdTelemetry(client, { vehicleId, engineRpm: 2000 }),
      ).rejects.toThrow(WsException);
    });

    it('validates payload and throws WsException for invalid obd:telemetry', async () => {
      const client = createSocketMock({ user: driverUser });

      await expect(
        gateway.handleObdTelemetry(client, { vehicleId: 'not-a-uuid', engineRpm: 99999 }),
      ).rejects.toThrow(WsException);
    });

    it('reuses cached ingest:<vehicleId> without extra DB query and updates Redis/WS/BullMQ on valid obd:telemetry', async () => {
      const client = createSocketMock({ user: driverUser });
      (client.data as { authorizedVehicleIds: Set<string> }).authorizedVehicleIds.add(
        `ingest:${vehicleId}`,
      );
      redisServiceMock.setVehicleLiveTelemetry.mockResolvedValue(undefined);
      queueMock.add.mockResolvedValue({ id: 'job-10' });

      const payload = {
        vehicleId,
        engineRpm: 2500,
        vehicleSpeedKmh: 65,
        coolantTempC: 90,
      };

      const result = await gateway.handleObdTelemetry(client, payload);

      expect(prismaMock.vehicle.findUnique).not.toHaveBeenCalled();
      expect(result.accepted).toBe(true);
      expect(redisServiceMock.setVehicleLiveTelemetry).toHaveBeenCalledWith(
        vehicleId,
        expect.objectContaining({ vehicleId, engineRpm: 2500 }),
      );
      expect(serverToMock).toHaveBeenCalledWith([
        TELEMETRY_ROOMS.vehicle(vehicleId),
        TELEMETRY_ROOMS.FLEET,
      ]);
      expect(roomEmitMock).toHaveBeenCalledWith(
        TELEMETRY_EVENTS.TELEMETRY_LIVE,
        expect.objectContaining({ vehicleId, engineRpm: 2500, status: 'ONLINE' }),
      );
      expect(queueMock.add).toHaveBeenCalledWith(
        TELEMETRY_JOBS.INGEST_SINGLE,
        expect.objectContaining({ vehicleId, engineRpm: 2500 }),
        { removeOnComplete: true, removeOnFail: 100 },
      );
    });
  });

  describe('Vehicle & Admin Subscriptions (CASL RBAC/ABAC)', () => {
    it('allows DRIVER to subscribe to own vehicle via telemetry:subscribe_vehicle and blocks foreign vehicle', async () => {
      const client = createSocketMock({ user: driverUser });
      prismaMock.vehicle.findUnique.mockResolvedValueOnce({ id: vehicleId, userId: driverUser.id });
      redisServiceMock.getVehicleLiveTelemetry.mockResolvedValue(null);

      const ok = await gateway.handleSubscribeVehicle(client, { vehicleId });
      expect(ok).toEqual({
        subscribed: true,
        room: TELEMETRY_ROOMS.vehicle(vehicleId),
        hasCachedData: false,
      });
      expect(
        (client.data as { authorizedVehicleIds: Set<string> }).authorizedVehicleIds.has(
          `view:${vehicleId}`,
        ),
      ).toBe(true);

      // Subsequent subscribe reuses cached view:<vehicleId> without extra DB call
      await gateway.handleSubscribeVehicle(client, { vehicleId });
      expect(prismaMock.vehicle.findUnique).toHaveBeenCalledTimes(1);

      // Foreign vehicle rejected
      prismaMock.vehicle.findUnique.mockResolvedValueOnce({
        id: foreignVehicleId,
        userId: 'other-driver-uuid',
      });
      await expect(
        gateway.handleSubscribeVehicle(client, { vehicleId: foreignVehicleId }),
      ).rejects.toThrow(WsException);
    });

    it('blocks DRIVER from admin:subscribe_fleet and admin:subscribe_vehicle with WsException', async () => {
      const client = createSocketMock({ user: driverUser });

      await expect(gateway.handleAdminSubscribeFleet(client)).rejects.toThrow(WsException);
      await expect(
        gateway.handleAdminSubscribeVehicle(client, { vehicleId }),
      ).rejects.toThrow(WsException);
    });

    it('allows ADMIN to join vehicle room and emits cached Redis snapshot on admin:subscribe_vehicle', async () => {
      const client = createSocketMock({ user: adminUser });
      const cached = { vehicleId, status: 'ONLINE', engineRpm: 1900 };
      redisServiceMock.getVehicleLiveTelemetry.mockResolvedValue(cached);

      const res = await gateway.handleAdminSubscribeVehicle(client, { vehicleId });

      expect(joinMock).toHaveBeenCalledWith(TELEMETRY_ROOMS.vehicle(vehicleId));
      expect(emitMock).toHaveBeenCalledWith(TELEMETRY_EVENTS.TELEMETRY_LIVE, cached);
      expect(res).toEqual({
        subscribed: true,
        room: TELEMETRY_ROOMS.vehicle(vehicleId),
        hasCachedData: true,
      });
    });

    it('allows ADMIN to subscribe fleet stream on admin:subscribe_fleet', async () => {
      const client = createSocketMock({ user: adminUser });

      const res = await gateway.handleAdminSubscribeFleet(client);

      expect(joinMock).toHaveBeenCalledWith(TELEMETRY_ROOMS.FLEET);
      expect(res).toEqual({
        subscribed: true,
        room: TELEMETRY_ROOMS.FLEET,
      });
    });

    it('emits anomaly:alert to admin rooms and connected vehicle owner room', () => {
      const alertPayload = { id: 'alert-1', vehicleId, severity: 'CRITICAL' };

      gateway.emitAnomalyAlert(vehicleId, alertPayload);

      expect(serverToMock).toHaveBeenCalledWith([
        TELEMETRY_ROOMS.vehicle(vehicleId),
        TELEMETRY_ROOMS.FLEET,
        TELEMETRY_ROOMS.ownerVehicle(vehicleId),
      ]);
      expect(roomEmitMock).toHaveBeenCalledWith(TELEMETRY_EVENTS.ANOMALY_ALERT, alertPayload);
    });
  });
});
