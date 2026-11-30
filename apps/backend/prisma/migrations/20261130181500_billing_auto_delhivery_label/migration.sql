-- Idempotent Migration: Auto-Generated Delhivery Shipping Label Metadata on Billing

ALTER TABLE "delhivery_configs"
  ADD COLUMN IF NOT EXISTS "sellerBrandLogoUrl" TEXT,
  ALTER COLUMN "autoManifestOnInvoice" SET DEFAULT true;

ALTER TABLE "shipments"
  ADD COLUMN IF NOT EXISTS "delhiveryDestinationCenter" VARCHAR(150),
  ADD COLUMN IF NOT EXISTS "labelPayloadJson" JSONB;
