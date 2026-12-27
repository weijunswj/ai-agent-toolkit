### Fixed

- **A build's unsaved work is no longer passed over:** the controller's list and `gone <assignment>` now also name a commit that is in the repository on no branch, unless the build's own branch holds a later rewritten copy of it; work committed after the last look; a folder git moved; a build whose memory file was damaged; and a closed build whose record was dropped after 30 days, whose last look came before its close or that no look ever finished on. A commit let go because of a rewritten copy is named with that copy.
- **A build on a drive that is not there has an end:** its branch in this repository is named, it leaves the list once `origin` holds its commits, and `gone <assignment> --drive-lost` ends it where the drive is gone for good. It is named again if the drive comes back.
- **The unsaved-work check answers inside the app's limit:** a Git that hangs is ended for certain, and after a call the hook keeps to 5 of the 10 seconds, so a slow start of the shell and Node still fits.
- **Every builder's folder gets its turn:** a folder that was read with only the seconds another one left, and did not finish, goes first the next time.
