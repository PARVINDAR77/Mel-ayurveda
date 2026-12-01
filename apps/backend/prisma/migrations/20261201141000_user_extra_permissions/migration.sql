-- Add extraPermissions TEXT[] column on users for Super Admin additive custom staff rights
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "extraPermissions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
