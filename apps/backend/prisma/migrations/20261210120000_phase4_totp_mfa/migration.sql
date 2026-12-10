-- Phase 4 Security Hardening: Additive-Only TOTP 2FA Columns on users (Zero Data Loss)
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "totpEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "totpSecretEncrypted" VARCHAR(255);
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "totpBackupCodesHash" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "totpEnabledAt" TIMESTAMPTZ;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "totpLastUsedStep" INTEGER;
