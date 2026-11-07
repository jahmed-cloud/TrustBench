---
id: entra-oauth-device-code
title: Device code flow for CLIs and devices
track: OAuth 2.0
protocol: oauth2
provider: entra
difficulty: beginner
duration: 15 min
order: 3
summary: Enable public client flows, run the device authorization grant and watch the polling loop.
checks:
  - id: device-start
    title: Start a device code flow
    type: trace
    protocol: oauth2
    step: oauth2.device.start
    level: success
  - id: device-done
    title: Complete it on another device / tab
    type: trace
    protocol: oauth2
    step: oauth2.device.complete
    level: success
---

# Device code flow

Some clients cannot open a browser: CLIs on a server, TVs, IoT devices. The **device authorization grant** (RFC 8628) splits sign-in in two:

1. The device asks Entra for a `device_code` and a short `user_code`.
2. The user opens `https://microsoft.com/devicelogin` on **any** device and types the code.
3. Meanwhile the device polls the token endpoint every few seconds and gets `authorization_pending` until the user is done.

## 1. Allow public client flows

**TrustBench - web → Authentication → Advanced settings → Allow public client flows → Yes**. Public clients have no secret: a CLI cannot keep one. Leave **Public client (no secret)** ticked in the lab.

## 2. Run it

On the [OAuth 2.0 page](/test/oauth2?conn=entra), card **3. Device code flow**, click **Start device flow**. Open the verification URL in a private window or on your phone, enter the code and sign in.

The trace shows **oauth2.device.start** with `user_code`, `verification_uri`, `expires_in` and `interval`, and then **oauth2.device.complete**.

## 3. Security note

Device code phishing is real: an attacker starts a flow and sends the victim the code ("enter this code to see the document"). Many organizations block the device code flow with Conditional Access (**Authentication flows** condition) and allow it only where needed. Look for that setting in your tenant.
