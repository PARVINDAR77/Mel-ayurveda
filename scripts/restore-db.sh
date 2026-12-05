#!/usr/bin/env bash
# ==============================================================================
# MELAYURVEDA CRM - AUTOMATED DATABASE RESTORATION SCRIPT
# Supports Docker production container (melayurveda_postgres_prod) and direct psql.
# Restores gzipped PostgreSQL dump with checksum, gzip & safety guards.
# ==============================================================================

set -euo pipefail

if [ "$#" -ne 1 ]; then
  echo "Usage: $0 <path_to_backup.sql.gz>"
  exit 1
fi

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [ -f "${APP_DIR}/.env" ]; then
  set -a
  # shellcheck disable=SC1090
  source <(sed 's/\r$//' "${APP_DIR}/.env" | grep -E '^[A-Za-z_][A-Za-z0-9_]*=' || true)
  set +a
fi

BACKUP_FILE="$1"
POSTGRES_CONTAINER="${POSTGRES_CONTAINER:-melayurveda_postgres_prod}"
POSTGRES_HOST="${POSTGRES_HOST:-127.0.0.1}"
POSTGRES_PORT="${POSTGRES_PORT:-5433}"
POSTGRES_USER="${POSTGRES_USER:-melayurveda_user}"
POSTGRES_DB="${POSTGRES_DB:-melayurveda_crm}"

if [ ! -f "${BACKUP_FILE}" ]; then
  echo "[ERROR] Backup file not found: ${BACKUP_FILE}"
  exit 1
fi

# Verify gzip integrity
if ! gunzip -t "${BACKUP_FILE}"; then
  echo "[ERROR] Backup file failed gzip integrity check: ${BACKUP_FILE}"
  exit 1
fi

# Verify SHA-256 Checksum if file exists
if [ -f "${BACKUP_FILE}.sha256" ]; then
  echo "[INFO] Verifying SHA-256 checksum..."
  sha256sum -c "${BACKUP_FILE}.sha256"
  echo "[SUCCESS] Checksum verified."
else
  echo "[WARN] No checksum file found. Proceeding with caution..."
fi

echo "[WARNING] You are about to restore into database: ${POSTGRES_DB}"
echo "[WARNING] Existing data will be overwritten!"
if [ "${CONFIRM_RESTORE:-}" != "YES" ]; then
  read -r -p "Type CONFIRM_RESTORE to continue: " REPLY
  if [ "${REPLY}" != "CONFIRM_RESTORE" ]; then
    echo "[ABORTED] Restoration cancelled by operator."
    exit 1
  fi
fi

USE_DOCKER=false
if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' | grep -qx "${POSTGRES_CONTAINER}"; then
  USE_DOCKER=true
fi

if [ "${USE_DOCKER}" = true ]; then
  echo "[INFO] Mode: Docker container (${POSTGRES_CONTAINER})"
  docker exec "${POSTGRES_CONTAINER}" psql -U "${POSTGRES_USER}" -d postgres -c \
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${POSTGRES_DB}' AND pid <> pg_backend_pid();" || true

  echo "[INFO] Decompressing and applying SQL dump..."
  gunzip -c "${BACKUP_FILE}" | docker exec -i "${POSTGRES_CONTAINER}" psql \
    -U "${POSTGRES_USER}" \
    -d "${POSTGRES_DB}" \
    -v ON_ERROR_STOP=1 \
    --single-transaction

  RECORD_COUNT=$(docker exec "${POSTGRES_CONTAINER}" psql -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -t -c "SELECT COUNT(*) FROM leads;")
else
  echo "[INFO] Mode: Direct PostgreSQL (${POSTGRES_HOST}:${POSTGRES_PORT})"
  if [ -z "${POSTGRES_PASSWORD:-}" ]; then
    echo "[ERROR] POSTGRES_PASSWORD is required when restoring outside Docker."
    exit 1
  fi
  export PGPASSWORD="${POSTGRES_PASSWORD}"

  psql -h "${POSTGRES_HOST}" -p "${POSTGRES_PORT}" -U "${POSTGRES_USER}" -d postgres -c \
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${POSTGRES_DB}' AND pid <> pg_backend_pid();" || true

  echo "[INFO] Decompressing and applying SQL dump..."
  gunzip -c "${BACKUP_FILE}" | psql \
    -h "${POSTGRES_HOST}" \
    -p "${POSTGRES_PORT}" \
    -U "${POSTGRES_USER}" \
    -d "${POSTGRES_DB}" \
    -v ON_ERROR_STOP=1 \
    --single-transaction \
    --echo-errors

  RECORD_COUNT=$(psql -h "${POSTGRES_HOST}" -p "${POSTGRES_PORT}" -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -t -c "SELECT COUNT(*) FROM leads;")
fi

echo "[SUCCESS] Restoration complete. Total verified leads: $(echo "${RECORD_COUNT}" | tr -d ' ')"
