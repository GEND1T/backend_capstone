import { HttpService } from '@nestjs/axios';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { VehicleCatalog } from '@prisma/client';
import { firstValueFrom } from 'rxjs';
import { PrismaService } from '../../../core/prisma/prisma.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { VehicleCatalogSummaryDto } from '../../vehicle-catalog/entities/vehicle-catalog.entity.js';
import { DecodeVinResponseDto } from '../dto/decode-vin.dto.js';
import {
  decodeVinModelYear,
  normalizeAndValidateVin,
  WMI_BRAND_MAP,
} from './vin-decoder.constants.js';

const DEFAULT_VIN_CACHE_TTL_SECONDS = 86400;
const NHTSA_TIMEOUT_MS = 3000;
const NHTSA_BASE_URL = 'https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues';

interface CachedExternalVinPayload {
  brand: string;
  model: string;
  modelYear: number | null;
  engineCapacityCc: number | null;
}

interface NhtsaDecodeRow {
  Make?: unknown;
  Model?: unknown;
  ModelYear?: unknown;
  DisplacementCC?: unknown;
}

interface NhtsaDecodeApiResponse {
  Results?: NhtsaDecodeRow[];
}

/**
 * Hybrid 3-layer VIN decoder optimized for Indonesian CKD & global vehicles:
 * 1) Local longest-prefix rules (`vin_prefix_rules`),
 * 2) External NHTSA vPIC API with Redis cache (3s strict timeout),
 * 3) Partial WMI + ISO 3779 Model Year fallback for self-growing admin curation.
 */
@Injectable()
export class VinDecoderService {
  private readonly logger = new Logger(VinDecoderService.name);
  private readonly vinCacheTtlSeconds: number;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly httpService?: HttpService,
    @Optional() private readonly configService?: ConfigService,
    @Optional() private readonly redisService?: RedisService,
  ) {
    const rawTtl = Number(
      this.configService?.get<string | number>('VIN_CACHE_TTL_SECONDS') ??
        DEFAULT_VIN_CACHE_TTL_SECONDS,
    );
    this.vinCacheTtlSeconds =
      Number.isFinite(rawTtl) && rawTtl > 0 ? Math.floor(rawTtl) : DEFAULT_VIN_CACHE_TTL_SECONDS;
  }

  async decode(rawVin: string): Promise<DecodeVinResponseDto> {
    const vin = normalizeAndValidateVin(rawVin);
    const wmi = vin.slice(0, 3);
    const decodedYear = decodeVinModelYear(vin);

    // Layer 1: Local Prefix Rule Engine (longest-prefix match per WMI)
    const rules = await this.prisma.vinPrefixRule.findMany({
      where: {
        wmi,
        isActive: true,
        catalog: { isActive: true },
      },
      include: { catalog: true },
    });

    const matchingRules = rules
      .filter((rule) => vin.startsWith(rule.vinPrefix.toUpperCase()))
      .sort((a, b) => {
        if (b.vinPrefix.length !== a.vinPrefix.length) {
          return b.vinPrefix.length - a.vinPrefix.length;
        }
        return a.vinPrefix.localeCompare(b.vinPrefix);
      });

    const bestRule = matchingRules[0];
    if (bestRule?.catalog) {
      return new DecodeVinResponseDto({
        vin,
        wmi,
        decodedYear,
        matchType: 'EXACT_CATALOG',
        source: 'LOCAL_RULE',
        needsAdminCatalogMapping: false,
        brand: bestRule.catalog.brand,
        model: bestRule.catalog.model,
        engineCapacityCc: bestRule.catalog.engineCapacityCc,
        matchedPrefix: bestRule.vinPrefix,
        catalog: this.toCatalogSummary(bestRule.catalog),
      });
    }

    // Layer 2: External API (NHTSA vPIC) + Redis Cache
    const external = await this.decodeViaExternalWithCache(vin);
    if (external) {
      const matchedCatalog = await this.findSingleActiveCatalogMatch(external.brand, external.model);
      return new DecodeVinResponseDto({
        vin,
        wmi,
        decodedYear: external.modelYear ?? decodedYear,
        matchType: 'EXTERNAL_API',
        source: 'NHTSA_VPIC',
        needsAdminCatalogMapping: matchedCatalog === null,
        brand: external.brand,
        model: external.model,
        engineCapacityCc: external.engineCapacityCc ?? matchedCatalog?.engineCapacityCc ?? null,
        matchedPrefix: null,
        catalog: matchedCatalog ? this.toCatalogSummary(matchedCatalog) : null,
      });
    }

    // Layer 3: Partial WMI Local/Global Fallback (Self-Growing Queue)
    const partialBrand = WMI_BRAND_MAP[wmi] ?? null;
    if (partialBrand) {
      return new DecodeVinResponseDto({
        vin,
        wmi,
        decodedYear,
        matchType: 'PARTIAL_WMI',
        source: 'LOCAL_WMI',
        needsAdminCatalogMapping: true,
        brand: partialBrand,
        model: null,
        engineCapacityCc: null,
        matchedPrefix: null,
        catalog: null,
      });
    }

    return new DecodeVinResponseDto({
      vin,
      wmi,
      decodedYear,
      matchType: 'UNRESOLVED',
      source: 'NONE',
      needsAdminCatalogMapping: true,
      brand: null,
      model: null,
      engineCapacityCc: null,
      matchedPrefix: null,
      catalog: null,
    });
  }

  private async decodeViaExternalWithCache(
    vin: string,
  ): Promise<CachedExternalVinPayload | null> {
    const cached = await this.redisService?.getVinDecodeCache<CachedExternalVinPayload>(vin);
    if (cached && cached.brand && cached.model) {
      return cached;
    }

    const fetched = await this.fetchFromNhtsa(vin);
    if (fetched) {
      await this.redisService?.setVinDecodeCache(vin, fetched, this.vinCacheTtlSeconds);
    }
    return fetched;
  }

  private async fetchFromNhtsa(vin: string): Promise<CachedExternalVinPayload | null> {
    const url = `${NHTSA_BASE_URL}/${encodeURIComponent(vin)}?format=json`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), NHTSA_TIMEOUT_MS);

    try {
      let rawData: NhtsaDecodeApiResponse | undefined;
      if (this.httpService) {
        const response = await firstValueFrom(
          this.httpService.get<NhtsaDecodeApiResponse>(url, {
            timeout: NHTSA_TIMEOUT_MS,
            signal: controller.signal,
          }),
        );
        rawData = response.data;
      } else {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) {
          return null;
        }
        rawData = (await response.json()) as NhtsaDecodeApiResponse;
      }

      const row = rawData?.Results?.[0];
      if (!row) {
        return null;
      }

      const rawBrand = this.cleanApiField(row.Make);
      const rawModel = this.cleanApiField(row.Model);
      if (!rawBrand || !rawModel) {
        return null;
      }

      return {
        brand: this.normalizeBrandName(rawBrand),
        model: rawModel,
        modelYear: this.parseModelYear(row.ModelYear),
        engineCapacityCc: this.parseDisplacementCc(row.DisplacementCC),
      };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(`NHTSA VIN lookup skipped for ${vin}: ${reason}`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private async findSingleActiveCatalogMatch(
    brand: string,
    model: string,
  ): Promise<VehicleCatalog | null> {
    const candidates = await this.prisma.vehicleCatalog.findMany({
      where: {
        isActive: true,
        brand: { equals: brand, mode: 'insensitive' },
        model: { equals: model, mode: 'insensitive' },
      },
      take: 2,
    });
    return candidates.length === 1 ? (candidates[0] ?? null) : null;
  }

  private cleanApiField(value: unknown): string | null {
    if (typeof value !== 'string') {
      return null;
    }
    const trimmed = value.trim();
    if (
      !trimmed ||
      trimmed.toLowerCase() === 'not applicable' ||
      trimmed.toLowerCase() === 'null'
    ) {
      return null;
    }
    return trimmed;
  }

  private normalizeBrandName(rawBrand: string): string {
    if (rawBrand === rawBrand.toUpperCase() && rawBrand.length > 3) {
      return rawBrand
        .toLowerCase()
        .replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
    }
    return rawBrand;
  }

  private parseModelYear(value: unknown): number | null {
    const parsed = Number(value);
    if (Number.isInteger(parsed) && parsed >= 1980 && parsed <= 2030) {
      return parsed;
    }
    return null;
  }

  private parseDisplacementCc(value: unknown): number | null {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed >= 100 && parsed <= 15000) {
      return Math.round(parsed);
    }
    return null;
  }

  private toCatalogSummary(catalog: VehicleCatalog): VehicleCatalogSummaryDto {
    return new VehicleCatalogSummaryDto({
      id: catalog.id,
      brand: catalog.brand,
      model: catalog.model,
      variant: catalog.variant,
      engineCapacityCc: catalog.engineCapacityCc,
      fuelType: catalog.fuelType,
      transmission: catalog.transmission,
      visionClassName: catalog.visionClassName,
      isActive: catalog.isActive,
    });
  }
}
