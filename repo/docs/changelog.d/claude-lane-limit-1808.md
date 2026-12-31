### Added

- **Finished work keeps a lane:** while a finished pull request can go on towards landing and has no lane, a new plan or build no longer takes the last free one. The refusal names the pull request and what it is at now. All that can land in one merge train keep one lane together, and one that waits only for the owner keeps none.
- **Landing steps wait for a free lane too:** a short look, a fix round that takes main in, a version bump and a merge train built, joined, caught up or changed by `eject` are refused while every lane is in use and their landing holds none. Each says what holds the lanes and where the next free one goes. A merge never waits for a lane, and neither does a step of a landing that holds one. Where the lanes, the settings or the open pull requests cannot be read, a landing goes on and says so.

### Fixed

- **Open pull requests are read at the start:** a start that needs a lane, and `show --queue`, now ask GitHub what is left of each finished pull request, so one that main has moved past since the last update is seen.
- **The same next work everywhere:** a refused start, `show --queue` and the turn-end check name the same tasks in the same order, landings first. With the top task at work they also name the next one, and a task whose slice has just started is still offered for its other slices.
- **Two finished pull requests of one task:** where they cannot land together, each is now named and counted as a landing of its own.
- **A shared lane is said:** a task whose pull request rides in a merge train that another task holds the lane for shows `shares 1 lane` on the programme page, no longer `0 lanes`.
