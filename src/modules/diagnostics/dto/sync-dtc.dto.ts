import { ApiProperty } from '@nestjs/swagger';
import { VehicleHealthStatus } from '@prisma/client';
import { IsArray, IsNotEmpty, IsString, IsUUID } from 'class-validator';
import { DtcLogEntity } from '../entities/dtc-log.entity.js';

export class SyncDtcDto {
  @ApiProperty({ format: 'uuid', description: 'UUID kendaraan target' })
  @IsUUID()
  vehicleId: string;

  @ApiProperty({
    type: [String],
    example: ['P0300', 'P0171'],
    description: 'Daftar kode DTC yang terbaca dari ECU',
  })
  @IsArray()
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  codes: string[];
}

export class SyncDtcResponseDto {
  @ApiProperty({ example: 2 })
  syncedCount: number;

  @ApiProperty({ type: [String], example: ['P0300'] })
  newCodes: string[];

  @ApiProperty({ type: [DtcLogEntity] })
  activeDtcs: DtcLogEntity[];

  @ApiProperty({ example: 70 })
  healthScore: number;

  @ApiProperty({ enum: VehicleHealthStatus })
  healthStatus: VehicleHealthStatus;
}
