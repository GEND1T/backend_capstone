import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import bcrypt from 'bcrypt';
import {
  assertCan,
  CaslAbilityFactory,
  hasUnscopedAccess,
  subject,
} from '../../common/casl/casl-ability.factory.js';
import { RBAC_ROLES } from '../../common/constants/rbac.constants.js';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { RbacCacheService } from '../../core/rbac/rbac-cache.service.js';
import { AssignUserRolesDto } from './dto/assign-user-roles.dto.js';
import { CreateUserDto } from './dto/create-user.dto.js';
import { GetUsersQueryDto } from './dto/get-users-query.dto.js';
import { UpdateUserDto } from './dto/update-user.dto.js';
import { UserEntity } from './entities/user.entity.js';

const BCRYPT_SALT_ROUNDS = 10;

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly caslAbilityFactory: CaslAbilityFactory,
    private readonly rbacCacheService: RbacCacheService,
  ) {}

  /**
   * Creates a user directly from the admin panel (marked emailVerified=true).
   * When roleIds are omitted or empty, the account starts with no RBAC roles assigned
   * (legacy users.role synced to DRIVER) until an admin explicitly assigns roles.
   */
  async create(dto: CreateUserDto): Promise<UserEntity> {
    const email = dto.email.trim().toLowerCase();
    const uniqueRoleIds = Array.from(new Set(dto.roleIds ?? []));

    const existing = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException(`Email ${email} sudah terdaftar`);
    }

    if (uniqueRoleIds.length > 0) {
      const roles = await this.prisma.rbacRole.findMany({
        where: { id: { in: uniqueRoleIds } },
        select: { id: true, name: true, isActive: true },
      });
      if (roles.length !== uniqueRoleIds.length) {
        throw new NotFoundException('Salah satu roleId tidak ditemukan');
      }
      const inactiveRole = roles.find((role) => !role.isActive);
      if (inactiveRole) {
        throw new BadRequestException(`Role '${inactiveRole.name}' tidak aktif`);
      }
    }

    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_SALT_ROUNDS);

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            name: dto.name.trim(),
            email,
            passwordHash,
            phone: dto.phone?.trim() || null,
            role: Role.DRIVER,
            emailVerified: true,
            isActive: dto.isActive ?? true,
          },
          select: { id: true },
        });

        if (uniqueRoleIds.length > 0) {
          await tx.userRole.createMany({
            data: uniqueRoleIds.map((roleId) => ({ userId: user.id, roleId })),
            skipDuplicates: true,
          });
        }

        await this.rbacCacheService.syncUserPrimaryRole(user.id, tx);

        return tx.user.findUniqueOrThrow({
          where: { id: user.id },
          include: {
            _count: {
              select: { vehicles: true },
            },
            userRoles: {
              where: { role: { isActive: true } },
              select: {
                role: {
                  select: { name: true },
                },
              },
            },
          },
        });
      });

      this.rbacCacheService.invalidateUser(created.id);

      const { userRoles, ...userData } = created;
      return new UserEntity({
        ...userData,
        roles: userRoles.map((ur) => ur.role.name),
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException(`Email ${email} sudah terdaftar`);
      }
      throw error;
    }
  }

  async findAll(query: GetUsersQueryDto, currentUser: AuthenticatedUser): Promise<UserEntity[]> {
    const ability = this.caslAbilityFactory.createForUser(currentUser);
    if (!hasUnscopedAccess(ability, 'view', 'User')) {
      throw new ForbiddenException('Anda tidak memiliki izin untuk melihat seluruh daftar user');
    }

    const search = query.search?.trim();
    const roleName = query.roleName?.trim().toLowerCase();
    const andFilters: Record<string, unknown>[] = [];

    if (query.role) {
      andFilters.push({
        OR: [
          { role: query.role },
          {
            userRoles: {
              some: {
                role: {
                  name: query.role.toLowerCase(),
                  isActive: true,
                },
              },
            },
          },
        ],
      });
    }

    if (roleName) {
      andFilters.push({
        userRoles: {
          some: {
            role: {
              name: roleName,
              isActive: true,
            },
          },
        },
      });
    }

    if (query.isActive !== undefined) {
      andFilters.push({ isActive: query.isActive });
    }

    if (search) {
      andFilters.push({
        OR: [
          { name: { contains: search, mode: 'insensitive' } },
          { email: { contains: search, mode: 'insensitive' } },
        ],
      });
    }

    const users = await this.prisma.user.findMany({
      where: andFilters.length > 0 ? { AND: andFilters } : {},
      include: {
        _count: {
          select: { vehicles: true },
        },
        userRoles: {
          where: { role: { isActive: true } },
          select: {
            role: {
              select: { name: true },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return users.map(({ userRoles, ...user }) =>
      new UserEntity({
        ...user,
        ...(userRoles ? { roles: userRoles.map((ur) => ur.role.name) } : {}),
      }),
    );
  }

  async findOne(id: string, currentUser: AuthenticatedUser): Promise<UserEntity> {
    const ability = this.caslAbilityFactory.createForUser(currentUser);
    assertCan(
      ability,
      'view',
      subject('User', { id }),
      'Anda hanya dapat mengakses atau mengubah profil sendiri',
    );

    const user = await this.prisma.user.findUnique({
      where: { id },
      include: {
        vehicles: {
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            licensePlate: true,
            vin: true,
            brand: true,
            model: true,
            year: true,
            healthScore: true,
            healthStatus: true,
          },
        },
        userRoles: {
          where: { role: { isActive: true } },
          select: {
            role: {
              select: {
                name: true,
                rolePermissions: {
                  select: {
                    permission: {
                      select: { name: true },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!user) {
      throw new NotFoundException(`User with ID ${id} not found`);
    }

    const { userRoles, ...userData } = user;
    const roles = userRoles ? userRoles.map((ur) => ur.role.name) : undefined;
    const permissions = userRoles
      ? Array.from(
          new Set(
            userRoles.flatMap((ur) =>
              (ur.role.rolePermissions ?? []).map((rp) => rp.permission.name),
            ),
          ),
        )
      : undefined;

    return new UserEntity({
      ...userData,
      ...(roles ? { roles } : {}),
      ...(permissions ? { permissions } : {}),
    });
  }

  async update(
    id: string,
    dto: UpdateUserDto,
    currentUser: AuthenticatedUser,
  ): Promise<UserEntity> {
    const ability = this.caslAbilityFactory.createForUser(currentUser);
    assertCan(
      ability,
      'edit',
      subject('User', { id }),
      'Anda hanya dapat mengakses atau mengubah profil sendiri',
    );

    if (dto.isActive !== undefined) {
      if (!hasUnscopedAccess(ability, 'manage', 'User')) {
        throw new ForbiddenException('Hanya administrator yang dapat mengubah status aktif akun');
      }
      if (id === currentUser.id && dto.isActive === false) {
        throw new BadRequestException('Admin tidak dapat menonaktifkan akunnya sendiri');
      }
    }

    const existing = await this.prisma.user.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException(`User with ID ${id} not found`);
    }

    const updateData = {
      ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
      ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
      ...(dto.fcmToken !== undefined ? { fcmToken: dto.fcmToken } : {}),
      ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
    };

    const updated =
      dto.isActive === false
        ? await this.prisma.$transaction(async (tx) => {
            const saved = await tx.user.update({
              where: { id },
              data: updateData,
            });
            await tx.refreshToken.updateMany({
              where: { userId: id, revokedAt: null },
              data: { revokedAt: new Date() },
            });
            return saved;
          })
        : await this.prisma.user.update({
            where: { id },
            data: updateData,
          });

    this.rbacCacheService.invalidateUser(id);

    return new UserEntity(updated);
  }

  async remove(id: string, currentUser: AuthenticatedUser): Promise<{ deleted: boolean; id: string }> {
    const ability = this.caslAbilityFactory.createForUser(currentUser);
    assertCan(
      ability,
      'delete',
      subject('User', { id }),
      'Anda tidak memiliki izin untuk menghapus user',
    );

    if (id === currentUser.id) {
      throw new BadRequestException('Admin tidak dapat menghapus akunnya sendiri');
    }

    const existing = await this.prisma.user.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException(`User with ID ${id} not found`);
    }

    await this.prisma.user.delete({
      where: { id },
    });

    this.rbacCacheService.invalidateUser(id);

    return { deleted: true, id };
  }

  async getUserRoles(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        isActive: true,
        userRoles: {
          orderBy: { createdAt: 'asc' },
          select: {
            role: {
              select: {
                id: true,
                name: true,
                description: true,
                isActive: true,
              },
            },
          },
        },
      },
    });

    if (!user) {
      throw new NotFoundException(`User with ID ${userId} not found`);
    }

    return {
      userId: user.id,
      email: user.email,
      name: user.name,
      primaryRole: user.role,
      isActive: user.isActive,
      roles: user.userRoles.map((ur) => ur.role),
    };
  }

  async assignRoles(userId: string, dto: AssignUserRolesDto) {
    const uniqueRoleIds = Array.from(new Set(dto.roleIds));

    const [user, roles] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: userId },
        select: { id: true },
      }),
      this.prisma.rbacRole.findMany({
        where: { id: { in: uniqueRoleIds } },
        select: { id: true, name: true, isActive: true },
      }),
    ]);

    if (!user) {
      throw new NotFoundException(`User with ID ${userId} not found`);
    }
    if (roles.length !== uniqueRoleIds.length) {
      throw new NotFoundException('Salah satu roleId tidak ditemukan');
    }

    const inactiveRole = roles.find((role) => !role.isActive);
    if (inactiveRole) {
      throw new BadRequestException(`Role '${inactiveRole.name}' tidak aktif`);
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.userRole.createMany({
        data: uniqueRoleIds.map((roleId) => ({ userId, roleId })),
        skipDuplicates: true,
      });

      await this.rbacCacheService.syncUserPrimaryRole(userId, tx);
    });

    this.rbacCacheService.invalidateUser(userId);
    return this.getUserRoles(userId);
  }

  async removeRole(
    userId: string,
    roleId: string,
    currentUser: AuthenticatedUser,
  ) {
    const [user, role, assignment] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: userId }, select: { id: true } }),
      this.prisma.rbacRole.findUnique({ where: { id: roleId }, select: { id: true, name: true } }),
      this.prisma.userRole.findUnique({
        where: { userId_roleId: { userId, roleId } },
        select: { id: true },
      }),
    ]);

    if (!user) {
      throw new NotFoundException(`User with ID ${userId} not found`);
    }
    if (!role) {
      throw new NotFoundException(`Role with ID ${roleId} not found`);
    }
    if (userId === currentUser.id && role.name === RBAC_ROLES.ADMIN) {
      throw new BadRequestException('Admin tidak dapat mencabut role admin dari akunnya sendiri');
    }
    if (!assignment) {
      throw new NotFoundException(`User ${userId} tidak memiliki role ${role.name}`);
    }

    const primaryRole = await this.prisma.$transaction(async (tx) => {
      await tx.userRole.delete({
        where: { userId_roleId: { userId, roleId } },
      });

      return this.rbacCacheService.syncUserPrimaryRole(userId, tx);
    });

    this.rbacCacheService.invalidateUser(userId);

    return {
      removed: true,
      userId,
      roleId,
      primaryRole,
    };
  }
}
