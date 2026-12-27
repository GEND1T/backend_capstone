import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';
import { VehicleVisionService } from './services/vehicle-vision.service.js';
import { VinDecoderService } from './services/vin-decoder.service.js';
import { VehiclesController } from './vehicles.controller.js';
import { VehiclesService } from './vehicles.service.js';

@Module({
  imports: [HttpModule],
  controllers: [VehiclesController],
  providers: [VehiclesService, VehicleVisionService, VinDecoderService],
  exports: [VehiclesService, VehicleVisionService, VinDecoderService],
})
export class VehiclesModule {}
