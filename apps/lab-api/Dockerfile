FROM node:24-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY apps/lab-api/package.json apps/lab-api/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY apps/lab-api/src ./src
USER node
EXPOSE 4000
CMD ["node", "src/index.ts"]
