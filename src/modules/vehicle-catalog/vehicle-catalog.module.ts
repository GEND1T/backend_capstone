import { Module } from '@nestjs/common';
import { VehicleCatalogController } from './vehicle-catalog.controller.js';
import { VehicleCatalogService } from './vehicle-catalog.service.js';

@Module({
  controllers: [VehicleCatalogController],
  providers: [VehicleCatalogService],
  exports: [VehicleCatalogService],
})
export class VehicleCatalogModule {}
