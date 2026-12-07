import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { instanceToPlain } from 'class-transformer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { UsersService } from './users.service.js';

describe('UsersService', () => {
  let service: UsersService;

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

  const prismaMock = {
    user: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    service = new UsersService(prismaMock as unknown as PrismaService);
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
        createdAt: new Date(),
        updatedAt: new Date(),
        _count: { vehicles: 1 },
      },
    ]);

    const res = await service.findAll({ role: Role.DRIVER, search: 'driver' });

    expect(prismaMock.user.findMany).toHaveBeenCalledWith({
      where: {
        role: Role.DRIVER,
        OR: [
          { name: { contains: 'driver', mode: 'insensitive' } },
          { email: { contains: 'driver', mode: 'insensitive' } },
        ],
      },
      include: { _count: { select: { vehicles: true } } },
      orderBy: { createdAt: 'desc' },
    });
    const plain = instanceToPlain(res);
    expect(plain[0].passwordHash).toBeUndefined();
    expect(plain[0].fcmToken).toBeUndefined();
    expect(plain[0]._count.vehicles).toBe(1);
  });

  it('should prevent DRIVER from viewing another user profile', async () => {
    await expect(service.findOne(adminUser.id, driverUser)).rejects.toThrow(ForbiddenException);
  });

  it('should throw BadRequestException if admin tries to delete themselves', async () => {
    await expect(service.remove(adminUser.id, adminUser)).rejects.toThrow(BadRequestException);
    expect(prismaMock.user.delete).not.toHaveBeenCalled();
  });
});
