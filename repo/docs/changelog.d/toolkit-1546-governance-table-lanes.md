Title: The governance table is numbered and reads what is really on

### Added

- **Every row of the governance table has a number:** in `toolkit governance`, setup's last step and the setup pull request alike. Say `change 1.7`, or `1.7 B`, to change a row; a row keeps its number when another is hidden, and a wrong number is refused in plain words.
- **A controller takeover reads the governance table:** once it has claimed, it reads every row live, owes the rows the controller fixes, and asks anything that needs your yes at the end of its message. With governance off it checks only that off is real, and asks you once where GitHub disagrees. A takeover cut off during that read loses nothing: the same command without `--apply` shows the table and what is owed again.

### Changed

- **Live lanes counts gate chats:** it is the most planning, building and review chats working at once, with no cap by default. Chats that are parked or waiting for you, and the controller, do not count. A cap you set stays. At the cap a finished build's review goes before a new build, and nothing running is stopped.
- **Recommended says what to do:** CURRENT where a row is fine, UPDATE, SET UP or CHECK AGAIN where it is not.
- **Your own steps come below the governance table,** each with its command: the status line, the table, then everything you have to do as the last thing shown. The last line, in bold, says what to do next, on every setup and governance screen. The note on holding a repository on one Toolkit commit is in the docs now.

### Fixed

- **A row says ON only when it was read as working now:** Auto-merge checks that GitHub allows it and runs its workflow, Cloud workflows and Guards check that GitHub has them switched on, and GitHub App goes by the last finished cloud sweep, with its date. Where your choice and GitHub differ the row says so, and a row that could not be read says NOT READ.
- **Setup's last screen no longer says it is finished while something is outdated:** it lists each item with who fixes it, and asks its question there. Step 5 now turns on allow auto-merge whatever the checkout holds.
- **Live lanes can be changed from the table straight away:** it no longer needs a controller takeover first.
