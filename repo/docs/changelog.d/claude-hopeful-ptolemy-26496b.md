### Fixed

- **The shard timing run keeps its folder when it cannot be sure of it:** its clean-up could take away an edit that a person made in the run's temporary folder, when git was told to skip that file or when the look for edits failed. The folder now stays in both cases, and the run says why, in git's own words where git gave some.
- **Setup names the real reason when it cannot update your own clone:** it said that your clone had commits that are not on GitHub whenever git could not move it forward. It now says so only after git confirmed it, and else gives git's own words. A clone on no branch and a branch that could not be read are told apart.
- **The update report tells of a branch switch:** when the updater moved the Toolkit folder from another branch to main, the report could say that nothing had changed, also when the update then stopped. It now names the old branch and the commit the folder was on before, whether the update then finishes or stops.
