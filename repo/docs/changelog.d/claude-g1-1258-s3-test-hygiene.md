### Fixed

- **Launch test cleanup on Windows:** the process-launch test now retries removing its temp folders for up to 10 seconds when Windows still holds a just-run exe, instead of failing the test file and leaving the folder behind. A test holds the exe open from another process to prove it. The retry is its own loop, because Node 24's built-in retry gives up on a held file at once.
- **Slow-CI test stays out of the home folder:** the slow-CI line test no longer writes reader tokens, session-rules records or turn-end state in the real home folder. Every case gets its own fixture home and state folder, and the file runs against an empty stand-in home that fails any case that reads or writes there.
