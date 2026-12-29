### Fixed

- **A hook script that hides a load can no longer land unseen:** a required test reads every script that a hook reaches with a real JavaScript parser too. Where the hook scope check would miss a load, a start or a data file, the test fails and names the script, the line and a plainer way to write it.
