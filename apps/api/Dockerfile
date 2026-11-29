# syntax=docker/dockerfile:1
#
# The API as one container: shared package built, Prisma client generated,
# Nest compiled, migrations applied on start.
#
# Built from the repository root (`dockerContext: .` in render.yaml), because
# the API reaches packages/shared through the npm workspace. Migrations run at
# start rather than in a separate job: there is one instance, so nothing races,
# and a deploy whose migration fails never serves traffic.

FROM node:22-bookworm-slim AS build
# Prisma's query engine needs OpenSSL, both to generate and to run.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app

# Manifests first, so the dependency install caches across source changes.
# Every workspace manifest is needed for npm to resolve the lockfile — the web
# app's too, though its dependencies are not installed here.
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
# onnxruntime-node's install script fetches CUDA binaries on Linux x64; the
# release asset is gone (404) and the API runs on CPU, so skip it.
ENV npm_config_onnxruntime_node_install_cuda=skip
RUN npm ci --include-workspace-root -w @venue/shared -w @venue/api

COPY packages/shared packages/shared
COPY apps/api apps/api
RUN npm run build -w @venue/shared \
 && npm run prisma:generate -w @venue/api \
 && npm run build -w @venue/api

FROM node:22-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
WORKDIR /app
# The built tree whole: root node_modules (with the generated Prisma client
# and the workspace links), the shared package's dist, the API's dist and
# schema. Sources ride along; they are small.
COPY --from=build /app /app
WORKDIR /app/apps/api
EXPOSE 3000
# `prisma` is a devDependency the build stage installed, so the CLI is here.
CMD ["sh", "-c", "npx prisma migrate deploy && npx prisma db seed && node dist/main"]
