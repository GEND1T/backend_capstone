import { AlertSeverity, AlertSource, MaintenanceType, VehicleHealthStatus } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { MaintenanceService } from '../maintenance/maintenance.service.js';
import { DiagnosticsService } from './diagnostics.service.js';
import { MlAnalyzerService } from './services/ml-analyzer.service.js';
import { RuleEngineService } from './services/rule-engine.service.js';
import { VehicleHealthService } from './services/vehicle-health.service.js';

describe('DiagnosticsService', () => {
  let service: DiagnosticsService;
  const vehicleId = '22222222-2222-4222-8222-222222222222';
  const tripId = '7b5c1a40-2d1a-4c32-9e77-1234567890ab';

  const prismaMock = {
    anomalyAlert: {
      create: vi.fn(),
    },
    tripSession: {
      update: vi.fn(),
    },
  };

  const redisServiceMock = {
    acquireAlertCooldown: vi.fn(),
  };

  const mlAnalyzerMock = {
    analyzeBatch: vi.fn(),
  };

  const maintenanceServiceMock = {
    createAutoTicketIfNotExists: vi.fn(),
  };

  const vehicleHealthServiceMock = {
    recalculate: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    service = new DiagnosticsService(
      prismaMock as unknown as PrismaService,
      redisServiceMock as unknown as RedisService,
      new RuleEngineService(),
      mlAnalyzerMock as unknown as MlAnalyzerService,
      maintenanceServiceMock as unknown as MaintenanceService,
      vehicleHealthServiceMock as unknown as VehicleHealthService,
    );
  });

  it('should deduplicate repeated alerts via Redis cooldown, create auto-maintenance on CRITICAL, and update trip/health', async () => {
    mlAnalyzerMock.analyzeBatch.mockResolvedValue([
      { isAnomaly: false, anomalyScore: 0.1, available: true },
      { isAnomaly: false, anomalyScore: 0.2, available: true },
    ]);
    redisServiceMock.acquireAlertCooldown
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);

    prismaMock.anomalyAlert.create.mockResolvedValue({
      id: 'alert-overheat-1',
      vehicleId,
      tripId,
      source: AlertSource.RULE_ENGINE,
      severity: AlertSeverity.CRITICAL,
      title: 'Indikasi Overheating Mesin Kritis',
      description: 'Coolant 110C',
      metricsSnapshot: { coolantTempC: 110 },
      isAcknowledged: false,
      createdAt: new Date(),
    });
    maintenanceServiceMock.createAutoTicketIfNotExists.mockResolvedValue({ id: 'maint-1' });
    prismaMock.tripSession.update.mockResolvedValue({ id: tripId });
    vehicleHealthServiceMock.recalculate.mockResolvedValue({
      healthScore: 75,
      healthStatus: VehicleHealthStatus.WARNING,
    });

    const result = await service.evaluateTelemetryBatch(vehicleId, tripId, [
      { vehicleId, tripId, coolantTempC: 110 },
      { vehicleId, tripId, coolantTempC: 111 },
    ]);

    expect(result.evaluations).toEqual([
      { isAnomaly: true, anomalyScore: 0.1 },
      { isAnomaly: true, anomalyScore: 0.2 },
    ]);
    expect(result.createdAlerts).toHaveLength(1);
    expect(maintenanceServiceMock.createAutoTicketIfNotExists).toHaveBeenCalledWith(
      expect.objectContaining({
        vehicleId,
        type: MaintenanceType.COOLANT_FLUSH,
        triggeredByAlertId: 'alert-overheat-1',
      }),
    );
    expect(prismaMock.tripSession.update).toHaveBeenCalledWith({
      where: { id: tripId },
      data: { anomalyCount: { increment: 2 } },
    });
    expect(vehicleHealthServiceMock.recalculate).toHaveBeenCalledWith(vehicleId);
  });
});
