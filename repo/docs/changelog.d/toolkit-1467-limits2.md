### Fixed

- **Accepted known limits are never held silently:** an entry under ACCEPTED KNOWN LIMITS that does not hold (a mistyped record ID, no owner record, no doc line) is now named in a `LIMIT_NOT_HOLDING` finding on its open task, with its line and why, and `programme.cjs status` shows it beside the row count. Before, the task just never read ready to close and nothing said why.
- **The limits reader keeps entries apart:** a paragraph entry no longer takes the bullet or tagged line under it, and a line or nested item that opens with a `**PR <n> G2` tag starts its own entry, so an unapproved finding never borrows the approval above it.
- **Text after a comment is read:** text a page shows after a comment's `-->` on the same line is read by both readers. In the limits section it is an entry that never holds; under DONE WHEN or ROWS a checkbox written there counts as an unticked row, since the page shows it as text, never as a box.
- **Reconciler docs:** the skill now says a limit alone never reopens a closed task; only rows left do.

### Changed

- **No Toolkit-set byte caps left on loaded text:** the n8n adapter's 700-byte cap, the Claude Projects instruction block's 6,200-byte cap, the Projects skill's 44,900-byte budget and the takeover playbook's 30,230-byte cap are gone. The Codex combined limit and the claude.ai skill-card ceiling, both real host cutoffs, stay.

### Older copies must update

- **Governed repositories raise min_toolkit to this release:** it adds the finding code `LIMIT_NOT_HOLDING`, written only once the binding's min_toolkit reaches the readers-first release.
