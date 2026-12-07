import { AlertSeverity, MaintenanceType } from '@prisma/client';

export interface DtcDefinition {
  code: string;
  description: string;
  severity: AlertSeverity;
  maintenanceType: MaintenanceType;
}

export const DTC_DICTIONARY: Record<string, DtcDefinition> = {
  P0300: {
    code: 'P0300',
    description: 'Random/Multiple Cylinder Misfire Detected — Pembakaran tidak merata pada beberapa silinder',
    severity: AlertSeverity.CRITICAL,
    maintenanceType: MaintenanceType.SPARK_PLUG_REPLACEMENT,
  },
  P0301: {
    code: 'P0301',
    description: 'Cylinder 1 Misfire Detected — Gangguan pengapian/injeksi pada silinder 1',
    severity: AlertSeverity.HIGH,
    maintenanceType: MaintenanceType.SPARK_PLUG_REPLACEMENT,
  },
  P0302: {
    code: 'P0302',
    description: 'Cylinder 2 Misfire Detected — Gangguan pengapian/injeksi pada silinder 2',
    severity: AlertSeverity.HIGH,
    maintenanceType: MaintenanceType.SPARK_PLUG_REPLACEMENT,
  },
  P0303: {
    code: 'P0303',
    description: 'Cylinder 3 Misfire Detected — Gangguan pengapian/injeksi pada silinder 3',
    severity: AlertSeverity.HIGH,
    maintenanceType: MaintenanceType.SPARK_PLUG_REPLACEMENT,
  },
  P0304: {
    code: 'P0304',
    description: 'Cylinder 4 Misfire Detected — Gangguan pengapian/injeksi pada silinder 4',
    severity: AlertSeverity.HIGH,
    maintenanceType: MaintenanceType.SPARK_PLUG_REPLACEMENT,
  },
  P0171: {
    code: 'P0171',
    description: 'System Too Lean (Bank 1) — Campuran bahan bakar terlalu kurus (kebocoran vakum / MAF / suplai BBM)',
    severity: AlertSeverity.HIGH,
    maintenanceType: MaintenanceType.AIR_FILTER_CLEANING,
  },
  P0172: {
    code: 'P0172',
    description: 'System Too Rich (Bank 1) — Campuran bahan bakar terlalu gemuk (filter udara kotor / injektor bocor)',
    severity: AlertSeverity.HIGH,
    maintenanceType: MaintenanceType.AIR_FILTER_CLEANING,
  },
  P0217: {
    code: 'P0217',
    description: 'Engine Coolant Over Temperature Condition — Mesin mengalami overheat berlebih',
    severity: AlertSeverity.CRITICAL,
    maintenanceType: MaintenanceType.COOLANT_FLUSH,
  },
  P0115: {
    code: 'P0115',
    description: 'Engine Coolant Temperature Circuit Malfunction — Gangguan rangkaian sensor suhu coolant (ECT)',
    severity: AlertSeverity.HIGH,
    maintenanceType: MaintenanceType.COOLANT_FLUSH,
  },
  P0118: {
    code: 'P0118',
    description: 'Engine Coolant Temperature Circuit High Input — Tegangan/pembacaan sensor suhu coolant abnormal tinggi',
    severity: AlertSeverity.HIGH,
    maintenanceType: MaintenanceType.COOLANT_FLUSH,
  },
  P0562: {
    code: 'P0562',
    description: 'System Voltage Low — Tegangan sistem kelistrikan/aki terlalu rendah',
    severity: AlertSeverity.HIGH,
    maintenanceType: MaintenanceType.BATTERY_CHECK,
  },
  P0563: {
    code: 'P0563',
    description: 'System Voltage High — Tegangan pengisian alternator berlebih (overcharging)',
    severity: AlertSeverity.HIGH,
    maintenanceType: MaintenanceType.BATTERY_CHECK,
  },
  P0420: {
    code: 'P0420',
    description: 'Catalyst System Efficiency Below Threshold (Bank 1) — Efisiensi catalytic converter menurun',
    severity: AlertSeverity.MEDIUM,
    maintenanceType: MaintenanceType.GENERAL_INSPECTION,
  },
  P0101: {
    code: 'P0101',
    description: 'Mass or Volume Air Flow Circuit Range/Performance — Pembacaan sensor MAF tidak akurat atau kotor',
    severity: AlertSeverity.HIGH,
    maintenanceType: MaintenanceType.AIR_FILTER_CLEANING,
  },
  P0120: {
    code: 'P0120',
    description: 'Throttle/Pedal Position Sensor/Switch A Circuit Malfunction — Gangguan sensor posisi throttle (TPS)',
    severity: AlertSeverity.HIGH,
    maintenanceType: MaintenanceType.GENERAL_INSPECTION,
  },
  P0505: {
    code: 'P0505',
    description: 'Idle Air Control System Malfunction — Gangguan sistem kontrol putaran idle (IAC)',
    severity: AlertSeverity.MEDIUM,
    maintenanceType: MaintenanceType.AIR_FILTER_CLEANING,
  },
};

/**
 * Looks up an OBD-II DTC code in the static dictionary with safe fallback for unknown codes.
 */
export function lookupDtcCode(rawCode: string): DtcDefinition {
  const code = rawCode.trim().toUpperCase();
  const known = DTC_DICTIONARY[code];
  if (known) {
    return known;
  }

  return {
    code,
    description: `Kode kesalahan ECU tidak dikenal (${code}) — diperlukan pemeriksaan scanner ECU`,
    severity: AlertSeverity.HIGH,
    maintenanceType: MaintenanceType.ECU_DIAGNOSTIC,
  };
}
