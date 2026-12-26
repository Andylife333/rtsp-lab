# ── Stage 1: frontend build ─────────────────────────────────────────────
FROM node:24-alpine AS build-stage

WORKDIR /app

RUN npm install -g pnpm@12.29.0

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile

COPY . .
RUN pnpm build

# ── Stage 1b: Vite dev server with HMR (source is bind-mounted at runtime) ─
FROM node:24-alpine AS dev-stage

RUN apk add --no-cache ffmpeg tzdata python3
RUN npm install -g pnpm@12.29.0

ENV NODE_ENV=development \
    HOST=0.0.0.0 \
    PORT=3000

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile \
 && chown -R node:node /app \
 && mkdir -p /home/node/.local/share/pnpm \
 && chown -R node:node /home/node
COPY --chown=node:node . .

USER node
EXPOSE 3000

CMD ["sh", "-c", "pnpm sync-version && pnpm exec vite --host 0.0.0.0 --port 3000"]

# ── Stage 2: runtime — Node + ffmpeg + built dist ───────────────────────
FROM node:24-alpine AS production-stage

# ffmpeg is required by the relay: ffprobe to inspect the stream, ffmpeg for RTSP → HLS and archive mp4
# python3 runs python-dvr/debug_archive2.py for camera archive downloads
# tzdata provides /usr/share/zoneinfo for the TZ env variable (Europe/Moscow)
RUN apk add --no-cache ffmpeg tzdata python3

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000

WORKDIR /app

COPY --from=build-stage /app/dist ./dist
COPY --from=build-stage /app/.env ./.env
COPY --from=build-stage /app/python-dvr/*.py ./python-dvr/
COPY package.json ./
COPY server ./server
RUN mkdir -p /app/data && chown node:node /app/data

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["node", "server/index.mjs"]
