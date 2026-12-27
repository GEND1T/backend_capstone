import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateVehicleDto {
  @ApiProperty({ example: 'B 5678 XYZ' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  licensePlate: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Mode 1 (Prioritas): UUID katalog resmi; brand/model/engineCapacityCc dikunci otomatis dari katalog',
  })
  @IsOptional()
  @IsUUID()
  catalogId?: string;

  @ApiPropertyOptional({
    example: 'MHKA4DA2J00000099',
    description: 'Mode 2: VIN 17 karakter ISO 3779 (dinormalisasi otomatis)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  vin?: string;

  @ApiPropertyOptional({
    example: 'Honda',
    description: 'Wajib diisi hanya pada mode transisi legacy (jika tanpa catalogId dan tanpa vin)',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  brand?: string;

  @ApiPropertyOptional({
    example: 'Brio',
    description: 'Wajib diisi hanya pada mode transisi legacy (jika tanpa catalogId dan tanpa vin)',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  model?: string;

  @ApiPropertyOptional({
    example: 2023,
    minimum: 1980,
    maximum: 2030,
    description: 'Wajib untuk mode catalogId/legacy, opsional pada mode vin bila digit ke-10 VIN valid',
  })
  @IsOptional()
  @IsInt()
  @Min(1980)
  @Max(2030)
  year?: number;

  @ApiPropertyOptional({ example: 1200, minimum: 100, maximum: 15000 })
  @IsOptional()
  @IsInt()
  @Min(100)
  @Max(15000)
  engineCapacityCc?: number;

  @ApiPropertyOptional({ example: 12500.5, minimum: 0 })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  currentOdometerKm?: number;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'UUID pemilik kendaraan (hanya dihormati jika pemanggil memiliki izin unscoped vehicle.create)',
  })
  @IsOptional()
  @IsUUID()
  userId?: string;
}
