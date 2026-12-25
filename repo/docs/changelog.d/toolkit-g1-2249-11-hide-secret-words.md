### Fixed

- **No password or token in any setup or update message:** the Codex and Claude Code plugin helpers, the background updater (its update report, `--audit`, dry run, messages and saved error text), the install check, the global rules, skills copy and removal scripts now hide them the way setup already did, with one shared reader.
- **More forms are hidden:** `curl -sSu` and `curl -U` sign-ins, a value with a quote inside its quotes, a value that goes on in the lines below its name, an option and its value each in quotes, and a password in an address that holds a quote, an angle bracket or a space.
- **Hidden before it is cut:** an error cut to a length can no longer show half a password.
- **The rest of the line stays true:** a plain `ssh://` user name and a closing quote stay, so the "run it again" command still runs, and setup says it hid something only when it did.
