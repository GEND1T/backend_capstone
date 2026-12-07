import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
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
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface.js';
import { CreateVehicleDto } from './dto/create-vehicle.dto.js';
import { GetVehiclesQueryDto } from './dto/get-vehicles-query.dto.js';
import { UpdateVehicleDto } from './dto/update-vehicle.dto.js';
import { VehicleEntity } from './entities/vehicle.entity.js';
import { VehiclesService } from './vehicles.service.js';

@ApiTags('Vehicles')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('vehicles')
export class VehiclesController {
  constructor(private readonly vehiclesService: VehiclesService) {}

  @Get()
  @ApiOperation({
    summary: 'Daftar kendaraan',
    description: 'ADMIN melihat seluruh armada; DRIVER hanya melihat kendaraan miliknya sendiri.',
  })
  @ApiOkResponse({ type: [VehicleEntity] })
  findAll(
    @Query() query: GetVehiclesQueryDto,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.vehiclesService.findAll(query, currentUser);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Detail kendaraan berdasarkan ID',
    description: 'Hanya dapat diakses oleh ADMIN atau pemilik kendaraan.',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID kendaraan' })
  @ApiOkResponse({ type: VehicleEntity })
  @ApiForbiddenResponse({ description: 'Bukan pemilik kendaraan' })
  @ApiNotFoundResponse({ description: 'Kendaraan tidak ditemukan' })
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.vehiclesService.findOne(id, currentUser);
  }

  @Post()
  @ApiOperation({
    summary: 'Daftarkan kendaraan baru',
    description: 'ADMIN dapat menentukan userId pemilik; DRIVER otomatis mendaftarkan atas nama sendiri.',
  })
  @ApiCreatedResponse({ type: VehicleEntity })
  @ApiConflictResponse({ description: 'Plat nomor atau VIN sudah terdaftar' })
  create(
    @Body() dto: CreateVehicleDto,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.vehiclesService.create(dto, currentUser);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Update informasi kendaraan',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID kendaraan' })
  @ApiOkResponse({ type: VehicleEntity })
  @ApiConflictResponse({ description: 'Plat nomor atau VIN sudah terdaftar' })
  @ApiForbiddenResponse({ description: 'Bukan pemilik kendaraan atau mencoba memindahkan userId' })
  @ApiNotFoundResponse({ description: 'Kendaraan tidak ditemukan' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateVehicleDto,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.vehiclesService.update(id, dto, currentUser);
  }

  @Delete(':id')
  @ApiOperation({
    summary: 'Hapus kendaraan',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID kendaraan' })
  @ApiOkResponse({
    description: 'Kendaraan berhasil dihapus',
    schema: {
      type: 'object',
      properties: {
        deleted: { type: 'boolean', example: true },
        id: { type: 'string', format: 'uuid' },
      },
    },
  })
  @ApiForbiddenResponse({ description: 'Bukan pemilik kendaraan' })
  @ApiNotFoundResponse({ description: 'Kendaraan tidak ditemukan' })
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.vehiclesService.remove(id, currentUser);
  }
}
