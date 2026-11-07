---
id: entra-app-roles
title: App roles and role-based access
track: OIDC
protocol: oidc
provider: entra
difficulty: intermediate
duration: 30 min
order: 4
summary: Define Lab.Admin / Lab.Editor / Lab.Viewer, assign them, make assignment required, and see allow, deny and AADSTS50105.
prerequisites:
  - Completed "Register an app in Entra ID and sign in with OIDC"
  - Two test users in your tenant
checks:
  - id: role-claim
    title: Receive a roles claim containing a Lab.* role
    type: identity
    protocol: oidc
    provider: entra
    claim: roles
    includes: Lab.
  - id: allow
    title: Get an ALLOW decision
    type: trace
    protocol: rbac
    step: rbac.decision
    level: success
  - id: deny
    title: Get a DENY decision
    type: trace
    protocol: rbac
    step: rbac.decision
    level: warn
  - id: assignment-required
    title: "See AADSTS50105 (user not assigned)"
    type: trace
    protocol: oidc
    contains: AADSTS50105
---

# App roles and role-based access

Entra **app roles** are application-defined roles, like `Lab.Admin`. You assign them to users or groups in the **enterprise application**, and Entra puts them in the `roles` claim. The app then decides what each role may do: that decision is RBAC.

## 1. Define the roles

**App registration → App roles → Create app role**, three times:

| Display name | Allowed member types | Value |
|---|---|---|
| Lab Admin | Users/Groups | `Lab.Admin` |
| Lab Editor | Users/Groups | `Lab.Editor` |
| Lab Viewer | Users/Groups | `Lab.Viewer` |

The **Value** is what appears in the token. Keep it exact.

## 2. Assign them

**Enterprise applications → TrustBench - web → Users and groups → Add user/group**:

- user A → Lab Admin
- user B → Lab Viewer

Assigning groups requires Entra ID P1 or higher. With a free tenant, assign users.

## 3. Sign in and inspect

Sign in as user B on the [OIDC page](/test/oidc?conn=entra). The *Summary* shows `roles: Lab.Viewer`. Open the [RBAC playground](/rbac):

- The **matrix** shows viewer = allow, editor and admin = deny.
- **GET admin** returns HTTP 403 with the reason.
- Click any cell to see which claim was used and which rule applied.

Now sign in as user A (**Sign out everywhere** first, or use **Pick account**). Admin is allowed.

> **Roles change only when a new token is issued.** If you change an assignment while signed in, the old token keeps the old roles. Sign in again, or refresh the tokens.

## 4. Assignment required

**Enterprise application → Properties → Assignment required? → Yes**. Now sign in as a third user who has no assignment. Entra refuses to issue a token: **AADSTS50105**. This is the coarse gate ("may this person use the app at all?"). RBAC in the app is the fine-grained gate ("what may they do inside?").

## 5. Policy

On the RBAC page, the **Policy** card controls which roles each area accepts. Remove `Lab.Viewer` from the Viewer area, save, and watch the matrix change. **Restore defaults** brings it back.
