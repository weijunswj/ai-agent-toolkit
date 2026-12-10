### Fixed

- **Hook pack session-end caps:** the hook test pack now waits no longer for a plugin's session-end hook than the app lets it run, even when the hook names a longer timeout: 1.5 seconds for a Claude Code SessionEnd hook (a plugin hook's own timeout does not raise that budget) and 3 seconds for a Codex SessionEnd or Interrupt hook. Before, the pack gave the named timeout in full, so a slow session-end hook could pass the pack and still be stopped in the app. Toolkit has no such hook today, so no current pack row's wait changes.
