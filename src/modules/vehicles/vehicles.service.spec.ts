import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import {
  FuelType,
  Prisma,
  Role,
  VehicleHealthStatus,
  VehicleVerificationStatus,
} from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CaslAbilityFactory } from '../../common/casl/casl-ability.factory.js';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { VinDecoderService } from './services/vin-decoder.service.js';
import { VehiclesService } from './vehicles.service.js';

describe('VehiclesService', () => {
  let service: VehiclesService;

  const adminUser: AuthenticatedUser = {
    id: '00000000-0000-4000-8000-000000000001',
    email: 'admin@auto.local',
    name: 'Admin',
    role: Role.ADMIN,
    isActive: true,
    roles: ['admin'],
    permissions: ['all.manage'],
  };

  const driverUser: AuthenticatedUser = {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'driver@auto.local',
    name: 'Driver',
    role: Role.DRIVER,
    isActive: true,
    roles: ['driver'],
    permissions: [
      'vehicle.view.own',
      'vehicle.create.own',
      'vehicle.edit.own',
      'vehicle.delete.own',
    ],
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
    vehicleCatalog: {
      findUnique: vi.fn(),
    },
  };

  const vinDecoderMock = {
    decode: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    service = new VehiclesService(
      prismaMock as unknown as PrismaService,
      new CaslAbilityFactory(),
      vinDecoderMock as unknown as VinDecoderService,
    );
  });

  it('should isolate DRIVER list to own vehicles while allowing ADMIN to filter any userId', async () => {
    prismaMock.vehicle.findMany.mockResolvedValue([]);

    await service.findAll(
      { userId: otherDriverId, healthStatus: VehicleHealthStatus.WARNING },
      driverUser,
    );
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

  it('should throw ForbiddenException when DRIVER accesses, updates, or deletes another driver vehicle', async () => {
    prismaMock.vehicle.findUnique.mockResolvedValue({
      id: vehicleId,
      userId: otherDriverId,
      licensePlate: 'B 9999 XYZ',
    });

    await expect(service.findOne(vehicleId, driverUser)).rejects.toThrow(ForbiddenException);
    await expect(service.update(vehicleId, { brand: 'Honda' }, driverUser)).rejects.toThrow(
      ForbiddenException,
    );
    await expect(service.remove(vehicleId, driverUser)).rejects.toThrow(ForbiddenException);
  });

  it('should forbid DRIVER from creating a vehicle for another userId', async () => {
    await expect(
      service.create(
        {
          licensePlate: 'B 9999 XYZ',
          brand: 'Toyota',
          model: 'Avanza',
          year: 2022,
          userId: otherDriverId,
        },
        driverUser,
      ),
    ).rejects.toThrow(ForbiddenException);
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

  it('locks brand/model/engineCapacityCc from active catalog on Mode 1 create & update and rejects inactive catalog', async () => {
    const catalogId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const activeCatalog = {
      id: catalogId,
      brand: 'Toyota',
      model: 'Avanza',
      variant: '1.5 G CVT',
      engineCapacityCc: 1496,
      fuelType: FuelType.PETROL,
      transmission: 'CVT',
      visionClassName: 'Toyota - Avanza G',
      isActive: true,
    };

    prismaMock.vehicleCatalog.findUnique.mockResolvedValueOnce({
      ...activeCatalog,
      isActive: false,
    });
    await expect(
      service.create({ licensePlate: 'B 5555 CAT', catalogId, year: 2024 }, driverUser),
    ).rejects.toThrow(BadRequestException);

    prismaMock.vehicleCatalog.findUnique.mockResolvedValueOnce(activeCatalog);
    prismaMock.vehicle.create.mockResolvedValueOnce({
      id: vehicleId,
      userId: driverUser.id,
      catalogId,
      licensePlate: 'B 5555 CAT',
      vin: 'MHKA4DA2JR0000101',
      brand: activeCatalog.brand,
      model: activeCatalog.model,
      year: 2024,
      engineCapacityCc: activeCatalog.engineCapacityCc,
      verificationStatus: VehicleVerificationStatus.VERIFIED,
    });

    const created = await service.create(
      {
        licensePlate: 'b 5555 cat',
        catalogId,
        vin: 'mhk-a4da2j-r0000101',
        brand: 'User Override Brand',
        model: 'User Override Model',
        year: 2024,
        engineCapacityCc: 9999,
      },
      driverUser,
    );

    expect(prismaMock.vehicle.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          catalogId,
          vin: 'MHKA4DA2JR0000101',
          brand: 'Toyota',
          model: 'Avanza',
          engineCapacityCc: 1496,
          verificationStatus: VehicleVerificationStatus.VERIFIED,
        }),
      }),
    );
    expect(created.verificationStatus).toBe(VehicleVerificationStatus.VERIFIED);

    // PATCH with catalogId + lowercase/dashed VIN normalizes VIN and locks fields from catalog
    prismaMock.vehicle.findUnique.mockResolvedValueOnce({
      id: vehicleId,
      userId: driverUser.id,
    });
    prismaMock.vehicleCatalog.findUnique.mockResolvedValueOnce(activeCatalog);
    prismaMock.vehicle.update.mockResolvedValueOnce({
      id: vehicleId,
      userId: driverUser.id,
      catalogId,
      vin: 'MHKA4DA2JR0000102',
      brand: 'Toyota',
      model: 'Avanza',
      year: 2024,
      engineCapacityCc: 1496,
      verificationStatus: VehicleVerificationStatus.VERIFIED,
    });

    await service.update(
      vehicleId,
      {
        catalogId,
        vin: 'mhk a4da2j r0000102',
        brand: 'Hacked',
        model: 'Hacked',
      },
      driverUser,
    );
    expect(prismaMock.vehicle.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          vin: 'MHKA4DA2JR0000102',
          catalogId,
          brand: 'Toyota',
          model: 'Avanza',
          engineCapacityCc: 1496,
          verificationStatus: VehicleVerificationStatus.VERIFIED,
        }),
      }),
    );
  });

  it('supports Mode 2 VIN registration (EXACT_CATALOG VERIFIED vs PARTIAL_WMI/UNRESOLVED strict PENDING_CATALOG)', async () => {
    const exactCatalog = {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      brand: 'Honda',
      model: 'Brio',
      variant: 'RS 1.2 CVT',
      engineCapacityCc: 1199,
      fuelType: FuelType.PETROL,
      transmission: 'CVT',
      visionClassName: 'Honda - Brio',
      isActive: true,
    };

    // Case A: EXACT_CATALOG
    vinDecoderMock.decode.mockResolvedValueOnce({
      vin: 'MHRDD2800R0000001',
      wmi: 'MHR',
      decodedYear: 2024,
      matchType: 'EXACT_CATALOG',
      source: 'LOCAL_RULE',
      needsAdminCatalogMapping: false,
      brand: 'Honda',
      model: 'Brio',
      engineCapacityCc: 1199,
      catalog: exactCatalog,
    });
    prismaMock.vehicle.create.mockResolvedValueOnce({
      id: vehicleId,
      userId: driverUser.id,
      catalogId: exactCatalog.id,
      brand: 'Honda',
      model: 'Brio',
      year: 2024,
      engineCapacityCc: 1199,
      verificationStatus: VehicleVerificationStatus.VERIFIED,
    });

    await service.create(
      { licensePlate: 'B 2222 VIN', vin: 'mhrdd2800r0000001' },
      driverUser,
    );
    expect(prismaMock.vehicle.create).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          catalogId: exactCatalog.id,
          year: 2024,
          verificationStatus: VehicleVerificationStatus.VERIFIED,
        }),
      }),
    );

    // Case B: PARTIAL_WMI strictly locks brand & 'Pending Verification', ignoring dto.brand / dto.model
    vinDecoderMock.decode.mockResolvedValueOnce({
      vin: 'MF3ZZ99Z9T0000111',
      wmi: 'MF3',
      decodedYear: 2026,
      matchType: 'PARTIAL_WMI',
      source: 'LOCAL_WMI',
      needsAdminCatalogMapping: true,
      brand: 'Hyundai',
      model: null,
      engineCapacityCc: null,
      catalog: null,
    });
    prismaMock.vehicle.create.mockResolvedValueOnce({
      id: vehicleId,
      userId: driverUser.id,
      catalogId: null,
      brand: 'Hyundai',
      model: 'Pending Verification',
      year: 2026,
      engineCapacityCc: null,
      verificationStatus: VehicleVerificationStatus.PENDING_CATALOG,
    });

    await service.create(
      {
        licensePlate: 'B 3333 PEN',
        vin: 'MF3ZZ99Z9T0000111',
        brand: 'User Free Text Brand',
        model: 'User Free Text Model',
        engineCapacityCc: 2000,
      },
      driverUser,
    );
    expect(prismaMock.vehicle.create).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          catalogId: null,
          brand: 'Hyundai',
          model: 'Pending Verification',
          engineCapacityCc: null,
          year: 2026,
          verificationStatus: VehicleVerificationStatus.PENDING_CATALOG,
        }),
      }),
    );
  });
});
