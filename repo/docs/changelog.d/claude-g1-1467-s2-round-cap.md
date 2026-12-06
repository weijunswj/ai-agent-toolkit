### Added

- **G2 findings block:** a `Toolkit-G2:` verdict now carries `Lows: <n>`, `Mediums: <n>` and one `Finding: <L|M><1-99> kind=<real|rare-tested|rare-untested> family=<name> [fix=<where>]` line per finding before its first blank line, at every round. The review hook refuses a verdict posted without valid count lines, with a count that does not match its Finding lines, or with a Finding line that does not read (hidden characters, an unknown kind, a `fix=` on anything but a rare-tested finding), and names the format in its refusal.
- **Round cap in code:** one shared reader (`review-cap.cjs`) counts each pull request's G2 rounds and decides landing for the merge train finder, the landing sweep, the board and the turn-end owed check. Round 1's Lows and Mediums still owe the builder a fix. From round 2 there is no fix round: the pull request lands once each finding in the block is a DONE WHEN row starting `**PR <n> G2 <id> (` (or `G2d` for a delta) on a task the pull request names, and until then the board reads `Rows due` and the owed check asks the controller to add the rows, never the builder to fix.

### Changed

- **A verdict with no count lines is no longer clean:** a PASS without `Lows:` and `Mediums:` lines, a round-2 PASS that counts findings with no Finding lines, or one that reuses an earlier round's finding id cannot land; the board reads `Review held` and the owed check asks for the verdict to be posted again. A PASS at an older head carried forward by its file list is judged the same way, so its Lows still owe a fix after a main merge.
- **The landing sweep reads the Agent UAT line:** a pull request whose `UAT:` line owes an owner test is not ready to board until its Agent UAT line passes, as the train finder already required.
- **Gate rules and the controller's verdict format** describe the findings block, the fix-in-round-1-only rule and the task rows that replace a later fix round.
