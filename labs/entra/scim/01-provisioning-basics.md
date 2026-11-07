---
id: entra-scim-basics
title: SCIM provisioning from Entra ID
track: SCIM
protocol: scim
provider: entra
difficulty: intermediate
duration: 35 min
order: 1
summary: Replay an Entra provisioning conversation offline, then connect real Entra provisioning through the tunnel.
checks:
  - id: demo
    title: Replay the sample conversation
    type: scim
    resource: User
    min: 1
  - id: group
    title: Provision a group
    type: scim
    resource: Group
    min: 1
  - id: entra
    title: Receive a request from the Entra provisioning service
    type: trace
    protocol: scim
    connection: entra-provisioning
---

# SCIM provisioning from Entra ID

> **Prefer a shortcut?** **Entra ID admin → Set up everything** can configure this provisioning job (tenant URL, token, start) when the tunnel is running and the setup app has Synchronization.ReadWrite.All in one click, and shows each Microsoft Graph call in the trace (lab *Set up Entra ID from the GUI*). Doing it by hand once is still the best way to learn what each setting does.

SSO signs users **in**. Provisioning makes sure the account **exists** - with the right attributes, groups and roles - and is **disabled** when the user leaves. SCIM 2.0 (RFC 7643/7644) is the standard REST API for that, and Entra is a SCIM *client*.

## 1. Offline first

On the [SCIM page](/scim-lab), click **Create user + group**. The lab replays requests shaped exactly like Entra's:

1. `GET /Users?filter=userName eq "<random>"` - Entra's *Test Connection*. It expects 200 with an empty list.
2. `GET /Users?filter=userName eq "alex@…"` - "does this user exist?"
3. `POST /Users` → 201
4. `POST /Users` again → **409** `uniqueness`
5. `PATCH /Users/{id}` with `"op": "Replace"` (capital R) and `"active": "False"` as a string
6. `POST /Groups`, then `PATCH` with `members` add and remove

Each request is in the **SCIM request log** with the request and response body.

## 2. Expose the endpoint

Entra's provisioning service runs in Microsoft's cloud. Start the tunnel:

```bash
docker compose --profile tunnel up -d
```

Refresh the SCIM page: the **Tenant URL** now shows `https://<random>.trycloudflare.com/scim/v2`. The tunnel exposes *only* `/scim/v2/*`, and every request needs the bearer token.

## 3. Configure Entra

1. **Enterprise applications → New application → Create your own → Non-gallery**, name `TrustBench - SCIM`.
2. **Provisioning → Get started → Mode: Automatic**.
3. **Tenant URL** and **Secret Token** from the lab, then **Test Connection**. Watch `GET /Users?filter=…` arrive.
4. **Mappings → Provision Microsoft Entra ID Users**. Review the attributes: `userPrincipalName → userName`, `Switch([IsSoftDeleted]…) → active`, `mail → emails[type eq "work"].value`.
5. **Users and groups**: assign a test user and a group.
6. **Provision on demand**: pick the user. Entra shows each step, and the lab logs each request.

Or set *Provisioning Status = On* and wait for the initial cycle (up to 40 minutes).

## 4. Roles through SCIM

In **Mappings → Users → Add New Mapping**: source `AppRoleAssignmentsComplex([appRoleAssignments])`, target `roles`. Provisioned users then carry their app roles, and the [RBAC matrix](/rbac) evaluates SCIM users as well.

## 5. Rotate the token

**Rotate** the SCIM token. The next provisioning cycle fails with 401, and Entra puts the job in quarantine after repeated failures. Paste the new token and **Test Connection** to recover.
