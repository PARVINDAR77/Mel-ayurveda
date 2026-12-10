-- Additive-only migration: Internal Sales <-> Approval Messaging table (Zero Data Loss)
CREATE TABLE IF NOT EXISTS "internal_messages" (
    "id" UUID NOT NULL,
    "senderId" UUID NOT NULL,
    "recipientId" UUID NOT NULL,
    "orderId" UUID,
    "body" VARCHAR(1500) NOT NULL,
    "isRead" BOOLEAN NOT NULL DEFAULT false,
    "readAt" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "internal_messages_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "internal_messages_senderId_recipientId_createdAt_idx" ON "internal_messages"("senderId", "recipientId", "createdAt");
CREATE INDEX IF NOT EXISTS "internal_messages_recipientId_isRead_createdAt_idx" ON "internal_messages"("recipientId", "isRead", "createdAt");
CREATE INDEX IF NOT EXISTS "internal_messages_orderId_createdAt_idx" ON "internal_messages"("orderId", "createdAt");

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'internal_messages_senderId_fkey') THEN
        ALTER TABLE "internal_messages"
            ADD CONSTRAINT "internal_messages_senderId_fkey"
            FOREIGN KEY ("senderId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'internal_messages_recipientId_fkey') THEN
        ALTER TABLE "internal_messages"
            ADD CONSTRAINT "internal_messages_recipientId_fkey"
            FOREIGN KEY ("recipientId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'internal_messages_orderId_fkey') THEN
        ALTER TABLE "internal_messages"
            ADD CONSTRAINT "internal_messages_orderId_fkey"
            FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;
