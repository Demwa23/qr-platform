# syntax=docker/dockerfile:1
# One image for the API, the background worker and the built web app.
#   docker build -t qr-platform .
#   API:    docker run ... qr-platform               (serves the web app too, via SERVE_WEB_DIR)
#   Worker: docker run ... qr-platform node apps/api/dist/worker.js
#   Migrations: docker run ... qr-platform node apps/api/dist/scripts/migrate.js

FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
# Behind a TLS-inspecting proxy: docker build --build-arg HTTPS_PROXY=... --secret id=npm_ca,src=/path/to/ca.pem .
RUN --mount=type=secret,id=npm_ca,required=false \
    if [ -f /run/secrets/npm_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/npm_ca; fi; \
    npm ci --no-audit --no-fund
COPY packages/shared packages/shared
COPY apps/api apps/api
COPY apps/web apps/web
# The web app calls the API on its own origin, so no VITE_API_URL is needed when the API serves it.
RUN npm run build -w @qr/shared && npm run build -w @qr/api && npm run build -w @qr/web \
 && npm prune --omit=dev --no-audit --no-fund \
 && mkdir -p apps/api/node_modules packages/shared/node_modules

FROM node:22-bookworm-slim
ENV NODE_ENV=production PORT=4000 SERVE_WEB_DIR=/app/apps/web/dist STORAGE_DIR=/data/storage
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/packages/shared/package.json packages/shared/
COPY --from=build /app/packages/shared/node_modules packages/shared/node_modules
COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY --from=build /app/apps/api/package.json apps/api/
# Workspace-local node_modules hold packages npm could not hoist (version conflicts).
COPY --from=build /app/apps/api/node_modules apps/api/node_modules
COPY --from=build /app/apps/api/dist apps/api/dist
COPY --from=build /app/apps/api/migrations apps/api/migrations
COPY --from=build /app/apps/web/dist apps/web/dist
RUN mkdir -p /data/storage && chown -R node:node /data
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/api/dist/server.js"]
