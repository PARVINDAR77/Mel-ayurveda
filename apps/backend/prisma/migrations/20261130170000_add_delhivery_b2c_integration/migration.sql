-- Add new ShipmentStatus enum values idempotently
ALTER TYPE "ShipmentStatus" ADD VALUE IF NOT EXISTS 'NOT_PICKED';
ALTER TYPE "ShipmentStatus" ADD VALUE IF NOT EXISTS 'PENDING_NDR';
ALTER TYPE "ShipmentStatus" ADD VALUE IF NOT EXISTS 'RTO_IN_TRANSIT';
ALTER TYPE "ShipmentStatus" ADD VALUE IF NOT EXISTS 'CANCELLED';
ALTER TYPE "ShipmentStatus" ADD VALUE IF NOT EXISTS 'LOST';

-- Extend shipments table with Delhivery telemetry columns
ALTER TABLE "shipments" ADD COLUMN IF NOT EXISTS "shipmentDirection" VARCHAR(30) NOT NULL DEFAULT 'FORWARD';
ALTER TABLE "shipments" ADD COLUMN IF NOT EXISTS "shippingMode" VARCHAR(20) NOT NULL DEFAULT 'Surface';
ALTER TABLE "shipments" ADD COLUMN IF NOT EXISTS "weightGrams" INTEGER NOT NULL DEFAULT 500;
ALTER TABLE "shipments" ADD COLUMN IF NOT EXISTS "lengthCm" INTEGER;
ALTER TABLE "shipments" ADD COLUMN IF NOT EXISTS "widthCm" INTEGER;
ALTER TABLE "shipments" ADD COLUMN IF NOT EXISTS "heightCm" INTEGER;
ALTER TABLE "shipments" ADD COLUMN IF NOT EXISTS "delhiveryUploadWbn" VARCHAR(100);
ALTER TABLE "shipments" ADD COLUMN IF NOT EXISTS "delhiverySortCode" VARCHAR(100);
ALTER TABLE "shipments" ADD COLUMN IF NOT EXISTS "delhiveryStatusType" VARCHAR(20);
ALTER TABLE "shipments" ADD COLUMN IF NOT EXISTS "delhiveryRawStatus" VARCHAR(100);
ALTER TABLE "shipments" ADD COLUMN IF NOT EXISTS "delhiveryNslCode" VARCHAR(50);
ALTER TABLE "shipments" ADD COLUMN IF NOT EXISTS "delhiveryInstructions" TEXT;
ALTER TABLE "shipments" ADD COLUMN IF NOT EXISTS "lastScanLocation" VARCHAR(255);
ALTER TABLE "shipments" ADD COLUMN IF NOT EXISTS "lastScanAt" TIMESTAMPTZ;
ALTER TABLE "shipments" ADD COLUMN IF NOT EXISTS "deliveryAttemptCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "shipments" ADD COLUMN IF NOT EXISTS "expectedDeliveryDate" TIMESTAMPTZ;
ALTER TABLE "shipments" ADD COLUMN IF NOT EXISTS "estimatedFreightCost" DECIMAL(10, 2);
ALTER TABLE "shipments" ADD COLUMN IF NOT EXISTS "labelPdfUrl" TEXT;
ALTER TABLE "shipments" ADD COLUMN IF NOT EXISTS "epodUrl" TEXT;
ALTER TABLE "shipments" ADD COLUMN IF NOT EXISTS "pendingNdrAction" VARCHAR(50);
ALTER TABLE "shipments" ADD COLUMN IF NOT EXISTS "pendingNdrUplId" VARCHAR(100);

CREATE INDEX IF NOT EXISTS "shipments_pendingNdrAction_idx" ON "shipments"("pendingNdrAction");

-- Delhivery One API Configuration Table
CREATE TABLE IF NOT EXISTS "delhivery_configs" (
  "id" UUID NOT NULL,
  "environment" VARCHAR(20) NOT NULL DEFAULT 'staging',
  "stagingApiToken" VARCHAR(500),
  "productionApiToken" VARCHAR(500),
  "clientName" VARCHAR(150),
  "pickupWarehouseName" VARCHAR(150),
  "originPincode" VARCHAR(10) NOT NULL DEFAULT '382345',
  "sellerName" VARCHAR(200) NOT NULL DEFAULT 'MELAYURVEDA (INDIA) PRIVATE LIMITED',
  "sellerAddress" VARCHAR(500) NOT NULL DEFAULT 'Shop 441, Maruti Plaza, Krishna Nagar, Ahmedabad, Gujarat - 382345',
  "sellerGstin" VARCHAR(30) NOT NULL DEFAULT '24AAUCM4880D1Z6',
  "returnAddress" VARCHAR(500),
  "returnCity" VARCHAR(100) DEFAULT 'Ahmedabad',
  "returnState" VARCHAR(100) DEFAULT 'Gujarat',
  "returnPincode" VARCHAR(10) DEFAULT '382345',
  "returnPhone" VARCHAR(20) DEFAULT '9974918282',
  "defaultShippingMode" VARCHAR(20) NOT NULL DEFAULT 'Surface',
  "defaultWeightGrams" INTEGER NOT NULL DEFAULT 500,
  "defaultLengthCm" INTEGER NOT NULL DEFAULT 20,
  "defaultWidthCm" INTEGER NOT NULL DEFAULT 15,
  "defaultHeightCm" INTEGER NOT NULL DEFAULT 10,
  "autoManifestOnInvoice" BOOLEAN NOT NULL DEFAULT false,
  "autoPickupEnabled" BOOLEAN NOT NULL DEFAULT false,
  "webhookSecret" VARCHAR(255) NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "updatedById" UUID,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "delhivery_configs_pkey" PRIMARY KEY ("id")
);

-- Shipment Scan Events Ledger
CREATE TABLE IF NOT EXISTS "shipment_scan_events" (
  "id" UUID NOT NULL,
  "shipmentId" UUID NOT NULL,
  "statusType" VARCHAR(20) NOT NULL,
  "status" VARCHAR(100) NOT NULL,
  "statusCode" VARCHAR(50),
  "nslCode" VARCHAR(50),
  "scannedLocation" VARCHAR(255),
  "instructions" TEXT,
  "scanDateTime" TIMESTAMPTZ NOT NULL,
  "rawPayload" JSONB,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "shipment_scan_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "shipment_scan_events_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "shipments"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "shipment_scan_events_shipmentId_scanDateTime_idx" ON "shipment_scan_events"("shipmentId", "scanDateTime");

-- Delhivery Pickup Requests (PUR)
CREATE TABLE IF NOT EXISTS "delhivery_pickup_requests" (
  "id" UUID NOT NULL,
  "pickupId" VARCHAR(100),
  "warehouseName" VARCHAR(150) NOT NULL,
  "pickupDate" VARCHAR(20) NOT NULL,
  "pickupTime" VARCHAR(20) NOT NULL,
  "expectedPackageCount" INTEGER NOT NULL,
  "status" VARCHAR(30) NOT NULL DEFAULT 'OPEN',
  "responsePayload" JSONB,
  "createdById" UUID,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "delhivery_pickup_requests_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "delhivery_pickup_requests_pickupDate_status_idx" ON "delhivery_pickup_requests"("pickupDate", "status");

-- Delhivery Pre-Fetched Waybill Pool
CREATE TABLE IF NOT EXISTS "delhivery_waybill_pool" (
  "waybill" VARCHAR(50) NOT NULL,
  "environment" VARCHAR(20) NOT NULL DEFAULT 'production',
  "isConsumed" BOOLEAN NOT NULL DEFAULT false,
  "consumedByOrderId" UUID,
  "fetchedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "consumedAt" TIMESTAMPTZ,
  CONSTRAINT "delhivery_waybill_pool_pkey" PRIMARY KEY ("waybill")
);

CREATE INDEX IF NOT EXISTS "delhivery_waybill_pool_environment_isConsumed_idx" ON "delhivery_waybill_pool"("environment", "isConsumed");
