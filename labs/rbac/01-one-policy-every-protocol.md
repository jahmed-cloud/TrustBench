---
id: rbac-one-policy
title: One RBAC policy for every protocol
track: RBAC
protocol: rbac
difficulty: beginner
duration: 20 min
order: 1
summary: Compare identities from OIDC, SAML, Kerberos and SCIM in one matrix, and change the policy and mappings.
checks:
  - id: allow
    title: An ALLOW decision
    type: trace
    protocol: rbac
    step: rbac.decision
    level: success
  - id: deny
    title: A DENY decision
    type: trace
    protocol: rbac
    step: rbac.decision
    level: warn
  - id: two-protocols
    title: Have identities from two different protocols in the matrix
    type: manual
---

# One RBAC policy for every protocol

Authentication answers **who are you?** Authorization answers **what may you do?** Every protocol in this lab ends at the same authorization layer.

| Protocol | Where roles come from |
|---|---|
| OIDC | `roles` claim (Entra app roles), `groups` claim mapped to roles |
| SAML | role attribute `http://schemas.microsoft.com/ws/2008/06/identity/claims/role`, group attribute |
| Kerberos | MIT Kerberos tickets have no PAC, so the service maps principals to roles |
| SCIM | `roles` attribute and group memberships provisioned by Entra |

## 1. Get several identities

- Sign in with OIDC (Entra or Keycloak).
- Sign in with SAML.
- On the [Kerberos page](/kerberos) run kinit + curl as `alice`.
- On the [SCIM page](/scim-lab) click **Create user + group**.

Open the [RBAC playground](/rbac). Each identity is a row, and each protected area is a column.

## 2. 401 vs 403

Use **Call a protected endpoint**:

- **401 Unauthorized** - nobody is signed in. The app does not know who you are.
- **403 Forbidden** - the app knows exactly who you are; you lack the role.

Mixing these up is a classic API bug. Do a full lab reset and call an endpoint to see the 401.

## 3. Change the policy

In **Policy**:

1. Remove `Lab.Viewer` from *Viewer area* and save. The viewers lose access.
2. Add a group ID (from an Entra token) or a SCIM group name to the **group → role map**.
3. Give `carol@LAB.LOCAL` the role `Lab.Editor` in the **Kerberos principal → role map**, then run curl as carol.

**Restore defaults** undoes everything.

## 4. Least privilege

Look at the *Effective roles (and source)* list in a decision. In production you want few roles, assigned through groups, with access reviews. Users with roles from three different sources are hard to audit.
