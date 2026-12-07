import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MaintenanceStatus, MaintenanceType } from '@prisma/client';
import {
  IsEnum,
  IsISO8601,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateMaintenanceDto {
  @ApiProperty({ format: 'uuid', description: 'UUID kendaraan' })
  @IsUUID()
  vehicleId: string;

  @ApiProperty({ enum: MaintenanceType, description: 'Jenis perawatan mesin' })
  @IsEnum(MaintenanceType)
  type: MaintenanceType;

  @ApiPropertyOptional({ enum: MaintenanceStatus, default: MaintenanceStatus.PENDING })
  @IsOptional()
  @IsEnum(MaintenanceStatus)
  status?: MaintenanceStatus;

  @ApiProperty({ example: 'Kuras Cairan Radiator & Cek Thermostat' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title: string;

  @ApiPropertyOptional({ example: 'Dipicu otomatis oleh peringatan suhu coolant tinggi' })
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'ID alert pemicu (opsional)' })
  @IsOptional()
  @IsUUID()
  triggeredByAlertId?: string;

  @ApiPropertyOptional({ example: 25000, minimum: 0 })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  targetOdometerKm?: number;

  @ApiPropertyOptional({ format: 'date-time', example: '2026-12-15T09:00:00.000Z' })
  @IsOptional()
  @IsISO8601()
  dueDate?: string;

  @ApiPropertyOptional({ example: 350000, minimum: 0 })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  costEstimate?: number;
}
