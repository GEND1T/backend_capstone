import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class StartTripDto {
  @ApiProperty({
    format: 'uuid',
    description: 'UUID kendaraan yang memulai perjalanan',
    example: '550e8400-e29b-41d4-a716-446655440000',
  })
  @IsUUID()
  vehicleId: string;
}
