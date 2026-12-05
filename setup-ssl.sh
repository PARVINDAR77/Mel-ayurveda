#!/bin/bash
set -e

DOMAIN="melayurveda.cloud"
EMAIL="admin@melayurveda.cloud"
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "${APP_DIR}"

echo "=========================================================="
echo "🔒 MELAYURVEDA CRM - AUTOMATED SSL / HTTPS ACTIVATION"
echo "🌐 Domain: https://${DOMAIN}"
echo "=========================================================="

mkdir -p /etc/letsencrypt /var/lib/letsencrypt

# 1. Unblock firewall for port 80 and 443
echo "🛡️ Unblocking firewall ports 80 & 443..."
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

# 2. Stop any service using port 80 temporarily
echo "🛑 Freeing port 80 for SSL verification..."
docker compose -f docker-compose.prod.yml stop nginx 2>/dev/null || true
systemctl stop httpd apache2 nginx 2>/dev/null || true
fuser -k 80/tcp 2>/dev/null || true
fuser -k 443/tcp 2>/dev/null || true

# 3. Run Certbot to generate the Let's Encrypt SSL certificate (apex + www with fallback)
echo "📜 Generating trusted Let's Encrypt SSL certificate for ${DOMAIN} & www.${DOMAIN}..."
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

# 4. Verify certificates exist
if [ ! -f "/etc/letsencrypt/live/${DOMAIN}/fullchain.pem" ]; then
    echo "❌ SSL Certificate generation failed. Let's Encrypt could not verify ${DOMAIN}."
    echo "Starting in HTTP mode on port 80..."
    docker compose -f docker-compose.prod.yml up -d
    exit 1
fi

echo "✅ Trusted SSL Certificate verified at /etc/letsencrypt/live/${DOMAIN}/"

# 5. Activate SSL Nginx configuration
echo "🔄 Activating SSL Nginx configuration on port 443..."
cp docker/nginx/nginx-ssl.conf docker/nginx/nginx.conf

# 6. Install idempotent weekly auto-renewal cron job
CRON_TAG="# melayurveda-certbot-renew"
CRON_CMD="0 3 * * 0 docker run --rm -v /etc/letsencrypt:/etc/letsencrypt -v melayurveda_certbot_www:/var/www/certbot certbot/certbot renew --webroot -w /var/www/certbot --quiet && docker compose -f ${APP_DIR}/docker-compose.prod.yml exec -T nginx nginx -s reload >/dev/null 2>&1 ${CRON_TAG}"
if command -v crontab >/dev/null 2>&1; then
    (crontab -l 2>/dev/null | grep -v "${CRON_TAG}" ; echo "${CRON_CMD}") | crontab - || true
    echo "✅ Weekly automated SSL renewal cron configured."
fi

# 7. Start all containers with SSL enabled
echo "🚀 Starting Nginx and CRM containers with SSL on port 443..."
docker compose -f docker-compose.prod.yml up -d

echo ""
echo "=========================================================="
echo "🎉 SUCCESS! HTTPS IS NOW FULLY ACTIVE WITH GREEN PADLOCK!"
echo "🌐 Secure URL: https://${DOMAIN}"
echo "=========================================================="
