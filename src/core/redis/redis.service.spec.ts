import { ConfigService } from '@nestjs/config';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const redisClientMock = {
  status: 'ready',
  on: vi.fn(),
  set: vi.fn(),
  get: vi.fn(),
  scan: vi.fn(),
  quit: vi.fn(),
  disconnect: vi.fn(),
};

vi.mock('ioredis', () => ({
  Redis: vi.fn(function () {
    return redisClientMock;
  }),
}));

const { RedisService } = await import('./redis.service.js');

describe('RedisService', () => {
  let service: InstanceType<typeof RedisService>;

  const configServiceMock = {
    get: vi.fn((key: string, defaultValue: unknown) => {
      if (key === 'REDIS_HOST') return 'localhost';
      if (key === 'REDIS_PORT') return 6379;
      return defaultValue;
    }),
  } as unknown as ConfigService;

  beforeEach(() => {
    vi.clearAllMocks();
    redisClientMock.status = 'ready';
    service = new RedisService(configServiceMock);
  });

  it('should store live telemetry with ONLINE status and TTL 60 seconds', async () => {
    redisClientMock.set.mockResolvedValue('OK');

    await service.setVehicleLiveTelemetry('v-1', { engineRpm: 2400 });

    expect(redisClientMock.set).toHaveBeenCalledWith(
      'vehicle:live:v-1',
      expect.any(String),
      'EX',
      60,
    );
    const saved = JSON.parse(redisClientMock.set.mock.calls[0][1] as string);
    expect(saved.vehicleId).toBe('v-1');
    expect(saved.status).toBe('ONLINE');
    expect(saved.engineRpm).toBe(2400);
  });

  it('should return null when live key does not exist', async () => {
    redisClientMock.get.mockResolvedValue(null);

    const result = await service.getVehicleLiveTelemetry('v-1');
    expect(result).toBeNull();
  });

  it('should return online vehicle IDs from SCAN cursor', async () => {
    redisClientMock.scan
      .mockResolvedValueOnce(['5', ['vehicle:live:v-1', 'vehicle:live:v-2']])
      .mockResolvedValueOnce(['0', ['vehicle:live:v-2', 'vehicle:live:v-3']]);

    const ids = await service.getOnlineVehicleIds();

    expect(ids).toEqual(['v-1', 'v-2', 'v-3']);
  });

  it('should close redis client gracefully onModuleDestroy', async () => {
    redisClientMock.quit.mockResolvedValue('OK');

    await service.onModuleDestroy();

    expect(redisClientMock.quit).toHaveBeenCalled();
  });

  it('should acquire alert cooldown atomically with EX and NX', async () => {
    redisClientMock.set.mockResolvedValueOnce('OK').mockResolvedValueOnce(null);

    const first = await service.acquireAlertCooldown('v-1', 'COOLANT_OVERHEAT_CRITICAL', 300);
    const second = await service.acquireAlertCooldown('v-1', 'COOLANT_OVERHEAT_CRITICAL', 300);

    expect(first).toBe(true);
    expect(second).toBe(false);
    expect(redisClientMock.set).toHaveBeenCalledWith(
      'alert:cooldown:v-1:COOLANT_OVERHEAT_CRITICAL',
      '1',
      'EX',
      300,
      'NX',
    );
  });
});
