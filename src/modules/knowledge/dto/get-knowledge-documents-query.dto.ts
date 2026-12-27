import { ApiPropertyOptional } from '@nestjs/swagger';
import { KnowledgeSourceType, KnowledgeStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';

export class GetKnowledgeDocumentsQueryDto {
  @ApiPropertyOptional({ enum: KnowledgeStatus, description: 'Filter berdasarkan status dokumen' })
  @IsOptional()
  @IsEnum(KnowledgeStatus)
  status?: KnowledgeStatus;

  @ApiPropertyOptional({ enum: KnowledgeSourceType, description: 'Filter berdasarkan jenis sumber' })
  @IsOptional()
  @IsEnum(KnowledgeSourceType)
  sourceType?: KnowledgeSourceType;

  @ApiPropertyOptional({ default: 50, minimum: 1, maximum: 200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}
