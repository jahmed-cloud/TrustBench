# Task board

Status as of 2026-11-08. `[x]` done, `[~]` in progress, `[ ]` to do. Details for the Entra admin work are in [plans/entra-admin.md](plans/entra-admin.md).

## Next

- [ ] Owner tests against a real Entra tenant (checklist in [testing.md](testing.md)). Everything below was built and tested offline: against a fake Microsoft Graph, the real Keycloak and the real KDC. It has not yet run against a tenant.
- [ ] Fix whatever the tenant run finds. Likely suspects: replication timing, consent on tenants with restrictive policies, SCIM template ID, deleted-app listing in the recycle bin
- [x] Commit and push the phase 1 and 2 work (2026-11-08)

## Backlog

- [ ] Okta provider adapter (`apps/server/src/providers/okta.ts`) and `labs/okta/`
- [ ] SAML claims customisation through Graph (claims mapping / custom claims policy)
- [ ] Conditional Access drills (report-only policies) for the debugger
- [ ] JML unit tests with a fake Keycloak admin API (today JML is covered by e2e only)
- [ ] `scripts/reset.ps1 -Everything` (needs the job polling the Reset dialog does)
- [ ] Optional: make the repo public, add CI (unit + e2e with Keycloak)

## Done

- [x] 2026-11-07 Initial build: OIDC/OAuth 2.0, SAML, Kerberos, SCIM, RBAC, trace, tools, reset, 23 labs, Keycloak realm, e2e tests
- [x] 2026-11-08 Fixed: Keycloak silent SSO (`offline_access`), Keycloak API token audience (`refreshUpscope`), repeatable SCIM replay
- [x] 2026-11-08 Renamed SSO Lab → TrustBench; pushed to GitHub (`jahmed-cloud/TrustBench`, private)
- [x] 2026-11-08 Docs folder
- [x] 2026-11-08 **Entra admin from the GUI (phase 1)**
  - Microsoft Graph layer: retries, replication waits, typed errors, trace events with redaction, lab-object guard
  - Admin sign-in: setup app (auth code + PKCE) and Azure CLI agent (`apps/entra-cli`, profile `tools`); preflight
  - One-button setup: API, web and SAML apps, consent, certificates, optional test users and SCIM, import, metadata
  - Repair (adopt) and rebuild
  - Changes from the GUI: assignments, my role, settings, secret rotation, certificate switch, token encryption, signing rollover, SCIM job control
  - Eight drills with Fix
  - Reset → Everything, including Entra
  - Page `/entra`, Dashboard card
  - `infra/entra-tools/entra.sh` removed
- [x] 2026-11-08 **Lifecycle, design and debugging (phase 2)**
  - Role model designer (`/lifecycle`), applied to Keycloak, Entra and the RBAC policy
  - Joiner / mover / leaver / rehire on Keycloak and Entra, with Kerberos lock and SCIM sync
  - Sign-in debugger (`/debug`), with Entra sign-in logs
  - Flow designer (`/flows`)
- [x] 2026-11-08 Tests
  - Unit: 74, including the Entra setup against a fake Graph
  - krb-client: 4
  - e2e: 20, including Entra admin offline and JML on Keycloak
- [x] 2026-11-08 Labs: *Set up Entra ID from the GUI*, *Role model and joiner / mover / leaver* (25 labs)
