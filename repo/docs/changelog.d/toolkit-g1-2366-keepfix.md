### Fixed

- **Evidence store, half-done merges:** a conflict that somebody solves in the instant before `sync` cancels a half-done merge is no longer written over when it was not staged. `sync` stops and names the file, and the text and the merge stay as they are.
