import { getQueueToken } from '@nestjs/bullmq';
import { Test, TestingModule } from '@nestjs/testing';
import { WsException } from '@nestjs/websockets';
import { Socket } from 'socket.io';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RedisService } from '../../../core/redis/redis.service.js';
import { TELEMETRY_EVENTS, TELEMETRY_JOBS, TELEMETRY_QUEUE, TELEMETRY_ROOMS } from '../telemetry.constants.js';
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

  const roomEmitMock = vi.fn();
  const serverToMock = vi.fn(() => ({ emit: roomEmitMock }));

  const vehicleId = '550e8400-e29b-41d4-a716-446655440000';

  const emitMock = vi.fn();
  const joinMock = vi.fn().mockResolvedValue(undefined);

  const createSocketMock = () =>
    ({
      id: 'socket-123',
      data: {},
      emit: emitMock,
      join: joinMock,
    }) as unknown as Socket;

  beforeEach(async () => {
    vi.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TelemetryGateway,
        { provide: RedisService, useValue: redisServiceMock },
        { provide: getQueueToken(TELEMETRY_QUEUE), useValue: queueMock },
      ],
    }).compile();

    gateway = module.get<TelemetryGateway>(TelemetryGateway);
    gateway.server = { to: serverToMock } as unknown as TelemetryGateway['server'];
  });

  it('should register metadata and emit obd:connected on obd:connect', async () => {
    const client = createSocketMock();

    const response = await gateway.handleObdConnect(client, { vehicleId });

    expect(client.data.vehicleId).toBe(vehicleId);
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

  it('should validate payload and throw WsException for invalid obd:telemetry', async () => {
    const client = createSocketMock();

    await expect(
      gateway.handleObdTelemetry(client, { vehicleId: 'not-a-uuid', engineRpm: 99999 }),
    ).rejects.toThrow(WsException);
  });

  it('should update Redis, broadcast telemetry:live, and queue job on valid obd:telemetry', async () => {
    const client = createSocketMock();
    redisServiceMock.setVehicleLiveTelemetry.mockResolvedValue(undefined);
    queueMock.add.mockResolvedValue({ id: 'job-10' });

    const payload = {
      vehicleId,
      engineRpm: 2500,
      vehicleSpeedKmh: 65,
      coolantTempC: 90,
    };

    const result = await gateway.handleObdTelemetry(client, payload);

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

  it('should join vehicle room and emit cached Redis snapshot on admin:subscribe_vehicle', async () => {
    const client = createSocketMock();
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
});
