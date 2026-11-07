---
id: concept-kerberos-entra
title: How Entra ID uses Kerberos
track: Concepts
protocol: kerberos
provider: entra
difficulty: intermediate
duration: 15 min
order: 10
summary: Seamless SSO, Entra Kerberos / cloud Kerberos trust, and Application Proxy KCD - and how they map to what you did in the Kerberos lab.
---

# How Entra ID uses Kerberos

Entra ID is a cloud IdP that speaks OIDC, OAuth 2.0, SAML and WS-Fed. It still meets Kerberos in three places. The Kerberos lab gives you the building blocks to understand each one.

## Seamless single sign-on (Entra Connect)

On domain-joined PCs that are **not** Entra-joined, Seamless SSO signs users in to Entra silently.

1. Entra Connect creates a computer account **AZUREADSSOACC** in on-premises AD, with the SPNs `HTTP/autologon.microsoftazuread-sso.com`.
2. When the browser reaches Entra, Entra answers with `401 Negotiate`, just like `krb-app` in the lab.
3. The browser gets a service ticket for that SPN from the on-premises DC and sends it to Entra.
4. Entra decrypts it with the AZUREADSSOACC key it shares with AD - the same role as the lab's keytab.

Lab parallels: the SPN must be in the browser's *Local intranet* zone, which is the browser deciding when to send Negotiate. The AZUREADSSOACC key must be **rolled over** regularly, which is the stale-keytab drill.

## Entra Kerberos (cloud Kerberos trust, Azure Files)

Entra ID can act as a KDC for the realm `KERBEROS.MICROSOFTONLINE.COM`:

- **Windows Hello for Business cloud Kerberos trust** - Entra issues a partial TGT, and on-premises AD exchanges it for a full TGT, so WHfB works without PKI.
- **Azure Files with Entra Kerberos** - hybrid identities get Kerberos service tickets for file shares from Entra.

## Application Proxy with KCD

Entra **Application Proxy** publishes on-premises apps. For apps that use Integrated Windows Authentication, the connector uses **Kerberos Constrained Delegation** (S4U2Self + S4U2Proxy): after the user signs in with Entra, the connector asks the DC for a ticket to the app's SPN *on behalf of* the user.

Common issues:

- SPN wrong or missing on the app's service account - the wrong-SPN drill
- delegation not configured on the connector's computer account
- `Delegated login identity` (UPN vs SAM account name) mismatches

## Kerberos vs the modern protocols

| | Kerberos | OIDC / SAML |
|---|---|---|
| Trust | Shared symmetric keys with the KDC | Public-key signatures (JWKS / X.509) |
| Network | Client needs line of sight to the KDC | Only HTTPS to the IdP |
| Tokens | Tickets for one SPN | Tokens for one audience |
| Group data | PAC (AD) | `groups` / `roles` claims |
