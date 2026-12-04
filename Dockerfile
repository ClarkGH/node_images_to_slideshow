# syntax=docker/dockerfile:1
# Pinned by digest: patches come in only when the digest is changed on
# purpose, then the image is rebuilt and smoke runs in it (docs/deploy.md).
ARG NODE_IMAGE=node:26-slim@sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389

# Dependencies only. Node 26 has no corepack, so pnpm comes from npm here,
# at packageManager's version, and never reaches the final image.
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
RUN npm install --global pnpm@10.34.9
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --prod --frozen-lockfile

FROM ${NODE_IMAGE} AS runtime
RUN apt-get update \
  && apt-get install --yes --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production \
  JOBS_DIR=/tmp/jobs
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
USER node
CMD ["node", "src/server.ts"]

# The runtime image plus the smoke check, so smoke runs against the exact
# ffmpeg and limits that ship.
FROM runtime AS test
COPY scripts ./scripts
CMD ["node", "scripts/smoke.ts"]
