import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { FuelType } from '@prisma/client';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateVehicleCatalogDto {
  @ApiProperty({ example: 'Toyota' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  brand: string;

  @ApiProperty({ example: 'Avanza' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  model: string;

  @ApiProperty({ example: '1.5 G CVT' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  variant: string;

  @ApiProperty({ example: 1496, minimum: 100, maximum: 15000 })
  @IsInt()
  @Min(100)
  @Max(15000)
  engineCapacityCc: number;

  @ApiPropertyOptional({ enum: FuelType, default: FuelType.PETROL })
  @IsOptional()
  @IsEnum(FuelType)
  fuelType?: FuelType;

  @ApiPropertyOptional({ example: 'CVT' })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  transmission?: string;

  @ApiPropertyOptional({
    example: 'Toyota - Avanza G',
    description: 'Harus cocok persis dengan label classNames vision-service bila termasuk kelas target',
  })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  visionClassName?: string;

  @ApiPropertyOptional({ example: true, default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
