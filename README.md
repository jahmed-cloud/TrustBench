# TrustBench

A Docker-based workbench for SSO engineers. Use it to **configure** single sign-on against Microsoft Entra ID (plus an offline Keycloak), **run** every flow, and **see** what goes over the wire. Break things on purpose, read the error, fix it, then reset with one click.

| Protocol | What you can do |
|---|---|
| **OpenID Connect** | Auth code + PKCE sign-in; ID/access token inspector with claim explanations; refresh; UserInfo and Graph calls; local, RP-initiated and front-channel logout; `prompt`/`login_hint`/`max_age`/`form_post` options; client secret or certificate (`private_key_jwt`) |
| **OAuth 2.0** | Client credentials, device code, multi-resource refresh, on-behalf-of. A protected API that explains 401 vs 403 (audience, `scp`, app `roles`) |
| **SAML 2.0** | SP-initiated and IdP-initiated SSO; metadata import; signed AuthnRequests; assertion inspector with a validation checklist; encryption; single logout |
| **Kerberos / SPNEGO** | A complete offline realm (MIT KDC, workstation, Negotiate-protected web app). kinit / klist / kvno / curl, a KDC log, and drills (wrong SPN, stale keytab, clock skew) |
| **SCIM 2.0** | A provisioning target for Entra with its PATCH quirks handled, a live request log, an offline replay of an Entra conversation, and a public URL via tunnel |
| **RBAC** | One policy for every protocol: app roles, group → role and principal → role maps, enforced pages, and the reason behind every allow or deny |

It also includes **23 guided labs** with automatic progress checks, break-it drills, a live **protocol trace** (exported with secrets redacted), offline **decoder tools** (JWT, SAML, AADSTS/Kerberos error lookup), and **one-click reset**.

> ⚠️ Training lab. It binds to `127.0.0.1` only. Use test tenants and test accounts, never production apps.

---

## Quick start

Requirements: Docker Desktop (Compose v2). Node is only needed for development and the e2e tests.

```bash
cp .env.example .env
```

```bash
docker compose up -d --build
```

Open **https://localhost:8443**. The certificate comes from a local CA that Caddy creates. Accept the browser warning once, or trust the CA for your user (the script shows the certificate and asks first):

```powershell
.\scripts\trust-ca.ps1
```

### Practise without a tenant (Keycloak)

```bash
docker compose --profile test up -d
```

Keycloak runs on http://localhost:8180 with the realm `trustbench`. Test users (they exist only in that local container):

| User | Password | Role |
|---|---|---|
| `kc-admin` | `Admin-Lab-Pass1` | Lab.Admin |
| `kc-editor` | `Editor-Lab-Pass1` | Lab.Editor (via the group `lab-editors`) |
| `kc-viewer` | `Viewer-Lab-Pass1` | Lab.Viewer |
| `kc-norole` | `Norole-Lab-Pass1` | none |

Start with the lab **Getting started → Practise offline with Keycloak**.

### Connect Entra ID

There are two ways:

1. **By hand (recommended for learning).** Follow *OIDC → Register an app in Entra ID* and *SAML → SAML enterprise app*. The **Connections** page shows every value to paste into Entra, with copy buttons.
2. **Scripted.** This creates the web app, the API app (scopes and app roles) and the SAML enterprise app, all tagged `trustbench`, then writes their IDs and secrets to a private volume:

   ```bash
   docker compose --profile tools run --rm entra-tools bootstrap
   ```

   Then click **Connections → Entra bootstrap script → Import into connections**. To check what exists or remove it again (it lists the apps and asks you to type `DELETE`):

   ```bash
   docker compose --profile tools run --rm entra-tools status
   ```

   ```bash
   docker compose --profile tools run --rm entra-tools teardown
   ```

You can also pre-seed IDs through `ENTRA_*` variables in `.env`.

### SCIM from Entra (public URL)

Entra's provisioning service runs in Microsoft's cloud, so it needs a public HTTPS URL. This starts a Cloudflare quick tunnel that exposes **only** `/scim/v2/*`, protected by the bearer token:

```bash
docker compose --profile tunnel up -d
```

The SCIM page shows the tenant URL and the token. Without a tenant, use **Replay an Entra provisioning conversation**. Each replay first removes its own demo user and group, so you can run it as often as you like.

---

## One-click reset

The **Reset lab** button in the header offers two modes:

- **Reset lab state** signs out all test sessions and clears the trace, SCIM users and groups, lab progress and drills. It also re-creates the Kerberos realm and keytab. Connections and certificates are kept.
- **Factory reset** does all of the above, deletes connections, generated certificates, the RBAC policy and the SCIM token, and re-creates the defaults from `.env` and the bootstrap output.
- **Also sign out of the identity provider** redirects to the IdP logout afterwards. A local reset does not end the Entra session.

From the command line:

```powershell
.\scripts\reset.ps1            # lab state
.\scripts\reset.ps1 -Factory   # factory
.\scripts\reset.ps1 -Hard      # docker compose down -v + rebuild (asks first)
```

---

## Architecture

```
Browser ──https://localhost:8443──► proxy (Caddy, tls internal)
                                      ├─► server   Express API + React UI + OIDC/SAML/SCIM/RBAC/trace (SQLite)
                                      └─► lab-api  protected resource API: JWKS validation, scp / roles, OBO
server ──► login.microsoftonline.com, graph.microsoft.com   (Entra)
server ──► keycloak:8080                                    (profile "test", browser uses localhost:8180)

Kerberos network (realm LAB.LOCAL)
  kdc (MIT krb5 + admin agent) ◄── krb-client "workstation" (allow-listed kinit/klist/kvno/curl)
                                └──► krb-app (SPNEGO web service, keytab, RBAC)

Profiles: test → keycloak · tunnel → cloudflared (SCIM only) · tools → entra-tools (az CLI)
```

| Path | Contents |
|---|---|
| `apps/server` | Node 24 + TypeScript (native type stripping), Express 5, `openid-client`, `@node-saml/node-saml`, `jose`, SQLite (`node:sqlite`) |
| `apps/web` | React 19 + React Router 7 + Tailwind 4 (Vite) |
| `apps/lab-api` | Protected API (jose) |
| `apps/krb-app`, `apps/krb-client`, `infra/kerberos` | Kerberos lab |
| `apps/server/src/providers` | IdP adapters: `entra`, `keycloak`, `generic` |
| `labs/` | Guided labs: markdown with YAML front matter and checks |
| `infra/` | Caddy, Keycloak realm, Entra bootstrap script |
| `tests/e2e` | Playwright end-to-end tests (offline, against Keycloak) |

### Why HTTPS on localhost?

SAML POST to the ACS, OIDC `form_post` and Entra's front-channel logout iframe are all cross-site, so the session cookie must be `SameSite=None; Secure`. Entra accepts `https://localhost:8443/...` as a redirect or reply URL.

### Adding Okta (or another IdP)

Write `apps/server/src/providers/okta.ts`, implementing `ProviderAdapter`. It covers endpoint templates, logout parameters, the SAML metadata URL pattern, claim and attribute names, and the "where to click" setup hints. Register it in `providers/index.ts` and add guides under `labs/okta/`. The protocol modules do not change.

### Security guardrails

- Ports are bound to `127.0.0.1`.
- `/internal/*` is blocked at the proxy. Container-to-container calls use `INTERNAL_TOKEN`.
- The tunnel exposes only `/scim/v2/*`, behind a bearer token.
- The Kerberos workstation runs only allow-listed actions, with validated arguments, no shell, and passwords on stdin.
- Trace export redacts tokens, secrets and passwords.
- `.env`, the data volumes and the exported CA certificate are git-ignored.

---

## Development

```bash
cd apps/server && npm ci && npm test        # vitest: SAML validation, SCIM filter/PATCH, RBAC, dictionaries
```

```bash
cd apps/krb-client && node --test           # Kerberos agent argument validation
```

```bash
cd apps/web && npm ci && npm run dev        # UI on http://localhost:5173, proxied to a server on :3000
```

### End-to-end tests

These run against the running stack with Keycloak:

```bash
docker compose --profile test up -d --build
```

```bash
cd tests/e2e && npm ci && npx playwright install chromium && npx playwright test
```

They cover:

- Stack health and the UI
- SCIM replay (create, patch, deactivate)
- Kerberos: kinit, SPNEGO, RBAC deny, wrong SPN, clock skew, stale keytab and fix
- One-click reset
- OIDC sign-in, roles, RBAC allow/deny, local vs RP logout, API token, client credentials, 401/403
- SAML SP-initiated sign-in, checks, RBAC, single logout and the audience drill

## Troubleshooting

| Symptom | Fix |
|---|---|
| Browser warns about the certificate | Run `scripts/trust-ca.ps1`, or accept the warning once |
| "No matching sign-in transaction" after sign-in | The session cookie did not come back. Use `https://localhost:8443`, not `127.0.0.1`, and allow cookies |
| Keycloak shows "not started" on the dashboard | `docker compose --profile test up -d`, then wait about 30 s |
| Keycloak asks for the password again after a local logout | Remove `offline_access` from the Keycloak sign-in scopes. Keycloak always issues a refresh token, and `offline_access` makes the login an offline session with no SSO session behind it. Entra needs `offline_access`; Keycloak does not |
| OAuth 2.0 page: API token has no `trustbench-api` audience (Keycloak) | Sign in again. Keycloak can only narrow scopes on a refresh, so the API scope must be in the sign-in request; the lab adds it automatically for Keycloak |
| Kerberos page: KDC not reachable | `docker compose ps kdc krb-app krb-client`, then `docker compose logs kdc` |
| Changed `LAB_PORT` | Update every redirect / reply URL in Entra and in `infra/keycloak/realm-trustbench.json` |
