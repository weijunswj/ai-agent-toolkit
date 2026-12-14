# Rehearse Before Redeploy

Each release creates a rehearsal app from a names-only map, tries the migration, upgrade and rollback on it, then puts the exact tested build live and deletes what the run created. The rehearsal app is the test app of [release UAT](release-uat.md); that page decides when owner UAT is needed and what the live plan must carry. This page covers how the rehearsal is set up and run, and the guards for a run on a copy of live data.

## One-time setup in the repository

- **A rehearsal app definition** shaped like live (the same services, ports and env names). It takes the build id as an input and pulls nothing else at deploy time.
- **A resource map** (for example `deploy/rehearsal/resources.json`, shaped like [the example](../templates/rehearsal-resources.example.json)). Per resource: `id`, `kind`, `name` (or a naming rule such as `app-rehearsal-{run}`, whose `{...}` parts are never empty), `live_name` (`null` when live has none; both bare names, never an address, path or prefixed id), `creator`, `per_run`, `delete_step`, `secret_source` and `env_names`. Plus `app_env_names` (every env name the rehearsal app reads), `settings_env_names` (non-secret names whose values come from the settings file) and `cleanup.buckets`. It never holds a value.
- **`secret_source`** is `generated_per_run`, `credential_store:<NAME>` (a named entry in the operator's local credential store) or `none`. Keep lasting secrets few, such as one capped, low-limit test key for a paid API.
- **A release settings file** ([example](../templates/release-settings.example.json)): live's intended non-secret settings with their values (numbers and flags as JSON numbers and booleans; a number under a secret-shaped name such as `DB_PASSWORD` counts as a secret), and every secret in `secret_names`, by name only. It is a deployment record: the app never reads it.

## The checkers

Both are offline and read-only, print no setting values, and exit 0 on PASS, 2 on FAIL and 1 on a usage error. They print a key name only when it is upper-case snake case with words of at most 12 characters, and any other by its place, so a pasted value with a word longer than 12 characters is never printed. Any value shaped like such a name (upper-case words of at most 12 characters, joined by `_`) placed in a name list can still print, whatever its length: keep values out of name lists.

- `node <this skill>/scripts/rehearsal-map-check.cjs resources.json`. It fails on a value in a secret field, a resource with no delete step, a rehearsal name that can be filled in to any live name (case aside; each `{...}` part may stand for any text, none included, and a live naming rule is read the same way), an app env name nothing in the map supplies, and cleanup naming a bucket that is not a rehearsal bucket in the map. The name compare has a fixed step limit for the whole map; a name it cannot finish counts as live, and the map fails `MAP_INVALID`. On PASS it prints the map hash and `standing_ok_covers`: what the owner's standing OK may cover.
- `node <this skill>/scripts/settings-names-check.cjs settings.json --names app-env-names.json`. The names file is `{ "schema": "toolkit.app-env-names.v1", "names": [...] }`, read from the provider's env key listing without values. Missing or extra names fail; equal sets pass.

| Reason | What to do |
|---|---|
| `SECRET_IN_MAP`, `SECRET_IN_SETTINGS` | Treat the value as exposed: rotate it, then put its source or name in its place. |
| `MAP_INVALID`, `SETTINGS_INVALID` | Fix the field named. Past the compare limit, use shorter naming rules with fewer `{...}` parts, or fewer resources. |
| `DELETE_STEP_MISSING` | Say how the resource is deleted, or emptied and later retired. |
| `REHEARSAL_NAME_IS_LIVE` | Give the rehearsal resource a name of its own. |
| `ENV_NAME_UNCOVERED` | Name where the value comes from: a resource's `env_names` or `settings_env_names`. |
| `CLEANUP_NOT_REHEARSAL` | Cleanup names only buckets the map lists as rehearsal buckets. |
| `NAMES_MISSING`, `NAMES_EXTRA` | Bring the app or the settings file in line. Writing values into an app is an env change with its own approval. |

## Every release

1. **Preflight:** live cannot auto-deploy from a push or preview, the current and previous live builds are recorded, and CI is green on the candidate commit. Run both checkers.
2. **Build once** from the exact commit and record one line: source SHA, archive hash, build id (image digest) and offline checks such as imports, fonts and system binaries.
3. **Create** from the map: the database branch (below), generated secrets and the rehearsal app on a temporary, access-controlled HTTPS host. Check the rehearsal bucket is empty first.
4. **Seed** on the current live build: a fixed synthetic set covering every data state the app must reopen, including one deliberately damaged record.
5. **Migrate** if the candidate has pending migrations: preflight, apply, post-check. Then confirm the current build still works on the new schema.
6. **Upgrade** the rehearsal app to the candidate build and run the full check.
7. **Rollback drill:** switch back to the previous build, reopen the seed, then switch forward again.
8. **Release UAT** on the rehearsal app, as [release UAT](release-uat.md) says.
9. **Promote** the exact tested build after the owner approves the live plan. Migrations go first, in the project's own order. Then run the read-only live check and compare source SHA, build id and served asset hash. On failure, put the previous build back.
10. **Delete** everything the map marks `per_run`, empty the rehearsal bucket, read the absence back from the provider and archive the results to the evidence store.

## Database: schema-only branch plus the migration ledger

- **Default:** a schema-only branch of live, where the provider offers one. It copies the tables, not the rows, so no customer data reaches the rehearsal.
- **The ledger trap:** the migration ledger is rows, so on a schema-only branch it is empty while every app table exists. A migrator that checks its ledger then sees tables with no ledger and refuses. Fix: right after creating the branch, copy only the ledger table's rows (migration id, order, checksum, applied time) from live, then run the migration preflight. The app itself may run without the copy; only the migration rehearsal needs it.
- **Fallback with no read of live:** an empty database migrated to the current release's head. It misses drift between live and its ledger; say so in the results.

## Object storage: a kept rehearsal bucket on live's provider

- **Default:** one rehearsal bucket on the storage provider live already uses, with an access token scoped to that bucket only, created once. Every run empties it; it only ever holds synthetic data. The rehearsal app uses live's provider settings pointed at that bucket, so it rehearses the real provider while a test bug cannot reach live files.
- The token lives in the operator's credential store; the map names its entry only.
- Not live's bucket with a rehearsal prefix (the test app would hold live's key), and not a throwaway storage container (extra third-party images, and no real provider behaviour).

## Check profiles

One check script targets an HTTPS address, takes credentials only from env vars (never arguments or logs), and refuses plain http and any live host except in the read-only profile:

- **seed:** create the fixed synthetic set.
- **verify:** health, sign-in, reopen the seed, the core flow end to end (at most one capped paid-API call, with a switch to skip it on reruns), file downloads validated, served asset hash captured.
- **reopen:** sign-in and reopen the seed only (the rollback drill).
- **live-readonly:** health, sign-in, list loads, asset hash. It creates nothing and sends no write requests.

Each run writes one metadata-only JSON result: pass or fail per step, ids, hashes and timings. No personal data, file contents or addresses with credentials.

## Copied live data

Synthetic and schema-only data miss bugs that only show with real records, reference data and AI output. With the owner's OK, a release test run may also use a copy of named live records. One set of privacy guards covers this and every test app with `data_rule: live_copy` ([release UAT](release-uat.md), "Access and data"):

- **The owner's OK per run:** each run names its records and where the owner approved that run's copy. Making the copy reads live, so it is a live action under [this skill](../SKILL.md): its approval names the live target, the copy and its cleanup (step 2). A standing OK never covers it.
- **A copy only:** the run reads and writes the copy, never live.
- **Outbound off:** no mail, messages, payments or webhooks leave the app that uses the copy (`outbound_off: true`).
- **No other access:** only the owner and agents open it (the test app's `access_limit`).
- **Metadata-only results:** pass or fail per case, opaque ids, hashes and timings. No record contents, personal data or screenshots of them.
- **Removal by the next day:** delete the copy after the run, by the next day at the latest, and read its absence back from the provider.

### The case manifest

A names-only list of the live records the run uses ([example](../templates/live-cases.example.json)). Per case: `id` (the record's opaque id), `reason` (`bug_repro`, `data_shape`, `old_format`, `reference_data`, `large_record`, `ai_output` or `export`) and `approval` (where the owner approved this run: a link or record id, no quote and no email address). Plus `cleanup`: `step` (how the copy is removed) and `read_back` (how its absence is read back). Nothing else: a record's contents never enter the manifest.

`node <this skill>/scripts/live-cases-check.cjs live-cases.json` checks it offline and read-only, prints no value from it, and exits 0 on PASS, 2 on FAIL and 1 on a usage error. An opaque id is text that is a number of up to 64 digits, a UUID, lower-case hex of 8 to 64 characters, an upper-case ULID, or a prefix of 1 to 8 lower-case letters, then `_` or `-`, then a token of 8 to 40 letters and digits with a digit in it (such as `doc_7k2m9q4x`). A token that is just a word of 2 or more letters and a number, either way round, fails: a name next to a number, such as `jane-smith1985`, and a letter-code id, such as `inv-INV2024001` or `sku_ABCD1234`. Some random short tokens fail too. The shape cannot catch every name: one in the prefix or split by a number, such as `smith_19850101` or `user_Jane1985Doe`, still passes. It cannot prove an id holds no personal data: use the app's internal ids, never ones made from a person's details. A secret's place is named only as a case number, `cases`, `schema`, `cleanup` or "a top-level field".

| Reason | What to do |
|---|---|
| `SECRET_IN_CASES` | Treat the value as exposed: rotate it, and keep only ids and references. |
| `CASES_INVALID` | Fix the field named. |
| `FIELD_NOT_OPAQUE` | Keep only `id`, `reason` and `approval` per case, and use the record's opaque id. |
| `CASE_UNAPPROVED` | Ask the owner for this run's OK and cite where they gave it. |
| `CLEANUP_MISSING` | Say how the copy is removed and how its absence is read back. |

### Two passes

- **Pass A, before promote:** on the copy, run every case on the live build first (the baseline), then on the candidate. A case that passes on the live build and fails on the candidate is a regression: fix it before release, or the PR names it as intended.
- **Pass B, after promote:** the live-readonly profile on live. It creates nothing and sends no write requests.

## Approvals

- A standing owner OK, limited to what `standing_ok_covers` lists, covers creating and deleting the per-run resources and emptying the kept rehearsal bucket each run, plus the ledger-row copy into the rehearsal branch. It never covers a live resource.
- The live deploy, env changes, live migrations, new keys and build pruning each keep their own approval. Keep the current, previous and candidate builds; pruning is its own approved action.
