import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RBAC_PERMISSIONS } from '../constants/rbac.constants.js';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator.js';
import { PERMISSIONS_KEY } from '../decorators/require-permissions.decorator.js';
import { AuthenticatedUser } from '../interfaces/authenticated-user.interface.js';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') {
      return true;
    }

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const requiredPermissions = this.reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    // Routes not yet annotated with @RequirePermissions() remain accessible to authenticated users until Phase 3
    if (!requiredPermissions || requiredPermissions.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest<{ user?: AuthenticatedUser }>();
    const user = request?.user;
    if (!user) {
      throw new ForbiddenException('Anda tidak memiliki izin untuk mengakses resource ini');
    }

    const userPermissions = new Set(user.permissions ?? []);
    const hasAllRequired = requiredPermissions.every((required) =>
      this.hasPermission(userPermissions, required),
    );

    if (!hasAllRequired) {
      throw new ForbiddenException('Anda tidak memiliki izin untuk mengakses resource ini');
    }

    return true;
  }

  private hasPermission(userPermissions: Set<string>, required: string): boolean {
    if (userPermissions.has(required)) {
      return true;
    }

    if (userPermissions.has('*.*') || userPermissions.has(RBAC_PERMISSIONS.ALL_MANAGE)) {
      return true;
    }

    const parts = required.split('.');
    const moduleName = parts[0];
    if (!moduleName) {
      return false;
    }

    if (userPermissions.has(`${moduleName}.*`) || userPermissions.has(`${moduleName}.manage`)) {
      return true;
    }

    // ABAC fallback: `<module>.<action>.own` passes guard when handler requires `<module>.<action>`
    if (parts.length === 2 && userPermissions.has(`${required}.own`)) {
      return true;
    }

    // Broad `<module>.<action>` permission also satisfies explicit `*.own` requirement
    if (parts.length === 3 && parts[2] === 'own' && userPermissions.has(`${parts[0]}.${parts[1]}`)) {
      return true;
    }

    return false;
  }
}
