---
id: kerberos-break-it
title: "Kerberos break-it drills: SPN, keytab, clock, no ticket"
track: Kerberos
protocol: kerberos
difficulty: intermediate
duration: 30 min
order: 2
summary: Reproduce the four classic Kerberos failures and fix each one.
prerequisites:
  - Completed "Your first Kerberos ticket and SPNEGO login"
checks:
  - id: wrong-spn
    title: "Wrong SPN: Server not found in Kerberos database"
    type: trace
    protocol: kerberos
    step: client.curl
    contains: krb-app-alias
  - id: stale
    title: Rotate the service key (stale keytab)
    type: trace
    protocol: kerberos
    step: kdc.rotate-service-key
  - id: fixed
    title: Re-export the keytab
    type: trace
    protocol: kerberos
    step: kdc.export-keytab
    level: success
  - id: skew
    title: Clock skew drill
    type: trace
    protocol: kerberos
    step: client.kinit
    level: error
---

# Kerberos break-it drills

## 1. No ticket → 401

**kdestroy**, then curl `/whoami`. The app keeps answering `401 WWW-Authenticate: Negotiate`, and curl has no ticket to offer. On Windows the browser would fall back to NTLM or a password prompt - the lab decodes NTLM tokens too and flags them, because seeing NTLM where you expected Kerberos is itself a finding.

## 2. Wrong SPN

kinit as alice, then curl host **krb-app-alias.lab.local**. It is the *same* web app under a different DNS name. The client builds the SPN from the host name it connected to - `HTTP/krb-app-alias.lab.local` - and the KDC has no such principal:

```
Server not found in Kerberos database
```

KDC log: `UNKNOWN_SERVER`. In Active Directory the fix is `setspn -S HTTP/alias host` on the service account. Beware of duplicate SPNs (`setspn -X`) and of browsers that canonicalize CNAMEs. This lab sets `dns_canonicalize_hostname = false` and `rdns = false` in krb5.conf so you see the raw behaviour.

## 3. Stale keytab (kvno mismatch)

1. Click **Rotate service key**. The KDC generates a new key for `HTTP/krb-app.lab.local` (kvno + 1), but the web app's keytab still holds the old one.
2. **kdestroy**, **kinit**, **curl /whoami**. The new service ticket is encrypted with the new key, the app cannot decrypt it, and the trace shows **service.reject**.
3. Compare **Service keytab** (old kvno) with the principal's kvno in **Principals**.
4. Click **Re-export keytab** (`ktadd -norandkey`), then curl again → 200.

Real-world equivalents: a service account password reset without regenerating the keytab, or two servers sharing one SPN with different keytabs.

## 4. Clock skew

Set **Clock skew** to `10` and run **kinit**. Kerberos tolerates 5 minutes by default; the KDC refuses with *Clock skew too great*. Pre-authentication timestamps and authenticators are time-stamped to stop replays. In domains, NTP from the PDC emulator keeps clocks within tolerance.

## 5. Reset

**Reset realm** re-creates `LAB.LOCAL` from the seed: users, the service principal and a fresh keytab.
