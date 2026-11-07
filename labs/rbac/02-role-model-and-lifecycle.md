---
id: rbac-role-model-jml
title: Design a role model and run joiner / mover / leaver
track: RBAC
protocol: rbac
provider: keycloak
difficulty: intermediate
duration: 30 min
order: 2
summary: Define roles and birthright rules (department → group → roles), apply them to Keycloak and the RBAC policy, then hire, move, offboard and rehire a person and check what every protocol sees.
prerequisites:
  - The offline Keycloak (docker compose --profile test up -d)
checks:
  - id: apply
    title: Apply the role model
    type: trace
    protocol: lifecycle
    step: rolemodel.apply
  - id: joiner
    title: Joiner on Keycloak
    type: trace
    protocol: lifecycle
    step: jml.joiner
    connection: keycloak
    level: success
  - id: editor
    title: Sign in as kc-jml and get Lab.Editor
    type: identity
    protocol: oidc
    provider: keycloak
    claim: roles
    includes: Lab.Editor
  - id: mover
    title: Mover to Sales
    type: trace
    protocol: lifecycle
    step: jml.mover
    connection: keycloak
  - id: leaver
    title: Leaver
    type: trace
    protocol: lifecycle
    step: jml.leaver
    connection: keycloak
  - id: rehire
    title: Rehire
    type: trace
    protocol: lifecycle
    step: jml.rehire
    connection: keycloak
---

# Role model and joiner / mover / leaver

Access in a real company does not come from someone ticking boxes per user. It comes from **attributes**: a department or a job title decides a **birthright group**, and the group carries the **roles**. When the HR attribute changes, access follows. That is the joiner / mover / leaver (JML) lifecycle, and getting it wrong is how leavers keep access.

## 1. Design the model

Open **Roles & lifecycle → Role model**.

- **Roles**: the values that end up in tokens (`Lab.Admin`, `Lab.Editor`, `Lab.Viewer`). Add `Lab.Auditor` if you like.
- **Resources**: which roles each protected area accepts. This is the TrustBench RBAC policy.
- **Birthright rules**: one rule per department, for example Marketing → `lab-editors` → Lab.Editor.

The **Preview** shows, for one department, what each protocol carries:

- OIDC: the `roles` claim, and the `groups` claim. Entra puts group *object IDs* in it, Keycloak puts names.
- SAML: the role attribute.
- SCIM: the user's enterprise extension and group membership.
- Kerberos: MIT tickets carry no group data at all, so the service maps the principal to roles itself.

Below that, it shows the access decision for every resource.

Under **4 · Apply**, tick **Keycloak (offline)** and click **Save and apply**. TrustBench creates the realm roles and groups, and maps each group to its roles. The trace shows every Keycloak admin API call.

## 2. Joiner

On the **Joiner / mover / leaver** tab, pick **Keycloak**, department **Marketing**, and click **Joiner**. Jordan Lee is created as:

- `kc-jml` in Keycloak, a member of `lab-editors`
- `jordan-kc` in the KDC, with the same password
- a SCIM user in TrustBench (TrustBench acts as the provisioning engine here)

Sign in with the **OIDC** link as `kc-jml` (the password is on the card). The `roles` claim contains `Lab.Editor`, so the editor area is allowed and the admin area is not.

## 3. Mover

Pick **Sales** and click **Mover**. The group changes from `lab-editors` to `lab-viewers`. Then:

- Your **current** session still says Lab.Editor. Tokens are snapshots, so nothing changes until the next sign-in or token refresh.
- Sign in again with `prompt=login`: now it is Lab.Viewer.

This delay is why short token lifetimes, and continuous access evaluation in Entra, matter.

## 4. Leaver

Click **Leaver**:

- **Keycloak**: the account is disabled and all of its SSO sessions are ended.
- **Kerberos**: the principal is locked (`-allow_tix`), so `kinit` fails with *credentials have been revoked*.
- **SCIM**: the user becomes `active: false`.
- **TrustBench**: Jordan's lab sessions are removed.

**What every protocol sees now** turns these into pass/fail checks. Try to sign in again: Keycloak answers *Account is disabled*.

On Entra the same step sets `accountEnabled = false` and calls `revokeSignInSessions`. That revokes refresh tokens and session cookies, but access tokens that were already issued stay valid until they expire, typically 60 to 90 minutes. That gap is the leaver risk.

## 5. Rehire and clean up

**Rehire** enables the same account again, with the department's roles. **Clean up** deletes the user, the principal and the SCIM record.

With an Entra admin connected and the apps set up, the same steps run against Entra ID as `tb-jml@your-domain`, with lab groups and direct app role assignments. Group-based app role assignment needs Entra ID P1.
