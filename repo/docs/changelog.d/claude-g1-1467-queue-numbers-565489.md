Title: one fixed queue number per open task

### Added

- **Every open task keeps one fixed queue number:** work is taken by it alone, 1 first. Only the controller gives or changes one, with `programme.cjs number --set <task>=<number>[,...] --reason <why>`, which records why; `--shift` moves the tasks in the way to the next number free. No sweep, refresh, setup or takeover ever sets one, and two open tasks never share one. A holder order takes `number` too.
- **A missing or shared number is always caught:** the new finding `QUEUE_NUMBER_DUE` names every open task with no queue number or a shared one, with the command that sets it. The sweep raises it, and the once-a-day controller check (`queue-numbers`) and the controller takeover each read the live task list themselves with `programme.cjs number --check`, so a missed sweep hides nothing. A takeover reads `claimed, not done yet` while it is open.

### Changed

- **The programme page shows numbers in order:** tasks are listed by status and, inside each status, by queue number; every open task shows its number, blocked ones too. A single row drawn on a write now draws the whole Queue # column from the same read, so a status no longer shows 1, 4, 2.
- **Free slots take the lowest number that can start:** `show --queue`, the next pick, the free-lane line and the build slot line agree, with no priority, size or status ahead of the number. A task that cannot start is skipped and keeps its number, a running gate is never stopped, and a lane still goes back to its own task.

### Removed

- **Priority, size, last and the hand order are gone:** the `priority`, `size` and `last` fields, the `move` patch and the `ORDER_TIE` finding no longer exist. The first sweep after the update takes the old fields away, and with them every automatic order: a governed repository's controller then gets `QUEUE_NUMBER_DUE` and places each open task once.

### Older copies must update

- **Governed repositories raise min_toolkit to this release:** it adds the finding code `QUEUE_NUMBER_DUE` with its `diagnostics`: `missing`, `shared`, `number` and `issues`, and a task with no queue number is stored with `order` 0; older copies refuse the code or sort by fields that are gone.
