# Third-Party Source Notes

## Google Labs DESIGN.md

The external `google-labs-code/design.md` project is used only as an active upstream-tracked design-contract reference for the UI/UX skill.

The active lock at `repo/source-watch/provenance/google-design-md/SOURCE-LOCK.json` records the upstream repo, ref, commit, file pins, attribution requirement, allowlist, and manual-review update policy.

Reviewed source:

- `google-labs-code/design.md`
- Public GitHub repo, README, `docs/spec.md`, `LICENSE`, and repository tree metadata
- Reviewed date: 2026-07-03

### What Was Used

The toolkit adapts only the design-contract reference concept from:

- `docs/spec.md`

It publishes the Toolkit-local reference at `skills/frontend-art-direction/references/design-md-contract.md`.

### What Was Not Used

This toolkit does not vendor or execute external:

- CLI package code.
- Package manifests as dependencies.
- `npx @google/design.md` commands.
- Examples, generated assets, workflows, lockfiles, remote validators, or package install paths.

License: Apache-2.0. Public attribution is required.

## Humanize Writing

The external `Traction-AI-Labs/skills` project (folder `plugins/humanize-writing`) is used only as an attribution source for writing guidance Toolkit re-authored into its playbooks.

The active lock at `repo/source-watch/provenance/traction-humanize-writing/SOURCE-LOCK.json` records the upstream repo, ref, pinned commit, file pins, attribution requirement, the watched folder and root licence and notice files, and the manual-review update policy.

Reviewed source:

- `Traction-AI-Labs/skills`, `plugins/humanize-writing` at commit `a74d98b04a9b15610c07a2550ea90c94a68f0b7c` (plugin version 0.2.0)
- The skill file, both reference files, plugin README, licence, manifest and the repository root notice
- Reviewed date: 2026-12-08

### What Was Used

Toolkit re-authored, in its own words, parts of the skill and its pattern list into `skills/toolkit-playbooks/writing-for-readers.md`: add nothing and strengthen nothing, the five sentence tests, a short act-on-sight list, the both-ways check and the draft-is-content line, aimed at Toolkit's readers.

### What Was Not Used

- The genre table (marketing pages, cover letters, bios, personal posts, legal text), writing-sample matching and the AI-detector note: outside Toolkit's surfaces.
- The word list and dash advice, and the worked examples in `references/examples.md`.
- The manifest, icon and README install text.
- The Go Deeper plugin in the same repository, reviewed and rejected: its proactive offers of a depth pass clash with Toolkit's no-unasked-work rules, and its core prompt is third-party essay text with no stated licence. No lock covers it.

License: MIT. Public attribution is required; the adapted text says it was changed by AI Agent Toolkit.

## Infrastructure Change Readiness

The external `youdede/toolkit` project (folder `plugins/infrastructure-change-readiness`) is used only as an attribution source for live-change guidance Toolkit re-authored into the `external-operation-preflight` references.

The active lock at `repo/source-watch/provenance/youdede-infrastructure-change-readiness/SOURCE-LOCK.json` records the upstream repo, ref, pinned commit, file pins, attribution requirement, the watched folder and root licence and notice files, and the manual-review update policy.

Reviewed source:

- `youdede/toolkit`, `plugins/infrastructure-change-readiness` at commit `bba6bf933400e9fa6c71b58f1d48ecc8dd8907e7` (tag `v0.9.0`, plugin version 1.0.1)
- The skill file, both agent files, plugin README, licence, notice and manifest
- Reviewed date: 2026-12-08

### What Was Used

Toolkit re-authored, in its own words, the staged phases (create, expand, migrate, contract, delete) with what each stage states, the split and no-reversibility-from-config rules and a short list of plan red flags into `skills/external-operation-preflight/references/staged-change.md`, and the recovery objective lines (RPO apart from RTO, the whole recovery chain) into the Recovery objectives section of `references/backup-and-recovery.md`. `self-hosted-service-safety` points to both.

### What Was Not Used

- The two subagents, rejected: Toolkit ships no such reviewers, and its G2 review has no helpers.
- The finding record (severity scale, Demonstrated / Supported / Suspected confidence, falsifier), rejected for now: changing how findings are written is a gate-rules change outside this source.
- The output-contract headings, reply paths and embedded-instruction boilerplate, rejected: generic prompt scaffolding with a context cost.
- The objective x control x exercise matrix: too heavy for the reference.
- The manifest, icon and README install text, and everything outside the plugin folder (hooks, packs, scripts).

License: MIT, with a NOTICE file. Public attribution is required; the adapted text says it was changed by AI Agent Toolkit.

## Smooth UX

The external `thinhledev/smooth-ux` project (folder `skills/smooth-ux`) is used only as an attribution source for responsiveness guidance Toolkit re-authored into the `frontend-art-direction` references.

The active lock at `repo/source-watch/provenance/smooth-ux/SOURCE-LOCK.json` records the upstream repo, ref, pinned commit, file pins, attribution requirement, the watched folder and root licence file, and the manual-review update policy.

Reviewed source:

- `thinhledev/smooth-ux`, `skills/smooth-ux` at commit `0ef135e5738ab465c7a2ab1bbe6a2972c1041f99` (plugin version 1.0.0)
- The skill file, its code-template reference, README, licence, privacy page and manifests
- Reviewed date: 2026-12-11

### What Was Used

Toolkit re-authored, in its own words and stack-neutral, the four responsiveness layers (every control answers when pressed, while working and when done; early results only for foreseeable, undoable actions, with a restore on failure; layout-shaped placeholders for route changes; motion on transform and opacity only), the busy-is-not-disabled, single-failure-report, first-paint and reduced-motion rules and the busy and done labels into the Responsiveness section of `skills/frontend-art-direction/references/component-patterns.md`, and one minimum-bar line into `references/frontend-quality-rubric.md`. The Loading states line about duplicate submits now follows the busy rule.

### What Was Not Used

- `references/primitives.md`, the React, Next.js and CSS code templates, rejected: Toolkit ships design guidance, not components.
- The audit grep recipe and its question step, rejected: tool- and stack-specific; Toolkit's own ask rules apply.
- The split of screens across parallel subagents, rejected: Toolkit's delegation rules govern helpers.
- The README install text and referral link, logos, screenshots, manifests, marketplace files and privacy page.

License: MIT. Public attribution is required; the adapted text says it was changed by AI Agent Toolkit.

## Truthstone Practices

The external `tohin003/Truthstone` project (folder `plugins/truthstone-practices`) is used only as an attribution source for practice text Toolkit re-authored into its playbooks.

The active lock at `repo/source-watch/provenance/truthstone-practices/SOURCE-LOCK.json` records the upstream repo, ref, pinned commit (tag `practices-v1.1.0`), file pins, attribution requirement, the watched folder and the manual-review update policy.

Reviewed source:

- `tohin003/Truthstone`, `plugins/truthstone-practices` at commit `7a25a66dc0a0fa31e5f571ef9ec6b4be0927ff17`
- The six skill files, plugin README, security policy, licence and manifests
- Reviewed date: 2026-12-08

### What Was Used

Toolkit re-authored, in its own words, parts of four skills into `skills/toolkit-playbooks/`:

- `evidence-before-done` and `diff-review`: the Evidence Before Done and Read Your Own Diff sections of the git completion playbook.
- `ground-claims`: the Claims About The Code section of the local docs playbook.
- `safe-shell`, target step only: the Destructive Command Targets section of the safety gates playbook.

### What Was Not Used

- The optional remote "Truthstone checks" MCP calls, which send repository content to an outside service.
- safe-shell's step that asks before every irreversible step a request did not name; it clashes with the standing-permission ledger and approval rule.
- The `proportional-planning` and `scope-discipline` skills, which repeat Toolkit's risk tiers and scope rules.
- The sibling hook and script plugins, manifests, icons and display metadata.

License: Apache-2.0. Public attribution is required; the adapted text says it was changed by AI Agent Toolkit.

## UI/UX Pro Max

The external `nextlevelbuilder/ui-ux-pro-max-skill` project is used only for the safe local-search subset documented in `skills/frontend-art-direction/tools/design-system-generator/`.

The active lock at `repo/source-watch/provenance/ui-ux-pro-max/SOURCE-LOCK.json` records the upstream repo, ref, commit, file pins, attribution requirement, allowlist, and manual-review update policy.

Reviewed source:

- `nextlevelbuilder/ui-ux-pro-max-skill`
- Public GitHub repo and README/tree
- Reviewed date: 2026-05-16

## What Was Used

The toolkit vendors/adapts only the local-search subset:

- `src/ui-ux-pro-max/scripts/core.py`
- `src/ui-ux-pro-max/scripts/design_system.py`
- Required CSV data under `src/ui-ux-pro-max/data/`

## Update Rules

Scheduled source-watch checks are advisory/manual-review only. Normal third-party source tracking must read active third-party tracking from `SOURCE-LOCK.json`; temporary advisory targets that are not yet source dependencies live in `repo/source-watch/advisory-targets.json` and are reported only when actionable. Active third-party locks require `source_update_policy: "manual_review_required"`, `public_attribution_required: true`, a full 40-character `source_commit`, and `source_blob_sha` pins for exact and adapted copied files. Updates require attribution review, allowlist review, local-only script checks, and full repo validation.

## What Was Not Used

This toolkit does not vendor external:

- CLI scripts.
- Generated templates.
- Assets.
- Screenshots.
- Package metadata.
- Install commands.

Third-party-derived scripts preserved under `skills/frontend-art-direction/tools/` remain local-only reviewed runtime code, not automatically trusted external code.
