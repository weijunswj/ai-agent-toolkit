# Release UAT

A new revision reaches production only after it ran on a test app and passed agent UAT, then owner UAT, at that exact revision. This holds on every platform and from every coding app: the rule is this page plus the offline checker. It exists so a missed bug is caught on a test app, not by real users after a live deploy.

## The flow

1. **Build once.** Note the source commit SHA and the built artefact (image digest, build number, package version, export hash).
2. **Plan the test app** as its own operation plan in its own environment (staging, test or preview): the target carries `test_app: true`, `access_limit`, `data_rule` and `operation.revision`. Run the checker; ask the owner on ALLOW, as for any live change.
3. **Put that revision on the test app** and read its running revision back from the provider.
4. **Run the automated end-to-end tests** on the test app at that revision.
5. **Agent UAT:** walk every line of the repository's release UAT checklist ([template](../../release-readiness-audit/templates/release-uat-checklist.template.md)) on the test app. Fix and start again from step 1 on any failure.
6. **Owner UAT:** read the test app's address back from the provider and send the owner one message: the address, only the lines that need a human eye, and anything the agent could not run. The owner replies pass or fail.
7. **Plan the live change** with `operation.revision` equal to the tested one and `operation.release_uat` (below), citing the test-app plan's `plan_sha256`. Run the checker; the owner approves that hash.
8. **Go live:** first do every `before the action:` read-back item and stop if one fails. Then go live, read the running revision back from the provider, and do every other `required_read_back` item.
9. **Remove a temporary test app** after the owner's result, and read its absence back from the provider. A test app that later sessions depend on follows [the recovery identity rules](recovery-identity.md).

## What a test app is

A running copy of the app outside production, reachable only by the owner and agents, running the exact revision that will go live, with synthetic or schema-only data by default. Common shapes, as examples only (check the platform's own docs before relying on one):

| Platform kind | Test app | Same revision on live |
|---|---|---|
| Self-hosted platform | A second app in a staging environment, or a preview deployment | The same image digest, or the same source commit rebuilt |
| Hosted platform with previews | A preview or staging deployment | Promote the tested deployment |
| Containers on a server | A second compose project with its own name, host and keys | The same image digest |
| Cloud functions or services | A separate stage, slot or zero-traffic revision | The same artefact or revision id |
| Store apps | The store's test channel | Promote the same build number |
| Packages and plugins | A pre-release channel, installed in a scratch profile | The same published artefact |
| Workflow automation | A staging instance, or an inactive copy | The same workflow export hash |

## Access and data

- **Access:** `access_limit` is `platform_auth` (the platform's sign-in), `ip_allowlist` or `private_network`. Nobody else opens a test app.
- **Data:** `data_rule` is `synthetic` or `schema_only` by default. `live_copy` needs `live_data_approval` (where the owner gave this run's OK), `outbound_off: true` (no mail, messages, payments or webhooks leave it), `temporary: true` with every temporary rule, and an `end_date` no later than the next day.
- **The address** goes to the owner directly, never in a public page or plan field when the app holds live data. No address with a password or token in it goes anywhere in a plan.

## Which actions need it

- **A new revision** is any production action that builds or serves code not already live. It needs release UAT: `deploy`, `promote`, `release`, `publish`, `activate`, `upgrade`, `migrate`, `create` (a new app may start at any commit) and `restore` (an older snapshot may hold code no longer live), with or without `operation.revision`; a merge or push whose automatic deployment is accepted; a `rollback` not marked as the last live revision; and any action that carries `operation.revision`. A `create` or `restore` that truly starts no code goes through the owner's waiver; no plan field exempts it.
- **Traffic moves:** `bind` and `rename` can switch live traffic onto another app, such as a blue/green swap to an app at an untested revision. On production they need release UAT at the revision going live, unless `operation.revision` is the last live one (`last_live: true`): then the checker asks for a read-back before the move that the app receiving the traffic runs that revision, stopping if it does not, and the same read-back after the move. Only a target or resource whose `kind` is exactly `database`, `volume`, `bucket`, `cache` or `queue` serves no traffic and is exempt; any other, missing or look-alike kind counts as serving. A waiver for a traffic move names the revision it covers.
- **No UAT, as the owner chose:** `rollback` to the last live revision (`operation.revision.last_live: true`), `restart`, `pause_trigger` and `resume_trigger`. A `merge` or `push` that deploys nothing, or whose trigger is paused with a read-back, puts nothing live.
- **No UAT, because no new code goes live:** `delete` and `deactivate` take something away, `resize` changes capacity, and `env_change` changes settings, all of code that already runs.
- **Anything else** on production holds as `PLAN_INVALID`: the list is closed so a new verb cannot slip past.
- **Merges that auto-deploy:** by default, pause the trigger for the merge and put live the tested artefact as its own promote plan, so merges never wait for UAT. Accepting the coupled deployment instead needs `release_uat` like any deploy.

## The plan fields

- **`operation.revision`:** `source_sha` (the full commit SHA) and `artefact` (`<kind>:<id>`, such as `image:sha256:<digest>`). The artefact names one exact build: an image (`image`, `container`, `oci`, `docker`) by its sha256 digest, and never a moving name such as `latest`, `main`, `next` or any `refs/heads/` branch, which can point at another build by the time it goes live. Any other artefact that ends in neither a sha256 digest nor a full commit SHA (a version tag, build number or package version) allows with a notice and a read-back, by digest or commit, that live runs the exact build UAT passed. A rollback or traffic move to the last live revision gets the same notice for the last live build, and a traffic move reads that build back before the move too, stopping if it differs. When the platform rebuilds from source instead of promoting one build, set `artefact: null` and `rebuilds_from_source: true`; the source commit is then the binding and the plan carries a notice that live is a rebuild.
- **`operation.release_uat`:** `test_app_plan_sha256`; `test_app` with `id`, `environment`, `provider_environment`, `revision`, `access_limit`, `data_rule` and `temporary`; `agent_uat` with `result: passed`, `revision` and `checklist` (its path); `owner_uat` with `result: passed`, `revision`, `reference` (where the owner said pass) and `recorded_at` (not after the check). The test app id differs from every target and resource id of the live plan. Every revision must equal `operation.revision`, or the plan holds as `RELEASE_UAT_STALE` until UAT runs again.
- **`operation.uat_waiver`:** for an emergency, only the owner skips the test app, by typing it: `granted_by: owner`, `reason`, `reference`, `recorded_at` (not after the check) and `revision`, equal to `operation.revision`, so a waiver never carries over to another commit or build. Only a `create` or `restore` with no `operation.revision` is waived with no revision, and then `recorded_at` is at most one day before the check, so the waiver comes from this emergency, not an older one. The plan shows the waiver as a notice. A rollback to the last live revision needs no waiver.
- **Check time:** the checker reads the clock, or `--now` with a date (`2026-10-25`, read as 00:00 UTC) or a full UTC time (`2026-10-25T18:00:00Z`). A date alone is the start of that day, so an owner UAT or waiver recorded later that day counts as after the check and holds: give the full time to check it the same day.
- The [live deploy example](../templates/live-deploy-plan.example.json) cites the hash of the [test-app example](../templates/test-app-plan.example.json).
- **A rehearsal app** built each release from a names-only map is a test app: [rehearse before redeploy](rehearsal.md).

## What the checker cannot prove

It checks what the plan says. The owner's pass is quoted with its time and place, and the owner still approves the live plan hash, so a false claim needs the owner to approve it. The hold stops an agent that skips the step.

## Other live-change rules

Trigger pauses, host resizes, SSH and backups follow [the live-change rules](live-change-rules.md).
