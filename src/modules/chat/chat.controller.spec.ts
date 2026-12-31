import {
  ClassSerializerInterceptor,
  INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test, TestingModule } from '@nestjs/testing';
import { Role } from '@prisma/client';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CaslAbilityFactory } from '../../common/casl/casl-ability.factory.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../../common/guards/permissions.guard.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { RbacCacheService } from '../../core/rbac/rbac-cache.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { JwtStrategy } from '../auth/strategies/jwt.strategy.js';
import { KnowledgeRetrievalService } from '../knowledge/services/knowledge-retrieval.service.js';
import { ChatController } from './chat.controller.js';
import { ChatService } from './chat.service.js';

describe('ChatController (HTTP Pipeline & CASL Ownership)', () => {
  let app: INestApplication<App>;
  let driverToken: string;
  let adminToken: string;

  const driverId = '11111111-1111-4111-8111-111111111111';
  const otherDriverId = '99999999-9999-4999-8999-999999999999';
  const adminId = '00000000-0000-4000-8000-000000000001';
  const ownVehicleId = '22222222-2222-4222-8222-222222222222';
  const foreignVehicleId = '33333333-3333-4333-8333-333333333333';

  const prismaMock = {
    user: { findUnique: vi.fn() },
    vehicle: { findUnique: vi.fn(), findMany: vi.fn() },
  };

  const redisMock = {
    getOnlineVehicleIds: vi.fn().mockResolvedValue([]),
  };

  const retrievalMock = {
    retrieve: vi.fn().mockResolvedValue([]),
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    prismaMock.user.findUnique.mockImplementation(({ where }: { where: { id: string } }) => {
      if (where.id === driverId) {
        return {
          id: driverId,
          email: 'driver@auto.local',
          name: 'Driver',
          role: Role.DRIVER,
          isActive: true,
          userRoles: [
            {
              role: {
                name: 'driver',
                rolePermissions: [{ permission: { name: 'vehicle.view.own' } }],
              },
            },
          ],
        };
      }
      if (where.id === adminId) {
        return {
          id: adminId,
          email: 'admin@auto.local',
          name: 'Admin',
          role: Role.ADMIN,
          isActive: true,
          userRoles: [
            {
              role: {
                name: 'admin',
                rolePermissions: [{ permission: { name: 'all.manage' } }],
              },
            },
          ],
        };
      }
      return null;
    });

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        PassportModule.register({ defaultStrategy: 'jwt' }),
        JwtModule.register({ secret: 'test_jwt_secret' }),
      ],
      controllers: [ChatController],
      providers: [
        ChatService,
        JwtStrategy,
        RbacCacheService,
        CaslAbilityFactory,
        {
          provide: ConfigService,
          useValue: {
            get: (key: string, defaultValue?: string) =>
              key === 'JWT_SECRET' ? 'test_jwt_secret' : defaultValue,
          },
        },
        { provide: PrismaService, useValue: prismaMock },
        { provide: RedisService, useValue: redisMock },
        { provide: KnowledgeRetrievalService, useValue: retrievalMock },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
      ],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    app.useGlobalInterceptors(new ClassSerializerInterceptor(app.get(Reflector)));
    await app.init();

    const jwtService = moduleFixture.get(JwtService);
    driverToken = await jwtService.signAsync({ sub: driverId });
    adminToken = await jwtService.signAsync({ sub: adminId });
  });

  afterEach(async () => {
    await app.close();
  });

  it('rejects unauthenticated requests with 401 Unauthorized', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/chat')
      .send({ question: 'Apa itu CVT?' })
      .expect(401);
  });

  it('allows authenticated driver on own vehicle, forbids foreign vehicleId (403), and allows admin', async () => {
    prismaMock.vehicle.findUnique.mockResolvedValueOnce({
      id: ownVehicleId,
      userId: driverId,
      brand: 'Toyota',
      model: 'Avanza',
      year: 2022,
    });

    const ownRes = await request(app.getHttpServer())
      .post('/api/v1/chat')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ question: 'Berapa kapasitas tangki?', vehicleId: ownVehicleId })
      .expect(200);
    expect(ownRes.body).toHaveProperty('reply');

    prismaMock.vehicle.findUnique.mockResolvedValueOnce({
      id: foreignVehicleId,
      userId: otherDriverId,
      brand: 'Honda',
      model: 'Brio',
      year: 2023,
    });

    await request(app.getHttpServer())
      .post('/api/v1/chat')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ question: 'Berapa kapasitas tangki?', vehicleId: foreignVehicleId })
      .expect(403);

    prismaMock.vehicle.findUnique.mockResolvedValueOnce({
      id: foreignVehicleId,
      userId: otherDriverId,
      brand: 'Honda',
      model: 'Brio',
      year: 2023,
    });

    const adminRes = await request(app.getHttpServer())
      .post('/api/v1/chat')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ question: 'Berapa kapasitas tangki?', vehicleId: foreignVehicleId })
      .expect(200);
    expect(adminRes.body).toHaveProperty('reply');
  });
});
