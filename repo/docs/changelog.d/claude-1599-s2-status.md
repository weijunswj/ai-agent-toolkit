### Added

- `programme.cjs status --issue <n>[,<n>...]` or `--open` prints, read-only and with no `--controller`, each task's board status and wait, its DONE WHEN rows ticked out of all (rows that say `moved to #<n>` counted apart), the next step, the latest owner record and the newest comment, each with its link. On the real programme parent it reads 61 open tasks in about 33 seconds.

### Changed

- The controller answers any status, progress or what's-left question from `programme.cjs status`, never from row counts alone.
- Follow-ups stay on their task: every review finding is fixed now, becomes a row on the same task (at most 3 after the plan is confirmed, a 4th goes to the owner), is accepted as a rare or theoretical risk, or becomes a new task only for another area, its own design, an outside blocker or a closed task. The polish child takes only leftovers from closed tasks. The delivery contract holds the rule; the gate, controller and governed rules point to it.
- The rules, docs and skills no longer describe the old Now and Later queue bands; a stopped controller step never sets a started task back to planned.
