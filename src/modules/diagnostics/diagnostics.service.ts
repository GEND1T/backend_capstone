import { Injectable, Logger } from '@nestjs/common';
import { AlertSeverity, AlertSource, MaintenanceType, Prisma } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { MaintenanceService } from '../maintenance/maintenance.service.js';
import { ObdPayloadDto } from '../telemetry/dto/obd-payload.dto.js';
import { AnomalyAlertEntity } from './entities/anomaly-alert.entity.js';
import { MlAnalyzerService } from './services/ml-analyzer.service.js';
import { RuleEngineService } from './services/rule-engine.service.js';
import { VehicleHealthService } from './services/vehicle-health.service.js';

export interface TelemetryRowEvaluation {
  isAnomaly: boolean;
  anomalyScore: number | null;
}

export interface BatchEvaluationResult {
  evaluations: TelemetryRowEvaluation[];
  createdAlerts: AnomalyAlertEntity[];
}

/**
 * Orchestrates deterministic Rule Engine + Isolation Forest ML anomaly detection,
 * Redis cooldown deduplication, auto-maintenance ticket creation, and healthScore updates.
 */
@Injectable()
export class DiagnosticsService {
  private readonly logger = new Logger(DiagnosticsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly ruleEngineService: RuleEngineService,
    private readonly mlAnalyzerService: MlAnalyzerService,
    private readonly maintenanceService: MaintenanceService,
    private readonly vehicleHealthService: VehicleHealthService,
  ) {}

  async evaluateTelemetryBatch(
    vehicleId: string,
    tripId: string | null,
    items: ObdPayloadDto[],
  ): Promise<BatchEvaluationResult> {
    if (items.length === 0) {
      return { evaluations: [], createdAlerts: [] };
    }

    const mlResults = await this.mlAnalyzerService.analyzeBatch(items);
    const evaluations: TelemetryRowEvaluation[] = [];
    const createdAlerts: AnomalyAlertEntity[] = [];

    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const ruleFindings = this.ruleEngineService.evaluate(item);
      const mlResult = mlResults[i] ?? { isAnomaly: false, anomalyScore: null, available: false };

      const isAnomaly = ruleFindings.length > 0 || mlResult.isAnomaly;
      evaluations.push({
        isAnomaly,
        anomalyScore: mlResult.anomalyScore,
      });

      const snapshot = this.buildMetricsSnapshot(item);

      for (const finding of ruleFindings) {
        const canCreate = await this.redisService.acquireAlertCooldown(vehicleId, finding.ruleKey);
        if (!canCreate) {
          continue;
        }

        const alert = await this.prisma.anomalyAlert.create({
          data: {
            vehicleId,
            tripId,
            source: AlertSource.RULE_ENGINE,
            severity: finding.severity,
            title: finding.title,
            description: finding.description,
            metricsSnapshot: snapshot,
          },
        });
        createdAlerts.push(new AnomalyAlertEntity(alert));

        if (
          finding.severity === AlertSeverity.HIGH ||
          finding.severity === AlertSeverity.CRITICAL
        ) {
          await this.maintenanceService.createAutoTicketIfNotExists({
            vehicleId,
            type: finding.maintenanceType,
            title: finding.title,
            notes: finding.description,
            triggeredByAlertId: alert.id,
          });
        }
      }

      if (mlResult.isAnomaly) {
        const canCreateMl = await this.redisService.acquireAlertCooldown(
          vehicleId,
          'ML_ISOLATION_FOREST',
        );
        if (!canCreateMl) {
          continue;
        }

        const mlSeverity = this.resolveMlSeverity(mlResult.anomalyScore);
        const mlTitle = 'Anomali Pola Sensor (ML Isolation Forest)';
        const scoreLabel =
          mlResult.anomalyScore != null ? mlResult.anomalyScore.toFixed(3) : 'N/A';
        const mlDescription = `Model Isolation Forest mendeteksi pola sensor tidak normal (anomalyScore=${scoreLabel}).`;

        const alert = await this.prisma.anomalyAlert.create({
          data: {
            vehicleId,
            tripId,
            source: AlertSource.ML_MODEL,
            severity: mlSeverity,
            title: mlTitle,
            description: mlDescription,
            metricsSnapshot: {
              ...snapshot,
              anomalyScore: mlResult.anomalyScore,
            },
          },
        });
        createdAlerts.push(new AnomalyAlertEntity(alert));

        if (mlSeverity === AlertSeverity.HIGH || mlSeverity === AlertSeverity.CRITICAL) {
          await this.maintenanceService.createAutoTicketIfNotExists({
            vehicleId,
            type: MaintenanceType.GENERAL_INSPECTION,
            title: 'Inspeksi Umum: Anomali Pola Sensor ML',
            notes: mlDescription,
            triggeredByAlertId: alert.id,
          });
        }
      }
    }

    const anomalyRowCount = evaluations.filter((row) => row.isAnomaly).length;
    if (anomalyRowCount > 0 && tripId) {
      await this.prisma.tripSession.update({
        where: { id: tripId },
        data: { anomalyCount: { increment: anomalyRowCount } },
      });
    }

    if (createdAlerts.length > 0) {
      await this.vehicleHealthService.recalculate(vehicleId);
      this.logger.log(
        `Created ${createdAlerts.length} anomaly alert(s) for vehicle ${vehicleId}`,
      );
    }

    return { evaluations, createdAlerts };
  }

  private resolveMlSeverity(score: number | null): AlertSeverity {
    if (score != null && (score <= -0.5 || score >= 0.8)) {
      return AlertSeverity.HIGH;
    }
    return AlertSeverity.MEDIUM;
  }

  private buildMetricsSnapshot(item: ObdPayloadDto): Prisma.InputJsonObject {
    return {
      recordedAt: item.recordedAt ?? new Date().toISOString(),
      engineLoadPct: item.engineLoadPct ?? null,
      coolantTempC: item.coolantTempC ?? null,
      engineRpm: item.engineRpm ?? null,
      vehicleSpeedKmh: item.vehicleSpeedKmh ?? null,
      intakeAirTempC: item.intakeAirTempC ?? null,
      massAirFlowGps: item.massAirFlowGps ?? null,
      controlModuleVoltageV: item.controlModuleVoltageV ?? null,
      ambientAirTempC: item.ambientAirTempC ?? null,
      throttlePositionPct: item.throttlePositionPct ?? null,
    };
  }
}
