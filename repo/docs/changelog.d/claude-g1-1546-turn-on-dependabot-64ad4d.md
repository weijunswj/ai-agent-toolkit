### Fixed

- **Dependabot can update its own pull requests again:** the "Toolkit: no force pushes" ruleset now leaves out Dependabot's own branches, which it force-pushes to rebase or recreate a pull request. Every other branch stays covered, and nobody can bypass it.
- **An older ruleset that stops Dependabot is repaired:** the governance check and the governance table show it as drift, and the settings question offers to leave Dependabot's branches out. Toolkit's own ruleset is also repaired when a turn-on finishes. The repository's own ruleset changes only after the question names it and you say yes. Only the list of branches is written, and everything else is read back unchanged.
- **Governance can be turned back on after a turn-off that left a programme file:** a merged programme file that turns governance off is now treated like a fresh repository. Setup asks for the evidence store, makes the parent issue and prepares one pull request that replaces the file.
- **A part-installed plain-text check no longer blocks a turn-on:** when the checkout has the check's settings but not its script or workflow, the setup pull request adds the missing files.
- **The "not ready" line names the cause:** when a turn-on pull request cannot be prepared, the line says which file or read stopped it and how to fix that, and no longer sends the agent back into the same step.

### Older copies must update

- **Governed repositories raise min_toolkit to this release:** the "Toolkit: no force pushes" ruleset now excludes `refs/heads/dependabot/**/*`. An older copy reads that as no ruleset and would add the old one back, which stops Dependabot again. It also adds the finding code `RULESET_BLOCKS_DEPENDABOT`, which older copies do not know.
