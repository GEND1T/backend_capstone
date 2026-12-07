import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';
import { MaintenanceModule } from '../maintenance/maintenance.module.js';
import { DiagnosticsController } from './diagnostics.controller.js';
import { DiagnosticsService } from './diagnostics.service.js';
import { DtcService } from './services/dtc.service.js';
import { MlAnalyzerService } from './services/ml-analyzer.service.js';
import { RuleEngineService } from './services/rule-engine.service.js';
import { VehicleHealthService } from './services/vehicle-health.service.js';

@Module({
  imports: [MaintenanceModule, HttpModule],
  controllers: [DiagnosticsController],
  providers: [
    DiagnosticsService,
    RuleEngineService,
    MlAnalyzerService,
    DtcService,
    VehicleHealthService,
  ],
  exports: [
    DiagnosticsService,
    RuleEngineService,
    MlAnalyzerService,
    DtcService,
    VehicleHealthService,
  ],
})
export class DiagnosticsModule {}
