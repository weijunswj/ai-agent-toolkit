### Fixed

- **Desktop chat records found on macOS and Linux:** the merge hold now reads the Claude desktop app's chat record from the app's own data folder on each platform (`~/Library/Application Support/Claude` on macOS, `~/.config/Claude` on Linux, `%APPDATA%\Claude` on Windows, and each one's `Claude-3p` twin), as well as `%LOCALAPPDATA%\Claude-Data`. Before, every chat on a Mac read as unreadable, so standing task auto-merge was refused there and a rewound chat could not carry its session mark.
