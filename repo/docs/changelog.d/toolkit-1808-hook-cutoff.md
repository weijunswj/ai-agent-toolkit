### Fixed

- **A check that runs out of time no longer lets its call through (Claude Code):** on a computer at full load the app stopped three of Toolkit's checks at their time limit and ran the call unchecked: the commit and push check, the env edit file guard and the gate launch check. Such a call is now refused, saying the computer was too busy and to run it again. A check that cannot start or that fails still lets other calls go on, as before.
- **A slow gate launch check says so:** a gate start whose check is not done after 60 seconds is refused with that reason, and any other session start goes on.
- **A typed merge is not lost in silence on a slow computer (Claude Code):** Toolkit's check of the user's message and of a tap on a merge card has 60 seconds instead of 10. If the app still stops it, the refusal of that merge says the approval was not recorded, and why.
- **The merge card shows when the user is there:** in a controller's chat the card was held back when the user's message came with a file and sat behind an event's entry in the same turn.
- **One list of what is not the user's message:** both of Toolkit's checks of a new message now know the same messages from the app and other sessions, so a teammate's message or a session's brief is never read as the user's.
