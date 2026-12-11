import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { MaintenanceStatus, MaintenanceType, Role } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface.js';
import {
  assertOwnerOrAdmin,
  findVehicleAndAssertAccess,
} from '../../common/utils/ownership.helper.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { CreateMaintenanceDto } from './dto/create-maintenance.dto.js';
import { GetMaintenanceQueryDto } from './dto/get-maintenance-query.dto.js';
import { UpdateMaintenanceStatusDto } from './dto/update-maintenance-status.dto.js';
import { MaintenanceEntity } from './entities/maintenance.entity.js';

export interface AutoTicketParams {
  vehicleId: string;
  type: MaintenanceType;
  title: string;
  notes: string;
  triggeredByAlertId?: string;
}

const ACTIVE_MAINTENANCE_STATUSES: MaintenanceStatus[] = [
  MaintenanceStatus.PENDING,
  MaintenanceStatus.SCHEDULED,
  MaintenanceStatus.IN_PROGRESS,
];

@Injectable()
export class MaintenanceService {
  private readonly logger = new Logger(MaintenanceService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Creates a PENDING maintenance ticket only if no active ticket exists for the same vehicle and type.
   */
  async createAutoTicketIfNotExists(params: AutoTicketParams): Promise<MaintenanceEntity> {
    const existing = await this.prisma.maintenanceRecord.findFirst({
      where: {
        vehicleId: params.vehicleId,
        type: params.type,
        status: { in: ACTIVE_MAINTENANCE_STATUSES },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (existing) {
      return new MaintenanceEntity(existing);
    }

    const created = await this.prisma.maintenanceRecord.create({
      data: {
        vehicleId: params.vehicleId,
        type: params.type,
        status: MaintenanceStatus.PENDING,
        title: params.title,
        notes: params.notes,
        triggeredByAlertId: params.triggeredByAlertId ?? null,
      },
    });

    this.logger.log(
      `Auto-created maintenance ticket ${created.id} (${created.type}) for vehicle ${params.vehicleId}`,
    );
    return new MaintenanceEntity(created);
  }

  async findAll(
    query: GetMaintenanceQueryDto,
    currentUser?: AuthenticatedUser,
  ): Promise<MaintenanceEntity[]> {
    const records = await this.prisma.maintenanceRecord.findMany({
      where: {
        ...(query.vehicleId ? { vehicleId: query.vehicleId } : {}),
        ...(query.status ? { status: query.status } : {}),
        ...(query.type ? { type: query.type } : {}),
        ...(currentUser && currentUser.role !== Role.ADMIN
          ? { vehicle: { userId: currentUser.id } }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
    });

    return records.map((record) => new MaintenanceEntity(record));
  }

  async findByVehicle(
    vehicleId: string,
    currentUser?: AuthenticatedUser,
  ): Promise<MaintenanceEntity[]> {
    await findVehicleAndAssertAccess(this.prisma, vehicleId, currentUser);

    const records = await this.prisma.maintenanceRecord.findMany({
      where: { vehicleId },
      orderBy: { createdAt: 'desc' },
    });

    return records.map((record) => new MaintenanceEntity(record));
  }

  async create(
    dto: CreateMaintenanceDto,
    currentUser?: AuthenticatedUser,
  ): Promise<MaintenanceEntity> {
    await findVehicleAndAssertAccess(this.prisma, dto.vehicleId, currentUser);

    const status = dto.status ?? MaintenanceStatus.PENDING;
    const record = await this.prisma.maintenanceRecord.create({
      data: {
        vehicleId: dto.vehicleId,
        type: dto.type,
        status,
        title: dto.title,
        notes: dto.notes ?? null,
        triggeredByAlertId: dto.triggeredByAlertId ?? null,
        targetOdometerKm: dto.targetOdometerKm ?? null,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
        completedAt: status === MaintenanceStatus.COMPLETED ? new Date() : null,
        costEstimate: dto.costEstimate ?? null,
      },
    });

    return new MaintenanceEntity(record);
  }

  async updateStatus(
    id: string,
    dto: UpdateMaintenanceStatusDto,
    currentUser?: AuthenticatedUser,
  ): Promise<MaintenanceEntity> {
    const existing = await this.prisma.maintenanceRecord.findUnique({
      where: { id },
      include: {
        vehicle: {
          select: { userId: true },
        },
      },
    });
    if (!existing) {
      throw new NotFoundException(`Maintenance record with ID ${id} not found`);
    }

    if (currentUser && existing.vehicle) {
      assertOwnerOrAdmin(existing.vehicle.userId, currentUser);
    }

    const completedAt =
      dto.status === MaintenanceStatus.COMPLETED
        ? (existing.completedAt ?? new Date())
        : null;

    const updated = await this.prisma.maintenanceRecord.update({
      where: { id },
      data: {
        status: dto.status,
        completedAt,
        ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
        ...(dto.costEstimate !== undefined ? { costEstimate: dto.costEstimate } : {}),
      },
    });

    return new MaintenanceEntity(updated);
  }
}
