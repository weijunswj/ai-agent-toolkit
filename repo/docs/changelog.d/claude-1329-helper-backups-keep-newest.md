### Fixed

- **Claude Code helper backups always keep the newest:** refreshing Toolkit's helper agent files prunes old backups on every run, even when the helpers are already current and nothing is backed up. Once every backup was past the 7-day window, a quiet refresh deleted them all. Pruning now always keeps the newest backup, whatever its age, and still never deletes a folder whose name is not a real date.
