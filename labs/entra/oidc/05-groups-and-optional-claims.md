---
id: entra-groups-claims
title: Group claims, overage and optional claims
track: OIDC
protocol: oidc
provider: entra
difficulty: intermediate
duration: 25 min
order: 5
summary: Emit group object IDs, map a group to a role, understand groups overage, and add optional claims.
prerequisites:
  - Completed "App roles and role-based access"
  - A security group with your test user as a member
checks:
  - id: groups
    title: Receive a groups claim
    type: identity
    protocol: oidc
    provider: entra
    claim: groups
  - id: graph
    title: Call Microsoft Graph
    type: trace
    protocol: oidc
    step: graph.call
    level: success
---

# Group claims, overage and optional claims

## 1. Emit groups

**App registration → Token configuration → Add groups claim**. Choose **Security groups** and keep **Group ID** for ID and access tokens. Sign in again. The `groups` claim lists group **object IDs** (GUIDs), not names. Names are not unique and can be renamed; IDs never change.

## 2. Map a group to a role

Copy one group ID from the token. On the [RBAC page](/rbac), add it to the **Group → role map** with `Lab.Editor`, then save. The matrix now shows the editor area as allowed, with the source *group … (group → role map)*.

App roles vs groups:

- **App roles** are defined by the app and assigned in Entra. They travel in `roles` and are easy to reason about.
- **Groups** are directory-wide and the app has to map them. Many apps use both.

## 3. Groups overage

A JWT carries at most **200** groups (150 for SAML). Above that, Entra omits `groups` and sends `hasgroups: true` or `_claim_names` / `_claim_sources` instead. The lab detects this and shows a note. The fix is to call Graph:

- Click **Groups (Graph)** on the OIDC page. It calls `GET /me/memberOf` and needs the `GroupMember.Read.All` delegated permission with admin consent.
- Or emit **Groups assigned to the application** only.

## 4. Optional claims

**Token configuration → Add optional claim → ID**:

- `login_hint` - used for logout without the account picker
- `email`, `family_name`, `given_name`
- `auth_time` - when the user actually authenticated

Sign in again and look at the new claims. Each claim's meaning is in the claims table and on [Tools → Claim reference](/tools).

## 5. Graph access tokens

Click **Graph /me**. Then open the *Access token claims* tab: `aud` is `00000003-0000-0000-c000-000000000000` (Microsoft Graph). This token is **for Graph**. The lab warns that its header carries a `nonce`: only Graph can validate it, and your own API must never accept it. The OAuth 2.0 labs show how to get a token for *your* API.
