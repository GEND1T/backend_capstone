import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';
import { parseOptionalBooleanQuery } from '../../../common/utils/query-helpers.js';

export class GetRecentAlertsQueryDto {
  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number = 20;

  @ApiPropertyOptional({ type: Boolean, example: true })
  @IsOptional()
  @Transform(parseOptionalBooleanQuery)
  @IsBoolean()
  onlyUnacknowledged?: boolean;
}
