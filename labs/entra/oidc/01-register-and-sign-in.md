---
id: entra-oidc-signin
title: Register an app in Entra ID and sign in with OIDC
track: OIDC
protocol: oidc
provider: entra
difficulty: beginner
duration: 25 min
order: 1
summary: Create an app registration, add the redirect URI and a client secret, and complete an authorization code + PKCE sign-in.
prerequisites:
  - An Entra ID tenant where you can create app registrations (a free developer tenant works)
checks:
  - id: discovery
    title: Discovery test succeeds for the "entra" connection
    type: trace
    protocol: oidc
    step: oidc.discovery
    connection: entra
    level: success
  - id: signed-in
    title: Sign in with Entra ID
    type: identity
    protocol: oidc
    provider: entra
  - id: tid
    title: Find your tenant ID (tid) in the ID token
    type: identity
    protocol: oidc
    provider: entra
    claim: tid
  - id: wrong-redirect
    title: "Drill: trigger AADSTS50011 with a wrong redirect URI"
    type: trace
    protocol: oidc
    contains: AADSTS50011
    hint: Turn on the drill "Send a redirect_uri that is not registered", sign in, then turn it off.
---

# Register an app and sign in with OIDC

> **Prefer a shortcut?** **Entra ID admin → Set up everything** creates and configures this app registration (redirect and logout URLs, app roles, claims, secret and certificate) in one click, and shows each Microsoft Graph call in the trace (lab *Set up Entra ID from the GUI*). Doing it by hand once is still the best way to learn what each setting does.

OpenID Connect (OIDC) is a sign-in layer on top of OAuth 2.0. The app (the *relying party*) sends the browser to Entra, and Entra sends it back with an **authorization code**. The app's server then exchanges the code for an **ID token** (who the user is) and an **access token** (what the app may call).

## 1. Create the app registration

In the [Entra admin center](https://entra.microsoft.com):

1. **Identity → Applications → App registrations → New registration**.
2. Name: `TrustBench - web`.
3. Supported account types: **Accounts in this organizational directory only**.
4. Redirect URI: platform **Web**, value `https://localhost:8443/oidc/entra/callback`.
5. Click **Register**.

On the *Overview* page, copy:

- **Application (client) ID**
- **Directory (tenant) ID**

## 2. Add a client secret

**Certificates & secrets → Client secrets → New client secret**. Copy the **Value** right away - it is shown only once. The *Secret ID* is not the secret.

> Client secrets are passwords. In production prefer certificates or managed identities. The [certificate lab](/labs/entra-oidc-certificate) shows how.

## 3. Configure the lab connection

Open [Connections → entra](/connections?edit=entra) and fill in:

- Directory (tenant) ID
- Client ID
- Client secret
- Leave the scopes at `openid profile email offline_access User.Read`

Click **Save**, then **Fetch .well-known/openid-configuration**. The issuer must be `https://login.microsoftonline.com/<tenant-id>/v2.0`.

The *Register these values* card lists every URL the app needs. Add the front-channel logout URL now too: **Authentication → Front-channel logout URL**.

## 4. Sign in

Go to the [OIDC test page](/test/oidc?conn=entra) and click **Sign in**. Then open the [trace](/trace) and follow the steps:

1. **oidc.authorize** - the authorize URL and its parameters: `client_id`, `redirect_uri`, `scope`, `state`, `nonce`, `code_challenge` (PKCE).
2. **oidc.callback** - Entra returned `code` and `state`.
3. **oidc.token** - the code was redeemed at the token endpoint. The ID token was validated: signature against Entra's JWKS, `iss`, `aud` (your client ID), `exp` and `nonce`.

On the test page, open **ID token claims**. Identify `oid` (the user's object ID - use this as the user key), `tid`, `sub` (pairwise per app) and `preferred_username`.

## 5. Drill: the most common SSO error

1. Turn on the drill **Send a redirect_uri that is not registered**.
2. Click **Sign in**. Entra shows **AADSTS50011**.
3. Read the error page: Entra tells you which redirect URI it received.
4. Turn the drill off.

The fix in real life is always the same: the redirect URI must match **exactly** - scheme, host, port, path, trailing slash.

## Try next

- **Force re-auth** sends `prompt=login`.
- **Silent** sends `prompt=none`. It works while you have an Entra session, and fails with AADSTS50058 in a private window.
- **More options → login_hint** pre-fills the username.
