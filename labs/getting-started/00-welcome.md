---
id: welcome
title: Welcome - a 10-minute tour of the lab
track: Getting started
protocol: general
difficulty: beginner
duration: 10 min
order: 1
summary: What runs where, how to read the protocol trace, and how one-click reset works.
checks:
  - id: saw-trace
    title: Open the protocol trace page
    type: manual
  - id: did-reset
    title: Run a lab reset once
    type: trace
    protocol: admin
    step: admin.reset
    level: success
    hint: Header → "Reset lab" → Reset lab state.
---

# Welcome to TrustBench

TrustBench is a workbench for **configuring** single sign-on and **seeing** what each protocol actually does. You configure an identity provider (IdP) - Microsoft Entra ID first, plus an offline Keycloak - and this lab plays the application: an OIDC relying party, an OAuth 2.0 client and API, a SAML service provider, a Kerberos-protected web service and a SCIM provisioning target.

## What runs on your machine

| Container | Role |
|---|---|
| `proxy` (Caddy) | HTTPS on `https://localhost:8443` with a local certificate authority |
| `server` | This UI, the OIDC/SAML/SCIM endpoints, RBAC and the trace |
| `lab-api` | A protected API that validates access tokens (audience, scopes, app roles) |
| `kdc`, `krb-app`, `krb-client` | A complete Kerberos realm `LAB.LOCAL` |
| `keycloak` *(profile `test`)* | An offline practice IdP with ready-made users |
| `cloudflared` *(profile `tunnel`)* | A public HTTPS URL for SCIM only |

> **Why HTTPS on localhost?** SAML posts the response cross-site to the ACS URL, OIDC `form_post` does the same, and Entra's front-channel logout loads the app in an iframe. Browsers only send the session cookie in those cases if it is `SameSite=None; Secure` - which requires HTTPS. If your browser warns about the certificate, run `scripts/trust-ca.ps1` (it explains what it does and asks first), or accept the warning once.

## The lab console has no login

Nobody signs in to the console itself. Only **test sign-ins** go through the IdP, and the header shows who is currently signed in for each protocol. Several test sessions can exist at once (for example an OIDC session and a SAML session).

## The protocol trace

Every redirect, token response, assertion, ticket and SCIM request is recorded. Open [the protocol trace](/trace) and keep it open in a second tab while you work. Click any event to see the full payload. Errors come with an explanation: for AADSTS codes you get the cause and the fix.

The export button produces a **redacted** JSON file (tokens, secrets and passwords removed) that you can attach to a ticket.

## One-click reset

The red **Reset lab** button in the header has two modes:

- **Reset lab state** signs out every test session, clears the trace, SCIM data, lab progress and drills, and re-creates the Kerberos realm. Your connections (tenant ID, client IDs, secrets) stay.
- **Factory reset** additionally deletes connections, generated certificates and the RBAC policy, and re-creates defaults from `.env`.

Tick **Also sign out of the identity provider** to end the IdP session too. Try it: a local reset does *not* sign you out of Entra, so without that box the next sign-in is silent. That difference - local session vs IdP session - comes back in almost every lab.

## Suggested path

1. [Try everything offline with Keycloak](/labs/keycloak-offline) - no tenant needed.
2. [Register an app in Entra and sign in](/labs/entra-oidc-signin).
3. Continue with logout, app roles, OAuth 2.0, SAML, SCIM and Kerberos.
