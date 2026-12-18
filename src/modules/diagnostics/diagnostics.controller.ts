import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { RBAC_PERMISSIONS } from '../../common/constants/rbac.constants.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator.js';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface.js';
import { GetAlertsQueryDto } from './dto/get-alerts-query.dto.js';
import { GetDtcQueryDto } from './dto/get-dtc-query.dto.js';
import { SyncDtcDto, SyncDtcResponseDto } from './dto/sync-dtc.dto.js';
import { AnomalyAlertEntity } from './entities/anomaly-alert.entity.js';
import { DtcLogEntity } from './entities/dtc-log.entity.js';
import { DtcService } from './services/dtc.service.js';

@ApiTags('Diagnostics')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Token JWT tidak valid atau belum dikirim' })
@Controller('diagnostics')
export class DiagnosticsController {
  constructor(private readonly dtcService: DtcService) {}

  @Post('dtc/sync')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(RBAC_PERMISSIONS.DIAGNOSTIC_CREATE)
  @ApiOperation({
    summary: 'Sinkronisasi kode kesalahan ECU (DTC) dari scanner OBD-II',
    description:
      'Mencatat kode DTC baru yang belum aktif, membuat AnomalyAlert OBD_DTC, memicu tiket maintenance otomatis, dan menghitung ulang healthScore kendaraan.',
  })
  @ApiOkResponse({ type: SyncDtcResponseDto })
  @ApiForbiddenResponse({ description: 'Bukan pemilik kendaraan' })
  @ApiNotFoundResponse({ description: 'Kendaraan tidak ditemukan' })
  syncDtc(@Body() dto: SyncDtcDto, @CurrentUser() currentUser: AuthenticatedUser) {
    return this.dtcService.syncDtc(dto, currentUser);
  }

  @Get('vehicles/:vehicleId/dtc')
  @RequirePermissions(RBAC_PERMISSIONS.DIAGNOSTIC_VIEW)
  @ApiOperation({
    summary: 'Ambil daftar kode DTC kendaraan',
    description: 'Mendukung filter query ?onlyUnresolved=true|false.',
  })
  @ApiParam({ name: 'vehicleId', format: 'uuid', description: 'UUID kendaraan' })
  @ApiOkResponse({ type: [DtcLogEntity] })
  @ApiForbiddenResponse({ description: 'Bukan pemilik kendaraan' })
  @ApiNotFoundResponse({ description: 'Kendaraan tidak ditemukan' })
  getVehicleDtcs(
    @Param('vehicleId', ParseUUIDPipe) vehicleId: string,
    @Query() query: GetDtcQueryDto,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.dtcService.getVehicleDtcs(vehicleId, query.onlyUnresolved, currentUser);
  }

  @Patch('dtc/:id/resolve')
  @RequirePermissions(RBAC_PERMISSIONS.DIAGNOSTIC_EDIT)
  @ApiOperation({
    summary: 'Tandai kode DTC telah diperbaiki (resolved)',
    description: 'Mengubah isResolved=true, mengisi resolvedAt, dan menghitung ulang healthScore kendaraan.',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID DtcLog' })
  @ApiOkResponse({ type: DtcLogEntity })
  @ApiForbiddenResponse({ description: 'Bukan pemilik kendaraan' })
  @ApiNotFoundResponse({ description: 'DTC log tidak ditemukan' })
  resolveDtc(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.dtcService.resolveDtc(id, currentUser);
  }

  @Get('vehicles/:vehicleId/alerts')
  @RequirePermissions(RBAC_PERMISSIONS.DIAGNOSTIC_VIEW)
  @ApiOperation({
    summary: 'Ambil daftar AnomalyAlert kendaraan',
    description: 'Mendukung filter query ?onlyUnacknowledged=true|false&limit=50.',
  })
  @ApiParam({ name: 'vehicleId', format: 'uuid', description: 'UUID kendaraan' })
  @ApiOkResponse({ type: [AnomalyAlertEntity] })
  @ApiForbiddenResponse({ description: 'Bukan pemilik kendaraan' })
  @ApiNotFoundResponse({ description: 'Kendaraan tidak ditemukan' })
  getVehicleAlerts(
    @Param('vehicleId', ParseUUIDPipe) vehicleId: string,
    @Query() query: GetAlertsQueryDto,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.dtcService.getVehicleAlerts(vehicleId, query, currentUser);
  }

  @Patch('alerts/:id/acknowledge')
  @RequirePermissions(RBAC_PERMISSIONS.DIAGNOSTIC_ACKNOWLEDGE)
  @ApiOperation({
    summary: 'Tandai AnomalyAlert sudah diperiksa admin (acknowledged)',
    description: 'Mengubah isAcknowledged=true dan menghitung ulang healthScore kendaraan.',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID AnomalyAlert' })
  @ApiOkResponse({ type: AnomalyAlertEntity })
  @ApiForbiddenResponse({ description: 'Bukan pemilik kendaraan' })
  @ApiNotFoundResponse({ description: 'AnomalyAlert tidak ditemukan' })
  acknowledgeAlert(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.dtcService.acknowledgeAlert(id, currentUser);
  }
}
