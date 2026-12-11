import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { DiagnosticsModule } from '../diagnostics/diagnostics.module.js';
import { TelemetryGateway } from './gateways/telemetry.gateway.js';
import { TelemetryProcessor } from './processors/telemetry.processor.js';
import { TELEMETRY_QUEUE } from './telemetry.constants.js';
import { TelemetryController } from './telemetry.controller.js';
import { TelemetryService } from './telemetry.service.js';

@Module({
  imports: [
    BullModule.registerQueue({
      name: TELEMETRY_QUEUE,
    }),
    AuthModule,
    DiagnosticsModule,
  ],
  controllers: [TelemetryController],
  providers: [TelemetryService, TelemetryGateway, TelemetryProcessor],
  exports: [TelemetryService, TelemetryGateway],
})
export class TelemetryModule {}
