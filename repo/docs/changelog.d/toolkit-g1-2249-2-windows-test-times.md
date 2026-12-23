Title: faster Windows tests and a hook pack that holds on a busy computer

### Fixed

- **Hook pack on a busy computer:** the pack now starts and times hooks on a thread of their own. It used to do that on the thread that also builds each row's sample repository, so at full load a hook that had answered in time could be reported as stopped at its timeout, and its row failed for nothing.
- **Hook pack runs that lose an answer:** a run that did not get an answer for every case is now red and says so. A hook that could not be started used to count as a silent hook, a known-bad row whose answer was lost counted as still failing, a lost answer counted as proof against an older commit, and a run that ended early or had no case on the named host passed.
- **Hook pack rows for a waiting session start:** they now include the turn end before the owner's message, as every real chat has. A prompt hook that starts late reads only what that turn end saved, so without it these rows failed when the hook started 5 seconds late.
- **Slow hook pack message:** a pack that is only slow no longer says every case passed while a known-bad row still fails. It says no case failed unexpectedly and names those rows.
- **Hook pack guide:** it now gives the measured slowdown of the slowest Linux runner, 1.97 times the usual time for the other families together and 2.26 times for one of them.

### Changed

- **Windows test times:** three test files that ran close to their 120-second budget on Windows start far fewer programs, with every test and every case kept. The Codex hook launcher's inputs share one PowerShell, checked against one start for each, the version tests reset their shared copy in fewer git runs, and the update tests share one sample checkout.
