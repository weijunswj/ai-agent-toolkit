### Added

- **Landed check:** `node repo/scripts/toolkit-landed-check.cjs --pr <n>` reads main's push checks at the commit a merged pull request landed as, waiting up to 45 minutes (`--wait`) for the required checks to finish. It exits 0 green, 1 red or not finished, 2 not merged or unreadable; a red main names each failing job, its failing steps and the `gh run view <run> --log-failed` line. With no required list it leaves out a check whose runs were all skipped. It works for a train or a pull request that landed alone.
- **Merge train landing steps name the landed check:** `land`'s merge step starts the landed check as one background wait and reports a red main the same turn, before the next train or merge lands on it; the auto route's notice says main's result.
- **`MAIN_RED` sweep finding:** a failed required check at the default branch's head, bound to that head, called out at once, never disposed, and cleared once main's head checks stop failing. A read of main cut short holds it, and a `LAND_DUE` or `TRAIN_BOARD_DUE` raised beside it says main is red. It backstops landings whose landed check was missed and merges outside a train, once the binding's `min_toolkit` reads it.

### Fixed

- **Merge train recovery steps:** for an open pull request inside an open train's member, `join`, `land` and a rebuild of that train print the step that boards it (find for it alone, add its entry to the train's manifest, rebuild that train with `--out` writing the manifest back), where the old `find --pr <members>,<it>` line looped back to join. A stacked build no longer tells a pull request the train below does not list that it lands with that train.
- **Merge train `land` and `join` count a row ejected before boarding by its live head:** one whose head moved inside a member refuses, named as listed as ejected, so GitHub never marks it merged uncounted.
- **Merge train restore check reads the tree:** a pull request built on an ejected head boards only while main holds that change again, not once a restore commit merely exists on main.
- **Join refusal wording:** a joiner inside a member ejected after boarding is told to rebuild the train without that member, with `--out` writing the manifest back.

### Older copies must update

- **Governed repositories keep min_toolkit at the readers-first release or later:** this adds the finding code `MAIN_RED`, which copies from the readers-first release on read as a code they do not know; the sweep raises it only once the binding's `min_toolkit` reaches that release.
