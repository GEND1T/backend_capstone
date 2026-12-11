import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Role } from '@prisma/client';
import bcrypt from 'bcrypt';
import { instanceToPlain } from 'class-transformer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EmailService } from '../../core/mail/email.service.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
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

  beforeEach(() => {
    vi.clearAllMocks();
    service = new AuthService(
      prismaMock as unknown as PrismaService,
      jwtServiceMock as unknown as JwtService,
      redisMock as unknown as RedisService,
      emailMock as unknown as EmailService,
    );
  });

  describe('register', () => {
    it('should create an unverified DRIVER, send an OTP, and not return a token', async () => {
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
        }),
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
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    it('should mark the email verified, delete the OTP, and return a token', async () => {
      prismaMock.user.findUnique.mockResolvedValue(unverifiedUser);
      redisMock.getEmailOtp.mockResolvedValue('123456');
      prismaMock.user.update.mockResolvedValue({ ...unverifiedUser, emailVerified: true });
      jwtServiceMock.signAsync.mockResolvedValue('jwt-verified');

      const result = await service.verifyEmail({ email: 'Baru@Auto.Local', code: '123456' });

      expect(prismaMock.user.update).toHaveBeenCalledWith({
        where: { id: 'id-1' },
        data: { emailVerified: true },
      });
      expect(redisMock.deleteEmailOtp).toHaveBeenCalledWith('baru@auto.local');
      expect(result.accessToken).toBe('jwt-verified');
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
        emailVerified: true,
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
      });

      await expect(
        service.login({ email: 'admin@auto.local', password: 'WrongPassword' }),
      ).rejects.toThrow(UnauthorizedException);
    });
  });
});
