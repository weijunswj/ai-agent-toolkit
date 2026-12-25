### Added

- **One layout for a merge that waits for you:** while you are away, a merge on the **Needs you:** list has the same parts each time: what it is, how to approve it in this app, what it does, what lands, its checks, known gaps, how to undo it and your testing. Toolkit fills in what GitHub says, with skipped and unfinished checks counted apart from the ones that passed, and leaves a named blank for the rest, and a blank still on the list sends the reply back. `node repo/scripts/toolkit-needs-you-merge-print.cjs <pr> --repo <owner/name>` prints it. A merge you ask for in your own turn keeps its short summary.
- **A changed fact goes into an open question on purpose:** `question reword Q<n>` gives it its new words, with the same choices.

### Fixed

- **What the controller needs from you is no longer dropped as a report:** a line behind your last step that says what is needed, gives a code or a place, or tells you to wait is named to the controller, even when it reads like a progress note. A plain report, how to answer and how to undo a landing still pass without a word.
- **A heading between two steps stays with them:** "**On the phone:**" now stands with each step under it.
- **A step is kept whole:** a merge with a full summary is no longer cut at 1,000 characters, and a later copy that says less is named with all the words you saw before.
- **A question comes back as you first saw it:** its words, each choice with its reason and the pick are shown again unchanged, and a shorter copy never takes its place. One too long to keep is named, never cut. One the controller saves by hand (`question add`) keeps its reasons, its pick and its other lines too.
- **A kept step that says more than the task's own record** is shown in full before it closes with that record.
- **A gate chat parked on another computer** no longer hides that its task has no start recorded here.
