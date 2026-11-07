---
id: keycloak-offline
title: Practise offline with Keycloak (no tenant needed)
track: Getting started
protocol: oidc
provider: keycloak
difficulty: beginner
duration: 20 min
order: 2
summary: Start the bundled Keycloak, sign in with OIDC and SAML as different users, and watch RBAC allow and deny.
prerequisites:
  - "docker compose --profile test up -d (starts Keycloak on http://localhost:8180)"
checks:
  - id: kc-oidc
    title: Sign in to the "keycloak" OIDC connection
    type: identity
    protocol: oidc
    provider: keycloak
  - id: kc-roles
    title: Get a token whose roles claim contains a Lab role
    type: identity
    protocol: oidc
    provider: keycloak
    claim: roles
    includes: Lab.
  - id: kc-deny
    title: See RBAC deny access (403)
    type: trace
    protocol: rbac
    step: rbac.decision
    level: warn
  - id: kc-saml
    title: Sign in with SAML through Keycloak
    type: identity
    protocol: saml
    provider: keycloak
---

# Practise offline with Keycloak

Keycloak is an open-source IdP. The lab ships a realm called `trustbench` with an OIDC client and a SAML client already configured, so you can learn the flows before touching a real tenant.

## 1. Start Keycloak

```bash
docker compose --profile test up -d
```

Wait about 30 seconds, then check that **keycloak (profile test)** shows *up* on the [dashboard](/).

## 2. Test users

| Username | Password | Role | How the role is granted |
|---|---|---|---|
| `kc-admin` | `Admin-Lab-Pass1` | Lab.Admin | Direct role assignment |
| `kc-editor` | `Editor-Lab-Pass1` | Lab.Editor | Membership of the group `lab-editors` |
| `kc-viewer` | `Viewer-Lab-Pass1` | Lab.Viewer | Direct role assignment |
| `kc-norole` | `Norole-Lab-Pass1` | none | - |

These are lab-only test accounts that exist only inside the local Keycloak container.

## 3. Sign in with OIDC

Open the [OIDC test page for Keycloak](/test/oidc?conn=keycloak) and click **Sign in**. Log in as `kc-viewer`.

Back in the lab, open the **ID token claims** tab and find:

- `iss` - `http://localhost:8180/realms/trustbench`
- `aud` - `trustbench-web`, the client ID
- `roles` - added by a protocol mapper so it looks like Entra's `roles` claim
- `groups` - group membership

## 4. Check access

Click `/protected/admin` in *Check access with your roles*. As `kc-viewer` you get **403 Forbidden**, with the reason. `/protected/viewer` returns **200**.

Now try single sign-on:

1. Click **Local logout**.
2. Click **Sign in** again. You are signed straight back in - the Keycloak session cookie survived.
3. Click **Sign out everywhere** (RP-initiated logout), then sign in as `kc-admin`. Now `/protected/admin` is allowed.

> **Gotcha: `offline_access` is not the same everywhere.** Entra only returns a refresh token when you ask for `offline_access`. Keycloak always returns one, and treats `offline_access` as a request for an *offline session* that outlives the browser session. Add `offline_access` to the Keycloak sign-in scopes on the Connections page and step 2 stops being silent: there is no SSO session left, only the offline one. You can see this in the Keycloak admin console under *Users → kc-viewer → Sessions*.

## 5. SAML

On the [SAML page](/test/saml?conn=keycloak-saml):

1. The connection needs the IdP signing certificate first. Go to [Connections → keycloak-saml](/connections?edit=keycloak-saml) and click **Import** under *Import IdP metadata* (the URL is pre-filled).
2. Click **Sign in with SAML**. Keycloak may sign you in silently if you still have a session.
3. Read the **Validation checks** tab: audience, recipient, time window and signature are all verified.
4. Try **Single logout**.

## 6. Reset

Click **Reset lab** and tick *Also sign out of the identity provider*. Everything is clean again.
