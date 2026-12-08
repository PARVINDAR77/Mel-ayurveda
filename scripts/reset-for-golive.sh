#!/usr/bin/env bash
# ==============================================================================
# MELAYURVEDA CRM - SAFE GO-LIVE RESET SCRIPT (VPS PRODUCTION)
#
# Removes ALL test operational data:
#   - Orders, Order Items, GST Invoices/Bills, Shipments, Delhivery Scan Events,
#     Courier Remarks, RTO/Returns, Leads, Customers, Call Logs, Follow-Ups,
#     Resell Team Follow-Ups, Confirmation/Approval Requests, Notifications,
#     Recycle Bin items, Pickup Requests & Test Audit Logs.
#   - Restores reserved warehouse stock back into availableQuantity (reserved = 0).
#
# STRICTLY PRESERVES:
#   - Staff Accounts, Roles & Custom Permissions (users, user_sessions, refresh_tokens)
#   - Ayurvedic Product Catalog & Categories (products, product_categories)
#   - Warehouse Stock Quantities (inventory + RESTOCK/ADJUSTMENT history)
#   - Delhivery Live API Token & Warehouse Config (delhivery_configs)
#   - GST Billing Tax Config (billing_tax_configs)
#   - Location-Based Login Geofence Config (login_geofence_configs)
#   - Trusted Office IP Whitelist (SECURITY_FIREWALL whitelist records)
#   - Lead Sources (lead_sources)
#
# Automatically saves a full compressed PostgreSQL backup BEFORE deleting any row!
# ==============================================================================

set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${APP_DIR}"

# Load .env variables if present (ignoring comments/blank lines)
if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  source <(sed 's/\r$//' .env | grep -E '^[A-Za-z_][A-Za-z0-9_]*=' || true)
  set +a
fi

PG_USER="${POSTGRES_USER:-melayurveda_user}"
PG_DB="${POSTGRES_DB:-melayurveda_crm}"
COMPOSE_FILE="docker-compose.prod.yml"
BACKUP_DIR="/var/backups/melayurveda_crm"
TIMESTAMP="$(date +'%Y%m%d_%H%M%S')"
BACKUP_FILE="${BACKUP_DIR}/pre_golive_reset_${TIMESTAMP}.sql.gz"

echo "=========================================================="
echo "🧹 MELAYURVEDA CRM - SAFE GO-LIVE DATA RESET"
echo "📦 Database : ${PG_DB} (user: ${PG_USER})"
echo "🛡️ Preserves: Staff, Products, Stock, GST & Delhivery Config"
echo "=========================================================="

# 0. Interactive Destructive Safety Guard
if [ "${CONFIRM_RESET:-}" != "YES" ]; then
  echo ""
  echo "⚠️  WARNING: This will permanently delete ALL orders, invoices, shipments, leads, and customers!"
  read -r -p "Type CONFIRM_RESET to proceed (or Ctrl+C to abort): " USER_CONFIRM
  if [ "${USER_CONFIRM}" != "CONFIRM_RESET" ]; then
    echo "❌ Aborted: Confirmation phrase did not match 'CONFIRM_RESET'. Zero data touched."
    exit 1
  fi
fi

# 1. Verify PostgreSQL container is running
if ! docker compose -f "${COMPOSE_FILE}" ps --status running postgres | grep -q "postgres"; then
  echo "❌ ERROR: PostgreSQL container is not running in ${COMPOSE_FILE}."
  echo "   Run 'docker compose -f ${COMPOSE_FILE} up -d postgres' first."
  exit 1
fi

# 2. Take mandatory compressed backup BEFORE touching any table
mkdir -p "${BACKUP_DIR}"
echo "💾 1/3 Taking full safety backup -> ${BACKUP_FILE} ..."
docker compose -f "${COMPOSE_FILE}" exec -T postgres \
  pg_dump -U "${PG_USER}" -d "${PG_DB}" --clean --if-exists --no-owner --no-privileges \
  | gzip -9 > "${BACKUP_FILE}"

if ! gunzip -t "${BACKUP_FILE}"; then
  echo "❌ ERROR: Backup file failed gzip integrity check! Aborting reset so zero data is touched."
  rm -f "${BACKUP_FILE}"
  exit 1
fi
UNCOMPRESSED_BYTES="$(gunzip -c "${BACKUP_FILE}" | wc -c | tr -d ' ')"
if [ "${UNCOMPRESSED_BYTES}" -lt 512 ]; then
  echo "❌ ERROR: Backup SQL is unexpectedly empty (${UNCOMPRESSED_BYTES} bytes)! Aborting reset."
  rm -f "${BACKUP_FILE}"
  exit 1
fi
BACKUP_SIZE="$(du -h "${BACKUP_FILE}" | cut -f1)"
echo "✅ Safety backup verified (${BACKUP_SIZE}, ${UNCOMPRESSED_BYTES} SQL bytes): ${BACKUP_FILE}"

# 3. Execute atomic SQL cleanup (child-to-parent FK order)
echo "🧹 2/3 Clearing all orders, bills, shipments, leads, customers & operational history..."
docker compose -f "${COMPOSE_FILE}" exec -T postgres \
  psql -U "${PG_USER}" -d "${PG_DB}" -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;

-- 1. Courier Tracking, Delhivery Scans, Remarks & Returns
DELETE FROM "shipment_scan_events";
DELETE FROM "shipment_remarks";
DELETE FROM "order_returns";
DELETE FROM "shipments";

-- 2. Bills (GST Invoices), Order Items & Orders
DELETE FROM "invoices";
DELETE FROM "order_items";
DELETE FROM "orders";

-- 3. Post-Sales Resell Team Follow-Ups
DELETE FROM "customer_follow_up_logs";
DELETE FROM "customer_follow_ups";

-- 4. Confirmation Team, Pending Reviews & Sales Follow-Ups / Call Logs
DELETE FROM "approval_requests";
DELETE FROM "pending_reviews";
DELETE FROM "follow_ups";
DELETE FROM "call_logs";
DELETE FROM "lead_status_history";
DELETE FROM "lead_assignments";

-- 5. Test Customers & Leads
DELETE FROM "customers";
DELETE FROM "leads";

-- 6. Notifications, Recycle Bin, Test Pickup Logs & Test Audit Logs
--    (Strictly preserve persisted Trusted Office IP Whitelist records!)
DELETE FROM "notifications";
DELETE FROM "recycle_bin_items";
DELETE FROM "delhivery_pickup_requests";
DELETE FROM "audit_logs"
WHERE NOT (
  "entityType" = 'SECURITY_FIREWALL'
  AND "action" IN ('WAF_IP_WHITELISTED', 'WAF_IP_UNWHITELISTED')
);

-- 7. Clean consumed test waybills (keep unused pool waybills)
DELETE FROM "delhivery_waybill_pool" WHERE "isConsumed" = true;

-- 8. Remove order-linked inventory transactions & release any reserved test stock back to available
DELETE FROM "inventory_transactions"
WHERE "type" IN ('ORDER_RESERVATION', 'ORDER_FULFILLED', 'ORDER_CANCELLED');

UPDATE "inventory"
SET
  "availableQuantity" = "availableQuantity" + "reservedQuantity",
  "reservedQuantity" = 0,
  "updatedAt" = NOW()
WHERE "reservedQuantity" > 0;

COMMIT;
SQL

echo "✅ Database reset committed cleanly!"
echo ""
echo "📊 3/3 Post-Reset Verification Summary:"
docker compose -f "${COMPOSE_FILE}" exec -T postgres \
  psql -U "${PG_USER}" -d "${PG_DB}" -c "
SELECT 'PRESERVED - Staff (users)'         AS section, COUNT(*) AS rows FROM \"users\"
UNION ALL SELECT 'PRESERVED - Products',               COUNT(*) FROM \"products\"
UNION ALL SELECT 'PRESERVED - Product Categories',     COUNT(*) FROM \"product_categories\"
UNION ALL SELECT 'PRESERVED - Warehouse Stock Rows',   COUNT(*) FROM \"inventory\"
UNION ALL SELECT 'PRESERVED - Delhivery Config',       COUNT(*) FROM \"delhivery_configs\"
UNION ALL SELECT 'PRESERVED - GST Tax Config',         COUNT(*) FROM \"billing_tax_configs\"
UNION ALL SELECT 'PRESERVED - Lead Sources',           COUNT(*) FROM \"lead_sources\"
UNION ALL SELECT 'PRESERVED - Location Geofence Cfg',  COUNT(*) FROM \"login_geofence_configs\"
UNION ALL SELECT 'PRESERVED - Office IP Whitelist',    COUNT(*) FROM \"audit_logs\" WHERE \"entityType\" = 'SECURITY_FIREWALL' AND \"action\" = 'WAF_IP_WHITELISTED'
UNION ALL SELECT 'CLEARED   - Orders',                 COUNT(*) FROM \"orders\"
UNION ALL SELECT 'CLEARED   - GST Bills (invoices)',   COUNT(*) FROM \"invoices\"
UNION ALL SELECT 'CLEARED   - Shipments (AWBs)',       COUNT(*) FROM \"shipments\"
UNION ALL SELECT 'CLEARED   - RTO / Returns',          COUNT(*) FROM \"order_returns\"
UNION ALL SELECT 'CLEARED   - Courier Remarks',        COUNT(*) FROM \"shipment_remarks\"
UNION ALL SELECT 'CLEARED   - Customers',              COUNT(*) FROM \"customers\"
UNION ALL SELECT 'CLEARED   - Leads',                  COUNT(*) FROM \"leads\"
UNION ALL SELECT 'CLEARED   - Sales Follow-Ups',       COUNT(*) FROM \"follow_ups\"
UNION ALL SELECT 'CLEARED   - Resell Follow-Ups',      COUNT(*) FROM \"customer_follow_ups\"
UNION ALL SELECT 'CLEARED   - Notifications',          COUNT(*) FROM \"notifications\"
UNION ALL SELECT 'VERIFY    - Reserved Stock Units',   COALESCE(SUM(\"reservedQuantity\"), 0) FROM \"inventory\";
"

echo ""
echo "=========================================================="
echo "🎉 GO-LIVE RESET COMPLETE!"
echo "💾 Rollback Backup: ${BACKUP_FILE}"
echo "👉 Staff, Products, Stock, GST, Delhivery, Location & Office IP Whitelist are 100% preserved."
echo "=========================================================="
