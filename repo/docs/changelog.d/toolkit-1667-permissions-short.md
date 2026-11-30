### Changed

- `toolkit permissions` now prints a short form by default: one line naming each settings file with its missing and old Toolkit lines, the owner's one `--apply` command only when it would change something, and an offer of the details. `--details` prints the full table, permission blocks and guard list as before, and the setup skill shows them only when the owner says yes.
- The short form's counts and the session-start and governance permission lines now come from one shared read of the settings files.
