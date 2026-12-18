import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { RbacCacheService } from '../../core/rbac/rbac-cache.service.js';
import { RolesService } from './roles.service.js';

describe('RolesService', () => {
  let service: RolesService;

  const adminUser: AuthenticatedUser = {
    id: '00000000-0000-4000-8000-000000000001',
    email: 'admin@auto.local',
    name: 'Admin',
    role: Role.ADMIN,
    isActive: true,
    roles: ['admin'],
    permissions: ['all.manage', 'role.manage'],
  };

  const prismaMock = {
    rbacRole: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    user: {
      findUnique: vi.fn(),
    },
    userRole: {
      createMany: vi.fn(),
      findUnique: vi.fn(),
      delete: vi.fn(),
    },
    permission: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
    },
    rolePermission: {
      createMany: vi.fn(),
      findUnique: vi.fn(),
      delete: vi.fn(),
    },
    $transaction: vi.fn(),
  };

  const rbacCacheMock = {
    invalidateAll: vi.fn(),
    invalidateUser: vi.fn(),
    syncUserPrimaryRole: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.$transaction.mockImplementation(
      async (callback: (tx: typeof prismaMock) => Promise<unknown>) => callback(prismaMock),
    );
    service = new RolesService(
      prismaMock as unknown as PrismaService,
      rbacCacheMock as unknown as RbacCacheService,
    );
  });

  it('should create role normalized lowercase and map P2002 to ConflictException', async () => {
    prismaMock.rbacRole.create.mockResolvedValue({
      id: 'r-new',
      name: 'auditor',
      description: 'Read-only auditor',
      isActive: true,
    });

    const created = await service.create({
      name: 'auditor',
      description: 'Read-only auditor',
    });
    expect(created.name).toBe('auditor');

    const p2002 = new Prisma.PrismaClientKnownRequestError('Unique constraint', {
      code: 'P2002',
      clientVersion: '6.19.3',
    });
    prismaMock.rbacRole.create.mockRejectedValueOnce(p2002);

    await expect(service.create({ name: 'auditor' })).rejects.toThrow(ConflictException);
  });

  it('should protect core roles admin and driver from deletion, rename, or admin deactivation', async () => {
    prismaMock.rbacRole.findUnique.mockResolvedValue({
      id: 'r-admin',
      name: 'admin',
      userRoles: [],
    });

    await expect(service.remove('r-admin')).rejects.toThrow(BadRequestException);
    await expect(service.update('r-admin', { name: 'superadmin' })).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.update('r-admin', { isActive: false })).rejects.toThrow(
      BadRequestException,
    );

    prismaMock.rbacRole.findUnique.mockResolvedValueOnce({
      id: 'r-driver',
      name: 'driver',
      userRoles: [],
    });
    await expect(service.remove('r-driver')).rejects.toThrow(BadRequestException);
  });

  it('should assign/remove user on role, sync legacy role, prevent admin self-lockout, and invalidate user cache', async () => {
    const roleId = 'r-admin';
    const targetUserId = 'u-driver';

    prismaMock.rbacRole.findUnique.mockResolvedValue({ id: roleId, name: 'admin', isActive: true });
    prismaMock.user.findUnique.mockResolvedValue({ id: targetUserId, email: 'd@auto.local' });
    prismaMock.userRole.createMany.mockResolvedValue({ count: 1 });
    rbacCacheMock.syncUserPrimaryRole.mockResolvedValue(Role.ADMIN);

    const assigned = await service.assignUser(roleId, targetUserId);
    expect(assigned.primaryRole).toBe(Role.ADMIN);
    expect(rbacCacheMock.invalidateUser).toHaveBeenCalledWith(targetUserId);

    // Self-lockout guard on removeUser
    prismaMock.user.findUnique.mockResolvedValueOnce({ id: adminUser.id });
    prismaMock.userRole.findUnique.mockResolvedValueOnce({ id: 'ur-self' });
    await expect(service.removeUser(roleId, adminUser.id, adminUser)).rejects.toThrow(
      BadRequestException,
    );

    // Remove role from another user succeeds and syncs
    prismaMock.user.findUnique.mockResolvedValueOnce({ id: targetUserId });
    prismaMock.userRole.findUnique.mockResolvedValueOnce({ id: 'ur-other' });
    rbacCacheMock.syncUserPrimaryRole.mockResolvedValueOnce(Role.DRIVER);
    const removed = await service.removeUser(roleId, targetUserId, adminUser);
    expect(removed.primaryRole).toBe(Role.DRIVER);
    expect(rbacCacheMock.invalidateUser).toHaveBeenCalledWith(targetUserId);
  });

  it('should assign and remove permissions on role and call invalidateAll()', async () => {
    const roleId = 'r-1';
    const permId = 'p-1';

    prismaMock.rbacRole.findUnique.mockResolvedValue({
      id: roleId,
      name: 'driver',
      isActive: true,
      rolePermissions: [{ permission: { id: permId, name: 'vehicle.view.own', module: 'vehicle', description: '' } }],
    });
    prismaMock.permission.findMany.mockResolvedValue([{ id: permId }]);
    prismaMock.rolePermission.createMany.mockResolvedValue({ count: 1 });

    const assigned = await service.assignPermissions(roleId, [permId]);
    expect(assigned.permissions).toHaveLength(1);
    expect(rbacCacheMock.invalidateAll).toHaveBeenCalledTimes(1);

    prismaMock.permission.findUnique.mockResolvedValue({ id: permId, name: 'vehicle.view.own' });
    prismaMock.rolePermission.findUnique.mockResolvedValue({ id: 'rp-1' });

    await service.removePermission(roleId, permId);
    expect(rbacCacheMock.invalidateAll).toHaveBeenCalledTimes(2);

    prismaMock.rolePermission.findUnique.mockResolvedValueOnce(null);
    await expect(service.removePermission(roleId, permId)).rejects.toThrow(NotFoundException);
  });
});
