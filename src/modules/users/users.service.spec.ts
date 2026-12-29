import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { instanceToPlain } from 'class-transformer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CaslAbilityFactory } from '../../common/casl/casl-ability.factory.js';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { RbacCacheService } from '../../core/rbac/rbac-cache.service.js';
import { UsersService } from './users.service.js';

describe('UsersService', () => {
  let service: UsersService;

  const adminUser: AuthenticatedUser = {
    id: '00000000-0000-4000-8000-000000000001',
    email: 'admin@auto.local',
    name: 'Admin',
    role: Role.ADMIN,
    isActive: true,
    roles: ['admin'],
    permissions: ['all.manage', 'user.manage', 'user.view', 'user.edit', 'user.delete'],
  };

  const driverUser: AuthenticatedUser = {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'driver@auto.local',
    name: 'Driver',
    role: Role.DRIVER,
    isActive: true,
    roles: ['driver'],
    permissions: ['user.view.own', 'user.edit.own'],
  };

  const prismaMock = {
    user: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    rbacRole: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
    },
    userRole: {
      createMany: vi.fn(),
      findUnique: vi.fn(),
      delete: vi.fn(),
    },
    refreshToken: {
      updateMany: vi.fn(),
    },
    $transaction: vi.fn(),
  };

  const rbacCacheMock = {
    invalidateUser: vi.fn(),
    syncUserPrimaryRole: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.$transaction.mockImplementation(
      async (callback: (tx: typeof prismaMock) => Promise<unknown>) => callback(prismaMock),
    );
    prismaMock.refreshToken.updateMany.mockResolvedValue({ count: 0 });
    service = new UsersService(
      prismaMock as unknown as PrismaService,
      new CaslAbilityFactory(),
      rbacCacheMock as unknown as RbacCacheService,
    );
  });

  it('should filter users by role and search case-insensitively and exclude sensitive fields', async () => {
    prismaMock.user.findMany.mockResolvedValue([
      {
        id: driverUser.id,
        name: 'Driver Dummy',
        email: 'driver@auto.local',
        passwordHash: 'secret-hash',
        phone: '08123',
        role: Role.DRIVER,
        fcmToken: 'secret-fcm',
        emailVerified: true,
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
        _count: { vehicles: 1 },
        userRoles: [{ role: { name: 'driver' } }],
      },
    ]);

    const res = await service.findAll({ role: Role.DRIVER, search: 'driver' }, adminUser);

    expect(res).toHaveLength(1);
    expect(prismaMock.user.findMany).toHaveBeenCalledWith({
      where: {
        AND: [
          {
            OR: [
              { role: Role.DRIVER },
              {
                userRoles: {
                  some: {
                    role: {
                      name: 'driver',
                      isActive: true,
                    },
                  },
                },
              },
            ],
          },
          {
            OR: [
              { name: { contains: 'driver', mode: 'insensitive' } },
              { email: { contains: 'driver', mode: 'insensitive' } },
            ],
          },
        ],
      },
      include: expect.any(Object),
      orderBy: { createdAt: 'desc' },
    });
  });

  it('should allow admin to list all users cleanly and forbid driver with only user.view.own', async () => {
    prismaMock.user.findMany.mockResolvedValue([
      {
        id: driverUser.id,
        name: 'Driver Dummy',
        email: 'driver@auto.local',
        passwordHash: 'secret-hash',
        phone: '08123',
        role: Role.DRIVER,
        fcmToken: 'secret-fcm',
        emailVerified: true,
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
        _count: { vehicles: 1 },
        userRoles: [{ role: { name: 'driver' } }],
      },
    ]);

    const res = await service.findAll({ role: Role.DRIVER, search: 'driver' }, adminUser);
    const plain = instanceToPlain(res);
    expect(plain[0].passwordHash).toBeUndefined();
    expect(plain[0].fcmToken).toBeUndefined();
    expect(plain[0]._count.vehicles).toBe(1);
    expect(plain[0].roles).toEqual(['driver']);

    await expect(service.findAll({}, driverUser)).rejects.toThrow(ForbiddenException);
  });

  it('should allow DRIVER to view/update own profile and forbid accessing another user profile', async () => {
    prismaMock.user.findUnique.mockResolvedValue({
      id: driverUser.id,
      name: 'Driver',
      email: 'driver@auto.local',
      passwordHash: 'hash',
      phone: null,
      role: Role.DRIVER,
      fcmToken: null,
      emailVerified: true,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
      vehicles: [],
      userRoles: [],
    });

    const own = await service.findOne(driverUser.id, driverUser);
    expect(own.id).toBe(driverUser.id);

    await expect(service.findOne(adminUser.id, driverUser)).rejects.toThrow(ForbiddenException);
    await expect(
      service.update(adminUser.id, { name: 'Hacked' }, driverUser),
    ).rejects.toThrow(ForbiddenException);
  });

  it('should prevent DRIVER from toggling isActive and prevent admin self-deactivation or self-deletion', async () => {
    await expect(
      service.update(driverUser.id, { isActive: false }, driverUser),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.update(adminUser.id, { isActive: false }, adminUser),
    ).rejects.toThrow(BadRequestException);

    await expect(service.remove(adminUser.id, adminUser)).rejects.toThrow(BadRequestException);
    expect(prismaMock.user.delete).not.toHaveBeenCalled();
  });

  it('should assign roles, sync legacy users.role, and invalidate user cache', async () => {
    const adminRoleId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    prismaMock.user.findUnique
      .mockResolvedValueOnce({ id: driverUser.id })
      .mockResolvedValueOnce({
        id: driverUser.id,
        email: driverUser.email,
        name: driverUser.name,
        role: Role.ADMIN,
        isActive: true,
        userRoles: [{ role: { id: adminRoleId, name: 'admin', description: 'Admin', isActive: true } }],
      });
    prismaMock.rbacRole.findMany.mockResolvedValue([
      { id: adminRoleId, name: 'admin', isActive: true },
    ]);
    prismaMock.userRole.createMany.mockResolvedValue({ count: 1 });
    rbacCacheMock.syncUserPrimaryRole.mockResolvedValue(Role.ADMIN);

    const res = await service.assignRoles(driverUser.id, { roleIds: [adminRoleId] });

    expect(prismaMock.userRole.createMany).toHaveBeenCalledWith({
      data: [{ userId: driverUser.id, roleId: adminRoleId }],
      skipDuplicates: true,
    });
    expect(rbacCacheMock.syncUserPrimaryRole).toHaveBeenCalledWith(driverUser.id, prismaMock);
    expect(rbacCacheMock.invalidateUser).toHaveBeenCalledWith(driverUser.id);
    expect(res.primaryRole).toBe(Role.ADMIN);
  });

  it('should prevent admin from removing admin role from themselves and handle missing role assignment', async () => {
    const adminRoleId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    prismaMock.user.findUnique.mockResolvedValue({ id: adminUser.id });
    prismaMock.rbacRole.findUnique.mockResolvedValue({ id: adminRoleId, name: 'admin' });
    prismaMock.userRole.findUnique.mockResolvedValue({ id: 'ur-1' });

    await expect(service.removeRole(adminUser.id, adminRoleId, adminUser)).rejects.toThrow(
      BadRequestException,
    );

    prismaMock.user.findUnique.mockResolvedValueOnce({ id: driverUser.id });
    prismaMock.rbacRole.findUnique.mockResolvedValueOnce({ id: adminRoleId, name: 'admin' });
    prismaMock.userRole.findUnique.mockResolvedValueOnce(null);

    await expect(service.removeRole(driverUser.id, adminRoleId, adminUser)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('should revoke all active refresh tokens and invalidate RBAC cache when admin deactivates a user', async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce({
      id: driverUser.id,
      email: driverUser.email,
      isActive: true,
    });
    prismaMock.user.update.mockResolvedValueOnce({
      id: driverUser.id,
      name: 'Driver',
      email: driverUser.email,
      passwordHash: 'hash',
      phone: null,
      role: Role.DRIVER,
      fcmToken: null,
      emailVerified: true,
      isActive: false,
      createdAt: new Date(),
      updatedAt: new Date(),
      userRoles: [{ role: { name: 'driver' } }],
    });
    prismaMock.refreshToken.updateMany.mockResolvedValueOnce({ count: 2 });

    const res = await service.update(driverUser.id, { isActive: false }, adminUser);

    expect(res.isActive).toBe(false);
    expect(prismaMock.refreshToken.updateMany).toHaveBeenCalledWith({
      where: {
        userId: driverUser.id,
        revokedAt: null,
      },
      data: {
        revokedAt: expect.any(Date),
      },
    });
    expect(rbacCacheMock.invalidateUser).toHaveBeenCalledWith(driverUser.id);
  });

  it('should create user with emailVerified=true, assign active roles, sync legacy role, and reject duplicate email or inactive role', async () => {
    const staffRoleId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

    prismaMock.user.findUnique.mockResolvedValueOnce(null);
    prismaMock.rbacRole.findMany.mockResolvedValueOnce([
      { id: staffRoleId, name: 'catalog_admin', isActive: true },
    ]);
    prismaMock.user.create.mockResolvedValueOnce({ id: 'new-user-id' });
    prismaMock.userRole.createMany.mockResolvedValueOnce({ count: 1 });
    rbacCacheMock.syncUserPrimaryRole.mockResolvedValueOnce(Role.DRIVER);
    prismaMock.user.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'new-user-id',
      name: 'Siti Rahma',
      email: 'siti@auto.local',
      passwordHash: 'bcrypt-hash',
      phone: '081234567890',
      role: Role.DRIVER,
      fcmToken: null,
      emailVerified: true,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
      _count: { vehicles: 0 },
      userRoles: [{ role: { name: 'catalog_admin' } }],
    });

    const created = await service.create({
      name: '  Siti Rahma  ',
      email: '  SITI@AUTO.LOCAL ',
      password: 'Password123!',
      phone: ' 081234567890 ',
      roleIds: [staffRoleId, staffRoleId],
    });

    expect(created.email).toBe('siti@auto.local');
    expect(created.emailVerified).toBe(true);
    expect(created.roles).toEqual(['catalog_admin']);
    expect(prismaMock.user.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        name: 'Siti Rahma',
        email: 'siti@auto.local',
        phone: '081234567890',
        emailVerified: true,
        isActive: true,
      }),
      select: { id: true },
    });
    expect(prismaMock.userRole.createMany).toHaveBeenCalledWith({
      data: [{ userId: 'new-user-id', roleId: staffRoleId }],
      skipDuplicates: true,
    });
    expect(rbacCacheMock.invalidateUser).toHaveBeenCalledWith('new-user-id');

    // Duplicate email -> ConflictException
    prismaMock.user.findUnique.mockResolvedValueOnce({ id: 'existing-id' });
    await expect(
      service.create({
        name: 'Dup',
        email: 'siti@auto.local',
        password: 'Password123!',
      }),
    ).rejects.toThrow('Email siti@auto.local sudah terdaftar');

    // Inactive role -> BadRequestException
    prismaMock.user.findUnique.mockResolvedValueOnce(null);
    prismaMock.rbacRole.findMany.mockResolvedValueOnce([
      { id: staffRoleId, name: 'old_role', isActive: false },
    ]);
    await expect(
      service.create({
        name: 'User',
        email: 'fresh@auto.local',
        password: 'Password123!',
        roleIds: [staffRoleId],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('should filter users by RBAC roleName slug and boolean isActive', async () => {
    prismaMock.user.findMany.mockResolvedValueOnce([]);

    await service.findAll(
      { roleName: 'Catalog_Admin', isActive: false },
      adminUser,
    );

    expect(prismaMock.user.findMany).toHaveBeenCalledWith({
      where: {
        AND: [
          {
            userRoles: {
              some: {
                role: {
                  name: 'catalog_admin',
                  isActive: true,
                },
              },
            },
          },
          { isActive: false },
        ],
      },
      include: expect.any(Object),
      orderBy: { createdAt: 'desc' },
    });
  });
});
