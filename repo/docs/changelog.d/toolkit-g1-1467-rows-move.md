### Added

- **Finished rows leave a full task page by themselves:** once a task page holds 55,000 characters, its ticked DONE WHEN rows move word for word to a comment on the same task, at the next sweep or row command. The page keeps one line with their count, their numbers and a link to each comment, and they still count as done everywhere. A row leaves the page only after its copy was read back from GitHub; open rows, rows an open pull request names, dropped rows and rows moved to another task stay. `row-write --untick <number>` opens a moved row again, and the lookup finds it in its comment. A blocker on a row reads met once that row is ticked, on the page or moved off it. A page whose rows cannot be moved is named and left as it is, and every other page goes on.

### Changed

- **The owner agrees before a queue number changes:** the controller gives a new task its first number by itself, and changes a number an open task already has, `--shift` included, only after the owner agreed, with that agreement named in `--reason`. The controller file, the delivery contract, the reconciler skill and the `number` command's help all say so. The messages that offer `--shift` say it too.
- **The rows-unticked finding no longer says numbered rows move:** only a page whose rows show no numbers counts them by place.

### Older copies must update

- **Governed repositories raise min_toolkit to this release:** finished rows start moving off full task pages only once `min_toolkit` reaches `MOVED_ROWS_READERS_SINCE`, since an older copy would not count the rows behind that line.
