### Changed

- The hook design notes now say that a Claude Code chat whose plugin folder goes missing refuses plain git reads only while the folder is missing: in the cases seen, a sync of the Claude desktop app's own copy put it back within seconds and the next call ran normally, so a new chat is needed only when the folder stays missing. A chat that runs Toolkit from the managed checkout has no old folder to lose; an update that changes the hook list itself still takes a new chat.
