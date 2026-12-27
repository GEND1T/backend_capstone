import { HttpService } from '@nestjs/axios';
import {
  BadRequestException,
  PayloadTooLargeException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FuelType } from '@prisma/client';
import { of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../../core/prisma/prisma.service.js';
import { VehicleIdentificationStatus } from '../dto/identify-vehicle-response.dto.js';
import { VehicleVisionService } from './vehicle-vision.service.js';

describe('VehicleVisionService', () => {
  const httpServiceMock = {
    post: vi.fn(),
  };

  const createConfigMock = (values: Record<string, string>) =>
    ({
      get: vi.fn((key: string, fallback = '') => values[key] ?? fallback),
    }) as unknown as ConfigService;

  const validFile = {
    originalname: 'avanza.jpg',
    mimetype: 'image/jpeg',
    size: 12,
    buffer: Buffer.from('fake-jpeg-data'),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('resolves VISION_SERVICE_URL (with or without trailing slash) and forwards multipart image', async () => {
    httpServiceMock.post.mockReturnValue(
      of({
        data: {
          recognized: true,
          status: 'MATCHED',
          reason: null,
          modelVersion: '3.0.0-convnext_tiny-onnx-6cls-tta',
          inferenceMs: 215.4,
          detection: { confidence: 0.85, bbox: [10, 20, 400, 300] },
          prediction: {
            label: 'Toyota - Avanza G',
            brand: 'Toyota',
            model: 'Avanza G',
            suggestedEngineCapacityCc: 1500,
            confidence: 0.9421,
          },
          topCandidates: [
            {
              label: 'Toyota - Avanza G',
              brand: 'Toyota',
              model: 'Avanza G',
              suggestedEngineCapacityCc: 1500,
              confidence: 0.9421,
            },
          ],
        },
      }),
    );

    const service = new VehicleVisionService(
      httpServiceMock as unknown as HttpService,
      createConfigMock({ VISION_SERVICE_URL: 'http://vision-service:8001/' }),
    );

    const result = await service.identifyVehicle(validFile);

    expect(httpServiceMock.post).toHaveBeenCalledWith(
      'http://vision-service:8001/api/v1/vision/identify-vehicle',
      expect.any(FormData),
      { timeout: 10000 },
    );
    expect(result.status).toBe(VehicleIdentificationStatus.MATCHED);
    expect(result.recognized).toBe(true);
    expect(result.prediction?.suggestedEngineCapacityCc).toBe(1500);
  });

  it('strips Other - Non Target on UNSUPPORTED_VEHICLE and preserves empty topCandidates on dead-zone LOW_CONFIDENCE', async () => {
    httpServiceMock.post.mockReturnValueOnce(
      of({
        data: {
          recognized: false,
          status: 'UNSUPPORTED_VEHICLE',
          reason: null,
          modelVersion: '3.0.0-convnext_tiny-onnx-6cls-tta',
          inferenceMs: 180.0,
          detection: { confidence: 0.77, bbox: [0, 0, 200, 200] },
          prediction: null,
          topCandidates: [
            {
              label: 'Other - Non Target',
              brand: 'Other',
              model: 'Non Target',
              suggestedEngineCapacityCc: null,
              confidence: 0.91,
            },
          ],
          unsupportedConfidence: 0.91,
        },
      }),
    );

    const service = new VehicleVisionService(
      httpServiceMock as unknown as HttpService,
      createConfigMock({
        VISION_SERVICE_URL: 'http://localhost:8001',
      }),
    );

    const unsupported = await service.identifyVehicle(validFile);
    expect(unsupported.status).toBe(VehicleIdentificationStatus.UNSUPPORTED_VEHICLE);
    expect(unsupported.recognized).toBe(false);
    expect(unsupported.prediction).toBeNull();
    expect(unsupported.topCandidates).toEqual([]);
    expect(unsupported.unsupportedConfidence).toBe(0.91);

    httpServiceMock.post.mockReturnValueOnce(
      of({
        data: {
          recognized: false,
          status: 'LOW_CONFIDENCE',
          reason: 'ambiguous_or_unsupported',
          modelVersion: '3.0.0-convnext_tiny-onnx-6cls-tta',
          inferenceMs: 165.0,
          detection: { confidence: 0.52, bbox: [5, 10, 300, 280] },
          prediction: null,
          topCandidates: [],
        },
      }),
    );

    const deadZone = await service.identifyVehicle(validFile);
    expect(deadZone.status).toBe(VehicleIdentificationStatus.LOW_CONFIDENCE);
    expect(deadZone.reason).toBe('ambiguous_or_unsupported');
    expect(deadZone.topCandidates).toEqual([]);
  });

  it('preserves filtered topCandidates on moderate LOW_CONFIDENCE and handles NO_VEHICLE_DETECTED', async () => {
    httpServiceMock.post.mockReturnValueOnce(
      of({
        data: {
          recognized: false,
          status: 'LOW_CONFIDENCE',
          reason: 'moderate_confidence',
          modelVersion: '3.0.0-convnext_tiny-onnx-6cls-tta',
          inferenceMs: 190.2,
          detection: { confidence: 0.52, bbox: [5, 10, 300, 280] },
          prediction: null,
          topCandidates: [
            {
              label: 'Honda - Brio',
              brand: 'Honda',
              model: 'Brio',
              suggestedEngineCapacityCc: 1200,
              confidence: 0.62,
            },
            {
              label: 'Other - Non Target',
              brand: 'Other',
              model: 'Non Target',
              suggestedEngineCapacityCc: null,
              confidence: 0.2,
            },
          ],
        },
      }),
    );

    const service = new VehicleVisionService(
      httpServiceMock as unknown as HttpService,
      createConfigMock({ VISION_SERVICE_URL: 'http://localhost:8001' }),
    );

    const lowRes = await service.identifyVehicle(validFile);
    expect(lowRes.status).toBe(VehicleIdentificationStatus.LOW_CONFIDENCE);
    expect(lowRes.reason).toBe('moderate_confidence');
    expect(lowRes.prediction).toBeNull();
    expect(lowRes.topCandidates).toHaveLength(1);
    expect(lowRes.topCandidates[0]?.label).toBe('Honda - Brio');

    httpServiceMock.post.mockReturnValueOnce(
      of({
        data: {
          recognized: false,
          status: 'NO_VEHICLE_DETECTED',
          reason: 'non_car_dominant',
          modelVersion: '3.0.0-convnext_tiny-onnx-6cls-tta',
          inferenceMs: 95.1,
          detection: null,
          prediction: null,
          topCandidates: [],
        },
      }),
    );

    const noRes = await service.identifyVehicle(validFile);
    expect(noRes.status).toBe(VehicleIdentificationStatus.NO_VEHICLE_DETECTED);
    expect(noRes.reason).toBe('non_car_dominant');
    expect(noRes.topCandidates).toEqual([]);
  });

  it('rejects empty, unsupported MIME, and oversized files before forwarding', async () => {
    const service = new VehicleVisionService(
      httpServiceMock as unknown as HttpService,
      createConfigMock({ VISION_SERVICE_URL: 'http://localhost:8001' }),
    );

    await expect(service.identifyVehicle(undefined)).rejects.toThrow(BadRequestException);
    await expect(
      service.identifyVehicle({ ...validFile, size: 0, buffer: Buffer.alloc(0) }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.identifyVehicle({ ...validFile, mimetype: 'application/pdf' }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.identifyVehicle({
        ...validFile,
        size: 5 * 1024 * 1024 + 1,
        buffer: Buffer.alloc(5 * 1024 * 1024 + 1),
      }),
    ).rejects.toThrow(PayloadTooLargeException);
    expect(httpServiceMock.post).not.toHaveBeenCalled();
  });

  it('throws 503 ServiceUnavailableException when VISION_SERVICE_URL is unset or unreachable', async () => {
    const unconfigured = new VehicleVisionService(
      httpServiceMock as unknown as HttpService,
      createConfigMock({ ML_SERVICE_URL: 'http://localhost:8000/api/v1/predict' }),
    );
    await expect(unconfigured.identifyVehicle(validFile)).rejects.toThrow(
      ServiceUnavailableException,
    );

    httpServiceMock.post.mockReturnValueOnce(
      throwError(() => new Error('connect ECONNREFUSED 127.0.0.1:8001')),
    );

    const service = new VehicleVisionService(
      httpServiceMock as unknown as HttpService,
      createConfigMock({ VISION_SERVICE_URL: 'http://localhost:8001' }),
    );

    await expect(service.identifyVehicle(validFile)).rejects.toThrow(ServiceUnavailableException);

    httpServiceMock.post.mockReturnValueOnce(
      throwError(() => ({
        response: { status: 400, data: { detail: 'Corrupt image file' } },
      })),
    );
    await expect(service.identifyVehicle(validFile)).rejects.toThrow(BadRequestException);
  });

  it('enriches matchedCatalogs ONLY for MATCHED/LOW_CONFIDENCE and returns [] without querying on UNSUPPORTED_VEHICLE or NO_VEHICLE_DETECTED', async () => {
    const prismaMock = {
      vehicleCatalog: {
        findMany: vi.fn(),
      },
    };

    const service = new VehicleVisionService(
      httpServiceMock as unknown as HttpService,
      createConfigMock({ VISION_SERVICE_URL: 'http://vision-service:8001' }),
      prismaMock as unknown as PrismaService,
    );

    prismaMock.vehicleCatalog.findMany.mockResolvedValueOnce([
      {
        id: 'cat-avanza-13',
        brand: 'Toyota',
        model: 'Avanza',
        variant: '1.3 E MT',
        engineCapacityCc: 1329,
        fuelType: FuelType.PETROL,
        transmission: 'MT',
        visionClassName: 'Toyota - Avanza G',
        isActive: true,
      },
    ]);

    httpServiceMock.post.mockReturnValueOnce(
      of({
        data: {
          recognized: true,
          status: 'MATCHED',
          reason: null,
          modelVersion: '4.2.0-convnext_tiny-onnx-6cls-tta',
          inferenceMs: 210,
          detection: { confidence: 0.9, bbox: [0, 0, 100, 100] },
          prediction: {
            label: 'Toyota - Avanza G',
            brand: 'Toyota',
            model: 'Avanza G',
            suggestedEngineCapacityCc: 1500,
            confidence: 0.96,
          },
          topCandidates: [
            {
              label: 'Toyota - Avanza G',
              brand: 'Toyota',
              model: 'Avanza G',
              suggestedEngineCapacityCc: 1500,
              confidence: 0.96,
            },
          ],
        },
      }),
    );

    const matchedRes = await service.identifyVehicle(validFile);
    expect(matchedRes.matchedCatalogs).toHaveLength(1);
    expect(matchedRes.matchedCatalogs?.[0]?.variant).toBe('1.3 E MT');
    expect(prismaMock.vehicleCatalog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { isActive: true, visionClassName: { in: ['Toyota - Avanza G'] } },
      }),
    );

    // LOW_CONFIDENCE with candidate
    prismaMock.vehicleCatalog.findMany.mockResolvedValueOnce([
      {
        id: 'cat-brio-satya',
        brand: 'Honda',
        model: 'Brio',
        variant: 'Satya 1.2 E CVT',
        engineCapacityCc: 1199,
        fuelType: FuelType.PETROL,
        transmission: 'CVT',
        visionClassName: 'Honda - Brio',
        isActive: true,
      },
    ]);
    httpServiceMock.post.mockReturnValueOnce(
      of({
        data: {
          recognized: false,
          status: 'LOW_CONFIDENCE',
          reason: null,
          modelVersion: '4.2.0',
          inferenceMs: 180,
          detection: { confidence: 0.8, bbox: [0, 0, 100, 100] },
          prediction: null,
          topCandidates: [
            {
              label: 'Honda - Brio',
              brand: 'Honda',
              model: 'Brio',
              suggestedEngineCapacityCc: 1200,
              confidence: 0.62,
            },
          ],
        },
      }),
    );

    const lowConfRes = await service.identifyVehicle(validFile);
    expect(lowConfRes.matchedCatalogs).toHaveLength(1);
    expect(lowConfRes.matchedCatalogs?.[0]?.brand).toBe('Honda');

    // UNSUPPORTED_VEHICLE and NO_VEHICLE_DETECTED must NOT query catalog
    prismaMock.vehicleCatalog.findMany.mockClear();
    httpServiceMock.post.mockReturnValueOnce(
      of({
        data: {
          recognized: false,
          status: 'UNSUPPORTED_VEHICLE',
          reason: null,
          modelVersion: '4.2.0',
          inferenceMs: 140,
          detection: { confidence: 0.8, bbox: [0, 0, 100, 100] },
          prediction: null,
          topCandidates: [
            {
              label: 'Other - Non Target',
              brand: 'Other',
              model: 'Non Target',
              suggestedEngineCapacityCc: null,
              confidence: 0.91,
            },
          ],
        },
      }),
    );
    const unsupportedRes = await service.identifyVehicle(validFile);
    expect(unsupportedRes.matchedCatalogs).toEqual([]);
    expect(prismaMock.vehicleCatalog.findMany).not.toHaveBeenCalled();

    httpServiceMock.post.mockReturnValueOnce(
      of({
        data: {
          recognized: false,
          status: 'NO_VEHICLE_DETECTED',
          reason: 'not_a_car',
          modelVersion: '4.2.0',
          inferenceMs: 100,
          detection: null,
          prediction: null,
          topCandidates: [],
        },
      }),
    );
    const noCarRes = await service.identifyVehicle(validFile);
    expect(noCarRes.matchedCatalogs).toEqual([]);
    expect(prismaMock.vehicleCatalog.findMany).not.toHaveBeenCalled();
  });
});
