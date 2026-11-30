-- Idempotent Migration: Super Admin Manual GST Plus (+) / Minus (-) & Tax Invoice Configuration

DO $$ BEGIN
  CREATE TYPE "GstCalculationMode" AS ENUM ('EXCLUSIVE', 'INCLUSIVE', 'EXEMPT');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "billing_tax_configs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "gstMode" "GstCalculationMode" NOT NULL DEFAULT 'INCLUSIVE',
  "defaultGstRate" DECIMAL(5, 2) NOT NULL DEFAULT 12.00,
  "overrideProductGst" BOOLEAN NOT NULL DEFAULT true,
  "roundOffEnabled" BOOLEAN NOT NULL DEFAULT true,
  "companyState" VARCHAR(100) NOT NULL DEFAULT 'Gujarat',
  "companyGstin" VARCHAR(30) NOT NULL DEFAULT '24AAUCM4880D1Z6',
  "updatedById" UUID,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "billing_tax_configs_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "orders"
  ADD COLUMN IF NOT EXISTS "gstMode" "GstCalculationMode" NOT NULL DEFAULT 'EXCLUSIVE',
  ADD COLUMN IF NOT EXISTS "appliedGstRate" DECIMAL(5, 2) NOT NULL DEFAULT 12.00;

ALTER TABLE "invoices"
  ADD COLUMN IF NOT EXISTS "gstMode" "GstCalculationMode" NOT NULL DEFAULT 'EXCLUSIVE',
  ADD COLUMN IF NOT EXISTS "gstRate" DECIMAL(5, 2) NOT NULL DEFAULT 12.00,
  ADD COLUMN IF NOT EXISTS "taxableAmount" DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS "manualAdjustment" DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS "roundOffAmount" DECIMAL(10, 2) NOT NULL DEFAULT 0.00;
