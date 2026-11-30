#!/bin/sh
set -e

echo "=================================================="
echo "🌿 MELAYURVEDA CRM - CORE BACKEND BOOTSTRAP"
echo "=================================================="

export PATH="/app/node_modules/.bin:$PATH"

# 1. Wait for PostgreSQL database readiness
echo "⏳ Verifying PostgreSQL database readiness..."
if [ -f "prisma/wait-for-db.js" ]; then
  node prisma/wait-for-db.js
elif [ -f "/app/apps/backend/prisma/wait-for-db.js" ]; then
  node /app/apps/backend/prisma/wait-for-db.js
fi

# 2. Run Prisma database schema migrations
echo "🔄 Running Prisma database schema migrations..."
if [ -f "/app/node_modules/.bin/prisma" ]; then
  /app/node_modules/.bin/prisma migrate deploy --schema=./prisma/schema.prisma || true
else
  npx --yes prisma migrate deploy --schema=./prisma/schema.prisma || true
fi

# 3. Seed initial Super Admin and Categories using zero-dependency JavaScript
echo "🌱 Ensuring database initial seed data..."
if [ -f "prisma/seed.js" ]; then
  node prisma/seed.js || true
elif [ -f "/app/apps/backend/prisma/seed.js" ]; then
  node /app/apps/backend/prisma/seed.js || true
fi

# 4. Start NestJS Production Application
echo "✨ Starting Melayurveda Backend Server on port ${PORT:-4100}..."
exec node dist/main.js
