### Changed

- Governance shows one settings table, the same in `toolkit governance`, at the end of setup and in the setup pull request: What, Description, Status, Recommended and Other options. Your choices come first (Governance, Auto-merge, each with A. CURRENT and the other option), then the MANDATORY rows (Transport Store with B. Change Location, Permissions, GitHub App, branch protection and rulesets, security settings, and Live lanes with B. Change where they are read). Other parts show only while they need something.
- Status is one word, ON, OFF, UPDATED, OUT OF DATE, NOT SET UP, NOT AVAILABLE or NOT CHECKED (could not be read here), with the value or reason after it.
- Setup ends with one line: the cloud workflows run Toolkit main, and the repository's TOOLKIT_REF variable holds them on one Toolkit commit.
