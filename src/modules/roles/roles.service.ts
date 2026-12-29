import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { RBAC_PERMISSIONS, RBAC_ROLES } from '../../common/constants/rbac.constants.js';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { RbacCacheService } from '../../core/rbac/rbac-cache.service.js';
import { CreateRoleDto } from './dto/create-role.dto.js';
import { UpdateRoleDto } from './dto/update-role.dto.js';

const CORE_PROTECTED_ROLES = new Set<string>([RBAC_ROLES.ADMIN, RBAC_ROLES.DRIVER]);

@Injectable()
export class RolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rbacCacheService: RbacCacheService,
  ) {}

  async findAll() {
    const roles = await this.prisma.rbacRole.findMany({
      include: {
        _count: {
          select: {
            userRoles: true,
            rolePermissions: true,
          },
        },
        rolePermissions: {
          select: {
            permission: {
              select: {
                id: true,
                name: true,
                module: true,
              },
            },
          },
        },
      },
      orderBy: { name: 'asc' },
    });

    return roles.map(({ rolePermissions, ...role }) => ({
      ...role,
      permissions: rolePermissions.map((rp) => rp.permission),
    }));
  }

  async findOne(id: string) {
    const role = await this.prisma.rbacRole.findUnique({
      where: { id },
      include: {
        _count: {
          select: {
            userRoles: true,
            rolePermissions: true,
          },
        },
        rolePermissions: {
          select: {
            permission: {
              select: {
                id: true,
                name: true,
                module: true,
                description: true,
              },
            },
          },
        },
      },
    });

    if (!role) {
      throw new NotFoundException(`Role with ID ${id} not found`);
    }

    const { rolePermissions, ...roleData } = role;
    return {
      ...roleData,
      permissions: rolePermissions.map((rp) => rp.permission),
    };
  }

  async create(dto: CreateRoleDto) {
    const name = dto.name.trim().toLowerCase();

    try {
      return await this.prisma.rbacRole.create({
        data: {
          name,
          description: dto.description?.trim() ?? null,
          isActive: dto.isActive ?? true,
        },
      });
    } catch (error) {
      this.handleUniqueError(error, name);
    }
  }

  async update(id: string, dto: UpdateRoleDto) {
    const existing = await this.prisma.rbacRole.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException(`Role with ID ${id} not found`);
    }

    const nextName = dto.name !== undefined ? dto.name.trim().toLowerCase() : undefined;
    if (CORE_PROTECTED_ROLES.has(existing.name) && nextName && nextName !== existing.name) {
      throw new BadRequestException(`Nama role inti '${existing.name}' tidak dapat diubah`);
    }
    if (existing.name === RBAC_ROLES.ADMIN && dto.isActive === false) {
      throw new BadRequestException('Role inti admin tidak dapat dinonaktifkan');
    }

    try {
      const updated = await this.prisma.rbacRole.update({
        where: { id },
        data: {
          ...(nextName !== undefined ? { name: nextName } : {}),
          ...(dto.description !== undefined ? { description: dto.description.trim() || null } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
      });

      this.rbacCacheService.invalidateAll();
      return updated;
    } catch (error) {
      this.handleUniqueError(error, nextName ?? existing.name);
    }
  }

  async remove(id: string): Promise<{ deleted: boolean; id: string }> {
    const existing = await this.prisma.rbacRole.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        userRoles: {
          select: { userId: true },
        },
      },
    });
    if (!existing) {
      throw new NotFoundException(`Role with ID ${id} not found`);
    }

    if (CORE_PROTECTED_ROLES.has(existing.name)) {
      throw new BadRequestException(`Role inti '${existing.name}' tidak boleh dihapus`);
    }

    const affectedUserIds = existing.userRoles.map((ur) => ur.userId);

    await this.prisma.$transaction(async (tx) => {
      await tx.rbacRole.delete({ where: { id } });
      for (const userId of affectedUserIds) {
        await this.rbacCacheService.syncUserPrimaryRole(userId, tx);
      }
    });

    this.rbacCacheService.invalidateAll();
    return { deleted: true, id };
  }

  async getRoleUsers(roleId: string) {
    const role = await this.prisma.rbacRole.findUnique({
      where: { id: roleId },
      select: {
        id: true,
        name: true,
        isActive: true,
        userRoles: {
          orderBy: { createdAt: 'asc' },
          select: {
            user: {
              select: {
                id: true,
                name: true,
                email: true,
                role: true,
                isActive: true,
              },
            },
          },
        },
      },
    });

    if (!role) {
      throw new NotFoundException(`Role with ID ${roleId} not found`);
    }

    return {
      roleId: role.id,
      name: role.name,
      isActive: role.isActive,
      users: role.userRoles.map((ur) => ur.user),
    };
  }

  async assignUser(roleId: string, userId: string) {
    const [role, user] = await Promise.all([
      this.prisma.rbacRole.findUnique({
        where: { id: roleId },
        select: { id: true, name: true, isActive: true },
      }),
      this.prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true },
      }),
    ]);

    if (!role) {
      throw new NotFoundException(`Role with ID ${roleId} not found`);
    }
    if (!role.isActive) {
      throw new BadRequestException(`Role '${role.name}' tidak aktif`);
    }
    if (!user) {
      throw new NotFoundException(`User with ID ${userId} not found`);
    }

    const primaryRole = await this.prisma.$transaction(async (tx) => {
      await tx.userRole.createMany({
        data: [{ userId, roleId }],
        skipDuplicates: true,
      });

      return this.rbacCacheService.syncUserPrimaryRole(userId, tx);
    });

    this.rbacCacheService.invalidateUser(userId);

    return {
      assigned: true,
      roleId,
      userId,
      primaryRole,
    };
  }

  async removeUser(roleId: string, userId: string, currentUser: AuthenticatedUser) {
    const [role, user, assignment] = await Promise.all([
      this.prisma.rbacRole.findUnique({
        where: { id: roleId },
        select: { id: true, name: true },
      }),
      this.prisma.user.findUnique({
        where: { id: userId },
        select: { id: true },
      }),
      this.prisma.userRole.findUnique({
        where: { userId_roleId: { userId, roleId } },
        select: { id: true },
      }),
    ]);

    if (!role) {
      throw new NotFoundException(`Role with ID ${roleId} not found`);
    }
    if (!user) {
      throw new NotFoundException(`User with ID ${userId} not found`);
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
      roleId,
      userId,
      primaryRole,
    };
  }

  async getRolePermissions(roleId: string) {
    const role = await this.prisma.rbacRole.findUnique({
      where: { id: roleId },
      select: {
        id: true,
        name: true,
        isActive: true,
        rolePermissions: {
          orderBy: { createdAt: 'asc' },
          select: {
            permission: {
              select: {
                id: true,
                name: true,
                module: true,
                description: true,
              },
            },
          },
        },
      },
    });

    if (!role) {
      throw new NotFoundException(`Role with ID ${roleId} not found`);
    }

    return {
      roleId: role.id,
      name: role.name,
      isActive: role.isActive,
      permissions: role.rolePermissions.map((rp) => rp.permission),
    };
  }

  async replacePermissions(roleId: string, permissionIds: string[]) {
    const uniqueIds = Array.from(new Set(permissionIds));

    const [role, permissions] = await Promise.all([
      this.prisma.rbacRole.findUnique({
        where: { id: roleId },
        select: { id: true, name: true },
      }),
      uniqueIds.length > 0
        ? this.prisma.permission.findMany({
            where: { id: { in: uniqueIds } },
            select: { id: true, name: true },
          })
        : Promise.resolve([]),
    ]);

    if (!role) {
      throw new NotFoundException(`Role with ID ${roleId} not found`);
    }
    if (permissions.length !== uniqueIds.length) {
      throw new NotFoundException('Salah satu permissionId tidak ditemukan');
    }

    if (role.name === RBAC_ROLES.ADMIN) {
      const nextNames = new Set(permissions.map((perm) => perm.name));
      const hasAllManage = nextNames.has(RBAC_PERMISSIONS.ALL_MANAGE);
      const hasCoreManage =
        nextNames.has(RBAC_PERMISSIONS.ROLE_MANAGE) &&
        nextNames.has(RBAC_PERMISSIONS.USER_MANAGE) &&
        nextNames.has(RBAC_PERMISSIONS.PERMISSION_VIEW);

      if (!hasAllManage && !hasCoreManage) {
        throw new BadRequestException(
          "Role inti 'admin' wajib mempertahankan permission 'all.manage' atau minimal 'role.manage', 'user.manage', dan 'permission.view'",
        );
      }
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.rolePermission.deleteMany({
        where: { roleId },
      });

      if (uniqueIds.length > 0) {
        await tx.rolePermission.createMany({
          data: uniqueIds.map((permissionId) => ({ roleId, permissionId })),
          skipDuplicates: true,
        });
      }
    });

    this.rbacCacheService.invalidateAll();
    return this.findOne(roleId);
  }

  async assignPermissions(roleId: string, permissionIds: string[]) {
    const uniqueIds = Array.from(new Set(permissionIds));

    const [role, permissions] = await Promise.all([
      this.prisma.rbacRole.findUnique({
        where: { id: roleId },
        select: { id: true },
      }),
      this.prisma.permission.findMany({
        where: { id: { in: uniqueIds } },
        select: { id: true },
      }),
    ]);

    if (!role) {
      throw new NotFoundException(`Role with ID ${roleId} not found`);
    }
    if (permissions.length !== uniqueIds.length) {
      throw new NotFoundException('Salah satu permissionId tidak ditemukan');
    }

    await this.prisma.rolePermission.createMany({
      data: uniqueIds.map((permissionId) => ({ roleId, permissionId })),
      skipDuplicates: true,
    });

    this.rbacCacheService.invalidateAll();
    return this.getRolePermissions(roleId);
  }

  async removePermission(roleId: string, permissionId: string) {
    const [role, permission, link] = await Promise.all([
      this.prisma.rbacRole.findUnique({ where: { id: roleId }, select: { id: true, name: true } }),
      this.prisma.permission.findUnique({
        where: { id: permissionId },
        select: { id: true, name: true },
      }),
      this.prisma.rolePermission.findUnique({
        where: { roleId_permissionId: { roleId, permissionId } },
        select: { id: true },
      }),
    ]);

    if (!role) {
      throw new NotFoundException(`Role with ID ${roleId} not found`);
    }
    if (!permission) {
      throw new NotFoundException(`Permission with ID ${permissionId} not found`);
    }
    if (!link) {
      throw new NotFoundException(
        `Role '${role.name}' tidak memiliki permission '${permission.name}'`,
      );
    }

    await this.prisma.rolePermission.delete({
      where: { roleId_permissionId: { roleId, permissionId } },
    });

    this.rbacCacheService.invalidateAll();
    return {
      removed: true,
      roleId,
      permissionId,
    };
  }

  private handleUniqueError(error: unknown, name: string): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictException(`Role '${name}' sudah ada`);
    }
    throw error;
  }
}
