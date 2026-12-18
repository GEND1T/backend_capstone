import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';

const VEHICLE_LIVE_KEY_PREFIX = 'vehicle:live:';
const EMAIL_OTP_KEY_PREFIX = 'otp:verify:';
const EMAIL_OTP_ATTEMPTS_KEY_PREFIX = 'otp:attempts:';
const VIN_DECODE_KEY_PREFIX = 'vin:decode:';

export interface VehicleLiveTelemetrySnapshot extends Record<string, any> {
  vehicleId: string;
  status: 'ONLINE';
  updatedAt: string;
}

/**
 * Service wrapper around ioredis for caching real-time OBD-II telemetry snapshots.
 */
@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private readonly client: Redis;

  constructor(private readonly configService: ConfigService) {
    const host = this.configService.get<string>('REDIS_HOST', 'localhost');
    const port = Number(this.configService.get<number>('REDIS_PORT', 6379));

    this.client = new Redis({
      host,
      port,
    });

    this.client.on('connect', () => {
      this.logger.log(`Connected to Redis at ${host}:${port}`);
    });

    this.client.on('error', (error: Error) => {
      this.logger.error(`Redis connection error: ${error.message}`);
    });
  }

  getClient(): Redis {
    return this.client;
  }

  /**
   * Stores the latest vehicle telemetry snapshot and ONLINE status with a TTL.
   */
  async setVehicleLiveTelemetry(
    vehicleId: string,
    payload: Record<string, any>,
    ttlSeconds = 60,
  ): Promise<void> {
    const key = `${VEHICLE_LIVE_KEY_PREFIX}${vehicleId}`;
    const snapshot: VehicleLiveTelemetrySnapshot = {
      ...payload,
      vehicleId,
      status: 'ONLINE',
      updatedAt: new Date().toISOString(),
    };

    await this.client.set(key, JSON.stringify(snapshot), 'EX', ttlSeconds);
  }

  /**
   * Retrieves the latest live telemetry snapshot from Redis, or null if expired/offline.
   */
  async getVehicleLiveTelemetry(vehicleId: string): Promise<VehicleLiveTelemetrySnapshot | null> {
    const key = `${VEHICLE_LIVE_KEY_PREFIX}${vehicleId}`;
    const raw = await this.client.get(key);
    if (!raw) {
      return null;
    }

    try {
      return JSON.parse(raw) as VehicleLiveTelemetrySnapshot;
    } catch (error) {
      this.logger.warn(`Failed to parse Redis live telemetry for ${vehicleId}: ${String(error)}`);
      return null;
    }
  }

  /**
   * Lists all vehicle IDs that currently have an active live telemetry key in Redis.
   */
  async getOnlineVehicleIds(): Promise<string[]> {
    const ids = new Set<string>();
    let cursor = '0';

    do {
      const [nextCursor, keys] = await this.client.scan(
        cursor,
        'MATCH',
        `${VEHICLE_LIVE_KEY_PREFIX}*`,
        'COUNT',
        100,
      );
      cursor = nextCursor;

      for (const key of keys) {
        if (key.startsWith(VEHICLE_LIVE_KEY_PREFIX)) {
          ids.add(key.slice(VEHICLE_LIVE_KEY_PREFIX.length));
        }
      }
    } while (cursor !== '0');

    return Array.from(ids);
  }

  /**
   * Acquires an atomic cooldown lock for a vehicle alert rule using Redis SET ... EX ... NX.
   * Returns true if a new alert may be created, or false if still within cooldown.
   */
  async acquireAlertCooldown(
    vehicleId: string,
    ruleKey: string,
    ttlSeconds = 300,
  ): Promise<boolean> {
    const key = `alert:cooldown:${vehicleId}:${ruleKey}`;
    const result = await this.client.set(key, '1', 'EX', ttlSeconds, 'NX');
    return result === 'OK';
  }

  /**
   * Stores a 6-digit email verification code with a TTL and resets its failure counter.
   */
  async setEmailOtp(email: string, code: string, ttlSeconds: number): Promise<void> {
    await this.client.set(`${EMAIL_OTP_KEY_PREFIX}${email}`, code, 'EX', ttlSeconds);
    await this.client.del(`${EMAIL_OTP_ATTEMPTS_KEY_PREFIX}${email}`);
  }

  async getEmailOtp(email: string): Promise<string | null> {
    return this.client.get(`${EMAIL_OTP_KEY_PREFIX}${email}`);
  }

  async deleteEmailOtp(email: string): Promise<void> {
    await this.client.del(
      `${EMAIL_OTP_KEY_PREFIX}${email}`,
      `${EMAIL_OTP_ATTEMPTS_KEY_PREFIX}${email}`,
    );
  }

  /**
   * Counts a wrong OTP submission so the caller can cap brute-force attempts.
   */
  async registerEmailOtpFailure(email: string, ttlSeconds: number): Promise<number> {
    const key = `${EMAIL_OTP_ATTEMPTS_KEY_PREFIX}${email}`;
    const attempts = await this.client.incr(key);
    if (attempts === 1) {
      await this.client.expire(key, ttlSeconds);
    }
    return attempts;
  }

  /**
   * Sets a one-shot cooldown marker; returns false while the cooldown is still active.
   */
  async acquireCooldown(key: string, ttlSeconds: number): Promise<boolean> {
    const result = await this.client.set(`cooldown:${key}`, '1', 'EX', ttlSeconds, 'NX');
    return result === 'OK';
  }

  /**
   * Retrieves cached external VIN decode result from Redis, or null on miss/error.
   */
  async getVinDecodeCache<T>(vin: string): Promise<T | null> {
    const key = `${VIN_DECODE_KEY_PREFIX}${vin}`;
    try {
      const raw = await this.client.get(key);
      if (!raw) {
        return null;
      }
      return JSON.parse(raw) as T;
    } catch (error) {
      this.logger.warn(`Failed to read VIN decode cache for ${vin}: ${String(error)}`);
      return null;
    }
  }

  /**
   * Stores an external VIN decode result in Redis with TTL (defaults to 24h).
   */
  async setVinDecodeCache(vin: string, payload: unknown, ttlSeconds = 86400): Promise<void> {
    const key = `${VIN_DECODE_KEY_PREFIX}${vin}`;
    const safeTtl = ttlSeconds > 0 ? Math.floor(ttlSeconds) : 86400;
    try {
      await this.client.set(key, JSON.stringify(payload), 'EX', safeTtl);
    } catch (error) {
      this.logger.warn(`Failed to write VIN decode cache for ${vin}: ${String(error)}`);
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client.status === 'end') {
      return;
    }

    try {
      await this.client.quit();
      this.logger.log('Disconnected from Redis gracefully');
    } catch {
      this.client.disconnect();
    }
  }
}
