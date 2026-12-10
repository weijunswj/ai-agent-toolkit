### Added

- **A landing step auto mode refuses is answered on its retry:** when Claude Code's auto mode refuses a merge, a merge train `land` or a refresh `--land-refresh`, Toolkit's governance hook notes it (the new `PermissionDenied` hook) and tells the agent it may try again; the retry gets Toolkit's merge card for a merge, or the exact allowed command for a land step, instead of the same refusal. The owner taps Merge instead of typing the merge line.

### Changed

- **Landing commands match the owner's allow lines:** every landing step Toolkit prints for an agent (the merge train's `find`, `join`, `land` and landed-check lines, the turn-end owed check, the landing route, the refresh land line) names the installed Toolkit copy by its absolute path, run alone, built from the same permission rows the allow lines come from. Text kept on GitHub names `node <Toolkit>/repo/scripts/...` instead of the checkout's `repo/scripts/...` path.
- **Auto-merge landings name the eligibility check first:** a lone ready pull request, a programme-update pull request and the turn-end landing step each name `toolkit-auto-merge-eligible.cjs` for the exact head before the merge, and merge only on exit 0. A train's merge step is the exact `gh pr merge <number> --merge --match-head-commit <full commit>` shape, without `--repo`.
- **A programme update behind main is brought up to date first:** `toolkit-governance.cjs programme-update` updates an open update pull request that is behind its base before naming it ready, or says to run `gh pr update-branch` when that fails.
