import { ClassSerializerInterceptor, INestApplication, ValidationPipe } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DiagnosticsController } from './diagnostics.controller.js';
import { DtcService } from './services/dtc.service.js';

describe('DiagnosticsController (HTTP Pipeline)', () => {
  let app: INestApplication<App>;
  const vehicleId = '22222222-2222-4222-8222-222222222222';

  const dtcServiceMock = {
    syncDtc: vi.fn(),
    getVehicleDtcs: vi.fn(),
    resolveDtc: vi.fn(),
    getVehicleAlerts: vi.fn(),
    acknowledgeAlert: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    const moduleFixture: TestingModule = await Test.createTestingModule({
      controllers: [DiagnosticsController],
      providers: [{ provide: DtcService, useValue: dtcServiceMock }],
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
  });

  afterEach(async () => {
    await app.close();
  });

  it('parses ?onlyUnresolved=false properly as boolean false (not string truthy)', async () => {
    dtcServiceMock.getVehicleDtcs.mockResolvedValue([]);

    await request(app.getHttpServer())
      .get(`/api/v1/diagnostics/vehicles/${vehicleId}/dtc?onlyUnresolved=false`)
      .expect(200);

    expect(dtcServiceMock.getVehicleDtcs).toHaveBeenCalledWith(vehicleId, false);
  });

  it('parses ?onlyUnacknowledged=true&limit=25 properly', async () => {
    dtcServiceMock.getVehicleAlerts.mockResolvedValue([]);

    await request(app.getHttpServer())
      .get(`/api/v1/diagnostics/vehicles/${vehicleId}/alerts?onlyUnacknowledged=true&limit=25`)
      .expect(200);

    expect(dtcServiceMock.getVehicleAlerts).toHaveBeenCalledWith(vehicleId, {
      onlyUnacknowledged: true,
      limit: 25,
    });
  });
});
