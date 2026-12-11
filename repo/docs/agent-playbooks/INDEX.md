# Agent Playbook Index

## Purpose

Classify toolkit repo tasks before planning or editing. Read only the playbooks that match the task.

## Global Routing Rules

1. Follow root `AGENTS.md`.
2. Read this index.
3. Classify the task using the matches below.
4. Read every matching playbook, but do not load every playbook by default.
5. If no special match applies, proceed baseline-only with `AGENTS.md` and this index.
6. If a required playbook is missing, inaccessible, or conflicts with `AGENTS.md`, stop and report the issue.

## Match: Controller Takeover

Triggers: explicit controller appointment, "you are taking over as controller for <repo>", the typed `controller takeover`, relaunch or recovery. Executors keep their assigned brief.

Read: [controller takeover](controller-takeover.md), including capability routes, relay proof and the connector guards. Run the generic journey before applicable harness extras.

## Match: Host Configuration Writes

Triggers: any Toolkit code that writes host configuration, including Codex, Claude Code or future OpenCode support.

Read: `repo/docs/agent-playbooks/host-config-writes.md`.

## Match: Hook Design

Triggers: adding a Toolkit hook, adding a rule inside an existing hook, or widening what a hook matches.

Read: `repo/docs/agent-playbooks/hook-design.md`.

## Match: Model Safety Flags

Triggers: a session or subagent switched to a fallback model by a safety classifier, or always-loaded wording that may trigger false safety flags.

Read: `skills/toolkit-playbooks/model-safety-flags.md`.

## Match: Programme Decision Traces

Triggers: G0 planning a programme child, governance first enabled on a repository with a programme, or writing a decision comment on a programme issue.

Read: `skills/toolkit-playbooks/decision-trace.md`.

## Match: Personal Data In Checks, Fixtures Or Evidence

Triggers: personal or private data in checks, tests, fixtures, queries, logs or evidence, the personal-data guard, or reviewing a change for leaked personal data.

Read: `skills/toolkit-playbooks/privacy-safe-checks.md`.

## Match: Invariant Models

Triggers: a feature that touches authority, approvals, custody, state machines or host configuration (Codex, Claude Code or other app settings files).

Read: `skills/toolkit-playbooks/invariant-models.md`.

## Match: OOP Design

Triggers: every code change: writing or changing code, or planning, validating or reviewing a code change.

Read: `skills/toolkit-playbooks/oop-design.md`.

## Match: Owner Terminal Steps

Triggers: writing or changing a step the owner runs in their own terminal (a prompt, a confirmation or its printed lines).

Read: `repo/scripts/owner-terminal.cjs` first; its header holds the rule.

## Docs By Task

- Agent-instruction changes: `repo/docs/FOR_AI_AGENTS.md` and `repo/docs/SOURCE-OF-TRUTH.md`.
- Skills, contracts or native plugin surfaces: also `repo/docs/PROJECT-MODULE-STANDARD.md` and `repo/docs/SURFACE-FIDELITY-AUDIT.md`.
- Provenance or third-party source work: `repo/docs/RETIRED-SOURCE-PROVENANCE.md` and `repo/docs/THIRD-PARTY-SOURCE-NOTES.md`.
- Programme custody, executor checkpoints or plugin hooks: `repo/docs/HOST-CONTRACT.md`.
- Generated-output writeback or privileged workflows: `repo/docs/WRITE-SAFETY-MODEL.md` and `repo/docs/SAFE-UPDATES.md`.
- Cleanup, retirement or human usage docs: `repo/docs/CLEANUP-POLICY.md`, `repo/docs/HOW-TO-USE.md` and `README.md`.

## Always-Active Baseline

For a normal small code or docs task with no special match, do not read `baseline-workflow.md` by default. Continue baseline-only.

Read `repo/docs/agent-playbooks/baseline-workflow.md` only when the task is broad, ambiguous, high-blast-radius, explicitly asks for detailed workflow guidance, or continues a multi-PR programme.

## Match: Windows Command, Log, Or Localhost Hygiene

Triggers: Windows shell file inspection, PowerShell `Get-Content`, command timeouts or stalls, log reads or live tails, localhost dev-server restarts, duplicate watchers, occupied ports, or foreground server commands that should have completed.

Read: `repo/docs/agent-playbooks/windows-command-hygiene.md`.

## Match: Docs Governance, Maps, Checklists, Or Cleanup

Triggers: docs map, repo map, documentation index, changelog, decision log, ADR, checklist ledger, checklist evidence, docs cleanup, archive/merge/delete decisions, or requests to add status/report/plan/handoff/audit docs.

Read: `repo/docs/agent-playbooks/docs-governance.md`.

To rewrite or tighten the wording of a doc, PR body, closing comment or owner message: also read `skills/toolkit-playbooks/writing-for-readers.md`.

## Match: Repo-Local Backup Or Ignore Hygiene

Triggers: Toolkit-created repo-local backups, backup restore, `/_agent-toolkit-backups/`, legacy `/.agent-toolkit-backups/`, `.gitignore` backup coverage, `.git/info/exclude`, or managed-file repair rollback.

Read: `repo/docs/agent-playbooks/repo-local-backup-and-ignore-hygiene.md`.

## Match: Repo-Local Agent Instruction Work

Triggers: `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.agents/rules`, managed markers, agent bootstrap, repo-local templates, instruction shims, or `repository-agent-rules`.

Read: `repo/docs/agent-playbooks/repo-local-agent-instructions.md`.

Stop if the source/output ownership is unclear or a generated instruction file would be edited directly without a linked exception.

## Match: Generated Output Or Publishing Work

Triggers: `skills/**`, `repo/contracts/**`, `SOURCE-LOCK.json`, canonical surfaces, retained synchronizers, source-of-truth contract, source-watch, audit baselines, or published-surface validation.

Read: `repo/docs/agent-playbooks/generated-output-and-publishing.md`.

Stop if the change would weaken source-of-truth, provenance, generated-output ownership, or attribution rules.

## Match: n8n Work

Triggers: n8n workflow JSON, workflow templates, helper scripts, MCP, import/export, live n8n, credentials, activation, execution, repo/live sync, webhook IDs, static data, or n8n safety.

Read: `repo/docs/agent-playbooks/n8n-safety-and-workflows.md`.

Stop before live n8n, Docker, import/export, sync, activation, execution, publish/unpublish, credential, deployment, production, destructive, or privileged external actions. Require explicit current-turn approval naming the target and operation.

Committed n8n workflow export JSON belongs under root `n8n-workflows/`; if Toolkit creates or manages that folder, keep `n8n-workflows/README.md`.

## Match: Hostinger, Coolify, VPS, SSH, Or Deployment Work

Triggers: Hostinger, Coolify, VPS, SSH, production deployment, reverse proxy, Docker Compose, firewall, server backups, service restart, DNS/TLS, secrets, or production security checks.

Read: `repo/docs/agent-playbooks/hostinger-coolify-vps.md`.

Stop before SSHing into a real server, deploying, restarting services, changing firewall/security settings, modifying production config, or touching secrets/env values. Require explicit current-turn approval naming the target and operation.

## Match: PR Review, CI, Or Merge-Readiness Work

Closing, merging or asking the owner to merge a PR or issue: read [Closing comments](../../../skills/toolkit-playbooks/closing-comments.md).

Triggers: PR review, CI status, merge readiness, test failure verification, diff analysis, PR feedback, check runs, workflow logs, or release readiness.

Read: `repo/docs/agent-playbooks/pr-review-and-ci.md`.

Before a done or ready claim, and for the builder's own diff read: also read Evidence Before Done and Read Your Own Diff in `skills/toolkit-playbooks/git-completion.md`; before calling something absent from the code, Claims About The Code in `skills/toolkit-playbooks/local-docs.md`.

Do not claim CI passed unless checked. Do not do reviews from metadata alone.

## Match: Test Speed, Runner Or Shards

Triggers: slow tests or CI, long or background commands, `repo/scripts/run-tests.cjs`, the test config `.github/toolkit-tests.json`, the Toolkit Tests workflow (`.github/workflows/toolkit-tests.yml`, its template `repo/contracts/ci/toolkit-tests.yml`), test jobs in `.github/workflows/validate.yml`, test time budgets, or a `speed.shards` or `speed.shards-lopsided` finding.

Read: `skills/toolkit-playbooks/fast-tests-and-sharding.md` and the Test Shards section of `repo/docs/VALIDATION-STRATEGY.md`.

## Match: Project Completion Or Production-Readiness Audit Work

Triggers: final audit, completion audit, production-readiness audit, release-candidate audit, launch-readiness audit, QA pass, "make sure everything works", "is this production ready?", `/goal` readiness remediation, audit against original docs, security-readiness check, or final readiness check.

Read: `skills/release-readiness-audit/SKILL.md` when final readiness work is present.

Only lightweight preflight is allowed before explicit confirmation. Stop before broad validation, full builds, browser sweeps, security scans, deployment checks, external-service checks, or remediation until the user confirms the target and scope.

## Match: Risky Or Live-System Work

Triggers: governance decision merges, credentials, secrets, customer/private data, production behavior, external service writes, destructive commands, deployments, runtime state, live databases, auth/security settings, Docker, n8n live actions, SSH, or firewall changes.

Read: `repo/docs/agent-playbooks/safety-gates.md`.

A delete or reset with a variable or glob target: also read Destructive Command Targets in `skills/toolkit-playbooks/safety-gates.md`.

Stop before the risky action. Require explicit current-turn approval naming the target and operation.
