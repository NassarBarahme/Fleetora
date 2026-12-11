# syntax=docker/dockerfile:1

FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm,sharing=locked \
    npm ci --prefer-offline --no-audit --no-fund

# Production-only dependencies, cached independently of source edits.
FROM node:24-alpine AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm,sharing=locked \
    npm ci --omit=dev --prefer-offline --no-audit --no-fund

FROM deps AS build
COPY . .
RUN npm run build

# One-shot migration runner: needs the Prisma CLI from devDependencies.
FROM deps AS migrate
COPY prisma.config.ts ./
COPY src/prisma ./src/prisma
COPY migrations ./migrations
USER node
CMD ["node", "node_modules/prisma/dist/prisma.js", "db", "migrate", "--config", "prisma.config.ts", "--yes"]

FROM node:24-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
# OD-235: encrypted delivery photos; owned by node so a named volume mounted here is writable.
RUN mkdir -p /app/var/pod-proofs && chown node:node /app/var/pod-proofs
USER node
EXPOSE 3001
CMD ["node", "dist/main.js"]
