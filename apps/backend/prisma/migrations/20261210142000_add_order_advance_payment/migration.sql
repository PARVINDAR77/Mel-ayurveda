-- Additive-only migration: dedicated ADVANCE_PAYMENT mode and informational advancePayment column on orders (Zero Data Loss)
ALTER TYPE "PaymentMode" ADD VALUE IF NOT EXISTS 'ADVANCE_PAYMENT';
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "advancePayment" DECIMAL(10, 2) NOT NULL DEFAULT 0.00;
