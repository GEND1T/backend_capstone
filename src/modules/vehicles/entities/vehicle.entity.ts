import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Vehicle, VehicleHealthStatus, VehicleVerificationStatus } from '@prisma/client';
import { UserEntity } from '../../users/entities/user.entity.js';
import { VehicleCatalogSummaryDto } from '../../vehicle-catalog/entities/vehicle-catalog.entity.js';

export class VehicleEntity implements Vehicle {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiPropertyOptional({ type: String, nullable: true, format: 'uuid' })
  catalogId: string | null;

  @ApiProperty({ example: 'B 1234 OBD' })
  licensePlate: string;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'MHKA4DA2J00000001' })
  vin: string | null;

  @ApiProperty({ example: 'Toyota' })
  brand: string;

  @ApiProperty({ example: 'Avanza' })
  model: string;

  @ApiProperty({ example: 2022 })
  year: number;

  @ApiPropertyOptional({ type: Number, nullable: true, example: 1496 })
  engineCapacityCc: number | null;

  @ApiProperty({ enum: VehicleVerificationStatus, example: VehicleVerificationStatus.VERIFIED })
  verificationStatus: VehicleVerificationStatus;

  @ApiProperty({ example: 15420.5 })
  currentOdometerKm: number;

  @ApiProperty({ example: 100.0 })
  healthScore: number;

  @ApiProperty({ enum: VehicleHealthStatus, example: VehicleHealthStatus.NORMAL })
  healthStatus: VehicleHealthStatus;

  @ApiPropertyOptional({ type: Date, nullable: true })
  lastSeenAt: Date | null;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;

  @ApiPropertyOptional({ type: () => UserEntity })
  owner?: UserEntity;

  @ApiPropertyOptional({ type: () => VehicleCatalogSummaryDto, nullable: true })
  catalog?: VehicleCatalogSummaryDto | null;

  constructor(
    partial: Partial<Omit<VehicleEntity, 'owner' | 'catalog'>> & {
      owner?: Partial<UserEntity>;
      catalog?: Partial<VehicleCatalogSummaryDto> | null;
    },
  ) {
    Object.assign(this, partial);
    if (partial.owner) {
      this.owner =
        partial.owner instanceof UserEntity ? partial.owner : new UserEntity(partial.owner);
    }
    if (partial.catalog) {
      this.catalog =
        partial.catalog instanceof VehicleCatalogSummaryDto
          ? partial.catalog
          : new VehicleCatalogSummaryDto(partial.catalog);
    }
  }
}
