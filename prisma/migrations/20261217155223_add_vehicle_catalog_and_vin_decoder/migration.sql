-- CreateEnum
CREATE TYPE "FuelType" AS ENUM ('PETROL', 'DIESEL', 'HYBRID', 'EV');

-- CreateEnum
CREATE TYPE "VehicleVerificationStatus" AS ENUM ('VERIFIED', 'PENDING_CATALOG');

-- AlterTable
ALTER TABLE "vehicles" ADD COLUMN     "catalog_id" TEXT,
ADD COLUMN     "verification_status" "VehicleVerificationStatus" NOT NULL DEFAULT 'VERIFIED';

-- CreateTable
CREATE TABLE "vehicle_catalogs" (
    "id" TEXT NOT NULL,
    "brand" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "variant" TEXT NOT NULL,
    "engine_capacity_cc" INTEGER NOT NULL,
    "fuel_type" "FuelType" NOT NULL DEFAULT 'PETROL',
    "transmission" TEXT,
    "vision_class_name" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vehicle_catalogs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vin_prefix_rules" (
    "id" TEXT NOT NULL,
    "wmi" TEXT NOT NULL,
    "vin_prefix" TEXT NOT NULL,
    "catalog_id" TEXT NOT NULL,
    "notes" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vin_prefix_rules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vehicle_catalogs_vision_class_name_idx" ON "vehicle_catalogs"("vision_class_name");

-- CreateIndex
CREATE INDEX "vehicle_catalogs_brand_model_idx" ON "vehicle_catalogs"("brand", "model");

-- CreateIndex
CREATE INDEX "vehicle_catalogs_is_active_idx" ON "vehicle_catalogs"("is_active");

-- CreateIndex
CREATE UNIQUE INDEX "vehicle_catalogs_brand_model_variant_key" ON "vehicle_catalogs"("brand", "model", "variant");

-- CreateIndex
CREATE UNIQUE INDEX "vin_prefix_rules_vin_prefix_key" ON "vin_prefix_rules"("vin_prefix");

-- CreateIndex
CREATE INDEX "vin_prefix_rules_wmi_is_active_idx" ON "vin_prefix_rules"("wmi", "is_active");

-- CreateIndex
CREATE INDEX "vin_prefix_rules_catalog_id_idx" ON "vin_prefix_rules"("catalog_id");

-- CreateIndex
CREATE INDEX "vehicles_catalog_id_idx" ON "vehicles"("catalog_id");

-- CreateIndex
CREATE INDEX "vehicles_verification_status_idx" ON "vehicles"("verification_status");

-- AddForeignKey
ALTER TABLE "vin_prefix_rules" ADD CONSTRAINT "vin_prefix_rules_catalog_id_fkey" FOREIGN KEY ("catalog_id") REFERENCES "vehicle_catalogs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_catalog_id_fkey" FOREIGN KEY ("catalog_id") REFERENCES "vehicle_catalogs"("id") ON DELETE SET NULL ON UPDATE CASCADE;
