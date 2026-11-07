---
id: kerberos-first-ticket
title: Your first Kerberos ticket and SPNEGO login
track: Kerberos
protocol: kerberos
difficulty: beginner
duration: 25 min
order: 1
summary: kinit, klist, kvno and curl --negotiate against a Kerberos-protected web app, with the KDC log alongside.
checks:
  - id: kinit
    title: Get a TGT with kinit
    type: trace
    protocol: kerberos
    step: client.kinit
    level: success
  - id: kvno
    title: Get a service ticket with kvno
    type: trace
    protocol: kerberos
    step: client.kvno
    level: success
  - id: spnego
    title: Authenticate to the web app with Negotiate
    type: trace
    protocol: kerberos
    step: service.accept
    level: success
  - id: deny
    title: Get a 403 from the app as a user without the role
    type: trace
    protocol: kerberos
    step: service.authorize
    level: warn
---

# Your first Kerberos ticket

Kerberos is the protocol behind Windows integrated authentication. It works without sending passwords over the network: a trusted third party, the **KDC** (Key Distribution Center), issues **tickets**.

The lab realm `LAB.LOCAL`:

| Host | What it is |
|---|---|
| `kdc.lab.local` | MIT KDC (AS + TGS) and kadmin |
| `workstation.lab.local` | the client - think "a domain-joined PC" |
| `krb-app.lab.local:8088` | a web app with SPN `HTTP/krb-app.lab.local` and a keytab |

## 1. Get a TGT (AS exchange)

On the [Kerberos page](/kerberos), keep principal `alice@LAB.LOCAL` and click **kinit**. Then click **klist**:

```
Ticket cache: FILE:/tmp/krb5cc_lab
Default principal: alice@LAB.LOCAL
  Valid starting     Expires            Service principal
  …                  …                  krbtgt/LAB.LOCAL@LAB.LOCAL
        Etype (skey, tkt): aes256-cts-hmac-sha1-96, aes256-cts-hmac-sha1-96
```

`krbtgt/LAB.LOCAL` is the **ticket-granting ticket** (TGT). In the KDC log you see `AS_REQ … ISSUE`. With pre-authentication, the first AS_REQ is answered with `NEEDED_PREAUTH`, and the client retries with an encrypted timestamp. That proves it knows the password without sending it.

Turn on **KRB5_TRACE** and run kinit again to see every step the library takes.

## 2. Get a service ticket (TGS exchange)

Click **kvno** with `HTTP/krb-app.lab.local`. The client presents its TGT and receives a ticket for the web app's SPN. `klist` now shows two tickets. The KDC log shows `TGS_REQ … ISSUE: … for HTTP/krb-app.lab.local@LAB.LOCAL`.

## 3. Authenticate to the web app (SPNEGO)

Click **curl** with host `krb-app.lab.local`, path `/whoami`. In the verbose curl output:

```
< HTTP/1.1 401 Unauthorized
< WWW-Authenticate: Negotiate
> Authorization: Negotiate YIIC…
< HTTP/1.1 200 OK
```

The `Negotiate` token is SPNEGO wrapping an **AP-REQ**: the service ticket plus an authenticator. The app decrypts it with the key in its **keytab** and learns that this is `alice@LAB.LOCAL`. Open the **service.accept** event in the trace: the lab decodes the token (mechanism OID, realm, SPN, encryption type, kvno).

## 4. Authorization

Try `/admin` as alice (Lab.Admin) → 200. Then **kdestroy**, kinit as `bob` (Lab.Viewer), and curl `/admin` → **403**. Kerberos proved *who* bob is; the app decided he may not enter. The roles come from the *Kerberos principal → role map* on the [RBAC page](/rbac).
