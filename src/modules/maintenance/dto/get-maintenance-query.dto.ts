import { ApiPropertyOptional } from '@nestjs/swagger';
import { MaintenanceStatus, MaintenanceType } from '@prisma/client';
import { IsEnum, IsOptional, IsUUID } from 'class-validator';

export class GetMaintenanceQueryDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Filter berdasarkan UUID kendaraan' })
  @IsOptional()
  @IsUUID()
  vehicleId?: string;

  @ApiPropertyOptional({ enum: MaintenanceStatus, description: 'Filter berdasarkan status tiket' })
  @IsOptional()
  @IsEnum(MaintenanceStatus)
  status?: MaintenanceStatus;

  @ApiPropertyOptional({ enum: MaintenanceType, description: 'Filter berdasarkan jenis perawatan' })
  @IsOptional()
  @IsEnum(MaintenanceType)
  type?: MaintenanceType;
}
