import { ApiPropertyOptional } from '@nestjs/swagger';
import { VehicleHealthStatus } from '@prisma/client';
import { IsEnum, IsIn, IsOptional, IsString } from 'class-validator';

export class GetFleetLiveQueryDto {
  @ApiPropertyOptional({ enum: ['ONLINE', 'OFFLINE'], description: 'Filter status koneksi OBD' })
  @IsOptional()
  @IsIn(['ONLINE', 'OFFLINE'])
  connectionStatus?: 'ONLINE' | 'OFFLINE';

  @ApiPropertyOptional({ enum: VehicleHealthStatus, description: 'Filter status kesehatan mobil' })
  @IsOptional()
  @IsEnum(VehicleHealthStatus)
  healthStatus?: VehicleHealthStatus;

  @ApiPropertyOptional({ description: 'Pencarian plat nomor, brand, atau model' })
  @IsOptional()
  @IsString()
  search?: string;
}
