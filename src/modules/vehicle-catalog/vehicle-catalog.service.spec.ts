import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { FuelType, Prisma, Role, VehicleVerificationStatus } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CaslAbilityFactory } from '../../common/casl/casl-ability.factory.js';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { VehicleCatalogService } from './vehicle-catalog.service.js';

describe('VehicleCatalogService', () => {
  let service: VehicleCatalogService;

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
    permissions: ['vehicle_catalog.view', 'vehicle.decode_vin'],
  };

  const catalogId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const otherCatalogId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const vehicleId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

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
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const prismaMock = {
    vehicleCatalog: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    vinPrefixRule: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    vehicle: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    $transaction: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.$transaction.mockImplementation(
      async (callback: (tx: typeof prismaMock) => Promise<unknown>) => callback(prismaMock),
    );
    service = new VehicleCatalogService(
      prismaMock as unknown as PrismaService,
      new CaslAbilityFactory(),
    );
  });

  it('allows DRIVER to query active catalogs, forbids includeInactive=true, and hides vinRules from DRIVER', async () => {
    prismaMock.vehicleCatalog.findMany.mockResolvedValue([activeCatalog]);

    const res = await service.findAll({ visionClassName: 'Toyota - Avanza G' }, driverUser);
    expect(res).toHaveLength(1);
    expect(prismaMock.vehicleCatalog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ isActive: true, visionClassName: 'Toyota - Avanza G' }),
      }),
    );

    await expect(service.findAll({ includeInactive: true }, driverUser)).rejects.toThrow(
      ForbiddenException,
    );

    prismaMock.vehicleCatalog.findMany.mockResolvedValue([activeCatalog]);
    await service.findAll({ includeInactive: true }, adminUser);
    expect(prismaMock.vehicleCatalog.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: {} }),
    );

    prismaMock.vehicleCatalog.findUnique.mockResolvedValueOnce(activeCatalog);
    const driverDetail = await service.findOne(catalogId, driverUser);
    expect(driverDetail.vinRules).toBeUndefined();

    prismaMock.vehicleCatalog.findUnique.mockResolvedValueOnce({
      ...activeCatalog,
      vinRules: [
        {
          id: 'rule-1',
          wmi: 'MHK',
          vinPrefix: 'MHKA4DA',
          catalogId,
          notes: null,
          isActive: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
    });
    const adminDetail = await service.findOne(catalogId, adminUser);
    expect(adminDetail.vinRules).toHaveLength(1);
  });

  it('creates, updates, soft-deactivates catalogs, and converts P2002 to 409 ConflictException', async () => {
    prismaMock.vehicleCatalog.create.mockResolvedValueOnce(activeCatalog);
    const created = await service.create({
      brand: 'Toyota',
      model: 'Avanza',
      variant: '1.5 G CVT',
      engineCapacityCc: 1496,
      fuelType: FuelType.PETROL,
      transmission: 'CVT',
      visionClassName: 'Toyota - Avanza G',
    });
    expect(created.id).toBe(catalogId);

    const p2002 = new Prisma.PrismaClientKnownRequestError('Unique constraint', {
      code: 'P2002',
      clientVersion: '6.19.3',
    });
    prismaMock.vehicleCatalog.create.mockRejectedValueOnce(p2002);
    await expect(
      service.create({
        brand: 'Toyota',
        model: 'Avanza',
        variant: '1.5 G CVT',
        engineCapacityCc: 1496,
      }),
    ).rejects.toThrow(ConflictException);

    prismaMock.vehicleCatalog.findUnique.mockResolvedValueOnce({ id: catalogId });
    prismaMock.vehicleCatalog.update.mockResolvedValueOnce({ id: catalogId, isActive: false });
    const deactivated = await service.deactivate(catalogId);
    expect(deactivated).toEqual({ deactivated: true, id: catalogId, isActive: false });
  });

  it('creates/validates VIN prefix rules cleanly', async () => {
    prismaMock.vehicleCatalog.findUnique.mockResolvedValue({ id: catalogId });
    await expect(
      service.createVinRule(catalogId, { vinPrefix: 'AB' }),
    ).rejects.toThrow(BadRequestException);

    prismaMock.vinPrefixRule.create.mockResolvedValueOnce({
      id: 'rule-new',
      wmi: 'MHK',
      vinPrefix: 'MHKA4DA2K',
      catalogId,
      notes: 'Test rule',
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const rule = await service.createVinRule(catalogId, {
      vinPrefix: 'mhk-a4da2k',
      notes: 'Test rule',
    });
    expect(rule.wmi).toBe('MHK');
    expect(rule.vinPrefix).toBe('MHKA4DA2K');
  });

  it('resolves PENDING_CATALOG vehicles, batch-updates siblings, and enforces idempotent vs 409 conflict on vinPrefix', async () => {
    prismaMock.vehicle.findUnique.mockResolvedValue({
      id: vehicleId,
      userId: driverUser.id,
      vin: 'MHKA4DA2KR0000001',
      verificationStatus: VehicleVerificationStatus.PENDING_CATALOG,
    });
    prismaMock.vehicleCatalog.findUnique.mockResolvedValue(activeCatalog);

    // Case 1: New rule -> creates rule + resolves target + batch-updates siblings
    prismaMock.vinPrefixRule.findUnique.mockResolvedValueOnce(null);
    prismaMock.vinPrefixRule.create.mockResolvedValueOnce({
      id: 'rule-1',
      wmi: 'MHK',
      vinPrefix: 'MHKA4DA2',
      catalogId,
      notes: null,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    prismaMock.vehicle.update.mockResolvedValueOnce({
      id: vehicleId,
      userId: driverUser.id,
      catalogId,
      vin: 'MHKA4DA2KR0000001',
      brand: activeCatalog.brand,
      model: activeCatalog.model,
      year: 2024,
      engineCapacityCc: activeCatalog.engineCapacityCc,
      verificationStatus: VehicleVerificationStatus.VERIFIED,
    });
    prismaMock.vehicle.updateMany.mockResolvedValueOnce({ count: 2 });

    const resolved = await service.resolvePendingVin({
      vehicleId,
      catalogId,
      saveVinPrefixRule: true,
    });
    expect(resolved.savedRule?.vinPrefix).toBe('MHKA4DA2');
    expect(resolved.batchUpdatedCount).toBe(2);
    expect(resolved.resolvedVehicle.verificationStatus).toBe(VehicleVerificationStatus.VERIFIED);

    // Case 2: Existing rule pointing to SAME catalog -> idempotent (reactivates if inactive)
    prismaMock.vinPrefixRule.findUnique.mockResolvedValueOnce({
      id: 'rule-1',
      wmi: 'MHK',
      vinPrefix: 'MHKA4DA2',
      catalogId,
      notes: null,
      isActive: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    prismaMock.vinPrefixRule.update.mockResolvedValueOnce({
      id: 'rule-1',
      wmi: 'MHK',
      vinPrefix: 'MHKA4DA2',
      catalogId,
      notes: null,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    prismaMock.vehicle.update.mockResolvedValueOnce({
      id: vehicleId,
      catalogId,
      verificationStatus: VehicleVerificationStatus.VERIFIED,
    });
    prismaMock.vehicle.updateMany.mockResolvedValueOnce({ count: 0 });

    const idempotent = await service.resolvePendingVin({
      vehicleId,
      catalogId,
      saveVinPrefixRule: true,
    });
    expect(idempotent.savedRule?.isActive).toBe(true);

    // Case 3: Existing rule pointing to DIFFERENT catalog -> 409 ConflictException (no raw P2002)
    prismaMock.vinPrefixRule.findUnique.mockResolvedValueOnce({
      id: 'rule-other',
      wmi: 'MHK',
      vinPrefix: 'MHKA4DA2',
      catalogId: otherCatalogId,
      isActive: true,
    });

    await expect(
      service.resolvePendingVin({
        vehicleId,
        catalogId,
        saveVinPrefixRule: true,
      }),
    ).rejects.toThrow(ConflictException);
  });
});
