# Safe Updates

The scheduled source-watch notifier is a PR-based human-review notification. It reads SOURCE-LOCK metadata, `repo/source-watch/advisory-targets.json`, and the human-maintained `repo/source-watch/review-state.json`, checks the latest upstream GitHub commit for active third-party sources and actionable advisory targets, and opens or updates one stable review PR only when source drift or an advisory action needs review.

The notification PR is not a source update PR. It does not copy upstream files, update SOURCE-LOCK.json, update advisory baselines, execute upstream code, auto-merge, push to main, or mutate live systems.

This policy does not block intentional, scoped generator/helper writes. It blocks unsafe writes and silent upstream application.

## Update Flow

Current scheduled notification flow:

1. Read `repo/source-watch/provenance/**/SOURCE-LOCK.json`.
2. Separate active update candidates from retired provenance sources.
3. Use active third-party source locks to identify upstream repo, source ref, locked commit, update policy, attribution requirement, allowlisted files, and exact blob pins.
4. Read identity-bound reviewed-through cursors from `repo/source-watch/review-state.json`; these are human-advanced only and are never written by the scheduled workflow.
5. Query the GitHub API for the latest commit at the locked source ref. A lock with `watch_path` (one upstream folder or file) is compared on that path only: the newest commit on the source ref that touched it against the newest one that touched it at the reviewed-through cursor or locked commit, so commits elsewhere in the upstream repository raise no notice. Each path in the lock's `watch_also` list (the upstream's root licence and notice files) is compared the same way, so a licence change outside `watch_path` still raises a notice that names the changed file. When more than one watched path changed, the notice's latest observed commit is the newest of their commits, the one that already holds the others (or the branch tip when changes landed on separate merged branches), so a reviewed-through cursor set to it clears every changed path. The run reads the branch tip once, before any path, and reads every watched path at that commit, so a push during the run is never named without its changes listed.
6. Read `repo/source-watch/advisory-targets.json` for separate advisory targets that are not yet normal SOURCE-LOCK-tracked source dependencies.
7. Report advisory targets only when they are actionable: a reviewed-through cursor or compatibility baseline differs, a baseline is missing, or the target is explicitly marked `pending_action`.
8. If no active third-party source changed and no advisory target is actionable, write a short summary and do not open a PR. If the one notification PR the workflow opened is still open, close it unmerged with a short comment. The branch is kept, and a PR that anyone else opened is left alone.
9. If review is needed, write `repo/source-watch/reviews/active-third-party-updates.md` on the stable `source-watch/review-active-third-party-updates` branch and open or update `[source-watch] Review active source-watch updates`. The branch only grows: a changed report becomes one new report-only commit on top of the branch, pushed without force, because the repository blocks force-pushes. A branch in any other shape is refused and nothing is pushed; close its PR and remove the branch with the owner's OK so the next run starts it fresh.
10. The PR body and report must say that no source files, SOURCE-LOCK pins, advisory baselines, advisory tracking documents, review cursors, or upstream code were changed or executed, and that no auto-merge is allowed.

Advisory target lifecycle:

- If the daily PR recommends action, update `repo/source-watch/advisory-targets.json` in a separate human-reviewed PR with the recommendation, action taken, remaining work, and removal condition.
- If the work is fully implemented and future upstream tracking belongs in normal source-watch, move the relevant upstream dependency into SOURCE-LOCK tracking and remove the advisory target.
- If the advisory is no longer useful or no action is needed, remove it from the advisory document.

Separate future source update flow, if a human approves one after reviewing the notification PR:

1. Detect source changes deterministically.
2. Compare in quarantine.
3. Classify each changed file as `safe`, `manual`, or `blocked`.
4. Generate a review summary.
5. Prepare a human-reviewed change proposal only after allowlisted files changed and validation passes.
6. Request human review before merge.

Retired internal provenance sources use `source_update_policy: "none"` and are not watched:

- `weijunswj/codex-n8n-local-setup`
- `weijunswj/ai-cicd-installer`
- `weijunswj/n8n-workflow-templates`

Their migrated canonical skill/contract files are local material. SOURCE-LOCK hashes remain local provenance and exact-byte drift checks. See [Retired Source Provenance](RETIRED-SOURCE-PROVENANCE.md).

## Classifications

| Class | Meaning |
| --- | --- |
| `safe` | Markdown docs, rubrics, instruction text, or clearly generic examples. |
| `manual` | Templates with commands, config snippets, scripts as templates, or CI workflow changes. |
| `blocked` | Runtime scripts from upstream, dependency manifests, installers, network/download logic, credentials, `.env`, private keys, credential exports, bindings, product workflow JSON, or unapproved `allowed-tools`. |

Allowed scoped writes:

- Local agent-rule generation may write generated source-side templates, root repo-local instruction shims, and published repo-local agent-rule template outputs.
- No privileged generated-output writeback is part of the canonical topology. Review direct skill, contract, provenance, and root-instruction changes in the PR.
- The re-bump workflow may push a version re-bump (version fields, generated stamps and the new changelog entry) to the owner's own open pull request branches after `main` moves. It writes nothing to `main`, and each re-bumped head still needs its own CI.

## Third-Party Updates

Current source-watch output is a review notification only. Advisory target entries are reminders and review prompts, not approval to implement or vendor upstream material. For any separately approved source update work, third-party source updates require stricter review:

- Strict allowlist.
- Exact `source_blob_sha` pins for exact and adapted copied files.
- Manual attribution check.
- Manual script review.
- Local-only static checks for no network, shell execution, subprocess use, package installs, or browser launches.
- Full repo validation.
- Labels such as `source-update` and `third-party-review`.
- Review from `weijunswj` before merge.

To refresh an active source lock after a reviewed notice, clone the upstream repository and run `node repo/scripts/refresh-source-lock.cjs --lock <SOURCE-LOCK.json> --clone <clone> --commit <full SHA>`. It reads the clone with git only and prints the plan; `--write` copies exact files byte for byte, moves their pins and the lock's commit, drops exclusions for files upstream removed, and lists new upstream files beside tracked ones as excluded, so adopting one stays a separate choice. It refuses `--write` while an exact or adapted file has gone upstream, and while an adapted file changed upstream until the adaptation is ported by hand and `--adapted-reviewed` confirms it. Then run `npm run audit:source-locks` and the skill's own tests.

Active third-party source locks must use `source_lifecycle: "active"`, `source_role: "third_party_attribution_source"`, `source_update_policy: "manual_review_required"`, `public_attribution_required: true`, a full 40-character `source_commit` SHA, and a `source_repo` that source watch reads as one plain GitHub `owner/name` (so a name it cannot read, or reads as `name.git`, or one with a space, an invisible or look-alike character inside the name, is refused). An active lock may add `watch_path`: a canonical repo-relative POSIX path (letters, digits and `. _ @ + -` in each segment, no `..`) that covers every tracked `source_path`. A lock with `watch_path` may also add `watch_also`: a list of 1 to 4 upstream paths by the same rules, each named once, none inside or containing `watch_path` or another entry, meant for the root `LICENSE` and `NOTICE` files. `npm run audit:source-locks` refuses any other value of either key, and the notifier stops before its first request on one. A `source_path` under `skills/` is refused, so no lock passes off Toolkit's own published skills as upstream, except for a retired same-repo migration, an exact upstream copy under `repo/contracts/third-party/` from a plain repository name source watch reads, other than Toolkit's own, or an `adapted` or `excluded` entry of an active third-party lock whose `source_repo` is a plain `owner/name` other than Toolkit's own (an upstream that keeps its skill in its own `skills/` folder). Retired internal source locks are historical provenance only and are not scheduled-watch targets. These name checks read `source_repo` the way source watch does, so a github.com URL, an ssh address, a `.git` suffix (with or without slashes after it), surrounding spaces or another letter case still names the same repository.

For `nextlevelbuilder/ui-ux-pro-max-skill`, the allowlist is:

- `src/ui-ux-pro-max/scripts/core.py`
- `src/ui-ux-pro-max/scripts/design_system.py`
- `src/ui-ux-pro-max/data/**/*.csv`
- `LICENSE`

For `google-labs-code/design.md`, the allowlist is:

- `docs/spec.md`
- `README.md`
- `LICENSE`
- `package.json`
- `packages/cli/package.json`
- `bun.lock`

The Google Labs DESIGN.md source remains documentation/reference-only in this toolkit. Future reviews must not vendor or execute the upstream CLI, package tooling, examples, workflows, lockfiles, generated assets, remote validators, package install paths, or `npx @google/design.md` commands without a separate approved source update.

For `tohin003/Truthstone`, source watch follows `plugins/truthstone-practices` and the root `LICENSE` only, and the allowlist is:

- `plugins/truthstone-practices/skills/evidence-before-done/SKILL.md`
- `plugins/truthstone-practices/skills/diff-review/SKILL.md`
- `plugins/truthstone-practices/skills/ground-claims/SKILL.md`
- `plugins/truthstone-practices/skills/safe-shell/SKILL.md`
- `plugins/truthstone-practices/LICENSE`
- `LICENSE`

The Truthstone source stays re-authored playbook text only. Future reviews must not adopt its remote checks MCP calls, its sibling hook or script plugins, or safe-shell's ask-before-every-irreversible-step rule without a separate approved source update.

For `Traction-AI-Labs/skills`, source watch follows `plugins/humanize-writing` and the root `LICENSE` and `NOTICE.md` only, and the allowlist is:

- `plugins/humanize-writing/skills/humanize-writing/SKILL.md`
- `plugins/humanize-writing/skills/humanize-writing/references/patterns.md`
- `plugins/humanize-writing/LICENSE`
- `plugins/humanize-writing/skills/humanize-writing/LICENSE`
- `LICENSE`
- `NOTICE.md`

The Humanize Writing source stays re-authored playbook text only. Future reviews must not adopt its genre table, AI-detector or writing-sample guidance, word list or worked examples, or the Go Deeper plugin in the same repository, without a separate approved source update.

For `youdede/toolkit`, source watch follows `plugins/infrastructure-change-readiness` and the root `LICENSE` and `NOTICE` only, and the allowlist is:

- `plugins/infrastructure-change-readiness/skills/plan-infrastructure-change/SKILL.md`
- `plugins/infrastructure-change-readiness/agents/infrastructure-change-reviewer.md`
- `plugins/infrastructure-change-readiness/agents/disaster-recovery-readiness-auditor.md`
- `plugins/infrastructure-change-readiness/LICENSE`
- `plugins/infrastructure-change-readiness/NOTICE`
- `LICENSE`
- `NOTICE`

The Infrastructure change readiness source stays re-authored preflight reference text only. Future reviews must not adopt its two subagents, its finding record (severity scale, confidence labels, falsifier), its reply-path and output-contract boilerplate, or anything outside the plugin folder (hooks, packs, scripts), without a separate approved source update.

For `thinhledev/smooth-ux`, source watch follows `skills/smooth-ux` and the root `LICENSE` only, and the allowlist is:

- `skills/smooth-ux/SKILL.md`
- `LICENSE`

The Smooth UX source stays re-authored frontend reference text only. Future reviews must not adopt its code templates (`references/primitives.md`), its audit recipe and question step, its parallel-subagent split, or its README install text and referral link, without a separate approved source update.

## AI Review

Optional AI review is advisory only. It can help summarize a diff, but it cannot approve or apply changes.

GitHub Actions and Codex must not use source-watch as a source write mechanism. Scheduled source-watch may write only the review notification report and PR metadata. Optional AI review can check upstream notes, explain risk, produce a Codex review prompt, and recommend approve/reject/manual review. It must not apply changes or update advisory targets from the notification workflow.

GitHub notifications depend on the user's notification settings, so the controller does not rely on them: on each periodic run it picks up any open source-watch notification PR and starts each manual advisory review that is due (`last_reviewed_at` plus `review_cadence_days`). Any separately approved future updater work should request the right reviewer through normal GitHub review settings.

## Hard Rules

- No merge automation.
- No silent auto-updates.
- No direct-to-main source updates.
- No token printing.
- No upstream code execution.
- No upstream package installation, code checkout, source copying, or source execution.
- No product repo destructive actions.
- No live n8n import/export in CI.
