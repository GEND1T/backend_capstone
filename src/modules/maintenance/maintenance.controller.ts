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
import { CreateMaintenanceDto } from './dto/create-maintenance.dto.js';
import { GetMaintenanceQueryDto } from './dto/get-maintenance-query.dto.js';
import { UpdateMaintenanceStatusDto } from './dto/update-maintenance-status.dto.js';
import { MaintenanceEntity } from './entities/maintenance.entity.js';
import { MaintenanceService } from './maintenance.service.js';

@ApiTags('Maintenance')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Token JWT tidak valid atau belum dikirim' })
@Controller('maintenance')
export class MaintenanceController {
  constructor(private readonly maintenanceService: MaintenanceService) {}

  @Get()
  @RequirePermissions(RBAC_PERMISSIONS.MAINTENANCE_VIEW)
  @ApiOperation({
    summary: 'Daftar jadwal & tiket perawatan mesin',
    description:
      'ADMIN melihat seluruh armada; DRIVER hanya melihat tiket perawatan milik kendaraannya sendiri.',
  })
  @ApiOkResponse({ type: [MaintenanceEntity] })
  findAll(
    @Query() query: GetMaintenanceQueryDto,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.maintenanceService.findAll(query, currentUser);
  }

  @Get('vehicles/:vehicleId')
  @RequirePermissions(RBAC_PERMISSIONS.MAINTENANCE_VIEW)
  @ApiOperation({
    summary: 'Daftar tiket perawatan untuk satu kendaraan',
  })
  @ApiParam({ name: 'vehicleId', format: 'uuid', description: 'UUID kendaraan' })
  @ApiOkResponse({ type: [MaintenanceEntity] })
  @ApiForbiddenResponse({ description: 'Bukan pemilik kendaraan' })
  @ApiNotFoundResponse({ description: 'Kendaraan tidak ditemukan' })
  findByVehicle(
    @Param('vehicleId', ParseUUIDPipe) vehicleId: string,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.maintenanceService.findByVehicle(vehicleId, currentUser);
  }

  @Post()
  @RequirePermissions(RBAC_PERMISSIONS.MAINTENANCE_CREATE)
  @ApiOperation({
    summary: 'Buat tiket perawatan mesin baru secara manual',
  })
  @ApiCreatedResponse({ type: MaintenanceEntity })
  @ApiForbiddenResponse({ description: 'Bukan pemilik kendaraan' })
  @ApiNotFoundResponse({ description: 'Kendaraan tidak ditemukan' })
  create(
    @Body() dto: CreateMaintenanceDto,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.maintenanceService.create(dto, currentUser);
  }

  @Patch(':id/status')
  @RequirePermissions(RBAC_PERMISSIONS.MAINTENANCE_EDIT)
  @ApiOperation({
    summary: 'Ubah status tiket perawatan',
    description: 'Jika status diubah ke COMPLETED, completedAt akan diisi otomatis.',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID tiket perawatan' })
  @ApiOkResponse({ type: MaintenanceEntity })
  @ApiForbiddenResponse({ description: 'Bukan pemilik kendaraan' })
  @ApiNotFoundResponse({ description: 'Tiket perawatan tidak ditemukan' })
  updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateMaintenanceStatusDto,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.maintenanceService.updateStatus(id, dto, currentUser);
  }
}
