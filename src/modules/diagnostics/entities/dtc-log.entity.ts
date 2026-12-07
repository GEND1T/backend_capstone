import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DtcLog } from '@prisma/client';

export class DtcLogEntity implements DtcLog {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  vehicleId: string;

  @ApiProperty({ example: 'P0300' })
  code: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'Random/Multiple Cylinder Misfire Detected',
  })
  description: string | null;

  @ApiProperty({ example: false })
  isResolved: boolean;

  @ApiProperty()
  detectedAt: Date;

  @ApiPropertyOptional({ type: Date, nullable: true })
  resolvedAt: Date | null;

  constructor(partial: Partial<DtcLogEntity>) {
    Object.assign(this, partial);
  }
}
