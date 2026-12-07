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
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { GetAlertsQueryDto } from './dto/get-alerts-query.dto.js';
import { GetDtcQueryDto } from './dto/get-dtc-query.dto.js';
import { SyncDtcDto, SyncDtcResponseDto } from './dto/sync-dtc.dto.js';
import { AnomalyAlertEntity } from './entities/anomaly-alert.entity.js';
import { DtcLogEntity } from './entities/dtc-log.entity.js';
import { DtcService } from './services/dtc.service.js';

// TODO [Phase 6 - Mobile Auth]: Aktifkan JwtAuthGuard setelah login Flutter terintegrasi
@ApiTags('Diagnostics')
@Controller('diagnostics')
export class DiagnosticsController {
  constructor(private readonly dtcService: DtcService) {}

  @Post('dtc/sync')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Sinkronisasi kode kesalahan ECU (DTC) dari scanner OBD-II',
    description:
      'Mencatat kode DTC baru yang belum aktif, membuat AnomalyAlert OBD_DTC, memicu tiket maintenance otomatis, dan menghitung ulang healthScore kendaraan.',
  })
  @ApiOkResponse({ type: SyncDtcResponseDto })
  @ApiNotFoundResponse({ description: 'Kendaraan tidak ditemukan' })
  syncDtc(@Body() dto: SyncDtcDto) {
    return this.dtcService.syncDtc(dto);
  }

  @Get('vehicles/:vehicleId/dtc')
  @ApiOperation({
    summary: 'Ambil daftar kode DTC kendaraan',
    description: 'Mendukung filter query ?onlyUnresolved=true|false.',
  })
  @ApiParam({ name: 'vehicleId', format: 'uuid', description: 'UUID kendaraan' })
  @ApiOkResponse({ type: [DtcLogEntity] })
  @ApiNotFoundResponse({ description: 'Kendaraan tidak ditemukan' })
  getVehicleDtcs(
    @Param('vehicleId', ParseUUIDPipe) vehicleId: string,
    @Query() query: GetDtcQueryDto,
  ) {
    return this.dtcService.getVehicleDtcs(vehicleId, query.onlyUnresolved);
  }

  @Patch('dtc/:id/resolve')
  @ApiOperation({
    summary: 'Tandai kode DTC telah diperbaiki (resolved)',
    description: 'Mengubah isResolved=true, mengisi resolvedAt, dan menghitung ulang healthScore kendaraan.',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID DtcLog' })
  @ApiOkResponse({ type: DtcLogEntity })
  @ApiNotFoundResponse({ description: 'DTC log tidak ditemukan' })
  resolveDtc(@Param('id', ParseUUIDPipe) id: string) {
    return this.dtcService.resolveDtc(id);
  }

  @Get('vehicles/:vehicleId/alerts')
  @ApiOperation({
    summary: 'Ambil daftar AnomalyAlert kendaraan',
    description: 'Mendukung filter query ?onlyUnacknowledged=true|false&limit=50.',
  })
  @ApiParam({ name: 'vehicleId', format: 'uuid', description: 'UUID kendaraan' })
  @ApiOkResponse({ type: [AnomalyAlertEntity] })
  @ApiNotFoundResponse({ description: 'Kendaraan tidak ditemukan' })
  getVehicleAlerts(
    @Param('vehicleId', ParseUUIDPipe) vehicleId: string,
    @Query() query: GetAlertsQueryDto,
  ) {
    return this.dtcService.getVehicleAlerts(vehicleId, query);
  }

  @Patch('alerts/:id/acknowledge')
  @ApiOperation({
    summary: 'Tandai AnomalyAlert sudah diperiksa admin (acknowledged)',
    description: 'Mengubah isAcknowledged=true dan menghitung ulang healthScore kendaraan.',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID AnomalyAlert' })
  @ApiOkResponse({ type: AnomalyAlertEntity })
  @ApiNotFoundResponse({ description: 'AnomalyAlert tidak ditemukan' })
  acknowledgeAlert(@Param('id', ParseUUIDPipe) id: string) {
    return this.dtcService.acknowledgeAlert(id);
  }
}
