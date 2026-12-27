import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString } from 'class-validator';

export class RefreshTokenDto {
  @ApiProperty({
    description:
      'Opaque refresh token yang diperoleh saat login, verify-email, atau refresh sebelumnya',
  })
  @IsString()
  @IsNotEmpty()
  refreshToken: string;
}
