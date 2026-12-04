### Fixed

- The plain-text check and its installer refuse settings whose `baseline` path leaves the repository (`..`, an absolute path or a drive letter), so neither reads nor writes a baseline outside it.
- The governance summary shows the Cloud workflows and Guards rows as ON when every copy is in place, as the other parts do, instead of leaving them out.
- Where the summary's settings question adds Toolkit's protected default-branch ruleset, the Security settings row no longer lists the same protection, or allow auto-merge that waits on it, to change by hand: they show as drift that yes fixes, and the question names allow auto-merge among its effects.
- After an answer to the governance summary (its programme file or settings question, or the auto-merge switch), the reply restates every step still left; a question still open is asked again by the summary, with its own reply ticket.
- A Toolkit pull request the summary names or an answer prepares (a programme file update, Toolkit's refresh pull request, the auto-merge switch) goes to its merge summary and Toolkit's merge card in the same chat: the agent waits for its checks, runs the merge through the merge hold, then shows the summary again. The owner's step says so instead of asking them to merge it and say toolkit governance.
