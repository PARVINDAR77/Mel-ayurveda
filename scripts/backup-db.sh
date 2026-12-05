#!/usr/bin/env bash
# ==============================================================================
# MELAYURVEDA CRM - AUTOMATED DATABASE BACKUP SCRIPT
# Supports both Docker production container (melayurveda_postgres_prod) and direct psql.
# Creates timestamped, gzipped, verified, checksummed PostgreSQL dumps (--clean --if-exists).
# ==============================================================================

set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# Load .env variables cleanly if present
if [ -f "${APP_DIR}/.env" ]; then
  set -a
  # shellcheck disable=SC1090
  source <(sed 's/\r$//' "${APP_DIR}/.env" | grep -E '^[A-Za-z_][A-Za-z0-9_]*=' || true)
  set +a
fi

# Configuration
BACKUP_DIR="${BACKUP_DIR:-/var/backups/melayurveda_crm}"
TIMESTAMP="$(date +'%Y%m%d_%H%M%S')"
BACKUP_FILENAME="melayurveda_backup_${TIMESTAMP}.sql.gz"
BACKUP_PATH="${BACKUP_DIR}/${BACKUP_FILENAME}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"

POSTGRES_CONTAINER="${POSTGRES_CONTAINER:-melayurveda_postgres_prod}"
POSTGRES_HOST="${POSTGRES_HOST:-127.0.0.1}"
POSTGRES_PORT="${POSTGRES_PORT:-5433}"
POSTGRES_USER="${POSTGRES_USER:-melayurveda_user}"
POSTGRES_DB="${POSTGRES_DB:-melayurveda_crm}"

mkdir -p "${BACKUP_DIR}"

echo "[INFO] [$(date)] Starting Melayurveda CRM database backup..."
echo "[INFO] Destination: ${BACKUP_PATH}"

USE_DOCKER=false
if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' | grep -qx "${POSTGRES_CONTAINER}"; then
  USE_DOCKER=true
fi

if [ "${USE_DOCKER}" = true ]; then
  echo "[INFO] Mode: Docker container (${POSTGRES_CONTAINER}) / DB: ${POSTGRES_DB}"
  docker exec "${POSTGRES_CONTAINER}" pg_dump \
    -U "${POSTGRES_USER}" \
    -d "${POSTGRES_DB}" \
    --format=plain \
    --clean \
    --if-exists \
    --no-owner \
    --no-privileges \
    | gzip -9 > "${BACKUP_PATH}"
else
  echo "[INFO] Mode: Direct PostgreSQL (${POSTGRES_HOST}:${POSTGRES_PORT}) / DB: ${POSTGRES_DB}"
  if [ -z "${POSTGRES_PASSWORD:-}" ]; then
    echo "[ERROR] POSTGRES_PASSWORD is required when backing up outside Docker."
    exit 1
  fi
  PGPASSWORD="${POSTGRES_PASSWORD}" pg_dump \
    -h "${POSTGRES_HOST}" \
    -p "${POSTGRES_PORT}" \
    -U "${POSTGRES_USER}" \
    -d "${POSTGRES_DB}" \
    --format=plain \
    --clean \
    --if-exists \
    --no-owner \
    --no-privileges \
    | gzip -9 > "${BACKUP_PATH}"
fi

# Verify gzip integrity AND non-trivial uncompressed SQL size (> 512 bytes)
if ! gunzip -t "${BACKUP_PATH}"; then
  echo "[ERROR] Gzip integrity verification failed for ${BACKUP_PATH}!"
  rm -f "${BACKUP_PATH}"
  exit 1
fi

UNCOMPRESSED_BYTES="$(gunzip -c "${BACKUP_PATH}" | wc -c | tr -d ' ')"
if [ "${UNCOMPRESSED_BYTES}" -lt 512 ]; then
  echo "[ERROR] Backup SQL content unexpectedly small (${UNCOMPRESSED_BYTES} bytes). Aborting!"
  rm -f "${BACKUP_PATH}"
  exit 1
fi

# Generate SHA-256 checksum for tamper-proof verification
sha256sum "${BACKUP_PATH}" > "${BACKUP_PATH}.sha256"

BACKUP_SIZE="$(du -h "${BACKUP_PATH}" | cut -f1)"
echo "[SUCCESS] [$(date)] Backup verified! Compressed: ${BACKUP_SIZE} | Uncompressed SQL: ${UNCOMPRESSED_BYTES} bytes"
echo "[INFO] Checksum: $(cat "${BACKUP_PATH}.sha256")"

# Purge backups older than retention threshold
echo "[INFO] Purging backups older than ${RETENTION_DAYS} days..."
find "${BACKUP_DIR}" -name "melayurveda_backup_*.sql.gz*" -mtime +"${RETENTION_DAYS}" -delete

echo "[INFO] Backup process finished."
