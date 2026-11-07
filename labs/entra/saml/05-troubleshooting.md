---
id: entra-saml-troubleshooting
title: SAML troubleshooting drills (AADSTS and SP-side errors)
track: SAML
protocol: saml
provider: entra
difficulty: intermediate
duration: 30 min
order: 5
summary: Reproduce the errors you will meet in tickets - wrong Entity ID, wrong Reply URL, unassigned user, AuthnContext mismatch, audience mismatch.
prerequisites:
  - Completed "SAML enterprise app and SP-initiated sign-in"
checks:
  - id: audience
    title: "Drill: SP rejects the assertion (audience mismatch)"
    type: trace
    protocol: saml
    step: saml.validated
    level: error
    contains: audience
  - id: entity
    title: "See AADSTS700016 (unknown Entity ID)"
    type: manual
  - id: authnctx
    title: "See AADSTS75011 (authentication method mismatch)"
    type: manual
---

# SAML troubleshooting drills

There are two kinds of SAML failure:

- **Entra refuses to issue a response.** You see an AADSTS page in the browser. The lab never receives a response; copy the code into [Tools → Error code lookup](/tools).
- **Entra issues a response, but the SP rejects it.** The lab shows *The flow failed* with the failed checks.

## Drill 1 - Entity ID mismatch (AADSTS700016)

On [Connections → entra-saml](/connections?edit=entra-saml), change **SP Entity ID** to `urn:trustbench:sp:typo` and sign in. Entra answers **AADSTS700016**: the application with identifier `urn:trustbench:sp:typo` was not found in the tenant. Change it back.

## Drill 2 - Reply URL mismatch (AADSTS50011)

In Entra, change the Reply URL to `https://localhost:8443/saml/entra-saml/acs2` and sign in. Entra answers **AADSTS50011**, because the AuthnRequest's `AssertionConsumerServiceURL` is not registered. Change it back.

## Drill 3 - Audience mismatch (SP side)

Turn on the drill **Expect a different SP Entity ID (audience)**. Entra issues a perfectly valid response, but the SP expects another audience and rejects it. Open the failure details: the *Audience* check shows expected vs actual.

## Drill 4 - RequestedAuthnContext (AADSTS75011)

Turn on **Send RequestedAuthnContext = PasswordProtectedTransport**, then sign in with a user who uses MFA, passwordless or Windows Hello. Entra answers **AADSTS75011**: the authentication method does not match the requested one. This is why the lab omits RequestedAuthnContext by default for Entra.

## Drill 5 - User not assigned (AADSTS50105)

With *Assignment required = Yes*, sign in as a user who is not assigned to the enterprise app.

## Drill 6 - Clock skew and replay

Copy a SAMLResponse from the trace and paste it into [the SAML decoder](/tools). Look at `NotOnOrAfter` on `<Conditions>` and on `<SubjectConfirmationData>`: Entra gives you about 5 minutes. Re-posting an old response fails the *time window* check and the *InResponseTo* check. That is replay protection.

## Reading the checklist

| Check | Most common real cause |
|---|---|
| Signature | IdP certificate rolled, or the wrong signing option |
| Audience | Identifier (Entity ID) typo on either side |
| Recipient / Destination | Reply URL differs (http vs https, host name, trailing slash) |
| Time window | Clock skew on the SP server, or an old or replayed response |
| InResponseTo | SP restarted between request and response, or an IdP-initiated response that was not allowed |
