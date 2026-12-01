# =============================================================================
# GramaVoice — Production Container Image (Multi-Stage, Node 22)
# =============================================================================
# Stage 1: Install all dependencies and compile the React + Vite PWA bundle.
FROM node:22-slim AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
ENV DISABLE_HMR=true
RUN npm run build

# Stage 2: Minimal production runtime using Node 22 native TypeScript support
# for `server.ts` (matches package.json `"start": "node server.ts"`).
FROM node:22-slim AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Copy compiled frontend bundle and server-side TypeScript modules
COPY --from=builder /app/dist ./dist
COPY server.ts ./server.ts
COPY tsconfig.json ./tsconfig.json
COPY firebase-applet-config.json ./firebase-applet-config.json
COPY src ./src
COPY public ./public

# Directory for embedded PGlite PostgreSQL persistence (mount a volume in prod
# or migrate to managed PostgreSQL / Cloud SQL for multi-instance scaling).
RUN mkdir -p /app/data && chown -R node:node /app/data

USER node

EXPOSE 3000

CMD ["node", "server.ts"]
