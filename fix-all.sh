#!/bin/bash
set -e

DOMAIN="melayurveda.cloud"
EMAIL="admin@melayurveda.cloud"

echo "=========================================================="
echo "🚀 MELAYURVEDA CRM - ALL-IN-ONE SYSTEM REPAIR & SSL SETUP"
echo "🌐 Domain: https://${DOMAIN}"
echo "=========================================================="

# 1. Pull latest code from GitHub
echo "📥 1/6 Pulling latest production code from GitHub..."
git fetch origin main
git reset --hard origin/main

# 2. Make all deployment scripts executable
chmod +x *.sh docker/*.sh 2>/dev/null || true

# 3. Open Firewall Ports 80 and 443
echo "🛡️ 2/6 Unlocking Firewall for HTTP (80) & HTTPS (443)..."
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

# 4. Stop running services to free ports for SSL verification
echo "🛑 3/6 Stopping running containers and freeing port 80..."
docker compose -f docker-compose.prod.yml down --remove-orphans 2>/dev/null || true
systemctl stop httpd apache2 nginx 2>/dev/null || true
fuser -k 80/tcp 2>/dev/null || true
fuser -k 443/tcp 2>/dev/null || true

# 5. Provision or Verify SSL Certificate
echo "📜 4/6 Checking Let's Encrypt SSL Certificate..."
mkdir -p /etc/letsencrypt /var/lib/letsencrypt

if [ ! -f "/etc/letsencrypt/live/${DOMAIN}/fullchain.pem" ]; then
    echo "🔑 Generating trusted Let's Encrypt SSL certificate for ${DOMAIN}..."
    docker run --rm -p 80:80 \
      -v /etc/letsencrypt:/etc/letsencrypt \
      -v /var/lib/letsencrypt:/var/lib/letsencrypt \
      certbot/certbot certonly \
      --standalone \
      -d ${DOMAIN} \
      --agree-tos \
      --email ${EMAIL} \
      --non-interactive || true
fi

# 6. Activate SSL Nginx Configuration
if [ -f "/etc/letsencrypt/live/${DOMAIN}/fullchain.pem" ]; then
    echo "🔒 Certificate found! Activating HTTPS / SSL in Nginx..."
    cp docker/nginx/nginx-ssl.conf docker/nginx/nginx.conf
else
    echo "⚠️ Certificate not found yet; running on Port 80 HTTP proxy."
fi

# Ensure .env is populated with production defaults
if [ ! -f .env ]; then
    echo "⚙️ Creating default production .env..."
    cp .env.production.example .env 2>/dev/null || true
fi

# 7. Build and Launch Full Docker Stack
echo "🚀 5/6 Building and launching all CRM containers..."
docker compose -f docker-compose.prod.yml up -d --build

echo "⏳ 6/6 Waiting 20 seconds for PostgreSQL & NestJS API initialization..."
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
echo "🔑 Super Admin: admin@melayurveda.com / Melayurveda@Admin2026!"
echo "=========================================================="
