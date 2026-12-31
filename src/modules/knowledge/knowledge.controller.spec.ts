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
import { KnowledgeSourceType, KnowledgeStatus, Role } from '@prisma/client';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../../common/guards/permissions.guard.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { RbacCacheService } from '../../core/rbac/rbac-cache.service.js';
import { JwtStrategy } from '../auth/strategies/jwt.strategy.js';
import { KnowledgeController } from './knowledge.controller.js';
import { KnowledgeService } from './knowledge.service.js';

describe('KnowledgeController (HTTP Pipeline & RBAC)', () => {
  let app: INestApplication<App>;
  let driverToken: string;
  let adminToken: string;

  const driverId = '11111111-1111-4111-8111-111111111111';
  const adminId = '00000000-0000-4000-8000-000000000001';
  const docId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

  const prismaMock = {
    user: {
      findUnique: vi.fn(),
    },
  };

  const knowledgeServiceMock = {
    createDocument: vi.fn().mockResolvedValue({
      id: docId,
      sourceType: KnowledgeSourceType.APP_ABOUT,
      title: 'Panduan',
      status: KnowledgeStatus.PENDING,
    }),
    findAll: vi.fn().mockResolvedValue([]),
    findOne: vi.fn().mockResolvedValue({
      id: docId,
      sourceType: KnowledgeSourceType.APP_ABOUT,
      title: 'Panduan',
      status: KnowledgeStatus.READY,
    }),
    remove: vi.fn().mockResolvedValue({ deleted: true, id: docId }),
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
                rolePermissions: [
                  { permission: { name: 'knowledge.view' } },
                  { permission: { name: 'knowledge.manage' } },
                ],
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
      controllers: [KnowledgeController],
      providers: [
        JwtStrategy,
        RbacCacheService,
        {
          provide: ConfigService,
          useValue: {
            get: (key: string, defaultValue?: string) =>
              key === 'JWT_SECRET' ? 'test_jwt_secret' : defaultValue,
          },
        },
        { provide: PrismaService, useValue: prismaMock },
        { provide: KnowledgeService, useValue: knowledgeServiceMock },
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

  it('rejects unauthenticated requests with 401 and forbids driver across all /admin/knowledge routes with 403', async () => {
    await request(app.getHttpServer()).get('/api/v1/admin/knowledge/documents').expect(401);

    await request(app.getHttpServer())
      .get('/api/v1/admin/knowledge/documents')
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .get(`/api/v1/admin/knowledge/documents/${docId}`)
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/v1/admin/knowledge/documents')
      .set('Authorization', `Bearer ${driverToken}`)
      .field('sourceType', KnowledgeSourceType.APP_ABOUT)
      .attach('file', Buffer.from('# Test'), 'test.md')
      .expect(403);

    await request(app.getHttpServer())
      .delete(`/api/v1/admin/knowledge/documents/${docId}`)
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(403);
  });

  it('allows admin with knowledge.view / knowledge.manage permissions to access /admin/knowledge endpoints', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/admin/knowledge/documents')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .get(`/api/v1/admin/knowledge/documents/${docId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const uploadRes = await request(app.getHttpServer())
      .post('/api/v1/admin/knowledge/documents')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('sourceType', KnowledgeSourceType.APP_ABOUT)
      .attach('file', Buffer.from('# Test'), 'test.md')
      .expect(202);
    expect(uploadRes.body.id).toBe(docId);

    const deleteRes = await request(app.getHttpServer())
      .delete(`/api/v1/admin/knowledge/documents/${docId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(deleteRes.body).toEqual({ deleted: true, id: docId });
  });
});
