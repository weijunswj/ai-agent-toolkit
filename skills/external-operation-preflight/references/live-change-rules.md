# Live-Change Rules

Rules for live changes on outside systems that the checker does not model as fields. They apply to every plan, whatever its environment.

- **Pausing a trigger** is its own live change, with before and after read-back.
- **Host resizes** read capacity before and after; new headroom stays unassigned.
- **SSH:** for work inside a host, `ssh` with the owner's own keys comes first; an app-connected remote session only when SSH cannot do the job, recording the route it uses. No SSH broker.
- **Backups and restores** follow [the backup and recovery contract](backup-and-recovery.md).
- **Multi-step changes** go in [stages](staged-change.md), one plan and approval each.
- **New production revisions** follow [release UAT](release-uat.md).
