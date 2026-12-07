import { Injectable } from '@nestjs/common';
import { AlertSeverity, MaintenanceType } from '@prisma/client';
import { ObdPayloadDto } from '../../telemetry/dto/obd-payload.dto.js';

export interface RuleFinding {
  ruleKey: string;
  severity: AlertSeverity;
  title: string;
  description: string;
  maintenanceType: MaintenanceType;
}

/**
 * Deterministic rule engine evaluating OBD-II sensor parameters with null-safe PID guards.
 */
@Injectable()
export class RuleEngineService {
  evaluate(item: ObdPayloadDto): RuleFinding[] {
    const findings: RuleFinding[] = [];

    if (item.coolantTempC != null && item.coolantTempC >= 105) {
      findings.push({
        ruleKey: 'COOLANT_OVERHEAT_CRITICAL',
        severity: AlertSeverity.CRITICAL,
        title: 'Indikasi Overheating Mesin Kritis',
        description: `Suhu coolant mencapai ${item.coolantTempC}°C (batas kritis >= 105°C). Segera hentikan kendaraan dan periksa sistem pendingin.`,
        maintenanceType: MaintenanceType.COOLANT_FLUSH,
      });
    } else if (
      item.coolantTempC != null &&
      item.coolantTempC >= 98 &&
      item.coolantTempC < 105
    ) {
      findings.push({
        ruleKey: 'COOLANT_OVERHEAT_WARNING',
        severity: AlertSeverity.HIGH,
        title: 'Peringatan Suhu Coolant Tinggi',
        description: `Suhu coolant mencapai ${item.coolantTempC}°C (rentang peringatan 98–104°C). Periksa cairan radiator dan kipas pendingin.`,
        maintenanceType: MaintenanceType.COOLANT_FLUSH,
      });
    }

    if (
      item.controlModuleVoltageV != null &&
      item.controlModuleVoltageV < 11.8 &&
      item.engineRpm != null &&
      item.engineRpm > 400
    ) {
      findings.push({
        ruleKey: 'BATTERY_LOW_RUNNING',
        severity: AlertSeverity.CRITICAL,
        title: 'Indikasi Gangguan Pengisian Alternator / Aki Lemah',
        description: `Voltase sistem turun ke ${item.controlModuleVoltageV}V saat mesin beroperasi pada ${item.engineRpm} RPM.`,
        maintenanceType: MaintenanceType.BATTERY_CHECK,
      });
    } else if (
      item.controlModuleVoltageV != null &&
      item.controlModuleVoltageV < 12.0 &&
      (item.engineRpm == null || item.engineRpm <= 400)
    ) {
      findings.push({
        ruleKey: 'BATTERY_LOW_KOEO',
        severity: AlertSeverity.MEDIUM,
        title: 'Tegangan Aki Rendah Saat Mesin Mati / Idle Rendah',
        description: `Voltase aki terukur ${item.controlModuleVoltageV}V (< 12.0V) saat mesin tidak berputar normal.`,
        maintenanceType: MaintenanceType.BATTERY_CHECK,
      });
    }

    if (item.controlModuleVoltageV != null && item.controlModuleVoltageV > 15.0) {
      findings.push({
        ruleKey: 'BATTERY_OVERCHARGE',
        severity: AlertSeverity.HIGH,
        title: 'Tegangan Alternator Berlebih (Overcharging)',
        description: `Voltase modul kontrol mencapai ${item.controlModuleVoltageV}V (> 15.0V). Periksa regulator alternator.`,
        maintenanceType: MaintenanceType.BATTERY_CHECK,
      });
    }

    if (item.engineRpm != null && item.engineRpm >= 6500) {
      findings.push({
        ruleKey: 'ENGINE_OVER_RPM',
        severity: AlertSeverity.HIGH,
        title: 'Putaran Mesin Berlebih (Over-RPM)',
        description: `Putaran mesin mencapai ${item.engineRpm} RPM (>= 6500 RPM). Berisiko menyebabkan keausan komponen internal mesin.`,
        maintenanceType: MaintenanceType.GENERAL_INSPECTION,
      });
    }

    if (
      item.engineLoadPct != null &&
      item.engineLoadPct >= 80 &&
      item.vehicleSpeedKmh != null &&
      item.vehicleSpeedKmh <= 5 &&
      item.engineRpm != null &&
      item.engineRpm > 0
    ) {
      findings.push({
        ruleKey: 'HIGH_LOAD_IDLE',
        severity: AlertSeverity.MEDIUM,
        title: 'Beban Mesin Tinggi Saat Kendaraan Diam / Kecepatan Rendah',
        description: `Beban mesin mencapai ${item.engineLoadPct}% pada kecepatan ${item.vehicleSpeedKmh} km/h (${item.engineRpm} RPM).`,
        maintenanceType: MaintenanceType.AIR_FILTER_CLEANING,
      });
    }

    if (item.intakeAirTempC != null && item.intakeAirTempC >= 70) {
      findings.push({
        ruleKey: 'HIGH_INTAKE_AIR_TEMP',
        severity: AlertSeverity.MEDIUM,
        title: 'Suhu Udara Intake Tinggi',
        description: `Suhu udara masuk intake mencapai ${item.intakeAirTempC}°C (>= 70°C). Periksa kondisi filter udara dan saluran intake.`,
        maintenanceType: MaintenanceType.AIR_FILTER_CLEANING,
      });
    }

    return findings;
  }
}
