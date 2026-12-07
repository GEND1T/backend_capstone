import { AlertSeverity, MaintenanceType } from '@prisma/client';
import { beforeEach, describe, expect, it } from 'vitest';
import { RuleEngineService } from './rule-engine.service.js';

describe('RuleEngineService', () => {
  let service: RuleEngineService;
  const vehicleId = '22222222-2222-4222-8222-222222222222';

  beforeEach(() => {
    service = new RuleEngineService();
  });

  it('should safely evaluate payloads with null or missing sensor PIDs', () => {
    const findings = service.evaluate({ vehicleId });
    expect(findings).toEqual([]);
  });

  it('should detect COOLANT_OVERHEAT_CRITICAL when coolantTempC >= 105', () => {
    const findings = service.evaluate({ vehicleId, coolantTempC: 108.5 });

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      ruleKey: 'COOLANT_OVERHEAT_CRITICAL',
      severity: AlertSeverity.CRITICAL,
      maintenanceType: MaintenanceType.COOLANT_FLUSH,
    });
  });

  it('should detect COOLANT_OVERHEAT_WARNING when coolantTempC is between 98 and 104.9', () => {
    const findings = service.evaluate({ vehicleId, coolantTempC: 101.2 });

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      ruleKey: 'COOLANT_OVERHEAT_WARNING',
      severity: AlertSeverity.HIGH,
      maintenanceType: MaintenanceType.COOLANT_FLUSH,
    });
  });

  it('should distinguish BATTERY_LOW_RUNNING vs BATTERY_LOW_KOEO vs BATTERY_OVERCHARGE', () => {
    const runningLow = service.evaluate({
      vehicleId,
      controlModuleVoltageV: 11.4,
      engineRpm: 1800,
    });
    expect(runningLow[0]).toMatchObject({
      ruleKey: 'BATTERY_LOW_RUNNING',
      severity: AlertSeverity.CRITICAL,
      maintenanceType: MaintenanceType.BATTERY_CHECK,
    });

    const koeoNullRpm = service.evaluate({
      vehicleId,
      controlModuleVoltageV: 11.7,
    });
    expect(koeoNullRpm[0]).toMatchObject({
      ruleKey: 'BATTERY_LOW_KOEO',
      severity: AlertSeverity.MEDIUM,
      maintenanceType: MaintenanceType.BATTERY_CHECK,
    });

    const koeoLowRpm = service.evaluate({
      vehicleId,
      controlModuleVoltageV: 11.9,
      engineRpm: 0,
    });
    expect(koeoLowRpm[0]).toMatchObject({
      ruleKey: 'BATTERY_LOW_KOEO',
      severity: AlertSeverity.MEDIUM,
    });

    const overcharge = service.evaluate({
      vehicleId,
      controlModuleVoltageV: 15.4,
      engineRpm: 2500,
    });
    expect(overcharge[0]).toMatchObject({
      ruleKey: 'BATTERY_OVERCHARGE',
      severity: AlertSeverity.HIGH,
      maintenanceType: MaintenanceType.BATTERY_CHECK,
    });
  });

  it('should detect ENGINE_OVER_RPM, HIGH_LOAD_IDLE, and HIGH_INTAKE_AIR_TEMP', () => {
    const findings = service.evaluate({
      vehicleId,
      engineRpm: 6800,
      engineLoadPct: 85,
      vehicleSpeedKmh: 2,
      intakeAirTempC: 74,
    });

    expect(findings.map((f) => f.ruleKey)).toEqual([
      'ENGINE_OVER_RPM',
      'HIGH_LOAD_IDLE',
      'HIGH_INTAKE_AIR_TEMP',
    ]);
  });
});
