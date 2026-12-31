import { ApiPropertyOptional } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';

export class GetUsersQueryDto {
  @ApiPropertyOptional({ enum: Role, description: 'Filter berdasarkan peran legacy user' })
  @IsOptional()
  @IsEnum(Role)
  role?: Role;

  @ApiPropertyOptional({
    example: 'catalog_admin',
    description: 'Filter berdasarkan slug nama role RBAC aktif pada relasi user_roles',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  roleName?: string;

  @ApiPropertyOptional({
    type: Boolean,
    description: 'Filter berdasarkan status aktif/nonaktif akun (true/false)',
  })
  @IsOptional()
  @Transform(({ obj, key }) => {
    const raw = (obj as Record<string, unknown>)[key];
    if (raw === undefined || raw === null || raw === '') return undefined;
    if (raw === true || raw === 'true') return true;
    if (raw === false || raw === 'false') return false;
    return raw;
  })
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ description: 'Pencarian nama atau email (case-insensitive)' })
  @IsOptional()
  @IsString()
  search?: string;
}
