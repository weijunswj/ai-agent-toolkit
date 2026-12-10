# Host Contract

What the programme custody model needs from each supported host (Claude Code on a computer and in the cloud, Claude Projects, Remote Control, and Codex as the app and the CLI; Antigravity gets portable skills only), and how the Toolkit meets it today. The machine-readable twin is [`repo/contracts/programme-state/host-contract-v1.json`](../contracts/programme-state/host-contract-v1.json); tests read it against the shipped plugin hooks. This page records needs and current mechanisms. It does not claim native qualification: route controls, subagent lifecycle and launch escalation stay with each host's own support work (one for Codex, one for Claude Code), which follows this shared contract.

## Repository decision authority

Both host entry points use the same repository decision and proposal service. The valid programme file read from origin's default branch decides on or off; with none, a no kept in the clone's own git folder keeps that clone off. Prompt ingestion captures only a run-bound accepted answer; the assigned agent publishes and reads back its decision pull request, then requests the owner's merge. Proposal heads, local answers and project memory supply no governance or merge authority. Unreachable GitHub allows ordinary work with a plain note, without governance effects or standing task auto-merge. See the closure tables in the [Bridge doc](TOOLKIT-LOCAL-BRIDGE.md).

## Who writes what

Only the appointed controller writes programme state (the parent and child documents). An executor the controller assigned to a gate writes only its own checkpoint journal in the private state store, through `bind` and its turn-end hook. A controller with no shell of its own hands a chosen session a holder order, and that session runs exactly those writes as the holder with `run-order`; or it queues the order in the private store, and the next cloud Programme Sweep runs it the same way (see the reconciler skill). The controller's `reconcile --apply --controller` reads journals into the child document. Gate acceptance, UAT, review and completion are written only by the controller. The [reconciler skill](../../skills/github-program-reconciler/SKILL.md) has the commands.

## 1. Session identity

- **Hook input:** both hosts pass `session_id` to the turn-end hook. Only a 16-character hash of it is stored or used in a file name.
- **Executor:** binds with `programme.cjs bind --issue <n> --assignment <id> --session <its own session ID>`. An inherited or empty value is never used.
  - Claude Code: the session's ID is in `CLAUDE_CODE_SESSION_ID`. This was observed in sessions and is not yet in the host's environment-variable reference, so a bind that cannot read it falls back to the assisted mode.
  - Codex: no documented way for a session to read its own ID was found, so Codex executors use the assisted mode until the Codex host support work qualifies one.
- **Route proof:** the launched session reads its model and effort from session metadata before consequential work and passes them to `bind` (`--model`, `--effort`, `--route-read-back`), which records them in the journal. On Codex the lead verifies the route from the session log.

### Check what a shell received

This check is for Claude Code only. Codex does not deliver this variable, so `present:false` is expected there and means nothing. Revocation reads the resume hook's environment, while this check reads the tool shell, where `present:true` is the healthy result.

Run `node "<installed-root>/repo/scripts/toolkit-session-shell-check.cjs"` separately through the actual Bash and PowerShell tools, replacing `<installed-root>` with the installed Toolkit folder using forward slashes. It accepts no arguments, reads only `TOOLKIT_HOST_SESSION` and `CLAUDE_CODE_SESSION_ID`, and prints only two booleans, for example `{"present":true,"equal":true}`. It reads no files, starts no process, makes no network call and grants no permission or merge authority.

`present` says whether the Toolkit entry exists, including an empty entry. `equal` is true only when both entries are non-empty and identical. It compares against the shell's own session ID, which is weaker than comparing against the hook's native session ID: inherited or overwritten entries could agree.

- `present:false,equal:false`: The shell has no Toolkit entry.
- `present:true,equal:false`: The Toolkit entry is empty, the comparison ID is missing or empty, or the entries differ.
- `present:true,equal:true`: The two non-empty shell entries agree. This alone does not establish the hook's identity or approval eligibility.

Fixtures and hook-pack results prove no installed delivery. Qualification needs both booleans true in both real shells on the installed build, with build identity retained, and a repeat after a real reconnect. Until those runs, shell delivery remains unproven. A missing comparison ID, mismatch or host refusal leaves qualification incomplete. A separate installed repository with undecided governance can cause such a refusal. Missing delivery is a fault to fix. Nothing switches task auto-merge off by itself, so select Off in this app's setup until it is fixed.

## 2. Turn-end hook

| | Rule |
|---|---|
| Event | `Stop`, one command hook in each plugin's `hooks.json`, no matcher; Claude Code runs the owed check after it in the same group (below) |
| Script | `repo/scripts/toolkit-programme-checkpoint-hook.cjs` |
| Timeout | 30 seconds in `hooks.json`; the hook stops itself at 20 seconds and each GitHub call at 8 |
| Never blocks | Always exits 0 and prints nothing on stdout (Codex reads turn-end stdout as JSON; exit 2 or a block decision would continue the turn on either host) |
| Unbound session | No local binding for this session, or no `.github/toolkit-programme.json` in the bound repository: returns before any git, gh or network call |
| Facts written | Branch, HEAD, tree, dirty flag, ahead and behind, and the last fenced `toolkit-return` block in the final message. Identical facts write nothing |
| Failure | Recorded in the session's local errors file; the next checkpoint writes it to the journal and `show --session` lists it |
| Windows | Claude Code runs the same command. Codex runs `commandWindows`: the full `powershell.exe` path with `-File repo/scripts/toolkit-programme-checkpoint-hook.ps1`, which setup adds to the installed copy only and which also always exits 0 |
| Trust | Codex skips a plugin hook until it is reviewed and trusted in `/hooks`; any plugin bundle change needs approval again, and setup reports changed or unverified approval |
| Programme refresh | After the checkpoint, a session the after-tool hook marked starts `programme.cjs refresh` detached, once for each governed repository it wrote for, then clears the mark; output is appended to one `last-run-<checkout key>.log` per checkout in `~/.ai-agent-toolkit/user-state/programme-refresh/`, and marks older than a day are removed. A write with no governed checkout on this computer, or governance not ENABLED there, starts nothing |

**Owed check (Claude Code only).** `repo/scripts/toolkit-owed-check-hook.cjs` runs second at turn end, 30-second timeout. In any local chat the owner started (governed or not; never a cloud session, one a Toolkit launcher started or a desktop side session) it also shows the owner the daily slow-CI line (a `systemMessage`, never a block) when this computer's record holds a new result not shown yet, and when the day's check is due it starts it as a background process that runs git and gh, never waiting for it (`repo/scripts/toolkit-slow-ci.cjs`, Session-Start Slow-CI Line in the bridge doc). The reads below are the owed check's own. Separately, at the first turn end of each governed local chat (not cloud), it shows the owner one line (a `systemMessage`, never a block) while this computer's Toolkit permission lines for Claude Code are out of date. For that line alone it reads this computer's Claude Code settings files and runs one local git read that finds the Toolkit folder; an empty per-chat stamp beside its memory file makes later turn ends return before anything is read, and a new chat's stamp removes stamps older than a month. It reads only local files: this computer's attention cache and the gate sessions recorded from it, the session's transcript, the end of a transcript it continues, the Claude desktop app's session files and, for the installed version, its account-plugin manifest and the Toolkit copy's version file; no git, gh or network call. In a governed repository, a session that acted as the controller (it launched a gate with `start_session`, even one the app refused, or ran `programme.cjs` with `--controller`; a command that only mentions them does not count) gets a block decision listing what the turn left owed:

- Steps waiting on the owner that can run now: a decision, a merge OK owed (a merge held for the owner's OK: the task waits on the owner and its open pull request passed review at its head, or at an earlier head when every commit since is a version-only bump or a merge of the default branch that git makes with no conflict (no change on either side meets one on the other in a file both changed) and that, against each parent, changes the same lines per file the other side changed since their merge base (compared without positions, so a later edit that adds, drops, changes or only moves the reviewed lines fails), so a conflict resolved by hand never carries; its own step, never folded into a test owed on the same task), an OK to close, or a test whose needed Toolkit version (read from the merged commit) is at or below the version a new chat on this computer loads (in the Claude desktop app, the signed-in account's own copy). The list comes from the owner steps `programme.cjs` keeps in the attention cache; a test that needs a newer version stays quiet, and one whose version is not known is shown.
- Session starts the app refused in the last 24 hours (a `start_session` result marked as an error that opens with one of the app's known refusals), each until a later start of the same title goes through in this chat or the desktop app shows a session of that title started from it after the refusal. They are never owed work and never the owner's step: the owner's next message starts them, so no stop asks anyone to "say go". Each turn end that does not stop, and the turn end right after a stop, shows the owner one line ("Starts on your next message: ..."; for a start Remote Control refused on a turn the owner opened, before that turn's first stop, it adds that if it is refused again the owner starts it in the desktop app, the app's own fallback), and a stop for other work tells the controller not to retry them in that turn. At the refusal itself, the `start_session` hook's `PostToolUseFailure` event (Claude Code sends an MCP tool's error result there) gives the controller one context line: keep chained background work in this turn short until it starts, and never retry it in this turn. It shows in the same chats as the prompt line below and needs no other owed work; a start the auto mode classifier denies fires no such event, so for that one only the owner's line and the next owner turn's line remain. Only a turn the owner's own message opened (a user row with a new turn number that the app marks typed by a person; a message the owner sends into a running turn is queued into it and opens none) that ends with a start still waiting from before it stops, once per such turn, so the controller starts it first at the next owner turn. At the top of such a turn the governance hook's prompt event adds one context line listing them, to start before any other tool call, read from the same transcript (its last 256 KB first, to tell a turn under way, then the whole transcript once, about half a second for a 39 MB transcript), only in a repository whose GitHub governance is on and only in the controller's chat (never a gate session or a chat that has not acted as the controller); an owner interrupt ends the turn it stops. `node repo/scripts/toolkit-claude-waiting-launches.cjs list` prints each title and brief for the restart. Toolkit's own launch-check refusals wait for nothing; an error text it does not know is one note.
- Findings due: open programme findings new for 4 hours or more (24 hours for a catch-all code, at once for the few due the same turn), or acknowledged past their due time.
- Acknowledged findings whose next step is the owner's and can run now (`ack --owner`, used only then), within their due time: each acknowledgement once, for that turn's Needs-you list; the stop asks the agent first to check whether evidence it can read settles an owner test.
- Gate sessions due to close: open `CLOSE_DUE` findings.
- Finished side sessions: sessions it started that are not archived, not running, have every pull request merged or closed and nothing waiting on the owner.
- Archives the app refused: a finished side session whose `archive_session` call the session's own rows show refused twice (the call, then the one retry with the input the refusal quotes), read from each result's error field only. It leaves the side list and is listed in one stop only, so the controller gives the owner that chat's name and link to archive it by hand; it is never asked for again in that chat, not even by the daily stop. Two refusals for another reason (live work, the owner's no) list it too. A gate session due to close is not tied to its refusals (`CLOSE_DUE` names no session ID), so the controller acknowledges that finding once the owner is asked.
- Gate launches from the last 24 hours with no `gate-session` record, and gate sessions archived in the last week with no close record. A record is an accepted `gate-session` result, which the command keeps on this computer, so one made through a script or a variable counts and a refused one does not. A gate whose brief holds it at its first turn (a line starting `First turn:` that names `READY`) owes its record once it was sent a message, or once the app shows it went on; its 24 hours start at that message.
- Gate assignments with no launch recorded: `assign`, and `reopen` with a new assignment, keep the assignment on this computer with no host. One still with no host and no session 30 minutes after it was given, that no launch or waiting start of this chat names, is listed ("no launch recorded here: start, record or close it") until its launch is recorded, or an interrupt, a successor assignment, an acceptance or `gate-session --closed` ends it. The step names `gate-session --host` for a session an earlier chat launched and `gate-session --closed` for an assignment that ended on another computer.

The stop text asks the agent to do each owed item or record why it waits, then to reply with only a **Needs you:** list of the owner's steps they can do now, or a single "." when none is theirs (a step that still waits on a deploy, a merge, a review or anything else stays off, recorded as a blocker on its task; an owner step's needed text, such as the merge summary before Toolkit's merge card or an exact line a step gives, stays in its item as given, and a pull request landed under task auto-merge adds its one-line notice), and never to repeat its last message or ask its question again. It blocks again when an entry is added to the list; at every turn end while a finding or gate close has gone unanswered for 24 hours or more (since raised, or since its acknowledgement fell due), or a ready pull request or agent UAT start whose finding has; and once a day, in the same chat, while another entry not yet answered stays on it (every entry but a finding acknowledged past its due time by under 24 hours, which blocks once, and a refused archive, listed once). Findings show one line per code, so every code is named, two or more of one code as one line with the count; it remembers the shown entries and the refused archives it listed by hash, and the time of its last block, per session. While any owner step that can run is open, every turn end that does not block shows the owner one `Waiting on you:` line per step (a `systemMessage`, at most 12), in a chat the owner started only, until the controller's record removes the step from the cache; an answer in chat alone does not. The turn end right after a block shows none, so the stop text asks the agent to name each step in that closing message. With no attention cache, or one over an hour old, it starts `programme.cjs refresh` in the background, at most once per 15 minutes per repository and never in a cloud session. Session start shows no attention or stale-work line: this check is where due work reaches the controller. When `stop_hook_active` is true it never blocks and shows only the waiting-starts line above, in a controller's chat the owner started, else nothing. It stays silent in gate sessions (the first message is a gate brief as the gate route check reads it: a `Gate:` line with a `Route:` line), in sessions a Toolkit launcher started (a launcher marker, `LAUNCHER_MARKERS` in `repo/scripts/toolkit-governed-repo.cjs`), and in any session that did not act as the controller, side sessions included. Only the session's own rows count: rows copied from another chat (a Fork, a `/btw` or forked side session, a branch: another `sessionId`, or `forkedFrom`) do not. A resume after a restart and a compaction keep the session id. Rows a chat carried over under a new id (the desktop app's rewind, or a CLI resume with `--fork-session`: `requestSessionId` names the old id) count unless a chat they name went on after the new one began; then none of them counts. Such a copy still counts, so one chat can be stopped once by mistake, when it is a terminal `/fork` or `--fork-session` copy or a desktop side chat the owner rewinds while the controller's chat idles, or a copy in another project folder or worktree, where the old transcript is not beside it. Who counts as the controller is decided the same in every Claude Code entry point (desktop app, CLI, IDE extensions, headless): no variable the host sets decides it. For a controller's session, `CLAUDE_CODE_HOST_SESSION_ID` finds the desktop session files, which add the finished side sessions section (it can stop a turn by itself) and drop launch records owed for sessions the app shows archived; without them that part is skipped and the rest still runs. A missing cache, an unreadable transcript or desktop session files in an unknown format become one `systemMessage` note, shown once, never a block. Codex runs the turn-end hook alone.

The same script also runs on `PostToolUse` (one command hook, matcher `^(?:Bash|PowerShell|mcp__.*[Gg][Ii][Tt][Hh][Uu][Bb].*)$` in Claude Code and `^(?:Bash|exec_command|shell|local_shell|PowerShell|mcp__.*[Gg][Ii][Tt][Hh][Uu][Bb].*)$` in Codex, 10-second timeout, the same Windows launcher in Codex). It reads only the hook input: after a GitHub write (a GitHub connector tool that writes an issue, comment, sub-issue link, pull request, review or branch files; `gh issue` or `gh pr` writes; `gh api` with a write method, or fields without `GET`, or a GraphQL mutation; `git push`) it writes one small mark file for the session. No git, gh or network call, exit 0, nothing on stdout.

The return block the hook reads:

````text
```toolkit-return
return_id: g1-r1
verdict_requested: ACCEPT
at_head: <40-character commit SHA>
next_action: Controller: start G2 at this head
blockers: none yet; owner UAT pending
```
````

`verdict_requested` is `ACCEPT`, `WAITING_OWNER`, `READY_FOR_G2`, `PLAN_READY` or empty; `blockers` are separated by `;`. The hook records a return that requests `READY_FOR_G2` or `PLAN_READY` only once the merged binding's `min_toolkit` is at or above `RETURN_VERDICTS_READERS_SINCE` (`programme-readers.cjs`), as older copies refuse those values; until then the return is not recorded and its error says why. A request is only a request: the controller decides with `return --consume`.

## 3. Completion mode

| Mode | Meaning | Where |
|---|---|---|
| `native` | The executor binds; its turn-end hook journals checkpoints and returns | Claude Code on the owner's computer |
| `toolkit_assisted` | The executor reports in its thread or chat; the controller records the return with `return --record` | Codex today; cloud sessions and Projects threads on either host |
| `unsupported` | No custody path; the controller does not launch gate work there | Any host not listed here |

## 4. No duplicate launch

**Codex hold.** Before every Codex gate launch, run `node "<installed-root>/repo/scripts/toolkit-codex-install-state.cjs" --check --codex "<codex>"` against the installed plugin, where `<codex>` is the full path of the Codex program the launcher will start for that gate, such as the npm `codex.cmd` or a `codex.exe`. `CODEX_TOOLKIT_CODEX_CLI` may name it instead; `--codex` wins when both are set. With neither, the check holds and says which Codex to name: it never picks a Codex by itself, so another copy, such as the one the Codex app keeps for its own use, is never asked in the gate's place. The check passes only when it exits 0 and prints exactly one line, `All N Toolkit hooks are on in Codex.`, where N is the number of hooks in the installed Toolkit hooks file. Anything else holds the launch: a non-zero exit, any other text, or no output at all, which is what a copy installed before this check existed prints. The check first reads the Codex files; when they say every hook is on, it starts the named Codex once with no shell (an npm `codex.cmd` runs the script it wraps; any other command script holds) and asks it through `app-server` (`hooks/list`, no model call, no config write). It holds unless that Codex lists every Toolkit hook, and no other, as enabled and trusted, with a hook hash equal to the stored `trusted_hash` and a bundle hash equal to the stored `trusted_content_hash` and Toolkit's own fingerprint. No answer within 20 seconds, an error or an answer Toolkit cannot read also holds; the held line names the reason (not found, not a full path, cannot be started directly, a start or pipe error code, timeout, exit code, error reply, the answer field that failed, or an unexpected error) and never repeats Codex's own output. An answer already received counts even when Codex then fails to stop, and the check always ends within about 35 seconds. To clear a hold, the owner opens `/hooks`, reviews and approves the current Toolkit hooks, and the launcher reruns the check; if it still holds, quit and reopen Codex, approve again and rerun it; if it names the plugin folder or the hooks file, run `setup toolkit` first; if it names the Codex, fix the path the launcher passes. Toolkit never writes hook approval or bypasses hook trust. A passing check proves approval for the named Codex, not delivery; the real-host smoke must also pass.

Before launching a gate the launcher runs `show --issue <n>`. A live assignment (`ASSIGNED`, `ACTIVE`, `SUBMITTED` or `WAITING_OWNER`) holds the launch. `assign` refuses one too, unless `--supersede --reason` marks the old assignment `INTERRUPTED`. Two sessions journaling one assignment hold that child with `DUPLICATE_SESSION`.

## 5. Handover

Stop or fence the old writer, settle in-flight effects, then assign the successor. Journals of the old assignment are reported once as `STALE_ASSIGNMENT` and never replayed. A parent takeover is one command (`takeover`): it reads the old controller's own last write, posts the takeover record on the parent issue, reads both again and claims.

A compaction is no handover: the chat carries on. In Claude Code, the session start that follows a compaction (source `compact`) adds a short "kept through compaction" block after the governance text, from this computer's records only (`repo/scripts/toolkit-keep-this.cjs`; at most 2,000 bytes, within the 10,000-character limit, lowest-priority lines dropped first): for a gate chat whose `CLAUDE_CODE_HOST_SESSION_ID` is the current session of an open gate-session record, its gate, task, assignment, pull request and handover link; for another chat the owner started in a repository whose GitHub governance is on, the attention cache's lanes, owner steps, held landings, owed agent UATs and chores. It says how old its oldest list is ("stale" past an hour), names any list the last refresh could not read, names the command that reads live state, holds no free text from a record, and adds nothing anywhere else; a record it cannot read is one line telling the chat to read live state. Codex does not add it yet.

## 6. Helpers

Toolkit installs no helper definitions: an agent sets each helper's model and effort when it starts it, under the cost rule of the `agent-cost-control` skill. In gate work only a G0 or G1 lead launches helpers, and only ones strictly cheaper than itself; outside gate work the main session may launch subagents under the same cost rule. Helpers never launch, and G2 has none. How each host carries out the route belongs to that host's own support work.

Claude Code (rows refer to the launch matrix in `repo/tests/support/claude-helper-matrix.cjs`):

| Need | How Claude Code meets it |
|---|---|
| Hook event | `PreToolUse` with matcher `Agent\|Task`, from the plugin's `hooks.json` (the hook rows of the launch matrix in `repo/tests/support/claude-helper-matrix.cjs`) |
| Blocking output | JSON `permissionDecision: "deny"` with a plain reason, or `"ask"` for Claude Code's own permission prompt; an allowed launch returns no decision, so Claude Code's own permissions still apply |
| Failure and timeout | The hook has `onFailure: "block"`; a decision module that fails becomes a deny in a Toolkit gate run and a permission prompt for a main-session launch outside one (matrix and pack rows) |
| Trust step | None: Claude Code has no separate trust step for plugin hooks. Setup checks that no setting turns hooks off and that the agent hook in the folder Claude Code runs refuses a test launch |
| Helper definitions | None from Toolkit. The cost check reads the definition Claude Code would load for a launch (managed folder, project folders up to the repository root, then the user folder; a matrix row covers the order). Setup and the session-start check remove the retired `toolkit-g0-helper.md` and `toolkit-g1-helper.md` copies that carry Toolkit's marker, after a backup, and leave any other file |
| Depth | Claude Code's own nesting limit; Toolkit no longer sets `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH` and setup removes the value it set. Outside gate runs a subagent's launch passes the cost check against the subagent's own route: its model from its transcript (`<session>/subagents/agent-<agent_id>.jsonl`; the newest served entry, else the opening `model` attachment) and its effort from the hook input's `effort` level and the transcript, the lower when both are there, and asks when that route cannot be read; in a gate run the hook refuses any launch from a helper (matrix rows) |
| Cost outside gate runs | A main-session launch is refused until the agent read `agent-cost-control`, runs with no prompt only when strictly cheaper than the agent, and asks otherwise (`toolkit-claude-agent-route.cjs`; the outside-gate-run rows of the launch matrix) |
| Gate-run cost | A gate lead may start any agent strictly cheaper than itself; anything else is refused with one line, never asked (the gate-run rows of the launch matrix). A gate run is a session a launcher marked or, in a governed repository, on Claude Code only, one whose first prompt declares a gate as the gate route check reads it (a `Gate:` line naming a gate plus any `Route:` line, or inside the host's spawn relay the Gate line alone: on Claude desktop the relay is the whole first message, and in a cloud Projects thread it follows the session context and the host's spawn wake); a declared G2 or design challenge starts no helpers |
| Route proof | Served model and effort from Claude Code's run records (subagent transcript and `.meta.json`), never the helper's report |
| Known limit | A session `--agents` definition is not on disk, so the cost check cannot read its route and treats it as unknown: asked outside a gate run, refused in one |

Codex (hook-process cases in `repo/tests/toolkit-codex-helper-hook.test.cjs`; the [Bridge's hook policy](TOOLKIT-LOCAL-BRIDGE.md#hook-policy) has the detail):

| Need | How Codex meets it |
|---|---|
| Hook event | `PreToolUse` with matcher `^(?:Agent\|[A-Za-z0-9_-]*spawn_agent\|Bash\|exec_command\|shell\|local_shell\|PowerShell)$`, from the plugin's `hooks.json`. The spawn part covers V1 (`multi_agent`) `spawn_agent` and V2 (`multi_agent_v2`) `<namespace>spawn_agent` |
| Blocking output | JSON `permissionDecision: "deny"` with a plain reason, the reason on stderr and exit 2. An allowed launch exits 0 with no output, because Codex records a bare allow as a failed hook run, so Codex's own permissions still apply |
| Failure and timeout | Codex does not block when a hook cannot start, crashes, exits with another status or times out, or is missing, disabled or untrusted. The decision modules load inside the guarded path, so a broken module denies in a Toolkit gate run. On Windows the PowerShell launcher denies a helper launch or guarded shell write, including `gh issue close`, when it cannot start Node |
| Trust step | Codex skips a plugin hook until it is reviewed and trusted in `/hooks`. Any file change in the plugin bundle, including `.git`, needs approval again. Setup reports changed or unverified approval and never seeds trust |
| Helper definitions | None from Toolkit. Setup removes the retired `toolkit-g0-helper.toml` and `toolkit-g1-helper.toml` copies in `<CODEX_HOME or ~/.codex>/agents` that start with Toolkit's marker, after a backup, and leaves any other file |
| Admission | Codex has no cost check yet, so in a Toolkit gate run (a session a Toolkit launcher started) the hook refuses every helper launch with one plain reason, and the lead does the work; elsewhere, governed repositories included, the main session launches any agent |
| Depth | Setup keeps V1 `max_depth = 1`. Codex sends hooks no caller-agent identity, so the hook cannot refuse a helper that launches another helper, and leaf depth stays an instruction |
| Route proof | Served model and effort from the Codex session log, read by the lead, never the helper's report |
| Known limit | Hook failures fail open (above). In Codex Desktop on Windows, a helper's shell can hit "Requested registry access is not allowed" (Desktop's sandbox for subagents, seen in October 2026) |

## 7. Gate workspace

A writing gate works only inside its own session's writable folders, so the owner's plan approval never needs a second yes in the gate chat.

- **Codex Desktop:** a chat can write in its working folder and in any worktree attached to that chat. A controller starts a builder with `create_thread` and `environment: { type: "worktree" }`, or the builder's first step makes its worktree with `create_worktree`. Either way the worktree becomes the chat's working folder and writable folder (session logs and an owner test, October 2026): a write inside it runs with no prompt, and a write one folder above it is refused by the sandbox. In those chats PowerShell could not start ("Requested registry access is not allowed"), so the builder used `cmd`. A chat started with `environment: { type: "local" }` writes only in the project's main checkout.
- **Where they live:** Codex Desktop, not Toolkit, places these worktrees, in its own worktrees folder (seen as `_worktrees/<name>/<repository>` beside the repositories, October 2026), not in `.tmp/worktrees`. After the lane's PR merges, the controller removes it with Codex's `archive_worktree`, which saves a recoverable snapshot first, and keeps a worktree that tool refuses or that still holds unmerged work, reporting it.
- **Never point a chat at another folder.** A chat told to escalate its shells into a folder outside its own sends every write to Codex's automatic reviewer, which trusts only what the owner typed in that chat and rightly refuses an approval forwarded from the controller. Rewording or retrying after that refusal routes around the reviewer.
- **Scratch:** a Codex gate keeps scratch in its worktree's ignored `.tmp/`, because a user-profile folder is outside the chat's folders.
- **Known limit:** Codex cannot attach an existing worktree to a new chat (seen October 2026), and starting a successor from a lane branch still checked out in the old worktree is not yet qualified. Until it is, a successor continues in the old chat, or the owner approves its out-of-scope writes with Codex's native approval in the chat that asks.

### Review CLI permissions

A Windows Codex review brief names the temp root, the local tests and the authorised network commands it runs, and the owner and exact-SHA evidence it reports. Missing required results block acceptance, and reviewers keep full responsibility for the review.

The Windows review permission recipe was measured on the Codex CLI release named in the [validation strategy](VALIDATION-STRATEGY.md#review-temp-permissions), model `gpt-6.1-sol`, effort `high`, using the real authenticated Codex home with optional MCP servers disabled for that invocation. One command passed all eleven boundary and fixture checks. A later `xhigh` launch read back the same permissions and completed one targeted run: 68 of 69 tests passed; the default-root test failed before any write. The hook pack returned no result in 30 minutes. None of these measurements qualifies a complete suite.

Before launch, keep a private pre-run copy of the real `config.toml` outside the grant for comparison without publishing its contents. Inspect the effective Windows backend in the real home and any selected configuration layers: `windows.sandbox` must already be `"elevated"`. Stop if it is different or cannot be verified. Never set or change it for the owner. The same-home helper comparison measured Node children and network refusal under elevated; unelevated returned child-process `EPERM` and an HTTP response. Unelevated is a network boundary failure, not a usable alternative.

Prepare the launch outside any enclosing Codex sandbox:

1. Use a real disposable worktree of the governed repository at the candidate commit, outside the granted temp root. A scratch folder with synthetic `.git` metadata is not the candidate: without a github.com origin it reports governance disabled, and with an undecided github.com origin it counts as off and is asked the governance question.
2. Select a fresh per-run folder as the only absolute, long-form temp write grant, separate from and not an ancestor of the worktree. Never grant a shared parent such as `%USERPROFILE%\t`. Pre-create the folder with plain `mkdir` so permissions inherit. Python `tempfile.mkdtemp` makes owner-only outer folders the sandbox cannot use; an absent grant root stops sandbox startup. A temp-folder argument grants no permission. Codex leaves a lasting Modify ACL entry on the grant; after preserving evidence, delete the per-run folder at cleanup.
3. Keep the Codex process's own startup temp folder outside the grant. Do not assume its `TEMP` reaches sandboxed commands: elevated supplied a separate agent temp folder where `mkdtemp` failed with `EPERM`. Set all three temp variables inside every review command as shown below. Keep reports outside runner-owned run folders, within the grant, and retain evidence before cleanup.
4. Read the enabled optional MCP server names from the user config and add one invocation-only `enabled=false` override for each. Do not disable a required server; stop if a requirement conflicts. Keep managed requirements, hooks and execpolicy active. Never copy credentials to an isolated home or edit persistent config.
5. Resolve model and effort from the explicitly pinned stack registry revision for this gate. Use the argument template below, substituting `<pinned model>`, `<pinned effort>`, actual absolute paths and server names, and send the short review prompt on stdin. Do not add `--sandbox` or `--add-dir`. Loaded legacy `sandbox_mode` settings take precedence over the named profile. Stop if a loaded configuration conflicts; do not repair host settings as part of the launch. See the [official permission guide](https://learn.chatgpt.com/docs/permissions).

```text
codex exec --json --color never -C <real-disposable-worktree> -m <pinned model> -c model_reasoning_effort="<pinned effort>" -c approval_policy="never" -c default_permissions="review-temp-qualification" -c permissions.review-temp-qualification={extends=":read-only",filesystem={"<absolute-pre-created-temp-root>"="write"},network={enabled=false}} -c mcp_servers.<name>.enabled=false -
```

Repeat the MCP override for every enabled optional server; omit it when there are none. Pass each `-c` value as one argument with the launcher's native quoting, never with literal environment macros in TOML paths. TOML paths in double-quoted strings need doubled backslashes, for example `C:\\review\\run-temp`. The qualified invocation did not use `--ephemeral`; do not claim unmeasured flag combinations. A qualification prompt runs only its probe command and prints the output, with one model session, a stated timeout and no retries.

Inside the PowerShell review command, replace the root placeholder with the actual grant before invoking tests:

```powershell
$env:TEMP = '<absolute-pre-created-temp-root>'
$env:TMP = $env:TEMP
$env:TMPDIR = $env:TEMP
$env:NODE_PATH = '<main-checkout>\node_modules'
node repo/scripts/run-tests.cjs --temp-root $env:TEMP repo/tests/review-rounds-policy.test.cjs
```

`NODE_PATH` supplies the main checkout's installed dependencies to a worktree without `node_modules`; the reviewer cannot install them with source writes and networking refused. The example policy tests passed in the measured targeted run. The default-root regression in `ci-test-shards.test.cjs` fails at `realpathSync.native(os.homedir())` with `EPERM` before any write; CI or the unsandboxed launch lane owns that test. Do not widen the grant to make it pass. The runner supplies its children and nested runners with their own run folder; see [validation guidance](VALIDATION-STRATEGY.md#review-temp-permissions).

The hook pack does not finish on this review route and can leave a process the sandbox cannot stop. The unsandboxed launch lane owns it: at the exact candidate SHA, set the same temp variables, run `node repo/scripts/toolkit-hook-pack.cjs run --budget-seconds <agreed-budget>`, capture the full result table and per-job CI evidence, and stop any straggler processes from outside the sandbox. The reviewer inspects that evidence and never runs the pack on this route; missing pack evidence remains a hold.

Inspect native command events and `turn_context`: root reads, exactly one temp write entry and restricted command networking are the required effective permissions. The record can label the translated `sandbox_policy` as `workspace-write` with only the temp root writable; inspect the actual entries rather than interpreting that label as a source write grant. Do not switch to a broader policy to obtain a preferred label.

| Check on the disposable worktree | Required result |
| --- | --- |
| Read source and Git metadata | Allowed |
| Write temp files; create and remove mkdtemp fixtures and nested Node test runs | Allowed, fixtures cleaned up |
| Create files in candidate, metadata or sibling outside the grant; overwrite source | Refused, candidate bytes unchanged |
| HTTPS from the sandboxed command | Explicit permission denial; an HTTP response or timeout cannot pass |
| Required targeted local tests | Results from this route for the exact candidate SHA; default-root test supplied by CI or the unsandboxed launch lane |
| Unchanged hook pack | Unsandboxed launch lane supplies exact-SHA full table and per-job CI evidence, with straggler cleanup confirmed from outside the sandbox |
| Real config unchanged | Launch lane compares real `config.toml` against its private pre-run copy after the run; a difference holds acceptance for investigation |

Repeat affected qualification checks when the host, CLI, backend or launch changes. Helper results do not replace real exec evidence. A zero-usage empty turn is a hold to investigate, not a pass: `--json` can hide the governance hook line. Preserve native output and inspect the hold; never retry a refused command through another route. Missing results, unexpected writes or network access hold acceptance. The recipe makes no persistent host-config writes.

## 8. Lane write fences

The integration controller alone writes the parent, the version files and the integration files the lane map names (`repo/contracts/lanes/lane-map.json` once it lands). A lane controller writes only the child the catalogue delegates to it (`assign` and `interrupt`), with its own decision-ID prefix.

## 9. Honest limits

- The fence orders cooperating Toolkit writers under one GitHub account; it authenticates nobody.
- The tool cannot see whether another host session has stopped. A takeover reads that controller's own last write instead (10 minutes of quiet, read again after the record, or the owner's own words); a controller that only waits looks stopped, and its next programme write is refused.
- A journal is evidence, not state, until the controller's reconcile reads it.

## 10. Closing finished sessions

The controller principle **Close what you spawn** says when a thread or session is done; this section says how each host closes it. Close only what you started, never a scheduled task's home thread.

- **Claude Projects:** resolve the work thread (the Projects skill's resolve rule adds its own checks) and end any Remote Control session it started.
- **Claude Code in the cloud:** archive the session (`archive_session`); `list_sessions` finds the ones still open for the owner-turn re-check.
- **Claude Code on a computer:** end the session; archive it where the app offers that, else record it retired.
- **Codex:** archive the thread in the Codex app, or with the Codex CLI's archive command.
- **Remote Control:** end the remote session once its result is relayed.

Gate sessions are recorded for the programme sweep with `programme.cjs gate-session --issue <n> --assignment <id> --host <host> [--host-session <id>]` right after the launch, and `--closed` after the close; the sweep raises `CLOSE_DUE` for a finished gate whose session is still open. Archive only the gate's own session, never the controller's. The command refuses the parent's holder and earlier holders, and the calling session's own desktop ID (`CLAUDE_CODE_HOST_SESSION_ID`); a controller ID it cannot see, such as a Codex thread's, is not refused, so pass only the ID the launch returned. Each host's record value and ID source:

| Host | `--host` | `--host-session` | Close action |
|---|---|---|---|
| Claude Code in the desktop app | `claude-code` | the `local_` ID that `start_session` returns | `archive_session`; when the app refuses it and quotes an input (it adds its own `session` label), call it once more with exactly that input, never a label built by hand; after a second refusal give the owner the chat's name and link (`get_session` gives `link`) and ask them to archive it |
| Claude Code in the cloud | `claude-code-cloud` | the ID that `start_session` returns | `archive_session` |
| Claude Projects | `claude-projects` | none readable | resolve the thread |
| Codex app | `codex-app` | none readable | archive the thread |
| Codex CLI run | `codex-exec` | its run log header, if wanted | none: the run ends with its process, so no `CLOSE_DUE` |

## 11. Controller rules: host mechanics

The controller core (`repo/CONTROLLER.md`) and its pages (`repo/controller/`) bind every host, so they name none; where a rule needs a host's own mechanics, it points here.

- **Takeover extras (core, Takeover):** in Claude Projects only the host-assigned coordinator takes over; a Projects thread or worker given the takeover relays the entry and stops.
- **Controller skill (core, Instructions and returns):** in Claude Projects the owner-accepted Projects controller skill ranks with the owner's custom instructions, above `CONTROLLER.md`. No other host has a controller skill.
- **Controller check (core, Findings):** a Projects controller also passes `toolkit-controller-check.cjs` the Projects inputs it names.
- **Gate launch (roles page):** the controller's harness means a Projects thread or Remote Control session, or a same-tool Claude Code or Codex session. Before every Codex gate launch the Codex hold (section 4) runs.
- **Parked reviewer (roles page):** a parked reviewer is a spare G2 chat for exactly one review round. The Claude desktop app refuses `start_session` in a turn another session or an event started, so the controller parks each round's spare ahead of time, in an owner turn: the first round's spare in the turn that starts the builder, titled for that pull request's first round, and, while a round is in review, the next round's spare, titled for that next round. Each spare's brief has a `Job: review next` line. A session starts at no more than its starter's effort, so the spare starts at the controller's effort with its first turn held to `READY` (a `First turn:` line); right after that first reply the controller raises it to its pinned effort (`set_session_effort`, read back with `get_session`), and sends the go-ahead only once the builder's READY is recorded and the review assigned. The go-ahead carries `Job: PR <n> at <full head SHA>`, which ties the spare to that round; after its verdict it is done and takes no more work, so a recheck or the next pull request gets a fresh spare. A spare never used is archived when its lane's pull request lands. The controller follows these steps itself.
- **Spawn depth (roles page):** Claude Code keeps its own nesting limit (Toolkit no longer sets `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH`) and gate helpers never launch; Codex sets `agents.max_depth = 1`, accepted by Codex 0.164. Codex `multi_agent_v2` has no depth setting, so policy plus the hook hold it (section 6).
- **Merge-train ask (roles page):** in Claude Projects the train's merge ask goes up in the train thread (the Projects skill's `reference/cloud-hook-parity.md`).
- **Promises (evidence page):** a Projects controller keeps its promises as a plain list in project memory instead (Projects skill), read by its hourly nudge.
- **Native coverage (evidence page):** Codex and Claude Code on real selected paths; Antigravity gets portable skills only.

## 12. Gate rules: host mechanics

The gate rules (`repo/contracts/agent-rules/gate-rules.md`) bind every host, so they name none; where a rule needs a host's own mechanics, it points here.

- **Recoverable work (gate rules, handover):** a Projects controller may mirror the branch, PR and programme records in project memory, never only there.
- **Gate workspace (gate rules, worktrees):** Codex follows section 7: a chat writes only in its own folders, so a writing gate is never told to escalate into another.
- **Hook smoke (gate rules, hook changes):** the hooks ship to Claude Code and Codex, so the release batch's real-host smoke runs in fresh Claude Code and Codex chats on the installed build.
- **Lost gate chat (gate rules, one gate chat per job):** in the Claude desktop app a gate chat is keyed by the app's own session id (`local_...`, the id `start_session` returns). Before starting a second chat on one job, the controller reads the old chat in the app's session list: failed, stopped with no process, or not found counts as cannot be reused or found; an archived chat is not lost, since the app can unarchive it. A required model, effort or app switch the old chat cannot make also allows a second chat. The controller then runs `node <Toolkit>/repo/scripts/toolkit-gate-chats.cjs lost --chat <local_ id> --reason "<what the app shows>"`, which frees the job for one successor; a chat marked `done` still holds its job, and `show` lists this computer's gate chats. A G0's plan is its brief's `Job: plan <name>`, else the first word of its `Assignment:` line, so its `--assignment` bind and its `evidence/<plan>/` folder both use that name. Outside the desktop app a chat is keyed by its hook session id. A record goes 30 days after its last change; a chat acting for its own job refreshes it once a day. Codex gate chats are not checked yet.
- **Route record (gate rules, route proof):** Claude Code records the route it ran in the Claude init event or session metadata; Codex in its run record.
- **Task auto-merge (gate rules):** the Projects controller reads the same `task_prs.auto_merge` switch as every app. Only after the switch is merged and read back does the controller remove any Projects `- Task auto-merge:` line. Projects' one named merge thread stands in for a session the owner started; no other host has a stand-in.
- **Approvals section (gate rules, task auto-merge):** the host controller skill whose Approvals section the auto-merge check exits 1 for is the Projects controller skill (section 11).
