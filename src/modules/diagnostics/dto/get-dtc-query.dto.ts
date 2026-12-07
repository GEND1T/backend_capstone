import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional } from 'class-validator';
import { parseOptionalBooleanQuery } from '../../../common/utils/query-helpers.js';

export class GetDtcQueryDto {
  @ApiPropertyOptional({
    type: Boolean,
    description: 'Jika true, hanya menampilkan kode DTC yang belum resolved',
    example: true,
  })
  @IsOptional()
  @Transform(parseOptionalBooleanQuery)
  @IsBoolean()
  onlyUnresolved?: boolean;
}
