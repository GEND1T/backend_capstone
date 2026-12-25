import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { KnowledgeSourceType } from '@prisma/client';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';

export class UploadKnowledgeDocumentDto {
  @ApiProperty({
    enum: KnowledgeSourceType,
    description: 'Jenis sumber knowledge (APP_ABOUT, VEHICLE_SPEC, DTC_DICTIONARY)',
  })
  @IsEnum(KnowledgeSourceType)
  sourceType: KnowledgeSourceType;

  @ApiPropertyOptional({
    example: 'P0171',
    description: 'ID unik sumber, mis. kode DTC. Unik per sourceType.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  sourceId?: string;

  @ApiPropertyOptional({ example: 'Kamus DTC P0171', description: 'Judul dokumen' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional({
    example: '{"brand":"Toyota","model":"Avanza"}',
    description: 'Metadata filter dalam bentuk string JSON object (opsional)',
  })
  @IsOptional()
  @IsString()
  metadata?: string;
}
