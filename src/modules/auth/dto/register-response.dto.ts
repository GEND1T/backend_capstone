import { ApiProperty } from '@nestjs/swagger';

export class RegisterResponseDto {
  @ApiProperty({ example: 'driver.baru@auto.local' })
  email: string;

  @ApiProperty({ example: 'Kode OTP verifikasi telah dikirim ke email' })
  message: string;

  constructor(partial: RegisterResponseDto) {
    Object.assign(this, partial);
  }
}
