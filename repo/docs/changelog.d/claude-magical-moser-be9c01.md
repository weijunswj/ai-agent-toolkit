Title: a description edit reuses the passed run, and speed checks count work

### Fixed

- **A pull request title or description edit reuses the passed Validate run again:** GitHub cuts a job name at 100 characters, and the long hook pack group names were looked up in full, so no earlier run could be reused and every edit, the sweep's own status block included, ran the whole hook pack again. The groups now have short names (the first family and how many more), and the CI check fails when any job name a light run reuses would pass 100 characters.
- **The slow-CI note no longer calls a job unsharded when it only waits for other jobs:** the CI check-up takes a job as a wait only when every command it runs is one, so a script that waits and then does work of its own, loads the repository's own files or cannot be read in full is still reported. Toolkit's own waiting job now runs a script that loads nothing else.
- **A recorded wait on lopsided shards holds its 24 hours:** the turn-end check gives each slow-CI finding its own entry, named by the job and not by its minutes or its slowest shard, so new numbers no longer ask again, and a new slow job still shows.

### Changed

- **Toolkit's own speed tests count processor work, not time on the clock:** a busy computer can no longer fail them. Each side is weighed until the clock's steps cannot decide, or for 8 seconds of work, so a reader that really is too slow still fails.
