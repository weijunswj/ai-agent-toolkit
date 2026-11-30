### Changed

- A task's rows now tick from GitHub facts on every refresh: a merged PR whose `Rows:` line claims a row ticks it when its newest G2 verdict agrees, an open PR puts it in work, a revert or `(undo)` takes it back, an owner or agent test row ticks on its recorded UAT at the claiming PR's head, and record lines can finish, drop or move a row. The table, the Progress count and `programme.cjs status` all read these states; a pass that cannot read a fact keeps the states it has.
- The body-only carry line is read by the verdict reader the programme sweep shares with the merge train finder.
- `programme.cjs rows` sets rows for real again, now that the sweep ticks them from GitHub facts.
- A PR that names its task as this repository's `owner/repo#n` ticks its rows like one that says `#n`.
- A started task keeps a started mark in its state, so setting its rows (which tick only from facts) never makes it read `QUEUED` again. `rows --dry-run` lists the ticked lines the rows replace, which read not done until a merged PR or a record line settles their rows.
