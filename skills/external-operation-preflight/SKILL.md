---
name: external-operation-preflight
description: "Use before any live change on an outside system, such as a hosting provider, deployment platform, database, bucket, DNS or SaaS service: creating, binding, renaming, migrating, promoting, deploying, pausing a trigger, restoring or merging into a branch that auto-deploys. Binds exact targets to one environment, checks resource identity, authority and downstream effects with an offline checker, and holds on any mismatch. Also owns the backup and restore evidence contract."
---

# External Operation Preflight

Check one live change on an outside system before the owner approves it. It plans and checks; it never runs the change, calls a provider or touches credentials.

## Steps

1. **Pick the route** in this order: `connector` (or plugin), `mcp`, official `api` or `cli`, `ssh`, `browser`, `computer_use`. A lower one may win when clearly better; say why.
2. **Read the live state** of the targets and every resource they use from the provider. Discovery stays passive: no writes, test sends or side-effect probes unless an approval names the target, allowed effects and cleanup.
3. **Write the plan** as JSON from [the example](templates/operation-plan.example.json): one environment, the exact targets, name and provider environments, `temporary` on everything, bindings, authority entries, `downstream` (trigger `NONE` when nothing is set off), routes tried, and for production a `rollback` plan and `backup_evidence`. Key names only, never a secret value.
4. **Run** `node <this skill>/scripts/preflight-check.cjs plan.json`. It prints the verdict, reasons and plan SHA-256.
5. **Ask for approval only on ALLOW or ALLOW_WITH_NOTICE**, showing the plan, verdict, hash and every notice. The owner's current-turn approval covers that hash; any plan change goes back to step 3.
6. **Before the change,** run the `before the action:` read-backs; stop if one fails. **After it,** read the result back from the provider, never from labels or your own log, do the other `required_read_back` items, then check [the report](references/operation-report.md) (`--report`).
7. **Temporary resources later sessions need:** follow [recovery identity](references/recovery-identity.md); a hold stops the work.

## What the checker enforces

It fails closed: a missing, unknown or malformed field holds the plan.

- **One environment.** Names and provider read-back must agree; every action and binding stays inside the operation's environment. A store writable from two environments is refused unless an owner exception names the resource, environment, reason and an end date.
- **Temporary resources** (any environment whose name has test, testing, preview, restore or drill in it, and anything marked temporary) need a temporary name, data rule, cleanup owner, unexpired end date and a provider read-back on removal; the cleanup owner removes it by then unless the owner OKs a new date.
- **Authority is a list** of resource, action, scope and allow or deny for every action, extra ones included. Unlisted means refused.
- **An action counts with what it sets off.** A merge or push into an auto-deploying branch is a deployment: accept it, pause the trigger first with a read-back, or hold. An evidence freeze holds the deployment unless the approval ends it. An unknown trigger stops the action.
- **Production** is any environment whose name has a production word (production, prod, prd, live) or none of these words: alpha, beta, staging, stage, dev, development, test, testing, qa, uat, sandbox, preview, restore, drill, local. Words split at anything but a letter or digit: `main` and `qa-prd` are production, `qa-prod1` is not, `qa-tests` is not temporary. A plan that touches production anywhere, including a store reached through an owner exception, needs `rollback` with a plan and the operation's environment, and backup evidence at `retrievable` or higher for anything that can touch data (only restart and trigger pause or resume are exempt).
- **A new production revision** ([release UAT](references/release-uat.md)) needs `release_uat`: passed agent and owner UAT on a test app at that exact `revision`, or the owner's typed `uat_waiver`. Production actions are a closed list.
- **Trigger pauses, host resizes, SSH:** [rules](references/live-change-rules.md); multi-step: [stages](references/staged-change.md).
- **Fallback routes** run only after a route failed before doing anything, and only when pre-approved with the same target, privilege, credential and effect. Tell the user it failed.

## Reasons

| Reason | What to do |
|---|---|
| `RESOURCE_IDENTITY_MISMATCH` | Never rename, delete or move a live resource to fit; the owner decides which side is right. |
| `TEMPORARY_RESOURCE_INCOMPLETE` | Add the missing cleanup details. |
| `NOT_AUTHORISED`, `RESOURCE_AUTHORITY_PROJECTION_CONFLICT` | Ask the owner to add an entry or resolve the conflict. |
| `DOWNSTREAM_EFFECT_COUPLING_UNRESOLVED`, `DEFER_MERGE`, `EVIDENCE_FREEZE_ACTIVE` | Find the trigger, get the deployment or pause approved, or hold. |
| `ROLLBACK_EVIDENCE_MISSING`, `BACKUP_EVIDENCE_MISSING` | Write the rollback; prove the backup per [the contract](references/backup-and-recovery.md). |
| `ROUTE_FALLBACK_REFUSED`, `PRIOR_ATTEMPT_AMBIGUOUS` | Stop, recover and read back; ask before another route. |
| `TRANSPORT_ATTEMPTS_MISSING`, `TRANSPORT_FAILURE_HIDDEN` | List every route tried, in order. |
| `RELEASE_UAT_MISSING`, `RELEASE_UAT_STALE`, `TEST_APP_UNGUARDED` | Rerun test-app UAT at this revision; only the owner waives. Never edit the plan to fit. |
| `PLAN_INVALID`, `SECRET_IN_PLAN` | Fix the plan; replace any value with its key name; treat a pasted value as exposed. |

## Do Not Use

Not for work with no live effect. n8n live work goes through `n8n-safety-router` first. Exposure reviews stay in `self-hosted-service-safety`; coding-app keys stay in the user's secret store.

## Safety Boundary

Every live change, deletion, rename, restore, trigger pause or credential action needs the owner's explicit current-turn approval naming the target and operation, on a plan the checker allowed.
