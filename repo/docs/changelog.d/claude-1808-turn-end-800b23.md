### Changed

- **One parked build per project:** the turn-end check asks the controller to keep one build or plan parked for the whole project, the next in lane order, however many lanes it has and also while every lane is in use. A planner's own next build counts as that one. One reviewer is still parked for each build at work or in review.
- **Parked builds beyond that one are named once, to archive:** never the next one in lane order (a task that cannot start comes last, and none is named where the order is not known), never a reviewer, and never a chat that got its go-ahead, did any work, opened a pull request, was kept by the owner or could not be read.

### Fixed

- **No second review is named while the first is at work:** when a builder hands over a new head during its review, the turn end says once that the review at work needs that head, and names no other review of that pull request. A review that gave its verdict, was stopped or was archived no longer counts as at work, and another pull request of the same builder is still named. A review with no verdict whose chat has not moved for two hours is said once to look dead, and hides no next review.
- **A side chat's turn ends at its own last reply or tool result:** a message the app queued later no longer moves that time, which made a review that was already told to go read as not started.
- **A plain ask to start a review is sent back though a full lane cap stands beside it:** words such as "while the builds run" no longer make it read as going past the cap, and a plain ask behind one that does go past the cap, or joined to it ("then the review", "and wake the reviewer"), is no longer let through with it.
- **The answer to a wind-down yes names what waits at that moment:** a start made since the last turn end is left off, and one refused since is named. When the chat's transcript cannot be read, or only its newest part was, it says so even with no start to name.
