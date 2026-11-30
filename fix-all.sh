#!/bin/bash
set -e

echo "=========================================================="
echo "🚀 MELAYURVEDA CRM - 1-STEP FULL REPAIR & SSL ACTIVATION"
echo "=========================================================="

# 1. Pull latest code from GitHub
echo "📥 Syncing latest code from GitHub..."
git fetch origin main
git reset --hard origin/main

# 2. Make scripts executable
chmod +x deploy.sh setup-ssl.sh fix-all.sh docker/backend-entrypoint.sh 2>/dev/null || true

# 3. Stop running containers to free ports
echo "🛑 Stopping running containers..."
docker compose -f docker-compose.prod.yml down --remove-orphans 2>/dev/null || true
systemctl stop httpd apache2 nginx 2>/dev/null || true
fuser -k 80/tcp 2>/dev/null || true

# 4. Generate SSL certificate if not already present
if [ ! -f "/etc/letsencrypt/live/melayurveda.cloud/fullchain.pem" ]; then
    echo "📜 Generating Let's Encrypt SSL certificate for melayurveda.cloud..."
    docker run --rm -p 80:80 \
      -v /etc/letsencrypt:/etc/letsencrypt \
      -v /var/lib/letsencrypt:/var/lib/letsencrypt \
      certbot/certbot certonly \
      --standalone \
      -d melayurveda.cloud \
      --agree-tos \
      -m admin@melayurveda.cloud \
      --non-interactive || true
fi

# 5. Activate SSL Nginx configuration if certificate exists
if [ -f "/etc/letsencrypt/live/melayurveda.cloud/fullchain.pem" ]; then
    echo "🔒 Activating HTTPS (Port 443) in Nginx..."
    cp docker/nginx/nginx-ssl.conf docker/nginx/nginx.conf
    sed -i 's|COOKIE_SECURE=.*|COOKIE_SECURE=true|g' .env 2>/dev/null || true
    sed -i 's|CORS_ORIGIN=.*|CORS_ORIGIN=https://melayurveda.cloud|g' .env 2>/dev/null || true
else
    echo "⚠️ SSL certificate not found yet, starting on standard HTTP port 80..."
fi

# 6. Build and launch all containers with the latest fixes
echo "🚀 Building and starting all containers..."
docker compose -f docker-compose.prod.yml up -d --build

echo "⏳ Waiting 20 seconds for database migrations and API to boot..."
sleep 20

# 7. Print container status and backend logs
echo ""
echo "=========================================================="
echo "📊 CONTAINER STATUS:"
docker compose -f docker-compose.prod.yml ps
echo ""
echo "📜 BACKEND LIVE LOGS:"
docker compose -f docker-compose.prod.yml logs --tail=25 backend
echo "=========================================================="
echo "🎉 CRM IS LIVE AT: https://melayurveda.cloud"
echo "🔑 Login: admin@melayurveda.com / Melayurveda@Admin2026!"
echo "=========================================================="
