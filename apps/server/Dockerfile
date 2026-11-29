# Lab server: Express API + protocol handlers, serving the built React UI.
# Build context is the repository root (see docker-compose.yml).

FROM node:24-bookworm-slim AS web
WORKDIR /web
COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY apps/web/index.html apps/web/vite.config.ts apps/web/tsconfig.json ./
COPY apps/web/src ./src
RUN npm run build

FROM node:24-bookworm-slim
ENV NODE_ENV=production \
    PORT=3000 \
    PUBLIC_DIR=/app/public \
    LABS_DIR=/app/labs \
    DATA_DIR=/data
WORKDIR /app
COPY apps/server/package.json apps/server/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY apps/server/src ./src
COPY labs ./labs
# The no-clone compose file travels with the public image: docker cp <container>:/app/docker-compose.yml .
COPY examples/docker-compose.yml ./docker-compose.yml
COPY --from=web /web/dist ./public
RUN mkdir -p /data /bootstrap && chown node:node /data /bootstrap
USER node
EXPOSE 3000
CMD ["node", "src/index.ts"]
