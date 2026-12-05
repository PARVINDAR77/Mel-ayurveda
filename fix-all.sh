#!/bin/bash
set -e

DOMAIN="melayurveda.cloud"
EMAIL="admin@melayurveda.cloud"
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "${APP_DIR}"

echo "=========================================================="
echo "🚀 MELAYURVEDA CRM - HARDENED DEPLOY & SSL SETUP"
echo "🌐 Domain: https://${DOMAIN}"
echo "=========================================================="

# Helper to generate 64-char hex secret
gen_secret() {
    if command -v openssl >/dev/null 2>&1; then
        openssl rand -hex 32
    else
        head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'
    fi
}

# Helper to set/replace a key in .env cleanly
upsert_env_key() {
    local key="$1"
    local val="$2"
    if grep -qE "^${key}=" .env; then
        sed -i "s|^${key}=.*|${key}=${val}|" .env
    else
        printf '\n%s=%s\n' "${key}" "${val}" >> .env
    fi
}

# 1. Pull latest code from GitHub (and re-exec newly pulled fix-all.sh once so updates apply immediately)
if [ "${FIX_ALL_REEXEC:-0}" != "1" ]; then
    echo "📥 1/7 Pulling latest production code from GitHub..."
    git fetch origin main
    git reset --hard origin/main
    chmod +x *.sh docker/*.sh scripts/*.sh 2>/dev/null || true
    export FIX_ALL_REEXEC=1
    exec bash "${APP_DIR}/fix-all.sh" "$@"
fi

# 2. Make all deployment scripts executable
chmod +x *.sh docker/*.sh scripts/*.sh 2>/dev/null || true

# 3. Ensure .env exists & harden cryptographic secrets WITHOUT breaking existing Postgres volume
echo "🔐 2/7 Verifying production .env and cryptographic secrets..."
if [ ! -f .env ]; then
    echo "⚙️ Creating production .env from .env.production.example..."
    cp .env.production.example .env
fi

# Strip accidental CRLF from .env
sed -i 's/\r$//' .env 2>/dev/null || true

# Detect whether PostgreSQL data volume already exists
PG_VOLUME_EXISTS=false
if docker volume inspect melayurveda_postgres_prod_data >/dev/null 2>&1; then
    PG_VOLUME_EXISTS=true
fi

CURRENT_PG_PASS="$(grep -E '^POSTGRES_PASSWORD=' .env | head -n1 | cut -d'=' -f2- | tr -d '[:space:]' || true)"
if [ "${PG_VOLUME_EXISTS}" = true ]; then
    # NEVER alter an existing POSTGRES_PASSWORD / POSTGRES_USER / POSTGRES_DB when DB volume already exists!
    if [ -z "${CURRENT_PG_PASS}" ]; then
        echo "⚠️ Existing PostgreSQL volume detected with empty POSTGRES_PASSWORD in .env; preserving default."
        upsert_env_key "POSTGRES_PASSWORD" "melayurveda_secure_pass_2026"
    else
        echo "✅ Existing PostgreSQL volume & credentials in .env preserved intact."
    fi
elif [ -z "${CURRENT_PG_PASS}" ] || echo "${CURRENT_PG_PASS}" | grep -qE '^GENERATE_'; then
    NEW_PG_PASS="$(gen_secret)"
    upsert_env_key "POSTGRES_PASSWORD" "${NEW_PG_PASS}"
    echo "✅ Generated strong random POSTGRES_PASSWORD for fresh PostgreSQL volume."
fi

CURRENT_JWT_ACCESS="$(grep -E '^JWT_ACCESS_SECRET=' .env | head -n1 | cut -d'=' -f2- | tr -d '[:space:]' || true)"
if [ -z "${CURRENT_JWT_ACCESS}" ] || [ "${#CURRENT_JWT_ACCESS}" -lt 32 ] || echo "${CURRENT_JWT_ACCESS}" | grep -qE '^(GENERATE_|melayurveda_jwt_|dev_jwt_)'; then
    upsert_env_key "JWT_ACCESS_SECRET" "$(gen_secret)"
    echo "✅ Generated strong 64-char random JWT_ACCESS_SECRET."
fi

CURRENT_JWT_REFRESH="$(grep -E '^JWT_REFRESH_SECRET=' .env | head -n1 | cut -d'=' -f2- | tr -d '[:space:]' || true)"
if [ -z "${CURRENT_JWT_REFRESH}" ] || [ "${#CURRENT_JWT_REFRESH}" -lt 32 ] || echo "${CURRENT_JWT_REFRESH}" | grep -qE '^(GENERATE_|melayurveda_jwt_|dev_jwt_)'; then
    upsert_env_key "JWT_REFRESH_SECRET" "$(gen_secret)"
    echo "✅ Generated strong 64-char random JWT_REFRESH_SECRET."
fi

CURRENT_ADMIN_PASS="$(grep -E '^INITIAL_ADMIN_PASSWORD=' .env | head -n1 | cut -d'=' -f2- | tr -d '[:space:]' || true)"
if [ -z "${CURRENT_ADMIN_PASS}" ] || echo "${CURRENT_ADMIN_PASS}" | grep -qE '^GENERATE_'; then
    NEW_ADMIN_PASS="Mel@$(gen_secret | cut -c1-16)!"
    upsert_env_key "INITIAL_ADMIN_PASSWORD" "${NEW_ADMIN_PASS}"
    echo "✅ Generated strong INITIAL_ADMIN_PASSWORD in .env (used only on brand-new DB seed)."
fi

chmod 600 .env 2>/dev/null || true

# 4. Open Firewall Ports 80 and 443
echo "🛡️ 3/7 Unlocking Firewall for HTTP (80) & HTTPS (443)..."
iptables -I INPUT -p tcp --dport 80 -j ACCEPT 2>/dev/null || true
iptables -I INPUT -p tcp --dport 443 -j ACCEPT 2>/dev/null || true

if command -v firewall-cmd >/dev/null 2>&1; then
    firewall-cmd --permanent --add-port=80/tcp 2>/dev/null || true
    firewall-cmd --permanent --add-port=443/tcp 2>/dev/null || true
    firewall-cmd --permanent --add-service=http 2>/dev/null || true
    firewall-cmd --permanent --add-service=https 2>/dev/null || true
    firewall-cmd --reload 2>/dev/null || true
fi

if command -v ufw >/dev/null 2>&1; then
    ufw allow 80/tcp 2>/dev/null || true
    ufw allow 443/tcp 2>/dev/null || true
fi

# 5. Stop running services to free ports for SSL verification
echo "🛑 4/7 Stopping running containers and freeing port 80..."
docker compose -f docker-compose.prod.yml down --remove-orphans 2>/dev/null || true
systemctl stop httpd apache2 nginx 2>/dev/null || true
fuser -k 80/tcp 2>/dev/null || true
fuser -k 443/tcp 2>/dev/null || true

# 6. Provision or Verify SSL Certificate (apex + www with graceful apex fallback)
echo "📜 5/7 Checking Let's Encrypt SSL Certificate..."
mkdir -p /etc/letsencrypt /var/lib/letsencrypt

if [ ! -f "/etc/letsencrypt/live/${DOMAIN}/fullchain.pem" ]; then
    echo "🔑 Generating trusted Let's Encrypt SSL certificate for ${DOMAIN} & www.${DOMAIN}..."
    docker run --rm -p 80:80 \
      -v /etc/letsencrypt:/etc/letsencrypt \
      -v /var/lib/letsencrypt:/var/lib/letsencrypt \
      certbot/certbot certonly \
      --standalone \
      -d "${DOMAIN}" -d "www.${DOMAIN}" \
      --agree-tos \
      --email "${EMAIL}" \
      --non-interactive || \
    docker run --rm -p 80:80 \
      -v /etc/letsencrypt:/etc/letsencrypt \
      -v /var/lib/letsencrypt:/var/lib/letsencrypt \
      certbot/certbot certonly \
      --standalone \
      -d "${DOMAIN}" \
      --agree-tos \
      --email "${EMAIL}" \
      --non-interactive || true
fi

# Activate SSL Nginx Configuration & Idempotent Weekly Renewal Cron
if [ -f "/etc/letsencrypt/live/${DOMAIN}/fullchain.pem" ]; then
    echo "🔒 Certificate found! Activating HTTPS / SSL in Nginx..."
    cp docker/nginx/nginx-ssl.conf docker/nginx/nginx.conf

    CRON_TAG="# melayurveda-certbot-renew"
    CRON_CMD="0 3 * * 0 docker run --rm -v /etc/letsencrypt:/etc/letsencrypt -v melayurveda_certbot_www:/var/www/certbot certbot/certbot renew --webroot -w /var/www/certbot --quiet && docker compose -f ${APP_DIR}/docker-compose.prod.yml exec -T nginx nginx -s reload >/dev/null 2>&1 ${CRON_TAG}"
    if command -v crontab >/dev/null 2>&1; then
        (crontab -l 2>/dev/null | grep -v "${CRON_TAG}" ; echo "${CRON_CMD}") | crontab - || true
        echo "✅ Weekly automated SSL renewal cron verified."
    fi
else
    echo "⚠️ Certificate not found yet; running on Port 80 HTTP proxy."
fi

# 7. Build and Launch Full Docker Stack
echo "🚀 6/7 Building and launching all CRM containers..."
docker compose -f docker-compose.prod.yml up -d --build

echo "⏳ 7/7 Waiting 20 seconds for PostgreSQL & NestJS API health checks..."
sleep 20

echo ""
echo "=========================================================="
echo "📊 CONTAINER STATUS:"
echo "=========================================================="
docker compose -f docker-compose.prod.yml ps

echo ""
echo "=========================================================="
echo "📜 BACKEND API LIVE LOGS (Last 40 lines):"
echo "=========================================================="
docker compose -f docker-compose.prod.yml logs --tail=40 backend

echo ""
echo "=========================================================="
echo "🎉 DEPLOYMENT FINISHED!"
echo "🌐 HTTPS Portal: https://${DOMAIN}"
echo "🔐 Credentials: Stored securely in ${APP_DIR}/.env (never echoed)"
echo "=========================================================="
