#!/bin/sh
set -e

echo "=================================================="
echo "🌿 MELAYURVEDA CRM - CORE BACKEND BOOTSTRAP"
echo "=================================================="

export PATH="/app/node_modules/.bin:$PATH"

# 1. Wait for PostgreSQL connection
echo "⏳ Verifying PostgreSQL database readiness..."
node prisma/wait-for-db.js

# 2. Run Prisma database migrations to create all tables
echo "🔄 Running Prisma database schema migrations..."
if [ -f "/app/node_modules/.bin/prisma" ]; then
  /app/node_modules/.bin/prisma migrate deploy --schema=./prisma/schema.prisma || true
else
  npx --yes prisma migrate deploy --schema=./prisma/schema.prisma || true
fi

# 3. Seed initial Super Admin and Categories
echo "🌱 Ensuring database initial seed data..."
if [ -f "/app/node_modules/.bin/ts-node" ]; then
  /app/node_modules/.bin/ts-node prisma/seed.ts || true
else
  npx --yes ts-node prisma/seed.ts || true
fi

# 4. Start NestJS Production Application
echo "✨ Starting Melayurveda Backend Server on port ${PORT:-4100}..."
exec node dist/main.js
