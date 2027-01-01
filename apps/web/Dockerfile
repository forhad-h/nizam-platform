# syntax=docker/dockerfile:1
# The web app (Plan 18), built for production and served with `next start`.
# NEXT_PUBLIC_* settings are baked in at build time (pass them as build args);
# without them the page looks for the API, collab server and Keycloak on its own
# host at their usual ports.
#
#   docker build -f apps/web/Dockerfile -t nizam-web:dev .
FROM node:22.22-bookworm-slim AS build
WORKDIR /app
ARG NEXT_PUBLIC_API_URL NEXT_PUBLIC_COLLAB_URL NEXT_PUBLIC_OIDC_ISSUER NEXT_PUBLIC_OIDC_CLIENT_ID NEXT_PUBLIC_MAP_STYLE
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps ./apps
COPY packages ./packages
COPY e2e/package.json ./e2e/package.json
RUN --mount=type=secret,id=npm_ca,required=false \
    if [ -f /run/secrets/npm_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/npm_ca; fi && \
    corepack enable && \
    pnpm install --frozen-lockfile --filter "@nizam/web..." && \
    pnpm --filter @nizam/web build

FROM node:22.22-bookworm-slim AS deps
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps ./apps
COPY packages ./packages
COPY e2e/package.json ./e2e/package.json
RUN --mount=type=secret,id=npm_ca,required=false \
    find apps packages -type f ! -name package.json -delete && \
    if [ -f /run/secrets/npm_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/npm_ca; fi && \
    corepack enable && \
    pnpm install --frozen-lockfile --prod --filter "@nizam/web..."

FROM node:22.22-bookworm-slim
# Today's security updates and no npm, as in the services image.
RUN apt-get update && apt-get -y upgrade && rm -rf /var/lib/apt/lists/* && \
    rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
ENV NODE_ENV=production
COPY --from=deps /app /app
COPY packages /app/packages
COPY --from=build /app/apps/web/.next /app/apps/web/.next
COPY --from=build /app/apps/web/public /app/apps/web/public
COPY apps/web/package.json apps/web/next.config.ts /app/apps/web/
USER node
WORKDIR /app/apps/web
EXPOSE 3000
CMD ["node", "node_modules/next/dist/bin/next", "start", "--port", "3000"]
