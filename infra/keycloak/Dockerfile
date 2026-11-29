# Offline practice IdP for the published images (examples/docker-compose.yml): Keycloak with the
# TrustBench realm (lab test users, OIDC and SAML clients) imported at start.
# The repo's own docker-compose.yml mounts the realm file instead; both use the same file.
FROM quay.io/keycloak/keycloak:26.4
COPY infra/keycloak/realm-trustbench.json /opt/keycloak/data/import/realm-trustbench.json
