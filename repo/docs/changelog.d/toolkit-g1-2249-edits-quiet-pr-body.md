### Changed

- **A gate move no longer restarts a pull request's checks:** the programme board keeps only the `# PATH` links in a pull request's body. The `# STATUS` and `# AGENT CONTEXT` parts it rewrote at every gate, review, UAT and release change are gone, since GitHub runs all checks again on each body edit. The status stands on the task page's PR GRAPH, and each review verdict in its own comment on the pull request.
- **One last edit:** the first pass takes the old status block out of each open pull request that has one, which runs that pull request's checks once more. A block somebody edited by hand stays as written.
- The board no longer drops a task page's block an author pasted into a pull request description.
- The pull request body check counts only what the board still adds, so a description has about 300 characters more room, and it counts a pasted block that stays on the page.

### Fixed

- The hook test pack row for an owner's very large message now fails when the prompt hook stops reading that message whole.
