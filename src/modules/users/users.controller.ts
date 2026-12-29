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
import { AssignUserRolesDto } from './dto/assign-user-roles.dto.js';
import { CreateUserDto } from './dto/create-user.dto.js';
import { GetUsersQueryDto } from './dto/get-users-query.dto.js';
import { UpdateUserDto } from './dto/update-user.dto.js';
import { UserEntity } from './entities/user.entity.js';
import { UsersService } from './users.service.js';

@ApiTags('Users')
@ApiBearerAuth()
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Post()
  @RequirePermissions(RBAC_PERMISSIONS.USER_MANAGE)
  @ApiOperation({
    summary: 'Buat akun user baru oleh admin (memerlukan user.manage)',
    description:
      'Membuat akun dengan emailVerified=true. Jika roleIds dikirim, seluruh role divalidasi aktif dan ditautkan ke user_roles; jika tidak dikirim, user dibuat tanpa role RBAC hingga ditugaskan.',
  })
  @ApiCreatedResponse({ type: UserEntity })
  @ApiBadRequestResponse({ description: 'Payload tidak valid atau role tidak aktif' })
  @ApiConflictResponse({ description: 'Email sudah terdaftar' })
  @ApiForbiddenResponse({ description: 'Memerlukan permission user.manage' })
  @ApiNotFoundResponse({ description: 'Salah satu roleId tidak ditemukan' })
  create(@Body() dto: CreateUserDto) {
    return this.usersService.create(dto);
  }

  @Get()
  @RequirePermissions(RBAC_PERMISSIONS.USER_VIEW)
  @ApiOperation({
    summary: 'Daftar seluruh user beserta jumlah kendaraan (memerlukan user.view / user.manage)',
  })
  @ApiOkResponse({ type: [UserEntity] })
  @ApiForbiddenResponse({ description: 'Memerlukan permission user.view global atau user.manage' })
  findAll(
    @Query() query: GetUsersQueryDto,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.usersService.findAll(query, currentUser);
  }

  @Get(':id')
  @RequirePermissions(RBAC_PERMISSIONS.USER_VIEW)
  @ApiOperation({
    summary: 'Detail user beserta daftar kendaraan miliknya',
    description: 'Dapat diakses oleh pemilik permission user.view/user.manage atau pemilik ID sendiri.',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID user' })
  @ApiOkResponse({ type: UserEntity })
  @ApiForbiddenResponse({ description: 'Akses ditolak untuk profil user lain' })
  @ApiNotFoundResponse({ description: 'User tidak ditemukan' })
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.usersService.findOne(id, currentUser);
  }

  @Patch(':id')
  @RequirePermissions(RBAC_PERMISSIONS.USER_EDIT)
  @ApiOperation({
    summary: 'Update profil user (name, phone, fcmToken, dan isActive untuk user.manage)',
    description: 'Dapat diakses oleh pemilik permission user.edit/user.manage atau pemilik ID sendiri.',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID user' })
  @ApiOkResponse({ type: UserEntity })
  @ApiBadRequestResponse({ description: 'Admin tidak dapat menonaktifkan akunnya sendiri' })
  @ApiForbiddenResponse({ description: 'Akses ditolak' })
  @ApiNotFoundResponse({ description: 'User tidak ditemukan' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserDto,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.usersService.update(id, dto, currentUser);
  }

  @Delete(':id')
  @RequirePermissions(RBAC_PERMISSIONS.USER_DELETE)
  @ApiOperation({
    summary: 'Hapus user berdasarkan ID (memerlukan user.delete / user.manage)',
    description: 'Menolak permintaan jika admin mencoba menghapus akunnya sendiri.',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID user' })
  @ApiOkResponse({
    description: 'User berhasil dihapus',
    schema: {
      type: 'object',
      properties: {
        deleted: { type: 'boolean', example: true },
        id: { type: 'string', format: 'uuid' },
      },
    },
  })
  @ApiBadRequestResponse({ description: 'Admin tidak boleh menghapus akunnya sendiri' })
  @ApiForbiddenResponse({ description: 'Memerlukan permission user.delete atau user.manage' })
  @ApiNotFoundResponse({ description: 'User tidak ditemukan' })
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.usersService.remove(id, currentUser);
  }

  @Get(':id/roles')
  @RequirePermissions(RBAC_PERMISSIONS.USER_MANAGE)
  @ApiOperation({
    summary: 'Daftar role yang terpasang pada user (user.manage)',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID user' })
  @ApiOkResponse({ description: 'Daftar role aktif/terpasang milik user' })
  @ApiNotFoundResponse({ description: 'User tidak ditemukan' })
  getUserRoles(@Param('id', ParseUUIDPipe) id: string) {
    return this.usersService.getUserRoles(id);
  }

  @Post(':id/roles')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(RBAC_PERMISSIONS.USER_MANAGE)
  @ApiOperation({
    summary: 'Assign satu atau beberapa role aktif ke user (user.manage)',
    description: 'Menautkan role ke user_roles, menyinkronkan users.role, dan menginvalidasi RBAC cache user.',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID user' })
  @ApiOkResponse({ description: 'Role berhasil ditautkan ke user' })
  @ApiBadRequestResponse({ description: 'Role tidak aktif atau payload tidak valid' })
  @ApiNotFoundResponse({ description: 'User atau salah satu role tidak ditemukan' })
  assignRoles(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignUserRolesDto,
  ) {
    return this.usersService.assignRoles(id, dto);
  }

  @Delete(':id/roles/:roleId')
  @RequirePermissions(RBAC_PERMISSIONS.USER_MANAGE)
  @ApiOperation({
    summary: 'Cabut role dari user (user.manage)',
    description: 'Menolak pencabutan role admin dari akun admin sendiri, menyinkronkan users.role, dan menginvalidasi RBAC cache.',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID user' })
  @ApiParam({ name: 'roleId', format: 'uuid', description: 'UUID role' })
  @ApiOkResponse({ description: 'Role berhasil dicabut dari user' })
  @ApiBadRequestResponse({ description: 'Admin tidak dapat mencabut role admin dari akunnya sendiri' })
  @ApiNotFoundResponse({ description: 'User, role, atau relasi user-role tidak ditemukan' })
  removeRole(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('roleId', ParseUUIDPipe) roleId: string,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.usersService.removeRole(id, roleId, currentUser);
  }
}
