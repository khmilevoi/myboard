# syntax=docker/dockerfile:1
#
# The hardware gateway for a Raspberry Pi (linux/arm64; also builds for amd64).
# Build context is the repository root:
#   docker build -f packages/hardware-gateway/Dockerfile -t myboard-hardware-gateway .
#
# Run requirements (see README "Host requirements"): --net=host, --cap-add NET_ADMIN, the host's
# system D-Bus socket mounted at /run/dbus/system_bus_socket, and a volume for the state dir.

# --- the MGMT helper that pins LE connection parameters (needs CAP_NET_ADMIN at run time) ---
FROM alpine:3.22 AS mgmt-helper
RUN apk add --no-cache build-base
COPY packages/hardware-gateway/native/mgmt-conn-params.c /src/mgmt-conn-params.c
RUN gcc -O2 -static -Wall -Wextra -o /mgmt-conn-params /src/mgmt-conn-params.c

# --- runtime: the gateway runs from source through tsx, like `pnpm --filter hardware-gateway start` ---
FROM node:26-alpine AS runtime
WORKDIR /app
# node:26-alpine no longer bundles corepack; pinned like the server image.
RUN npm install -g corepack@0.35.0 && corepack enable

COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY patches ./patches
COPY packages/shared/package.json ./packages/shared/
COPY packages/hardware-gateway/package.json ./packages/hardware-gateway/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store \
    pnpm install --frozen-lockfile --filter hardware-gateway --filter shared --store-dir /pnpm-store

COPY packages/shared ./packages/shared
# Dependency-free domain code reached through the `@modules/*` path alias (see image-sources.test.ts).
COPY packages/modules/health/domain ./packages/modules/health/domain
COPY packages/hardware-gateway ./packages/hardware-gateway
COPY --from=mgmt-helper /mgmt-conn-params /usr/local/bin/mgmt-conn-params

WORKDIR /app/packages/hardware-gateway
ENV NODE_ENV=production \
    HARDWARE_GATEWAY_STATE_DIR=/var/lib/hardware-gateway \
    DBUS_SYSTEM_BUS_ADDRESS=unix:path=/run/dbus/system_bus_socket
VOLUME /var/lib/hardware-gateway
CMD ["node_modules/.bin/tsx", "src/main.ts"]
