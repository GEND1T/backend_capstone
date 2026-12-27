import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

export class ResolvePendingVinDto {
  @ApiProperty({ format: 'uuid', description: 'UUID kendaraan berstatus PENDING_CATALOG atau target' })
  @IsUUID()
  vehicleId: string;

  @ApiProperty({ format: 'uuid', description: 'UUID katalog kendaraan aktif tujuan' })
  @IsUUID()
  catalogId: string;

  @ApiPropertyOptional({
    example: true,
    default: false,
    description: 'Simpan rule prefix VIN baru ke tabel vin_prefix_rules secara otomatis',
  })
  @IsOptional()
  @IsBoolean()
  saveVinPrefixRule?: boolean;

  @ApiPropertyOptional({
    example: 'MHKA4DA2',
    description: 'Opsional 4-9 karakter uppercase (default 8 karakter pertama VIN kendaraan bila saveVinPrefixRule=true)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  vinPrefix?: string;

  @ApiPropertyOptional({ example: 'Dipetakan admin dari antrean PENDING_CATALOG' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  notes?: string;

  @ApiPropertyOptional({
    example: true,
    default: true,
    description: 'Perbarui otomatis kendaraan PENDING_CATALOG lain yang cocok dengan prefix tersebut',
  })
  @IsOptional()
  @IsBoolean()
  resolveMatchingPendingVehicles?: boolean;
}
