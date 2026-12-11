# syntax=docker/dockerfile:1.7
#
# Chita backend image. Build from the repository root:
#   docker build -f apps/backend/Dockerfile -t chita-backend .
#
# Targets:
#   runtime (default)  the API server, production dependencies only
#   migrate            applies Prisma migrations, then exits

FROM node:22-alpine AS base
# Prisma's query engine needs OpenSSL on Alpine.
RUN apk add --no-cache openssl
RUN corepack enable
WORKDIR /app

# ─────────────────────────────────────────────────────────
# Install (cached until a manifest or the lockfile changes)
# ─────────────────────────────────────────────────────────
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/backend/package.json apps/backend/
COPY packages/db/package.json packages/db/
COPY packages/shared/package.json packages/shared/
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --filter "@volt/backend..."

# ─────────────────────────────────────────────────────────
# Build shared → db → backend
# ─────────────────────────────────────────────────────────
FROM deps AS build
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY packages/db packages/db
COPY apps/backend apps/backend
RUN pnpm --filter @volt/db generate \
 && pnpm --filter @volt/shared build \
 && pnpm --filter @volt/db build \
 && pnpm --filter @volt/backend build

# ─────────────────────────────────────────────────────────
# Migrations: needs the Prisma CLI (a dev dependency), so it runs from the
# build stage. `docker compose run --rm migrate` or the compose service.
# ─────────────────────────────────────────────────────────
FROM build AS migrate
WORKDIR /app/packages/db
CMD ["pnpm", "exec", "prisma", "migrate", "deploy"]

# ─────────────────────────────────────────────────────────
# Production bundle: the backend with its production dependencies, the
# workspace packages copied in, and the generated Prisma client.
# ─────────────────────────────────────────────────────────
FROM build AS bundle
RUN pnpm --filter @volt/backend deploy --prod /prod \
 && rm -rf /prod/src /prod/scripts /prod/test /prod/Dockerfile /prod/vitest.config.ts
# `prisma generate` wrote the client next to @prisma/client in the build
# stage's store. The bundle has the same store folder with an empty stub in
# it, so replace the stub with the generated client.
RUN set -e; n=0; \
    for src in /app/node_modules/.pnpm/@prisma+client@*/node_modules/.prisma; do \
      store="$(basename "$(dirname "$(dirname "$src")")")"; \
      dst="/prod/node_modules/.pnpm/$store/node_modules"; \
      [ -d "$dst" ] || { echo "bundle has no $store"; exit 1; }; \
      rm -rf "$dst/.prisma"; cp -R "$src" "$dst/.prisma"; n=$((n+1)); \
    done; \
    [ "$n" -gt 0 ] || { echo "no generated Prisma client found"; exit 1; }; \
    cd /prod && node -e "require('@volt/db')" && echo "Prisma client loads"

FROM node:22-alpine AS runtime
RUN apk add --no-cache openssl tini
WORKDIR /app
COPY --from=bundle --chown=node:node /prod /app
ENV NODE_ENV=production PORT=4000
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD wget -qO- http://127.0.0.1:4000/health >/dev/null || exit 1
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist/main.js"]
