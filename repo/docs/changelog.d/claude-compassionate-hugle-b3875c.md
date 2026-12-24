### Fixed

- A lock left by a Toolkit session that crashed no longer holds back Toolkit updates when another program has been given that session's process number: after ten minutes Toolkit checks that the program is still the one that took the lock. An update lock whose session still runs is kept, however long it takes.
- A Toolkit update waits for a session that is still reading Toolkit's files after two minutes, instead of moving them under it. If it is still reading 15 seconds later, the update runs at the next session start. Where the computer cannot say whether that session still runs, the update goes on, as before.
- When the Claude command is a Windows `.cmd` file, setup ends the program behind it too, so an update that hangs cannot still act during the reinstall. If setup cannot end it, or cannot look for it, it stops and says so. A helper that a program behind the wrapper started, and left running when it ended by itself, cannot be found.
