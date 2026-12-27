import { ConfigService } from '@nestjs/config';
import { Role } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../prisma/prisma.service.js';
import { RbacCacheService } from './rbac-cache.service.js';

describe('RbacCacheService', () => {
  const prismaMock = {
    user: {
      findUnique: vi.fn(),
    },
  };

  const createConfigMock = (ttlSeconds: string | number = 30) =>
    ({
      get: vi.fn((key: string) => (key === 'RBAC_CACHE_TTL_SECONDS' ? ttlSeconds : undefined)),
    }) as unknown as ConfigService;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-17T10:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should load user roles & permissions from Prisma, cache them within TTL, and refresh after TTL expires', async () => {
    const service = new RbacCacheService(
      prismaMock as unknown as PrismaService,
      createConfigMock(30),
    );

    prismaMock.user.findUnique.mockResolvedValue({
      id: 'u-1',
      email: 'multi@auto.local',
      name: 'Multi User',
      role: Role.DRIVER,
      isActive: true,
      userRoles: [
        {
          role: {
            name: 'driver',
            rolePermissions: [
              { permission: { name: 'vehicle.view.own' } },
              { permission: { name: 'vehicle.identify' } },
            ],
          },
        },
        {
          role: {
            name: 'admin',
            rolePermissions: [
              { permission: { name: 'vehicle.identify' } }, // duplicate should be deduped
              { permission: { name: 'all.manage' } },
            ],
          },
        },
      ],
    });

    const first = await service.getUserRbac('u-1');
    const second = await service.getUserRbac('u-1');

    expect(prismaMock.user.findUnique).toHaveBeenCalledTimes(1);
    expect(first).toEqual({
      id: 'u-1',
      email: 'multi@auto.local',
      name: 'Multi User',
      role: Role.ADMIN,
      isActive: true,
      roles: ['driver', 'admin'],
      permissions: ['vehicle.view.own', 'vehicle.identify', 'all.manage'],
    });
    expect(second).toEqual(first);

    // Advance past 30s TTL -> should query DB again
    vi.advanceTimersByTime(31_000);
    await service.getUserRbac('u-1');
    expect(prismaMock.user.findUnique).toHaveBeenCalledTimes(2);
  });

  it('should deduplicate concurrent cache misses for the same userId', async () => {
    const service = new RbacCacheService(
      prismaMock as unknown as PrismaService,
      createConfigMock(30),
    );

    prismaMock.user.findUnique.mockResolvedValue({
      id: 'u-2',
      email: 'driver@auto.local',
      name: 'Driver',
      role: Role.DRIVER,
      isActive: true,
      userRoles: [],
    });

    const [a, b] = await Promise.all([service.getUserRbac('u-2'), service.getUserRbac('u-2')]);
    expect(prismaMock.user.findUnique).toHaveBeenCalledTimes(1);
    expect(a).toEqual(b);
  });

  it('should invalidate a single user or all cached entries', async () => {
    const service = new RbacCacheService(
      prismaMock as unknown as PrismaService,
      createConfigMock(60),
    );

    prismaMock.user.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => ({
      id: where.id,
      email: `${where.id}@auto.local`,
      name: where.id,
      role: Role.DRIVER,
      isActive: true,
      userRoles: [],
    }));

    await service.getUserRbac('u-a');
    await service.getUserRbac('u-b');
    expect(prismaMock.user.findUnique).toHaveBeenCalledTimes(2);

    service.invalidateUser('u-a');
    await service.getUserRbac('u-a');
    await service.getUserRbac('u-b');
    expect(prismaMock.user.findUnique).toHaveBeenCalledTimes(3);

    service.invalidateAll();
    await service.getUserRbac('u-a');
    await service.getUserRbac('u-b');
    expect(prismaMock.user.findUnique).toHaveBeenCalledTimes(5);
  });

  it('should return null when user is not found and preserve isActive: false when inactive', async () => {
    const service = new RbacCacheService(
      prismaMock as unknown as PrismaService,
      createConfigMock(30),
    );

    prismaMock.user.findUnique.mockResolvedValueOnce(null);
    expect(await service.getUserRbac('missing')).toBeNull();

    prismaMock.user.findUnique.mockResolvedValueOnce({
      id: 'disabled-1',
      email: 'disabled@auto.local',
      name: 'Disabled',
      role: Role.DRIVER,
      isActive: false,
      userRoles: [
        {
          role: {
            name: 'driver',
            rolePermissions: [{ permission: { name: 'vehicle.view.own' } }],
          },
        },
      ],
    });

    const inactive = await service.getUserRbac('disabled-1');
    expect(inactive?.isActive).toBe(false);
    expect(inactive?.roles).toEqual(['driver']);
  });

  it('should sync legacy users.role to ADMIN when admin role is active and DRIVER otherwise, then invalidate cache', async () => {
    const fullPrismaMock = {
      user: {
        findUnique: vi.fn(),
        update: vi.fn().mockResolvedValue({}),
      },
      userRole: {
        findMany: vi.fn(),
      },
    };
    const service = new RbacCacheService(
      fullPrismaMock as unknown as PrismaService,
      createConfigMock(30),
    );

    fullPrismaMock.user.findUnique.mockResolvedValue({
      id: 'u-sync',
      email: 'sync@auto.local',
      name: 'Sync',
      role: Role.DRIVER,
      isActive: true,
      userRoles: [],
    });
    await service.getUserRbac('u-sync');
    expect(fullPrismaMock.user.findUnique).toHaveBeenCalledTimes(1);

    fullPrismaMock.userRole.findMany.mockResolvedValueOnce([
      { role: { name: 'driver' } },
      { role: { name: 'admin' } },
    ]);
    const roleAfterGrant = await service.syncUserPrimaryRoleAndInvalidate('u-sync');
    expect(roleAfterGrant).toBe(Role.ADMIN);
    expect(fullPrismaMock.user.update).toHaveBeenLastCalledWith({
      where: { id: 'u-sync' },
      data: { role: Role.ADMIN },
    });

    // Cache was invalidated -> next read hits Prisma again
    await service.getUserRbac('u-sync');
    expect(fullPrismaMock.user.findUnique).toHaveBeenCalledTimes(2);

    fullPrismaMock.userRole.findMany.mockResolvedValueOnce([{ role: { name: 'driver' } }]);
    const roleAfterRevoke = await service.syncUserPrimaryRoleAndInvalidate('u-sync');
    expect(roleAfterRevoke).toBe(Role.DRIVER);
    expect(fullPrismaMock.user.update).toHaveBeenLastCalledWith({
      where: { id: 'u-sync' },
      data: { role: Role.DRIVER },
    });
  });
});
