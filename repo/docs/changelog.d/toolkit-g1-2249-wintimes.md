### Changed

- **The hook test pack builds each sample repository once:** 2,688 rows ask for 202 different repositories, and each row used to build its own with five to nine git programs. The first row that needs one now builds it and the others get a copy, so the pack's jobs take less time and no row, host or expectation changes.
- **The Windows hook pack times can be measured after a speed-up:** `measure-hook-pack-times.cjs --faster <run ids>` cuts the older slowest times by what the faster pack's own runs show, and the record names those runs and each share.
