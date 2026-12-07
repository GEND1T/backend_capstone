import { HttpService } from '@nestjs/axios';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';
import { ObdPayloadDto } from '../../telemetry/dto/obd-payload.dto.js';

export interface MlPredictionResult {
  isAnomaly: boolean;
  anomalyScore: number | null;
  available: boolean;
}

interface RawMlRecord {
  isAnomaly?: boolean;
  is_anomaly?: boolean;
  anomalyScore?: number | null;
  anomaly_score?: number | null;
}

const ML_TIMEOUT_MS = 3000;

/**
 * HTTP connector to the Python FastAPI Isolation Forest anomaly detection service
 * with strict 3s timeout and graceful fallback when unavailable.
 */
@Injectable()
export class MlAnalyzerService {
  private readonly logger = new Logger(MlAnalyzerService.name);
  private readonly mlServiceUrl: string;

  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
  ) {
    this.mlServiceUrl = this.configService.get<string>('ML_SERVICE_URL', '').trim();
  }

  async analyzeSingle(item: ObdPayloadDto): Promise<MlPredictionResult> {
    const [result] = await this.analyzeBatch([item]);
    return result;
  }

  async analyzeBatch(items: ObdPayloadDto[]): Promise<MlPredictionResult[]> {
    if (items.length === 0) {
      return [];
    }

    if (!this.mlServiceUrl) {
      return this.buildFallback(items.length);
    }

    const features = items.map((item) => ({
      engineLoadPct: item.engineLoadPct ?? null,
      coolantTempC: item.coolantTempC ?? null,
      engineRpm: item.engineRpm ?? null,
      vehicleSpeedKmh: item.vehicleSpeedKmh ?? null,
      intakeAirTempC: item.intakeAirTempC ?? null,
      massAirFlowGps: item.massAirFlowGps ?? null,
      controlModuleVoltageV: item.controlModuleVoltageV ?? null,
      ambientAirTempC: item.ambientAirTempC ?? null,
      throttlePositionPct: item.throttlePositionPct ?? null,
    }));

    try {
      const response = await firstValueFrom(
        this.httpService.post<unknown>(
          this.mlServiceUrl,
          { records: features },
          { timeout: ML_TIMEOUT_MS },
        ),
      );

      return this.normalizeResponse(response.data, items.length);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(`ML service unavailable (${this.mlServiceUrl}): ${reason}`);
      return this.buildFallback(items.length);
    }
  }

  private normalizeResponse(data: unknown, expectedCount: number): MlPredictionResult[] {
    let rawList: RawMlRecord[] | null = null;

    if (Array.isArray(data)) {
      rawList = data as RawMlRecord[];
    } else if (data && typeof data === 'object') {
      const obj = data as Record<string, unknown>;
      if (Array.isArray(obj.predictions)) {
        rawList = obj.predictions as RawMlRecord[];
      } else if (Array.isArray(obj.results)) {
        rawList = obj.results as RawMlRecord[];
      } else if (expectedCount === 1 && ('isAnomaly' in obj || 'is_anomaly' in obj)) {
        rawList = [obj as RawMlRecord];
      }
    }

    if (!rawList) {
      this.logger.warn('ML service returned unexpected payload shape; falling back to default');
      return this.buildFallback(expectedCount);
    }

    return Array.from({ length: expectedCount }, (_, index) => {
      const entry = rawList[index];
      if (!entry || typeof entry !== 'object') {
        return { isAnomaly: false, anomalyScore: null, available: false };
      }

      const rawAnomaly = entry.isAnomaly ?? entry.is_anomaly;
      const rawScore = entry.anomalyScore ?? entry.anomaly_score;

      return {
        isAnomaly: Boolean(rawAnomaly),
        anomalyScore: typeof rawScore === 'number' && Number.isFinite(rawScore) ? rawScore : null,
        available: true,
      };
    });
  }

  private buildFallback(count: number): MlPredictionResult[] {
    return Array.from({ length: count }, () => ({
      isAnomaly: false,
      anomalyScore: null,
      available: false,
    }));
  }
}
