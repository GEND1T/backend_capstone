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

  @ApiPropertyOptional({ example: 'MHKA4DA2J00000099' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  vin?: string;

  @ApiProperty({ example: 'Honda' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  brand: string;

  @ApiProperty({ example: 'Brio' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  model: string;

  @ApiProperty({ example: 2023, minimum: 1980, maximum: 2030 })
  @IsInt()
  @Min(1980)
  @Max(2030)
  year: number;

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
    description: 'UUID pemilik kendaraan (hanya dihormati jika pemanggil ber-role ADMIN)',
  })
  @IsOptional()
  @IsUUID()
  userId?: string;
}
