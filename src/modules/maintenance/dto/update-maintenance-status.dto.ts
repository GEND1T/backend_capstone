import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MaintenanceStatus } from '@prisma/client';
import { IsEnum, IsNumber, IsOptional, IsString, Min } from 'class-validator';

export class UpdateMaintenanceStatusDto {
  @ApiProperty({ enum: MaintenanceStatus, description: 'Status baru tiket perawatan' })
  @IsEnum(MaintenanceStatus)
  status: MaintenanceStatus;

  @ApiPropertyOptional({ description: 'Catatan pengerjaan / teknisi' })
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional({ example: 450000, minimum: 0 })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  costEstimate?: number;
}
