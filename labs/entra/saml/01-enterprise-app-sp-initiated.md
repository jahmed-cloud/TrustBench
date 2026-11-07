---
id: entra-saml-sp-initiated
title: SAML enterprise app and SP-initiated sign-in
track: SAML
protocol: saml
provider: entra
difficulty: beginner
duration: 30 min
order: 1
summary: Create a non-gallery enterprise app, enter Identifier and Reply URL, import federation metadata and sign in.
checks:
  - id: metadata
    title: Import the Entra federation metadata
    type: trace
    protocol: saml
    step: saml.metadata.import
    level: success
  - id: signed-in
    title: Sign in with SAML through Entra
    type: identity
    protocol: saml
    provider: entra
  - id: validated
    title: Response validated by the SP
    type: trace
    protocol: saml
    step: saml.validated
    level: success
---

# SAML enterprise app, SP-initiated

> **Prefer a shortcut?** **Entra ID admin → Set up everything** creates this enterprise app (identifier, reply URL, roles, signing and encryption certificates) and imports its metadata in one click, and shows each Microsoft Graph call in the trace (lab *Set up Entra ID from the GUI*). Doing it by hand once is still the best way to learn what each setting does.

In SAML the application is the **service provider (SP)** and Entra is the **identity provider (IdP)**. They trust each other through metadata: entity IDs, endpoints and certificates.

## 1. Create the enterprise application

1. **Enterprise applications → New application → Create your own application**.
2. Name `TrustBench - SAML`, choose **Integrate any other application you don't find in the gallery (Non-gallery)**.
3. Open **Single sign-on → SAML**.

## 2. Basic SAML configuration

Copy these from [Connections → entra-saml](/connections?edit=entra-saml) or from the [SAML page](/test/saml?conn=entra-saml):

| Entra field | Value |
|---|---|
| Identifier (Entity ID) | `urn:trustbench:sp:entra-saml` |
| Reply URL (ACS URL) | `https://localhost:8443/saml/entra-saml/acs` |
| Sign on URL | `https://localhost:8443/saml/entra-saml/login` |
| Logout URL | `https://localhost:8443/saml/entra-saml/slo` |

Alternatively, upload the lab's **SP metadata** file with *Upload metadata file*.

## 3. Assign a user

**Users and groups → Add user/group** and assign your test user. Without an assignment you get AADSTS50105 (if assignment is required).

## 4. Tell the lab about Entra

On [Connections → entra-saml](/connections?edit=entra-saml) enter the **tenant ID** and the enterprise app's **Application ID** (Overview page). The metadata URL is derived:

```
https://login.microsoftonline.com/<tenant>/federationmetadata/2007-06/federationmetadata.xml?appid=<app id>
```

Click **Import**. The lab stores the IdP SSO URL, the logout URL, the issuer (`https://sts.windows.net/<tenant>/`) and the token signing certificate.

## 5. Sign in

On the [SAML page](/test/saml?conn=entra-saml) click **Sign in with SAML**, then in the [trace](/trace):

1. **saml.authnrequest** - the decoded AuthnRequest: `Issuer` is your entity ID, and `AssertionConsumerServiceURL` and `ID` are set.
2. **saml.response** - the SAMLResponse that Entra POSTed to the ACS.
3. **saml.validated** - signature, audience, recipient, time window and InResponseTo all passed.

Open the **Validation checks** and **Attributes / claims** tabs. Entra sends claims such as `http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress`, `…/name` and `http://schemas.microsoft.com/identity/claims/objectidentifier`.

> The lab leaves **RequestedAuthnContext** out on purpose. Requesting `PasswordProtectedTransport` makes Entra fail with AADSTS75011 for users who signed in with MFA, passwordless or Windows SSO. The SAML troubleshooting lab has a drill for it.
