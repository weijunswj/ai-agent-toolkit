### Fixed

- The controller's turn-end owed check now stops the turn again once a day, in the same chat, for each owed item still unanswered (never acknowledged, disposed or done). Before, a finding never answered stayed silent for the rest of a long chat after its one stop. A finding acknowledged past its due time still stops once.
- A merge held for the owner's OK is now its own step waiting on the owner, shown at once as "merge OK owed" with its pull request, also after the merge-time main merge and version bump moved its head. It is no longer folded into a test owed on the same task, which stays quiet until its Toolkit version is installed. Older Toolkit copies read it as a plain decision.
