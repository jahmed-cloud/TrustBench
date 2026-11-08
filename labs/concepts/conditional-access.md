---
id: concept-conditional-access
title: Harden access with Conditional Access (test your own tenant safely)
track: Concepts
protocol: general
provider: entra
difficulty: intermediate
duration: 25 min
order: 2
summary: How Conditional Access evaluates a sign-in, how to test your own policies without locking anyone out, and the common gaps that let a sign-in through - each with the fix.
prerequisites:
  - A test Entra tenant you administer (a free developer tenant works). Never run these against production.
  - The TrustBench OIDC app signed in at least once, so the sign-in logs have something to show.
checks:
  - id: read-posture
    title: Open the sign-in debugger and read a real Entra sign-in
    type: manual
  - id: report-only
    title: Create one Conditional Access policy in report-only mode in your test tenant
    type: manual
  - id: whatif
    title: Run the What If tool for the TrustBench app and read which policies apply
    type: manual
---

# Harden access with Conditional Access

Authentication proves *who* you are. **Conditional Access (CA)** decides whether *this* sign-in, from
*this* device and location, with *this* risk, is allowed - and what extra proof (MFA, a compliant device)
it must show first. It is where most real-world "secure access" is won or lost. This lab is about testing
**your own** test tenant so you can close gaps before an attacker finds them. It is defensive: every weak
configuration below comes with how to detect it and how to fix it.

> ⚠️ Only ever do this against a **test tenant you own and administer**. Conditional Access is tenant-wide,
> not scoped to the TrustBench apps, so a bad policy can lock out every user including you. Always start in
> **report-only** mode and keep a [break-glass admin account](https://learn.microsoft.com/entra/identity/role-based-access-control/security-emergency-access) excluded from all policies.

## 1. How a sign-in is evaluated

Every interactive sign-in runs through CA after the credential check:

1. **Assignments** - who/what this policy covers: users and groups, target apps, and conditions
   (sign-in risk, user risk, device platform, location, client app).
2. **Access controls** - what to do when it matches: *block*, or *grant* with requirements
   (MFA, compliant device, Hybrid-joined device, approved app, password change).
3. **Combination** - all matching policies must be satisfied. Grant controls combine; a single *block* wins.

The token is only issued once every matching policy is satisfied. If nothing matches, the sign-in proceeds
with whatever the credential alone allowed - which is exactly how gaps happen.

## 2. Test safely - three tools, no lockouts

| Tool | What it does | Why it is safe |
|---|---|---|
| **Report-only mode** | Evaluates a policy and logs *would it have applied*, without enforcing it | No user is ever blocked; you read the result in the sign-in logs |
| **What If tool** | Pick a user, app and conditions; see which policies would apply and why | Read-only simulation; changes nothing |
| **Sign-in logs** | Every real sign-in shows the CA policies evaluated and their result | The record of what actually happened |

In TrustBench, sign in with the Entra OIDC app, then open the **Sign-in debugger** and pull the Entra
sign-in logs (needs `AuditLog.Read.All` and Entra ID P1). You see the same `appliedConditionalAccessPolicies`
Entra evaluated, next to the token the app received.

## 3. Common gaps, and how to close them

Each row is a configuration that lets a sign-in through when it should not. Treat it as a checklist for your
own tenant: **test** it (report-only / What If / sign-in logs), confirm whether you are exposed, then apply
the **fix**. These are well-documented, standard hardening items - nothing here is an exploit kit.

| Gap | Why a sign-in gets through | How to test | Fix |
|---|---|---|---|
| **Legacy authentication allowed** | Protocols like IMAP/POP/SMTP-AUTH and older Office clients don't support interactive MFA, so an MFA policy never triggers for them | Sign-in logs → filter *Client app = legacy authentication clients*; report-only block policy | Block legacy auth for all users ([guide](https://learn.microsoft.com/entra/identity/conditional-access/policy-block-legacy-authentication)) |
| **Admins not covered by MFA** | A CA policy scoped to "some users" can miss directory-role holders | What If with an admin account and no device/location signal | Require MFA for all users, or target the privileged-role directory group; keep break-glass excluded |
| **No policy at all on an app** | If nothing matches, the credential alone is enough | What If for the target app → "no policies apply" | Add a baseline *require MFA* grant covering all apps |
| **Device code flow unrestricted** | Device code is for input-constrained devices; if allowed everywhere it widens where a phished code can be redeemed | Review which clients use it in sign-in logs | Restrict the *authentication flows* condition; require compliant/managed device for sensitive apps |
| **Long token lifetime, no revocation** | A stolen refresh/session token stays usable; `revokeSignInSessions` kills refresh tokens but **not** access tokens already issued (60-90 min) | TrustBench *leaver* lab shows this window directly | Shorter sign-in frequency via CA session controls; enable Continuous Access Evaluation |
| **No risk-based control** | A sign-in from an anomalous location/identity is treated like any other | Identity Protection reports (P2); report-only risk policy | Require MFA or block on *sign-in risk = high* |

The **TrustBench "leaver" scenario** demonstrates the token-lifetime gap end to end: after you disable the
account and revoke sessions, the per-protocol checks show the IdP refusing new sign-ins while an
already-issued access token would still be honored until it expires. That is the gap CA session controls and
CAE are meant to shrink.

## 4. A safe first policy (report-only)

1. Entra admin center → **Protection → Conditional Access → New policy**.
2. **Users**: all users; **exclude** your break-glass account.
3. **Target resources**: the TrustBench web app (or all apps).
4. **Grant**: *Require multifactor authentication*.
5. **Enable policy**: **Report-only**.
6. Sign in with the TrustBench OIDC app, then read the sign-in log entry → *Report-only* tab: it shows
   whether the policy *would* have required MFA. Flip to **On** only once the report looks right.

## 5. Checklist

- [ ] Legacy authentication is blocked tenant-wide.
- [ ] Every admin role is covered by an MFA (ideally phishing-resistant) policy.
- [ ] No in-scope app evaluates to "no policies apply" in What If.
- [ ] A break-glass account is excluded from all policies and monitored.
- [ ] Session lifetime / CAE is configured for sensitive apps.
- [ ] You've read one real sign-in's applied policies in the TrustBench sign-in debugger.

## Further reading

- [Conditional Access overview](https://learn.microsoft.com/entra/identity/conditional-access/overview)
- [Report-only mode](https://learn.microsoft.com/entra/identity/conditional-access/concept-conditional-access-report-only)
- [What If tool](https://learn.microsoft.com/entra/identity/conditional-access/what-if-tool)
- [docs/reading.md](../../docs/reading.md) · [Protocol cheat sheet](protocol-cheatsheet.md)
