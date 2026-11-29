### Changed

- A task governance setup files under the programme parent now reaches the controller at its next turn, even when setup ran in another chat: the sweep adds it to the catalogue with the new `SETUP_TASK_FILED` finding in place of `CHILD_ADDED`. It is on the stale-work net and called out at once, so the controller's turn-end owed list names the task. When the task says a setting waits on it, the finding says to put it first in the queue.
- The governance summary no longer offers "say convert done-when rows" while a controller holds the parent: that controller's own finding asks it to convert the rows, and the summary's row says so; typed, those words are not read as a change there either. With no controller yet, the offer stays as before.
