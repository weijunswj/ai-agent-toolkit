# Third-Party Notes

This lock tracks responsiveness guidance Toolkit re-authored from:

- Project: Smooth UX, `thinhledev/smooth-ux`
- Source subset: `skills/smooth-ux/SKILL.md`
- Pinned at: commit `0ef135e5738ab465c7a2ab1bbe6a2972c1041f99` (plugin version 1.0.0; the repository has no tags)
- License: MIT, Copyright (c) 2026 Thinh Le
- Upstream repository: [thinhledev/smooth-ux](https://github.com/thinhledev/smooth-ux)

Toolkit re-authored the ideas in its own words into the Responsiveness section of `skills/frontend-art-direction/references/component-patterns.md` (and the Loading states line it reconciles) and one minimum-bar line in `skills/frontend-art-direction/references/frontend-quality-rubric.md`, stack-neutral rather than for React and Next.js; no upstream text is copied verbatim, and the result was changed by AI Agent Toolkit. Attribution sits in `skills/frontend-art-direction/LICENSE-THIRD-PARTY-NOTES.md` and at the foot of the Responsiveness section.

Not used, and never to be adopted without a new vet:

- `skills/smooth-ux/references/primitives.md`, the React, Next.js and CSS code templates: Toolkit ships design guidance, not components.
- The audit grep recipe and its question step: tool- and stack-specific; Toolkit's own ask rules apply.
- The split of screens across parallel subagents: Toolkit's delegation rules govern helpers.
- The motion token values and framework specifics (route templates, link status hooks).
- The README install text and its referral link, the logos, screenshots, manifests, marketplace files and privacy page.

Source watch follows `skills/smooth-ux` (`watch_path`) and the repository root `LICENSE` (`watch_also`), so a licence change at the root also raises a notice; any notice gets a manual review against this vet before the pin moves.
