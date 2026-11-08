# Task board

Status as of 2026-11-09. `[x]` done, `[~]` in progress, `[ ]` to do. Details for the Entra admin work are in [plans/entra-admin.md](plans/entra-admin.md).

## Next

- [ ] Owner tests against a real Entra tenant (checklist in [testing.md](testing.md)). Everything below was built and tested offline: against a fake Microsoft Graph, the real Keycloak and the real KDC. It has not yet run against a tenant.
- [ ] Fix whatever the tenant run finds. Likely suspects: replication timing, consent on tenants with restrictive policies, SCIM template ID, deleted-app listing in the recycle bin
- [x] Commit and push the phase 1 and 2 work (2026-11-08)

## Backlog

- [ ] Okta provider adapter (`apps/server/src/providers/okta.ts`) and `labs/okta/`
- [ ] SAML claims customisation through Graph (claims mapping / custom claims policy)
- [~] Conditional Access: concept + hardening lab done ([labs/concepts/conditional-access.md](../labs/concepts/conditional-access.md)). Next (code): a **read-only CA posture check** in the Entra admin / debugger that reads CA policies (`Policy.Read.All`) and flags gaps against the lab checklist. Keep it read-only and own-tenant; do **not** create/modify CA policies from TrustBench (tenant-wide blast radius, outside the tagged-object guard)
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
  - Unit: 74, including the Entra setup against a fake Graph (108 since 2026-11-09)
  - krb-client: 4
  - e2e: 20, including Entra admin offline and JML on Keycloak
- [x] 2026-11-08 Labs: *Set up Entra ID from the GUI*, *Role model and joiner / mover / leaver* (25 labs)
- [x] 2026-11-09 Docs: reading list ([reading.md](reading.md)); labs: *Harden access with Conditional Access* (defensive, own-tenant); README value / safety / setup-flow / protocol sections (26 labs)
- [x] 2026-11-08 Committed and pushed (`145ef8d`); Keycloak admin calls retry once on a dropped socket and name the cause
- [x] 2026-11-09 **JML unit tests** without Docker: fake Keycloak admin API and fake KDC agent (`test/fake-keycloak.ts`), Entra JML against the fake Graph with and without P1. Unit tests 74 → 108
  - Fixed: the lifecycle page always showed the Kerberos check as failed ("missing"): the KDC agent answers `{ principals: [...] }`, the check expected an array
  - Fixed: the Entra joiner now refuses up front when `tb-jml@<domain>` exists without the TrustBench marker (it used to fail later on a duplicate UPN)
  - A KDC agent outage during a step is a 503 that names the cause, not "fetch failed"
  - e2e now asserts the sign-in, roles, SCIM and Kerberos checks after every JML step, against the real Keycloak and KDC
- [x] 2026-11-09 **Menu, UI and help text**
  - Menu regrouped by workflow: Start here, Set up, Test sign-in, Identity & access, Troubleshoot; one registry (`apps/web/src/site.ts`) drives the menu, page titles, breadcrumb, palette and help
  - "How to use this page" panel on every page (steps, things worth knowing, related labs with progress, primary sources); `?` or the Help button toggles it, remembered per page
  - Ctrl+K / `/` palette to jump to any page or lab; mobile menu is a drawer (was a `<select>` that reloaded the page)
  - Polish: active-item marker, breadcrumb, scroll to top on page change, visible keyboard focus, cards no longer overflow on phones
  - e2e `06-navigation.spec.ts` (4 tests)
- [x] 2026-11-09 `scripts/reset.ps1 -Everything` (`-KeepInRecycleBin`, `-Rebuild`, `-TestUsers`, `-SignOutAdmin`): asks for the tenant ID, then follows the job
