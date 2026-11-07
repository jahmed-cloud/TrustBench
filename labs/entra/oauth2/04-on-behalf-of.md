---
id: entra-oauth-obo
title: On-behalf-of - an API calling Graph as the user
track: OAuth 2.0
protocol: oauth2
provider: entra
difficulty: advanced
duration: 30 min
order: 4
summary: Give the lab API its own secret and Graph permission, then let it exchange your token for a Graph token (jwt-bearer grant).
prerequisites:
  - Completed "Expose an API and call it with delegated scopes"
checks:
  - id: obo
    title: GET /obo/me returns 200
    type: trace
    protocol: oauth2
    step: oauth2.call_api
    contains: "/obo/me with api token → 200"
---

# On-behalf-of (OBO)

The user's token was issued **for the lab API**. If the API needs to call Graph *as that user*, it cannot forward the token - the audience is wrong. Instead the API sends the incoming token to Entra and gets a new token for Graph. That is the **on-behalf-of** flow (`grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer`).

```
browser → web app ──(token aud=API)──► lab-api ──(OBO: assertion=that token)──► Entra
                                          │◄──────── token aud=Graph ───────────┘
                                          └──► graph.microsoft.com/v1.0/me
```

## 1. Give the API credentials and permissions

On **TrustBench - API**:

1. **Certificates & secrets → New client secret**. Copy the value.
2. **API permissions → Microsoft Graph → Delegated → User.Read**, then **Grant admin consent**. Without consent, OBO fails with AADSTS65001 because the API cannot show a consent prompt.

Optional: add the web app's client ID to the API manifest's `knownClientApplications`. Then consent to the web app also covers the API ("combined consent").

## 2. Configure the lab

On [Connections → entra](/connections?edit=entra), set **Lab API client secret (for on-behalf-of)**. Save.

## 3. Run it

On the [OAuth 2.0 page](/test/oauth2?conn=entra):

1. **Get API token (Lab.Read)**.
2. Call `/obo/me` with the *API token*.

The response contains your Graph profile (`graphMe`) and the claims of the Graph token the API obtained (`oboTokenClaims`): its `aud` is Graph, but `oid` is still you.

## Drills

- Call `/obo/me` with the **ID token** → AADSTS50013: the assertion must be an access token for the API.
- Revoke the API's Graph consent → AADSTS65001.
