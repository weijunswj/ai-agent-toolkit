# Operation Report

After a live change, write one report of every route tried, in order, and check it with the plan the owner approved:

```text
node <this skill>/scripts/preflight-check.cjs --report report.json --plan plan.json
```

It prints `ACCEPT`, `ACCEPT_WITH_NOTICE` or `REFUSE` (exit 0, 0 or 2) with typed reasons, the operation's outcome and each failed route counted once. A refused report is fixed and checked again; it never changes what happened, so tell the user what it shows. The format is [the example report](../templates/operation-report.example.json).

## What it holds

- `schema`: `toolkit.external-operation-report.v1`.
- `plan_sha256`: the hash the checker printed for the approved plan.
- `transport_attempts`: every attempt, in order, from the first route tried to the last. The plan's `routes` record routes that failed before approval; list those too.
- `notice_given`: true once the user was told about every failed route.

Each attempt holds only these fields, so a failure reason is a class from a list and never free text that could carry a secret or a private value:

| Field | Values |
|---|---|
| `route` | The plan's routes: `connector`, `mcp`, `api`, `cli`, `ssh`, `browser`, `computer_use` |
| `outcome` | `succeeded`, `failed_before_effect`, `failed_after_effect`, `outcome_unknown` |
| `failure_class` | For a failure only: `auth`, `network`, `not_found`, `permission`, `rate_limit`, `timeout`, `tool_error`, `other` |
| `effect` | `none` or `some` for a success, `none` for a failure before any effect, `some` after one, `unknown` for an unknown outcome |
| `fallback_used` | True exactly when the attempt's route differs from the first attempt's |
| `needs_repair` | True for a failed route until that same route later works; a fallback that worked never repairs it |

## What the checker refuses

- **`TRANSPORT_ATTEMPTS_MISSING`:** no list or an empty one, a first attempt marked as a fallback, or a route the plan records as failed that the list leaves out or lists only after the selected route ran.
- **`TRANSPORT_FAILURE_HIDDEN`:** a failed route marked as not needing repair after only a fallback worked, a fallback not marked as one, or a failure with `notice_given` false.
- **`ROUTE_FALLBACK_REFUSED`:** an attempt on a route the plan does not name, or a success on a route other than the one the plan selected. A new route needs its own plan. A plan with no `routes` approves only the first route tried, so any attempt on another route refuses. A plan whose fallback the plan check holds (not pre-approved, or another target, privilege, credential or effect) refuses the report too, even when the failure is listed and the user was told.
- **`PRIOR_ATTEMPT_AMBIGUOUS`:** any attempt after one that failed after an effect or with an unknown outcome. Recover and read back first.
- **`PLAN_INVALID`:** a malformed report, an unknown field, a report for another plan, or an attempt after the one that succeeded.
- **`SECRET_IN_PLAN`:** a secret-shaped value anywhere in the report. It is named by place, never echoed.

Identical failures (same route, outcome, class, effect and flags) count once, with how many attempts. A run that ends in a failure is still an honest report: it is accepted with a notice saying the change did not succeed.

## Example: a clean fallback

The plan recorded that `mcp` timed out before approval and selected a pre-approved `api` route with the same target, privilege, credential and effect. The report lists both, and the user was told:

```json
{
  "transport_attempts": [
    { "route": "mcp", "outcome": "failed_before_effect", "failure_class": "timeout", "effect": "none", "fallback_used": false, "needs_repair": true },
    { "route": "api", "outcome": "succeeded", "effect": "some", "fallback_used": true, "needs_repair": false }
  ],
  "notice_given": true
}
```

The checker accepts it with a notice that `mcp` still needs repair.
