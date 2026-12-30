### Fixed

- **Hook pack check:** a line under `## Pack changes` that does not count is now named with its true reason, also where it is a guard, explains a changed row, or stands under a second heading. Bold, a list sign and code marks no longer decide whether a line counts.
- **Reasons for `none`:** the hook pack's README lists every reason a `none` line may give, in one place. The refusal, the changelog note's README and the review rule point there.
- **Windows hook scripts:** a fix in a script that Codex setup starts as a hook on Windows now owes a row or a reason, like any other hook file. The scripts are read from the list setup itself writes.
- **False merge trains:** a pull request whose description lists a merge train, but whose branch holds any other work, is now asked like an ordinary one. So is a branch whose commits cannot be read.
- **Hook pack rows:** rows of the base that stand in a file whose name has a letter beyond ASCII, a quote or a tab are no longer left out when a removed or changed row is looked for.
