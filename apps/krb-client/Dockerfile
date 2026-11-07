FROM node:24-bookworm-slim
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends krb5-user curl faketime ca-certificates \
 && rm -rf /var/lib/apt/lists/*
COPY infra/kerberos/krb5.conf /etc/krb5.conf
WORKDIR /opt/krb-client
COPY apps/krb-client/agent.ts apps/krb-client/validate.ts ./
RUN echo '{"type":"module"}' > package.json
USER node
EXPOSE 7000
CMD ["node", "agent.ts"]
