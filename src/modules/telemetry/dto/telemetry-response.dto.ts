import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TripSession, TripStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import { TelemetryEntity } from '../entities/telemetry.entity.js';

export class TripSessionResponseDto implements TripSession {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  vehicleId: string;

  @ApiProperty()
  startTime: Date;

  @ApiPropertyOptional({ type: Date, nullable: true })
  endTime: Date | null;

  @ApiProperty({ enum: TripStatus })
  status: TripStatus;

  @ApiProperty({ example: 0 })
  distanceKm: number;

  @ApiPropertyOptional({ type: Number, nullable: true })
  avgSpeedKmh: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  maxSpeedKmh: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  maxRpm: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  maxCoolantTempC: number | null;

  @ApiProperty({ example: 0 })
  anomalyCount: number;

  constructor(partial: Partial<TripSessionResponseDto>) {
    Object.assign(this, partial);
  }
}

export class BatchIngestResponseDto {
  @ApiProperty({ example: 10 })
  accepted: number;

  @ApiProperty({ example: true })
  queued: boolean;

  @ApiPropertyOptional({ example: '123' })
  jobId?: string;
}

export class VehicleLiveStatusResponseDto {
  @ApiProperty({ format: 'uuid' })
  vehicleId: string;

  @ApiProperty({ enum: ['ONLINE', 'OFFLINE'], example: 'OFFLINE' })
  status: 'ONLINE' | 'OFFLINE';

  @ApiPropertyOptional({ type: Date, nullable: true })
  lastSeenAt?: Date | null;

  @ApiPropertyOptional({ type: TelemetryEntity, nullable: true })
  @Type(() => TelemetryEntity)
  lastTelemetry?: TelemetryEntity | null;

  constructor(partial: Partial<VehicleLiveStatusResponseDto>) {
    Object.assign(this, partial);
  }
}
