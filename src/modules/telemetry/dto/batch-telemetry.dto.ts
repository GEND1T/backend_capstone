import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, ValidateNested } from 'class-validator';
import { ObdPayloadDto } from './obd-payload.dto.js';

/**
 * Batch payload DTO for HTTP fallback ingestion of OBD-II telemetry records.
 */
export class BatchTelemetryDto {
  @ApiProperty({
    type: [ObdPayloadDto],
    description: 'Daftar log sensor OBD-II yang akan disimpan secara batch',
    minItems: 1,
  })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ObdPayloadDto)
  logs: ObdPayloadDto[];
}
