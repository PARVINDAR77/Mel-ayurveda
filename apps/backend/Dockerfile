# ==============================================================================
# MELAYURVEDA CRM - CORE BACKEND PRODUCTION DOCKERFILE
# Multi-Stage Build: Builder -> Hardened Runner
# ==============================================================================

# Stage 1: Build & Compile
FROM node:20-alpine AS builder

WORKDIR /app

# Install build essentials for native dependencies and openssl for Prisma CLI
RUN apk add --no-cache python3 make g++ openssl

# Copy root monorepo package manifests (including all workspaces so npm ci succeeds)
COPY package*.json ./
COPY packages/shared/package*.json ./packages/shared/
COPY apps/backend/package*.json ./apps/backend/
COPY apps/frontend/package*.json ./apps/frontend/

# Install all dependencies (including devDependencies for building)
RUN npm ci

# Copy source code and Prisma schema
COPY packages/shared/ ./packages/shared/
COPY apps/backend/ ./apps/backend/

# Generate Prisma Client
RUN npx prisma generate --schema=apps/backend/prisma/schema.prisma

# Build shared package and backend application
RUN npm run build --workspace=@melayurveda/shared || true
RUN npm run build --workspace=@melayurveda/backend

# Prune devDependencies and regenerate Prisma Client for lean production runtime
RUN npm prune --omit=dev && npx prisma generate --schema=apps/backend/prisma/schema.prisma

# ==============================================================================
# Stage 2: Hardened Production Runner
# ==============================================================================
FROM node:20-alpine AS runner

WORKDIR /app

# Add dumb-init, wget, libstdc++ (required for argon2 native C++ bindings), and openssl (required for Prisma Query Engine)
RUN apk add --no-cache dumb-init wget libstdc++ openssl

ENV NODE_ENV=production
ENV PORT=4100
ENV PATH="/app/node_modules/.bin:${PATH}"

# Copy dependencies, built output, Prisma client, and schema from builder with non-root ownership
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/packages ./packages
COPY --from=builder --chown=node:node /app/apps/backend/dist ./apps/backend/dist
COPY --from=builder --chown=node:node /app/apps/backend/prisma ./apps/backend/prisma
COPY --from=builder --chown=node:node /app/apps/backend/package.json ./apps/backend/package.json
COPY --from=builder --chown=node:node /app/apps/backend/tsconfig*.json ./apps/backend/
COPY --chown=node:node docker/backend-entrypoint.sh /app/apps/backend/entrypoint.sh

RUN chmod +x /app/apps/backend/entrypoint.sh && chown -R node:node /app/apps/backend

USER node

WORKDIR /app/apps/backend

EXPOSE 4100

# Health check probe against /api/v1/health
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 \
  CMD wget -q --spider http://127.0.0.1:4100/api/v1/health || exit 1

ENTRYPOINT ["dumb-init", "--", "/app/apps/backend/entrypoint.sh"]
