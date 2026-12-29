### Fixed

- **Taking in a gate's return, and starting a gate, no longer grow slower with the age of the task:** a task that had come back many times asked GitHub about each old commit in a call of its own, up to 74 of them, before it saved anything. They are now asked for together, in a call or two. Each check stays, and an answer that is not complete is asked for again on its own.
