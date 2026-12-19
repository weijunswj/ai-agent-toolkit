### Added

- **A paused lane is remembered until it is resumed:** `toolkit-owed-check-hook.cjs pause <issue> --for <governance task> --because "<reason>"` keeps the lane a controller paused so governance work could start first. The turn-end check names it with its reason, says to resume it once that governance task is closed, and never names a second lane to pause for the same task; `resume <issue>` takes it off.

### Fixed

- **An owner's governance answer is kept while a read cannot finish:** when a read runs out of time on a busy computer, the answer is neither used nor refused. Toolkit says it is kept, and uses it by itself, once, when the read works and shows nothing changed. If something did change, the table is shown again and nothing is written. The owner's newest own words end it, in this chat, in another one or in their own terminal; where Toolkit cannot tell whether they do, it does not use the answer and asks again. The message says the read ran out of time on this computer and never blames GitHub.
- **A yes to the settings fix is spent as soon as part of it is done:** it was kept when another part could not be read, so drift that came back later could be fixed under the old yes. What is left of a half-read fix waits, neither asked nor written, until the rest is read.
- **A yes to the programme file update or to the copy cleanup also stands until it is done or changes:** both were asked again when the run that was doing them could not finish. The update's yes ends once its pull request is seen open.
- **The owner can take back a yes that still stands:** a no after it was refused as "What Toolkit showed has changed" and the fix was tried again. A no, in a letter or in words, now ends it for the settings fix, the programme file update and the copy cleanup.
- **A governance table unchanged since another chat showed it is one line there too:** typing `toolkit governance` still shows it in full, as does any chat Toolkit's hooks did not mark.
- **A closed task is no longer named first for a lane because governance waits on it:** the turn-end check reads whether the task is closed; one it cannot read stays named.
- **The session start names the workflow line that hides branch protection:** when only the repository's own workflow files stop Toolkit confirming protection, the note gives each file and line instead of sending the agent to check the sign-in and the network.
