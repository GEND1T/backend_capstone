import { PartialType } from '@nestjs/swagger';
import { CreateVehicleCatalogDto } from './create-vehicle-catalog.dto.js';

export class UpdateVehicleCatalogDto extends PartialType(CreateVehicleCatalogDto) {}
