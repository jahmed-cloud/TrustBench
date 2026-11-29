# TrustBench

A Docker-based workbench for SSO engineers. Use it to **configure** single sign-on against Microsoft Entra ID (plus an offline Keycloak), **run** every flow, and **see** what goes over the wire. Break things on purpose, read the error, fix it, then reset with one click.

![TrustBench dashboard: a test page per protocol, the connections, Entra ID admin status, guided-lab progress and the lab services](docs/images/dashboard.png)

| Protocol | What you can do |
|---|---|
| **OpenID Connect** | Auth code + PKCE sign-in; ID/access token inspector with claim explanations; refresh; UserInfo and Graph calls; local, RP-initiated and front-channel logout; `prompt`/`login_hint`/`max_age`/`form_post` options; client secret or certificate (`private_key_jwt`) |
| **OAuth 2.0** | Client credentials, device code, multi-resource refresh, on-behalf-of. A protected API that explains 401 vs 403 (audience, `scp`, app `roles`) |
| **SAML 2.0** | SP-initiated and IdP-initiated SSO; metadata import; signed AuthnRequests; assertion inspector with a validation checklist; encryption; single logout |
| **Kerberos / SPNEGO** | A complete offline realm (MIT KDC, workstation, Negotiate-protected web app). kinit / klist / kvno / curl, a KDC log, and drills (wrong SPN, stale keytab, clock skew) |
| **SCIM 2.0** | A provisioning target for Entra with its PATCH quirks handled, a live request log, an offline replay of an Entra conversation, and a public URL via tunnel |
| **RBAC** | One policy for every protocol: app roles, group → role and principal → role maps, enforced pages, and the reason behind every allow or deny |
| **Entra ID admin (GUI)** | Sign in as a tenant admin, create and configure the OIDC, API, SAML (and SCIM) apps with one button, change assignments, claims, secrets and certificates, run break-it drills in the real tenant, and delete it all again |
| **Identity lifecycle** | A role model designer (roles, department → group → roles) applied to Keycloak, Entra and the RBAC policy, and joiner / mover / leaver / rehire checked across OIDC, SAML, SCIM and Kerberos |

It also includes **26 guided labs** with automatic progress checks, break-it drills, a live **protocol trace** (exported with secrets redacted), a **sign-in debugger** (paste an error page, callback URL, token, SAML message or trace event), a **flow designer** (which protocol and grant for which app), offline **decoder tools** (JWT, SAML, AADSTS/Kerberos error lookup), and **one-click reset**.

> ⚠️ Training lab. It binds to `127.0.0.1` only. Use test tenants and test accounts, never production apps.

## Screenshots

<table>
<tr>
<td width="50%"><a href="docs/images/openid-connect.png"><img src="docs/images/openid-connect.png" alt="OpenID Connect page signed in with the offline Keycloak: token summary with roles and scopes, sign-in options and break-it drills"></a><br><b>OpenID Connect</b>: sign in with PKCE, then read the decoded tokens, roles and scopes. Break-it drills sit beside them.</td>
<td width="50%"><a href="docs/images/saml.png"><img src="docs/images/saml.png" alt="SAML 2.0 page after an SP-initiated sign-in: every validation check of the assertion as a checklist"></a><br><b>SAML 2.0</b>: every check on the assertion as a checklist (destination, issuer, signature, audience, time window, NameID).</td>
</tr>
<tr>
<td><a href="docs/images/entra-admin.png"><img src="docs/images/entra-admin.png" alt="Entra ID admin page: connect with your own setup app or the Azure CLI device code, with the permissions each feature needs"></a><br><b>Entra ID admin</b>: connect an admin of your test tenant, then create and configure every app with one button.</td>
<td><a href="docs/images/sign-in-debugger.png"><img src="docs/images/sign-in-debugger.png" alt="Sign-in debugger explaining AADSTS50011 with the cause, the fix and a link to the setting"></a><br><b>Sign-in debugger</b>: paste an AADSTS error, a callback URL, a token or a SAML message and get the cause and the fix.</td>
</tr>
<tr>
<td><a href="docs/images/flow-designer.png"><img src="docs/images/flow-designer.png" alt="Flow designer recommending the device authorization grant for a device without a browser, with the message sequence"></a><br><b>Flow designer</b>: describe the app and get the protocol and grant, the message sequence and what to configure in Entra ID.</td>
<td><a href="docs/images/guided-labs.png"><img src="docs/images/guided-labs.png" alt="Guided labs grouped by protocol, each with level, duration and progress checks"></a><br><b>Guided labs</b>: 26 step-by-step labs whose progress checks run automatically.</td>
</tr>
<tr>
<td colspan="2"><a href="docs/images/protocol-trace.png"><img src="docs/images/protocol-trace.png" alt="Protocol trace listing the SAML and OIDC sign-ins step by step, with filters and a redacted export"></a><br><b>Protocol trace</b>: every redirect, token, assertion, Kerberos ticket and SCIM call in order. The export hides secrets.</td>
</tr>
</table>

The screenshots come from a lab with no tenant connected, signed in as the Keycloak practice user `kc-admin`. To retake them, see [docs/testing.md](docs/testing.md#screenshots).

---

## Quick start

Requirements: Docker Desktop with Compose v2 (Windows, macOS on Intel or Apple silicon, or Linux). Two ways in:

### A. From Docker Hub (no clone, no build)

The images are public on Docker Hub ([jahmed22/trustbench-*](https://hub.docker.com/u/jahmed22)), for amd64 and arm64. All you need is one file, [examples/docker-compose.yml](examples/docker-compose.yml). In an empty folder, download it.

macOS, Linux or Git Bash:

```bash
curl -fsSLO https://raw.githubusercontent.com/jahmed-cloud/TrustBench/main/examples/docker-compose.yml
```

Windows PowerShell:

```powershell
curl.exe -fsSLO https://raw.githubusercontent.com/jahmed-cloud/TrustBench/main/examples/docker-compose.yml
```

Then start the lab with the offline Keycloak:

```bash
docker compose --profile test up -d
```

No curl, or GitHub blocked on your network? The same file is inside the server image, so Docker alone can copy it out:

```bash
docker create --name tb-setup jahmed22/trustbench-server
docker cp tb-setup:/app/docker-compose.yml .
docker rm tb-setup
```

Open **https://localhost:8443** and accept the certificate warning once (Caddy's local CA; the root is at `/data/caddy/pki/authorities/local/root.crt` in the `proxy` container if you want to trust it).

| Want | Command |
|---|---|
| The lab only (Entra ID, no Keycloak) | `docker compose up -d` |
| Add the Azure CLI agent for the Entra admin page | `docker compose --profile test --profile tools up -d` |
| A public URL for SCIM from Entra | add `--profile tunnel` |
| Update to the newest images | `docker compose pull`, then `up -d` again |
| Pin a release instead of `latest` | `TRUSTBENCH_TAG=2026.11.26` in a `.env` file next to the compose file |
| Stop, keep the data | `docker compose down` |
| Remove everything, data included | `docker compose --profile test --profile tools --profile tunnel down -v` |

Lab settings (Keycloak admin password, Kerberos passwords, Entra IDs) are environment variables with lab defaults; override them in that `.env` file (same names as [.env.example](.env.example)).

### B. From source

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

Node is only needed for development and the e2e tests. Maintainers publish the images with `docker buildx bake -f docker-bake.hcl --builder desktop-linux --push` ([docker-bake.hcl](docker-bake.hcl); the steps are in [docs/testing.md](docs/testing.md)).

### Finding your way around

The menu follows the order you work in: **Start here** (dashboard, guided labs, flow designer), **Set up** (Entra ID admin, connections), **Test sign-in** (OIDC, OAuth 2.0, SAML, Kerberos), **Identity & access** (SCIM, RBAC, roles and lifecycle) and **Troubleshoot** (sign-in debugger, protocol trace, decoder tools).

- Every page has a **How to use this page** panel under its title: the steps, things worth knowing, the labs that practise it and the specs behind it. Press <kbd>?</kbd> or click **Help** in the top bar to open or close it.
- Press <kbd>Ctrl</kbd>+<kbd>K</kbd> (or <kbd>/</kbd>) to jump to any page or lab by name.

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

1. **From the GUI (quickest).** Open **Entra ID admin**, connect an admin and click **Set up everything** (lab *Getting started → Set up Entra ID from the GUI*). TrustBench creates the web app, the API app (scopes and app roles) and the SAML enterprise app. It can also create test users `tb-admin`, `tb-editor` and `tb-viewer`, and SCIM provisioning. It grants admin consent, assigns roles and imports everything into the connections. Every Microsoft Graph call shows in the trace, with secrets redacted.

   You can connect the admin in two ways:
   - **Your setup app** (recommended): register `TrustBench - Setup` once by hand; the page lists the redirect URI and permissions to copy. Sign-in is the normal Microsoft page, with MFA.
   - **The Azure CLI** with a device code. It runs in a small optional container:

     ```bash
     docker compose --profile tools up -d entra-cli
     ```

   The admin token stays in the server's memory: never on disk, never in the browser. TrustBench only changes or deletes apps tagged `trustbench` and users with the `tb-` prefix **and** the company name *TrustBench lab*. Your setup app and the rest of the tenant are never touched.
2. **By hand (best for learning).** Follow *OIDC → Register an app in Entra ID* and *SAML → SAML enterprise app*. The **Connections** page shows every value to paste into Entra, with copy buttons.

You can also pre-seed IDs through `ENTRA_*` variables in `.env`.

### SCIM from Entra (public URL)

Entra's provisioning service runs in Microsoft's cloud, so it needs a public HTTPS URL. This starts a Cloudflare quick tunnel that exposes **only** `/scim/v2/*`, protected by the bearer token:

```bash
docker compose --profile tunnel up -d
```

The SCIM page shows the tenant URL and the token. Without a tenant, use **Replay an Entra provisioning conversation**. Each replay first removes its own demo user and group, so you can run it as often as you like.

---

## One-click reset

The **Reset lab** button in the header offers three modes:

- **Reset lab state** signs out all test sessions and clears the trace, SCIM users and groups, lab progress, drills and the joiner / mover / leaver scenario. It also re-creates the Kerberos realm and keytab. Connections and certificates are kept.
- **Factory reset** does all of the above, deletes connections, generated certificates, the RBAC policy and the SCIM token, and re-creates the defaults from `.env` and the bootstrap output. While the Entra apps exist, it keeps the certificates Entra has a copy of, and your setup app.
- **Everything, including Entra** needs a connected Entra admin. It deletes the TrustBench apps, test users and lab groups in the tenant, by default permanently (skipping the 30-day recycle bin, so identifiers can be reused). It then does a factory reset and, if you ask, runs **Set up everything** again.
- **Also sign out of the identity provider** redirects to the IdP logout afterwards. A local reset does not end the Entra session.

From the command line:

```powershell
.\scripts\reset.ps1            # lab state
.\scripts\reset.ps1 -Factory   # factory
.\scripts\reset.ps1 -Everything                     # Entra too (admin signed in; asks for the tenant ID)
.\scripts\reset.ps1 -Everything -Rebuild -TestUsers # ...then set everything up again
.\scripts\reset.ps1 -Hard      # docker compose down -v + rebuild (asks first)
```

---

## Why TrustBench adds value

Most people learn SSO by reading a protocol spec, or by clicking through a portal once and hoping it sticks.
TrustBench closes the gap between the two:

- **You configure a real IdP, not a mock.** The same app registrations, claims, certificates and consent you
  would set up in production - against Entra ID, or an offline Keycloak when you have no tenant.
- **You see the wire.** Every redirect, token, assertion, ticket and SCIM call is in the trace, decoded, with
  the AADSTS/Kerberos error explained. The token inspector tells you what each claim is *for*.
- **You break things on purpose.** Each drill introduces one real misconfiguration (wrong reply URL, expired
  secret, missing assignment, wrong audience) so you learn the error *and* the fix - then reset in one click.
- **One policy, every protocol.** The RBAC model shows the same roles arriving as an OIDC `roles` claim, a SAML
  attribute, a SCIM resource and a Kerberos principal map, so authorization stops being per-protocol folklore.
- **Lifecycle, end to end.** Joiner / mover / leaver / rehire run across the IdP, Kerberos, SCIM and live
  sessions, so you can see exactly what a departing user can still do, and for how long.

## What makes it safe to test with

The point is to experiment without risking your machine or tenant:

- **Local only.** Every port binds to `127.0.0.1`. The console has no login; only test sign-ins go through an IdP.
- **Guardrailed tenant writes.** TrustBench only changes or deletes objects it created - apps tagged `trustbench`,
  users with the `tb-` prefix **and** the "TrustBench lab" marker, and `tb-` lab groups. It refuses everything
  else, including a lab-named object it didn't create. Your setup app and the rest of the tenant are never touched.
- **Secrets stay put.** Admin tokens live in server memory only, never on disk or in the browser. Trace exports
  are redacted.
- **One-click undo.** Lab, factory, and "everything, including Entra" resets return you to a clean state, and
  permanent teardown even clears the recycle bin so identifiers can be reused.
- **Test tenants only.** Use a free developer tenant and test accounts. The security labs (e.g. Conditional
  Access) are explicit about report-only mode and break-glass accounts so you never lock yourself out.

> Testing is scoped to **your own** test tenant and the apps TrustBench creates. It is a workbench for building
> *more secure access*, not a tool for probing tenants you don't administer.

## Set up at a glance

```
No tenant?  ── docker compose --profile test up -d ──►  Keycloak realm + test users  ──►  start the labs
Have a tenant?
  ├─ Fastest:  /entra → connect admin → "Set up everything"  ──►  apps, consent, (test users, SCIM) created
  └─ By hand:  Connections page shows every value to paste into Entra (best for learning)
Then:  test sign-in (OIDC / SAML) → read the trace → run a drill → Fix → reset
```

See **Quick start** above for the exact commands; the lab *Getting started → Set up Entra ID from the GUI*
walks the one-button path, and *OIDC/SAML → Register…* walk the manual path.

## Learn the protocols

New to how these differ? Start with the [protocol cheat sheet](labs/concepts/protocol-cheatsheet.md) - when to
use OIDC vs OAuth 2.0 vs SAML vs Kerberos vs SCIM, what each token proves, and which legacy flows to avoid - then
[Harden access with Conditional Access](labs/concepts/conditional-access.md).

| Protocol | Answers | Carries identity as | Reach for it when |
|---|---|---|---|
| **OIDC** | Who is the user? | ID token (JWT) | Signing users in to web / SPA / mobile apps |
| **OAuth 2.0** | May this client call that API? | Access token (JWT) | API access, delegated or app-only |
| **SAML 2.0** | Who is the user? | Signed XML assertion | Enterprise SaaS and older apps |
| **Kerberos** | Who is the user? | Service ticket | Windows / intranet apps, file shares |
| **SCIM 2.0** | Does the account exist, correctly? | User/Group resource | Provisioning and deprovisioning |

## Further reading

Primary sources for every protocol and Entra feature here - specs, Microsoft docs, and the security guidance
behind the guardrails and drills - are collected in [docs/reading.md](docs/reading.md).

## Architecture

```
Browser ──https://localhost:8443──► proxy (Caddy, tls internal)
                                      ├─► server   Express API + React UI + OIDC/SAML/SCIM/RBAC/trace (SQLite)
                                      └─► lab-api  protected resource API: JWKS validation, scp / roles, OBO
server ──► login.microsoftonline.com, graph.microsoft.com   (Entra)
server ──► keycloak:8080                                    (profile "test", browser uses localhost:8180)
server ──► entra-cli:7100                                   (profile "tools": Azure CLI device-code sign-in)

Kerberos network (realm LAB.LOCAL)
  kdc (MIT krb5 + admin agent) ◄── krb-client "workstation" (allow-listed kinit/klist/kvno/curl)
                                └──► krb-app (SPNEGO web service, keytab, RBAC)

Profiles: test → keycloak · tunnel → cloudflared (SCIM only) · tools → entra-cli (az CLI agent)
```

| Path | Contents |
|---|---|
| `apps/server` | Node 24 + TypeScript (native type stripping), Express 5, `openid-client`, `@node-saml/node-saml`, `jose`, SQLite (`node:sqlite`) |
| `apps/web` | React 19 + React Router 7 + Tailwind 4 (Vite) |
| `apps/lab-api` | Protected API (jose) |
| `apps/krb-app`, `apps/krb-client`, `infra/kerberos` | Kerberos lab |
| `apps/server/src/entra-admin` | Entra admin: sign-in, Microsoft Graph client and guard, one-button setup / teardown, changes and drills |
| `apps/server/src/jml` | Role model and joiner / mover / leaver for Keycloak and Entra |
| `apps/entra-cli` | Optional Azure CLI agent (device code), profile `tools` |
| `apps/server/src/providers` | IdP adapters: `entra`, `keycloak`, `generic` |
| `labs/` | Guided labs: markdown with YAML front matter and checks |
| `infra/` | Caddy, Keycloak realm, Kerberos KDC |
| `docs/` | Project context, architecture, decisions, security, testing, task list |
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
- Entra admin tokens live in server memory only. Graph writes are refused unless the target carries the TrustBench tag or marker.
- `.env`, the data volumes and the exported CA certificate are git-ignored.

---

## Development

```bash
cd apps/server && npm ci && npm test        # vitest: SAML, SCIM, RBAC, Entra setup against a fake Graph, role model, debugger, flows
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
- Entra ID admin page without a tenant: both sign-in routes, form validation, admin-only APIs, the Reset dialog, sign-in debugger and flow designer
- Joiner / mover / leaver / rehire on Keycloak: roles at sign-in, RBAC, Kerberos tickets refused for a leaver

The Entra setup itself is unit-tested against an in-memory fake of Microsoft Graph (`apps/server/test/fake-graph.ts`); try it against your own tenant with the lab *Set up Entra ID from the GUI*.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Browser warns about the certificate | Run `scripts/trust-ca.ps1`, or accept the warning once |
| "No matching sign-in transaction" after sign-in | The session cookie did not come back. Use `https://localhost:8443`, not `127.0.0.1`, and allow cookies |
| Keycloak shows "not started" on the dashboard | `docker compose --profile test up -d`, then wait about 30 s |
| Keycloak asks for the password again after a local logout | Remove `offline_access` from the Keycloak sign-in scopes. Keycloak always issues a refresh token, and `offline_access` makes the login an offline session with no SSO session behind it. Entra needs `offline_access`; Keycloak does not |
| OAuth 2.0 page: API token has no `trustbench-api` audience (Keycloak) | Sign in again. Keycloak can only narrow scopes on a refresh, so the API scope must be in the sign-in request; the lab adds it automatically for Keycloak |
| Kerberos page: KDC not reachable | `docker compose ps kdc krb-app krb-client`, then `docker compose logs kdc` |
| Changed `LAB_PORT` | Update every redirect / reply URL in Entra and in `infra/keycloak/realm-trustbench.json` (or run **Repair** on the Entra ID admin page) |
| Set up everything: "identifierUris … already exists" | An earlier TrustBench SAML app is in the recycle bin. Reset **Everything, including Entra** with **Delete permanently**, then set up again |
| Entra ID admin: the Azure CLI card says the agent is not running | `docker compose --profile tools up -d entra-cli` |
| A change or drill in Entra has no effect yet | Entra replicates changes within a minute or two. Wait, then sign in again with `prompt=login` |
| SCIM step skipped during setup | Start the tunnel and run **Repair**, and use the setup app: Azure CLI tokens never have `Synchronization.ReadWrite.All` |

## License

TrustBench is released under the [MIT License](LICENSE). The Docker images also contain third-party software (Node.js and npm packages, Caddy, Keycloak, MIT Kerberos, Azure CLI) under their own licenses.

## Support the Project

If TrustBench helps you learn, test or troubleshoot single sign-on:

- ♥ [Sponsor the project on GitHub](https://github.com/sponsors/jahmed-cloud)
- ⭐ Star this repository so other SSO engineers can find it

Built by Junaid Ahmed — [jahmed.cloud](https://jahmed.cloud)
