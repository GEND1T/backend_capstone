import {
  Body,
  Controller,
  Get,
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
import { CreateMaintenanceDto } from './dto/create-maintenance.dto.js';
import { GetMaintenanceQueryDto } from './dto/get-maintenance-query.dto.js';
import { UpdateMaintenanceStatusDto } from './dto/update-maintenance-status.dto.js';
import { MaintenanceEntity } from './entities/maintenance.entity.js';
import { MaintenanceService } from './maintenance.service.js';

// TODO [Phase 6 - Mobile Auth]: Aktifkan JwtAuthGuard setelah login Flutter terintegrasi
@ApiTags('Maintenance')
@Controller('maintenance')
export class MaintenanceController {
  constructor(private readonly maintenanceService: MaintenanceService) {}

  @Get()
  @ApiOperation({
    summary: 'Daftar jadwal & tiket perawatan mesin',
    description: 'Mengambil seluruh tiket perawatan dengan filter opsional vehicleId, status, dan type.',
  })
  @ApiOkResponse({ type: [MaintenanceEntity] })
  findAll(@Query() query: GetMaintenanceQueryDto) {
    return this.maintenanceService.findAll(query);
  }

  @Get('vehicles/:vehicleId')
  @ApiOperation({
    summary: 'Daftar tiket perawatan untuk satu kendaraan',
  })
  @ApiParam({ name: 'vehicleId', format: 'uuid', description: 'UUID kendaraan' })
  @ApiOkResponse({ type: [MaintenanceEntity] })
  @ApiNotFoundResponse({ description: 'Kendaraan tidak ditemukan' })
  findByVehicle(@Param('vehicleId', ParseUUIDPipe) vehicleId: string) {
    return this.maintenanceService.findByVehicle(vehicleId);
  }

  @Post()
  @ApiOperation({
    summary: 'Buat tiket perawatan mesin baru secara manual',
  })
  @ApiCreatedResponse({ type: MaintenanceEntity })
  @ApiNotFoundResponse({ description: 'Kendaraan tidak ditemukan' })
  create(@Body() dto: CreateMaintenanceDto) {
    return this.maintenanceService.create(dto);
  }

  @Patch(':id/status')
  @ApiOperation({
    summary: 'Ubah status tiket perawatan',
    description: 'Jika status diubah ke COMPLETED, completedAt akan diisi otomatis.',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID tiket perawatan' })
  @ApiOkResponse({ type: MaintenanceEntity })
  @ApiNotFoundResponse({ description: 'Tiket perawatan tidak ditemukan' })
  updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateMaintenanceStatusDto,
  ) {
    return this.maintenanceService.updateStatus(id, dto);
  }
}
