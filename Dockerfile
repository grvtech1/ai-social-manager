# Multi-architecture image (works on Oracle Ampere ARM64 Always Free and x86_64)
FROM node:24-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
  ca-certificates \
  chromium \
  ffmpeg \
  fonts-dejavu-core \
  fonts-noto-color-emoji \
  fonts-noto-core \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY . .

ENV NODE_ENV=production \
  ASM_HOST=0.0.0.0 \
  ASM_PORT=8787 \
  ASM_SHARE_PORT=8788 \
  ASM_DATA_DIR=/data \
  ASM_BROWSER=/usr/bin/chromium \
  HF_HOME=/data/models/hf \
  XDG_CACHE_HOME=/data/models/cache

RUN mkdir -p /data && chown -R node:node /app /data

USER node

VOLUME ["/data"]
EXPOSE 8787 8788

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8787/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

CMD ["node", "--disable-warning=ExperimentalWarning", "src/server.js"]
