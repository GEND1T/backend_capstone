import { IsUUID } from 'class-validator';

export class VehicleIdentifierDto {
  @IsUUID()
  vehicleId: string;
}
