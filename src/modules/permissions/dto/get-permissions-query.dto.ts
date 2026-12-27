import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

export class GetPermissionsQueryDto {
  @ApiPropertyOptional({ example: 'vehicle', description: 'Filter berdasarkan nama module' })
  @IsOptional()
  @IsString()
  module?: string;

  @ApiPropertyOptional({ example: 'identify', description: 'Pencarian nama atau deskripsi permission' })
  @IsOptional()
  @IsString()
  search?: string;
}
