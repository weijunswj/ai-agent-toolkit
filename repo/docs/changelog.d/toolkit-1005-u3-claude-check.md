### Changed

- **Hook design: a deleted plugin folder refuses reads too:** the hook design rules said a broken check still lets a plain git read run; they now name the one exception, a Claude Code chat whose plugin folder was deleted under it, where the governance hook refuses that read as it refuses a push until a new chat starts. A live Claude Code chat on Windows showed exactly that.
