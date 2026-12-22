# Repo-Local Agent Instructions Playbook

Use this for `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.agents/rules`, managed markers, global rules, repo-local templates, shims, or `repository-agent-rules`.

## Source model

- `repo/contracts/agent-rules/global-rules.md`: generic rules for every session, installed by setup into each harness's user-level file (`repo/scripts/toolkit-global-rules.cjs`). Keep it short; it loads everywhere.
- `repo/contracts/agent-rules/toolkit-governed-rules.md`: the Toolkit-governed rules. The installed Toolkit delivers them as each chat starts in every ENABLED repository, this one included, and no template or repository copy of them exists. This repository's root `AGENTS.md` holds only its own hand-written rules: the sync check refuses a Toolkit block in it and any file under `.agents/rules/`.
- No `CLAUDE.md` or `GEMINI.md` shim and no Antigravity bootstrap exist, here or in any repository Toolkit sets up: Claude Code (2.1.277 or later), Codex and Antigravity read `AGENTS.md` themselves. A `CLAUDE.md` an older setup wrote in another repository stays as it is.
- Size limits: a typical user section, the global block and root `AGENTS.md` together stay under Codex's raised 64 KiB project-doc limit with CRLF line endings, and each file under Claude Code's instruction file warning (`repo/tests/startup-text-limits.test.cjs`, with the other real app limits on startup text). Toolkit sets no byte cap of its own on each file.

Edit the source, run `node repo/scripts/sync-agent-instruction-shims.cjs --write` (it writes the n8n safety derivatives), then the check.

## Markers

Every Toolkit insert uses `repo/scripts/toolkit-managed-block.cjs` markers (`BEGIN <NAME> v2 toolkit=<version> sha256=<12 hex>`). Keep pairs intact and edit the source named in the marker. Portable templates must not depend on Toolkit-only paths such as `repo/docs/agent-playbooks/`, `repo/scripts/` or source-watch records.

## Session reset

When `repository-agent-rules` installs or repairs instructions in a consumer repo, keep its session-reset prompt and backup behaviour.

## Approval surfaces

Approval rules live on six surfaces: the global floor and Safety Gates, the governed rules, `repo/CONTROLLER.md`, the Projects skill and the playbooks. Change them together. `repo/tests/agent-instruction-shims.test.cjs` checks the evidence-store exception on the floor, the governed rules, `repo/CONTROLLER.md`, the Projects skill, `git-completion.md` and both `safety-gates.md` copies. The global Safety Gates carry no pointer: they rank below the governed line, which the floor names.
