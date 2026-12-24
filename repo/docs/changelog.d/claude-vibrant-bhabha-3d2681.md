### Fixed

- **Claude plugin setup no longer warns about a command that did end:** when an install or update ended while a slow plugin list ran past setup's time limit, setup could still warn that it "did not exit cleanly". It now takes notice of that end first. A command that is still running, or that ended with an error, is still warned about.
