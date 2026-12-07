import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';
import { parseOptionalBooleanQuery } from '../../../common/utils/query-helpers.js';

export class GetAlertsQueryDto {
  @ApiPropertyOptional({
    type: Boolean,
    description: 'Jika true, hanya menampilkan alert yang belum di-acknowledge',
    example: true,
  })
  @IsOptional()
  @Transform(parseOptionalBooleanQuery)
  @IsBoolean()
  onlyUnacknowledged?: boolean;

  @ApiPropertyOptional({
    default: 50,
    minimum: 1,
    maximum: 500,
    example: 50,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  limit?: number = 50;
}
