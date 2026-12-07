import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TelemetryLog } from '@prisma/client';
import { Transform } from 'class-transformer';

/**
 * Serializable representation of Prisma TelemetryLog with stringified BigInt ID.
 */
export class TelemetryEntity implements TelemetryLog {
  @ApiProperty({
    type: String,
    description: 'Primary key TelemetryLog (BigInt diserialisasi ke string)',
    example: '1',
  })
  @Transform(({ value }: { value: bigint | string }) => value.toString())
  id: bigint;

  @ApiProperty({ format: 'uuid' })
  vehicleId: string;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  tripId: string | null;

  @ApiProperty()
  recordedAt: Date;

  @ApiPropertyOptional({ type: Number, nullable: true })
  engineLoadPct: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  coolantTempC: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  engineRpm: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  vehicleSpeedKmh: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  intakeAirTempC: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  massAirFlowGps: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  controlModuleVoltageV: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  ambientAirTempC: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  throttlePositionPct: number | null;

  @ApiProperty({ example: false })
  isAnomaly: boolean;

  @ApiPropertyOptional({ type: Number, nullable: true })
  anomalyScore: number | null;

  constructor(partial: Partial<TelemetryEntity>) {
    Object.assign(this, partial);
  }
}
