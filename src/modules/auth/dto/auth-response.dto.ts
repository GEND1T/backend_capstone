import { ApiProperty } from '@nestjs/swagger';
import { UserEntity } from '../../users/entities/user.entity.js';

export class AuthResponseDto {
  @ApiProperty({ description: 'JWT Bearer access token' })
  accessToken: string;

  @ApiProperty({ description: 'Opaque refresh token untuk rotasi sesi' })
  refreshToken: string;

  @ApiProperty({ type: UserEntity })
  user: UserEntity;

  constructor(partial: AuthResponseDto) {
    Object.assign(this, partial);
  }
}
