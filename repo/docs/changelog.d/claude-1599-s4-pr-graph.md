### Changed

- A task's PR GRAPH lists only the PRs that claim the task (a `Refs`, `Closes` or like line, a closing link or the PR's PATH block) and its tracked PR; a PR that only mentions the task leaves the graph on the next refresh.
- The PR GRAPH shows the open PRs and the last three finished ones, then a folded `Earlier: <n> PRs` section with every older number, so a task with a long history stays under its 4,000-character budget.
- A task page's budget counts what a reader sees: hidden comment and marker lines, and folded notes below AGENT CONTEXT, are left out.
- An open PR page trimmed under its budget now clears its `BODY_OVER_BUDGET` finding on the next pass.
- The PR-body pre-flight counts the PATH and STATUS blocks the board adds for each task a body names, so a body that passes no longer draws an over-budget page.
