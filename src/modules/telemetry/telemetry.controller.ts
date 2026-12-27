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
  ApiCreatedResponse,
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
import { BatchTelemetryDto } from './dto/batch-telemetry.dto.js';
import { GetTelemetryLogsQueryDto } from './dto/get-telemetry-logs-query.dto.js';
import { StartTripDto } from './dto/start-trip.dto.js';
import {
  BatchIngestResponseDto,
  TripSessionResponseDto,
  VehicleLiveStatusResponseDto,
} from './dto/telemetry-response.dto.js';
import { TelemetryEntity } from './entities/telemetry.entity.js';
import { TelemetryService } from './telemetry.service.js';

@ApiTags('Telemetry')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Token JWT tidak valid atau belum dikirim' })
@Controller('telemetry')
export class TelemetryController {
  constructor(private readonly telemetryService: TelemetryService) {}

  @Post('trips/start')
  @RequirePermissions(RBAC_PERMISSIONS.TELEMETRY_INGEST)
  @ApiOperation({
    summary: 'Mulai sesi perjalanan (TripSession) baru',
    description:
      'Membuat TripSession berstatus ONGOING untuk kendaraan tertentu dan otomatis menutup trip ONGOING sebelumnya sebagai INTERRUPTED.',
  })
  @ApiCreatedResponse({
    description: 'TripSession berhasil dibuat',
    type: TripSessionResponseDto,
  })
  @ApiForbiddenResponse({ description: 'Bukan pemilik kendaraan' })
  @ApiNotFoundResponse({ description: 'Kendaraan tidak ditemukan' })
  startTrip(@Body() dto: StartTripDto, @CurrentUser() currentUser: AuthenticatedUser) {
    return this.telemetryService.startTrip(dto, currentUser);
  }

  @Patch('trips/:tripId/end')
  @RequirePermissions(RBAC_PERMISSIONS.TELEMETRY_INGEST)
  @ApiOperation({
    summary: 'Akhiri sesi perjalanan dan hitung agregasi statistik',
    description:
      'Menutup TripSession menjadi COMPLETED serta menghitung avgSpeedKmh, maxSpeedKmh, maxRpm, dan maxCoolantTempC dari TelemetryLog terkait.',
  })
  @ApiParam({ name: 'tripId', format: 'uuid', description: 'UUID TripSession' })
  @ApiOkResponse({
    description: 'TripSession berhasil diselesaikan beserta ringkasan agregasi',
    type: TripSessionResponseDto,
  })
  @ApiForbiddenResponse({ description: 'Bukan pemilik kendaraan' })
  @ApiNotFoundResponse({ description: 'TripSession tidak ditemukan' })
  endTrip(
    @Param('tripId', ParseUUIDPipe) tripId: string,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.telemetryService.endTrip(tripId, currentUser);
  }

  @Post('ingest')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(RBAC_PERMISSIONS.TELEMETRY_INGEST)
  @ApiOperation({
    summary: 'Ingest batch data telemetri OBD-II via HTTP (fallback)',
    description:
      'Menerima batch log sensor OBD-II, memperbarui cache live di Redis, broadcast ke WebSocket, dan mengirim batch ke antrean BullMQ.',
  })
  @ApiOkResponse({
    description: 'Batch telemetri diterima dan dimasukkan ke antrean BullMQ',
    type: BatchIngestResponseDto,
  })
  @ApiForbiddenResponse({ description: 'Terdapat vehicleId milik pengguna lain pada batch' })
  ingestBatch(@Body() dto: BatchTelemetryDto, @CurrentUser() currentUser: AuthenticatedUser) {
    return this.telemetryService.ingestBatch(dto, currentUser);
  }

  @Get('vehicles/:vehicleId/live')
  @RequirePermissions(RBAC_PERMISSIONS.TELEMETRY_VIEW)
  @ApiOperation({
    summary: 'Ambil status dan data sensor live kendaraan',
    description:
      'Mengambil snapshot sensor live dari Redis. Jika sudah expired/offline, mengembalikan status OFFLINE beserta log terakhir dari PostgreSQL.',
  })
  @ApiParam({ name: 'vehicleId', format: 'uuid', description: 'UUID kendaraan' })
  @ApiOkResponse({
    description: 'Snapshot telemetri live atau status offline kendaraan',
    type: VehicleLiveStatusResponseDto,
  })
  @ApiForbiddenResponse({ description: 'Bukan pemilik kendaraan' })
  @ApiNotFoundResponse({ description: 'Kendaraan tidak ditemukan' })
  getVehicleLive(
    @Param('vehicleId', ParseUUIDPipe) vehicleId: string,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.telemetryService.getVehicleLive(vehicleId, currentUser);
  }

  @Get('vehicles/:vehicleId/logs')
  @RequirePermissions(RBAC_PERMISSIONS.TELEMETRY_VIEW)
  @ApiOperation({
    summary: 'Ambil riwayat log telemetri kendaraan',
    description:
      'Mengambil riwayat TelemetryLog dari PostgreSQL yang dibungkus dalam TelemetryEntity dengan dukungan filter tripId dan limit.',
  })
  @ApiParam({ name: 'vehicleId', format: 'uuid', description: 'UUID kendaraan' })
  @ApiOkResponse({
    description: 'Daftar riwayat log telemetri kendaraan',
    type: [TelemetryEntity],
  })
  @ApiForbiddenResponse({ description: 'Bukan pemilik kendaraan' })
  @ApiNotFoundResponse({ description: 'Kendaraan tidak ditemukan' })
  getVehicleLogs(
    @Param('vehicleId', ParseUUIDPipe) vehicleId: string,
    @Query() query: GetTelemetryLogsQueryDto,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.telemetryService.getVehicleLogs(vehicleId, query, currentUser);
  }
}
