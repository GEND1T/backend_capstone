import { ForbiddenException } from '@nestjs/common';
import { MaintenanceStatus, MaintenanceType, Prisma, Role } from '@prisma/client';
import { instanceToPlain } from 'class-transformer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CaslAbilityFactory } from '../../common/casl/casl-ability.factory.js';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { MaintenanceEntity } from './entities/maintenance.entity.js';
import { MaintenanceService } from './maintenance.service.js';

describe('MaintenanceService', () => {
  let service: MaintenanceService;
  const vehicleId = '22222222-2222-4222-8222-222222222222';
  const recordId = '55555555-5555-4555-8555-555555555555';

  const prismaMock = {
    vehicle: {
      findUnique: vi.fn(),
    },
    maintenanceRecord: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    service = new MaintenanceService(
      prismaMock as unknown as PrismaService,
      new CaslAbilityFactory(),
    );
  });

  describe('createAutoTicketIfNotExists', () => {
    it('should return existing active ticket without creating duplicate', async () => {
      const existingRecord = {
        id: recordId,
        vehicleId,
        type: MaintenanceType.COOLANT_FLUSH,
        status: MaintenanceStatus.PENDING,
        title: 'Kuras Radiator',
        notes: 'Existing',
        triggeredByAlertId: null,
        targetOdometerKm: null,
        dueDate: null,
        completedAt: null,
        costEstimate: new Prisma.Decimal('250000.00'),
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      prismaMock.maintenanceRecord.findFirst.mockResolvedValue(existingRecord);

      const ticket = await service.createAutoTicketIfNotExists({
        vehicleId,
        type: MaintenanceType.COOLANT_FLUSH,
        title: 'Indikasi Overheating Mesin Kritis',
        notes: 'Coolant 109C',
        triggeredByAlertId: 'alert-1',
      });

      expect(prismaMock.maintenanceRecord.create).not.toHaveBeenCalled();
      expect(ticket.id).toBe(recordId);
      const plain = instanceToPlain(ticket);
      expect(plain.costEstimate).toBe(250000);
    });

    it('should create a new PENDING ticket when no active ticket exists', async () => {
      prismaMock.maintenanceRecord.findFirst.mockResolvedValue(null);
      prismaMock.maintenanceRecord.create.mockResolvedValue({
        id: recordId,
        vehicleId,
        type: MaintenanceType.BATTERY_CHECK,
        status: MaintenanceStatus.PENDING,
        title: 'Indikasi Gangguan Pengisian Alternator / Aki Lemah',
        notes: 'Voltase 11.3V',
        triggeredByAlertId: 'alert-2',
        targetOdometerKm: null,
        dueDate: null,
        completedAt: null,
        costEstimate: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const ticket = await service.createAutoTicketIfNotExists({
        vehicleId,
        type: MaintenanceType.BATTERY_CHECK,
        title: 'Indikasi Gangguan Pengisian Alternator / Aki Lemah',
        notes: 'Voltase 11.3V',
        triggeredByAlertId: 'alert-2',
      });

      expect(prismaMock.maintenanceRecord.create).toHaveBeenCalledWith({
        data: {
          vehicleId,
          type: MaintenanceType.BATTERY_CHECK,
          status: MaintenanceStatus.PENDING,
          title: 'Indikasi Gangguan Pengisian Alternator / Aki Lemah',
          notes: 'Voltase 11.3V',
          triggeredByAlertId: 'alert-2',
        },
      });
      expect(ticket).toBeInstanceOf(MaintenanceEntity);
      expect(ticket.status).toBe(MaintenanceStatus.PENDING);
    });
  });

  describe('updateStatus', () => {
    it('should automatically set completedAt when status becomes COMPLETED', async () => {
      prismaMock.maintenanceRecord.findUnique.mockResolvedValue({
        id: recordId,
        vehicleId,
        status: MaintenanceStatus.IN_PROGRESS,
        completedAt: null,
      });
      prismaMock.maintenanceRecord.update.mockResolvedValue({
        id: recordId,
        vehicleId,
        type: MaintenanceType.COOLANT_FLUSH,
        status: MaintenanceStatus.COMPLETED,
        title: 'Kuras Radiator',
        notes: 'Selesai',
        triggeredByAlertId: null,
        targetOdometerKm: null,
        dueDate: null,
        completedAt: new Date('2026-12-07T07:00:00.000Z'),
        costEstimate: new Prisma.Decimal('300000.50'),
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const updated = await service.updateStatus(recordId, {
        status: MaintenanceStatus.COMPLETED,
        notes: 'Selesai',
      });

      expect(prismaMock.maintenanceRecord.update).toHaveBeenCalledWith({
        where: { id: recordId },
        data: expect.objectContaining({
          status: MaintenanceStatus.COMPLETED,
          completedAt: expect.any(Date),
          notes: 'Selesai',
        }),
      });
      expect(instanceToPlain(updated).costEstimate).toBe(300000.5);
    });

    it('should forbid DRIVER from updating maintenance record of a foreign vehicle', async () => {
      const driverUser: AuthenticatedUser = {
        id: 'driver-1',
        email: 'driver@auto.local',
        name: 'Driver',
        role: Role.DRIVER,
        isActive: true,
        roles: ['driver'],
        permissions: ['maintenance.view.own', 'maintenance.create.own', 'maintenance.edit.own'],
      };
      prismaMock.maintenanceRecord.findUnique.mockResolvedValue({
        id: recordId,
        vehicleId,
        status: MaintenanceStatus.PENDING,
        completedAt: null,
        vehicle: { userId: 'driver-2' },
      });

      await expect(
        service.updateStatus(recordId, { status: MaintenanceStatus.COMPLETED }, driverUser),
      ).rejects.toThrow(ForbiddenException);
    });
  });
});
