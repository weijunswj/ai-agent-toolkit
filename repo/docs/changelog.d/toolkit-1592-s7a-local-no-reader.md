### Changed

- Governance reads a "no" kept in this copy of a repository: a small file inside the clone's own git folder (`.git/toolkit/governance-no.v1.json`, shared by its worktrees), which Git never commits, pushes or clones. Where the default branch has no programme file, it keeps governance off in that clone (rule L1): no question at session start, queued offline turns dropped, and `status` says so. A merged programme file always wins. Nothing writes the file yet; a later release does, from the owner's own "no".
