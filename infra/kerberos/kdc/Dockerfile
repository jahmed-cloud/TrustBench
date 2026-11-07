FROM node:24-bookworm-slim
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends krb5-kdc krb5-admin-server krb5-user \
 && rm -rf /var/lib/apt/lists/*
COPY infra/kerberos/krb5.conf /etc/krb5.conf
COPY infra/kerberos/kdc/kdc.conf /etc/krb5kdc/kdc.conf
COPY infra/kerberos/kdc/kadm5.acl /etc/krb5kdc/kadm5.acl
COPY infra/kerberos/kdc/agent.ts /opt/kdc-agent/agent.ts
RUN echo '{"type":"module"}' > /opt/kdc-agent/package.json
RUN mkdir -p /keytabs /var/lib/krb5kdc
EXPOSE 88 7001
CMD ["node", "/opt/kdc-agent/agent.ts"]
