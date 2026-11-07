---
id: entra-oidc-logout
title: Logout is three different things
track: OIDC
protocol: oidc
provider: entra
difficulty: beginner
duration: 20 min
order: 2
summary: Compare local logout, RP-initiated logout and front-channel logout, and see why "I logged out but I'm still signed in" happens.
prerequisites:
  - Completed "Register an app in Entra ID and sign in with OIDC"
checks:
  - id: local
    title: Do a local logout and observe silent SSO
    type: trace
    protocol: oidc
    step: oidc.logout.local
  - id: rp
    title: Complete an RP-initiated logout at Entra
    type: trace
    protocol: oidc
    step: oidc.logout.complete
    level: success
  - id: frontchannel
    title: Receive a front-channel logout call
    type: trace
    protocol: oidc
    step: oidc.logout.frontchannel
---

# Logout is three different things

After sign-in there are **two sessions**:

1. The **application session** - the lab's cookie `trustbench_sid`.
2. The **IdP session** - Entra's cookies on `login.microsoftonline.com`.

"Logout" can end one or both of them, and other apps share the IdP session.

## 1. Local logout

Sign in on the [OIDC page](/test/oidc?conn=entra), then click **Local logout**. Now click **Sign in** again: you are back in **without entering a password**. Only the app session ended; Entra still knew you. That is single sign-on working as designed - and the reason behind most "logout doesn't work" tickets.

## 2. RP-initiated logout

Click **Sign out everywhere**. The trace shows **oidc.logout.rp**: the browser was sent to

```
https://login.microsoftonline.com/<tenant>/oauth2/v2.0/logout
  ?post_logout_redirect_uri=https://localhost:8443/oidc/entra/logged-out
  &logout_hint=<login_hint claim>
```

- `post_logout_redirect_uri` - where Entra sends the user afterwards. In Entra this URL must be registered as a **redirect URI** on the app registration. Add `https://localhost:8443/oidc/entra/logged-out` under **Authentication → Web → Redirect URIs**; otherwise Entra stays on its own "You signed out" page.
- `logout_hint` - lets Entra sign out the right account without showing the account picker. It comes from the optional `login_hint` claim. Add that claim in **Token configuration → Add optional claim → ID → login_hint**.

After you return (**oidc.logout.complete**), sign in again: this time Entra asks for credentials.

## 3. Front-channel logout

When a user signs out of *another* app (for example myapps.microsoft.com), Entra loads each signed-in app's **front-channel logout URL** in a hidden iframe so that app can clear its session too.

1. In the app registration, set **Authentication → Front-channel logout URL** to `https://localhost:8443/oidc/entra/frontchannel-logout`.
2. Sign in to the lab.
3. In another tab, open `https://myapps.microsoft.com` (same browser, same user), then **sign out** from the profile menu.
4. Look for **oidc.logout.frontchannel** in the trace.

If the trace says the call arrived **without the session cookie**, the browser blocked third-party cookies inside the iframe. That is a real-world limitation of front-channel logout, and why the lab cookie is `SameSite=None; Secure`. You can also click **Simulate the IdP's iframe call** to see the mechanics.

## Summary

| | Ends app session | Ends IdP session | Other apps |
|---|---|---|---|
| Local logout | ✓ | ✗ | unaffected |
| RP-initiated | ✓ | ✓ | signed out via front-channel |
| Front-channel (received) | ✓ | (already ended) | - |
