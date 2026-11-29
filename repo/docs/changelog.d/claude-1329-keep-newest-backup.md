### Fixed

- The global rules backup cleanup now always keeps the newest backup folder under `~/.ai-agent-toolkit/backups/global-rules/`, whatever its age. Before, a setup or session-start run that wrote no new backup, after the retention window had passed, deleted every backup there was, including the last good copy of the global rules. Older expired folders are still removed, and folders whose names are not backup dates are never touched.
