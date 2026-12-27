import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { RbacCacheService } from '../../core/rbac/rbac-cache.service.js';
import { PermissionsService } from './permissions.service.js';

describe('PermissionsService', () => {
  let service: PermissionsService;

  const prismaMock = {
    permission: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
  };

  const rbacCacheMock = {
    invalidateAll: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    service = new PermissionsService(
      prismaMock as unknown as PrismaService,
      rbacCacheMock as unknown as RbacCacheService,
    );
  });

  it('should create permission, derive module automatically, and invalidate cache', async () => {
    prismaMock.permission.create.mockResolvedValue({
      id: 'p-1',
      name: 'vehicle.export.own',
      module: 'vehicle',
      description: 'Export own vehicle',
    });

    const created = await service.create({
      name: 'vehicle.export.own',
      description: 'Export own vehicle',
    });

    expect(prismaMock.permission.create).toHaveBeenCalledWith({
      data: {
        name: 'vehicle.export.own',
        module: 'vehicle',
        description: 'Export own vehicle',
      },
    });
    expect(rbacCacheMock.invalidateAll).toHaveBeenCalledTimes(1);
    expect(created.module).toBe('vehicle');
  });

  it('should throw BadRequestException if module mismatches permission prefix and ConflictException on P2002', async () => {
    await expect(
      service.create({ name: 'vehicle.export', module: 'telemetry' }),
    ).rejects.toThrow(BadRequestException);

    const p2002 = new Prisma.PrismaClientKnownRequestError('Unique constraint', {
      code: 'P2002',
      clientVersion: '6.19.3',
    });
    prismaMock.permission.create.mockRejectedValueOnce(p2002);

    await expect(service.create({ name: 'vehicle.export' })).rejects.toThrow(ConflictException);
  });

  it('should update and remove permission while invalidating cache', async () => {
    prismaMock.permission.findUnique.mockResolvedValue({
      id: 'p-1',
      name: 'vehicle.export',
      module: 'vehicle',
    });
    prismaMock.permission.update.mockResolvedValue({
      id: 'p-1',
      name: 'vehicle.export.own',
      module: 'vehicle',
    });

    const updated = await service.update('p-1', { name: 'vehicle.export.own' });
    expect(updated.name).toBe('vehicle.export.own');
    expect(rbacCacheMock.invalidateAll).toHaveBeenCalledTimes(1);

    await service.remove('p-1');
    expect(rbacCacheMock.invalidateAll).toHaveBeenCalledTimes(2);

    prismaMock.permission.findUnique.mockResolvedValueOnce(null);
    await expect(service.findOne('missing')).rejects.toThrow(NotFoundException);
  });
});
