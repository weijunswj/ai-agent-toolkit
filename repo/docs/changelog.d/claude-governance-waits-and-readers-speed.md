### Fixed

- **Dependency auto-merge on GitHub Free:** on a private repository where GitHub Free does not enforce default-branch protection, dependency auto-merge is now not on the plan instead of drift, so no session start says the settings have drifted every time. The summary still names it as not available there, and the finish lists it with what GitHub Free does not offer.
- **Required checks not merged yet:** after a yes, allow auto-merge waiting for this working tree's required checks to be merged is held for the controller, as the summary already says it, instead of a failed run that says to try again.
- **Protection drift not read yet:** the protection row from the background check now says refresh governance shows it once it can read GitHub, like the security row, instead of promising a fix it may not offer.
- **Faster version and readers-first checks:** the version check reads its base files in one git run, and the readers-first check keeps the base's readers gates with the base files it already keeps, so the readers-first table test runs well inside its time budget.
