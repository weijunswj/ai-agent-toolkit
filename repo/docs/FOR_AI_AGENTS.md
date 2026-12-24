# For AI Agents

This repo is organized for AI-agent reuse. Prefer the direct canonical `skills/**` and `repo/**` surfaces over assumptions.

## Taxonomy

| Term | Meaning |
| --- | --- |
| Skill | Portable instruction folder under `skills/`. |
| Guide | Setup or workflow documentation under a skill `references/` folder or `repo/docs/`. |
| Template | Copy-safe source material inside the relevant skill folder or a reviewed contract under `repo/contracts/`. |
| MCP | Repo-wide MCP is intentionally not shipped or maintained as a generated surface for now. n8n work uses the [official n8n Skills](https://github.com/n8n-io/skills) and the n8n API; `skills/n8n-environment-setup/` holds the setup guidance. |
| Toolkit package version | `repo/contracts/toolkit-local-bridge/version.json`; it versions the native Toolkit plugin and bridge package, not upstream source. |
| Source lock | `repo/source-watch/provenance/**/SOURCE-LOCK.json`; it records active third-party provenance, source pins, blob pins, attribution, and source-watch policy. |

The Toolkit package version uses `semver`. Do not use Git tags, package tags, GitHub release tags, upstream versions, or per-file versions as substitutes for the package version.

## Documentation Links

Human-facing navigational paths and URLs must be clickable Markdown links. Do not leave important links only inside code fences or inline code. Code blocks are for commands, payloads, literal examples, and copy/paste prompts.

## Documentation Hygiene

Persistent status, report, implementation plan, handoff, operations, setup, CI/CD, deployment, safety, and troubleshooting notes belong under an existing `docs/` path or another repo-documented folder. Do not create root-level files such as `STATUS.md`, `REPORT.md`, or `PLAN.md` unless the repo explicitly requires that path.

Before adding a new persistent document, check for an existing relevant doc and update it instead of creating a duplicate. Before changing a documented workflow, setup, policy, implementation plan, status note, or operations area, read the relevant docs and treat them as active context. When implementation changes, keep the related docs and plans current in the same change.

## Project Categories

- `cicd/`: CI/CD and GitHub Actions safety material.
- `design/`: UI/UX and frontend design material.
- `development/`: general development workflow helpers.
- `n8n/`: n8n environment setup and the n8n safety rules.
- `repo-methodology/`: source-preserving skill surfaces, audit strategy, and anti-drift methodology.

## Task Routing

Use installed skills only when they clearly match the task and improve correctness.

| Skill | Use when the task involves |
| --- | --- |
| `repository-agent-rules` | A repository's Toolkit files (the CI checks a governed repository carries), and Toolkit instruction copies an older setup left. |
| `toolkit-playbooks` | Picking the Toolkit playbook that applies before planning or editing: safety gates, git completion and closing comments, decision traces, privacy-safe checks, generated files, docs governance, local docs, fast tests and sharding, Windows command hygiene, n8n workflows, release readiness, invariant models, OOP design or model safety flags. Read only the matching playbooks; the skill grants no authority. |
| `controller-bootstrap` | Explicitly take over or recover an assigned Toolkit controller through the shared takeover playbook, using trusted CURRENT and exact Controller/registry source evidence; ordinary coding, setup, and GitHub programme reconciliation remain separate. |
| `toolkit-setup` | AI Agent Toolkit plugin setup or refresh, Toolkit Local Bridge setup or troubleshooting, repo-backed Toolkit auto-update, Antigravity portable skills copying, bridge audit, disable, stale bridge state, native Codex or Claude Code plugin update behavior, or bridge setup safety. |
| `toolkit-env` | Seeing, adding, changing, rotating, removing, or connecting the user's own local API keys and tokens for Claude Code or Codex, including `toolkit env` commands and MCP entries that read those keys. Server-side secrets and Toolkit installation are excluded. |
| `n8n-safety-router` | Any n8n task, including [official n8n Skills](https://github.com/n8n-io/skills), their entry-point meta-skill currently named `using-n8n-skills`, workflow JSON, official n8n MCP, `n8n_live`, workflow creation or updates, helper scripts, import/export, validation, credentials, webhook IDs, activation, execution, repo/live sync, or n8n safety. |
| `n8n-environment-setup` | Safe n8n environment setup with the localhost/ngrok dev stack, the separate production Cloudflare Tunnel self-hosting stack for local/CGNAT machines, hosted n8n Hostinger Coolify VPS notes, stack templates, [official n8n Skills](https://github.com/n8n-io/skills) setup, or platform-specific n8n agent-rule setup. |
| `secure-ci-cd` | Secure CI/CD installer planning, GitHub Actions setup, CI security gates, approval-gated writes, or safe status tracking. |
| `skill-product-review` | Reviewing third-party agent skills, `SKILL.md` folders, skill packs, or GitHub skill repositories for provenance, license, safety, toolkit conversion fit, and usefulness/token-bloat risk before import. |
| `local-ai-safety` | Reviewing local AI runtime, model download, GPU/runtime, local AI web UI, or local AI endpoint exposure risk before setup. |
| `managed-app-foundation-review` | Revisiting implementation plans to compare low-cost, free, managed, or owner-hosted foundations before custom-building auth, backend APIs, user accounts, databases, workflow automation, CRM/contact pipelines, forms, email, storage, analytics, ops, traffic/security monitoring, or account-security foundations. |
| `github-program-reconciler` | Any session may dry-run reconcile and report at significant events where `.github/toolkit-programme.json` exists; only the appointed controller writes programme state (it holds the parent document); an executor it assigns writes only its own checkpoint journal, and helpers dry-run and report. The reconciler, its state documents, managed blocks and sub-issue links require the binding; every `programme.cjs` command refuses without it. Toolkit-governed rules and their issue records apply where the binding, merged on the default branch, turns governance on (ENABLED); the rules come from the installed Toolkit, never from a block in `AGENTS.md`. Repositories where it is not ENABLED get no governed issue writes, only coding-governance gates, subagents and portable skills; global rules still apply, including PRs after requested edits and task issues when the user asks to add one. A governed repository holds only its programme file, its CI checks and its dependency-update files; the global rules, the governed rules and the playbooks (the `toolkit-playbooks` skill) come from the installed Toolkit. The separate decision-trace audit is read-only; never closes, deletes or merges. |
| `release-readiness-audit` | Guarded final audit, completion audit, production-readiness audit, release-candidate audit, launch-readiness audit, QA pass, "make sure everything works", "is this production ready", `/goal` readiness remediation, audit against original docs, security-readiness check, or final readiness check. Performs preflight only before explicit confirmation. |
| `agent-cost-control` | Setting up or reviewing any scheduled task, routine, automation, helper, spawned thread or workflow model call: the cheapest model tier and effort that can do it (medium floor), raises with a written reason, and thread rotation with handoff files. Gates keep their pinned routes. |
| `codex-ssh-hostinger-coolify-setup-maintainer` | Codex SSH Hostinger VPS plus Coolify deployment setup, SSH preflight, daily security checks, intrusion-signal review, required Telegram/email daily alerts, evidence-based maintenance, and incident response with owner approval gates. Use when the user asks Codex to help set up Hostinger for deployment, configure daily maintenance alerts, or review Hostinger/Coolify security signals. |
| `external-operation-preflight` | Before any live change on an outside system: bind exact targets to one environment, run the offline checker for resource identity, authority and downstream effects (a merge that auto-deploys is a deployment), and apply the backup and restore evidence contract. |
| `host-observability` | Setting up, checking or repairing monitoring on one Linux server or VPS: an hourly read-only host pulse with capacity states, an off-host heartbeat, and owner-chosen alert channels (no default). Explicit-only; installing its timer needs the owner's approval for that host. |
| `self-hosted-service-safety` | Reviewing non-n8n self-hosted service setup, Docker/VPS, public ports, tunnels, credentials, backups, public admin/backup paths, honeypot/canary paths, traffic logs, SSH access, firewall exposure, or first-run hardening. |
| `windows-local-dev-services` | Starting, relaunching, verifying, or debugging local Windows dev servers. |
| `frontend-art-direction` | Frontend design systems, landing pages, dashboards, forms, accessibility, responsive polish, privacy-safe UX, and implementation review. |

## Skill Routing Maintenance

- When adding, removing, renaming, or materially changing a skill under `skills/**`, update `repo/contracts/agent-rules/toolkit-skill-routing.md`.
- When changing skill names, `SKILL.md` frontmatter, or descriptions, update README skill tables when applicable, the routing source, and portable rule templates.
- When a new skill should not be auto-routed, document why it is intentionally omitted from routing.
- Do not let the routing table become stale relative to current `skills/*/SKILL.md`.
- `host-observability` is explicit-only as well: it installs a timer on owner servers, so it runs only when asked by name.
- `knowledge-index-updater` is intentionally omitted because that repository-side Notion index skill was retired.
- Behavioural routing admission permits implicit discovery for 16 products. `codex-ssh-hostinger-coolify-setup-maintainer`, `controller-bootstrap` and `release-readiness-audit` remain explicit-only. Implicit discovery never grants repository, live-system, provider, GitHub, deployment, or broad-audit mutation authority. Native plugin `interface.defaultPrompt` should stay at three or fewer strong starter prompts.

## Skill Creation Center

This repo is the canonical skill creation and conversion center.

Before adding a new skill, adapter, template, or contract, inspect the existing `skills/**` surfaces, README skill tables, Skill Safety Matrix, and toolkit skill-routing source. Prefer extending an existing skill when the use case fits its trigger, safety boundary, local assets, and validation path without making that skill bloated or ambiguous.

Create a new Toolkit skill directly under `skills/<skill-name>/` after Skill Creation Center review, or create its coupled contracts, runtime, tests, and docs directly under canonical `repo/**` paths, only when the work has a distinct trigger, domain, safety boundary, source/provenance requirement, local assets, or validation path. Do not add an intermediate ownership, publication, or generic synchronization layer.

Use [Skill Safety Matrix](SKILL-SAFETY-MATRIX.md) as the maintained catalog of current skill triggers, risk classes, companion skills, provenance, and approval boundaries before creating, extending, or importing skills.

Validation treats each concrete `skills/<skill-name>/SKILL.md` entrypoint as the Skill Creation Center review boundary. Every current canonical product must have complete keyed `skill_creation_review` evidence in `repo/docs/skill-creation-center-baseline.json`, and those keys must exactly match the current canonical products. Historical identities belong only to the non-authoritative migration ledger or Git history. Native creator output is subject to the same complete evidence gate and receives no exemption.

For any third-party skill, `SKILL.md` folder, skill pack, GitHub skill repo, or adapted external agent material, use `skill-product-review` first. Do not copy, import, install, execute, or adapt third-party material until its `allow` or `constrain` verdict permits the named scope. Approved Toolkit adaptations are authored directly at canonical `skills/**` and `repo/**` paths with licence, attribution, provenance, source-lock, and validation requirements preserved.

Prioritize repo safety, device safety, provenance, attribution, validation, and practical usefulness over adding more surface area.

## Install Safety

For install or template writes, pause before mutating the target repo. Preview the target writes, explain the source files, name the exact target paths, preserve product repo ownership, and ask for explicit current-turn approval.

Routine `setup toolkit` and refresh operations are handled by the root agent alone. Do not spawn subagents to inspect instructions, docs, repository or host state, setup choices, or validation output.

Toolkit Local Bridge setup is infrastructure with one compact `toolkit-setup` discoverability skill, not a command-per-bridge skill family. Use [Toolkit Local Bridge](TOOLKIT-LOCAL-BRIDGE.md), the managed-checkout setup command below, and `node repo/scripts/toolkit-local-bridge.cjs` for audit, managed-main repo-backed Toolkit auto-update, the Antigravity portable skills copy, and disable operations. Keep bridge setup dry-run by default except for the explicit setup orchestrator, never autosetup detected targets, never install npm or pip packages, never mutate arbitrary project repos by default, and never rely on hooks as the only place where critical policy exists.

For `setup toolkit`, `refresh toolkit`, or plain `refresh` when the current task is clearly about Toolkit setup/update state, run the host-aware orchestrator from the managed checkout when that checkout exists. Run the managed script by its resolved full path: `node "<home folder>/.ai-agent-toolkit/source/ai-agent-toolkit/repo/scripts/setup-toolkit.cjs" --execute --profile auto-main`; Add `--host claude-code` only when you are Claude Code; Codex never adds `--host`. `refresh toolkit`, `toolkit refresh` and plain `refresh` add `--refresh`: setup updates Toolkit and, while the questions match the last bank answered on this computer, keeps every current answer (each row's `A. Keep current`) with no bank, refreshing an installed, turned-on plugin that the update left behind. Any new or different question, no saved answers yet, or a missing or turned-off plugin shows the full bank as for `setup toolkit`, naming each new or different row. The saved record (`~/.ai-agent-toolkit/user-state/setup-question-shapes.json`, one per app) holds each row's question shape and the recommendation it showed, never a setting value, path or key. A refresh never approves a Codex configuration proposal or a native trust step, and refuses choice flags and `--yes-recommended`. Setup stops with exit code `2`, before any question and with nothing changed, when `--host` names a different app from the one that started it, and prints the command to run instead. Never show questions from `SETUP-QUESTIONS.generated.md`; show only the bank setup prints. Write `<home folder>` as the resolved home folder path in forward slashes inside the double quotes (a space in it is fine), never put `$env:` or `%...%` in the command, never `cd` first, and leave the working folder as the chat's own folder, which setup uses to fast-forward the user's own Toolkit clone and to measure the project's instructions. The line starts the same way whether the host launches it through PowerShell or `cmd.exe`. Use `node repo/scripts/setup-toolkit.cjs --execute --profile auto-main` from the active repo only as bootstrap/fallback when the managed checkout script is missing, and hand off to the managed checkout script after the managed checkout exists. Exit code `23` is an intentional pause only after the managed child emits exactly one complete stdout bank and receives the delegating parent's visibility acknowledgement. Before that acknowledgement, missing, partial, duplicate, misordered, wrong-stream, timed-out, signalled, failed, recursive, or invalid-identity protocol results fail closed without retry, fallback, approval, or writes. From that acknowledgement on, setup may write: a run that fails, is stopped or pauses again may already have made changes, so pass on the step and reason it prints and never say that nothing was changed. Ask for answers only when it says it needs or did not accept one. Stop, present the question bank choices in chat when needed, and do not rerun with `--yes-recommended` unless the user explicitly requested recommended/default choices in the current turn. If the managed script exists but hits a real safety blocker, report that blocker instead of falling back to the active repo command. Script invariant: **Toolkit will use a dedicated clean `main` checkout as the single update source. Active coding sessions may remain on PR branches, but plugin updates will not depend on those branches.** The default managed checkout is `%USERPROFILE%\.ai-agent-toolkit\source\ai-agent-toolkit`. When setup runs from the managed checkout that Toolkit records as its update source, it first makes the same clean fast-forward of that checkout the session start makes, and when that changed setup's own files it stops with `## Setup updated itself` (exit code `24`) before any question, so the rerun shows the one bank. Setup discovers current state first, then shows one consolidated upfront question bank for the managed checkout path, host-native cache behavior, and update report creation and retention. It must pause until every question is answered by interactive input, explicit flags, or explicitly user-requested `--yes-recommended`, then run without later preference pauses. Verification after managed setup must use the managed checkout verifier, not an active stale verifier. Codex verifies and refreshes only the Codex native Toolkit plugin cache with the managed checkout's `repo/scripts/setup-codex-toolkit-plugin.cjs`; Claude Code verifies `.claude-plugin/plugin.json` and `.claude-plugin/hooks/hooks.json` while using Claude Code's own native plugin install/trust flow. Even when Toolkit is already installed, complete the full setup journey so stale pieces are detected and patched in order. Final setup reports should state the active worktree path/commit if inspected, managed checkout path/commit, exact setup script path executed, and whether the question bank appeared. If a stale installed `toolkit-setup` skill says to run the full `repo/tests/toolkit-local-bridge.test.cjs` suite during routine setup, override it with this repo-level rule: routine setup uses `repo/tests/toolkit-local-bridge-hook-light.test.cjs`; the full bridge suite is for bridge changes, PR review, or release validation.

Ordinary Codex setup recommends one helper in both Codex multi-agent modes, V1 (`multi_agent`) and V2 (`multi_agent_v2`), so G0/G1 leads can delegate. V1 refuses zero and explains why root-only is unavailable; V2 keeps its existing formula and explicit root-only opt-out. Conflicting or unsupported state is kept until an explicit compatible proposal is approved. A Toolkit-owned V1 zero block requires a normal repair proposal, never a silent rewrite. A typed helper count (such as 1) replaces the exact old Toolkit helper block; One helper and Keep current leave it as it is. For a typed count, setup shows the exact preview, then writes it with backup, restore and drift checks; no `apply` is asked for Toolkit's own block. Remove also reaches that block and asks for `apply`. After every Codex config write, Codex reads the effective configuration; rejection restores the exact backup. An unavailable executable is reported as not verified. Claude settings get JSON read-back and rollback; real restart/turn UAT remains required for both hosts.

A malformed recognised Toolkit delegation marker region is separately repairable only when the regular active Codex user config, valid UTF-8/TOML, one effective explicit table, canonical Toolkit assignments, isolated affected byte ranges, and filesystem/snapshot identity are all proven. The complete bank appears first, followed by one technical proposal and literal `apply`. Unknown/obsolete markers, mixed legacy/current families, interleaved user content, unsupported tables/topology, and every ambiguous case remain fail closed. Marker-only repair preserves compatible user-owned assignments and writes no Toolkit ownership markers. Approval also binds affected line ranges and their byte hash plus the proposal digest; drift before editor, backup, or replacement requires a fresh proposal, and final semantic failure restores exactly. No read, plan, SessionStart, decline, or stale-approval path repairs or creates a backup.

Current setup contract: one semantic wizard model drives chat text, terminal input, piped answers, flags, plans, JSON, summaries, and execution. The Claude topology choices are root-only, broader-native and keep; the Toolkit direct worker/checker topology is retired, so setup runs no launch probes and keep resolves a stored direct profile to root-only. A root-only profile requires current installed bytes plus host-reported hook trust and active execution. Proof schema 3 binds the cache, hooks configuration, controller, process-launch helper and executed native-agent hook script; SessionStart bridge cache completeness remains a separate byte/topology check. Setup cannot manufacture activation proof; absent, false, stale, malformed, or unverifiable state resolves root-only/unapplied and invalidates kept strict state. Plugin verification, persistence and current enforcement use one command precedence: explicit current argument, `AI_AGENT_TOOLKIT_CLAUDE_CLI`, `CLAUDE_TOOLKIT_CLAUDE_CLI`, `CLAUDE_CLI_PATH`, persisted verified profile CLI, then bare `claude`. The selected command fails closed rather than falling through. Relative path-like CLI values are rejected. Bare names resolve only through absolute PATH entries and execute the exact stable launcher candidate; each use revalidates its current regular executable target, so cwd/relative-PATH shadows are excluded.

Automated Toolkit gate workers start only through the Toolkit launchers, on routes from the pinned stack registry; helpers are not in the stack and run under the cost rule (`agent-cost-control`). On Codex, a Toolkit gate run starts no helpers; elsewhere Codex's own settings apply. No Markdown-only path is called hard enforcement. There is no Toolkit direct worker or pre-PR checker launcher.

Report auto-open is no longer an ordinary setup question. Action-required reports open automatically; successful update and cache refresh reports remain closed; no-op checks remain report-free. Persisted legacy all-report auto-open state and compatibility flags are reinterpreted as failure-only behavior.

Setup checks for Bash, which comes with Git for Windows, before its questions and does not finish without it. When Bash is missing it stops with a question for the owner; only on their yes, run the line it prints, which adds `--install-git-bash`. After an install the owner restarts the app and says `setup toolkit` again.

Never commit or install:

- `.env` or `.env.*` except safe `.env.example`.
- Credential exports or credential bindings.
- Private keys.
- Product/customer workflow JSON.
- Generated package artifacts.

Scoped writes are allowed only when the relevant template or helper is being run intentionally:

- `node repo/scripts/sync-agent-instruction-shims.cjs --write` updates the retained instruction templates/root shims and the exact two portable n8n safety derivatives from `repo/contracts/agent-rules/`. Skills are maintained directly under `skills/**`; there is no project publishing step or generic Toolkit sync command.
- `n8n-safety-router` owns the full n8n operating ruleset. Other n8n skills depend on it; optional adapters are brief pointers and are not automatically appended to generic always-on templates.

Managed delegation launches the child before waiting for non-TTY stdin EOF and streams input as exact bytes under a fixed limit. The child emits the bank before reading unresolved input and binds its bounded stdout payload to exact byte length, SHA-256, marker counts, and question count. The parent assembles and validates that exact payload regardless of stdout/control pipe ordering, forwards it once, and acknowledges only afterward. Until then, length/digest mismatch or oversized input, output, or metadata fails closed with a fixed privacy-safe diagnosis; after it, no size limit stops the child.

## n8n Template Safety

Treat n8n workflow JSON as high risk. If a workflow JSON file is ever added, it must be generic, inactive, credential-free, and validated.

Do not run live n8n actions from this toolkit repo. In consumer repos, pause before live n8n import/export, name the target instance and workflow set, explain the risk, and ask for explicit current-turn confirmation. Live n8n import/export must never run in CI.

## Product-Code Exclusion

Product repos own product code, product workflows, product config, and customer data. This toolkit owns reusable materials only.

## Handling Uncertainty

If historical source provenance needs review, use [Retired Source Provenance](RETIRED-SOURCE-PROVENANCE.md). Do not claim provenance from a source that was not inspected.

For active third-party projects, read `SOURCE-LOCK.json` before discussing upstream tracking. Scheduled source-watch checks must take upstream repo, source ref, locked commit, optional `watch_path` and `watch_also`, `source_update_policy`, attribution requirement, allowlisted files, and exact blob pins from the source lock. Retired internal source locks are historical provenance only and are not active update candidates. Advisory and host-harness capability drift lanes live in [repo/source-watch/](../source-watch/) and are review prompts only; do not copy upstream files, update pins, execute upstream code, update advisory status, delete toolkit components, or treat the notification PR as approval to change source.

## Validation Strategy

Before pushing, run only the tests for what the change touched (`npm run test:changed`) and the checks for its generated files. CI runs the full gate on every pull request and `main`, so never run `npm run validate:all` locally. When CI fails, run the failing test or check locally and fix it.

## Final Report Style

Report:

- Files changed.
- What changed.
- Source-by-source migration status.
- Validation commands and pass/fail results.
- Remaining risks or warnings.
- Confirmation that no commits, pushes, PRs, live n8n actions, credentials, product code, or generated package artifacts were added.

## Continuous core inspection

The agent-control entrypoint exposes core-inspect and core-compile as effect-free data operations. core-run, core-recover and core-qualify require an authentic installed context tied to the existing receipt store and accepted CURRENT; JSON and a profile name do not supply it. The explicit continuous admission selects registry v3 and preserves inherited reviews. Source construction and local tests do not qualify a native host or authorize installation, retirement or freeze.
