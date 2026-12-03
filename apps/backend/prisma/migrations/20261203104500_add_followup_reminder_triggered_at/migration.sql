-- AlterTable: Add reminderTriggeredAt to follow_ups and customer_follow_ups for exact-time live popup notifications
ALTER TABLE "follow_ups" ADD COLUMN IF NOT EXISTS "reminderTriggeredAt" TIMESTAMPTZ;
ALTER TABLE "customer_follow_ups" ADD COLUMN IF NOT EXISTS "reminderTriggeredAt" TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS "follow_ups_status_scheduledTime_reminderTriggeredAt_idx"
  ON "follow_ups"("status", "scheduledTime", "reminderTriggeredAt");

CREATE INDEX IF NOT EXISTS "customer_follow_ups_status_scheduledTime_reminderTriggeredAt_idx"
  ON "customer_follow_ups"("status", "scheduledTime", "reminderTriggeredAt");
