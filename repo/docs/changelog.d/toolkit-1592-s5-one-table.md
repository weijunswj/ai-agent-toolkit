### Changed

- The governance summary's table is now `Part | What it does | Status | Where`: Status is only Enabled or Disabled, and Where holds the link, value or reason (store and folder, parent issue, ruleset or security settings page, checks, the task protection waits for). New rows: Controller (Disabled with "Type controller takeover in a new chat" until a controller holds the parent) and one Controller tasks row for all the CI fixes filed for the controller.
- The summary's top line never says "on and ready" while anything waits for you, and says in one line what waits. After a settings fix, the result shows the settings' new status in one line instead of a second table.
- `setup toolkit` in your own terminal with nothing to change prints one line: "Toolkit setup: nothing to change. Say setup toolkit again to change a setting."
