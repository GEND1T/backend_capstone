import {
  Body,
  Controller,
  Delete,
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
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { RBAC_PERMISSIONS } from '../../common/constants/rbac.constants.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator.js';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface.js';
import { VehicleEntity } from '../vehicles/entities/vehicle.entity.js';
import { CreateVehicleCatalogDto } from './dto/create-vehicle-catalog.dto.js';
import { CreateVinPrefixRuleDto } from './dto/create-vin-prefix-rule.dto.js';
import { GetVehicleCatalogsQueryDto } from './dto/get-vehicle-catalogs-query.dto.js';
import { ResolvePendingVinDto } from './dto/resolve-pending-vin.dto.js';
import { UpdateVehicleCatalogDto } from './dto/update-vehicle-catalog.dto.js';
import {
  VehicleCatalogEntity,
  VinPrefixRuleEntity,
} from './entities/vehicle-catalog.entity.js';
import { VehicleCatalogService } from './vehicle-catalog.service.js';

@ApiTags('Vehicle Catalogs')
@ApiBearerAuth()
@Controller('vehicle-catalogs')
export class VehicleCatalogController {
  constructor(private readonly vehicleCatalogService: VehicleCatalogService) {}

  @Get()
  @RequirePermissions(RBAC_PERMISSIONS.VEHICLE_CATALOG_VIEW)
  @ApiOperation({
    summary: 'Daftar katalog kendaraan master',
    description:
      'DRIVER hanya melihat katalog aktif; ADMIN dapat menyertakan ?includeInactive=true.',
  })
  @ApiOkResponse({ type: [VehicleCatalogEntity] })
  @ApiForbiddenResponse({ description: 'Non-admin mengirim includeInactive=true' })
  findAll(
    @Query() query: GetVehicleCatalogsQueryDto,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.vehicleCatalogService.findAll(query, currentUser);
  }

  @Get('pending-vehicles')
  @RequirePermissions(RBAC_PERMISSIONS.VEHICLE_CATALOG_MANAGE)
  @ApiOperation({
    summary: 'Antrean kendaraan berstatus PENDING_CATALOG (khusus ADMIN)',
  })
  @ApiOkResponse({ type: [VehicleEntity] })
  findPendingVehicles() {
    return this.vehicleCatalogService.findPendingVehicles();
  }

  @Post('resolve-vin')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(RBAC_PERMISSIONS.VEHICLE_CATALOG_MANAGE)
  @ApiOperation({
    summary: 'Petakan kendaraan PENDING_CATALOG ke entri katalog resmi dan opsional simpan rule VIN',
  })
  @ApiBadRequestResponse({ description: 'Katalog non-aktif atau prefix VIN tidak valid' })
  @ApiConflictResponse({ description: 'Prefix VIN sudah terdaftar pada katalog berbeda' })
  @ApiNotFoundResponse({ description: 'Kendaraan atau katalog tidak ditemukan' })
  resolvePendingVin(@Body() dto: ResolvePendingVinDto) {
    return this.vehicleCatalogService.resolvePendingVin(dto);
  }

  @Delete('vin-rules/:ruleId')
  @RequirePermissions(RBAC_PERMISSIONS.VEHICLE_CATALOG_MANAGE)
  @ApiOperation({ summary: 'Hapus aturan prefix VIN' })
  @ApiParam({ name: 'ruleId', format: 'uuid' })
  @ApiNotFoundResponse({ description: 'Aturan prefix VIN tidak ditemukan' })
  removeVinRule(@Param('ruleId', ParseUUIDPipe) ruleId: string) {
    return this.vehicleCatalogService.removeVinRule(ruleId);
  }

  @Get(':id/vin-rules')
  @RequirePermissions(RBAC_PERMISSIONS.VEHICLE_CATALOG_MANAGE)
  @ApiOperation({ summary: 'Daftar aturan prefix VIN milik satu entri katalog' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: [VinPrefixRuleEntity] })
  @ApiNotFoundResponse({ description: 'Katalog tidak ditemukan' })
  findVinRules(@Param('id', ParseUUIDPipe) id: string) {
    return this.vehicleCatalogService.findVinRules(id);
  }

  @Post(':id/vin-rules')
  @RequirePermissions(RBAC_PERMISSIONS.VEHICLE_CATALOG_MANAGE)
  @ApiOperation({ summary: 'Tambahkan aturan prefix VIN (4-9 karakter uppercase) ke katalog' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiCreatedResponse({ type: VinPrefixRuleEntity })
  @ApiConflictResponse({ description: 'Prefix VIN sudah terdaftar' })
  @ApiNotFoundResponse({ description: 'Katalog tidak ditemukan' })
  createVinRule(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateVinPrefixRuleDto,
  ) {
    return this.vehicleCatalogService.createVinRule(id, dto);
  }

  @Get(':id')
  @RequirePermissions(RBAC_PERMISSIONS.VEHICLE_CATALOG_VIEW)
  @ApiOperation({ summary: 'Detail katalog kendaraan berdasarkan UUID' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: VehicleCatalogEntity })
  @ApiNotFoundResponse({ description: 'Katalog tidak ditemukan atau non-aktif' })
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.vehicleCatalogService.findOne(id, currentUser);
  }

  @Post()
  @RequirePermissions(RBAC_PERMISSIONS.VEHICLE_CATALOG_MANAGE)
  @ApiOperation({ summary: 'Tambah entri baru ke katalog kendaraan (khusus ADMIN)' })
  @ApiCreatedResponse({ type: VehicleCatalogEntity })
  @ApiConflictResponse({ description: 'Kombinasi brand, model, dan variant sudah ada' })
  create(@Body() dto: CreateVehicleCatalogDto) {
    return this.vehicleCatalogService.create(dto);
  }

  @Patch(':id')
  @RequirePermissions(RBAC_PERMISSIONS.VEHICLE_CATALOG_MANAGE)
  @ApiOperation({ summary: 'Perbarui entri katalog atau toggle isActive (khusus ADMIN)' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: VehicleCatalogEntity })
  @ApiConflictResponse({ description: 'Kombinasi brand, model, dan variant sudah ada' })
  @ApiNotFoundResponse({ description: 'Katalog tidak ditemukan' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateVehicleCatalogDto,
  ) {
    return this.vehicleCatalogService.update(id, dto);
  }

  @Delete(':id')
  @RequirePermissions(RBAC_PERMISSIONS.VEHICLE_CATALOG_MANAGE)
  @ApiOperation({
    summary: 'Nonaktifkan (soft-deactivate) entri katalog tanpa merusak data kendaraan historis',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiNotFoundResponse({ description: 'Katalog tidak ditemukan' })
  deactivate(@Param('id', ParseUUIDPipe) id: string) {
    return this.vehicleCatalogService.deactivate(id);
  }
}
