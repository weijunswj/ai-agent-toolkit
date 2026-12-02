### Changed

- In Claude Code, a merge Toolkit's merge hold has fully checked, run exactly as `gh pr merge N --merge --match-head-commit <full SHA>`, now gets the hook's "allow" for that one command, so auto mode no longer refuses a proved refresh or a merge the owner already approved. Any other command shape is judged as before.
- `--land-refresh` now prints Toolkit's merge card for the pull request and head as the one fallback when the app still refuses the merge.
- `toolkit permissions` lists `--land-refresh` and the merge train's `land` as checks that read GitHub, fetch, and store a proof receipt on this computer (never writing to GitHub), and its auto mode rule now names the exact merge command and the approval the conversation shows, instead of a hook decision the auto mode check cannot see. Run `toolkit permissions` and paste its one command to apply them.
