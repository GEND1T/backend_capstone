import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AlertSeverity, AlertSource, AnomalyAlert, Prisma } from '@prisma/client';

export class AnomalyAlertEntity implements AnomalyAlert {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  vehicleId: string;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  tripId: string | null;

  @ApiProperty({ enum: AlertSource })
  source: AlertSource;

  @ApiProperty({ enum: AlertSeverity })
  severity: AlertSeverity;

  @ApiProperty({ example: 'Overheating Mesin Kritis (Suhu Coolant Terlalu Tinggi)' })
  title: string;

  @ApiProperty({ example: 'Suhu coolant mencapai 108°C (>= 105°C).' })
  description: string;

  @ApiProperty({ type: Object })
  metricsSnapshot: Prisma.JsonValue;

  @ApiProperty({ example: false })
  isAcknowledged: boolean;

  @ApiProperty()
  createdAt: Date;

  constructor(partial: Partial<AnomalyAlertEntity>) {
    Object.assign(this, partial);
  }
}
