# Builds every TrustBench image for Docker Hub, for amd64 and arm64 (Apple silicon).
# The images are what examples/docker-compose.yml pulls. Day-to-day development still uses
# docker compose up -d --build, which builds from these same Dockerfiles.
#
#   docker buildx bake -f docker-bake.hcl --builder desktop-linux --push                     # build and push latest + TAG
#   TAG=sha-$(git rev-parse --short HEAD) docker buildx bake -f docker-bake.hcl --builder desktop-linux --push
#   docker buildx bake -f docker-bake.hcl --builder desktop-linux --set "*.platform=linux/amd64" --load   # local test, no push

variable "REGISTRY" {
  default = "docker.io/jahmed22"
}

variable "TAG" {
  default = ""
}

group "default" {
  targets = ["server", "lab-api", "kdc", "krb-app", "krb-client", "entra-cli", "proxy", "keycloak"]
}

target "_common" {
  context   = "."
  platforms = ["linux/amd64", "linux/arm64"]
  labels = {
    "org.opencontainers.image.source"  = "https://github.com/jahmed-cloud/TrustBench"
    "org.opencontainers.image.vendor" = "Junaid Ahmed"
    "org.opencontainers.image.url"    = "https://jahmed.cloud"
    "org.opencontainers.image.licenses" = "MIT"
  }
}

function "tags" {
  params = [name]
  result = TAG == "" ? ["${REGISTRY}/trustbench-${name}:latest"] : ["${REGISTRY}/trustbench-${name}:latest", "${REGISTRY}/trustbench-${name}:${TAG}"]
}

target "server" {
  inherits   = ["_common"]
  dockerfile = "apps/server/Dockerfile"
  tags       = tags("server")
  labels     = { "org.opencontainers.image.title" = "TrustBench server", "org.opencontainers.image.description" = "Lab console and protocol engines: OIDC, OAuth 2.0, SAML, SCIM, RBAC, trace" }
}

target "lab-api" {
  inherits   = ["_common"]
  dockerfile = "apps/lab-api/Dockerfile"
  tags       = tags("lab-api")
  labels     = { "org.opencontainers.image.title" = "TrustBench lab API", "org.opencontainers.image.description" = "Protected resource API for the OAuth 2.0 and RBAC labs" }
}

target "kdc" {
  inherits   = ["_common"]
  dockerfile = "infra/kerberos/kdc/Dockerfile"
  tags       = tags("kdc")
  labels     = { "org.opencontainers.image.title" = "TrustBench KDC", "org.opencontainers.image.description" = "MIT Kerberos KDC for the realm LAB.LOCAL, with the lab's reset agent" }
}

target "krb-app" {
  inherits   = ["_common"]
  dockerfile = "apps/krb-app/Dockerfile"
  tags       = tags("krb-app")
  labels     = { "org.opencontainers.image.title" = "TrustBench Kerberos app", "org.opencontainers.image.description" = "SPNEGO-protected web app for the Kerberos labs" }
}

target "krb-client" {
  inherits   = ["_common"]
  dockerfile = "apps/krb-client/Dockerfile"
  tags       = tags("krb-client")
  labels     = { "org.opencontainers.image.title" = "TrustBench Kerberos client", "org.opencontainers.image.description" = "Workstation agent: kinit, klist and SPNEGO calls for the Kerberos labs" }
}

target "entra-cli" {
  inherits   = ["_common"]
  dockerfile = "apps/entra-cli/Dockerfile"
  tags       = tags("entra-cli")
  labels     = { "org.opencontainers.image.title" = "TrustBench Azure CLI agent", "org.opencontainers.image.description" = "Optional Azure CLI device-code sign-in for the Entra ID admin page" }
}

target "proxy" {
  inherits   = ["_common"]
  dockerfile = "infra/caddy/Dockerfile"
  tags       = tags("proxy")
  labels     = { "org.opencontainers.image.title" = "TrustBench proxy", "org.opencontainers.image.description" = "Caddy with the TrustBench Caddyfile: HTTPS on localhost:8443" }
}

target "keycloak" {
  inherits   = ["_common"]
  dockerfile = "infra/keycloak/Dockerfile"
  tags       = tags("keycloak")
  labels     = { "org.opencontainers.image.title" = "TrustBench Keycloak", "org.opencontainers.image.description" = "Keycloak with the TrustBench practice realm (lab test users only)" }
}
