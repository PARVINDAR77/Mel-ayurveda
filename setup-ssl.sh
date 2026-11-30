#!/bin/bash
set -e

DOMAIN="melayurveda.cloud"
EMAIL="admin@melayurveda.cloud"

echo "=========================================================="
echo "🔒 MELAYURVEDA CRM - AUTOMATED SSL / HTTPS ACTIVATION"
echo "🌐 Domain: https://${DOMAIN}"
echo "=========================================================="

mkdir -p /etc/letsencrypt /var/lib/letsencrypt

# 1. Stop any service using port 80 temporarily
echo "🛑 Freeing port 80 for SSL verification..."
docker compose -f docker-compose.prod.yml stop nginx 2>/dev/null || true
systemctl stop httpd apache2 nginx 2>/dev/null || true
fuser -k 80/tcp 2>/dev/null || true

# 2. Run Certbot to generate the Let's Encrypt SSL certificate
echo "📜 Generating trusted Let's Encrypt SSL certificate for ${DOMAIN}..."
docker run --rm -p 80:80 \
  -v /etc/letsencrypt:/etc/letsencrypt \
  -v /var/lib/letsencrypt:/var/lib/letsencrypt \
  certbot/certbot certonly \
  --standalone \
  -d ${DOMAIN} \
  --agree-tos \
  --email ${EMAIL} \
  --non-interactive

# 3. Verify certificates exist
if [ ! -f "/etc/letsencrypt/live/${DOMAIN}/fullchain.pem" ]; then
    echo "❌ SSL Certificate generation failed. Let's Encrypt could not verify ${DOMAIN}."
    exit 1
fi

echo "✅ Trusted SSL Certificate verified at /etc/letsencrypt/live/${DOMAIN}/"

# 4. Activate SSL Nginx configuration
echo "🔄 Activating SSL Nginx configuration on port 443..."
cp docker/nginx/nginx-ssl.conf docker/nginx/nginx.conf

# 5. Update .env for HTTPS and secure cookies
if [ -f .env ]; then
    sed -i 's|COOKIE_SECURE=.*|COOKIE_SECURE=true|g' .env 2>/dev/null || true
    sed -i 's|CORS_ORIGIN=.*|CORS_ORIGIN=https://melayurveda.cloud|g' .env 2>/dev/null || true
fi

# 6. Start all containers with SSL enabled
echo "🚀 Starting Nginx and CRM containers with SSL on port 443..."
docker compose -f docker-compose.prod.yml up -d

echo ""
echo "=========================================================="
echo "🎉 SUCCESS! HTTPS IS NOW FULLY ACTIVE WITH GREEN PADLOCK!"
echo "🌐 Secure URL: https://${DOMAIN}"
echo "=========================================================="
