# Third-Party Notes

This lock tracks writing guidance Toolkit re-authored from:

- Project: Humanize Writing, `Traction-AI-Labs/skills`
- Source subset: `plugins/humanize-writing/skills/humanize-writing/SKILL.md` and `references/patterns.md`
- Pinned at: commit `a74d98b04a9b15610c07a2550ea90c94a68f0b7c` (plugin version 0.2.0)
- License: MIT, Copyright (c) 2026 Traction Studio
- Upstream repository: [Traction-AI-Labs/skills](https://github.com/Traction-AI-Labs/skills)

Toolkit re-authored the ideas in its own words into `skills/toolkit-playbooks/writing-for-readers.md`, aimed at Toolkit's readers (owner messages, PR bodies, closing comments, docs and operator output); no upstream text is copied verbatim, and the result was changed by AI Agent Toolkit. Attribution sits in `skills/toolkit-playbooks/LICENSE-THIRD-PARTY-NOTES.md` and at the foot of the playbook.

Not used, and never to be adopted without a new vet:

- The genre table (marketing pages, cover letters, bios, personal posts, legal text), writing-sample matching and the AI-detector note: outside Toolkit's surfaces.
- The word list and dash advice: the weakest signal by the source's own account, and quick to date.
- `references/examples.md`: long worked examples for genres Toolkit does not write.
- The manifest, icon and README install text.
- The Go Deeper plugin in the same repository: reviewed and rejected (its proactive depth offers clash with Toolkit's no-unasked-work rules, and its core prompt is third-party essay text with no stated licence). It sits outside `watch_path`, so its commits raise no notice here.

Source watch follows `plugins/humanize-writing` (`watch_path`) and the repository root `LICENSE` and `NOTICE.md` (`watch_also`), so a licence or notice change at the root also raises a notice; any notice gets a manual review against this vet before the pin moves.
