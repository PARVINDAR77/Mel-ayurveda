#!/bin/bash
set -e

DOMAIN="melayurveda.cloud"
EMAIL="admin@melayurveda.cloud"

echo "=========================================================="
echo "🔒 MELAYURVEDA CRM - AUTOMATED SSL / HTTPS ACTIVATION"
echo "🌐 Domain: https://${DOMAIN}"
echo "=========================================================="

mkdir -p /etc/letsencrypt /var/lib/letsencrypt

# 1. Stop Nginx container to free port 80 for ACME challenge
echo "🛑 Temporarily stopping Nginx gateway on port 80..."
docker compose -f docker-compose.prod.yml stop nginx 2>/dev/null || true

# 2. Run Certbot container in standalone mode
echo "📜 Requesting official Let's Encrypt certificate for ${DOMAIN}..."
docker run --rm -p 80:80 \
  -v /etc/letsencrypt:/etc/letsencrypt \
  -v /var/lib/letsencrypt:/var/lib/letsencrypt \
  certbot/certbot certonly \
  --standalone \
  -d ${DOMAIN} \
  --agree-tos \
  --email ${EMAIL} \
  --non-interactive

# 3. Verify certificates were generated
if [ ! -f "/etc/letsencrypt/live/${DOMAIN}/fullchain.pem" ]; then
    echo "❌ Certificate generation failed. Please ensure DNS points directly to this VPS."
    exit 1
fi

echo "✅ Certificate obtained successfully!"

# 4. Activate SSL Nginx configuration
echo "🔄 Activating SSL Nginx configuration..."
cp docker/nginx/nginx-ssl.conf docker/nginx/nginx.conf

# 5. Update .env for HTTPS and secure cookies
if [ -f .env ]; then
    sed -i 's|COOKIE_SECURE=.*|COOKIE_SECURE=true|g' .env 2>/dev/null || true
    sed -i 's|CORS_ORIGIN=.*|CORS_ORIGIN=https://melayurveda.cloud,https://www.melayurveda.cloud|g' .env 2>/dev/null || true
fi

# 6. Restart all containers with SSL enabled
echo "🚀 Starting all containers with SSL on port 443..."
docker compose -f docker-compose.prod.yml up -d

# 7. Add automated monthly renewal cron job
(crontab -l 2>/dev/null | grep -v "certbot" ; echo "0 3 1 * * docker run --rm -p 80:80 -v /etc/letsencrypt:/etc/letsencrypt certbot/certbot renew --quiet && cd $(pwd) && docker compose -f docker-compose.prod.yml restart nginx") | crontab - 2>/dev/null || true

echo ""
echo "=========================================================="
echo "🎉 SUCCESS! HTTPS IS NOW FULLY ACTIVE WITH GREEN PADLOCK!"
echo "🌐 Open CRM at: https://${DOMAIN}"
echo "🔑 Initial Admin: admin@melayurveda.com"
echo "=========================================================="
