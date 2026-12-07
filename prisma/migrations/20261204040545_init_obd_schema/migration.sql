-- CreateEnum
CREATE TYPE "Role" AS ENUM ('ADMIN', 'DRIVER');

-- CreateEnum
CREATE TYPE "VehicleHealthStatus" AS ENUM ('NORMAL', 'WARNING', 'CRITICAL');

-- CreateEnum
CREATE TYPE "TripStatus" AS ENUM ('ONGOING', 'COMPLETED', 'INTERRUPTED');

-- CreateEnum
CREATE TYPE "AlertSeverity" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "AlertSource" AS ENUM ('RULE_ENGINE', 'ML_MODEL', 'OBD_DTC');

-- CreateEnum
CREATE TYPE "MaintenanceType" AS ENUM ('OIL_CHANGE', 'COOLANT_FLUSH', 'BATTERY_CHECK', 'SPARK_PLUG_REPLACEMENT', 'AIR_FILTER_CLEANING', 'GENERAL_INSPECTION', 'ECU_DIAGNOSTIC');

-- CreateEnum
CREATE TYPE "MaintenanceStatus" AS ENUM ('PENDING', 'SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'OVERDUE');

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "phone" TEXT,
    "role" "Role" NOT NULL DEFAULT 'DRIVER',
    "fcm_token" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicles" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "license_plate" TEXT NOT NULL,
    "vin" TEXT,
    "brand" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "engine_capacity_cc" INTEGER,
    "current_odometer_km" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "health_score" DOUBLE PRECISION NOT NULL DEFAULT 100.0,
    "health_status" "VehicleHealthStatus" NOT NULL DEFAULT 'NORMAL',
    "last_seen_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vehicles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trip_sessions" (
    "id" TEXT NOT NULL,
    "vehicle_id" TEXT NOT NULL,
    "start_time" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "end_time" TIMESTAMP(3),
    "status" "TripStatus" NOT NULL DEFAULT 'ONGOING',
    "distance_km" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "avg_speed_kmh" DOUBLE PRECISION,
    "max_speed_kmh" DOUBLE PRECISION,
    "max_rpm" DOUBLE PRECISION,
    "max_coolant_temp_c" DOUBLE PRECISION,
    "anomaly_count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "trip_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "telemetry_logs" (
    "id" BIGSERIAL NOT NULL,
    "vehicle_id" TEXT NOT NULL,
    "trip_id" TEXT,
    "recorded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "engine_load_pct" DOUBLE PRECISION,
    "coolant_temp_c" DOUBLE PRECISION,
    "engine_rpm" DOUBLE PRECISION,
    "vehicle_speed_kmh" DOUBLE PRECISION,
    "intake_air_temp_c" DOUBLE PRECISION,
    "mass_air_flow_gps" DOUBLE PRECISION,
    "control_module_voltage_v" DOUBLE PRECISION,
    "ambient_air_temp_c" DOUBLE PRECISION,
    "throttle_position_pct" DOUBLE PRECISION,
    "is_anomaly" BOOLEAN NOT NULL DEFAULT false,
    "anomaly_score" DOUBLE PRECISION,

    CONSTRAINT "telemetry_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dtc_logs" (
    "id" TEXT NOT NULL,
    "vehicle_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT,
    "is_resolved" BOOLEAN NOT NULL DEFAULT false,
    "detected_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMP(3),

    CONSTRAINT "dtc_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "anomaly_alerts" (
    "id" TEXT NOT NULL,
    "vehicle_id" TEXT NOT NULL,
    "trip_id" TEXT,
    "source" "AlertSource" NOT NULL,
    "severity" "AlertSeverity" NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "metrics_snapshot" JSONB NOT NULL,
    "is_acknowledged" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "anomaly_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "maintenance_records" (
    "id" TEXT NOT NULL,
    "vehicle_id" TEXT NOT NULL,
    "type" "MaintenanceType" NOT NULL,
    "status" "MaintenanceStatus" NOT NULL DEFAULT 'PENDING',
    "title" TEXT NOT NULL,
    "notes" TEXT,
    "triggered_by_alert_id" TEXT,
    "target_odometer_km" DOUBLE PRECISION,
    "due_date" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "cost_estimate" DECIMAL(12,2),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "maintenance_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "vehicles_license_plate_key" ON "vehicles"("license_plate");

-- CreateIndex
CREATE UNIQUE INDEX "vehicles_vin_key" ON "vehicles"("vin");

-- CreateIndex
CREATE INDEX "vehicles_user_id_idx" ON "vehicles"("user_id");

-- CreateIndex
CREATE INDEX "vehicles_health_status_idx" ON "vehicles"("health_status");

-- CreateIndex
CREATE INDEX "trip_sessions_vehicle_id_start_time_idx" ON "trip_sessions"("vehicle_id", "start_time" DESC);

-- CreateIndex
CREATE INDEX "telemetry_logs_vehicle_id_recorded_at_idx" ON "telemetry_logs"("vehicle_id", "recorded_at" DESC);

-- CreateIndex
CREATE INDEX "telemetry_logs_trip_id_idx" ON "telemetry_logs"("trip_id");

-- CreateIndex
CREATE INDEX "telemetry_logs_is_anomaly_idx" ON "telemetry_logs"("is_anomaly");

-- CreateIndex
CREATE INDEX "dtc_logs_vehicle_id_is_resolved_idx" ON "dtc_logs"("vehicle_id", "is_resolved");

-- CreateIndex
CREATE INDEX "anomaly_alerts_vehicle_id_is_acknowledged_idx" ON "anomaly_alerts"("vehicle_id", "is_acknowledged");

-- CreateIndex
CREATE INDEX "anomaly_alerts_severity_created_at_idx" ON "anomaly_alerts"("severity", "created_at" DESC);

-- CreateIndex
CREATE INDEX "maintenance_records_vehicle_id_status_idx" ON "maintenance_records"("vehicle_id", "status");

-- AddForeignKey
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trip_sessions" ADD CONSTRAINT "trip_sessions_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "telemetry_logs" ADD CONSTRAINT "telemetry_logs_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "telemetry_logs" ADD CONSTRAINT "telemetry_logs_trip_id_fkey" FOREIGN KEY ("trip_id") REFERENCES "trip_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dtc_logs" ADD CONSTRAINT "dtc_logs_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "anomaly_alerts" ADD CONSTRAINT "anomaly_alerts_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "anomaly_alerts" ADD CONSTRAINT "anomaly_alerts_trip_id_fkey" FOREIGN KEY ("trip_id") REFERENCES "trip_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_records" ADD CONSTRAINT "maintenance_records_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
