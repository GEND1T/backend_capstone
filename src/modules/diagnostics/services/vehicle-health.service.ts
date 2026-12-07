import { Injectable } from '@nestjs/common';
import { AlertSeverity, VehicleHealthStatus } from '@prisma/client';
import { PrismaService } from '../../../core/prisma/prisma.service.js';

const SEVERITY_PENALTIES: Record<AlertSeverity, number> = {
  [AlertSeverity.CRITICAL]: 25,
  [AlertSeverity.HIGH]: 15,
  [AlertSeverity.MEDIUM]: 8,
  [AlertSeverity.LOW]: 3,
};

const ACTIVE_DTC_PENALTY = 15;

export interface VehicleHealthSnapshot {
  healthScore: number;
  healthStatus: VehicleHealthStatus;
}

/**
 * Single source of truth for recalculating a vehicle's healthScore (0-100) and healthStatus.
 */
@Injectable()
export class VehicleHealthService {
  constructor(private readonly prisma: PrismaService) {}

  async recalculate(vehicleId: string): Promise<VehicleHealthSnapshot> {
    const [activeAlerts, unresolvedDtcCount] = await Promise.all([
      this.prisma.anomalyAlert.findMany({
        where: { vehicleId, isAcknowledged: false },
        select: { severity: true },
      }),
      this.prisma.dtcLog.count({
        where: { vehicleId, isResolved: false },
      }),
    ]);

    let score = 100;
    for (const alert of activeAlerts) {
      score -= SEVERITY_PENALTIES[alert.severity] ?? 0;
    }
    score -= unresolvedDtcCount * ACTIVE_DTC_PENALTY;

    const healthScore = Math.max(0, Math.min(100, score));
    const healthStatus = this.mapStatus(healthScore);

    await this.prisma.vehicle.update({
      where: { id: vehicleId },
      data: { healthScore, healthStatus },
    });

    return { healthScore, healthStatus };
  }

  private mapStatus(score: number): VehicleHealthStatus {
    if (score >= 80) {
      return VehicleHealthStatus.NORMAL;
    }
    if (score >= 50) {
      return VehicleHealthStatus.WARNING;
    }
    return VehicleHealthStatus.CRITICAL;
  }
}
