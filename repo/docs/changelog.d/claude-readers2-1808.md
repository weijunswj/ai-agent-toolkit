### Fixed

- **A task closed while governance was off stays closed, however the programme file was turned off.** A turn-off that reached the default branch through another branch, or by a push with an old commit, could sort before the first turn-on, so such a task was reopened. A version for which GitHub names no landing time now counts by the first landing that holds it, and a task is reopened only when it closed after governance is known to be on.
- **Governance that came in through two branches is no longer read as off for good.** The file on the default branch says whether governance is on now, so tasks closed later reopen again.
- **An empty answer from GitHub no longer ends a pass with a raw error.** It counts as a failed read, which each command already handles: the refresh holds that part, says so and goes on.
- **A sign-in that may not list the App's Actions secrets no longer holds each refresh.** The refresh says that it could not read them, leaves the archive to the App or a sign-in that may, and finishes the rest. Where the list of variables was read and lacks the App's, the App is not set up, so that sign-in archives.
