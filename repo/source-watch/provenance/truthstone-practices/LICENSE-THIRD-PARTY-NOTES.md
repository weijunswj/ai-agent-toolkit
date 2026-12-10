# Third-Party Notes

This lock tracks practice text Toolkit re-authored from:

- Project: Truthstone Practices, `tohin003/Truthstone`
- Source subset: `plugins/truthstone-practices/skills/` `evidence-before-done`, `diff-review`, `ground-claims` and `safe-shell` (target step only)
- Pinned at: tag `practices-v1.1.0`, commit `7a25a66dc0a0fa31e5f571ef9ec6b4be0927ff17`
- License: Apache-2.0
- Upstream repository: [tohin003/Truthstone](https://github.com/tohin003/Truthstone)

Toolkit re-authored the ideas in its own words into `skills/toolkit-playbooks/` (git completion, local docs, safety gates); no upstream text is copied verbatim, and the result was changed by AI Agent Toolkit. Attribution sits in `skills/toolkit-playbooks/LICENSE-THIRD-PARTY-NOTES.md` and beside each adapted section.

Not used, and never to be adopted without a new vet:

- The optional remote "Truthstone checks" MCP calls (`check_*` tools), which send command lines, test files and command output to an outside service.
- safe-shell's step that asks before every irreversible step a request did not name; it clashes with Toolkit's standing-permission ledger and approval rule.
- The `proportional-planning` and `scope-discipline` skills, which repeat Toolkit's risk tiers, G0 sizing and scope rules.
- The sibling `truthstone` and `truthstone-claude` plugins (hooks and shell scripts), manifests, icons and display metadata.

Source watch follows `plugins/truthstone-practices` (`watch_path`) and the repository root `LICENSE` (`watch_also`), so a licence change at the root also raises a notice; any notice gets a manual review against this vet before the pin moves.
