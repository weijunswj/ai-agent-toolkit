### Fixed

- The controller check resolves `--checkout` and its other file paths against the folder it was run from, once, so a relative path no longer fails the CI check with "is not a folder".
- The Projects run check now checks every scheduled fire in its 48-hour window against the run stamps, so runs missed between two stamps are reported instead of `missed 0`. A run that started after the next fire, or a catch-up run, still answers its own fire, and a missed fire is listed until the hourly nudge run that listed it is finished (`.done`), then only counted, so the coordinator acts once per fire.
- `toolkit governance status` names the governed rules file only when it exists; a copy without it says to run `setup toolkit`, as a session start does.
- The Claude plugin manifest has a display name, so the apps show "AI Agent Toolkit" instead of a title-cased "Ai agent toolkit".
- The Bridge doc says which helpers get the global rules and `AGENTS.md`: Claude Code's built-in Explore, Plan and web-fetch agents get neither, and a fork inherits the whole conversation.
