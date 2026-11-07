---
id: entra-saml-signing
title: Signing options, certificate rollover and token encryption
track: SAML
protocol: saml
provider: entra
difficulty: advanced
duration: 35 min
order: 3
summary: Switch what Entra signs, simulate a missed IdP certificate rollover, and turn on assertion encryption.
prerequisites:
  - Completed "SAML enterprise app and SP-initiated sign-in"
checks:
  - id: wrong-cert
    title: "Drill: see a signature failure with the wrong IdP certificate"
    type: trace
    protocol: saml
    step: saml.validated
    level: error
    contains: signature
  - id: encrypted
    title: Receive an encrypted assertion
    type: trace
    protocol: saml
    step: saml.response
    contains: '"encryptedAssertion":true'
  - id: rollover
    title: Practise a certificate rollover (new cert, re-import, activate)
    type: manual
---

# Signing, rollover and encryption

## 1. What gets signed?

**Single sign-on → SAML Certificates → Edit → Signing Option**:

- *Sign SAML assertion* (default) - only the `<Assertion>` carries a `<Signature>`
- *Sign SAML response* - only the outer `<Response>`
- *Sign SAML response and assertion*

Sign in after each change and look at **Subject, conditions, signature** on the [SAML page](/test/saml?conn=entra-saml). Then try the lab connection's **Require signed response** switch together with *Sign SAML assertion*: validation fails, because the SP demands a signature Entra no longer sends.

Also check the **Signing algorithm** (SHA-256 vs SHA-1). SHA-1 is legacy; the inspector shows which one was used.

## 2. Drill: missed certificate rollover

Turn on the drill **Trust the wrong IdP signing certificate** and sign in. Validation fails with *invalid signature*. That is exactly what an SP sees when the IdP rolled its certificate and the SP was not updated.

Turn the drill off. In real life, the fix is to re-import the metadata.

## 3. A real rollover

1. In Entra, **SAML Certificates → Edit → New Certificate → Save**. The new certificate is *inactive*.
2. In the lab, **Import** the metadata again. The federation metadata now contains **both** certificates, and the lab trusts both.
3. Make the new certificate **Active** in Entra and sign in. It still works.
4. Delete the old certificate from Entra and re-import.

Apps that cannot hold two certificates have an outage window during step 3.

## 4. Token encryption

1. On [Connections → entra-saml](/connections?edit=entra-saml), download the **Encryption cert (for token encryption)**.
2. In Entra, **Single sign-on → Token encryption → Import certificate**, then **Activate**. This needs Entra ID P1.
3. Sign in. The response now contains `<EncryptedAssertion>`; the lab decrypts it with its private key and shows the **encrypted assertion** badge.

Paste the raw SAMLResponse (from the trace payload) into [Tools → SAML message decoder](/tools): without the key you can see that it is encrypted, but not what it says.
