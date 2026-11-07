---
id: entra-oidc-certificate
title: Replace the client secret with a certificate (private_key_jwt)
track: OIDC
protocol: oidc
provider: entra
difficulty: intermediate
duration: 20 min
order: 3
summary: Upload the lab's client certificate, switch to private_key_jwt, and read the signed client assertion.
prerequisites:
  - Completed "Register an app in Entra ID and sign in with OIDC"
checks:
  - id: uploaded
    title: Upload the client certificate to the app registration
    type: manual
  - id: signin-cert
    title: Sign in with Client authentication = Certificate
    type: trace
    protocol: oidc
    step: oidc.token
    connection: entra
    level: success
---

# Certificate credentials (private_key_jwt)

With a client secret, the app sends a shared password to the token endpoint. With a certificate, the app signs a short-lived JWT, the **client assertion**, with its private key. Entra verifies it with the public certificate you uploaded. The private key never leaves the app.

## 1. Download the lab's certificate

On [Connections → entra](/connections?edit=entra), the *Client certificate (private_key_jwt)* card shows the thumbprint. Click **Download .cer**.

## 2. Upload it to Entra

**App registration → Certificates & secrets → Certificates → Upload certificate**. Compare the thumbprint Entra shows with the lab's.

## 3. Switch the connection

Set **Client authentication** to *Certificate (private_key_jwt)* and click **Save**. You can delete the client secret from Entra later to prove the secret is no longer used.

## 4. Sign in and inspect

Sign in on the [OIDC page](/test/oidc?conn=entra). The token request now contains:

```
client_assertion_type=urn:ietf:params:oauth:client-assertion-type:jwt-bearer
client_assertion=eyJhbGciOiJSUzI1NiIsIng1dCI6Ii4uLiJ9...
```

The assertion's header has `x5t`, the certificate thumbprint in base64url, so Entra knows which certificate to use. Its claims are:

- `aud` - the token endpoint
- `iss` and `sub` - the client ID
- `jti` - unique per request
- `exp` - a few minutes from now

## 5. Drill: rotation

Click **Rotate** on the certificate card *without* uploading the new certificate, and sign in. Entra rejects the assertion (AADSTS700027): the key is not registered. Upload the new certificate to fix it.

In production, keep both certificates registered during a rollover window.
