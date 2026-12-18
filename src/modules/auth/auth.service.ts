import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Prisma, Role, User } from '@prisma/client';
import bcrypt from 'bcrypt';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { RBAC_ROLES } from '../../common/constants/rbac.constants.js';
import { EmailService } from '../../core/mail/email.service.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { RbacCacheService } from '../../core/rbac/rbac-cache.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { UserEntity } from '../users/entities/user.entity.js';
import { AuthResponseDto } from './dto/auth-response.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { LogoutAllResponseDto, LogoutResponseDto } from './dto/logout-response.dto.js';
import { RefreshTokenDto } from './dto/refresh-token.dto.js';
import { RegisterResponseDto } from './dto/register-response.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { ResendOtpDto } from './dto/resend-otp.dto.js';
import { VerifyEmailDto } from './dto/verify-email.dto.js';
import { JwtPayload } from './strategies/jwt.strategy.js';

export interface AuthRequestMetadata {
  userAgent?: string | null;
  ipAddress?: string | null;
}

class RefreshTokenRaceError extends Error {
  constructor() {
    super('Refresh token rotation race detected');
  }
}

const BCRYPT_SALT_ROUNDS = 10;
const OTP_TTL_SECONDS = 300;
const OTP_MAX_ATTEMPTS = 5;
const OTP_RESEND_COOLDOWN_SECONDS = 60;
const DEFAULT_REFRESH_EXPIRES_IN = '30d';
const DEFAULT_REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const REFRESH_TOKEN_BYTE_LENGTH = 64;
const MAX_USER_AGENT_LENGTH = 512;
const MAX_IP_ADDRESS_LENGTH = 128;

const DURATION_MULTIPLIERS_MS: Record<string, number> = {
  ms: 1,
  s: 1000,
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
};

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly refreshTtlMs: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly redisService: RedisService,
    private readonly emailService: EmailService,
    private readonly rbacCacheService: RbacCacheService,
    @Optional() private readonly configService?: ConfigService,
  ) {
    const rawRefreshTtl =
      this.configService?.get<string>('JWT_REFRESH_EXPIRES_IN') ?? DEFAULT_REFRESH_EXPIRES_IN;
    this.refreshTtlMs = this.parseDurationToMs(rawRefreshTtl, DEFAULT_REFRESH_TTL_MS);
  }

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
      await this.prisma.$transaction(async (tx) => {
        const createdUser = await tx.user.create({
          data: {
            name: dto.name.trim(),
            email,
            passwordHash,
            phone: dto.phone ?? null,
            fcmToken: dto.fcmToken ?? null,
            role: Role.DRIVER, // Public registration always enforces DRIVER
            isActive: true,
          },
        });

        const defaultDriverRole = await tx.rbacRole.findFirst({
          where: { name: RBAC_ROLES.DRIVER, isActive: true },
          select: { id: true },
        });

        if (defaultDriverRole) {
          await tx.userRole.create({
            data: {
              userId: createdUser.id,
              roleId: defaultDriverRole.id,
            },
          });
        }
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

  async verifyEmail(
    dto: VerifyEmailDto,
    metadata?: AuthRequestMetadata,
  ): Promise<AuthResponseDto> {
    const email = dto.email.trim().toLowerCase();

    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) {
      throw new NotFoundException(`Email ${email} belum terdaftar`);
    }
    if (user.isActive === false) {
      throw new UnauthorizedException('Akun tidak aktif atau dinonaktifkan');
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

    return this.issueAuthSession(verified, metadata);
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

  async login(dto: LoginDto, metadata?: AuthRequestMetadata): Promise<AuthResponseDto> {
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

    if (user.isActive === false) {
      throw new UnauthorizedException('Akun tidak aktif atau dinonaktifkan');
    }

    if (!user.emailVerified) {
      throw new ForbiddenException({
        message: 'Email belum diverifikasi, selesaikan verifikasi OTP',
        code: 'EMAIL_NOT_VERIFIED',
      });
    }

    return this.issueAuthSession(user, metadata);
  }

  async refresh(
    dto: RefreshTokenDto,
    metadata?: AuthRequestMetadata,
  ): Promise<AuthResponseDto> {
    const rawRefreshToken = dto.refreshToken?.trim();
    if (!rawRefreshToken) {
      throw new UnauthorizedException('Refresh token tidak valid');
    }

    const tokenHash = this.hashRefreshToken(rawRefreshToken);
    const existingToken = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!existingToken) {
      throw new UnauthorizedException('Refresh token tidak valid');
    }

    // Reuse detection: any attempt to reuse an already-revoked token revokes all sessions for the user
    if (existingToken.revokedAt !== null) {
      await this.revokeAllUserRefreshTokens(existingToken.userId);
      throw new UnauthorizedException(
        'Refresh token telah digunakan ulang atau dicabut, silakan login kembali',
      );
    }

    const now = new Date();
    if (existingToken.expiresAt <= now) {
      throw new UnauthorizedException('Refresh token telah kedaluwarsa');
    }

    if (!existingToken.user || existingToken.user.isActive === false) {
      await this.revokeAllUserRefreshTokens(existingToken.userId);
      throw new UnauthorizedException('Akun tidak aktif atau dinonaktifkan');
    }

    const nextRawToken = this.generateRawRefreshToken();
    const nextTokenHash = this.hashRefreshToken(nextRawToken);
    const nextExpiresAt = new Date(now.getTime() + this.refreshTtlMs);
    const sanitizedMeta = this.sanitizeMetadata(metadata);

    try {
      await this.prisma.$transaction(async (tx) => {
        const created = await tx.refreshToken.create({
          data: {
            userId: existingToken.userId,
            tokenHash: nextTokenHash,
            expiresAt: nextExpiresAt,
            userAgent: sanitizedMeta.userAgent,
            ipAddress: sanitizedMeta.ipAddress,
          },
        });

        const rotated = await tx.refreshToken.updateMany({
          where: {
            id: existingToken.id,
            revokedAt: null,
          },
          data: {
            revokedAt: now,
            replacedByTokenId: created.id,
          },
        });

        if (rotated.count === 0) {
          throw new RefreshTokenRaceError();
        }
      });
    } catch (error) {
      if (error instanceof RefreshTokenRaceError) {
        // Execute outside the rolled-back transaction so mass revocation persists
        await this.revokeAllUserRefreshTokens(existingToken.userId);
        throw new UnauthorizedException(
          'Refresh token telah digunakan ulang atau dicabut, silakan login kembali',
        );
      }
      throw error;
    }

    return this.buildAuthResponse(existingToken.user, nextRawToken);
  }

  async logout(userId: string, dto: RefreshTokenDto): Promise<LogoutResponseDto> {
    const rawRefreshToken = dto.refreshToken?.trim();
    if (rawRefreshToken) {
      const tokenHash = this.hashRefreshToken(rawRefreshToken);
      await this.prisma.refreshToken.updateMany({
        where: {
          tokenHash,
          userId,
          revokedAt: null,
        },
        data: {
          revokedAt: new Date(),
        },
      });
    }

    return new LogoutResponseDto({
      loggedOut: true,
      message: 'Logout berhasil',
    });
  }

  async logoutAll(userId: string): Promise<LogoutAllResponseDto> {
    const result = await this.revokeAllUserRefreshTokens(userId);

    return new LogoutAllResponseDto({
      loggedOut: true,
      revokedCount: result.count,
      message: 'Seluruh sesi perangkat telah diakhiri',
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

    if (user.isActive === false) {
      throw new UnauthorizedException('Akun tidak aktif atau dinonaktifkan');
    }

    const rbac = await this.rbacCacheService.getUserRbac(userId);

    return new UserEntity({
      ...user,
      role: rbac?.role ?? user.role,
      roles: rbac?.roles ?? [],
      permissions: rbac?.permissions ?? [],
    });
  }

  private async issueAuthSession(
    user: User,
    metadata?: AuthRequestMetadata,
  ): Promise<AuthResponseDto> {
    const rawRefreshToken = this.generateRawRefreshToken();
    const tokenHash = this.hashRefreshToken(rawRefreshToken);
    const expiresAt = new Date(Date.now() + this.refreshTtlMs);
    const sanitizedMeta = this.sanitizeMetadata(metadata);

    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash,
        expiresAt,
        userAgent: sanitizedMeta.userAgent,
        ipAddress: sanitizedMeta.ipAddress,
      },
    });

    return this.buildAuthResponse(user, rawRefreshToken);
  }

  private async buildAuthResponse(user: User, refreshToken: string): Promise<AuthResponseDto> {
    this.rbacCacheService.invalidateUser(user.id);
    const rbac = await this.rbacCacheService.getUserRbac(user.id);
    const accessToken = await this.signToken({ sub: user.id });

    return new AuthResponseDto({
      accessToken,
      refreshToken,
      user: new UserEntity({
        ...user,
        role: rbac?.role ?? user.role,
        roles: rbac?.roles ?? [],
        permissions: rbac?.permissions ?? [],
      }),
    });
  }

  private revokeAllUserRefreshTokens(userId: string) {
    return this.prisma.refreshToken.updateMany({
      where: {
        userId,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });
  }

  private generateRawRefreshToken(): string {
    return randomBytes(REFRESH_TOKEN_BYTE_LENGTH).toString('hex');
  }

  private hashRefreshToken(rawToken: string): string {
    return createHash('sha256').update(rawToken).digest('hex');
  }

  private sanitizeMetadata(metadata?: AuthRequestMetadata): {
    userAgent: string | null;
    ipAddress: string | null;
  } {
    const rawUa = metadata?.userAgent?.trim();
    const rawIp = metadata?.ipAddress?.trim();

    return {
      userAgent: rawUa ? rawUa.slice(0, MAX_USER_AGENT_LENGTH) : null,
      ipAddress: rawIp ? rawIp.slice(0, MAX_IP_ADDRESS_LENGTH) : null,
    };
  }

  private parseDurationToMs(rawDuration: string, fallbackMs: number): number {
    const trimmed = rawDuration.trim();
    if (!trimmed) {
      return fallbackMs;
    }

    if (/^\d+$/.test(trimmed)) {
      const seconds = Number(trimmed);
      return seconds > 0 ? seconds * 1000 : fallbackMs;
    }

    const match = /^(\d+)\s*(ms|s|m|h|d)$/i.exec(trimmed);
    if (!match) {
      return fallbackMs;
    }

    const amount = Number(match[1]);
    const unit = match[2].toLowerCase();
    const multiplier = DURATION_MULTIPLIERS_MS[unit];
    if (!Number.isFinite(amount) || amount <= 0 || !multiplier) {
      return fallbackMs;
    }

    return amount * multiplier;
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
