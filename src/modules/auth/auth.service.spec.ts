import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Role } from '@prisma/client';
import bcrypt from 'bcrypt';
import { instanceToPlain } from 'class-transformer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RBAC_ROLES } from '../../common/constants/rbac.constants.js';
import { EmailService } from '../../core/mail/email.service.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { RbacCacheService } from '../../core/rbac/rbac-cache.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { AuthService } from './auth.service.js';

describe('AuthService', () => {
  let service: AuthService;

  const prismaMock = {
    user: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    rbacRole: {
      findFirst: vi.fn(),
    },
    userRole: {
      create: vi.fn(),
    },
    refreshToken: {
      create: vi.fn(),
      findUnique: vi.fn(),
      updateMany: vi.fn(),
    },
    $transaction: vi.fn(),
  };

  const jwtServiceMock = {
    signAsync: vi.fn(),
  };

  const redisMock = {
    setEmailOtp: vi.fn(),
    getEmailOtp: vi.fn(),
    deleteEmailOtp: vi.fn(),
    registerEmailOtpFailure: vi.fn(),
    acquireCooldown: vi.fn(),
  };

  const emailMock = {
    sendEmailOtp: vi.fn(),
  };

  const rbacCacheMock = {
    invalidateUser: vi.fn(),
    getUserRbac: vi.fn(),
  };

  const configServiceMock = {
    get: vi.fn((key: string, defaultValue?: string) => {
      if (key === 'JWT_REFRESH_EXPIRES_IN') {
        return '30d';
      }
      return defaultValue;
    }),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.$transaction.mockImplementation(
      async (callback: (tx: typeof prismaMock) => Promise<unknown>) => callback(prismaMock),
    );
    prismaMock.rbacRole.findFirst.mockResolvedValue({ id: 'role-driver-id' });
    prismaMock.userRole.create.mockResolvedValue({ id: 'ur-1' });

    service = new AuthService(
      prismaMock as unknown as PrismaService,
      jwtServiceMock as unknown as JwtService,
      redisMock as unknown as RedisService,
      emailMock as unknown as EmailService,
      rbacCacheMock as unknown as RbacCacheService,
      configServiceMock as unknown as ConfigService,
    );
    prismaMock.refreshToken.create.mockResolvedValue({ id: 'rt-created' });
    prismaMock.refreshToken.updateMany.mockResolvedValue({ count: 1 });
  });

  describe('register', () => {
    it('should create an unverified active DRIVER, link driver role in user_roles, send OTP, and not return a token', async () => {
      prismaMock.user.findUnique.mockResolvedValue(null);
      prismaMock.user.create.mockImplementation(
        async ({ data }: { data: Record<string, unknown> }) => ({
          id: '11111111-1111-4111-8111-111111111111',
          ...data,
          emailVerified: false,
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
      );
      emailMock.sendEmailOtp.mockResolvedValue(undefined);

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
          isActive: true,
        }),
      });
      expect(prismaMock.rbacRole.findFirst).toHaveBeenCalledWith({
        where: { name: RBAC_ROLES.DRIVER, isActive: true },
        select: { id: true },
      });
      expect(prismaMock.userRole.create).toHaveBeenCalledWith({
        data: {
          userId: '11111111-1111-4111-8111-111111111111',
          roleId: 'role-driver-id',
        },
      });

      const createdArgs = prismaMock.user.create.mock.calls[0][0].data as { passwordHash: string };
      expect(await bcrypt.compare('Driver123!', createdArgs.passwordHash)).toBe(true);

      expect(redisMock.setEmailOtp).toHaveBeenCalledWith(
        'driver@auto.local',
        expect.stringMatching(/^\d{6}$/),
        300,
      );
      expect(emailMock.sendEmailOtp).toHaveBeenCalledWith(
        'driver@auto.local',
        redisMock.setEmailOtp.mock.calls[0][1],
      );
      expect(jwtServiceMock.signAsync).not.toHaveBeenCalled();
      expect(result).toEqual({
        email: 'driver@auto.local',
        message: 'Kode OTP verifikasi telah dikirim ke email',
      });
    });

    it('should still succeed when email delivery fails', async () => {
      prismaMock.user.findUnique.mockResolvedValue(null);
      prismaMock.user.create.mockResolvedValue({ id: 'id-1' });
      emailMock.sendEmailOtp.mockRejectedValue(new Error('smtp down'));

      await expect(
        service.register({ name: 'Dup', email: 'baru@auto.local', password: 'Driver123!' }),
      ).resolves.toMatchObject({ email: 'baru@auto.local' });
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

  describe('verifyEmail', () => {
    const unverifiedUser = {
      id: 'id-1',
      name: 'Driver Baru',
      email: 'baru@auto.local',
      passwordHash: 'hash',
      phone: null,
      role: Role.DRIVER,
      fcmToken: null,
      emailVerified: false,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    it('should mark the email verified, delete the OTP, and return thin JWT + RBAC fields', async () => {
      prismaMock.user.findUnique.mockResolvedValue(unverifiedUser);
      redisMock.getEmailOtp.mockResolvedValue('123456');
      prismaMock.user.update.mockResolvedValue({ ...unverifiedUser, emailVerified: true });
      rbacCacheMock.getUserRbac.mockResolvedValue({
        id: 'id-1',
        email: 'baru@auto.local',
        name: 'Driver Baru',
        role: Role.DRIVER,
        isActive: true,
        roles: ['driver'],
        permissions: ['vehicle.view.own', 'vehicle.identify'],
      });
      jwtServiceMock.signAsync.mockResolvedValue('jwt-verified');

      const result = await service.verifyEmail({ email: 'Baru@Auto.Local', code: '123456' });

      expect(prismaMock.user.update).toHaveBeenCalledWith({
        where: { id: 'id-1' },
        data: { emailVerified: true },
      });
      expect(redisMock.deleteEmailOtp).toHaveBeenCalledWith('baru@auto.local');
      expect(jwtServiceMock.signAsync).toHaveBeenCalledWith({ sub: 'id-1' });
      expect(result.accessToken).toBe('jwt-verified');
      expect(result.refreshToken).toMatch(/^[a-f0-9]{128}$/);
      expect(prismaMock.refreshToken.create).toHaveBeenCalledTimes(1);
      expect(result.user.role).toBe(Role.DRIVER);
      expect(result.user.roles).toEqual(['driver']);
      expect(result.user.permissions).toEqual(['vehicle.view.own', 'vehicle.identify']);
      expect(instanceToPlain(result).user.passwordHash).toBeUndefined();
    });

    it('should reject an expired or missing OTP', async () => {
      prismaMock.user.findUnique.mockResolvedValue(unverifiedUser);
      redisMock.getEmailOtp.mockResolvedValue(null);

      await expect(
        service.verifyEmail({ email: 'baru@auto.local', code: '123456' }),
      ).rejects.toThrow(BadRequestException);
      expect(prismaMock.user.update).not.toHaveBeenCalled();
    });

    it('should count a wrong code and wipe the OTP after 5 attempts', async () => {
      prismaMock.user.findUnique.mockResolvedValue(unverifiedUser);
      redisMock.getEmailOtp.mockResolvedValue('123456');
      redisMock.registerEmailOtpFailure.mockResolvedValue(5);

      await expect(
        service.verifyEmail({ email: 'baru@auto.local', code: '000000' }),
      ).rejects.toThrow('Terlalu banyak percobaan, minta kode OTP baru');
      expect(redisMock.deleteEmailOtp).toHaveBeenCalledWith('baru@auto.local');
      expect(prismaMock.user.update).not.toHaveBeenCalled();
    });

    it('should reject an unknown email', async () => {
      prismaMock.user.findUnique.mockResolvedValue(null);

      await expect(
        service.verifyEmail({ email: 'missing@auto.local', code: '123456' }),
      ).rejects.toThrow('Email missing@auto.local belum terdaftar');
    });
  });

  describe('resendOtp', () => {
    it('should enforce the 60 second cooldown', async () => {
      prismaMock.user.findUnique.mockResolvedValue({ emailVerified: false });
      redisMock.acquireCooldown.mockResolvedValue(false);

      await expect(service.resendOtp({ email: 'baru@auto.local' })).rejects.toMatchObject({
        status: 429,
      });
      expect(emailMock.sendEmailOtp).not.toHaveBeenCalled();
    });

    it('should issue a new OTP when the cooldown has passed', async () => {
      prismaMock.user.findUnique.mockResolvedValue({ emailVerified: false });
      redisMock.acquireCooldown.mockResolvedValue(true);
      emailMock.sendEmailOtp.mockResolvedValue(undefined);

      await expect(service.resendOtp({ email: 'baru@auto.local' })).resolves.toMatchObject({
        email: 'baru@auto.local',
      });
      expect(redisMock.setEmailOtp).toHaveBeenCalled();
      expect(emailMock.sendEmailOtp).toHaveBeenCalled();
    });
  });

  describe('login', () => {
    it('should validate password, sign thin JWT { sub }, and return backward-compatible role + roles + permissions', async () => {
      const passwordHash = await bcrypt.hash('Admin123!', 10);
      const adminId = '00000000-0000-4000-8000-000000000001';
      prismaMock.user.findUnique.mockResolvedValue({
        id: adminId,
        name: 'Admin Armada',
        email: 'admin@auto.local',
        passwordHash,
        phone: null,
        role: Role.ADMIN,
        fcmToken: null,
        emailVerified: true,
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      rbacCacheMock.getUserRbac.mockResolvedValue({
        id: adminId,
        name: 'Admin Armada',
        email: 'admin@auto.local',
        role: Role.ADMIN,
        isActive: true,
        roles: ['admin'],
        permissions: ['all.manage', 'user.manage'],
      });
      jwtServiceMock.signAsync.mockResolvedValue('admin-jwt');

      const res = await service.login({
        email: 'admin@auto.local',
        password: 'Admin123!',
      });

      expect(jwtServiceMock.signAsync).toHaveBeenCalledWith({ sub: adminId });
      expect(rbacCacheMock.invalidateUser).toHaveBeenCalledWith(adminId);
      expect(res.accessToken).toBe('admin-jwt');
      expect(res.refreshToken).toMatch(/^[a-f0-9]{128}$/);
      expect(prismaMock.refreshToken.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            userId: adminId,
            tokenHash: expect.stringMatching(/^[a-f0-9]{64}$/),
          }),
        }),
      );
      const createCall = prismaMock.refreshToken.create.mock.calls[0]?.[0] as {
        data: { tokenHash: string };
      };
      expect(createCall.data.tokenHash).not.toBe(res.refreshToken);
      expect(res.user.role).toBe(Role.ADMIN);
      expect(res.user.roles).toEqual(['admin']);
      expect(res.user.permissions).toEqual(['all.manage', 'user.manage']);
    });

    it('should block login when user isActive is false', async () => {
      const passwordHash = await bcrypt.hash('Driver123!', 10);
      prismaMock.user.findUnique.mockResolvedValue({
        id: 'id-disabled',
        name: 'Disabled Driver',
        email: 'disabled@auto.local',
        passwordHash,
        phone: null,
        role: Role.DRIVER,
        fcmToken: null,
        emailVerified: true,
        isActive: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      await expect(
        service.login({ email: 'disabled@auto.local', password: 'Driver123!' }),
      ).rejects.toThrow(UnauthorizedException);
      expect(jwtServiceMock.signAsync).not.toHaveBeenCalled();
    });

    it('should block login while the email is not verified', async () => {
      const passwordHash = await bcrypt.hash('Driver123!', 10);
      prismaMock.user.findUnique.mockResolvedValue({
        id: 'id-1',
        name: 'Driver Baru',
        email: 'baru@auto.local',
        passwordHash,
        phone: null,
        role: Role.DRIVER,
        fcmToken: null,
        emailVerified: false,
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      await expect(
        service.login({ email: 'baru@auto.local', password: 'Driver123!' }),
      ).rejects.toThrow(ForbiddenException);
      expect(jwtServiceMock.signAsync).not.toHaveBeenCalled();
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
        emailVerified: true,
        isActive: true,
      });

      await expect(
        service.login({ email: 'admin@auto.local', password: 'WrongPassword' }),
      ).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('getProfile', () => {
    it('should return profile with backward-compatible role plus roles and permissions', async () => {
      const driverId = 'driver-1';
      prismaMock.user.findUnique.mockResolvedValue({
        id: driverId,
        name: 'Driver',
        email: 'driver@auto.local',
        passwordHash: 'secret',
        phone: null,
        role: Role.DRIVER,
        fcmToken: null,
        emailVerified: true,
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
        _count: { vehicles: 2 },
      });
      rbacCacheMock.getUserRbac.mockResolvedValue({
        id: driverId,
        name: 'Driver',
        email: 'driver@auto.local',
        role: Role.DRIVER,
        isActive: true,
        roles: ['driver'],
        permissions: ['vehicle.view.own', 'vehicle.identify'],
      });

      const profile = await service.getProfile(driverId);

      expect(profile.role).toBe(Role.DRIVER);
      expect(profile.roles).toEqual(['driver']);
      expect(profile.permissions).toEqual(['vehicle.view.own', 'vehicle.identify']);
      expect(profile._count?.vehicles).toBe(2);
    });
  });

  describe('refresh', () => {
    const hashRaw = (raw: string) => createHash('sha256').update(raw).digest('hex');

    it('should atomically rotate refresh token, store replacedByTokenId, sanitize metadata, and return new tokens', async () => {
      const driverId = 'driver-rotate-1';
      const oldRawToken = 'old-raw-refresh-token';
      const oldHash = hashRaw(oldRawToken);
      const longUserAgent = 'U'.repeat(700);

      prismaMock.refreshToken.findUnique.mockResolvedValue({
        id: 'rt-old-1',
        userId: driverId,
        tokenHash: oldHash,
        expiresAt: new Date(Date.now() + 60_000),
        revokedAt: null,
        replacedByTokenId: null,
        user: {
          id: driverId,
          name: 'Driver Rotate',
          email: 'rotate@auto.local',
          role: Role.DRIVER,
          isActive: true,
          emailVerified: true,
          passwordHash: 'secret-hash',
          fcmToken: null,
          phone: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      });

      const txMock = {
        refreshToken: {
          create: vi.fn().mockResolvedValue({ id: 'rt-new-1' }),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
      };
      prismaMock.$transaction.mockImplementationOnce(
        async (callback: (tx: typeof txMock) => Promise<unknown>) => callback(txMock),
      );
      jwtServiceMock.signAsync.mockResolvedValueOnce('new-access-jwt');
      rbacCacheMock.getUserRbac.mockResolvedValueOnce({
        id: driverId,
        name: 'Driver Rotate',
        email: 'rotate@auto.local',
        role: Role.DRIVER,
        isActive: true,
        roles: ['driver'],
        permissions: ['vehicle.view.own', 'vehicle.identify'],
      });

      const res = await service.refresh(
        { refreshToken: oldRawToken },
        { userAgent: longUserAgent, ipAddress: '198.51.100.42' },
      );

      expect(prismaMock.refreshToken.findUnique).toHaveBeenCalledWith({
        where: { tokenHash: oldHash },
        include: { user: true },
      });
      expect(txMock.refreshToken.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          userId: driverId,
          tokenHash: expect.stringMatching(/^[a-f0-9]{64}$/),
          expiresAt: expect.any(Date),
          userAgent: 'U'.repeat(512),
          ipAddress: '198.51.100.42',
        }),
      });
      const txCreateArg = txMock.refreshToken.create.mock.calls[0]?.[0] as {
        data: { tokenHash: string; userAgent: string };
      };
      expect(txCreateArg.data.userAgent).toHaveLength(512);
      expect(txCreateArg.data.tokenHash).toBe(hashRaw(res.refreshToken));
      expect(txMock.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { id: 'rt-old-1', revokedAt: null },
        data: {
          revokedAt: expect.any(Date),
          replacedByTokenId: 'rt-new-1',
        },
      });
      expect(rbacCacheMock.invalidateUser).toHaveBeenCalledWith(driverId);
      expect(res.accessToken).toBe('new-access-jwt');
      expect(res.refreshToken).toMatch(/^[a-f0-9]{128}$/);
      expect(res.refreshToken).not.toBe(oldRawToken);
      expect(res.user.roles).toEqual(['driver']);
      expect(instanceToPlain(res).user.passwordHash).toBeUndefined();
    });

    it('should detect reuse of a revoked refresh token, revoke all active user sessions, and throw 401', async () => {
      const driverId = 'driver-reuse-1';
      prismaMock.refreshToken.findUnique.mockResolvedValue({
        id: 'rt-revoked-1',
        userId: driverId,
        tokenHash: hashRaw('reused-raw-token'),
        expiresAt: new Date(Date.now() + 60_000),
        revokedAt: new Date(Date.now() - 10_000),
        user: {
          id: driverId,
          isActive: true,
        },
      });

      await expect(service.refresh({ refreshToken: 'reused-raw-token' })).rejects.toThrow(
        UnauthorizedException,
      );

      expect(prismaMock.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { userId: driverId, revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });

    it('should handle rotation race condition (tx updateMany count === 0) by rolling back tx and revoking all active tokens outside tx', async () => {
      const driverId = 'driver-race-1';
      prismaMock.refreshToken.findUnique.mockResolvedValue({
        id: 'rt-race-1',
        userId: driverId,
        tokenHash: hashRaw('raced-raw-token'),
        expiresAt: new Date(Date.now() + 60_000),
        revokedAt: null,
        user: {
          id: driverId,
          isActive: true,
        },
      });

      const txMock = {
        refreshToken: {
          create: vi.fn().mockResolvedValue({ id: 'rt-raced-new' }),
          updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
      };
      prismaMock.$transaction.mockImplementationOnce(
        async (callback: (tx: typeof txMock) => Promise<unknown>) => callback(txMock),
      );

      await expect(service.refresh({ refreshToken: 'raced-raw-token' })).rejects.toThrow(
        UnauthorizedException,
      );

      // Inside tx: attempted single-row conditional revoke, returned 0, threw before committing
      expect(txMock.refreshToken.create).toHaveBeenCalledTimes(1);
      expect(txMock.refreshToken.updateMany).toHaveBeenCalledTimes(1);
      expect(txMock.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { id: 'rt-race-1', revokedAt: null },
        data: {
          revokedAt: expect.any(Date),
          replacedByTokenId: 'rt-raced-new',
        },
      });
      // Outside tx: mass revocation persists even after transaction rollback
      expect(prismaMock.refreshToken.updateMany).toHaveBeenCalledTimes(1);
      expect(prismaMock.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { userId: driverId, revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
    });

    it('should reject unknown, expired, or inactive-user refresh tokens with 401', async () => {
      prismaMock.refreshToken.findUnique.mockResolvedValueOnce(null);
      await expect(service.refresh({ refreshToken: 'unknown-token' })).rejects.toThrow(
        UnauthorizedException,
      );

      prismaMock.refreshToken.findUnique.mockResolvedValueOnce({
        id: 'rt-expired',
        userId: 'driver-exp',
        tokenHash: hashRaw('expired-token'),
        expiresAt: new Date(Date.now() - 1000),
        revokedAt: null,
        user: { id: 'driver-exp', isActive: true },
      });
      await expect(service.refresh({ refreshToken: 'expired-token' })).rejects.toThrow(
        UnauthorizedException,
      );

      prismaMock.refreshToken.findUnique.mockResolvedValueOnce({
        id: 'rt-inactive',
        userId: 'driver-inactive',
        tokenHash: hashRaw('inactive-token'),
        expiresAt: new Date(Date.now() + 60_000),
        revokedAt: null,
        user: { id: 'driver-inactive', isActive: false },
      });
      await expect(service.refresh({ refreshToken: 'inactive-token' })).rejects.toThrow(
        UnauthorizedException,
      );

      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('logout', () => {
    it('should revoke only the hashed refresh token belonging to current user idempotently', async () => {
      const rawToken = 'logout-raw-token';
      const expectedHash = createHash('sha256').update(rawToken).digest('hex');
      prismaMock.refreshToken.updateMany.mockResolvedValueOnce({ count: 0 });

      const res = await service.logout('driver-1', { refreshToken: rawToken });

      expect(prismaMock.refreshToken.updateMany).toHaveBeenCalledWith({
        where: {
          tokenHash: expectedHash,
          userId: 'driver-1',
          revokedAt: null,
        },
        data: { revokedAt: expect.any(Date) },
      });
      expect(res.loggedOut).toBe(true);
    });
  });

  describe('logoutAll', () => {
    it('should revoke all active refresh tokens for the user and return revokedCount', async () => {
      prismaMock.refreshToken.updateMany.mockResolvedValueOnce({ count: 4 });

      const res = await service.logoutAll('driver-1');

      expect(prismaMock.refreshToken.updateMany).toHaveBeenCalledWith({
        where: {
          userId: 'driver-1',
          revokedAt: null,
        },
        data: { revokedAt: expect.any(Date) },
      });
      expect(res).toEqual(
        expect.objectContaining({
          loggedOut: true,
          revokedCount: 4,
          message: 'Seluruh sesi perangkat telah diakhiri',
        }),
      );
    });
  });
});
