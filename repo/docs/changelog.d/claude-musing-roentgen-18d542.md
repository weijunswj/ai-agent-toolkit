Title: the merge hold sees hand-made bundles and reads GitHub's own main

### Fixed

- **A bundle merged by hand waits for the owner like a merge train:** with task auto-merge on, a RISKY pull request merged by hand into a plain branch, or a whole train wrapped in one more merge with its table removed, landed with no card. The merge hold now finds the pull requests in such a branch and asks when one is RISKY, or when something merged in is no open pull request and not on the default branch.
- **The merge-rule check compares with GitHub's default branch, not this folder's copy:** with an old copy, a pull request that puts back a newer CI change landed with no card, and one that had merged the newer branch asked for nothing. The hold now reads where GitHub has the branch, and says to run `git fetch origin` when this folder is behind. Both this read and a train's members go through REST where GitHub refuses GraphQL, as in a cloud session.
- **Normal trains stop asking for no reason:** a member with two merge bases, a head typed in capitals, and a version numbered again after a newer default branch was merged in no longer show the card.
- **Every reason is named at once:** a refusal for a change to the merge rules now also names a RISKY member, a commit made by hand, another account's pull request and a missing `UAT:` line.
- **More landings are caught:** a fork's `merge-upstream` is on the list no approval covers, and `./hub api` and `./hub repo sync`, git aliases with a capital key or set through `GIT_CONFIG_COUNT`, `xargs -I '{}x'`, API paths filled in beside joined options, and words piped into `xargs gh pr` are refused on Claude Code and Codex.
- **A function that only prints is not refused:** `log() { echo "$@"; }; log "pr merge hold: rows next"` passes.
