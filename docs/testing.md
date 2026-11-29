# Testing

## Automated

| Suite | Command | Covers |
|---|---|---|
| Server unit (vitest) | `cd apps/server && npx vitest run` | SAML validation against signed fixtures, SCIM filter/PATCH, RBAC evaluator, dictionaries, redaction. **Entra admin against a fake Graph** (`test/fake-graph.ts`): blueprint bodies, full setup, consent, test users, assignments, no secrets in the trace, every drill break/fix, the guard (untagged apps, unmarked users and groups, a lab app whose tag was removed), Repair without duplicates or piled-up secrets (hand-made secrets kept), soft reset → identifier conflict, permanent reset → clean rebuild, status without tokens, Graph throttling and 401. **Role model, flow designer, sign-in debugger** (`test/lab-tools.test.ts`, incl. AADSTS53003 / 530036 and CAE `insufficient_claims`). **Entra sign-in logs** (`test/signins.test.ts`): Graph beta with `Prefer: include-unknown-enum-members`, per-policy results incl. report-only, authentication strength, methods used, the "policy list hidden" case, 401/403 without an admin or AuditLog.Read.All, the correlation ID filter keeps only GUID characters. **Claims and CAE** (`test/claims.test.ts`): cp1 merged into an existing claims request, invalid claims refused, `WWW-Authenticate` claims challenges decoded. **Lifecycle on Keycloak** (`test/lifecycle.test.ts`, against `test/fake-keycloak.ts`, a fake Keycloak admin API and KDC agent): admin token cache, one retry on a dropped socket, causes in errors (refused, timed out, wrong admin password), applying the role model (idempotent, leaves hand-added group roles alone, Keycloak down), every JML step checked in Keycloak, the KDC, SCIM, the RBAC policy and the lab sessions, a half-failed step, no password in the trace. **Lifecycle on Entra** (`test/lifecycle-entra.test.ts`, fake Graph with `p1: false` then `true`): tb- groups and their object IDs, the P1 warning, new app roles keep existing IDs, a foreign tb- group or tb-jml user is refused, joiner to cleanup with direct assignments on both apps, group-sourced roles with P1 |
| Kerberos agent | `cd apps/krb-client && node --test` | Argument validation for the allow-listed commands |
| Azure CLI agent | `docker compose --profile tools build entra-cli`, then `python3 -m py_compile` inside the image and a run with `INTERNAL_TOKEN` set | `/healthz`, 401 without the token, `/status` signed-out, `/token` 401 when signed out, tenant validation, device code shown after `/login`, `/logout` cancels a pending login (done by hand on 2026-11-08; not in CI) |
| Typecheck | `npx tsc --noEmit -p .` in `apps/web` and `apps/server` | |
| CI (GitHub Actions) | `.github/workflows/ci.yml`, on every push and pull request | Job `checks`: server typecheck + unit, web typecheck + build, Kerberos agent, `py_compile` of the Azure CLI agent. Both compose files and the bake file must parse. Job `e2e`: the stack with profile `test` from `.env.example`, waits for Keycloak, runs Playwright, uploads the report and the container logs on failure. No tenant, no secrets |
| End-to-end (Playwright) | `docker compose --profile test up -d --build`, then `cd tests/e2e && npx playwright test` | Stack health and UI; SCIM replay; Kerberos (kinit, SPNEGO, RBAC deny, wrong SPN, clock skew, stale keytab); one-click reset; Keycloak OIDC (roles, RBAC, local vs RP logout, API token, client credentials, 401/403, `cp1` merged into the claims request, invalid claims JSON refused); Keycloak SAML (SP-initiated, checks, RBAC, SLO, audience drill). **Entra ID admin offline** (both sign-in routes, CLI agent down, setup-app validation, admin-only APIs, Reset dialog "Everything" disabled, debugger, flow designer). **Navigation** (menu sections and current page, help panel on every page and remembered, Ctrl+K palette to a page and a lab, mobile drawer). **JML on Keycloak** (after every step the sign-in, roles, SCIM and Kerberos checks must pass; joiner → Lab.Editor at sign-in and a Kerberos ticket; mover → Lab.Viewer on the next sign-in; leaver → lab session gone, Keycloak "Account is disabled", Kerberos "revoked"; rehire; cleanup) |

**Published images:** before a push, build them locally (`docker buildx bake -f docker-bake.hcl --builder desktop-linux --set "*.platform=linux/amd64" --load`), start `examples/docker-compose.yml --profile test --profile tools up -d --pull never` (same project name and volumes as the dev stack, so it replaces it in place), and run the e2e suite. 2026-11-10: 19 passed, 5 skipped, 1 failed; the failure was a race in `04-entra-admin` (fixed: it now asks the Azure CLI agent before deciding to skip, checked from a cold server). Go back to the dev stack with `docker compose --profile test --profile tools up -d --build`. After a push, repeat it with the published images: in an empty folder copy the compose file out of the image (`docker create --name tb-setup jahmed22/trustbench-server`, `docker cp tb-setup:/app/docker-compose.yml .`, `docker rm tb-setup`), `docker compose --profile test --profile tools pull`, `up -d`, then the e2e suite. 2026-11-26, release `2026.11.26` pulled from Docker Hub: the copied file matched the repo byte for byte, all 8 containers up, e2e 19 passed + 6 skipped. Also check the GitHub route after a push: `curl -fsSLO https://raw.githubusercontent.com/jahmed-cloud/TrustBench/main/examples/docker-compose.yml` (PowerShell: `curl.exe`) in an empty folder, and the download must match `git show HEAD:examples/docker-compose.yml` byte for byte. 2026-11-30, repo made public: bash curl and PowerShell 7 curl.exe both downloaded it without sign-in, identical to the commit, `docker compose config` OK.

The e2e tests are offline: they need only the stack with the `test` profile. They use the Keycloak test users from `tests/e2e/helpers.ts`. `04-entra-admin` skips itself if an Entra admin is signed in, and it never saves a setup app: it only submits invalid values, which the server refuses.

Last results (2026-11-09, after CI, CA sign-in logs, CAE drill and the tenant run): unit 122/122, typecheck web + server clean, web build OK, e2e 19 passed + 6 skipped (`04-entra-admin` skips while an Entra admin is signed in). Earlier the same day: unit 108/108, Kerberos agent 4/4, e2e 20/20 (the lifecycle spec also 3 more times in a row). After the menu and help rework: e2e 18 passed + 6 skipped (`04-entra-admin` skips while an Entra admin is signed in); its debugger, flow designer and Reset dialog checks were re-run separately and pass. Six bugs were found this way, and mutation-checked: each fix reverted makes a test fail.

The lifecycle unit tests replace the global `fetch` with one that sends the KDC agent URL to the fake, the local test app to the network, and refuses everything else at once. Without that, the Keycloak reachability probe (`http://keycloak:8080`) waits about 3 s for DNS to fail.
- A cleared setting read back as `null` instead of its fallback.
- A half-finished setup left an untagged SAML app behind.

## Screenshots

The README images in `docs/images/` come from `tests/e2e/screenshots.mjs`. The repo is public, so take them from a **throwaway lab with no tenant**, never from your own lab (its volumes hold the tenant setup):

1. Stop your lab (`docker compose stop`). The throwaway lab needs the same ports.
2. `docker compose -p tbshots --env-file .env.example --profile test up -d --build`. This gives fresh volumes with lab defaults only.
3. `cd tests/e2e && node screenshots.mjs`. It resets the lab, imports the Keycloak SAML metadata, signs in as the practice user `kc-admin` and saves eight 1440x900 PNGs. `FULL=1` takes whole pages instead, for choosing what to show.
4. Look at every image before committing: only practice users, localhost URLs and lab placeholders.
5. `docker compose -p tbshots --profile test down -v`, then start your lab again.

2026-11-30: first set taken this way from `main` (`5736a7b`). Checked: no tenant, no real e-mail, no IDs.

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
11. **CAE:** on OpenID Connect, sign in with the `cp1` option, check *Access token lifetime* (hours, not minutes), revoke the test user's sessions in the portal, call Graph /me after a few minutes, expect the decoded claims challenge, then **Answer the challenge**.
12. **Sign-in debugger:** *Recent: TrustBench - web*. With the setup app and `Policy.Read.ConditionalAccess`, each policy shows with its result (report-only included); with the Azure CLI the card says the policy list is hidden.

Record what you find in [task.md](task.md) under "Next".

### Tenant runs

**2026-11-09, test tenant, Global Administrator through the Azure CLI agent** (the lab was first set up there on 2026-11-08):

- Preflight: everything available except *See which Conditional Access policy applied* (the CLI token has no `Policy.*` permission; expected).
- Repair with test users: all steps done (SCIM not requested); assignments already in place; SAML metadata imported (1 signing certificate); 2 older secrets removed. Afterwards each lab app holds one TrustBench secret, the one in use, and no drill reports broken.
- Client credentials with the new web secret: token for the lab API with `Lab.Read.All`.
- Sign-in logs (`/api/debug/signins?app=web`, Graph beta): `canReadCa` false, the entry marked as hidden, MFA required and "previously satisfied".
- Not yet run (needs the owner's interactive sign-in): steps 3 to 9 and 11 above.
