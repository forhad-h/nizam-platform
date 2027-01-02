# syntax=docker/dockerfile:1
# The web app (Plan 18), built for production with Next's standalone output: the
# image holds the server and only the files it needs, traced from the workspace,
# not every production dependency. NEXT_PUBLIC_* settings are baked in at build
# time (pass them as build args); without them the page looks for the API, collab
# server and Keycloak on its own host at their usual ports.
#
#   docker build -f apps/web/Dockerfile -t nizam-web:dev .
FROM node:22.22-bookworm-slim AS build
WORKDIR /app
ARG NEXT_PUBLIC_API_URL NEXT_PUBLIC_COLLAB_URL NEXT_PUBLIC_OIDC_ISSUER NEXT_PUBLIC_OIDC_CLIENT_ID NEXT_PUBLIC_MAP_STYLE
ENV NEXT_STANDALONE=1 NEXT_TELEMETRY_DISABLED=1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps ./apps
COPY packages ./packages
COPY e2e/package.json ./e2e/package.json
# Behind a TLS-inspecting proxy, pass its CA as the optional `npm_ca` build secret
# (and HTTPS_PROXY as a build arg); without it this is a plain install.
RUN --mount=type=secret,id=npm_ca,required=false \
    if [ -f /run/secrets/npm_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/npm_ca; fi && \
    corepack enable && \
    pnpm install --frozen-lockfile --filter "@nizam/web..." && \
    pnpm --filter @nizam/web build

FROM node:22.22-bookworm-slim
# The base image's packages as of today's security updates, and no npm: the
# server runs with node alone (CI scans the image, scripts/image-scan.sh).
RUN apt-get update && apt-get -y upgrade && rm -rf /var/lib/apt/lists/* && \
    rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
WORKDIR /app
COPY --from=build /app/apps/web/.next/standalone ./
COPY --from=build /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /app/apps/web/public ./apps/web/public
USER node
WORKDIR /app/apps/web
EXPOSE 3000
CMD ["node", "server.js"]
