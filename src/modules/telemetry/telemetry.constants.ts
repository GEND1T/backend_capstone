export const TELEMETRY_QUEUE = 'telemetry-queue';

export const TELEMETRY_JOBS = {
  INGEST_SINGLE: 'ingest-single',
  INGEST_BATCH: 'ingest-batch',
} as const;

export const TELEMETRY_NAMESPACE = '/telemetry';

export const TELEMETRY_EVENTS = {
  OBD_CONNECT: 'obd:connect',
  OBD_CONNECTED: 'obd:connected',
  OBD_TELEMETRY: 'obd:telemetry',
  TELEMETRY_SUBSCRIBE_VEHICLE: 'telemetry:subscribe_vehicle',
  ADMIN_SUBSCRIBE_VEHICLE: 'admin:subscribe_vehicle',
  ADMIN_SUBSCRIBE_FLEET: 'admin:subscribe_fleet',
  TELEMETRY_LIVE: 'telemetry:live',
  ANOMALY_ALERT: 'anomaly:alert',
} as const;

export const TELEMETRY_ROOMS = {
  FLEET: 'admin:fleet',
  vehicle: (vehicleId: string) => `admin:vehicle:${vehicleId}`,
  ownerVehicle: (vehicleId: string) => `vehicle:${vehicleId}`,
} as const;
