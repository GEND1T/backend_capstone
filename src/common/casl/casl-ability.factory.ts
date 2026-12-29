import {
  AbilityBuilder,
  createMongoAbility,
  ForcedSubject,
  MongoAbility,
  subject,
} from '@casl/ability';
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../core/prisma/prisma.service.js';
import { RBAC_MODULES, RBAC_PERMISSIONS } from '../constants/rbac.constants.js';
import { AuthenticatedUser } from '../interfaces/authenticated-user.interface.js';

export const APP_ACTIONS = [
  'view',
  'create',
  'edit',
  'delete',
  'identify',
  'decode_vin',
  'ingest',
  'simulate',
  'acknowledge',
  'manage',
] as const;

export type AppAction = (typeof APP_ACTIONS)[number];

export type AppSubjectName =
  | 'Vehicle'
  | 'VehicleCatalog'
  | 'TelemetrySession'
  | 'DiagnosticAlert'
  | 'MaintenanceLog'
  | 'AdminDashboard'
  | 'KnowledgeBase'
  | 'User'
  | 'Role'
  | 'Permission';

export interface OwnedResourceRecord {
  userId: string;
}

export interface OwnUserRecord {
  id: string;
}

export type AppSubject =
  | AppSubjectName
  | (ForcedSubject<'Vehicle'> & Partial<OwnedResourceRecord>)
  | (ForcedSubject<'TelemetrySession'> & Partial<OwnedResourceRecord>)
  | (ForcedSubject<'DiagnosticAlert'> & Partial<OwnedResourceRecord>)
  | (ForcedSubject<'MaintenanceLog'> & Partial<OwnedResourceRecord>)
  | (ForcedSubject<'User'> & Partial<OwnUserRecord>)
  | 'all';

export type AppAbility = MongoAbility<[AppAction, AppSubject]>;

type OwnedSubjectName = 'Vehicle' | 'TelemetrySession' | 'DiagnosticAlert' | 'MaintenanceLog';

const APP_ACTION_SET = new Set<string>(APP_ACTIONS);

const MODULE_SUBJECT_MAP: Record<string, AppSubjectName> = {
  [RBAC_MODULES.VEHICLE]: 'Vehicle',
  [RBAC_MODULES.VEHICLE_CATALOG]: 'VehicleCatalog',
  [RBAC_MODULES.TELEMETRY]: 'TelemetrySession',
  [RBAC_MODULES.DIAGNOSTIC]: 'DiagnosticAlert',
  [RBAC_MODULES.MAINTENANCE]: 'MaintenanceLog',
  [RBAC_MODULES.ADMIN]: 'AdminDashboard',
  [RBAC_MODULES.KNOWLEDGE]: 'KnowledgeBase',
  [RBAC_MODULES.USER]: 'User',
  [RBAC_MODULES.ROLE]: 'Role',
  [RBAC_MODULES.PERMISSION]: 'Permission',
};

const OWNED_SUBJECT_SET = new Set<AppSubjectName>([
  'Vehicle',
  'TelemetrySession',
  'DiagnosticAlert',
  'MaintenanceLog',
]);

export { subject };

/**
 * Checks whether the ability grants unconditional (non-`.own`) access to `action` on `subjectName`.
 */
export function hasUnscopedAccess(
  ability: AppAbility,
  action: AppAction,
  subjectName: AppSubjectName,
): boolean {
  return (
    ability.can(action, subjectName) &&
    ability
      .rulesFor(action, subjectName)
      .some((rule) => !rule.inverted && !rule.conditions)
  );
}

export function assertCan(
  ability: AppAbility,
  action: AppAction,
  subjectInput: AppSubject,
  message = 'Anda tidak memiliki izin untuk mengakses resource ini',
): void {
  if (ability.cannot(action, subjectInput)) {
    throw new ForbiddenException(message);
  }
}

export async function findVehicleAndAssertAbility(
  prisma: PrismaService,
  caslAbilityFactory: CaslAbilityFactory,
  vehicleId: string,
  action: AppAction,
  subjectName: OwnedSubjectName,
  currentUser?: AuthenticatedUser,
): Promise<{ id: string; userId: string }> {
  const vehicle = await prisma.vehicle.findUnique({
    where: { id: vehicleId },
    select: { id: true, userId: true },
  });

  if (!vehicle) {
    throw new NotFoundException(`Vehicle with ID ${vehicleId} not found`);
  }

  if (currentUser) {
    const ability = caslAbilityFactory.createForUser(currentUser);
    assertCan(
      ability,
      action,
      subject(subjectName, { userId: vehicle.userId }),
      'Anda tidak memiliki izin untuk mengakses kendaraan milik pengguna lain',
    );
  }

  return vehicle;
}

@Injectable()
export class CaslAbilityFactory {
  createForUser(
    user: Pick<AuthenticatedUser, 'id' | 'isActive' | 'permissions'>,
  ): AppAbility {
    const { can, build } = new AbilityBuilder<AppAbility>(createMongoAbility);

    if (user.isActive === false) {
      return build();
    }

    for (const rawPermission of user.permissions ?? []) {
      const permission = rawPermission.trim();
      if (!permission) {
        continue;
      }

      if (permission === '*.*' || permission === RBAC_PERMISSIONS.ALL_MANAGE) {
        can('manage', 'all');
        continue;
      }

      const parts = permission.split('.');
      if (parts.length < 2 || parts.length > 3) {
        continue;
      }

      const [moduleName, actionName, scope] = parts;
      const subjectName = MODULE_SUBJECT_MAP[moduleName];
      if (!subjectName) {
        continue;
      }

      if ((actionName === '*' || actionName === 'manage') && !scope) {
        can('manage', subjectName);
        continue;
      }

      if (!APP_ACTION_SET.has(actionName)) {
        continue;
      }
      const action = actionName as AppAction;

      if (!scope) {
        can(action, subjectName);
        continue;
      }

      if (scope === 'own') {
        if (subjectName === 'User') {
          can(action, 'User', { id: user.id });
        } else if (OWNED_SUBJECT_SET.has(subjectName)) {
          can(action, subjectName as OwnedSubjectName, { userId: user.id });
        }
      }
    }

    return build();
  }
}
