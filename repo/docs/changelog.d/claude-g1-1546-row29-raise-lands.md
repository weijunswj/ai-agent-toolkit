### Fixed

- **A min_toolkit-only programme file update lands under task auto-merge:** the merge hold accepted a raise only up to the release of the Toolkit copy running its hooks, so an app whose copy trailed the managed checkout refused the update's raise as a merge-rules change. The ceiling is now the newest of that copy's release and the managed checkout's.
- **Such an update is the controller's, not the owner's:** with task auto-merge on, `refresh governance` lists an open update that only raises `min_toolkit` for the controller instead of showing it as waiting for the owner, and hands the chat no merge step.
