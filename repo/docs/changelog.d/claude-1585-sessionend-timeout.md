### Fixed

- **Hook pack session-end timeout:** a Claude Code session-end hook that names no timeout now gets 1.5 seconds in the hook test pack, the budget Claude Code gives all its session-end hooks together; it got 600 seconds, so a slow one could pass the pack while the app stopped it. The pack's table of host default timeouts now holds milliseconds, so it can hold 1.5 seconds.
