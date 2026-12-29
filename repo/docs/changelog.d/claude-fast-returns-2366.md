### Fixed

- **Taking in a gate's return, and starting a gate, take much less time on a task that has come back many times:** such a task asked GitHub about each old commit in a call of its own, up to 74 of them, before it saved anything. They are now asked for together, one call for each 30 and then one for the merge trains among them, so the task with 74 makes four. Each check stays, and an answer that is not complete is asked for again on its own.
