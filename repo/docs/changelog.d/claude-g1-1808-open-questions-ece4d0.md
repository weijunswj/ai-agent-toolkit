### Added

- **Open questions stay in front of you:** a question a Toolkit controller asks is kept on a list on this computer, with a label of its own such as `Q12` and its choices, until it is answered or no longer needed. Each turn that does not show it whole ends with one line giving the question, its choices and how to reply, and a Needs you list that leaves it out is sent back. The list outlives a compaction, a restart and a new controller chat on the same computer.
- **A bare letter is never guessed:** with one question open, `A` answers it. With more than one open it is applied to none, and the controller asks in one line which you meant. Two questions are the same only when their words, choices and order are the same, and a question that could not be read or kept counts as open. `Q12 A` works while that label names one question.

### Changed

- **A session still at work can be marked with its next check:** `toolkit-owed-check-hook.cjs wait <ref> --because "<reason>" --check <hours>h` keeps a working or parked session off the controller's list until that time, or until it returns, gives a verdict or asks something.

### Fixed

- **Refused starts clear once settled:** a session start refused by its proposal id leaves the waiting list when the app says that proposal is no longer pending.
- **Clean main merges at the review limit:** a pull request with two reviews whose head moved only by clean merges of the default branch is no longer said to need another when GitHub's comparison is slow; git on this computer proves the merges.
- **Assignments match by id:** the turn-end check compares assignment ids alone, so a note after the id on either side no longer lists a launched assignment as never launched.
