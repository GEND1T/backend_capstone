import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateVinPrefixRuleDto {
  @ApiProperty({
    example: 'MHKA4DA2J',
    description: 'Prefix VIN 4-9 karakter uppercase ISO 3779 (tanpa huruf I, O, Q)',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  vinPrefix: string;

  @ApiPropertyOptional({ example: 'ADM CKD — Toyota Avanza 1.5 G MT' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  notes?: string;

  @ApiPropertyOptional({ example: true, default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
