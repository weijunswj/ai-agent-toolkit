# CI Check-Up

Use this to find out whether a repository's CI has fallen behind its code: new packages, languages, test folders or slower suites that CI does not cover yet. Setup through the main procedure is one-off; this check keeps it current.

## When To Run It

- At every release plan in a repository with Toolkit's GitHub governance on.
- While planning a change that touches CI, or adds a package, a language or a test folder. Use `--base <ref>` so the report covers only what the change touches.
- In final readiness audits.
- Whenever someone asks "is CI still up to date?" or asks for a CI check-up.

## Run

```text
node <toolkit>/skills/secure-ci-cd/scripts/ci-checkup.cjs --repo <path> [--base <ref>] [--runs <n>] [--no-github] [--json]
```

Run it from the Toolkit copy; do not copy it into the repository, so it never goes stale there. It is read-only: it reads files, lists them with git, and with a working `gh` login reads the job times and job counts of the last few green runs of each workflow on the default branch (`--runs`, default 5) and the default branch's required checks; a workflow whose runs it could not list is named in one CHECK line. It writes nothing, runs no repository code and needs no install. It starts `git` and `gh` only by full path from PATH folders outside the repository, from a working folder outside it, so a program planted in the repository never runs; it skips links that lead out of the repository; and `--base` never rewrites the git index and refuses a ref that starts with `-`. Without a `gh` login the job-time rows say "not checked (no GitHub access)" instead of guessing, where `origin` has no github.com address it can read (no `origin`, another host or an SSH alias) they say that, and required checks it cannot read (classic branch protection needs admin) count as unknown, not as none.

## What It Compares

| Area | It flags |
|---|---|
| Parts | A package `test`, `lint`, `build` or `typecheck` script no CI step runs; a Go, Rust, Maven, Gradle or Python project no step builds or tests; a Dockerfile no step builds (not under examples, fixtures or `.devcontainer`) |
| Tests | A test file (`*.test.*`, `*.spec.*`, `test_*` and `*_test` Python, JavaScript or TypeScript files, `*_test.go`) or test folder no step reaches, directly, through a folder a reached script names, or through a test runner a CI command starts above it (only its targets, such as `discover -s tests`, when it names any) |
| Scripts | A script no test names, imports (including a bare Python import of a script folder) or runs through `python -m` or a package script name, after following `require`/`import`; a script CI or a package script starts (not one it only compiles, lints, syntax-checks or names in a comment), a test named after the script on whole name parts, and a thin `__main__.py` count as covered (always a CHECK) |
| Speed | No declared time budget; a budget no CI step checks; more than a tenth of the test files with no measured time; a job over budget; `speed.shards`, a test job with no matrix (for a job in a reusable workflow, its caller job) whose measured time is at or over the unsharded limit (a GAP with a suggested shard count, at most 8, and the tracked test files, counted with `git ls-files` so untracked and ignored folders never count); `speed.shards-lopsided`, legs of one matrix split (legs that differ only in a split axis: a key such as `shard`, `group`, `chunk`, `part` or `index`, or whole-number values; never runner images or versions) whose median times are at least 1.5 times and 2 minutes apart (a GAP); the repository's own CI then gets its shards arranged or rebalanced (fast-tests-and-sharding playbook, section Arrange Shards In This Repository's CI); `edited` in the pull request types of a workflow with two or more jobs not gated on `github.event.action` or on an output of a route job they need (with route-gated jobs: an ungated matrix job, more ungated jobs than gated ones besides the route and the `!cancelled()` or `always()` aggregates, or an ungated job that needs a skipped job and has no `!cancelled()` or `always()`); a pull request workflow with no concurrency group; a pull request group keyed on the commit SHA (stale runs are never cancelled); plain `cancel-in-progress: true` with `edited` (an edit cancels the run on the same commit), and, in a workflow that runs on both pull requests and pushes, a group with no `github.run_id` or `github.sha` (pushes share one group, so a burst of merges loses a waiting run, whatever the cancel setting); a measured run that started more than half of `concurrent_jobs` (always a CHECK; see `ci-speed.md`) |
| Hygiene | An action not pinned to a full commit SHA; no `permissions:`; `continue-on-error`, `|| true`, `set +e`, `exit 0` in PowerShell or cmd (CHECK when inside a block or after failure handling), or a custom shell template such as `bash {0}` without `-e` (plain `shell: bash` runs with `-e`); CHECK for an unresolved runner only when the step has `exit 0` and no shell is set; path filters on a pull request trigger when a job in that workflow is a required check, or when the required checks cannot be read or may belong to a job with an expression name or a reusable workflow (a required check that never runs stays "Pending"); no Dependabot `github-actions` entry |
| Settings | An `ignore` entry with a key the check-up does not know |
| Status document | No CI status document (the setting, else the default path, else the one Markdown file named like a CI/CD status document that is not a template); a workflow it does not list; a workflow it lists that is gone |

Each line is `GAP` (clear and fixable), `CHECK` (needs judgement) or `OK`, with the file and a plain fix hint. The exit code is 0 for any report; it never fails a build by itself. Exit 2 means it could not run (bad arguments or a refused settings file).

## Settings

An optional `.github/ci-checkup.json` in the repository:

```json
{
  "schema": "ci-checkup/v1",
  "status_doc": "docs/ci-cd/CURRENT_CICD_STATUS.md",
  "budgets": { "job_seconds": 600, "unsharded_test_job_seconds": 600 },
  "concurrent_jobs": 40,
  "concurrent_jobs_until": "2026-12-31",
  "ignore": [
    { "check": "scripts.untested", "path": "tools/", "reason": "one-off maintenance helpers, run by hand" }
  ]
}
```

- `status_doc` names the status document when it is not at the default path.
- `budgets` are seconds. Without `job_seconds` the report notes that no budget is declared. The 600-second (10-minute) unsharded test job value is a starting point, not a measurement: it is both the limit for `speed.shards` and the time each suggested shard aims for; set the repository's own once job times are measured.
- `concurrent_jobs` is the account's cap on jobs running at once on GitHub-hosted runners (Free 20, the default; Pro 40; Team 60). With a `gh` login, a recent green run that started more than half of it is raised. `concurrent_jobs_until` is optional: the last day (`YYYY-MM-DD`, UTC) that cap holds, for a plan that ends. After it the default of 20 counts and a `NOTE` says so.
- Every `ignore` needs a known `check` and a reason of at least 12 characters; its `path` is the finding's path without the line number, one ending in `/` covers a folder, and `/` alone a finding with no file. `says` ties an entry to one finding: words of its message as the report prints it, such as a step name or a job count with the cap it was held against, so another finding of that check in the same file still shows, and so does this one once it changes. A `speed.shards` ignore covers every job of that workflow file unless it names one `job` (as the report prints it, such as `CI / Test`); `up_to_seconds` is the longest measured time its reason holds for, so a slower job shows again. An `ignore` with any other key, such as a misspelt one, is not used: what it hid shows again, a `settings.ignore` GAP names the key, and every other check still runs. An ignore that matches nothing is reported so it can be removed, unless the numbers of its finding were not read (no GitHub, a failed read, no finished run yet). Add one only when the owner agrees the item is not a gap.

## Judge, Then Fix

1. Read each `GAP` and `CHECK`. Drop false alarms; the script lists candidates and the agent decides. Each dropped item gets one line with its reason in the CI status document (step 4), so no drop goes unrecorded.
2. List the real gaps in the release plan or the current PR.
3. Fix clear gaps in a normal PR in that repository. This skill's approval gates still apply: commit, push the branch and open the PR without asking; ask before merge or deploy where the repository has no standing approval (where a merge guard is known to run, its question is that ask). Workflow edits get the review their risk tier needs.
4. Update the CI status document in the same PR, including its "Last CI check-up" line, so it stays the true record.

## Not Covered

Deeper workflow linting and security scanning (expression and shell checks, template injection, risky triggers) is the job of dedicated tools such as actionlint and zizmor. The check-up only suggests adding them as CI jobs through the main procedure and its approval gates; it installs nothing.
