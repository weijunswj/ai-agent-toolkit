### Fixed

- The plain-text check and its installer refuse settings whose `baseline` path leaves the repository (`..`, an absolute path or a drive letter), so neither reads nor writes a baseline outside it.
- The governance summary shows the Cloud workflows and Guards rows as ON when every copy is in place, as the other parts do, instead of leaving them out.
- Where the summary's settings question adds Toolkit's protected default-branch ruleset, the Security settings row no longer lists the same protection, or allow auto-merge that waits on it, to change by hand: they show as drift that yes fixes, and the question names allow auto-merge among its effects.
