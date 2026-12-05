# Premodern Meta website: Next.js standalone build on Node 22. Build with scripts/fly-build.sh web.
# NODE_IMAGE can point at a Docker Hub mirror (e.g. mirror.gcr.io/library/node:22-alpine). Pinned here only:
# scripts/fly-build.sh reads this default, and .github/workflows/ci.yml's node-version follows its major.
ARG NODE_IMAGE=node:22-alpine
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json ./
# The optional `ca` secret is a proxy CA bundle for builds behind a TLS-inspecting proxy.
RUN --mount=type=secret,id=ca,required=false \
    if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi; \
    npm ci --no-audit --no-fund
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM ${NODE_IMAGE}
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
# Fonts for the generated share images (lib/og.tsx).
COPY --from=build /app/assets ./assets
# The entrypoint starts as root only to hand the volume directories (PAGE_CACHE_DIR and META_DIR, web/fly.toml)
# to the user node, then runs the server as node (BusyBox su, in the base image).
COPY --chmod=755 docker-entrypoint.sh /usr/local/bin/ofm-entrypoint
EXPOSE 3000
ENTRYPOINT ["/usr/local/bin/ofm-entrypoint"]
CMD ["node", "server.js"]
