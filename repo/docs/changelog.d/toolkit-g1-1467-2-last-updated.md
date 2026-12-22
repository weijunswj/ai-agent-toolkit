### Changed

- **Last Updated moves only when a task is worked on:** on the programme page, a task's Last Updated time now moves only when a gate starts, returns or is reviewed, a pull request opens, gets a push, merges or closes, or a UAT result comes in. Comments, decision and rows records, row ticks, blockers, releases, lifecycle changes and next actions no longer move it, since agents post with the owner's account. The page's order line says in plain words what the column means.
- **One time on every drawing:** the full pass and the single-row paint read Last Updated from the task's record alone, so they always show the same time. A time an older drawing left on the page is corrected to the task's last real work, never kept and never set to now.
- **Quiet tasks age from their last real work:** the 24-hour `WAIT_AGED` finding counts from the same time, so a comment no longer holds it off.
