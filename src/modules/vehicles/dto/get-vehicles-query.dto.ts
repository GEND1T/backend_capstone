import { ApiPropertyOptional } from '@nestjs/swagger';
import { VehicleHealthStatus } from '@prisma/client';
import { IsEnum, IsOptional, IsString, IsUUID } from 'class-validator';

export class GetVehiclesQueryDto {
  @ApiPropertyOptional({ enum: VehicleHealthStatus, description: 'Filter status kesehatan mobil' })
  @IsOptional()
  @IsEnum(VehicleHealthStatus)
  healthStatus?: VehicleHealthStatus;

  @ApiPropertyOptional({ description: 'Pencarian plat nomor, brand, atau model' })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Filter pemilik kendaraan (khusus ADMIN)',
  })
  @IsOptional()
  @IsUUID()
  userId?: string;
}
