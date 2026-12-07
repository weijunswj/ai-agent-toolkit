### Removed

- **Old scheduled tasks are left to you:** `remove toolkit` no longer looks for or removes old Toolkit scheduled tasks, and it makes no Task Scheduler call. To delete leftovers, open Task Scheduler and delete the tasks in Toolkit's folder (for example `\TOOLKIT\`) by hand.
- **Setup:** setup no longer reads the old task record or prints a `Scheduled tasks:` line.
- **Remove Toolkit options:** `--include` is gone, since there is no task to name.
- The old task cleaner, the old task record module and an unused programme lock wrapper are deleted, with their tests and the hook pack's old task record fixture and rows.
