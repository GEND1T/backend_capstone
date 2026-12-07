import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface.js';
import { GetUsersQueryDto } from './dto/get-users-query.dto.js';
import { UpdateUserDto } from './dto/update-user.dto.js';
import { UserEntity } from './entities/user.entity.js';
import { UsersService } from './users.service.js';

@ApiTags('Users')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  @Roles(Role.ADMIN)
  @ApiOperation({
    summary: 'Daftar seluruh user beserta jumlah kendaraan (Admin only)',
  })
  @ApiOkResponse({ type: [UserEntity] })
  @ApiForbiddenResponse({ description: 'Hanya ADMIN yang dapat melihat seluruh user' })
  findAll(@Query() query: GetUsersQueryDto) {
    return this.usersService.findAll(query);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Detail user beserta daftar kendaraan miliknya',
    description: 'Dapat diakses oleh ADMIN atau pemilik ID sendiri.',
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
  @ApiOperation({
    summary: 'Update profil user (name, phone, fcmToken)',
    description: 'Dapat diakses oleh ADMIN atau pemilik ID sendiri.',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID user' })
  @ApiOkResponse({ type: UserEntity })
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
  @Roles(Role.ADMIN)
  @ApiOperation({
    summary: 'Hapus user berdasarkan ID (Admin only)',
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
  @ApiForbiddenResponse({ description: 'Hanya ADMIN yang dapat menghapus user' })
  @ApiNotFoundResponse({ description: 'User tidak ditemukan' })
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() currentUser: AuthenticatedUser,
  ) {
    return this.usersService.remove(id, currentUser);
  }
}
