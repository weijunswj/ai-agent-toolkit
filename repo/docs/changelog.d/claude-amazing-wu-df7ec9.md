### Added

- **A build's work no longer sits on one computer unnoticed:** a builder whose commits or files are not on GitHub is told after 90 minutes, and asked once when its turn ends with work 30 minutes old or more. It gets one line that runs the personal-data check and then pushes. A file left out on purpose is asked about once, with how to have git ignore it. A save beside an open pull request starts no checks.
- **The controller sees what is not saved:** each open build whose work has been on this computer alone for two hours is listed at the end of its turn. A folder that is gone or could not be read is named as not read, never taken as saved, and work already known to be there stays listed until it is saved.

### Fixed

- **A save is never taken for a checked version:** a pull request whose last commit asked GitHub for no checks no longer reads as "every check finished" or "all passed", never merges by itself, and is not sent for review while its builder is still at work.
- **Codex on Windows passes on what the turn-end check says:** its starter script used to throw the text away.
