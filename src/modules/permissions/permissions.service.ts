import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { RbacCacheService } from '../../core/rbac/rbac-cache.service.js';
import { CreatePermissionDto } from './dto/create-permission.dto.js';
import { GetPermissionsQueryDto } from './dto/get-permissions-query.dto.js';
import { UpdatePermissionDto } from './dto/update-permission.dto.js';

@Injectable()
export class PermissionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rbacCacheService: RbacCacheService,
  ) {}

  async findAll(query: GetPermissionsQueryDto) {
    const moduleFilter = query.module?.trim().toLowerCase();
    const search = query.search?.trim();

    return this.prisma.permission.findMany({
      where: {
        ...(moduleFilter ? { module: moduleFilter } : {}),
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: 'insensitive' } },
                { description: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: {
        _count: {
          select: { rolePermissions: true },
        },
      },
      orderBy: [{ module: 'asc' }, { name: 'asc' }],
    });
  }

  async findOne(id: string) {
    const permission = await this.prisma.permission.findUnique({
      where: { id },
      include: {
        rolePermissions: {
          select: {
            role: {
              select: {
                id: true,
                name: true,
                isActive: true,
              },
            },
          },
        },
      },
    });

    if (!permission) {
      throw new NotFoundException(`Permission with ID ${id} not found`);
    }

    const { rolePermissions, ...permissionData } = permission;
    return {
      ...permissionData,
      roles: rolePermissions.map((rp) => rp.role),
    };
  }

  async create(dto: CreatePermissionDto) {
    const name = dto.name.trim().toLowerCase();
    const moduleName = this.resolveAndValidateModule(name, dto.module);

    try {
      const created = await this.prisma.permission.create({
        data: {
          name,
          module: moduleName,
          description: dto.description?.trim() ?? null,
        },
      });
      this.rbacCacheService.invalidateAll();
      return created;
    } catch (error) {
      this.handleUniqueError(error, name);
    }
  }

  async update(id: string, dto: UpdatePermissionDto) {
    const existing = await this.prisma.permission.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException(`Permission with ID ${id} not found`);
    }

    const nextName = dto.name !== undefined ? dto.name.trim().toLowerCase() : existing.name;
    const nextModule =
      dto.name !== undefined || dto.module !== undefined
        ? this.resolveAndValidateModule(nextName, dto.module)
        : undefined;

    try {
      const updated = await this.prisma.permission.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: nextName } : {}),
          ...(nextModule !== undefined ? { module: nextModule } : {}),
          ...(dto.description !== undefined
            ? { description: dto.description.trim() || null }
            : {}),
        },
      });
      this.rbacCacheService.invalidateAll();
      return updated;
    } catch (error) {
      this.handleUniqueError(error, nextName);
    }
  }

  async remove(id: string): Promise<{ deleted: boolean; id: string }> {
    const existing = await this.prisma.permission.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException(`Permission with ID ${id} not found`);
    }

    await this.prisma.permission.delete({ where: { id } });
    this.rbacCacheService.invalidateAll();

    return { deleted: true, id };
  }

  private resolveAndValidateModule(permissionName: string, providedModule?: string): string {
    const prefix = permissionName.split('.')[0];
    if (providedModule !== undefined) {
      const normalizedModule = providedModule.trim().toLowerCase();
      if (normalizedModule !== prefix) {
        throw new BadRequestException(
          `Field module ('${normalizedModule}') harus sesuai dengan prefix permission ('${prefix}')`,
        );
      }
      return normalizedModule;
    }
    return prefix;
  }

  private handleUniqueError(error: unknown, name: string): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictException(`Permission '${name}' sudah ada`);
    }
    throw error;
  }
}
