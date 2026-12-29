import { Injectable } from '@nestjs/common';
import {
  AlertSeverity,
  AlertSource,
  MaintenanceStatus,
  Role,
  VehicleHealthStatus,
  VehicleVerificationStatus,
} from '@prisma/client';
import { RBAC_ROLES } from '../../common/constants/rbac.constants.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import {
  AdminOverviewResponseDto,
  AnomalyAnalyticsResponseDto,
  AnomalyDailyTrendItemDto,
  FleetLiveItemDto,
  RecentAlertItemDto,
  TopAffectedVehicleDto,
} from './dto/admin-dashboard-response.dto.js';
import { GetAnomaliesAnalyticsQueryDto } from './dto/get-anomalies-analytics-query.dto.js';
import { GetFleetLiveQueryDto } from './dto/get-fleet-live-query.dto.js';
import { GetRecentAlertsQueryDto } from './dto/get-recent-alerts-query.dto.js';

@Injectable()
export class AdminDashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
  ) {}

  async getOverview(): Promise<AdminOverviewResponseDto> {
    const [
      vehicles,
      totalDrivers,
      onlineIdsFromRedis,
      activeAlertsCount,
      criticalAlertsCount,
      unresolvedDtcCount,
      pendingMaintenanceCount,
      pendingCatalogVehicles,
    ] = await Promise.all([
      this.prisma.vehicle.findMany({
        select: { id: true, healthStatus: true },
      }),
      this.prisma.user.count({
        where: {
          OR: [
            { userRoles: { some: { role: { name: RBAC_ROLES.DRIVER, isActive: true } } } },
            { role: Role.DRIVER, userRoles: { none: {} } },
          ],
        },
      }),
      this.redisService.getOnlineVehicleIds(),
      this.prisma.anomalyAlert.count({
        where: { isAcknowledged: false },
      }),
      this.prisma.anomalyAlert.count({
        where: { isAcknowledged: false, severity: AlertSeverity.CRITICAL },
      }),
      this.prisma.dtcLog.count({
        where: { isResolved: false },
      }),
      this.prisma.maintenanceRecord.count({
        where: {
          status: {
            in: [
              MaintenanceStatus.PENDING,
              MaintenanceStatus.SCHEDULED,
              MaintenanceStatus.OVERDUE,
            ],
          },
        },
      }),
      this.prisma.vehicle.count({
        where: { verificationStatus: VehicleVerificationStatus.PENDING_CATALOG },
      }),
    ]);

    const registeredVehicleIds = new Set(vehicles.map((v) => v.id));
    const onlineVehicles = onlineIdsFromRedis.filter((id) => registeredVehicleIds.has(id)).length;
    const totalVehicles = vehicles.length;
    const offlineVehicles = Math.max(0, totalVehicles - onlineVehicles);

    let normal = 0;
    let warning = 0;
    let critical = 0;
    for (const vehicle of vehicles) {
      if (vehicle.healthStatus === VehicleHealthStatus.NORMAL) {
        normal += 1;
      } else if (vehicle.healthStatus === VehicleHealthStatus.WARNING) {
        warning += 1;
      } else if (vehicle.healthStatus === VehicleHealthStatus.CRITICAL) {
        critical += 1;
      }
    }

    return {
      totalVehicles,
      totalDrivers,
      onlineVehicles,
      offlineVehicles,
      healthBreakdown: { normal, warning, critical },
      activeAlertsCount,
      criticalAlertsCount,
      unresolvedDtcCount,
      pendingMaintenanceCount,
      pendingCatalogVehicles,
    };
  }

  async getFleetLive(query: GetFleetLiveQueryDto): Promise<FleetLiveItemDto[]> {
    const search = query.search?.trim();

    const [vehicles, activeAlertGroups, unresolvedDtcGroups] = await Promise.all([
      this.prisma.vehicle.findMany({
        where: {
          ...(query.healthStatus ? { healthStatus: query.healthStatus } : {}),
          ...(search
            ? {
                OR: [
                  { licensePlate: { contains: search, mode: 'insensitive' } },
                  { brand: { contains: search, mode: 'insensitive' } },
                  { model: { contains: search, mode: 'insensitive' } },
                ],
              }
            : {}),
        },
        include: {
          owner: {
            select: {
              id: true,
              name: true,
              email: true,
              phone: true,
              role: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.anomalyAlert.groupBy({
        by: ['vehicleId'],
        where: { isAcknowledged: false },
        _count: { _all: true },
      }),
      this.prisma.dtcLog.groupBy({
        by: ['vehicleId'],
        where: { isResolved: false },
        _count: { _all: true },
      }),
    ]);

    const alertCountMap = new Map(activeAlertGroups.map((g) => [g.vehicleId, g._count._all]));
    const dtcCountMap = new Map(unresolvedDtcGroups.map((g) => [g.vehicleId, g._count._all]));

    const liveSnapshots = await Promise.all(
      vehicles.map((vehicle) => this.redisService.getVehicleLiveTelemetry(vehicle.id)),
    );

    const merged: FleetLiveItemDto[] = vehicles.map((vehicle, index) => {
      const liveTelemetry = liveSnapshots[index];
      const connectionStatus = liveTelemetry ? 'ONLINE' : 'OFFLINE';

      return {
        id: vehicle.id,
        licensePlate: vehicle.licensePlate,
        vin: vehicle.vin,
        brand: vehicle.brand,
        model: vehicle.model,
        year: vehicle.year,
        engineCapacityCc: vehicle.engineCapacityCc,
        currentOdometerKm: vehicle.currentOdometerKm,
        healthScore: vehicle.healthScore,
        healthStatus: vehicle.healthStatus,
        lastSeenAt: vehicle.lastSeenAt,
        connectionStatus,
        liveTelemetry: liveTelemetry ?? null,
        activeAlertsCount: alertCountMap.get(vehicle.id) ?? 0,
        unresolvedDtcCount: dtcCountMap.get(vehicle.id) ?? 0,
        owner: vehicle.owner,
      };
    });

    if (query.connectionStatus) {
      return merged.filter((item) => item.connectionStatus === query.connectionStatus);
    }

    return merged;
  }

  async getAnomaliesAnalytics(
    query: GetAnomaliesAnalyticsQueryDto,
  ): Promise<AnomalyAnalyticsResponseDto> {
    const rangeDays = query.days ?? 7;

    const now = new Date();
    const endDateUtc = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    const startDateUtc = new Date(endDateUtc);
    startDateUtc.setUTCDate(endDateUtc.getUTCDate() - (rangeDays - 1));

    const dailyMap = new Map<string, AnomalyDailyTrendItemDto>();
    for (let offset = 0; offset < rangeDays; offset += 1) {
      const d = new Date(startDateUtc);
      d.setUTCDate(startDateUtc.getUTCDate() + offset);
      const key = d.toISOString().slice(0, 10);
      dailyMap.set(key, {
        date: key,
        total: 0,
        critical: 0,
        high: 0,
        medium: 0,
        low: 0,
      });
    }

    const alerts = await this.prisma.anomalyAlert.findMany({
      where: {
        createdAt: { gte: startDateUtc },
      },
      include: {
        vehicle: {
          select: {
            id: true,
            licensePlate: true,
            brand: true,
            model: true,
            healthScore: true,
            healthStatus: true,
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    const bySource: Record<AlertSource, number> = {
      [AlertSource.RULE_ENGINE]: 0,
      [AlertSource.ML_MODEL]: 0,
      [AlertSource.OBD_DTC]: 0,
    };

    const bySeverity: Record<AlertSeverity, number> = {
      [AlertSeverity.LOW]: 0,
      [AlertSeverity.MEDIUM]: 0,
      [AlertSeverity.HIGH]: 0,
      [AlertSeverity.CRITICAL]: 0,
    };

    const vehicleCounts = new Map<string, TopAffectedVehicleDto>();

    for (const alert of alerts) {
      bySource[alert.source] += 1;
      bySeverity[alert.severity] += 1;

      const dateKey = alert.createdAt.toISOString().slice(0, 10);
      const dayBucket = dailyMap.get(dateKey);
      if (dayBucket) {
        dayBucket.total += 1;
        if (alert.severity === AlertSeverity.CRITICAL) dayBucket.critical += 1;
        else if (alert.severity === AlertSeverity.HIGH) dayBucket.high += 1;
        else if (alert.severity === AlertSeverity.MEDIUM) dayBucket.medium += 1;
        else if (alert.severity === AlertSeverity.LOW) dayBucket.low += 1;
      }

      const existingVehicle = vehicleCounts.get(alert.vehicleId);
      if (existingVehicle) {
        existingVehicle.alertCount += 1;
      } else if (alert.vehicle) {
        vehicleCounts.set(alert.vehicleId, {
          vehicleId: alert.vehicle.id,
          licensePlate: alert.vehicle.licensePlate,
          brand: alert.vehicle.brand,
          model: alert.vehicle.model,
          alertCount: 1,
          healthScore: alert.vehicle.healthScore,
          healthStatus: alert.vehicle.healthStatus,
        });
      }
    }

    const topAffectedVehicles = Array.from(vehicleCounts.values())
      .sort((a, b) => b.alertCount - a.alertCount)
      .slice(0, 5);

    return {
      rangeDays,
      dailyTrend: Array.from(dailyMap.values()),
      bySource,
      bySeverity,
      topAffectedVehicles,
    };
  }

  async getRecentAlerts(query: GetRecentAlertsQueryDto): Promise<RecentAlertItemDto[]> {
    const alerts = await this.prisma.anomalyAlert.findMany({
      where: query.onlyUnacknowledged === true ? { isAcknowledged: false } : undefined,
      include: {
        vehicle: {
          select: {
            licensePlate: true,
            brand: true,
            model: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: query.limit ?? 20,
    });

    return alerts;
  }
}
