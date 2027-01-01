### Fixed

- **How many lanes are free has one answer:** a start, `show --queue`, a dry run and the check at the end of a turn now count the lanes in the same way. A landing step under way holds its lane for all of them.
- **A start that waits for your next message takes its lane:** the end of a turn counted that lane as free and named one task too many. It now says how many lanes are in use and how many a waiting start takes, and a start you let go gives its lane back. One start refused twice, under two titles, takes one lane. A wait the controller recorded for free lanes holds while the free lanes and the waiting starts stay the same.
- **A start newer than the last full look counts at once:** its lane is taken and its task is not named as new work, and a task nobody works on any more can be picked again.
- **A pull request another unfinished task made is that task's work, from the moment it opens:** a task that only tracks it no longer reads as waiting for its review or its landing, and keeps its place in the queue. A row that such a pull request settles is not counted as left to build: where every open row of a task waits, its line names that pull request and the task it belongs to, and the task is not offered as the next one.
- **A review that passes makes its landing due at once:** the end of the same turn names that landing first, and the controller's to-do list follows what was just recorded.
- **A finished pull request holds only the next build of the task that made it,** or of the task that tracks it where no maker is known. While it is being landed it takes its maker's lane, whichever task tracks it.
- **A dry run judges each step on what the steps before it left,** so two starts for one free lane show the second as refused.
