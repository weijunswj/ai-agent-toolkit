### Fixed

- **Accepted known limits are never held silently:** an entry under ACCEPTED KNOWN LIMITS that does not hold (a mistyped record ID, no owner record, no doc line) is now named in a `LIMIT_NOT_HOLDING` finding on its open task, with its line and why, and `programme.cjs status` shows it beside the row count. Before, the task just never read ready to close and nothing said why.
- **The limits reader keeps entries apart:** a paragraph entry no longer takes the bullet or tagged line under it, and a line or nested item that opens with a `**PR <n> G2` tag starts its own entry, so an unapproved finding never borrows the approval above it.
- **Text after a comment is read:** text a page shows after a comment's `-->` on the same line is read by both readers. In the limits section it is an entry that never holds; under DONE WHEN or ROWS a checkbox written there counts as an unticked row, since the page shows it as text, never as a box.
- **Reconciler docs:** the skill now says a limit alone never reopens a closed task; only rows left do.

### Changed

- **Fewer Toolkit-set byte caps on loaded text:** the n8n adapter's 700-byte cap, the takeover playbook's 30,230-byte cap and the Claude Projects instruction block's 6,200-byte cap are gone. The block cap was its own cap on the text every project loads, separate from the Projects skill budget, with no host cutoff behind it. The Codex combined limit, the gate rules cap and the Projects skill budget stay.

### Older copies must update

- **Governed repositories keep min_toolkit at the readers-first release or later:** this adds the finding code `LIMIT_NOT_HOLDING`, which copies from the readers-first release on read as a code they do not know; the sweep raises it only once the binding's `min_toolkit` reaches that release.
