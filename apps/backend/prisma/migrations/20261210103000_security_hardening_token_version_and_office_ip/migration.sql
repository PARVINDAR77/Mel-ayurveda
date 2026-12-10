-- Additive, zero-data-loss security hardening columns:
-- 1. users.tokenVersion: enables immediate access-token revocation on logout, password reset, deactivation, or token theft.
-- 2. login_geofence_configs.requireOfficeIp: optional trusted Office IP enforcement paired with GPS geofencing.

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "tokenVersion" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "login_geofence_configs" ADD COLUMN IF NOT EXISTS "requireOfficeIp" BOOLEAN NOT NULL DEFAULT false;
