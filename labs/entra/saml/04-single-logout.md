---
id: entra-saml-slo
title: SAML single logout
track: SAML
protocol: saml
provider: entra
difficulty: intermediate
duration: 20 min
order: 4
summary: Send a signed LogoutRequest to Entra, handle the LogoutResponse, and compare with local logout.
prerequisites:
  - Completed "SAML enterprise app and SP-initiated sign-in"
checks:
  - id: local
    title: Local logout (SAML)
    type: trace
    protocol: saml
    step: saml.logout.local
  - id: slo-request
    title: Send a LogoutRequest
    type: trace
    protocol: saml
    step: saml.logout.request
  - id: slo-response
    title: Receive the LogoutResponse
    type: trace
    protocol: saml
    step: saml.logout.response
---

# SAML single logout (SLO)

## 1. Prerequisites in Entra

The **Logout URL** in *Basic SAML Configuration* must be `https://localhost:8443/saml/entra-saml/slo`. Entra sends the LogoutResponse there.

## 2. Local first

Sign in on the [SAML page](/test/saml?conn=entra-saml), click **Local logout**, then sign in again. It is silent, because the Entra session is still alive.

## 3. Single logout

Click **Single logout**. The trace shows:

1. **saml.logout.request** - a `<LogoutRequest>` with your `NameID` and `SessionIndex`, signed with the lab's SP signing key (HTTP-Redirect binding: the signature is in the `Signature` query parameter).
2. Entra ends its session, signs out other apps where it can, and redirects back.
3. **saml.logout.response** - a `<LogoutResponse>` with `StatusCode = Success`.

The next sign-in asks for credentials.

## Notes from the field

- Entra does not require signed LogoutRequests, but many IdPs do. The lab signs them anyway.
- Entra sends **IdP-initiated** LogoutRequests to SAML apps when the user signs out elsewhere. The lab handles them at the same `/slo` URL and answers with a LogoutResponse (**saml.logout.idp** in the trace).
- If the LogoutResponse cannot be verified, the lab still ends the local session and logs a warning. An SP should never keep a user signed in because a logout message was malformed.
