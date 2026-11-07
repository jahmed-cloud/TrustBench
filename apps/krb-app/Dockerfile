# Build the native GSSAPI binding (kerberos npm) against MIT krb5.
FROM node:24-bookworm AS build
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends libkrb5-dev && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY apps/krb-app/package.json apps/krb-app/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund \
 && cd node_modules/kerberos \
 && npx --yes node-gyp@11 rebuild

FROM node:24-bookworm-slim
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends libgssapi-krb5-2 krb5-user && rm -rf /var/lib/apt/lists/*
COPY infra/kerberos/krb5.conf /etc/krb5.conf
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY apps/krb-app/package.json ./
COPY apps/krb-app/src ./src
USER node
EXPOSE 8088
CMD ["node", "src/index.ts"]
