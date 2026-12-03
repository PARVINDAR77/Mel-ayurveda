-- CreateEnum
DO $$ BEGIN
    CREATE TYPE "ShipmentRemarkStatus" AS ENUM ('OPEN', 'REMINDER_SENT', 'COMPLETED', 'DISMISSED');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "shipment_remarks" (
    "id" UUID NOT NULL,
    "shipmentId" UUID NOT NULL,
    "createdById" UUID NOT NULL,
    "remark" TEXT NOT NULL,
    "callOutcome" VARCHAR(60),
    "followUpAt" TIMESTAMPTZ,
    "status" "ShipmentRemarkStatus" NOT NULL DEFAULT 'OPEN',
    "reminderTriggeredAt" TIMESTAMPTZ,
    "completedAt" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "shipment_remarks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "shipment_remarks_shipmentId_createdAt_idx" ON "shipment_remarks"("shipmentId", "createdAt");
CREATE INDEX IF NOT EXISTS "shipment_remarks_status_followUpAt_idx" ON "shipment_remarks"("status", "followUpAt");
CREATE INDEX IF NOT EXISTS "shipment_remarks_createdById_status_followUpAt_idx" ON "shipment_remarks"("createdById", "status", "followUpAt");

-- AddForeignKey
DO $$ BEGIN
    ALTER TABLE "shipment_remarks" ADD CONSTRAINT "shipment_remarks_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "shipments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    ALTER TABLE "shipment_remarks" ADD CONSTRAINT "shipment_remarks_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;
