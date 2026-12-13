### Added

- **The turn-end owed check reads the controller's reply format:** a controller reply that puts a lone "." line after other text (status lines, say) stops the turn once with a plain note: the reply is only ".", only the **Needs you:** list, or a direct answer to the owner. Text after the "." (the task auto-merge notice) and "." inside fenced code are fine.
- **Hook test pack `expect.no_failure`:** an allow row can also require that no hook it reached failed, since a hook that fails open still shows a hook error line.

### Fixed

- **Shell redirections and a background `&` are no longer read as branch names in a push:** `git push origin feat 2>&1` (or `> push.log`, `feat>push.log`, `feat&>push.log`, `& echo done`, `feat&echo done`) pushes feat. Before, the gate chat check refused a builder's own push, and the credential check, unable to read the extra "branch", checked nothing, so a committed credential could go out. A quoted `'2>&1'` is still the program's own word.
- **A push after a glued `&` is read as a push:** the shell reader ends a command at any unquoted lone `&`, so `echo start&git push --force origin feat` is refused by the force-push check and a raw push to an evidence store after one by the store check. A `&` after `<` or `>` (`2>&1`) stays in its redirection, and a `&` first in a command stays PowerShell's call operator.
- **The evidence-store push check drops redirections too:** `git push >push.log origin feat` in an evidence store is read as a push to origin and refused, not as a push to a remote named `>push.log`.
- **The gate launch hook no longer shows a hook error after a refused start** when its waiting-launches module is half-written by an update; it gives no context instead.
- **`gate-session --closed` answered STALE_ASSIGNMENT now closes this computer's own record** of that assignment and says it needs nothing more, so the owed check stops listing it.
- **The programme sweep raises no PR_WITHOUT_TASK for automation pull requests** on the landing route's automation branches (the programme file update), using the same list.
- **The broken STATE block report names the line its next step needs:** an END line with no BEGIN names that line, and a BEGIN with no END names its BEGIN line.
- **The hook pack's `lanes.live` fixture takes the controller settings' own range** (1 to `MAX_LANES`), so a value the settings writer refuses fails validate instead of the fixture build. The train finder's cap comment names `TRAIN_CAP`.
