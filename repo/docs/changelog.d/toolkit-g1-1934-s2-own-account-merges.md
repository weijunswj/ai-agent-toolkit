Title: task auto-merge and re-bumps stay on the signed-in account's own pull requests

### Changed

- **Task auto-merge lands only the signed-in account's own pull requests:** with task auto-merge on, the merge hold now reads which GitHub account is signed in and merges with no card only a pull request that account (or a bot) opened. A pull request another account opened, or any while the signed-in login cannot be read, needs the user's typed approval or a tap on Toolkit's merge card, and the refusal names both accounts. A proved Toolkit refresh lands as before, and repositories without governance are judged as before with no login read.
- **Re-bumps touch only the signed-in account's pull requests:** `toolkit-rebump-prs.cjs` now re-bumps only pull requests the signed-in account opened unless `--authors` lists others, and refuses, re-bumping nothing, when the signed-in login cannot be read.
