---
id: entra-oauth-api-scopes
title: Expose an API and call it with delegated scopes
track: OAuth 2.0
protocol: oauth2
provider: entra
difficulty: intermediate
duration: 30 min
order: 1
summary: Register the lab API, define Lab.Read / Lab.Write scopes, consent, get a token with the right audience and see 401 vs 403.
prerequisites:
  - Completed "Register an app in Entra ID and sign in with OIDC"
checks:
  - id: api-token
    title: Get an access token for the lab API
    type: trace
    protocol: oauth2
    step: oauth2.refresh_for_api
    level: success
  - id: call-200
    title: Call GET /data and get 200
    type: trace
    protocol: oauth2
    step: oauth2.call_api
    contains: "/data with api token → 200"
  - id: call-403
    title: See a 403 insufficient_scope
    type: trace
    protocol: oauth2
    step: oauth2.call_api
    contains: "→ 403"
  - id: call-401
    title: See a 401 by sending the wrong token
    type: trace
    protocol: oauth2
    step: oauth2.call_api
    contains: "→ 401"
---

# Expose an API and call it with delegated scopes

> **Prefer a shortcut?** **Entra ID admin → Set up everything** creates the API app with these scopes and app roles, and grants admin consent in one click, and shows each Microsoft Graph call in the trace (lab *Set up Entra ID from the GUI*). Doing it by hand once is still the best way to learn what each setting does.

The token you got at sign-in is for **Microsoft Graph**. To call **your own API**, the client needs a token whose `aud` (audience) is that API. The API advertises **scopes** (delegated permissions). The client requests them and the user (or an admin) consents.

## 1. Register the API

1. **App registrations → New registration**, name `TrustBench - API`, no redirect URI.
2. **Expose an API → Application ID URI → Add**, accept `api://<api-client-id>`.
3. **Add a scope**:
   - `Lab.Read` - "Read lab data" - Admins and users
   - `Lab.Write` - "Change lab data" - Admins only
4. **Manifest**: set `"requestedAccessTokenVersion": 2`. That gives the API v2.0 tokens with `iss = https://login.microsoftonline.com/<tenant>/v2.0`.

## 2. Let the web app request them

On **TrustBench - web → API permissions → Add a permission → My APIs → TrustBench - API → Delegated**, tick `Lab.Read` and `Lab.Write`. Click **Grant admin consent** (Lab.Write needs it).

## 3. Configure the connection

On [Connections → entra](/connections?edit=entra) set **Lab API - Application (client) ID** to the API's client ID, **Lab API read scope** to `api://<id>/Lab.Read` and **Lab API write scope** to `api://<id>/Lab.Write`. Save. (The bootstrap script fills these for you.)

## 4. Get a token for the API

Sign in again, then on the [OAuth 2.0 page](/test/oauth2?conn=entra) click **Get API token (Lab.Read)**. The lab uses your **refresh token** to ask for a token for a different resource. Entra refresh tokens are multi-resource.

Compare the two access tokens:

| | Sign-in token | API token |
|---|---|---|
| `aud` | `00000003-…` (Graph) | your API client ID |
| `scp` | `User.Read openid …` | `Lab.Read` |
| Validate it yourself? | No - only Graph can | Yes - with Entra's JWKS |

> Asking for `User.Read` and `api://…/Lab.Read` in one request fails with **AADSTS28000**: one access token is for one resource. Try it with *More options → Also request the Lab API scope* on the OIDC page.

## 5. Call the API

In **Call the protected lab API**:

1. *API token* + `GET /data` → **200**. The API checked the signature, `iss`, `aud` and `scp`.
2. *API token* + `POST /data` → **403** `insufficient_scope`: you only have Lab.Read. Click **Get API token (Lab.Read + Lab.Write)** and retry.
3. *Sign-in access token (Graph)* + `GET /data` → **401**: wrong audience. The API explains why it never accepts Graph tokens.
4. *ID token* + `GET /data` → **401**. ID tokens are for the client, never for APIs.

Read the `WWW-Authenticate` header each time. That is how an API tells a client what went wrong.
