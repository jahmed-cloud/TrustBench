# Context

## What TrustBench is

A Docker-based workbench where SSO engineers learn to **configure** single sign-on, **run** every flow and **see** what goes over the wire. You break things on purpose, read the error, fix it, and reset with one click.

- **Owner:** Junaid Ahmed (GitHub `jahmed-cloud`)
- **Repository:** https://github.com/jahmed-cloud/TrustBench (public since 2026-11-30), branch `main`
- **Local folder:** `C:\Users\jahmed\Desktop\Junaid\SSO-Testing app`
- **Started:** 2026-11-07. Named TrustBench on 2026-11-08 (it was "SSO Lab" before).

## Audience and goals

- SSO and identity engineers who need to practise configuring an IdP and debugging sign-in, safely.
- First IdP: **Microsoft Entra ID**. **Keycloak** runs locally as an offline practice IdP and for automated tests. **Okta** and others come later through provider adapters.
- Everything should be doable from the GUI: connect, set up, test sign-in and sign-out, change settings, run drills, reset.

## Scope

| Area | State |
|---|---|
| OIDC + OAuth 2.0 (auth code + PKCE, refresh, client credentials, device code, OBO, protected API) | Done |
| SAML 2.0 (SP- and IdP-initiated, assertion checks, encryption, SLO) | Done |
| Kerberos / SPNEGO (offline MIT KDC realm with drills) | Done |
| SCIM 2.0 (provisioning target, Entra quirks, replay, tunnel) | Done |
| RBAC across all protocols, protocol trace, decoder tools, one-click reset, 26 labs | Done |
| **Entra admin from the GUI** (admin sign-in, one-button setup, changes, drills, reset everything) | Built and tested offline; see [plans/entra-admin.md](plans/entra-admin.md). Not yet run against a tenant |
| **Role model designer, joiner/mover/leaver, sign-in debugger, flow designer** | Built; JML tested end to end on Keycloak; Entra path not yet run against a tenant |
| Okta provider | Later |

## Environment

- Windows 11, Docker Desktop (Engine 29, Compose v2), Node 24. Git Bash and PowerShell are both available; there is no `python` on the host.
- Everything binds to `127.0.0.1`. The UI is at **https://localhost:8443** (Caddy local CA). Keycloak is at http://localhost:8180.
- Compose project `trustbench`. Profiles: `test` (Keycloak), `tunnel` (cloudflared, SCIM only), `tools` (`entra-cli`, the Azure CLI agent).

## Current state (2026-11-09)

- Stack builds and runs. Tests:
  - unit 108/108, including the Entra setup against a fake Microsoft Graph and JML on Keycloak and Entra against fakes
  - e2e 24 (20 + 4 navigation), offline against Keycloak and the KDC, including JML with its per-protocol checks
  - Kerberos agent 4/4
  - Azure CLI agent smoke-tested in its container
- Not yet tried against a real Entra tenant: admin sign-in, "Set up everything", drills, the Entra JML path, reset everything, OIDC/SAML sign-in and the SCIM tunnel. The owner will do that with their tenant (checklist in [testing.md](testing.md)).
- Phase 1 and 2 work committed and pushed to `main` on 2026-11-08. Track progress in [task.md](task.md).
