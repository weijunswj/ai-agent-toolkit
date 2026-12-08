### Changed

- **`schedule_folder` leaves the programme file reader:** the binding reader and its schema no longer know this retired key, the Task Scheduler folder of the old computer tasks. Every binding writer already dropped it, and no programme file found on GitHub still carries it, so a version 2 programme file that does is now invalid and its error names the key. To fix one, delete the `schedule_folder` line from `.github/toolkit-programme.json`.
- **A refused turn-on names what is wrong with the programme file:** when the governance setup stops because the programme file would not be valid once turned on (such as a version 1 file holding a key version 2 does not know), it now lists the problems instead of the general not-ready line.
