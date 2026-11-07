---
id: entra-oauth-client-credentials
title: Client credentials - app-only access with app roles
track: OAuth 2.0
protocol: oauth2
provider: entra
difficulty: intermediate
duration: 20 min
order: 2
summary: Define an application permission (Lab.Read.All), grant admin consent, get an app-only token and call the API without a user.
prerequisites:
  - Completed "Expose an API and call it with delegated scopes"
checks:
  - id: cc-token
    title: Get an app-only token
    type: trace
    protocol: oauth2
    step: oauth2.client_credentials
    level: success
  - id: cc-call
    title: Call GET /data with the app-only token
    type: trace
    protocol: oauth2
    step: oauth2.call_api
    contains: "client_credentials token → 200"
---

# Client credentials (app-only)

Daemons, scheduled jobs and back-end services call APIs **as themselves** - there is no user. They use the **client credentials grant**. Permissions are **application permissions**, defined as app roles with *Allowed member types = Applications*, and they arrive in the `roles` claim.

## 1. Define the application permission on the API

**TrustBench - API → App roles → Create app role**:

- Display name `Read all lab data`, **Allowed member types: Applications**, value `Lab.Read.All`
- Optionally `Lab.Write.All` the same way

## 2. Grant it to the client

**TrustBench - web → API permissions → Add a permission → My APIs → TrustBench - API → Application permissions → Lab.Read.All**, then **Grant admin consent**. Application permissions always need admin consent; there is no user to ask.

## 3. Get a token

On the [OAuth 2.0 page](/test/oauth2?conn=entra), card **2. Client credentials**, keep the scope `api://<api-id>/.default` and click **Request app-only token**.

`.default` means "all application permissions that were consented for this resource". With client credentials you cannot request individual scopes.

Inspect the token:

- `roles: ["Lab.Read.All"]`
- no `scp`
- `idtyp: "app"` (an optional claim; the lab API also infers app-only from "roles but no scp")
- `oid` - the **service principal**, not a user

## 4. Call the API

Choose *App-only token* + `GET /data` → **200**. `POST /data` → **403** until you add and consent `Lab.Write.All`.

## 5. Drill

Remove the admin consent (**API permissions → … → Revoke admin consent**) and request a new token. The token comes back **without** `roles`, and the API answers 403. Missing admin consent is one of the most common causes of "my daemon gets 403".
