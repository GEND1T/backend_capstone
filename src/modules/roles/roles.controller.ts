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
  Put,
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
import { AssignPermissionsDto } from './dto/assign-permissions.dto.js';
import { CreateRoleDto } from './dto/create-role.dto.js';
import { ReplaceRolePermissionsDto } from './dto/replace-role-permissions.dto.js';
import { UpdateRoleDto } from './dto/update-role.dto.js';
import { RolesService } from './roles.service.js';

@ApiTags('Roles')
@ApiBearerAuth()
@Controller('roles')
export class RolesController {
  constructor(private readonly rolesService: RolesService) {}

  @Get()
  @RequirePermissions(RBAC_PERMISSIONS.ROLE_VIEW)
  @ApiOperation({ summary: 'Daftar seluruh role beserta permission ringkas' })
  @ApiOkResponse({ description: 'Daftar role berhasil diambil' })
  @ApiForbiddenResponse({ description: 'Memerlukan permission role.view' })
  findAll() {
    return this.rolesService.findAll();
  }

  @Get(':id')
  @RequirePermissions(RBAC_PERMISSIONS.ROLE_VIEW)
  @ApiOperation({ summary: 'Detail role berdasarkan UUID' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ description: 'Detail role berhasil diambil' })
  @ApiForbiddenResponse({ description: 'Memerlukan permission role.view' })
  @ApiNotFoundResponse({ description: 'Role tidak ditemukan' })
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.rolesService.findOne(id);
  }

  @Post()
  @RequirePermissions(RBAC_PERMISSIONS.ROLE_MANAGE)
  @ApiOperation({ summary: 'Buat role baru' })
  @ApiCreatedResponse({ description: 'Role berhasil dibuat' })
  @ApiConflictResponse({ description: 'Nama role sudah terdaftar' })
  @ApiForbiddenResponse({ description: 'Memerlukan permission role.manage' })
  create(@Body() dto: CreateRoleDto) {
    return this.rolesService.create(dto);
  }

  @Patch(':id')
  @RequirePermissions(RBAC_PERMISSIONS.ROLE_MANAGE)
  @ApiOperation({ summary: 'Update deskripsi, status aktif, atau nama role' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ description: 'Role berhasil diperbarui' })
  @ApiBadRequestResponse({ description: 'Role inti sistem tidak boleh diubah namanya / dinonaktifkan' })
  @ApiForbiddenResponse({ description: 'Memerlukan permission role.manage' })
  @ApiNotFoundResponse({ description: 'Role tidak ditemukan' })
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateRoleDto) {
    return this.rolesService.update(id, dto);
  }

  @Delete(':id')
  @RequirePermissions(RBAC_PERMISSIONS.ROLE_MANAGE)
  @ApiOperation({ summary: 'Hapus role (role inti admin & driver dilindungi)' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ description: 'Role berhasil dihapus' })
  @ApiBadRequestResponse({ description: 'Role inti admin & driver tidak boleh dihapus' })
  @ApiForbiddenResponse({ description: 'Memerlukan permission role.manage' })
  @ApiNotFoundResponse({ description: 'Role tidak ditemukan' })
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.rolesService.remove(id);
  }

  @Get(':id/users')
  @RequirePermissions(RBAC_PERMISSIONS.ROLE_VIEW)
  @ApiOperation({ summary: 'Daftar user yang memiliki role ini' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ description: 'Daftar user untuk role terkait' })
  @ApiForbiddenResponse({ description: 'Memerlukan permission role.view' })
  @ApiNotFoundResponse({ description: 'Role tidak ditemukan' })
  getRoleUsers(@Param('id', ParseUUIDPipe) id: string) {
    return this.rolesService.getRoleUsers(id);
  }

  @Post(':id/users/:userId')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(RBAC_PERMISSIONS.ROLE_MANAGE)
  @ApiOperation({ summary: 'Assign user ke role dan invalidasi cache user' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiParam({ name: 'userId', format: 'uuid' })
  @ApiOkResponse({ description: 'User berhasil ditautkan ke role' })
  @ApiForbiddenResponse({ description: 'Memerlukan permission role.manage' })
  @ApiNotFoundResponse({ description: 'Role atau user tidak ditemukan' })
  assignUser(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
  ) {
    return this.rolesService.assignUser(id, userId);
  }

  @Delete(':id/users/:userId')
  @RequirePermissions(RBAC_PERMISSIONS.ROLE_MANAGE)
  @ApiOperation({ summary: 'Cabut user dari role dan invalidasi cache user' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiParam({ name: 'userId', format: 'uuid' })
  @ApiOkResponse({ description: 'User berhasil dicabut dari role' })
  @ApiBadRequestResponse({ description: 'Admin tidak dapat mencabut role admin dari akunnya sendiri' })
  @ApiForbiddenResponse({ description: 'Memerlukan permission role.manage' })
  @ApiNotFoundResponse({ description: 'Role, user, atau relasi tidak ditemukan' })
  removeUser(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.rolesService.removeUser(id, userId, currentUser);
  }

  @Get(':id/permissions')
  @RequirePermissions(RBAC_PERMISSIONS.ROLE_VIEW)
  @ApiOperation({ summary: 'Daftar permission milik role' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ description: 'Daftar permission role berhasil diambil' })
  @ApiForbiddenResponse({ description: 'Memerlukan permission role.view' })
  @ApiNotFoundResponse({ description: 'Role tidak ditemukan' })
  getRolePermissions(@Param('id', ParseUUIDPipe) id: string) {
    return this.rolesService.getRolePermissions(id);
  }

  @Put(':id/permissions')
  @RequirePermissions(RBAC_PERMISSIONS.ROLE_MANAGE)
  @ApiOperation({
    summary: 'Ganti seluruh daftar permission milik role secara atomik dan invalidasi cache RBAC',
    description:
      'Menghapus mapping permission lama lalu menggantinya dengan permissionIds baru. Role inti admin wajib tetap mempertahankan all.manage atau minimal role.manage + user.manage + permission.view.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ description: 'Permissions role berhasil diperbarui' })
  @ApiBadRequestResponse({ description: 'Melanggar proteksi anti-lockout role admin' })
  @ApiForbiddenResponse({ description: 'Memerlukan permission role.manage' })
  @ApiNotFoundResponse({ description: 'Role atau salah satu permission tidak ditemukan' })
  replacePermissions(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReplaceRolePermissionsDto,
  ) {
    return this.rolesService.replacePermissions(id, dto.permissionIds);
  }

  @Post(':id/permissions')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(RBAC_PERMISSIONS.ROLE_MANAGE)
  @ApiOperation({ summary: 'Assign bulk permission ke role dan invalidasi semua cache RBAC' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ description: 'Permissions berhasil ditautkan ke role' })
  @ApiForbiddenResponse({ description: 'Memerlukan permission role.manage' })
  @ApiNotFoundResponse({ description: 'Role atau permission tidak ditemukan' })
  assignPermissions(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignPermissionsDto,
  ) {
    return this.rolesService.assignPermissions(id, dto.permissionIds);
  }

  @Post(':id/permissions/:permissionId')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(RBAC_PERMISSIONS.ROLE_MANAGE)
  @ApiOperation({ summary: 'Assign satu permission ke role dan invalidasi semua cache RBAC' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiParam({ name: 'permissionId', format: 'uuid' })
  @ApiOkResponse({ description: 'Permission berhasil ditautkan ke role' })
  @ApiForbiddenResponse({ description: 'Memerlukan permission role.manage' })
  @ApiNotFoundResponse({ description: 'Role atau permission tidak ditemukan' })
  assignSinglePermission(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('permissionId', ParseUUIDPipe) permissionId: string,
  ) {
    return this.rolesService.assignPermissions(id, [permissionId]);
  }

  @Delete(':id/permissions/:permissionId')
  @RequirePermissions(RBAC_PERMISSIONS.ROLE_MANAGE)
  @ApiOperation({ summary: 'Cabut permission dari role dan invalidasi semua cache RBAC' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiParam({ name: 'permissionId', format: 'uuid' })
  @ApiOkResponse({ description: 'Permission berhasil dicabut dari role' })
  @ApiForbiddenResponse({ description: 'Memerlukan permission role.manage' })
  @ApiNotFoundResponse({ description: 'Role, permission, atau relasi tidak ditemukan' })
  removePermission(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('permissionId', ParseUUIDPipe) permissionId: string,
  ) {
    return this.rolesService.removePermission(id, permissionId);
  }
}
