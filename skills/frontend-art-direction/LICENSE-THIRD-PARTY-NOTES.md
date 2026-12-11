# License and Third-Party Notes

This skill was inspired by the public UI/UX Pro Max workflow idea:

- https://ui-ux-pro-max-skill.nextlevelbuilder.io/
- https://github.com/nextlevelbuilder/ui-ux-pro-max-skill

This repository does not vendor the upstream package wrapper, generated outputs, templates, CLI installer, website assets, browser automation, dependency setup, or remote-service tooling from that project.

This is an independently written, instruction-first skill inspired by the high-level workflow idea. It captures the broad idea of moving from product brief to design system to page-level overrides to component planning to implementation review, with additional privacy, security, safety, accessibility, and maintainability guardrails.

The skill includes a reviewed local-only design-system generator subset with bundled CSV data for design creation and revision. That subset is documented under `tools/design-system-generator/` and is constrained to local data reads, no network downloads, no package installs, no shell expansion beyond the documented local Python command, and no writes outside the documented generator output folder.

The upstream repository should be audited separately before any additional executable pieces, generated assets, package dependencies, command-line tools, datasets, or templates are adopted.

## Google DESIGN.md Reference

This skill also includes a Toolkit-local reference for the Google Labs `DESIGN.md` / `design.md` format:

- https://github.com/google-labs-code/design.md
- License: Apache-2.0
- Toolkit source lock: `repo/source-watch/provenance/google-design-md/SOURCE-LOCK.json`

The Toolkit adapts the upstream `docs/spec.md` concept into `references/design-md-contract.md` as documentation/reference support for reading and proposing design contracts. It does not vendor or execute the upstream CLI, package tooling, examples, workflows, lockfiles, generated assets, remote validators, package install paths, or `npx @google/design.md` commands.

The upstream format is alpha and actively tracked through `SOURCE-LOCK.json` with manual review required for updates.

## Smooth UX

The responsiveness guidance in this skill is adapted from Smooth UX:

- https://github.com/thinhledev/smooth-ux
- License: MIT, Copyright (c) 2026 Thinh Le
- Toolkit source lock: `repo/source-watch/provenance/smooth-ux/SOURCE-LOCK.json`

The Toolkit re-authored the upstream `skills/smooth-ux/SKILL.md` rules, stack-neutral and in its own words, into the Responsiveness section of `references/component-patterns.md` (with the Loading states line it reconciles) and one minimum-bar line in `references/frontend-quality-rubric.md`. Attribution: "Adapted from Smooth UX by Thinh Le (https://github.com/thinhledev/smooth-ux, commit 0ef135e), MIT. Re-authored and changed by AI Agent Toolkit."

It does not use the upstream React, Next.js and CSS code templates (`references/primitives.md`), the audit recipe and its question step, the parallel-subagent split, the install text and referral link, or the logos, screenshots and manifests. Upstream changes arrive as source-watch notices and get a manual review before the pin moves.
