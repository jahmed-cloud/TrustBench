# Testing

## Automated

| Suite | Command | Covers |
|---|---|---|
| Server unit (vitest) | `cd apps/server && npx vitest run` | SAML validation against signed fixtures, SCIM filter/PATCH, RBAC evaluator, dictionaries, redaction. **Entra admin against a fake Graph** (`test/fake-graph.ts`): blueprint bodies, full setup, consent, test users, assignments, no secrets in the trace, every drill break/fix, the guard (untagged apps, unmarked users and groups, a lab app whose tag was removed), Repair without duplicates, soft reset → identifier conflict, permanent reset → clean rebuild, status without tokens, Graph throttling and 401. **Role model, flow designer, sign-in debugger** (`test/lab-tools.test.ts`). **Lifecycle on Keycloak** (`test/lifecycle.test.ts`, against `test/fake-keycloak.ts`, a fake Keycloak admin API and KDC agent): admin token cache, one retry on a dropped socket, causes in errors (refused, timed out, wrong admin password), applying the role model (idempotent, leaves hand-added group roles alone, Keycloak down), every JML step checked in Keycloak, the KDC, SCIM, the RBAC policy and the lab sessions, a half-failed step, no password in the trace. **Lifecycle on Entra** (`test/lifecycle-entra.test.ts`, fake Graph with `p1: false` then `true`): tb- groups and their object IDs, the P1 warning, new app roles keep existing IDs, a foreign tb- group or tb-jml user is refused, joiner to cleanup with direct assignments on both apps, group-sourced roles with P1 |
| Kerberos agent | `cd apps/krb-client && node --test` | Argument validation for the allow-listed commands |
| Azure CLI agent | `docker compose --profile tools build entra-cli`, then `python3 -m py_compile` inside the image and a run with `INTERNAL_TOKEN` set | `/healthz`, 401 without the token, `/status` signed-out, `/token` 401 when signed out, tenant validation, device code shown after `/login`, `/logout` cancels a pending login (done by hand on 2026-11-08; not in CI) |
| Typecheck | `npx tsc --noEmit -p .` in `apps/web` and `apps/server` | |
| End-to-end (Playwright) | `docker compose --profile test up -d --build`, then `cd tests/e2e && npx playwright test` | Stack health and UI; SCIM replay; Kerberos (kinit, SPNEGO, RBAC deny, wrong SPN, clock skew, stale keytab); one-click reset; Keycloak OIDC (roles, RBAC, local vs RP logout, API token, client credentials, 401/403); Keycloak SAML (SP-initiated, checks, RBAC, SLO, audience drill). **Entra ID admin offline** (both sign-in routes, CLI agent down, setup-app validation, admin-only APIs, Reset dialog "Everything" disabled, debugger, flow designer). **Navigation** (menu sections and current page, help panel on every page and remembered, Ctrl+K palette to a page and a lab, mobile drawer). **JML on Keycloak** (after every step the sign-in, roles, SCIM and Kerberos checks must pass; joiner → Lab.Editor at sign-in and a Kerberos ticket; mover → Lab.Viewer on the next sign-in; leaver → lab session gone, Keycloak "Account is disabled", Kerberos "revoked"; rehire; cleanup) |

The e2e tests are offline: they need only the stack with the `test` profile. They use the Keycloak test users from `tests/e2e/helpers.ts`. `04-entra-admin` skips itself if an Entra admin is signed in, and it never saves a setup app: it only submits invalid values, which the server refuses.

Last results (2026-11-09): unit 108/108, Kerberos agent 4/4, e2e 20/20 (the lifecycle spec also 3 more times in a row). After the menu and help rework: e2e 18 passed + 6 skipped (`04-entra-admin` skips while an Entra admin is signed in); its debugger, flow designer and Reset dialog checks were re-run separately and pass. Six bugs were found this way, and mutation-checked: each fix reverted makes a test fail.

The lifecycle unit tests replace the global `fetch` with one that sends the KDC agent URL to the fake, the local test app to the network, and refuses everything else at once. Without that, the Keycloak reachability probe (`http://keycloak:8080`) waits about 3 s for DNS to fail.
- A cleared setting read back as `null` instead of its fallback.
- A half-finished setup left an untagged SAML app behind.

## Manual: real Entra tenant

Use a test tenant. You need Application Administrator (or Cloud Application Administrator) to create apps, Privileged Role Administrator or Global Administrator to grant admin consent, and User Administrator for test users.

1. **Connect an admin.** Entra page → set up the "TrustBench - Setup" app (or start the Azure CLI agent) → sign in. Preflight shows your roles and what will work.
2. **Set up everything** with test users. Expect API, web and SAML apps tagged `trustbench`, consent granted, connections imported, SAML metadata imported.
3. **OIDC:** sign in as yourself (Lab.Admin → `/protected/admin` 200) and as `tb-viewer` (403 on admin, 200 on viewer). Try local, RP-initiated and front-channel logout.
4. **SAML:** SP-initiated and IdP-initiated (My Apps). Check the validation tab and single logout.
5. **OAuth 2.0:** API token (Lab.Read), client credentials (Lab.Read.All), device code, on-behalf-of.
6. **Drills:** run each Entra drill, confirm the expected AADSTS code, then Fix.
7. **SCIM:** with the tunnel up, provision on demand and watch the SCIM log.
8. **Lifecycle:** run joiner, mover, leaver and check access after each step.
9. **Reset everything and rebuild.** Then check the portal: nothing tagged `trustbench` is left (and, with permanent delete, nothing in Deleted applications).
10. Repeat step 1 with the Azure CLI route.

Record what you find in [task.md](task.md) under "Next".
