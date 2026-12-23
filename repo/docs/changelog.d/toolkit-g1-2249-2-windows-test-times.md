Title: faster Windows tests and hook pack rows that hold on a busy computer

### Fixed

- **Hook pack rows on a busy computer:** the rows for a session start that waits for the owner's next message now include the turn end before that message, as every real chat has. Without it, a prompt hook that a computer at full load started late had nothing saved to read, and two of the rows failed there. A new row starts both hooks 5 seconds late and proves the line still comes.
- **Slow hook pack message:** a pack that is only slow no longer says every case passed while a known-bad row still fails. It says no case failed unexpectedly and names those rows.
- **Hook pack guide:** it now gives the measured slowdown of the slowest Linux runner, 1.97 times the usual time for the other families together and 2.26 times for one of them.

### Changed

- **Windows test times:** three test files that ran close to their 120-second budget on Windows start far fewer programs, with every test and every case kept. The Codex hook launcher's inputs share one PowerShell, checked against one start for each, the version tests reset their shared copy in fewer git runs, and the update tests share one sample checkout.
