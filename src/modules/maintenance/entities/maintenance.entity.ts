import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MaintenanceRecord, MaintenanceStatus, MaintenanceType, Prisma } from '@prisma/client';
import { Transform } from 'class-transformer';

/**
 * Serializable representation of Prisma MaintenanceRecord with numeric costEstimate.
 */
export class MaintenanceEntity implements MaintenanceRecord {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  vehicleId: string;

  @ApiProperty({ enum: MaintenanceType })
  type: MaintenanceType;

  @ApiProperty({ enum: MaintenanceStatus })
  status: MaintenanceStatus;

  @ApiProperty({ example: 'Pengecekan Sistem Pendingin Mesin' })
  title: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  notes: string | null;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  triggeredByAlertId: string | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  targetOdometerKm: number | null;

  @ApiPropertyOptional({ type: Date, nullable: true })
  dueDate: Date | null;

  @ApiPropertyOptional({ type: Date, nullable: true })
  completedAt: Date | null;

  @ApiPropertyOptional({ type: Number, nullable: true, example: 350000 })
  @Transform(
    ({ value }: { value: Prisma.Decimal | number | string | null | undefined }) => {
      if (value === null || value === undefined) {
        return null;
      }
      if (typeof value === 'object' && 'toNumber' in value) {
        return value.toNumber();
      }
      return Number(value);
    },
    { toPlainOnly: true },
  )
  costEstimate: Prisma.Decimal | null;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;

  constructor(partial: Partial<MaintenanceEntity>) {
    Object.assign(this, partial);
  }
}
