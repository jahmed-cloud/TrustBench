# Architecture

## Services

```
Browser ──https://localhost:8443──► proxy (Caddy, tls internal)
                                      ├─► server   Express API + React UI + OIDC/SAML/SCIM/RBAC/trace (SQLite)
                                      └─► lab-api  protected resource API (JWKS validation, scp / roles, OBO)
server ──► login.microsoftonline.com, graph.microsoft.com     (Entra)
server ──► keycloak:8080                                      (profile "test"; the browser uses localhost:8180)
server ──► entra-cli:7100                                     (profile "tools"; Azure CLI agent, device code)

Kerberos network (realm LAB.LOCAL)
  kdc (MIT krb5 + admin agent) ◄── krb-client "workstation" (allow-listed kinit/klist/kvno/curl)
                                └──► krb-app (SPNEGO web service, keytab, RBAC)
```

| Service | Port | Exposed to host | Notes |
|---|---|---|---|
| proxy | 8443 | 127.0.0.1:8443 | Caddy local CA; blocks `/internal/*` |
| server | 3000 | no | API, UI, protocol engines, SQLite in volume `lab-data` |
| lab-api | 4000 | no | Protected API for the OAuth 2.0 labs |
| kdc | 88, agent 7001 | no | MIT KDC + reset/admin agent (principals, keytab, rotate, lock/unlock for leavers) |
| krb-client | 7000 | no | Workstation agent (allow-listed commands, no shell) |
| krb-app | 8088 | no | SPNEGO service (`krb-app.lab.local`, alias `krb-app-alias.lab.local` for the wrong-SPN drill) |
| keycloak | 8080 | 127.0.0.1:8180 | Profile `test`; realm `trustbench` imported from `infra/keycloak/realm-trustbench.json` |
| cloudflared | metrics 2000 | no | Profile `tunnel`; public URL for `/scim/v2/*` only |
| entra-cli | 7100 | no | Profile `tools`; Azure CLI device-code agent (stdlib Python on the official Azure CLI image, `apps/entra-cli/agent.py`); profile volume `azure-cli-profile` |

Internal calls between containers carry `INTERNAL_TOKEN`.

## Code map

| Path | Contents |
|---|---|
| `apps/server/src/app.ts` | Express app, session (`trustbench_sid`, SQLite store), router mounting, static UI |
| `apps/server/src/providers/` | IdP adapters `entra`, `keycloak`, `generic` (`ProviderAdapter` in `types.ts`): fields, defaults, endpoints, logout params, capabilities, setup hints |
| `apps/server/src/oidc/`, `oauth2/`, `saml/`, `scim/`, `kerberos/` | Protocol engines and their routes |
| `apps/server/src/rbac.ts`, `rbac-routes.ts` | One policy for all protocols; decisions explain themselves |
| `apps/server/src/identity.ts` | Normalised identity (`roles`, `groups`, claims) per protocol |
| `apps/server/src/trace.ts` | Trace events, SSE stream, redaction |
| `apps/server/src/admin.ts` | One-click reset (lab / factory / everything), bootstrap import |
| `apps/server/src/connections.ts` | Connections store, defaults, seeding, bootstrap import |
| `apps/server/src/entra-admin/` | `graph.ts` (Graph client, retries, trace, guard), `auth.ts` (setup app + Azure CLI, tokens in memory), `blueprint.ts` (what gets created, pure), `setup.ts` (jobs: setup, teardown, rebuild), `manage.ts` (changes, drills, preflight), `routes.ts` |
| `apps/server/src/jml/` | `rolemodel.ts` (roles, birthright rules, preview, apply to the RBAC policy), `keycloak.ts` (Keycloak admin REST), `entra.ts` (lab groups, app roles, group assignments), `scenario.ts` (joiner / mover / leaver / rehire / cleanup and the checks), `routes.ts` |
| `apps/server/src/debugger.ts` | Sign-in debugger: detects what was pasted (event, JWT, SAML, URL, AADSTS, Kerberos) and returns findings with fixes and links; Entra sign-in logs |
| `apps/server/src/flows.ts` | Flow designer: app type + audience + needs → protocol, grant, sequence, Entra checklist |
| `apps/entra-cli/` | Azure CLI agent: `/status`, `/login` (device code), `/token`, `/logout`, protected by `INTERNAL_TOKEN` |
| `apps/web/src/` | React 19 UI: `pages/*`, `components/{ui,trace,identity,Layout,PageHelp,CommandPalette}.tsx`, `api.ts`. `site.ts` is the one registry for the menu sections, page titles, the Ctrl+K palette and each page's help text |
| `apps/lab-api`, `apps/krb-app`, `apps/krb-client`, `infra/kerberos` | Protected API and Kerberos lab |
| `labs/` | Guided labs: markdown with YAML front matter; `checks` are evaluated against trace and session |
| `apps/server/test/` | Vitest; `fake-graph.ts` is an in-memory Microsoft Graph for the Entra admin tests |
| `tests/e2e` | Playwright tests (offline, against Keycloak) |

## Data (SQLite `/data/trustbench.db`)

Tables: `connections`, `settings`, `sessions`, `trace_events`, `scim_resources`, `lab_progress`, `certs`.

- **Connections** hold named IdP configurations per protocol (`entra`, `entra-saml`, `keycloak`, `keycloak-saml`, plus your own).
- **Settings** hold the RBAC policy, the SCIM token, drill toggles, the session secret, the setup app (`entraAdmin.app`), the Entra test users (`entra.testUsers`), the role model (`rolemodel`, `rolemodel.entraGroups`) and the JML state (`jml.keycloak`, `jml.entra`). A stored `null` reads back as the caller's fallback.
- **Bootstrap file** `/bootstrap/entra.json` (mode 600) holds the IDs and secrets of the apps setup created; `importBootstrap()` turns it into the `entra` / `entra-saml` connections.
- **Certs** hold the generated SP signing and encryption certificates and the OIDC client certificate.

## Main flows

- **OIDC sign-in:** `/oidc/:slug/login` → IdP → `/oidc/:slug/callback`. Tokens are validated, normalised into an identity and stored in the session. Every step is a trace event.
- **SAML sign-in:** `/saml/:slug/login` (Redirect binding) → IdP → POST `/saml/:slug/acs`. The assertion is checked and turned into an identity.
- **RBAC:** `/api/rbac/resource/:id?identity=` and `/protected/:id` evaluate the policy against the identity's roles and groups and explain the decision.
- **Reset:** `POST /api/admin/reset` with mode `lab`, `factory` or `everything`. `everything` needs an admin. It starts a job: teardown in Entra, then a factory reset, then an optional rebuild and admin sign-out. The Reset dialog follows it through `GET /api/entra-admin/job`.
- **Entra admin:** admin token (setup app or Azure CLI) → `graph.ts` → setup / changes / teardown jobs (one at a time, polled by the page) → bootstrap file and connections updated → test sign-in. Every Graph call is a trace event (`entra-admin`), redacted.
- **Role model:** `PUT /api/lifecycle/model` → `POST /api/lifecycle/model/apply` writes Entra (app roles, `tb-` groups, group assignments when P1), the RBAC policy (group name and object ID → roles, resources) and Keycloak (realm roles, groups, group role mappings).
- **JML:** `POST /api/lifecycle/jml/:target/:step` runs the step on the IdP (Keycloak or Entra), the KDC (principal, lock, role map), the SCIM store and the lab sessions. `GET /api/lifecycle/jml/:target` checks what each protocol sees now.
- **Debugger:** `POST /api/debug/analyze` with any pasted text or `#eventId`; `GET /api/debug/signins` reads Entra sign-in logs (needs `AuditLog.Read.All` and Entra ID P1).

## Extending to another IdP

Add `apps/server/src/providers/<id>.ts` implementing `ProviderAdapter` and register it in `providers/index.ts`. Add guides under `labs/<id>/`. The protocol modules do not change.
