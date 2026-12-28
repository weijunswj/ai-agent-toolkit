### Changed

- **The hook test pack builds each sample repository once:** 2,688 rows ask for 202 different repositories, and each row used to build its own with five to nine git programs. The first row that needs one now builds it and the others get a copy, so the pack's jobs take less time and no row, host or expectation changes.
- **The Windows hook pack times can be measured after a speed-up:** `measure-hook-pack-times.cjs --faster <run ids>` cuts the older slowest times by what the faster pack's own runs show, and the record names those runs and each share.
- **The Windows hook pack groups fit again:** measured anew and arranged from the new times, every group stays under 90% of its 420 seconds with every family at its slowest, where seven of the 13 did not. `merge-launch` was too long by itself, so the merges Toolkit cannot read are a family of their own, `merge-unread`, with every row unchanged. The number of jobs is the same.
- **A split hook pack family keeps its slow runs:** `measure-hook-pack-times.cjs --split <new family>=<old family>` parts the older times between the two by today's number of cases.
