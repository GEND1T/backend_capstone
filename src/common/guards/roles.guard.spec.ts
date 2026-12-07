import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RolesGuard } from './roles.guard.js';

describe('RolesGuard', () => {
  let guard: RolesGuard;
  const reflectorMock = {
    getAllAndOverride: vi.fn(),
  };

  const createContext = (user?: { id: string; role: Role }): ExecutionContext =>
    ({
      getHandler: vi.fn(),
      getClass: vi.fn(),
      switchToHttp: () => ({
        getRequest: () => ({ user }),
      }),
    }) as unknown as ExecutionContext;

  beforeEach(() => {
    vi.clearAllMocks();
    guard = new RolesGuard(reflectorMock as unknown as Reflector);
  });

  it('should allow access when no @Roles() metadata is defined', () => {
    reflectorMock.getAllAndOverride.mockReturnValue(undefined);

    expect(guard.canActivate(createContext({ id: 'u1', role: Role.DRIVER }))).toBe(true);
  });

  it('should allow access when user role matches required @Roles()', () => {
    reflectorMock.getAllAndOverride.mockReturnValue([Role.ADMIN]);

    expect(guard.canActivate(createContext({ id: 'a1', role: Role.ADMIN }))).toBe(true);
  });

  it('should throw ForbiddenException when DRIVER accesses ADMIN-only endpoint', () => {
    reflectorMock.getAllAndOverride.mockReturnValue([Role.ADMIN]);

    expect(() => guard.canActivate(createContext({ id: 'd1', role: Role.DRIVER }))).toThrow(
      ForbiddenException,
    );
  });
});
