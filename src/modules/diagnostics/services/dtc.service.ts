import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AlertSource } from '@prisma/client';
import {
  assertCan,
  CaslAbilityFactory,
  findVehicleAndAssertAbility,
  subject,
} from '../../../common/casl/casl-ability.factory.js';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../../../core/prisma/prisma.service.js';
import { MaintenanceService } from '../../maintenance/maintenance.service.js';
import { GetAlertsQueryDto } from '../dto/get-alerts-query.dto.js';
import { SyncDtcDto, SyncDtcResponseDto } from '../dto/sync-dtc.dto.js';
import { AnomalyAlertEntity } from '../entities/anomaly-alert.entity.js';
import { DtcLogEntity } from '../entities/dtc-log.entity.js';
import { lookupDtcCode } from './dtc-dictionary.js';
import { VehicleHealthService } from './vehicle-health.service.js';

@Injectable()
export class DtcService {
  private readonly logger = new Logger(DtcService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly maintenanceService: MaintenanceService,
    private readonly vehicleHealthService: VehicleHealthService,
    private readonly caslAbilityFactory: CaslAbilityFactory,
  ) {}

  /**
   * Synchronizes ECU Diagnostic Trouble Codes (DTC), deduplicating already-active codes,
   * creating alerts + auto-maintenance tickets, and recalculating vehicle healthScore.
   */
  async syncDtc(dto: SyncDtcDto, currentUser?: AuthenticatedUser): Promise<SyncDtcResponseDto> {
    await findVehicleAndAssertAbility(
      this.prisma,
      this.caslAbilityFactory,
      dto.vehicleId,
      'create',
      'DiagnosticAlert',
      currentUser,
    );

    const normalizedCodes = Array.from(
      new Set(dto.codes.map((code) => code.trim().toUpperCase()).filter((code) => code.length > 0)),
    );

    const existingActiveDtcs = await this.prisma.dtcLog.findMany({
      where: { vehicleId: dto.vehicleId, isResolved: false },
      select: { code: true },
    });
    const activeCodeSet = new Set(existingActiveDtcs.map((item) => item.code.toUpperCase()));

    const newCodes: string[] = [];

    for (const code of normalizedCodes) {
      if (activeCodeSet.has(code)) {
        continue;
      }

      const definition = lookupDtcCode(code);

      await this.prisma.dtcLog.create({
        data: {
          vehicleId: dto.vehicleId,
          code: definition.code,
          description: definition.description,
          isResolved: false,
        },
      });

      const alert = await this.prisma.anomalyAlert.create({
        data: {
          vehicleId: dto.vehicleId,
          source: AlertSource.OBD_DTC,
          severity: definition.severity,
          title: `Kode Error ECU: ${definition.code}`,
          description: definition.description,
          metricsSnapshot: { dtcCode: definition.code },
        },
      });

      await this.maintenanceService.createAutoTicketIfNotExists({
        vehicleId: dto.vehicleId,
        type: definition.maintenanceType,
        title: `Perbaikan Kode Error ${definition.code}`,
        notes: definition.description,
        triggeredByAlertId: alert.id,
      });

      activeCodeSet.add(code);
      newCodes.push(definition.code);
    }

    const [activeDtcs, health] = await Promise.all([
      this.prisma.dtcLog.findMany({
        where: { vehicleId: dto.vehicleId, isResolved: false },
        orderBy: { detectedAt: 'desc' },
      }),
      this.vehicleHealthService.recalculate(dto.vehicleId),
    ]);

    if (newCodes.length > 0) {
      this.logger.log(
        `Synced ${newCodes.length} new DTC code(s) for vehicle ${dto.vehicleId}: ${newCodes.join(', ')}`,
      );
    }

    return {
      syncedCount: normalizedCodes.length,
      newCodes,
      activeDtcs: activeDtcs.map((dtc) => new DtcLogEntity(dtc)),
      healthScore: health.healthScore,
      healthStatus: health.healthStatus,
    };
  }

  async getVehicleDtcs(
    vehicleId: string,
    onlyUnresolved?: boolean,
    currentUser?: AuthenticatedUser,
  ): Promise<DtcLogEntity[]> {
    await findVehicleAndAssertAbility(
      this.prisma,
      this.caslAbilityFactory,
      vehicleId,
      'view',
      'DiagnosticAlert',
      currentUser,
    );

    const logs = await this.prisma.dtcLog.findMany({
      where: {
        vehicleId,
        ...(onlyUnresolved === true ? { isResolved: false } : {}),
      },
      orderBy: { detectedAt: 'desc' },
    });

    return logs.map((log) => new DtcLogEntity(log));
  }

  async resolveDtc(id: string, currentUser?: AuthenticatedUser): Promise<DtcLogEntity> {
    const existing = await this.prisma.dtcLog.findUnique({
      where: { id },
      include: {
        vehicle: {
          select: { userId: true },
        },
      },
    });
    if (!existing) {
      throw new NotFoundException(`DTC log with ID ${id} not found`);
    }

    if (currentUser && existing.vehicle) {
      const ability = this.caslAbilityFactory.createForUser(currentUser);
      assertCan(
        ability,
        'edit',
        subject('DiagnosticAlert', { userId: existing.vehicle.userId }),
        'Anda tidak memiliki izin untuk mengakses kendaraan milik pengguna lain',
      );
    }

    const { vehicle: _vehicle, ...existingData } = existing;
    const updated = existing.isResolved
      ? existingData
      : await this.prisma.dtcLog.update({
          where: { id },
          data: {
            isResolved: true,
            resolvedAt: new Date(),
          },
        });

    await this.vehicleHealthService.recalculate(existing.vehicleId);
    return new DtcLogEntity(updated);
  }

  async getVehicleAlerts(
    vehicleId: string,
    query: GetAlertsQueryDto,
    currentUser?: AuthenticatedUser,
  ): Promise<AnomalyAlertEntity[]> {
    await findVehicleAndAssertAbility(
      this.prisma,
      this.caslAbilityFactory,
      vehicleId,
      'view',
      'DiagnosticAlert',
      currentUser,
    );

    const alerts = await this.prisma.anomalyAlert.findMany({
      where: {
        vehicleId,
        ...(query.onlyUnacknowledged === true ? { isAcknowledged: false } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: query.limit ?? 50,
    });

    return alerts.map((alert) => new AnomalyAlertEntity(alert));
  }

  async acknowledgeAlert(id: string, currentUser?: AuthenticatedUser): Promise<AnomalyAlertEntity> {
    const existing = await this.prisma.anomalyAlert.findUnique({
      where: { id },
      include: {
        vehicle: {
          select: { userId: true },
        },
      },
    });
    if (!existing) {
      throw new NotFoundException(`Anomaly alert with ID ${id} not found`);
    }

    if (currentUser && existing.vehicle) {
      const ability = this.caslAbilityFactory.createForUser(currentUser);
      assertCan(
        ability,
        'acknowledge',
        subject('DiagnosticAlert', { userId: existing.vehicle.userId }),
        'Anda tidak memiliki izin untuk mengakses kendaraan milik pengguna lain',
      );
    }

    const { vehicle: _vehicle, ...existingData } = existing;
    const updated = existing.isAcknowledged
      ? existingData
      : await this.prisma.anomalyAlert.update({
          where: { id },
          data: { isAcknowledged: true },
        });

    await this.vehicleHealthService.recalculate(existing.vehicleId);
    return new AnomalyAlertEntity(updated);
  }
}
