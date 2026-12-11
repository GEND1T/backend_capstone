import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Prisma, Role } from '@prisma/client';
import bcrypt from 'bcrypt';
import { randomInt } from 'node:crypto';
import { EmailService } from '../../core/mail/email.service.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { UserEntity } from '../users/entities/user.entity.js';
import { AuthResponseDto } from './dto/auth-response.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { RegisterResponseDto } from './dto/register-response.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { ResendOtpDto } from './dto/resend-otp.dto.js';
import { VerifyEmailDto } from './dto/verify-email.dto.js';
import { JwtPayload } from './strategies/jwt.strategy.js';

const BCRYPT_SALT_ROUNDS = 10;
const OTP_TTL_SECONDS = 300;
const OTP_MAX_ATTEMPTS = 5;
const OTP_RESEND_COOLDOWN_SECONDS = 60;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly redisService: RedisService,
    private readonly emailService: EmailService,
  ) {}

  async register(dto: RegisterDto): Promise<RegisterResponseDto> {
    const email = dto.email.trim().toLowerCase();

    const existing = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException(`Email ${email} sudah terdaftar`);
    }

    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_SALT_ROUNDS);

    try {
      await this.prisma.user.create({
        data: {
          name: dto.name.trim(),
          email,
          passwordHash,
          phone: dto.phone ?? null,
          fcmToken: dto.fcmToken ?? null,
          role: Role.DRIVER, // Public registration always enforces DRIVER
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException(`Email ${email} sudah terdaftar`);
      }
      throw error;
    }

    await this.issueOtp(email);

    return new RegisterResponseDto({
      email,
      message: 'Kode OTP verifikasi telah dikirim ke email',
    });
  }

  async verifyEmail(dto: VerifyEmailDto): Promise<AuthResponseDto> {
    const email = dto.email.trim().toLowerCase();

    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) {
      throw new NotFoundException(`Email ${email} belum terdaftar`);
    }
    if (user.emailVerified) {
      throw new BadRequestException('Email sudah diverifikasi, silakan login');
    }

    const code = await this.redisService.getEmailOtp(email);
    if (!code) {
      throw new BadRequestException('Kode OTP tidak ditemukan atau sudah kedaluwarsa');
    }

    if (code !== dto.code) {
      const attempts = await this.redisService.registerEmailOtpFailure(email, OTP_TTL_SECONDS);
      if (attempts >= OTP_MAX_ATTEMPTS) {
        await this.redisService.deleteEmailOtp(email);
        throw new BadRequestException('Terlalu banyak percobaan, minta kode OTP baru');
      }
      throw new BadRequestException('Kode OTP salah');
    }

    await this.redisService.deleteEmailOtp(email);
    const verified = await this.prisma.user.update({
      where: { id: user.id },
      data: { emailVerified: true },
    });

    const accessToken = await this.signToken({
      sub: verified.id,
      email: verified.email,
      role: verified.role,
    });

    return new AuthResponseDto({
      accessToken,
      user: new UserEntity(verified),
    });
  }

  async resendOtp(dto: ResendOtpDto): Promise<RegisterResponseDto> {
    const email = dto.email.trim().toLowerCase();

    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { emailVerified: true },
    });
    if (!user) {
      throw new NotFoundException(`Email ${email} belum terdaftar`);
    }
    if (user.emailVerified) {
      throw new BadRequestException('Email sudah diverifikasi, silakan login');
    }

    const allowed = await this.redisService.acquireCooldown(
      `otp:${email}`,
      OTP_RESEND_COOLDOWN_SECONDS,
    );
    if (!allowed) {
      throw new HttpException(
        'Tunggu 60 detik sebelum meminta kode baru',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    await this.issueOtp(email);

    return new RegisterResponseDto({
      email,
      message: 'Kode OTP baru telah dikirim ke email',
    });
  }

  async login(dto: LoginDto): Promise<AuthResponseDto> {
    const email = dto.email.trim().toLowerCase();

    const user = await this.prisma.user.findUnique({
      where: { email },
    });
    if (!user) {
      throw new UnauthorizedException('Email atau password salah');
    }

    const passwordValid = await bcrypt.compare(dto.password, user.passwordHash);
    if (!passwordValid) {
      throw new UnauthorizedException('Email atau password salah');
    }

    if (!user.emailVerified) {
      throw new ForbiddenException({
        message: 'Email belum diverifikasi, selesaikan verifikasi OTP',
        code: 'EMAIL_NOT_VERIFIED',
      });
    }

    const accessToken = await this.signToken({
      sub: user.id,
      email: user.email,
      role: user.role,
    });

    return new AuthResponseDto({
      accessToken,
      user: new UserEntity(user),
    });
  }

  async getProfile(userId: string): Promise<UserEntity> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        _count: {
          select: { vehicles: true },
        },
      },
    });

    if (!user) {
      throw new NotFoundException(`User with ID ${userId} not found`);
    }

    return new UserEntity(user);
  }

  /**
   * Generates a fresh 6-digit code, stores it in Redis, and emails it.
   * Delivery failure is logged but not fatal: the user can request a resend.
   */
  private async issueOtp(email: string): Promise<void> {
    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
    await this.redisService.setEmailOtp(email, code, OTP_TTL_SECONDS);

    try {
      await this.emailService.sendEmailOtp(email, code);
    } catch (error) {
      this.logger.error(`Gagal mengirim OTP ke ${email}: ${String(error)}`);
    }
  }

  private signToken(payload: JwtPayload): Promise<string> {
    return this.jwtService.signAsync(payload);
  }
}
