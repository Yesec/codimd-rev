# syntax=docker/dockerfile:1

# ---------------------------------------------------------------------------
# build stage: install everything (dev deps are needed by webpack) and build
# ---------------------------------------------------------------------------
FROM node:22-bookworm-slim AS build

WORKDIR /codimd

ENV NPM_CONFIG_UPDATE_NOTIFIER=false \
    NPM_CONFIG_FUND=false

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates python3 make g++ \
 && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

RUN cp .sequelizerc.example .sequelizerc \
 && npm run build

# ---------------------------------------------------------------------------
# runtime stage
# ---------------------------------------------------------------------------
FROM node:22-bookworm-slim AS runtime

LABEL org.opencontainers.image.title="CodiMD" \
      org.opencontainers.image.description="Realtime collaborative markdown notes" \
      org.opencontainers.image.source="https://github.com/hackmdio/codimd"

ENV NODE_ENV=production \
    CMD_HOST=0.0.0.0 \
    CMD_PORT=3000 \
    CMD_PROTOCOL_USESSL=false \
    CMD_URL_ADDPORT=false \
    CMD_PDF_EXPORT_CHROME_PATH=/usr/bin/chromium

WORKDIR /codimd

# chromium and CJK fonts are used by the server side PDF export
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates chromium dumb-init fontconfig fonts-dejavu-core fonts-noto-cjk \
 && rm -rf /var/lib/apt/lists/*

COPY --from=build --chown=node:node /codimd /codimd

# dev tooling is only needed at build time
RUN npm prune --omit=dev \
 && mkdir -p /codimd/public/uploads /codimd/tmp \
 && chown -R node:node /codimd/public/uploads /codimd/tmp

COPY --chown=node:node deployments/docker-entrypoint.docker.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh

USER node

EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=5 \
  CMD node -e "require('http').get('http://127.0.0.1:' + (process.env.CMD_PORT || 3000) + '/status', r => process.exit(r.statusCode === 200 ? 0 : 1)).on('error', () => process.exit(1))"

ENTRYPOINT ["/usr/bin/dumb-init", "--", "/usr/local/bin/entrypoint.sh"]
