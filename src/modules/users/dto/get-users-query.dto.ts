import { ApiPropertyOptional } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { IsEnum, IsOptional, IsString } from 'class-validator';

export class GetUsersQueryDto {
  @ApiPropertyOptional({ enum: Role, description: 'Filter berdasarkan peran user' })
  @IsOptional()
  @IsEnum(Role)
  role?: Role;

  @ApiPropertyOptional({ description: 'Pencarian nama atau email (case-insensitive)' })
  @IsOptional()
  @IsString()
  search?: string;
}
