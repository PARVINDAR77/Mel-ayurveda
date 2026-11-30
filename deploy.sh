#!/bin/bash
set -e

echo "=========================================================="
echo "🌿 MELAYURVEDA ENTERPRISE CRM - 1-CLICK PRODUCTION DEPLOY"
echo "=========================================================="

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

# 3. Create .env if not present
if [ ! -f .env ]; then
    echo "📄 Creating .env from production template..."
    cp .env.production.example .env
fi

# 4. Make scripts executable
chmod +x docker/backend-entrypoint.sh 2>/dev/null || true
chmod +x setup-ssl.sh 2>/dev/null || true

# 5. Build and launch multi-container stack
echo "🚀 Building and starting Melayurveda CRM containers..."
docker compose -f docker-compose.prod.yml down --remove-orphans 2>/dev/null || true
docker compose -f docker-compose.prod.yml up -d --build

echo "⏳ Waiting 15 seconds for PostgreSQL and API to initialize..."
sleep 15

# 6. Verify container status
docker compose -f docker-compose.prod.yml ps

echo ""
echo "=========================================================="
echo "🎉 MELAYURVEDA CRM IS NOW RUNNING!"
echo "🌐 URL: http://melayurveda.cloud (or http://189.72.184.154)"
echo ""
echo "🔒 TO ACTIVATE HTTPS (GREEN PADLOCK SSL), RUN:"
echo "   ./setup-ssl.sh"
echo ""
echo "🔑 INITIAL SUPER ADMIN CREDENTIALS:"
echo "   Email:    admin@melayurveda.com"
echo "   Password: Melayurveda@Admin2026!"
echo "=========================================================="
