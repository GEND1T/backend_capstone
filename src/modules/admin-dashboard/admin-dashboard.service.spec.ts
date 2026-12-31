import { AlertSeverity, AlertSource, VehicleHealthStatus } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { AdminDashboardService } from './admin-dashboard.service.js';

describe('AdminDashboardService', () => {
  let service: AdminDashboardService;

  const prismaMock = {
    vehicle: {
      findMany: vi.fn(),
      count: vi.fn(),
    },
    user: {
      count: vi.fn(),
    },
    anomalyAlert: {
      count: vi.fn(),
      groupBy: vi.fn(),
      findMany: vi.fn(),
    },
    dtcLog: {
      count: vi.fn(),
      groupBy: vi.fn(),
    },
    maintenanceRecord: {
      count: vi.fn(),
    },
  };

  const redisServiceMock = {
    getOnlineVehicleIds: vi.fn(),
    getVehicleLiveTelemetry: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    service = new AdminDashboardService(
      prismaMock as unknown as PrismaService,
      redisServiceMock as unknown as RedisService,
    );
  });

  it('should calculate overview KPIs intersecting Redis online IDs with registered vehicles', async () => {
    prismaMock.vehicle.findMany.mockResolvedValue([
      { id: 'v1', healthStatus: VehicleHealthStatus.NORMAL },
      { id: 'v2', healthStatus: VehicleHealthStatus.WARNING },
      { id: 'v3', healthStatus: VehicleHealthStatus.CRITICAL },
    ]);
    prismaMock.user.count.mockResolvedValue(2);
    // 'orphan-id' in Redis is not in PostgreSQL vehicles and must be ignored
    redisServiceMock.getOnlineVehicleIds.mockResolvedValue(['v1', 'orphan-id']);
    prismaMock.anomalyAlert.count.mockResolvedValueOnce(5).mockResolvedValueOnce(2);
    prismaMock.dtcLog.count.mockResolvedValue(3);
    prismaMock.maintenanceRecord.count.mockResolvedValue(4);
    prismaMock.vehicle.count.mockResolvedValue(1);

    const overview = await service.getOverview();

    expect(overview).toEqual({
      totalVehicles: 3,
      totalDrivers: 2,
      onlineVehicles: 1,
      offlineVehicles: 2,
      healthBreakdown: { normal: 1, warning: 1, critical: 1 },
      activeAlertsCount: 5,
      criticalAlertsCount: 2,
      unresolvedDtcCount: 3,
      pendingMaintenanceCount: 4,
      pendingCatalogVehicles: 1,
    });
    expect(prismaMock.user.count).toHaveBeenCalledWith({
      where: {
        OR: [
          { userRoles: { some: { role: { name: 'driver', isActive: true } } } },
          { role: 'DRIVER', userRoles: { none: {} } },
        ],
      },
    });
  });

  it('should merge PostgreSQL vehicles with Redis live telemetry in getFleetLive', async () => {
    prismaMock.vehicle.findMany.mockResolvedValue([
      {
        id: 'v1',
        licensePlate: 'B 1234 OBD',
        vin: null,
        brand: 'Toyota',
        model: 'Avanza',
        year: 2022,
        engineCapacityCc: 1500,
        currentOdometerKm: 15000,
        healthScore: 100,
        healthStatus: VehicleHealthStatus.NORMAL,
        lastSeenAt: null,
        owner: {
          id: 'u1',
          name: 'Driver',
          email: 'driver@auto.local',
          phone: null,
          role: 'DRIVER',
        },
      },
      {
        id: 'v2',
        licensePlate: 'B 5678 XYZ',
        vin: null,
        brand: 'Honda',
        model: 'Brio',
        year: 2023,
        engineCapacityCc: 1200,
        currentOdometerKm: 5000,
        healthScore: 60,
        healthStatus: VehicleHealthStatus.WARNING,
        lastSeenAt: null,
        owner: {
          id: 'u1',
          name: 'Driver',
          email: 'driver@auto.local',
          phone: null,
          role: 'DRIVER',
        },
      },
    ]);
    prismaMock.anomalyAlert.groupBy.mockResolvedValue([{ vehicleId: 'v2', _count: { _all: 2 } }]);
    prismaMock.dtcLog.groupBy.mockResolvedValue([{ vehicleId: 'v2', _count: { _all: 1 } }]);
    redisServiceMock.getVehicleLiveTelemetry
      .mockResolvedValueOnce({ vehicleId: 'v1', status: 'ONLINE', engineRpm: 2100 })
      .mockResolvedValueOnce(null);

    const onlineOnly = await service.getFleetLive({ connectionStatus: 'ONLINE' });

    expect(onlineOnly).toHaveLength(1);
    expect(onlineOnly[0].id).toBe('v1');
    expect(onlineOnly[0].connectionStatus).toBe('ONLINE');
    expect(onlineOnly[0].liveTelemetry).toEqual({
      vehicleId: 'v1',
      status: 'ONLINE',
      engineRpm: 2100,
    });
  });

  it('should generate zero-filled dailyTrend and topAffectedVehicles in getAnomaliesAnalytics', async () => {
    const today = new Date();
    const todayUtc = new Date(
      Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate(), 6, 0, 0),
    );

    prismaMock.anomalyAlert.findMany.mockResolvedValue([
      {
        id: 'a1',
        vehicleId: 'v1',
        source: AlertSource.RULE_ENGINE,
        severity: AlertSeverity.CRITICAL,
        createdAt: todayUtc,
        vehicle: {
          id: 'v1',
          licensePlate: 'B 1234 OBD',
          brand: 'Toyota',
          model: 'Avanza',
          healthScore: 55,
          healthStatus: VehicleHealthStatus.WARNING,
        },
      },
      {
        id: 'a2',
        vehicleId: 'v1',
        source: AlertSource.ML_MODEL,
        severity: AlertSeverity.HIGH,
        createdAt: todayUtc,
        vehicle: {
          id: 'v1',
          licensePlate: 'B 1234 OBD',
          brand: 'Toyota',
          model: 'Avanza',
          healthScore: 55,
          healthStatus: VehicleHealthStatus.WARNING,
        },
      },
    ]);

    const analytics = await service.getAnomaliesAnalytics({ days: 7 });

    expect(analytics.rangeDays).toBe(7);
    expect(analytics.dailyTrend).toHaveLength(7);
    const lastDay = analytics.dailyTrend[6];
    expect(lastDay.date).toBe(todayUtc.toISOString().slice(0, 10));
    expect(lastDay.total).toBe(2);
    expect(lastDay.critical).toBe(1);
    expect(lastDay.high).toBe(1);
    expect(analytics.dailyTrend[0].total).toBe(0);
    expect(analytics.bySource).toEqual({
      RULE_ENGINE: 1,
      ML_MODEL: 1,
      OBD_DTC: 0,
    });
    expect(analytics.topAffectedVehicles[0]).toMatchObject({
      vehicleId: 'v1',
      alertCount: 2,
    });
  });
});
