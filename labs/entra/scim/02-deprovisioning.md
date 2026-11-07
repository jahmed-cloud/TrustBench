---
id: entra-scim-deprovision
title: Deprovisioning - soft delete, hard delete and scoping
track: SCIM
protocol: scim
provider: entra
difficulty: intermediate
duration: 20 min
order: 2
summary: See how unassigning, disabling and deleting a user in Entra turn into SCIM PATCH active=false and DELETE.
prerequisites:
  - Completed "SCIM provisioning from Entra ID" (or run the offline replay)
checks:
  - id: inactive
    title: Have an inactive (soft-deleted) user
    type: scim
    resource: User
    inactive: true
    min: 1
  - id: patch
    title: See a PATCH that deactivates a user
    type: trace
    protocol: scim
    step: scim.patch
    contains: active
---

# Deprovisioning

Deprovisioning is the security half of provisioning: when someone leaves, their access must go.

## Offline

Click **Full lifecycle (incl. deprovision)** on the [SCIM page](/scim-lab). After the create steps you see:

1. `PATCH /Users/{id}` with `{"op":"Replace","path":"active","value":"False"}` → the user turns **inactive**.
2. `DELETE /Users/{id}` → 204, then `GET` → 404.

## With Entra

| Action in Entra | What the SCIM app receives |
|---|---|
| Unassign the user from the app (or the user leaves scope) | `PATCH active=false` (soft delete) |
| Block sign-in (`accountEnabled = false`) | `PATCH active=false` |
| Delete the user (soft delete in Entra) | `PATCH active=false` |
| Permanently delete the user, or 30 days later | `DELETE /Users/{id}` |

Try the first row with **Provision on demand**, then find the inactive user in the **Users** table. An inactive SCIM user still exists - audit trails stay intact - but the app must treat them as unable to sign in.

## Scoping

**Provisioning → Settings → Scope**:

- *Sync only assigned users and groups* (recommended)
- *Sync all users and groups* - the whole directory

Scoping filters (**Mappings → Source Object Scope**) restrict further, for example `department EQUALS "Engineering"`. When a user moves out of scope, Entra deprovisions them. That surprise is behind many "users got disabled" tickets.
