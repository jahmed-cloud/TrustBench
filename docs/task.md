# Task board

Status as of 2026-11-09. `[x]` done, `[~]` in progress, `[ ]` to do. Details for the Entra admin work are in [plans/entra-admin.md](plans/entra-admin.md).

## Next

- [~] Owner tests against a real Entra tenant (checklist in [testing.md](testing.md)). 2026-11-09: Repair through the Azure CLI agent on the test tenant passed every step; client credentials with the new secret works; sign-in logs read through Graph beta. Still to do by the owner: the interactive sign-ins (OIDC, SAML, `tb-` users), the drills, the CAE drill, Reset everything and rebuild
- [~] Fix whatever the tenant run finds. Likely suspects: replication timing, consent on tenants with restrictive policies, SCIM template ID, deleted-app listing in the recycle bin. Found and fixed on 2026-11-09:
  - Repair added a new year-long secret to the web and API apps on every run and never removed the old one. It now removes the older `trustbench …` secrets once the connections use the new one (hand-made secrets are kept); the tenant run removed 2
  - Without a CA read permission Graph sent an **empty** `appliedConditionalAccessPolicies` list (not a missing one), which read as "no policy applied". Without the permission an empty list is now shown as hidden
  - The Azure CLI token (`Directory.AccessAsUser.All`) was counted as able to read CA details; preflight now says it cannot
  - A sign-in that reused the session showed no methods (Graph lists only "Previously satisfied"); the debugger now says so
- [x] Commit and push the phase 1 and 2 work (2026-11-08)

## Backlog

- [ ] Okta provider adapter (`apps/server/src/providers/okta.ts`) and `labs/okta/`
- [ ] SAML claims customisation through Graph (claims mapping / custom claims policy)
- [~] **Conditional Access, CAE and phishing-resistant MFA.** Concept + hardening lab done ([labs/concepts/conditional-access.md](../labs/concepts/conditional-access.md)). Rule for all of it: **read-only on CA policies** and own test tenant only. The owner creates policies in the portal (report-only first, break-glass excluded); TrustBench never creates or changes them (tenant-wide blast radius, outside the tagged-object guard). Still to build, in this order:
  - [x] 2026-11-09 **See which policy applied.** Add `Policy.Read.ConditionalAccess` (read-only) to the setup app's permission list and preflight. Without it Graph omits `appliedConditionalAccessPolicies` from sign-ins, so the debugger's *Entra sign-in logs* card shows only `success / failure / notApplied`. Also needs Global Reader, Security Reader, Security Admin or Conditional Access Admin. Then show per policy: result (incl. `reportOnly*`), grant and session controls, and authentication details (beta `authenticationDetails`; v1.0 has no `mfaDetail`, so the current `mfa` field is always empty). Done: Graph beta + `Prefer: include-unknown-enum-members` (report-only results), per-policy result / controls / authentication strength / unmatched condition, methods used, protocol, original transfer method, auth context, session lifetime; the card says when Graph hides the policy list
  - [ ] **CA view on Entra ID admin.** List the policies that apply to the TrustBench apps (state on / report-only / off, users, grant controls, authentication strength, authentication flows, locations) and flag gaps against the lab checklist. Link out to Maester / Zero Trust Assessment for whole-tenant posture instead of rebuilding a scanner
  - [x] 2026-11-09 **CAE drill.** Toggle on the OIDC page that adds `{"access_token":{"xms_cc":{"values":["cp1"]}}}` to the claims parameter; show the token lifetime (`exp - iat`, up to 28 h); surface the Graph `WWW-Authenticate` header (`error="insufficient_claims"`, base64 `claims`) in the call result and trace, decode it, and an **Answer the challenge** button that signs in again with those claims merged. Explain the limits: critical events are enforced by Exchange / SharePoint / Teams (up to 15 min), Graph enforces IP-location policy only for IP-range named locations, no guests. Done: `cp1` toggle and **CAE drill** card on `/test/oidc`, access token lifetime + `xms_cc` in the session summary, `graph.claims_challenge` trace step, decoded claims and **Answer the challenge** (`apps/server/src/oidc/claims.ts`). Not yet run against a tenant
  - [ ] **Step-up with authentication context.** A lab API endpoint that answers 401 + claims challenge for `acrs` `c1` unless the token carries it, so learners can wire an auth-context policy (for example phishing-resistant MFA for `c1`) and watch the step-up
  - [x] 2026-11-09 **Debugger patterns:** `AADSTS53003` (blocked by CA), `AADSTS530036` (refresh token protocol-tracked by an authentication-flows policy), CAE `insufficient_claims` bodies
  - [ ] **Lab:** *Test CA, phishing-resistant MFA and CAE on your own tenant*: authentication strength (report-only → on for `tb-viewer`), block device code flow (OAuth page card 3 → `AADSTS53003`), auth context step-up, CAE revocation. Prereqs: Entra ID P1 (P2 for risk), a passkey / FIDO2 key or Windows Hello for Business registered for the test user
- [~] Optional: make the repo public, add CI (unit + e2e with Keycloak). CI added 2026-11-09 (`.github/workflows/ci.yml`); it touches no tenant. Repo public since 2026-11-30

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
- [x] 2026-11-10 / 2026-11-26 **Docker Hub images**: eight public images `docker.io/jahmed22/trustbench-*` (amd64 + arm64) from `docker-bake.hcl`; `examples/docker-compose.yml` runs the lab without a clone and is also inside the server image (`/app/docker-compose.yml`, copied out with `docker cp`, since the GitHub repo is private); proxy and Keycloak images carry the Caddyfile and realm; CI checks both compose files and the bake file. Releases: `2026.11.10` (lab-api failed in the first run, log lost; pushed on retry), `2026.11.26` (compose file in the server image) = `latest`. README quick start leads with the Docker Hub route
- [x] 2026-11-30 **Repo public**: history scanned for secrets first (lab fixtures only); quick start, compose header, LinkedIn article and Docker Hub text now download the compose file from GitHub, with `docker cp` from the server image as the fallback. README screenshots (`docs/images/`, `tests/e2e/screenshots.mjs`, taken from a throwaway lab with no tenant; see testing.md). MIT license the same day (`LICENSE`, README section, OCI label `org.opencontainers.image.licenses` on the next image release)
- [x] 2026-11-09 **CI, CA sign-in logs, CAE drill, first tenant fixes**
  - GitHub Actions: unit, typecheck, build, Kerberos agent, e2e with Keycloak (no tenant)
  - Sign-in debugger reads Graph beta: per-policy CA results incl. report-only, methods used, protocol, auth context; read-only `Policy.Read.ConditionalAccess` added to the setup app and preflight
  - CAE drill on `/test/oidc` (cp1, token lifetime, decoded claims challenge, Answer the challenge)
  - Unit tests 108 → 122
- [x] 2026-11-09 **Menu, UI and help text**
  - Menu regrouped by workflow: Start here, Set up, Test sign-in, Identity & access, Troubleshoot; one registry (`apps/web/src/site.ts`) drives the menu, page titles, breadcrumb, palette and help
  - "How to use this page" panel on every page (steps, things worth knowing, related labs with progress, primary sources); `?` or the Help button toggles it, remembered per page
  - Ctrl+K / `/` palette to jump to any page or lab; mobile menu is a drawer (was a `<select>` that reloaded the page)
  - Polish: active-item marker, breadcrumb, scroll to top on page change, visible keyboard focus, cards no longer overflow on phones
  - e2e `06-navigation.spec.ts` (4 tests)
- [x] 2026-11-09 `scripts/reset.ps1 -Everything` (`-KeepInRecycleBin`, `-Rebuild`, `-TestUsers`, `-SignOutAdmin`): asks for the tenant ID, then follows the job
