import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AlertSeverity, AlertSource, Prisma, Role, VehicleHealthStatus } from '@prisma/client';

export class HealthBreakdownDto {
  @ApiProperty({ example: 8 })
  normal: number;

  @ApiProperty({ example: 2 })
  warning: number;

  @ApiProperty({ example: 1 })
  critical: number;
}

export class AdminOverviewResponseDto {
  @ApiProperty({ example: 11 })
  totalVehicles: number;

  @ApiProperty({ example: 9 })
  totalDrivers: number;

  @ApiProperty({ example: 4 })
  onlineVehicles: number;

  @ApiProperty({ example: 7 })
  offlineVehicles: number;

  @ApiProperty({ type: HealthBreakdownDto })
  healthBreakdown: HealthBreakdownDto;

  @ApiProperty({ example: 3 })
  activeAlertsCount: number;

  @ApiProperty({ example: 1 })
  criticalAlertsCount: number;

  @ApiProperty({ example: 2 })
  unresolvedDtcCount: number;

  @ApiProperty({ example: 4 })
  pendingMaintenanceCount: number;

  @ApiProperty({ example: 1, description: 'Jumlah kendaraan berstatus PENDING_CATALOG menunggu kurasi admin' })
  pendingCatalogVehicles: number;
}

export class FleetOwnerSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  email: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  phone: string | null;

  @ApiProperty({ enum: Role })
  role: Role;
}

export class FleetLiveItemDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  licensePlate: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  vin: string | null;

  @ApiProperty()
  brand: string;

  @ApiProperty()
  model: string;

  @ApiProperty()
  year: number;

  @ApiPropertyOptional({ type: Number, nullable: true })
  engineCapacityCc: number | null;

  @ApiProperty()
  currentOdometerKm: number;

  @ApiProperty()
  healthScore: number;

  @ApiProperty({ enum: VehicleHealthStatus })
  healthStatus: VehicleHealthStatus;

  @ApiPropertyOptional({ type: Date, nullable: true })
  lastSeenAt: Date | null;

  @ApiProperty({ enum: ['ONLINE', 'OFFLINE'] })
  connectionStatus: 'ONLINE' | 'OFFLINE';

  @ApiPropertyOptional({ type: Object, nullable: true })
  liveTelemetry: Record<string, unknown> | null;

  @ApiProperty()
  activeAlertsCount: number;

  @ApiProperty()
  unresolvedDtcCount: number;

  @ApiProperty({ type: FleetOwnerSummaryDto })
  owner: FleetOwnerSummaryDto;
}

export class AnomalyDailyTrendItemDto {
  @ApiProperty({ example: '2026-12-07' })
  date: string;

  @ApiProperty({ example: 3 })
  total: number;

  @ApiProperty({ example: 1 })
  critical: number;

  @ApiProperty({ example: 1 })
  high: number;

  @ApiProperty({ example: 1 })
  medium: number;

  @ApiProperty({ example: 0 })
  low: number;
}

export class TopAffectedVehicleDto {
  @ApiProperty({ format: 'uuid' })
  vehicleId: string;

  @ApiProperty()
  licensePlate: string;

  @ApiProperty()
  brand: string;

  @ApiProperty()
  model: string;

  @ApiProperty()
  alertCount: number;

  @ApiProperty()
  healthScore: number;

  @ApiProperty({ enum: VehicleHealthStatus })
  healthStatus: VehicleHealthStatus;
}

export class AnomalyAnalyticsResponseDto {
  @ApiProperty({ example: 7 })
  rangeDays: number;

  @ApiProperty({ type: [AnomalyDailyTrendItemDto] })
  dailyTrend: AnomalyDailyTrendItemDto[];

  @ApiProperty({
    example: { RULE_ENGINE: 5, ML_MODEL: 2, OBD_DTC: 1 },
  })
  bySource: Record<AlertSource, number>;

  @ApiProperty({
    example: { LOW: 0, MEDIUM: 2, HIGH: 3, CRITICAL: 3 },
  })
  bySeverity: Record<AlertSeverity, number>;

  @ApiProperty({ type: [TopAffectedVehicleDto] })
  topAffectedVehicles: TopAffectedVehicleDto[];
}

export class RecentAlertVehicleDto {
  @ApiProperty()
  licensePlate: string;

  @ApiProperty()
  brand: string;

  @ApiProperty()
  model: string;
}

export class RecentAlertItemDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  vehicleId: string;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  tripId: string | null;

  @ApiProperty({ enum: AlertSource })
  source: AlertSource;

  @ApiProperty({ enum: AlertSeverity })
  severity: AlertSeverity;

  @ApiProperty()
  title: string;

  @ApiProperty()
  description: string;

  @ApiProperty({ type: Object })
  metricsSnapshot: Prisma.JsonValue;

  @ApiProperty()
  isAcknowledged: boolean;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty({ type: RecentAlertVehicleDto })
  vehicle: RecentAlertVehicleDto;
}
