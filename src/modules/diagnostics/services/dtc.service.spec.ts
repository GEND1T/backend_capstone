import { AlertSeverity, AlertSource, MaintenanceType, VehicleHealthStatus } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CaslAbilityFactory } from '../../../common/casl/casl-ability.factory.js';
import { PrismaService } from '../../../core/prisma/prisma.service.js';
import { MaintenanceService } from '../../maintenance/maintenance.service.js';
import { DtcService } from './dtc.service.js';
import { VehicleHealthService } from './vehicle-health.service.js';

describe('DtcService', () => {
  let service: DtcService;

  const vehicleId = '22222222-2222-4222-8222-222222222222';
  const dtcId = '33333333-3333-4333-8333-333333333333';

  const prismaMock = {
    vehicle: {
      findUnique: vi.fn(),
    },
    dtcLog: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    anomalyAlert: {
      create: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
    },
  };

  const maintenanceServiceMock = {
    createAutoTicketIfNotExists: vi.fn(),
  };

  const vehicleHealthServiceMock = {
    recalculate: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    service = new DtcService(
      prismaMock as unknown as PrismaService,
      maintenanceServiceMock as unknown as MaintenanceService,
      vehicleHealthServiceMock as unknown as VehicleHealthService,
      new CaslAbilityFactory(),
    );
  });

  it('should deduplicate already-active DTC codes, create alerts + tickets for new codes, and recalculate health', async () => {
    prismaMock.vehicle.findUnique.mockResolvedValue({ id: vehicleId });
    prismaMock.dtcLog.findMany
      .mockResolvedValueOnce([{ code: 'P0300' }]) // existing unresolved
      .mockResolvedValueOnce([
        {
          id: dtcId,
          vehicleId,
          code: 'P0300',
          description: 'Misfire',
          isResolved: false,
          detectedAt: new Date(),
          resolvedAt: null,
        },
        {
          id: '44444444-4444-4444-8444-444444444444',
          vehicleId,
          code: 'P9999',
          description: 'Unknown',
          isResolved: false,
          detectedAt: new Date(),
          resolvedAt: null,
        },
      ]);
    prismaMock.dtcLog.create.mockResolvedValue({ id: '44444444-4444-4444-8444-444444444444' });
    prismaMock.anomalyAlert.create.mockResolvedValue({ id: 'alert-dtc-1' });
    maintenanceServiceMock.createAutoTicketIfNotExists.mockResolvedValue({ id: 'ticket-1' });
    vehicleHealthServiceMock.recalculate.mockResolvedValue({
      healthScore: 55,
      healthStatus: VehicleHealthStatus.WARNING,
    });

    const res = await service.syncDtc({
      vehicleId,
      codes: ['p0300', 'P9999'],
    });

    expect(res.newCodes).toEqual(['P9999']);
    expect(prismaMock.dtcLog.create).toHaveBeenCalledTimes(1);
    expect(prismaMock.anomalyAlert.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        vehicleId,
        source: AlertSource.OBD_DTC,
        severity: AlertSeverity.HIGH,
        title: 'Kode Error ECU: P9999',
      }),
    });
    expect(maintenanceServiceMock.createAutoTicketIfNotExists).toHaveBeenCalledWith(
      expect.objectContaining({
        vehicleId,
        type: MaintenanceType.ECU_DIAGNOSTIC,
        triggeredByAlertId: 'alert-dtc-1',
      }),
    );
    expect(res.healthScore).toBe(55);
  });

  it('should resolve DTC log and recalculate vehicle healthScore', async () => {
    prismaMock.dtcLog.findUnique.mockResolvedValue({
      id: dtcId,
      vehicleId,
      code: 'P0300',
      description: 'Misfire',
      isResolved: false,
      detectedAt: new Date(),
      resolvedAt: null,
    });
    prismaMock.dtcLog.update.mockResolvedValue({
      id: dtcId,
      vehicleId,
      code: 'P0300',
      description: 'Misfire',
      isResolved: true,
      detectedAt: new Date(),
      resolvedAt: new Date(),
    });
    vehicleHealthServiceMock.recalculate.mockResolvedValue({
      healthScore: 100,
      healthStatus: VehicleHealthStatus.NORMAL,
    });

    const result = await service.resolveDtc(dtcId);

    expect(prismaMock.dtcLog.update).toHaveBeenCalledWith({
      where: { id: dtcId },
      data: {
        isResolved: true,
        resolvedAt: expect.any(Date),
      },
    });
    expect(vehicleHealthServiceMock.recalculate).toHaveBeenCalledWith(vehicleId);
    expect(result.isResolved).toBe(true);
  });
});
