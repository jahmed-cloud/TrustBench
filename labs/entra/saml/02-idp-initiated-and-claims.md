---
id: entra-saml-idp-initiated
title: IdP-initiated SSO, NameID and role claims
track: SAML
protocol: saml
provider: entra
difficulty: intermediate
duration: 25 min
order: 2
summary: Start sign-in from Entra, change the NameID, emit app roles as SAML attributes, and use them for RBAC.
prerequisites:
  - Completed "SAML enterprise app and SP-initiated sign-in"
checks:
  - id: idp-init
    title: Sign in IdP-initiated (from Entra or My Apps)
    type: trace
    protocol: saml
    step: saml.response
    contains: IdP-initiated
  - id: role
    title: Receive a SAML role attribute
    type: identity
    protocol: saml
    provider: entra
    claim: roles
    includes: Lab.
---

# IdP-initiated SSO, NameID and roles

## 1. IdP-initiated SSO

So far the SP started the flow. In **IdP-initiated** SSO the user starts at Entra (the **Test** button or the My Apps tile), and Entra POSTs an *unsolicited* response - one with no `InResponseTo` - to the ACS.

1. On [Connections → entra-saml](/connections?edit=entra-saml) tick **Allow IdP-initiated SSO**. Save.
2. In Entra, **Single sign-on → Test → Test sign in**, or open `https://myapps.microsoft.com` and click the tile.

The **SP-initiated / IdP-initiated** badge on the [SAML page](/test/saml?conn=entra-saml) shows which kind you got.

> IdP-initiated responses cannot be tied to a request the SP sent, which makes them easier to replay or inject. Many SPs allow them only with extra checks. That is why it is a switch.

## 2. NameID

**Attributes & Claims → Unique User Identifier (Name ID)**. Change the source attribute from `user.userprincipalname` to `user.objectid`, and the format to **Persistent**. Sign in again and compare the **NameID** and **Format**.

| Format | Meaning |
|---|---|
| emailAddress | Looks like an email; can change when the UPN changes |
| persistent | Stable, opaque, per-app identifier - the best key for accounts |
| transient | Changes every session |

## 3. Roles in SAML

The app roles you created for OIDC belong to the **app registration**, and the SAML app has its own registration. Open the SAML app's registration (**App registrations → All applications → TrustBench - SAML**), add the roles `Lab.Admin` / `Lab.Editor` / `Lab.Viewer`, and assign them in **Users and groups**.

Entra automatically adds the attribute `http://schemas.microsoft.com/ws/2008/06/identity/claims/role` to the assertion. The lab reads it into `roles`. Check the [RBAC matrix](/rbac): your SAML identity is evaluated by the same policy as OIDC.

## 4. Group claims

**Attributes & Claims → Add a group claim**. Groups arrive in `http://schemas.microsoft.com/ws/2008/06/identity/claims/groups`. The SAML limit is 150 groups; above it Entra sends a `groups.link` claim instead.
