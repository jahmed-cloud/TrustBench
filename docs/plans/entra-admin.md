# TrustBench: manage Entra ID from the GUI (admin sign-in, one-button setup, changes, test, reset)

> **Status (2026-11-08): implemented**, together with phase 2 (role model, JML, debugger, flow designer). It is tested offline against a fake Graph, Keycloak and the KDC, and not yet against a real tenant. This file is the original plan; where the build differs:
> - **Drills:** eight instead of five. Added: public client flows off (AADSTS7000218), wrong SAML reply URL, and SAML assignment.
> - **Teardown** also deletes the role model's lab groups (guarded, see D-015 in [decisions.md](../decisions.md)). A permanent reset also purges TrustBench apps left in the recycle bin by an earlier reset (D-018).
> - **SAML setup** tags the template-created app and service principal first (D-018).
> - **Factory reset** keeps the Entra app certificates while the apps exist (D-017).
> - **Manual labs:** each got a "Prefer a shortcut?" note.
>
> The `entra-tools` references below describe the state before this work.

## Context

Today, creating the Entra apps needs the command line: `docker compose --profile tools run --rm entra-tools bootstrap` runs `infra/entra-tools/entra.sh`, which uses az CLI and a device code. After that, every change (role assignments, claims, break-it drills) is a manual step in the Entra portal. The user wants all of it in the GUI:

- sign in as an Entra admin from the GUI
- create the app registrations and configure SSO with one button
- make changes from the GUI
- test sign-in
- reset everything, Entra included, with one button

**Decisions made with the user**
- **Admin sign-in: both routes.**
  - Main route: a "TrustBench - Setup" app the user registers once by hand. The GUI shows every value to copy. Sign-in uses the normal Microsoft page with MFA (auth code + PKCE).
  - Fallback: the real Azure CLI with a device code, running in a small agent container.
- **Test users: an optional checkbox.** Setup can create `tb-admin`, `tb-editor` and `tb-viewer`, assign their roles and show the passwords. Reset deletes them.

## Design

### 1. Admin sign-in (two token sources, one interface)
New folder: `apps/server/src/entra-admin/`.

- `auth.ts` defines `getGraphToken()`, with an active source of `setup-app` or `azure-cli`.
- **Setup app route.**
  - Settings key `entraAdmin.app = {tenantId, clientId, clientSecret}`. Factory reset keeps this key: change the `DELETE FROM settings` line in `admin.ts`.
  - Login: `/entra-admin/login` → Entra → `/entra-admin/callback`. Reuse `openid-client` the same way `oidc/routes.ts` does (PKCE, state, nonce in `req.session`).
  - Scope: `https://graph.microsoft.com/.default offline_access openid profile`.
  - Admin tokens, including the refresh token, are kept **in server memory only**. They never go into the DB and never reach the browser; a server restart means signing in again.
- **Azure CLI route.** New container `apps/entra-cli/`, built from the official `mcr.microsoft.com/azure-cli` image. It runs a small stdlib Python HTTP agent on the internal network, protected by `INTERNAL_TOKEN`:
  - `POST /login {tenant?}` runs `az login --use-device-code --allow-no-subscriptions` and returns the user code and the URL.
  - `GET /status`
  - `GET /token`, which wraps `az account get-access-token --resource-type ms-graph`
  - `POST /logout`

  It replaces the `entra-tools` service and stays in profile `tools`, so the default install stays small. The GUI shows the start command when the agent isn't running.
- **Preflight** after sign-in:
  - tenant: `GET /organization`
  - me: `GET /me`
  - my directory roles: `/me/memberOf/microsoft.graph.directoryRole`
  - granted permissions: the token's `scp`

  The GUI lists which features will work. For example: consent needs Privileged Role Admin or Global Admin, and test users need User Administrator.

### 2. Graph layer
`graph.ts` wraps every Graph call:
- retries on 429/503 using `Retry-After`
- replication retries on 404/400 for objects created moments ago (up to about 60 s; this replaces the `retry` and `sleep` calls in entra.sh)
- typed errors that carry the Graph error code
- one trace event per call (protocol `entra-admin`, method, path, status), through `trace.ts`. `redact()` removes `secretText`, passwords and tokens. The learner sees exactly what the portal would have done.

**Guard:** before any PATCH or DELETE, `assertLabObject()` checks the target:
- apps and service principals must carry the tag `trustbench`
- users must have a `tb-` UPN prefix **and** `companyName = "TrustBench lab"`

Nothing else in the tenant can be changed or deleted. The setup app itself is untagged, so reset never removes it.

### 3. One-button setup (port of `entra.sh bootstrap` to TypeScript)
- `blueprint.ts` holds pure, unit-tested builders: API app body, web app body, SAML patch, required consents, test-user bodies.
- `setup.ts` runs a background job with step-by-step progress. The GUI polls `GET /api/entra-admin/job`. Steps:
  1. Preflight. If apps tagged `trustbench` already exist, offer **Repair/adopt** (re-apply the blueprint, create new secrets) or **Reset first**.
  2. Look up the Graph permission IDs.
  3. **API app.** Scopes `Lab.Read` and `Lab.Write`; app roles `Lab.Read.All` and `Lab.Write.All`; `api://{appId}`; service principal; secret.
  4. **Web app.** Redirect and logout URLs, front-channel logout, app roles Admin/Editor/Viewer, optional claims, groups claim, public client flows. Also: service principal, secret, the lab's client certificate uploaded as a `keyCredential` (`clientCert()` in `oidc/client.ts`), and an assignment of me as `Lab.Admin`.
  5. **SAML app.** From the non-gallery template: identifier `urn:trustbench:sp:entra-saml`, ACS, SLO, roles, `preferredSingleSignOnMode=saml`, a signing certificate, the SP encryption certificate uploaded but not yet enforced (`spCerts()` in `saml/sp.ts`), and an assignment of me as `Lab.Admin`.
  6. **Admin consent through Graph,** with the same effect as `az ad app permission admin-consent`:
     - `oauth2PermissionGrants` (`AllPrincipals`) for web → Graph, web → API and API → Graph
     - an `appRoleAssignedTo` for web → API `Lab.Read.All`
  7. *(Optional)* **Test users** on the tenant's default verified domain, with generated passwords, assigned to roles on both the web and SAML apps. The passwords are stored in the lab DB (settings `entra.testUsers`) so the GUI can show them again.
  8. *(Optional, only when the tunnel is up and the token has `Synchronization.ReadWrite.All`)* **SCIM app** "TrustBench - SCIM": a provisioning job from the `scim` template, with secrets `BaseAddress` = tunnel URL + `/scim/v2` and `SecretToken` = `scimToken()`, then started. If the conditions aren't met, the step is skipped with a reason.
  9. Write `/bootstrap/entra.json` in the existing format, so `importBootstrap()` and factory reset keep working. Import the connections. Import the SAML metadata.
     - The metadata import logic moves out of the route in `saml/routes.ts:224` into an exported `importSamlMetadata(slug)`.
     - It retries until Entra serves the metadata.
  10. Done: show the test buttons.

### 4. Make changes from the GUI (`manage.ts` + routes)
Every change is a guarded PATCH that records the original value, so **Fix** or **Repair** can put it back.

- **Users and roles** (web app and SAML app):
  - list assignments
  - add a user or group with a role (searches `/users` and `/groups`)
  - remove an assignment
  - switch **my** role
  - toggle **Assignment required** (`appRoleAssignmentRequired`; drill → AADSTS50105)
- **Test users:** show or copy the passwords; **Sign in as tb-viewer**, which uses `prompt=login` and `login_hint`.
- **OIDC app settings and drills:**
  - redirect URI on/off (AADSTS50011)
  - front-channel logout URL on/off
  - public client flows on/off
  - groups claim: none / security / all / application
  - optional claims checkboxes
  - API access token version 1 or 2 (issuer change)
  - **rotate secret**: add a new one, update the connection, remove the old one
  - **expire secret** drill (AADSTS7000215)
  - **switch to certificate**: upload the cert and set the connection's `clientAuth` to `private_key_jwt`
  - disable the app (`accountEnabled=false`, AADSTS7000112)
- **SAML settings and drills:**
  - wrong identifier (AADSTS700016)
  - wrong reply URL (AADSTS50011)
  - **token encryption** on/off (`tokenEncryptionKeyId`)
  - **signing certificate rollover**: add a certificate, make it active, re-import the metadata
- **SCIM:** job status, start/stop/restart, and re-sync the tunnel URL and token after they change.
- **Portal deep links** for every object (app registration and enterprise app blades), so the learner can compare with the portal.

### 5. One-button reset
The header **Reset** dialog (`Layout.tsx`, `ResetDialog`) gets a third mode, **Everything, including Entra**. It is enabled when an admin is signed in, and lists the objects it will delete. It then:
1. Deletes the tagged apps (their service principals go with them) and the marked test users.
2. Optionally deletes them permanently through `DELETE /directory/deletedItems/{id}`. This is on by default, so a rebuild can reuse the same identifiers; the dialog explains the 30-day recycle bin otherwise.
3. Runs a factory reset of the lab.
4. Optionally signs you out of the Entra browser session, using the existing `signOutIdp`.
5. Optionally signs the admin out.
6. Optionally re-runs setup ("Reset and rebuild").

`POST /api/admin/reset` with `mode: 'everything'` reuses `resetLab()` and the new `teardown()`.

### 6. GUI
- New page **`/entra`** ("Entra ID admin"), added to the sidebar `NAV` and the routes in `main.tsx`. Cards and tabs:
  - **Connect:** choose the setup app (a guided form with copy buttons for its redirect URI and permissions) or the Azure CLI (shows the user code and an "Open Microsoft sign-in" button, then polls).
  - **Status:** tenant, signed-in user, roles, granted permissions, which features are available.
  - **Set up everything:** checkboxes for test users and SCIM; live step list.
  - **Apps:** IDs, portal links, Repair.
  - **Users and roles**, **Settings and drills**, **SCIM**: as described in section 4.
  - **Test sign-in:** OIDC; SAML SP-initiated; SAML IdP-initiated through `launcher.myapps.microsoft.com`; sign in as a test user; local, RP and SAML logout.
- Reuse the components in `components/ui.tsx` (Card, Toggle, CopyField, Badge, Alert, Spinner), `useApi`/`useAction` from `api.ts`, and `TracePanel` filtered to `entra-admin`.
- The Dashboard gets an Entra admin card. The Connections page's `BootstrapCard` links to `/entra`.

### 7. Clean-up and docs
- Remove `infra/entra-tools/entra.sh`; its logic now lives in `setup.ts`. In compose, `entra-tools` becomes `entra-cli`, still in profile `tools`.
- The README gets a section on managing Entra from the GUI and loses the script commands.
- New lab `labs/entra/00-one-button-setup.md`, with checks on the new trace steps (`entra.setup.complete` and others). The manual labs stay as they are, with a short note on each saying the GUI can do it for you.

## Files
- **New:** `apps/server/src/entra-admin/{auth,graph,blueprint,setup,manage,routes}.ts`, `apps/server/test/entra-admin.test.ts` (with a fake Graph), `apps/entra-cli/{Dockerfile,agent.py}`, `apps/web/src/pages/Entra.tsx`, `labs/entra/00-one-button-setup.md`
- **Changed:** `app.ts` (mount the router), `admin.ts` (everything mode, keep `entraAdmin.*` settings), `saml/routes.ts` (export `importSamlMetadata`), `api.ts` (`entra-cli` health probe), `config.ts` (`ENTRA_CLI_URL`), `docker-compose.yml`, `web/src/main.tsx`, `components/Layout.tsx`, `pages/Dashboard.tsx`, `pages/Connections.tsx`, `README.md`, `tests/e2e`
- **Removed:** `infra/entra-tools/entra.sh`

## Verification
- **Unit tests (vitest)** run against an in-memory **fake Graph** that implements the endpoints used, through an injected `fetch`. They cover:
  - the blueprint bodies
  - full setup then teardown
  - the drill break/fix round-trips
  - that the **guard refuses untagged apps and unmarked users**
  - redaction of secrets in the trace
  - re-running setup against existing apps (adopt or repair)
- **Python agent:** `python3 -m py_compile` and a container smoke test on `/status`.
- **e2e (Playwright, offline):**
  - the `/entra` page renders both connect options
  - the setup app form validates
  - the CLI route shows the start command when the agent is down
  - the Reset dialog shows "Everything" disabled when no admin is signed in
  - all existing tests still pass
- **Typecheck** web and server, then `docker compose --profile test up -d --build`.
- **Your tenant (manual, by you):**
  1. Register the setup app (about 2 minutes), sign in, and run **Set up everything** with test users.
  2. Test OIDC and SAML sign-in as `tb-viewer` (403 on admin) and as yourself (200).
  3. Run each drill and check the AADSTS error, then **Fix**.
  4. **Reset everything and rebuild**, and confirm nothing tagged `trustbench` is left in the portal.
  5. Try the Azure CLI route once.

---

## Phase 2 (requested 2026-11-08, after the plan was approved)

The owner added: "role based protocol, help debug the application sign-in, help design the flow, joiner, mover and etc". Built on the phase 1 Graph layer.

### Role model designer
- One place to define roles (`Lab.Admin`, `Lab.Editor`, `Lab.Viewer`, plus your own), the resources each opens, and which groups or users get them.
- Shows how each protocol carries the role: OIDC `roles` claim, SAML role attribute, SCIM `roles` attribute, Kerberos principal → role map. Includes a live preview of the token or assertion a given user would get.
- **Apply:** writes the TrustBench RBAC policy, and with an Entra admin connected creates missing app roles and security groups and assigns groups to roles (group assignment needs Entra ID P1; the GUI says so).

### Joiner / mover / leaver
- Scenario runner with steps you can run one at a time. After each step it checks access on every protocol (sign-in allowed, roles in the token, RBAC decisions, SCIM state, Kerberos ticket).
- **Joiner:** create user → add to group → role follows → SCIM provisions → sign-in works.
- **Mover:** change department and group → role changes → old access disappears on the next token (shows why existing sessions keep old roles until refresh).
- **Leaver:** disable → revoke sessions (`revokeSignInSessions`) → remove assignments → SCIM deactivates → sign-in refused.
- **Rehire:** re-enable and restore.
- **Targets:** Keycloak through its admin API (offline, covered by e2e), Entra test users through Graph, Kerberos principals through the KDC agent, and the SCIM store.

### Sign-in debugger
- Input: a failed trace event, an AADSTS code, a SAML response, a JWT, or an authorize/callback URL.
- Runs a checklist: redirect URI, client ID, tenant, issuer, audience, signature/certificate, clock skew, nonce/state, assignment, consent, cookies/SameSite, NameID and attributes.
- Each finding comes with a fix and a link to the screen where you change it.
- With an Entra admin connected, it reads the matching Entra sign-in log entry (`auditLogs/signIns`, needs `AuditLog.Read.All` and Entra ID P1) and explains the failure reason and Conditional Access results.

### Flow designer
- A wizard asks about the app: web app with a server, SPA, mobile/desktop, daemon/service, API, legacy app, on-premises Windows.
- Recommends the protocol and grant (with the reasons and the flows to avoid), draws the sequence diagram, and lists the Entra configuration.
- Links to the TrustBench page that tests that flow, and, for supported shapes, to setup in the Entra admin page.

### Tests for phase 2
- Unit: role model → policy and Entra plans, JML step logic against the fake Graph and a fake Keycloak admin API, debugger checks on fixtures, flow recommendations.
- e2e: joiner/mover/leaver against Keycloak offline (sign in, mover changes role, leaver is refused).
