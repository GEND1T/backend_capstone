import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

export class GetTelemetryLogsQueryDto {
  @ApiPropertyOptional({
    description: 'Jumlah maksimum log yang diambil',
    default: 100,
    minimum: 1,
    maximum: 1000,
    example: 100,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  limit?: number = 100;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Filter berdasarkan UUID sesi perjalanan',
  })
  @IsOptional()
  @IsUUID()
  tripId?: string;
}
