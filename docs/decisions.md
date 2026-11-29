# Decision log

Newest last. Each entry: the decision, why, and what it costs.

### D-001 Node.js + TypeScript monorepo (2026-11-07)
Express 5 server, React 19 + Vite UI, Node 24 native type stripping. Chosen by the owner. One language across server, UI, agents and tests.

### D-002 Protocols in v1: OIDC + OAuth 2.0, SAML 2.0, Kerberos/SPNEGO, SCIM (2026-11-07)
Chosen by the owner. Entra's own Kerberos features (Seamless SSO, cloud Kerberos trust, App Proxy KCD) are covered as concept guides only.

### D-003 Kerberos as a self-contained Docker realm (2026-11-07)
MIT KDC, a workstation agent and a SPNEGO app. Fully offline, resettable, and safe to break.

### D-004 HTTPS on localhost through Caddy's local CA (2026-11-07)
SAML POST, `form_post` and front-channel logout are cross-site, so the cookie needs `SameSite=None; Secure`. Entra accepts `https://localhost:8443` reply URLs. Cost: a browser certificate warning unless the owner runs `scripts/trust-ca.ps1`.

### D-005 Keycloak as the offline IdP and test target (2026-11-07)
Lets the owner learn without a tenant and lets Playwright test real sign-in flows. Realm `trustbench` is imported at container start.

### D-006 Provider adapters (2026-11-07)
IdP differences (endpoints, logout params, claim names, capabilities like `obo`, `graph`, `refreshUpscope`) live in one adapter per IdP. Okta later means one new file plus labs.

### D-007 Keycloak sign-in omits `offline_access` (2026-11-08)
It turns the login into an offline session and breaks silent SSO. Keycloak issues refresh tokens anyway. Documented as a lab gotcha.

### D-008 Name: TrustBench (2026-11-08)
Chosen by the owner. Renamed everywhere before any Entra objects existed, so no tenant clean-up was needed.

### D-009 Entra admin sign-in: both a setup app and the Azure CLI (2026-11-08)
Chosen by the owner.
- **Main route:** a "TrustBench - Setup" app the owner registers once. Auth code + PKCE, so it works where device code is blocked, needs no extra container, and can hold `Synchronization.ReadWrite.All` for SCIM.
- **Fallback:** the real Azure CLI with device code in a container (profile `tools`), so nothing has to be registered first.

Cost: two sign-in paths to maintain; both feed one `getGraphToken()`.

### D-010 Admin tokens stay in server memory (2026-11-08)
Admin refresh tokens are never written to the DB and never reach the browser. Cost: sign in again after a server restart.

### D-011 Only touch objects TrustBench created (2026-11-08)
Every Graph write or delete checks the `trustbench` tag (apps, service principals) or the test-user marker (`tb-` prefix and `companyName = "TrustBench lab"`). The owner's setup app is untagged, so reset never deletes it.

### D-012 Optional test users (2026-11-08)
Chosen by the owner: setup can create `tb-admin`, `tb-editor` and `tb-viewer` with generated passwords, so RBAC can be tested as different people. Passwords are kept in the local lab DB so the GUI can show them; reset deletes the users.

### D-013 Replace `entra.sh` with TypeScript (2026-11-08)
The GUI needs step-by-step progress, retries and a guard. Keeping a bash copy of the same logic would drift, so the script goes away and the Azure CLI only provides a token. Done: `infra/entra-tools/entra.sh` and the `entra-tools` service are gone; `entra-cli` (stdlib Python agent on the official Azure CLI image) replaced them.

### D-014 Phase 2 interpretation (2026-11-08)
The owner asked for "role based protocol, help debug the application sign-in, help design the flow, joiner, mover and etc". Read as four features: a role model designer, joiner/mover/leaver scenarios, a sign-in debugger and a flow designer. See [task.md](task.md). Adjust if the owner meant something else.

### D-015 Lab groups have their own guard (2026-11-08)
Groups are guarded like test users, by **two marks**: a `tb-` mailNickname **and** a description starting "TrustBench lab". A group named `tb-something` that the owner made is still refused. Teardown deletes lab groups; they are security groups, which skip the recycle bin, so the purge step does not wait for them.

### D-016 Direct app role assignment for JML; groups are informational without P1 (2026-11-08)
Assigning a *group* to an app role needs Entra ID P1. JML therefore assigns the user directly on the web and SAML apps (works on any tenant) and still adds group membership, so the `groups` claim and the role model's group → role map can be shown. Applying the role model to Entra tries group assignment and reports a warning when the tenant lacks P1.

### D-017 What a factory reset keeps (2026-11-08)
While the Entra apps exist, a factory reset keeps the `entra` / `entra-saml` certificates, because Entra holds a copy: new ones would silently break `private_key_jwt` and SAML token encryption. It also keeps the setup app (`entraAdmin.*`) and the Entra test users (`entra.*`). It forgets the role model's Entra group IDs and the JML state; the next apply or Joiner finds or replaces them. A lab reset also restarts the JML scenario, because it rebuilds the Kerberos realm and the SCIM store the scenario depends on.

### D-018 Tag before anything can fail; purge the recycle bin of lab apps (2026-11-08)
Found while building the fake Graph:
- **Tag first.** The non-gallery SAML template creates untagged objects. Setup now tags the app and service principal straight after creating them, so a later failure never leaves an orphan the guard would refuse to delete.
- **Purge old leftovers too.** A permanent reset now also purges TrustBench-tagged apps that an earlier non-permanent reset left in the recycle bin. Otherwise those keep the SAML identifier taken, and a rebuild fails.

### D-019 One registry for menu, titles, search and help (2026-11-09)
`apps/web/src/site.ts` lists every page once: section, label, icon, one-line blurb, search keywords and its help (intro, steps, tips, related lab IDs, primary sources). The sidebar, mobile drawer, breadcrumb, document title, Ctrl+K palette and the "How to use this page" panel all read it, so a new page is added in one place and its help cannot drift from the menu. Help is shown in the page (under the title, collapsed by default, remembered per page) rather than in a separate help site, because learners need it next to the controls it describes. The menu is grouped by workflow (start → set up → test → identity & access → troubleshoot) instead of by protocol family.

### D-020 Public images on Docker Hub, built with bake (2026-11-10)
The owner chose **public** images under `docker.io/jahmed22` (a free plan allows one private repository; the stack has eight images), accepting that the source is readable in the images while the GitHub repo stays private. `docker-bake.hcl` builds all eight for linux/amd64 and linux/arm64 from the same Dockerfiles the dev compose uses, tagged `latest` plus a dated `TAG`. `examples/docker-compose.yml` only pulls, and travels inside the server image (`/app/docker-compose.yml`) so people can get it with `docker cp` while the repo is private: the Caddyfile and the Keycloak realm, which the dev compose bind-mounts, are baked into two thin images (`trustbench-proxy`, `trustbench-keycloak`), and the labs are already in the server image. The dev `docker-compose.yml` keeps `build:` only, so `docker compose up -d --build` never pulls a published image over local changes. Images carry no secrets: `.dockerignore` excludes `.env`, the Caddy root certificate and lab data; keys and certificates are generated at runtime into volumes. Publishing stays a manual maintainer step (no registry token in GitHub Actions yet).

**Update 2026-11-30:** the owner made the GitHub repo public. The quick start now downloads `examples/docker-compose.yml` from `raw.githubusercontent.com/jahmed-cloud/TrustBench/main/…`; the copy inside the server image stays as the fallback for networks without curl or GitHub. The file on `main` is what people download, so it changes only together with a Docker Hub release that has the images it names. The owner chose the **MIT** license (`LICENSE`); third-party software inside the images keeps its own licenses. Before the switch, the whole history (all branches) was scanned for keys, tokens, client secrets, private e-mail and the test tenant name: only lab fixtures were found.
