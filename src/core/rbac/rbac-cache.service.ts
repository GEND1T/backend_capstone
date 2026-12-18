import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, Role } from '@prisma/client';
import { RBAC_ROLES } from '../../common/constants/rbac.constants.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface CachedUserRbac {
  id: string;
  email: string;
  name: string;
  role: Role;
  isActive: boolean;
  roles: string[];
  permissions: string[];
}

interface CacheEntry {
  data: CachedUserRbac;
  expiresAt: number;
}

const DEFAULT_RBAC_CACHE_TTL_SECONDS = 30;
const MAX_CACHE_ENTRIES_BEFORE_SWEEP = 1000;

@Injectable()
export class RbacCacheService {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<string, Promise<CachedUserRbac | null>>();
  private readonly ttlMs: number;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly configService?: ConfigService,
  ) {
    const rawTtl = this.configService?.get<string | number>('RBAC_CACHE_TTL_SECONDS');
    const parsedTtl = rawTtl !== undefined ? Number(rawTtl) : DEFAULT_RBAC_CACHE_TTL_SECONDS;
    const ttlSeconds =
      Number.isFinite(parsedTtl) && parsedTtl > 0 ? parsedTtl : DEFAULT_RBAC_CACHE_TTL_SECONDS;
    this.ttlMs = ttlSeconds * 1000;
  }

  async getUserRbac(userId: string): Promise<CachedUserRbac | null> {
    const now = Date.now();
    const cached = this.cache.get(userId);
    if (cached) {
      if (now < cached.expiresAt) {
        return cached.data;
      }
      this.cache.delete(userId);
    }

    const pending = this.inFlight.get(userId);
    if (pending) {
      return pending;
    }

    const loadPromise = this.loadFromDatabase(userId).finally(() => {
      this.inFlight.delete(userId);
    });
    this.inFlight.set(userId, loadPromise);
    return loadPromise;
  }

  invalidateUser(userId: string): void {
    this.cache.delete(userId);
    this.inFlight.delete(userId);
  }

  invalidateUsers(userIds: Iterable<string>): void {
    for (const userId of userIds) {
      this.invalidateUser(userId);
    }
  }

  invalidateAll(): void {
    this.cache.clear();
    this.inFlight.clear();
  }

  /**
   * Keeps legacy `users.role` in sync with active `user_roles` for AUTO-mobile compatibility
   * and invalidates the user's RBAC cache entry.
   */
  async syncUserPrimaryRole(userId: string, tx?: Prisma.TransactionClient): Promise<Role> {
    const db = tx ?? this.prisma;
    const activeRoles = await db.userRole.findMany({
      where: {
        userId,
        role: { isActive: true },
      },
      select: {
        role: {
          select: { name: true },
        },
      },
    });

    const roleNames = activeRoles.map((entry) => entry.role.name);
    const nextPrimaryRole = roleNames.includes(RBAC_ROLES.ADMIN) ? Role.ADMIN : Role.DRIVER;

    await db.user.update({
      where: { id: userId },
      data: { role: nextPrimaryRole },
    });

    return nextPrimaryRole;
  }

  async syncUserPrimaryRoleAndInvalidate(userId: string): Promise<Role> {
    const nextRole = await this.syncUserPrimaryRole(userId);
    this.invalidateUser(userId);
    return nextRole;
  }

  private async loadFromDatabase(userId: string): Promise<CachedUserRbac | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        isActive: true,
        userRoles: {
          where: {
            role: {
              isActive: true,
            },
          },
          select: {
            role: {
              select: {
                name: true,
                rolePermissions: {
                  select: {
                    permission: {
                      select: {
                        name: true,
                      },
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
      this.cache.delete(userId);
      return null;
    }

    const roleNames = new Set<string>();
    const permissionNames = new Set<string>();

    for (const userRole of user.userRoles ?? []) {
      const role = userRole.role;
      if (!role) {
        continue;
      }
      roleNames.add(role.name);
      for (const rp of role.rolePermissions ?? []) {
        if (rp.permission?.name) {
          permissionNames.add(rp.permission.name);
        }
      }
    }

    const roles = Array.from(roleNames);
    const permissions = Array.from(permissionNames);
    const primaryRole = this.resolvePrimaryRole(roles, user.role);

    const resolved: CachedUserRbac = {
      id: user.id,
      email: user.email,
      name: user.name,
      role: primaryRole,
      isActive: user.isActive ?? true,
      roles,
      permissions,
    };

    if (this.cache.size >= MAX_CACHE_ENTRIES_BEFORE_SWEEP) {
      this.sweepExpired();
    }

    this.cache.set(userId, {
      data: resolved,
      expiresAt: Date.now() + this.ttlMs,
    });

    return resolved;
  }

  private resolvePrimaryRole(roles: string[], fallbackRole: Role): Role {
    if (roles.includes(RBAC_ROLES.ADMIN)) {
      return Role.ADMIN;
    }
    if (roles.includes(RBAC_ROLES.DRIVER)) {
      return Role.DRIVER;
    }
    return fallbackRole;
  }

  private sweepExpired(): void {
    const now = Date.now();
    for (const [key, entry] of this.cache.entries()) {
      if (now >= entry.expiresAt) {
        this.cache.delete(key);
      }
    }
  }
}
