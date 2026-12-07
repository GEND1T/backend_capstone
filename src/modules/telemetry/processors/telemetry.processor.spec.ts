import { AlertSeverity, AlertSource } from '@prisma/client';
import { Job } from 'bullmq';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../../core/prisma/prisma.service.js';
import { DiagnosticsService } from '../../diagnostics/diagnostics.service.js';
import { AnomalyAlertEntity } from '../../diagnostics/entities/anomaly-alert.entity.js';
import { TelemetryGateway } from '../gateways/telemetry.gateway.js';
import { TELEMETRY_JOBS } from '../telemetry.constants.js';
import { TelemetryProcessor } from './telemetry.processor.js';

describe('TelemetryProcessor', () => {
  let processor: TelemetryProcessor;

  const prismaMock = {
    vehicle: {
      findMany: vi.fn(),
      update: vi.fn(),
    },
    tripSession: {
      findMany: vi.fn(),
    },
    telemetryLog: {
      createMany: vi.fn(),
    },
  };

  const diagnosticsServiceMock = {
    evaluateTelemetryBatch: vi.fn(),
  };

  const telemetryGatewayMock = {
    emitAnomalyAlert: vi.fn(),
  };

  const vehicleId = '550e8400-e29b-41d4-a716-446655440000';
  const tripId = '7b5c1a40-2d1a-4c32-9e77-1234567890ab';

  beforeEach(() => {
    vi.clearAllMocks();
    processor = new TelemetryProcessor(
      prismaMock as unknown as PrismaService,
      diagnosticsServiceMock as unknown as DiagnosticsService,
      telemetryGatewayMock as unknown as TelemetryGateway,
    );
  });

  it('should evaluate telemetry via DiagnosticsService, persist anomaly fields, update lastSeenAt, and emit alerts', async () => {
    const recordedAt = '2026-12-04T03:10:00.000Z';
    const createdAlert = new AnomalyAlertEntity({
      id: 'alert-1',
      vehicleId,
      tripId,
      source: AlertSource.RULE_ENGINE,
      severity: AlertSeverity.CRITICAL,
      title: 'Indikasi Overheating Mesin Kritis',
      description: 'Coolant 110°C',
      metricsSnapshot: { coolantTempC: 110 },
      isAcknowledged: false,
      createdAt: new Date(recordedAt),
    });

    prismaMock.vehicle.findMany.mockResolvedValue([{ id: vehicleId }]);
    prismaMock.tripSession.findMany.mockResolvedValue([{ id: tripId, vehicleId }]);
    diagnosticsServiceMock.evaluateTelemetryBatch.mockResolvedValue({
      evaluations: [{ isAnomaly: true, anomalyScore: -0.72 }],
      createdAlerts: [createdAlert],
    });
    prismaMock.telemetryLog.createMany.mockResolvedValue({ count: 1 });
    prismaMock.vehicle.update.mockResolvedValue({ id: vehicleId });

    const job = {
      id: 'job-1',
      name: TELEMETRY_JOBS.INGEST_SINGLE,
      data: {
        vehicleId,
        tripId,
        recordedAt,
        engineRpm: 2100,
        vehicleSpeedKmh: 55,
        coolantTempC: 110,
      },
    } as unknown as Job;

    const result = await processor.process(job);

    expect(result).toEqual({ inserted: 1 });
    expect(diagnosticsServiceMock.evaluateTelemetryBatch).toHaveBeenCalledWith(vehicleId, tripId, [
      expect.objectContaining({ vehicleId, coolantTempC: 110 }),
    ]);
    expect(prismaMock.telemetryLog.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          vehicleId,
          tripId,
          engineRpm: 2100,
          vehicleSpeedKmh: 55,
          coolantTempC: 110,
          isAnomaly: true,
          anomalyScore: -0.72,
          recordedAt: new Date(recordedAt),
        }),
      ],
    });
    expect(prismaMock.vehicle.update).toHaveBeenCalledWith({
      where: { id: vehicleId },
      data: { lastSeenAt: new Date(recordedAt) },
    });
    expect(telemetryGatewayMock.emitAnomalyAlert).toHaveBeenCalledWith(
      vehicleId,
      expect.objectContaining({
        id: 'alert-1',
        severity: AlertSeverity.CRITICAL,
      }),
    );
  });

  it('should skip unknown vehicles without crashing worker', async () => {
    prismaMock.vehicle.findMany.mockResolvedValue([]);

    const job = {
      id: 'job-2',
      name: TELEMETRY_JOBS.INGEST_BATCH,
      data: {
        logs: [{ vehicleId, engineRpm: 1500 }],
      },
    } as unknown as Job;

    const result = await processor.process(job);

    expect(result).toEqual({ inserted: 0 });
    expect(diagnosticsServiceMock.evaluateTelemetryBatch).not.toHaveBeenCalled();
    expect(prismaMock.telemetryLog.createMany).not.toHaveBeenCalled();
    expect(telemetryGatewayMock.emitAnomalyAlert).not.toHaveBeenCalled();
  });
});
