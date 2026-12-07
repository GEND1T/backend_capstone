import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MlAnalyzerService } from './ml-analyzer.service.js';

describe('MlAnalyzerService', () => {
  const vehicleId = '22222222-2222-4222-8222-222222222222';
  const httpServiceMock = {
    post: vi.fn(),
  };

  const createConfigMock = (url: string) =>
    ({
      get: vi.fn((key: string, fallback: string) => (key === 'ML_SERVICE_URL' ? url : fallback)),
    }) as unknown as ConfigService;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should parse predictions when FastAPI ML service responds normally', async () => {
    httpServiceMock.post.mockReturnValue(
      of({
        data: {
          predictions: [
            { is_anomaly: false, anomaly_score: 0.12 },
            { isAnomaly: true, anomalyScore: -0.68 },
          ],
        },
      }),
    );

    const service = new MlAnalyzerService(
      httpServiceMock as unknown as HttpService,
      createConfigMock('http://localhost:8000/api/v1/predict'),
    );

    const results = await service.analyzeBatch([
      { vehicleId, engineRpm: 1500 },
      { vehicleId, engineRpm: 6200, coolantTempC: 109 },
    ]);

    expect(httpServiceMock.post).toHaveBeenCalledWith(
      'http://localhost:8000/api/v1/predict',
      expect.objectContaining({ records: expect.any(Array) }),
      { timeout: 3000 },
    );
    expect(results).toEqual([
      { isAnomaly: false, anomalyScore: 0.12, available: true },
      { isAnomaly: true, anomalyScore: -0.68, available: true },
    ]);
  });

  it('should gracefully fall back without throwing when ML service is unreachable or times out', async () => {
    httpServiceMock.post.mockReturnValue(
      throwError(() => new Error('connect ECONNREFUSED 127.0.0.1:8000')),
    );

    const service = new MlAnalyzerService(
      httpServiceMock as unknown as HttpService,
      createConfigMock('http://localhost:8000/api/v1/predict'),
    );

    const results = await service.analyzeBatch([{ vehicleId, engineRpm: 2000 }]);

    expect(results).toEqual([{ isAnomaly: false, anomalyScore: null, available: false }]);
  });

  it('should return unavailable fallback immediately when ML_SERVICE_URL is empty', async () => {
    const service = new MlAnalyzerService(
      httpServiceMock as unknown as HttpService,
      createConfigMock(''),
    );

    const results = await service.analyzeBatch([{ vehicleId, engineRpm: 2000 }]);

    expect(httpServiceMock.post).not.toHaveBeenCalled();
    expect(results).toEqual([{ isAnomaly: false, anomalyScore: null, available: false }]);
  });
});
