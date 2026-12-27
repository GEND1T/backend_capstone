import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { VehicleCatalogSummaryDto } from '../../vehicle-catalog/entities/vehicle-catalog.entity.js';

export type VinDecodeMatchType = 'EXACT_CATALOG' | 'EXTERNAL_API' | 'PARTIAL_WMI' | 'UNRESOLVED';
export type VinDecodeSource = 'LOCAL_RULE' | 'NHTSA_VPIC' | 'LOCAL_WMI' | 'NONE';

export class DecodeVinDto {
  @ApiProperty({
    example: 'MHKA4DA2J00000001',
    description:
      'Nomor rangka kendaraan (VIN 17 karakter ISO 3779; spasi dan strip dibersihkan otomatis)',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  vin: string;
}

export class DecodeVinResponseDto {
  @ApiProperty({ example: 'MHKA4DA2J00000001' })
  vin: string;

  @ApiProperty({ example: 'MHK' })
  wmi: string;

  @ApiPropertyOptional({ type: Number, nullable: true, example: 2022 })
  decodedYear: number | null;

  @ApiProperty({
    enum: ['EXACT_CATALOG', 'EXTERNAL_API', 'PARTIAL_WMI', 'UNRESOLVED'],
    example: 'EXACT_CATALOG',
  })
  matchType: VinDecodeMatchType;

  @ApiProperty({
    enum: ['LOCAL_RULE', 'NHTSA_VPIC', 'LOCAL_WMI', 'NONE'],
    example: 'LOCAL_RULE',
  })
  source: VinDecodeSource;

  @ApiProperty({ example: false })
  needsAdminCatalogMapping: boolean;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'Toyota' })
  brand: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'Avanza' })
  model: string | null;

  @ApiPropertyOptional({ type: Number, nullable: true, example: 1496 })
  engineCapacityCc: number | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'MHKA4DA2J' })
  matchedPrefix?: string | null;

  @ApiPropertyOptional({ type: () => VehicleCatalogSummaryDto, nullable: true })
  catalog?: VehicleCatalogSummaryDto | null;

  constructor(partial: Partial<DecodeVinResponseDto>) {
    Object.assign(this, partial);
    if (partial.catalog) {
      this.catalog =
        partial.catalog instanceof VehicleCatalogSummaryDto
          ? partial.catalog
          : new VehicleCatalogSummaryDto(partial.catalog);
    }
  }
}
