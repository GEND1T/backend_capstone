import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface.js';
import { UserEntity } from '../users/entities/user.entity.js';
import { type AuthRequestMetadata, AuthService } from './auth.service.js';
import { AuthResponseDto } from './dto/auth-response.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { LogoutAllResponseDto, LogoutResponseDto } from './dto/logout-response.dto.js';
import { RefreshTokenDto } from './dto/refresh-token.dto.js';
import { RegisterResponseDto } from './dto/register-response.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { ResendOtpDto } from './dto/resend-otp.dto.js';
import { VerifyEmailDto } from './dto/verify-email.dto.js';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Post('register')
  @ApiOperation({
    summary: 'Registrasi akun pengemudi (DRIVER)',
    description:
      'Mendaftarkan user baru dengan peran tetap DRIVER dan mengirim kode OTP 6 digit ke email. Token JWT baru diterbitkan setelah email diverifikasi.',
  })
  @ApiCreatedResponse({ type: RegisterResponseDto })
  @ApiConflictResponse({ description: 'Email sudah terdaftar' })
  register(@Body() dto: RegisterDto) {
    return this.authService.register(dto);
  }

  @Public()
  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Verifikasi email dengan kode OTP',
    description:
      'Memvalidasi kode OTP 6 digit (berlaku 5 menit, maksimal 5 percobaan) dan mengembalikan JWT access token serta refresh token.',
  })
  @ApiOkResponse({ type: AuthResponseDto })
  @ApiBadRequestResponse({ description: 'Kode OTP salah, kedaluwarsa, atau percobaan habis' })
  @ApiNotFoundResponse({ description: 'Email belum terdaftar' })
  verifyEmail(@Body() dto: VerifyEmailDto, @Req() req: Request) {
    return this.authService.verifyEmail(dto, this.extractRequestMetadata(req));
  }

  @Public()
  @Post('resend-otp')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Kirim ulang kode OTP verifikasi',
    description: 'Mengirim kode OTP baru dengan jeda minimal 60 detik antar permintaan.',
  })
  @ApiOkResponse({ type: RegisterResponseDto })
  @ApiBadRequestResponse({ description: 'Email sudah diverifikasi' })
  @ApiNotFoundResponse({ description: 'Email belum terdaftar' })
  @ApiTooManyRequestsResponse({ description: 'Masih dalam masa jeda 60 detik' })
  resendOtp(@Body() dto: ResendOtpDto) {
    return this.authService.resendOtp(dto);
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Login user (ADMIN atau DRIVER)',
    description: 'Memvalidasi email & password dan mengembalikan JWT access token serta refresh token.',
  })
  @ApiOkResponse({ type: AuthResponseDto })
  @ApiUnauthorizedResponse({ description: 'Email atau password salah' })
  @ApiForbiddenResponse({
    description: 'Email belum diverifikasi (body berisi `code: "EMAIL_NOT_VERIFIED"`)',
  })
  login(@Body() dto: LoginDto, @Req() req: Request) {
    return this.authService.login(dto, this.extractRequestMetadata(req));
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Rotasi refresh token dan terbitkan access token baru',
    description:
      'Memvalidasi refresh token, melakukan rotasi atomik ke token baru, dan mencabut seluruh sesi user apabila terdeteksi penggunaan ulang (reuse detection).',
  })
  @ApiOkResponse({ type: AuthResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Refresh token tidak valid, kedaluwarsa, dicabut/digunakan ulang, atau akun non-aktif',
  })
  refresh(@Body() dto: RefreshTokenDto, @Req() req: Request) {
    return this.authService.refresh(dto, this.extractRequestMetadata(req));
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Logout dari sesi perangkat saat ini',
    description: 'Mencabut refresh token spesifik milik user yang sedang login secara idempotent.',
  })
  @ApiOkResponse({ type: LogoutResponseDto })
  @ApiUnauthorizedResponse({ description: 'Token JWT tidak valid atau belum dikirim' })
  logout(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Body() dto: RefreshTokenDto,
  ) {
    return this.authService.logout(currentUser.id, dto);
  }

  @Post('logout-all')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Logout dari seluruh perangkat aktif',
    description: 'Mencabut seluruh refresh token aktif milik user yang sedang login.',
  })
  @ApiOkResponse({ type: LogoutAllResponseDto })
  @ApiUnauthorizedResponse({ description: 'Token JWT tidak valid atau belum dikirim' })
  logoutAll(@CurrentUser() currentUser: AuthenticatedUser) {
    return this.authService.logoutAll(currentUser.id);
  }

  @Get('me')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Ambil profil user yang sedang login',
    description: 'Mengembalikan profil lengkap beserta jumlah kendaraan milik user.',
  })
  @ApiOkResponse({ type: UserEntity })
  @ApiUnauthorizedResponse({ description: 'Token JWT tidak valid atau belum dikirim' })
  me(@CurrentUser() currentUser: AuthenticatedUser) {
    return this.authService.getProfile(currentUser.id);
  }

  private extractRequestMetadata(req: Request): AuthRequestMetadata {
    const rawUserAgent = req.headers?.['user-agent'];
    const userAgentValue = Array.isArray(rawUserAgent) ? rawUserAgent[0] : rawUserAgent;
    const userAgent =
      typeof userAgentValue === 'string' && userAgentValue.trim().length > 0
        ? userAgentValue.trim().slice(0, 512)
        : null;

    const rawForwarded = req.headers?.['x-forwarded-for'];
    const forwardedHeader = Array.isArray(rawForwarded) ? rawForwarded[0] : rawForwarded;
    const firstForwardedIp =
      typeof forwardedHeader === 'string' ? forwardedHeader.split(',')[0]?.trim() : undefined;
    const candidateIp = firstForwardedIp || req.ip || req.socket?.remoteAddress || null;
    const ipAddress =
      typeof candidateIp === 'string' && candidateIp.trim().length > 0
        ? candidateIp.trim().slice(0, 128)
        : null;

    return { userAgent, ipAddress };
  }
}
