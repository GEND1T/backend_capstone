import {
  ClassSerializerInterceptor,
  INestApplication,
  ServiceUnavailableException,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test, TestingModule } from '@nestjs/testing';
import { Role } from '@prisma/client';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { JwtStrategy } from '../auth/strategies/jwt.strategy.js';
import { VehicleIdentificationStatus } from './dto/identify-vehicle-response.dto.js';
import { VehicleVisionService } from './services/vehicle-vision.service.js';
import { VehiclesController } from './vehicles.controller.js';
import { VehiclesService } from './vehicles.service.js';

describe('VehiclesController (HTTP Pipeline & Vision Identify)', () => {
  let app: INestApplication<App>;
  let driverToken: string;
  let adminToken: string;

  const driverId = '11111111-1111-4111-8111-111111111111';
  const adminId = '00000000-0000-4000-8000-000000000001';

  const prismaMock = {
    user: {
      findUnique: vi.fn(),
    },
  };

  const vehiclesServiceMock = {
    findAll: vi.fn(),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
  };

  const vehicleVisionServiceMock = {
    identifyVehicle: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    prismaMock.user.findUnique.mockImplementation(({ where }: { where: { id: string } }) => {
      if (where.id === driverId) {
        return { id: driverId, email: 'driver@auto.local', name: 'Driver', role: Role.DRIVER };
      }
      if (where.id === adminId) {
        return { id: adminId, email: 'admin@auto.local', name: 'Admin', role: Role.ADMIN };
      }
      return null;
    });

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        PassportModule.register({ defaultStrategy: 'jwt' }),
        JwtModule.register({ secret: 'test_jwt_secret' }),
      ],
      controllers: [VehiclesController],
      providers: [
        JwtStrategy,
        {
          provide: ConfigService,
          useValue: {
            get: (key: string, defaultValue?: string) =>
              key === 'JWT_SECRET' ? 'test_jwt_secret' : defaultValue,
          },
        },
        { provide: PrismaService, useValue: prismaMock },
        { provide: VehiclesService, useValue: vehiclesServiceMock },
        { provide: VehicleVisionService, useValue: vehicleVisionServiceMock },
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
    driverToken = await jwtService.signAsync({
      sub: driverId,
      email: 'driver@auto.local',
      role: Role.DRIVER,
    });
    adminToken = await jwtService.signAsync({
      sub: adminId,
      email: 'admin@auto.local',
      role: Role.ADMIN,
    });
  });

  afterEach(async () => {
    await app.close();
  });

  it('rejects unauthenticated requests to POST /api/v1/vehicles/identify with 401', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/vehicles/identify')
      .attach('image', Buffer.from([0xff, 0xd8, 0xff]), {
        filename: 'car.jpg',
        contentType: 'image/jpeg',
      })
      .expect(401);
  });

  it('allows DRIVER and ADMIN to upload valid JPEG/PNG/WEBP image and returns 200 v3 payload', async () => {
    const matchedPayload = {
      recognized: true,
      status: VehicleIdentificationStatus.MATCHED,
      reason: null,
      modelVersion: '3.0.0-convnext_tiny-onnx-6cls-tta',
      inferenceMs: 312.5,
      detection: { confidence: 0.89, bbox: [12, 24, 520, 410] },
      prediction: {
        label: 'Toyota - Avanza G',
        brand: 'Toyota',
        model: 'Avanza G',
        suggestedEngineCapacityCc: 1500,
        confidence: 0.9742,
      },
      topCandidates: [
        {
          label: 'Toyota - Avanza G',
          brand: 'Toyota',
          model: 'Avanza G',
          suggestedEngineCapacityCc: 1500,
          confidence: 0.9742,
        },
      ],
    };
    vehicleVisionServiceMock.identifyVehicle.mockResolvedValue(matchedPayload);

    const driverRes = await request(app.getHttpServer())
      .post('/api/v1/vehicles/identify')
      .set('Authorization', `Bearer ${driverToken}`)
      .attach('image', Buffer.from([0xff, 0xd8, 0xff, 0xe0]), {
        filename: 'avanza.jpg',
        contentType: 'image/jpeg',
      })
      .expect(200);

    expect(driverRes.body).toEqual(matchedPayload);
    expect(vehicleVisionServiceMock.identifyVehicle).toHaveBeenCalledTimes(1);

    await request(app.getHttpServer())
      .post('/api/v1/vehicles/identify')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('image', Buffer.from([0x89, 0x50, 0x4e, 0x47]), {
        filename: 'brio.png',
        contentType: 'image/png',
      })
      .expect(200);
  });

  it('rejects unsupported MIME types and oversized (>5MB) uploads', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/vehicles/identify')
      .set('Authorization', `Bearer ${driverToken}`)
      .attach('image', Buffer.from('not-an-image'), {
        filename: 'notes.txt',
        contentType: 'text/plain',
      })
      .expect(400);

    const oversized = Buffer.alloc(5 * 1024 * 1024 + 16, 0x41);
    await request(app.getHttpServer())
      .post('/api/v1/vehicles/identify')
      .set('Authorization', `Bearer ${driverToken}`)
      .attach('image', oversized, {
        filename: 'huge.jpg',
        contentType: 'image/jpeg',
      })
      .expect(413);

    expect(vehicleVisionServiceMock.identifyVehicle).not.toHaveBeenCalled();
  });

  it('propagates 503 Service Unavailable when vision ML service is down', async () => {
    vehicleVisionServiceMock.identifyVehicle.mockRejectedValue(
      new ServiceUnavailableException(
        'Layanan identifikasi foto kendaraan sedang tidak tersedia. Silakan isi data kendaraan secara manual.',
      ),
    );

    const res = await request(app.getHttpServer())
      .post('/api/v1/vehicles/identify')
      .set('Authorization', `Bearer ${driverToken}`)
      .attach('image', Buffer.from([0xff, 0xd8, 0xff]), {
        filename: 'creta.webp',
        contentType: 'image/webp',
      })
      .expect(503);

    expect(res.body.message).toContain('tidak tersedia');
  });
});
