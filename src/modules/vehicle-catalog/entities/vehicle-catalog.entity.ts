import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { FuelType, VehicleCatalog, VinPrefixRule } from '@prisma/client';

export class VinPrefixRuleEntity implements VinPrefixRule {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'MHK' })
  wmi: string;

  @ApiProperty({ example: 'MHKA4DA2J' })
  vinPrefix: string;

  @ApiProperty({ format: 'uuid' })
  catalogId: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  notes: string | null;

  @ApiProperty({ example: true })
  isActive: boolean;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;

  constructor(partial: Partial<VinPrefixRuleEntity>) {
    Object.assign(this, partial);
  }
}

export class VehicleCatalogSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'Toyota' })
  brand: string;

  @ApiProperty({ example: 'Avanza' })
  model: string;

  @ApiProperty({ example: '1.5 G MT' })
  variant: string;

  @ApiProperty({ example: 1496 })
  engineCapacityCc: number;

  @ApiProperty({ enum: FuelType, example: FuelType.PETROL })
  fuelType: FuelType;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'MT' })
  transmission: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'Toyota - Avanza G' })
  visionClassName: string | null;

  @ApiProperty({ example: true })
  isActive: boolean;

  constructor(partial: Partial<VehicleCatalogSummaryDto>) {
    Object.assign(this, partial);
  }
}

export class VehicleCatalogEntity extends VehicleCatalogSummaryDto implements VehicleCatalog {
  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;

  @ApiPropertyOptional({ type: () => [VinPrefixRuleEntity] })
  vinRules?: VinPrefixRuleEntity[];

  constructor(
    partial: Partial<Omit<VehicleCatalogEntity, 'vinRules'>> & {
      vinRules?: Partial<VinPrefixRuleEntity>[];
    },
  ) {
    super(partial);
    Object.assign(this, partial);
    if (partial.vinRules) {
      this.vinRules = partial.vinRules.map((rule) =>
        rule instanceof VinPrefixRuleEntity ? rule : new VinPrefixRuleEntity(rule),
      );
    }
  }
}
