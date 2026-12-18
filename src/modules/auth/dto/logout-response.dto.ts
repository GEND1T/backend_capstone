import { ApiProperty } from '@nestjs/swagger';

export class LogoutResponseDto {
  @ApiProperty({ example: true })
  loggedOut: boolean;

  @ApiProperty({ example: 'Logout berhasil' })
  message: string;

  constructor(partial: LogoutResponseDto) {
    Object.assign(this, partial);
  }
}

export class LogoutAllResponseDto {
  @ApiProperty({ example: true })
  loggedOut: boolean;

  @ApiProperty({ example: 2, description: 'Jumlah sesi refresh token yang dicabut' })
  revokedCount: number;

  @ApiProperty({ example: 'Seluruh sesi perangkat telah diakhiri' })
  message: string;

  constructor(partial: LogoutAllResponseDto) {
    Object.assign(this, partial);
  }
}
