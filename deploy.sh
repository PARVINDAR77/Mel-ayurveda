#!/bin/bash
set -e

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "${APP_DIR}"

echo "=========================================================="
echo "🌿 MELAYURVEDA ENTERPRISE CRM - PRODUCTION DEPLOY"
echo "=========================================================="

gen_secret() {
    if command -v openssl >/dev/null 2>&1; then
        openssl rand -hex 32
    else
        head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'
    fi
}

upsert_env_key() {
    local key="$1"
    local val="$2"
    if grep -qE "^${key}=" .env; then
        sed -i "s|^${key}=.*|${key}=${val}|" .env
    else
        printf '\n%s=%s\n' "${key}" "${val}" >> .env
    fi
}

# 1. Detect & Install Docker if not present
if ! command -v docker &> /dev/null; then
    echo "📦 Docker not detected. Installing Docker automatically..."
    curl -fsSL https://get.docker.com -o get-docker.sh
    sh get-docker.sh
    systemctl enable --now docker
    rm -f get-docker.sh
fi

# 2. Detect & Install Docker Compose Plugin if not present
if ! docker compose version &> /dev/null; then
    echo "📦 Docker Compose plugin not found. Installing..."
    if command -v dnf &> /dev/null; then
        dnf install -y docker-compose-plugin || yum install -y docker-compose-plugin
    elif command -v apt-get &> /dev/null; then
        apt-get update && apt-get install -y docker-compose-plugin
    fi
fi

# 3. Create .env if not present & replace placeholder secrets
if [ ! -f .env ]; then
    echo "📄 Creating .env from production template..."
    cp .env.production.example .env
fi
sed -i 's/\r$//' .env 2>/dev/null || true

PG_VOLUME_EXISTS=false
if docker volume inspect melayurveda_postgres_prod_data >/dev/null 2>&1; then
    PG_VOLUME_EXISTS=true
fi

CURRENT_PG_PASS="$(grep -E '^POSTGRES_PASSWORD=' .env | head -n1 | cut -d'=' -f2- | tr -d '[:space:]' || true)"
if [ "${PG_VOLUME_EXISTS}" = true ]; then
    if [ -z "${CURRENT_PG_PASS}" ]; then
        upsert_env_key "POSTGRES_PASSWORD" "melayurveda_secure_pass_2026"
    fi
elif [ -z "${CURRENT_PG_PASS}" ] || echo "${CURRENT_PG_PASS}" | grep -qE '^GENERATE_'; then
    upsert_env_key "POSTGRES_PASSWORD" "$(gen_secret)"
fi

CURRENT_JWT_ACCESS="$(grep -E '^JWT_ACCESS_SECRET=' .env | head -n1 | cut -d'=' -f2- | tr -d '[:space:]' || true)"
if [ -z "${CURRENT_JWT_ACCESS}" ] || [ "${#CURRENT_JWT_ACCESS}" -lt 32 ] || echo "${CURRENT_JWT_ACCESS}" | grep -qE '^(GENERATE_|melayurveda_jwt_|dev_jwt_)'; then
    upsert_env_key "JWT_ACCESS_SECRET" "$(gen_secret)"
fi

CURRENT_JWT_REFRESH="$(grep -E '^JWT_REFRESH_SECRET=' .env | head -n1 | cut -d'=' -f2- | tr -d '[:space:]' || true)"
if [ -z "${CURRENT_JWT_REFRESH}" ] || [ "${#CURRENT_JWT_REFRESH}" -lt 32 ] || echo "${CURRENT_JWT_REFRESH}" | grep -qE '^(GENERATE_|melayurveda_jwt_|dev_jwt_)'; then
    upsert_env_key "JWT_REFRESH_SECRET" "$(gen_secret)"
fi

CURRENT_APP_ENC_KEY="$(grep -E '^APP_ENCRYPTION_KEY=' .env | head -n1 | cut -d'=' -f2- | tr -d '[:space:]' || true)"
if [ -z "${CURRENT_APP_ENC_KEY}" ] || [ "${#CURRENT_APP_ENC_KEY}" -lt 32 ] || echo "${CURRENT_APP_ENC_KEY}" | grep -qE '^GENERATE_'; then
    upsert_env_key "APP_ENCRYPTION_KEY" "$(gen_secret)"
fi

CURRENT_ADMIN_PASS="$(grep -E '^INITIAL_ADMIN_PASSWORD=' .env | head -n1 | cut -d'=' -f2- | tr -d '[:space:]' || true)"
if [ -z "${CURRENT_ADMIN_PASS}" ] || echo "${CURRENT_ADMIN_PASS}" | grep -qE '^GENERATE_'; then
    upsert_env_key "INITIAL_ADMIN_PASSWORD" "Mel@$(gen_secret | cut -c1-16)!"
fi
chmod 600 .env 2>/dev/null || true

# 4. Preserve HTTPS SSL Nginx config automatically when Let's Encrypt cert exists
if [ -f "/etc/letsencrypt/live/melayurveda.cloud/fullchain.pem" ]; then
    upsert_env_key "NGINX_CONF_FILE" "./docker/nginx/nginx-ssl.conf"
    echo "🔒 Detected existing SSL certificate — pinning NGINX_CONF_FILE=./docker/nginx/nginx-ssl.conf"
fi

# 5. Make scripts executable
chmod +x docker/backend-entrypoint.sh setup-ssl.sh fix-all.sh scripts/*.sh 2>/dev/null || true

# 6. Build and launch multi-container stack
echo "🚀 Building and starting Melayurveda CRM containers..."
docker compose -f docker-compose.prod.yml down --remove-orphans 2>/dev/null || true
docker compose -f docker-compose.prod.yml up -d --build

echo "⏳ Waiting 15 seconds for PostgreSQL and API health checks..."
sleep 15

# 6. Verify container status
docker compose -f docker-compose.prod.yml ps

echo ""
echo "=========================================================="
echo "🎉 MELAYURVEDA CRM IS NOW RUNNING!"
echo "🌐 URL: https://melayurveda.cloud"
echo ""
echo "🔒 TO ACTIVATE HTTPS (GREEN PADLOCK SSL), RUN:"
echo "   ./setup-ssl.sh"
echo ""
echo "🔐 Admin credentials are stored securely in ${APP_DIR}/.env"
echo "=========================================================="
