### Fixed

- **How many lanes are free has one answer:** a start, `show --queue`, a dry run and the check at the end of a turn now count the lanes in the same way. A landing step under way holds its lane for all of them.
- **A start that waits for your next message takes its lane:** the end of a turn counted that lane as free and named one task too many. It now says how many lanes are in use and how many a waiting start takes, and a start you let go gives its lane back. A wait the controller recorded for free lanes holds while the free lanes and the waiting starts stay the same.
- **A start newer than the last full look counts at once:** its lane is taken and its task is not named as new work, and a task nobody works on any more can be picked again.
- **A pull request another unfinished task made is that task's work:** a task that only tracks it no longer reads as waiting for its review or its landing, and keeps its place in the queue. A row that such a pull request settles is not counted as left to build: where every open row of a task waits, its line says so, for example `row 2 waits for PR #70 of #31`, and the task is not offered as the next one.
- **A dry run judges each step on what the steps before it left,** so two starts for one free lane show the second as refused.
