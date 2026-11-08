# Security and guardrails

TrustBench is a **training lab for one person on one machine**. These rules keep it from becoming a risk to the owner's machine or tenant.

## Network

- Every published port binds to `127.0.0.1`. Nothing listens on the LAN.
- The proxy blocks `/internal/*`. Container-to-container calls carry `INTERNAL_TOKEN`.
- The tunnel profile exposes **only** `/scim/v2/*`, behind the SCIM bearer token.

## Secrets

| Secret | Where it lives | Notes |
|---|---|---|
| Entra app secrets created by setup | `connections` table and `/bootstrap/entra.json` (mode 600) | Lab apps only; reset deletes the apps |
| Setup app secret (`entraAdmin.app`) | `settings` table | Entered by the owner; kept across factory reset |
| Admin access/refresh tokens | Server memory only | Never in the DB, never sent to the browser |
| Azure CLI token cache | Volume `azure-cli-profile` (entra-cli container) | Cleared by "Sign out admin" |
| Test-user passwords | `settings` table (`entra.testUsers`) | Lab users only; deleted on reset |
| JML person password (Jordan Lee) | `settings` table (`jml.keycloak`, `jml.entra`) | Generated per joiner; shown on the lifecycle page; forgotten on lab reset and cleanup |
| Keycloak master admin (`KEYCLOAK_ADMIN_PASSWORD`, default `admin`) | `.env` / server environment | Used by the server over the internal network for the role model and JML; Keycloak only exists in the local `test` profile |
| SCIM token, session secret | `settings` table | Rotatable from the GUI |

- `.env`, data volumes and the exported CA certificate are git-ignored.
- Trace export and trace events redact tokens, secrets and passwords (`redact()` in `trace.ts`).
- Lab-only test passwords (Keycloak users, Kerberos seed) are committed on purpose: they only exist inside local containers.

## What TrustBench may change in Entra

- **Create:** apps, service principals, secrets, certificates, role assignments, consent grants, optional test users and an optional SCIM provisioning job. All tagged `trustbench` (or marked as test users).
- **Change or delete:** only objects that pass the guard (`assertLabApp`, `assertLabServicePrincipal`, `assertLabUser` in `graph.ts`, `assertLabGroup` in `jml/entra.ts`):
  - apps and service principals with the tag `trustbench`
  - users whose UPN starts with `tb-` **and** whose `companyName` is `TrustBench lab`
  - groups whose mailNickname starts with `tb-` **and** whose description starts with `TrustBench lab`

  The JML joiner refuses to touch a `tb-jml@<domain>` user that lacks the marker; it stops before any write.

  Objects created from the SAML template are tagged before any other call, so a failed setup never leaves something the guard cannot clean up. The unit tests check the guard against seeded objects that TrustBench did not create.
- **Never:** the owner's setup app, other apps, other users, directory roles, Conditional Access, tenant settings.
- Reset lists everything before deleting. Permanent deletion (skipping the 30-day recycle bin) is an explicit option. It also purges TrustBench-tagged apps an earlier reset left in the recycle bin, and nothing else.
- **Reads:** directory roles and domains (preflight), user and group search (assignments), and sign-in logs (debugger, optional).

## Kerberos workstation agent

Runs only allow-listed actions with validated arguments, no shell, passwords on stdin.

## Production use

Don't. Use a test tenant and test accounts. The UI shows a "Training lab" banner on every page.
