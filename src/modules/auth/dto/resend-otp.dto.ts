import { ApiProperty } from '@nestjs/swagger';
import { IsEmail } from 'class-validator';

export class ResendOtpDto {
  @ApiProperty({ example: 'driver.baru@auto.local' })
  @IsEmail()
  email: string;
}
