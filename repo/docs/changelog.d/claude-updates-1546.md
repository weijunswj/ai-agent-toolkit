### Fixed

- **A session start that was cut off no longer stops a computer's Toolkit updates:** closing the app at the wrong moment could leave a half-written record of the last update check, or no update folder at all. From then on every session start skipped its update, in both apps. The next start now goes on from the last whole copy, keeps your settings and says so in one line. With no whole copy left it makes a new record for the Toolkit folder and says that your settings are back at their defaults.
- **An update by hand no longer runs out of time on a busy computer:** `--repo-update-now --write` ran a long list of tests that a session start does not run. Both now run the same short check, with the same time for each part, and CI still runs every test before a release.
