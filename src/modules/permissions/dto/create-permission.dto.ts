import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export class CreatePermissionDto {
  @ApiProperty({
    example: 'vehicle.export.own',
    description: 'Nama permission format <module>.<action> atau <module>.<action>.own',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  @Matches(/^[a-z][a-z0-9_-]*\.[a-z][a-z0-9_-]*(\.own)?$/, {
    message: 'Format permission harus <module>.<action> atau <module>.<action>.own',
  })
  name: string;

  @ApiPropertyOptional({
    example: 'vehicle',
    description: 'Nama modul (opsional; otomatis diturunkan dari prefix name jika dikosongkan)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  module?: string;

  @ApiPropertyOptional({ example: 'Ekspor data kendaraan milik sendiri' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  description?: string;
}
