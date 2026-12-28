Title: setup checks every file of an installed copy

### Fixed

- **A damaged Toolkit copy is no longer called current:** setup compared the copy that Codex or Claude Code installed with its source by two lists kept by hand. Files that every session start loads were on neither, so a copy that missed one passed the check while its session start could not run. Setup now names every file that is missing, damaged, left over or unreadable, so a refresh installs it again.
- **Setup names a Codex hooks file it cannot read:** an installed hooks file that was no longer JSON ended setup with a raw error.

### Changed

- **The version bump writes the list of files setup compares:** `installed-files.json` comes from what the code loads, starts and reads, one list for both apps, and nobody edits it. A load the bump cannot follow stops it with the file's name, and CI checks the list on a head that sets a version.
