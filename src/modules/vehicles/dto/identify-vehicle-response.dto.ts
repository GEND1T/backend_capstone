import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { VehicleCatalogSummaryDto } from '../../vehicle-catalog/entities/vehicle-catalog.entity.js';

export const VEHICLE_VISION_ALLOWED_MIMES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export const VEHICLE_VISION_MAX_BYTES = 5 * 1024 * 1024;

export enum VehicleIdentificationStatus {
  MATCHED = 'MATCHED',
  UNSUPPORTED_VEHICLE = 'UNSUPPORTED_VEHICLE',
  LOW_CONFIDENCE = 'LOW_CONFIDENCE',
  NO_VEHICLE_DETECTED = 'NO_VEHICLE_DETECTED',
}

export class VehicleDetectionDto {
  @ApiProperty({ example: 0.78 })
  confidence: number;

  @ApiProperty({ type: [Number], example: [42, 68, 590, 412] })
  bbox: number[];
}

export class VehiclePredictionCandidateDto {
  @ApiProperty({ example: 'Toyota - Avanza G' })
  label: string;

  @ApiProperty({ example: 'Toyota' })
  brand: string;

  @ApiProperty({ example: 'Avanza G' })
  model: string;

  @ApiPropertyOptional({ type: Number, nullable: true, example: 1500 })
  suggestedEngineCapacityCc: number | null;

  @ApiProperty({ example: 0.9861 })
  confidence: number;
}

export class IdentifyVehicleResponseDto {
  @ApiProperty({ example: true })
  recognized: boolean;

  @ApiProperty({
    enum: VehicleIdentificationStatus,
    example: VehicleIdentificationStatus.MATCHED,
  })
  status: VehicleIdentificationStatus;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: null,
    description: 'Diisi saat NO_VEHICLE_DETECTED: not_a_car, too_small_or_low_conf, non_car_dominant',
  })
  reason: string | null;

  @ApiProperty({ example: '3.0.0-convnext_tiny-onnx-6cls-tta' })
  modelVersion: string;

  @ApiProperty({ example: 362.4 })
  inferenceMs: number;

  @ApiPropertyOptional({ type: () => VehicleDetectionDto, nullable: true })
  detection: VehicleDetectionDto | null;

  @ApiPropertyOptional({ type: () => VehiclePredictionCandidateDto, nullable: true })
  prediction: VehiclePredictionCandidateDto | null;

  @ApiProperty({ type: [VehiclePredictionCandidateDto] })
  topCandidates: VehiclePredictionCandidateDto[];

  @ApiPropertyOptional({
    type: () => [VehicleCatalogSummaryDto],
    description: 'Daftar varian katalog aktif yang cocok dengan hasil prediksi AI (hanya untuk status MATCHED / LOW_CONFIDENCE)',
  })
  matchedCatalogs?: VehicleCatalogSummaryDto[];

  @ApiPropertyOptional({ type: Number, nullable: true, example: null })
  unsupportedConfidence?: number | null;
}
