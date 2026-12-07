import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Role } from '@prisma/client';
import bcrypt from 'bcrypt';
import { instanceToPlain } from 'class-transformer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { AuthService } from './auth.service.js';

describe('AuthService', () => {
  let service: AuthService;

  const prismaMock = {
    user: {
      findUnique: vi.fn(),
      create: vi.fn(),
    },
  };

  const jwtServiceMock = {
    signAsync: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    service = new AuthService(
      prismaMock as unknown as PrismaService,
      jwtServiceMock as unknown as JwtService,
    );
  });

  describe('register', () => {
    it('should hash password with bcrypt, force role DRIVER, exclude sensitive fields, and return JWT', async () => {
      prismaMock.user.findUnique.mockResolvedValue(null);
      prismaMock.user.create.mockImplementation(
        async ({ data }: { data: Record<string, unknown> }) => ({
          id: '11111111-1111-4111-8111-111111111111',
          ...data,
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
      );
      jwtServiceMock.signAsync.mockResolvedValue('mock-jwt-token');

      const result = await service.register({
        name: 'Driver Baru',
        email: 'Driver@Auto.Local',
        password: 'Driver123!',
        phone: '081234567890',
        fcmToken: 'secret-fcm',
      });

      expect(prismaMock.user.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          email: 'driver@auto.local',
          role: Role.DRIVER,
        }),
      });
      const createdArgs = prismaMock.user.create.mock.calls[0][0].data as { passwordHash: string };
      expect(createdArgs.passwordHash).not.toBe('Driver123!');
      expect(await bcrypt.compare('Driver123!', createdArgs.passwordHash)).toBe(true);

      expect(result.accessToken).toBe('mock-jwt-token');
      const plain = instanceToPlain(result);
      expect(plain.user.passwordHash).toBeUndefined();
      expect(plain.user.fcmToken).toBeUndefined();
      expect(plain.user.role).toBe(Role.DRIVER);
    });

    it('should throw ConflictException when email already exists', async () => {
      prismaMock.user.findUnique.mockResolvedValue({ id: 'existing-id' });

      await expect(
        service.register({
          name: 'Dup',
          email: 'driver@auto.local',
          password: 'Driver123!',
        }),
      ).rejects.toThrow(ConflictException);
      expect(prismaMock.user.create).not.toHaveBeenCalled();
    });
  });

  describe('login', () => {
    it('should validate password via bcrypt.compare and return accessToken', async () => {
      const passwordHash = await bcrypt.hash('Admin123!', 10);
      prismaMock.user.findUnique.mockResolvedValue({
        id: '00000000-0000-4000-8000-000000000001',
        name: 'Admin Armada',
        email: 'admin@auto.local',
        passwordHash,
        phone: null,
        role: Role.ADMIN,
        fcmToken: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      jwtServiceMock.signAsync.mockResolvedValue('admin-jwt');

      const res = await service.login({
        email: 'admin@auto.local',
        password: 'Admin123!',
      });

      expect(res.accessToken).toBe('admin-jwt');
      expect(res.user.role).toBe(Role.ADMIN);
    });

    it('should throw UnauthorizedException when password or email is invalid', async () => {
      const passwordHash = await bcrypt.hash('Admin123!', 10);
      prismaMock.user.findUnique.mockResolvedValueOnce(null);

      await expect(
        service.login({ email: 'missing@auto.local', password: 'Admin123!' }),
      ).rejects.toThrow(UnauthorizedException);

      prismaMock.user.findUnique.mockResolvedValueOnce({
        id: 'id-1',
        email: 'admin@auto.local',
        passwordHash,
        role: Role.ADMIN,
      });

      await expect(
        service.login({ email: 'admin@auto.local', password: 'WrongPassword' }),
      ).rejects.toThrow(UnauthorizedException);
    });
  });
});
