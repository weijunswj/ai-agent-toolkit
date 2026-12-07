### Changed

- **`schedule_folder` leaves the programme file reader:** the binding reader and its schema no longer know this retired key, the Task Scheduler folder of the old computer tasks. Every binding writer already dropped it, and no programme file found on GitHub still carries it, so a version 2 programme file that does is now invalid and its error names the key. To fix one, delete the `schedule_folder` line from `.github/toolkit-programme.json`.
