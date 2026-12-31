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
@Controller('permissions')
export class PermissionsController {
  constructor(private readonly permissionsService: PermissionsService) {}

  @Get()
  @RequirePermissions(RBAC_PERMISSIONS.PERMISSION_VIEW)
  @ApiOperation({ summary: 'Daftar seluruh permission (mendukung filter ?module=&search=)' })
  @ApiOkResponse({ description: 'Daftar permission berhasil diambil' })
  @ApiForbiddenResponse({ description: 'Memerlukan permission permission.view' })
  findAll(@Query() query: GetPermissionsQueryDto) {
    return this.permissionsService.findAll(query);
  }

  @Get(':id')
  @RequirePermissions(RBAC_PERMISSIONS.PERMISSION_VIEW)
  @ApiOperation({ summary: 'Detail permission beserta role yang menggunakannya' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ description: 'Detail permission berhasil diambil' })
  @ApiForbiddenResponse({ description: 'Memerlukan permission permission.view' })
  @ApiNotFoundResponse({ description: 'Permission tidak ditemukan' })
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.permissionsService.findOne(id);
  }

  @Post()
  @RequirePermissions(RBAC_PERMISSIONS.PERMISSION_MANAGE)
  @ApiOperation({ summary: 'Buat permission baru (<module>.<action> atau <module>.<action>.own)' })
  @ApiCreatedResponse({ description: 'Permission berhasil dibuat' })
  @ApiBadRequestResponse({ description: 'Format nama permission atau module tidak valid' })
  @ApiConflictResponse({ description: 'Permission sudah terdaftar' })
  @ApiForbiddenResponse({ description: 'Memerlukan permission permission.manage' })
  create(@Body() dto: CreatePermissionDto) {
    return this.permissionsService.create(dto);
  }

  @Patch(':id')
  @RequirePermissions(RBAC_PERMISSIONS.PERMISSION_MANAGE)
  @ApiOperation({ summary: 'Update permission berdasarkan UUID' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ description: 'Permission berhasil diperbarui' })
  @ApiBadRequestResponse({ description: 'Format nama permission atau module tidak valid' })
  @ApiForbiddenResponse({ description: 'Memerlukan permission permission.manage' })
  @ApiNotFoundResponse({ description: 'Permission tidak ditemukan' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePermissionDto,
  ) {
    return this.permissionsService.update(id, dto);
  }

  @Delete(':id')
  @RequirePermissions(RBAC_PERMISSIONS.PERMISSION_MANAGE)
  @ApiOperation({ summary: 'Hapus permission berdasarkan UUID' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ description: 'Permission berhasil dihapus' })
  @ApiForbiddenResponse({ description: 'Memerlukan permission permission.manage' })
  @ApiNotFoundResponse({ description: 'Permission tidak ditemukan' })
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.permissionsService.remove(id);
  }
}
