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
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator.js';
import { CreatePermissionDto } from './dto/create-permission.dto.js';
import { GetPermissionsQueryDto } from './dto/get-permissions-query.dto.js';
import { UpdatePermissionDto } from './dto/update-permission.dto.js';
import { PermissionsService } from './permissions.service.js';

@ApiTags('Permissions')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Memerlukan permission permission.manage' })
@RequirePermissions(RBAC_PERMISSIONS.PERMISSION_MANAGE)
@Controller('permissions')
export class PermissionsController {
  constructor(private readonly permissionsService: PermissionsService) {}

  @Get()
  @ApiOperation({ summary: 'Daftar seluruh permission (mendukung filter ?module=&search=)' })
  @ApiOkResponse({ description: 'Daftar permission berhasil diambil' })
  findAll(@Query() query: GetPermissionsQueryDto) {
    return this.permissionsService.findAll(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Detail permission beserta role yang menggunakannya' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ description: 'Detail permission berhasil diambil' })
  @ApiNotFoundResponse({ description: 'Permission tidak ditemukan' })
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.permissionsService.findOne(id);
  }

  @Post()
  @ApiOperation({ summary: 'Buat permission baru (<module>.<action> atau <module>.<action>.own)' })
  @ApiCreatedResponse({ description: 'Permission berhasil dibuat' })
  @ApiBadRequestResponse({ description: 'Format nama permission atau module tidak valid' })
  @ApiConflictResponse({ description: 'Permission sudah terdaftar' })
  create(@Body() dto: CreatePermissionDto) {
    return this.permissionsService.create(dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update permission berdasarkan UUID' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ description: 'Permission berhasil diperbarui' })
  @ApiBadRequestResponse({ description: 'Format nama permission atau module tidak valid' })
  @ApiNotFoundResponse({ description: 'Permission tidak ditemukan' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePermissionDto,
  ) {
    return this.permissionsService.update(id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Hapus permission berdasarkan UUID' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ description: 'Permission berhasil dihapus' })
  @ApiNotFoundResponse({ description: 'Permission tidak ditemukan' })
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.permissionsService.remove(id);
  }
}
