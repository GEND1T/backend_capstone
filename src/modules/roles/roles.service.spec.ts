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
      deleteMany: vi.fn(),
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

  it('should replace permissions atomically and enforce anti-lockout on core admin role', async () => {
    const adminRoleId = 'r-admin';
    const customRoleId = 'r-custom';
    const pAll = '11111111-1111-4111-8111-111111111111';
    const pRoleManage = '22222222-2222-4222-8222-222222222222';
    const pUserManage = '33333333-3333-4333-8333-333333333333';
    const pPermView = '44444444-4444-4444-8444-444444444444';
    const pVehicleView = '55555555-5555-4555-8555-555555555555';

    // Reject removing core management permissions from admin
    prismaMock.rbacRole.findUnique.mockResolvedValueOnce({ id: adminRoleId, name: 'admin' });
    prismaMock.permission.findMany.mockResolvedValueOnce([
      { id: pVehicleView, name: 'vehicle.view' },
    ]);
    await expect(service.replacePermissions(adminRoleId, [pVehicleView])).rejects.toThrow(
      BadRequestException,
    );
    expect(prismaMock.rolePermission.deleteMany).not.toHaveBeenCalled();

    // Reject empty array for admin
    prismaMock.rbacRole.findUnique.mockResolvedValueOnce({ id: adminRoleId, name: 'admin' });
    await expect(service.replacePermissions(adminRoleId, [])).rejects.toThrow(
      BadRequestException,
    );

    // Allow admin with role.manage + user.manage + permission.view
    prismaMock.rbacRole.findUnique
      .mockResolvedValueOnce({ id: adminRoleId, name: 'admin' })
      .mockResolvedValueOnce({
        id: adminRoleId,
        name: 'admin',
        isActive: true,
        _count: { userRoles: 1, rolePermissions: 3 },
        rolePermissions: [
          { permission: { id: pRoleManage, name: 'role.manage', module: 'role', description: '' } },
          { permission: { id: pUserManage, name: 'user.manage', module: 'user', description: '' } },
          { permission: { id: pPermView, name: 'permission.view', module: 'permission', description: '' } },
        ],
      });
    prismaMock.permission.findMany.mockResolvedValueOnce([
      { id: pRoleManage, name: 'role.manage' },
      { id: pUserManage, name: 'user.manage' },
      { id: pPermView, name: 'permission.view' },
    ]);
    prismaMock.rolePermission.deleteMany.mockResolvedValueOnce({ count: 5 });
    prismaMock.rolePermission.createMany.mockResolvedValueOnce({ count: 3 });

    const replacedAdmin = await service.replacePermissions(adminRoleId, [
      pRoleManage,
      pUserManage,
      pPermView,
    ]);
    expect(replacedAdmin.permissions).toHaveLength(3);
    expect(prismaMock.rolePermission.deleteMany).toHaveBeenCalledWith({
      where: { roleId: adminRoleId },
    });
    expect(rbacCacheMock.invalidateAll).toHaveBeenCalledTimes(1);

    // Allow custom role to replace with empty array
    prismaMock.rbacRole.findUnique
      .mockResolvedValueOnce({ id: customRoleId, name: 'catalog_admin' })
      .mockResolvedValueOnce({
        id: customRoleId,
        name: 'catalog_admin',
        isActive: true,
        _count: { userRoles: 0, rolePermissions: 0 },
        rolePermissions: [],
      });
    prismaMock.rolePermission.deleteMany.mockResolvedValueOnce({ count: 2 });

    const cleared = await service.replacePermissions(customRoleId, []);
    expect(cleared.permissions).toEqual([]);
    expect(rbacCacheMock.invalidateAll).toHaveBeenCalledTimes(2);

    // Allow admin with all.manage
    prismaMock.rbacRole.findUnique
      .mockResolvedValueOnce({ id: adminRoleId, name: 'admin' })
      .mockResolvedValueOnce({
        id: adminRoleId,
        name: 'admin',
        isActive: true,
        _count: { userRoles: 1, rolePermissions: 1 },
        rolePermissions: [
          { permission: { id: pAll, name: 'all.manage', module: 'all', description: '' } },
        ],
      });
    prismaMock.permission.findMany.mockResolvedValueOnce([{ id: pAll, name: 'all.manage' }]);
    prismaMock.rolePermission.deleteMany.mockResolvedValueOnce({ count: 3 });
    prismaMock.rolePermission.createMany.mockResolvedValueOnce({ count: 1 });

    const withAllManage = await service.replacePermissions(adminRoleId, [pAll]);
    expect(withAllManage.permissions).toHaveLength(1);
  });
});
