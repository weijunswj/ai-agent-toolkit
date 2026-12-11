# Third-Party Notes

This lock tracks live-change guidance Toolkit re-authored from:

- Project: Infrastructure change readiness, `youdede/toolkit`
- Source subset: `plugins/infrastructure-change-readiness/skills/plan-infrastructure-change/SKILL.md`, `agents/infrastructure-change-reviewer.md` and `agents/disaster-recovery-readiness-auditor.md`
- Pinned at: commit `bba6bf933400e9fa6c71b58f1d48ecc8dd8907e7` (tag `v0.9.0`, plugin version 1.0.1)
- License: MIT, Copyright (c) 2026 Youdede, with a NOTICE file (SPDX MIT)
- Upstream repository: [youdede/toolkit](https://github.com/youdede/toolkit)

Toolkit re-authored the ideas in its own words into `skills/external-operation-preflight/references/staged-change.md` and the Recovery objectives section of `skills/external-operation-preflight/references/backup-and-recovery.md`, in the preflight skill's terms (one plan, checker run and owner approval per stage) and for hosts without infrastructure-as-code as well; no upstream text is copied verbatim, and the result was changed by AI Agent Toolkit. Attribution sits in `skills/external-operation-preflight/LICENSE-THIRD-PARTY-NOTES.md` and at the foot of the staged changes page and of the Recovery objectives section.

Not used, and never to be adopted without a new vet:

- The two subagents (`infrastructure-change-reviewer`, `disaster-recovery-readiness-auditor`) as subagents: Toolkit ships no such reviewers and its G2 review has no helpers.
- The finding record (severity scale, Demonstrated / Supported / Suspected confidence, falsifier): changing how findings are written is a gate-rules change outside this source.
- The output-contract headings, reply paths and embedded-instruction boilerplate: generic prompt scaffolding with a context cost.
- The objective x control x exercise matrix: too heavy for the reference.
- The manifest, icon and README install text, and everything outside the plugin folder (hooks, packs, scripts).

Source watch follows `plugins/infrastructure-change-readiness` (`watch_path`) and the repository root `LICENSE` and `NOTICE` (`watch_also`), so a licence or notice change at the root also raises a notice; any notice gets a manual review against this vet before the pin moves.
