import { ConflictException, ForbiddenException } from '@nestjs/common';
import { Prisma, Role, VehicleHealthStatus } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { VehiclesService } from './vehicles.service.js';

describe('VehiclesService', () => {
  let service: VehiclesService;

  const adminUser: AuthenticatedUser = {
    id: '00000000-0000-4000-8000-000000000001',
    email: 'admin@auto.local',
    name: 'Admin',
    role: Role.ADMIN,
  };

  const driverUser: AuthenticatedUser = {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'driver@auto.local',
    name: 'Driver',
    role: Role.DRIVER,
  };

  const otherDriverId = '99999999-9999-4999-8999-999999999999';
  const vehicleId = '22222222-2222-4222-8222-222222222222';

  const prismaMock = {
    user: {
      findUnique: vi.fn(),
    },
    vehicle: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    service = new VehiclesService(prismaMock as unknown as PrismaService);
  });

  it('should isolate DRIVER list to own vehicles while allowing ADMIN to filter any userId', async () => {
    prismaMock.vehicle.findMany.mockResolvedValue([]);

    await service.findAll({ userId: otherDriverId, healthStatus: VehicleHealthStatus.WARNING }, driverUser);
    expect(prismaMock.vehicle.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          userId: driverUser.id,
          healthStatus: VehicleHealthStatus.WARNING,
        },
      }),
    );

    await service.findAll({ userId: otherDriverId }, adminUser);
    expect(prismaMock.vehicle.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          userId: otherDriverId,
        },
      }),
    );
  });

  it('should throw ForbiddenException when DRIVER accesses another driver vehicle', async () => {
    prismaMock.vehicle.findUnique.mockResolvedValue({
      id: vehicleId,
      userId: otherDriverId,
      licensePlate: 'B 9999 XYZ',
    });

    await expect(service.findOne(vehicleId, driverUser)).rejects.toThrow(ForbiddenException);
  });

  it('should throw ConflictException on Prisma P2002 duplicate licensePlate or vin', async () => {
    const p2002 = new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
      code: 'P2002',
      clientVersion: '6.19.3',
    });
    prismaMock.vehicle.create.mockRejectedValue(p2002);

    await expect(
      service.create(
        {
          licensePlate: 'B 1234 OBD',
          brand: 'Toyota',
          model: 'Avanza',
          year: 2022,
        },
        driverUser,
      ),
    ).rejects.toThrow(ConflictException);
  });
});
