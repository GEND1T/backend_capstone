import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { BullModule } from '@nestjs/bullmq';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from './common/guards/permissions.guard.js';
import { PrismaModule } from './core/prisma/prisma.module.js';
import { RbacModule } from './core/rbac/rbac.module.js';
import { RedisModule } from './core/redis/redis.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { RolesModule } from './modules/roles/roles.module.js';
import { PermissionsModule } from './modules/permissions/permissions.module.js';
import { UsersModule } from './modules/users/users.module.js';
import { VehicleCatalogModule } from './modules/vehicle-catalog/vehicle-catalog.module.js';
import { VehiclesModule } from './modules/vehicles/vehicles.module.js';
import { TelemetryModule } from './modules/telemetry/telemetry.module.js';
import { DiagnosticsModule } from './modules/diagnostics/diagnostics.module.js';
import { MaintenanceModule } from './modules/maintenance/maintenance.module.js';
import { AdminDashboardModule } from './modules/admin-dashboard/admin-dashboard.module.js';
import { KnowledgeModule } from './modules/knowledge/knowledge.module.js';
import { ChatModule } from './modules/chat/chat.module.js';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';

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
    RbacModule,
    RedisModule,
    AuthModule,
    RolesModule,
    PermissionsModule,
    UsersModule,
    VehicleCatalogModule,
    VehiclesModule,
    TelemetryModule,
    DiagnosticsModule,
    MaintenanceModule,
    AdminDashboardModule,
    KnowledgeModule,
    ChatModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: PermissionsGuard,
    },
  ],
})
export class AppModule {}
