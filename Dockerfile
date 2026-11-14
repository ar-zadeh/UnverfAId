# syntax=docker/dockerfile:1
#
# AI Against Humanity: single-process production image. One container runs one Node process that
# serves the built client, /api/auth, /health, /ready, and /ws. Run exactly one replica: rooms and
# socket tickets live in memory. See DEPLOYMENT.md.
#
#   docker build --build-arg VITE_CLERK_PUBLISHABLE_KEY=pk_live_... -t ai-against-humanity .
#
# Dependencies are installed inside the image for the target OS and CPU. No local node_modules is copied.

ARG NODE_IMAGE=node:24-bookworm-slim

# Production dependencies only (tsx runs the TypeScript server, so it is a runtime dependency).
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

# Client build: restores the hash-verified runtime media (models, textures, credits), then runs Vite.
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.client.json tsconfig.server.json vite.config.ts ./
COPY scripts ./scripts
COPY build/assets ./build/assets
COPY src ./src
# The Clerk publishable key is public and is embedded in the browser bundle. Changing it needs a rebuild.
ARG VITE_CLERK_PUBLISHABLE_KEY=
ENV VITE_CLERK_PUBLISHABLE_KEY=${VITE_CLERK_PUBLISHABLE_KEY}
RUN npm run assets:restore && npm run build

# Runtime: server source, production dependencies, and the built client. Nothing else.
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    PORT=3000
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json tsconfig.json tsconfig.server.json ./
COPY src/server ./src/server
COPY src/shared ./src/shared
COPY --from=build /app/dist/client ./dist/client
USER node
EXPOSE 3000
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/ready').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
# node is PID 1 and handles SIGTERM and SIGINT itself: it stops admissions, closes sockets with 1012, and exits.
CMD ["node", "--import", "tsx", "src/server/index.ts", "--mode=production"]
