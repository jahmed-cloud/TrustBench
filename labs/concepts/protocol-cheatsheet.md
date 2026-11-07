---
id: concept-cheatsheet
title: Protocol cheat sheet - OIDC vs OAuth 2.0 vs SAML vs Kerberos vs SCIM
track: Concepts
protocol: general
difficulty: beginner
duration: 15 min
order: 1
summary: When to use which protocol, what each token proves, and which legacy flows to avoid.
---

# Protocol cheat sheet

## What each one is for

| Protocol | Question it answers | Typical use |
|---|---|---|
| **OIDC** | Who is the user? | Sign-in to web, mobile and SPA apps |
| **OAuth 2.0** | May this client call that API? | API access, delegated or app-only |
| **SAML 2.0** | Who is the user? (XML) | Enterprise SaaS sign-in, older apps |
| **Kerberos** | Who is the user? (tickets) | Windows / intranet apps, file shares |
| **SCIM 2.0** | Does the account exist, with the right data? | User and group provisioning |

## Tokens and what they prove

| Artifact | Issued to | Audience | Never… |
|---|---|---|---|
| ID token (JWT) | The client | Client ID | …send it to an API |
| Access token | The client | The API (`aud`) | …validate a Graph token in your API |
| Refresh token | The client | The IdP | …put it in browser storage |
| SAML assertion | The SP (via the browser) | SP Entity ID | …accept it without checking the signature and audience |
| Kerberos service ticket | The client | One SPN | …share keytabs between unrelated services |

## OAuth 2.0 grants

| Grant | Use it for | Status |
|---|---|---|
| Authorization code + PKCE | Anything with a user and a browser | ✅ Recommended |
| Client credentials | Daemons, services (no user) | ✅ |
| Device authorization | CLIs, TVs, IoT | ✅ (watch for phishing) |
| Refresh token | Renewing access silently | ✅ |
| On-behalf-of (jwt-bearer) | API → downstream API as the user | ✅ Entra |
| Implicit | Old SPAs (tokens in the URL fragment) | ⛔ Deprecated - use code + PKCE |
| Resource owner password (ROPC) | The app collects the password | ⛔ Breaks MFA, phishing-prone, no SSO |

## Logout

| | OIDC | SAML |
|---|---|---|
| End the app session | Clear the cookie | Clear the cookie |
| End the IdP session | `end_session_endpoint` + `post_logout_redirect_uri` | `LogoutRequest` to the IdP SLO URL |
| Notify other apps | Front-channel / back-channel logout | IdP sends `LogoutRequest` to each SP |

## Entra endpoints

```
Authority (v2):  https://login.microsoftonline.com/{tenant}/v2.0
Discovery:       https://login.microsoftonline.com/{tenant}/v2.0/.well-known/openid-configuration
Authorize:       https://login.microsoftonline.com/{tenant}/oauth2/v2.0/authorize
Token:           https://login.microsoftonline.com/{tenant}/oauth2/v2.0/token
Logout:          https://login.microsoftonline.com/{tenant}/oauth2/v2.0/logout
JWKS:            https://login.microsoftonline.com/{tenant}/discovery/v2.0/keys
SAML SSO / SLO:  https://login.microsoftonline.com/{tenant}/saml2
SAML metadata:   https://login.microsoftonline.com/{tenant}/federationmetadata/2007-06/federationmetadata.xml?appid={app}
```

## Ticket triage in 4 questions

1. **Where did it fail?** At the IdP (AADSTS page, the app never got a response) or at the app (it received something and rejected it)?
2. **Which identifier is wrong?** Client ID / Entity ID, redirect / reply URL, audience, issuer.
3. **Is it time?** Expired token, clock skew, replayed response.
4. **Is it authorization, not authentication?** 403 with a valid identity means roles, scopes, consent or assignment.
