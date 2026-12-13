### Fixed

- **A held closed-PR watermark is now reported:** in an organisation's repository run only by the cloud sweep, the GitHub login is never read, so the sweep kept the closed-PR watermark before every person's close it could not judge, read more closed pull requests each pass, and said nothing. A complete pass that keeps the watermark for that reason now raises one `PR_SCAN_HELD` finding on the parent; its report names the held watermark, the pull requests it could not judge and why the login is unread. Running refresh from the controller's own computer, signed in with gh, judges them, moves the watermark and resolves it.
- **A test now proves the watermark still moves while the login is unread:** a pass that cannot read the login still moves the watermark past closes it can judge (a bot's, or one its task already records); no test checked that before, so code that held it for every close passed.

### Older copies must update

- **Governed repositories raise min_toolkit to this release:** it adds the finding code `PR_SCAN_HELD`, which older copies refuse.
