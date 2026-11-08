# TrustBench project docs

Working documents for building and running TrustBench. The user-facing guide is the top-level [README](../README.md); the guided labs live in [`labs/`](../labs).

| File | What it holds | Update it when |
|---|---|---|
| [context.md](context.md) | What TrustBench is, who it is for, scope, environment, current state | Scope or status changes |
| [memory.md](memory.md) | Facts, conventions and hard-won gotchas to remember between sessions | You learn something non-obvious |
| [task.md](task.md) | Task board: done, in progress, next, backlog | Every work session |
| [architecture.md](architecture.md) | Services, ports, data model, module map, main flows | A service, module or flow changes |
| [decisions.md](decisions.md) | Decision log (ADR style): what was chosen and why | A significant choice is made |
| [security.md](security.md) | Guardrails, secrets handling, what may touch the tenant | Anything touches credentials or the tenant |
| [testing.md](testing.md) | How to test: unit, e2e, manual tenant checklist | Tests or test procedures change |
| [reading.md](reading.md) | Curated primary-source reading list (specs, Entra docs, security guidance) | A protocol/feature's canonical reference changes |
| [plans/](plans) | Approved implementation plans | A plan is approved |

Conventions for these files:

- Keep them short and current. Delete what is no longer true instead of piling on.
- Dates are absolute (YYYY-MM-DD).
- Never put real secrets here. Lab-only test values (the Keycloak test users, the Kerberos seed passwords) are fine because they only exist inside the local containers.
