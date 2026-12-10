#!/usr/bin/env bash
# ==============================================================================
# MELAYURVEDA CRM - FULL LIVE DATABASE & LIVE DATASET SNAPSHOT SCRIPT
#
# 100% READ-ONLY & ZERO-DOWNTIME:
#   - Never stops containers, never modifies schemas, never deletes/alters rows.
#   - Uses PostgreSQL MVCC snapshots (pg_dump & COPY TO STDOUT).
#   - Creates a self-contained, verified timestamped snapshot folder containing:
#       01_database_full_dump/         (.sql.gz, .dump custom archive, schema, globals)
#       02_live_dataset_tables/        (CSV by domain + JSON for every public table)
#       03_live_config_and_ssl/        (.env, docker-compose, nginx, letsencrypt, git state)
#       04_verification_and_manifest/  (table row counts, manifest JSON, SHA256SUMS)
#
# Usage:
#   bash scripts/backup-live-dataset.sh
#
# Optional Environment Overrides:
#   SNAPSHOT_ROOT=/var/backups/melayurveda_live_snapshots
#   POSTGRES_CONTAINER=melayurveda_postgres_prod   (auto-falls back to dev or direct)
#   CREATE_ARCHIVE=true                            (default: true -> creates .tar.gz)
#   ENCRYPT_BACKUP=false                           (set true for AES-256 .tar.gz.enc)
#   INCLUDE_JSON=true                              (default: true)
# ==============================================================================

set -euo pipefail
umask 077

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# Load .env variables cleanly if present (handles CRLF safely)
if [ -f "${APP_DIR}/.env" ]; then
  set -a
  # shellcheck disable=SC1090
  source <(sed 's/\r$//' "${APP_DIR}/.env" | grep -E '^[A-Za-z_][A-Za-z0-9_]*=' || true)
  set +a
fi

# ------------------------------------------------------------------------------
# Configuration
# ------------------------------------------------------------------------------
TIMESTAMP="$(date +'%Y%m%d_%H%M%S')"
ISO_TIMESTAMP="$(date -u +'%Y-%m-%dT%H:%M:%SZ')"
SNAPSHOT_NAME="live_backup_${TIMESTAMP}"
SNAPSHOT_ROOT="${SNAPSHOT_ROOT:-/var/backups/melayurveda_live_snapshots}"
SNAPSHOT_DIR="${SNAPSHOT_ROOT}/${SNAPSHOT_NAME}"

POSTGRES_CONTAINER="${POSTGRES_CONTAINER:-melayurveda_postgres_prod}"
POSTGRES_DEV_CONTAINER="${POSTGRES_DEV_CONTAINER:-melayurveda_postgres_dev}"
POSTGRES_HOST="${POSTGRES_HOST:-127.0.0.1}"
POSTGRES_PORT="${POSTGRES_PORT:-5433}"
POSTGRES_USER="${POSTGRES_USER:-melayurveda_user}"
POSTGRES_DB="${POSTGRES_DB:-melayurveda_crm}"

CREATE_ARCHIVE="${CREATE_ARCHIVE:-true}"
ENCRYPT_BACKUP="${ENCRYPT_BACKUP:-false}"
INCLUDE_JSON="${INCLUDE_JSON:-true}"

# ------------------------------------------------------------------------------
# Detect Connection Mode (Docker Prod -> Docker Dev -> Direct PostgreSQL)
# ------------------------------------------------------------------------------
CONN_MODE="direct"
ACTIVE_CONTAINER=""

if command -v docker >/dev/null 2>&1; then
  if docker ps --format '{{.Names}}' | grep -qx "${POSTGRES_CONTAINER}"; then
    CONN_MODE="docker"
    ACTIVE_CONTAINER="${POSTGRES_CONTAINER}"
  elif docker ps --format '{{.Names}}' | grep -qx "${POSTGRES_DEV_CONTAINER}"; then
    CONN_MODE="docker"
    ACTIVE_CONTAINER="${POSTGRES_DEV_CONTAINER}"
  fi
fi

if [ "${CONN_MODE}" = "direct" ]; then
  if ! command -v pg_dump >/dev/null 2>&1 || ! command -v psql >/dev/null 2>&1; then
    echo "[ERROR] Neither Docker container (${POSTGRES_CONTAINER}) nor local pg_dump/psql was found."
    exit 1
  fi
  if [ -z "${POSTGRES_PASSWORD:-}" ]; then
    echo "[ERROR] POSTGRES_PASSWORD is required when connecting directly without Docker."
    exit 1
  fi
  export PGPASSWORD="${POSTGRES_PASSWORD}"
fi

# Helper wrappers for read-only PostgreSQL operations
run_psql() {
  if [ "${CONN_MODE}" = "docker" ]; then
    docker exec "${ACTIVE_CONTAINER}" psql -X -q -v ON_ERROR_STOP=1 -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" "$@"
  else
    psql -X -q -v ON_ERROR_STOP=1 -h "${POSTGRES_HOST}" -p "${POSTGRES_PORT}" -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" "$@"
  fi
}

run_pg_dump() {
  if [ "${CONN_MODE}" = "docker" ]; then
    docker exec "${ACTIVE_CONTAINER}" pg_dump -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" "$@"
  else
    pg_dump -h "${POSTGRES_HOST}" -p "${POSTGRES_PORT}" -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" "$@"
  fi
}

run_pg_dumpall() {
  if [ "${CONN_MODE}" = "docker" ]; then
    docker exec "${ACTIVE_CONTAINER}" pg_dumpall -U "${POSTGRES_USER}" "$@"
  else
    pg_dumpall -h "${POSTGRES_HOST}" -p "${POSTGRES_PORT}" -U "${POSTGRES_USER}" "$@"
  fi
}

run_pg_restore_list() {
  local dump_file="$1"
  if [ "${CONN_MODE}" = "docker" ]; then
    docker exec -i "${ACTIVE_CONTAINER}" pg_restore --list < "${dump_file}" >/dev/null
  else
    pg_restore --list "${dump_file}" >/dev/null
  fi
}

# Map table name to organized domain folder
get_table_domain() {
  case "$1" in
    users|user_sessions|refresh_tokens|login_geofence_configs)
      echo "01_identity_access" ;;
    lead_sources|leads|lead_assignments|lead_status_history|call_logs|follow_ups)
      echo "02_leads_calling" ;;
    pending_reviews|approval_requests)
      echo "03_reviews_approvals" ;;
    customers|product_categories|products|billing_tax_configs|orders|order_items|invoices)
      echo "04_customers_orders_billing" ;;
    inventory|inventory_transactions|shipments|shipment_scan_events|shipment_remarks|order_returns|delhivery_configs|delhivery_pickup_requests|delhivery_waybill_pool)
      echo "05_inventory_logistics" ;;
    customer_follow_ups|customer_follow_up_logs|notifications|audit_logs|recycle_bin_items)
      echo "06_care_audit_recovery" ;;
    *)
      echo "07_system" ;;
  esac
}

# Portable SHA-256 helper
calc_sha256() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$@"
  else
    shasum -a 256 "$@"
  fi
}

verify_sha256() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum -c "$@"
  else
    shasum -a 256 -c "$@"
  fi
}

# ------------------------------------------------------------------------------
# Prepare Structured Snapshot Directories
# ------------------------------------------------------------------------------
DUMP_DIR="${SNAPSHOT_DIR}/01_database_full_dump"
TABLES_DIR="${SNAPSHOT_DIR}/02_live_dataset_tables"
CSV_DIR="${TABLES_DIR}/csv"
JSON_DIR="${TABLES_DIR}/json"
CONFIG_DIR="${SNAPSHOT_DIR}/03_live_config_and_ssl"
VERIFY_DIR="${SNAPSHOT_DIR}/04_verification_and_manifest"

if ! mkdir -p \
  "${DUMP_DIR}" \
  "${CSV_DIR}/01_identity_access" \
  "${CSV_DIR}/02_leads_calling" \
  "${CSV_DIR}/03_reviews_approvals" \
  "${CSV_DIR}/04_customers_orders_billing" \
  "${CSV_DIR}/05_inventory_logistics" \
  "${CSV_DIR}/06_care_audit_recovery" \
  "${CSV_DIR}/07_system" \
  "${CONFIG_DIR}/nginx" \
  "${VERIFY_DIR}" 2>/dev/null; then
  echo "[ERROR] Cannot create backup directory: ${SNAPSHOT_DIR}"
  echo "[HINT]  Run with sudo, OR set a user-writable folder outside the git repo:"
  echo "        SNAPSHOT_ROOT=\"\$HOME/melayurveda_live_snapshots\" bash scripts/backup-live-dataset.sh"
  exit 1
fi

if [ "${INCLUDE_JSON}" = "true" ]; then
  mkdir -p "${JSON_DIR}"
fi

chmod 700 "${SNAPSHOT_ROOT}" "${SNAPSHOT_DIR}"

echo "=============================================================================="
echo " MELAYURVEDA CRM - FULL LIVE DATABASE & LIVE DATASET SNAPSHOT"
echo "=============================================================================="
echo "[INFO] Timestamp   : ${ISO_TIMESTAMP}"
echo "[INFO] Mode        : ${CONN_MODE} (${ACTIVE_CONTAINER:-${POSTGRES_HOST}:${POSTGRES_PORT}})"
echo "[INFO] Database    : ${POSTGRES_DB} (user: ${POSTGRES_USER})"
echo "[INFO] Destination : ${SNAPSHOT_DIR}"
echo ""

# Verify DB connectivity & fetch version/size
PG_VERSION="$(run_psql -t -A -c "SELECT version();" | sed -n '1p')"
DB_SIZE_PRETTY="$(run_psql -t -A -c "SELECT pg_size_pretty(pg_database_size(current_database()));" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
echo "[INFO] Connected   : ${PG_VERSION}"
echo "[INFO] Live DB Size: ${DB_SIZE_PRETTY}"
echo ""

# ------------------------------------------------------------------------------
# PHASE 1: Full Database Dumps (01_database_full_dump/)
# ------------------------------------------------------------------------------
echo "[STEP 1/5] Creating full PostgreSQL dumps (read-only MVCC snapshot)..."

SQL_GZ_FILE="${DUMP_DIR}/melayurveda_full.sql.gz"
CUSTOM_DUMP_FILE="${DUMP_DIR}/melayurveda_full.dump"
SCHEMA_FILE="${DUMP_DIR}/melayurveda_schema_only.sql"
GLOBALS_FILE="${DUMP_DIR}/postgres_globals.sql"

# 1A. Plain SQL gzipped dump (directly compatible with scripts/restore-db.sh)
run_pg_dump \
  --format=plain \
  --clean \
  --if-exists \
  --no-owner \
  --no-privileges \
  | gzip -9 > "${SQL_GZ_FILE}"
chmod 600 "${SQL_GZ_FILE}"
(cd "${DUMP_DIR}" && calc_sha256 "melayurveda_full.sql.gz" > "melayurveda_full.sql.gz.sha256")
chmod 600 "${SQL_GZ_FILE}.sha256"

# 1B. Binary custom archive dump (supports fast parallel or single-table pg_restore)
run_pg_dump \
  --format=custom \
  --compress=9 \
  --no-owner \
  --no-privileges \
  > "${CUSTOM_DUMP_FILE}"
chmod 600 "${CUSTOM_DUMP_FILE}"

# 1C. Schema-only DDL snapshot
run_pg_dump \
  --schema-only \
  --no-owner \
  --no-privileges \
  > "${SCHEMA_FILE}"
chmod 600 "${SCHEMA_FILE}"

# 1D. Cluster globals (roles/grants); fallback cleanly if non-superuser
if run_pg_dumpall --globals-only > "${GLOBALS_FILE}" 2>/dev/null; then
  chmod 600 "${GLOBALS_FILE}"
else
  run_pg_dumpall --roles-only --no-role-passwords > "${GLOBALS_FILE}" 2>/dev/null || \
    echo "-- Skipped globals dump: current DB user lacks superuser privilege for pg_authid" > "${GLOBALS_FILE}"
  chmod 600 "${GLOBALS_FILE}"
fi

echo "  -> Saved: 01_database_full_dump/melayurveda_full.sql.gz ($(du -h "${SQL_GZ_FILE}" | cut -f1))"
echo "  -> Saved: 01_database_full_dump/melayurveda_full.dump ($(du -h "${CUSTOM_DUMP_FILE}" | cut -f1))"
echo "  -> Saved: 01_database_full_dump/melayurveda_schema_only.sql"
echo "  -> Saved: 01_database_full_dump/postgres_globals.sql"
echo ""

# ------------------------------------------------------------------------------
# PHASE 2: Per-Table Live Dataset Exports (02_live_dataset_tables/)
# ------------------------------------------------------------------------------
echo "[STEP 2/5] Exporting every live table to CSV (and JSON)..."

mapfile -t TABLES < <(
  run_psql -t -A -c \
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename;"
)

if [ "${#TABLES[@]}" -eq 0 ]; then
  echo "[ERROR] No tables found in schema 'public' of database '${POSTGRES_DB}'!"
  exit 1
fi

ROW_COUNTS_FILE="${VERIFY_DIR}/table_row_counts.txt"
{
  printf "%-32s | %-28s | %12s | %12s | %12s | %s\n" \
    "TABLE_NAME" "DOMAIN_FOLDER" "DB_ROWS" "JSON_ROWS" "CSV_BYTES" "STATUS"
  printf "%-32s-+-%-28s-+-%12s-+-%12s-+-%12s-+-%s\n" \
    "--------------------------------" "----------------------------" "------------" "------------" "------------" "------"
} > "${ROW_COUNTS_FILE}"

TOTAL_TABLES=0
TOTAL_ROWS=0
MISMATCH_COUNT=0

for TABLE in "${TABLES[@]}"; do
  [ -z "${TABLE}" ] && continue
  TOTAL_TABLES=$((TOTAL_TABLES + 1))

  DOMAIN="$(get_table_domain "${TABLE}")"
  CSV_PATH="${CSV_DIR}/${DOMAIN}/${TABLE}.csv"
  JSON_PATH="${JSON_DIR}/${TABLE}.json"

  # Query exact live row count
  DB_ROWS="$(run_psql -t -A -c "SELECT COUNT(*) FROM public.\"${TABLE}\";" | tr -d '[:space:]')"
  TOTAL_ROWS=$((TOTAL_ROWS + DB_ROWS))

  # Export CSV (UTF-8 with header)
  run_psql -c "COPY (SELECT * FROM public.\"${TABLE}\") TO STDOUT WITH (FORMAT csv, HEADER true, ENCODING 'UTF8')" > "${CSV_PATH}"
  chmod 600 "${CSV_PATH}"
  CSV_BYTES="$(wc -c < "${CSV_PATH}" | tr -d '[:space:]')"

  # Export JSON array in O(1) memory via row_to_json (one JSON object per line)
  JSON_ROWS="N/A"
  STATUS="OK"
  if [ "${INCLUDE_JSON}" = "true" ]; then
    RAW_JSONL_TMP="${JSON_PATH}.tmp.jsonl"
    run_psql -t -A -c "SELECT row_to_json(t) FROM public.\"${TABLE}\" t;" > "${RAW_JSONL_TMP}"
    JSON_ROWS="$(wc -l < "${RAW_JSONL_TMP}" | tr -d '[:space:]')"

    awk '
      BEGIN { print "[" }
      NR > 1 { print "," }
      { printf "  %s", $0 }
      END { if (NR > 0) print ""; print "]" }
    ' "${RAW_JSONL_TMP}" > "${JSON_PATH}"
    rm -f "${RAW_JSONL_TMP}"
    chmod 600 "${JSON_PATH}"

    if [ "${JSON_ROWS}" -ne "${DB_ROWS}" ]; then
      # Re-check note: live writes occurring between COUNT(*) and COPY can differ by delta
      STATUS="LIVE_DELTA"
      MISMATCH_COUNT=$((MISMATCH_COUNT + 1))
    fi
  fi

  if [ "${CSV_BYTES}" -eq 0 ]; then
    echo "[ERROR] CSV export produced 0 bytes for table '${TABLE}' (${CSV_PATH})!"
    exit 1
  fi

  printf "%-32s | %-28s | %12s | %12s | %12s | %s\n" \
    "${TABLE}" "${DOMAIN}" "${DB_ROWS}" "${JSON_ROWS}" "${CSV_BYTES}" "${STATUS}" >> "${ROW_COUNTS_FILE}"
done

{
  printf "%-32s-+-%-28s-+-%12s-+-%12s-+-%12s-+-%s\n" \
    "--------------------------------" "----------------------------" "------------" "------------" "------------" "------"
  printf "%-32s | %-28s | %12s | %12s | %12s | %s\n" \
    "TOTAL (${TOTAL_TABLES} tables)" "all_domains" "${TOTAL_ROWS}" "-" "-" "COMPLETE"
} >> "${ROW_COUNTS_FILE}"

echo "  -> Exported ${TOTAL_TABLES} tables (${TOTAL_ROWS} total rows) to 02_live_dataset_tables/"
echo ""

# ------------------------------------------------------------------------------
# PHASE 3: Live Config, Nginx, SSL & Git State (03_live_config_and_ssl/)
# ------------------------------------------------------------------------------
echo "[STEP 3/5] Copying live environment config, Nginx, SSL certificates & Git state..."

COPIED_ENV=false
if [ -f "${APP_DIR}/.env" ]; then
  cp "${APP_DIR}/.env" "${CONFIG_DIR}/env.production.backup"
  chmod 600 "${CONFIG_DIR}/env.production.backup"
  COPIED_ENV=true
  echo "  -> Copied .env -> 03_live_config_and_ssl/env.production.backup"
else
  echo "  -> [NOTE] ${APP_DIR}/.env not found (skipped)."
fi

if [ -f "${APP_DIR}/docker-compose.prod.yml" ]; then
  cp "${APP_DIR}/docker-compose.prod.yml" "${CONFIG_DIR}/docker-compose.prod.yml"
  chmod 600 "${CONFIG_DIR}/docker-compose.prod.yml"
fi

if [ -f "${APP_DIR}/docker/nginx/nginx.conf" ]; then
  cp "${APP_DIR}/docker/nginx/nginx.conf" "${CONFIG_DIR}/nginx/nginx.conf"
  chmod 600 "${CONFIG_DIR}/nginx/nginx.conf"
fi

if [ -f "${APP_DIR}/docker/nginx/nginx-ssl.conf" ]; then
  cp "${APP_DIR}/docker/nginx/nginx-ssl.conf" "${CONFIG_DIR}/nginx/nginx-ssl.conf"
  chmod 600 "${CONFIG_DIR}/nginx/nginx-ssl.conf"
fi

COPIED_SSL=false
if [ -d "/etc/letsencrypt" ] && [ -r "/etc/letsencrypt" ]; then
  if tar -czf "${CONFIG_DIR}/letsencrypt_ssl.tar.gz" -C /etc letsencrypt 2>/dev/null; then
    chmod 600 "${CONFIG_DIR}/letsencrypt_ssl.tar.gz"
    COPIED_SSL=true
    echo "  -> Archived /etc/letsencrypt -> 03_live_config_and_ssl/letsencrypt_ssl.tar.gz"
  else
    echo "  -> [WARN] Could not fully read /etc/letsencrypt (run with sudo to include SSL keys)."
    rm -f "${CONFIG_DIR}/letsencrypt_ssl.tar.gz"
  fi
else
  echo "  -> [NOTE] /etc/letsencrypt not present or not readable (skipped)."
fi

{
  echo "Captured At (UTC): ${ISO_TIMESTAMP}"
  echo "Hostname         : $(hostname 2>/dev/null || echo 'unknown')"
  echo "App Directory    : ${APP_DIR}"
  if command -v git >/dev/null 2>&1 && [ -d "${APP_DIR}/.git" ]; then
    echo "Git Branch       : $(git -C "${APP_DIR}" rev-parse --abbrev-ref HEAD 2>/dev/null || echo 'unknown')"
    echo "Git Commit SHA   : $(git -C "${APP_DIR}" rev-parse HEAD 2>/dev/null || echo 'unknown')"
    echo "Last Commit      : $(git -C "${APP_DIR}" log -1 --oneline 2>/dev/null || echo 'unknown')"
    echo "--- git status --short ---"
    git -C "${APP_DIR}" status --short 2>/dev/null || true
  else
    echo "Git Info         : Not a git repository or git unavailable"
  fi
} > "${CONFIG_DIR}/git_state.txt"
chmod 600 "${CONFIG_DIR}/git_state.txt"
echo ""

# ------------------------------------------------------------------------------
# PHASE 4: Integrity Verification, Manifest & SHA-256 Checksums
# ------------------------------------------------------------------------------
echo "[STEP 4/5] Running dump integrity checks & generating SHA-256 manifest..."

# 4A. Verify gzip integrity & minimum SQL size
if ! gunzip -t "${SQL_GZ_FILE}"; then
  echo "[ERROR] Gzip verification FAILED for ${SQL_GZ_FILE}!"
  exit 1
fi
UNCOMPRESSED_SQL_BYTES="$(gunzip -c "${SQL_GZ_FILE}" | wc -c | tr -d '[:space:]')"
if [ "${UNCOMPRESSED_SQL_BYTES}" -lt 512 ]; then
  echo "[ERROR] SQL dump unexpectedly small (${UNCOMPRESSED_SQL_BYTES} bytes)!"
  exit 1
fi
echo "  -> [OK] melayurveda_full.sql.gz valid gzip (${UNCOMPRESSED_SQL_BYTES} uncompressed bytes)"

# 4B. Verify PostgreSQL custom binary dump TOC
if ! run_pg_restore_list "${CUSTOM_DUMP_FILE}"; then
  echo "[ERROR] pg_restore --list verification FAILED for ${CUSTOM_DUMP_FILE}!"
  exit 1
fi
echo "  -> [OK] melayurveda_full.dump valid PostgreSQL custom archive"

# 4C. Write JSON manifest
SNAPSHOT_SIZE_PRETTY="$(du -sh "${SNAPSHOT_DIR}" | cut -f1)"
ESCAPED_PG_VERSION="$(printf '%s' "${PG_VERSION}" | sed 's/\\/\\\\/g; s/"/\\"/g')"

# Normalize boolean flag for valid JSON manifest output
if [ "${INCLUDE_JSON}" = "true" ]; then
  INCLUDE_JSON_BOOL="true"
else
  INCLUDE_JSON_BOOL="false"
fi

cat > "${VERIFY_DIR}/backup_manifest.json" <<EOF
{
  "snapshotName": "${SNAPSHOT_NAME}",
  "createdAtUtc": "${ISO_TIMESTAMP}",
  "connectionMode": "${CONN_MODE}",
  "databaseName": "${POSTGRES_DB}",
  "databaseUser": "${POSTGRES_USER}",
  "postgresVersion": "${ESCAPED_PG_VERSION}",
  "liveDatabaseSize": "${DB_SIZE_PRETTY}",
  "snapshotFolderSize": "${SNAPSHOT_SIZE_PRETTY}",
  "totalTablesExported": ${TOTAL_TABLES},
  "totalRowsCaptured": ${TOTAL_ROWS},
  "includeJsonExports": ${INCLUDE_JSON_BOOL},
  "copiedEnvFile": ${COPIED_ENV},
  "copiedSslArchive": ${COPIED_SSL},
  "verification": {
    "sqlGzipValid": true,
    "sqlUncompressedBytes": ${UNCOMPRESSED_SQL_BYTES},
    "customDumpTocValid": true,
    "tableLiveDeltaCount": ${MISMATCH_COUNT}
  }
}
EOF
chmod 600 "${VERIFY_DIR}/backup_manifest.json"

# 4D. Generate and self-verify SHA-256 checksums for every file in snapshot
CHECKSUM_FILE="${VERIFY_DIR}/SHA256SUMS.txt"
(
  cd "${SNAPSHOT_DIR}"
  find . -type f ! -path "./04_verification_and_manifest/SHA256SUMS.txt" | sort | while IFS= read -r relpath; do
    calc_sha256 "${relpath#./}"
  done > "${CHECKSUM_FILE}"
  verify_sha256 "04_verification_and_manifest/SHA256SUMS.txt" >/dev/null
)
chmod 600 "${CHECKSUM_FILE}"
echo "  -> [OK] SHA256SUMS.txt generated and verified across all snapshot files"
echo ""

# ------------------------------------------------------------------------------
# PHASE 5: Package Downloadable Archive (.tar.gz + optional AES-256 encryption)
# ------------------------------------------------------------------------------
ARCHIVE_PATH="${SNAPSHOT_ROOT}/${SNAPSHOT_NAME}.tar.gz"
ENCRYPTED_PATH="${ARCHIVE_PATH}.enc"

if [ "${CREATE_ARCHIVE}" = "true" ]; then
  echo "[STEP 5/5] Packaging snapshot folder into downloadable archive..."
  tar -czf "${ARCHIVE_PATH}" -C "${SNAPSHOT_ROOT}" "${SNAPSHOT_NAME}"
  chmod 600 "${ARCHIVE_PATH}"
  (cd "${SNAPSHOT_ROOT}" && calc_sha256 "${SNAPSHOT_NAME}.tar.gz" > "${SNAPSHOT_NAME}.tar.gz.sha256")
  chmod 600 "${ARCHIVE_PATH}.sha256"
  echo "  -> Archive Ready : ${ARCHIVE_PATH} ($(du -h "${ARCHIVE_PATH}" | cut -f1))"
  echo "  -> Archive Hash  : $(cat "${ARCHIVE_PATH}.sha256")"

  if [ "${ENCRYPT_BACKUP}" = "true" ]; then
    if ! command -v openssl >/dev/null 2>&1; then
      echo "[ERROR] ENCRYPT_BACKUP=true requested, but openssl is not installed."
      exit 1
    fi
    if [ -n "${BACKUP_ENCRYPTION_PASSPHRASE:-}" ]; then
      openssl enc -aes-256-cbc -pbkdf2 -salt -in "${ARCHIVE_PATH}" -out "${ENCRYPTED_PATH}" -pass env:BACKUP_ENCRYPTION_PASSPHRASE
    else
      echo "[INFO] Enter encryption passphrase for ${ENCRYPTED_PATH}:"
      openssl enc -aes-256-cbc -pbkdf2 -salt -in "${ARCHIVE_PATH}" -out "${ENCRYPTED_PATH}"
    fi
    chmod 600 "${ENCRYPTED_PATH}"
    (cd "${SNAPSHOT_ROOT}" && calc_sha256 "${SNAPSHOT_NAME}.tar.gz.enc" > "${SNAPSHOT_NAME}.tar.gz.enc.sha256")
    chmod 600 "${ENCRYPTED_PATH}.sha256"
    echo "  -> Encrypted File: ${ENCRYPTED_PATH} ($(du -h "${ENCRYPTED_PATH}" | cut -f1))"
  fi
else
  echo "[STEP 5/5] Skipping archive packaging (CREATE_ARCHIVE=false)."
fi

echo ""
echo "=============================================================================="
echo " [SUCCESS] LIVE DATASET SNAPSHOT VERIFIED & COMPLETE"
echo "=============================================================================="
echo " Snapshot Folder : ${SNAPSHOT_DIR}"
echo " Tables / Rows   : ${TOTAL_TABLES} tables | ${TOTAL_ROWS} rows"
echo " Row Count Report: ${ROW_COUNTS_FILE}"
if [ "${CREATE_ARCHIVE}" = "true" ]; then
  echo " Download Archive: ${ARCHIVE_PATH}"
fi
if [ "${MISMATCH_COUNT}" -gt 0 ]; then
  echo " [NOTE] ${MISMATCH_COUNT} table(s) had LIVE_DELTA (normal if users wrote rows mid-export;"
  echo "        01_database_full_dump/ is always a 100% transactionally consistent snapshot)."
fi
echo ""
echo " IMPORTANT: Copy the archive off-server to a NON-GIT local folder (e.g. D:\\Mel-ayurveda-backups\\)."
echo "=============================================================================="
