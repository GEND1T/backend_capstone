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
import { UpdateRoleDto } from './dto/update-role.dto.js';
import { RolesService } from './roles.service.js';

@ApiTags('Roles')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Memerlukan permission role.manage' })
@RequirePermissions(RBAC_PERMISSIONS.ROLE_MANAGE)
@Controller('roles')
export class RolesController {
  constructor(private readonly rolesService: RolesService) {}

  @Get()
  @ApiOperation({ summary: 'Daftar seluruh role beserta permission ringkas' })
  @ApiOkResponse({ description: 'Daftar role berhasil diambil' })
  findAll() {
    return this.rolesService.findAll();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Detail role berdasarkan UUID' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ description: 'Detail role berhasil diambil' })
  @ApiNotFoundResponse({ description: 'Role tidak ditemukan' })
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.rolesService.findOne(id);
  }

  @Post()
  @ApiOperation({ summary: 'Buat role baru' })
  @ApiCreatedResponse({ description: 'Role berhasil dibuat' })
  @ApiConflictResponse({ description: 'Nama role sudah terdaftar' })
  create(@Body() dto: CreateRoleDto) {
    return this.rolesService.create(dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update deskripsi, status aktif, atau nama role' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ description: 'Role berhasil diperbarui' })
  @ApiBadRequestResponse({ description: 'Role inti sistem tidak boleh diubah namanya / dinonaktifkan' })
  @ApiNotFoundResponse({ description: 'Role tidak ditemukan' })
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateRoleDto) {
    return this.rolesService.update(id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Hapus role (role inti admin & driver dilindungi)' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ description: 'Role berhasil dihapus' })
  @ApiBadRequestResponse({ description: 'Role inti admin & driver tidak boleh dihapus' })
  @ApiNotFoundResponse({ description: 'Role tidak ditemukan' })
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.rolesService.remove(id);
  }

  @Get(':id/users')
  @ApiOperation({ summary: 'Daftar user yang memiliki role ini' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ description: 'Daftar user untuk role terkait' })
  @ApiNotFoundResponse({ description: 'Role tidak ditemukan' })
  getRoleUsers(@Param('id', ParseUUIDPipe) id: string) {
    return this.rolesService.getRoleUsers(id);
  }

  @Post(':id/users/:userId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Assign user ke role dan invalidasi cache user' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiParam({ name: 'userId', format: 'uuid' })
  @ApiOkResponse({ description: 'User berhasil ditautkan ke role' })
  @ApiNotFoundResponse({ description: 'Role atau user tidak ditemukan' })
  assignUser(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
  ) {
    return this.rolesService.assignUser(id, userId);
  }

  @Delete(':id/users/:userId')
  @ApiOperation({ summary: 'Cabut user dari role dan invalidasi cache user' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiParam({ name: 'userId', format: 'uuid' })
  @ApiOkResponse({ description: 'User berhasil dicabut dari role' })
  @ApiBadRequestResponse({ description: 'Admin tidak dapat mencabut role admin dari akunnya sendiri' })
  @ApiNotFoundResponse({ description: 'Role, user, atau relasi tidak ditemukan' })
  removeUser(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.rolesService.removeUser(id, userId, currentUser);
  }

  @Get(':id/permissions')
  @ApiOperation({ summary: 'Daftar permission milik role' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ description: 'Daftar permission role berhasil diambil' })
  @ApiNotFoundResponse({ description: 'Role tidak ditemukan' })
  getRolePermissions(@Param('id', ParseUUIDPipe) id: string) {
    return this.rolesService.getRolePermissions(id);
  }

  @Post(':id/permissions')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Assign bulk permission ke role dan invalidasi semua cache RBAC' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ description: 'Permissions berhasil ditautkan ke role' })
  @ApiNotFoundResponse({ description: 'Role atau permission tidak ditemukan' })
  assignPermissions(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignPermissionsDto,
  ) {
    return this.rolesService.assignPermissions(id, dto.permissionIds);
  }

  @Post(':id/permissions/:permissionId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Assign satu permission ke role dan invalidasi semua cache RBAC' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiParam({ name: 'permissionId', format: 'uuid' })
  @ApiOkResponse({ description: 'Permission berhasil ditautkan ke role' })
  @ApiNotFoundResponse({ description: 'Role atau permission tidak ditemukan' })
  assignSinglePermission(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('permissionId', ParseUUIDPipe) permissionId: string,
  ) {
    return this.rolesService.assignPermissions(id, [permissionId]);
  }

  @Delete(':id/permissions/:permissionId')
  @ApiOperation({ summary: 'Cabut permission dari role dan invalidasi semua cache RBAC' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiParam({ name: 'permissionId', format: 'uuid' })
  @ApiOkResponse({ description: 'Permission berhasil dicabut dari role' })
  @ApiNotFoundResponse({ description: 'Role, permission, atau relasi tidak ditemukan' })
  removePermission(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('permissionId', ParseUUIDPipe) permissionId: string,
  ) {
    return this.rolesService.removePermission(id, permissionId);
  }
}
