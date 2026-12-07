import { AlertSeverity, VehicleHealthStatus } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../../core/prisma/prisma.service.js';
import { VehicleHealthService } from './vehicle-health.service.js';

describe('VehicleHealthService', () => {
  let service: VehicleHealthService;
  const vehicleId = '22222222-2222-4222-8222-222222222222';

  const prismaMock = {
    anomalyAlert: {
      findMany: vi.fn(),
    },
    dtcLog: {
      count: vi.fn(),
    },
    vehicle: {
      update: vi.fn(),
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    service = new VehicleHealthService(prismaMock as unknown as PrismaService);
  });

  it('should map score >= 80 to NORMAL, 50-79 to WARNING, and < 50 to CRITICAL clamped 0-100', async () => {
    // 100 - 15 (HIGH) = 85 -> NORMAL
    prismaMock.anomalyAlert.findMany.mockResolvedValueOnce([{ severity: AlertSeverity.HIGH }]);
    prismaMock.dtcLog.count.mockResolvedValueOnce(0);
    await expect(service.recalculate(vehicleId)).resolves.toEqual({
      healthScore: 85,
      healthStatus: VehicleHealthStatus.NORMAL,
    });

    // 100 - 25 (CRITICAL) - 15 (DTC) = 60 -> WARNING
    prismaMock.anomalyAlert.findMany.mockResolvedValueOnce([{ severity: AlertSeverity.CRITICAL }]);
    prismaMock.dtcLog.count.mockResolvedValueOnce(1);
    await expect(service.recalculate(vehicleId)).resolves.toEqual({
      healthScore: 60,
      healthStatus: VehicleHealthStatus.WARNING,
    });

    // 100 - 25*4 - 15*2 = clamped to 0 -> CRITICAL
    prismaMock.anomalyAlert.findMany.mockResolvedValueOnce([
      { severity: AlertSeverity.CRITICAL },
      { severity: AlertSeverity.CRITICAL },
      { severity: AlertSeverity.CRITICAL },
      { severity: AlertSeverity.CRITICAL },
    ]);
    prismaMock.dtcLog.count.mockResolvedValueOnce(2);
    await expect(service.recalculate(vehicleId)).resolves.toEqual({
      healthScore: 0,
      healthStatus: VehicleHealthStatus.CRITICAL,
    });
  });
});
