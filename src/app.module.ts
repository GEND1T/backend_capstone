import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { PrismaModule } from './core/prisma/prisma.module.js';
import { RedisModule } from './core/redis/redis.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { UsersModule } from './modules/users/users.module.js';
import { VehiclesModule } from './modules/vehicles/vehicles.module.js';
import { TelemetryModule } from './modules/telemetry/telemetry.module.js';
import { DiagnosticsModule } from './modules/diagnostics/diagnostics.module.js';
import { MaintenanceModule } from './modules/maintenance/maintenance.module.js';
import { AdminDashboardModule } from './modules/admin-dashboard/admin-dashboard.module.js';
import { KnowledgeModule } from './modules/knowledge/knowledge.module.js';
import { ChatModule } from './modules/chat/chat.module.js';

@Module({
  imports: [
    // 1. Load file .env secara global
    ConfigModule.forRoot({
      isGlobal: true,
    }),

    // 2. Koneksi BullMQ ke Redis untuk antrean data OBD-II
    BullModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => ({
        connection: {
          host: configService.get<string>('REDIS_HOST', 'localhost'),
          port: Number(configService.get<number>('REDIS_PORT', 6379)),
        },
      }),
      inject: [ConfigService],
    }),

    // 3. Core & Feature Modules
    PrismaModule,
    RedisModule,
    AuthModule,
    UsersModule,
    VehiclesModule,
    TelemetryModule,
    DiagnosticsModule,
    MaintenanceModule,
    AdminDashboardModule,
    KnowledgeModule,
    ChatModule,
  ],
})
export class AppModule {}
