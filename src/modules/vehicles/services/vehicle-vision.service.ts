import { HttpService } from '@nestjs/axios';
import {
  BadRequestException,
  Injectable,
  Logger,
  Optional,
  PayloadTooLargeException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';
import { PrismaService } from '../../../core/prisma/prisma.service.js';
import { VehicleCatalogSummaryDto } from '../../vehicle-catalog/entities/vehicle-catalog.entity.js';
import {
  IdentifyVehicleResponseDto,
  VEHICLE_VISION_ALLOWED_MIMES,
  VEHICLE_VISION_MAX_BYTES,
  VehicleIdentificationStatus,
  VehiclePredictionCandidateDto,
} from '../dto/identify-vehicle-response.dto.js';

export interface UploadedVehicleImage {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

const VISION_TIMEOUT_MS = 10000;
const OTHER_CLASS_LABEL = 'Other - Non Target';
const ALLOWED_MIME_SET = new Set<string>(VEHICLE_VISION_ALLOWED_MIMES);

/**
 * HTTP connector to standalone FastAPI vision-service v3 endpoint (port 8001)
 * with 10s timeout, MIME/size checks, and friendly 503 fallback.
 */
@Injectable()
export class VehicleVisionService {
  private readonly logger = new Logger(VehicleVisionService.name);

  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
    @Optional() private readonly prisma?: PrismaService,
  ) {}

  resolveVisionUrl(): string {
    const baseUrl = this.configService.get<string>('VISION_SERVICE_URL', '').trim();
    if (!baseUrl) {
      return '';
    }

    const normalized = baseUrl.replace(/\/+$/, '');
    if (normalized.endsWith('/api/v1/vision/identify-vehicle')) {
      return normalized;
    }

    try {
      const parsed = new URL(normalized);
      return `${parsed.origin}/api/v1/vision/identify-vehicle`;
    } catch {
      return '';
    }
  }

  validateImageFile(file?: UploadedVehicleImage | null): asserts file is UploadedVehicleImage {
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new BadRequestException('File foto kendaraan wajib diunggah dan tidak boleh kosong');
    }

    const mime = file.mimetype?.toLowerCase().trim() ?? '';
    if (!ALLOWED_MIME_SET.has(mime)) {
      throw new BadRequestException('Format foto harus berupa JPEG, PNG, atau WEBP');
    }

    if (file.buffer.length > VEHICLE_VISION_MAX_BYTES || file.size > VEHICLE_VISION_MAX_BYTES) {
      throw new PayloadTooLargeException('Ukuran foto kendaraan maksimal 5 MB');
    }
  }

  async identifyVehicle(file?: UploadedVehicleImage | null): Promise<IdentifyVehicleResponseDto> {
    this.validateImageFile(file);

    const visionUrl = this.resolveVisionUrl();
    if (!visionUrl) {
      throw new ServiceUnavailableException(
        'Layanan identifikasi foto kendaraan belum dikonfigurasi. Silakan isi data kendaraan secara manual.',
      );
    }

    const formData = new FormData();
    const filename = file.originalname?.trim() || 'vehicle.jpg';
    const blob = new Blob([new Uint8Array(file.buffer)], { type: file.mimetype });
    formData.append('image', blob, filename);

    try {
      const response = await firstValueFrom(
        this.httpService.post<unknown>(visionUrl, formData, {
          timeout: VISION_TIMEOUT_MS,
        }),
      );
      const normalized = this.normalizeResponse(response.data);
      normalized.matchedCatalogs = await this.findMatchedCatalogs(normalized);
      return normalized;
    } catch (error) {
      this.handleMlServiceError(error, visionUrl);
    }
  }

  private normalizeResponse(raw: unknown): IdentifyVehicleResponseDto {
    if (!raw || typeof raw !== 'object') {
      throw new ServiceUnavailableException(
        'Respons layanan identifikasi foto tidak valid. Silakan isi data kendaraan secara manual.',
      );
    }

    const data = raw as Record<string, unknown>;
    const status = this.parseStatus(data.status);
    const topCandidates = this.sanitizeCandidates(data.topCandidates);
    const prediction =
      status === VehicleIdentificationStatus.MATCHED && data.prediction
        ? this.sanitizeCandidate(data.prediction)
        : null;

    return {
      recognized: status === VehicleIdentificationStatus.MATCHED && Boolean(data.recognized),
      status,
      reason: typeof data.reason === 'string' ? data.reason : null,
      modelVersion:
        typeof data.modelVersion === 'string' && data.modelVersion.trim().length > 0
          ? data.modelVersion
          : '3.0.0-convnext_tiny-onnx-6cls-tta',
      inferenceMs: typeof data.inferenceMs === 'number' ? data.inferenceMs : 0,
      detection: this.sanitizeDetection(data.detection),
      prediction,
      topCandidates:
        status === VehicleIdentificationStatus.UNSUPPORTED_VEHICLE ||
        status === VehicleIdentificationStatus.NO_VEHICLE_DETECTED
          ? []
          : topCandidates,
      ...(typeof data.unsupportedConfidence === 'number'
        ? { unsupportedConfidence: data.unsupportedConfidence }
        : {}),
    };
  }

  private parseStatus(value: unknown): VehicleIdentificationStatus {
    const raw = typeof value === 'string' ? value.trim() : '';
    if (Object.values(VehicleIdentificationStatus).includes(raw as VehicleIdentificationStatus)) {
      return raw as VehicleIdentificationStatus;
    }
    throw new ServiceUnavailableException(
      'Status identifikasi foto tidak dikenal. Silakan isi data kendaraan secara manual.',
    );
  }

  private async findMatchedCatalogs(
    response: IdentifyVehicleResponseDto,
  ): Promise<VehicleCatalogSummaryDto[]> {
    if (
      response.status !== VehicleIdentificationStatus.MATCHED &&
      response.status !== VehicleIdentificationStatus.LOW_CONFIDENCE
    ) {
      return [];
    }

    if (!this.prisma) {
      return [];
    }

    const labels = Array.from(
      new Set(
        [
          response.prediction?.label,
          ...response.topCandidates.map((candidate) => candidate.label),
        ].filter(
          (label): label is string =>
            typeof label === 'string' &&
            label.trim().length > 0 &&
            label !== OTHER_CLASS_LABEL,
        ),
      ),
    );

    if (labels.length === 0) {
      return [];
    }

    const catalogs = await this.prisma.vehicleCatalog.findMany({
      where: {
        isActive: true,
        visionClassName: { in: labels },
      },
      orderBy: [{ engineCapacityCc: 'asc' }, { variant: 'asc' }],
    });

    return catalogs.map((catalog) => new VehicleCatalogSummaryDto(catalog));
  }

  private sanitizeDetection(raw: unknown) {
    if (!raw || typeof raw !== 'object') {
      return null;
    }
    const obj = raw as Record<string, unknown>;
    if (typeof obj.confidence !== 'number' || !Array.isArray(obj.bbox)) {
      return null;
    }
    return {
      confidence: obj.confidence,
      bbox: obj.bbox.map((n) => Number(n)),
    };
  }

  private sanitizeCandidates(raw: unknown): VehiclePredictionCandidateDto[] {
    if (!Array.isArray(raw)) {
      return [];
    }
    return raw
      .map((item) => this.sanitizeCandidate(item))
      .filter((item): item is VehiclePredictionCandidateDto => item !== null)
      .filter((item) => item.label !== OTHER_CLASS_LABEL);
  }

  private sanitizeCandidate(raw: unknown): VehiclePredictionCandidateDto | null {
    if (!raw || typeof raw !== 'object') {
      return null;
    }
    const obj = raw as Record<string, unknown>;
    const label = typeof obj.label === 'string' ? obj.label : '';
    const brand = typeof obj.brand === 'string' ? obj.brand : '';
    const model = typeof obj.model === 'string' ? obj.model : '';
    if (!label || !brand || !model || label === OTHER_CLASS_LABEL) {
      return null;
    }
    return {
      label,
      brand,
      model,
      suggestedEngineCapacityCc:
        typeof obj.suggestedEngineCapacityCc === 'number' ? obj.suggestedEngineCapacityCc : null,
      confidence: typeof obj.confidence === 'number' ? obj.confidence : 0,
    };
  }

  private handleMlServiceError(error: unknown, visionUrl: string): never {
    const errObj = error as {
      message?: string;
      response?: { status?: number; data?: { detail?: unknown; message?: unknown } };
    };
    const httpStatus = errObj?.response?.status;
    const detail = errObj?.response?.data?.detail ?? errObj?.response?.data?.message;
    const detailText = typeof detail === 'string' && detail.trim().length > 0 ? detail.trim() : null;

    if (httpStatus === 400) {
      throw new BadRequestException(detailText ?? 'Foto kendaraan tidak valid atau rusak');
    }
    if (httpStatus === 413) {
      throw new PayloadTooLargeException('Ukuran foto kendaraan maksimal 5 MB');
    }

    const reason = errObj?.message ?? String(error);
    this.logger.warn(`Vehicle vision service unavailable (${visionUrl}): ${reason}`);
    throw new ServiceUnavailableException(
      'Layanan identifikasi foto kendaraan sedang tidak tersedia. Silakan isi data kendaraan secara manual.',
    );
  }
}
