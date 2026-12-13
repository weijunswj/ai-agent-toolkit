### Fixed

- **A merge no longer runs on Codex when the merge hold stalls:** a `gh api` merge, `gh repo sync`, a gh alias, a connector's merge or auto-merge tool, or a session brief or scheduled prompt that mentions merge was checked in the hook's own process, so a merge hold that never finished loading let it run at Codex's 120-second timeout. Each merge route the merge hold reads is now checked in the hook's own timed node process and refused if that does not answer in time. The Terminal panel tool (`mcp__terminal__run_in_terminal`) is screened as a shell too.
- **`gh.exe` pull request commands are screened on both hosts:** the quick screens matched `gh` only when a space followed it, so `gh.exe pr create`, a full path to `gh.exe` or a quoted one ran when the attribution guard stalled. The gh word is now read as the git word is.
- **An upper-case script name no longer skips the gate chat check:** a planning or build chat's `PROGRAMME.CJS bind` or `Toolkit-Store.cjs save` for another job, which Windows runs as the same script, is read and refused like the lower-case name.
- **The merge hold's failure screen reads a tab, line break or form feed as a space:** when the merge check loads but fails, `git<TAB>push` or `gh<FF>api` is read as the push or merge it is (PowerShell splits words on a form feed).
- **Hook design text matches the brace budget:** each reading pass over a command has one brace budget, shared by its nested reads, rather than one for the whole command.

### Changed

- **Windows hook pack groups rebalanced:** `merge-auto` and `merge-launch` moved from the fault group to the attribution group, so the fault group's new stall rows stay inside its 420-second budget.
- **Linux hook pack groups rebalanced:** `issue-closure` moved from the fault group to the other Linux group, so the fault group's new stall rows stay inside its 360-second budget.
