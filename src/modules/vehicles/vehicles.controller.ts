import {
  BadRequestException,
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
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiPayloadTooLargeResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { RBAC_PERMISSIONS } from '../../common/constants/rbac.constants.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator.js';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface.js';
import { CreateVehicleDto } from './dto/create-vehicle.dto.js';
import { DecodeVinDto, DecodeVinResponseDto } from './dto/decode-vin.dto.js';
import { GetVehiclesQueryDto } from './dto/get-vehicles-query.dto.js';
import {
  IdentifyVehicleResponseDto,
  VEHICLE_VISION_ALLOWED_MIMES,
  VEHICLE_VISION_MAX_BYTES,
} from './dto/identify-vehicle-response.dto.js';
import { UpdateVehicleDto } from './dto/update-vehicle.dto.js';
import { VehicleEntity } from './entities/vehicle.entity.js';
import {
  type UploadedVehicleImage,
  VehicleVisionService,
} from './services/vehicle-vision.service.js';
import { VehiclesService } from './vehicles.service.js';

const ALLOWED_VISION_MIME_SET = new Set<string>(VEHICLE_VISION_ALLOWED_MIMES);

@ApiTags('Vehicles')
@ApiBearerAuth()
@Controller('vehicles')
export class VehiclesController {
  constructor(
    private readonly vehiclesService: VehiclesService,
    private readonly vehicleVisionService: VehicleVisionService,
  ) {}

  @Post('identify')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(RBAC_PERMISSIONS.VEHICLE_IDENTIFY)
  @UseInterceptors(
    FileInterceptor('image', {
      limits: { fileSize: VEHICLE_VISION_MAX_BYTES },
      fileFilter: (_req, file, cb) => {
        if (!ALLOWED_VISION_MIME_SET.has(file.mimetype.toLowerCase())) {
          cb(new BadRequestException('Format foto harus berupa JPEG, PNG, atau WEBP'), false);
          return;
        }
        cb(null, true);
      },
    }),
  )
  @ApiOperation({
    summary: 'Identifikasi jenis kendaraan dari foto eksterior',
    description:
      'Meneruskan foto kendaraan (maks 5 MB, JPEG/PNG/WEBP) ke vision-service v3 (port 8001) untuk mendeteksi dan mengklasifikasikan merek, model, serta saran kapasitas mesin.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['image'],
      properties: {
        image: {
          type: 'string',
          format: 'binary',
        },
      },
    },
  })
  @ApiOkResponse({ type: IdentifyVehicleResponseDto })
  @ApiBadRequestResponse({ description: 'File tidak dikirim, kosong, format tidak didukung, atau foto korup' })
  @ApiPayloadTooLargeResponse({ description: 'Ukuran file melebihi batas 5 MB' })
  @ApiServiceUnavailableResponse({ description: 'Layanan AI identifikasi foto sedang tidak tersedia' })
  identify(@UploadedFile() file?: UploadedVehicleImage) {
    return this.vehicleVisionService.identifyVehicle(file);
  }

  @Post('decode-vin')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(RBAC_PERMISSIONS.VEHICLE_DECODE_VIN)
  @ApiOperation({
    summary: 'Decode VIN hybrid 3-lapis (Rule Lokal Indonesia -> NHTSA vPIC + Redis -> Partial WMI)',
    description:
      'Memvalidasi VIN 17 karakter ISO 3779 (tanpa menolak CKD Indonesia karena check-digit AS) dan memetakannya ke katalog kendaraan.',
  })
  @ApiOkResponse({ type: DecodeVinResponseDto })
  @ApiBadRequestResponse({ description: 'Format VIN tidak valid' })
  decodeVin(@Body() dto: DecodeVinDto) {
    return this.vehiclesService.decodeVin(dto);
  }

  @Get()
  @RequirePermissions(RBAC_PERMISSIONS.VEHICLE_VIEW)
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
  @RequirePermissions(RBAC_PERMISSIONS.VEHICLE_VIEW)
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
  @RequirePermissions(RBAC_PERMISSIONS.VEHICLE_CREATE)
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
  @RequirePermissions(RBAC_PERMISSIONS.VEHICLE_EDIT)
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
  @RequirePermissions(RBAC_PERMISSIONS.VEHICLE_DELETE)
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
