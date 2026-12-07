import { Job } from 'bullmq';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../../core/prisma/prisma.service.js';
import { TelemetryProcessor } from './telemetry.processor.js';
import { TELEMETRY_JOBS } from '../telemetry.constants.js';

describe('TelemetryProcessor', () => {
  let processor: TelemetryProcessor;

  const prismaMock = {
    vehicle: {
      findMany: vi.fn(),
      update: vi.fn(),
    },
    tripSession: {
      findMany: vi.fn(),
    },
    telemetryLog: {
      createMany: vi.fn(),
    },
  };

  const vehicleId = '550e8400-e29b-41d4-a716-446655440000';
  const tripId = '7b5c1a40-2d1a-4c32-9e77-1234567890ab';

  beforeEach(() => {
    vi.clearAllMocks();
    processor = new TelemetryProcessor(prismaMock as unknown as PrismaService);
  });

  it('should persist ingest-single job and update vehicle lastSeenAt', async () => {
    const recordedAt = '2026-12-04T03:10:00.000Z';
    prismaMock.vehicle.findMany.mockResolvedValue([{ id: vehicleId }]);
    prismaMock.tripSession.findMany.mockResolvedValue([{ id: tripId, vehicleId }]);
    prismaMock.telemetryLog.createMany.mockResolvedValue({ count: 1 });
    prismaMock.vehicle.update.mockResolvedValue({ id: vehicleId });

    const job = {
      id: 'job-1',
      name: TELEMETRY_JOBS.INGEST_SINGLE,
      data: {
        vehicleId,
        tripId,
        recordedAt,
        engineRpm: 2100,
        vehicleSpeedKmh: 55,
      },
    } as unknown as Job;

    const result = await processor.process(job);

    expect(result).toEqual({ inserted: 1 });
    expect(prismaMock.telemetryLog.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          vehicleId,
          tripId,
          engineRpm: 2100,
          vehicleSpeedKmh: 55,
          recordedAt: new Date(recordedAt),
        }),
      ],
    });
    expect(prismaMock.vehicle.update).toHaveBeenCalledWith({
      where: { id: vehicleId },
      data: { lastSeenAt: new Date(recordedAt) },
    });
  });

  it('should skip unknown vehicles without crashing worker', async () => {
    prismaMock.vehicle.findMany.mockResolvedValue([]);

    const job = {
      id: 'job-2',
      name: TELEMETRY_JOBS.INGEST_BATCH,
      data: {
        logs: [{ vehicleId, engineRpm: 1500 }],
      },
    } as unknown as Job;

    const result = await processor.process(job);

    expect(result).toEqual({ inserted: 0 });
    expect(prismaMock.telemetryLog.createMany).not.toHaveBeenCalled();
  });
});
