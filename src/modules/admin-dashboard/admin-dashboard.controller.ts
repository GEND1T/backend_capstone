import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import { AdminDashboardService } from './admin-dashboard.service.js';
import {
  AdminOverviewResponseDto,
  AnomalyAnalyticsResponseDto,
  FleetLiveItemDto,
  RecentAlertItemDto,
} from './dto/admin-dashboard-response.dto.js';
import { GetAnomaliesAnalyticsQueryDto } from './dto/get-anomalies-analytics-query.dto.js';
import { GetFleetLiveQueryDto } from './dto/get-fleet-live-query.dto.js';
import { GetRecentAlertsQueryDto } from './dto/get-recent-alerts-query.dto.js';

@ApiTags('Admin Dashboard')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
@Controller('admin')
export class AdminDashboardController {
  constructor(private readonly adminDashboardService: AdminDashboardService) {}

  @Get('overview')
  @ApiOperation({
    summary: 'Ringkasan KPI armada real-time (Admin only)',
    description:
      'Mengagregasi total kendaraan, driver, unit online/offline dari Redis + PostgreSQL, breakdown kesehatan, alert aktif, DTC, dan tiket maintenance.',
  })
  @ApiOkResponse({ type: AdminOverviewResponseDto })
  @ApiForbiddenResponse({ description: 'Hanya ADMIN yang dapat mengakses dashboard' })
  getOverview() {
    return this.adminDashboardService.getOverview();
  }

  @Get('fleet-live')
  @ApiOperation({
    summary: 'Status live seluruh armada kendaraan (Admin only)',
    description:
      'Menggabungkan daftar kendaraan PostgreSQL dengan snapshot live telemetri di Redis secara paralel.',
  })
  @ApiOkResponse({ type: [FleetLiveItemDto] })
  getFleetLive(@Query() query: GetFleetLiveQueryDto) {
    return this.adminDashboardService.getFleetLive(query);
  }

  @Get('analytics/anomalies')
  @ApiOperation({
    summary: 'Analitik tren anomali harian dan kendaraan paling terdampak (Admin only)',
  })
  @ApiOkResponse({ type: AnomalyAnalyticsResponseDto })
  getAnomaliesAnalytics(@Query() query: GetAnomaliesAnalyticsQueryDto) {
    return this.adminDashboardService.getAnomaliesAnalytics(query);
  }

  @Get('alerts/recent')
  @ApiOperation({
    summary: 'Daftar AnomalyAlert terbaru lintas armada (Admin only)',
  })
  @ApiOkResponse({ type: [RecentAlertItemDto] })
  getRecentAlerts(@Query() query: GetRecentAlertsQueryDto) {
    return this.adminDashboardService.getRecentAlerts(query);
  }
}
