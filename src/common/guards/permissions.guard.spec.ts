import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator.js';
import { PERMISSIONS_KEY } from '../decorators/require-permissions.decorator.js';
import { AuthenticatedUser } from '../interfaces/authenticated-user.interface.js';
import { PermissionsGuard } from './permissions.guard.js';

describe('PermissionsGuard', () => {
  let guard: PermissionsGuard;
  const reflectorMock = {
    getAllAndOverride: vi.fn(),
  };

  const createContext = (
    user?: AuthenticatedUser,
    type: 'http' | 'ws' = 'http',
  ): ExecutionContext =>
    ({
      getType: () => type,
      getHandler: vi.fn(),
      getClass: vi.fn(),
      switchToHttp: () => ({
        getRequest: () => ({ user }),
      }),
    }) as unknown as ExecutionContext;

  const mockMetadata = (options: { isPublic?: boolean; permissions?: string[] }) => {
    reflectorMock.getAllAndOverride.mockImplementation((key: string) => {
      if (key === IS_PUBLIC_KEY) return options.isPublic;
      if (key === PERMISSIONS_KEY) return options.permissions;
      return undefined;
    });
  };

  beforeEach(() => {
    vi.clearAllMocks();
    guard = new PermissionsGuard(reflectorMock as unknown as Reflector);
  });

  it('should allow access when route is marked @Public()', () => {
    mockMetadata({ isPublic: true, permissions: ['admin.view'] });

    expect(guard.canActivate(createContext(undefined))).toBe(true);
  });

  it('should defer non-HTTP (WebSocket) contexts to gateway-level guards', () => {
    mockMetadata({ permissions: ['admin.view'] });

    expect(guard.canActivate(createContext(undefined, 'ws'))).toBe(true);
  });

  it('should allow authenticated user when no @RequirePermissions() is defined', () => {
    mockMetadata({ isPublic: false, permissions: undefined });

    expect(
      guard.canActivate(
        createContext({
          id: 'u1',
          email: 'driver@auto.local',
          name: 'Driver',
          role: Role.DRIVER,
          roles: ['driver'],
          permissions: [],
        }),
      ),
    ).toBe(true);
  });

  it('should throw ForbiddenException when @RequirePermissions() is set and user is missing', () => {
    mockMetadata({ permissions: ['vehicle.view'] });

    expect(() => guard.canActivate(createContext(undefined))).toThrow(ForbiddenException);
  });

  it('should allow access on exact permission match and combined multi-role permissions', () => {
    mockMetadata({ permissions: ['vehicle.view', 'maintenance.view'] });

    const multiRoleUser: AuthenticatedUser = {
      id: 'u1',
      email: 'multi@auto.local',
      name: 'Multi',
      role: Role.DRIVER,
      roles: ['driver', 'inspector'],
      permissions: ['vehicle.view.own', 'maintenance.view'],
    };

    expect(guard.canActivate(createContext(multiRoleUser))).toBe(true);
  });

  it('should allow access via module wildcards (<module>.manage and <module>.*)', () => {
    mockMetadata({ permissions: ['vehicle.delete'] });

    expect(
      guard.canActivate(
        createContext({
          id: 'u1',
          email: 'u@auto.local',
          name: 'U',
          role: Role.ADMIN,
          permissions: ['vehicle.manage'],
        }),
      ),
    ).toBe(true);

    expect(
      guard.canActivate(
        createContext({
          id: 'u2',
          email: 'u2@auto.local',
          name: 'U2',
          role: Role.ADMIN,
          permissions: ['vehicle.*'],
        }),
      ),
    ).toBe(true);
  });

  it('should allow access via global wildcards (all.manage and *.*)', () => {
    mockMetadata({ permissions: ['role.manage'] });

    expect(
      guard.canActivate(
        createContext({
          id: 'a1',
          email: 'admin@auto.local',
          name: 'Admin',
          role: Role.ADMIN,
          permissions: ['all.manage'],
        }),
      ),
    ).toBe(true);

    expect(
      guard.canActivate(
        createContext({
          id: 'a2',
          email: 'super@auto.local',
          name: 'Super',
          role: Role.ADMIN,
          permissions: ['*.*'],
        }),
      ),
    ).toBe(true);
  });

  it('should allow .own fallback when handler requires <module>.<action> and user has <module>.<action>.own', () => {
    mockMetadata({ permissions: ['vehicle.edit'] });

    expect(
      guard.canActivate(
        createContext({
          id: 'd1',
          email: 'driver@auto.local',
          name: 'Driver',
          role: Role.DRIVER,
          permissions: ['vehicle.edit.own'],
        }),
      ),
    ).toBe(true);
  });

  it('should allow broad <module>.<action> when handler explicitly requires *.own', () => {
    mockMetadata({ permissions: ['vehicle.edit.own'] });

    expect(
      guard.canActivate(
        createContext({
          id: 'a1',
          email: 'admin@auto.local',
          name: 'Admin',
          role: Role.ADMIN,
          permissions: ['vehicle.edit'],
        }),
      ),
    ).toBe(true);
  });

  it('should throw ForbiddenException when required permission is missing', () => {
    mockMetadata({ permissions: ['admin.view'] });

    expect(() =>
      guard.canActivate(
        createContext({
          id: 'd1',
          email: 'driver@auto.local',
          name: 'Driver',
          role: Role.DRIVER,
          permissions: ['vehicle.view.own', 'vehicle.identify'],
        }),
      ),
    ).toThrow(ForbiddenException);
  });

  it('should throw ForbiddenException when only part of required permissions is satisfied', () => {
    mockMetadata({ permissions: ['vehicle.view', 'user.manage'] });

    expect(() =>
      guard.canActivate(
        createContext({
          id: 'd1',
          email: 'driver@auto.local',
          name: 'Driver',
          role: Role.DRIVER,
          permissions: ['vehicle.view.own'],
        }),
      ),
    ).toThrow(ForbiddenException);
  });
});
