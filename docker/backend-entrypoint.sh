#!/bin/sh
set -e

echo "=================================================="
echo "🌿 MELAYURVEDA CRM - CORE BACKEND BOOTSTRAP"
echo "=================================================="

# 1. Run Prisma database migrations to create all tables
echo "🔄 Running Prisma database schema migrations..."
npx prisma migrate deploy --schema=./prisma/schema.prisma || true

# 2. Run seed script to ensure Super Admin & Categories exist
echo "🌱 Ensuring database initial seed data..."
npm run prisma:seed || true

# 3. Start NestJS Production Application
echo "✨ Starting Melayurveda Backend Server on port ${PORT:-4100}..."
exec node dist/main.js
