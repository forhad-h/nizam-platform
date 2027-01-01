# syntax=docker/dockerfile:1
# One image for the Node services, the API and the collab server (Plan 18).
# They run from TypeScript with tsx, as in development; pick the service by its
# folder:
#   docker run nizam-services:dev                              # the API
#   docker run -w /app/apps/collab nizam-services:dev          # the collab server
#
#   docker build -t nizam-services:dev .
FROM node:22.22-bookworm-slim AS deps
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps ./apps
COPY packages ./packages
COPY e2e/package.json ./e2e/package.json
# Only the manifests matter for the install; sources are copied in the next stage.
# Behind a TLS-inspecting proxy, pass its CA as the optional `npm_ca` build secret
# (and HTTPS_PROXY as a build arg); without it this is a plain install.
RUN --mount=type=secret,id=npm_ca,required=false \
    find apps packages -type f ! -name package.json -delete && \
    if [ -f /run/secrets/npm_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/npm_ca; fi && \
    corepack enable && \
    pnpm install --frozen-lockfile --prod --filter "@nizam/api..." --filter "@nizam/collab..."

FROM node:22.22-bookworm-slim
# The base image's packages as of today's security updates, and no npm: the
# services run with node alone, and npm's own bundled dependencies carry most of
# the image's known vulnerabilities (CI scans the image, scripts/image-scan.sh).
RUN apt-get update && apt-get -y upgrade && rm -rf /var/lib/apt/lists/* && \
    rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
ENV NODE_ENV=production
COPY --from=deps /app /app
COPY tsconfig.base.json /app/
COPY packages /app/packages
COPY apps/api /app/apps/api
COPY apps/collab /app/apps/collab
# Workspace packages resolve through node_modules symlinks to these folders.
USER node
WORKDIR /app/apps/api
EXPOSE 4000 1234
CMD ["node", "--import", "tsx", "src/main.ts"]
