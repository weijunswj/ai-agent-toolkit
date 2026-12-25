### Fixed

- **Setup no longer waits on a Toolkit step that has finished:** now and then the updater printed "sync complete" and never ended, so setup stopped after two minutes and called the step failed. At its end, Node.js can wait for its own background work for ever. The Toolkit programs that setup, the updater and the session-start rules start now run without that work, so they end with their own exit code. A step that really did not finish is still reported as out of time.
- **A program a step leaves running no longer holds setup up:** a step whose output setup reads, and setup's own work after its questions, are done when they end, also while something they started still holds their output. All they wrote is still read, whatever its size.
- **A hidden address keeps the quote that closes it:** with a folder address whose token has an "@" in it, one command in setup's plan lost its closing quote and could not be run as printed.
- **A run that only looks writes nothing at all:** setup's plan, an explained question and setup waiting for answers made short-lived files in the temp folder, and git could save a newer index in the checkout. They no longer do either.
- **The updater's last lines are not lost on Linux:** an audit larger than a pipe takes at once was cut when the updater ended.
