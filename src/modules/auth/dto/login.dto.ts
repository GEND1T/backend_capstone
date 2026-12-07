import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsNotEmpty, IsString } from 'class-validator';

export class LoginDto {
  @ApiProperty({ example: 'driver@auto.local' })
  @IsEmail()
  email: string;

  @ApiProperty({ example: 'Driver123!' })
  @IsString()
  @IsNotEmpty()
  password: string;
}
