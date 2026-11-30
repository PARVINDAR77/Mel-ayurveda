-- Idempotent Migration: GST-Inclusive Product Pricing, Product HSN & Per-Line OrderItem GST Breakdown

ALTER TABLE "products"
  ADD COLUMN IF NOT EXISTS "hsnCode" VARCHAR(20) NOT NULL DEFAULT '30049011';

ALTER TABLE "order_items"
  ADD COLUMN IF NOT EXISTS "gstRate" DECIMAL(5, 2) NOT NULL DEFAULT 12.00,
  ADD COLUMN IF NOT EXISTS "taxableAmount" DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS "gstAmount" DECIMAL(10, 2) NOT NULL DEFAULT 0.00;

ALTER TABLE "orders"
  ALTER COLUMN "gstMode" SET DEFAULT 'INCLUSIVE';

ALTER TABLE "invoices"
  ALTER COLUMN "gstMode" SET DEFAULT 'INCLUSIVE';

ALTER TABLE "billing_tax_configs"
  ALTER COLUMN "overrideProductGst" SET DEFAULT false;

-- For untouched default config rows (updatedById IS NULL), align to per-product inclusive GST by default
UPDATE "billing_tax_configs"
SET "overrideProductGst" = false, "gstMode" = 'INCLUSIVE'
WHERE "updatedById" IS NULL;
