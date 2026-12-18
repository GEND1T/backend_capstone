import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Role } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RbacCacheService } from '../../../core/rbac/rbac-cache.service.js';
import { JwtStrategy } from './jwt.strategy.js';

describe('JwtStrategy', () => {
  let strategy: JwtStrategy;

  const rbacCacheMock = {
    getUserRbac: vi.fn(),
  };

  const configMock = {
    get: vi.fn((key: string, defaultValue?: string) =>
      key === 'JWT_SECRET' ? 'test_jwt_secret' : defaultValue,
    ),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    strategy = new JwtStrategy(
      configMock as unknown as ConfigService,
      rbacCacheMock as unknown as RbacCacheService,
    );
  });

  it('should throw UnauthorizedException when payload sub is missing', async () => {
    await expect(strategy.validate({ sub: '' })).rejects.toThrow(UnauthorizedException);
    expect(rbacCacheMock.getUserRbac).not.toHaveBeenCalled();
  });

  it('should throw UnauthorizedException when user is not found', async () => {
    rbacCacheMock.getUserRbac.mockResolvedValue(null);

    await expect(strategy.validate({ sub: 'missing-user' })).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('should throw UnauthorizedException when user isActive is false', async () => {
    rbacCacheMock.getUserRbac.mockResolvedValue({
      id: 'user-1',
      email: 'driver@auto.local',
      name: 'Driver',
      role: Role.DRIVER,
      isActive: false,
      roles: ['driver'],
      permissions: ['vehicle.view.own'],
    });

    await expect(strategy.validate({ sub: 'user-1' })).rejects.toThrow(UnauthorizedException);
  });

  it('should return full AuthenticatedUser with roles and permissions for active user with thin { sub } payload', async () => {
    rbacCacheMock.getUserRbac.mockResolvedValue({
      id: 'user-1',
      email: 'driver@auto.local',
      name: 'Driver',
      role: Role.DRIVER,
      isActive: true,
      roles: ['driver'],
      permissions: ['vehicle.view.own', 'vehicle.identify'],
    });

    const user = await strategy.validate({ sub: 'user-1' });

    expect(rbacCacheMock.getUserRbac).toHaveBeenCalledWith('user-1');
    expect(user).toEqual({
      id: 'user-1',
      email: 'driver@auto.local',
      name: 'Driver',
      role: Role.DRIVER,
      isActive: true,
      roles: ['driver'],
      permissions: ['vehicle.view.own', 'vehicle.identify'],
    });
  });
});
