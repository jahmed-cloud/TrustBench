# Reading material

Curated, primary-source reading for the protocols and the Entra features TrustBench exercises.
Links marked ✓ were checked on 2026-11-09; the rest are stable canonical pages. Specs first, then
vendor docs, then the security guidance behind the lab's guardrails and drills.

## Standards and specifications

| Topic | Document | Link |
|---|---|---|
| OIDC | OpenID Connect Core 1.0 | https://openid.net/specs/openid-connect-core-1_0.html |
| OIDC discovery | OpenID Connect Discovery 1.0 | https://openid.net/specs/openid-connect-discovery-1_0.html |
| OAuth 2.0 | RFC 6749 – The OAuth 2.0 Authorization Framework | https://www.rfc-editor.org/rfc/rfc6749 |
| OAuth 2.0 | RFC 6750 – Bearer Token Usage | https://www.rfc-editor.org/rfc/rfc6750 |
| PKCE | RFC 7636 – Proof Key for Code Exchange | https://www.rfc-editor.org/rfc/rfc7636 |
| Device flow | RFC 8628 – OAuth 2.0 Device Authorization Grant | https://www.rfc-editor.org/rfc/rfc8628 |
| Token exchange / OBO | RFC 8693 – OAuth 2.0 Token Exchange | https://www.rfc-editor.org/rfc/rfc8693 |
| JWT | RFC 7519 – JSON Web Token | https://www.rfc-editor.org/rfc/rfc7519 |
| JWK | RFC 7517 – JSON Web Key | https://www.rfc-editor.org/rfc/rfc7517 |
| **OAuth security** | **RFC 9700 – Best Current Practice for OAuth 2.0 Security (2025)** ✓ | https://www.rfc-editor.org/rfc/rfc9700 |
| Browser apps | RFC 10017 – OAuth 2.0 for Browser-Based Applications (BCP 212, 2026) ✓ | https://www.rfc-editor.org/rfc/rfc10017 |
| OAuth 2.1 | draft-ietf-oauth-v2-1 (consolidation in progress) ✓ | https://datatracker.ietf.org/doc/draft-ietf-oauth-v2-1/ |
| SAML | SAML 2.0 Technical Overview (OASIS) ✓ | https://docs.oasis-open.org/security/saml/Post2.0/sstc-saml-tech-overview-2.0.html |
| SCIM | RFC 7643 – SCIM Core Schema · RFC 7644 – SCIM Protocol | https://www.rfc-editor.org/rfc/rfc7643 · https://www.rfc-editor.org/rfc/rfc7644 |
| Kerberos | RFC 4120 – The Kerberos Network Authentication Service (V5) | https://www.rfc-editor.org/rfc/rfc4120 |
| SPNEGO | RFC 4559 – SPNEGO-based Kerberos and NTLM HTTP Authentication | https://www.rfc-editor.org/rfc/rfc4559 |

## Microsoft Entra ID (the first IdP TrustBench targets)

| Topic | Document | Link |
|---|---|---|
| OIDC | OpenID Connect on the Microsoft identity platform ✓ | https://learn.microsoft.com/entra/identity-platform/v2-protocols-oidc |
| Auth code + PKCE | OAuth 2.0 authorization code flow ✓ | https://learn.microsoft.com/entra/identity-platform/v2-oauth2-auth-code-flow |
| Client credentials | OAuth 2.0 client credentials flow | https://learn.microsoft.com/entra/identity-platform/v2-oauth2-client-creds-grant-flow |
| Device code | OAuth 2.0 device authorization grant | https://learn.microsoft.com/entra/identity-platform/v2-oauth2-device-code |
| On-behalf-of | OAuth 2.0 on-behalf-of flow ✓ | https://learn.microsoft.com/entra/identity-platform/v2-oauth2-on-behalf-of-flow |
| Access tokens | Access tokens in the Microsoft identity platform ✓ | https://learn.microsoft.com/entra/identity-platform/access-tokens |
| Token versions | Access token versions (v1.0 vs v2.0; `requestedAccessTokenVersion`) ✓ | https://learn.microsoft.com/entra/identity-platform/access-tokens#token-formats |
| App roles | Add app roles and receive them in the token ✓ | https://learn.microsoft.com/entra/identity-platform/howto-add-app-roles-in-apps |
| SAML | Single sign-on SAML protocol ✓ | https://learn.microsoft.com/entra/identity-platform/single-sign-on-saml-protocol |
| SCIM | Develop a SCIM endpoint for provisioning ✓ | https://learn.microsoft.com/entra/identity/app-provisioning/use-scim-to-provision-users-and-groups |
| Errors | AADSTS error code reference ✓ | https://learn.microsoft.com/entra/identity-platform/reference-error-codes |

> **Token versions — note.** Entra issues access tokens in **v1.0** or **v2.0** only; there is no "v3".
> TrustBench registers its API for **v2** by default (`requestedAccessTokenVersion: 2`) and the OIDC drill
> *API access token version 1 or 2* flips it so you can watch the `iss`/`ver` change. "v2 tokens" means this,
> not the artifact runtime contract.

## Keycloak, Kerberos, SAML tooling

| Topic | Document | Link |
|---|---|---|
| Keycloak | Server Administration Guide ✓ | https://www.keycloak.org/docs/latest/server_admin/ |
| Keycloak | Securing Applications and Services Guide | https://www.keycloak.org/docs/latest/securing_apps/ |
| Kerberos | MIT Kerberos Documentation ✓ | https://web.mit.edu/kerberos/krb5-latest/doc/ |
| Kerberos | `kadmin` / principal administration | https://web.mit.edu/kerberos/krb5-latest/doc/admin/admin_commands/kadmin_local.html |

## Security guidance behind the guardrails and drills

| Topic | Document | Link |
|---|---|---|
| Zero Trust | Microsoft Zero Trust guidance | https://learn.microsoft.com/security/zero-trust/ |
| Conditional Access | Conditional Access overview | https://learn.microsoft.com/entra/identity/conditional-access/overview |
| Report-only | Conditional Access report-only mode | https://learn.microsoft.com/entra/identity/conditional-access/concept-conditional-access-report-only |
| What If | Conditional Access What If tool | https://learn.microsoft.com/entra/identity/conditional-access/what-if-tool |
| Legacy auth | Block legacy authentication | https://learn.microsoft.com/entra/identity/conditional-access/policy-block-legacy-authentication |
| Threats | MITRE ATT&CK – Enterprise (Cloud / Identity matrices) | https://attack.mitre.org/matrices/enterprise/cloud/ |
| OWASP | OWASP Cheat Sheets (AuthN, Authorization, SAML, JWT) | https://cheatsheetseries.owasp.org/ |

## Where this maps in the lab

- **Protocol cheat sheet** — [labs/concepts/protocol-cheatsheet.md](../labs/concepts/protocol-cheatsheet.md): when to use which protocol, what each token proves, which flows to avoid.
- **Hardening access with Conditional Access** — [labs/concepts/conditional-access.md](../labs/concepts/conditional-access.md): how CA evaluates, how to test your own policies safely, and common gaps with fixes.
- **Sign-in debugger** — paste an AADSTS code, token, SAML message or trace event and get the cause and fix, with a link to the reference above.
