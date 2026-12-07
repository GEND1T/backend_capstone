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
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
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

// TODO [Phase 6 - Mobile Auth]: Aktifkan JwtAuthGuard setelah login Flutter terintegrasi
@ApiTags('Telemetry')
@Controller('telemetry')
export class TelemetryController {
  constructor(private readonly telemetryService: TelemetryService) {}

  @Post('trips/start')
  @ApiOperation({
    summary: 'Mulai sesi perjalanan (TripSession) baru',
    description:
      'Membuat TripSession berstatus ONGOING untuk kendaraan tertentu dan otomatis menutup trip ONGOING sebelumnya sebagai INTERRUPTED.',
  })
  @ApiCreatedResponse({
    description: 'TripSession berhasil dibuat',
    type: TripSessionResponseDto,
  })
  @ApiNotFoundResponse({ description: 'Kendaraan tidak ditemukan' })
  startTrip(@Body() dto: StartTripDto) {
    return this.telemetryService.startTrip(dto);
  }

  @Patch('trips/:tripId/end')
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
  @ApiNotFoundResponse({ description: 'TripSession tidak ditemukan' })
  endTrip(@Param('tripId', ParseUUIDPipe) tripId: string) {
    return this.telemetryService.endTrip(tripId);
  }

  @Post('ingest')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Ingest batch data telemetri OBD-II via HTTP (fallback)',
    description:
      'Menerima batch log sensor OBD-II, memperbarui cache live di Redis, broadcast ke WebSocket, dan mengirim batch ke antrean BullMQ.',
  })
  @ApiOkResponse({
    description: 'Batch telemetri diterima dan dimasukkan ke antrean BullMQ',
    type: BatchIngestResponseDto,
  })
  ingestBatch(@Body() dto: BatchTelemetryDto) {
    return this.telemetryService.ingestBatch(dto);
  }

  @Get('vehicles/:vehicleId/live')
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
  @ApiNotFoundResponse({ description: 'Kendaraan tidak ditemukan' })
  getVehicleLive(@Param('vehicleId', ParseUUIDPipe) vehicleId: string) {
    return this.telemetryService.getVehicleLive(vehicleId);
  }

  @Get('vehicles/:vehicleId/logs')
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
  @ApiNotFoundResponse({ description: 'Kendaraan tidak ditemukan' })
  getVehicleLogs(
    @Param('vehicleId', ParseUUIDPipe) vehicleId: string,
    @Query() query: GetTelemetryLogsQueryDto,
  ) {
    return this.telemetryService.getVehicleLogs(vehicleId, query);
  }
}
