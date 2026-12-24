### Added

- **Your own steps stay in front of you:** a step a controller names on its **Needs you** list, such as a sign-in, is now kept on this computer and shown at every turn end until it is closed. It survives automated turns, a compaction and a controller takeover. The controller closes it, puts it aside or brings it back with `step close`, `step wait` and `step ready`, and a list that leaves an undone step out goes back once. A step keeps everything it says, its command included, and one the programme already holds is shown once.

### Fixed

- **Work put off only for a wait that holds it:** a second acknowledgement of a stale next step, or a dispose of unticked rows or a stale board row, no longer goes through on a blocker that holds another row or only the owner's test, or that waits for a far-off day or release. The refusal says what the blocker holds and what the finding asks for.
- **An old answer no longer hides newer work:** on a task with several jobs, a stale next step comes back as new once every step was up to date since the answer, whichever job's step was set last.
- **Each pull request listed once:** the unticked rows finding no longer names one pull request several times, nor leaves others out for the copies.
- **A rows line behind marks is named:** one in bold, a list, a quote, a code block or behind other marks is said, with its comment's link, to be a line that does not read.
- **Two controller writes close together:** the programme page's row of the first one is drawn too, instead of staying old until the next pass, and a row that was not drawn is named.
