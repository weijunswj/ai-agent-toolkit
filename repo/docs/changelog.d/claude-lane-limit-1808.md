### Added

- **Finished work keeps a lane:** while a finished pull request can go on towards landing and has no lane, a new plan or build no longer takes the last free one. The refusal names the pull request and what it is at now. All that can land in one merge train keep one lane together, and one that waits only for the owner, is a draft or has its landing finding set aside with a reason keeps none. While `main` is red no lane is kept, so the build that repairs it can start.
- **Landing steps wait for a free lane too:** a short look, a fix round that takes main in, a version bump, `toolkit-rebump-prs.cjs --apply` and a merge train built, joined, caught up or changed by `eject` are refused while every lane is in use and their landing holds none. Each says what holds the lanes and where the next free one goes. A merge never waits for a lane, and neither does a step of a landing that holds one. Where the lanes, the settings or the open pull requests cannot be read, a landing goes on and says so.

### Fixed

- **Open pull requests are read at the start:** a start that needs a lane, and `show --queue`, now ask GitHub for the state of every open pull request, so one that main has moved past, or that a landing step has just pushed to, is counted as it is now. GitHub is asked only when the answer can depend on it, and the whole read stops after 4 minutes and says it ran out of time.
- **Work that goes on asks for a lane:** `reopen` and `return --verdict REOPEN` are refused at a full limit when their task's lane has gone to other work.
- **The same next work everywhere:** a refused start, `show --queue` and the turn-end check name the same tasks in the same order, landings first. With the top task at work they also name the next one, and a task whose slice has just started is still offered for its other slices.
- **Two finished pull requests of one task:** where they cannot land together, each is now named and counted as a landing of its own.
- **A shared lane is said:** a task whose pull request rides in a merge train that another task holds the lane for shows `shares 1 lane` on the programme page, no longer `0 lanes`.
