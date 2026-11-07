---
id: entra-one-button-setup
title: Set up Entra ID from the GUI (one button)
track: Getting started
protocol: general
provider: entra
difficulty: beginner
duration: 20 min
order: 3
summary: Connect an Entra admin, let TrustBench create and configure the OIDC, API and SAML apps (and optional test users), sign in, run a break-it drill, and reset it all.
prerequisites:
  - An Entra ID tenant where you are Global Administrator, or Application Administrator + Privileged Role Administrator (a free developer tenant works)
checks:
  - id: admin
    title: Connect an Entra admin (setup app or Azure CLI)
    type: trace
    protocol: entra-admin
    step: admin.login.complete
    level: success
  - id: setup
    title: Run "Set up everything"
    type: trace
    protocol: entra-admin
    step: entra.setup.complete
    level: success
  - id: oidc
    title: Sign in with the new OIDC app
    type: identity
    protocol: oidc
    provider: entra
  - id: roles
    title: Your ID token carries a Lab.* app role
    type: identity
    protocol: oidc
    provider: entra
    claim: roles
    includes: Lab.
  - id: saml
    title: Sign in with the new SAML app
    type: identity
    protocol: saml
    provider: entra
  - id: drill
    title: Break something with a drill
    type: trace
    protocol: entra-admin
    step: entra.drill.break
  - id: fix
    title: Fix it again
    type: trace
    protocol: entra-admin
    step: entra.drill.fix
---

# Set up Entra ID from the GUI

The manual Entra labs walk you through every blade of the portal. This lab does the same work in one go, so you can start testing quickly, and shows you every Microsoft Graph call it makes. Do the manual labs afterwards to learn what each setting means: the GUI is the answer key, not a replacement.

## 1. Connect an admin

Open **Entra ID admin** in the sidebar. There are two ways to sign in. Both keep the admin token in the TrustBench server's memory only: it is never written to disk and never sent to your browser, and a server restart signs you out.

**A · Your setup app (recommended).** Register one app by hand, once:

1. Entra admin center → **App registrations** → **New registration**, name it `TrustBench - Setup`, single tenant.
2. Platform **Web**, redirect URI: copy it from the card (it ends in `/entra-admin/callback`).
3. **API permissions** → Microsoft Graph → **Delegated** → add the permissions listed on the card → **Grant admin consent**.
4. **Certificates & secrets** → New client secret → copy the **Value**.
5. Paste the tenant ID, client ID and secret value, then **Save** and **Sign in with Microsoft**. You get the normal Microsoft sign-in, with MFA.

**B · Azure CLI (device code).** Start the agent with `docker compose --profile tools up -d entra-cli`, then click **Start device code sign-in**. Open the Microsoft page, enter the code, and sign in. The Azure CLI token cannot configure SCIM provisioning (it never has `Synchronization.ReadWrite.All`); everything else works.

After you sign in, the **Preflight** card lists what your directory roles allow: creating apps, granting consent, creating test users, groups, SCIM and reading sign-in logs.

## 2. Set up everything

On the **Set up** tab, choose the options and click **Set up everything**:

- **Create test users**: `tb-admin`, `tb-editor` and `tb-viewer` on your default domain, with generated passwords, each assigned one Lab role on both apps. The passwords appear on the **Users & roles** tab.
- **Configure SCIM**: only works when the tunnel is running (`docker compose --profile tunnel up -d`), because Entra must reach `/scim/v2` from the internet.

Watch the step list and the **Microsoft Graph calls** panel. Every app registration, service principal, secret, app role assignment and consent grant appears there, with secrets redacted. TrustBench tags everything it creates with `trustbench` (apps) or the `tb-` prefix plus the company name *TrustBench lab* (users). It refuses to change or delete anything without those marks.

## 3. Test

On the **Test** tab:

1. **Sign in with OIDC.** The ID token's `roles` claim shows `Lab.Admin`, because setup assigned you that role.
2. **Sign in with SAML (SP-initiated).** Then try **IdP-initiated (My Apps)**. TrustBench rejects it until you turn on "Allow IdP-initiated SSO" on the entra-saml connection, a deliberate trade-off you can read about in the SAML labs.
3. If you created test users, click **as tb-viewer** on the OIDC card and open the admin area. You get a 403 with the reason: Lab.Viewer is not enough.

## 4. Break it, then fix it

On the **Settings** tab, the **Break-it drills** card changes the real app in Entra. For example, **Remove the redirect URI** makes the next sign-in fail with **AADSTS50011**. Paste the error page into the **Sign-in debugger** to see the cause and a link to the fix, then click **Fix**.

Entra applies changes with a delay of up to a minute or two. If the error does not show up straight away, wait and sign in again with `prompt=login`.

## 5. Reset everything

The header **Reset** button has a third mode, **Everything, including Entra**:

- It deletes the tagged apps and the marked test users.
- With **Delete permanently** (the default), it also empties them from the recycle bin. The SAML identifier `urn:trustbench:sp:entra-saml` can then be reused straight away; otherwise it stays taken for 30 days.
- It then factory-resets the lab.
- Optionally, it runs setup again.

Your setup app and the rest of the tenant are never touched.
