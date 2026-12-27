import { HttpService } from '@nestjs/axios';
import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FuelType } from '@prisma/client';
import { of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../../core/prisma/prisma.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { VinDecoderService } from './vin-decoder.service.js';

describe('VinDecoderService (Hybrid 3-Layer VIN Decoder)', () => {
  let service: VinDecoderService;

  const prismaMock = {
    vinPrefixRule: {
      findMany: vi.fn(),
    },
    vehicleCatalog: {
      findMany: vi.fn(),
    },
  };

  const httpServiceMock = {
    get: vi.fn(),
  };

  const redisServiceMock = {
    getVinDecodeCache: vi.fn(),
    setVinDecodeCache: vi.fn(),
  };

  const configMock = {
    get: vi.fn((key: string) => (key === 'VIN_CACHE_TTL_SECONDS' ? '86400' : undefined)),
  };

  const avanzaCatalog = {
    id: 'cat-avanza-15-mt',
    brand: 'Toyota',
    model: 'Avanza',
    variant: '1.5 G MT',
    engineCapacityCc: 1496,
    fuelType: FuelType.PETROL,
    transmission: 'MT',
    visionClassName: 'Toyota - Avanza G',
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const avanzaCvtCatalog = {
    ...avanzaCatalog,
    id: 'cat-avanza-15-cvt',
    variant: '1.5 G CVT',
    transmission: 'CVT',
  };

  const granMaxCatalog = {
    id: 'cat-granmax-15',
    brand: 'Daihatsu',
    model: 'Gran Max',
    variant: '1.5 VVT-i Minibus MT',
    engineCapacityCc: 1495,
    fuelType: FuelType.PETROL,
    transmission: 'MT',
    visionClassName: 'Daihatsu - Gran Max',
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.vinPrefixRule.findMany.mockResolvedValue([]);
    prismaMock.vehicleCatalog.findMany.mockResolvedValue([]);
    redisServiceMock.getVinDecodeCache.mockResolvedValue(null);
    redisServiceMock.setVinDecodeCache.mockResolvedValue(undefined);

    service = new VinDecoderService(
      prismaMock as unknown as PrismaService,
      httpServiceMock as unknown as HttpService,
      configMock as unknown as ConfigService,
      redisServiceMock as unknown as RedisService,
    );
  });

  it('validates ISO 3779 length/alphabet (rejects I/O/Q) and normalizes spaces/hyphens without enforcing US check-digit', async () => {
    await expect(service.decode('SHORTVIN')).rejects.toThrow(BadRequestException);
    await expect(service.decode('MHKA4DA2J0000000I')).rejects.toThrow(BadRequestException);
    await expect(service.decode('MHKA4DA2J0000000O')).rejects.toThrow(BadRequestException);
    await expect(service.decode('MHKA4DA2J0000000Q')).rejects.toThrow(BadRequestException);

    // Valid Indonesian CKD VIN with hyphens/lowercase and arbitrary char 9 passes
    prismaMock.vinPrefixRule.findMany.mockResolvedValue([
      {
        id: 'rule-1',
        wmi: 'MHK',
        vinPrefix: 'MHKA4DA2J',
        catalogId: avanzaCatalog.id,
        isActive: true,
        catalog: avanzaCatalog,
      },
    ]);

    const res = await service.decode('mhk-a4da2j n000-0001');
    expect(res.vin).toBe('MHKA4DA2JN0000001');
    expect(res.wmi).toBe('MHK');
    expect(res.decodedYear).toBe(2022); // digit 10 = 'N'
    expect(res.matchType).toBe('EXACT_CATALOG');
    expect(res.source).toBe('LOCAL_RULE');
  });

  it('uses Layer 1 longest-prefix matching on shared ADM WMI MHK (Toyota Avanza vs Daihatsu Gran Max)', async () => {
    prismaMock.vinPrefixRule.findMany.mockResolvedValue([
      {
        id: 'rule-short',
        wmi: 'MHK',
        vinPrefix: 'MHKA4DA',
        catalogId: avanzaCvtCatalog.id,
        isActive: true,
        catalog: avanzaCvtCatalog,
      },
      {
        id: 'rule-long',
        wmi: 'MHK',
        vinPrefix: 'MHKA4DA2J',
        catalogId: avanzaCatalog.id,
        isActive: true,
        catalog: avanzaCatalog,
      },
      {
        id: 'rule-granmax',
        wmi: 'MHK',
        vinPrefix: 'MHKP3CA',
        catalogId: granMaxCatalog.id,
        isActive: true,
        catalog: granMaxCatalog,
      },
    ]);

    // Prefix length 9 beats prefix length 7
    const avanzaRes = await service.decode('MHKA4DA2JR0000123');
    expect(avanzaRes.matchedPrefix).toBe('MHKA4DA2J');
    expect(avanzaRes.catalog?.id).toBe(avanzaCatalog.id);
    expect(avanzaRes.brand).toBe('Toyota');
    expect(avanzaRes.decodedYear).toBe(2024); // 'R'
    expect(avanzaRes.needsAdminCatalogMapping).toBe(false);
    expect(httpServiceMock.get).not.toHaveBeenCalled();

    const granMaxRes = await service.decode('MHKP3CA1JP0000456');
    expect(granMaxRes.matchedPrefix).toBe('MHKP3CA');
    expect(granMaxRes.brand).toBe('Daihatsu');
    expect(granMaxRes.model).toBe('Gran Max');
    expect(granMaxRes.decodedYear).toBe(2023); // 'P'
  });

  it('uses Layer 2 Redis cache on hit and queries NHTSA vPIC (3s timeout) on cache miss', async () => {
    const vin = '1HGCM82633A004352';

    // 1. Cache miss -> queries NHTSA and stores to Redis
    httpServiceMock.get.mockReturnValueOnce(
      of({
        data: {
          Results: [
            {
              Make: 'HONDA',
              Model: 'Accord',
              ModelYear: '2003',
              DisplacementCC: '2354.0',
            },
          ],
        },
      }),
    );

    const missRes = await service.decode(vin);
    expect(httpServiceMock.get).toHaveBeenCalledWith(
      `https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/${vin}?format=json`,
      expect.objectContaining({ timeout: 3000 }),
    );
    expect(redisServiceMock.setVinDecodeCache).toHaveBeenCalledWith(
      vin,
      {
        brand: 'Honda',
        model: 'Accord',
        modelYear: 2003,
        engineCapacityCc: 2354,
      },
      86400,
    );
    expect(missRes.matchType).toBe('EXTERNAL_API');
    expect(missRes.source).toBe('NHTSA_VPIC');
    expect(missRes.brand).toBe('Honda');
    expect(missRes.model).toBe('Accord');
    expect(missRes.decodedYear).toBe(2003);
    expect(missRes.engineCapacityCc).toBe(2354);
    expect(missRes.needsAdminCatalogMapping).toBe(true);

    // 2. Cache hit -> skips NHTSA HTTP call
    httpServiceMock.get.mockClear();
    redisServiceMock.getVinDecodeCache.mockResolvedValueOnce({
      brand: 'Honda',
      model: 'Accord',
      modelYear: 2003,
      engineCapacityCc: 2354,
    });

    const hitRes = await service.decode(vin);
    expect(httpServiceMock.get).not.toHaveBeenCalled();
    expect(hitRes.matchType).toBe('EXTERNAL_API');
    expect(hitRes.brand).toBe('Honda');
  });

  it('gracefully falls back to Layer 3 PARTIAL_WMI and UNRESOLVED when NHTSA fails/times out', async () => {
    httpServiceMock.get.mockReturnValue(throwError(() => new Error('ETIMEDOUT')));

    // Known Indonesian WMI ('MF3' Hyundai Indonesia) with digit 10 'T' (2026)
    const partialRes = await service.decode('MF3ZZ99Z9T0000111');
    expect(partialRes.matchType).toBe('PARTIAL_WMI');
    expect(partialRes.source).toBe('LOCAL_WMI');
    expect(partialRes.brand).toBe('Hyundai');
    expect(partialRes.model).toBeNull();
    expect(partialRes.decodedYear).toBe(2026);
    expect(partialRes.needsAdminCatalogMapping).toBe(true);

    // Unknown WMI -> UNRESOLVED
    const unknownRes = await service.decode('ZZZ123456S0000999');
    expect(unknownRes.matchType).toBe('UNRESOLVED');
    expect(unknownRes.source).toBe('NONE');
    expect(unknownRes.brand).toBeNull();
    expect(unknownRes.decodedYear).toBe(2025); // 'S'
    expect(unknownRes.needsAdminCatalogMapping).toBe(true);
  });
});
