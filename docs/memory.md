# Memory

Things to remember between work sessions. Each entry says what is true and why it matters. Remove entries that stop being true.

## Owner preferences

- **Commits and pushes go out under the owner's name only:** `Junaid Ahmed <jahmed.cloud@outlook.com>`. Author **and** committer (`git -c user.name=… -c user.email=… commit`, also for `pull --rebase`). No co-author or "generated with" lines. The repo is public since 2026-11-30: never commit secrets, tenant names or personal e-mail addresses.
- Commit or push only when the owner asks.
- Product name is **TrustBench**; the slug is `trustbench` (Compose project, Keycloak realm, Entra tag, cookie `trustbench_sid`, entity IDs `urn:trustbench:sp:*`). Generic names stay generic: roles `Lab.Admin/Editor/Viewer`, scopes `Lab.Read/Write`, the `lab-api` service, Kerberos realm `LAB.LOCAL`.

## Identity provider gotchas (these are also teaching points)

- **Keycloak + `offline_access`:** Keycloak always issues a refresh token. Asking for `offline_access` turns the login into an *offline session*, so there is no SSO session and the next sign-in is not silent. Entra needs `offline_access` to get a refresh token at all. The Keycloak connection defaults therefore omit it.
- **Refresh tokens and new scopes:** Entra refresh tokens are multi-resource: they can mint tokens for any consented API later. Keycloak (and most IdPs) can only *narrow* scopes on refresh. Provider capability `refreshUpscope` captures this. For Keycloak the lab adds the API scope at sign-in.
- **Keycloak realm import:** if the realm JSON defines `clientScopes`, Keycloak does not create its built-in scopes. `basic`, `profile` and `email` must be defined explicitly, or tokens lose `sub`/`email` claims.
- **Cross-site cookies:** SAML POST to the ACS, OIDC `form_post` and the Entra front-channel logout iframe are cross-site, so the session cookie must be `SameSite=None; Secure`. That is why the lab runs HTTPS on localhost. Use `https://localhost:8443`, not `127.0.0.1`.
- **Entra identifier URIs** stay reserved by soft-deleted apps for 30 days. A permanent reset purges lab apps from the recycle bin, including ones left by an earlier non-permanent reset, so a rebuild can reuse `urn:trustbench:sp:entra-saml`.
- **Security groups are hard-deleted** (only Microsoft 365 groups go to the recycle bin), so purge skips them. Deleted *users* get their UPN prefixed with their object ID in the recycle bin.
- **Group → app role assignment needs Entra ID P1.** JML assigns users directly; group membership is still added for the `groups` claim.
- **The non-gallery SAML template** creates *untagged* objects. Tag them before any other call (the guard would refuse to clean up an orphan).
- **Azure CLI tokens** never carry `Synchronization.ReadWrite.All`, so SCIM setup needs the setup app. `az login` prints the device code on **stderr**.
- **`revokeSignInSessions`** kills refresh tokens and session cookies, not access tokens already issued (they live 60 to 90 min). That is the leaver gap the JML lab shows.
- **Entra access tokens are v1.0 or v2.0 only - there is no "v3".** TrustBench registers its API as `requestedAccessTokenVersion: 2`; the OIDC drill flips v1/v2 to show the `iss`/`ver` change. Don't confuse this with the artifact runtime contract.
- **Security-testing scope is defensive and own-tenant.** CA and "what can be bypassed" content is framed as misconfiguration → test (report-only / What If / sign-in logs) → fix, against the user's own test tenant and TrustBench's own apps. TrustBench must NOT create or modify Conditional Access policies (tenant-wide, outside the tagged-object guard); a future CA feature stays read-only (`Policy.Read.All`, posture check).
- **Keycloak admin API:** `POST /users` returns the new ID only in the `Location` header. Disabled users get "Account is disabled" on the login page. `POST /users/{id}/logout` ends all of a user's SSO sessions.
- **Intermittent "Keycloak is not reachable" right after a lab reset** (seen once in e2e, not reproduced; likely a pooled keep-alive socket Keycloak had already closed). `send()` in `jml/keycloak.ts` retries once on a dropped socket (ECONNRESET, `UND_ERR_SOCKET`) and names the cause in the error otherwise.
- **Sign-in logs: use Graph beta.** v1.0 has no `authenticationDetails` (the `mfaDetail` field is always empty there). Report-only CA results (`reportOnlySuccess`, `reportOnlyFailure`, ...) come back only with the header `Prefer: include-unknown-enum-members`.
- **`appliedConditionalAccessPolicies` is silently omitted** unless the token has `Policy.Read.ConditionalAccess` (or `Policy.Read.All` / `Policy.ReadWrite.ConditionalAccess`) **and** the user has Global Reader, Security Reader, Security Administrator or Conditional Access Administrator. No error: the property is just missing. TrustBench asks only for the read-only permission.
- **CAE needs the client to say `cp1`:** `claims={"access_token":{"xms_cc":{"values":["cp1"]}}}`. Then Graph tokens live up to 28 h and a revoked session gets `401` + `WWW-Authenticate: Bearer ... error="insufficient_claims", claims="<base64 JSON>"`. Answer by signing in again with those claims (merged with cp1). Graph enforces critical events and IP-range named locations only; no guests.

## Build and tooling gotchas

- **Docker Hub:** the owner is logged in as `jahmed22` (Docker Desktop credential store); images are public `docker.io/jahmed22/trustbench-*` (releases `2026.11.10`, `2026.11.26`). People download `examples/docker-compose.yml` from GitHub `main` (raw.githubusercontent.com), so change it only together with a Hub release that has the images it names. The same file ships inside the server image at `/app/docker-compose.yml` as the fallback (`docker cp`); keep that COPY in `apps/server/Dockerfile`. A multi-image push that fails part-way leaves the other repos pushed: check with `curl -s https://hub.docker.com/v2/namespaces/jahmed22/repositories` and re-run bake for the missing target only. Use `--builder desktop-linux` (containerd image store, multi-platform); the active builder on this host is `arg-builder` (from another project); leave it as it is. `examples/docker-compose.yml` uses the same project name `trustbench` and volume names as the dev compose, so switching between them keeps the lab data and the Azure CLI sign-in.
- **Docker Desktop crashed at start once** on a stale AF_UNIX socket `%LOCALAPPDATA%\docker-secrets-engine\engine.sock` (Windows cannot open or delete it: error 1920). Killing Docker Desktop and starting it again got past it.

- **Tailwind 4:** `@apply` only accepts utilities, not your own component classes. The `btn-*` variants each inline the base utilities.
- **React 19 types:** `JSX.Element` is not global; use `ReactNode`.
- **Node 24** runs `.ts` directly (type stripping). Imports need the `.ts` extension. No enums or namespaces.
- **Git Bash mangles container paths** in `docker compose exec ... /opt/...`. Prefix with `MSYS_NO_PATHCONV=1`.
- `docker compose exec server node -e "new DatabaseSync('/data/x.db')"` *creates* the file if it is missing. The real database is `/data/trustbench.db`; open it with `{ readOnly: true }`.
- Connection defaults are merged in **when a connection is saved** (`withDefaults()` in `connections.ts`). Changing a provider default does not change stored connections; update them through `PUT /api/connections/:slug` or do a factory reset.
- The SCIM demo replay deletes its own demo user and group first, so it can run repeatedly.
- Reset re-seeds the Kerberos realm, which writes `kdc.log` trace events right after `admin.reset`. Tests should not expect an empty trace after a reset.
- **`setSetting(key, null)` means "cleared":** `getSetting` returns the fallback for a stored `null` (it used to return `null`, which crashed `testUsers().map` after a teardown).
- **Unit tests set `BOOTSTRAP_DIR`** to a temp folder (`test/helpers.ts`); otherwise the Entra setup tests would write `entra.json` into the repo.
- **Help text vs e2e selectors:** Playwright `getByText('…')` is a substring match and counts hidden elements. Help panels render their body only when open (closed by default), and help strings must not repeat texts the e2e tests look up (for example the Entra card titles, the flow designer grant names, button names like *Reset lab*, *Analyze*, *Cancel*).
- **The Claude in-app browser pane does not trust Caddy's local CA**, so it cannot open https://localhost:8443. For visual checks use Playwright from `tests/e2e` (its config sets `ignoreHTTPSErrors`).
- **Host has no Python.** Scripted edits go in `.cjs` files in the scratchpad (written with the Write tool), not inline `node -e` or bash heredocs with JSX or template literals: the quoting breaks.
- **KDC passwords** must match `[A-Za-z0-9!#%^*()_+=\-.,:~]{8,64}` (no `?` or `@`); the JML password generator uses only letters, digits and `-+=#`.
- **KDC agent `GET /principals` answers `{ principals: [{ name, kvno, attributes, builtin }] }`**, not a bare array. A locked principal shows `DISALLOW_ALL_TIX` in `attributes`.
- **Fakes for tests:** `test/fake-graph.ts` (Graph; `p1: false` refuses group → app role assignment), `test/fake-keycloak.ts` (Keycloak admin API and KDC agent; `dropNext()`, `setDown()`). Stub the global `fetch` so unknown hosts fail at once: a DNS miss on `keycloak` costs about 3 s on Windows.
- The KDC agent and the entra-cli agent are baked into their images: rebuild them (`docker compose build kdc`, `docker compose --profile tools build entra-cli`) after changing `infra/kerberos/kdc/agent.ts` or `apps/entra-cli/agent.py`.

## Useful commands

```bash
docker compose --profile test up -d --build      # whole stack + Keycloak
cd tests/e2e && npx playwright test              # e2e (stack must be running)
cd apps/server && npx vitest run                 # unit tests
cd apps/web && npx tsc --noEmit -p .             # web typecheck
cd apps/krb-client && node --test validate.test.ts   # Kerberos agent
docker compose --profile tools up -d entra-cli   # optional Azure CLI agent
docker buildx bake -f docker-bake.hcl --builder desktop-linux --set "*.platform=linux/amd64" --load   # all 8 images, local test
TAG=2026.11.26 docker buildx bake -f docker-bake.hcl --builder desktop-linux --push   # publish latest + TAG, amd64 + arm64 (use the day's date)
```
