# Toolkit Changelog

## 3.302.3

### Fixed

- **Each app's setup gap is told on its own:** once one app's setup recorded its setup rows on a computer, another app whose plugin runs there but whose setup recorded none is now told once, in the update notice, that settings may have been added since its last setup and that saying setup toolkit in that app shows them. Before, that app was never counted or told.
- **The update notice's one-time setup lines are said once:** the bridge now marks such a line said under its lock, with the same-source downgrade check, before the notice prints it. Two session starts close together no longer both say it, and marking it no longer writes an older bridge version back over a newer one of the same source.
- **The automatic updates registry entry names its off switch:** it now says the bridge flag --disable-auto-sync stops Codex's session-start refresh of the global rules (and, with no managed checkout recorded, the session-start hook), and a registry test fails any entry no one chooses whose bridge key a flag turns on or off without naming that flag.
- **An acorn security fix never waits with another package's:** this repository's Dependabot config adds a security-update group of acorn alone, so with GitHub's grouped security updates setting on, an acorn security fix (held for its vet) no longer holds other npm security fixes. The Bridge doc says a repository that holds a package does the same.

## 3.302.2

### Fixed

- **Another account's pull request claims none of our tasks:** with the signed-in login read, the reconcile links, tracks and backfills a task only from pull requests this account (or a bot) opened, whether the task is named in the pull request's body or in GitHub's own links. Another account's open pull request owes no `PR_UNOWNED`, `PR_RED_UNOWNED` or `PR_WITHOUT_TASK`; `programme.cjs attention` and the handover name it as `another account (<login>)` and leave it alone. With the login unread, every pull request is read as before, so no claim or finding is dropped.
- **The cloud sweep acts for the repository owner only when that owner is a user:** the sweep has no signed-in user, so it takes the account `GITHUB_REPOSITORY_OWNER` names only once GitHub confirms that owner is a user account. For a repository an organisation owns (it opens no pull request of its own), another owner, or a failed read, the account is unread and the sweep holds its landing and review findings instead of clearing them.
- **A stacked build checks the commit it stacks on:** `toolkit-merge-train.cjs build` stacks only onto the current head of an open train our own account opened. An earlier head of another account's train, by `--onto` or a manifest `onto`, is refused, and so is a stale `onto` whose train moved, landed or closed (the refusal says to run find again).
- **Another account's draft train is ignored everywhere:** find and the sweep already skipped draft pull requests, so build's beside check now skips another account's draft train too, and the train find writes beside it builds instead of being refused. An open train of theirs that is not a draft is still waited for until it lands or closes.
- **Memory tidy checks short quotes the same way twice:** when it checks removed notes again, a quote under 8 words still covers its note only as a whole line of rule text, as it did when the note was removed. Text that now sits inside a longer line, mid-sentence in another file or in a heading counts as lost.
- **A reused note name no longer needs a look on its own:** when a new note takes a removed note's file name, the removed note is still checked like any other. It is named only when it needs a look like any removed note; when its Toolkit text is gone or its missing path is back, the line gives its backup copy to compare with the new note by hand, since `restore-note` never writes over another note. Before, it was named after every check and every Toolkit update, and nothing could clear it.
- **The 200-note limit is named plainly:** `preview` and `apply` refuse picks that would remove more than 200 notes from one folder, saying so before any backup is made. Before, `apply` stopped with a message that blamed the backup.
- **The missing-path test always checks Toolkit itself:** it uses a small Toolkit copy with its own origin, so a checkout with no origin no longer skips that check without saying so.
- **A repository git cannot read is a governance ERROR, never governance off:** a power cut can leave `.git/config` or `HEAD` as zero bytes. Governance then reported DISABLED, and the session-start line said the repository had no github.com origin remote, which switched governed safeguards off. Now `toolkit governance status` and the session-start line report ERROR with the reason `config-unreadable` or `repository-unreadable`, and name the file and how to check it (`git status`). Programme records, gate admission and finality hold until the file is restored; ordinary work continues. The identity read still needs no git process for a well-formed config. It asks `git config --file <path> --list` only about a line it cannot place in git's grammar, and a git that cannot answer counts as a refusal.
- **A zero-filled HEAD no longer blames git settings:** the merged-binding refresh reported `remote-redirected`, whose text blames URL rewrites and proxies. It now reports `repository-unreadable` when git cannot open the repository.
- **Readers that took a damaged repository as ungoverned now hold:** the merge card's binding read, the controller takeover refusal, the cloud refresh note, the governance check and discovery, the default-branch protection, security and ruleset readers, and the bridge's leftover-copies note now name the damaged file or report the check as unverified. Before, they read the repository as one without a GitHub origin.

### Tests

- **Damaged repositories:** `repo/tests/toolkit-governance-unreadable-repo.test.cjs` covers a zero-filled config and HEAD (a linked worktree's own HEAD too). It covers config shapes git refuses next to ones it reads, a git that cannot answer, and the session-start line, `status --json` and status text. Hostile line shapes from `repo/tests/support/hostile-inputs.cjs` check that any origin the reader accepts is the one git reads. Hook test pack rows `GOV.damaged-config-error` and `GOV.damaged-head-error` use the new fixture field `repo.damaged`.

## 3.302.1

### Fixed

- **The rehearsal map checker's name compare is bounded for the whole map:** every name compare in one map shares a limit of 5,000,000 steps, and each name is compared with the live names once. A map past it, such as 200 resources with long many-part naming rules, now fails `MAP_INVALID` (exit 2) in about half a second instead of running for about 80 seconds; the names it could not compare count as live, so none of them passes as a rehearsal bucket. An ordinary map of 300 resources uses about a tenth of the limit.

## 3.302.0

### Fixed

- **A rebuild of an open merge train never needs a force push:** a pushed train branch only moves forward, so `toolkit-merge-train.cjs build` now refuses a branch an open train pull request is on and names the rebuild on a new branch (`<branch>-r2`, then `-r3`) with the new `--replaces <train PR>`. That build counts the replaced train and the trains stacked on it as its own, and names the steps that push the new branch, open its pull request and close the one it replaces (and any train stacked on it). Every rebuild step the train prints (for an unlisted pull request inside a member at build or land, for a joiner inside an earlier or ejected member, and for a stacked build's member the train below does not list) now takes that form.
- **A rebuilt train keeps the reason it runs beside another:** a build with `--replaces` takes the manifest's recorded `separate` reason, so the rebuild of a train built with `--separate` no longer refuses for the open train beside it.
- **Join's step for an unlisted pull request says join:** when a joiner holds an open pull request neither manifest lists, the find line join names writes a join, so the step now says "then join again", not "then build again".
- **A red main shows in the landing steps:** while main is red at its head, the turn-end owed check's landing step says first to fix main and land nothing on it until it is green, naming MAIN_RED, and `programme.cjs attention` shows the same first for each LAND_DUE and TRAIN_BOARD_DUE while a MAIN_RED finding is open.
- **The readers-first test proves the default CHANGELOG read:** it also checks a running release above the newest flagged one, which a reader that skipped this copy's own CHANGELOG would raise past it.

## 3.301.1

### Fixed

- **`toolkit env` stops listing old key names:** an applied edit save now drops every name from the key list that has no saved value, such as keys Windows cleared from Credential Manager or keys deleted there by hand. Empty `NAME=` placeholder lines stay, connected app entries still show a missing key, and "done" names what it dropped. `set` and `import-codex-env` never drop a name, and dropping a name never touches the store.

## 3.301.0

### Added

- **Memory tidy checks the notes it removed again:** each backup now records the notes its run removed, with the evidence each removal cited. `check`, `apply` and the new read-only `recheck` (any session; `--all` for every memory folder on this computer) check that each removed note is still gone, still in its backup and still covered by the Toolkit text its removal quoted. A quote that moved to another current Toolkit file still covers its note; one left only in history does not. A note whose cover is gone, whose missing path is back, whose backup copy is gone or whose run stopped part-way is named, and a lost cover or a returned path comes with the offer to put it back.
- **Put one note back:** the new `restore-note --backup <folder> --note <file>` puts back just that note and its MEMORY.md line from the backup, on the owner's yes, leaving later edits in the folder as they are. It refuses gate sessions and never writes over a different note of that name.
- **After an update:** a session start that moves the Toolkit checkout adds one line to its update notice when a note memory tidy removed on this computer needs a look (at most 200 records read, local files only).

### Changed

- **Read quotes:** a quote may now start or end at any letter or digit edge in any script, such as right after a dash or slash, and a cut inside an accented word counts as mid-word. A quote that only repeats the note's MEMORY.md line no longer shows the note was opened, and each refusal names its own reason (not in the body, mid-word, or only text that loads without the note).
- **Missing paths:** in a repository that has its own folder of the same name, a Toolkit path this release lacks is no longer flagged or accepted as evidence, since it may be the repository's own path (Toolkit's own checkout still flags it).
- **Works around ties:** any further issue on a tie's clause (a second issue after a semicolon or in brackets, or a bare number after "and") now counts as unread instead of being read as one tie.
- **Tests:** the memory tidy tests are split into three files, so each stays inside its time budget.

## 3.300.0 (one controller per GitHub account)

### Added

- **The programme graph shows each task's queue number:** a new last column, `Queue #`, gives each task's place in the pick order, the same order and numbers `programme.cjs show --queue` prints, so you can see why a task is next: a home whose lent lane comes back, then its borrower, then the lane-held, paused and queued tasks. A task at work, blocked or finished shows `-`. The draw-on-write painter keeps the column as drawn and the next pass redraws it. Pages drawn by an older Toolkit copy in the five-column layout are left to the pass, and archive comments are edited once to the new layout.

### Fixed

- **A borrower says when its home was put on hold or set back to planned:** a task that borrowed a lane whose home is now on hold or set back to planned reads `Home task #<home> put on hold` or `set back to planned`, then `first pick for a free lane`, instead of `Lane went back to #<home>`, since the home holds no lane in either state. `show --queue` says the same.
- **The draw-on-write painter skips only rows other tasks can change:** after a controller write, the painter now draws a task's programme graph row unless another task's document could change its text, so a borrower whose gate is at work shows `WORKING · IN PROGRESS` at once instead of its old row until the next pass. A home blocked on a pull request its page lists but does not track (another task may track it) is now left to the pass, marked, instead of being drawn `WORKING · LANE HELD` `Own PR: ...` while it is really `BLOCKED` with its lane lent.

### Changed

- **The open-PR cap counts only your own account's PRs:** another GitHub account's open pull requests in a governed repository no longer use your build slots; the load line names them as left alone. If your GitHub login cannot be read, every open task PR counts and the line says why.
- **Merge trains act only on your own account's PRs:** `find`, `build` and `join` skip or refuse a pull request another account opened, named with `--pr` or not (a bot's is handled as before), and a G2 verdict or `Ejected:` line counts only when your account wrote it. Another account's open train is never joined or stacked onto: your ready PRs wait for it until it lands or closes, and `build` refuses `--onto` its head. With your login unread, nothing boards.
- **The sweep's landing findings cover only your own PRs:** `LAND_DUE`, `TRAIN_BOARD_DUE`, review and fix findings, and the turn-end owed check, read only pull requests your account opened and verdicts it wrote. With your login unread, findings already raised are kept, not cleared. The cloud sweep acts for the repository owner's account.

## 3.299.0

### Added

- **Toolkit's tests run in their own workflow, Toolkit Tests:** `.github/workflows/toolkit-tests.yml` runs the test files in legs on Linux and Windows, and its `tests-gate` job proves each system ran every test file exactly once with no failure, no unclaimed test and no file over its time budget. Its `tests` job, the check to make required, fails unless the `tests-gate` job passed. The workflow is rendered (`node repo/scripts/toolkit-tests-workflow.cjs --write`) from one template, `repo/contracts/ci/toolkit-tests.yml`, and the repository's test config; `--check` fails on any difference except a Dependabot pin update, so a narrowed command, a masked exit code, a matrix edit or a leg that ignores its leg cannot slip in.
- **One test config, `.github/toolkit-tests.json`:** it replaces the shard manifest and holds the runner pieces Toolkit binds, the unclaimed-test ignores, the legs, budgets and measured times, a `setup` switch (each leg runs the repository's `.github/actions/toolkit-test-setup` action) and the Linux legs' service containers and secret names. Its reader is default-deny, and no value it accepts can carry a quote, an expression or a line break into the workflow. The legs reach the workflow through its route job, so adding or moving a leg needs no new render.
- **Merge scope: data files a hook reads wait for the owner:** `repo/contracts/hooks/hook-scope.json` now lists, in `data_reads`, the data files (not scripts) that modules a hook reaches name by a path from their own folder, such as the gate route registry, the governed rules, the version file, the switches file and the plain-text workflow template, each with the modules that read it and a reason. A pull request that changes a listed file waits for the owner's merge, like a change to a module a hook loads; an item marked `ordinary: true`, such as the changelog, stays eligible, and a version-only bump stays eligible as before. The hook scope check fails when the list and the reads it can see differ either way: a read file not listed, a listed file missing, or a listed reader that does not read it.

### Changed

- **Validate keeps the repository checks:** the clock-ahead run, the hook pack, the closure check and the gate's command list stay in `validate.yml`, whose `gate` job now checks only the jobs left there (`run-tests.cjs --verify-jobs gate`). The required `validate` job also waits for the Toolkit Tests run on the same commit and fails unless its `tests` job passed, so a failed test still fails the required check until the owner makes `tests` a required check of its own.
- **Light runs on a title or body edit work in both workflows:** each reuses its own earlier run's results only when that run tested the same code; Validate now names its tested commit through the clock-ahead summary it uploads.
- **Unclaimed-test ignores for a line in a file name its tool:** an ignore for a finding read from a file's content (a dependency, a jest key, a package.json script, a CI line) now answers it only when it names that finding's tool (`script:<name>` for a script), and each such finding prints its ignore key, so an ignore for one tool's line never hides a later, different test step in the same file.
- **The timing refresh, the spread measurement and the CI check-up read the new config and Toolkit Tests runs.**
- **The update notice tells an older setup once that settings may have been added:** on a computer whose setup ran before Toolkit recorded the settings it showed, nothing could be counted, so a Toolkit update said nothing about new settings. The first update notice that prints now says once that Toolkit settings may have been added since this computer's last setup and that `setup toolkit` shows them; an update that fails before its notice keeps the line for the next one. Any app's setup run that records its settings ends it. It reads local files only, with no git or network call of its own.
- **Every computer state key is in the settings registry:** the registry test now also reads the keys of the computer's Toolkit state file and the keys only a version 1 programme file has, and fails a key with no entry. Owner choices name their state keys, and always-on, retired and bookkeeping keys each have an entry with its reason. The repository's own risk tier list and CI check-up settings are listed as its own data.
- **Visibility changes and release data updates are no longer silent:** their registry entries say what runs today (the sweep notices a visibility change and the controller applies it with no question; the sweep runs each release's one-time document updates once) and why neither needs a question or a table row.

### Tests

- **Drift guards for both workflows:** every narrowing and masking case runs against the rendered Toolkit Tests workflow and against `validate.yml`, also after a Dependabot update of each pinned action; new tests cover the render (services, setup, secrets and a governed copy's pinned Toolkit checkout), the config reader's hostile inputs, the setup action guard, the route's leg lists, the Toolkit Tests result read and the light route for both workflows.
- **Changed switches ask nothing new:** a governed repository with its switches on is asked nothing and gets no programme file update when a release changes an entry under the same id, and a computer counts only a new setup row id, never a changed one.
- **Visibility:** a repository made public gets push protection in Toolkit's own request, read back on, also when secret scanning alone was on; a private one on GitHub Free keeps the local force-push guard.

### Fixed

- **Merge scope walk is faster:** the hook load graph walk over the real hooks takes about 4 to 5 times a plain scan of the same files again (it had grown to about 12), and the merge scope read starts at most five git processes (one merge base, one tree listing per commit and one batch read) instead of about ten, so the merge hold's scope read fits its hook call on a busy Windows computer.
- **Merge scope: more forms read right:** a load call after `el.class` or after a bare `return` or `yield` on its own line is now followed (an older walk took it for a method definition), and node's path read through a computed key (`process[k]` with `const k = 'execPath'`, `process['exec' + 'Path']`, or `process[name]`, which may be it) counts as a node launch or is flagged.
- **Hook scope check: a declared launch spec's scripts are in its loads:** a script named beside node's path in a declared launch spec (`dynamic_spawns`) must be in that item's `loads`, so a swapped script can no longer leave the loads stale while the site's words stay the same. The node test runner's summary reporter is now listed.

## 3.298.2

### Fixed

- **The rehearsal map checker compares only valid names:** a name or live name that already fails the name rule is no longer compared with the others, so a huge many-part name fails the map as `MAP_INVALID` (exit 2) at once instead of stopping the checker with an error after about 10 seconds.
- **The live-name reason names both sides:** `REHEARSAL_NAME_IS_LIVE` now says the name can be a live one once the `{...}` parts of it or of a live naming rule are filled in, and names up to three live entries it can match by place, such as `resources[3].live_name`, and says "and more" when there are others.

## 3.298.1

### Fixed

- **Re-bump says why a scratch clone was left:** when `toolkit-rebump-prs.cjs --apply` cannot remove its scratch clone, the report now gives the remover's error code (such as `EBUSY` for a file still held after the retries, or `EACCES` for a refusal) in a `scratch_left_reason` field beside `scratch_left`, instead of dropping it.

## 3.298.0

### Added

- **A started task stays its lane's home through a real BLOCKED:** while a home waits on another task or pull request it lends its lane (`lane lent to #<n>` on the board). Under a lane cap, a start that fits only on that lent lane records whose lane it borrowed (`private.lane_borrow`, written only by `assign` and `reopen`). When the home unblocks it is the first pick again, and once the borrowed gate ends the borrower holds no lane and is the first pick for the next free lane (`Lane went back to #<home>`, or `Home task #<home> finished` or `retired`); its next start on a free lane drops the record. A borrower blocked itself still holds the lent lane, so the cap counts it, and `update --patch` refuses the record. `show --queue` and the turn-end free-lane line read the same order. A home waiting only on CI, a review, a landing, a slot or the owner lends nothing, and with no lane cap nothing is borrowed.

### Changed

- **The programme graph leads each row with one plain state:** the Status cell now starts with `WORKING`, `BLOCKED`, `COMPLETED` or `RETIRED` (or `QUEUED` for a task not started), with any tag under `WORKING`: `WORKING · IN PROGRESS`, `WORKING · AWAITING SIGN-OFF`, `WORKING · LANE HELD`, `WORKING · PAUSED` and plain `BLOCKED` replace the `NOW · ...` words. Archive parts keep their group names, so no archive comment is posted again. An older Toolkit copy that redraws one row still writes the old words until the next full pass redraws the page.

## 3.297.4

### Fixed

- **Map rules reach every map product:** the design-system generator now gives its web map and GIS rules (visible attribution, keyboard pan and zoom, colour-blind ramps and the rest) to a product type whose design notes name a map anywhere in their own row, such as a ride hailing, parking, public transit, running and cycling, food delivery, local events, road trip, drone fleet or classifieds product. Before, only a product whose decision rules named a map got them. A seat map or a heat map still counts as no geographic map.
- **Source-lock audit reads repository names the way source watch does:** source watch now reads `owner/name.git/` as the plain `owner/name`, and `npm run audit:source-locks` refuses an active lock whose `source_repo` source watch cannot read as one plain GitHub owner/name, such as `name.git.git`, a name with a zero-width or look-alike character, or an `http://`, `ssh://` or `www.` address. So a retired internal repository or Toolkit's own name can no longer slip past the name checks in one of those spellings.

## 3.297.3

### Fixed

- **A stale Claude Code plugin registration names a fix that can work:** when this refresh's `claude plugin update` ran and left the registration unchanged, the helper and the install check no longer tell you to run `refresh toolkit` or that same update again. They say the update did not take and name a reinstall by hand (`claude plugin uninstall ... --keep-data`, then `claude plugin install ...`, then a new Claude Code session). With no update run, the fix is still the update. The install check now takes its fix from the helper, so a registration newer than the copy Claude Code runs names updating the managed Toolkit checkout there too, not a plugin update setup refuses to run.
- **No state read after the update is reported unknown:** if no `claude plugin list` read succeeds after the update finished (one taken while it ran may predate its effect, and one still running at the deadline leaves none), the Claude plugin helper fails and says the plugin's state is unknown, instead of reporting the state it read before the update as current.
- **An update that turns the plugin off says so:** the warning names what the update did (turned the plugin off or removed it, so Claude Code no longer runs it, or left it on but failing setup's checks) and that the next `refresh toolkit` reinstalls it, instead of saying setup left it installed as Claude Code runs it.

## 3.297.2

### Fixed

- **Agent UAT line read as GitHub draws it:** a quote now ends where GitHub ends it (a heading, a rule, a list item, an HTML block, a lone `>` line or a code fence after it), so a line after one of those counts; a quote opened on a list item line or nested in a list item, and a line of only a no-break space or a form feed after a quote, keep the next line inside the quote. A line a quote holds still counts once another line shows, so reading a quote never turns two lines into one passed line, and a quoted list item's indented text is read as the item's text, not code. Evidence in angle brackets that GitHub shows (a link such as `<https://...>`, an email address, a picture with a source, `<1>`) is evidence; only real HTML tags are read as hidden, and evidence of only `&nbsp;` or a zero-width space is none. The pull request body check, `find` and the train read it the same way.
- **Merge train `find` reads only the visible `UAT:` line:** a commented, fenced or quoted `UAT: NOT_REQUIRED` line above the visible `UAT: OWNER_TEST_NEEDED` one no longer lets an owner-test pull request board without its own `Agent UAT: PASSED` line.
- **Merge train `land` checks the Agent UAT evidence it names:** an owner-test member whose live `Agent UAT: PASSED` line names other evidence than the manifest records is refused, so the train body never names old evidence.
- **Merge train `build` boards the rest when an ejected candidate holds an unlisted pull request:** open pull requests the train does not list are looked for after boarding, in the boarded and carried heads only, so one inside a candidate ejected for a conflict no longer refuses the whole build; a refused build leaves its branch where it was.
- **Carried pull requests count toward the train cap everywhere:** `build` and `join` count carried pull requests with the members, as `find` already did for an open train's room.
- **Issue closure accepts a train's carried member:** a merged train releases a task through a member it carried inside another member's head when the train body marks the row `carried by #m`, #m boarded by its own merge and GitHub shows #m's head holds the carried head.

## 3.297.1

### Fixed

- **Merge scope: more load and launch forms count:** the hook load graph, which decides which modules wait for the owner's merge, now follows `import()`, `module.require()` and a class that extends a required module; node started through a member read of its path (`process?.execPath`, `process['execPath']`, `require('node:process').execPath`, `(process).execPath`), a destructured `execPath`, `process.argv0`, `'node'` in a const or a template, a full path to node, or `cmd /c node`; `fork` and `Worker` under other names; and every script in one launch list (a preload and its main script, several test files). What it cannot follow (require held as a value, `createRequire`, a node command line in a const or joined with `+`, node's path held in a variable or a launch spec) makes the scope wait for the owner instead of passing silently. Some rarer forms are not followed yet, such as `fork` reached through a computed key or `bind`, `process.argv.at(0)`, and static ESM imports.
- **Merge scope: a reused name no longer points at the wrong file:** a launch or require through a name now resolves only through the one `const` that binds it where it is used; a parameter (of a function, an arrow or a method, however the method is named), a `let` or a second binding of the same name leaves it unresolved, so the scope waits instead of following another binding's file.
- **Hook scope declarations name each site:** every `dynamic_requires` and `dynamic_spawns` item in `repo/contracts/hooks/hook-scope.json` now lists its `sites` in the check's own words, and both the CI check and the merge scope match them exactly, so swapping a declared launch for another with the same count fails. `count` stays beside `sites` for older Toolkit copies, which match by count; a declaration from before sites, at an older merge base, is still held to its count.

## 3.297.0

### Added

- `toolkit memory tidy` now needs proof each note was opened: every verdict carries `read`, 6 or more words copied from the note's body that are not in its description, and `verify` refuses a sheet without it. A note whose body adds nothing to its description takes `read: null`, and the owner's list says so.
- `check` flags a note, or its MEMORY.md line, that names an earlier controller writer or epoch than the programme's parent holds, a lane count other than this computer's controller settings, or a Toolkit path this release no longer has, with what each names. Facts it cannot read are one visible note and flag nothing; `verify` reads them again and refuses flags that differ. A flag never removes a note: the agent judges it, and an outdated verdict may cite a confirmed controller or lane flag as evidence.
- A rewrite can also replace the note's MEMORY.md line (`index_line`), shown in the preview, so a controller takeover can offer its predecessor's takeover note rewritten to the current holder and epoch, line and all.

### Changed

- Memory tidy worksheets use schema `toolkit-memory-tidy/2`; a worksheet from the earlier schema is refused with "Run check again".
- The programme parent reader returns the fence epoch beside the holder.

### Fixed

- `Works around:` ties are read anywhere in a note, such as mid-line after "How to apply", with an optional short parenthetical and up to 5 ties per note; before, only a line starting with it counted, so real workaround notes were never checked. A tie may sit in brackets. A mention in another form, or a second issue joined to a tie, is listed as unread and flags nothing.

## 3.296.0

### Changed

- **A ready pull request holds only its own task's next build:** `programme.cjs assign` and `reopen` refuse a new G1 build with `LAND_FIRST` only while a ready pull request of that same task waits to land, so builds on other tasks start beside it; the open-PR cap still counts all task work. `toolkit-merge-train.cjs load` and `find` name each ready pull request with its task, the controller check still flags it until it lands, and the turn-end free build slot check names picks beside a landing, leaving out only the task it holds.
- **The open-PR cap and the merge train cap are both 9:** new G1 builds wait at 9 open task pull requests (counting builds with no PR yet), up from 8, and `toolkit-merge-train.cjs build` takes up to 9 members, up from 6.

### Fixed

- **Rows lines name rows past 99:** a pull request body, a record comment or a G2 verdict can name DONE WHEN row 100 to 999 (such as `Rows: 101`), so a task page with more than 99 rows can have its later rows ticked when due.
- **The landing finder reads a pull request named in Refs as no task page:** `find` now reads a number a pull request body names the same way the sweep does, so row tags quoted in another pull request's body never decide whether a pull request lands.
- **A task waiting on its own open pull request is never the free-lane pick:** on hold or with every row ticked, it keeps its place in the pick order while that pull request is in CI or review.
- **A wait on another task's pull request blocks:** a pull request a task's page lists is its own only when no other unfinished task tracks it, so a wait on a shared pull request that another task tracks frees the lane instead of holding it.
- **A held row shows its note and goes stale when its own pull request merges:** a `NOW · LANE HELD` row waiting on its own pull request also shows any free-text note beside it (`Note: ...`), and `BOARD_ROW_STALE` names the row once that pull request merges.

### Older copies must update

- **Governed repositories raise min_toolkit to this release:** `Rows:` lines may name row ids from 100 to 999, which older copies read as a bad rows line.
- **Chats started before this update:** their turn-end check reads an attention cache holding nine `picks` (one per build slot) as malformed and says free build slots were not checked, until the chat restarts.

## 3.295.1

### Changed

- **This repository holds acorn by the held-package list:** the programme binding lists acorn in `dependency_updates.hold` and Dependabot no longer ignores it, so each new acorn version opens a pull request of its own (left out of the npm patch-and-minor group) that the dependency auto-merge workflow comments on as held and never arms; it lands through the owner's merge after its vet.

### Tests

- **Sweep sign-in guard:** the sign-in table now covers a missing governed token, a missing store token and a login without an App name after both mints report success, each failing with the fixed sign-in message and running no pass.

## 3.295.0

### Added

- **Release UAT checklist template:** `release-readiness-audit` ships `templates/release-uat-checklist.template.md`, the one living list a live deploy walks on its test app. Each line is an `e2e`, `agent-eye` or `human-eye` check with its role, screen width and expected result; a PR that adds or changes a visible feature updates it, and every UAT bug adds a line and a red-first test. Release UAT step 5 links it, and the readiness audit uses the list as its click-through list and offers to create one.

### Fixed

- **Naming rules that can fill in to a live name fail:** the rehearsal map checker now reads each `{...}` part of a naming rule as any text, none included, on both the rehearsal and the live side. So `app-{run}` beside live `app-db`, or `a{x}p{y}-db`, fails as a live name, as `app{run}` beside live `app` already did, and cleanup refuses such a bucket. The shipped example still passes.
- **The Hostinger and Coolify skill names release UAT at its approval step:** its default workflow asks approval for a production deploy only of a revision that passed owner UAT on a test app, linking the release UAT page.

## 3.294.3

### Fixed

- **A prompt check that fails or times out lets your message through (Claude Code):** the prompt hook no longer holds the owner's message when it is slow or broken. The message is sent with a note that the check failed; nothing more is recorded from it, so a later merge is still refused until Toolkit holds an approval, and an unanswered governance question is asked again. Hooks that guard tool calls still hold on their own failure.
- **A plain git read runs while a check is broken, even when it names merge or push:** with the shell reader missing, `git log -- docs/merge-notes.md`, a diff of a branch named for a push, or a read in a folder named for a merge are no longer held by the fallback screens of the Claude Code and Codex hooks.
- **One brace budget per command:** nested scripts (`bash -c`, `$(...)`, backticks, heredoc headers), the attribution check's nested reads and the merge check's segment reads now spend their command's one brace budget instead of a fresh one each, so a command padded with many nested brace groups is refused in time instead of read for many seconds.
- **The gate chat check refuses a padded bind or save:** in a planning or build chat, a plan bind, evidence save, push or new pull request whose brace expansions are too many to read is refused instead of passing unchecked with a note.

## 3.294.2

### Fixed

- **Source-lock audit reads repository names the way source watch does:** a retired internal repository written as a github.com URL, an ssh address, with a `.git` suffix or with surrounding spaces is still refused as an active upstream, and those spellings of Toolkit's own repository, or a name source watch cannot read as a repository, can no longer pass as an outside upstream whose `skills/` files are copied exactly under `repo/contracts/third-party/`.

## 3.294.1

### Fixed

- **A refused sign-in is tested the way GitHub sends it:** a new test fixture records GitHub's real refusal of a governance App token that asks for a permission the installation has not accepted. The test builds the sweep's refresh step input from the workflow's own lines, so a run sees a failed mint, no token and no App name, and the sweep still fails with the sign-in message. Wiring the step to a value that hides the failure now fails the test.
- **Test notes sit by their tests:** a note in the programme state tests is back above the test it describes.

## 3.294.0

### Added

- **Unclaimed tests fail the gate:** a new gate command, `node repo/scripts/run-tests.cjs --unclaimed`, fails when the repository holds tests no runner piece claims, so CI would never run them. It reads tracked files only and names each one: a file named like a test (`test_*.py`, `*.spec.ts`, `*_test.go` and the like) or one a bound runner's own tool would run (for unittest, any `test*.py` in a package below its folder), a test config (`pytest.ini`, `conftest.py`, `vitest.config.*`, `jest.config.*` and the like), a test tool in a dependency or project file (`package.json`, `pyproject.toml`, `requirements*.txt`, `go.mod`, `Gemfile`), a `package.json` test script that does not run the shard engine, and a CI step under `.github` that runs a test command (`pytest`, `python -m unittest`, `go test`, `npm test`, `node --test` and the like, split over shell line continuations or not) outside the engine. A `package.json` script that starts with the engine command is still read after it. The answer is a runner piece that claims the tests, or an ignore with its reason; an ignore that matches nothing is a finding too.

### Changed

- **Toolkit's design-system generator tests run in the test shards:** Toolkit binds the Python unittest piece to `skills/frontend-art-direction/tools/design-system-generator/tests`, so its four test files run once per system in the shard legs and count in the CI check, in place of the gate's separate `run-design-tests.cjs` step.
- **Python unittest piece:** a unit's run that holds a `FunctionTestCase` or a `DocFileSuite` file now gives that unit no result, since neither names the module it belongs to, so one shared by several units would be counted in each. Module, class and test names that are not ASCII are now read like ASCII ones, so a `TestCase` imported from a module named, for example, `modé` gives no result as an ASCII one does, and a unit's own non-ASCII class and test names count as its own.

## 3.293.2

### Fixed

- **Source-lock audit ignores letter case in repository names:** a retired internal repository written in another letter case can no longer come back as an active upstream, on a `skills/` path or any other, and Toolkit's own repository in another case can no longer pass as an outside upstream whose `skills/` files are copied exactly under `repo/contracts/third-party/`.
- **Frontend art direction reduced-motion line:** the skill's performance gate now says that when reduced motion is requested, motion is turned off but work indicators keep a slow fade, matching the Responsiveness guidance.

## 3.293.1

### Fixed

- **A stale registration never uninstalls a working plugin:** when Claude Code runs Toolkit current and only its registration lags, and `claude plugin update` cannot bring it current, refresh no longer falls back to uninstall and reinstall. A reinstall that could not complete used to leave Toolkit uninstalled; refresh now leaves the plugin as Claude Code runs it and reports the registration as still stale (action required), naming both versions and the fix.
- **A registration update asks for no new session:** when refresh rewrote only Claude Code's registration, the setup summary and install check said Toolkit "was installed this run" and asked for a new Claude Code session, though the copy Claude Code runs had not changed. They now name it as a registration update and ask for a new session only when the run changed the copy Claude Code runs.

## 3.293.0

### Added

- **Free build slots are owed work:** the controller's turn-end owed check now counts free build slots (the open-PR cap less the open task pull requests and the builds with no PR yet, counted as `programme.cjs assign` counts them) and lists one pick per free slot, in the pick order the check already uses, so the controller fills every free slot that turn; where its own rules rank or reserve slots differently, it picks by those. While a ready pull request waits to land, it says new builds wait for that landing instead of naming picks. A merge waiting only for the owner's card still names its free lane unless the slots already named picks. With no free slot nothing is listed. The attention cache now keeps a pick per build slot and the builds the cap counts, and each accepted `assign`, `reopen`, `interrupt`, `update` or `return` updates that task's build and pick at once, so a task started this turn takes its slot and is not named again. A cache an older Toolkit wrote is a note until the next refresh.

## 3.292.0

### Changed

- **Every deploy guide points to release UAT:** the secure CI/CD guide no longer says "staging first where possible". Every live deploy now runs on a test app first and passes end-to-end tests, agent UAT and owner UAT there at the same revision, and the production approval comes after that. The guide says how the owner gets the test app's link. The secure CI/CD skill, the Hostinger + Coolify deploy checklist, rollback template and production guide, and the self-hosted service safety skill each link the one release UAT page instead of restating it.
- **Last-live moves ask for the exact build:** a rollback or traffic move to the last live revision whose artefact is a version tag or build number (no digest or full commit SHA) now gets a notice and a read-back of the build by digest or commit. A traffic move reads it back before the move too and stops if it differs, since a moved tag still matches by name.

### Fixed

- **Rehearsal checkers print fewer pasted values:** a key name is printed only when it is upper-case snake case with words of at most 12 characters, so an upper-case value with a word over 12 characters pasted into a name list, such as a one-time-password seed, is reported by its place. A value shaped like a name can still print, so values stay out of name lists. Both checkers share that one rule.
- **Naming rules cannot hide a live name:** a rehearsal naming rule equal to a live name once its `{...}` parts are taken out, such as `app{run}` beside live `app`, fails as a live name, and an empty `{}` part is refused.
- **Clearer name refusals:** a refused address form is told the bare-name rule (no address, path or prefixed id) instead of "must be a plain ASCII name".

## 3.291.0

### Added

- **Held-package list:** the programme binding takes an optional `dependency_updates.hold`, a list of package names whose Dependabot pull requests never auto-merge, whatever `dependency_updates.auto_merge` says; each gets one comment naming it as held and waits for its vet and the owner's merge. So a governed repository can hold a package it vets by hand without ignoring its updates. The dependency auto-merge workflow (now v5) reads it first, names match in any letter case, and a list that is not a list of plain package names holds every update. No list, the default, holds nothing.

### Changed

- **Governance App sign-in message:** when the sweep cannot sign in because the App lacks a permission it asks for, such as Actions read-only, the message now names both steps: add it in the App's own settings first, then accept it on the installation.

### Older copies must update

- **Governed repositories raise min_toolkit to this release before their binding carries a held-package list:** it adds the binding property `hold` under `dependency_updates` (`dependency_updates.hold`), which older copies refuse.

## 3.290.1

### Fixed

- **Refresh keeps Claude Code's registration of Toolkit current:** Claude Code runs Toolkit from the managed checkout, but its install record (the registration) kept the version of its install, so `refresh toolkit` reported a registration many releases old as fresh. Setup now reads the registered version beside the version Claude Code runs; when the registration lags, refresh runs `claude plugin update` through the checked update path (uninstall and reinstall only as its fallback) and never rewrites a registration newer than the managed checkout.
- **Stale is never reported as fresh:** the setup summary, the plugin question's Current text and the install check name the registered version and say stale when it differs. A registration still stale after refresh is action required, naming both versions and the fix.
- **Old cache copy left to Claude Code:** after an update, the install check says whether Claude Code marked the old copy in its plugin cache as orphaned; its own cleanup removes it, and Toolkit never deletes inside that cache.
- **Registry file guarded:** every Claude Code plugin change now backs up `installed_plugins.json` too and restores its exact bytes if it no longer reads as JSON, naming the backup.

## 3.290.0

### Added

- **Map products get the map rules in the design system:** the design-system generator now lists every map rule from its bundled UX guidelines (visible attribution, a text alternative, keyboard pan and zoom, colour plus a second cue, colour-blind ramps, safe popups and the rest) for a product that needs a geographic map, such as a web map dashboard, a satellite imagery viewer or a delivery tracking app. They come as `map_rules` in the JSON and under `Map rules:` in the markdown, so "give me a design system for a web map dashboard" now carries keyboard pan guidance instead of only constraint names. A seat map (a seating chart) carries none.

## 3.289.0

### Added

- **Responsiveness guidance:** the frontend art direction component patterns have a new Responsiveness section: every control answers when pressed, while working and when done; a busy control keeps full strength and its width yet ignores a repeat press; results show early only for foreseeable, undoable actions (toggles, dismiss, reorder, rename, a confirmed delete) and are restored on failure, never for create, publish, pay, upload or server-validated work; one failure report, inline or toast; motion on transform and opacity only, with no fade on the first page load. The quality rubric's minimum bar now checks it, and the Loading states line about duplicate submits follows the busy rule.
- **Third-party source:** the guidance is re-authored from Smooth UX (`thinhledev/smooth-ux`, MIT) with attribution, a pinned source lock that watches only `skills/smooth-ux` and the root `LICENSE`, and a review cursor at the pin. Its code templates, audit recipe and parallel-subagent split are rejected.

### Changed

- **Source-lock audit:** an active third-party lock may now name an upstream's own `skills/` file when the entry is `adapted` or `excluded` and the upstream is a plain `owner/name` other than Toolkit's own repository. Every other `skills/` source path is still refused, so no lock passes off Toolkit's own published skills as upstream.

## 3.288.1

### Fixed

- **A secret pasted in as a key is no longer printed:** when the programme file, a state document, a rows list, a patch or a holder order has a key Toolkit does not know, the problem names a secret-shaped key only as "a secret-shaped key". Setup's not-ready line and the `Problem:` line of `toolkit governance status` repeat these problems, so they no longer show the key either.
- **The turn-on line names the right parent issue:** a turn-on from a version 1 programme file now says "parent issue #<n>" from the converted file instead of "parent issue #undefined".
- **Old task folder wording:** the old Task Scheduler folder was named after the repository in capitals unless the binding or the old task command named another; the Toolkit repository's binding named `\TOOLKIT\`, and every old Toolkit task's description holds `[toolkit-task v1`. The Bridge doc and the setup skill now say so, instead of giving `\TOOLKIT\` as the capitals rule's example.

## 3.288.0

### Added

- **A landing step auto mode refuses is answered on its retry:** when Claude Code's auto mode refuses a merge, a merge train `land` or a refresh `--land-refresh`, Toolkit's governance hook notes it (the new `PermissionDenied` hook) and tells the agent it may try again; the retry gets the exact allowed command instead of the same refusal: for a merge, the exact shape Toolkit lets through by itself, with the merge card as the fallback. A refused step that already was the exact command is told its allow line is missing and to add it with `toolkit permissions`. After a tap on Merge, Toolkit names that exact merge shape to run. The owner taps Merge instead of typing the merge line.

### Changed

- **Landing commands match the owner's allow lines:** every landing step Toolkit prints for an agent (the merge train's `find`, `join`, `land` and landed-check lines, the turn-end owed check, the landing route, the refresh land line) names the installed Toolkit copy by its absolute path, run alone, built from the same permission rows the allow lines come from. Text kept on GitHub names `node <Toolkit>/repo/scripts/...` instead of the checkout's `repo/scripts/...` path.
- **Auto-merge landings name the eligibility check first:** a lone ready pull request, a programme-update pull request and the turn-end landing step each name `toolkit-auto-merge-eligible.cjs` for the exact head before the merge, and merge only on exit 0. A train's merge step is the exact `gh pr merge <number> --merge --match-head-commit <full commit>` shape, without `--repo`.
- **A programme update behind main is brought up to date first:** `toolkit-governance.cjs programme-update` updates an open update pull request that is behind its base before naming it ready, or says to run `gh pr update-branch` when that fails.

### Fixed

- **Python unittest piece:** a unit's run that also holds another module's doctests now gives that unit no result in two more cases, where those doctests were counted in every unit that added them: a doctest whose name is not a plain identifier (a `__test__` key with a space or a dot, a non-ASCII function name), read from its header and its `Doctest:` line together, and a module's doctests that `DocTestSuite` skips as one stand-in under `-OO` (`PYTHONOPTIMIZE=2`), read from its `Skipping tests from <module>` line. A unit's own doctests in those shapes still count, and a skipped one is now named by its own header instead of by the test before it.
- **Python unittest piece, earlier note corrected:** the 3.282.2 note said which units get no result was unchanged. In fact a unit's own doctests on a nested class's method, on a method named like its class or under a dotted `__test__` key have been counted since that release, where they were refused before; another module's tests still give no result.

## 3.287.0

### Changed

- **The design self-check says what to do with sign-in pages, widths and reference screenshots:** a page behind sign-in is named in the `Design self-check:` line as `skipped (<page> needs sign-in)` instead of having no outcome, desktop and mobile width name example sizes (about 1280px and 375px), and a confirmed reference screenshot counts as an acceptance target alongside a mockup again. The Skill Safety Matrix row for `frontend-art-direction` now says the self-check drives the host's own browser on the app's own local or preview address, and what it may open without asking.

### Added

- **Staged changes:** the external operation preflight skill has a new reference for live changes with more than one step (an infrastructure-as-code apply, a migration, a host move, a DNS cutover, a rebuilt Coolify or VPS service): create, expand, migrate, contract, then delete, as separate stages, each with what must be true first, the expected change, a health signal, a hold point, an owner and a way back, plus when to split a stage and a short list of plan red flags. Each stage is its own plan, checker run and owner approval.
- **Recovery objectives:** the backup and recovery contract now keeps the data loss limit (RPO) apart from the downtime limit (RTO), each measured between named moments, and lists the keys, DNS, identity, outside services and operator access a restore depends on. The self-hosted service safety review points to both.
- **Third-party source:** both are re-authored from Infrastructure change readiness (`youdede/toolkit`, `plugins/infrastructure-change-readiness`, MIT) with attribution, a pinned source lock that watches only that folder and the root `LICENSE` and `NOTICE`, and a review cursor at the pin. Its two subagents, its finding record and its reply boilerplate are rejected.

### Fixed

- **Re-bump removes its scratch clones:** `toolkit-rebump-prs.cjs --apply` now removes the clone it makes under the checkout's `.tmp` folder once a pull request is re-bumped, unchanged or skipped, retrying a file Windows still holds. A held pull request keeps its clone for inspection and names it, as before. A clone that still cannot be removed is named in a `scratch_left` field and the result stands.

## 3.286.0

### Fixed

- **The opening outline lists a session context the gate route reader does not take:** a `<session-context>` opening tag with an added attribute, in any order (such as `untrusted="true"`), made the reader read the context as text while the outline reported it as fine. The outline now asks the reader's own context rule and lists `context-not-found`; the release smoke's cloud G2 row names it.

### Added

- **The design skill checks its own pages in a browser:** after building or changing pages, `frontend-art-direction` screenshots each changed page at desktop and mobile width in the host's own browser or screenshot tool, compares it with `DESIGN.md` (or the design sources found) and any confirmed mockup, fixes what looks off, and reports a `Design self-check:` line with what it checked and changed. It opens only the app's own local or preview address, with no sign-in, other sites or real user data, and reports `Design self-check: skipped (no browser tool)` when the host has none. This replaces the screenshot loop that ran only after a confirmed mockup.

### Changed

- **A DESIGN.md anywhere counts:** a `DESIGN.md` in any letter case anywhere the design-source pass looks, such as `docs/design/`, means the app already has one, so the skill reads it and writes no second one at the root.
- **One ask before writing DESIGN.md:** the generator rule that asks for approval now names only writes to the generator's `output/` folder, so writing `DESIGN.md` from the generator's picks needs no second ask.
- **Design generator:** a plural dashboard followed by a single design word ("agency building SaaS dashboards UI") is read as a business again, and a first-person tagline with `can`, `could` or `will` ("we can build design systems for SaaS dashboards") is no longer read as a request. The generator README names one more known limit: a site word before `selling` names the business even when the words name a kind of selling ("multi-channel selling dashboard").

## 3.285.1

### Fixed

- **A Codex gate chat keeps to its own job after a compaction:** a Codex G0, G1 or G2 chat that its controller never marked or recorded no longer gets the controller's lanes, owner steps and held landings in its "kept through compaction" block. Codex's session start now reads the prompt the chat opened with from its session log, whether the owner typed it or a controller's `create_thread` delivered it: a Gate line naming a gate with its Route line, as every gate brief opens, makes it a gate chat, which gets its own job from a gate record or the one line saying nothing was kept. It reads past what Codex itself writes first (its tool list, developer messages, the AGENTS.md text and the environment context), so an AGENTS.md that quotes a brief never makes a chat a gate chat. The owner's own Codex chats keep the controller's lists as before.
- **One brief reader for every host:** the Gate and Route line reader moved out of the gate route check into its own module, so Codex's session start and the gate route check read a brief the same way.

## 3.285.0

### Fixed

- **Task page comments:** the DONE WHEN rows reader and the known-limits reader now read HTML comments the same way, through one shared scanner checked against GitHub's own render. A checkbox shown after an inline comment's end (a comment opened after a row's text, a paragraph or a byte order mark) now counts as an unticked row, and the rows a comment opened again after `-->` hides are no longer counted. After such a comment, a fenced block stays hidden as a whole, and the rows and limits the page shows once the hiding ends still count.
- **Known-limits reasons:** an entry holding `<!--` or `-->`, in code or as an arrow, now names the mark it holds instead of saying it holds an HTML comment.
- **Hostile input tests:** the shared hostile cases now include free-text line breaks and invisible marks, so readers that ask for them run them, and a selection with no case fails instead of passing empty.
- **Spelled git and gh words are read as the shell runs them:** the attribution, credential, force-push, default-branch push and merge checks now read `$'\x67it'` and other `$'...'` escapes, a line continuation inside a word, a path's last part such as `/usr/bin/gi\t`, and bash brace expansion such as `{git,push}`, `git com{mit,}`, `{{gh,pr},merge}` or `gi{t..t}` as the git or gh command they run, so a commit with an AI trailer, a credential push or a pull request, or a push to the default branch spelled that way is refused like the plain spelling. The screens that run when a check cannot load read the same spellings. Brace expansion shares one budget per command, linear in its length: a command whose brace expansions spend it, such as thousands of empty `{,}` groups after a push, is refused with that reason where it names git or gh or may merge or push, instead of running past a hook's time limit.
- **Every merge the shell runs must be the one approved:** with one pull request approved, a plain merge of it in a comment or argument no longer lets a spelled merge of another pull request, or one with an extra option such as `--admin`, run beside it; the merge check now compares every `gh pr merge` the shell runs with the merges it judged. A line continuation inside a merge is read joined, as bash runs it, so a number split across two lines needs the approval of the joined number.
- **Wrapped merges say what wraps them:** a plain `gh pr merge` run through `bash -c`, `Start-Process` or another wrapper is refused with a message naming that wrapper, instead of one about quotes or escapes it does not have.
- **A quoted gh path is judged:** `"C:/Program Files/GitHub CLI/gh.exe" pr merge N` is now read by the merge check as the merge it runs.

### Changed

- **The programme sweep's governed repository token asks for Actions read-only:** the sweep's required-check reads need the workflow runs at a head, which a private repository's token reads only with that permission. The workflow template, the Toolkit repository's own copy and the cloud jobs contract (`repo/contracts/cloud-jobs.json`) now ask for it, and the governance check's token line lists it. The evidence store token is unchanged. An App made before Toolkit listed Actions read-only signs in to the sweep only once the owner adds it on the App's settings and accepts it on the installation; until then the sweep fails with its sign-in message, which now names that step.

## 3.284.0

### Added

- **The turn-end owed check names a moved head with no review running:** at a controller's turn end, the live landing read lists each open task pull request whose head moved past its last G2 PASS by more than a clean main merge or a version-only bump, judged by the same carry rule `toolkit-merge-train.cjs find` uses, while no review of that head is assigned or started. It is named whether or not the builder recorded a ready return, with its task where the cache knows the builder, and a head the read cannot follow in full is named too. A G2 the controller started for that pull request after the PASS, or an open G2 record naming it or its task, quiets it; a ready line for the same pull request and head names it once.

### Changed

- **A blocker that names its own task or the parent is the lane's own wait:** a readable `task #<n>:` blocker naming the task itself, or the programme's parent (a wait for a build slot, a lane or a controller handover), never holds a task as BLOCKED, never holds back its queue place or a free-lane pick, and is never a prerequisite. The board shows the task as LANE HELD with a `Lane wait:` reason, the sweep raises UNBLOCKED when only such waits remain, and writing a new one is refused with a message to put that wait in `next_action` instead; one already stored may stay or be removed.
- **Blocked tasks are checked first at turn end:** `programme.cjs status --turn-end` re-checks every blocker against live state and lists the tasks the board shows as BLOCKED before any other, saying when a blocker is only the lane's own wait.
- **A blocker no check can read is called out at once:** the owed check names a BLOCKED_RECHECK finding at the turn end that raises it, not four hours later, so a stale free-text blocker is proved or cleared by hand straight away.

## 3.283.1

### Fixed

- **Hook pack session-end caps:** the hook test pack now waits no longer for a plugin's session-end hook than the app lets it run, even when the hook names a longer timeout: 1.5 seconds for a Claude Code SessionEnd hook (a plugin hook's own timeout does not raise that budget) and 3 seconds for a Codex SessionEnd or Interrupt hook. Before, the pack gave the named timeout in full, so a slow session-end hook could pass the pack and still be stopped in the app. Toolkit has no such hook today, so no current pack row's wait changes.

## 3.283.0

### Changed

- **Fewer programme file updates:** governed repositories raise `min_toolkit` only to the newest release whose changelog says older copies must update, never to every release. The controller's turn-end check, `refresh governance`, `programme-update` and first setup all use that one rule, so a release without the section opens no programme file pull request, and a value is never lowered.
- **Programme file behind entry names its release:** the turn-end entry says which release the update raises `min_toolkit` to and, when that is older than the running copy, that it is the newest release older copies must update to.
- **Hook test pack reads the shipped changelog:** the pack's plugin copy now holds the CHANGELOG, as installed copies do, and a governed fixture can set `min_toolkit` to `flagged`, the newest release that copy says older copies must update to.

### Older copies must update

- **Governed repositories raise min_toolkit to this release:** from this release on, `min_toolkit` moves only to a release flagged like this one; copies older than it would keep raising it on every release.

## 3.282.2

### Fixed

- **Python unittest piece:** when a unit's run also holds another module's doctests, the message now names each doctest by its full dotted name (`doctest pkg.lib.triple`), read from the `Doctest:` line unittest prints on every Python version, instead of cutting a package module's name short (`pkg`). Other modules' tests are named `module <name>`. Which units get no result is unchanged.

## 3.282.1

### Fixed

- **Hook pack session-end timeout:** a Claude Code session-end hook that names no timeout now gets 1.5 seconds in the hook test pack, the budget Claude Code gives all its session-end hooks together; it got 600 seconds, so a slow one could pass the pack while the app stopped it. The pack's table of host default timeouts now holds milliseconds, so it can hold 1.5 seconds.

### Changed

- The writing-for-readers playbook says in its own words that smaller tics count only in groups, so it no longer echoes a six-word run of the upstream Humanize Writing text it was adapted from.

## 3.282.0

### Added

- **The turn-end owed check names a ready review or build that has not started:** in the Claude desktop app, a G1 the controller started whose newest working turn (or a reply carrying the block) ends with a `toolkit-return` block requesting READY_FOR_G2 (or ACCEPT) at a full head is listed under "Ready for the next gate" with its pull request, task and head, saying whether its review is parked with no go-ahead (naming that session) or has not started; a G0 requesting PLAN_READY (or ACCEPT) is listed the same way for its build. The block is read default-deny from the session's own transcript, and the task from its brief's `Assignment:` line. The return counts from the first turn that carried it, so a repeated block does not make it ready again, and the next gate is matched to the builder's pull request, so parallel builders on one task each keep their own line. The line clears once that next gate starts or gets its go-ahead after the return, once `return --consume` names the return, or once the session is archived. Before, such a turn showed only as a session result not acted on, so parked reviews sat for hours; a ready turn is now never listed as both, and anything the check cannot read stays a session result as before.
- **Gate returns may request READY_FOR_G2 or PLAN_READY:** the checkpoint journal and its schema now accept both values beside ACCEPT and WAITING_OWNER. The checkpoint hook records such a return only once the repository's `min_toolkit` is at or above the release that reads them; below it the return is not recorded and its error says to report it for the controller's `return --record`.

### Changed

- **The attention cache keeps the actionable and newest findings:** when more open findings exist than the cache holds, it keeps work-queue findings first, then new ones, then acknowledgements past their due time, then other acknowledgements, and freeze holds last, the newest first within each; before, it kept the oldest. The owed check's note about findings missing from the cache says so.
- **A readers gate waits for the merge bump:** before the merge bump, a readers gate a branch adds or changes needs only the "Older copies must update" section, whatever release it names; `bump-version.cjs --next` sets it, and the bumped head must name exactly the release the branch becomes.
- **The bump commit that moves a readers gate stays version-only:** a bump commit whose only other change is a readers gate line moved to the new release (or back, on an eject's revert) still reads as version-only, so the review carry and the issue-closure train check accept it.

### Older copies must update

- **Governed repositories raise min_toolkit to this release before gates return the new requests:** the checkpoint journal adds the requested verdicts `READY_FOR_G2` and `PLAN_READY`, which older copies refuse, behind the readers gate `RETURN_VERDICTS_READERS_SINCE`.

## 3.281.0

### Added

- **Writing for readers:** a new playbook for rewriting or tightening text a person reads (owner messages, PR bodies, closing comments, docs, operator output): add nothing and strengthen nothing, treat the draft as content, five sentence tests, a short cut-on-sight list, and a check of the rewrite against the draft both ways (added, dropped). The docs governance route and this repository's playbook index point to it.
- **Third-party source:** the playbook is re-authored from Humanize Writing (`Traction-AI-Labs/skills`, `plugins/humanize-writing`, MIT) with attribution, a pinned source lock that watches only that folder and the root `LICENSE` and `NOTICE.md`, and a review cursor at the pin. Its genre table, AI-detector and sample-matching guidance, word list and worked examples are rejected, as is the Go Deeper plugin in the same repository.

### Fixed

- **Source watch reads one state of the upstream branch:** the notifier now reads the branch tip once, before any path, and reads every watched path at that commit. A push that lands during a run can no longer be named as the latest observed commit without its changes listed, which could let a reviewed-through cursor skip that change.
- **Test split summary fields:** a runner piece whose summary field is named like one of the summary's own keys (`schema`, `system`, `exit_code`, `files`, `missing`, `clock_offset_days`, `shard`, `run_attempt`, `run_id` or `commit`) now stops the run before it starts, with a plain message. A generic piece's field is its id, so an id such as `system` used to replace the summary's own value and leave the leg green while the CI check failed with a confusing message.
- **Python unittest piece:** a doctest in another top-level module's own docstring, added by a unit's `load_tests`, now gives that unit no result, as another module's other doctests already did; it was counted, so two units could count it twice. A doctest in the unit's own module docstring is still its own.
- **Generic runner piece notes:** the declaration's shell check is described as a guard against mistakes: it refuses a known shell or env as the program, not a wrapper in front of a shell or an interpreter one-liner.
- **Test split tests:** new tests pin guards no test failed on before: a summary-field clash with a bound piece that has no unit in the run, env refused as a program, `*` staying inside one folder, the 64 MiB JUnit report limit, the runner-piece id check's heading in every mode, and a generic unit failing when its command exits non-zero with a clean count.

### Changed

- **Hook pack groups:** CI's Linux hook pack now runs in two groups of families, like Windows (`attribution+closure-matrix+env-edit+governance+merge+merge-auto+merge-launch+push` and `closure-shell+fault+gate-chat+issue-closure+merge-sequence`), and Windows has a seventh group so `fault` and `governance` run in separate jobs (`attribution+issue-closure`, `closure-matrix`, `closure-shell`, `env-edit+fault+gate-chat+merge-auto+merge-launch`, `governance`, `merge`, `merge-sequence+push`). The Linux pack had reached 96% of its 360-second budget and the Windows fault and governance job 84% of its 420; each Linux group now takes about half the old Linux time, and governance runs without the slow fault rows. Every row and host still runs once on each system.
- **Hook pack scoreboard:** each family's line now ends with its seconds, its rows' own times added up, and a line under the table says how many rows ran at a time, so the CI groups can be balanced by measured time.

## 3.280.2

### Fixed

- **Text after a comment's closing line is read:** when a comment runs over several lines, the text the page shows after its `-->` on the closing line is now read by both readers, as it already was on a one-line comment. In the limits section it is an entry that never holds, as is any entry holding a comment's `-->`, so an approval written after a comment that began earlier in a paragraph never holds either; under DONE WHEN or ROWS a checkbox written there counts as an unticked row.
- **Empty comments hide nothing:** `<!-->` and `<!--->` are whole comments, so the lines after them are read as page text instead of being skipped up to the next `-->`.
- **Progress and the close step check the limit's record:** an accepted known limit whose owner record does not hold (a mistyped record ID, a record that is not the owner's) now counts as an open row in the task's Progress count, and the board no longer says `Controller: close it` for that task. Both now agree with `LIMIT_NOT_HOLDING` and the ready-to-close check.

### Changed

- **Size caps sit just under real harness limits:** the combined Codex instruction check now caps at 95% of Codex's 65,536-byte limit, and a new check keeps the user CLAUDE.md (a realistic own section plus the Toolkit global block) and root AGENTS.md under 95% of the 40,000 characters at which Claude Code starts its startup size warning.

## 3.280.1

### Fixed

- **Dependency auto-merge on GitHub Free:** on a private repository where GitHub Free does not enforce default-branch protection, dependency auto-merge is now not on the plan instead of drift, so no session start says the settings have drifted every time. The summary still names it as not available there, and the finish lists it with what GitHub Free does not offer.
- **Required checks not merged yet:** after a yes, allow auto-merge waiting for this working tree's required checks to be merged is held for the controller, as the summary already says it, instead of a failed run that says to try again.
- **Protection drift not read yet:** the protection row from the background check now says refresh governance shows it once it can read GitHub, like the security row, instead of promising a fix it may not offer.
- **Faster version and readers-first checks:** the version check reads its base files in one git run, and the readers-first check keeps the base's readers gates with the base files it already keeps, so the readers-first table test runs well inside its time budget.

## 3.280.0

### Added

- **Every chat keeps a summary through a compaction, in Claude Code and Codex:** the session start that follows a compaction now adds the "Kept through compaction" block in Codex too, after its own lines and within 8,000 characters. A Codex gate chat gets its own job back when the controller recorded its gate session with Codex's session id, and a Codex chat no Toolkit launcher started gets the controller's lists (lanes in use without the live-lanes figure). A chat these records hold nothing for (a plain folder, governance off, no records, a chat another chat started, a Claude Code cloud session) now gets one line saying so, instead of nothing, so it never reads its compaction summary as whole.

### Removed

- **The compaction-rotation wording test:** the test that kept the removed "rotate a chat because it compacted" rules from coming back is deleted with the task that removed them. The rules stay removed.

## 3.279.4

### Fixed

- **Hook pack timeouts:** a hook entry that names no timeout now gets its host's documented default in the hook test pack: 600 seconds on Claude Code and Codex, 30 seconds for a Claude Code prompt hook and 1 second for a Codex session-end hook (it was 60 seconds everywhere).
- **Hook deadline tests:** new tests run the Claude Code governance hook as its command does and check that its deadline counts from the process start: 90 seconds for a tool call (with one second left, a merge is refused with "ran out of its own time" and reads nothing from GitHub) and 7.5 seconds for a prompt.
- **Windows hook pack jobs:** rows of the merge family moved, unchanged, into two new families that run in lighter Windows jobs: its 94 launch rows into `merge-launch` (with the env-edit group) and its 30 auto-merge rows into `merge-auto` (with attribution and issue-closure), so the merge job is no longer close to its 420-second budget. The pack's expectation check no longer counts a row moved unchanged to another file as changed.
- **Changelog wording:** the 3.279.1 entry now lists the GitHub writes whose closing words are checked as examples, adding writing `gh api` calls and GitHub connector writes.
- **Accepted known limits are never held silently:** an entry under ACCEPTED KNOWN LIMITS that does not hold (a mistyped record ID, no owner record, no doc line) is now named in a `LIMIT_NOT_HOLDING` finding on its open task, with its line and why, and `programme.cjs status` shows it beside the row count. Before, the task just never read ready to close and nothing said why.
- **The limits reader keeps entries apart:** a paragraph entry no longer takes the bullet or tagged line under it, and a line or nested item that opens with a `**PR <n> G2` tag starts its own entry, so an unapproved finding never borrows the approval above it.
- **Text after a comment is read:** text a page shows after a comment's `-->` on the same line is read by both readers. In the limits section it is an entry that never holds; under DONE WHEN or ROWS a checkbox written there counts as an unticked row, since the page shows it as text, never as a box.
- **Reconciler docs:** the skill now says a limit alone never reopens a closed task; only rows left do.

### Changed

- **Fewer Toolkit-set byte caps on loaded text:** the n8n adapter's 700-byte cap, the takeover playbook's 30,230-byte cap and the Claude Projects instruction block's 6,200-byte cap are gone. The block cap was its own cap on the text every project loads, separate from the Projects skill budget, with no host cutoff behind it. The Codex combined limit, the gate rules cap and the Projects skill budget stay.

### Older copies must update

- **Governed repositories keep min_toolkit at the readers-first release or later:** this adds the finding code `LIMIT_NOT_HOLDING`, which copies from the readers-first release on read as a code they do not know; the sweep raises it only once the binding's `min_toolkit` reaches that release.

## 3.279.3

### Fixed

- **Source watch names the right commit when two watched paths changed:** when a path-scoped lock's folder and a `watch_also` file such as the root `LICENSE` both changed, the notice's "Latest observed commit" named only the folder's newest commit, so a reviewer who set the reviewed-through cursor to it got the licence notice again on the next run. It now names the newest of the changed paths' commits, the one that already holds the others, or the branch tip when the changes landed on separate merged branches, so a cursor set to it clears every changed path.
- **The Truthstone lock's root licence watch is pinned by a test:** deleting its `watch_also` key no longer passes every check.
- **The lane cap holds without a settings file:** a gate start (`programme.cjs assign` and `reopen`) with no readable controller settings file for the repository, because none was made yet, the file cannot be read or names another repository, or there is no place for one (the cloud sweep running a holder order), is now held to Toolkit's default of 1 lane instead of no cap. `uncapped` in the settings file still means no cap.
- **Closing words read the drawn rows table strictly:** the closing check's reader of a task's drawn ROWS table (shared with the sweep's reopen of a closed task) no longer reads an open row as dropped when its text is struck through in two parts (`~~a~~ b ~~c~~`, which GitHub shows half struck), and a line that starts like the `<done> of <rows>` line but holds a pipe now makes the table unreadable instead of being skipped. Both shapes now keep `Closes #n` waiting.
- **Rows records count only for the one pull request they name, after it merged:** a record comment stands in for a merged pull request's `Rows:` line only when it names that pull request alone and was made at or after its merge. A plan written before the merge, or a record naming two pull requests, no longer settles a pull request's rows; its own body line decides, so ROWS_UNTICKED asks for a fresh record after the merge.
- **The reopen reads rows records whenever a merged pull request names the task:** the sweep's reopen of a task closed with rows left read the task's record comments only when the pull request bodies alone left a row open, so a newer record that renumbered a pull request's row or cut it to `(part)` was skipped exactly when it changed the answer. It now reads them whenever a merged pull request names the task.
- **Release notes corrected:** the 3.278.0 notes now say that a computer whose controller settings say `uncapped` needs every Toolkit copy there at 3.278.0 or later, the "Moved row ids" heading now says owner tests stay off the pick only for tasks with rows set, and the merge train "Ejected" note now names the issue-closure hook and the `issue-closure` CI job (the merge hold's closure check never reads owner tests). The programme skill's `reopen` row now says every reopen of an accepted gate needs a free lane.

## 3.279.2

### Fixed

- **An empty workflow-runs answer never reads as "no runs":** GitHub may hide a head's workflow runs from a token without Actions (read) instead of refusing them (an empty REST list, or a null `workflowRun` with no GraphQL error). Every required-check read (the programme's close list and boarding, the merge-train finder and `land`, the refresh landing, the merge card check and the landed check) now stops on GitHub Actions check runs with not one workflow run beside them, naming the Actions (read) permission (`CHECKS_NEED_ACTIONS_READ`), as it already did on a refusal. One unplaced run beside a placed one still reads unknown.
- **The Governance App asks for Actions (read):** a new App's setup page and the setup screen now list Actions read-only, which the required-check readers need on a private repository. An existing App gets it only once its owner accepts the new permission on GitHub; the sweep's token does not ask for it yet.

## 3.279.1

### Fixed

- **Merge check time:** the merge check now has 90 seconds for its GitHub reads on Claude Code and Codex (was 7.5 seconds on Claude Code and 50 on Codex), and both apps stop the hook at 120 seconds (Codex's edit and connector hook named no time limit before, so it had the app's default). With GitHub answering each read in about a second, a merge train that closes several issues no longer stops itself with "Toolkit's check ran out of its own time" before it can merge. Calls that read nothing from GitHub still answer at once; GitHub writes whose closing words are checked (such as `gh issue close`, `gh pr create` or `gh pr edit` with closing words, writing `gh api` calls and GitHub connector writes) read GitHub too and can now wait up to 90 seconds. On Claude Code, prompts keep their 10-second limit.
- **Merge hold:** PowerShell's special escapes such as `` `t `` are now read as PowerShell reads them in every shell, so a session started through PowerShell from Claude Code's Bash tool (``pwsh -Command 'codex exec -C git merge`t618'``) and a Codex launch with two escapes, one glued before merge (``codex exec please`tmerge`t618``), are refused instead of handing the new session `merge 618`.

## 3.279.0

### Programme

- **Accepted known limits on task pages:** a finding the owner parks instead of fixing goes in a new `## ACCEPTED KNOWN LIMITS` section, right after DONE WHEN. Each entry names the owner's record comment on that task and the doc line that writes the limit down. An entry that holds never blocks closing the task and is never a DONE WHEN row. Entries may be bullets, numbered items or a paragraph that names a review finding, an owner record or a doc line; one with an HTML comment never holds. One with no owner record, a record on another issue or a record that is not the owner's counts as an open row: the sweep holds READY_TO_CLOSE and OWNER_OK_CLOSE for it, raises CLOSED_ROWS_UNTICKED on a task closed with it, and counts it in the Progress total.
- **A parked finding lands its pull request:** the landing read (`find`, LAND_DUE and the board) counts a review finding parked as an accepted known limit as handled, as it does a row.
- **Page layout keeps the section in place:** the page layout reads ACCEPTED KNOWN LIMITS as its own part after DONE WHEN, so a task with rows set no longer holds its page when a limit is added, and a section written lower down moves up to its place.

### Rules

- **Long waits in the background:** the global rules now say to run long waits (CI watches, builds, slow record writes) in the background where the host supports it, so a user message sent mid-turn is not held.
- **No Toolkit byte caps on always-loaded text:** the per-file caps on the global rules, governed rules, root AGENTS.md and the controller files, and the census startup-text budget, are gone. The check that the user and repository instruction files fit Codex's raised limit stays.

### Fixed

- **Main's CI waits for each required check's own workflow:** the merge-train finder, train `land` and the programme's boarding read now count main's CI as still running at a new head (its first ten minutes) until each required check has a run from its own workflow file there. Before, a pass of the same name from another workflow file read as unknown, so main read as done and a landing could start before main's own run began.
- The programme skill and the shared check reader now say that a required check passes only from its own workflow file on the default branch, that unreadable default-branch workflows hold every check (`PRODUCERS_UNREADABLE`), and that a pull request editing that file's job is for the owner's review of the workflow change. The gate rules again write the merge-readiness check as `--base <base SHA> --head <head SHA>`, since it takes only commit SHAs.

## 3.278.0

### Changed

- **Toolkit's scripts stay plain ASCII:** a new check fails when a script under `repo/scripts` gains a character outside plain ASCII, such as a pasted byte-order mark, and asks for an escape like `\uFEFF` instead. Scripts that already held such characters are listed with their counts, and the list only shrinks. The merge train's review-carry reader now writes its byte-order mark as an escape, with the same behaviour.
- **Gate starts check the lane cap first:** `programme.cjs assign` and `reopen` run one start check with two layers. First the lane cap: a G0, G1 or G2 start that would take the lanes in use past this computer's live lanes is refused (`LANE_CAP`); a task's builder and reviewer share one lane, and with no lane cap or no settings file nothing is held. Then the open-PR cap, unchanged: it counts G1 and G2 work (an open task pull request keeps its slot through review and fix rounds, plus builds with no pull request yet) with G0 outside, and its fix-round and successor exceptions never get around the lane cap.
- **Closing words wait for the last row:** the issue closure check (the hook, the merge hold and the `issue-closure` CI job) refuses `Closes #n` and the other closing words while task n keeps an unticked DONE WHEN row that the pull request's own `Rows:` line does not settle, and asks for `Refs #n` instead. A merge train carries each member's `Rows:` lines (`toolkit-merge-train.cjs find` copies them), one `Rows #<task>:` line per task, so a train carrying a task's last-row pull request passes as that pull request does.

### Added

- **Source watch sees a licence change at an upstream's root:** an active `SOURCE-LOCK.json` that watches one upstream folder (`watch_path`) may also list `watch_also`, up to four upstream files outside that folder, meant for the root `LICENSE` and `NOTICE` files. The scheduled notifier compares each one the same way as the folder and raises a review notice when any changed, naming the changed files and their newest commits. The Truthstone lock now follows its upstream's root `LICENSE`, and its watch allowlist names it.
- **The lock audit checks `watch_also`:** `npm run audit:source-locks` refuses the key without `watch_path`, on a retired lock, as anything but a list of 1 to 4 paths, with an entry named twice, inside or containing `watch_path` or another entry, or not a canonical plain path by the `watch_path` rules. The notifier runs the same check before its first GitHub request and stops on a bad lock.
- **No lane cap:** the controller settings can say there is no live-lane cap: `toolkit-controller-settings.cjs set --here --live-lanes uncapped --owner-said "<the owner's words>"`. With it, the turn-end lane-hop check and the queue's lane-hop line stay quiet, `show` and the governance table say "no cap", and a merge waiting for the owner always names the next pick for a free lane. New builds still wait while the open task pull requests are at their cap.
- **Closed tasks with rows left reopen:** the programme refresh reopens a task closed as completed while a DONE WHEN row is still unticked and no merged pull request's `Rows:` line settled it whole (for a task with rows set, a row not done, moved or dropped), with one comment naming those rows; the task its last-row pull request closed stays closed, and rows under a ROWS heading reopen nothing, once per close and at most 10 tasks a pass. It starts once the programme file's `min_toolkit` reaches this release.

### Fixed

- **Merge hold:** in a command that starts a Claude or Codex session, branch upkeep wording is now also judged in each argument on its own, as the shell parts them. A flag value ending in `git` before a prompt starting `merge` no longer completes `git merge` across the two arguments and hides the merge, so `codex exec -C git merge" 618"`, `claude --append-system-prompt git merge\ 618` and the PowerShell backtick forms, special escapes such as ``codex exec -C git merge`t618`` and ``merge`u{20}618`` included, are refused instead of handing the new session `merge 618`. Upkeep wording whole inside one prompt argument still starts; upkeep split over unquoted arguments, such as `claude -p git merge origin/main`, is now refused too.

### Older copies must update

- **Governed repositories raise min_toolkit to this release:** it adds the effect kind `reopen_child`, which older copies refuse in the parent's pending effects, behind the readers gate `CHILD_REOPEN_READERS_SINCE`.
- **Every Toolkit copy on a computer whose controller settings say no lane cap updates to this release:** it adds the live lanes value `uncapped` to the controller settings file, and an older copy reads that whole file as damaged ("a live lanes count outside 1 to 9"): on that computer its settings `show` and `set` and its controller takeover refuse, and its turn-end checks find no readable settings, until it updates.

## 3.277.0

### Added

- **Test time limits rest on a recorded CI measurement:** `repo/contracts/ci/test-duration-spread.json` records, per test file and system, the sample count, median, 99th percentile and maximum of its time across the passing shard runs of recent Validate runs, and a test fails while any recorded 99th percentile is not under its file's limit. `node repo/scripts/measure-test-spread.cjs --runs 400` measures again; `--write` records it, gives a file whose 99th percentile reaches the per-file budget a raised budget just above it with the measurement as its reason, and removes such a raise once the file is back under or no longer measured (split, renamed or removed).

### Fixed

- **A Windows test flake in the Codex app-server shutdown tests:** the fake Codex that answers and then cannot be stopped now hands the answer to its pipe keeper, which writes it only after the fake has exited. On a slow runner the old fake could still be running when the caller stopped the process tree, so the stop ended it together with its keeper and the "never exits" case read the answer instead. A case holds the fake 1.5 seconds after answering to prove it.

## 3.276.0

### Added

- **Opening outline for the cloud G2 smoke:** `node repo/scripts/toolkit-opening-outline.cjs` prints the shape of a thread's opening transcript entry as JSON (its tags in host words only, with any other word shown as `?`, escape counts, the session context's nonce length and character classes, and the gate route reader's own reading), never its text or the nonce, and lists each way it differs from the one cloud opening shape the reader was built from. The release smoke's cloud Projects G2 spawn runs it and stores the output.

## 3.275.2

### Fixed

- **A plain git read still runs while a check is broken:** when Toolkit's shell reader or governance check cannot load inside a repository, Claude Code and Codex now let `git status`, `git log`, `git diff`, `git show` and `git rev-parse` run when written as plain words about this repository, so the agent can see what is wrong. The read is still held if it has a comma or caret (which Windows shells can turn into an option), names a path outside the repository or Toolkit's own folder or user-state, runs in Toolkit's own folder, or (on Codex) asks for another shell program or folder. Every other call is held as before, and so is that read if its own small reader cannot load.
- **Broken merge checks read spelled words:** when the merge check fails, or cannot load at all, its fallback screens now also read the call without quotes and escapes, so `git pu"sh" origin main` or `gh pr me\rge 7` is refused like the plain spelling.
- The readers-first check reads every index or length set of a local list from the syntax tree, with any assignment operator, `++`, `--` or `delete`, in parentheses or with the target and operator on different lines. Before, `(keys[4]) = 'x'` or a set split over two lines left the list counted as unchanged, so a spread of it was read as its declaration.
- The readers-first check reads any word after `?.` as a property name, as after `.`. Before, `doc?.of / 2` (or `x?.yield / 2` in a generator) was refused as an unterminated regular expression, and such a division split over two lines could hide the code after it.

## 3.275.1

### Changed

- **Leftover scan names retired n8n helper copies:** a repository holding a copy of Toolkit's retired n8n import/export helpers (`n8n-workflows/scripts/` or `scripts/` with Toolkit's `n8n-helper-set.json`) gets its own line in every governance state: Toolkit no longer ships or updates the copy, so it is the repository's own now, to keep if its CI or people use it and remove if not. The governed cleanup never deletes it, and a same-named script without that manifest is not named.
- **Merge train carry over generated-block conflicts:** a passed review now carries over a main merge whose only conflicts are inside generated text CI checks (the README's synced contract block, or a whole synced file), when the rest of each such file is exactly both sides' changes and the head's Validate workflow runs both syncs' checks with sync code that is the running Toolkit's own. Any other conflict still needs a delta review. A sync-output-only pull request now needs that same sync code at its merge base and head, so a sync that stopped writing a file cannot let a hand edit of it board unreviewed.

## 3.275.0

### Added

- **Merge train load:** `node repo/scripts/toolkit-merge-train.cjs load [--json]` prints the open-PR cap's load in one line, `Open task work: <n> of 8 (...); new builds wait (...)` or `...; new builds may start`, then each ready pull request with its `find --pr <n>` step; the line itself names every ready pull request. It only reads, and it reads exactly what `programme.cjs assign` refuses a new G1 build from, so the two never disagree. Where Toolkit's GitHub governance is off (disabled or undecided) it says there is no cap. Where governance is on but its merged binding read is stale or incomplete, assign refuses, so `load` says the load is unknown and names the governance status step. A read that fails exits 2 and names why.
- **Find shows the load:** `toolkit-merge-train.cjs find` prints the same load line under its result; a load it cannot read is named, and find goes on.
- **Controller check landing row:** `toolkit-controller-check.cjs --checkout <dir>` runs the merge train's `load` in a chat where governance is on and needs attention while new builds wait (a ready pull request waits to land, or the open task work is at the cap), naming every ready pull request and its find step, so ready pull requests land before a new slice starts. A Claude Projects run skips it.

### Fixed

- **Open-PR cap counts every running build:** a follow-up G1 on a task the catalogue calls COMPLETED reopens its lifecycle and now counts toward the cap; only a G1 gate left live on a task whose lifecycle is DONE or RETIRED is left out.

## 3.274.0

### Changed

- **The design skill writes DESIGN.md for a new app:** when material design work builds or redesigns an app with no `DESIGN.md` or `design.md`, `frontend-art-direction` makes its discovery pass, asks the user once for a brand voice, design or site to follow, then writes `DESIGN.md` from the sources found, that reference and the generator's picks, and reports it with a `DESIGN.md: written (<sources>)` line. It never overwrites or rewrites an existing one, and keeps shipped code tokens as they are. This replaces the old offer that waited for the user's yes.

### Fixed

- **Design-system generator taglines:** "we build design systems for SaaS dashboards" and similar `I` or `we` taglines are no longer read as a request for a design system, so they keep their own pattern; "we create a design system for our analytics dashboard" is still a request.
- **Design-system generator compound nouns:** a site word before `building`, `offering` or `creating` used as a noun ("school building energy dashboard", "service offering dashboard") no longer reads as a business making dashboards, so it gets the app layout; a business is read only with a plural dashboard (also "dashboard templates"), the word `selling`, or an article ("agency building a SaaS dashboard", "agency selling dashboard templates").

## 3.273.0

### Added

- **Rehearse before redeploy:** `external-operation-preflight` has a new page, `references/rehearsal.md`, for a rehearsal app built each release from a names-only resource map. It covers the release steps, the schema-only database branch and its migration ledger trap, a kept rehearsal bucket on live's provider with a bucket-scoped token, the four check profiles (seed, verify, reopen, live-readonly) with metadata-only results, and what the owner's standing OK may cover.
- **Rehearsal map checker:** `scripts/rehearsal-map-check.cjs` fails a map with a value in a secret field, a resource with no delete step, a rehearsal name equal to a live name, an app env name nothing in the map supplies, or cleanup naming a bucket that is not a rehearsal bucket. Names must be bare (no address, path, prefixed id or trailing mark), so one resource never passes as two names. On PASS it prints the map hash and what the standing OK covers.
- **Settings names checker:** `scripts/settings-names-check.cjs` compares an app's env key names with the release settings file by name only; missing or extra names fail. A number under a secret-shaped name counts as a secret. Neither checker reads a value from the app or prints one, and a name is printed only when it is upper-case snake case.
- **OOP by default principle:** the global Development Principles carry one new line: stateful or effectful code lives in owner objects behind interfaces, with dependencies passed in, and plug-ins (hosts, stores, transports) are adapters, never branches in shared code. It points to the OOP design playbook, which holds the full policy.

### Changed

- **Before-the-action read-backs run first:** the skill's step 6 and the release UAT step 8 now run every `before the action:` read-back before the change and stop if one fails, then do the other read-backs after it.
- **Design policy has one home:** the gate rules' design policy is now a pointer to the OOP design playbook that keeps the review duty (check the actual state and effect owners and their dependency contracts, not class counts). The playbook says both rules point to it.
- **Harness fence move limit stated plainly:** the fence sees only the moves git pairs as a rename, so a copy (the original kept or trimmed), a merge into an existing file, or a move with about half the file rewritten or added is not seen as a move. The fence header, the playbook and this note say so. A file that held harness code at the base and is deleted now gets a note asking the reviewer to check where its code went; a copy whose original stays gets none.
- **Harness fence move advice:** a move into a skipped or unread path fails while the file held harness code at the base, even when the same change takes that code out. The error and the closing line now say to take the harness code out in an earlier change, then move the file.

## 3.272.0

### Added

- **Codebase census and ratchets:** `node repo/scripts/toolkit-census.cjs report` measures Toolkit's own source (file sizes and effects, repeated helpers, startup text, copied model ids, require cycles and a dead-code list to check by hand). CI runs `toolkit-census.cjs check`, which holds four numbers in `repo/contracts/census-ratchets.json` that only go down: lines of each oversized code file, the bytes every session loads, model ids copied outside the registry, and require cycles. A rise needs an owner decision record named on its entry; `toolkit-census.cjs baseline` prints the lowered numbers.

## 3.271.0

### Added

- **Test runs over several runner pieces:** one `run-tests.cjs` run, a CI leg or named files, may now hold test units of several runner pieces. It keeps one temp folder and one summary, starts each piece's runner in turn on only its own units, and fails when any piece fails or leaves a unit with no result; a piece's result never counts for another piece's unit. Summary fields two pieces both set, or two pieces with one id, stop the run before it starts.
- **Generic runner piece:** `repo/scripts/test-split/pieces/generic.cjs` runs a test runner Toolkit has no piece for, from a repository's declaration: an id, a pattern over its tracked files, a per-unit command as an argument list with `{file}` for the unit (no shell), and a count rule, either a JUnit XML report path or a pattern that exactly one output line matches. The declaration, the JUnit reader and the count reader each refuse anything outside their shape, a JUnit report from an earlier run is never counted, and a unit whose count shows a failed test or no test fails even when its command exits 0. No Toolkit leg uses it yet.

### Changed

- **Moved clock on Python units:** `--clock-offset-days` or `--clock-ahead` over a unit whose piece cannot move the test clock (unittest, generic) now stops with a plain message before any run folder exists, instead of a stack trace.
- **Python unittest runs that hold another module's tests:** a unit whose results name tests of another module (a package `load_tests` that ignores its pattern, an imported TestCase class, or another module's doctests added by `load_tests`) now has no result and fails the run, naming the module and the fix, instead of counting those tests in every unit.
- **Test hardening:** the unittest colour test clears `NO_COLOR` and `PYTHON_COLORS` so it fails on every computer when colour leaks in, and the unittest reader's reset after a skipped test is tested.
- **A required check passes only from its own workflow file:** every merge reader (the programme's pull request reads, the merge-train finder and land, the refresh landing, the merge card check and the landed check) now counts a passing GitHub Actions run of a required check only when it comes from the one workflow file the default-branch protection check places that check at. A pass from another workflow file with a job of the same name reads as missing, and a failure from it still turns the check red.
- **Unreadable workflows hold:** when the default branch's workflow files cannot be read (the programme's GitHub read, or git at the commit the merged binding was read from), no required check reads passed, and each reader says why and what to run. A required check the protection check cannot place at one workflow file reads as before.
- **One read, no new request:** the programme reads the default branch's workflow folder inside the pull request reads it already makes, once per reader; the merge commands read it with git from the local clone.
- **Merge eligibility command carries the Toolkit path:** the gate rules and the Projects controller skill give `node <Toolkit>/repo/scripts/toolkit-auto-merge-eligible.cjs`.

## 3.270.2

### Changed

- **Dashboards get the app layout:** the design-system generator gives any query whose main phrase is a dashboard ("web map dashboard", "SaaS dashboard", "analytics dashboard") the app-shell pattern instead of a marketing landing page. Dashboard sites, shops, guides and landing-page asks keep their own pattern, and so does a business named as making or selling dashboards ("agency building SaaS dashboards"), when it uses a listed making or selling word. The app-shell text now reads "Application workflow" instead of "Internal application workflow".
- **Design-system requests read what they are for:** "give me a design system for a web map dashboard" is read from "web map dashboard", so it gets the app shell and keeps its GIS / Web Map Dashboard category. Only request words before "design system for" are dropped, so "admin dashboard design system for a SaaS product" still gets the app shell and "blog about design systems for dashboards" keeps its own pattern.
- **Mixed audiences read more of the people:** "family members", "client users" and "passenger groups" now name the public, and a hyphenated word such as "check-in" or "on-site" no longer stops the audience before a public group ("operations app for staff check-in and guests" keeps its own pattern).

## 3.270.1

### Fixed

- **Merge hold:** glue around branch upkeep wording in a command that starts a Claude or Codex session no longer hides a merge: an underscore is glue like a letter, and a tool name's words (an underscore or a case change next to "merge") are parted only after upkeep wording is set aside. So `claude -p "_"'git merge 618'`, `claude -p "emerge_"'git merge 618'` and `codex exec 'emerge'"Git merge 618"` are refused instead of handing the new session an approval line. Tool names such as `mcp__github__auto_merge` are refused as before; an identifier holding `merge_` or `_merge`, such as `merge_commit_sha`, now reads as a tool name and is refused too.

## 3.270.0

### Changed

- **Traffic moves need release UAT:** in `external-operation-preflight`, a production `bind` or `rename` can switch live traffic onto an app at an untested revision, so it now holds as `RELEASE_UAT_MISSING` unless `operation.release_uat` passed at the revision going live, or `operation.revision.last_live: true` marks the last live revision (then the plan asks for read-backs, before the move (else stop) and after it, that the app receiving the traffic runs it). Only a target or resource whose `kind` is exactly `database`, `volume`, `bucket`, `cache` or `queue` is exempt; any other, missing or look-alike kind counts as serving. A waiver for a traffic move names its revision.
- **Exact builds:** an artefact with a `refs/heads/` branch is a moving name and refused. Any other live artefact that ends in neither a sha256 digest nor a full commit SHA (a version tag, build number or package version, of any kind word) now allows with a notice and a read-back that live runs the exact build UAT passed, where it passed silently before.
- **Recent no-revision waivers:** the owner's waiver for a `create` or `restore` that names no revision must be recorded at most one day before the check.
- **Check time wording:** the checker's usage and `references/release-uat.md` say `--now` takes a date (00:00 UTC) or a full UTC time, and that a same-day record needs the full time. Date handling is unchanged.

## 3.269.2

### Fixed

- **Harness fence reads multi-line strings:** a line inside a PowerShell here-string, a shell heredoc or a Python triple-quoted string is read as text, so a harness name there after a `#` now counts; real comments around it still do not.
- **Harness fence follows moves:** a generic file that held harness code fails when it moves into a test, third-party or other skipped path, or to a file the check does not read; moved to an adapter path, it passes with a note for the reviewer. The closing advice no longer reads as "rename the file".
- **Harness fence settings check:** a skip glob added over old code edited to look new, or over a file moved with `from`, now fails the same as over unchanged code.
- **One base lookup:** the harness fence, the hook scope check, the whitespace check and the skill portability audit find the commit to compare with through one shared helper, `repo/scripts/toolkit-diff-base.cjs`, and say the same thing when it is missing.

## 3.269.1

### Changed

- **A required check run by both pull request events is named everywhere:** the task Toolkit files for a required check that can run twice on the same commit now says that a workflow with both `pull_request` and `pull_request_target` does so, and its fix says to keep one of the two. The default-branch protection paragraph in the Bridge page and the protection check's own notes say the same; the check itself already flagged it.
- **Merge readiness commands carry the Toolkit path:** the pull request playbook and the Projects merge card steps give `node <Toolkit>/repo/scripts/toolkit-merge-card-ready.cjs` and `node <Toolkit>/repo/scripts/toolkit-auto-merge-eligible.cjs`, since both run from a clone of the governed repository, where `repo/scripts/` does not exist.
- **Tested:** a required check pinned to another app in the repository's own ruleset, which refresh governance cannot change, gives a session-start line that asks the owner nothing and promises no yes.

## 3.269.0

### Fixed

- **Spelled git words no longer hide a push:** `g"it" push`, `gi\t push` and `$'git' push` run git push, but the credential check, the force-push and evidence-store checks and the merge hold's default-branch check let them through on Claude Code and Codex. These checks now also read the git word and its subcommand without the quotes and escapes a shell removes, and the merge hold also judges each push as the shared shell reader reads it (quotes and escapes as the shell reads them), so `"g"it push origin "HEAD:ma"in` and `GIT_AUTHOR_NAME=O\'Brien git push origin main` are refused too. Other words of a git command spelled with a backslash or `$'...'` (`git push origin fea\ture`) stay an accepted gap, written down in the hook design playbook.
- **Spelled `gh pr merge` no longer skips the merge hold:** `g"h" pr merge 7`, `"g"h pr merge 7`, `gh pr me\rge 7` and `gh pr "mer"ge 7` merged with no approval on Claude Code and Codex. So did the same spelling behind `env`, `nohup`, `time`, `!`, `( )`, `$( )` or `then`, or in `bash -c` or `pwsh -Command`. The merge hold now reads each command with the shared shell reader and refuses a `gh pr merge` its merge reader cannot read, saying to write it plainly.
- **Broken-check screens match any letter case and spelling:** when Toolkit's attribution check cannot load, Claude Code refuses `Git push`, `GIT commit` and `g"it" push` as it already refused `git push`. The Codex Windows launcher and the screen for shell calls Toolkit cannot read do the same, and the launcher now reads its input as UTF-8.

### Added

- **Ready PRs land before new builds, and at 8 open PRs new builds wait:** in every repository with Toolkit's GitHub governance on, `programme.cjs assign` and `reopen` refuse a new G1 build while a ready pull request waits to land (`LAND_FIRST`, naming each one and its `toolkit-merge-train.cjs find --pr <n>` step) or while open task work is at 8 (`OPEN_PR_CAP`, naming the count and what counts). A G1 build counts only on a task not finished: a G1 gate left live on a DONE or RETIRED task is named in the hold, not counted, and the hold names `programme.cjs interrupt` for a counted build that is no longer running. Nothing is written, and there is no override or setting: land pull requests to go on. A ready pull request whose landing finding the controller disposed at its head holds nothing.
- **What counts toward the 8:** every open task pull request (drafts, ones waiting on the owner's merge and ones held on purpose included) plus each G1 build with no pull request yet. Merge trains, bots' pull requests (dependency updates included), the programme file update and shard timings branches, and forks never count.
- **Fix rounds always start:** `assign --for-pr <n>` (and `reopen --assignment <id> --for-pr <n>`, or `for-pr` in a holder order) names the open pull request a G1 fix round, main merge or CI fix works on; it must be the task's own open pull request from this repository. G0, G2 and a successor that supersedes a G1 still being built (`ASSIGNED` or `ACTIVE`) always start; a new G1 over a submitted or owner-waiting G1 is held like any new build. A live read that fails refuses only the G1 build (`READ_FAILED`).

### Older copies must update

- **Copies before this release do not hold the open-PR cap:** they assign new G1 builds past `OPEN_PR_CAP` and beside a ready pull request (`LAND_FIRST`), and they refuse a holder order whose `assign` or `reopen` carries `for-pr`.
- **Governed repositories raise min_toolkit to this release:** a `FREEZE_HELD` finding may carry `diagnostics` with `reasons` and `prs`, its reasons one or more of `readers`, `open`, `lifecycle`, `open_prs`, `live_gate`, `owed_uat`, `under_parent`, `no_plan`, `notes_in_copy`, `secret_shaped`, `block_unreadable`, `unknown_block` and `too_long`, which older copies refuse. The sweep writes them only once min_toolkit reaches `FREEZE_REASONS_READERS_SINCE`.

### Removed

- **The `n8n-workflow-transport` skill is gone:** Toolkit no longer ships the offline n8n sanitise, validate, compare and import/export helper scripts, their references, or their tests. Agents do this work directly, under the `n8n-safety-router` rules. A plugin update drops the skill from Claude Code and Codex; the next Antigravity refresh removes its global copy.
- **The three test-only n8n workflow fixtures and the n8n CLI export fixture are gone,** with the checks that only tested them.
- **What stays:** `n8n-environment-setup` with its launchers, the `n8n-safety-router` rules and the copy of n8n's official skills. A repository that copied the helpers keeps a working, self-contained copy; Toolkit no longer updates it.

### Changed

- The n8n safety rules now sync into two skills, not three, and the migration ledger records the removal.
- **Frozen-page holds say why:** a `FREEZE_HELD` finding now stores why the closed task's page is not frozen, as fixed reason words and the open PR numbers, never page text. `attention` and the handover file say it in a sentence, such as "held because a gate is still live on it; clear that and the next pass freezes it". Until a repository's binding reads them, the finding stays as before and its fixed next step stands.
- **Readers gates follow the merge bump:** `bump-version.cjs --next` sets each readers gate a branch adds or changes to the version it picks, and CI refuses a gate this branch sets to anything but the release it becomes. A gate written at review time no longer goes stale when main ships first or a merge train bumps above the branch's own level.

## 3.268.0

### Added

- **Generated files no longer eject a merge train member:** when a member's only conflicts are in files Toolkit generates, `toolkit-merge-train.cjs build` boards it with those files rebuilt on the combined tree instead of ejecting it: the Source-of-Truth Contract marker lines in `README.md` (rewritten by the README sync), `repo/docs/published-surface-audit-baseline.json` (rewritten by the audit) and `repo/contracts/agent-rules/playbook-history.json` (each list keeps the train's hashes, then the member's new ones). The list is fixed in the new `repo/scripts/toolkit-merge-train-regen.cjs`. A conflict in any other file still ejects, with the same reason as before; when every conflict was in such a file but the rebuild failed, the reason adds why.
- **The rebuild is checked like any boarding:** the boarding merge carries a `Train-Regenerated:` trailer, the manifest records the files under the member's `regenerated` (eject keeps it), and the train body lists them under "Rebuilt files:". `verify` replays each recorded rebuild in a scratch tree and accepts it only when it rebuilds the same files to the same tree; the fresh build behind landing equivalence rebuilds the same way. A rebuilt file counts as shared in `overlap` only for a change outside what its generator writes.

### Older copies must update

- **Copies before this release refuse a train whose member boarded with rebuilt files:** their `verify` and `land` read that boarding merge as a hand-resolved conflict and do not read the manifest's `regenerated` list.
- **Governed repositories raise min_toolkit to this release:** a G2 verdict's `then=row`, `then=fix` or `then=text` mark on a `Finding:` line, which older copies refuse, so their landing reads hold such a pull request as a verdict that cannot land.

### Changed

- **Review Lows become task rows by default:** every Low on a G2 verdict's `Finding:` line now ends `then=row`, `then=fix` or `then=text`. In review round 1 only a Medium or a `then=fix` Low (a real defect in new code) sends the pull request back to its builder; a `then=row` Low lands once it is a row on the task, built with its next slice, and a `then=text` Low (pull request body or wording) lands once the controller has fixed it and ticked its row. Those row and text Lows hold the merge until rowed (text rows ticked) in whichever round the pull request lands, also after a fix round. From round 2 the round cap still rows every finding, and a `then=text` Low's row must be ticked too.
- **One reader decides it everywhere:** the merge train finder, the landing sweep, the board's Rows due cell, FIX_DUE and the turn-end owed check all read the marks the same way, and name each Low still missing its row or its tick.
- **The review hook checks the marks:** a verdict with an unmarked Low, or a Medium with a mark, is refused at the post. A verdict written before the marks still reads, and its unmarked Lows still owe a fix.
- **Rules:** the gate rules, the controller's gates page, the delivery contract's Follow-ups and the Projects controller skill say the same.

## 3.267.1

### Changed

- **Design-system generator reads who an app is for:** an app or portal for customers, readers, guests, fans or kids keeps its own pattern even when a company name holds a tool word ("loyalty app for Dispatch customers"), and one for staff, drivers, managers or engineers gets the app shell wherever its tool word sits, in any case ("rota app for drivers on the Dispatch floor"). The rule that guessed brand and publication names from capital letters is gone. Each group of people is read by its last person word, so "dispatch app for customer support staff", "dispatch app for patient scheduling staff" and "operations app for agents handling customer calls" get the app shell, and "admin portal for clients" keeps the app shell it had. A tool word is still needed ("parking app for drivers" keeps its own pattern).
- **Console apps:** "retro" and "arcade" count as gaming words only right before console, game or gaming, so "management console app with retro styling" gets the app shell; "PSP consoles app" and "3DS consoles app" keep their own pattern.

## 3.267.0

### Added

- **Evidence before a done claim:** the git completion playbook now asks for a list of what was asked (including what must not change), proof gathered after the last edit, and one status per item (verified, failed or not verified), and names what actually ran.
- **Reading your own diff:** the git completion playbook adds part of the builder's own diff read before review: old names left in string forms, weakened tests (deleted, skipped, looser, edited expected values, longer timeouts, fewer inputs) and swallowed errors.
- **Claims about the code:** the local docs playbook says a claim that something is absent needs a complete search, and a challenged claim gets the code read again before it is kept or dropped.
- **Destructive command targets:** the safety gates playbook adds resolving the real target first (expanded path, glob listing or dry-run) and the `${VAR:?}` empty-variable stop; whether the step may run still follows the approval rule and standing permissions.
- **Third-party source:** these four sections are re-authored from Truthstone Practices (`tohin003/Truthstone`, Apache-2.0) with attribution, a pinned source lock that watches only `plugins/truthstone-practices`, a source-watch allowlist of the four adopted skill files and the licence, and a review cursor at the pin. Its remote checks calls, its ask-before-every-irreversible-step rule and two duplicate skills are rejected.
- **Python unittest runner piece:** `repo/scripts/test-split/pieces/unittest.cjs` finds the `test*.py` files in the folders a repository names and runs each from the repository root as `python -m unittest discover -v -s <folder> -p <file>` through `unittest-runner.cjs`, as `discover -s <folder>` runs it, and reads each file's test, pass, fail and skip counts and its skipped tests from unittest's own summary, refusing any summary it cannot read exactly. Toolkit ships no Python file for it. A file that does not import is reported as missing and fails the run; a file with no tests fails the CI check. Each skipped subtest is named, and colour settings such as FORCE_COLOR do not change the output it reads. It refuses a test file that discover would run together with a same-named file in a package below it, folder names that are not plain repo-relative paths and moving the test clock. Toolkit's own test legs do not use it yet.

### Changed

- **Runner pieces at the runner level:** `run-tests.cjs` stops every mode with a plain message, not a stack trace, when two runner pieces claim one test file, and one run starts only the runner of the piece that claims its files. The table test now covers that stop in every mode, and the run rules no earlier test isolated: a piece's own summary fields never replace the engine's file lists, and a run whose runner exits 0 with a file unreported fails.

### Fixed

- **A merge train's G2 review can be consumed on its member's task:** a G2 return made at a merge train PR's head was refused as missing evidence on every member task, because a train is in no task's PR list, so the gate stayed submitted for good. When no task PR sits at the return's head or holds a verdict for it, `return --consume` now asks GitHub which PRs hold that commit and reads each one live. A train counts only when its head is the return's head, its member table lists one of the task's PRs (a PR the train body lists under `### Ejected` never boarded, so it never counts), the train really carried that PR (merged with it, or open at the head its table names), and it holds a G2 verdict for the head from an account that can write. The verdict is recorded at that head and the gate trail names the train PR. Two such trains refuse as `PR_AMBIGUOUS`, a commit GitHub does not hold names no train (so a `REOPEN` of such a return still sends the gate back), any other failed GitHub read refuses with nothing written, and a G1 return or a return with no head never takes this path.
- **Merge train members are read from the member table only:** the shared train reader also read the rows of a train's `### Ejected` table, which lists PRs that never boarded, as members. It now stops at that heading, as the merge train tool's own reader does, so the sweep's carrier check and the merge train finder no longer treat an ejected PR as carried or as already on an open train. The issue closure check (the issue-closure hook and the `issue-closure` CI job; the merge hold's closure check never reads owner tests) no longer refuses to close a task when a merged train's `### Ejected` table lists a PR that also references the task: that PR never boarded, so it no longer holds the train's release and is judged by its own UAT line.

## 3.266.0

### Fixed

- **Merge hold, split merge words in a session launch:** a command that starts a Claude or Codex session is now refused when the shell would join quoted pieces or escapes into a merge word, such as `"mer"ge`, `m\erge`, PowerShell's ``mer`ge`` or a cmd `m^erge`, and when its only merge word is a merge tool name, such as `mcp__github__merge_pull_request` or `mergePullRequest`. Before, these launches started. Separate arguments the shell keeps apart, other tool names and branch upkeep wording still start, unless glue breaks the upkeep wording once joined (`"le"'git merge 618'`, and also `merge-base's`); variables, substitutions and other shell rewrites (`$'...'` escapes, brace expansion, PowerShell string joins) are still not read.

### Added

- **Harness fence:** a new CI check, `repo/scripts/check-harness-fence.cjs`, fails when a generic file names a harness in code (a name, string, template or regular expression, or a code line of a PowerShell, shell or Python script) and names the file, line and term. Comments, model ids, harness adapters (files whose path names a harness, and hook entries the hook scope file lists under one harness), tests and third-party code are left alone. It runs beside the hook scope check in the validation gate.
- **Harness fence list:** `repo/contracts/harness-fence.json` records the 84 generic files that hold harness code today, each with its exact count, its reason and the issue that clears it. A count only goes down: a higher count fails naming the new lines, a lower one asks for the new number, and an entry for a file that no longer needs one is refused. The skip globs, model id pattern and data exceptions only narrow: a change to them that stops counting harness code the base counted fails, and one that covers only new text or a new file leaves a note for the reviewer. A broken list exits 2 with one line. Three kinds of data that name a harness but are not harness code (the personal-data guard's AI tool list, the plain-text check's Codex mode-name rule and a repository name) are permanent exceptions with their reasons.
- **OOP design playbook:** a "Harness fence" section says what fails, where the code goes instead and how to lower or move an allowlist entry.

### Changed

- **Hook scope vocabulary:** the harness names now include `opencode` and `antigravity`, so both checks read one list.
- **Correction to the 3.263.0 notes on the OOP design playbook:** the playbook leaves the text of docs, skills, playbooks and hook config alone, but scripts a skill ships are code and follow the policy; and the four plug-in kinds (host, store, GitHub transport, model route) are Toolkit's own case of the general rule that each plug-in kind gets an interface.

## 3.265.1

### Fixed

- **Refresh governance never hands allow auto-merge to the owner by hand:** Toolkit turns allow auto-merge on itself once default-branch protection reads back, so the Security settings row no longer lists it as "change by hand". Where protection is already in place, the one settings question turns it on, and a plain yes runs it. Where protection still waits, auto-merge waits with it, said once.
- **Protection waiting on the controller's workflow fix keeps Dependabot auto-merge with that fix:** when the only thing protection lacks is a fix to the repository's own workflow files (such as a required job that can be skipped), the Security settings row says Dependabot auto-merge is held for that controller fix, never "Waiting for you: change by hand". The same holds after a turn-on's finish.
- **No pointer to findings that are not shown:** the auto-merge line no longer says "see the default-branch protection findings"; where protection is the owner's step, it says auto-merge waits until that step is done.
- **One route for the owner's yes on settings drift:** the session note about drifted GitHub settings now names only refresh governance, and promises the owner's yes only where refresh governance asks its settings question; where the drift waits on the controller's fix or a step of the owner's, the agent asks nothing. Before, it also offered a yes for `toolkit governance security`, and it promised a yes where refresh governance asked nothing, so the owner's yes was refused. The governance check and the not-read-yet security row name the same one route.
- **Dependabot auto-merge names why it waits:** on GitHub Free (private) it is listed as not available there, never as an owner step that cannot be done; with protection unread it is listed as not checked yet; with protection on but this working tree's required checks not merged, it says it waits for them to be merged.

## 3.265.0

### Fixed

- **One writer for the programme page's archive comments:** where the governance App's cloud sweep archives the programme page, only that sweep now posts or edits its archive comments. A controller's local refresh draws the page from the parts already archived and verified, posts and edits no archive comment and moves no marked notes; rows and notes that would move stay on the page until the next sweep run. Before this, every switch between the owner's account and the App posted a full fresh copy of each changed part, so the parent filled with duplicates. If the rows a local run leaves would take the page to the size limit, it holds only the page write (`ARCHIVE_WAITS`, "archive moves wait for the next sweep run", and where to look if no sweep has run for an hour) instead of asking to shorten the page. A local run raises or resolves `BODY_NEAR_LIMIT` only as the sweep's full pass would, so it no longer clears a near-limit finding that still holds. A repository with no sweep App keeps archiving from any run.
- **The pick offers tasks with rows still to build after a merge:** a started task with a merged pull request and DONE WHEN rows left used to read `Merged; <n> of <m> rows not ticked`, a controller chore that `show --queue` and the free-lane pick skipped, even when nobody had built those rows yet. It now reads `Merged; <n> of <m> rows left to build`, lane work the pick offers, unless an open `ROWS_UNTICKED` says a merged pull request's rows are waiting to be ticked or named; only then is it the rows chore.
- **`ROWS_UNTICKED` also names settled rows left unticked:** besides a merged pull request with no rows line, the sweep now raises it when a merged pull request's rows line settles a DONE WHEN row whole (not taken back by a later merged `(undo)`) that the task page still shows unticked, naming the pull request and rows. Ticking them resolves it on the next pass. Tasks with rows set tick themselves and are not read this way.
- **Moved row ids can be recorded, and owner tests on tasks with rows set stay off the pick:** a row id in a `Rows:` line is the row's place when the pull request merged, so a row added above it later moves it. A record comment on the task naming the pull request with its rows as the page numbers them now stands in for the line, and the finding's next step says to check the ids before ticking. A dispose answers the merges it saw, so a later merge opens the finding again. A task with rows set whose only rows left are the owner's own test reads `Merged; <n> of <m> rows left: the owner's test`, the controller's rows chore, never build work for a lane.

### Older copies must update

- **Governed repositories raise min_toolkit to this release:** it adds the one archive writer rule and its `ARCHIVE_WAITS` hold; older copies still post a fresh copy of each changed archive part under their own login on a page the governance App archives.

### Added

- **Operation report check:** `external-operation-preflight` checks the report written after a live change against the approved plan (`preflight-check.cjs --report report.json --plan plan.json`). The report lists every route tried, in order (`transport_attempts`: route, outcome, failure class, effect, fallback used, needs repair) and whether the user was told, so a fallback that worked never hides a route that failed.
- **Refusals:** a success with no list, a first attempt marked as a fallback, or a route the plan records as failed left out (`TRANSPORT_ATTEMPTS_MISSING`); a failed route marked healthy after only a fallback worked, an unmarked fallback, or a failure the user was not told about (`TRANSPORT_FAILURE_HIDDEN`); a route the plan does not name, a success off the selected route, or a fallback the plan never approved (`ROUTE_FALLBACK_REFUSED`); an attempt after one that may have changed something (`PRIOR_ATTEMPT_AMBIGUOUS`). Identical failures count once, with how many attempts.
- **No free-text failure reasons:** each attempt holds closed fields only, the failure reason is a class from a fixed list, and a secret-shaped value anywhere in the report refuses as `SECRET_IN_PLAN` without echoing it.
- **New reference and example:** `references/operation-report.md` and `templates/operation-report.example.json`; SKILL.md stays within its 6,144-byte budget.

### Changed

- **The merge card check reads every required check the strict way:** `toolkit-merge-card-ready.cjs` now judges the pull request's head with the same reader as every other merge path, against every required check the merged programme binding lists, instead of reading only the newest Validate run. A red or running `plain-text` or `personal-data` check, another app's failure, a failing commit status or a second workflow's failing run now holds the card. A binding that lists no required check is never ready. Outside a governed repository, or run from a clone of another repository than `--repo`, it does not apply and stops (exit 2) without reading GitHub; the PR review playbook says to read `gh pr checks` and ask there instead. The `--workflow` option is gone, and the `--json` answer carries the checks' state in place of `validate_run`.
- **The merge-train finder boards nothing while the merged binding lists no required check:** each pull request is skipped with the reason, as train `land` already refuses such a train.
- **A rate limit is no longer called a missing permission:** where GitHub answers the workflow-runs read with its rate limit (a 429, or a 403 naming a rate limit or showing the limit spent), the programme's REST fallback stops as a failed read instead of naming the Actions (read) permission.
- **The permission is named on every merge path:** where the person's own `gh` sign-in is refused the workflow runs, the merge-train finder, train `land`, the refresh landing and the merge card check now say the sign-in needs the Actions (read) permission, as the programme already did.

## 3.264.1

### Fixed

- **Gates assigned with no launch recorded are seen:** `programme.cjs assign`, and `reopen` with a new assignment, now keep the assignment in this computer's gate records with no host. At the controller's turn end, the owed check lists an assignment that still has no launch 30 minutes on, and that no launch or waiting start in the chat names, as "no launch recorded here: start, record or close it". Recording its launch, an interrupt, a successor assignment or its close clears it, and the step names the command for each.
- **Waiting starts after a stop:** the turn end right after a hook stop now shows the owner the line naming the session starts their next message starts, and nothing else, instead of staying silent.
- **Keep chained work short:** when the app refuses a session start in the controller's chat, the controller is told at once to keep chained background work in that turn short until it starts, and never to retry it in that turn, even when nothing else is owed. Before, it heard this only inside an owed-check stop.
- **Own lane after its own pull request merges:** a task freed because its own pull request merged is named to continue in its own lane; only a task another task or pull request held is named for the next free lane. The UNBLOCKED next step and the status turn-end line say which.
- **Controller enforcement map:** the findings rule is mapped to the turn-end owed check that enforces it, the one-gate-chat-per-job row says what is built and what is left, and three planned rows whose plans closed unbuilt name their new home.

## 3.264.0

### Removed

- **Old scheduled tasks are left to you:** `remove toolkit` no longer looks for or removes old Toolkit scheduled tasks, and it makes no Task Scheduler call. To delete leftovers, open Task Scheduler and delete them by hand: Toolkit kept one Task Scheduler folder per repository it served, named after the repository in capitals (`\TOOLKIT\` for the Toolkit repository) unless its binding named another folder, with each task named `<FOLDER> - <TASK>`, so check each of those folders.
- **Setup:** setup no longer reads the old task record or prints a `Scheduled tasks:` line.
- **Remove Toolkit options:** `--include` is gone, since there is no task to name.
- The old task cleaner, the old task record module and an unused programme lock wrapper are deleted, with their tests and the hook pack's old task record fixture and rows.

## 3.263.0

### Changed

- **Unchecked pushes are refused in Claude Code too:** when the credential check cannot check a `git push` or `gh pr create` (git missing or failing, more than 30 seconds, an unreadable setting, no base branch on origin, the check itself missing, throwing or never finishing, or the attribution guard that runs it failing to load), Claude Code now refuses it with the cause and the way through, as Codex already did, instead of letting it run with a note.
- **A hung push check no longer lets the push through:** the check runs in its own node process with a time limit, so a check that never finishes is stopped and the push refused on both hosts before the host's own 60-second limit.
- **Unreadable hook input in governed work:** the Claude Code shell hook refuses input that is not JSON inside governed work, where it could be a push, as the Codex hook does; elsewhere it still passes.
- **Hook pack stall rows:** each hook keeps the timeout its host gives it on a stall row, so a hook that times its own check can answer.
- **One test-split engine behind the test runner:** `run-tests.cjs` is now a thin entry to `repo/scripts/test-split/engine.cjs`, which owns splitting, the run folder, summaries, re-measures and the CI completeness check, and runner pieces in `repo/scripts/test-split/pieces/` find, run and time their own tests; Toolkit's own `node --test` piece is the first. Every option, output, shard and CI check works as before. A test unit two pieces claim now stops every runner mode instead of running twice.
- **Completeness model as a table test:** `repo/tests/test-split-completeness.test.cjs` checks each engine decision row by row: piece claims, leg assignment, CI job results, leg summaries and re-measures.

### Added

- **Closed-issue check for known-bad hook-pack rows:** `toolkit-hook-pack.cjs check-issues` reads each issue a known-bad row names and fails when it is closed, is a pull request or cannot be read; CI's `issue-closure` job runs it on every event with the job's own token.
- **OOP design playbook:** a new `toolkit-playbooks` playbook, `oop-design.md`, ships with the plugin so every repository can read it. It holds the full design policy: owner objects for stateful or effectful code, an interface for each kind of plug-in (host, store, GitHub transport, model route), dependencies passed through constructors, small immutable value objects, composition over inheritance, pure helpers as the objects' internals, thin CLI shells, and a generic core that never names a harness, each harness being one adapter behind the host interface. Its "Not covered, and why" list names the six cases the policy leaves alone (small pure calculations, plain data, generated and third-party code, CLI entry scripts, tests, and docs, skills, playbooks and hook config), each with its reason, and a test pins that list.
- **Routing:** the `toolkit-playbooks` index and this repository's playbook index send every code change, and every plan, validation or review of one, to the OOP design playbook.

## 3.262.1

### Fixed

- **The check for the old folder retry reads a parenthesised for-of binding:** the test that stops scripts going back to `fs.rmSync`'s `maxRetries` option now also reads a `/` right after the `of` of a for-of whose binding is in brackets (`for ((p) of /,/[Symbol.split](s))`) as a regex, as it already did after a plain, `[...]` or `{...}` binding. It still reads that `/` as a division when the binding is `await`, `yield` or `let` used as a plain name in a sloppy script; the test names that gap. No script has either shape.

## 3.262.0

### Changed

- **The readers-first check reads code with a real parser:** the CI check that keeps writers behind what older Toolkit copies can read now reads the programme state module and readers gates with acorn, a vetted JavaScript parser pinned exactly as a dev dependency, instead of a hand-written line scanner. A variable named `of`, `await` or `yield` before a division no longer hides the rest of its line, a destructuring or loop target that sets a list element is read across lines, and code the parser cannot read fails with its line and column. Only the check against a pull request base loads the parser; setup, the bridge and the version bump never do, so installed computers need nothing new.
- **CI installs dependencies for the gate job:** the job that runs validation now runs `npm ci --ignore-scripts` first, as the test jobs already do.
- **Dependabot never moves acorn:** this repository's Dependabot settings ignore acorn for every version and for security updates too, so no acorn update can merge by itself. Each new acorn version is vetted first and lands as a hand pull request through the owner's merge card; Dependabot alerts still report a known vulnerability in it.
- **Required checks pinned to GitHub Actions:** the governance check now counts a required check as pinned only when it is pinned to GitHub Actions; a check pinned to another app is drift, like an unpinned one. Toolkit's ruleset is offered to fix a wrong pin only when that pin is in its own ruleset.
- **Setup confirms every required check:** after Toolkit adds or updates its default-branch ruleset, it says "read back" only when that ruleset holds every required check from the programme file, each pinned to GitHub Actions. A write that drops a check, or pins one to another app, is reported as written, not confirmed, and is tried again.
- **`schedule_folder` leaves the programme file reader:** the binding reader and its schema no longer know this retired key, the Task Scheduler folder of the old computer tasks. Every binding writer already dropped it, and no programme file found on GitHub still carries it, so a version 2 programme file that does is now invalid and its error names the key. To fix one, delete the `schedule_folder` line from `.github/toolkit-programme.json`.
- **A refused turn-on names what is wrong with the programme file:** when the governance setup stops because the programme file would not be valid once turned on (such as a version 1 file holding a key version 2 does not know), it now lists the problems instead of the general not-ready line.

### Fixed

- **Merge hold, cut long briefs:** a brief over 7,000 characters is now refused when its cut line is one code span padded with spaces inside (`` `   #N merge` `` cut at the closing backtick), or when the cut keeps only `git merge` and a number while the line merges later (`Run git merge 123456789 to merge the branch` cut after six digits). The new session counted both as the owner's approval.
- **Correction to 3.258.0:** "with any hyphen" overstated which hyphens make "merge" another word. The ones covered are the plain hyphen-minus, the soft hyphen, the Unicode hyphen and non-breaking hyphen, the minus sign and the small and full-width hyphen-minus. Other hyphens and dashes, such as the figure dash or the Armenian hyphen, still end the merge word, so a brief naming one is refused.

### Added

- **One run per commit (P7):** the governance check now flags a required check whose workflow can run twice on the same commit: a push to every or another branch, a tag push, both pull request events (each starts a run for the same commit), a manual, scheduled or chained run, or any other trigger beside pull requests, the merge queue and pushes to the default branch. `push: branches: [main]`, the form Toolkit's templates ship, is accepted in every repository. It is a workflow fix for the repository's controller (filed as a task, never a step by hand), and it does not hold back Toolkit's ruleset. An older plain-text workflow edited by hand, which the refresh leaves as it is, is named here.

## 3.261.0

### Added

- **Source watch can follow one upstream folder:** an active `SOURCE-LOCK.json` may name `watch_path`, one upstream folder or file. The scheduled source-watch notifier then reports a lock only when a commit on its source ref touched that path since the reviewed-through cursor (else the locked commit), so commits elsewhere in a large upstream repository no longer open a review notice. Locks without the key are compared on the whole branch as before.
- **The lock audit checks `watch_path`:** `npm run audit:source-locks` refuses a `watch_path` on a retired lock, one that is not a canonical repo-relative POSIX path (absolute, drive, backslash, `.` or `..` segments, doubled or trailing slashes), one with characters other than letters, digits and `. _ @ + -` in a segment, and one that does not cover every tracked `source_path`. The notifier runs the same check on every lock before its first GitHub request and stops on a bad one.

### Changed

- **One GitHub commits reader for source watch:** the lock notifier and the advisory targets now share one module for the latest commit on a ref and the latest commit that touched a path, instead of two copies. A watched path with no history on the source ref (never there, or a typo) fails the run; a moved or deleted folder raises a notice at its removal commit.

### Fixed

- **`return --consume` checks the PR the return was made on:** on a task with more than one open PR, the consume used to read only the tracked PR, so a G2 that passed the task's other PR was refused with `EVIDENCE_MISSING` naming the wrong PR. It now picks the open PR whose head is the return's `--at-head`, else the one holding a `Toolkit-G2:` verdict for that head, else a merged PR matched the same way (a reviewed PR a merge train landed before the consume), and a G1 acceptance checks that PR's live head. When it cannot tell (two open PRs and no head recorded, or two PRs at the same head) it refuses with `PR_AMBIGUOUS` and writes nothing; a `REOPEN` still sends the gate back. Refusals name the PR or PRs it read, and the gate trail names the PR when it is not the tracked one. A return recorded while a consume runs is refused with `STATE_CONFLICT` instead of being judged by the stored head. A task with one PR works as before.

## 3.260.1

### Fixed

- **Capitalised departments keep the app layout more often:** for an app, a capitalised tool word now reads as a publication or brand name only when "the" comes before it, a capitalised word stands beside it or a publication word such as "newspaper" or "readers" follows it, so "roster app for drivers in the Dispatch office", "timesheet app for Admin and Finance staff", "Driver App for Dispatch" and "approval app for managers in Operations" get the sidebar and data table again, while "courier tracking app for the Dispatch newspaper" and "Columbus Dispatch delivery app for couriers" keep their own pattern. Trade-offs: a name with none of those beside it, such as "courier app for Dispatch fans", now gets the app shell, and a department with "the" or a capitalised word beside it and no listed department word after it, such as "rota app for drivers on the Dispatch floor", still keeps its own pattern.
- **More consoles read as game consoles:** PS Vita, Nintendo 64, SNES, Dreamcast, Ouya and Neo Geo console apps keep their own pattern, as do PSP and 3DS right before "console"; payment and other tools such as "PSP routing console app", "3DS challenge console app" and "Genesis billing console app" still get the app shell.
- **Queries with on, in or to at the start or in a hyphenated word:** "on-call admin panel", "an in-house admin dashboard", "our to-do admin dashboard" and "clock-in app for drivers assigned to Dispatch" now get the app shell; the first word, or a word inside a hyphenated word, no longer ends the phrase the generator reads.

## 3.260.0

### Added

- **Landed check:** `node repo/scripts/toolkit-landed-check.cjs --pr <n>` reads main's push checks at the commit a merged pull request landed as, waiting up to 45 minutes (`--wait`) for the required checks to finish. It exits 0 green, 1 red or not finished, 2 not merged or unreadable; a red main names each failing job, its failing steps and the `gh run view <run> --log-failed` line. With no required list it leaves out a check whose runs were all skipped. It works for a train or a pull request that landed alone.
- **Merge train landing steps name the landed check:** `land`'s merge step starts the landed check as one background wait and reports a red main the same turn, before the next train or merge lands on it; the auto route's notice says main's result.
- **`MAIN_RED` sweep finding:** a failed required check at the default branch's head, bound to that head, called out at once, never disposed, and cleared once main's head checks stop failing. A read of main cut short holds it, and a `LAND_DUE` or `TRAIN_BOARD_DUE` raised beside it says main is red. It backstops landings whose landed check was missed and merges outside a train, once the binding's `min_toolkit` reads it.

### Fixed

- **Merge train recovery steps:** for an open pull request inside an open train's member, `join`, `land` and a rebuild of that train print the step that boards it (find for it alone, add its entry to the train's manifest, rebuild that train with `--out` writing the manifest back), where the old `find --pr <members>,<it>` line looped back to join. A stacked build no longer tells a pull request the train below does not list that it lands with that train.
- **Merge train `land` and `join` count a row ejected before boarding by its live head:** one whose head moved inside a member refuses, named as listed as ejected, so GitHub never marks it merged uncounted.
- **Merge train restore check reads the tree:** a pull request built on an ejected head boards only while main holds that change again, not once a restore commit merely exists on main.
- **Join refusal wording:** a joiner inside a member ejected after boarding is told to rebuild the train without that member, with `--out` writing the manifest back.

### Older copies must update

- **Governed repositories keep min_toolkit at the readers-first release or later:** this adds the finding code `MAIN_RED`, which copies from the readers-first release on read as a code they do not know; the sweep raises it only once the binding's `min_toolkit` reaches that release.

## 3.259.1

### Fixed

- **A chat the Claude desktop app rewinds keeps its session-start mark:** the app's Rewind moves a chat onto a new Claude Code session ID and runs no session start for it, so the owner's own chat lost its mark and the merge card refused with "no readable session-start mark". The Claude Code hook now reads the app's own record of the chat (`toolkit-claude-desktop-chat.cjs`, default deny) and, only when it proves a Rewind of an earlier session of the same chat, the rewound session takes that session's mark exactly, restrictions and standing task auto-merge included. The carry happens while the app runs the chat (the merge hold's read or the chat's own compaction), never at a resume, and a mark that only lost its start record at a compaction or clear heals. A chat that was never marked keeps the refusal, typed text never creates a mark, and a rewound chat whose earlier session has no readable mark, or whose record cannot be trusted, says which. Codex and cloud sessions are unchanged.
- **An agent's run in a rewound chat's shell cannot approve merges:** a rewound chat's commands never get Toolkit's host-session variable, so a session started or resumed there (a fresh `claude -p`, or a resume of the rewound session, the earlier one or another chat's) looked like the owner, some of it before this change too. Any session start or resume while the chat's record shows a Rewind is now treated as a launch from that shell and refused with its own plain reason, and so is any later resume of a carried mark. This includes the app reopening a rewound chat after a restart or update: approve in a fresh chat or on GitHub then.
- **One home for the desktop app's session files and the host-session variable name:** the session-file listing moved from the turn-end owed check into the same Claude-only module, which the owed check and the waiting-launches reader now load, and the variable's name is shared from `toolkit-governed-repo.cjs` (the governance gate keeps a checked copy).

## 3.259.0

### Added

- **Release UAT hold in the external operation preflight checker:** a new revision going live on production (deploy, promote, release, publish, activate, upgrade, migrate, create, restore, an accepted auto-deploy, a rollback not marked as the last live revision, or any action carrying `operation.revision`) now holds as `RELEASE_UAT_MISSING` unless `operation.release_uat` shows a passed agent UAT and owner UAT on a test app outside production, or the owner's typed `operation.uat_waiver` for that exact revision, dated no later than the check (shown as a notice). Only a create or restore with no revision may be waived without one.
- **Revision binding:** `operation.revision` names the source commit SHA and one exact built artefact going live (an image by digest, never a moving name such as `latest`). Any UAT or test app at another revision holds as `RELEASE_UAT_STALE`; a platform rebuild from the same source commit (`artefact: null`, `rebuilds_from_source: true`) passes with a notice. On ALLOW the checker asks for a read-back of the running revision, and for the removal of a temporary test app with a read-back.
- **Test app guards:** a target marked `test_app: true`, and the test app named in `release_uat`, need an access limit (`platform_auth`, `ip_allowlist`, `private_network`) and a data rule (`synthetic`, `schema_only`, `live_copy`); a live data copy also needs the owner's OK for the run, outbound off, `temporary: true` and an end date no later than the next day. Otherwise the plan holds as `TEST_APP_UNGUARDED`.
- **New reference and examples:** `references/release-uat.md` (the flow, what a test app is, access and data rules, the action lists, merges that auto-deploy become a separate promote, the waiver) and two example plans, a test app plan and a live deploy plan that cites its hash.
- **Claude Code chats keep their key facts through a compaction:** the session start that follows a compaction now adds a short "Kept through compaction" block after the governance text, read only from this computer's Toolkit records. A gate chat gets its own job back (gate, task, assignment, pull request and handover link, matched to its gate-session record by the app's session id). A chat the owner started in a repository whose GitHub governance is on gets the controller's lists: lanes in use against the live-lanes setting, held tasks and next picks, steps waiting on the owner, landings held on purpose, owed agent UATs and controller chores. The block says how old its oldest list is (marked stale past an hour), names any list the last refresh could not read and names the command that reads live state. It holds at most 2,000 bytes within the session start's 10,000-character limit, drops its lowest-priority lines first and never shortens the governance text. It holds no free text from a record, never writes, starts a process or reads the network, and adds nothing at other session starts, in plain folders, with governance off or with no records; a record it cannot read gives one line telling the chat to read live state. Codex does not add it yet.

### Changed

- **Production actions are a closed list:** an action on production outside the release UAT lists holds as `PLAN_INVALID`.
- **SKILL.md:** the "Also" notes (trigger pauses, host resizes, SSH, backups) moved to a new `references/live-change-rules.md`, linked from SKILL.md, to keep the skill within its size budget.

### Fixed

- **A launcher's brief that opens with a pasted spawn relay reads the same at launch as in the started session:** a start_session background or prompt that opens with a pasted spawn relay (a desktop relay, a copied cloud spawn opening, or a context tag and then a relay) is now read as quoting that relay, as the started session reads it after its own reminder blocks and Background line. Before, the gate launch check, the owed-check start scan and the waiting-launches reader took the quoted note's `Gate:` line as the brief's, so a `Gate: none` note skipped every launch check and a G1 note refused a G2 brief, while the started session ran the brief's own gate. Side sessions started from a proposal card open the same way, with the proposal's background.
- **A quoted relay no longer hides a missing Route line at launch:** a brief whose own `Gate:` line names a gate but has no `Route:` line is refused for that line even when a quoted spawn relay whose note names no gate stands before it. Before, the launch read the note instead, so it let the start through, or under a gate title refused it as having no `Gate:` line. The started session reads no gate either way.
- **Tests hold the owed-check start scan and the waiting-launches reader to the launcher's reading:** each fails if its reader takes a session-context tag at the start of a background as the host's.
- **Wording:** the hook design playbook ties the cloud smoke row's reason to the nonce case, and says what a bare context or a raw `<` in the note or wake changes, without claiming the cloud host escapes its notes.

## 3.258.0

### Added

- **One gate chat per job (Claude Code):** the governance hook now keeps a record on this computer of which job each gate chat (a session whose brief starts with a `Gate:` line) works on, and refuses a second job's effects from the same chat. A G2 chat ties to the first head it gives a verdict on and is done after it, so a reused review chat cannot give a second verdict on another head; the same head may be stated again. A verdict body sent on standard input is read from its literal heredoc, and a G2 comment whose body is a variable, a pipe or generated input is refused. A G1 chat ties to the branch it first pushes or opens a pull request for in its own repository, so it cannot start a second pull request; the default branch never ties, whether pushed by remote name or by URL. A G0 chat ties to its plan, by its `Job:` or `Assignment:` line, when it saves under `evidence/<plan>/` or binds an assignment. One chat holds a G0 or G1 job, open or done, until it is marked lost. The check needs no governance, programme records or evidence store; the record lives in `~/.ai-agent-toolkit/user-state/gate-chats/` and is kept 30 days after its last change, refreshed while the chat acts for its job. A record that exists and cannot be read is refused for a possible second verdict, and so is a verdict when the check cannot run; everything else passes with a note. Codex gate chats are not checked yet.
- **`toolkit-gate-chats.cjs`:** `show` lists this computer's gate chat records; `lost --chat <id> --reason <words>` marks a chat that failed, stopped or cannot be found, or one a required model, effort or app switch replaces, as lost, after which its job may go to one new chat and the lost chat is refused every gate effect; `done --chat <id>` ends a chat by hand, and its job stays held.

### Fixed

- **A second refresh pass in one run keeps its full reserve:** when a change comes in during a computer refresh and the run takes another pass, that pass no longer starts with the first pass's planning allowance, so it stops reading at its reserve instead of reading into GitHub's hourly margin.
- **Merge hold, long briefs cut inside a word:** a session brief or message over 7,000 characters may reach the new session cut at the approval reader's 8,000-character limit, even inside a word, so "see #N merges" can arrive as "see #N merge" and count as an approval. The hold now refuses such a brief when any cut of a line would count, not only a cut at a space, however far the line is indented. It reads only the cuts that can count (right after "merge", a number or a code span's closing backtick), so a 1 MB brief of plain merge-worded lines that took about 9 seconds now takes under one; a brief near 1 MB packed with short numbers can take 10 to 25 seconds, over the hook's 10-second limit, and is refused, as one such shape already was before.
- **Merge hold, hyphenated merge words:** a target right before "merge-guard", "merge-train", "merge-queue" or "merge's" (with any hyphen, the soft, minus and full-width ones included) no longer reads as an approval, so a brief such as "Task #N merge-guard rules" starts through the app. The owner's typed `#N merge` still counts, also before punctuation, a spaced dash or an en or em dash.
- **Merge hold, PowerShell quote marks:** a line quoted with a low or reversed quote mark (which PowerShell also reads as quotes) no longer counts as a typed approval, as curly quotes already did not.
- **Remove toolkit, kept folder:** the result now says the Toolkit folder stays whenever the folder part keeps it, even for a reason this build does not name, and gives the agent the general next step.
- **Docs:** the bridge doc's note that `validate-toolkit.cjs` includes the instruction sync check is back after step 8's validation commands, and the merge-hold section says which words may stand between "merge" and its target ("the PR" and "PR at" included).
- **Modules a hook loads now wait for the owner's merge:** in the Toolkit repository the task auto-merge check finds the scripts a host hook entry requires or starts as a node process (static requires and the JSON files they read, declared dynamic loads, the updater's own modules, and node scripts started through any call, a launch helper included) at the merge base, the base branch tip and the head, and a change to any of them waits for the owner like the hook entry itself. Data files a hook reads with a file read, not a require, are not counted yet. A load graph the check cannot follow, or one that runs past the merge hold's time, makes the pull request wait too. A version-stamp-only change and a file no hook reaches still land under task auto-merge.
- **The hook scope check follows child processes:** `check-hook-scope.cjs` and the merge check share one load-graph reader (`repo/scripts/toolkit-hook-graph.cjs`); a require or node launch the reader cannot follow (a launch with no literal script list, node's path held in a variable or launch spec, a shell command line that starts node), anywhere a hook reaches, fails CI until the hook scope file declares it (`dynamic_requires` or the new `dynamic_spawns` list).

### Changed

- **A compaction no longer rotates any thread:** long-lived non-gate workers (integrators, review runners, record keepers) rotate after a milestone, and Claude Projects standing threads at 15 PRs, records or review rounds or a day old; a summarised or compacted context, or a share of the context window, is no longer a trigger. The Projects scheduled home thread is rebuilt only when a step could not finish for lack of context or when it reaches its age limit.
- **Guard test:** a test now fails when any rule or contract, the controller's own rules included, asks a chat to rotate, rebuild, hand off or start a successor because it compacted.

## 3.257.3

### Fixed

- **`toolkit cleanup` reports a scrap gone when a folder above it went too:** a scrap whose parent folder is missing, the scratch folder itself included (such as a whole `.tmp` removed), at the plan or when something else removes that folder after the plan or while cleanup waits for a held file, is now reported gone. Before, it was listed as kept for the owner with the reason "its folder could not be resolved". A missing folder behind a link, or one whose entry cannot be read, is still refused, never called gone.
- **`toolkit cleanup` keeps a branch Git could not read:** a branch is reported gone only when Git says it does not exist. When `git show-ref` fails for another reason or cannot run, cleanup keeps the branch and lists it with the reason `it could not be read (git show-ref failed)`, at the plan and at the check just before the delete. Before, any failure made the branch silently gone from the output.
- **`toolkit cleanup` counts a scrap as it removes it:** a scrap that gains files between the plan and the delete is still removed whole, as the check just before the delete decides, and is now counted with the files it held then. Before, the count was the plan's, such as `cleaned: 1 temp file` for two removed files.
- **The check for the old folder retry tells `of` the name from `of` the keyword:** the test that stops scripts going back to `fs.rmSync`'s `maxRetries` option now reads a `/` after `of` used as a plain name (`n / of / 2`) or after a private name spelled like a keyword (`this.#delete / 2`) as a division, and a `/` right after a for-of's own `of` (`for (const p of /,/[Symbol.split](s))`) as a regex. So quoted slashes later on the line, or a backtick or `/*` inside such a regex, no longer hide the code after them.

## 3.257.2

### Fixed

- **A cloud thread with no spawn relay is no longer read as a gate:** when no host spawn relay follows the session context a message opens with (a cloud Projects thread opened by a mention or by a person), the gate route check now reads only the text after that context, and a context the host left open declares nothing. Before, `Gate:` and `Route:` lines in the project instructions, or a spawn relay quoted there, were read as the thread's own brief, so its tools were refused as an off-pin gate and its verdict stamps read as a gate's. A cloud gate whose opening the check does not recognise now declares nothing and stamps `Route: UNVERIFIED`, which the merge train finder refuses on a RISKY pull request. A launcher's brief (a start_session background and prompt) has no host context, so the gate launch check, the owed-check start scan and the waiting-launches reader read a session-context tag at its start as plain text, the same way the started session does.
- **A reopened bare session context is the host's again:** in the bare context form, a block the project instructions open right after an early `</session-context>` counts as the host's context again while no bare close lies inside it before its own close, so a relay quoted in it no longer decides when the coordinator's note names no gate. On the same 200,000 test openings the host's relay is never skipped, 25 more hook decisions read right and 1 reads wrong; that one needs the bare form plus raw tags in both the wake and the note, which no recorded host sends.
- **The side-session opening Claude desktop sends today has test cases:** system-reminder blocks, then the launcher's background, then its task, with Gate and Route lines in either part. A G2 on its pin runs and one at medium is refused.
- **Correction to the 3.255.6 note:** the narrower rule it did not adopt hides the host's relay again when the coordinator's note writes a `</note>` (a relay it quotes, or literal text) before the block's close, not only a literal `</note>`.
- **Merge hold, session briefs:** a brief sent through the app (a session start, a message to another session or a scheduled prompt) that only talks about merging (rule names, task titles, an issue number near the word merge) now starts. Only a line the owner would type to approve a merge counts as an approval: the pull request right beside the word merge, such as `merge 618` or `merge owner/repo#618`. "Merge it: <link>" no longer approves; type "merge <link>". A coding-agent launch from the shell that mentions merging is still refused, as before, since Git Bash and PowerShell can rewrite its words on the way.
- **Governance hook deadline:** its one deadline now counts from when the hook's process started, so on a slow computer it answers before the app stops it at 10 seconds instead of failing.
- **Refresh governance, dependency auto-merge:** when default-branch protection waits only for the controller's workflow fix, the summary and the result after a yes show the dependency auto-merge line as held for the controller, never as the owner's to change by hand.
- **`remove toolkit`:** the agent step names why the Toolkit folder was kept (another app's plugin, permission lines left, or a permission settings file that could not be read), and the code comment says the folder waits for permission lines too.
- **Session-start note and leftover scan:** both read Toolkit markers with the same reader, so an indented marker, trailing spaces, a short digest, lone carriage-return line endings or a missing space before `-->` is a broken marker for both, never a leftover for one and broken for the other.
- **`toolkit governance`:** loading it no longer reads the Toolkit version file; the cleanup reads it only when it runs.
- **Wording:** setup's AGENTS.md question names `settings.json` once; the setup skill says broken Toolkit markers are fixed by hand (Clean up and the scan only report them); the controller takeover playbook no longer asks for a question-and-pick line after a card; the bridge doc says the managed checkout's validation includes the instruction sync check.
- **Correction to 3.213.1:** it is the weaknesses the governance summary lists that only the code printing the summary (`show()`) files as tasks, never a read of the view; the summary itself is not filed.

### Changed

- **Release smoke adds a cloud G2 spawn:** the release-batch real-host smoke now runs one cloud Projects G2 spawn whose note quotes a builder relay, a `</note>` and a `</session-context>`, and stores the tag outline and escape counts of the thread's first transcript entry, with its session context's nonce length and character classes, never its text or the nonce.

## 3.257.1

### Fixed

- **Console apps and game apps get the right layout:** the design-system generator now gives a console app the app-shell layout unless the query has a gaming word ("management console app", "billing console app" and "SRE console app" get the sidebar and data table), and it finds the console past words like `web` or `mobile`, so "game console mobile app" keeps its own pattern. Platform names such as Wii, Sega and Steam Deck count as gaming words, while "retro look" or "arcade style" describes the design. "Black Ops" and "Spec Ops" (also "black-ops" or "BlackOps") count as game titles, so their `ops` no longer reads as a team. Trade-off: a consumer console app with no gaming word, such as "next gen console app" or "console app for streaming", now gets the app shell.
- **Publication names and site records read as they are meant:** for an app, a tool word written as a name after the first word is no tool word unless a staff word or "department" follows it ("courier tracking app for the Dispatch newspaper" keeps its own pattern, "timesheet app for Admin staff" gets the app shell; trade-off: "Columbus Dispatch courier app for drivers" gets it too), and a site word before records a tool keeps names what the tool manages ("admin panel blog posts" and "admin dashboard newsletter campaigns" get the app shell). The generator's README lists the shapes it still reads wrongly.
- **A plain design-system ask finds the design skill:** the frontend art direction skill's description now opens with design-system asks, including web map and GIS dashboards, and says it works alongside the app's own design-system type; the skill keeps that type in use and feeds it the generator's output.

## 3.257.0

### Changed

- **A full refresh pass reads its tasks in batches:** a sweep now reads its next twenty tasks in a few GraphQL requests (each task's issue facts, every comment and its blockers in one; the tracked and older closed pull requests in another; the journal folder listings in a third) instead of four or five single requests a task. A batch GitHub refuses, or a task a batch leaves out (a number GitHub cannot resolve as an issue is left out alone), is read with the single requests as before, and a task is used only once every read of it succeeded. A batch starts only when its whole cost fits the pass's budget. On the live 342-task programme a full pass now reads every task within the request cap instead of stopping after about a third of them.

### Fixed

- **The nightly audit reads the whole board:** a pass counted a page against its request budget for every task on a full pass, though draw on write keeps the pages drawn, so the nightly audit stopped at the cap after about a third of the tasks every night. A page now counts only for a task with a reason to be read (a change, a drifted or undrawn page, an intent, a gate, a queued read) or whose issue moved since the last pass started; a quiet task counts none.
- **A busy board's catch-up reads only what moved:** when a controller write lands during a pass, the pass now reads the stored documents of only the rows the programme page shows newer than its snapshot, one or two reads, instead of one for every task the page shows (342 on the live programme, or 684 when the write landed while the pass recorded its own).
- **A pass that reaches its cap while reading keeps what it read:** a pass that read up to its reserve could stop in planning when the reads planning makes after the task loop ran past it, and it then lost every read. The reads after the task loop may now spend half the reserve, so the pass pauses with what it read.

## 3.256.1

### Fixed

- **`toolkit cleanup` lists a scrap it cannot read instead of calling it gone:** a scrap is now reported gone only when its path is missing. When reading the scrap's own entry fails for another reason, such as a permission error while cleanup waits for a held file in it, cleanup keeps it and lists it with the reason, for example `it could not be read (EPERM)`. Before, it was left out of the output as if something else had removed it.
- **`toolkit cleanup` no longer asks the owner about a scrap that is already gone:** a scrap or branch that something else removes after the plan, while the evidence store is read back, is now reported gone like one removed during a retry. Before, it was listed as kept for the owner with the reason "already gone".
- **The check for the old folder retry reads code as JavaScript does:** the test that stops scripts going back to `fs.rmSync`'s `maxRetries` option now reads regex literals, templates nested at any depth, the code inside a template's `${}`, line continuations in quoted strings, line comments ended by U+2028 or U+2029, HTML-like comments, and a division after a property spelled like a keyword (`res.delete / 2`). So a `//` or `/*` inside a regex such as `/^refs\/heads\//` no longer hides the code after it, and a quote or backtick inside a regex no longer makes later comments count as code. Known gap: a regex right after `)`, or a division right after `}`, a postfix `++` or `--`, or `await` or `yield` used as a plain name, is read the other way; no script has one today.

## 3.256.0

### Added

- **A controller write shows on the board as it is made:** `update`, `assign`, `return`, `reopen`, `interrupt`, `claim` and `gate-session` now redraw that task's state block and its programme row from the stored documents in the same command, and `ack` and `dispose` redraw the attention line of CURRENT. It takes about five requests and no pull request, comment or timeline reads; untouched rows stay as drawn, and unchanged text sends no edit. A session that does not hold the parent draws nothing, nor does one whose hold was taken over after its write. An edit GitHub refuses under its rate limits (403 or 429) is not retried: the command sends no more edits and leaves the pages for the next pass.
- **Nightly drift audit:** the Toolkit Programme Sweep workflow also runs once a night on its own schedule as `refresh --scheduled --full`, a full pass that reads every task again and redraws any page a write left behind. `refresh --full` goes only with `--scheduled`. The cloud jobs list in the governance check names this second schedule. A nightly run that stops at GitHub's hourly App limit holds no paid runner waiting for the reset, since its start does not say whether the repository is private.

### Fixed

- **No pass draws an older snapshot over a newer page:** every page writer (a controller write, the computer's refresh, the cloud sweep and the nightly audit) follows one rule. A pass that meets a task page showing a newer store revision than it read skips that page and leaves it to the next pass; the programme page, which every write touches, is drawn again from the newer stored documents instead, so CURRENT and the facts only a pass reads still reach it while the controller is busy (it is skipped only if it moves again under that second drawing). A page ahead of the store itself is drawn from the store. A row a write could not draw (another writer changed the page twice, or the row needs facts only a full pass reads) is marked redraw-due on its task, so the next pass reads that task and draws it.

## 3.255.6

### Fixed

- **Only the opening session-context block is the host's:** the gate route check now treats just the one closed session-context block a message opens with as the host's context. Before, every closed block that followed it with only white space between counted too, so in the bare context form, project instructions that closed the context early and opened a nonce block right after it, with that block's close in the coordinator's note, could stretch over the host's relay and let a relay the note quotes decide the gate. The earlier note that a later context tag never hides the host's relay held only for the nonce form; it now holds for both forms. Trade-off, bare form only: a block the project instructions reopen after such an early close is no longer skipped, so a relay quoted in it is read again; on a 200,000-opening differential the host's reading is lost in 59 openings and gained in 23, and when the first block quotes a relay too, 3 of those read a gate neither earlier rule read. A narrower rule, skipping a later block's relay only when the relay ends inside it, keeps those readings but hides the host's relay again when the coordinator's note writes a literal `</note>` before the block's close (4 openings), so it was not adopted.

## 3.255.5

### Fixed

- **Design-system generator: a word after a tool phrase no longer drops the app shell:** "admin dashboard sidebar", "admin panel Bootstrap", "operations dashboard v2", "admin console navigation", "admin panel product catalog" and "admin panel job queue" get the sidebar and data-table layout again, while a site or business word after the phrase, or a shop, product or similar word ending the query, still names a site ("admin dashboard theme shop", "admin panel plugin store").
- **Design-system generator: guides, comparisons and sales about tools keep their own pattern:** a single content or sale piece ending the query, such as "admin dashboard buying guide", "ERP dashboard comparison" or "admin panel theme sale", is no longer read as an internal tool; plural, or followed by other words, these stay what a tool manages ("admin panel guides", "admin dashboard sales").
- **Design-system generator: game console tools and apps keep their own pattern:** a console right before an app counts only with another tool word or a staff or workplace word, and away from the tool noun only with a staff or workplace word and never for an app, so "game console app", "console warranty lookup tool" and "esports team console gaming app" are no longer read as internal tools.
- **Design-system generator: internal tools always get the app shell and a non-glass style:** an internal tool no longer keeps a scroll-journey page structure the search found, and glass and blur styles are dropped before the top style results are taken, so glass styles ranked first cannot decide the style.

## 3.255.4

### Fixed

- **`toolkit cleanup` keeps a held scrap that changes while it waits:** when a file in a scrap is still held, cleanup now checks the scrap again before each retry. If something wrote a new file or folder into it, changed a file in it, or it no longer passes the checks it passed before the delete (a link or a Git checkout appeared in it, for example), cleanup stops and lists it as kept with the reason, with whatever is left in it. Before, it checked once and then removed whatever was there when the hold ended.
- **The check for the old folder retry finds more forms:** the test that stops scripts going back to `fs.rmSync`'s `maxRetries` option looked only for `maxRetries:` on a line, comments included. It now also finds a quoted key, the shorthand `{ maxRetries }`, a computed key and a key split across lines, and it skips comments, while a `/*` or `//` inside a quoted string (a glob or a URL) is not taken for one.

## 3.255.3

### Fixed

- **A broken closed task page no longer stalls every refresh pass:** a Toolkit block on a closed task page with broken markers (a BEGIN line and no END, an END line and no BEGIN, a malformed marker line, a marker inside another block or a second copy of the block) now holds only that page, even when the page also has an open size finding. The pass still reports `MANAGED_BLOCK_BROKEN` and keeps it on the programme's attention list, but it completes, so the closed pull request bookmark and the sweep's last complete time move on and later passes stop re-reading the same old closes. Before, one such page kept every pass incomplete for good, even after the finding was disposed. A broken block on an open task page or on the programme page still holds the pass.
- **Plainer next step for a broken block:** the attention entry now says what to fix: give each block one BEGIN line and one END line, in order, by putting back a missing line or removing a stray or malformed marker, a marker inside another block or a second copy of a block; the pass report names the line, and the page is not redrawn until then.

## 3.255.2

### Fixed

- **Gate route check reads session context in linear time:** the session-context remover in `toolkit-gate-route.cjs` is now an index scan, so an opening message with many session-context tags that never close parses at once (it took 14 to 34 seconds on about 1.4 to 2.4 MB of such tags) and gives the same text as before.
- **A spawn relay inside the session context is not the opening's relay:** a literal spawn relay written in project instructions or a shared file no longer decides the gate when the host's own relay follows the session context the message opens with; that relay's note alone decides. Only those leading context blocks count, so a context tag later in the message never hides the host's relay. A message whose only spawn relays are inside the context reads as before.

## 3.255.1

### Fixed

- **Design-system generator: ordinary sites no longer get the internal-tool layout from one word:** the generator now reads what a query names (its last word before a comma, "for", "about", "of" and similar, after trailing design words such as "UI" or "template") instead of single words, so "game console retailer", "Columbus Dispatch newspaper", "woodworking workbench store", "ERP consulting firm" and "game console shop app" keep their own pattern.
- **Design-system generator: internal tools for a shop or newsroom get the app shell again:** a dashboard, panel, board or tool beside an operations, dispatch, admin, ERP or workbench word gets the sidebar and data-table layout even when the query also says store, shop or news, or ends in a design word ("store operations dashboard", "machine shop dispatch board", "admin dashboard UI", "ERP platform").

## 3.255.0

### Added

- **G2 findings block:** a `Toolkit-G2:` verdict now carries `Lows: <n>`, `Mediums: <n>` and one `Finding: <L|M><1-99> kind=<real|rare-tested|rare-untested> family=<name> [fix=<where>]` line per finding before its first blank line, at every round. The review hook refuses a verdict posted without valid count lines, with a count that does not match its Finding lines, or with a Finding line that does not read (hidden characters, an unknown kind, a `fix=` on anything but a rare-tested finding), and names the format in its refusal.
- **Round cap in code:** one shared reader (`review-cap.cjs`) counts each pull request's G2 rounds and decides landing for the merge train finder, the landing sweep, the board and the turn-end owed check. Round 1's Lows and Mediums still owe the builder a fix. From round 2 there is no fix round: the pull request lands once each finding in the block is a DONE WHEN row starting `**PR <n> G2 <id> (` (or `G2d` for a delta) on a task the pull request names, and until then the board reads `Rows due` and the owed check asks the controller to add the rows, never the builder to fix.

### Changed

- **A verdict with no count lines is no longer clean:** a PASS without `Lows:` and `Mediums:` lines, a round-2 PASS that counts findings with no Finding lines, or one that reuses an earlier round's finding id cannot land; the board reads `Review held` and the owed check asks for the verdict to be posted again. A PASS at an older head carried forward by its file list is judged the same way, so its Lows still owe a fix after a main merge.
- **The landing sweep reads the Agent UAT line:** a pull request whose `UAT:` line owes an owner test is not ready to board until its Agent UAT line passes, as the train finder already required.
- **Gate rules and the controller's verdict format** describe the findings block, the fix-in-round-1-only rule and the task rows that replace a later fix round.
- **Lanes stay on their task:** a lane keeps a started task until every row is done. CI, a review, a merge, a fix and owner waits never free it; only a prerequisite on another task or another task's pull request does, and the task leads the pick order again once that clears. A blocker naming the task's own pull request is such a wait: the task shows as held, not blocked. The board shows such a task as `NOW · LANE HELD` (on hold, set back to planned, or every row done still reads `NOW · PAUSED`), each held task takes its lane in the lane count, and a pending owner merge keeps its lane. `programme.cjs show --queue` lists the held tasks with this computer's live lanes, and it and the turn-end owed check flag a lane-hop: a new task started while every lane holds a task, or more held tasks than lanes. The delivery contract states the rule and the lane split (one lane for the main release and its chain, the rest for quick wins until they are finished).

## 3.254.1

### Fixed

- **Codex sees `refresh governance` in the setup skill listing:** the toolkit-setup description now names `refresh governance` right after `toolkit governance`, inside the part of the description Codex shows (about the first 195 characters). Before, it sat at character 215, so Codex might not route the command Toolkit's own messages tell users to type. The `remove toolkit` note is shorter and still points at `toolkit-remove.cjs plan`, never the app uninstall alone.
- **Routing check reads typed commands:** the skill routing test now also checks every phrase Toolkit matches when typed, not only the commands on the printed list, so a typed command pushed past the shown part fails CI.
- **Store push known limits written down:** the shell guard's notes and the Bridge doc now list the rare raw store-push shapes the guard does not read: a `GIT_DIR` or `GIT_COMMON_DIR` set by an earlier statement (`export`, `$env:`), a `GIT_COMMON_DIR=` prefix on the same command, `--work-tree` with a relative `--git-dir` (either order), a remote set only in `config.worktree` or in an included config file, and a `url.<store>.pushInsteadOf` rewrite. No behaviour change.

## 3.254.0

### Added

- **Merge train carries a member inside another member's head:** a listed pull request whose head a boarded member's head holds (listed after it, or ejected for a conflict while a later member carries it) now boards as carried by that member, under a new manifest list `carried`. A joiner is carried only inside another joiner: `join` refuses one inside a member that boarded before the join (that member's bump did not count it), and says to rebuild the train with it listed. GitHub marks such a pull request merged with the train, so the train now counts it: its bump level, tier, table row ("carried by #m"), link lines, UAT and Agent UAT lines and pack changes, and `land` checks it live like a member. Before, a train listed a minor member as ejected while another member carried it, and said `Bump: patch` with that member's Refs and UAT lines missing.
- **Merge train refuses unlisted pull requests inside it:** `build`, `join` and `land` read the open pull requests and refuse while one the train does not list has its head inside a member's head and not on main (or the train it stacks on), naming it and the `find --pr` line with it added. `land` also counts the commits of a member ejected after boarding, which stay in the train under the eject revert, and `build` counts a row its input lists as ejected as unlisted, so a rebuild never leaves it uncounted. An unreadable list refuses too, so `build --separate` no longer skips the read.

### Changed

- **Built on an ejected member:** `build` ejects, and `verify` refuses, a pull request that holds the head of a member ejected from an earlier train without that eject revert (it would land without the change it was built on); a branch made from main after the landing still boards, and so does one built on the ejected head once main holds the change again (the ejected pull request landed its revert of the eject revert). A member that holds a listed pull request refused this way is ejected too.
- **Clearer leave reasons:** a member already on main is ejected as "already on main" (still "already landed; record it and drop it"), and one already on the train a stacked train builds on as "already on the train this one stacks on". `join` drops a joiner already on main the same way. `verify` refuses a member or carried pull request already on main, a carried one its carrier's head does not hold, and an ejected one a member's head holds.
- **Eject and carried members:** `eject` refuses a carried pull request and a member that carries one: a carried pull request leaves only with its carrier, by a rebuild. `split` sends each carried pull request with its carrier.

## 3.253.0

### Changed

- **Each required check runs once per commit:** the plain-text check and the personal data guard now run on pull requests and on pushes to main only, here and in the templates every governed repository copies. Before, a push to any branch (and, for the guard, any tag) added a second run of the same required check to a pull request's commit, which GitHub calls ambiguous. A repository whose default branch is not main runs them on pull requests only.
- **Refresh updates an older plain-text workflow:** the refresh pull request now brings a `.github/workflows/plain-text.yml` that is exactly an earlier Toolkit template (full-SHA action pins aside) to the current one, so governed repositories drop the old push trigger. A copy changed by hand, a tag or branch pin included, stays as it is.

### Added

- **Personal data push scan:** a new copied workflow, `.github/workflows/personal-data-push.yml`, scans every push to a branch other than main, and every tag, with the same guard and settings, under its own job name `personal-data-push`. No rule requires it, so it warns early without blocking a merge; the pull request's own `personal-data` check still does. Governed repositories get it through the refresh pull request, and `install-personal-data-guard.cjs --workflow` adds it.

## 3.252.0

### Changed

- **One strict green-check reader on every merge path:** the programme (its close list, boarding and main's CI read), the merge-train finder, train `land` and the refresh landing now judge required checks with one shared reader. Only a GitHub Actions run can make a required check pass; another app's run or a commit status of the same name can only fail it, hold it or leave it unread. Each workflow file and event that runs a check counts on its own, and its newest run must pass, so a passing push run or a second workflow no longer hides a failing pull request run. A skipped or neutral required job never passes, and a run whose workflow or event cannot be read holds the merge (and counts as running while it has not completed). Reading which workflow made each run needs the Actions (read) permission on a private repository; where GitHub refuses that read, the programme stops with `CHECKS_NEED_ACTIONS_READ` instead of reading the checks.
- **Train `land` reads the train's own checks:** `land` now refuses unless every required check the merged binding lists is green at the train pull request's `--head`, so a red or still-running train never gets a merge step, even where GitHub enforces nothing. Its `--live` file gives those checks under `checks`, `workflow_runs` and `statuses` for that SHA, as `find` reads them.
- **Red pull request notes name real failures:** a job only skipped or neutral runs failed (a matrix placeholder, a job its workflow skipped) is no longer listed as failing beside the real failure, unless it is a required check.
- **Refresh landing wording:** a required check with no GitHub Actions run now reads "has no GitHub Actions run" instead of "never ran", and a check list cut short, or a run the reader cannot place, holds the landing for a later turn.
- **Find and land `--live` files use GitHub's own shapes:** check runs as `commits/<sha>/check-runs` lists them, beside `workflow_runs` (from `actions/runs?head_sha=<sha>`) and `statuses`; main's head uses `main_checks`, `main_workflow_runs` and `main_statuses`.

## 3.251.1

### Fixed

- **Merge train Agent UAT line is each member's own:** a train with an owner-test member said `Agent UAT: PASSED` for it without reading the member's body, so two trains claimed an agent UAT that never ran. `find` now boards a `UAT: OWNER_TEST_NEEDED` pull request only with its own visible `Agent UAT: PASSED (<evidence>)` line and copies that line into the manifest as `agent_uat`; the train body names each such member with its own evidence, and refuses when one has none; `land` refuses an owner-test member with no line in the manifest or none left in its live body. The pull request body check, the finder and the train read the line with one shared reader.
- **Agent UAT line read as GitHub shows it:** a line straight after a `>` quote line, with no blank line between, is part of the quote on GitHub and no longer counts (the body check says `has 0`), and the template's `Agent UAT: PASSED (<evidence>)`, which GitHub shows as `PASSED ()`, is no evidence (the body check says `PASSED with no evidence`). The pull request body check, `find` and the train all read it this way.
- **Merge train eject prints its result:** run without `--json`, `eject` moved the train branch and then stopped with an error before printing what is owed. It now prints its result and its next step, and exits 0. `join` and `eject` print their next steps under `Next:`; only `build` lists the steps owed for the members it ejected.

## 3.251.0

### Changed

- **Waiting session starts need no go-ahead:** a session start the app refused is no longer an owner ask. The turn-end check no longer stops a turn for it or lists it under Needs you, and the owner no longer sees a "say go in the desktop app" line. Each turn end shows one line instead, "Starts on your next message: ...", and a stop for other work tells the controller not to retry it in that turn.
- **Started at the top of the owner's next turn:** in a repository whose GitHub governance is on, Claude Code's prompt hook adds one context line when the owner's own message opens a turn, listing the waiting starts to start before any other tool call, each with its same title and brief. Only the controller's chat gets it, never a gate session or a chat that has not acted as the controller. A message from another session, an app event, a task notification or a message the owner sends into a running turn adds nothing; after the owner interrupts a turn, their next message opens a new one.
- **One stop when an owner turn misses them:** a turn the owner's own message opened that ends with a start still waiting from before it stops once, so the controller starts it at the next owner turn. For a start Remote Control refused on a turn the owner opened, the line adds that if it is refused again the owner starts it in the desktop app.
- **Short work while starts wait:** the turn-end check's text tells the controller to keep chained background work short while starts wait, since an owner message sent into a running turn opens no turn.

## 3.250.3

### Fixed

- **Readers-first check:** a regular expression after a prefix `++` or `--` (also `+++` and `---` with no space) no longer reads as a division, so a backtick inside it cannot hide the lines below; a one-line destructuring index set is also read as an array element, a computed index, or after `throw` or `case`.
- **Readers-first check, one process:** a base read before by its full commit id is reused only while the repository still resolves that name to the same commit, so a branch named like a commit id that moved, or a repository replaced at the same folder, is read again.

### Changed

- The design-system generator now gives an internal tool (an admin panel, back office, ERP, workbench or control panel, or an operations, dispatch or console tool) an app-shell layout (sidebar, filters, status strip, data table and detail panel) instead of a marketing landing page, and never picks a glass or blur-heavy style for it. A landing-page ask keeps its landing pattern, and a shop, newsletter, magazine, blog or news site that only mentions operations, dispatch or a console (such as a game console store) keeps its own pattern. This follows upstream ui-ux-pro-max at its latest commit, where no data file changed.
- The source lock lists each other upstream script change since the last review as not ported, with its reason.

## 3.250.2

### Fixed

- **Removals wait out a held file on every Node version:** `toolkit cleanup`, `remove toolkit`, the same-chat rules refresh, the test runner and the hook test pack now retry a file Windows still holds (EBUSY or EPERM) every 100 ms up to a set wait. Node 24's own retry gave up on a held file at once. When the wait ends, the hook test pack fails naming the folder, and so does the test runner for its own run folder; an older run folder the test runner finds still held is named and left for a later run without failing, as before. `toolkit cleanup` and `remove toolkit` report the item as failed. The same-chat rules refresh leaves its temporary folder behind without failing, as before, so a held file never stops a chat.

## 3.250.1

### Fixed

- **Gate route check reads the cloud Projects spawn opening:** a cloud Projects thread opens with the session context, the host's spawn wake and then the spawn relay. The check read that wake as text before the relay, took the message for a brief quoting a relay, and let Gate and Route lines after a quoted or injected relay close replace the coordinator's gate, so a G2 could read as a G1. The host's one closed spawn wake before the relay now counts as host text, so only the coordinator's note decides. The Claude desktop opening, where the relay is the whole first message, was already read right; the tests and hook pack rows now use both real openings.
- **Gate route check reads wake and relay tags in linear time:** the spawn wake, the spawn relay and the relays quoted in a note are now found without backtracking patterns, so a first message that repeats `reason="spawn"` in one tag, opens many relay tags that never close, or quotes many relays in a note parses at once instead of taking seconds to minutes. The spawn reason is the whole `reason` attribute: `data-reason="spawn"` marks neither a wake nor a relay.

## 3.250.0

### Fixed

- **Store push through a worktree's git folder:** the shell hook now refuses a raw `git push` to a bound evidence store when `--git-dir` or `GIT_DIR` names a linked worktree's own git folder (`.git/worktrees/<name>`); it reads the main repository's remotes through that folder's `commondir`.
- **New-session line on Codex:** when a Codex setup run removes the retired Toolkit helper files, the closing "Start a new session" line now names Codex, as Claude Code's install check already did for its own.
- **Merge train wording:** a RISKY member's recorded owner OK is the owner's typed merge OK or a tap on the merge card.

### Changed

- **One gate chat per job:** the gate rules now say a G0 chat plans one job, a G1 chat builds one pull request (every fix round, main merge and CI fix included) until it lands, and a G2 chat does one review round, so every review and recheck is a fresh chat. The next pull request starts a fresh builder from the handover file, and "same task" never justifies reusing a chat.
- **A second chat on one job only when the old one is lost:** the controller starts a successor only when it cannot reuse or find the old chat (failed, stopped, gone or faulty) or a required model, effort or harness switch needs one, and marks the old chat lost. A Toolkit release mid-job no longer calls for a fresh chat, and nothing rotates a chat because it compacted.
- **A parked reviewer is a spare for one review round:** the roles page and host contract no longer let one parked reviewer serve a whole lane. The controller parks each round's spare ahead of time in an owner turn, the first round's in the turn that starts the builder, titled for its round; the go-ahead's `Job: PR <n> at <full head SHA>` line ties it to that round, and after its verdict it takes no more work.
- **New hook rule id:** `gate-chat-per-job` joins the closed list of hard rules in the hook scope list; no hook checks it in this release, so the rule is written guidance for now.

## 3.249.0

### Added

- **Older copies must update:** a change that adds something older Toolkit copies cannot read says so in an `### Older copies must update` section of its changelog fragment, naming each thing it adds in backticks. The bump folds the section under the new release and says so when it does. CI fails a pull request that adds a finding code, a programme record field or checked key, a programme schema property or value, or a stored value (an effect kind, a gate or UAT state, a sweep stop reason, a host name) without the section naming it, or a readers gate above the newest release that carries the section. An empty section, or the heading inside a fenced code block, is a fragment problem.

## 3.248.4

### Fixed

- **Plugin setup exit wait:** Claude Code and Codex plugin setup no longer warns that `plugin update`, `plugin install` or `plugin add` "did not exit cleanly" when the command finished its work and exited a moment later. Once the installed state verifies, setup waits for the command to report its exit, up to 5 seconds and never past the mutation deadline, and moves on the moment it does; only a command still running after that, or one that exited with an error, gets the warning and is ended.
- **Setup test timing:** the Codex setup tests give a plugin add 30 seconds to verify instead of 2, measured against a slow reinstall on a busy computer, and the test of the add deadline keeps its own short deadline. The fake Codex CLI exits after installing unless a test is about a command that never exits.

## 3.248.3

### Fixed

- **Governance reads with a shell's own Git settings:** Toolkit no longer refuses every setting a shell passes to git through `GIT_CONFIG_COUNT` (Codex Desktop on Windows sets ten), which read governance as off and stopped programme commands there. Git now lists the settings and its own URL matcher says which apply to the repository's address; credential `helper`, `username`, `useHttpPath` and `interactive` settings, HTTP sign-in and timing settings, `safe.directory` and HTTP settings for other websites are accepted (apart from their `proxy`, `sslVerify` and `curloptResolve` settings, which still hold the read for any website), while URL rewrites, other credential settings, proxies, TLS and redirect settings for the repository's address, transport commands, remote definitions, includes and unknown keys still hold the read. `toolkit governance status` names the first refused key, never its value (or, where the shell sets such settings, says the git config could not be read when git cannot read its own config files, or that git could not be started), and every git call of the read now runs with the settings that were judged.

## 3.248.2

### Fixed

- The CI test-time check no longer fails a pull request because one test file stalled on a busy runner. A passing shard now runs each file that went over its time budget once more, alone (the three most over at most); the check passes the file only when that second run passed, ran the same tests and stayed within the same budget, and prints both times. A second run that skipped or dropped tests does not count, and the output says why. A file slow on its own still fails, a test that fails in its second run fails the shard, and the budgets stay as measured.
- The validation guide names the one raised test-time budget that still exists.

## 3.248.1

### Fixed

- **An answered aged wait keeps the programme sweep running:** an aged-wait finding names its whole days (`1d`, `2d`), and once a disposed one was moved off the full attention list into the kept answers, the kept-answers check refused that day count and every sweep pass ended with an invalid parent state, so the programme pages stopped updating. One rule now decides which kind each finding code may carry, read by the attention list and the kept answers alike and stated the same way in the parent state schema.

## 3.248.0

### Fixed

- **A min_toolkit-only programme file update lands under task auto-merge:** the merge hold accepted a raise only up to the release of the Toolkit copy running its hooks, so an app whose copy trailed the managed checkout refused the update's raise as a merge-rules change. The ceiling is now the newest of that copy's release and the managed checkout's.
- **Such an update is the controller's, not the owner's:** with task auto-merge on, `refresh governance` lists an open update that only raises `min_toolkit` for the controller instead of showing it as waiting for the owner, and hands the chat no merge step.

### Changed

- **Needs you lists only what you can do now:** an owner test, an OK to close or a merge OK on a task that still waits on something else (a deploy, a merge, a review, another task, a Toolkit version or any blocker the controller recorded) is no longer shown as waiting on you. The turn end stays quiet, or ends with a single ".", until that wait is cleared, and the step is listed at the next turn end after it. A question a gate asked you still shows at once. The controller's rules say the same on every host.

## 3.247.1

### Fixed

- **CLAUDE.md is never removed:** the leftover scan never lists a `CLAUDE.md` to be deleted, and the governance cleanup never deletes one, whatever it holds. A one-line `CLAUDE.md` stays even when `AGENTS.md` has nothing of its own; an older marked `CLAUDE.md` shim becomes the line `@AGENTS.md`; another Toolkit block that would leave `CLAUDE.md` empty stays.

## 3.247.0

### Changed

- **Typed commands by intent:** a short message that means a Toolkit command now runs that command, whatever the word order, a plain synonym (`update` for refresh, `keys` for env, `help` for cmd) or one small typo. `governance refresh` opens the governance setup, as `refresh governance` does. A message close to more than one command, such as `toolkit setup env`, gets one question asking which to run, and nothing runs until you answer. Ordinary text, a message on more than one line and the governance answer words stay plain language, and `controller takeover` is still read only as those two words.
- **The typed-command line is back in the prompt hooks:** the Claude Code and Codex prompt hooks again add one line naming the command a typed message asks for, so the route no longer depends on the agent choosing to load the Toolkit setup skill. The line is left out when the governance question or a reply to it comes with the same message. The skill still reads the message the same way when no hook ran.

## 3.246.0

### Changed

- **No CLAUDE.md shim:** Toolkit no longer writes or checks the one-line `CLAUDE.md` (`@AGENTS.md`). Claude Code 2.1.277 and later reads a repository's `AGENTS.md` itself where it has no `CLAUDE.md`. A `CLAUDE.md` an older setup wrote stays as it is. Toolkit's own repository drops its `CLAUDE.md`, and its session-start check no longer compares one with a template.

## 3.245.0

### Changed

- **New settings after an update are named:** when an update brings a setup question an app's last setup run on this computer did not show, the update notice says how many of that app's new settings have no value yet and that saying `refresh toolkit` in that app asks them. Each app counts only its own questions, and its refresh clears only its own count. A governed chat whose Toolkit moved mid-conversation gets the same phrase once with its rules refresh. Nothing new runs at session start: the count is read from files the update already brought.
- **One permissions line in Claude Code:** Claude Code's session start no longer repeats the out-of-date Toolkit permissions line; the first turn end still shows it to the owner directly. Codex keeps its session-start line.

### Added

- **The sweep notices a visibility change:** each full sweep pass reads the repository's visibility once and records it on the parent. When it changes, for example from private to public, the controller's attention list shows `VISIBILITY_CHANGED`, called out at once, and it stays open until the controller answers it. The sweep itself never changes a repository setting. A task-scoped pass reads nothing.
- **`toolkit governance visibility`:** the controller's step for that finding. It reads the visibility again and applies what GitHub offers at that visibility, with no question: on a public repository the free security settings and the no-force-push ruleset, each read back; on a private repository on GitHub Free it writes nothing and names what GitHub cannot enforce there. With `--expect`, a visibility that has changed again since the finding writes nothing.

## 3.244.1

### Fixed

- **Findings about finished work clear by themselves:** on any pass, complete or not, `CHILD_ADDED`, `STALE_ASSIGNMENT` and `JOURNAL_ERROR` on a closed task resolve, and so does `BODY_OVER_BUDGET` on a closed task or a merged or closed PR. A closed task's page is no longer checked against its budget. Before, each needed a hand dispose.
- **A merged slice is no state conflict:** an open task whose PR merged while DONE WHEN rows are still open no longer raises `CHILD_STATE_CONFLICT`, since more slices follow. A merged PR with every row done and no accepted completion still raises it, as do the document-versus-issue mismatches.
- **The status read draws the board's cell:** `programme.cjs status` now reads the open PRs' G2 verdicts as the board does, so a PASS listing fixes reads Fix due there too, not a plain Merge due.

## 3.244.0

### Added

- **Release data updates run in the sweep:** a data change a release needs on the programme's state documents now runs inside a full sweep pass, once, and is recorded on the parent, instead of waiting for the controller to save a patch by hand. The first one converts the older `CORE`, `HARDENING` and `LATER` classes to `COMMITTED`, keeping their old sequence as the priority. A task-scoped pass, a dry run and a parent file run change nothing.
- **A failed update is named:** an update that fails stops only itself for that pass and shows as `RELEASE_UPDATE_FAILED` on the controller's attention list; the next pass tries again.

## 3.243.0

### Changed

- A programme file pull request whose only change is `min_toolkit` moving up lands under task auto-merge, with one notice to the owner after and no merge card. The merge hold reads the diff: the programme file is the only file changed, `min_toolkit` is a plain release number at both ends, higher at the head and no later than the running Toolkit, every other member of the file reads the same, no object names a member twice, and the file is within the size the readers accept. Any other programme file change, including a `min_toolkit` first set, removed or lowered, still waits for the owner's merge card.
- The programme file update pull request for a raise alone says it lands under task auto-merge and carries the UAT line the auto-merge check reads. `programme-update` and the controller's turn-end check say which updates land on their own and which go to the owner's merge card.
- The stack profile now follows the app the controller runs in: Claude Code uses owner-claude and Codex owner-gpt, with nothing to set. The settings file keeps a stack profile per app (`set --here --stack-profile <id>`, with `--app <name>` for another app), and an app with no single answer is asked once, by the takeover and by `show`. A single stack profile saved by an older Toolkit is still read but ignored, and the next `set` drops it.
- Where gates run is no longer a setting: they run on this device by Remote Control, else in cloud threads (the owner's rule). `--placement` is refused with that reason, and a placement choice saved by an older Toolkit is ignored and dropped by the next `set`. `--device` and `--folder` still name where a Remote Control gate opens.
- The project lines and the `GATE ROUTE:` memory line rendered from the settings now point to the settings file and hold no values, so no copy of the live lanes or stack profile can drift. The owner-line lint replaces a lanes or stack profile line with that pointer line, removes a second one, and compares a placement line with the owner's rule.
- `show --here`, the controller takeover's dry run and its done line state the live lanes and stack profile with where each comes from (the owner, Toolkit's default, the app, or saved for the app).
- The gate route check reads each gate's pin through the controller settings reader, which gives the stack registry's pin unchanged.
- The controller-bootstrap skill, the takeover playbook and the Projects skill say to read the live lanes and stack profile from this computer's settings file, never from memory.

## 3.242.0

### Changed

- The Toolkit repository runs the plain-text check and the personal data guard only as every governed repository does: from their copies under `.github`, each its own required check. Its validate check no longer runs them a second time from source, and the plain-text baseline now lives at `.github/plain-text-baseline.json`, written by the plain-text installer.
- The repository-agent-rules skill no longer says to skip the plain-text installer in a Toolkit source checkout.

### Removed

- `repo/scripts/check-plain-references.cjs`, the source wrapper of the plain-text check; its baseline upkeep is the check copy's own `--prune-baseline` and `--migrate-baseline`.

### Fixed

- The plain-text check and its installer refuse settings whose `baseline` path leaves the repository (`..`, an absolute path or a drive letter), so neither reads nor writes a baseline outside it.
- The governance summary shows the Cloud workflows and Guards rows as ON when every copy is in place, as the other parts do, instead of leaving them out.
- Where the summary's settings question adds Toolkit's protected default-branch ruleset, the Security settings row no longer lists the same protection, or allow auto-merge that waits on it, to change by hand: they show as drift that yes fixes, and the question names allow auto-merge among its effects.
- After an answer to the governance summary (its programme file or settings question, or the auto-merge switch), the reply restates every step still left; a question still open is asked again by the summary, with its own reply ticket.
- A Toolkit pull request the summary names or an answer prepares (a programme file update, Toolkit's refresh pull request, the auto-merge switch) goes to its merge summary and Toolkit's merge card in the same chat: the agent waits for its checks, runs the merge through the merge hold, then shows the summary again. The owner's step says so instead of asking them to merge it and say toolkit governance.
- **A started agent UAT cannot go stale unseen:** the sweep's board self-check (`BOARD_ROW_STALE`) now names a task whose agent UAT was recorded started more than 24 hours ago with no result, or with no start time recorded, so the controller records the result, restarts it or disposes it with the reason. Before, such a row read "UAT owed, started" for days with no finding.
- **An unread G2 verdict never shows as Merge due:** when a pass could not read the open pull requests' G2 verdicts, a task whose PR passed review at its head now reads `Merge or fix due: PR #<n> (G2 verdict not read: <code>)` on the board, on a full and a single-task pass alike, instead of a plain merge due that may be a builder's fix due.
- **A waiting-only turn is no result:** the turn-end owed check no longer lists a side session's turn that left its own background wait running (a CI watch or a monitor) and pushed, saved, posted, sent and asked nothing. A local file edit alone does not make such a turn a result; its result comes when the wait returns.
- **Last Updated follows work on every open task PR:** a new head on any open pull request of a task, stacked ones included, now counts as real work, so a push moves the task's Last Updated even when its tracked PR has merged. Comments move it only from accounts that can write to the repository (owner, member or collaborator); an outside account's comment on a public task no longer does.
- **`reopen --role` sets the role it names:** reopening an accepted gate with a new assignment and `--role G0|G1|G2` now gives the correction that role, instead of keeping the old one. `--role` on a gate that is not accepted is refused.
- **A G1 acceptance stands on a body-only review carry:** when the newest G2 verdict at the live head is a FAIL whose Lows were carried into the task page, and the page keeps the owed UAT and passes the text check, `return --consume --verdict ACCEPT` for the G1 now accepts it, as the landing finder already does. Carries from accounts that cannot write here still count for nothing.
- **`--dry-run` never writes:** a writing command with no dry run of its own (`update`, `assign`, `return`, `reconcile --apply` and the rest) now refuses `--dry-run` before anything runs, instead of ignoring it and writing. `run-order`, `closing-comment`, `migrate-state`, `file`, `shape` and `rows` keep their dry runs.

## 3.241.0

### Changed

- The controller settings (live lanes, and a stack profile where one is saved) live only on the controller's computer, one file per repository in Toolkit's own state folder, with governance on or off. Only the controller takeover makes a missing file, from Toolkit's default (one live lane, with a short explanation inside) where no older copy exists; a file that exists is never replaced, and a damaged one is refused. `toolkit-controller-settings.cjs show --here` and `set --here` work on the file for the repository you are in; with none yet, `show` says the takeover makes it and `set` refuses. Where GitHub governance is not on, both say the first takeover after it is turned on makes the file, since the takeover refuses until then; where Toolkit could not read governance here, they say why and the step (update this computer's Toolkit when the repository needs a newer one).
- The first controller takeover on a computer with no file moves the copy an older Toolkit kept in the evidence store to this computer, values and history kept, and removes the store copy only once the file here reads back. The takeover's dry run and done line state the settings, never a device or folder.
- The governance table's Live lanes row reads this computer's file: Toolkit's default of 1, labelled as the default, while there is none, and NOT AVAILABLE for a file that cannot be read.
- A merge waiting for the owner's merge card still holds no lane. The hourly sweep's `MERGE_WAIT_IDLE` now names only a task that waits on that merge, to start stacked on its branch, and counts no lanes. The controller's turn-end check names the next task in the pick order while such a merge leaves a lane free, from the live lanes in the file and the lanes in use in this computer's attention cache; with every lane in use it reads the stacked finding as "start it when a lane frees".
- A task whose next step is a controller chore (a merge due, a returned gate, a quiet gate to confirm) takes no lane and is never the free-lane pick. The turn-end free-lane check lists those chores as the controller's own to-do, from the attention cache, instead of the hourly sweep.
- The switch registry test fails a MANDATORY setting that no setup step asks and no governance row shows unless it is on the silent list or gives its reason; the four such settings now say why.

## 3.240.0

### Fixed

- A programme file update still open that an older Toolkit made, and that sets less than this one (an older `min_toolkit`, say), is no longer named as the step. `programme-update`, or the owner's yes to the summary's question, rewrites the programme file on that update's own branch from the exact merged text and updates its description, so merging it brings the file up to this release instead of leaving it behind for a second update. An open update that already sets what this Toolkit does, whose file cannot be read, or that a newer Toolkit made (its `min_toolkit` above this release, which a raise would lower) is still named.
- The programme sweep gate starts on pull requests again. GitHub now blocks `pull_request_target` by default on public repositories, so every pull request's gate run failed at start and only the hourly start and the run after each merge kept the board current. The gate now uses `pull_request` and skips a pull request from a fork before a runner starts; it still checks out only its own script from main. Its script still treats `pull_request_target` as pull request activity for gate copies not yet refreshed.

### Added

- The daily governance check also reads the recent runs of the Toolkit's own cloud workflows in a governed repository. When GitHub stopped the newest run for an event before any job started, each session start there carries one line naming the workflow, the event, since when and the run, for the agent to read GitHub's reason and fix it at the root. The line ends when that event starts again, or when the workflow's file no longer triggers on it or is gone.
- A test fails when any workflow the Toolkit runs or ships uses `pull_request_target`.

## 3.239.0

### Fixed

- **Ready to close reads the task page:** a task with no rows set is no longer reported ready to close while its page still has an unticked DONE WHEN row; once every row there is ticked it is reported as before.
- **Unblocked within one sweep:** a started task blocked on `task #n`, `owner #n` or `pr #n` is read by the next sweep after that issue or pull request changes, and one waiting on a `toolkit x.y.z` release on every sweep, so it is reported unblocked within one pass instead of on its rotation turn up to twelve passes later.
- **The sign-off cell says what the close waits on:** a task awaiting sign-off with nothing owed reads `Kept open: <reason>` when it is kept open on purpose, else `Owner: UAT on PR #<n> (its UAT line)` when its newest merged pull request still owes the owner's test with nothing settling it, else `Controller: close it`, instead of `Close: every row done`. Such tasks are read on every sweep, and a single-task or holder's reconcile keeps the owed test the page last drew.
- **Builders of stacked pull requests:** the turn-end check knows the builder of every open pull request a task has, not only the one it tracks, so a fix owed on a stacked pull request names who owes it. A task whose tracked pull request merged or closed now follows its newest open pull request, the top of a stack, where it used to keep the old one while two were open.

### Added

- **The board checks itself:** each sweep compares every NOW row with what it already read and raises a `BOARD_ROW_STALE` work-queue finding when the row contradicts it: blocked on a task that closed or a pull request that merged, or a row older than its issue's close or its pull request's merge.
- **Every finding joins the net:** each finding code that asks the controller to act and was outside the stale-work net now joins it as a catch-all code, called out once it has gone unanswered for 24 hours. A contract test fails when a code is neither in the net nor kept out with a written reason, so a new check joins the net in the same pull request.
- **Unblocks seen at the next turn:** at the controller's turn end, the owed check reads live, in one request, the prerequisites of the tasks waiting only on another task closing or a pull request merging. A task whose prerequisites all cleared since the last sweep is named first for the next free lane, instead of waiting for the sweep. That read shares one deadline with the turn end's re-check of the parent, so the live reads stay well inside the hook's time limit.

### Changed

- **Owed check stops every turn for a day-old finding:** while a finding or gate close has gone unanswered for 24 hours or more (since it was raised, or since its acknowledgement fell due), or a ready pull request or agent UAT start whose finding has, the turn-end owed check stops every turn end, a new controller chat's first one included, until it is fixed, acknowledged or disposed. Newer entries still stop once, then daily.
- **Findings grouped by code:** the findings due show one line per code, so every code is named however long the list; two or more of one code are one line with the count, the three oldest and the oldest age.
- **Attention callout heading:** `programme.cjs attention` heads its called-out findings "Unanswered past their callout time", since catch-all codes are called out after 24 hours, not 4.
- **Full cache note:** when the attention cache holds its maximum of open findings, the owed check says a newer one may be missing and names the command that lists them all.
- **Acknowledgements last a day:** `programme.cjs ack` takes a due time at most 24 hours ahead for every finding, so a step still waiting takes a fresh ack each day; an acknowledgement stored with a later due counts as answered for 24 hours from when it was made. A second ack before the due time replaces the next step and keeps the due time, or brings it forward, never later.
- **Owner steps from acknowledgements:** `ack --owner` marks the next step as the owner's, used only when the owner can do it now; the turn-end owed check lists it once for that turn's Needs-you list, and asks the controller first to check whether evidence it can read settles an owner test.
- **Controller chores never take a lane:** a task whose next step is the controller's own (a merge due, a returned gate, a quiet gate to confirm, a free-text note to rewrite, rows to tick after a merge, a close) holds no lane and is never the free-lane pick. `show --queue` and the free-lane finding list such tasks as the controller's to-do now. One shared function decides chore or lane work, so every check reads it the same way. A task whose G2 PASS lists Lows or open Mediums reads `Fix due`, the builder's lane work, not a merge due, on the board and in `show --queue`, which reads the open pull requests' G2 verdicts live (and says so when it could not); a single-task or holder's reconcile reads them too, so it never redraws another task's fix due as a merge due; a held task with a quiet gate reads `On hold`, not a chore.
- **A reply that only answers the controller is no result:** a side turn that a message from the controller's chat started, and that wrote nothing (no push, store save, pull request or issue write, programme write or file edit), is no longer listed as a result. Messages a session sends to the controller are listed as before, and so is a working turn whose result came after the controller's last message (a message sent while that turn ran, waiting behind it, does not cover it).
- **Hook pack:** a `"{minutes_ago:N}"` field in a row's `transcript` entries is dated, as in `side_transcripts`.

## 3.238.0

### Changed

- The Toolkit's own repository now carries the same copies as every governed repository: the plain-text check, the personal data guard and its sweep, and the rendered programme sweep and its gate. Its required checks add `personal-data` and `plain-text` beside `validate`. The refresh pull request, its landing, the governance check and the copies proof no longer skip it.
- The programme sweep and its gate are rendered from templates under `skills/github-program-reconciler/templates/`, so the Toolkit's own copies are judged like any other repository's.
- The personal data guard installer copies the guard and writes its workflows in the Toolkit's own repository too, instead of installing only the hooks.

### Fixed

- A Guards or Cloud workflows row with some parts on now reads, for example, "3 OF 4 ON - Missing: personal data sweep"; NOT SET UP is kept for a row with nothing on.
- Every settings row that is not ON names its step, counted in the steps left, or says why none is offered. Missing cloud workflow copies, a programme file with no evidence store, parent issue or required checks each get their step.
- The refresh pull request adds a missing plain-text workflow and vendored check where the check's settings and baseline are already there. Where they are not, the Guards step names the plain-text installer instead of a refresh that would never add it.

## 3.237.0

### Added

- The controller's turn-end check in Claude Code now says when a governed repository's merged programme file is behind the running Toolkit: its min_toolkit is below this release (a patch release included), or a value a newer release derives from an answer already given is missing (today, Dependabot following the auto-merge answer). It stops the controller once per release with what the update changes, reads only this computer's copy of the merged file and stores nothing; a repository with no programme file or governance off gets nothing. An auto-merge answer never given is the owner's: the check says to ask it once, and the update never holds it.
- A new controller command, `toolkit-governance.cjs programme-update`, prepares that update pull request with no question, moving min_toolkit up to this release; the owner merges it with the merge card. An open update is named instead of a second one, and an owner choice is never written by it.
- `refresh governance` now offers the programme file update whenever min_toolkit is below the running release, the same rule as the turn-end check, as a counted step; before, it offered it only below the setup hold release, so a repository at 3.208.0 was never offered one. The update words mention the setup hold only when the update starts it.

## 3.236.0

### Changed

- A Dependabot or Renovate pull request that auto-merge is not landing now reaches the controller at once, as DEPENDENCY_PR_OWNER, instead of waiting a day: straight away where the programme file leaves Dependabot off, or once it has stayed un-armed for an hour where Dependabot auto-merge is on (its workflow left it for the owner with one comment saying why). The controller asks with the merge card. The finding is written only once the programme file's min_toolkit reaches the release whose readers know it; until then the day-old rule stays.
- The merge train finder never boards a dependency update, even with a review pass and green checks: its own workflow or the owner's merge card lands one.

## 3.235.0

### Changed

- One auto-merge answer now covers task pull requests, merge trains and Dependabot. Yes sets task auto-merge after the gates, merge trains on and Dependabot patch and minor updates on; no sets all three off. Setup step 3 asks it that way, and the settings table shows the Dependabot part next to auto-merge.
- Turning auto-merge on or off later prepares one pull request that sets all three and changes nothing else in the programme file. Major updates, early 0.x updates and GitHub Actions updates still wait for you, with one comment saying why.
- A programme file whose auto-merge answer does not reach Dependabot yet shows that in `toolkit governance`, and the programme file update offer adds the matching Dependabot setting. A setting the file leaves out counts as its default (merge trains on, Dependabot auto-merge off, GitHub Actions updates kept for you), so a file already in step is never offered a change.
- **One live re-check before a stop:** when the turn-end owed check would stop the controller's turn and show findings or gate closes from this computer's attention cache, it first reads the parent document once from the state store (within 8 seconds) and shows what it holds now. A finding or close the parent shows answered no longer stops the turn; one the read does not hold at all (a read behind the cache) stays. A read that fails or times out keeps the cached entries, with one note.
- **The re-check never writes:** any call that could write is refused before it is sent, so a store whose read would repair itself (a state-branch binding recomputing its checkpoint) gives the note instead.
- **Hook pack:** the `fixture.parent_live` key serves the parent's findings, open or answered, to that live read.

## 3.234.0

### Changed

- **A PASS with Lows or open Mediums is a fix owed, not a landing:** a G2 verdict comment may now carry an optional `Mediums: <n>` line after its route stamp, read like `Lows: <n>`. A PASS whose Lows or Mediums count is above 0 no longer shows as ready to land (LAND_DUE) or to board a train (TRAIN_BOARD_DUE); it is a fix owed (FIX_DUE), and the turn-end owed check names both counts.
- **FIX_DUE finds the builder from the desktop app:** where no gate record names the builder of a pull request owing a fix, the turn-end owed check takes the newest unarchived session the controller's chat started that the Claude desktop app shows with that pull request of this repository as its own. A session that only saw the pull request, such as its reviewer, is never named its builder. Only a pull request with neither is a note.
- **The merge-train finder skips a PASS listing Lows or open Mediums:** such a pull request owes a fix before it lands, so it never boards a train, and the finder says why.
- **Gates page:** the verdict's `Mediums: <n>` counts the Mediums the pull request must still fix, not those that became rows.
- **Hook pack:** `fixture.landing` takes `pass_mediums`, a PASS listing `Lows: 0` and `Mediums: 1`.

## 3.233.0

### Changed

- Governance shows one settings table, the same in `toolkit governance`, at the end of setup and in the setup pull request: What, Description, Status, Recommended and Other options. Your choices come first (Governance, Auto-merge, each with A. CURRENT and the other option), then the MANDATORY rows (Transport Store with B. Change Location, Permissions, GitHub App, branch protection and rulesets, security settings, and Live lanes with B. Change where they are read). Other parts show only while they need something.
- Status is one word, ON, OFF, UPDATED, OUT OF DATE, NOT SET UP or NOT AVAILABLE, with the value or reason after it.
- A row whose live state could not be read (GitHub did not answer, no right to read it, the app's settings not found) shows what Toolkit's own records hold (the store's last background check with its date, the turn-on record for branch protection and security settings), then "not read just now". It is never shown as read: the run tells its agent why, to find out and fix it, each new chat in that repository names it, and the controller's turn-end check lists it, until a later read takes it off. Only a step that is truly the owner's goes to the owner.
- Setup ends with one line: the cloud workflows run Toolkit main, and the repository's TOOLKIT_REF variable holds them on one Toolkit commit.

## 3.232.0

### Changed

- Finished-task tidy-up comes with governance: wherever the merged programme file has governance enabled, the sweep unlinks finished tasks from the parent and reopens or completes the parent as its native tree says, with no option. Governance off or a version 1 programme file allows neither.
- The `parent_lifecycle` and `detach_finished_children` programme file keys are retired: a file that still carries them stays valid, nothing reads them, and the next programme file change drops them.

### Fixed

- A pass that reopens or completes the parent, or could not read the parent's native tree, no longer unlinks finished tasks in the same pass. The unlinks moved the tree the parent write was planned against, so the write stayed unconfirmed for two passes, and once every task was unlinked a finished parent never completed.
- A finished task is unlinked before its page freezes: while it is still under its parent the freeze waits, so open work under it, a failed unlink or a pass that ran out of time never leaves a frozen task under its parent. A day after the close the wait is named (FREEZE_HELD), except in the pass that unlinks it.

## 3.231.0

### Changed

- **A side turn that did no work is no result:** the turn-end owed check now reads a side session's turns since the controller last acted on it from that session's own transcript (found through its desktop session file's CLI session id, beside the controller's chat or in another project folder) before listing it under "Session results not acted on". A turn with no tool call (an acknowledgement, "Parked", a held session's READY) or a background-task wake that wrote nothing and sent nothing is left out, unless an earlier turn since the controller last acted on the session did work; the item then names that working turn's end. A transcript that cannot be found or read lists the turn as before, with one note.

### Added

- **Session messages not acted on:** a message from a session the controller's chat started, with nothing sent to that session, archived or recorded for it since, stops the turn once per message, under "Session messages not acted on".
- **Hook pack side transcripts:** the `fixture.side_transcripts` key writes side sessions' own transcripts for Stop rows.

## 3.230.1

### Changed

- **Quieter owed-check stops:** when the turn-end owed check stops a controller's turn, it now asks for a reply of only a **Needs you:** numbered list of the owner's own steps, or a single "." when none is theirs, instead of "end the turn with no message" (which the app refuses, so a status paragraph went to the owner). Every other turn end, and the owner's own turn-end lines, are unchanged. The controller's design principles carry the same rule.
- **Owner steps keep their own text:** in that reply, an owner step's needed text stays in its item as given (the merge summary before Toolkit's merge card, or an exact line a step gives), and a pull request landed under task auto-merge in that turn adds its one-line notice.
- **Hook pack reads a stop's text:** a Stop row's `context_contains` and `context_excludes` now check the reason a stop hands the agent; a turn end that does not stop is still checked by the line it shows the owner.

## 3.230.0

### Added

- A switch registry, `repo/contracts/toolkit-switches.json`, sorts every Toolkit setting into an owner choice (asked once), MANDATORY with governance (shown or implied, some with values the owner may change), a listed exception with its reason, or not a switch, and lists the settings still silent today.
- A Toolkit-only test in the required validate check keeps it complete: a new programme file key, setup question, setup step, governance row, Claude Code setting or controller setting with no entry, an entry naming a question or row that no longer exists or a place the test does not check, an exception with no reason, a changed value list or a silent list that grows or comes back fails it.

## 3.229.0

### Changed

- The programme board works every task's status out at render time from what sessions really do, in the owner's bands: `NOW · IN PROGRESS` while a session is at work (a checkpoint in the last 24 hours, a launch in the last 24 hours with no checkpoint yet, or a just-returned gate whose session is still open within 6 hours), `NOW · AWAITING SIGN-OFF` once every row is done and only the owner's UAT, a release, an owner step or the close is left, `NOW · BLOCKED` for a readable prerequisite not yet met or a decision the owner owes, and `NOW · PAUSED` with its reason for every other started task. `NOW · AGENT UAT` and `NOW · CLOSE CHECK` are gone, and no band is stored.
- A checkpoint is a gate's checkpoint journal, the controller's new `gate-session --seen` stamp, or, on a host that writes no journal (Codex, Claude Code cloud, Projects threads), the gate's recorded launch.
- The board never moves a task out of `NOW · IN PROGRESS` by itself: a gate with no checkpoint for a day stays there as `<gate> quiet since <time>, controller to confirm`, keeps its lane and raises `TASK_IDLE` at once, until the controller records it still working (`gate-session --seen`), paused or blocked.
- Bands sort in that order with the most recently updated row first inside each; the queue keeps its work order. A queued task shows the unfinished task it waits on.
- A finished task's leftover gate no longer counts as live work or a lane, and no longer hides a task from `TASK_IDLE`.
- `Ready: <prerequisites> met` counts only for the blockers the `UNBLOCKED` finding was raised for: a write that changes a task's blockers stamps when (a patch cannot set it), and the next full pass raises the finding again once the new ones are met. A resolved `UNBLOCKED` comes back whenever the blockers read met again.
- `programme.cjs status` and its turn-end read use the same rule, so they always agree with the board.
- A free lane takes paused work first: `programme.cjs show --queue` prints the pick order, every `NOW · PAUSED` task first (those whose prerequisites are met first), then the queue in work order, and names the next pick. The merge-wait check names that same task.
- A queued task waiting on another keeps its priority place, marked with what it waits on, and the pick skips it until that clears, instead of sinking below every ready task.
- Every started task's blockers are rechecked on each pass, a gate at work or not, so free text comes back for a hand recheck each day.
- `TASK_IDLE` and `TASK_MERGED_OPEN` name the task's band and reason, such as a gate quiet since its last checkpoint.
- Last Updated on the programme board moves only on real work: a change to a task's lifecycle, gate, PRs, review, UAT, blockers, release or ticked rows, or a comment a person wrote. Bookkeeping writes, bot comments and Toolkit's own comments leave it alone, and rows inside each band sort by it.
- A task written before this release takes its last write as its work time on its first bookkeeping write, so its Last Updated stops moving from then on.
- `update --patch` refuses `private.worked_at`, `private.blockers_at` and `private.agent_uat.at`: each write stamps them.
- Recording an agent UAT result (a new state, head or evidence, so a restarted run counts) stamps its time, so a started agent UAT reads as work in progress for a day. The stamp is written only once the binding's `min_toolkit` reaches the release whose Toolkit reads it, since older copies refuse it.
- A task's handover file now follows its state: assigning, reopening, interrupting or sending back a gate, consuming a return, keep-open and other updates rewrite it after their state write, and the hourly sweep rewrites any open task's file that is missing or out of step (five a pass), keeping its plan and evidence links. A failed rewrite never undoes the state write; the command says so and the sweep heals it.
- After a controller takeover, the next complete sweep rewrites the parent's handover file with the new holder.

### Added

- Readers first: a finding or kept answer with a code this Toolkit does not know is read when well formed, shown by its code, and never resolved or rewritten here, nor dropped except by the kept answers' 400 cap; a refused state document says a newer Toolkit may have written it and to refresh Toolkit. New finding codes and keys switch on only once the binding's `min_toolkit` reaches the release with these readers.
- Readers for keys later releases write: `private.agent_uat.at`, several gate sessions on one assignment, a gate session's `seen_at`, `private.worked_at`, and the parent's `private.promises`.
- `BLOCKER_DEAD` (work queue): a `pr #n:` blocker whose pull request was closed unmerged.
- `WAIT_AGED` (work queue): a task awaiting sign-off or paused with nothing changing for a day, or in progress with a gate quiet for a day, named again each further day. It leaves a task alone only while an open idle or blocker finding already says why it waits; a disposed one never hides it.
- `BLOCKER_DEAD` and `WAIT_AGED` are raised only once the binding's `min_toolkit` reaches the release whose Toolkit reads them, since older copies refuse a parent that holds them.
- `HANDOVER_STALE`: a handover file, an open task's or the parent's, that has been out of step for two hours or more and that this pass could not rewrite; it names why. Once raised it stays until the file is in step or the task closes, even when new work lands on the task. A missing or old-epoch parent file now shows even while passes are incomplete.

## 3.228.3

### Fixed

- **A subagent's cheaper launches run without a prompt:** outside a Toolkit gate run, a launch a subagent makes is now compared by cost against the subagent's own route even when it is the subagent's first action. Claude Code runs the hook before the subagent's first reply reaches its transcript, so the check now takes the subagent's model from the model line its transcript opens with and its effort from the hook input (the lower of that and the transcript's effort once the subagent has replied). A cheaper launch (a Sonnet subagent starting Haiku, or Sonnet at a lower effort) runs with no prompt; a costlier one asks with both routes named; a route that still cannot be read asks as before. Inside gate runs helpers still never launch.

## 3.228.2

### Fixed

- The Projects run checker labels each missed fire on its own: only the fire the trigger last fired reads "fired, no stamp"; a later one reads "not fired" and an older one "no stamp", since the trigger keeps only its newest fire time.
- In a time zone with daylight saving, the run checker expects one run in the hour the clocks go back over, and none in the hour they skip.
- The controller check counts owner waits apart from findings, counts an unanswered finding once, and reads a clear attention line that says where it was stored as clear.
- The reconciler skill names the request cost of `attention` where GitHub refuses GraphQL.

## 3.228.1

### Fixed

- Programme attention: a disposal or acknowledgement no longer disappears when the 200-entry attention list trims it. The answer is kept on the parent document (`private.attention_kept`, at most 400, with its reason or next step), and a finding raised again under the same id takes it back instead of reading new, so refresh passes stop re-raising findings the controller already answered. A fact that really changed (a new head) still raises a new finding. Every attention write goes through one writer, which also heals an entry an older Toolkit copy raised again. `programme.cjs attention` prints the kept count, and a pass report names any kept answers dropped at the 400 bound.
- Programme attention: an acknowledgement survives its finding resolving and coming back. The resolve keeps the due time, and the finding returns as acknowledged with the same due time and next step while it runs, or as a missed promise once it has passed, so a page-size finding that flaps between sweeps no longer drops the controller's promise. An answer answers the close or merge it saw: a task closed again or a new merge lists `CLOSED_WITHOUT_ACCEPTANCE`, `CHILD_STATE_CONFLICT` or `READY_TO_CLOSE` as new, whether it was disposed or acknowledged. Only open findings are answered: `ack` or `dispose` of a resolved one is refused and says what the next pass will show; a holder order skips such a write as already resolved and carries on with the rest.

## 3.228.0 (helper routes leave the stack; subagent depth follows the cost rule)

### Changed

- **Stack registry:** the stack pins gate leads (planning, build, design challenge) and reviewers only. The helper routes `DISCOVERY_HELPER` and `BUILDER_HELPER` are gone from the registry and its schemas, in place in the current versions; a registry or decision captured with them is now refused. The gate rules and the controller say helpers run under the cost rule, strictly cheaper than their lead.
- **Delegation plan:** a planned helper carries no stack route; it runs under the cost rule, one layer deep, and never delegates.
- **Qualification task session:** the profile binds the parent on its lead route and defines no helper agent; a parent launch passes the precheck only when the gate-run cost check shows it strictly cheaper. A launch that resumes or forks a session, or names a session id, is refused before the cost check with the same reason as in a gate run, since that agent keeps its old route.
- **Depth setting retired:** Toolkit no longer sets Claude Code's `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH`. Every Claude Code setup run removes the `1` Toolkit set before, only while the settings still hold the value Toolkit recorded; a value you set yourself is kept and unreadable settings are held. Claude Code's own nesting limit applies.
- **Subagents' own launches:** outside a Toolkit gate run, a launch a subagent makes passes the same cost check as the main session, against the subagent's own route read from its transcript: a strictly cheaper launch runs, anything else gets Claude Code's permission prompt, and a route that cannot be read asks, as does a launch that sets no effort from a subagent whose effort is not recorded. Inside gate runs helpers still never launch.
- **Setup and install check:** the Claude agent question now decides only whether a subagent's own launches outside Toolkit repos take the cost check; the install check reports Toolkit's old depth value until setup removes it.
- **Rules:** the global rules, controller roles text and docs say a subagent may start a cheaper one outside gate runs.

### Removed

- The launcher-bound helper route binding: the route guard, the native adapter's binding and helper rendering (`--print-helper-definition` on both hooks), the Claude helper specification and both native helper qualification runners. The Codex spawn names, hook matcher and registration check stay.

## 3.227.0 (Toolkit helper presets retired)

### Changed

- **Helper presets retired:** setup no longer writes the `toolkit-g0-helper` and `toolkit-g1-helper` helper agents for Claude Code or Codex. Agents set each helper's model and effort when they start it, under the cost rule of the `agent-cost-control` skill.
- **Toolkit's copies removed:** Claude Code setup and session start, and Codex setup, back up and remove the preset files that carry Toolkit's marker, read the backup back first, and leave any other file (the user's own under the same name, project copies) in place with a plain note. `remove toolkit` still removes marked files on a computer that never refreshed. Several session starts at once after an update each keep their own backup, and none reports a file another one removed as a failure.
- **Gate runs:** on Claude Code a launch under a retired preset name is decided by the cost rule like any agent; those names no longer skip the skill read outside gate runs. On Codex, a gate run starts no helpers until Codex has the cost check, with the reason "Codex gate runs start no helpers yet; do the work in this session".
- **Rules:** the global rules and the cost skill say gate helpers follow the cost rule and the default ladder, and that a helper never writes programme records, issues, pull requests or evidence, and never pushes.
- **Agent hook:** a brief reader module that is empty (as an update can leave it mid-write) is a hook failure, so a declared gate refuses instead of asking. When the hook cannot check a launch, its refusal now says to run `setup toolkit` if it repeats. A brief that quotes a spawn relay, or has an earlier `Gate:` line naming no gate, keeps its own gate; a genuine spawn relay (only the host's session context before it, in its nonce form too) is still read only from its note, so lines it quotes, or a brief template in the project instructions, never change its gate.

### Removed

- The helper generators, the reinstall note that put helpers back after `remove toolkit`, the launcher check for session `--agents` helper definitions, the preset launch matrix's live runner, the stored native qualification results and the install check's `Helper routes` line.

## 3.226.1

### Fixed

- The programme sweep's REVIEW_DUE finding no longer asks for a review of work that already merged. It stays quiet once the head the builder returned READY at belongs to a merged or closed pull request, or once the task has no open pull request left and that head is on no open pull request in the repository. A review verdict from an account that can write here now counts for that head even after the pull request's head moved on. It still fires for an open, unreviewed READY head, and the go-ahead and one-hour unbound rules are unchanged.

## 3.226.0

### Changed

- In Claude Code, a merge Toolkit's merge hold has fully checked, run exactly as `gh pr merge N --merge --match-head-commit <full SHA>`, now gets the hook's "allow" for that one command, so auto mode no longer refuses a proved refresh or a merge the owner already approved. Any other command shape is judged as before.
- `--land-refresh` now prints Toolkit's merge card for the pull request and head as the one fallback when the app still refuses the merge.
- `toolkit permissions` lists `--land-refresh` and the merge train's `land` as checks that read GitHub, fetch, and store a proof receipt on this computer (never writing to GitHub), and its auto mode rule now names the exact merge command and the approval the conversation shows, instead of a hook decision the auto mode check cannot see. Run `toolkit permissions` and paste its one command to apply them.

## 3.225.2

### Fixed

- A Toolkit refresh that `--land-refresh` proved now lands through the merge hold: the copy proof stores a receipt for exactly the commits it proved, and the merge hold reads it instead of rendering again inside its few seconds, so the two never disagree about the same head.
- A copy proof the merge hold cannot finish in time now names `--land-refresh` and then the same merge first, instead of asking for the same merge again; the owner's merge card and typed line stay the fallback after that step.
- The merge hold's GitHub reads start only with time left to finish, and a read stopped by Toolkit's own time limit says so instead of reporting a GitHub timeout.

## 3.225.1

### Fixed

- Governance setup: step 6 (Toolkit permissions) now covers this repository's own permission lines as soon as the setup pull request merges, not only after the local copy is pulled. Its command carries `--repo-root` for this repository, it names where the lines go (this computer, this repository or both), and it says Done only once both are current, as the governance summary reads them.
- Toolkit permissions read whether governance is on the way governance does: from the programme file merged on the repository's default branch, as this computer last read it, whatever the local copy holds. A programme file left in the local copy after a turn-off, or one never merged, no longer adds a repository block.
- When this computer has not read that merged file yet, or cannot read what it saved, `toolkit permissions` says so and names the step that reads it (say toolkit governance), instead of saying the repository has no programme file.
- The governance summary's Toolkit permissions row, the session-start line and the turn-end note say "this computer", "this repository" or both, matching where the lines they count go.

## 3.225.0

### Changed

- **Merge trains follow the landing rule in one place:** `toolkit-merge-train.cjs find` now takes its route from one shared function (`landing-route.cjs`): main free and one ready pull request merges alone, two or more ready go as one train, a ready pull request while main's checks run starts or joins a train. A lone landing still in CI (a pull request carrying its own version bump) now counts as main busy, so `find` writes nothing and the ready ones start the next train once it merges, instead of being told to merge alone or getting a train built on the old main. A train whose boarding failed (a conflicting joiner, or a member ejected after red CI) takes no more joiners from that moment: `join` and `eject` record it on this computer for `find`, a lone conflicting joiner now reaches the manifest, and both give an `Ejected:` line to post as a comment on the train pull request at once, which `find` and the sweep on every other computer read until the train body carries it after CI; ready pull requests start the next train behind it.
- **A review carries over a clean main merge:** `find` treats a pull request as reviewed at its head when its newest verdict is a PASS at an earlier head and every commit since is a merge of main that git makes with no conflict, left unchanged, or a version-only bump, so a reviewed pull request that only took main in boards without a new review. A conflict resolved by hand, a merge edited afterwards, any other commit, or anything the reader cannot read in full is skipped for a delta review.
- **A reviewed scripted carry still boards:** a pull request that qualifies as a scripted carry (the shard-timing bot's refresh, a generated-sync change) and also got a G2 PASS keeps the scripted route, so a bot's refresh with no G1 route stamp is no longer skipped as an unstamped RISKY change. A carry read that fails (merge base, file text) no longer stops `find`: the PASS stands on the reviewed route.
- **Controller train rule:** the written rule now says the same sequence, which member a red train unboards, and drops the old wording that ready pull requests board a train stacked on the landing.

### Added

- **A ready pull request left waiting is named at once:** attention gains `LAND_DUE`, for a ready pull request (a G2 PASS for its head, green checks) while main is free and nothing is landing: one merges alone and two or more go as one train. It is called out at once. `TRAIN_BOARD_DUE` keeps the busy case. Both are act-only now: on the work queue, they take no acknowledgement and clear when the pull request lands or boards, or once disposed with the reason it cannot (its own review failed, or the owner said hold). Where merge trains are off, each ready pull request is `LAND_DUE`, to merge alone. Both now come from the same landing rule `find` follows, so a ready pull request queued behind a lone landing still in CI gets neither.
- **Same turn end:** the controller's turn-end owed check now reads the open pull requests live from GitHub (one bounded read, about 1 to 3 seconds, 8 at most) and stops the turn once per pull request and head that the landing rule says should be landing now. A ready pull request held on purpose, its finding disposed with the reason, is not listed again at that head. A failed or slow read is one note, never a stop; gate, helper and other sessions read nothing. A train pull request whose head repository is gone is no train.
- **A pending owner merge holds nothing:** while a ready pull request waits only for the owner's merge card, the sweep raises `MERGE_WAIT_IDLE` for a task that waits on it with no live gate (start its gate stacked on that pull request's branch, retargeted to main once it lands) and, while fewer gate sessions are at work than the controller settings' live lanes (a builder and its parked reviewer on one task count as one), for the next unblocked queued task. It is called out at once and takes an acknowledgement of up to 24 hours for a deliberate pause. The merge train's land route and this check decide "waits for the owner" with one shared rule.
- **Controller rules:** the principles and roles pages say a pending owner merge holds no lane and dependants stack on its branch.
- **Parked reviewer:** the host contract says how a builder's reviewer, started with it, reaches its pinned effort in the Claude desktop app: its first turn only replies READY, then the controller raises its effort and sends the go-ahead once the builder's READY is recorded.
- **A finished build waiting for review is named:** the sweep raises `REVIEW_DUE` when a builder's READY return is recorded at a head and no G2 review is assigned or started for it. It is act-only (on the work queue, no acknowledgement), reaches every host through attention, and clears once a review is assigned or a verdict names that head; a review assigned but still unbound an hour later (the parked reviewer was never sent its go-ahead) is named again. `assign --role G2` now refuses to take over a builder that has not returned READY (`READY_NOT_RECORDED`), since its READY could no longer be recorded: a reviewer parked with its builder is launched early but assigned at its go-ahead, after the READY is recorded, or the builder is interrupted first.
- **G2 verdicts carry their Low count:** a verdict comment may add `Lows: <n>` after its route stamp, so a PASS that left Lows is visible as work owed to its builder.
- **Fixes and results nobody is on stop the controller's turn:** in a Claude desktop controller chat, the turn end now stops once when an open pull request's newest verdict is a FAIL or lists Lows and its builder sits idle with no message since, and once when a session the chat started ended a turn and nothing was done about it since (no message, archive or programme record naming it). A session held at its first turn (a reviewer parked with its builder) is not named until its go-ahead is sent, and a FAIL or Lows on a pull request with no builder session recorded is one note instead of silence.
- **A landing starts each member's agent UAT:** a ready `land` now lists every owner-test member's agent UAT start, with its tasks and the record step, and the members that owe none ("agent UAT: none owed").
- **The controller's turn cannot end quietly before it starts:** this computer's attention cache now holds the landed tasks whose agent UAT has not started, written by `attention` and refresh and patched on every accepted controller write, so recording a merge with its UAT owed stops that same turn end until `STARTED` is recorded. A cache an older Toolkit wrote is one note, never a stop. A start disposed with a reason is not listed at that head, and a start the sweep raised after the cached list was read (recorded owed on another computer) still stops the turn after an ack or dispose here.
- **A refused session start waits for the owner's go:** when the Claude desktop app refuses a controller's `start_session` (only on the owner's own words, or over Remote Control), the turn end now stops once and gives the one line to end the reply with: "Waiting on you: say go to start N sessions: ...", or "say go in the desktop app" when Remote Control refused it. It reads the chat's own transcript, so a "go" after a compaction still restarts the right sessions (`node repo/scripts/toolkit-claude-waiting-launches.cjs list`). A later start of the same title clears it. A chat whose only controller act was a refused gate start now counts as the controller.
- **A refused agent UAT start is not recorded as started:** an agent UAT brief carries the line `Agent UAT: #<task> at <head>`, and in a Claude Code chat `programme.cjs update` refuses that task's `STARTED` record (`WAITING_LAUNCH`) while the app's refusal of that start stands. It reads the chat's start calls exactly as the turn end does, so a refusal copied in from a chat that went on blocks neither. The landing steps and the turn-end agent UAT step name the line.

## 3.224.1

### Fixed

- Governance setup: a step's answer now matches what its card shows. Each card numbers its one question 1, so a reply of A, 1A, 1. A or the choice's words answers the step on screen at every step; a number that names another step's card is still refused, and nothing is written.
- Governance setup: the agent sends the card's own letter (such as A) for the owner's reply, never a step number that does not match the card.
- Remove toolkit: its Turn governance off first? question takes 1A, 1 B with names or 1. C, as it is printed numbered 1. A and C now count only as the whole answer and B only with names on the list, so a reply that answers twice or changes its mind ("A, no wait, C") turns nothing off.
- The governance summary's questions and setup toolkit's approval question take the same printed forms (1. A, 1 b), and the summary refuses look-alike letters, invisible characters and line breaks.

## 3.224.0

### Changed

- **Governance questions:** every setup and turn-off card asks in one shape, from one shared formatter: a numbered, bold question, then one nested bullet per choice, best first, with a short reason and the recommended one marked. A rule that holds whichever choice is made stays one short line under the question. Replies, their letters and their words are read the same as before.
- **Every step shows its line:** step 6 (Toolkit permissions) is said even when it has nothing to do ("Done: already up to date"), so setup never jumps from step 5 to step 7.
- **Step 5 says what is on:** on GitHub Free for a private repository it says the security settings are on and branch protection and rulesets are off, read from the same facts as the final table, and a setting held back (waiting for the controller's CI fix, for example) is said as waiting.
- **No Controller row:** the controller is not a part of the setup, so the final table and the summary no longer list it; while no controller holds the parent issue, one line under the table says "Next: type controller takeover in a new chat."
- **Short owner text:** governance setup and its summary print short bullets led by a bold label, one point each, instead of paragraphs: step 4's pull request and what follows its merge, step 5's controller tasks, and each step the summary lists. No line of owner text runs past two sentences, and the tests check every setup step's output for it.
- **Shared formatter:** the owner question formatter also lays out bold-labelled points and finds a line of prose over two sentences, so every script keeps owner text short the same way.
- **Owner questions:** the session-start governance question, the governance summary's two questions (bring the programme file up to date, fix the drifted GitHub settings) and remove toolkit's "Turn governance off first?" now use the shared question shape: a numbered bold question, one nested bullet per choice with a short reason, and the recommended one marked where there is one. Replies are read the same as before.
- **Session-start question says what No does:** it now gives setup step 1's own choices and reasons, so No reads "governance stays off in this clone only, and nothing goes to GitHub" instead of the old pull request wording.
- **Setup toolkit's question:** in a chat, Claude Code's setup asks its one question in the shared question shape, A Yes (recommended) and B No with a reason each, then one line on changing single settings. A reply of A or 1A reads as yes and B or 1B as no; a letter counts only as the reply's first word, alone or before changes such as 3.5=B, so a message that merely starts with the word "a" is never an answer. In the owner's own terminal the question prints plainly, and the prompt names A and B.

### Added

- **Setup waits by itself:** a governance setup step that reads Running (the first sweep drawing the parent issue, or step 5 waiting for the merge to read back) ends with one agent wait, `toolkit-governance.cjs setup --wait`. It looks again once a minute, for up to 15 minutes in all, and shows the first result that is not that step running, with every step setup passed on the way; at the limit it shows the step's stop line with the run link. The owner never types the command again. Toolkit permissions allow this exact line.

## 3.223.1

### Fixed

- `toolkit permissions --apply --drop ... --preview ...` no longer refuses the code a review in a Claude chat printed on Windows. The Claude desktop app keeps a private copy of AppData (Local, LocalLow and Roaming) that only its own shells see, so a line naming a file there was Dead in the chat's list and present in the owner's terminal (or the reverse), every later id moved, and the apply always stopped. A path now counts as present when it exists as written or in any packaged app's private copy of Local, LocalLow or Roaming, so the chat and the owner's terminal list the same lines with the same ids.
- When the code still does not match, the stop says what changed: a settings file (each one in scope with when it last changed, newest first), Toolkit's own lines (Toolkit updated, or another Toolkit folder), or the picked ids (what each now names). The preview code is now 24 characters in three parts; a code from an older list stops with "ask for the list again".

## 3.223.0

### Added

- **Workarounds expire:** a new global rule says a memory note that works around a bug ends with one `Works around: <owner>/<repo>#<n>, Toolkit <x.y.z>` line, and is rechecked once that issue closes.
- `toolkit memory tidy` reads that line (one exact form; anything else is no tie) and checks the tied issues on GitHub in one bounded read of this repository's own issues, at most 20; `verify` reads them again and refuses flags GitHub does not show now. An issue GitHub cannot resolve is one visible note. The agent checks that the fix shipped in this release before it lists a note whose fix task has closed; the owner's list marks the note, and it goes only on the owner's pick and yes to the exact preview, like every other note. A failed read is one visible note and flags nothing.
- A controller taking over a governed repository runs memory tidy once (check and show the list; nothing changes without the owner's yes).

### Changed

- The global rules stay within their size limit: two Development Principles lines whose rules other sections already state are gone ("Ship, then improve" repeats the Shipping section's steps; "Check by risk, not size" is the Coding Gates rule to tag a change by what it touches, never its size), and the gate rules' pointer names the repository and branch instead of repeating the full GitHub address.

## 3.222.0

### Added

- `programme.cjs rows --issue <n> --rebuild` sets back the rows a task page shows when its state lost them (a lost or emptied store): from the ROWS block, or from the table of a frozen page that was reopened, with the record its count line links. A block edited by hand is refused, and a frozen table counts only under its own intact mark.
- A refresh never draws away rows that a page shows and the state does not hold: it leaves the page as it is (a reopened frozen page stays unthawed) and raises `ROWS_LOST` until the rows are rebuilt.

### Changed

- Frozen pages are read by Toolkit 3.219.0 and later, so a repository whose binding sets `min_toolkit` to 3.219.0 or above now freezes a task page a day after the task closes.
- `toolkit permissions` now prints a short form by default: one line naming each settings file with its missing and old Toolkit lines, the owner's one `--apply` command only when it would change something, and an offer of the details. `--details` prints the full table, permission blocks and guard list as before, and the setup skill shows them only when the owner says yes.
- The short form's counts and the session-start and governance permission lines now come from one shared read of the settings files.

## 3.221.1

### Fixed

- The controller's turn-end owed check no longer asks again and again for a session the desktop app will not archive. When the app refuses an archive and quotes the input it wanted (it adds its own `session` label), the step now says to call once more with exactly that input. A finished side session refused twice leaves the side list and is listed once, as an archive refused by the app, so the controller gives the owner the chat's name and link to archive it by hand; it is never asked for again in that chat, not even by the daily stop. A gate session due to close that the app refuses is handed to the owner the same way, and its finding is acknowledged.

## 3.221.0

### Changed

- Until someone takes over, each session start in a governed repository says one line: "No controller yet: type controller takeover in a new chat to keep this repository's programme." It shows only when this computer's last read of the parent issue, under an hour old, found setup's own placeholder holder; a parent a controller holds, an unread one or an old read says nothing. The line holds nothing.
- A task governance setup files under the programme parent now reaches the controller at its next turn, even when setup ran in another chat: the sweep adds it to the catalogue with the new `SETUP_TASK_FILED` finding in place of `CHILD_ADDED`. It is on the stale-work net and called out at once, so the controller's turn-end owed list names the task. When the task says a setting waits on it, the finding says to put it first in the queue.
- The governance summary no longer offers "say convert done-when rows" while a controller holds the parent: that controller's own finding asks it to convert the rows, and the summary's row says so; typed, those words are not read as a change there either. With no controller yet, the offer stays as before.
- Saying no to the governance question, where the repository has no programme file, now keeps the no in this copy of the repository only (inside Git's own folder): nothing is written to GitHub, no pull request is opened and no file is added to the repository. Other copies and computers ask once.
- Turning governance off (`turn off governance`, `toolkit governance off`, or the summary's turn off governance) shows one card first: Turn off or Keep on. Turn off removes Toolkit's own rulesets, then opens one pull request that deletes the programme file and every Toolkit file you have not changed; a file you changed stays and is named. No disabled programme file is written. Once it merges, this copy keeps your no, and a second card asks whether to keep the Governance App; Remove it takes the repository off the App's installation (the App stays) and deletes its variable and secret. Only where GitHub refuses, such as for the App's last repository, does it link where you finish on GitHub.
- A turn-off pull request closed without merging, or one that failed after the rulesets came off, says protection is off and offers to put the rulesets back.
- `remove toolkit` lists every repository your account administers that reads governed on GitHub (one read each) and asks whether to turn governance off there first; each one you choose gets the same turn-off pull request, and the removal waits until each has merged. Only your own reply to that question turns anything off: an agent's turn-off without it is refused. A turn-off that stopped after the rulesets came off is named as protection off in the next list and in the result, and running it again reuses its open pull request.
- The rules now say that the merged programme file decides on or off, and that with none merged a no kept in a copy of the repository keeps that copy off.
- A turn-on merge drops this copy's earlier no.

## 3.220.0

### Added

- `programme.cjs shape` brings one open task page to the fixed shape from its own words: it refuses any added or dropped word, a changed tick, any part neither written nor marked `Not written yet.`, and a page that changed since it was read; it saves the page as it was first and lists the parts not written yet. A holder order can carry it as a `shape` write.
- The programme sweep can freeze a closed task's page: a day after the close, once nothing can still need it open, it writes the page whole with its hand-written text, the rows as a plain table, a `# RECORD` part (PRs and their G2 verdicts, the plan in short, decisions, UAT and the closing story) and the frozen mark, after saving the present page. `FREEZE_HELD` names what keeps a page from freezing a day after the close. Freezing stays off until the binding's `min_toolkit` reaches the first release that reads frozen pages.
- The closing story of a completed task in a governed repository carries one `Plan in short:` line, which the frozen page keeps.
- A frozen page quotes the closing story, decisions and review verdicts only from accounts that can write here, so a story posted by anyone else is never the one it keeps.

## 3.219.1

### Fixed

- The controller's turn-end owed check now stops the turn again once a day, in the same chat, for each owed item still unanswered (never acknowledged, disposed or done). Before, a finding never answered stayed silent for the rest of a long chat after its one stop. A finding acknowledged past its due time still stops once.
- A merge held for the owner's OK is now its own step waiting on the owner, shown at once as "merge OK owed" with its pull request, also after the merge-time main merge and version bump moved its head. It is no longer folded into a test owed on the same task, which stays quiet until its Toolkit version is installed. Older Toolkit copies read it as a plain decision.

## 3.219.0

### Fixed

- A blocker that waits for an owner record on the parent (`owner #<n> after <day>:`) is met by the sweep again when the record is older than the computer's copy of the parent comments. The copy now keeps who wrote each comment, so the writers-only record readers keep it; a copy saved by an older build is read in full again once.
- A merged pull request whose body still says `UAT: OWNER_TEST_NEEDED` no longer holds a task's closing words forever. The issue closure check now reads the task's own comments for the owner's recorded pass: a comment whose first line is `OWNER-UAT-RESULT: PR #<n> PASSED` (a record ID may go first) and whose second line is `---`, from an account with write access, posted after that pull request merged. The newest record for the pull request decides, so a later `FAILED` keeps the hold. A record counts only as first posted: an edited one never releases, and a change means posting a new record. A test still owed keeps holding, and the refusal now names the exact record line to post and where. The merged pull request's body is never edited.
- The git completion playbook tells the controller to post that record on each linked task instead of editing a merged pull request's body.

### Changed

- A task's rows now tick from GitHub facts on every refresh: a merged PR whose `Rows:` line claims a row ticks it when its newest G2 verdict agrees, an open PR puts it in work, a revert or `(undo)` takes it back, an owner or agent test row ticks on its recorded UAT at the claiming PR's head, and record lines can finish, drop or move a row. The table, the Progress count and `programme.cjs status` all read these states; a pass that cannot read a fact keeps the states it has.
- The body-only carry line is read by the verdict reader the programme sweep shares with the merge train finder.
- `programme.cjs rows` sets rows for real again, now that the sweep ticks them from GitHub facts.
- A PR that names its task as this repository's `owner/repo#n` ticks its rows like one that says `#n`.
- A started task keeps a started mark in its state, so setting its rows (which tick only from facts) never makes it read `QUEUED` again. `rows --dry-run` lists the ticked lines the rows replace, which read not done until a merged PR or a record line settles their rows.
- A task with rows is ready to close only once every row is done, dropped or moved; the owner's close offer waits for every row but the owner's own test, and a task closed with rows left names them.
- The frontend design skill now reads a repository's existing design sources before visual changes, not only a file named `DESIGN.md`: written specs (brand, style-guide, voice and design docs), code tokens (CSS variables, themes, token exports) and component libraries. The new reference `references/existing-design-sources.md` holds the discovery list, when to stop looking and which source wins when they disagree. Tiny, well-specified fixes skip the pass.
- The skill's report names the sources it used in one `Design sources used:` line, and a conflict between shipped code and a written spec is reported rather than silently fixed.
- The skill never proposes a new `DESIGN.md` when any design source exists. When none exists, it may offer one once, at the end of material design work, and writes it only after the user says yes. The rules against overwriting `DESIGN.md` and running `npx @google/design.md` are unchanged.

### Added

- `ROWS_CLAIM` names a PR whose `Rows:` line claims a row the task does not have or dropped, or that merged claiming a row its newest G2 verdict does not list; a fixed line or a record line on the task clears it.
- `ROWS_EDITED` says once that a hand edit to a task's rows table was put back from the state.
- A holder order can set a task's rows with a `rows` write, so a controller without a shell can too.
- The programme reconciler reads frozen task pages: a closed task whose page ends with the frozen mark is never written, read past the lists or reported on, and the state records the mark once. When the task is reopened, its page is saved first and laid out again from its hand-written text, every word kept. Pages are frozen at close in the next release; this one makes every reader ready for them first.
- A frozen mark counts only when it names its task and matches the page text above it, so a mark copied from another page, or edited, does not stop the sweep checking a closed task.

## 3.218.0

### Changed

- Governance setup now runs to its end: step 6 shows the one Toolkit permissions command and reads it back when you say done (or says "Not done yet"); step 7 shows the one Governance App command, reads the App back, then writes the parent's programme state once (held by setup's reserved holder until the first `controller takeover`, never a controller), starts the first sweep and reads the parent page back as drawn. Only then does setup say it is set up, with one table of every part, shown once. A CI fix that protection waits for goes first in the parent's queue. A parent a controller already holds is left as it is.
- A missing parent state now points to `toolkit governance` to finish setup, in the sweep's warning, the hourly gate's red line, the takeover and the programme commands.
- If the first sweep finishes without drawing the parent, or no sweep run shows up within 15 minutes, step 7 stops and links the run. The next `toolkit governance` starts a fresh sweep.
- Setup forgets its saved answers once the parent is drawn, and when governance is turned off, so a later setup starts again at step 1.
- A repository governed before setup wrote the parent state gets it the next time you say `toolkit governance`: setup runs steps 6 and 7 (or step 5 first, if its finish is still pending) and writes the state once. Until then, the summary shows the Parent issue row as Disabled with that step, and the readiness check counts the missing parent state as a part still to set up.

## 3.217.2

### Fixed

- The session-start catch-up of the local default branch now moves a checkout whose only changes are untracked files the move does not touch, such as Toolkit's own `.tmp/` scratch folder, and leaves those files as they are. A tracked change still keeps the checkout where it is, and so does an untracked file in the move's way (compared ignoring case) unless it is an identical copy of a file the move adds.
- A partial clone (or any remote marked promisor) is no longer moved, with one line saying why, so a session start never downloads files. The move also runs with submodule recursion off.
- An ignored file at a path the incoming commit starts tracking now keeps the checkout where it is, instead of being replaced without a word, and the move runs with `--no-overwrite-ignore` so git refuses to replace one either way.
- The catch-up's tests cover the cases that had none: a change inside a submodule, a failing `git status`, the read-back after the move, a move that drops a filter attribute, redirecting git variables and a read that did not run this start, with the hook and marker lists written out; the verb check now runs on its own.
- The update marker's notes say a session start's catch-up of a large repository can hold the bridge's update off until the next start, and the Bridge doc lists that and the hook pack's missing catch-up row as accepted gaps.

## 3.217.1

### Changed

- The design-system generator's data now comes from upstream ui-ux-pro-max at its latest commit. It gives map guidance (GIS / web map dashboard and Earth-observation product types, a Maps UX category covering attribution, keyboard pan, colour-blind ramps and safe popups, and corrected choropleth advice) and form and error-handling guidance (clear errors once fixed, no early validation, keep input after a failed submit, never block paste, errors that stay and say how to fix them, undo, modal focus).
- A colour search for one exact `#rrggbb` code now returns the palettes that use it, in file order, and says whether any did; a hex code in a query points auto-detection at colours.
- The source lock lists each other upstream script change since the last review as not ported, with its reason, and lists the new upstream preview script and PySide6 stack as excluded.

## 3.217.0

### Added

- Blocked tasks are rechecked on every sweep pass. A blocker that starts with `task #<n>:`, `pr #<n>:`, `toolkit <x.y.z>:` or `owner #<n> after <YYYY-MM-DD>:` raises the work-queue finding `UNBLOCKED` once what it names is true (the task closed, the PR merged, the version released, the owner's record posted by an account that can write here, on or after that UTC day), so the controller resumes the task in the next free lane. A blocker written as free text raises `BLOCKED_RECHECK`, which comes back each day for a hand recheck.
- `programme.cjs status --turn-end` is the controller's turn-end read: each `NOW · BLOCKED` task's blockers checked live, with a `toolkit` blocker checked against the Toolkit copy the app loads for a new chat, and the open findings it must answer. It writes nothing.
- `programme.cjs file --title <text> --file <spec>` files a task in the one fixed page shape: `# TASK` with WHY (PROBLEM, FIX, IF WE SKIP) and DONE WHEN with its rows, `Not planned yet.` until a plan is set, and a `Nearest child:` line, with no PLAN part. It refuses a missing part, closing words, a secret, personal data or an open task of the same title, links the new issue under the parent and reads both back. `--out` gives a cloud session the checked page for its connector; `--dry-run` prints it.
- Rows are ticked when due. In a governed repository a pull request names the DONE WHEN rows it settles for each task it links, in one line: `Rows: 5, 6 (part)`, `Rows #<task>: ...` when it names several tasks, or `Rows: none`. `toolkit-pr-body.cjs` refuses a body without it, and a G2 verdict comment names the rows it agrees are delivered on its third line.
- `programme.cjs rows` sets a task's rows once its scope is confirmed: ids, slices, text, waits and the record that set them, refused without a `SCOPE-CONFIRMED` record, and a later set keeps every id and needs a newer record. `update --patch` cannot change them.
- A task with rows set shows them as a table under DONE WHEN, with `<done> of <rows>`; the hand-written list they replace leaves the page only while it is unchanged since the rows were set, else the page is held and keeps every word.

### Changed

- A task's PR GRAPH lists only the PRs that claim the task (a `Refs`, `Closes` or like line, a closing link or the PR's PATH block) and its tracked PR; a PR that only mentions the task leaves the graph on the next refresh.
- The PR GRAPH shows the open PRs and the last three finished ones, then a folded `Earlier: <n> PRs` section with every older number, so a task with a long history stays under its 4,000-character budget.
- A task page's budget counts what a reader sees: hidden comment and marker lines, and folded notes below AGENT CONTEXT, are left out.
- An open PR page trimmed under its budget now clears its `BODY_OVER_BUDGET` finding on the next pass.
- The PR-body pre-flight counts the PATH and STATUS blocks the board adds for each task a body names, so a body that passes no longer draws an over-budget page.
- The sweep raises `PAGE_SHAPE` for an open task page that lacks a fixed part or says `Not written yet.`, for tasks opened from 1 Dec 2026. It replaces `CHILD_NO_NEAREST`: an older task is still flagged only for a missing `Nearest child:` line in its first week, and a stored `CHILD_NO_NEAREST` finding still reads.
- `ROWS_UNTICKED` now means a pull request that names the task merged with no rows line for it, raised on the sweep pass that sees the merge (PRs merged from 1 Dec 2026). A record comment on the task, from an account that can write here, that names the PR and says `Rows #<task>: ...` settles it, and `status --turn-end` lists it until then. It no longer counts checkbox ticks.
- The pass finds a task's pull requests by every closing word GitHub reads (close, closed, fix, fixed, resolve, resolved and the rest), as well as Refs and Completes, and by `owner/repo#n` for this repository.
- The programme reconciler can now work out a DONE WHEN row's state from GitHub facts alone: the pull requests whose `Rows:` lines claim it, their newest trusted G2 verdict (a PASS, or a body-only FAIL, whose own `Rows:` line agrees), reverts and `(undo)` claims, and record comments (done, dropped, moved; an owner test row only by an owner record). The sweep uses it to tick rows in the next release.
- While the sweep does not yet tick rows from GitHub facts, every row reads not started, and the DONE WHEN checkbox checks leave a task with rows out.
- Until then a real `rows` write is refused (`ROWS_NOT_YET`); `--dry-run` checks the rows and shows what it would write. Row text is screened for personal data and attribution lines.

## 3.216.0

### Changed

- The programme graph's NOW bands tell the truth. A task reads `NOW · IN PROGRESS` only while a gate session for it is live, or while an owner step or the agent's UAT step is due with no blocker. A gate whose session was recorded closed, or that was interrupted, no longer reads as work in progress.
- A task that has started (a gate ran, its PR is open or a row is ticked) never goes back to `QUEUED`. With no live gate it reads the new `NOW · BLOCKED`, after `NOW · CLOSE CHECK`, with what it waits on, or `Unrecorded: ...` until the controller records a blocker. `QUEUED` is kept for tasks never started.
- A queued task that is blocked (it lists a blocker, or waits for a started or blocked task) sorts after every ready task, so the first `QUEUED` row is the next task a free lane takes. `show --queue` says why.
- `TASK_IDLE` and `TASK_MERGED_OPEN` read live gate sessions, raise for a started task with no recorded wait, and ask the controller to record a blocker instead of setting the task back to planned.
- A work-queue finding's next step is checked to stay within 300 characters.
- The controller answers any status, progress or what's-left question from `programme.cjs status`, never from row counts alone.
- Follow-ups stay on their task: every review finding is fixed now, becomes a row on the same task (at most 3 after the plan is confirmed, a 4th goes to the owner), is accepted as a rare or theoretical risk, or becomes a new task only for another area, its own design, an outside blocker or a closed task. The polish child takes only leftovers from closed tasks. The delivery contract holds the rule; the gate, controller and governed rules point to it.
- The rules, docs and skills no longer describe the old Now and Later queue bands; a stopped controller step never sets a started task back to planned.
- Governance setup step 4 shows its pull request in three lines: what merging it turns on (the programme file, parent issue and Toolkit's checks, then step 5's protection and security settings), and that it waits for its checks and the merge card. The file list, the copies list (one line only when a Toolkit copy here is too old), the "made on GitHub" list and the closing paragraph are gone.
- After the merge, `toolkit governance` reads step 4 back once ("merged at <commit>") and runs step 5, protection and security, itself: it stops only for a setting you must change (saying where on GitHub), or for a write that did not read back; a setting that waits for a CI fix, and what GitHub Free cannot enforce, are said in its done line. The session-start background finish leaves the repository to a setup run that is working there.
- A CI fix that default-branch protection waits for says so in its controller task, with a marker the programme sweep can read, so it goes first in the queue.

### Added

- `programme.cjs status --issue <n>[,<n>...]` or `--open` prints, read-only and with no `--controller`, each task's board status and wait, its DONE WHEN rows ticked out of all (rows that say `moved to #<n>` counted apart), the next step, the latest owner record and the newest comment, each with its link. On the real programme parent it reads 61 open tasks in about 33 seconds.

## 3.215.1

### Changed

- **Gate rules name no host:** the gate rules' host mechanics (where a host may mirror recoverable work, a gate's writable folders, which hosts the hook smoke runs on, where each host records a gate's route, and the task auto-merge host lines) moved to a new "Gate rules: host mechanics" section of the host contract. Each gate rule keeps its meaning and points there. The no-harness-names check now covers the gate rules too.

### Fixed

- **Claude Code helper backups always keep the newest:** refreshing Toolkit's helper agent files prunes old backups on every run, even when the helpers are already current and nothing is backed up. Once every backup was past the 7-day window, a quiet refresh deleted them all. Pruning now always keeps the newest backup, whatever its age, and still never deletes a folder whose name is not a real date.

## 3.215.0

### Changed

- `toolkit governance` where governance is not on now goes one step at a time: "Step 1 of 7: GitHub governance", "Step 2 of 7: Evidence store", "Step 3 of 7: Task auto-merge with merge train", each with at most three lines, and the next step shows only after this one is done. Each step takes only its own answer (its words, its letter, or its own number and letter such as `1A`); an answer that fits another step or several steps, such as `2A 2A 3A`, is refused with nothing written and the same step asked again. The evidence store is made or checked at step 2, the parent issue and the setup pull request only after step 3. Answers are kept per repository on this computer, so a step that stops never asks the earlier ones again.

### Removed

- The three-questions-at-once setup and its answer reader, which read an answer that never answered the first question as a yes.

## 3.214.1

### Fixed

- Setup's writes to Toolkit's skill copies in Antigravity (the copy or remove answer, and the official n8n skills copy, whose record the session-start refresh shares) now take the same lock as the session-start refresh, so a session start or a setup in another app never copies or records alongside them. Setup waits up to 10 s for the lock; if it is still held, it says another Toolkit run was updating the copies, writes none of them (the answer is not recorded either) and asks for setup to be run again. Before, an overlap could drop setup's record entries, so later runs treated Toolkit's own copies as hand copies.
- The session-start update report line for Antigravity skills names Antigravity once: "Antigravity skills: refreshed 2 of Toolkit's copies and removed 1 retired skill."
- The bridge doc's `remove toolkit` list names the Antigravity refresh stamp.
- The Claude Code turn-end owed check now reminds the owner of every step waiting on them that can run (a decision, an OK to close, a test whose needed Toolkit version this computer's app has). The first time, it stops the controller's turn so the controller tells the owner in its own words; after that, every turn end of a chat the owner started shows one `Waiting on you:` line per step until the controller records the decision. A test that needs a newer Toolkit stays quiet until it arrives, and paused Projects tasks no longer leave owner steps unseen.
- The controller rules name each owner step until its decision is recorded, and a merge held for the owner's OK marks its task as waiting on the owner.

## 3.214.0

### Changed

- Governance setup can create a repository's programme parent state without choosing a controller: `programme.cjs init-parent --apply --setup` writes it once, only when none exists, under the reserved holder `toolkit-setup`, so the cloud sweep can draw the parent. No session may use that name. The first `controller takeover` appoints a controller over it without a stop proof; a parent a controller holds keeps the full stop proof.
- The governance summary's table is now `Part | What it does | Status | Where`: Status is only Enabled or Disabled, and Where holds the link, value or reason (store and folder, parent issue, ruleset or security settings page, checks, the task protection waits for). New rows: Controller (Disabled with "Type controller takeover in a new chat" until a controller holds the parent) and one Controller tasks row for all the CI fixes filed for the controller.
- The summary's top line never says "on and ready" while anything waits for you, and says in one line what waits. After a settings fix, the result shows the settings' new status in one line instead of a second table.
- `setup toolkit` with nothing to change prints one line, in your own terminal and in an agent chat alike: "Toolkit setup: nothing to change. To see or change a setting, say show setup settings." Saying `show setup settings` runs setup with the new `--show-settings` flag, which shows the settings so a change can be sent.
- Governance reads a "no" kept in this copy of a repository: a small file inside the clone's own git folder (`.git/toolkit/governance-no.v1.json`, shared by its worktrees), which Git never commits, pushes or clones. Where the default branch has no programme file, it keeps governance off in that clone (rule L1): no question at session start, queued offline turns dropped, and `status` says so. A merged programme file always wins. Nothing writes the file yet; a later release does, from the owner's own "no".

## 3.213.13

### Fixed

- The global rules backup cleanup now always keeps the newest backup folder under `~/.ai-agent-toolkit/backups/global-rules/`, whatever its age. Before, a setup or session-start run that wrote no new backup, after the retention window had passed, deleted every backup there was, including the last good copy of the global rules. Older expired folders are still removed, and folders whose names are not backup dates are never touched.
- The branch protection test "the check writes nothing in the repository" no longer fails at random on Linux. Its scratch repository now turns off git's automatic background maintenance, which a commit started and which created and deleted `.git/objects/maintenance.lock` while the test read the repository. A new test proves a commit there starts no maintenance; the snapshot still reads every file.

### Changed

- The programme sweep and shard timings workflows pin `actions/create-github-app-token` at v3.4.0 (commit `f418cff`), up from v3.3.0. Its inputs are unchanged; the release updates its bundled dependencies. New programme sweep copies in governed repositories get the new pin.

## 3.213.12

### Changed

- **Controller rules name no host:** the controller core and its pages no longer name a harness. The host-only mechanics they carried (who takes over in Claude Projects, the Projects controller skill's rank, the Projects inputs to the controller check, each host's gate launch route, spawn depth settings, the Projects train thread, the Projects promise list and native coverage) moved into a new host contract section, and each rule now points there. A test refuses a harness name in the core or any page.
- **Close what you spawn names promised work:** a thread or session closes only when no owner test, card, question, decision or promised work is still owed.
- **Host contract names every host it covers:** its opening lists Claude Code on a computer and in the cloud, Claude Projects, Remote Control and Codex as the app and the CLI, and the Codex close step names the CLI's archive command beside the app.
- **Only Toolkit's own machinery tasks left computers:** the safety gates playbook says an owner-approved controller task on a computer is not one of the old Toolkit tasks to remove.
- **The Projects skill shows the update card, never upload steps:** the always-loaded Projects text says the coordinator shows the harness's native skill-update card built from the guidebook copy and the owner only saves it, says so in one line when the session has no card tool, and never hands the owner upload steps. The managed project-instructions block says the same in its guidebook line.
- **DESIGN.md grouped tokens and external references:** the design.md contract reference covers grouped tokens (nested groups flatten to dot paths, a flat and a grouped key that flatten to the same CSS custom property name are an error, references point into a group, never at one) and external `@`-references (resolved only inside the DESIGN.md folder, an absolute or outside path is an error, a missing target is a reported warning, referenced files are untrusted data). It also gains the motion easing rule by direction of travel, and tests pin the Tooling Boundary line and four existing claims. The design.md source lock and review cursor move to db977b3.

## 3.213.11

### Fixed

- The programme sweep gate passes over a sweep that skipped only because the governance App was not set up, once the App is set up (the gate reads the App's variable), so a new repository's first real sweep starts as soon as there is activity after the App is added, instead of waiting an hour. A skip that lasts (the App still missing, or any other skip reason) still holds activity back for an hour, so a repository waiting for its App never starts a run per event. Skipped runs still count toward the owner's skip streak.

## 3.213.10

### Fixed

- The programme now works out each step waiting on the owner (a decision, a test, a close OK) and keeps it in this computer's attention cache for the turn-end check. A test or close OK names the pull request that merged at the head it is owed at, never the next slice's open one. The Toolkit version a test needs is read from its merged commit, and the Claude desktop app's installed version is read from the signed-in account's own copy, so whether a test can run now is computed, not remembered. A recorded decision or test result clears its step at once.

## 3.213.9

### Fixed

- The programme sweep now raises `CLOSED_ROWS_UNTICKED` for a task closed as completed while a DONE WHEN or ROWS checkbox row is still unticked, however it closed (a `Closes` merge on any route, or by hand). Before, only open tasks were checked, so a task could show COMPLETED with Progress 0/4. The finding is never disposed: tick each row its merged PRs delivered, tick a moved row with where it went, or reopen the task.
- The Projects run check counts the hourly nudge's own run once when its own stamp falls in the same fire as `own_run`, whatever time `own_run` gives, so its newest missed fire is listed and two misses in a row show as two.
- The Projects run check treats a missed fire as already reported only for a task the finished check covered (one of the task's own runs was finished by then); a task stopped then resumed, added later or held as unknown keeps its fires listed.
- The safety-gates playbook's "known to run" line matches what the merge guard holds: a Toolkit hook note the host delivered (not quoted text), `gh pr` with its `merge` subcommand or a `gh api` merge written in the shell call itself, and connector tools named `..._merge_pull_request`. It also says to ask the merge question yourself when task auto-merge is on and would let a merge its conditions do not cover through unasked. The PR review and closing-comments playbooks now point to it.
- The 3.213.4 notes left out a new key: `toolkit governance status --json` reports `governed_rules_missing: true` when governance is on and the governed rules file is absent.

## 3.213.8

### Fixed

- When Python runs out of its 30 s limit reading the Codex config, `toolkit env`, the global rules check and `remove toolkit` now say Python ran out of time and to try again, instead of saying Python 3.11 is missing.
- The strict skill YAML check now refuses a key that YAML 1.1 reads as a date (`2026-13-01:`) or as a binary or hex number with no digits (`0b_:`), which PyYAML refuses, and its UTF-8 check works on every Node release instead of needing Node 18.14 or later.
- A `toolkit env` edit tab from Toolkit 3.29.1 or 3.30.0 no longer keeps its "Each save is applied within a few seconds" line as your comment, and a line of `#` left among status lines (a key typed inside the status block, or an older tab pasted in) is no longer kept as your comment either.

### Changed

- The `toolkit env` doc says a deleted status block comes back the next time a save has a status to show, and when your own line of `#` is kept.
- The Programme Sweep doc says the run's own warning, notice or failure explains a skipped footer step, and the merge rule's heading names a tap on the merge card.

## 3.213.7

### Changed

- Claude Code: a gate session started from a brief with `Gate:` and `Route:` lines (as controllers start desktop gate sessions) now counts as a gate run for the subagent launch check in a governed repository, even with no launcher mark. A helper launch there that is not strictly cheaper than the lead is refused with one line instead of asked, so an unattended gate never waits on an approval; a strictly cheaper one runs with no prompt and no skill read, as in a launcher-marked gate. A brief declaring a G2 or a design challenge starts no helpers. If a Toolkit module the check needs is broken (for example half-written during an update), such a gate still refuses; if the brief reader itself is broken, a launch in a governed repository is refused, since it cannot tell a gate from an ordinary session. A first prompt with no Gate line, a Gate line that names no gate, a brief that cannot be read and a folder Toolkit does not govern are unchanged.

## 3.213.6

### Changed

- The programme parent's handover file is now current: every complete `refresh` pass rewrites it inside the state commit it already makes (a change to the file alone gets a commit of its own), and a pass that changes nothing writes nothing. It lists every open pull request with its task (or `no task`), CI and next step, the same rows the parent page shows, plus gates in flight and accepted G0 plans with no build yet. It used to say "OPEN PRS: None" whatever was open, and was only rewritten when someone ran `handover` by hand.
- A sweep rewrite keeps the plan, evidence and note a gate end recorded in the file, and a PR title or finding text shaped like a secret or holding a path on a computer is withheld on its own line instead of blocking the file. The file is never written to a public state branch.
- `refresh` reports `Parent handover file: WRITTEN`, `NOOP`, `SKIPPED (<why>)` or `REFUSED`, and the cloud sweep log line names it too. A gate-end note on the parent file says which gate left it and when, and a task document that cannot be read is listed instead of stopping the file.

## 3.213.5

### Fixed

- **Same chat gets the new governed rules after an update:** in Claude Code run in place, when Toolkit moved after a chat's session start gave its governed rules (that start's own update, or another chat's in the middle of the conversation), the chat's next message in an enabled repository gets the new rules and repository notes once, named as replacing the ones given at the session start. It never holds the message, and the hook pack has a mid-chat update row for it.

## 3.213.4

### Fixed

- The controller check resolves `--checkout` and its other file paths against the folder it was run from, once, so a relative path no longer fails the CI check with "is not a folder".
- The Projects run check now checks every scheduled fire in its 48-hour window against the run stamps, so runs missed between two stamps are reported instead of `missed 0`. A run that started after the next fire, or a catch-up run, still answers its own fire, and a missed fire is listed until the hourly nudge run that listed it is finished (`.done`), then only counted, so the coordinator acts once per fire.
- `toolkit governance status` names the governed rules file only when it exists; a copy without it says to run `setup toolkit`, as a session start does.
- The Claude plugin manifest has a display name, so the apps show "AI Agent Toolkit" instead of a title-cased "Ai agent toolkit".
- The Bridge doc says which helpers get the global rules and `AGENTS.md`: Claude Code's built-in Explore, Plan and web-fetch agents get neither, and a fork inherits the whole conversation.

## 3.213.3

### Fixed

- **Skill YAML indentation counts only spaces:** the strict skill YAML check in `validate-toolkit.cjs` no longer counts a no-break space or another Unicode space as indentation. YAML reads those as text, so a skill file or `agents/openai.yaml` indented with one (common in text pasted from a web page or chat) passed the check and then failed to load in a strict host such as Antigravity. Such a line is now refused with its file, line and code point.
- **More strict-parser refusals caught:** the check also refuses keys over 1,024 characters, plain values that YAML 1.1 reads as a date (PyYAML refuses an impossible one; quote a date to keep it), binary or hex numbers with no digits such as `0b_`, and skill YAML files that are not valid UTF-8.
- **No slowdown on long lines:** a long run of spaces inside a value no longer makes the check take quadratic time.
- The safety-gates playbook now says when a merge guard is known to run, so the owner's yes to its question stands in for the agent's own merge question only where a guard really runs: in this chat, on a host that refuses the call when its guard fails (Claude Code with Toolkit's hooks loaded), and for a merge call the guard holds. On a host whose hooks fail open (Codex), with hooks off or absent, or for a merge through a browser, GitHub's Merge button or computer use, the agent asks the merge question itself, even if it saw a guard earlier.

### Changed

- **`toolkit env edit` opens a tidier file.** The edit file now starts with only its status between two lines of `#`, then one blank line and your keys. The eight instruction lines above the status are gone; how to save and the note to keep the file to yourself are said in chat when the file opens. After a save that needs you, the notes under the status still name each line by its number in the file as written, and a deleted status block comes back at the top. A line of `#` of your own anywhere else stays your comment, and a tab opened by the previous version has its old instruction lines dropped, never kept as your comments.

## 3.213.2

### Fixed

- Reading the Codex config on a busy computer: Toolkit no longer reports Python as missing when Python takes more than 10 seconds to start. The whole Python lookup now shares one 30 second limit (no longer than the old worst case of three 10 second tries), and a Python that runs out of time ends the lookup instead of starting another one.

## 3.213.1 (v4 setup split leftovers and review polish)

### Fixed

- `remove toolkit` says the Toolkit folder waits for Toolkit's permission lines as well as its plugins, gives the agent the right next step when only the permission lines are left, and names deleted older backups as Toolkit's own on the closing lines too.
- Setup's "Read AGENTS.md (in all local repos) too" question names the exact key it writes: `"instructionFiles": "claude-md-and-agents-md"` at `pluginConfigs` > the AGENTS.md plugin id > `options` in `settings.json`.
- Refresh governance: the offer says Toolkit's ruleset is added only where still needed after a change to the repository's own ruleset; why Toolkit's ruleset waits for the controller's workflow fix is a note, no longer counted as the owner's step; a programme file update made stale by the refresh pull request is closed by the agent, not by the owner on GitHub.
- Weakness tasks: the yes question says it files only what is not filed yet; a task says to stay open until the fix is merged (a closed task is filed again while the weakness is found); a programme file that cannot be read is named as that; a Dependabot file gap is filed only when the summary could list it; dependency auto-merge with a foreign workflow and an unprotected branch waits for the controller instead of going to the owner by hand.
- The governance summary is filed only by the code that prints it (`show()`), never by reading the view.
- `review permissions`: the setup skill says to show the review list as ordinary text, never in a code block of the agent's own, as it already says for the `remove toolkit` plan.

## 3.213.0

### Changed

- **Weaknesses filed whenever the summary shows them:** when refresh governance (or toolkit governance) shows the summary and lists a problem in the repository's own files for its controller, such as a required job that a failed job it waits for can skip, it now files that problem once as a native child task under the programme parent, even when no GitHub setting has drifted and so there is no yes to answer. Each line for the controller names its task ("Filed as #N under #P"), names it again while it is still open instead of filing a second one, or says why it could not be filed so the controller files it. Before, filing ran only after a settings yes or a turn-on finish, so a repository with its settings already in step never got the task.
- **Reads stay read-only:** the status and check commands and a `--json` read of the governance questions file nothing, and a run that applies the owner's answer files nothing more (a settings yes still names the tasks through its own finish, as before). Offline and test runs never write to GitHub.

## 3.212.0

### Changed

- **Short result after a governance settings yes:** after the owner answers yes to fixing drifted GitHub settings, refresh governance now shows what changed (each item once, read back), anything GitHub accepted that does not read back yet, then what is left with who acts, then the summary table read again. The raw step log stays in the private run record and is never shown, so no line repeats.
- **Repository fixes go to the controller:** a problem in the repository's own files, such as a required job that waits for others without `if: always()`, a Dependabot file missing an ecosystem or a workflow at Toolkit's auto-merge path that is not Toolkit's, is now handed to the repository's controller as one line ("Your controller fixes this in a pull request") in the summary, the result after a yes and the post-merge finish, instead of "change by hand" for the owner. "By hand" stays for GitHub settings only the owner can change, with where to click. Security files Toolkit wrote into the working tree are also the controller's to commit. A required check no job produces waits for that fix instead of being a by-hand step, since requiring it would block every merge.
- **Weaknesses filed as the controller's tasks:** after a settings yes or a turn-on finish, each such problem is filed once as a native child task under the programme parent, with the file, the job, why it matters and the fix; one Toolkit could not confirm is filed as one to check. The result names the task, names it again while it is still open (linking it under the parent if an earlier link failed) instead of filing a second one, or says why it could not be filed so the controller files it. The yes question and the turn-on's after-merge list say so.
- **Dependency auto-merge waits for the controller's fix:** where default-branch protection is only waiting for that fix, dependency auto-merge waits with it instead of being retried every session.

## 3.211.0

### Added

- **The repository's own rulesets in the settings fix:** refresh governance's "Fix the drifted GitHub settings?" question can now also change a governed repository's own rulesets on the default branch, each shown with the branches it covers and from before to after: merge commits only, branches up to date before merging, and the programme file's checks pinned to GitHub Actions where each has exactly one workflow job producing it. Nothing is written without your yes to that exact change, a ruleset that changed since it was shown is left alone, each change is read back with the ruleset's name, branches and bypass list unchanged, the result never lists as by hand what the yes changed, required checks are never added or removed there, and organization rulesets and Toolkit's own are never touched.

### Changed

- **Short governance summary cells:** the Branch protection and rulesets and Security settings cells now hold each state with its count, such as "Drift: 1 item; Waiting for you: 2 items, listed below", and every finding follows the table as a short list, one per line. A part that is all on says just On.
- **No terminal chores for the owner:** refresh governance results, the post-merge finish and the session-start drift line no longer tell the owner to run `toolkit governance migrate` in their own terminal. The agent runs refresh governance again itself, and anything only the owner can change comes with where to change it in GitHub's settings (Rules, then Rulesets; General, under Pull Requests; Collaborators and teams for the admin role).
- **One binding pull request per refresh:** while Toolkit's refresh pull request is open and adds a check of Toolkit's own (such as personal-data) that the programme file does not list yet, the programme file update waits for it to merge, then one pull request covers that check too, so the owner never merges two programme file pull requests in a row. An update opened before the refresh added the check says to merge the refresh first.
- **A dropped answer says what changed:** when an answer to refresh governance is not used because what Toolkit showed has changed since, the line now names the parts that changed, such as Task auto-merge with merge train.

### Fixed

- **Workflow reader and block scalars:** the default-branch protection check now skips a block scalar (`>-`, `|`) under a key it never reads, such as a service's `options` or a step's `with`, instead of marking the whole workflow unverified. A CI workflow with a database service's health options now has its required check found, so Toolkit's protected-branch ruleset is offered. Block scalars where the reader reads a value (a job, an event, a name, `needs`, a matrix, an environment value) stay unverified.

## 3.210.0

### Added

- **Toolkit pull requests get their own bold line.** When a controller opens, holds or lands a pull request that changes Toolkit's own files in a governed repository (a Toolkit refresh too), its message to the owner ends with one bold line of its own: which pull request, what it brings and what happens next (lands on its own once green with a notice after, held until the owner resumes, or needs the owner's merge), never only a bullet in a longer list. The rule lives in the controller principles' Plain owner posts; the takeover playbook's done line and the `controller takeover` command point to it.
- **`--land-refresh` prints that line.** For every route that finds an open refresh pull request, `toolkit-cloud-workflows.cjs --land-refresh` prints the bold line to end the owner's message with; for a landing, the notice to post after the merge is that bold line.

### Fixed

- `toolkit-cloud-workflows.cjs --land-refresh` run as a command no longer stops with "not extensible" before deciding anything: the command starts once the script has finished loading, so the land check and the copy proof it runs can load it.

### Changed

- **Refresh lines point to it.** The session-start stale-copies line, the sweep's stale-copies finding, the refresh command's own output and the repository-agent-rules skill say that `--land-refresh` prints the bold line that ends the owner's message.

## 3.209.0

### Added

- `refresh governance` in an already-governed repository now reads branch protection and rulesets, merge settings and the security settings from GitHub (read only) and shows their real state in the summary: on, drifted with what differs, not available on GitHub Free, waiting for you, or not checked with the reason GitHub could not be read. Before, a repository governed by an older Toolkit showed "Not checked here yet" for ever.
- Where something drifted that Toolkit sets up itself (for example squash and rebase merges allowed beside an active ruleset), the summary asks one question, Fix the drifted GitHub settings. Yes makes the same writes a governance turn-on makes and reads each one back; no writes nothing. With the programme file update also open, each answer names its question (for example 2A).
- A summary read that GitHub answered in full is saved for the session-start drift line, so a fix ends that line at once; a read with any part unread never clears saved drift.

## 3.208.0

### Added

- **Every open task shows its DONE WHEN progress.** The programme sweep raises `DONE_WHEN_ROWS_MISSING` for an open task page with no checkbox row under DONE WHEN (no DONE WHEN, plain or numbered rows, or none), so the graph's Progress count can show for every task; it resolves once a checkbox row is there and is never disposed.
- **`programme.cjs done-when-rows`.** A dry run any session may make lists the open task pages whose DONE WHEN rows are plain or numbered list items, each row before and after, and the pages with no rows to convert; `--apply --controller` (the parent's holder) turns those rows into unticked `- [ ]` checkboxes, keeping their text. It never adds or ticks a row, leaves a page that already has checkbox rows, the `**Not in scope:**` list, code, comments and generated blocks alone, saves each page to the private store first and reads it back after.
- **Setup and refresh governance offer the backfill.** The governance summary shows a Task DONE WHEN rows row with the dry run's result, and the owner's words `convert done-when rows` run the backfill; once nothing is left to convert, that computer stops reading for the repository.

### Changed

- **Task filing.** The reconciler skill says to write each DONE WHEN row as an unticked `- [ ]` checkbox.

## 3.207.1

### Fixed

- A merge whose checks are still running no longer ends with the agent's own merge question: the desktop asking line, the guided setup's turn-on step, the governance proposal lines and the safety-gates and merge-card playbooks tell the agent to wait for the checks in one background wait and then run the merge, so Toolkit's merge card stays the only ask. The agent asks only when a check fails or the merge is refused for another reason.
- Right after a governance merge, the default-branch protection check no longer reports that a required check has no producing job when the workflow is on the merged default branch but not yet in the local checkout: it reads the workflows at the merged default-branch commit the binding was read from, never the working tree, and a commit it cannot read here is reported as not checked.
- The governance summary says "Say done when you have run it" when there is one command to run.
- The task auto-merge switch note no longer tells the owner to merge only once every computer and cloud copy runs the new release. It states the effect on older copies, and the terminal names the Toolkit copies read on this computer and says that copies on other computers and in cloud sessions cannot be read from here.

## 3.207.0

### Added

- **Programme graph progress:** each task's Waiting on cell on the programme graph now starts with its DONE WHEN progress, ticked rows against all rows (for example `Progress: 3/5`), when the task page has DONE WHEN checkbox rows. Tasks with no such rows show no count. A pass that reads a task page keeps its count in the task's state, so rows in the graph's archive comments and tasks a pass did not read keep their count, and the graph does not change while nothing else does.

## 3.206.0 (programme file update and governance review fixes)

### Added

- `toolkit governance` (also `refresh governance`) in a repository whose programme file an older Toolkit set up now offers to bring it up to date: one question at the end of the summary, and on your yes one pull request that sets `min_toolkit` to this Toolkit's version (so governance waits while a setup part is missing) and adds the checks the default branch already requires and Toolkit's own, keeping the repository's checks. A no writes nothing. You no longer edit `required_checks` by hand.

### Changed

- In the Claude desktop app, a merge is no longer asked twice: the asking line now says the agent posts the merge summary and runs the merge in the same turn, so Toolkit's merge card is the only question, never a "merge now?" of the agent's own first.

- The permissions review names a command line that joins several commands (`&&`, `||`, `;` or a pipe) as running several commands, and reads a quoted program path by its file name.

## 3.205.0

### Added

- The daily slow-CI line: once a day per repository, this computer runs the CI check-up in the background and tells the owner once when it finds new `speed.shards` or `speed.shards-lopsided` results, at whichever comes first: the next session start (Claude Code and Codex) or the next Claude Code turn end, in a chat the owner started (a desktop side session leaves it for the owner's chat). It stays quiet until the result changes (new times or shard counts are the same result), never waits on the check and never blocks a turn. The record (`slow-ci.v1.json` in user state) keeps workflow paths, finding codes, job names, times and counts only.
- Each background check adds one line to `slow-ci.log` in user state (time, repository, outcome or why it failed); a failed check keeps its reason in the record and the next start backs off 1, 2, 4 hours up to a day. An exclusive lock file lets only one chat start it.
- CI check-up shard findings carry their facts (`facts`: the job, its time, the shard count and the tracked test count, or the two legs and their times) beside the message.
- Hook pack rows prove the line is shown once at session start and at turn end, and not again at turn end after a session start showed it; a side session stays quiet; new `slow_ci` and `desktop_self` fixtures seed the record and a side session, and Stop rows can check the turn-end message.

### Fixed

- The lopsided-shards check no longer reads whole-number version matrices (such as Node 18, 20, 22) as shard indexes: whole numbers count as a split only when they count up by one from 0 or 1.
- The governance bank's "Toolkit instruction copies" row and the governed copies clean-up now say that retired CI shard workflow copies are removed too.
- The bridge doc no longer describes a remembered answer for closed CI shard splits, which Toolkit retired.
- The shard timings refresh reads its one workflow and manifest directly, without a one-value profile.

## 3.204.1

### Fixed

- A proved Toolkit refresh in a repository owned by an organization now waits for the owner's typed merge when the organization's `TOOLKIT_REF` variable is shared with that repository: the copies' `vars.TOOLKIT_REF` reads it too, and `--land-refresh` used to check only the repository's own variable. A refresh whose owner cannot be read, or whose shared organization variables cannot be read in full, holds for a later turn.
- The gate rules now say a proved refresh lands by `--land-refresh`, so they no longer read as if every refresh waits for a typed merge.
- Right after a merge, GitHub has not made main's check runs yet. A required check with no run at main's head now counts as running for ten minutes after that head was committed, in the merge train's `find` and `land` and in the programme sweep's boarding check, so a lone ready pull request no longer merges alone and the front train no longer lands before main's CI has started. With no required check listed, a new head with no check run at all counts as running in the same way. After ten minutes a check that never ran on main (one that runs on pull requests only) holds nothing, as before.
- `catchup` and `eject` take the train's branch (`--branch toolkit-train/<name>`) and work in a temporary worktree of their own, like `build` and `join`, so running them from the primary checkout no longer leaves it on the train branch; they refuse while that branch is checked out anywhere and move it forward only once the result holds.
- The programme sweep's stale Toolkit copies finding (`CLOUD_LAYOUT_STALE`) no longer flaps: only a pass that ran the copy check raises or resolves it. A computer's pass, a cloud pass whose check could not run and the controller's `reconcile --apply` keep an open finding as it is, acknowledgement included, where before they marked it resolved minutes after each cloud pass raised it while the copies stayed stale.
- The `--rebind` "N more" hint now prints `git log --no-merges`, so running it lists the same changes the count names.

## 3.204.0 (guided governance setup)

### Added

- `toolkit governance` in a repository that is not governed asks three short questions in one message, each part explained first and the questions last in the global question shape: turn governance on (yes, later or no), the evidence store (this repository's own private store, another private repository, or no store) and task auto-merge with merge train (yes or no). Answer in your own words or with the letters, such as `1A 2A 3A`.
- Where governance is on, `toolkit governance` shows one summary: the steps still left with their commands in PowerShell blocks (Toolkit permissions first, counting your own lines without listing them, then the Governance App), then one table of every part with its state and what it does. Changes are said in words: turn off governance, task auto-merge on or off, or change store.
- A tap on a question card the app chose to show counts as your reply to Toolkit's governance questions, the same way a typed reply does.
- After your answer the agent carries the setup through in the same turn: it waits for the setup pull request's checks, merges it only through your approval on the merge card, runs the post-merge finish and shows the summary.

### Changed

- Toolkit no longer forces a question card or a background wait for the governance questions: how they show (text, a card or the end-of-turn box) is the app's choice. Toolkit's merge card is unchanged.
- The setup pull request writes `min_toolkit` with this Toolkit's version (which turns on the setup hold) and, when you answer yes to task auto-merge, merge trains on with it.
- The old governance question bank (its table of codes such as `1.2=B` and the `explain` command) is retired.

## 3.203.0 (the parallel CI shards offer retires)

### Added

- The CI check-up flags when shards would pay: `speed.shards` is a GAP for a test job with no matrix that took 10 minutes or more on recent green runs, with a suggested shard count (one per 10 minutes, at most 8) and the repository's tracked test files. `speed.shards-lopsided` is a GAP for legs of one matrix split (they differ only in a split axis such as `shard` or `index`, never in runner images or versions) whose median times are at least 1.5 times and 2 minutes apart.
- The controller check raises both as ATTENTION on its `ci` row, with the next action: the repository's controller arranges or rebalances the shards in the repository's own CI.
- The fast-tests-and-sharding playbook has a new section, Arrange Shards In This Repository's CI, for any stack: decide, measure per-file times, split tracked files, copy the job into a matrix with the same setup, prove every file ran once, swap the required check, then remove the serial step.

### Changed

- The CI check-up's unsharded test job limit (`budgets.unsharded_test_job_seconds`) defaults to 600 seconds instead of 300, and the old judgement row for a long test job with no matrix is replaced by `speed.shards`.
- The CI check-up reads job times from the newest green runs of each workflow (`--runs`, default 5, per workflow), so frequent scheduled runs no longer crowd the CI runs out of the sample; a workflow whose runs could not be listed is named in one CHECK line. A check-up with GitHub access takes longer in a repository with many workflows.
- The test files counted beside a shard finding are tracked files only (`git ls-files`), so untracked and ignored folders such as `.claude/` or `.tmp/` never count; outside a git checkout the count says it was not counted.
- A rules refresh pull request removes the test shards and Shard Timings copies (found by their Toolkit marker) and the shard list an older Toolkit left in a repository, each with one line saying why. The governance check names each one as a retired Toolkit file, so the session start asks for that refresh. A removal never passes the copy proof, so that pull request waits for the owner's merge.
- The binding key `ci_shards` is retired: it is still read, so a binding an older Toolkit wrote stays valid, and every binding writer (a switch pull request, the instruction copies cleanup) deletes its line in the file's own layout.
- The session start removes the shard offer's memory of closed shard pull requests (`ci-shards-closed.v1.json`) from Toolkit's user-state folder.
- The leftover file scan lists a retired test shards or Shard Timings copy wherever it is, governance on included.
- Toolkit's own shards, its shard manifest and its own Shard Timings workflow are unchanged.

### Removed

- The governance question bank no longer has a Parallel CI shards row or a `shards=` override. A reply that still says `shards=` gets one line, "Toolkit no longer sets up CI shards; the CI check-up flags when they would pay", and nothing is written.
- Toolkit no longer writes a shard list (`.github/toolkit-test-shards.json`) or copies the test shards workflow and Shard Timings into other repositories, and no turn-on or binding pull request records `ci_shards`.
- The governed shard runner is gone: `run-tests.cjs --repo-root` is a usage error, `refresh-shard-timings.cjs` takes no `--branch` and refreshes only Toolkit's own shard manifest, and `repo/scripts/governed-test-shards.cjs`, `repo/scripts/toolkit-ci-shards-offer.cjs` and `repo/contracts/ci/governed-test-shards.yml` are removed.

## 3.202.0

### Changed

- Every reply asks its questions the same way: the global rules now say questions go last, each a numbered, fully bold question with lettered choices (A., B.) nested under it, best first, each with a short reason, the recommended one marked (my pick), and a blank line between questions. This replaces the old rule to ask with a question card.
- Toolkit no longer tells agents to open a question card. Whether a question shows as a card, the Claude desktop app's end-of-turn box or plain text is the app's own choice. The desktop asking line keeps only the part that stops context being lost: put the context, the options and your pick in the closing message. The step that started a short background wait to open a card on the next turn is gone.
- The Claude Projects skill drops the question layout the global rules now cover and keeps only its own extras: the `Question:` label, a link to the card or thread on each ask, the problem, fix and skip lines under it, and asking each question once. Standing permission asks, base clash reports and approvals in Projects are asked as questions rather than decision cards.
- Toolkit's own merge card is unchanged: it is still how the merge hold takes the owner's approval.

### Removed

- Claude Code setup no longer has a row for the Claude desktop app's "Archive sessions when their PR closes" setting, and the `--claude-app-setting` option is gone. Toolkit never asks about or recommends that setting: with it on, the app archives the chat that opened a pull request once it merges, which would close a controller chat that binds merge-train pull requests. Archiving finished sessions stays the controller's job. `--claude-settings` now answers the four Claude Code settings only.

## 3.201.0

### Added

- The Projects daily check-in rebinds itself when `repo/CONTROLLER.md` changes. `toolkit-projects-tasks.cjs --rebind <memory file>` compares main's CONTROLLER.md in the check-in's fresh Toolkit clone with the BINDING memory line and prints the exact new BINDING line, each changed section with its added and removed lines, and the commits that changed it (merge commits left out). The coordinator rewrites the line's commit, blob, toolkit version and date the same turn, keeping the skill Version a `SKILL UPDATE` may have recorded that turn, and reports what changed; `BINDING UNKNOWN` still reports its reason. `--check-memory` and `--rebind` read the BINDING line alike: a tab, no-break space or zero-width space in it is named (`MEMORY FORMAT: BINDING has a character outside printable ASCII`) so the line gets rewritten.

### Changed

- The daily check-in routes its findings: its own Projects steps (the rebind, guidebook, block, Toolkit memory lines, tasks, nudge and run relay) stay with the Projects coordinator, another controller of the repository gets only GitHub-side controller work in its own lane, and the owner only their own steps.

### Removed

- The controller check no longer runs the decision-trace audit, so the daily check-in no longer raises `TRACE GAPS` or "unlinked decision comments". Decision records are comments on their issue, listed by `programme.cjs trace`; the audit stays a standalone tool for pages an older Toolkit wrote. A stored prompt or older guidebook copy that still passes `--skip traces` keeps working.

## 3.200.0 (governance held until setup is complete)

### Added

- **Governance held until setup is complete:** in a governed repository whose merged programme file asks for this Toolkit or later, a missing Governance App, an evidence store that cannot be used, or Toolkit permissions never set up on this computer now hold governance: programme record writes refuse with the missing parts and their one step, gate checkpoints queue and replay once setup is complete, and standing task auto-merge and merge trains wait. Evidence store saves, programme reads, the owner's own merges, setup and ordinary work keep running. A part that could not be read never holds, later drift (such as a new Toolkit permission line) keeps its own reminder without holding, and older governed repositories keep warnings only.
- **One held block at session start:** while held, every session start leads with one block the agent passes on in full: what is held, each missing part with its one step, a local default branch that could not catch up (with its reason and step), and, once each, the setup's GitHub Free line and the first personal data sweep's result. A sweep still running when the setup finished is read again in the background and its counts are shown once at a later start.

### Changed

- **Catch-up line:** a local default branch that is behind and could not move now names its one step as well as its reason.
- **Turn-end permissions line:** where permissions are the part that holds governance, it says governance waits on them instead of saying nothing waits.

## 3.199.0

### Fixed

- The `remove toolkit` plan no longer puts the permissions command inside a list line. Its Kept line says the lines are removed by your own command below the plan, and the command comes once, after the lists, in its own PowerShell block.
- `review permissions` shows each of your own lines in plain words only, such as "Runs a Python script" or "Any GitHub call, merges and deletes included", never the command itself; the raw line, with any key hidden, comes only when you say show all.
- In the Claude desktop app, a question with three or more choices now gets its card: the asking line has the agent start one short background wait (about 30 seconds) right before it ends the turn with the context, then open the card first, with no text, on the automatic turn the wait brings.
- Turning governance on no longer leaves files in your checkout. The plain-text check, its baseline, the Dependabot settings and a first shard list are rendered in a scratch folder outside the checkout and travel only in the one setup pull request, so after the merge the session-start catch-up can bring the default branch up to date.
- The session-start catch-up now also moves a default branch whose only changes are untracked files the move adds with exactly the same bytes (as an older turn-on left them). It removes them just before the move, puts them back if the move fails and names them in its line; a file that differs, or one the move does not add, still keeps the checkout where it is.
- The session-start stale-copy line judges a governed repository's Toolkit copies on origin's default branch as the session start's binding read fetched it, never on the working tree, so a checkout that is behind no longer reports copies as missing or asks for a needless refresh pull request. The governance check reads the copies the same way.
- The refresh and the stale-copy check see a shard list's test files by name, so a usable shard list no longer reads as finding no test file.

### Changed

- The setup pull request's programme file requires the checks its own workflows add (`plain-text`, and `personal-data` where it adds the personal data guard) next to any the default branch already requires. The turn-on no longer asks you to edit `required_checks`, run `migrate` or compare files before pulling.
- Owner commands in the governance bank's answer (the permissions command and the Governance App line) come in `powershell` blocks.
- `toolkit-merge-train.cjs build` makes the train in a temporary worktree of its own, so the checkout it is run from stays on its own branch; it refuses a branch checked out in any worktree, that checkout included.
- Update Toolkit on every computer that runs the sweep: an older Toolkit holds on a parent document carrying the new finding codes (`attention[n].code is not a known finding code`) until it is updated.

### Added

- A proved Toolkit refresh pull request in a governed repository lands on its own: where the repository's task auto-merge switch is On, `toolkit-cloud-workflows.cjs --repo <checkout> --land-refresh` checks that every changed file is byte for byte Toolkit main's own render at the Toolkit commit the refresh names, that the repository's TOOLKIT_REF does not pin it and that its required checks are green, then names the exact pinned merge command and the notice to post after. The merge hold runs the same copy proof before it lets that merge through with no typed approval. Anything else in a refresh pull request still waits for the owner's typed merge.
- Refresh pull requests carry a `UAT: NOT_REQUIRED` line and say who lands them.
- Merge trains form a queue: while main's required checks run after a merge, or a train is open, a pull request that becomes ready joins the last open train (`toolkit-merge-train.cjs join`, which reverts the train's bump, merges the joiner and bumps once again without rewriting the branch), or starts the next train behind it once that train has closed. A joiner that conflicts is dropped; once the train lands, its builder resolves the conflict on top of main, a delta review checks it, and it boards the next train. `land` waits while main's required checks run.
- The programme sweep raises `TRAIN_BOARD_DUE` for a ready pull request no train holds while a landing is in flight, and `BOT_PR_OPEN` for a bot's pull request on the first sweep that sees it; both are called out at the controller's next turn end, not after four hours.

## 3.198.0 (remove toolkit shows a plain plan and leaves a clean folder)

### Changed

- `remove toolkit` shows its plan and closing lines in the house format: a From line, then **Removed**, **Kept** and **Never touched**, each line a bold label with short paths. Lists longer than three fold into a count with the full list on request (`plan --full`). The plugin uninstall lines and the apply line with the plan code sit below an agent-only line, and the setup skill says to show the rest as ordinary text, never in a code block.
- Only true lines: a Kept or warning line appears only when it is found and true for this removal. No Task Scheduler line on a system without one, no "run plan with --app all" line, and an MCP server is named only when this removal deletes the Toolkit folder entry its key helper runs from.
- A full removal (or the last app's) now deletes everything Toolkit made in `~/.ai-agent-toolkit`, its records, locks, staging leftovers and its own older backups included. It keeps the key list (`env`), the recovery records (`recovery-identities`), the backups Toolkit holds for the owner (a retired Codex `.env`, `toolkit env`'s feeder backups, memory tidy's backups) and this removal's backup, gathered in `backups/remove-toolkit` (in a one-app removal too); each is named on the plan, and anything that is not Toolkit's stays and is listed.
- When the Toolkit folder waits for a plugin that is still installed, the closing lines say so and why, and an MCP server keeps its key helper until the folder goes.
- After the removal, the closing lines name each MCP server that lost its key helper and say how to connect it again: give it its key another way, or say `setup toolkit` and then `toolkit env`. Its settings and key are not touched.

### Fixed

- The leftover scan and the instruction cleanup read `@AGENTS.md` only outside fenced code, as Claude Code does, through one reader shared with the bridge; the cleanup removes every listed block in a CLAUDE.md in the same run as its shim replacement.

## 3.197.0 (permission clean-up in one command)

### Added

- **Review permissions.** `toolkit permissions --review` lists every Claude Code permission line in the computer settings and, in the current or named Git repository, its local settings, its worktree copies and its shared settings file (Toolkit adds its own repository lines only where governance is on), as risky, dead or your own, each with an id, in a short grouped list. It writes nothing. Name lines to remove (such as `remove D1-D8 Y2`) and `--review --drop` gives the one `--apply` command that carries those picks and a preview code; every other line stays. "Keep all" needs nothing.
- **One backup folder per run.** `--apply` and `--remove` back every file they write into one folder under `~/.ai-agent-toolkit/backups/permissions/`, with `list.txt` saying where each file goes back, and put every written file back if a write or read-back fails. The backup beside each settings file is gone.
- **Remove takes out only what Toolkit added.** `--apply` records, for every Toolkit settings file in scope (already current ones too), the lines that are Toolkit's; `--remove` takes out only those and old Toolkit lines, from every recorded file, even when the Toolkit folder is gone. `remove toolkit` lists that command and keeps the Toolkit folder until the lines are gone.
- **Auto mode rule for merges.** `--apply` adds one rule to the computer settings' auto mode list, so auto mode does not block a merge Toolkit's merge hold already let through. A list Toolkit creates starts with `$defaults`, so Claude Code's built-in rules stay.
- **Row 1.4 and setup.** The governance bank's permissions row reads `Toolkit lines: ...` and `Other lines: n to review`; ready depends on Toolkit's lines only, and the answer prints the review list with the command. `setup toolkit` shows the same status.
- **Every Toolkit copy is named:** a governed repository's session start and the cloud sweep now name every Toolkit copy a refresh would change: the rendered workflow copies, the personal data guard and dependency auto-merge (copied as they are) and the vendored plain-text check, each marked missing, edited by hand or older copy. Before, a missing or older copied file got no line anywhere. The line tells the controller to open the refresh that session, without asking.
- **Settings drift line:** the once-a-day background read also reads the repository settings governance needs (no-force-push ruleset, required checks, merge methods, up to date before merging, dependency and security settings). While any has drifted, the session start gives one line naming what drifted and the exact step for the owner's one yes.
- **Governed repository inventory:** `repo/contracts/governed-repository-inventory.json` lists every part a governed repository gets from Toolkit and how each follows Toolkit main; its test fails when a default cloud workflow, a file a refresh may change or a governance check finding has no row.

### Changed

- **Old Toolkit lines.** A `node` line counts as an old Toolkit line only when its script is one Toolkit has shipped in a block; a line for another repository's own script stays.
- **This repository** no longer tracks `.claude/settings.json` (web fetch and web search). Toolkit ships no web line; each computer's own settings keep theirs.
- **Refresh from any checkout:** `toolkit-cloud-workflows.cjs --refresh-pr` now works from any checkout of the repository, a feature branch or worktree included. It reads the default branch head on GitHub from git objects (fetching it once when missing) instead of needing the checkout on that head with no local change under `.github`.
- **Refresh names its Toolkit commit:** the refresh pull request's commit message and body end with `Toolkit commit: <full commit>`, and when its branch moves every copy on it is re-rendered from that commit, so the line stays true.

## 3.196.0

### Added

- **Memory tidy (`toolkit memory tidy`):** a controller compares its repository's Claude Code memory notes on this computer with the installed Toolkit release. Each note gets one verdict (already a Toolkit default, out of date or against Toolkit, the repository's own fact, the owner's own preference, a Toolkit gap, or kept as memory with why); a note goes only with a quote this release holds word for word. The owner sees a grouped list, can always answer "keep everything", and for the numbers they pick sees exactly what would change, note by note, before anything does. Only after their yes to that preview does the tool back up every folder it will change (in `~/.ai-agent-toolkit/backups/memory-tidy`), make exactly those changes, keep `MEMORY.md` in step and print the restore command; a failure in any folder puts every changed folder back. The owner's own preference notes are only marked and go only on the owner's pick. It touches only that repository's memory: never AGENTS.md, the owner's own instructions, Projects or Codex. The evidence store gets file names, verdicts and the cited Toolkit text; GitHub gets counts only.

## 3.195.0 (Governance reminders for permissions, the App, the evidence store and a closed shard split)

### Added

- **Permissions line at turn end (Claude Code):** while this computer's Toolkit permission lines are out of date, the first turn end of each governed local chat shows the owner one line, naming `toolkit permissions`. It shows once per chat, never stops the turn, and cloud sessions are not checked. The session-start line for the agent stays.
- **Governance App and evidence store at session start:** a governed session start carries one line for the agent to pass on when the Governance App is missing or partly set up, or when the evidence store cannot be found, is not private or cannot be written with this computer's GitHub sign-in. GitHub is checked at most once a day per repository, in the background, so a session start never waits; while a part is missing, unusable or could not be read it is checked again after an hour, and the governance bank saves its own reads, so a fix the owner sees there ends the line at once. GitHub that could not be read says nothing.
- **Evidence store row:** the governance bank's evidence store row reads the store as it reads the App and shows Not ready when it cannot be used, with the same one step as the session line.
- **A closed shard split is asked about once:** when the owner closed a shard split pull request without merging it, the bank's shards row asks once (shards=yes opens a new one, shards=never stops the offer, any other reply keeps shards off). The answer is remembered on that computer and holds until a newer split is closed, even once that pull request drops off GitHub's newest closed list or the list cannot be read, so no plain reply reopens it.

### Changed

- **How to ask, generic wording:** the global rules, the desktop asking line, the takeover playbook and the controller principles now say to mark the recommended option instead of naming the owner's own "(my pick)" style, and the principles no longer ask for bold section labels. The owner's own instructions keep their style; the Claude Projects controller skill keeps its post format.

### Notes

- A missing Governance App holds no governance action: programme records, gates, merges, the bank and this computer's own refresh use the owner's own GitHub sign-in. Only the cloud Programme Sweep and the Shard Timings pull request need the App, and they do nothing without it.
- Codex keeps the session-start permissions line only; its turn-end hook prints nothing.

## 3.194.0

### Added

- **Daily scheduled task sync in Projects:** the daily check-in now reads every scheduled task of the project back once and runs the upgrade plan in its daily mode (`toolkit-projects-tasks.cjs --upgrade-plan <read-back> --memory <memory> --daily`). Each outdated Toolkit task, and each of the project's own tasks on the Toolkit shell, is swapped in place without asking, then every task is read back again and checked with `--upgrade-verify`; only a verified task counts as done, and the run posts only what changed.
- **No unpause question in the daily run:** the daily plan asks nothing; a paused task stays paused and is listed under `paused`, and a task stopped by the owner is never touched. A takeover keeps its one unpause question.

### Changed

- **Shell updates without asking:** a project's own task opted into the Toolkit shell now gets its shell updates from the daily check-in with the same read-back as a takeover, instead of waiting for the owner's word. Its own steps never change.
- **Old full shells are recognised:** a project task still holding the full shell from before pointers (run setup and delivery only) now plans as a shell task and is brought to the pointer form, instead of reading as not Toolkit's.
- **Setup inventory:** a new `shell-tasks` row (checked by TASKS OUTDATED, kept current automatically); the `project-tasks` row now covers only tasks not on the shell.

## 3.193.0

### Added

- **How to ask the owner, in the Claude desktop app:** each session start (startup, resume, clear, compact) ends with one line for the agent, in every folder and whatever the governance state: the context, options and pick go in the closing message and the question card follows on the next turn, because the app cuts text written before a card in the same turn. It stands over the agent's own notes, no card is refused and Toolkit's merge card keeps its own text. The terminal, the IDE extensions, cloud sessions and Codex do not get it.
- **Woken for each finished gate:** the note after a gate launch (Claude Code) says how to be woken for each running gate session's own result (for a session on this computer, the host's idle notice asked for by the session's listed name, never its id; otherwise, or when no notice comes, a GitHub watch), since the app continues a chat only once none of the sessions it started is working.

### Fixed

- The turn-end owed check no longer lists work that is already recorded. `programme.cjs gate-session` keeps its accepted result on this computer and the check reads that instead of the words of shell commands, so a record made through a script or a variable counts, and a refused one does not. The first turn end after the update may list gates launched in the last day and recorded by the older version; the same `gate-session` command answers `NOOP` and clears each.
- The owed check no longer lists a gate session held at its first turn (`First turn: reply only READY`) before its go-ahead.
- The owed check's stop text asks for the owed work, or a recorded reason it waits, and no message to the owner unless a step or decision is theirs; never the last message or its question again.
- A copy of a controller's chat that was itself rewound no longer counts as the controller while the original goes on.

### Changed

- The global question rule says a question card holds only the question.

## 3.192.0

### Changed

- **Governance bank as one table:** `toolkit governance` now shows one table: 1.1 GitHub governance and 1.2 Task auto-merge with merge train, the only two questions, then the parts Toolkit keeps itself: parallel CI shards, Toolkit permissions, the Governance App and the evidence store. Each part is marked Ready, Not ready or Unknown with its one next step while governance is on, and the top line says `ON, ready` or `ON, not ready, n steps left`. The parent issue and required checks are one line under the table, and merge trains show in row 1.2. A part takes no answer: replying to its row says how it changes instead, and the evidence store's other choice is to say change store, and the controller sets up the new store with you; nothing moves on the answer.
- **Unknown is never missing:** when GitHub cannot be read, even for one of the App's two reads, the Governance App row is Unknown and the answer gives no setup line; a CI time that could not be read, or a programme file that could not be read, leaves the shards and store rows Unknown too, and an unknown part is never counted as a step left. A missing App holds no governance action; only the cloud jobs that need it do nothing.
- **Shards not applicable:** where Toolkit cannot split the tests (no Node tests, such as a Python suite), the shards row says not applicable with the reason, and no answer turns shards on there. Fast CI says not needed.

### Added

- **Permissions line at session start:** while this computer's Toolkit permission lines are out of date, a governed repository's session start carries one line for the agent to pass on once, naming `toolkit permissions`. Nothing waits on it, and cloud sessions are not checked.

## 3.191.0

### Added

- **Takeover shows the controller settings:** a controller takeover's dry run and done line now show the stack profile, live lanes and where gates run, read from the evidence store with one request, or say that none are saved yet, that they belong to another repository or that they cannot be read. They never name the device or folder.
- **Scheduled task upgrade at a takeover:** `toolkit-projects-tasks.cjs --upgrade-plan` reads a project's scheduled tasks as the host read them back, with the project memory (`--memory`, required, so a task the owner stopped is never planned as a swap), and names each one current, outdated (with its exact replacement prompt), waiting for its project additions, hand-made, damaged, not Toolkit's or stopped by the owner, and lists the paused ones in one unpause question. `--upgrade-verify` checks the read-back after the swaps: each replacement is stored, a task rendered by hand checks current, nothing else moved, no task was added, and only the tasks the owner named were unpaused. A task stopped by the owner is never touched.

### Changed

- **Takeover without the evidence store:** a session that cannot use the store (often a cloud one) now says it claims nothing and to run the takeover in a session that can, such as one on the owner's computer.
- **Owner-line lint and named computers:** two lines that name different kinds of computer (a desktop and a PC, say), or a line naming one while the controller settings name a device, are now a conflict to ask the owner about, never a duplicate or repeat with a fix.
- **Owner-line lint under a turning heading:** a line that repeats Toolkit's block under a heading that may change what it means (such as "Not in this project") is no longer offered for removal.

## 3.190.0 (remove toolkit and leftover scan fixes)

### Fixed

- **Remove toolkit:** the plan now lists the Claude app's Toolkit copy from the claude.ai account as kept, with the steps to remove it on claude.ai, and apply's closing lines say the Claude app keeps running it until then. Toolkit never changes that copy.
- **Remove toolkit:** the line about parts every app shares names only what is on the computer (old scheduled tasks only when there are some), and says nothing when there are none.
- **Remove toolkit:** the "Not touched" line no longer counts the subagent limit among the Claude Code settings left as they are, and the update reports folder is listed only while it holds a Toolkit report.
- **Leftover scan:** an older marked `GEMINI.md` shim is listed where governance is on too, and an older marked `CLAUDE.md` shim is listed in every state; the governance cleanup replaces a marked `CLAUDE.md` shim that loads the repository's own `AGENTS.md` with the line `@AGENTS.md`, as a rules refresh does.
- **Install check:** "Toolkit helpers: not installed" now says none are needed, because each subagent's model and effort are set when it is started.
- **Wording:** the `CLAUDE.md` shim guidance names Claude Code 2.1.277 as the first version that reads `AGENTS.md` by itself, and says the session-start preflight compares `CLAUDE.md` only in a Toolkit source checkout.

## 3.189.0 (every cloud workflow by default, and a first look at what is already there)

### Added

- **Every Toolkit cloud workflow by default:** turning governance on now carries the personal data guard (its check, sweep, script and settings, with no hooks on any computer) and dependency auto-merge with the programme sweep and its gate, in the same one pull request; the test shards and Shard Timings join where a usable shard list exists, as before. One list, `DEFAULT_CLOUD_WORKFLOWS`, is read by turn-on, the refresh pull request and the governance check.
- **A missing workflow is drift:** the governance check names each default workflow file that is missing or edited, and the refresh pull request adds what is missing and brings an edited or older copy back. A rerun with nothing missing changes nothing. A file Toolkit did not write is never overwritten: that workflow is left out whole and named, and the rest still goes in. The cloud sweep's board call stays about the rendered copies, so an already governed repository is not told to change because of it.
- **First-install sweep:** after a turn-on that adds the guard merges, Toolkit runs the new Personal data sweep workflow once over what is already there (files, commit messages, pull request text, and issue, pull request and review comments) and shows the counts and a link in the next session's result line. It lists places and rule names only, never a value, and changes and posts nothing. Run workflow on GitHub runs it again by hand.

### Changed

- **The personal data guard never scans commit author, committer or tagger addresses:** the `identity` setting, and the installer's `--identity` and `--identity-reason`, are gone. A config that still holds the key is read without it, and the refresh pull request that brings the new script takes the key out, keeping every other setting.
- **The same addresses in commit messages:** the personal data guard leaves the address on an author line (Signed-off-by, Co-authored-by and the like) alone, and GitHub no-reply addresses everywhere. A co-author line naming an AI tool (Claude or anthropic.com, Codex, Cursor, Copilot, Gemini and the like) fails whatever its address: the no-reply exemption applies only after that rule. The default settings need no Dependabot entry any more.
- **Images and fonts pass the personal data guard by default, named:** the settings a new install writes have `pass_unread`, so a PNG, JPEG, GIF, WebP, AVIF, ICO, WOFF, WOFF2, TTF or OTF file whose name and bytes agree passes unread and the report names it; the review steps have the reviewer open each one. Text under such a name is scanned as text, and settings that already exist are left as they are.
- **The guard's refusal for a file it cannot read** (an archive, Office file or other binary) says it was not checked and how to list its path, instead of calling it a leak.
- The guard's CI workflow copies have a managed header, and its installer brings an older copy up to date; a hand-edited one is kept.
- A default branch other than main now leaves out only the sweep, its gate and the shard copies, with the reason, instead of every cloud workflow.
- With governance off, the left-over files report also names the guard's marked workflows; like its script, they keep working and are the owner's choice to remove.
- The turn-on no longer writes dependency auto-merge into the working tree; it travels in the pull request.

### Fixed

- A governance turn-on from a checkout behind the default branch no longer replaces files GitHub already holds: existing settings files and files Toolkit did not write are kept and named, and a hand-edited Toolkit copy it brings back is named.
- A file name with a line break can no longer write a line of its own in the guard's report.

## 3.188.0

### Added

- **Typed command `controller takeover`:** typed as the whole message in a new chat, it makes that chat the controller of the repository the chat's folder is in, names that repository, follows the takeover playbook (dry run, then claim) and ends in one short status: what runs, what is next, what waits on you. It counts as your appointment exactly as the sentence does, and only when you type it yourself: a launched, forked, scheduled or relayed message, a quoted line or words inside a longer message start nothing. A folder with no repository, or one where GitHub governance is off, undecided or unreadable, gets a plain refusal. The sentence keeps working for another repository and for chats that cannot run the command. It has its own group in `toolkit cmd`.
- **Toolkit versions in a takeover:** the dry run and the done line show the Toolkit copy this chat loaded (`--session-copy <folder>`, "not given" otherwise, never guessed), the copy that ran, Toolkit main, what the repository's cloud sweep runs (follows main, pinned, outdated, edited or the repository's own commit) and exactly one refresh action. The dry run shows them with governance off too.

### Changed

- The takeover playbook is 9,586 bytes shorter (29,998 bytes, capped): its steps point to the one command, the hand-made "two matching reads" stop proof is gone, and only the owner's own typed confirmation stands where the command cannot run. The relay illustrations that only repeated the templates are gone.
- The public-record screen names what it refuses exactly: dotted host names of three parts or more, local one-name hosts and any host with a port; a two-part name such as `claude.ai` passes.

### Fixed

- A takeover run that resumes an earlier run's record marks it NOT USED only when a read shows that another claim left its epoch. Before, a refusal or a late comment could mark the record an earlier run's claim had landed with, when GitHub's old reads outlasted that run.
- A record with other text in it is never resumed, so it cannot hold a takeover up.
- `CLAIM_UNCERTAIN` gives the reason of the claim that is uncertain, not of a later refused request, and a record that could not be marked says to run the command again first.

## 3.187.0

### Added

- **One takeover command:** `programme.cjs takeover` takes over as controller of a governed programme. The dry run, which any session may make, reads and prints the facts, whether the old controller has stopped, every hold and the record it would post. `--apply --controller` posts the record, reads it back, claims and reads the claim back, in seconds however many tasks there are.
- **Stop proof from the old controller's own last write:** its state commits, its comments on the parent and its merges to the default branch, by GitHub's clock. It must be 10 minutes old at the record and still the last one after it. Less takes the owner's own words (`--owner-stop`), quoted in the record. A source that cannot be read, or a takeover from another account than the old controller's, is refused.
- **Safe to run again:** a run that stopped early claims with its own unused record, an answer that never came back or did not read back is settled by reading, a record number another comment took first moves to the next free one, and a record that can no longer carry a claim is marked `NOT USED:`. A claim that landed, or may have, says so (`CLAIM_LANDED`, `CLAIM_UNCERTAIN`) and its record is never marked.
- **Nothing private in the public record:** the controller's name and the words it is given are refused before anything is read when they hold a session ID of any host, a path or home folder, a host name, an address or a port.

### Changed

- A sweep that writes between the record and the claim no longer voids a takeover. State commits a refresh makes end with ` (refresh)`, so they are told apart from the controller's.
- A replacement controller takes a new name; taking over under the holder's own name is refused and suggests the next one.
- The permission blocks ask before `takeover`, and the takeover playbook's record step runs the command.

### Removed

- `claim --parent`, with `--takeover` on the parent and `--takeover-record`: `takeover` is the only way a parent's epoch moves after it is created. `claim --issue <n> --lane` stays for lane controllers.

## 3.186.0

### Added

- Claude Code setup has a row for the Claude desktop app's "archive sessions when their PR closes" setting, On by default. In the app, the agent reads the setting with the app's settings tool and passes it to setup; a yes returns that one change for the agent to make in the app. The app asks you in its own approval card; in auto or bypass permissions mode it may not, so there your agent asks you about that one change first. Setup never changes the setting itself. An off you chose in setup is remembered; an off you set only in the app looks the same as one never chosen, so the question says that `3.6=off` keeps it off. Outside the app the row shows Not readable here and changes nothing.

### Fixed

- A governance answer, or `toolkit env show`, in a Terminal panel tab Claude opened in the desktop app is refused like any shell an agent started: the app marks such a tab, and Toolkit now reads that mark. A tab you open yourself works as before; the shell behind a `!` line in the message box is refused too. The bridge doc no longer says the panel carries no mark.
- A Claude Code setting under an entry that is not an object counts as not read, no longer as having a value.
- Where the Claude Code settings file cannot be read and no agent profile can be used, setup says it still sets its own profile to root-only.
- Turning governance off where it is already off says only that.

## 3.185.0 (no open pull request left without an owner)

### Added

- **Unowned open pull requests are findings:** in a governed repository the programme sweep raises `PR_UNOWNED` for an open pull request no task in progress owns once it has been open 24 hours, and `PR_RED_UNOWNED` for a red one on the first sweep that sees it. Bot pull requests (the shard refresh, the source-watch notice, dependency updates) and the evidence store's are included; the store's go by age alone. A task owns a pull request it tracks, or one that names it with `Refs` or `Closes`, while that task is in progress; a bare mention or a queued task does not count. Neither finding can be disposed of, and an acknowledgement lasts at most 24 hours, so it comes back daily until the pull request is landed, handed to a task or closed. Both join the stale-work net, so Claude Code's turn-end check stops the controller once for one left 4 hours. The sweep only reports: it never reruns, closes, merges or comments on a pull request.
- **Open PRs in `attention`:** every open pull request of the repository and the evidence store with its owner, its next step or when it is flagged, and the failing jobs of a red one no task owns. It is read live and never stored; a list that cannot be read says so instead of showing a short one.

### Changed

- **Controller rule:** each flagged pull request is routed the same day (landed, handed to a task, asked of the owner, or closed on their OK), and a red one has every job rerun, never only the failed ones.
- **Governance bank, parallel CI shards:** where shards are on, the row says the split is refreshed once a day, and `explain 1.1` says how: one pull request, nothing changes until it is merged, and the programme flags it after 24 hours with no owner.
- **Projects nudge and check-in:** where governance is ENABLED they work out no unowned pull requests of their own; the sweep's findings are the one list. Projects with governance off keep the thread-based check. Project owners refresh their copy as usual.
- **Controller check:** the Open PRs rows of `attention` are not counted or listed as findings.

## 3.184.0 (one way to turn governance off, and setup asks nothing when every setting is set)

### Changed

- `setup toolkit` in Claude Code asks nothing when no setting is left to set: it shows the tables, keeps every row and says how to change one (such as `3.5=off`). It no longer asks a question whose yes "changes nothing". It names any setting it could not read, or that this Claude Code version does not have, and never counts it as having a value; `refresh toolkit` names them too.
- Turning governance off has one route: the card's No, `disable` in your own terminal and the bank's Turn off make the same one pull request. The terminal `disable` is the answer itself and no longer asks a second Enter; a shell a coding agent started is still refused by name, and the bank no longer reads an answer typed in one.
- Where the governance bank is the turn-on question (no card came first), its first answer may also be a plain yes (all recommended), later (no store) or no (the off pull request).
- The governance question in text form names this repository's own store (`TRANSPORT-<name>`) instead of a placeholder.
- The `migrate` question says that only rulesets and branch protection wait for the answer; the free dependency and security settings are turned on either way.

### Fixed

- After an answer the governance bank used, a bare "ok" is told the answer was used, instead of "was not read ... Reply again", and the next reply is no longer framed as answering a bank still open.
- `store=` naming the task repository itself is refused for that reason before anything is made, the shard list included; before, a parent issue was made first and the refusal named the wrong cause.
- Turning governance back on from off gives the governance App line, as a first turn-on does.
- `toolkit governance status` no longer prints "Without hooks ..." while Claude Code or Codex runs Toolkit's hooks; the synced Projects line no longer counts.
- The unread governance bank names a cause that a retry cannot fix (such as a redirected remote), and a read-only `explain` on an unread binding no longer says an answer was not used.
- A turn-off pull request that could not be published says the no stays pending only where it can still be published as it is, and an unexpected error keeps its name.

## 3.183.0 (controller settings and owner-line lint)

### Added

- Controller settings: `toolkit-controller-settings.cjs` keeps the stack profile, the number of live lanes and where gates run (by default, per gate, device and folder) in one file the controller saves to the evidence store at `state/<owner>/<repo>/controller-settings.json`. Only a controller changes it, on the owner's words, which are kept as said with each change and with the setting; a gate session (by its launcher mark or its brief) and a launcher-bound helper are refused, and every write goes through a temporary file over unchanged bytes and is read back.
- The project lines (lanes, stack profile, where gates run) and the `GATE ROUTE:` memory line are rendered from the settings, and the lanes line names the owner and date only where the owner gave the number; `toolkit-projects-instructions.cjs --render --settings <file>` prints the lines after the block.
- Owner-line lint: `toolkit-owner-lines.cjs check` reads the owner's own lines in any controller's instructions or memory and offers one-tap fixes for a whole line that repeats or contradicts the settings, overrides the block's post format, or is a block line or another owner line again. A line it does not understand whole, or that does not stand on its own, gets no fix; a near copy is only a hint; a second line with another value is shown as a conflict. `apply` writes only the fixes the owner tapped, exactly as they were shown, changes no other byte, and refuses when the file, the settings or their repository changed.
- `toolkit-controller-check.cjs --owner-lines <file> [--settings <file>]` runs the lint on any host.

### Changed

- The `GATE ROUTE:` line also names the live lanes: `GATE ROUTE: profile <profile> lanes <n> placement <...> [folder <path>]`.

## 3.182.0 (questions asked the app's own way)

### Changed

- **The merge card says what it does:** its Merge option now reads "Merges pull request N of owner/name into its base branch, at commit <full SHA>. Nothing else is approved." Toolkit builds the line from the merge it refused and reads no pull request title for it, so no one else's text reaches the card. Any other wording, pull request or repository records nothing.
- **Merge train `land`, route owner:** the agent gives the effects and runs the merge, and the merge guard's card is the one ask. The agent asks first only where no guard is known to run, or where task auto-merge is on and the guard may let the merge through unasked.
- **Task auto-merge needs no card:** with the switch On, a pull request the auto-merge check accepts, with its other gate conditions met, lands with no card or question at any tier, scripted carries included; the controller posts one short notice after (what landed, its effect, how to undo it) and runs the check before telling the owner a card will open. A refused one keeps the card, and a merge train with a RISKY member keeps it too. The shard refresh body, the fast-tests playbook and the train's `land` say the same. What the merge guard allows or refuses is unchanged.

### Removed

- **The question-card check in Claude Code:** a question card after text in the same turn, or with a question over 120 characters, is no longer refused. Agents ask with the app's own question method. The merge card, the governance question and the redirect of an agent's own merge question are unchanged.
- **How-to-ask rules:** the controller principles, the takeover and the standing permission asks no longer say where the context or the card goes; the global rules' one line stays (the harness's own question method, clear on its own).
- **The typed-command note:** the Claude Code and Codex prompt hooks no longer add a line for a typed Toolkit command. Every command still works: the Toolkit setup skill, whose description now also names `refresh governance`, reads the message and runs `toolkit-commands.cjs`.

## 3.181.2

### Fixed

- **The turn-end owed check now runs in every Claude Code entry point, for the first time.** It stayed silent in the desktop app, the CLI, IDE extensions and headless runs alike, because it read a variable every Claude Code hook process carries as the mark of a side session. No variable the host sets decides whether a turn is stopped now. Gate sessions are still recognised by their brief and launched sessions by Toolkit's launcher marks.
- The owed check stops only a chat whose own rows show it acted as the controller. Rows copied from another chat (a Fork, a `/btw` or forked side session, a branch) no longer count, and neither does a command that only mentions `programme.cjs` and `--controller`. A controller's chat still counts after a restart, a compaction or a rewind. A gate launched with its brief in the start's background is now seen, a proposed start nobody began is not a launch, and a `Gate:` line counts as a gate only with its `Route:` line, as the gate route check reads it.
- The owed check reads Toolkit's launcher marks from the shared list in `toolkit-governed-repo.cjs`, so a session started with a pinned task profile now also counts as launched there. The copies the Claude agent hook, the Codex helper hook and the governance gate keep for a module failure are now checked against that list.
- The hook test pack runs every Claude Code row with `CLAUDE_CODE_CHILD_SESSION=1`, as Claude Code hook processes have it.

## 3.181.1

### Changed

- `toolkit governance status` names the governed rules file in an enabled repository (`Governed rules: <path>`, and `governed_rules` in `--json`), so a chat that no session-start hook reached can still read them.
- The Bridge doc says helpers (subagents) get the global rules and the repository's `AGENTS.md` but not the governed rules, and why.
- The n8n safety router skill no longer calls itself a Toolkit skill surface, so the portable skills' leak list is empty.
- The git-completion playbook no longer cites a PR review playbook that only Toolkit's own repository has.

## 3.181.0 (controller handoff snapshot removed)

### Removed

- The controller handoff snapshot is gone, with no replacement: the `toolkit-store.cjs handoff` command, its planner script, the Claude Code after-tool hook that refreshed it, the controller check's `handoff` row and `--handoff` flag, its hook test pack rows and fixtures, and every doc, skill and Projects line that pointed to it. A successor controller works from the GitHub records, the evidence store and Projects memory. `handoff` is now refused as an unknown store command and as an unknown `--skip` name.
- The evidence store command deletes no file at all: a deletion in a save, a move, a merge or any commit it would push is refused, with no exception for snapshot memory files.
- Toolkit's scheduled Projects task prompts no longer start with `touch ~/.toolkit-handoff-off`, and their controller check commands no longer skip `handoff`. The daily check-in reports the stored ping and pointer prompts as outdated until they are saved again.

### Changed

- Every session start, in Claude Code and Codex, removes what the snapshot left on the computer: `handoff-sessions/`, `handoff-folders/`, `handoff-refresh.json` and `handoff-refresh.lock` in Toolkit's user-state folder, and an empty `~/.toolkit-handoff-off`. Only those exact names of the kind the snapshot wrote are removed; a link, a file with content in the home folder or any other name is left alone, and nothing is printed.

## 3.180.0

### Added

- Toolkit's own CI now checks that every hook is harness-specific: each hooks.json command has a scope row naming its harness, the hard rules it enforces and why each event is the moment that matters, no script serves two harnesses, and modules both harnesses load hold no harness tool names, environment names or output fields. The mixing that exists today is listed as known open items that may only shrink.
- The hook design playbook gains "Harness-specific by default": per-harness entries and dialects, hard rules written once in shared policy, and the event test for choosing when a hook runs.

## 3.179.0

### Changed

- **Merge trains stack by default:** while a train pull request is open, `toolkit-merge-train.cjs find` writes `onto` (the train's number, branch and head) into the manifest, even for one ready pull request, and `build` stacks onto that head with no bump of its own, printing the pull request base and the retarget line for after the earlier train lands. A build on main reads the open train pull requests first and refuses beside one, naming the train to stack onto and the exact `--onto` head; `--separate "<reason>"` builds beside it on purpose and keeps the reason in the manifest. Rebuilding a train's own branch on main is not refused. `catchup` drops `onto` with the stacked mark.
- **Find boards the named pull requests:** `toolkit-merge-train.cjs find --pr <n,n,...>` judges only those, with every readiness check, and writes the ready ones up to six, so a train holds exactly the owner-approved members; a named one that is not ready, or not open, is listed with its reason and left out. Without `--pr` it judges every open pull request and boards the oldest ready ones, as before. Only a train pull request from this repository counts as an open train; a fork's never does.
- **Pack changes stop where the section ends:** `find` copies a member's `Pack changes` lines only up to the next heading or the first `UAT:`, `Agent UAT:`, `Bump:`, `Route:`, `Tier:`, closing line or HTML comment, so a train body no longer repeats a member's UAT and Bump lines or its programme-state block.
- **Land says the merge step plainly:** a ready `land` prints `merge_step`. For route `owner`: ask the owner in a plain message (a question card that asks to merge is refused) "Merge PR N?" with the external effects, and on their yes the agent runs the exact merge command (merge commit, pinned head) so the merge guard shows its card; the owner is never told to click Merge on GitHub, except where the guard cannot record the answer, and then the agent says why. For route `auto`: post the effects notice, then run that command.
- **Land lists what is owed after the merge:** a ready `land` prints the closing-story commands for the train and each member, the sessions to archive (keeping those whose owner test is owed) and the `git worktree remove` and `git branch -d` lines for worktrees at the train or a member head; worktrees Claude Code or Codex made are left to the host.

### Added

- Claude Code refuses a gate start (`start_session`) whose brief lacks a valid `Gate:`, `Route:` or `Assignment:` line, is a fork, or does not pin the route's model and effort, and names the exact fix: the route lines from the stack registry, the profile's members, or the model and effort to pass. The brief is read by the same route reader the started session's own route check uses.
- After a gate start or proposal card that runs below its pinned effort (including one that asked for more effort than the starting session has, which the app caps without an error), Claude Code prints the next steps with the session id filled in: a READY-only first turn, then `set_session_effort` to the pin, then the go-ahead; and the `programme.cjs assign` record step for the brief's assignment.
- An offer card's brief, sent with its proposal id, has its Gate, Route and Assignment lines checked; that call may carry no model or effort.
- The hook test pack also reads after-tool (PostToolUse) context, so a row can check what a hook adds after a tool runs.

## 3.178.0 (env edit keeps your typing: placeholders, notes in the file and one tab)

### Changed

- An empty `NAME=` line in `toolkit env edit` is a placeholder: it is skipped (nothing stored, a stored value kept), the other lines are applied, and the next tab shows it again. It no longer refuses the whole save.
- The edit file says what happened to a refused save, or one that skipped an empty line: a status line at the top and a note for each line it is about, by line number and key name only.
- Asking for your keys while an edit is open opens that same tab again, applying a waiting save first, instead of replacing it with a new file.

### Fixed

- A save in an older edit tab, such as one an editor brought back, no longer wipes what was typed there. The tab is kept with its editor copies, says it was not saved and which lines differ, and is deleted at the first "done" after a command has shown it. The 30-minute close applies a waiting save first and keeps a tab whose last save was refused.

### Added

- Claude Code, outside a Toolkit gate run: the agent hook refuses a main-session subagent launch until the agent has loaded the `agent-cost-control` skill in this chat (the Toolkit helper presets need no skill read), then runs it with no prompt only when it is strictly cheaper than the agent starting it: a lower model family at any effort short of max, or the same family at a lower effort. Every other launch gets Claude Code's own permission prompt naming both routes: the same route, a costlier family or effort, any max effort, a fork, a launch that inherits the agent's model, and a route the hook cannot work out (including when the check itself fails).
- Claude Code, in a Toolkit gate run: a G0 or G1 lead may start any agent for separable work, not just the two Toolkit helpers, when it is strictly cheaper than the lead; the Toolkit helpers pass the same test after their file check. Anything else is refused with one line instead of asked, so an unattended gate never waits on an approval, and helpers still never start agents. A helper's own tool calls are no longer held to a stack helper effort.
- The hook test pack reads a third decision, `ask` (the host shows its permission prompt), so rows can expect it.

## 3.177.0 (env edit file is the only way to delete a key; Claude Code keeps agents out of the env edit folder)

### Changed

- `toolkit env edit` now applies each save exactly: a changed value is replaced, a new line is added and a deleted line removes its key on that save, with no question at "done". The file's `# Status:` line says which keys were removed, and "done" names any app entry that used one. A save that would remove every key is still refused; it now says to delete the last keys by hand in Windows Credential Manager.

### Removed

- `toolkit env remove NAME`. The edit file is the only way Toolkit deletes a key; no other command, and nothing else in Toolkit (setup, refresh, `remove toolkit`), deletes one. An edit opened by an earlier version that only marked deleted lines is applied from the file at "done".

### Fixed

- Tests can no longer reach the real key store: in a test run the store refuses the real `ai-agent-toolkit/env/` prefix before Windows PowerShell starts.
- **Merge card after a PC restart:** the owner's Claude Code chat, reopened by the app, keeps its merge card however many other sessions started on this computer meanwhile. Toolkit now keeps each session's start record for 30 days after the chat last started or was reopened (up to 4,096 records) instead of only the newest 256, and a compaction or clear no longer overwrites a record it briefly cannot read.
- **Exact reason when it cannot:** if any start of the chat found its start record missing or unreadable, the merge refusal and the typed-line note say so once the app reopens it, and name where to approve (a new chat on this computer, a direct Projects message, or the Merge button on GitHub). Before that, the standing task auto-merge note already warns.

### Added

- In Claude Code, a Toolkit hook refuses an agent's file reads, writes, searches and listings, and shell commands, that name the env edit folder, an edit file or the env folder as a whole, because the edit file holds your real key values. Reading the names-only manifest and running `toolkit env` commands still work.

## 3.176.0

### Added

- The controller enforcement map now also covers the gate rules, and each row carries the hash of its rule line: an edited controller or gate rule fails the map check until its row is reviewed and the hash updated.
- An instruction-only row now says its basis: judgement (no code can decide it), host-gap (the host lacks the event, with a line saying how to test for it now) or planned (with the slice that builds it). `--list host-gap` prints the host-gap rows for a hooks or setup review.

### Fixed

- Seven out-of-date reasons in the map: three rules a hook or script already enforces are now mapped to it, and four reasons now name the slice or host gap that applies.
- `toolkit governance check` no longer asks for a governed rules block back. Before governance is decided, a `TOOLKIT-GOVERNED-RULES` block (current, older or edited) or an older `GLOBAL-AGENTS.MD-TEMPLATE` block in `AGENTS.md` is now reported as a leftover copy that is not followed, with the cleanup offered once governance is on, instead of "refresh it to the TOOLKIT-GOVERNED-RULES block through a pull request" or "a refresh asks first". Broken markers are still reported.
- The disabled-governance rules line says any governed block in `AGENTS.md` is an old copy and is not followed.
- Playbooks and skills no longer point at Toolkit copies that plug and play removed from repositories. The safety-gates and git-completion playbooks name the evidence-store line of the Toolkit-governed rules instead of a managed `AGENTS.md`; the model-safety-flags playbook says to add an `Authorised context` section to the repository's own `AGENTS.md`; the controller bootstrap names the gate rules' fresh-context triggers; the secure CI/CD prompt points to the repository's own test-sharding guide; and the playbooks README says the plugin installs it, with no copy-by-hand step. A test keeps any skill from naming those old copies as live sources.
- Docs describe plug and play: a governed repository holds only its programme file, CI checks and dependency-update files, while the rules and playbooks come from the installed Toolkit; no doc says a governed rules block may still belong in `AGENTS.md`; the agent routing table lists `toolkit-playbooks`; the safety matrix names the cleanup route for leftover copies; and the source-of-truth contract says Toolkit's own skills ship in the plugin and are not for copying.
- Antigravity's docs say it gets only the portable skills copied into its skills folder for now: no plugin, hooks, Toolkit-only skills or governed rules.
- The real Codex host check in the bridge doc matches today's session start: no question about repository rules, and one leftover note for an old rules block.
- `release-readiness-audit` no longer asks for scope again when the request already gives a full read-only scope (the target, that nothing is changed, and what to report); it starts the audit.
- When the session-start governance check crashes inside a repository, Claude Code and Codex now get one line saying so, with the error's kind (never its message), the path of the Toolkit-governed rules file to read if the repository is governed, and `setup toolkit` to repair the plugin. Before, the session started with no rules and no notice. Outside a repository it still says nothing, and session start never blocks.
- The skill-routing source says governance comes from the installed Toolkit, never from a block in `AGENTS.md`.

### Changed

- The portable skills no longer name Toolkit terms or a coding app in their main instructions, so they read the same in any agent. App-specific and Toolkit-specific details moved to a reference file in each skill (`agent-cost-control`, `n8n-environment-setup`, `secure-ci-cd`, `windows-local-dev-services`), and the rest were reworded (`external-operation-preflight`, `frontend-art-direction`, `host-observability`, `managed-app-foundation-review`, `n8n-workflow-transport`, `release-readiness-audit`, `skill-product-review`). The Hostinger maintainer skill keeps its Codex name, now recorded as an app it depends on.
- `agent-cost-control` calls the planning, build and review sessions by those names and a merge train a batch merge; they stay outside the model ladder as before.

## 3.175.0 (A turn-end owed check for the controller in Claude Code)

### Added

- **Owed check at turn end (Claude Code).** A second turn-end hook, `toolkit-owed-check-hook.cjs`, stops the controller's turn once with the exact steps when the turn leaves owed work: programme findings new for 4 hours or more, or acknowledged past their due time; open `CLOSE_DUE` findings; side sessions the desktop app shows finished but not archived (every pull request merged or closed, not running, nothing waiting on the owner); gate launches from the last 24 hours with no `gate-session` record; and archived gate sessions with no close record. It reads only local files (no git, gh or network call) and stops a turn again only when an entry is added. It stays silent in gate, helper and side sessions, in sessions that did not act as the controller, outside governed repositories and when the host says the stop already follows a hook block. A missing cache, an unreadable transcript or desktop session files in an unknown format become one note, shown once, never a block. Codex keeps the single turn-end hook.
- **Net findings in the attention cache.** `programme.cjs attention` and `refresh` write the open net findings (ID, code, task, kind, state and times; no free text) into this computer's attention cache, which the owed check reads. The owed check starts `programme.cjs refresh` in the background when the cache is missing or over an hour old (at most once per 15 minutes per repository, never in a cloud session).
- **Hook pack.** Rows can use the `Stop` event, and fixtures can plant attention-cache findings (`attention_net`) and desktop session files (`desktop_sessions`).
- In Claude Code, a question card is refused when the agent already wrote text earlier in the same turn, since the desktop app shows only the open card and hides that text, and when a card's question is longer than 120 characters. The refusal tells the agent to ask in its closing message instead, or to put the context into the card's option descriptions. Toolkit's own governance and merge cards are not affected, and a card is shown with a note when the session's transcript cannot be read.
- `agent-cost-control` has a "Before you start a subagent" section, read once per chat before any subagent, helper agent or spawned thread: start one only for separable work that saves time or context, set the cheapest tier and effort on the launch, brief it with the data it needs, and get approval first for anything not cheaper than yourself (the same route, a higher tier or effort, any maximum effort, or a launch that inherits your route). A default helper ladder: the small tier for lookups and inventories, the mid tier for bounded code, tests and long summaries, never the top tier as a helper. A subagent that starts another applies the same test against its own route.

### Removed

- **Session start shows the governance status only.** The session-start hook no longer prints the attention line, the stale-check line or the cloud "attention and stale check wait" line, and starts no background refresh or stale check; due programme work reaches the controller at turn end. Checkpoint and stale-copy lines stay.
- **The daily stale check is gone.** `toolkit-controller-check.cjs` has no `stale` check, its date stamp (`~/.ai-agent-toolkit/user-state/stale-check/`) is no longer written or read, and the session-start command line for it is gone; the programme sweep raises the same rows as stale-work net findings. `--skip stale` is still accepted and does nothing, for Claude Projects task prompts stored before this change. An existing `stale-check` folder is left on disk unread and can be deleted by hand.
- **The attention cache holds only the net findings.** Its line, counts, digest, work-queue summary and shown-digest fields are gone (schema v2); a cache an earlier Toolkit wrote is not read and is rewritten by the next refresh.

### Changed

- Setup's check of the installed Claude Code hooks now expects exactly two turn-end hooks, the programme checkpoint then the owed check.
- The controller principle **Stale check** is now **Stale-work net**: the sweep raises the rows and the turn-end owed check brings them to the controller. The Claude Projects hourly nudge and daily check-in no longer pass `stale` to the controller check.
- A cloud session that cannot reach the programme store now says the next refresh on the owner's computer reads it.

### Fixed

- Commands typed through the Claude desktop app's Terminal panel now get the same checks as the Bash tool: a merge without the owner's approval, a chat launched to merge, a push to the default branch and a write to Toolkit's user-state folder are refused there too. Terminal panel and Monitor commands also get the AI attribution, force-push and credential checks. A test fails CI when a tool that runs a command line misses any of these checks.

## 3.174.0 (lane waits removed; one ordered work queue on the programme graph; one-task catalogue patches)

### Removed

- Lane waits: a blocker starting `Queued in NOW:` is no longer special. `assign`, `reopen` and a consume `REOPEN` keep every blocker, results no longer carry `dropped_lane_waits`, child writes no longer stamp `private.lane_wait`, and the `QUEUED_BUT_MOVING` work-queue finding and the PR head commit time it read are gone. A task waiting only for a free lane stays planned in the queue with no blocker.
- A parent that still stores a `QUEUED_BUT_MOVING` finding reads, never counts it as open, and drops it on its next write; a stored `private.lane_wait` stamp still reads, and the controller's one clean-up order removes it with the old blockers.
- The `LATER` band, the `BATCH_NEXT` work-queue finding and its timers. A parent that still stores a `BATCH_NEXT` finding reads, never counts it as open, and drops it on its next write; old `LATER` and `OPTIONAL` archive parts stay registered and are redrawn empty.

### Changed

- The programme graph has one queue: tasks in flight keep their bands on top (`NOW · IN PROGRESS`, `NOW · AGENT UAT`, `NOW · CLOSE CHECK`), and every other open task is `QUEUED`, sorted on every pass in work order: priority, then quick wins, then all other work, then tasks marked last (`last` or optional). A blocked task keeps its place in the queue with its blocker in Waiting on.
- CURRENT lists only tasks in flight; queued tasks, blocked or not, are in the graph's queue and still count in `Holds`.
- Native sub-issues follow the same order, and graph archive parts use the `QUEUED` group.
- A parent patch changes the catalogue with exactly one of `outcomes`, `outcome` or `move`; an unknown task (`OUTCOME_UNKNOWN`), an unknown field or a move after itself is refused and writes nothing. The reconciler skill says to write holder orders as compact JSON.
- **Shorter "Nothing to answer here" list:** what the merged programme file sets is one line (for example "Set in .github/toolkit-programme.json: evidence store owner/TRANSPORT-name, the parent issue, required check validate, merge trains on"), with how to change it said once. The other rows are one short line each: parallel CI shards already in your CI name the workflow, up-to-date permissions say only "Up to date", and a set-up governance App says to type "explain 1.1", which now holds the steps to stop using it.
- **Setup's AGENTS.md question says it covers every repository:** the Claude Code setting row now reads "Read AGENTS.md (in all local repos) too?", so it no longer looks like a choice for one repository. What it does is unchanged.

### Added

- Optional work-order fields on the parent's task list: `priority` (`P0` or `P1`), `size` (`S`, `M` or `L`, the controller's judgement after evaluating a task) and `after` (tasks this one waits for). A task waiting on a queued task moves to just after it; a loop raises the report-only `DEPENDENCY_CYCLE` and keeps its place.
- `programme.cjs show --queue` prints, read-only, each queued task's place, step and why.
- `update-parent` takes a one-task catalogue patch: `{"outcome": {"issue": n, ...}}` sets `name`, `description`, `order`, `last`, `priority`, `size` or `after` on that task (`null` removes an optional field), and `{"move": {"issue": n, "after": m}}` slots task n right after m in the hand order, renumbering only the tasks after the slot. Every other task stays byte-identical, so a holder order no longer resends the whole catalogue.

### Fixed

- **Governance bank shows the real merged values:** every row of `toolkit governance` that shows what the merged programme file sets now comes from one read of this computer's copy of it. Before, another session's failed read of GitHub could mark that copy stale between two reads, and the bank then showed "Merge trains: Off. Bound in the merged programme file" for a file that has them on; task auto-merge could show Off the same way. When the read the bank uses is stale, the line now says GitHub could not be read just now, why, and that these are the values this computer last read. With no programme file read at all, the bank shows no values and says so.
- **The governance question offers only yes, no or later:** the question in a repository with no decision yet, the status line and the how-to guide no longer pass the enable and disable commands on to the owner. Agents still recognise those commands as answers and are told never to show them. A reply that is not an answer is no longer quoted back: the agent says at most, in plain words, that no governance answer was recorded.
- **One ask when the first message asks for the bank:** `refresh governance` (or `toolkit governance`) as a chat's first message in a repository with no decision yet no longer also shows the session question or its card; the bank is the one ask.
- **No bank from an unreadable GitHub:** where GitHub could not be read, so Toolkit cannot tell whether governance is decided, the bank reads once more and then says to type it again in a moment, instead of showing "GitHub governance: undefined" and a turn-on row. A failed read of the store and parent issue is one plain line, without Toolkit's internal note.
- **Plainer bank lines:** how to keep governance off is said once ("To keep governance off instead, reply no store: Toolkit then makes nothing and asks again next session"), and the governance App line says why the owner runs its command: the setup refuses to run under an agent, so the App's private key never passes through one.
- **Governance App setup is one line to paste:** the bank's answer, a published turn-on and the governance check now give the owner one line to paste into PowerShell, with the repository and its evidence store filled in, and say what follows: Enter when it asks, then Create and Install on GitHub. The six-step guide by hand (a pre-filled page, copying the Client ID, a key file, saving both on GitHub's website) is gone for a new App; repairing a part setup keeps its steps.

## 3.173.0 (A close-due finding for each finished gate session; One stale-work net in the programme sweep; The worktree residue report finishes on large checkouts and checks one worktree; Projects skill card only on real text changes)

### Added

- **Gate sessions are recorded.** `assign` and `reopen` open an entry for each new gate assignment in the task's private state, and the controller records the gate's host session right after the launch with `programme.cjs gate-session --issue <n> --assignment <id> --host <host> [--host-session <id>]`, then its close with `gate-session --closed`. Each host's value and where its session ID comes from are in the host contract (section 10). The command refuses the parent's holder, its earlier holders and the calling session's own desktop ID. Holder orders can carry `gate-session`.
- **`CLOSE_DUE`.** The sweep raises one finding per finished gate assignment whose session is still open: no longer the live assignment and, for a G1, every PR it returned merged or closed with no UAT owed there (or the agent's UAT handed on). It is part of the stale-work net, is never disposed and is acknowledged for at most 72 hours. It resolves once the close is recorded. `programme.cjs attention` shows the host and session beside it; the session ID stays in private state and never reaches a page, a finding detail or the session-start cache.
- **The stale-work net.** The programme sweep now raises the stale check's rows as attention findings, with the usual life (new, acknowledged with a due time, overdue): `OWNER_OK_CLOSE` for a task whose PR merged, whose agent UAT passed and with no gate open and every DONE WHEN row ticked, so only the owner's OK to close is left; `CHILD_NO_NEAREST` for a task opened in the last 7 days with no `Nearest child:` line; `POLISH_CAP` for a polish task at 8 rows or more, or while two are open; and `ROWS_UNTICKED` for a task with a merged PR while none of its DONE WHEN or ROWS checkboxes is ticked. A merged task's `READY_TO_CLOSE` and `TASK_MERGED_OPEN` details say how many DONE WHEN rows are still unchecked.
- **Net findings cannot hang.** Each finding code says whether it is part of the net, its longest acknowledgement and whether it may be disposed. `OWNER_OK_CLOSE` and `POLISH_CAP` are never disposed (`FINDING_NO_DISPOSE` names the routes that clear them), and an acknowledgement past a code's cap is refused with that cap named.
- **The 4-hour callout.** `programme.cjs attention` lists the net findings nobody answered for 4 hours (new for 4 hours, or acknowledged past their due time) first, under `Unanswered over 4 h (<n>)`; `--json` adds `callout`.
- **One worktree at a time.** `workspace-residue-report.cjs --worktree <path>` checks only that worktree and, when it is ready to remove, prints the safe lines to run (`git worktree remove <path>`, then `git branch -d <branch>` when its branch is merged, is not a default branch and no other worktree holds it); otherwise it says why it is not ready. `--json` adds `remove_commands`. It never offers `--force` or `-D`, and host-made worktrees are still left to the host.
- **Age.** Each worktree reports `age_hours`, and `--min-age-hours <n>` keeps a worktree made more recently than that out of the ready list.
- `toolkit-projects-guidebook.cjs --card` prints one line on the owner's saved claude.ai copy of the Projects skill: `SKILL CARD OUTDATED: saved <old>, main <new>, text <fingerprint>`, `SKILL CARD CURRENT` or `SKILL CARD NOT SEEN`. It compares the text, leaving out the Version line, line endings and trailing whitespace, so a release that only restamps the Version line offers no card, and a declined card is remembered by its text fingerprint.
- `toolkit-projects-guidebook.cjs --refresh <folder>`, the hourly nudge's every-run guidebook refresh: it refuses a clone that is not origin's main tip (`SKILL COPY FAILED STALE_CHECKOUT`), then prints `GUIDEBOOK CURRENT` or `GUIDEBOOK REFRESHED <old> -> <new>`.

### Changed

- The controller principle **Close what you spawn** asks for each gate's session to be recorded at launch and its close when closed, and the enforcement map now names the sweep as its check for gate assignments.
- Update Toolkit on every computer that runs the sweep: an older Toolkit holds on a parent document carrying `CLOSE_DUE` (`attention[n].code is not a known finding code`) until it is updated.
- `BODY_OVER_BUDGET` is raised only when a page is 5 per cent or more over its budget (500 characters for the parent, 200 for a task, 150 for a pull request), so a page a few characters over raises nothing.
- `CLOSED_WITHOUT_ACCEPTANCE` is no longer raised for a task closed as completed that has its closing story after the close.
- Update Toolkit on every computer that runs the sweep: an older Toolkit holds on a parent document carrying the new finding codes (`attention[n].code is not a known finding code`) until it is updated.
- The report has a time budget (`--budget-ms`, default 60 seconds): worktrees it did not reach are listed as not checked, the report says it stopped, and `--json` carries `complete`. In text mode each worktree line is printed as soon as it is checked, so a checkout with many worktrees shows progress at once.
- Setup and the Claude Code session start offer the Projects skill update card only when the saved text really differs; a Version-only difference says the copy matches Toolkit's text. Where the session has no `propose_skills` tool, the line says so plainly and nothing is asked.
- The hourly nudge deletes any old Toolkit clone before cloning, runs the guidebook refresh and the skill card check every run, and deletes the clone at the end. The daily check-in uses the scripted card line instead of comparing Version lines by hand.
- The guidebook refresh no longer reports `BLOCK CHANGED`, and the project-instructions check no longer reports the block outdated, when only the block's marker version or digest moved, so an identical block is not re-applied every release.
- The Projects coordinator no longer watches Toolkit features to suggest improvements or settings to the owner; it still never changes Toolkit features or their settings itself.

## 3.172.0

### Changed

- **Work starts on the owner's computer:** every controller, cloud or local, now starts its sessions, lanes, gate runs and threads on the owner's computer. A cloud start needs the owner to start it or agree to it in chat. When the computer is busy or away, the work waits and the controller says so in one line; nothing falls back to the cloud. Scheduled tasks that already run in the cloud are unchanged.
- **Projects runs local first:** the Projects skill's "Cloud first" rule is now "Local first", new projects get `remote_control` as their gate placement, and the managed project instructions say the same. Steps only a cloud thread can do (the guidebook copy into the project library, its after-merge fast refresh) ask the user first; the hourly nudge still refreshes the copy on its own.
- **Device evidence:** a local Remote Control thread archives its evidence to the transport store itself, and uses the shared folder only when it cannot reach the store.
- The leftover scan and the session-start check name an older `N8N-AGENT-RULES-ADAPTER` block in `AGENTS.md` as a leftover in every governance state; where governance is on, governance cleanup removes it with the other Toolkit copies.

### Removed

- The n8n block Toolkit could add to a repository's `AGENTS.md` is retired, with its installer and its Claude and Gemini snippet copies: the global rules that setup installs carry the n8n Safety Router section in every session, so a repository needs no copy.

### Fixed

- A programme refresh on a computer leaves the sweep lease to a cloud Programme Sweep that is queued or running its refresh job, and says "The cloud sweep picks this up". Back-to-back refreshes after the controller's own writes, each capped at 300 requests, used to re-take the lease within seconds, so the cloud's full-budget pass never ran and new pull requests were missing from task graphs. When GitHub cannot say whether a cloud sweep runs, the refresh runs as usual and says so in one line.
- The programme sweep after a merge refreshes the board again. A pass whose lease release met a race on the evidence store branch used to drop the release without a word, so the lease stayed live for up to twenty minutes and every sweep started for the next merge logged "queued" and ended green with nothing refreshed. The release now reads again and tries up to three times, with a short pause before each new try; one that never lands puts a "lease not released" warning in the run log, and the next sweep reports that pass as stopped. A failed pass still names its own stop code when that warning comes first.
- A cloud sweep that meets another sweep's lease waits for it, checking every minute for up to 30 minutes, then runs its pass with the time left. A run that never gets the lease fails instead of ending green, and starts one more run at once.
- `toolkit governance status` reads the merged binding once more with a longer budget when the first read ran out of time, so one slow fetch of a large default branch no longer holds every programme command.

## 3.171.0

### Added

- **Remove Toolkit:** `remove toolkit` now also removes Codex setup's journal once its last step finished (an unfinished one stays as recovery evidence) and the update reports the bridge writes to the temp folder, once no Toolkit plugin is installed.

### Changed

- **Remove Toolkit:** the Claude Code settings setup turned on are listed as Claude Code's own settings, left exactly as they are, and the recovery records folder is kept as evidence instead of being called someone else's file. Removal never deletes a key from the credential store and has no step for other plugins.
- **n8n skills:** setup only copies the official n8n skills; it no longer turns the n8n Skills plugin off in Claude Code or tells you to turn it off in Codex.
- **Governance check:** no message or document tells you to type `toolkit governance check` any more. Owner-facing steps say to ask your agent to check governance; agent and workflow text names the script, `toolkit-governance.cjs check`.
- **Repository files:** `repository-agent-rules` expects the one-line `@AGENTS.md` CLAUDE.md only where Claude Code would otherwise miss AGENTS.md: the repository has its own CLAUDE.md and the "Read AGENTS.md as well as CLAUDE.md" setting is off.

### Fixed

- The programme sweep now resolves a merged or closed pull request's over-budget page finding on its next complete pass. Such a pull request keeps the body it was approved with, so its finding no longer needs a dispose by hand. Open pull requests and task pages still count.
- The background stale check now runs only when the binding merged on origin's default branch has governance on, the same binding the session-start hook reads before it starts the check. Before, a worktree made before governance was turned on skipped the check with no stamp, and the hook started it again every 15 minutes.
- A cloud session that has an attention cache but no stale-check stamp for today now says the stale check waits for the owner's computer. Before, it said nothing about it.
- The controller handoff snapshot now refuses a source file holding a NUL byte, as the store's save does, and the handoff hook starts no refresh for it. Before, every refresh wrote the file, stopped at the save and undid the write, so `--check` stayed STALE.
- The handoff snapshot README now gives a successor a reading order: `MEMORY.md` first when the snapshot holds one, then the saved instructions, then the named working files.

### Tests

- New handoff tests cover the dot-name skip, the 5 MB cap, the undo removing a created file, `--check` with a named memory folder and Windows network-share paths.
- A new hook pack row checks that a scheduled task's `touch ~/.toolkit-handoff-off` passes every guard on both hosts.
- A new hook pack row checks that a memory file saved with a NUL byte starts no handoff refresh.

## 3.170.0 (merge approvals in a reopened chat)

### Added

- **Reopened chats approve merges:** in Claude Code on this computer, a chat the user started and the app later reopened on the same session takes a typed `merge N` and a tap on the merge card again, as a fresh chat does. Launched, forked and shell-resumed chats, a resume that carried the host-session variable, Codex or unknown-app reconnects and resumed cloud sessions still record nothing. The host now comes from the hook entry point, never from a field in the event.
- **No planted merge lines:** a session brief, a message to another session, a move to the cloud, a scheduled wakeup, a cron prompt, a remote routine or a scheduled task whose text holds a line Toolkit would read as the user's merge approval is refused, so an agent cannot approve a merge by writing the user's line into another chat. A side chat the user opens and types into still counts as theirs.

### Changed

- **Honest refusals:** when a chat cannot record a typed merge approval, the hook says so on the message that held it, with the reason and where to approve instead (a new chat, a direct Projects message or the Merge button on GitHub), and the merge refusal in that chat no longer asks the user to type the line again there.

## 3.169.0

### Changed

- **Handoff snapshot mirrors the memory folder, deletes included:** a memory file deleted on this computer now leaves the controller handoff snapshot (`toolkit-store.cjs handoff`): its row becomes a removed row with the time it was removed, and its copy leaves the store's current files (Git history keeps it; the snapshot README says how to get it back). A file is removed only when this computer's last saved run (its folder record, kept in the Toolkit user-state folder) or the session's baseline held exactly the snapshot's content, so a stale, partial or other computer's copy never deletes a newer save. A removed file comes back only from different content saved more than 5 minutes after the removal, so a session still holding the old copy no longer brings it back. A clock behind the snapshot removes nothing (`clock=behind`).
- **A computer changes only memory it has seen:** a run updates a stored memory file only when this computer's last saved run or this session held exactly the stored content. Otherwise the stored copy stays and the run and `--check` name it as `diverged=<files>`, so a second computer that has not synced can add new memory files but never replace or remove one. A manual `--reseed` run takes this copy for the diverged files; the after-tool hook never does.
- **Two computers saving at once:** when a handoff save meets a store another computer just saved to, the merge keeps the store's snapshot folder whole (never one computer's manifest beside the other's files) and the run plans once more from it, so neither computer's save is lost or deleted and the store checkout keeps working. A snapshot copy that no row lists is removed only by a computer that held it, or by `--replace-memory`.
- **Store deletions:** the store command still refuses every deletion, except the handoff snapshot's own removals of memory files its manifest lists as removed in the same commit.
- **Manifest version 2:** the snapshot manifest is `toolkit.handoff-snapshot.v2` (adds the removed rows). This copy reads version 1 and writes version 2 on the next change; an older Toolkit copy reads version 2 as no snapshot.

### Added

- **`handoff --confirm-removals`:** a run that would remove more than max(10, a fifth of the memory rows) holds them and says `held_removals=<n>`; a manual run with this flag applies them.
- **`handoff --memory <folder> --replace-memory`:** a manual run that makes the named folder the whole memory set: every memory row it lacks is removed and its copy of every other memory file wins.
- **`handoff --check` fields:** `removed=`, `held_removals=`, `clock=behind`, `removed_here=` (removed files this copy holds with different content) and `diverged=` (memory files this computer never held at the stored content) and `unlisted=` (snapshot copies no row lists that this computer never held). A run whose save lost a race says `took_store=<folder>`.

## 3.168.0 (Governance asks two questions; Gate endings that can always be recorded)

### Changed

- The governance question bank now asks at most two questions: GitHub governance (on or off) and task auto-merge. Everything else is a Toolkit default shown as a status line under the table, which any answer applies: parallel CI shards when the last green CI run took 10 minutes or more (none for faster or unknown CI, and none where CI already runs its tests in parallel), the governance App and Toolkit permissions commands when they are needed, and the instruction copies cleanup while governance stays on. Merge trains are no longer asked; turning governance on writes them off, and a governed repository keeps its stored value.
- Where governance is not decided yet, the answer itself turns it on, so the governance row is a status line and only task auto-merge is asked. Reply `no store` to keep governance off: nothing is written and Toolkit asks again next session.
- Add `shards=yes`, `shards=not-now` or `shards=never` to a reply to change the shards default, and `store=<owner/name>` to use another private repository of yours as the evidence store.
- Turning governance on uses this repository's own private `TRANSPORT-<repository name>` store, found or created, and never another repository's store unless you name it. The session-start question and the turn-on result name the store.
- `toolkit governance migrate` asks one Enter for all of its GitHub changes (the no-force-push ruleset, the programme-state ruleset and default-branch protection) instead of one each, and a no writes none of them.
- An answer to a bank whose status lines changed since it was shown is refused, so an answer never applies a default you did not see.
- Question cards: a host may show only the card while it is open, not the text written above it, so a card's question and options now make sense on their own, and a question that needs explaining ends the closing message as written text instead of sitting below a hidden explanation (global rules, controller principles, takeover playbook). Standing permission asks follow suit: outside Claude Projects the whole ask, its scope lines and then the question, goes as written text at the end of the closing message (safety-gates playbook).
- A lane wait is now only a blocker starting `Queued in NOW:`. Other blockers that start with `Queued`, such as a queue label `Queued 1 - after Alpha2`, are real blocks that `assign`, `reopen` and a consume send-back keep. Older lane waits in another form are not matched: rewrite each to the new form or keep it as a real blocker.
- The reconciler's Gates rule now says a G2 recheck is a `reopen` only with no G1 round between; after a G1 round it is `assign --supersede`.

### Fixed

- A finish mark whose governance turn-on pull request was closed without merging is cleared instead of waiting for ever.
- The bank heading says "1 question across 1 section" instead of "1 questions across 1 sections".
- The Claude Code setup question says how many settings a yes would set, so it reads on its own on a question card.
- A piped setup reply with a second non-empty line is refused before anything is written.
- A no to the Claude Code setup question says when setup had already updated the Toolkit checkout before asking.
- Setup reads the AGENTS.md memory setting under either plugin name, writes the older name when it cannot tell the Claude Code version, and keeps a value you set under the other name.
- **Projects ping transition:** a task still on an old pointer now posts a line that tells the coordinator to refresh a guidebook copy from before pings first and to take that run's project additions from the stored prompt until the swap; its TASKS OUTDATED prefix comes after any COORDINATOR BEHIND prefix. Swapped pings are unchanged.
- **Projects checklist wording:** the hourly nudge clones Toolkit in step 4a, where it is first used; tool threads are read-only apart from the guidebook copy refresh and the programme sweep; a fresh-fallback task's tool steps go to a thread that has the tools; the daily check-in's setup step reads the coordinator's own model and effort; and the recurring-tasks reference no longer calls Toolkit tasks pointers.
- **Projects tier-gap check:** when a task's tool steps run in another thread, the daily check-in lists its model and effort as unverified and names that thread, instead of leaving it unverified with no reason.
- A G2 return is accepted only when the task PR carries a `Toolkit-G2: PASS` verdict for the return's head from an account that can write to the repository, read with the merge train finder's own parser and trust rule. The accept records that PASS in the task's review in the same write; a FAIL at that head allows only a send-back, which records it as not passed. Before, a G2 could be accepted with no verdict at all.
- A G2 accept closes the builder's older return in the same write (accepted when it was at the passed head, sent back otherwise), so it no longer stays open for good after the G2's supersede.

### Added

- **Global rules, open a given link yourself:** the accuracy principle now says to open and inspect a link you are given directly (for a PR: metadata, files, diff, checks, comments and review threads) and to say what you did not inspect. It joins the existing line, so the installed rules gain no line; the global block cap rises to 22,014 bytes for it.
- After the owner answers a gate question, the controller records the answer on the same return: `return --consume <id> --verdict ACCEPT|REOPEN --reason <the answer>` works once on the newest return consumed `WAITING_OWNER`, while the gate still waits at the same epoch and assignment. Before, the only way out was a reopen and a new return ID. A holder order's `return` write takes the same `reason`.
- Every consumed return is logged with its time in the task's gate trail (`private.gate_history`), so a later check can tell when a plan was accepted.

## 3.167.1

### Fixed

- **The test duration check says when a failed-only rerun cannot help.** When CI fails a test file over its time budget and that file's newest time comes from a shard of the same run that passed in an earlier attempt, the failure line now adds which attempt and shard measured it, that the shard was not run again, and that a failed-only rerun reads the same time, so rerun all jobs. A light run's time keeps the plain line, since a light run reuses an earlier run's test results and rerunning it reuses them again. A failed shard's time keeps it too, since any rerun, failed-only included, runs that shard and measures it again. Each CI shard summary now records the run that measured it for this. Exit codes and checks are unchanged.

## 3.167.0 (One approval question for Claude Code setup)

### Added

- Claude Code setup now asks one question, `Apply these defaults?`, over a table per section that shows each setting's current value, what setup applies and the other choices. A yes applies the Toolkit default only to settings that have no value yet; a setting that already has a value, including one you turned off, keeps it. A reply such as `3.5=off` changes just that setting, and a setting you do not list keeps its current value unless you also say yes. A no writes nothing.
- An off you choose for a Claude Code setting (attribution, cross-session messages, reading AGENTS.md) or for the Antigravity skills copy is recorded, so later setups and refreshes keep it off without asking.
- The AGENTS.md setting goes where the running Claude Code reads it: `cc-plugin-agents-md@builtin` on 2.1.285 and later, `agents-md@builtin` on 2.1.277 to 2.1.284, and nowhere on older versions, which setup says.
- The setup skill now keeps the rule for relaying the question bank as its own short section.
- The stale check flags a child whose page shows a merged PR while none of its DONE WHEN or ROWS checkboxes is ticked, as an `UNTICKED?` row. The row shows once for each new merged PR; on later days the child is named on the `held, not proposed` line until a row is ticked. It reads only checkbox rows under those headings (fenced code and HTML comments hold none) and only merged rows of the PR GRAPH the sweep draws.
- The session-start stale-check line counts `KEPT OPEN?` and `UNTICKED?` rows by kind.

### Fixed

- A Claude Code refresh asks the question again when a setting still has no value, and stays silent otherwise.
- Setup saves the answers refresh compares with only after they are applied, so a run that stopped to rerun the updated setup no longer leaves a later refresh silent with nothing applied.
- On Claude Code, an empty reply to the approval question stops setup with the "requires an answer" message instead of asking again forever.
- The first per-repository stale-check stamp write removes the old shared `user-state/stale-sweep.json`. A test now pins that the stamp is written to a temporary file and renamed, and a dead comment and test about the old shared stamp are gone.

### Changed

- The task status `MERGED · awaiting proof` is now `NOW · CLOSE CHECK`, so the board says the controller's close check is next (judge DONE WHEN against what merged, then close the task, plan its next slice or queue it again). It keeps its place in the NOW band and its one-hour `TASK_MERGED_OPEN` alarm, and CURRENT reads `merged, close check`. `NOW · AGENT UAT` still marks a recorded test the agent owes.
- The full bridge test suite is split by area into `toolkit-local-bridge.test.cjs`, `toolkit-local-bridge-repo-update.test.cjs` and `toolkit-local-bridge-hook-update.test.cjs`, so each file runs well inside the per-file time budget.

- A merged child kept open on purpose (`Kept open:`) is no longer skipped for ever: once no lane, holder, write or comment has touched it for six hours, the sweep raises `TASK_MERGED_OPEN` again, saying it was kept open, and the stale check shows it as a `KEPT OPEN?` row. A longer planned wait is a dispose with a reason, which holds while the child stays still.
- In a cloud session, an evidence store that answers 401, 403 or 404 now says it is not reachable from that session and that the check waits for the owner's computer, instead of advising a different store.

## 3.166.0 (handoff snapshot review fixes; polish bundle 2)

### Added

- `toolkit-store.cjs handoff --check` names `unsure=<files>`: files this copy holds differently from a snapshot row written before rows carried a time, whose order nobody knows (this copy may hold a save the snapshot missed, or be older). It says `STALE` for them instead of `CURRENT`. `handoff --reseed`, run only from the newest copy, takes this copy for those files; hook-started runs still never decide that order themselves. A row whose time came from its snapshot is marked `modified_from: "snapshot"`, so later checks still know.

### Fixed

- The handoff hook's first check in a session only notes what the session holds and never starts a refresh; the next check, at least a minute later, decides. A scheduled task whose first tool call comes before the one that turns the hook off no longer starts one refresh.
- A memory folder that is there but empty (a re-sync that cleared it, an empty mount point) counts as unreachable, so a hook-started run keeps its rows instead of dropping them all.
- A hook-started run judges a memory row by the memory folder it names now, so rows first written under an older folder path are kept when the folder cannot be reached.
- **A stopped check says why on its controller check row.** A check that stops with nothing on its output, such as a handoff `--check` that cannot read the snapshot, now shows its `Stopped:` line instead of a bare ATTENTION row.
- **The PR body pre-flight reads the programme file as the sweep does.** A repository whose `.github/toolkit-programme.json` turns governance off no longer gets the page budget, and the success line names only the checks that ran there.
- **The governance App `--save` says when it could not read back.** When the names cannot be read again after the Enter, the stop says so instead of saying the repository changed; nothing is saved either way.
- **Remove takes the update lock and moving marker too.** `update.lock` and `update.tree-moving` are removed with the rest of Toolkit's own files instead of being kept as "not a Toolkit file".
- **Owner closes wait for every open gate.** A task whose gate is submitted, interrupted or waiting on the owner is no longer offered to the owner as a close (`gate_live` counts every gate state but retired).
- **The parent state schema knows every finding code.** `AGENT_UAT_UNSTARTED` and `QUEUED_BUT_MOVING` are in its code list, and a test keeps the list in step with the code.

### Changed

- **A hand-made task's refresh refusal says what to save.** The refusal and the recurring-tasks reference say to write the task's project lines word for word in `project-additions.md`, or the line `- none` when it has none.
- **Gate rules: agent UAT start.** A landed PR's owed agent UAT starts at once, and an `OWNER_TEST_NEEDED` PR still needs its `Agent UAT: PASSED` line before merge.
- **Agent UAT lane check:** a UAT with no head is never flagged, and each of the lane check's paths has its own test.

## 3.165.0 (stale check from the session-start hook)

### Changed

- The stale check (missed closes, duplicate children, closed children holding open work, a full polish child) now runs from the governance session-start hook instead of the Claude Projects daily check-in. Where governance is on, a session start shows one `Stale check` line for the controller when there are rows to answer, starts the check in the background at most once a day per repository, and says which read failed when the check keeps failing. A day with nothing to answer shows nothing.
- The stale check's rows are for the controller: it closes children it judges done itself, and puts a close that needs the owner's OK (an `OWNER OK?` row after agent UAT passed, a duplicate or an obsolete child) in its next ask to the owner. The `CLOSE LIST` owner post and its empty-day line are gone.
- A child whose gate is still live (at work on a task waiting on the owner, or blocked) is never offered to the owner to close: programme owner waits now carry `gate_live`, and only a wait with no live gate becomes an `OWNER OK?` row.
- A cloud session never reads the programme store at session start. Inside a governed repository it shows the attention and stale-check lines from its own cache, or else says plainly that both run at the next session start on the owner's computer.
- The Projects daily check-in no longer runs the stale sweep, and no longer posts a "nothing changed" line to the owner: a quiet run posts nothing, and the hourly nudge still catches a missed run.
- The stale check's `--stale-stamp` option is gone: each repository now keeps its own stamp. A Projects daily check-in armed before this change stops with "unknown argument" until it is armed again.

## 3.164.1 (polish bundle)

### Fixed

- **Remove toolkit takes the update records too.** `remote-check.json`, `update.readers/`, `agent-rules-notices.json` and `hook-skips.json` are now removed with the rest of Toolkit's own files instead of being kept as "not a Toolkit file".
- **Setup moves the managed checkout under the update guard.** Setup's switch and fast-forward hold the same moving marker as the bridge, so a session-start hook never loads half-moved files; a reader still reading after 15 seconds stops setup with nothing moved.
- **A held-off update is one plain line.** An update another session start held off for the whole wait no longer reads as a failure or opens an update report; it runs at the next session start.
- **A paste marker split across two reads is found.** The owner's Enter prompt keeps the last few characters read, so a split end marker no longer holds the prompt until Ctrl+C, and a split start marker no longer lets an Enter inside a paste confirm.
- **Setup reports terminal answers truly.** "Question answers prompted interactively" now says yes when the owner answered at the terminal, also after the RAM Enter prompt.
- **The governance App `--save` checks again after the Enter.** A variable or secret that appeared on the repository while the prompt was open stops the save with nothing written.
- **Projects run check is fast and reads ISO times.** The check stops at the first fire after a stamp (60 old runs went from about 36 seconds to under 0.1), and ISO run times match their receipts instead of reading as orphan and pending.
- **Agent UAT records name the owed head.** A write that records the agent's UAT at another head than the owed UAT is refused, naming both heads.

### Changed

- **Server monitor alerts start with "Server monitor".** Alert and test titles read `Server monitor <label>: ...` instead of `host-observability <label>: ...`, and email subjects take an optional prefix only when one is set. The set-up steps say to copy the skill folder whole, and the Healthchecks.io line says its Telegram alarms come from its own bot.
- **Plainer rules.** The global question rule ends "Failing that, ask in one fully bold sentence."; the root-cause principle reads "make it at the shared source every copy, prompt and later run inherits"; the Secure CI/CD reference keeps the merge-guard condition; the delivery doc describes the stale sweep's `JUDGE?`, `FOLD?` and `MOVE?` rows.
- **The PR body pre-flight checks size and the bump level.** In a governed repository a body at or over the 3,000-character pull request page budget is a problem to fix, and in the Toolkit repository `Bump: patch` beside a changelog fragment with an Added section prints a note.
- **A refused Projects task refresh says why,** and a hand-made Toolkit task prompt refreshes only once its project lines are saved.
- **The Claude app chat's refresh ask is softer** on a computer whose own sessions still keep Toolkit current, and the Bridge doc no longer states an unmeasured spinner display.

## 3.164.0

### Added

- Controllers now tell the owner what they need (their steps, real problems and outcomes worth knowing) and leave out the working detail of gate runs and other spawned work, with a short bold-labelled status when nothing needs them. Ask cards carry only the short question and options, with the context above. The rule lives once on the controller principles page, every controller re-reads it before an owner post, and the copies elsewhere now point to it. Spawned sessions keep writing full reports.
- Claude Projects folds its information-only notices (a binding change, missing or outdated project tasks, a nudge switch, a schedule fix, a rebuilt task) into the next status instead of a separate owner message.

## 3.163.2

### Fixed

- The controller handoff snapshot now follows memory saves made by any tool. The after-tool hook compares the snapshot's remembered sources with what the session holds after any tool call but a read-only one, so a host memory tool, a shell edit or a tool it has never seen all count, and a change inside the 10-minute window is picked up by the next call after it.
- The handoff refresh never runs in a scheduled task or cron session. No host marks such a session, so the session says so itself: every Toolkit task prompt's first tool call (and whoever runs a ping run's tool steps) runs `touch ~/.toolkit-handoff-off`, or a launcher sets `TOOLKIT_HANDOFF_HOOK=off`, and the hook then exits before it reads or writes anything. The file holds for every session of that user on that machine or container until it is removed.
- A session with no earlier handoff run, such as a fresh cloud container, finds its working repository's snapshot in a nearby store checkout and readies a fresh shallow clone first, moving a branch only as a fast-forward.
- Every handoff run, gate-end runs included, decides file by file: it adds a file the snapshot lacks, writes a differing file only when this copy of it is newer than its row (each row now records its file's modified time), and keeps a row whose file is missing here. A session holding an older memory copy no longer overwrites or drops newer memory. A row from an older snapshot with no time gets a fixed time once, and it never moves after that. Only a hook-started run drops rows, for files that session deleted, and never for a source it cannot reach. A folder whose times are not real (most files saved within one minute, as a plain copy gives) is judged once when the session starts, and then only that session's own changes are written. Ordering trusts each machine's clock. As before, a file deleted in one session comes back when a later session still holds an older copy of it.

## 3.163.1 (daily close list reaches the owner)

### Fixed

- The daily stale sweep now prints a ready-to-post `CLOSE LIST <date>` block on every run: children whose PR merged and whose only step left is the owner's, after the agent's UAT passed and with no gate still at work, are listed with a "reply ok to close" row (naming the head the agent's UAT ran at, and showing the controller's acknowledgement note) instead of hiding on the held line; a child with no DONE WHEN heading or an unchecked row stays a judgement; the block says "nothing to close today" only when the sweep has no rows at all; a same-day rerun marks it "shown again"; an unreadable owner-wait list fails the sweep so it retries instead of looking empty.
- The programme's owner waits (`attention --json`) say why an owner UAT is the owner's: `agent_uat` is `PASSED` or `OWNER_ONLY`, with `uat_head` and `pr_state`.
- The daily check-in tells the controller to post that block to the owner as its own message every run, empty days included, with the run's other rows.

## 3.163.0 (controller handoff snapshot refreshes itself)

### Added

- **Controller handoff snapshot saves itself:** `toolkit-store.cjs handoff` copies the controller's memory folder, saved instructions and named working files into `evidence/handoff/<owner>/<repo>/` in the evidence store, after a secret scan of every source, and saves only when a file's content changed (`HANDOFF UNCHANGED` sends nothing). Its `manifest.json` lists each file's sha256 and the stamp, and remembers the sources, so later runs need only the store and repository. A source not reachable on this computer keeps its last copy. With governance off, `--out <folder>` writes the same snapshot anywhere and sends nothing.
- **Refresh without a scheduled task:** in Claude Code, an after-tool hook starts one background `handoff` run after a successful store save (the gate-end archive) or a write to a remembered source, at most once per 10 minutes. It never blocks and does nothing until a handoff run has recorded its store. Codex and other harnesses use the gate-end step on the controller's evidence page.
- **Stale snapshot check at session start:** the controller health check has a `handoff` row (`--handoff <folder>` with `--checkout`): a read-only compare that flags a changed or missing snapshot with its age. The Projects hourly and daily runs skip it.

### Changed

- **Takeover reads the snapshot per repository:** the takeover playbook reads `evidence/handoff/<owner>/<repo>/` and reports the stamp its `manifest.json` records, the same on every store backend.

## 3.162.1

### Changed

- **Takeover finds the controller handoff snapshot:** the takeover playbook, which controller bootstrap runs, now reads the evidence store's `evidence/handoff/controller/` when it exists, in any governance state and first of all when no project memory is reachable, so a successor on another account still gets the outgoing controller's owner rules, queue, promises and in-flight work. The snapshot is evidence, not authority: current state wins where they differ.

## 3.162.0

### Changed

- **Agent UAT starts as each PR lands:** the controller records an agent UAT's start as `private.agent_uat` state `STARTED`, and the UAT stays the agent's until its result. A landed task whose owed agent UAT has not started is the work-queue finding `AGENT_UAT_UNSTARTED`, bound to the owed UAT's head; it clears once the start or a result is recorded, the UAT is no longer owed, or the head moves.
- **New G0 and G1 assignments wait for it:** while such a finding is open, `programme.cjs assign` of a G0 or G1, and `reopen` of an accepted G0 or G1, are refused with `AGENT_UAT_UNSTARTED` and nothing is written. Each flagged task is read again first, so a start recorded since the last pass lets the assignment through at once. A started UAT, however long, never blocks; G2 never waits; `dispose --reason` lifts it and keeps the reason.
- **Board:** the Waiting on cell reads `Agent: UAT on PR #<n>, not started` or `, started`, and the task page's PR GRAPH `Agent UAT owed, not started` or `, started`.
- **Gate rules:** agent UAT starts as each PR lands, in parallel with the gate lane, and a long one never holds the lane. The Windows Codex review brief paragraph moved from the gate rules into the host contract's review CLI permissions section.

## 3.161.0

### Changed

- **Agent UAT first on the programme board:** an owed UAT is now the agent's step until the controller records the agent's result on the task (`private.agent_uat`: PASSED, FAILED or OWNER_ONLY at the owed UAT's head, with evidence). One function decides who owes it. Until then the Waiting on cell reads `Agent: UAT on PR #n`, CURRENT reads `agent UAT on PR #n`, the task page says `Agent UAT owed`, and the task never joins the owner's waiting list; after an agent PASS or an owner-only finding at that head they read the owner forms. A UAT owed at a new head is the agent's again.
- **New status `NOW · AGENT UAT`:** a merged task whose agent UAT is still owed shows this status, sorted after work in progress and before `MERGED · awaiting proof`; it moves to `MERGED · awaiting proof` with `Owner: UAT` once the agent's UAT passes. A listed blocker still queues the task.
- **Owner PASS needs the agent's result:** a write that newly records the owner's UAT as PASSED at a head is refused (`UAT_AGENT_FIRST`) unless the agent's PASSED or OWNER_ONLY result is recorded at that head in the same or an earlier write. Only the controller writes or removes the agent record. PASS records already stored are unchanged.
- **Gates page:** the merge-time UAT rule now says the agent runs the UAT first and the ask reaches the owner only after that.

## 3.160.1

### Fixed

- The external-operation preflight checker now accepts the `ssh` route that its skill puts first for work inside a host, and the skill's route order names the same route values the checker accepts, with a test that keeps the two lists in step.

## 3.160.0 (Projects scheduled tasks become pings)

### Changed

- The Projects daily check-in and hourly nudge are now pings: each run stamps itself and posts one line in its home thread, and the coordinator works the task's checklist from the guidebook copy that turn. Steps that need a shell, GitHub or scheduled-task reads are labelled `TOOL STEP` and go to a thread that has those tools; `tasks/ping-run.md` tells the coordinator how to read the checklists.
- `toolkit-projects-tasks.cjs --render` renders the ping for both Toolkit tasks; `--check` reads a ping as current and a pointer or full prompt as outdated. Until a task is swapped, `--expand` prints the ping with a `TASKS OUTDATED` prefix, so an unswapped pointer runs as a ping and asks for its swap. A project's own (custom) task is unchanged.
- A Toolkit task's project additions move to `<report_dir>/project-additions.md`: `--additions-from` prints them and `--refresh` refuses until `--additions-saved` shows them saved word for word.
- `toolkit-projects-run-missed.cjs` also checks each run's receipts when given them: `RUN PENDING` (never relayed, or not finished by the next fire), `RECEIPT BROKEN` (`.done` without `.relayed`, or an empty receipt) and `RECEIPT ORPHAN` (receipts with no stamp). Input without receipts gives the same output as before.
- A scheduled run the controller defers or pauses gets one notified owner line (why, and when it resumes), as does a missed or stuck run and a run whose result needs the owner; a normal start is not notified. Scheduled run work never takes or waits for the gate lane.

## 3.159.1

### Changed

- **Native questions by default:** the global rules now ask each action-blocking question with the harness's native question method, explanation first and "(my pick)" on the best option, and fall back to one fully bold sentence only where no native method works. The repository-agent-rules skill, the controller takeover playbook, the toolkit-setup skill and the bridge doc follow the same wording, and a test stops bold-by-default or host-named question wording from coming back.
- **Merges let a running guard ask:** where a merge guard is known to run, the global merge line, both safety-gates lists and Secure CI/CD let the guard ask and take the owner's yes to its question as the OK, instead of the agent asking its own merge question first. With no guard known to run, agents ask as before. The Projects skill's ask list leaves merges to its merge rule.
- **Generic, platform first:** the two principles merge into one that also names harnesses, and says to state outcomes and safety floors rather than steps. The root `AGENTS.md` points to it.
- **Secure CI/CD asks only before irreversible steps:** commits, pushes to a non-default branch and opening or updating a pull request now run without asking. Merges, deployments, default-branch and force pushes, deletes and real-key changes keep their approval ask, in the skill, its reference, the setup prompt, the CI check-up and the safety matrix.
- **Leaner always-on rules:** the n8n renaming detail and the safe-mode check now live only in the n8n rules and the model-safety-flags playbook, where they already were, and the Ship principle no longer repeats the Shipping section's finish rule.
- **Asked once:** the repository-agent-rules reset message leaves its bold question line out when the agent asks it with the native method. The Secure CI/CD setup prompt asks before a push whose workflow deploys outside the approved plan.

## 3.159.0 (leaner child filing rules)

### Added

- **Automate first:** a new global development principle: clear-cut rules are enforced in code (hooks, scripts, CI) first, then in writing, and memory last; controllers still decide judgement calls. It replaces "Checks over judgement".
- **Daily stale sweep:** `toolkit-controller-check.cjs` has a read-only `stale` check that runs once per local date per repository (a local stamp file) where governance is on, and lists children whose PRs merged for the controller to judge against their DONE WHEN (`JUDGE?`; only children it judges done reach the owner as `CLOSE?`) when nothing on them is still open (not acknowledged by the controller, no lapsed hold, no `Kept open:` line, no open sub-issue, no unchecked DONE WHEN row), fold (`FOLD?`, a new child with no `Nearest child:` line), move (`MOVE?`, closed but holding open work) and a full or over-cap polish child, as one owner-approve list; every row prints, and a same-day run shows the day's list again. The Projects daily check-in runs the same sweep through GitHub MCP; the hourly nudge never runs it.
- **Agent UAT first:** `toolkit-pr-body.cjs` refuses a body that asks for owner UAT (`UAT: OWNER_TEST_NEEDED`) without exactly one visible `Agent UAT: PASSED (<evidence>)` line; a merge train with an owner-test member writes that line naming those members. Owner UAT asks list only the steps no tool reaches, each with why.

### Changed

- **Reuse first is hard:** work and findings go on their area's open child; a new child carries a `Nearest child:` line naming the closest open child and why it does not fit.
- **Lows:** a one-line G2 Low in the PR's own files is fixed with the PR's next fix round; every other Low and small UAT nit is a row on one rolling Later polish child (at most 8 rows), which ships as one batched PR when full. From a PR's second G2 round, open Mediums join their area's Now child.
- **Agent UAT:** at every tier that needs UAT, agent UAT runs every step a tool reaches before the owner gets the rest.
- **Trims:** "Never silently wrong" drops its must-hold clause (Automate first now says it) and "Written, not remembered" drops "never only in chat or memory" (memory last covers memory).

## 3.158.3

### Fixed

- **Refresh pull request checks governance first:** `toolkit-cloud-workflows.cjs --refresh-pr` now gives a repository that is not governed its one note before it checks that the Toolkit checkout's commit is on main, as the bridge doc says. Before, a Toolkit checkout off main told an ungoverned repository to update the checkout first, which only led to the same note. A governed repository still stops on an off-main Toolkit commit before any GitHub read or write. This also makes the command's own test give the same result on pull request and main runs.

## 3.158.2

### Changed

- **Session start says why it waits:** both Claude Code session-start hooks now show the fixed spinner text "Toolkit: checking for updates", so a start that waits while an update moves Toolkit's files no longer pauses with nothing on screen. The wait itself is unchanged. Codex hooks are unchanged for now.

## 3.158.1

### Fixed

- **"Couldn't check governance" says why:** the session-start line now names the failed read's cause in a few fixed words, for example "(a read of GitHub ran out of time)" or "(git settings here would send the read somewhere other than origin)", on a computer, in a cloud session and in the shortened cloud line. The cause comes from that start's own read, else the failure this computer's cache recorded. Only fixed phrases are shown, never git's output, a setting's value or a path. Governed effects and standing task auto-merge still hold exactly as before. `status --json` also shows the recorded failure as `merged.refresh_error`.
- **A timed-out read is told apart:** a binding read whose git call was stopped at its time limit, or whose time was already spent, now reports `read-timed-out` instead of `remote-unreachable` or `fetch-failed`, so the line can tell a slow read from a refused one. `status` words it too.
- **Cloud session starts no longer starve later repositories:** a cloud session started above several repositories read them one after another within one 6-second deadline, so a slow first read (a cold network on a resume) left the rest no time and each said it could not check governance. They are now read side by side, each in its own worker thread with the whole deadline.

### Docs

- **Bridge doc cells measured:** the per-place table and the update notice now say what was seen on 20 November 2026: hook scripts run changed code from the next tool call, new hooks and skills need a new session, a session-start change to CLAUDE.md reaches only the next session, over-limit hook text becomes a file with a short preview, the terminal loads the checkout itself, and a real desktop Code chat runs the account copy and hands off.

## 3.158.0 (local default branch catches up at session start)

### Added

- **Local default branch catches up at session start:** at each session start and resume on a computer, in Claude Code and Codex, a checkout that is on its default branch, clean and strictly behind origin is fast-forwarded to the commit the governance session start just fetched, so chats and owner tests no longer run on old code. It adds no network read, runs no repository hook, never resets, switches, stashes or forces, and leaves Toolkit's own checkouts to the bridge.
- **One line only when it matters:** the session sees one line when the checkout moved (asking it to read `AGENTS.md` and `CLAUDE.md` again when the move changed them), or one line naming why a default branch that is behind was not moved: uncommitted changes, an operation in progress, local commits not on origin, merge hooks or LFS filters, an upstream that is not origin, or git being busy. Another branch, a detached `HEAD` or an up-to-date checkout prints nothing.

### Fixed

- **Governance reads run git from its PATH location:** the session start's read of origin's default branch spawned a bare `git` in the repository's folder, which on Windows can run a `git.exe` placed in that repository. It now runs git from its PATH location, as the bridge does.

## 3.157.0 (governed copies follow Toolkit main)

### Changed

- **Governed copies follow Toolkit main:** the cloud sweep, its gate, the test shards workflow and Shard Timings in a governed repository now check out Toolkit `main` instead of one pinned commit, so every Toolkit fix reaches them at their next run with no pull request there. The owner holds one repository on a known-good commit with `gh variable set TOOLKIT_REF --repo <owner/name> --body <commit>`, and removes the variable to follow main again.
- **Stale means the layout only:** a copy is current while its body is what a refresh writes now, whichever Toolkit commit rendered it. A copy from before this release, pinned to one commit, counts as stale until its refresh lands.
- **Previous layout keeps working:** a contract records what the copies run, and a test fails when that changes until a new layout number is recorded with the old calls still served, and when main stops dispatching a subcommand or reading an environment name a recorded call passes. The sweep action refuses an unknown command instead of running a refresh.

### Added

- **One refresh pull request per repository:** `toolkit-cloud-workflows.cjs --repo <checkout> --refresh-pr` opens or updates one owner-merged pull request with the stale workflow copies, outdated vendored checks and a plain-text baseline still in the old format (migrated as `--migrate-baseline` does). Governed repositories only; nothing partial on failure; never merged by an agent. A rerun from a newer Toolkit commit with the same copies adds no commit, and a shallow Toolkit clone is told to run `git fetch --unshallow origin`.
- **Cloud sessions see stale copies:** each ENABLED repository in a cloud session gets the same stale-copy note as a computer, with the refresh command, when a Toolkit checkout is there to compare with.
- **Cloud sweep finding:** the cloud sweep raises `CLOUD_LAYOUT_STALE` on the attention list while a repository's copies are stale, naming the refresh command, and it resolves once the refresh lands.

## 3.156.1

### Fixed

- **`toolkit governance` asks for the bank afresh:** typed again while a governance question bank is open in the session (shown, or kept open after an answer), the phrase was handed to the agent as a possible bank answer: a one-use ticket and "never show the bank again", next to the line telling it to show the bank. A session given both could fall back to a status summary. The phrase now always asks for the bank afresh: the open bank closes and only the command line comes, which runs `setup`. Any other own message after a bank still gets its ticket.
- **A failed GitHub read gives a retry line, not a status:** `toolkit governance` reads the merged binding once more, with a longer limit, when the first read just failed (a slow fetch, a git lock, a network blip), and shows the bank when that works. When it fails too, the owner gets one line to type the command again, and the agent is told to show no status or check summary instead. Before, one failed read printed no bank but a pointer to `status`, so a fresh session could answer with a status summary. An answer is still refused with nothing written while the binding is unread.
- **No hook line, same route:** when a message comes with no `Toolkit command:` hook line (hooks off, or the hook ran out of time), the Toolkit setup skill runs `toolkit-commands.cjs "<the message>"`, which prints the line the hook would have added, for every typed command. So `toolkit governance` opens the bank there too, never a status or check summary.
- **Programme hints name the runnable command:** the session-start attention and checkpoint lines, `toolkit governance status` without hooks, `toolkit governance check`, setup's cloud sweep lines, the controller check and `programme.cjs`'s own messages now name `node "<Toolkit>/skills/github-program-reconciler/scripts/programme.cjs" <command>` with the full path of this computer's managed checkout (or the running copy), through one shared helper. A session once looked for the bare `programme.cjs` among the other Toolkit scripts in `repo/scripts` and said it was missing. The handover file names the script from the Toolkit root, since other computers read it.

## 3.156.0 (automatic updates on every computer)

### Changed

- **Automatic updates are always on:** setup no longer asks about automatic updates, and the bridge no longer takes `--enable-repo-auto-update` or `--disable-repo-auto-update`. A computer with a recorded managed checkout updates it at each session start; a computer that had updates turned off is turned on at its next session start, which records `auto_update_forced_at`. `remove toolkit` is the only way to stop it.
- **A session start with nothing new does almost nothing:** a Claude Code session start whose managed checkout already matches its remote no longer fetches, validates or copies. It reads the hub state, asks the remote once (not at all within 10 minutes of a check that found it current) and runs the install check.
- **The Claude desktop app keeps this computer current:** the app's claude.ai account copy now hands session-start maintenance to the managed checkout's own bridge script, so the checkout, global rules and helper definitions update on a computer that only uses the app. The account-copy reminder waits an hour after the checkout's newest commit, since claude.ai syncs the account copy within minutes. One time only, on a computer whose Toolkit folder predates this release: the app chat asks the owner to say `refresh toolkit` once, which brings the folder up to date and turns automatic updates on.
- **Cloud sessions are quieter:** a cloud session no longer says it runs an uninstalled Toolkit copy; it hears about its copy only when the copy is older than a Toolkit repository in its workspace.

### Added

- **One update notice in the same session:** a session start that moved the checkout tells that session the old and new versions, the changelog titles between them, when to reread the global rules, and when new hooks or skills need a new session.
- **No half-written reads:** an update does not move the checkout's files while the governance hook is reading them at the same session start, and the governance hook waits (up to 15 seconds) for a move already under way. If either is still held off after that, the move waits for the next session start, or that session start has no governance effects.
- **Controller self-update:** the controller health check has a `toolkit` row outside Claude Projects that reports a managed checkout behind its origin branch and names the one command that updates it.

## 3.155.2

### Fixed

- **Explain needs no ticket:** `explain 1.4` in reply to the governance question bank now only prints that row, before or after an answer. It needs no reply ticket, spends none and writes nothing, so the bank stays open for the owner's answer. It reads the bank the owner was shown: when an answer or a state change has numbered the rows differently since, it says the bank changed instead of printing another row under that number. Every other bank reply still needs the owner's one-use ticket, and the tool gate still refuses one without it.
- **The bank stays open after an answer:** the owner's next own message after an answer gets a new one-use ticket for the same bank, so a further change or a row that does not exist (`1.9=A`) gets its own line ("This bank has no row 1.9.") instead of a note about a used ticket.

## 3.155.1

### Fixed

- **Every Toolkit skill loads in strict YAML hosts:** Antigravity 2 refused `external-operation-preflight` and `n8n-workflow-transport` with "mapping values are not allowed in this context", because a plain description holding ": " is invalid YAML. Their descriptions, and those of `github-program-reconciler` and `toolkit-setup`, are now double-quoted with the same wording, as is the Codex `default_prompt` of `github-program-reconciler`.
- **Validation catches skill YAML that strict hosts refuse:** `validate-toolkit.cjs` now holds every skill's frontmatter (Toolkit's own, the bundled n8n skills and the Claude Projects skill) and every `agents/openai.yaml` to a small YAML subset that every strict parser accepts (spaces for indentation, no tab, control character or NEL, and whole-character `\u` escapes), and names the file, line and fix for anything outside it. Toolkit's own frontmatter readers now read a quoted value without its quotes.

## 3.155.0 (governance bank reply fixes)

### Changed

- **Rows left out stay as they are:** a governance bank reply that names only some rows now keeps every row it leaves out at its current value, so `1.4=A` changes the parallel CI shards answer and nothing else. `all recommended` still applies every recommendation.
- **Status rows sit below the table:** rows with nothing to answer, such as the evidence store, the parent issue and the required checks, no longer take a number in the table. They are listed under it as "Already set, nothing to answer here", each with how to change or stop it. Questions are numbered without gaps. When a number moves between showing the bank and the reply (a question became a status row, for example), the reply is not used and Toolkit asks the owner to see the new bank.
- **Shorter explain and plain errors:** `explain 1.4` gives the row's text without the verification and selected lines, and a reply naming a missing row says "This bank has no row 1.9." and asks again.
- **`toolkit permissions` puts the one command first:** the owner's one-paste `--apply` command now opens the print as well as closing it, and each guard is said once for all the lines it covers instead of once per line, which halves the print.
- **Commands in Toolkit's own code block:** the permissions command and the Governance App setup command are printed inside a code block from Toolkit, so the app showing them keeps their quotes straight.

### Fixed

- **One parallel CI shards pull request at a time:** while an answer pull request for parallel CI shards is open, row 1.4 shows it with how to merge or close it, and answering again prepares no second one.

## 3.154.0

### Added

- **Antigravity skill copies stay current at session start:** once you chose "Copy Toolkit's skills into Antigravity?" in setup, each Claude Code session start (in its install check) and each Codex session start, whenever the bridge's session-start hook runs (auto-sync or repo auto-update on), refreshes Toolkit's recorded copies in `~/.gemini/config/skills`, both the portable skills and the official n8n skills, from the managed checkout, never from the copy that runs. A stamp of the checkout's commit makes an unchanged Toolkit cost two small file reads; only a Toolkit update triggers one compare, and only the folders that differ are copied. Hand copies, the apps' own n8n copies and any ledger path outside Antigravity's folder are never touched; with no copies chosen, or Antigravity gone, nothing is written. A refresh takes its own lock without waiting, and a refresh or a failure (error code only) shows as the "Antigravity skills" install-check entry; a failed or skipped run tries again at the next session start. `remove toolkit` removes the refresh's stamp and lock folder (`~/.ai-agent-toolkit/antigravity-refresh`) with the rest of Toolkit's folder.

### Changed

- **Setup shows the Antigravity copy as your saved answer:** with Toolkit's copies there, row "Copy Toolkit's skills into Antigravity?" reads "Copied, kept updated" (with ", N to refresh" or ", could not check"), recommends Keep current, which refreshes anything out of date, and offers Remove as the other choice.
- **Docs no longer describe repo-local Antigravity or governed-rules copies:** the how-to guide, architecture map, Source-of-Truth Contract, n8n environment skill and agent guide now say governed repositories get the governed rules from the installed Toolkit at session start and that Antigravity reads the repository's own `AGENTS.md`, with no bootstrap file.

## 3.153.0

### Changed

- **Instruction templates retired:** the governed-block template (`AGENTS.managed.template.md`) and the Antigravity bootstrap template (`antigravity-bootstrap.template.md`) are gone from `repo/contracts/agent-rules/repo-local/` and `skills/repository-agent-rules/repo-local/`. Nothing installed them: the installed Toolkit delivers the governed rules at session start, and Antigravity reads `AGENTS.md` itself. The instruction sync no longer builds them, and the merge-train re-bump no longer stamps them. The `CLAUDE.md` shim template stays: `repository-agent-rules` still installs it.
- **Toolkit source checkout:** the session-start preflight and the governance cleanup now know a Toolkit source checkout by the instruction sync script, the version file and the Claude Code plugin manifest (one shared check in `repo/scripts/toolkit-version.cjs`), so neither needs an instruction template. The cleanup still refuses a source checkout, and the preflight still compares its `CLAUDE.md` with its own template.
- **Curated header:** the curated-source comment older setups wrote at the top of `AGENTS.md` now lives in `repo/contracts/agent-rules/playbook-history.json` (`agents_header`), exactly as it last shipped, so the leftover scan and the cleanup still remove it with the governed block.

### Fixed

- **Source checkout with broken CLAUDE.md markers:** the session-start note now says to regenerate the file with the sync script, which rewrites it whole, instead of calling the fix the owner's choice with nothing due.

## 3.152.3

### Fixed

- **Merged tasks no longer look unfinished on the programme graph:** a task whose tracked task PR merged while its issue stays open now shows `MERGED · awaiting proof`, not `NOW · IN PROGRESS` with the gate that already returned. It needs no open or draft task PR, no listed blocker and no gate still at the task (none, or its gate retired). Waiting on shows the owner's step, such as `Owner: UAT on PR #<n>`, else `-`. The band sorts after `NOW · IN PROGRESS` and before `NOW · QUEUED`, the order line names it, and CURRENT's In progress line shows `merged, awaiting proof` in place of the gate. A listed blocker still queues a merged task, so lane waits on multi-slice tasks stay `NOW · QUEUED`. The task page's hidden status, issue closure and the work-queue findings are unchanged.

## 3.152.2

### Fixed

- **No rule files under `.agents/rules/` in Toolkit:** the instruction sync check now refuses any file or link under Antigravity's `.agents/rules/` folder in this repository, matched in any letter case, not only the retired bootstrap file. A linked rule folder or file is named by its own path and never followed. `--write` never adds, rewrites or removes one; remove it by hand.

## 3.152.1

### Fixed

- **Cleanup leaves a file with broken Toolkit markers alone:** the leftover scan no longer lists any block in a file whose Toolkit markers are broken, because where a block ends cannot be told. The cleanup names that file once as left in place, keeps it byte for byte and still cleans every other proven copy, instead of stopping with an error and losing the bank row.
- **Bank says why the cleanup cannot run:** a programme file that stops the cleanup after the scan (unreadable, or version 1) now shows as a status row naming why, instead of the row disappearing. A Clean up answer whose write fails exits 1 and says to check the working tree.
- **Template header goes with the governed block:** the current template's curated-source comment above a removed block goes with it, whether or not the owner's text follows. An older wording of that comment stays as the owner's text.
- **Earlier playbook copies recognised by name:** `project-completion-audit.md` and a short-lived `git-completion.md` text are now listed in the playbook history under the names they shipped as.
- **Sweep copies that could not be checked are named apart:** a pinned sweep copy whose commit this Toolkit copy cannot read still holds the cleanup and the parallel CI shards answer, but is no longer called too old; the line says to run from a Toolkit git checkout that has the commit, or to refresh the copies.
- **Session-start note wording:** broken Toolkit markers are the owner's choice to fix, with nothing due in the task, and the checks part is kept beside them. Where governance is on but its programme file cannot be used, the leftover part says what comes first (update Toolkit when it needs a newer one). Checks in a repository whose programme file needs a newer Toolkit say to refresh Toolkit, never to rewrite them from the older copy.
- **Cleanup's next step:** after `--write`, it says to update Toolkit on every app that works in the repository before merging, and never to remove `min_toolkit` to quiet an older copy. A `min_toolkit` value that is not a version is replaced.
- **One version order:** the cleanup, the governance state and the bridge share one version comparison in `toolkit-version.cjs`, and the governance state reads the running version only for a programme file that sets `min_toolkit`.

### Added

- **Hook pack `min_toolkit` fixture key** and rows for the too-old governance line, broken markers and the too-old leftover note.

## 3.152.0

### Changed

- **Programme board shows worked tasks as in progress:** A lane wait, a task waiting only for a free gate lane, is one blocker starting with the word `Queued`. `assign` (plain and `--supersede`), `reopen` and a return consumed as `REOPEN` drop lane waits in the same write, keep every other blocker and list each wait they dropped (`dropped_lane_waits`), so a gate start is one write and a task whose gate returned (an accepted G2 waiting for its train) stays `NOW · IN PROGRESS` instead of falling back to `NOW · QUEUED`. Existing lane waits already use the word, so no data changes. A real block must not start with `Queued`.

### Added

- **`QUEUED_BUT_MOVING` work-queue finding:** The sweep raises it for a task shown `NOW · QUEUED` by lane waits alone, with no live gate and nothing waiting on the owner, whose open PR moved to a new head committed after the wait was written and after its last recorded gate ended: a gate start's `assign` was missed. A head pushed before the wait, or under a recorded gate, does not count. Every child write stamps the wait in the task's private part (`lane_wait`: the time moves count from and the PR head then); a patch cannot set it. The sweep's pull request reads now carry the head commit's time. It is answered by the missed `assign` or `dispose`, never `ack`. A G0, or a G2 with no new push, moves no head, so only the gate start's `assign` covers those.
- **Projects gate route:** The Gate assignments step says how to write a lane wait and to answer `QUEUED_BUT_MOVING` with the missed `assign`.

## 3.151.1

### Fixed

- **Principles page checked like its sibling pages:** setup verify for Claude Code and Codex now checks that an installed plugin carries an unchanged copy of the controller principles page, the Projects guidebook `BASE` lists it, so the weekly base clash check compares principle changes with the Projects skill, and the lane map gives it an owner. Tests now take the page set from the controller file's Pages section, so a page added later cannot be left out of these lists.
- **Base clash check reads new base files in full:** a file newly added to `BASE` has no saved blob to diff against, so the weekly check now reads its whole text.

## 3.151.0

### Added

- **Close what you spawn:** the controller design principles now tell every controller to close each thread or session it started (gate, gatekeeper, lane) once it is fully done: its output is recorded, its PRs are merged or closed, its final message was read in full and every item acted on, its result was relayed and no owner test, card, question or decision is still owed. A host with no close action records the session retired. Never a scheduled task's home thread, and idleness alone never counts. Without timers, the controller re-checks open ones at session start and each owner turn. A new section 10 of the host contract gives each host's close action.

### Changed

- **Work runs where the controller runs:** the principle that sent every controller's work to the cloud and barred computer scheduled tasks now runs work on the controller's own side (a cloud controller in the cloud, a local one on its computer) unless a step needs the other side. Scheduled tasks prefer the cloud and are no longer barred from the computer. The Projects skill keeps its own cloud-first rule, so Projects behaves as before.
- **Host-neutral principles:** the design principles page names no harness; a test keeps it that way, and per-host mechanics live in the host contract.

## 3.150.1

### Fixed

- **Same-role gate after an accepted one:** The Projects **Gate assignments** step and the programme reconciler's **Gates** rule now say that a second G0, a delta G2 after a PASS or a G2 recheck with no G1 round between is opened with `reopen --issue <n> --assignment <id> --reason`, since both `assign` forms are refused (`GATE_STATE`) once that role's gate is accepted. A holder-order test runs all three cases and pins both texts.

## 3.150.0

### Changed

- **Two review rounds per pull request:** the gate rules' round cap now gives each pull request two G2 rounds (every `Toolkit-G2:` verdict counts, deltas included) instead of holding the next round for an owner card after two FAIL verdicts. From round 2 only a proved High finding or a known material shipping-floor defect blocks: otherwise the verdict passes, open Mediums go to a follow-up child in Now and Lows to one in Later, and, with no blocker open, the controller sends the pull request to the merge train. A further round only rechecks the fix for a blocker that is still open, or a later RISKY change such as a source-conflict merge. Proof rules, the scope lock and the root-cause reassessment after two failed rechecks of one family are unchanged.
- **Lows-only children wait in Later:** a follow-up child that holds only Low findings now sits in Later, and the three-day start applies to Now children only.

### Fixed

- **Merge hold reads a stdin script as unread:** a shell told to read its script from standard input, PowerShell's documented `-Command -` and `-c -` spelling (`echo '<script>' | pwsh -Command -`, `powershell -c -`), now counts as a shell whose script the reader cannot find, so from Toolkit's own folder it is refused on Claude Bash, Claude PowerShell and Codex, as `| bash` already was. A POSIX shell's `-c -` and `-c --` count the same way. Elsewhere it stays ordinary work.

## 3.149.0 (owner waits, missed runs and live gates)

### Added

- **Owner waits in `attention`:** `programme.cjs attention` now lists every task whose board cell asks something of the owner, after the work queue, as `Owner waits (<n>)` with each task's ask, any gate it comes after, its PR and short head (JSON `owner_waits`). It reads the children's documents at read time and stores nothing; a child that cannot be read prints `Owner waits: unknown (<code>)`, never a short list. One owner step draws the board's `Owner:` cells, CURRENT's `waiting on you` and this list, so they always agree.
- **Missed scheduled runs:** a new no-model checker, `repo/scripts/toolkit-projects-run-missed.cjs`, reads each Projects task's trigger cron (with `CRON_TZ`), creation and last fire times and its run stamps, and prints `RUN MISSED: <task> <time> (fired, no stamp | not fired)` for each fire more than 20 minutes past with no run since, looking back at most 48 hours. Hours the cron never fires, such as an hourly task's night, are never missed. The hourly nudge runs it in step 10 and the coordinator catches each missed run up. The checking run passes its own time as `own_run`, never as a stamp: it covers only the fire that run answers, so the hourly nudge still sees its own missed runs.
- **Projects owner steps:** the hourly nudge's owner-asks step and the daily check-in now list every board owner wait under **Waiting on owner:** every run until done, and one never pinged is an unrelayed ask. Recording an owed UAT or decision is a new ask, pinged the same turn. The turn a gate thread starts, the coordinator queues its `assign` holder order (with `--supersede` while the task's previous gate is still live), and the turn it reports, the order that records its return (and accepts a G0 or G2), so the programme knows when each gate is live and when it has ended.

### Fixed

- **A blocker is not an owner step:** CURRENT shows a blocked task as `blocked: <blocker>`, no longer as `waiting on you`.
- **Live gates on the board:** a task with a gate assigned or active shows `NOW · IN PROGRESS` even while a blocker is listed, with `<gate>, then Blocked: <blocker>` as its Waiting on cell; once the gate returns, the listed blocker puts it back in `NOW · QUEUED` with no blocker write.

## 3.148.4

### Fixed

- The merge hold now judges a shell command by every real folder it may run in, not only by its text, and refuses by default: the starting folder always counts (a comment, a pipeline part or a background job can drop a `cd`), every folder a `cd` in it could reach counts too, and a folder the command does not spell out (`cd -` with no move before it, `~-`, `$OLDPWD`, a wildcard or a substitution) counts as Toolkit's own folder. Where the command starts in Toolkit's folder or names it, so does a move it does not follow: a move word behind a prefix such as `X=1`, `!`, `if`, `time` or `command -p`; a `CDPATH`, `HOME` or `OLDPWD` setting; an alias set in the command; or a shell whose script the reader cannot find exactly (`bash -ce`, `| bash`, `bash <<<`, a script file, Windows PowerShell's plain `powershell '...'`). Elsewhere such words are ordinary work, so `printenv HOME` or `grep -rn HOME src` in another repository passes. Nested shells with a script option the reader knows, `eval` and `trap` actions are read wherever they stand. Inside Toolkit's user-state folder nothing runs; in Toolkit's own folder only listing, reading, changing folder, read-only git and running a script file with node pass, with no wildcards, variables, substitutions, quotes, escapes, redirections or `..`; deeper in Toolkit's folder, a word naming user-state, a wildcard, brace, variable or substitution, a path back up to Toolkit's folder, or code the shell runs in itself from a file (`source`, `.`, a PowerShell script) is refused. From a start in Toolkit's folder, every folder the command reaches outside it is judged the same way, with every path word read there (`cd; find .ai-agent-toolkit -delete` is refused), and a folder that holds Toolkit's folder is judged as Toolkit's own. `git diff` with paths is refused in Toolkit's own folder, since it compares plain folders there. The guard is a tripwire for agent mistakes, not a lock: code inside other programs (`python -c`, `xargs`, `env -S`) is not read. Line continuations are joined as the shell joins them, and in PowerShell a backslash stays a folder separator. Links, junctions and letter case on Windows cannot hide the folder, a command too long to read is refused there, and the reader takes time in step with the command's length.
- A push after more than 16 folder changes is judged in a folder Toolkit cannot see, so a push to any branch there is refused, and the push reader no longer slows down on long chains of folder changes.
- A push to the default branch through `--git-dir` or a `GIT_DIR=` prefix, or split by a line continuation, is now judged against the repository it names, so it is held like any other default-branch push. A `GIT_DIR` set earlier in the command (`export`, `$env:`, `set`, `declare`) is judged beside the folder's own repository, since it may never reach git. A named git folder the reader cannot read (a wildcard, a substitution, an unknown variable) is judged as the folder's own repository, and past 16 `GIT_DIR` settings in one command a push is refused, so many settings before many pushes no longer take minutes.

## 3.148.3

### Fixed

- **Issue-close guard reads more hidden shell shapes:** where PowerShell may run a command (its own tool, an unknown shell or Codex Bash), a data command's script block holding a guarded gh write now counts as running when the same statement pipes it on to any further stage (`|% Invoke`, `| foreach Invoke`, `| Where-Object { $_.Invoke() }`, `| Out-String | iex`); even a harmless `| Out-Null` after such a block is refused. Quoted `;` or `||`, comments and an escaped line break no longer end that statement early, and a next line that starts with `|` carries it on. A block inside a group (`(...)`, `$(...)`, `. { }`, `% { }`, `Invoke-Command { }`) counts as piped when the statement around the group pipes on. `iex` text built by a `$(...)` substitution, a character cast or a method call that mentions gh or its pieces is refused, and so is a script block made from such text with `[scriptblock]::Create` or `$ExecutionContext.InvokeCommand`.
- **POSIX `-c` scripts that reassemble their arguments:** a script that expands its positional parameters (`$0` to `$9`, `${n}`, `$@`, `$*`) is read with them put in place, so `sh -c '$2 $1' x 'issue close 1' gh`, `sh -c '$1$2' x g 'h issue close 1'` and `sh -c 'g$1 issue close 1' x h` are refused, on every shell. A script that reorders its arguments first with `set --` or `shift` is refused when another order puts a guarded gh write in place. A gh command among the arguments, even a read such as `gh api user`, no longer stops the script itself being read. Words count only whole, so ordinary arguments such as `high-priority`, `ghost.txt` or a URL holding `api` pass. Placed, reordered and nested readings share one budget per command, and each placement is charged, before any text is built, for the script and words it reads as well as the text it builds, so long, repeated, nested or empty-slot arguments stay a quick read.
- **Two readings of escaped quotes compare what closes:** on Codex Bash and unknown shells, text with backslash-escaped quotes is refused when its PowerShell reading runs a guarded write that the judged reading does not see, compared by noun, verb, repository and target (a folder or `GH_REPO` change before a write without `-R` counts as another repository), the API method and fields (such as `-X PATCH` with `state=closed`), and the closing references and UAT line of PR text.
- **Timing tests:** the shell-reader timing comment now names scheduler preemption as the cause of the old flake, and the closing-reference timing uses the same longer samples.

## 3.148.2

### Fixed

- **Work queue behind a blocker:** a task natively blocked by a moving task is now left off the work queue for seven days after it last changed, not for ever; after that `TASK_IDLE` is raised and its detail names the blocker. A blocker waiting on the owner counts as moving, as the reconciler guide now says. A task whose state lists a blocker (`NOW · QUEUED`) gets the same seven days, so a blocker that cleared but is still listed no longer hides it for ever.
- **Work queue on a partial read:** a refresh that could not read every open PR no longer settles open `TASK_IDLE` and `TASK_MERGED_OPEN` findings; they stay as they stand until a pass reads the whole list.
- **Session-start work-queue line:** the longest-stalled task now shows when it was `flagged`, not `since`, which matches the time it prints.

## 3.148.1

### Fixed

- **Codex start failures read as start failures:** when the system refuses to start a named Codex after the launch is made (for example a script whose interpreter is missing), the app-server request now reports it as a start failure, as it already did for a Codex it refused before launch. `--check --codex` then holds with "cannot be started directly" instead of "did not give a readable answer (not found)". An error after Codex has started is reported as a process error. The Codex config check still returns "not verified" for a Codex the system refuses to run (permission or format errors) and moves on to the next candidate only when the program is missing or refused before launch.

### Tests

- Pinned the opted-in Codex PATH lookup: with only a refused Windows command script on PATH, the error keeps "not a standard npm shim" rather than "not available", and only the value `true` opts in (look-alikes such as `'yes'` or `1` keep the default refusal).
- The Windows shadow-executable test now also plants logging copies in the Codex home, which config/read and runtime probes use as their working folder.
- Renamed two Codex launch tests to say "opted-in Codex PATH lookup" and fixed an escaped line ending in a mocked wrapper script.

## 3.148.0

### Added

- External operation preflight keeps the recovery identity of a temporary outside resource that later sessions depend on. A new offline script claims the exact name before creating, records the provider's handle from its read-back, lets a fresh session resolve and check that one resource, and deletes the record only after a read-back shows the resource gone. It keeps one record per resource: a resource or handle another key already holds is refused, and two sessions claiming at once cannot both win. A missing, half-done, damaged or mismatched record holds the work.

## 3.147.0 (no silent skips and release identity)

### Added

- **No silent skips:** every skipped or todo test in Toolkit's own suite is listed in `repo/contracts/ci/test-skips.json` with the systems it skips on and a reason. The shard summaries now name each skipped and todo test, and the Validate check fails on a skip the list does not hold, on a listed skip that no longer skips, and on a summary that counts skips without naming them. A governed repository's own shard runner judges each test file by its exit code only, so it has no per-test skips to hold.
- **Release identity:** `node repo/scripts/toolkit-release-identity.cjs --commit <sha>` finds the first Toolkit version that holds a merged commit and reports, for the computer it runs on only, whether each Toolkit copy there has it: the managed checkout, the Claude Code plugin, the claude.ai account copy in the Claude app, a cloud session's synced plugin copy and the Projects guidebook. A copy is delivered, not delivered or unknown; anything it cannot read or prove is unknown, never delivered. `--min-version <x.y.z>` checks a version instead. It exits 0 only when every copy it found is delivered, and reads only.
- The git-completion playbook asks for this check before an owner test of a merged fix, and for each UAT result to name the version tested.

## 3.146.5 (programme graph status bands)

### Fixed

- **The programme graph sorts by status band:** rows now run `NOW · IN PROGRESS`, then `NOW · QUEUED`, then `LATER`, then the latest `COMPLETED`, then `RETIRED`, so moving work no longer mixes with work parked behind a blocker. Inside each band the order is as before: priority, then child number, optional tasks at the end of `LATER`, and tasks pinned with `last` at the end of their own band, so a pinned task in progress never drops below `LATER`. CURRENT's In progress list and the native sub-issue order follow the same bands, so the first refresh after this release reorders native sub-issues once.
- **Queued tasks are off the work queue:** a task whose state lists a blocker (shown `NOW · QUEUED`) no longer raises `TASK_IDLE` or `TASK_MERGED_OPEN`; its blocker says why. The batch tail guard and the one-level native blocker rule are unchanged.
- **An owed UAT reads as a UAT:** a task waiting on the owner with a UAT still owed shows `Owner: UAT on PR #<n>` in the graph and `your UAT on PR #<n>` in CURRENT, not `Owner: decision`. A gate waiting on the owner still shows `Owner: decision`.

## 3.146.4

### Fixed

- **A quoted host inside a run-time part is checked:** the n8n validator read every `${ ... }` and `{{ ... }}` as run time, so a private host written as a quoted literal inside one (`https://${'private-host'}/x`, `https://{{ $env.HOST || 'private-host' }}/x`, also in Code nodes and expression template literals) passed. Each part is now read as the texts it can give: its alternatives (split at `||`, `??`, `&&`, `?`, `:` and `,`), each a `+` chain of quoted literals, template literals (with their own `${ ... }` read the same way) and grouping parentheses. Only names, member access, calls and index keys count as run time; `*`, `/`, `%` and a unary `!`, `~`, `+` or `-` make only their own piece of a chain run time (`'private-host/items?offset=' + page * 50` is still read), while a comparison, an assignment or a binary `-` makes the whole alternative run time, so a host in brackets, in a nested template or split across `+` (`{{ 'https://' + $json.tenant + '.private-host/x' }}`) is found. `https://${host}/api` still passes, and so does a literal that is an allowed host. A text with no letter or digit (`${host || ''}`) is not read as a host, a URL repeated by one of these texts is counted once, and only the stretch of text a URL can reach around each part is read again, so a large Code node stays fast.

## 3.146.3

### Fixed

- **Two more ignored import switches fail loudly:** `-AllowMissingCredentialBindings` and `-CredentialExportDir` on the n8n import script were accepted and ignored, because only an old preflight that nothing called read them. Both now stop with `N8N_POLICY_VALIDATION_FAILED` before any Docker call, and the old preflight, its credential-binding export and the helpers only they used are removed. A test checks that every function in the import script is called.
- **The PowerShell 5.1 count check sees more call shapes:** besides a bare call, it now finds a counted helper result assigned through `( ... )`, `$( ... )` or `&`, to a `$script:` variable, or after other code on the line. `[array]` casts and `(...) + text` stay accepted.
- **Partly run-time URL hosts are checked again:** a host built partly at run time, by `{{ ... }}` or by a template literal's `${...}` (`https://${tenant}.private-host/api`, `https://private-host{{ $json.path }}`, also in Code nodes and in expression template literals), is checked on what is left once every run-time part is dropped, so a private domain before or after a run-time part is found. A `${ ... }` holding a space, a call or a quote (`${ sub }`, `${$('Config').item.json.sub}`) is read as one piece, and what it holds is checked on its own. A host with no letter or digit left still passes, and so does one whose literal part is an allowed host.
- **Expressions are read past regex literals and comments:** an apostrophe inside a regex literal or a comment no longer hides a later URL in the same expression, and a URL written in a comment inside an expression is checked too.
- **An email ends where the script changes:** an allowed address followed straight by letters of another script (an address at an allowed domain followed by Japanese text) is no longer flagged. The cut is not used when the text cut off, with what follows it, runs on through local-part characters into an `@` or a fullwidth `＠`, because then it starts another address. Any other address is checked as before.

## 3.146.2

### Changed

- **DESIGN.md reference follows the current upstream spec:** the `frontend-art-direction` DESIGN.md contract reference now says tokens can sit in front matter, in fenced `yaml` blocks inside sections, or both, that all blocks merge into one token tree and that a top-level key defined twice is an error. It adds the 10-section order, `motion` tokens (`duration`, `delay` and `timingFunction`) with reduced-motion guidance, and the prose-only Voice & Content Strategy section. The upstream pin moves to `google-labs-code/design.md` 679d301 (Apache-2.0, unchanged), and the source-watch cursor moves there too. Toolkit still adds no upstream CLI or package tooling.

## 3.146.1

### Fixed

- **One early import blocker now stops the import on Windows PowerShell 5.1:** the n8n import helper's early target check returned a single blocker as a lone object, which has no `Count` on Windows PowerShell 5.1, so the check let the run continue. A workflow whose saved local identity no longer existed could then fall back to a same-name workflow. Every counted or indexed result from a helper function is now wrapped as a list, which also fixes the live workflow count and the skipped-archived number in export with one live workflow. A test checks the helper scripts for the unwrapped pattern, and Windows CI runs every early-blocker case under Windows PowerShell 5.1.
- **The n8n workflow validator sees more personal data:** a URL written as a quoted text value inside an expression (`{{ 'https://host/path' }}`) is now checked, while a host built at run time (`{{ ... }}` or a template literal's `${...}`) still is not. Email addresses with letters from any script are now matched, and an allowed email domain is compared in normalised form, so a look-alike domain never passes as an allowed one. Findings still name the place, never the value.
- **Unused import switches fail loudly:** `-RequireConfirmation` and `-SkipCredentialBindingRefresh` on the import script were accepted and ignored; both now stop with `N8N_POLICY_VALIDATION_FAILED` before any Docker call. Confirmation before an import belongs to the sync menu's own `-RequireConfirmation`.
- **AllLive export follows the folder's naming:** a new file uses `<name>.workflow.json` when every existing root workflow file does, and joins words with `_` when the folder does, instead of always writing `<name>.json`. Name clashes compare full file names.
- **Dry-run staging is documented:** the import README says a dry run stages a credential-metadata helper in the container's `-ContainerDir` (default `/tmp`) and removes it before it reports.

## 3.146.0 (Toolkit's own repository drops its rule copies)

### Changed

- **No governed block in Toolkit's root `AGENTS.md`:** the installed Toolkit delivers the governed rules at session start here too, so the root file now holds only Toolkit's own rules, starting with "## This Repository". The Antigravity bootstrap in `.agents/rules/` is gone; Antigravity reads `AGENTS.md` itself. `CLAUDE.md` stays the one line `@AGENTS.md`.
- **Instruction sync:** `sync-agent-instruction-shims.cjs` no longer writes the governed block or the bootstrap into the root. Its check, and `--write`, now fail when root `AGENTS.md` carries any Toolkit block (even a broken marker) or the bootstrap comes back, so a stale branch cannot re-add them. The portable templates stay as they are.
- **Session start in a Toolkit checkout:** the note no longer compares root `AGENTS.md` with the managed template, which would have said to regenerate the block back in. `CLAUDE.md` is still compared with its template, and a newer checkout still says to refresh Toolkit.
- **Force-push guard:** a repository counts as governed by its working-tree `.github/toolkit-programme.json` saying `"governance": "enabled"` (even when the rest of it does not parse), alongside its governance state and the guard config. A leftover governed block alone no longer counts.
- **Version floor:** Toolkit's own binding now sets `min_toolkit` to 3.137.0, the first release with the new turn-on, the cleanup route and the session-start truncation fix, and the cleanup writes that floor too. A test keeps the cleanup's floor no newer than the Toolkit version.
- **Lists and docs:** the re-bump stamp list and the fallback audit drop the root block and the bootstrap, and the instructions playbook and bridge doc describe the hand-written root file.

## 3.145.2

### Fixed

- **Owed UAT stays on its own PR:** the programme graph's Waiting on cell, CURRENT's In progress line and the task page's PR GRAPH now name the PR an owed owner test was recorded on, found by matching the test's head against the task's PRs, instead of whichever PR the task tracks now. A UAT owed on a merged PR no longer moves to a newer replacement PR. A head that no known PR has shows as `UAT at <short head>` with no PR number. The refresh keeps the heads it has seen on each task's PRs (newest 20, never dropping the owed test's head) in the task's private part, which older Toolkit copies already accept, and writes only that key there, so the controller's own private notes are never overwritten.

## 3.145.1

### Fixed

- **A new repository's first sweeps say what to do:** a cloud sweep held only because the repository has no programme state yet (`PARENT_STATE_MISSING`) now warns "No programme state yet; setup on first sweep only." and names the step, `programme.cjs init-parent --apply --controller`, for the parent issue. Three such runs in a row turn the hourly gate red with the same words instead of pointing at a programme page that does not exist yet. Every other hold keeps its general text.
- **The require-cycle guard sees more requires:** it now follows `require(path.join(__dirname, ...))` and same-file path constants built that way, ignores comments, strings and regular expressions when finding requires, the CLI check and the exports line, and also scans the helper-script templates repositories copy and run. The test also checks its own lexer on every file: it fails when a string, regular expression, template, comment or brace is left unclosed, or when the lexed view of a file no longer compiles, so a misread token that would hide a file's requires turns the test red instead. Requires of a function argument or a computed root stay out of reach and are named in the test as the accepted remainder.

## 3.145.0

### Fixed

- **In-flight work shows NOW without a hand step:** an open pull request that claimed a programme task whose state recorded no pull request or branch only raised `PR_UNTRACKED`, so the task stayed `PLANNED` and the parent graph showed active work as LATER until a controller recorded it by hand. A refresh, the cloud sweep included, now records the one open pull request from a person's branch of the repository that claims the task (a GitHub closing link, `Refs`, `Completes`, `Closes`, `Fixes` or `Resolves` `#n` in its body, or, with no such line, its own PATH block): it writes the pull request, its branch and head, and moves a `PLANNED` task to `ACTIVE`, so the graph shows it NOW in the same pass. Two or more such pull requests, a pull request from a fork, a bot or a generated branch, a finished or retired task, and a pass whose discovery is incomplete write nothing and leave a `PR_UNTRACKED` finding that names the pull requests and the reason. The write goes through the guarded state write and is held when the task's record changed after planning; it never touches gate, review, UAT, close or assignment fields. While no gate return, review or UAT is bound to a recorded head, a later push moves the recorded head with it, so the push raises no `PR_HEAD_MOVED`. A tracked pull request that closed or merged still moves to the one newer open pull request that claims the task, now also through its PATH block.

### Added

- **Stale pins are loud:** in a governed repository whose cloud workflow copies (the sweep, its gate and the test shards copies) are pinned to an older Toolkit commit, the governance check only noted it, so the repository's cloud sweep kept running old Toolkit code unseen. Each session start on a computer, in Claude Code and Codex, now names every such copy in one stale-pins note with the refresh command, `node repo/scripts/toolkit-cloud-workflows.cjs --repo <repo>`, to run from a Toolkit checkout on the latest main and land through a pull request. It names the command only when this computer's Toolkit checkout is on main and already contains every pin; a newer pin or a checkout off main gets a note to update the checkout first, because a refresh from it would roll the copies back.

## 3.144.0 (work in batches)

### Changed

- Work now moves from Later to Now in batches. Lanes finish the Now batch first (fixes, then reviews, then other steps), then the controller reads all of Later and picks the next batch: the highest priority tier first, then the quickest tasks, at most 6 PRs and one large task. A tail guard stops one slow task from holding the next batch. `CONTROLLER.md` "Work queue" and the delivery contract's new "Work in batches" part say the same rule; the delivery contract defines the priority tiers (P0 to P3), sizes (S, M, L), when a batch is done, lane order, parking and jumps.
- The `order` field's description says how the controller sets it: Later reads priority tier, then size, with the picked batch first.

### Added

- The reconciler raises a new work-queue finding, `BATCH_NEXT`, on the programme parent when the graph has a Later task and no Now task needs a gate lane, after one quiet hour (only the first raise waits, so a routine task write never drops a dispose). A Now task needs none while it waits on the owner, its open PR passed review at its current head with no red required check, every PR on it has merged or closed, or it has been still for a day (the tail guard). Like the other work-queue findings it is answered by acting or a dispose, never acknowledged, and it clears by itself once a task takes a lane. It reaches the session-start attention line, `programme.cjs attention` and the Projects hourly nudge's `WORK QUEUE` prefix.
- The Projects hourly nudge lists the graph's Later rows as queued work only once `BATCH_NEXT` says no task in progress needs a lane, and works project memory's queue the same way.

## 3.143.0

### Fixed

- **The issue closure check proves a merge train is a train:** a merged train's `OWNER_TEST_NEEDED` line releases an issue its members answer for only when the train's own commits are merges of member heads (each row's pull request merged at that head, never the train itself), catch-up merges of main, eject reverts that exactly undo an earlier boarding, and a last version-only bump, read from GitHub. A pull request that pastes a train table over a merge of a sibling branch (even one that lists the sibling's head as a row), or adds a commit of its own, keeps the issue held.

## 3.142.0 (store save recovers from a failed push)

### Changed

- `toolkit store` save, move and merge-branch no longer strand the store checkout after a failed push. A push is tried up to 4 times with waits of 2, 4 and 8 seconds; before each retry the store is read first, so a push that landed is never sent twice, and a store that moved is merged with a merge commit. After the last try the commit stays in the checkout, and running the same save again checks it and pushes it.
- Commits the store lacks, whether kept by a failed push, made by hand or made by a race merge, are checked again right before every push: every blob and every commit message is secret-scanned, and each change may only add, change or exactly rename plain files inside the store folders. A commit that fails is named and never pushed.
- A race merge that conflicts is cancelled and made again keeping both versions: the store's copy stays in place and ours is saved under `evidence/store-conflicts/`. No step leaves a half-done merge, and `sync` cancels one an older run left, keeping every commit.
- The `--message` text is secret-scanned before anything is committed.
- No store refusal points at a raw push, a reset or a hand merge any more.

## 3.141.1

### Changed

- **Projects coordinator reads a thread's result in full before resolving it:** a wake preview can cut the end of a thread's final message, and a thread was once resolved from such a preview, losing the report paths and a follow-up item in its tail. Reading the final message in full (`full_bodies`, never a preview or summary) and acting on or recording every item in it is now a condition of resolving a thread, in the instructions block line, the skill's resolve conditions and read rule, the hourly nudge's thread read and resolve candidates, and the `RESOLVE DUE` step. Wording in the block and skill was tightened elsewhere to stay within their byte budgets, with no rule dropped from the skill; the block's "End finished Remote Control sessions" line now lives only in the skill, beside the resolve rule.

### Fixed

- **Superseded pull requests:** a programme task kept tracking the first pull request it found, even after that pull request closed unmerged and a replacement took its place, so the G1 acceptance check read the dead pull request's head (`EVIDENCE_STALE`) and the close list never offered the task. A refresh now moves a task's tracked pull request only to a newer pull request that claims the task, through a GitHub closing link or `Refs`, `Completes`, `Closes`, `Fixes` or `Resolves` with the task's number in its own body. When the tracked pull request closed unmerged, the task follows the one such open pull request, or else the newest such merged one; when it merged and the task is still open, the task follows the one such open pull request, so a later slice or rebuild is tracked too. A mention without a keyword, an older pull request, two or more such open pull requests and a retired task never move it, a finished task only moves from a closed pull request to a merged one, and a replacement that cannot be read back in the state it was chosen in leaves the task's PR discovery incomplete with the old pull request kept. Each move appears in the pass's planned effects and its JSON report.

## 3.141.0 (design data refresh)

### Fixed

- **Task auto-merge in Claude Projects cloud threads:** every cloud Projects thread was forced Off for task auto-merge, so a train with the repository's switch at `after-gates` still needed the owner's card tap. The host writes a thread's session context as the opening record of its session transcript, marked meta, and never submits it as a prompt, so the hook that should have recorded the project line never saw it. The merge hold now reads the `- Task auto-merge` project line at merge time from that record: only the first main-thread user entry, only when it is marked meta, belongs to this session and starts with the session context. A typed first prompt, a later wake carrying a context, tool output, another session's transcript and a missing or unreadable transcript all still force Off. The prompt-based switch store, which was never written on the real host, is removed, and the gate route check and the merge hold now share one read-only transcript head reader. Tests use the host's real transcript shape.

### Changed

- **Design data:** The design-system generator's 28 CSV files now match upstream `nextlevelbuilder/ui-ux-pro-max-skill` at `0e8d408`, byte for byte, and every lock pin is the real upstream blob, so the old line-ending-only pins are gone.
- **Status filter:** Only rows upstream marks `active` rank in style and stack searches, so deprecated and supplemental styles never lead a recommendation. A stack query naming a legacy or deprecated generation still finds that stack's deprecated rows.
- **Right-to-left:** A recommended style now carries upstream's `rtl_level`, shown in the Markdown output too.

### Added

- **Source-lock refresh:** `repo/scripts/refresh-source-lock.cjs` turns a reviewed source-watch notice into a one-command refresh of an active source lock: it copies exact files, moves pins, lists new upstream files as excluded and refuses while an adapted file needs porting by hand.
- **Escape list:** `repo/scripts/toolkit-escape-ledger.cjs` keeps one line per bug found after merge in the private evidence store (`state/<owner>/<repo>/escapes.jsonl`, beside the repository's programme state): what broke, why the tests missed it, the kind of test that should have caught it, who found it, and the fix and test once they exist. `add` writes a line, `fix` fills the fix and test once, `check` validates the file and `group` prints counts per kind and the escapes with no test yet, never the text. The reader refuses anything outside its exact format, and any text holding a local path, a secret-shaped value, personal data or an AI footer.
- **Controller findings:** a bug found after merge now also gets its escape-list line the same turn.

## 3.140.0 (stuck threads get a fresh successor)

### Fixed

- When Task Scheduler fails, `remove toolkit` now names the error inside its "could not be planned; nothing was removed" line, screened for anything secret-shaped, so a denial says what was denied. The message is PowerShell's first real error line, past the progress block Windows PowerShell can write first, which also makes a failed removal's reason readable.
- Setup's line about old Toolkit tasks now says plainly that `remove toolkit` uninstalls Toolkit from the computer after your OK, and that the old tasks go with it only once no app keeps Toolkit. The setup skill says the same.
- The 3.132.0 notes now say what an old Toolkit task really does when it fires: it finds its runner gone and exits with an error, then turns itself off after three such runs if Toolkit's record still matches it.
- **The programme sweep reads the newest result of a required check.** For each app that set the check, the newest run decides: an older failure no longer turns a check red once a newer run passed, and a newer failure or cancelled run is no longer hidden by an older pass. Each run's completion time and app ride in the same GraphQL read, with no extra requests. When either cannot be read, the earlier cautious rule applies.
- **The REST fallback for pull request checks can read green.** It now judges REST's lower-case states the way it judges GraphQL's, so a passing check read over REST no longer stays pending.
- **A sweep stopped in planning whose save finds the state branch busy now says it saved nothing.** The lease keeps the stop and the changed-since bookmark for the next pass, which reports it.
- **Stop-parsing word no longer hides a pull request from the attribution check:** PowerShell's `--%` word, unquoted, is dropped before the attribution, push and credential checks read a command, so `gh --% pr create` with an AI trailer is refused like `gh pr create`, and the Claude Code hook's fallback screen matches it too. A quoted `'--%'` stays an argument that gh refuses.
- **Backslash quoting no longer hides a push where PowerShell may run it:** bash reads `\"` as an escaped quote and PowerShell as a backslash and a quote, so `echo "a\" ; git push --force ...` hides the push from bash but runs it in PowerShell. The force-push, evidence-store push and credential checks now also read a line with a backslash as PowerShell does, on Claude Code's PowerShell tool and every Codex shell call; Claude Code's Bash tool keeps the bash reading alone.
- **Daily check-in plugin baseline uses the copy's sync time:** step 10 now measures plugin lag against main as it was when the host last synced the account's plugins, instead of the check-in session's start. A home thread can live for days while its container re-syncs the copy, so the old baseline could hide a real lag. The sync time is the modification time of the host's `manifest.json` beside the copy, which the host rewrites at every container start even when nothing changed; the copy folder's own birth time is only a lower bound, because an unchanged copy keeps its folder from an earlier start, and synced files carry a 1980 file time, so a file's own time is never used. Copies are found by name prefix, since the host can rename one (for example `ai-agent-toolkit~g2`). With several copies the newest sync time wins and each other copy is listed with its version and sync time; with no valid sync time the check compares with main today and says so. The lag age is measured up to the sync time, so a copy synced moments before the account caught up is not reported as more than a day behind. The pinned report now reads "pinned copy synced at <time>", and the state record keeps the sync time.

### Changed

- The old Windows task cleaner now has a fixed end: it goes in the first Toolkit release on or after 1 March 2027.
- Tests now cover the task record's own guards (secret screening, the file's mode, path and stop-time checks, and the refusal to rewrite a record it could not read), and a hand edit made only in a task's exported XML, which is planned as changed and kept.
- The contract is the one record of skill classes: the Skill Safety Matrix Packaging table and the Antigravity copier's Toolkit-only list follow it, and validation fails on any mismatch. `repository-agent-rules` and `toolkit-playbooks` are now Toolkit's own, so the Antigravity portable copy leaves them out; setup removes Toolkit's earlier global copies of them.
- **Hourly nudge default tier:** the hourly nudge now defaults to the mid tier (Sonnet on Claude) instead of small, because the small tier missed threads in its lane sweep. A stored nudge prompt keeps its own tier until it is swapped.
- **Task kind check:** `toolkit-projects-tasks.cjs --check` now reads a pointer that loads another task kind as malformed, instead of relying on a tier mismatch to catch it.

### Added

- Every skill now has one class in `repo/contracts/skill-publication.json`: portable (works anywhere) or Toolkit's own (runs Toolkit itself). The skill portability audit fails when a portable skill picks up a new Toolkit word, or names an agent app without a written reason; mentions already there sit in a baseline that only shrinks, checked against the change's base commit.
- The README splits the skill table into portable skills and Toolkit's own skills, and the audit keeps each skill in its class's table.
- **Stuck threads get a fresh successor:** the Projects hourly nudge now runs `repo/scripts/toolkit-projects-stuck.cjs` every run (step 4a) on what it read: every `list_threads` page, each unresolved work thread and each Remote Control lane's status. A thread is stuck when its Remote Control session ended, or is not connected or served with the session quiet 10 minutes or more while its device is reachable, or when it was failed, stopped or idle while owing work and did nothing of its own after the coordinator's message. A failed or stopped thread gets a continue message first, because a usage-limit or API-error cut-off leaves that state and such threads continue on one message. A working thread, one whose run left output in the last 45 minutes, and one waiting on something recorded (an open owner card, CI, a gate or review) are never stuck; a working thread quiet past twice its expected time goes to the owner instead. The report carries `STUCK THREADS`, `STUCK FOR OWNER` and `STUCK CHECK FAILED` prefixes, and a cut-off thread scan reads `THREAD SCAN INCOMPLETE`.
- **The coordinator starts the successor itself:** `Successors for stuck threads` in the Projects skill's periodic-runs reference covers the re-check, the successor brief (the old brief with its gate route, the pushed state and a stop when the branch moved), a fresh Remote Control session for Remote Control lanes, the "superseded" message to the old thread and a ledger (`successors.json`) that holds each lane to one successor in 2 hours. A parked Remote Control lane now gets a successor before the owner is asked to type in it.

## 3.139.1

### Fixed

- **Source-watch notices never merge on the standing answer:** a pull request that changes the source-watch notice report (`repo/source-watch/reviews/**`) now waits for the owner's typed merge in the task auto-merge check, and the whole `repo/source-watch/**` folder is in the RISKY tier. A notice closes unmerged once it is triaged, but the report was a LIGHT `.md` file outside the merge-authority list, so one UAT line could have made a notice eligible to merge.

### Changed

- The ui-ux-pro-max reviewed-through cursor moves to upstream `b6a7900`. The upstream commits in that range change the upstream CLI asset sync, its CI path filter, upstream tests, a gallery copy of an already tracked data file, the excluded README, and the adapted `design_system.py`, which gains a preview page writer and design token export. Toolkit's adapted generator is a smaller local-only subset with none of those writers, so nothing is adapted now; no exact-copy data file or licence changed, and the earlier recommendation of a separate data refresh stands.

## 3.139.0

### Changed

- **Evidence store kinds are stated plainly:** a programme file whose store is missing, or names a kind other than `github` (a folder, a drive, `none`), is refused with one message that says governance keeps its state in a private GitHub repository, that a folder or drive can hold evidence copies only, and that without such a store governance stays off. It replaces the terse "not supported (supported: github)" line and the store-field errors that followed it. Only a plain kind word is echoed. Governance still reads such a file as an error, never as on.
- **How To Use** has an Evidence Store part: when a store is needed (only while governance is on), a table of store kinds with and without governance, and three limits (same owner only, a shared store is shared trust, folders and drives hold copies only). The `toolkit-setup` skill points to it.
- **Gate and global rules:** with governance off, progress and decisions go in the pull request and the evidence store, if any, and review rounds and long evidence go to the evidence store, if any, so a repository with no store is no longer told to use one.
- Gate route check: the per-launch `Route override:` brief line is retired, so every gate runs on its stack-registry pin. A gate brief that still carries the line is refused with a plain reason, and an old route stamp carrying ` override=` reads off its pin, so the merge train finder never boards it. The controller roles page, the Projects skill launch rule and the merge train notes drop the override wording.

### Fixed

- Merge card on the first try: the merge hold's refusal now leads with Toolkit's merge card and tells the agent to ask no merge question of its own, with the typed line kept as the fallback. In a chat where the card counts and task auto-merge is off, an agent-written question card that asks to merge a named pull request is refused before the owner sees it; the refusal says to run the merge only if the user asked for it, so one tap merges. Questions about already-merged pull requests, merge trains and merges of issues, steps or branches are not refused. The tap receipt names the merge card. The review playbook says that running the merge is the ask.
- **Logged acceptance clears the closed-without-acceptance finding:** refresh no longer raises `CLOSED_WITHOUT_ACCEPTANCE` for a completed close whose controller-logged review `PASSED` has passing verdicts at the tracked PR head (with no head tracked, the newest verdict) and whose UAT is `NOT_REQUIRED`, `PASSED` or `UAT_RETAINED` at that head. Before, only an accepted G1 or G2 gate counted, so a disposed finding came back as new whenever the attention list's size cap evicted the disposal.

## 3.138.0 (usage reader)

### Changed

- **Retired `schedule_folder` leaves bindings:** every binding writer now drops this retired programme-file key, which nothing reads. That covers a governance turn-on or refresh proposal, a task auto-merge or merge-train switch pull request, a parallel CI shards answer and the instruction-copies cleanup. A switch, shards or cleanup change keeps the file's own layout, so its diff shows one extra removed line, and its pull request text or preview names it. A binding that still carries the key stays valid. This repository's own programme file no longer carries it.
- **Report-only lines name who acts:** the CI check-up records each dropped item with its reason; the daily PASS/WARN/FAIL rollup in the secure CI/CD prompt, status template, self-hosted service and managed foundation skills names the owner as reader, the chosen alert channel and same-day action on a FAIL or a WARN three days running; skill product review baselines name who clears each finding and by when; agent cost control gaps are fixed the same turn or handed on with a due date; temporary resources are removed by their cleanup owner by the end date; the controller acts on a governed repository's startup note the same turn, refreshing Toolkit first when the note names a newer one.
- **Owed Toolkit checks have an owner:** the yearly hook review and the Codex nested-cell re-measure are fixed rows of the controller's release-batch real-host smoke, residual hosts live in the release brief's host matrix, and the controller runs the host drift review when due and picks up source-watch notification pull requests on its periodic run.

### Added

- `repo/scripts/toolkit-usage-report.cjs`: reads Claude Code and Codex session transcripts and writes one JSON report of token and tool counts per session, so the runs that use up usage limits can be measured before anything is changed to save them. Per session it gives the models, first and last activity, model turns (helper turns among them), input, cache-write, cache-read and output tokens, the cache hit share, tool calls by name, repeat reads of one file, shell sleeps, wake-ups scheduled, helpers started and a run type (hourly, daily, weekly, coordinator, G0, G1, G2, merge train or other), plus totals per run type. A reply Claude Code writes as several lines counts once, and a repeated Codex token count is skipped. The report never holds prompt, reply, thinking, tool or file text: file paths become ids that match only within one report, and a report that would hold anything shaped like a secret is refused and not written.

### Fixed

- The reconciler skill again says how to run the standalone decision-trace audit, which flags it takes and what it fails on, and its script header no longer claims the reconcile pass runs it.
- The reconciler skill now names where an initial nonblocking review finding is recorded: its area's open follow-up child issue.
- The plain-text check's starting baseline leaves out findings in file names it cannot store (`:`, `\` or control characters) and says how many, so the next run fails on those findings instead of failing to read the baseline.
- `--migrate-baseline` runs even while the check is switched off, says so, and reminds you that git history still holds the old text, so a real token stored there needs revoking. Running it on a baseline that already uses fingerprints says nothing changed.
- The old baseline format notice says "old format" instead of "v1", and the installer prints it when it keeps such a baseline, not only on `--check`.
- Success lines say "1 entry", not "1 entries", and the Toolkit's own plain-text check names a bad option or missing value instead of a vague error.
- In a Toolkit checkout, the personal-data guard installer warns about a leftover plain-text check copy under `.github/scripts/` and `--check` reports it as drift, as it already did for a leftover guard copy.
- **Merge trains re-read each member's UAT line:** `toolkit-merge-train.cjs land` now reads each member's live pull request body and refuses when the auto-merge check calls its `UAT:` line missing or invalid, or when the manifest records `NOT_REQUIRED` or `PASSED` while the body says `OWNER_TEST_NEEDED`. A stale or hand-built manifest can no longer drop an owner's test at merge; a stricter manifest line still lands and keeps the test owed. A `--live` member entry with no body is refused, never read as `NOT_REQUIRED`.
- **The train finder says why a UAT line fails:** its skip reason now ends in `(missing)` or `(invalid: <why>)`.
- **PR sweeps flag invalid UAT lines:** the Projects hourly and daily PR sweeps now flag `invalid UAT verdict` as well as `missing UAT verdict`, judged by the auto-merge check rather than by a line starting `UAT: `.
- The n8n workflow validator helper's Pinecone pattern line ends in CRLF like the lines around it.

## 3.137.1

### Fixed

- **Source-watch reports keep old trackers as history:** a test now pins that both report builders (third-party source updates and advisory targets) show a review cursor's tracker only under the "Tracker at last review (history; find the current owner at triage)" label, so a later edit cannot quietly present a closed task as the current owner.
- The host-change review template now routes each finding to the smallest open task that owns that area now and cites closed or retired tasks only as history, and the source-watch README says a new or advanced cursor names the open task that owns the follow-up.

## 3.137.0 (governance question bank shows once)

### Fixed

- **Governed rules could be cut off at session start:** Claude Code keeps a session-start text only up to 10,000 characters and shows a 2,000-character preview of a longer one, and the governed rules come last. A cloud session started above 12 or more enabled repositories, or a computer with many failed `Checkpoint:` lines, could pass that limit and lose the rules. The text now always stays within 10,000 bytes: failed `Checkpoint:` lines past what fits are counted instead of listed, and in a cloud session the last repositories' state lines shrink to their state word, then are counted, so the rules and the names of the repositories they bind stay whole. Tests pin the limit.
- `programme.cjs mark-archive` keeps every repeated `--remove`, where it silently kept only the last one; any other option given twice is now refused instead of replaced.
- The programme reconciler's README and skill no longer describe a Programme Graph PR column the graph dropped, and say that agents mark notes for archiving through a holder order's `mark-archive` write.
- **Curly quotes in a bank answer:** the tool gate no longer counts a bank answer command that holds a curly quote as the exact answer command, because PowerShell reads curly quotes as quotes, so such a line could run a second command after the answer. The command is refused instead.
- **Refused bank replies:** a bank reply that is not in the exact form now says what makes it exact (its own line, its live ticket, and no curly quote, straight double quote, `$`, backtick or `%` in the answer), instead of the general "only the user answers" refusal, so the agent sends it again rather than telling the owner it cannot be sent.
- **Test time budget after a re-run:** the CI test duration check now counts only the newest run attempt of each shard, as the shard check does, so re-running a shard that ran slow once can clear it.

### Added

- **Governance question bank permission lines:** `toolkit permissions` now prints the governance question bank as two exact Claude Code lines in the computer block, so the owner clicks Allow once (for the Update in the bank's permissions row, or the `--apply` command) instead of on every `toolkit governance` run, auto mode included. One line is `toolkit-governance.cjs setup`, which shows the bank. The other is `toolkit-governance.cjs setup --answers *`, which sends the owner's reply and writes nothing without that reply's live one-use ticket. `refresh`, `--json` and every other governance subcommand still ask, and Codex gets a prompt rule for the bank. The lines name the managed checkout's path, like every computer line.

### Changed

- **Bank once:** `toolkit governance` shows its question bank once. A reply that cannot be used (unread, an unknown row, a status row, two choices for one row) now gets one line saying what was wrong and "Reply again", never the bank again, and the owner's next own message still answers the same bank with a new one-use ticket. In the owner's own terminal the same line is printed and the question asked again.
- **Changed state:** when the governance state changed between showing the bank and the reply, only the rows that changed are named, with their new state and recommendation, and the next reply answers the bank as it is now. Only a bank whose rows were added or taken away needs `toolkit governance` again.
- **Explain:** a reply of `explain 1.4` prints the full text of that row and keeps the bank open for the answer.
- **One Agents line:** every output after an answer, results and errors alike, ends with one line for the agent: show the lines above exactly as printed, add nothing, post no card, run no command shown and never show the bank again unless the owner types `toolkit governance`. The agent sends anything that may answer the bank as it is, and Toolkit checks it, instead of asking its own question or showing the bank again.
- **Shorter bank:** after the table come only the Turn on line where it applies and one reply line. The shards question and minutes moved into `explain 1.4`, with the minutes in short in the row's Current cell, and the permissions note is in that row's own text.
- **Fixed row numbers:** each governance row keeps its number from run to run, and status rows sit in the table under theirs (1.5 Evidence store, 1.6 Governance App, 1.7 Parent issue, 1.8 Required checks, 1.9 Repository visibility). A row that does not apply leaves its number free, and answering a status row says it has nothing to answer. The heading counts questions and status rows apart. `setup toolkit`'s bank is unchanged.
- **Stable command path:** governance commands shown to the owner or an agent name the managed Toolkit checkout when this computer records one, not the desktop app's plugin copy, whose path changes with each update. The tool gate accepts the bank answer command from either copy, exactly.
- **No stray line:** a reply that leaves parallel CI shards out, or answers not now, no longer prints a "not now" line.
- **Open pull requests read again:** the bank reads the open governance pull requests again before it runs, so a turn-on pull request closed outside Toolkit no longer holds the next turn-on with a misleading "not ready" line. When one is still open, the answer names it to merge or close and prepares no second one. A failed turn-on no longer prints a line telling the agent to show the bank again, and a reply the tool gate cannot count tells the owner they can type `toolkit governance`, instead of the agent showing the bank.
- **Store reuse:** a test pins that a new repository with an evidence store already found recommends keeping it, with a new private store only the other choice.

## 3.136.1

### Fixed

- **Programme graph current step:** while a task's gate is assigned or active and not blocked, the parent graph's Waiting on cell names that gate first and shows any owner test still owed after it (`G1, then Owner: UAT on PR #<n>`), instead of showing the owner test as the current step. CURRENT's In progress line ends `then your UAT on PR #<n>` in that case. A submitted, interrupted or finished gate, a blocked task or an owner decision keep the old order.

## 3.136.0

### Fixed

- **Merge trains never undo main:** `verify` (and so `land`) now refuses a merge train whose tree differs from a fresh build of its current members on main, and `catchup` and `eject` check their own result the same way, leaving the train as it was on a difference. An eject revert keeps removing its content through later merges, so a change that reached main another way (the ejected member landing alone, a pull request built on it, or an identical change from another pull request) could be deleted when a green train landed. The check compares results, so every such route is closed for a merge onto the main it checked; a refused train is rebuilt on main.

### Changed

- **Governed default branches require branches to be up to date:** the ruleset Toolkit writes now requires a branch to hold the default branch's latest commit before it merges, and `toolkit governance check` reports a default branch that does not require it (`PROTECTION_UP_TO_DATE`), which `migrate` offers to fix with that ruleset. A check that passed at the head then still holds for the merge, which closes the gap between a merge train's `land` and its merge.

## 3.135.0 (cleanup route for Toolkit instruction copies)

### Added

- `repo/scripts/toolkit-governance-cleanup.cjs`: in a repository whose governance is on, it previews and then (with `--write`) removes the Toolkit instruction copies older setups wrote: the governed block (keeping every byte outside the markers), the Antigravity bootstrap, Toolkit playbook copies, and a one-line `CLAUDE.md` when `AGENTS.md` has nothing of its own left. It sets `min_toolkit` in the programme file, keeping that file's own layout so the pull request shows one changed line, and never runs git; the owner merges the one pull request. It refuses a version 1 programme file, which cannot carry `min_toolkit`, and a Toolkit source checkout, whose copies are removed by hand, and holds while a pinned cloud sweep copy runs a Toolkit that does not know `min_toolkit` (the bank shows that as a status line). A governed block edited by hand is named in the preview.
- `refresh governance` asks about a governed repository's instruction copies as one bank row; Keep current is recommended, and only the owner's Clean up answer runs the cleanup in the working tree.
- `min_toolkit` binding key: a Toolkit copy older than it reads the binding as ERROR and says to update Toolkit.
- `repo/contracts/agent-rules/playbook-history.json`: hashes of every playbook version Toolkit shipped, retired names included, so a repository's older copies are recognised.

### Changed

- The leftover scan now covers repositories whose governance is on: only the instruction copies are listed there, and its checks and workflow copies are kept. A playbook matching any earlier Toolkit copy is listed. A one-line `CLAUDE.md` that loads the repository's own `AGENTS.md` rules is kept.
- The session-start preflight names a governed-rules copy as a leftover instead of asking to refresh it. Where governance is on it says removal is the owner's Clean up answer in `refresh governance`; elsewhere it names the leftover scan. Neither asks anything of the current task. A note with both a leftover copy and differing checks names both, instead of reporting broken markers.
- The n8n router no longer offers "install `AGENTS.md` with `repository-agent-rules`".

## 3.134.0

### Changed

- **Task pages follow page layout v2:** PATH, then TASK (`## WHY` with `### PROBLEM`, `### FIX` and `### IF WE SKIP`, then `## DONE WHEN` with its `**Not in scope:**` label), then `# PLAN` as a part of its own, then the PR GRAPH, then AGENT CONTEXT, then the hand-written text. The `# More` heading is gone: hand-written text sits under the generated blocks with its own Title Case headings. The `###` parts are read only inside `## WHY`, so a new page filed with `## WHY`, `## DONE WHEN` and `# PLAN` lays out on its first pass and a `### Fix` written inside PLAN stays there. New pages have no WHAT (the problem and the fix say it); a page that still has one keeps its words as `## WHAT` at the top of TASK. Pages an earlier Toolkit laid out are redrawn once, with a copy saved first, as before.
- **The PR GRAPH names each PR's task:** its columns are PR Task (the PR's title, cut to 60 characters so long titles cannot fill the page's budget, and drawn as code so a title forms no link, mention or reference), PR #, Status and Merged SHA. The tracked PR's Status cell carries the task's gate and, while the owner's test is owed, `UAT owed`. With no PR yet the graph reads `None yet` with the gate and any owed UAT (`None yet · G0 ACTIVE`); when the tracked PR is not among the rows shown, one `Task:` line under the graph carries them. Titles are never saved in the task state, so older Toolkit copies still read the store: a refresh pass reads them, and a pass that reads none keeps the titles the page already shows. A PR whose title is not read yet, or looks like a secret, shows `-`.
- **No STATUS line on task pages:** review, release, the next action and blockers are in the task's handover file, which the task's AGENT CONTEXT line now links first (`Handover: [handover file](…) · Decisions: …`) when the binding names a GitHub store. The task status and the exact UAT state stay in one hidden line in the block, so frozen closed pages and the issue-closure guard read them as before, and STATUS lines older pages still carry keep counting for that guard. A task kept open on purpose shows its `Kept open: <reason> (since <time>)` line under the PR GRAPH.
- **Heading rule:** generated headings are in capitals and hand-written ones are in Title Case by convention. Only a hand-written heading below the generated blocks that reuses a generated name in capitals (such as `## PR GRAPH` or `# STATUS`) holds the page with `PAGE_LAYOUT_HELD`, naming the heading; it is never rewritten. Other headings in capitals, such as `# NOTES`, are left as written.
- **Rules:** the governed rules' programme tracking line now says each child's PR GRAPH shows each PR's SHA, gate and owed UAT, and its handover file the release and review.

## 3.133.0 (turn-on writes only what the repository needs; scripted review carry; gate route check and route stamps)

### Changed

- Turning governance on now opens one pull request with only the programme file and the Toolkit CI checks (the plain-text check, plus the dependency security files and cloud sweep copies where they apply). It no longer writes the governed block into `AGENTS.md`, a `CLAUDE.md` shim, the Antigravity bootstrap or the playbooks: the installed Toolkit gives every session the governed rules, and the playbooks ship as the `toolkit-playbooks` skill.
- A working tree is a prepared adoption when its programme file turns governance on; a governed block is no longer needed. A programme file that turns governance off is not taken as a prepared yes.
- The governance discovery list no longer offers to reuse or refresh a governed block. A block an older setup left is listed as no longer needed, and the CI checks the turn-on adds are listed.
- `repository-agent-rules` no longer installs or refreshes the governed block, the Antigravity bootstrap or playbook copies; it reports any it finds as leftovers and keeps the CI checks and the one-line `CLAUDE.md` shim.
- The programme reconciler's instructions and the docs that summarise them now say governed issue writes follow the merged programme file turning governance on (ENABLED), with or without a governed block in `AGENTS.md`.
- The session-start check of a governed repository's vendored Toolkit checks (the plain-text check and the personal-data guard) now runs when the repository carries no Toolkit block, so a stale or missing copy is still noted there. Only the checks are compared; the repository's own `AGENTS.md` and `CLAUDE.md` are left alone. When a newer Toolkit is on record on this computer, the note says the checks may come from that newer Toolkit and to refresh Toolkit, so an older copy never rewrites newer checks.
- The n8n router no longer offers to install `AGENTS.md` with `repository-agent-rules`, which no longer does that; it offers the adapter-only `AGENTS.md` or none.

### Merge trains

- **Scripted review carry:** three kinds of pull request now board a merge train with no fresh G2, each only inside an exact check (`repo/scripts/toolkit-review-carry.cjs`), with green required checks, one `Bump:` line, an accepted `UAT:` line and no footer or other personal data in the title or body. Anything else, or any doubt, still needs the normal G2.
  - **Body-only FAIL:** a G2 that failed a pull request only for its description adds `Carry: body-only uat=<state>` under its verdict's route stamp. Once the body is fixed, the same head boards on that verdict, as long as the body keeps that UAT state or makes it `OWNER_TEST_NEEDED`. A weaker UAT line needs a fresh G2.
  - **Shard-timing refresh:** the bot's `toolkit/shard-timings-*` pull request that changes only the shard manifest, and only its measured times and the files each named shard lists (its normal rebalance included). Budgets, every other key and every shard must stay as they were; the rest shard runs any file a named shard drops, and CI proves each file ran once. Its body now carries `UAT:` and `Bump: none` lines and names this route.
  - **Generated sync:** a pull request that changes only files the two instruction syncs write (each sync now lists them as `PROJECTED_OUTPUTS`): whole projected files, or managed blocks with the hand-written rest unchanged. Only where the Validate workflow runs both syncs' `--check` (the Toolkit repository), at the merge base and the head, since that check is what proves the generated text matches its sources; elsewhere it needs a G2.
- **RISKY keeps the owner's card:** the shard manifest and instruction files are RISKY, so a carried pull request of those still waits for the owner's merge card.
- **Wording-only docs:** a G2 brief with `Review class: wording-only` may run at high on the reviewer's pinned model, and the gate route check accepts it. `find` accepts that high stamp only when every changed file is a LIGHT `.md` file.
- **Rules:** the gate rules name the carry and the wording-only route.

### Gate routes

- **Gate route check:** the governance hook now refuses a G0, G1 or G2 session's state-changing tools while the host's own record (the hook input's effort, `CLAUDE_EFFORT`, and the model the CLI wrote to the session transcript) is off its stack-registry pin. The session can still post why it stopped. A session is a gate when a Toolkit launcher marked it or its brief has a `Gate:` line; a brief-declared gate also carries `Route: <profile> <member> <model>/<effort>`, where the member is a role name (`DISCOVERY`, `BUILDER`, or `REVIEWER` for the profile's one reviewer) or a reviewer id. A helper inside a G0 or G1 is checked against its helper pin, never the gate's.
- **Owner overrides:** a temporary owner change of a gate's model or effort is one brief line, `Route override: <member> <model>/<effort> owner=<rec N or cmsg id>`, for that launch only. Without the owner citation the registry pin stands.
- **Route stamps:** G0 plans, G1 pull request bodies and G2 verdicts carry one `Route:` stamp line: `host-verified`, `launcher-attested` (the host shows no record, so the launcher's Route line stands in) or `UNVERIFIED`. `node repo/scripts/toolkit-gate-route.cjs stamp` prints a session's own stamp, and the hook refuses a verdict or G1 body whose stamp is not the session's own. A verdict is read only as the first line of a posted comment, so reads and quotes of verdict lines go through.
- **Merge train acceptance:** `find` refuses a pull request whose G1 or G2 stamp is off its pin, and a RISKY one whose stamp is missing or `UNVERIFIED`.
- **Rules:** the roles and routes page, the gates page, the gate rules' route proof and the Projects controller skill's gate launch line say so; the Projects line now says to set the model and effort pin explicitly on every gate launch.

### Fixed

- **Hourly nudge PR owners on quiet runs:** step 5 now takes each open PR's owner from the thread list step 2b reads on every run, instead of step 2's list, which a quiet run skips. A thread that takes the PR step over because the run could not read GitHub pages the thread list itself.
- **Unowned evidence-store PRs:** the `PR UNOWNED` action keeps the owner's OK for closing a task-repository PR only. An evidence-store PR is merged or closed without asking, because the store is agent-managed with standing permission.
- **Other projects' outdated tasks are report only:** the platform changes a scheduled task's prompt only from the thread that task posts into, so the Toolkit project's daily check-in and its `PROJECT TASKS OUTDATED` action now name the project and task for the owner and never call `update_trigger` across projects. Each project's own coordinator swaps its own tasks when its own check-in reports `TASKS OUTDATED`.

## 3.132.0 (light CI after main moves; pull request body pre-flight; old scheduled-task code removed)

### Programme sweep

- **Busy tasks no longer stall the sweep:** a task with more than 100 closing references or cross-references now reads the rest of its PR links page by page (up to 1,000 a connection). Before, one such task made every pass incomplete, so the lease never recorded a finished pass, an earlier `PASS_STOPPED` never cleared and the task's PR history stopped updating. A pass that still cannot prove its read whole records `an incomplete read` as its reason instead of none.
- **Keep a merged task open on purpose:** `update --patch` with `{"private":{"keep_open":{"reason":"<why>"}}}` keeps a task whose PRs have all merged off the work queue's `TASK_MERGED_OPEN` while its merged PRs are the ones the mark was set over; a later merge brings the task back until the mark is set again with a new reason. The write stamps the time and the PRs it covers, and the task page's STATUS line shows `Kept open: <reason> (since <time>)`. Older Toolkit copies still read the document.
- **Null in an update patch:** `null` on a field a candidate, UAT or review must carry (such as `candidate.head`) now sets it to null instead of removing it, which could only end in a refused write. A refused state document now names its task.

### CI

- **Body edits stay light after main moves:** a pull request title or body edit used to rerun the whole Linux and Windows test matrix whenever `main` had moved since the last run, because the tested merge commit changed. The route job now also reuses an earlier run of the same head on an older base, but only when GitHub shows that run tested this head merged into a base commit today's base still contains, and the base moved no test file, shard manifest, workflow or dependency file. Only the newest run at the head that ran its tests can be reused: if it failed, the edit runs in full rather than reaching back to an older pass. The edit's run still checks the title, body and repository again. Any doubt runs in full.
- **The summary checks follow the choice:** the gate job's legs step names the tested commit it reused (`TESTED_COMMIT`), and both `--verify-ci` checks require exactly that commit.
- **Faster Toolkit validation:** the validator reads the topology policy once per run instead of once per checked review field, builds each retired-wording pattern once, and skips plain words when it looks for file paths. A full run takes about a quarter less time, which the copied-workspace tests feel on every case.
- **Topology tests split in two:** the copied-workspace topology tests took up to about 109 s of their 120 s budget on Windows. The retired-wording cases now run in their own file, so both halves run side by side well inside the budget.

### Pull request bodies

- **Pre-flight before every write:** `node repo/scripts/toolkit-pr-body.cjs --body-file <draft> --title "<title>" --out <clean file>` removes every line holding an AI footer, a claude.ai session or project-thread link or the Projects attribution marker, then checks the cleaned body with the same personal-data guard CI runs, the UAT line rule and, in the Toolkit repository, the one `Bump:` line rule. In a repository with no guard config it uses a default with pull request text and AI attribution on and says so; a guard block whose report it cannot read counts as not ready. Builders run it before opening a pull request and before every body edit, so a body they write already passes the body checks instead of failing and costing a full run and a review round (a cloud create still gets the route's footer, which the update right after it removes).
- **Footer-free writes from the cloud:** the PR review and git completion playbooks now say to write pull request bodies with the GitHub connector, never cloud `gh`, and to read them back; the footer a cloud create still gets is cleaned once with the connector's update call.
- **Projects briefs:** every G1 brief asks for a body that passed the pre-flight; the merge card steps and the cloud hook parity table point at it.

### Removed

- Toolkit's Windows scheduled-task code is gone: the task runner and its retired stub, the task launcher, task health, `toolkit update scheduled task`, and the task planner, apply, start and adopt commands. The cloud has run these jobs since 3.111.0. An old Toolkit task that still fires on a computer now finds its runner gone and exits with an error; after three such runs it turns itself off, if Toolkit's record still matches it. Say `remove toolkit` to uninstall Toolkit from this computer after your OK; the old tasks go with it once no app keeps Toolkit.
- Setup's retired `--scheduled-task-update` and `--remove-toolkit-tasks` options are gone. Setup still prints one line when old Toolkit tasks are recorded on a Windows computer, pointing to `remove toolkit`.
- The permission ask rows for the old task commands are gone, since those commands no longer exist.

### Changed

- `remove toolkit` keeps a small legacy cleaner for old tasks. It removes a task only while it still carries Toolkit's marker (or the exact description an old launcher wrote when it disabled it) and still matches the definition Toolkit recorded. A task you made or that Toolkit only listed is never removed, and a Task Scheduler folder goes only when it is empty.
- The `schedule_folder` binding key is retired: it is still accepted, so a binding that carries it stays valid, and nothing reads it.

### Fixed

- **Governance post-merge finish ends on a by-hand check:** a security check only a person can make, such as a CodeQL setup Toolkit cannot place, and dependency auto-merge waiting for protection that needs a fix by hand, now end the finish with the owner's step instead of retrying it every session.
- **Clearer finish results:** a private repository on GitHub Free with no required checks names default-branch protection with what GitHub cannot enforce, not as a step; a write GitHub refuses keeps GitHub's answer in the reason, and a refusal for a non-admin account (forbidden) is held with the step to run `migrate` as an admin; the bank's required-checks row names the `migrate` step. A security read or write GitHub did not confirm, or a free setting Toolkit would still turn on, keeps being retried.
- **CodeQL read limits:** more workflow files than Toolkit reads, or more than one workflow with CodeQL steps it cannot place, is named as a by-hand check instead of an unread result.
- **Re-runs of the turn-on pull request:** a workflow someone else pushed to the turn-on branch stays; only Toolkit's marked copies and the shard list leave it. The read-back after an update waits briefly for GitHub to show the new head.

## 3.131.0

### Changed

- **Setup question 2.1 (Claude Code agents):** the Current cell now says what the choice does in plain words, for example `Gates: Toolkit helpers only; elsewhere one subagent layer`, instead of `Root only; subagent limit 1`. With broader native behaviour it says Toolkit repos still keep one subagent layer. It adds the Claude Code subagent limit only when that limit is not the one the choice expects (your own value, not set yet, unknown, or Toolkit's limit still set under broader native behaviour).
- **The programme page has three generated parts:** CURRENT, PROGRAMME GRAPH and AGENT CONTEXT, then the hand-written text. The DECISIONS block, which nothing read and which linked only the newest decision comment, is gone. A page that still has one reads as before and loses it on the next write, keeping the text around it byte for byte.
- **AGENT CONTEXT links the full decision index:** its Decisions part now links every top-level decision index comment on the parent, oldest first (`index`, or `index 1` to `index n`; a directory comment stands for its parts), before `programme.cjs trace <n>`. Bot and archive comments never count, as in the trace audit. The body itself therefore reaches every record an index lists, so hand-written index links on the page can later move to an archive comment without leaving records unlinked.
- **A faulty index comment costs only its own link:** an index comment on the parent that links in a loop, too deep or to too many pages is left out of the Decisions part, and the healthy ones stay linked, so their records stay reachable from the body. The pass names the faulty comment in a report-only `TRACE_INDEX_INVALID` finding with the step to fix it.
- **Re-runs update the open setup pull request:** answering the bank again while the turn-on pull request is open adds one commit with the new answers to the same branch, never a second pull request. Toolkit changes only its own turn-on branch.
- **Rendered from the managed checkout:** the turn-on and `toolkit governance check` render the cloud workflows with the managed Toolkit checkout's own installer, so a lagging plugin copy cannot render workflows that do not match their pinned commit.

### Added

- **Governance post-merge finish:** after the question bank's turn-on pull request is merged, the next session starts `toolkit-governance.cjs finish` in the background. It adds default-branch protection, the ruleset that blocks force pushes and the free dependency and security settings without asking again, and the following session shows the result once, built from what actually happened: what is on, what GitHub cannot enforce on a private repository on GitHub Free, and any step left for the owner (such as adding required checks to a fresh repository before protection can be added). Only a setting GitHub could not confirm keeps it pending, with the reason, and it is tried again later. The bank names these settings whenever Turn on is offered, not only when it is recommended.
- **One closing line for the turn-on:** the bank's setup pull request ends with a fixed summary (its link, what merging does, the files it holds, what finishes after the merge) and one line: "Merge <link>. Nothing else is needed from you."

### Removed

- **Shard timings `--fail-if-due`:** nothing used it; `--warn-if-due` stays.

### Fixed

- **Setup file wording:** the docs now say that an older Toolkit copy of the dependency auto-merge workflow is refreshed, instead of "existing files are never changed".

## 3.130.0 (periodic runs hand GitHub steps to a thread with the repos and recover skipped schedules)

### Fixed

- **A queued holder order could be filed twice or lose its receipts:** when the cloud sweep filed an order's result and read it back but then failed to take the order off the queue, the next run ran the order again. After the order's expiry that filed a completed order as both done and refused, or replaced a stopped result and its write receipts with a bare refusal; before expiry it replaced the receipts with "done earlier". Result files now name the commit that queued the order, and the next run finds the result for that same commit and only removes the file. The same order queued again comes with a new commit and still runs, so a stopped order continues from its refused write. The sweep also runs a pending file exactly as listed, read at the commit that queued it, so a file replaced mid-run never hides the replacement or gets a result for an order that did not run.
- A shard timing refresh pull request now ends with `UAT: NOT_REQUIRED` and `Bump: none` lines, so the auto-merge check accepts it and the merge train finder can board it once its review passes. Before, every such pull request needed both lines added by hand.

### Claude Projects

- **Added:** the hourly nudge and the daily check-in start their first line with `GITHUB STEPS OWED: <steps> | ` when a step could not read GitHub (the nudge's CI waits, PR sweep and programme sweep; the check-in's GitHub and checker steps), instead of only saying so.
- **Changed:** a coordinator without repo access no longer finishes a task run by relaying it: the same turn it hands every GitHub step of the run to a thread that has the repos, and writes `.done` only after that thread reports back (**GitHub steps need repo access** in the recurring-tasks reference, and the skill's **Every task run reaches the project chat** line).
- **Added:** the hourly nudge's PR step also reads each scheduled workflow's newest run and raises `SCHEDULE MISSED: <names> | ` when a scheduled time passed more than 30 minutes ago with no run since, because GitHub can skip a scheduled run. The coordinator re-reads the newest run, then has a thread with the repos start it by hand on the default branch only when the workflow stays inside the repository's own GitHub state or the owner approved it by name; anything else waits for the owner.

### Changed

- The Source Watch PR Notifier can now also be started by hand, on `main` only (a manual run on any other branch does nothing), so a skipped scheduled run can be recovered without waiting for the next schedule. A test now requires every scheduled workflow in the repository to take `workflow_dispatch`.
- The global rules' root-cause principle now also says to fix problems upstream: where it matters, the fix goes in the shared source that copies, prompts and later runs inherit, not a local patch. The global block's byte cap rises to 21,900 to hold it.

## 3.129.0 (Enter-only owner terminal steps)

### Added

- `repo/scripts/owner-terminal.cjs` is the one place Toolkit scripts print to, and confirm with, the owner's own terminal: a title line, a few `label: value` facts, at most one sentence wrapped to the window, and an OK or STOP line. Colour and markers show only on a terminal with `NO_COLOR` unset.
- Every owner confirmation is a fresh Enter, and Ctrl+C stops with nothing changed. The prompt drops anything typed or pasted before it and anything that arrives before the input has been quiet for a moment, and a pasted block never confirms, so the blank line at the end of a pasted command no longer answers it.
- The governance App setup command has a `--save both|variable|secret` step for an App made by hand: it saves the Client ID and the key file's key on the repository, reads both names back, and overwrites an App already there only with `--replace`, which `toolkit governance check` prints only on its replace route.

### Changed

- `toolkit permissions --apply` and `--remove`, the governance App setup, `toolkit governance disable` in a terminal, the `toolkit governance migrate` rulesets, `programme.cjs migrate-state --apply`, the setup RAM approval and the Codex configuration approval wait for Enter instead of a typed `apply`, `create`, `yes` or `approve`. Answer files and flags work as before.
- `toolkit env` remove, apply, connect, revoke and retire-codex-env wait for Enter when run in your own terminal; your agent still passes your chat yes or no on stdin. `toolkit env show` asks for Enter instead of the key's name. Typing a secret value stays hidden typed input.
- The governance App setup screen is a title, four facts and one sentence instead of two long paragraphs.
- The App's by-hand save commands are the setup command's `--save` step instead of long pasted PowerShell and shell lines that asked you to type `replace`.
- The global Development Principles say owner terminal steps are short and Enter-only.

## 3.128.2

### Fixed

- The `controller-bootstrap` skill description no longer contains angle brackets, so claude.ai syncs the marketplace without warnings for it; the takeover phrase now reads "you are taking over as controller for [repo]" there.
- Toolkit validation now fails any skill whose description contains `<` or `>`, since claude.ai rejects XML tags in skill descriptions and strips the angle brackets.

## 3.128.1

### Fixed

- **Owed UAT on the target task was not seen:** the issue closure check reads the UAT a task's generated programme status records, but it still looked for the older `- UAT: <state>; review:` line. Task pages now show the UAT as one part of the STATUS line (`... · UAT: PENDING · Review: ...`), so a closing word for a task still waiting on the owner's test was let through. The check now reads that part, still reads the older line on pages that carry it, and still ignores the same text outside the generated status block. The renderer names the check as a reader, so a later layout change updates both.

## 3.128.0 (the daily check-in offers the saved skill update; pages stay drawn and within budget)

### Claude Projects

- **Added:** the daily check-in reads the Version of the owner's saved claude.ai copy of the Projects controller skill and reports `SKILL CARD OUTDATED: saved <old>, main <new>` when it is older than the guidebook. The coordinator offers the update card the same turn with `propose_skills`, once per Version: a Version already offered, dismissed or refused is never offered again, and a refused card is never routed to hand upload. Threads and new chats load the saved copy, so it now stays current in every project, not only when someone remembers to offer a card.
- **Changed:** the check-in's purpose line and the skill's Daily check-in section say that where no agent can make an update (the plugin and the saved skill card), the coordinator guides the owner with the exact step.

### Changed

- The governance question bank asks the parallel CI shards question in the first bank too, not only once governance is on. A yes or never needs governance turned on in the same answer and joins the one turn-on pull request: the binding records `ci_shards`, and a yes adds a first `.github/toolkit-test-shards.json` and the two shard workflows to that pull request.
- The shards question recommends Yes when the last green CI run took 10 minutes or more, and keeps Not now when CI is faster or its time is unknown. Its "More on" line says when Yes is recommended and where Yes puts the list and workflows.
- In a governed repository, an answer that changes task auto-merge or merge trains and also answers the shards question makes one binding pull request with both, instead of holding the shards answer for the next refresh.
- The turn-on pull request renders the shard workflows from its own `ci_shards` answer, not from this computer's last read of the merged binding.
- The turn-on pull request also adds a `.github/dependabot.yml` and the dependency auto-merge workflow where they are missing, so governance does not start with its own security check failing. An existing file is never changed.
- From an app's plugin copy, which has no git, the cloud workflow copies and the shard readers check use the managed Toolkit checkout the bridge keeps current, so turning governance on from any app carries the copies.
- The cloud workflows installer reads the merged binding again before it uses the `ci_shards` answer, so a copy step run soon after the answer merged does not act on an older read.
- Shard Timings without the governance App stays green when a refresh is due and writes a warning naming the owner's step (`--warn-if-due`), because the App is optional.
- **Parent graph columns:** the graph is `Task | Child # | Status | Waiting on | Last Updated (SGT)`. The task name and its number are separate again, and the parent names no PRs (each task page lists every one). Status is `NOW · IN PROGRESS`, `NOW · QUEUED` for a task in progress whose state lists a blocker, `LATER` for every other open task (optional ones too), or `COMPLETED` and `RETIRED`.

### Fixed

- The minutes line says "1 runner minute", not "1 runner minutes".
- **Parent page never redrawn on a busy programme:** the sweep refused to write the parent whenever any comment landed on it during the pass, because a comment moves the issue's update time. A busy parent gets decision and merge records every few minutes, so pass after pass held with `BODY_MOVED` and the page kept an old layout. The page is now held only when its body itself changed; the next pass picks up anything a new comment changes.
- **`BLOCK_BEHIND` false alarms:** a task page drawn by an older Toolkit at the stored revision was reported as showing an older state. The check now compares the page's drawn state revision with the stored one, and only for pages in that pass.
- **`BODY_OVER_BUDGET` next step:** it now names a step that clears it on each kind of page: a `mark-archive` holder order on the parent or a task page, and the builder trimming the description to the CHANGE shape on a PR page.

### Added

- **Marked notes on task pages:** old notes under one `## Archive` line on an open task page leave it when the page is laid out. The whole page is saved to the private store first, and one `Archived notes: [page copy](...)` line links that copy.
- **`mark-archive` holder order write:** the only write to a page's hand-written text, so nobody edits a page by hand. It puts one `## Archive` line above a named line, or removes named link lines nothing on the page uses, on the parent or an open task page. It saves a copy of the page first, checks the result with the reader that will move the notes, and refuses on any change.
- **Handover link:** the parent's AGENT CONTEXT line links its handover file in the private store.

## 3.127.0 (the plugin delivers the governed rules)

### Added

- Session start gives the governed rules: in a repository whose merged binding is enabled, Claude Code's session-start context and Codex's session-start output carry the full governed rules from the installed Toolkit, tagged with its version, so the repository needs no copy of them in `AGENTS.md`. Disabled, undecided, unreadable and error states get none.
- Cloud sessions that start outside a repository, such as a Claude Projects thread in `/home/user`, read each repository cloned directly under the start folder, name each one's governance state and give the governed rules once for the enabled ones.
- New `toolkit-playbooks` skill: the sixteen working playbooks now ship with the plugin, with the index as its `SKILL.md`, on every host that loads Toolkit skills.

### Changed

- The playbooks moved out of `repository-agent-rules`; turn-on pull requests still write them into `docs/agent-playbooks/` until turn-on stops writing repository files.
- Conformance: an enabled repository with no governed block is no longer drift. A block still there is reported once as a leftover copy to remove by pull request once every app working there runs this version.
- Global rules say where the governed rules and playbooks come from when no session hook runs; the governed rules drop the playbook-index install line.

## 3.126.0 (leftovers join their area's open child; governance App setup command)

### Changed

- **Leftovers join their area's open child:** the governed rules, the controller's task intake and its findings and review follow-up rules now send review Lows and other leftovers to the open child for the same area (same page, script or feature) instead of a new child per review. A closing child moves its remainder there too. The governed rules stay within their size cap.
- **Daily fold check:** the Projects daily check-in lists each issue opened under the parent since its last run beside any older open child in the same area, as a `**Fold:**` line. The coordinator copies the text across and asks the owner once to close the new issue.

### Merge scope

- **Permission-line pin test waits for the owner:** a change to `repo/tests/toolkit-permissions.test.cjs`, the test that pins the commands and flags each pasted permission line allows, now needs the owner's typed merge. A new command, subcommand or flag on a pasted line fails that test, so that change now waits for the owner's typed merge; a changed check behind an existing flag still relies on review.

### Added

- `toolkit governance` shows a Governance App row that recommends Set up whenever governance is on or being turned on. Set up prints one command for the owner to run in their own terminal: it makes the repository's App through GitHub's App manifest flow (the owner only clicks Create), saves its Client ID and private key on the repository without the key ever being printed or written to disk, opens the install page and checks the installation. Keep current means not now: governance works without the App.

## 3.125.0

### Changed

- A new top Development Principle, Accuracy first: zero hallucinations and no false data is always the top priority, and every claim, status or done verdict is checked in depth against its sources rather than skimmed.
- Tests first now says what makes a test worth keeping: it fails on the old code for the right reason or guards a real contract, through the real code path with realistic inputs. Reviews flag data shaped to the assertion, test-only branches, a stubbed unit under test, duplicates and tautologies.
- The PR review playbook applies both: check each claim against its source and run each new or changed test against the old code.

### Fixed

- **Holder orders stop at their expiry:** `run-order` reads the order's expiry again before every write, not only at the start. A run, including one the cloud sweep takes from the queue, that reaches the expiry makes no further write, keeps the log entries for the writes before it, reports `STOPPED` with `ORDER_EXPIRED` and files the queued order under `orders/refused/` with those results, so a later run never repeats or finishes it.

## 3.124.0 (governance yes opens the question bank)

### Added

- Programme reconciler: `programme.cjs handover --issue <n>` writes one generated handover file per task, and one for the parent, to the private evidence store at `handover/issue-<n>.md`, so a fresh session can resume from the issue number alone. It holds the path, status, next action, open PRs, holds and findings, recent decisions, the plan and evidence links; gates run it at each gate end, and any session may write it.
- Programme reconciler: drift findings. A full pass reports an open task page with no generated blocks (`BLOCKS_MISSING`) or an older state than the stored one (`BLOCK_BEHIND`), an open task PR without a readable PATH block (`PR_NAV_MISSING`), a closed issue an open task PR names outside the programme (`CHILD_NOT_NATIVE`) and a next action set before its task's latest merge or close (`NEXT_ACTION_STALE`). Each resolves by itself once its condition is gone.

### Changed

- Programme reconciler: one page-copy format. Every saved copy of a programme page is the page's exact text at `page-copies/issue-<n>/<sha256>.md` in the private store, for marked notes and re-laid task pages alike, after the private-store check and the secret screen. Older JSON copies still read. `ARCHIVE_COMMENT_UNTRUSTED` names a saved copy only when that copy is in the store.
- Rules: the governed rules say the parent page shows queue and status while each child and PR shows SHA, release, gate, review and UAT, that gate ends run `programme.cjs handover`, and how a related task is reused. The global rules give the PR body the CHANGE shape (WHY, WHAT, CHECKED, `UAT:`, `Closes`/`Refs`). The decision-trace and takeover playbooks and the bootstrap skill read the handover file.
- Answering yes to the governance question (the card, a typed `toolkit governance enable`, or `enable` in your own terminal) now opens the governance question bank instead of a bare decision. The bank's own script then makes the one setup pull request, so chats no longer build the programme file, rules files, parent issue or evidence store by hand.
- A yes can no longer be published with `toolkit governance publish --run`. A turn-on pull request that is missing any of the rules set (the governed AGENTS.md block, a CLAUDE.md that loads it, the playbooks and the plain-text check) is refused. A repository already prepared by hand gets the missing files rendered into the same pull request.
- On a public repository, the bank shows a visibility line before you answer: the programme file names your private evidence store (its name only) and the parent issue is public. Nothing stops after you answer.

## 3.123.0 (robust page refresh)

### Changed

- **Cloud sweep request cap:** a scheduled sweep on GitHub sends at most 1,500 requests, what fits in half its 50-minute budget at about a second a request, so a full pass leaves half its time for a slow GitHub. It still stops earlier when GitHub's remaining hourly count for the governance App reaches the safety margin. A pass stopped at the cap saves its place and starts its follow-up run at once, so a big board keeps draining. The run summary shows the cap as a number.

### Fixed

- **Two or more comments on one page in one pass:** GitHub moves an issue's update time to that of any comment posted or edited on it, so the page writer took its own archive or index comment for someone else's edit, stopped with `BODY_MOVED`, and left the page for the next pass. It now tells this pass's own comment times apart: a page whose body is unchanged and whose update time is exactly one of its own comments' times is written in the same pass. A person's comment or body edit in between still holds the page.

### Added

- **Refresh failure suite:** tests for GitHub slowness, the hour's allowance running out mid-run, a page edited mid-run, a stop in every queue phase and mid-way through the task pages, and two or more comments on one page. Each ends in a resumed run that completes every page, plus a loud finding or hold. The test fake now moves an issue's update time on every comment post and edit, as GitHub does.

## 3.122.0 (parent page layout; task and PR page layout)

### Changed

- **Programme graph:** the parent's graph has the columns `Task | PRs | Status | Waiting on | Updated (SGT)`. The task cell starts with the child number. PRs shows the three newest, then a count of the rest. Status joins the group and the status, such as `NOW · IN PROGRESS`, or shows `COMPLETED` or `RETIRED`. Waiting on names the owner's decision or UAT, a blocker, or the gate the task is in.
- **Completed and retired rows:** the parent keeps the latest 10 COMPLETED rows. Older completed rows and every RETIRED row sit in the graph archive comments, behind one `Earlier completed · Retired` link line under the table. Archive comments use the same columns.
- **CURRENT:** the summary is slim. It keeps the board line, the tasks in progress with their PR, gate and any wait on the owner, and one line with the attention counts, the number of held tasks and the `programme.cjs attention` command. A stopped pass still shows in full. The Start next line and the finding lists are gone: the graph's order shows what starts next, and the attention command lists every finding.
- **AGENT CONTEXT:** the block is one line: the Agent context comment, any archived notes and the `programme.cjs trace` command.
- The hourly nudge reads the next task from the graph's LATER rows and each task's next action from its task page. When the state store cannot be read, it reports only the parent's Attention line and counts, and says the finding list needs the store or a shell.
- **Task pages:** an open task page is laid out as PATH, then `# TASK` with `## WHAT`, `## WHY` (the problem, the fix and what happens if we skip it as bold labels), `## DONE WHEN` (with an optional not-in-scope label) and `## PLAN`, then the generated PR GRAPH and a one-line STATUS, then one AGENT CONTEXT line, then More. Older pages convert on their next lay-out without changing a word; a heading written inside a part stays in it, and text added under the blocks goes to More.
- **PR GRAPH:** a task's PRs show as a table of PR, status, gate and merge commit: every open PR, the latest ten finished ones, then one `Earlier:` line. STATUS is one line with the status, gate, what waits on you, UAT and review (marked `STALE_HEAD` at an older head), the next action and the release. CI and head SHAs are left to the PR itself.
- **PR pages:** an open PR that names a task keeps PATH at the top and gets STATUS (one line per task) and AGENT CONTEXT under the author's description. A description that ends inside an open code block, HTML block or details section keeps the status block under PATH.
- **Frozen closed tasks:** a closed task page whose status already shows `COMPLETED` or `RETIRED` is never drawn again, so a pass writes only open tasks and the parent. A reopened task is drawn again, and a frozen page whose task moved under another parent gets its new PATH once.
- **Page budgets:** each pass raises `BODY_OVER_BUDGET`, with the largest parts named, for a task page at 4,000 characters or more and an open PR page at 3,000 or more.

### Added

- **Parent budget:** a parent page of 10,000 characters or more raises `BODY_OVER_BUDGET` with the sizes of its largest parts. The page is still written, and the finding clears once the page is under budget.

### Fixed

- Whether a task page can be laid out is checked on its hand-written text with the blocks cut out, so a block marker that closes a comment left open above it no longer lets a held page flip into a new layout on the next pass.

## 3.121.0

### Changed

- `toolkit governance` now shows its choices as one typed question bank in every app, Claude Code included, the same way as `setup toolkit`: the whole list at once, answered in one line such as `all recommended` or `1.4=B`. The governance bank no longer splits its rows over tap cards. The single yes or no governance card and the merge card stay.
- The parallel CI shards question is now one short line, "Run tests in parallel CI jobs so they finish faster? It uses about the same CI minutes.", with the details, the minutes estimate and why Not now is recommended on one "More on" line under it.
- **Programme Sweep gate:** a closed issue now starts the cloud sweep at once instead of waiting until an hour after the last sweep, so the programme board stops showing a closed task as open within minutes. A pass paused at GitHub's hourly App limit still waits for the reset, and a queued or running sweep is handled as for any other activity.

## 3.120.2

### Fixed

- The CI check-up's `speed.edits` row, on a workflow with a route job, again flags ungated jobs without a matrix when they outnumber the jobs the route gates (the route and the `!cancelled()` or `always()` aggregates are not counted), and no longer calls a job that the route gates itself "skipped too".

## 3.120.1

### Fixed

- The CI check-up's `speed.edits` row accepts a route job that reads the event and sets an output the test jobs need and skip on, so the Toolkit's own Validate workflow no longer shows a false finding. It still flags a route job that gates no test legs, and now also flags a job that needs a route-skipped job without `!cancelled()` or `always()`, because a required check on it would never pass after an edit.

## 3.120.0

### Fixed

- `toolkit permissions --apply` and `--remove` now name only the apps whose files they wrote in the closing restart line, so `--host claude` no longer tells you to restart Codex.

### Changed

- **Review rounds have limits:** a High or Medium finding blocks only with proof, a failing test or a supported-path trace with the reason. An unproven Medium becomes a Low follow-up, and an unproven High goes to the owner's card instead of blocking on its own.
- **Rechecks after a FAIL are scope-locked:** they review the fix commits, the earlier findings and what the fixes reach. A new finding on code no fix touched blocks only if it is High and proved; anything else joins the PR's follow-up record.
- **Round cap:** after two FAIL verdicts on one PR, no further review round starts until the owner answers a card: ship with the open items as follow-ups (when none breaks the shipping floor), one more round, or split the PR. The controller counts the PR's FAIL verdict comments before each recheck, and the Projects coordinator's recheck briefs carry the scope lock and the FAIL count.
- **Gate rules budget:** the gate rules' byte cap rises from 14,400 to 15,150 to hold these rules.

## 3.119.1

### Fixed

- **Programme Sweep footer cleaning after a held pass that saved nothing:** A cloud sweep pass that holds and lands no state save no longer reports `refreshed`, even when the reconciler does not report it as saving nothing. A pass held because a newer Toolkit drew the board (`BLOCK_NEWER_TOOLKIT`, a worker older than the board) never reports `refreshed` either, since it left the page as it was. The footer step then edits no posts, and the pass is still reported as held. A regression runs an older worker against a newer board in a real cloud pass and checks that `refreshed` stays unset and footer cleaning is skipped.

## 3.119.0 (parallel CI shards question)

### Added

- **Parallel CI shards question:** `refresh governance` in a repository whose merged binding turns governance on asks "Split this repository's tests into parallel CI shards?" with yes, not now or never ask, and shows the runner minutes of the largest recent green CI run on the default branch, or says they are unknown. It is never asked in an ungoverned repository. Not now writes nothing and the next refresh asks again; never stops the question.
- Yes and never are each one binding pull request that sets only `ci_shards` (`answer`, `offered_at`) in the exact merged binding text, with the Toolkit version line in its body. A yes also adds a first `.github/toolkit-test-shards.json` when there is none: Node tests run with `node --test`, one rest shard plus one named Linux shard per 10 measured minutes, or two shards when the minutes are unknown. For other tests it writes no list and says so.
- The answer is refused while a pinned `.toolkit` sweep copy in the repository runs a Toolkit older than the one that reads `ci_shards`, naming the step: refresh the repository rules first.

### Changed

- The cloud workflows installer copies the test shards workflow and Shard Timings only when the merged binding answers yes to `ci_shards` and the shard list is usable; otherwise it says they were not copied and why.
- `toolkit governance check` reports a test shards copy left at an older workflow name as drift, and suggests making `Toolkit test shards` a required check while the copy is in place and it is not required. It never sets the check.

### Fixed

- In Claude Code, `toolkit governance` now shows the owner only the question card. The prompt hook used to tell the agent to show the setup output in full, so the agent's own instructions and the card's input reached the owner's screen as text and no card appeared. The hook now tells the agent to follow the bank's `Agents` paragraph and never show it, and the bank keeps every agent-only line in that last paragraph.

## 3.118.1

### Changed

- The global rules tell agents to report on the coding app they run in and to raise another app's state only when the user asks.

## 3.118.0

### Changed

- Validate now runs `check-script-references.cjs`, so a permission row or document that names a missing or retired script fails CI.
- The Projects daily check-in runs the decision trace audit and the CI check-up through `toolkit-controller-check.cjs`, once a day. The hourly nudge skips both (`--skip programme,traces,ci`) and no longer clones the project's repository, so the two tasks stop running the same checks.

## 3.117.0

### Fixed

- The decision-trace audit and `programme.cjs trace` no longer read the record a comment replaces as its own record ID when its text starts with `SUPERSEDES=`. A record ID inside a `SUPERSEDES=` token now only names the replaced record, wherever the token sits, so a record written `SUPERSEDES=` first no longer shows as a false "superseded by itself" finding.

### Changed

- The governance question bank has a Merge trains row (1.3) for the repository's `task_prs.merge_train` switch. Like task auto-merge, it can be on only while governance is on, or in the same answer that turns it on; otherwise it reads "Off (needs governance)". Turning governance on writes both switches into the programme file, off unless the answer turns them on, so a repository that turns governance on from now on gets merge trains off unless the owner picks On; governed repositories with no `merge_train` key still read as on. A later change opens one pull request that sets only the switches that change, adding a missing switch in place.
- In Claude Code a bank with more than four rows, such as a new repository with a found evidence store, is now shown as several question cards tapped in order instead of a typed table. Only the next card runs, and the last card's taps return the whole answer with a one-use ticket.

## 3.116.0 (merge train finder)

### Added

- `repo/scripts/toolkit-controller-check.cjs`: one read-only call runs every Toolkit checker that fits where it runs (the Projects guidebook, instructions, memory and task checks only in Claude Projects; programme attention and decision traces only where governance is on; CI drift and leftover footers for any controller) and prints one line when nothing needs action. Findings come compact, counted by code with the top items; `--expand` prints everything.
- The Projects hourly nudge runs it in its guidebook step, so each run also covers decision traces, CI drift and leftover footers, and a new `CONTROLLER CHECK` first-line prefix names what needs action.
- `repo/scripts/check-script-references.cjs` and the registry `repo/contracts/retired-scripts.json`: flag any permission row or document that names a retired or missing script. The controller check runs it as its `refs` row.
- `CONTROLLER.md`: a controller runs it at session start and on each periodic run instead of recalling state from memory.
- **Merge train finder:** `toolkit-merge-train.cjs find --out <file>` picks the pull requests ready to board a train and writes the manifest `build` takes. Ready means open, not a draft, on the default branch, a passing review verdict comment for the current head, green required checks, one `Bump:` line, an accepted `UAT:` line, no version bump of its own and no open train holding it. Each member's tier is the higher of its verdict's tier and the risk-tier list's tier for its changed files. It takes at most six, oldest first, and with fewer than two it says to merge the one alone. It reads only, never fills the owner's OK for a RISKY member, and refuses where merge trains are off.
- **Review verdict comments:** each G2 pass or fail also goes on the pull request as one comment whose first line is `Toolkit-G2: PASS|FAIL <full head SHA> tier=<tier>`. The finder reads only that line, and only from accounts that can write to the repository. The hourly run's `train due` flag uses the finder.
- **Merge-authority list:** the finder joins the files whose changes wait for the owner's typed merge, because it sets the member tiers the train's no-card route reads.

### Fixed

- The Projects daily check-in reads each PR check by name from its newest run on the head only, because a re-run supersedes older runs.

- The footer sweep reads GitHub lists by numbered pages (at most 100), so it also runs in cloud sessions, whose proxy refuses the numeric-ID next-page links that `gh api --paginate` follows. It stops reading pull requests at the first page older than its window.

## 3.115.0 (sharded test workflow copies for governed repositories; governance turns on in a new repository)

### Added

- **Test shards workflow for governed repositories:** where a governed repository has a usable shard list (`.github/toolkit-test-shards.json`), the cloud workflows installer copies a test shards workflow into it, pinned to a Toolkit commit like the sweep copies. It runs a matrix job per system with the list's shard ids, uploads each shard's summary under the same artifact name as the Toolkit's own shards, and a gate job, `Toolkit test shards`, fails unless every discovered test file ran exactly once on each system on the commit and passed, naming any file that did not. It reads the repository only, uses no secret and adds to the repository's own CI without replacing it.
- **`run-tests.cjs --repo-root <dir> --verify <folder>`:** the gate check over a run's shard summaries.
- **Shard Timings for governed repositories:** the same repositories get a Shard Timings copy, and `refresh-shard-timings.cjs --repo-root <checkout>` refreshes a v2 shard list from the newest green run of the workflow the list names, writing per-file times and rebalanced named shards back to that list. The Toolkit's own v1 manifest, Validate runs and Shard Timings are unchanged.

### Changed

- The installer copies neither workflow into a repository without a usable shard list and says why. A change to the list's shards makes the test shards copy outdated, not edited, and `toolkit governance check` reports the new copies' drift with what it costs the repository.
- Turning governance off removes the test shards and Shard Timings copies too, and the left-over reports name them. The Toolkit copies are now found by their rendered-copy marker, so the test shards copy is found at whatever name its shard list chose, and a marker for another copy at a path does not count.
- A test shards or Shard Timings copy left after the shard list went missing, stopped validating or names an unsupported program is drift in `toolkit governance check`, with the fix: repair the list, or remove the shard copies in a pull request.
- The shard copies run on the repository's default branch: the installer renders it into their push trigger, and `refresh-shard-timings.cjs` takes `--branch <name>` for a governed list (or asks GitHub), using it for runs, refresh pull requests and their base. The Toolkit's own refresh stays on main.
- Turning governance on from the governance question bank now works in a new repository. The bank shows the evidence store, parent issue and required checks it found, or says what it will make; an existing store that is not `TRANSPORT-<name>` becomes a question (keep it, or create a new private one). After the owner's answer Toolkit creates a missing private `TRANSPORT-<name>` evidence store (read back as private and the owner's, seeded with `archives/README.md`) and a missing parent issue, then puts the programme file, the governed `AGENTS.md` block, the `CLAUDE.md` shim, the playbooks and the plain-text check into the one turn-on pull request. Text outside the block markers keeps its bytes, and the working tree's instruction files are not changed.
- A failed step stops with what was made and what was not; answering again reuses a store or issue made earlier. When GitHub cannot be searched, nothing is made.
- `toolkit governance check` now tells a repository with no merged decision to say `toolkit governance` and answer its bank in chat, instead of running enable or disable in a terminal.
- In Claude Code the governance question bank is answered on the app's own question card instead of a typed reply. Toolkit lets only the exact card it printed through, and the owner's taps come back as one answer with a one-use ticket. Codex keeps the typed reply. A shown bank no longer ends as Failed.
- The bank's permissions row is now one row per app, "Toolkit permissions (Claude Code)" or "(Codex)", with Keep current, Update or Remove. Its state reads Up to date or "Outdated: N missing, M old". Update and Remove give the owner one command to run in their own terminal: it previews, backs up and waits for a typed `apply`. The bank says any other app needs `toolkit governance` run there too.
- Task auto-merge can be turned on only while governance is on, or in the same answer that turns it on; otherwise it reads "Off (needs governance)".
- `toolkit governance security` also turns on GitHub's "Automatically delete head branches" (check S8), so merged branches do not pile up.

### Known limits

- The test shards jobs set up Node only, so the installer refuses a list whose command starts with another program (such as `python`, `pytest` or `npx`), naming it, and copies neither workflow there.

### Fixed

- The Toolkit permission blocks no longer carry the retired Windows scheduled task lines (`tasks-plan`, `tasks-list`, `tasks-list-all`). Applying the blocks now also takes out Toolkit lines that are no longer in them, and `--remove` takes every Toolkit permission line out, with the same preview, backup and typed `apply`.

## 3.114.0 (merge trains follow governance)

### Changed

- **Merge trains follow governance:** trains run only where governance is enabled and the merged binding's new `task_prs.merge_train` switch is not `off`; no key means on. Elsewhere `toolkit-merge-train.cjs build`, `catchup` and `land` refuse and each ready pull request merges alone, and a train already in flight cannot land. `verify`, `body`, `split` and `eject` still check or unwind a train.
- **Trains land on task auto-merge:** `land` now names a route. `auto` means the repository's task auto-merge switch is on, the train passes the auto-merge scope and `UAT:` check at its head and no member is RISKY, so it merges after the effects notice with no merge card. `owner` lists its reasons and waits for the owner's card.
- **Binding:** `task_prs` may hold `merge_train` (`on` or `off`) beside `auto_merge`. Toolkit copies older than this release show governance ERROR on a binding that sets it.
- **Stale reads ask for a fresh read:** when this computer's read of the binding is stale or missing, the train commands say to read it again online (`toolkit-governance.cjs status`) and retry, instead of telling the agent to merge each pull request alone.
- **Merge-authority list:** `toolkit-merge-train.cjs` joins the files whose changes wait for the owner's typed merge, because its `land` step names the route that merges without a card.
- The Projects hourly nudge now works the programme attention list instead of only listing it. With no signed-in `gh`, it reads the findings from the stored parent document that the cloud sweep keeps current. Any `new` finding opens the run's first line with `PROGRAMME FINDINGS`, and the controller acts on it that turn: it posts missing closing stories itself, folds every other holder write into one holder order queued for the cloud sweep, and sends only owner-only steps to the owner.
- The Projects daily check-in now runs the checks that had nothing running them. The decision-trace audit raises `TRACE GAPS`. A scheduled-workflow health read raises `WORKFLOW FAILING`. The CI check-up raises `CI GAPS` for each clear gap, and its judgement rows stay advice.

### Fixed

- The decision-trace audit now reads issue comments in numbered pages, so it runs where a proxy refuses `gh api --paginate`.

## 3.113.0 (governed repositories can shard tests in any language)

### Fixed

- The cloud sweep gate no longer counts a green sweep run that made no pass (queued behind another sweep's lease, main moved, or off the default branch) as the last sweep, so changes and the six-hour refresh are measured from the last pass that did work and the hourly start picks changes up. Activity still waits an hour after the newest run, so a lease held elsewhere never starts a run per edit. A run paused at GitHub's hourly App limit still counts, so the wait for the reset holds.

### Added

- A governed repository can keep its own test shard list at `.github/toolkit-test-shards.json` (schema `toolkit-test-shards/v2`): Toolkit's shard list plus, per system, a `discover` glob and a `command` with one `{files}` argument. `run-tests.cjs --repo-root <dir> --shard <id> --os <system>` runs the command once per file with no shell, three at a time, stops a file that runs past `file_timeout_seconds` (default 900), times each file and writes the same shard summary as Toolkit's own shards. `--check` and `--plan` read the list without running anything.
- The programme binding accepts a `ci_shards` key (`answer` yes, not-now or never, and `offered_at`) for the sharded CI offer. This release only reads it; nothing writes or acts on it yet, so every copy knows the key before a later release sets it.

## 3.112.0 (Projects tasks load their instructions every run; design principles; governance question bank)

### Changed

- The daily check-in and hourly nudge now store only a short pointer, their params block and the project additions. Each run clones Toolkit main and prints its instructions with `toolkit-projects-tasks.cjs --expand <kind> --params <file>`, so a Toolkit release reaches every project's tasks on their next run with no rebuild.
- `--check` compares the pointer's text, not its version stamp, so a release alone no longer marks tasks outdated. A prompt that still stores the full instructions checks `outdated`, and `--refresh` turns it into the pointer, keeping its params and project text byte for byte.
- An outdated task is now swapped in place with `update_trigger`, keeping its id, run history, schedule and home thread. A task is recreated only to move it between bound and fresh.
- The Toolkit project's daily check-in reports `PROJECT TASKS OUTDATED` for another project's enabled check-in or nudge that is not a current pointer, and its coordinator swaps those in place, prompt only. Disabled tasks are listed and left alone.
- A run that cannot load its instructions posts `TASK LOAD FAILED` in its home thread instead of running from memory.
- `--expand` reads params tolerantly: it drops keys it no longer knows and migrates pre-tier values, so a pointer stored by an older release still loads.
- `toolkit governance`, `setup governance` and `refresh governance` now show a question bank in the same format as `setup toolkit`: GitHub governance on or off, task auto-merge on or off, and Toolkit's permission blocks, each with at most three lettered choices and `A. Keep current` first, plus the evidence store and required checks as status lines. The owner replies `all recommended` or only their changes, such as `1.2=B`, in chat. Turning governance on or off no longer needs the owner's own terminal.
- Only the owner answers the bank: the prompt hook gives the owner's next own message after the bank a one-use ticket bound to the session, its run, the repository and the bank shown, and the bank acts only with that ticket. A launched session, a relayed or scheduled prompt, a repeated Projects delivery, another session or a changed bank gets none. Every change is still one pull request the owner merges.
- Picking "Add them for me" on the permission row is the owner's own ask for the agent to add the printed blocks (backed up first and read back); "Show me the command" prints them with the one command the owner pastes.
- The question bank format (table, choice letters, Keep current folding, bank reference and reply reading) now lives in one shared module used by both setup and governance; setup's output is unchanged.

### Added

- The global rules gain a Development Principles section that steers all development in every repository: tests first, fast CI that improves itself, grouped changes, slim code, platform features first, never silently wrong, generic shared rules, one source of truth, lean always-on text, checks over judgement, vetted outside material, the cheapest capable route, root-cause fixes, ship then improve, risk-based checking, privacy by default, plain words, written not remembered, feedback as input, readers before writers and owner-only branch deletes.
- The governed rules gain a Governance Principles section for governed repositories: only needed files, reuse first, checks not memory, the owner reads and clicks, and per-repository settings.
- A new controller page, design principles, collects the owner's standing principles for controllers, with no project-specific references. It binds above every skill, project line and brief, and the Projects skill no longer outranks it.
- The controller core now points to the global change-local hygiene rule and the governed transport-store rule instead of restating them, and the controller principles drop lines the global rules already cover.

### Removed

- `refresh governance --set on|off` and the terminal-only `setup governance` questions; the bank replaces both.

## 3.111.0 (setup stops all scheduled task work)

### Changed

- Setup and refresh no longer create, update or start scheduled tasks on a computer, and the "May Toolkit update scheduled tasks on this computer?" question is gone. The cloud runs the programme sweep, footer cleaning and shard timings. Setup's `--scheduled-task-update` option is accepted and ignored with one notice.
- On Windows, setup reads Toolkit's task record and prints one line naming how many old Toolkit tasks are still recorded, pointing to `remove toolkit`. It never changes them.
- An old Toolkit task that still fires runs a retired stub: one line, no writes, exit 0. `toolkit update scheduled task` prints the same kind of retired line, and its permission rows are gone; the old task apply and start commands now ask.
- `remove toolkit` no longer notes scheduled tasks for a later reinstall, and setup no longer offers to restore them. A task list an older removal noted is ignored and dropped by the next write.
- Session start no longer prints the Windows task lines. The cloud sweep's health reaches it through the attention line, which reports a stuck sweep.
- The global rules lose the Toolkit task standing approval, and the safety-gates playbook, takeover playbook and Projects guidebook lose the device task route. Projects now reads the cloud Programme Sweep workflow's latest run, and the hourly nudge reports `CLOUD SWEEP` when it failed, skipped or has not run for 2 hours.

### Added

- `toolkit governance check` names a governed repository the cloud sweep skips (state on a public branch, or an evidence store under another owner), with the fix. The sweep's own skip warnings no longer point to a computer sweep.
- Setup and refresh name each governed repository this computer knows that the cloud sweep skips, one line per reason it can tell offline, and point at `toolkit governance check` for the governance App and the sweep workflow.

## 3.110.2

### Fixed

- **`toolkit governance` shows the permission blocks in full:** the guide now tells the agent to show the governance output once, in full and as printed, with the permission table and every block, and never to summarise or repeat it. An agent had left the blocks out as too long and printed its summary twice.

## 3.110.1

### Changed

- `setup toolkit` and `refresh toolkit` now install, refresh and report the Toolkit global rules only for the app they run in (plus Antigravity when managed). Claude Code setup no longer writes or reports `~/.codex/AGENTS.md`, Codex's instruction limit or a hand-written section in Codex's file, and Codex setup no longer touches Claude Code's file; each app keeps its own file current at its own session start. `remove toolkit` for every app and `toolkit-global-rules.cjs` without `--harness` still cover both apps.
- An update report names only the plugin version of the app that triggered it.
- Setup's checklist and PR-branch warning, the final audit step title, two merge-hold refusals and the attribution repair message no longer name Claude or Codex.

## 3.110.0 (cloud sweep runs queued holder orders)

### Removed

- `toolkit governance reopen` and `toolkit governance catalogue` are gone. Nothing called them: reopen only printed "Nothing changed", and the catalogue was a list nobody read once `toolkit cmd` stopped offering it.
- The per-state skill catalogue code and its skill tier file go with it, and `toolkit governance check` no longer reports catalogue drift. The skill routing test still checks that every routed skill exists.
- The governance guard no longer lists `reopen` or `repair` as decision words, since neither is a governance command.

### Added

- The cloud Programme Sweep now runs holder orders the controller queues in the private evidence store (`orders/pending/<order_id>.json`, or `.dry-run.json` for a rehearsal). Each runs at the start of the pass, inside the sweep lease, with `run-order`'s own rules, and is filed under `orders/done/` or `orders/refused/` with its result, so a controller with no shell no longer needs a session on a computer for its board writes. The run summary shows only counts and warns when an order was refused.

## 3.109.0

### Changed

- Programme catalogue entries can be pinned last with `last: true`. A pinned open task sorts after every other open task in the Programme Graph, the Start next pick and the native sub-issue order, so a final clean-up task stays last however many tasks the sweep adds later. Pinned tasks tie only with each other, and the graph's order line names them while one is open. Set the pin only once every copy that reads the parent runs this release: older copies refuse `last` as an unknown field.

## 3.108.0 (shorter command list)

### Changed

- **`toolkit cmd` lists only what you would type:** setup, refresh and remove Toolkit; `toolkit env` (or `toolkit show env`); `toolkit governance` (or `governance setup`); and `merge N`. `setup governance` and `refresh governance` open the same governance guide. The typed shortcuts for the governance tools (`toolkit governance status`, `check`, `discover`, `catalogue`, `security` and `migrate`) are gone: agents, setup and CI run those tools directly. `toolkit permissions` and `toolkit update scheduled task` are off the list.
- **`toolkit governance` is now a guide:** typed as a whole message (or `governance setup`), it runs governance setup, which in a governed repository shows the merged answers, and then offers the next step: turn governance on, change task auto-merge or turn it off. Each change is one pull request for you to merge.
- **`toolkit env` is a typed command:** it opens the keys editor, the same as `toolkit show env`.

## 3.107.0 (permission blocks shown in full, added on the owner's ask)

### Changed

- `refresh governance` now shows the computer block as well as the repository's, with the table, so governance setup covers permission setup.
- `toolkit permissions` opens with a plain table of every Toolkit command the blocks allow: what it lets an agent do, what still asks and what still checks it.
- `refresh governance` and `toolkit permissions` replies now show the permission block in full, with the file it goes in and one command the owner pastes into their own PowerShell or terminal. The app can fold command output away, so the agent repeats the block in its reply.
- `toolkit permissions --apply` also merges the Claude Code repo block into a governed repository's `.claude/settings.local.json`, from that repository's folder or with `--repo-root <checkout>`, backs it up and reads it back. The printed command carries `--repo-root` when a repo block was printed.
- Editing the agent's own permission settings is no longer a hard stop. An agent does it only when the owner asks in their own message: exactly the lines shown, backed up first, every other line kept, then read back. A server-copied quote of the owner's words counts; another agent's summary or request does not, and neither does the agent's own initiative or a ledger entry. Agents still never run `--apply`.

## 3.106.0 (every open PR attended)

### Changed

- **Hourly nudge checks every open PR:** the PR step now runs every hour, even when nothing else changed, because a bot or workflow PR wakes no thread. It covers the repository and the project's evidence store, gives each open PR its owner and live next step, and flags any PR with neither as `PR UNOWNED` on the report's first line.
- **Daily check-in flags unowned PRs:** its GitHub step also covers the evidence store and lists an open PR that no thread owns or watches and no merge train holds under `PR ATTENTION`, with the reason `unowned`.
- **Coordinator routes unowned PRs the same turn:** the periodic-runs reference says how: a reviewed green PR goes to the merge train, anything else to its builder, a reviewer or a fresh lane, or a close with the reason after the owner's OK. The Projects skill now says every open PR, bots' included, needs an owner and a next step.

## 3.105.2

### Fixed

- **Programme Sweep footer cleaning after an unverified save:** A cloud sweep pass whose state commit did not read back as written (a `STATE_READBACK_MISMATCH` hold, with no verified state write) no longer reports `refreshed`, so the footer step edits no posts in the governed repository or its evidence store. The pass is still reported as held. A regression forces the read-back mismatch in a real cloud pass and checks that `refreshed` stays unset and footer cleaning is skipped.

## 3.105.1

### Fixed

- **Evidence-store merges in cloud sessions:** cloud store merges were still refused for want of the user's approval, from the clones folder and from the store's own clone alike. The on-demand read of the parent's merged binding handed git a timeout that was not a whole number of milliseconds, which Node refuses, so every read failed as if GitHub were unreachable. The binding read now always gives git a whole-millisecond timeout.
- **Evidence-store merges from the store's own clone in cloud sessions:** a cloud thread that archives evidence works inside the store's clone, where the merge hold looked for a parent binding only in that clone and found none. From inside the store's clone, a cloud session now also reads the merged bindings of the clones beside it in the same shared folder, with the same bounded read and eight-folder cap. Every other check stays: a fresh merged binding that names the exact store, a private writable store, its default branch as the base, the full head SHA and a plain merge commit. Outside cloud sessions nothing changes.

## 3.105.0 (decision records out of page bodies)

### Changed

- **No comment trace in page bodies:** programme parent and task pages no longer carry a generated COMMENT TRACE. Each keeps a short DECISIONS block instead: one line, the command that lists the decisions, and one link to the newest decision comment. The next refresh replaces every old trace block in place; index comments an older Toolkit posted stay as they are.
- **Fewer page writes and no trace paging:** an untagged comment no longer changes a page, and the pass never pages decisions into index or directory comments. Body traces are no longer audited, so `TRACE_UNLINKED` and `TRACE_SUPERSEDED_UNMARKED` are not raised.
- **Rules:** the governed Decision traces line, the decision-trace and takeover playbooks, the bootstrap skill and the reconciler skill now point agents at `programme.cjs trace <n>` instead of the body.

### Added

- **`programme.cjs trace <n>`:** lists an issue's decision records by topic (latest per topic live), with the parent's read separately. It runs the read-only decision history against the checkout's origin and takes `--full`, `--edits`, `--json`, `--max <n>` and `--repo-root <dir>`.

## 3.104.0 (merge card readiness and slice 4 review fixes)

### Fixed

- **Governance answer:** the shell can no longer give the governance answer by putting the decision word after other options, run Toolkit's governance proposal code itself, or reach Toolkit's user state by changing into its folder first. This holds in every folder, with or without a merge hold.
- **Undecided governance:** the governance state no longer carries the old `hold` flag, and the command line, hook comments, gate rules and bridge doc now say that an undecided repository counts as off and nothing waits on the answer.
- **Remove Toolkit:** a changed scheduled task that no longer carries Toolkit's marker can no longer be named with `--include`, and the plan tells the owner to delete it in Task Scheduler instead of offering `--include`.
- With no push key, the re-bump workflow no longer calls a freshly re-bumped pull request stale: a head that already contains main is current. It reads only pull requests into main, and every page of the list and of each pull request's files.
- When the programme sweep gate cannot read the held streak after starting the sweep, its message now says the sweep started.
- A held streak counts across runs that made no pass (queued, paused at the App limit, main moved, off the default branch; each now leaves a `Programme Sweep no pass` notice) and across changed hold codes, and its alert names when the streak began.
- The fallback risk audit shows at most nine annotations per severity and a tenth that says how many more are in the log, so GitHub's limit of ten per step no longer hides the rest silently.

### Added

- `repo/scripts/toolkit-merge-card-ready.cjs` tells the merge thread when it may post the owner's merge card: the head is unchanged, the body's UAT line lets it merge, and the newest Validate run on that head is green. Run again with `--body-sha` after the tap, it refuses to merge if the body changed since the card.
- The Projects controller skill has a merge card reference: fix eligibility lines and every other body edit before the card, and edit nothing on the pull request after the owner's tap until it lands. The PR review playbook says the same.

## 3.103.1

### Changed

- **Projects skill, periodic runs:** the two overlapping lines on acting on task prefixes are now one. Every prefix from any Toolkit task, the daily check-in's included, is a finding the controller owns: it gets an action and a deadline that turn, then `.relayed` and `.done`; a prefix only the owner can clear closes with one confirmed ping; the same prefix on two runs in a row goes to the owner once with the exact step.

## 3.103.0 (Light Validate runs on PR title or body edits; Task runs come first; one task auto-merge switch per repository)

### Changed

- **A pull request title or body edit no longer reruns the test shards when their results already exist.** A new `route` job lets the Validate run go light when the event is an edit with no base change and an earlier run of the workflow tested exactly the same code: the same head, the same tested merge commit, every test and hook-pack job passed in its newest attempt, and its shard summaries still kept. A light run skips the 17 test and hook-pack jobs (13 of them on Windows) and runs only the route, `personal-data`, `issue-closure`, `gate` and `validate` jobs on Linux. Once GitHub has recomputed the merge commit for a moved `main`, the commit differs and the edit runs in full; until then the edit reuses results for the same merge commit a full run would test. Every other event, and any doubt or error, runs in full too.
- **The Validate gate list moved to a new `gate` job.** It runs every repository check and the Pack changes check over the test results of this run, or of the reused run after checking it again (`repo/scripts/ci-validate-route.cjs legs`). The required `validate` job now needs `gate`, `personal-data` and `issue-closure` and checks the shard summaries again. Its name, its `!cancelled()` condition and the `TEST_LEGS: ${{ toJSON(needs) }}` summary check stay as they were, so governance protection P3 and P4 still hold.
- **Shard summaries record the commit they tested.** In GitHub Actions each summary holds `commit`, its artifact name ends with that commit, and `run-tests.cjs --verify-ci` refuses a summary of another commit. `--verify-ci --legs gate` checks the test jobs; without `--legs` it checks the validate job's needs.
- The workflow drift guard, the validation-floor and binding tests, the validation strategy doc, the hook pack README and the secure CI/CD prompt template describe the new jobs.
- **Projects skill trim:** the gate route line drops its long example, since the format and the per-gate example already show it, keeping the skill under its byte cap.
- Task auto-merge is now one switch per repository: `task_prs.auto_merge` (`after-gates` or `off`) in the governance binding merged on the default branch. Every app and the Projects controller read the same switch; no key is off. A working tree, label, project line or app-local file grants nothing.
- Setup no longer asks a task auto-merge question, and the `--task-auto-merge` flag is gone. Setup says once per run, while an older per-app answer is still on the computer, that the switch now lives in each repository's governance.
- The gate rules' Task auto-merge section names the binding switch as the only switch, and the Projects project line is no longer an override.

### Fixed

- **Cloud sweep at the App limit:** a programme sweep pass that stops at GitHub's hourly App limit, or saves nothing, no longer counts as refreshed, so the footer clean-up never runs after it. A stop while reading state documents too large for one GraphQL read now carries the limit that bound it, so the sweep action sees it as an App-limit stop, reports it held and follows up once the limit resets.

### Added

- **Scheduled task runs outrank other work:** the Projects skill now says a task run outranks all in-flight work except answering the owner. The coordinator handles it in the turn it arrives, before relaying thread updates or merge work, and acts on every step its report or its task's own checklist names.
- **No `.done` after a partial pass:** the coordinator never writes `.done` while any step is unfinished. A step that truly cannot finish leaves `.done` missing, goes on the promise list with its run time, and is finished first on the next turn.
- `setup governance` and `refresh governance` typed commands. `setup governance` asks the switch together with the governance yes in the same proposal; in a governed repository it is `refresh governance`. `refresh governance` shows the merged answers (governance, switch, evidence store, required checks) and the repository's permission block, and with `--set on` or `--set off` prepares one pull request that changes only the switch. It never writes the binding itself.
- A governed repository whose binding sets no switch shows one line, "Task auto-merge is off here until you set it; say refresh governance", in `toolkit governance status`, `check` and `refresh`. It is a line, not a hold.

### Removed

- The per-app task auto-merge answers older versions saved under `~/.ai-agent-toolkit/user-state/` are machine-wide: the first governance read on this computer that reads any repository's new switch back fresh deletes them, and never before.

## 3.102.0

### Added

- Merge trains: `toolkit-merge-train.cjs eject` takes a member off a train that is already pushed without rewriting it. It adds revert commits on top (the bump, the member's boarding merge, then a fresh bump for the members left) and records them in the manifest; `verify` accepts exactly those reverts, so the train keeps its branch and pull request. `land` refuses while the ejected pull request is still open at the head the train carries, and `eject` prints the steps for it to rejoin a later train. A later `build` ejects, and `verify` refuses, a rejoining member that has not restored its ejected change, which would otherwise stay silently reverted.
- Merge trains: `build --onto` marks a stacked train `stacked`; `land` refuses it until `catchup` brings main in, adds the bump and drops the mark. `catchup` also accepts a stacked train whose head is an eject revert.

## 3.101.0 (governance question without the freeze)

### Changed

- **The governance question no longer freezes a repository:** a github.com repository with no merged decision now counts as off. Work carries on under the global rules, Toolkit asks yes, no or later once per session, and no message or tool waits on the answer. The first message of a session goes through with the question (a card in Claude Code, text at the end of the reply in Codex) and Toolkit asks again next session until a decision is merged.
- **Answering:** `toolkit governance enable` or `toolkit governance disable`, sent as the whole message, is recorded at any point in a session that was asked. Any other reply, a bare `yes` or `no` included, now goes through the agent with a one-use reply ticket on your next message after the question, because without a hold a bare `yes` may be answering something else. A card tap is recorded as before.
- **Typed commands:** a typed Toolkit command now gets its line on every message except the one that carries the question.
- **Kept refusals:** an agent still cannot run the governance CLI with a decision, edit Toolkit's user-state files, show Toolkit's card with an answer filled in, schedule a prompt for itself while your reply is awaited, or run the answer script in any form other than the exact command given with your reply. Automation sessions are never asked and cannot answer. A hook that fails still holds inside a repository, as before.
- Projects coordinators now treat every scheduled-task line that carries a warning as work for that turn, never a quiet no-reply. A warning they cannot clear, or the same warning on two handled runs in a row, goes to the owner once with the exact step.
- The hourly nudge reports `COORDINATOR BEHIND: <n> runs` when its own earlier runs were never handled, and tells the owner how to unblock it. Its unrelayed-run lists show the 5 oldest plus a count, so a backlog no longer floods the report.
- The hourly nudge rotates its home thread after 3 days instead of 7, and any bound task that loses context writes a `handoff.md` for its new home thread. A rotation never moves a task: the new home thread creates its own copy of the task, reads it back (never firing it), deletes the outdated one after saving its record and updates the task id in project memory, after the owner's one-time go.
- Every new task gets a fresh thread. Standing threads (record keeper, review runner, integrator, any long-lived lane) rotate with a handoff file after each milestone and at the latest at 15 PRs, records or review rounds, a day old or summarised context, and the hourly nudge reports `ROTATE DUE` so the coordinator acts on it. Remote Control lanes rotate the same way, and a thread only waiting on the owner is never flagged until that clears.
- No Toolkit task is ever fired by hand: setup, template swaps, the nudge home thread and the Both gone recovery read the new task back with `get_trigger`, and its first scheduled run is the proof. A missed fresh-session run is covered by its next scheduled run.
- A task check that needs an id, memory line or file it cannot find now reports `NEEDS SETUP` with what to add and where, never a bare "unknown".

### Removed

- **Held messages:** nothing is stored or replayed. The file of messages an earlier version held is deleted at session start.
- **Tool holds for the question:** the refusal of every tool in an undecided repository, of commands that reach into one from another folder, and the scheduled-task exception that existed only to pass that hold.
- **Task-command exception code:** the unused helper behind that exception is deleted, and `toolkit governance check` now names its last section "Governance question hook" instead of "Prompt-hold enforcement".

### Added

- **Finished tasks leave the programme parent on their own:** GitHub caps a parent issue at 100 sub-issues. With the new version 2 binding switch `detach_finished_children: true`, the controller's reconcile and sweep unlink a closed `COMPLETED` or `RETIRED` task from its native parent once no open sub-issue, unfinished task or open PR still needs it there. Nothing is closed or deleted, at most 25 tasks leave per pass, each is checked again just before the write, and every detach is recorded on the parent's state. The task stays in the catalogue and on the graph, and a reopened task is attached again. Without the switch nothing changes.

## 3.100.1

### Fixed

- **Merge trains in the programme graph:** a merge train pull request is now a carrier. It no longer joins each member task's PR history, gets PATH and STATUS blocks written into its body, wins merged PR backfill over its member on an exact merge time tie, or shows as a PR without a task.
- **Issue closure after a merge train:** the closure check no longer holds an issue because a merged train's one UAT line waits on another member's owner test. It releases the issue only when every member the train carried that references it owes nothing by its own strict UAT line and is not named as owing the test; a member with no strict line, a member merged apart from the train or a pasted member table keeps the hold.
- **Merge train body:** each link line names its member and that member's UAT state, so a reader can tell which member answers for each issue.

## 3.100.0 (Threads self-check CI waits)

### Added

- **Threads waiting on CI arm their own check-in:** the Projects managed block tells every thread to arm a check-in about 15 minutes out before ending a turn that waits on CI or any outside event, instead of relying on that event alone. The Projects skill tells every brief to say so.
- **Hourly nudge flags quiet CI waits:** a new step runs on every nudge, the no-change path included. It lists each thread quiet for 20 minutes or more whose pull request CI is still pending, or finished after the thread's latest message, under `CI WAIT QUIET`, and the coordinator pings each one that turn. The same thread listed again on the next run goes to the owner.

### Changed

- **Projects wording trims:** a few managed-block and skill lines are shorter, with no rule dropped, to keep both under their byte caps.

## 3.99.0 (cloud and CI findings keep asking until they clear)

### Changed

- **Held and skipped sweeps turn red:** each held sweep pass and each skip now prints a titled warning with its code. On the hourly start or a start by hand the sweep gate reads the last runs' warnings: three sweeps in a row held, or skipped for the same reason, or three hourly gate runs in a row skipped because governance is off, turn the gate run red with the step that clears it. Activity runs never go red for this, and the first clean run ends it. The gate's built-in token gains `checks: read` to read those warnings.
- **The sweep gate tells a missing programme file from a refused read:** only a 404 means there is no file; a 401, 403 or server error on the binding is no longer read as governance off.
- **Dependabot pull requests never wait silently:** when auto-merge is off in the binding, the binding cannot be read or no ruleset requires a check, the pull request gets the one marked comment naming why. The template moves to v4, so governed copies show drift until `toolkit governance security` refreshes them.
- **Shard timing drift with no App fails the daily run:** a report-only run that finds a refresh due fails with the owner's step (`--fail-if-due`), and a refresh pull request open over 7 days fails the run naming it.
- **Fallback-risk findings show on the pull request:** under GitHub Actions each one is also a file and line annotation.
- **Re-bump without a key checks instead of repeating a note:** with no push key the workflow lists the owner's open pull requests that carry a version bump and fails naming them, or ends green and silent when there are none. A held re-bump comment keeps the day the hold began, and a hold over 7 days fails the run naming it and the hand command.

## 3.98.1

### Changed

- **State document reads:** a single read of a state document over 1 MB now uses the same blob read as the sweep's snapshot. Tests now pin the failure code for a blob that cannot be read, and cover a write of such a document read back at its own commit.

## 3.98.0 (findings keep asking until they clear)

### Changed

- **An action-required update report keeps asking:** while it is open, every bridge hook run prints `Toolkit: action needed (...)` with the cause, how many session starts in a row have seen it and the report's file name, and says to tell the owner before other work. A repeat of the same result writes no new report but still prints the line; a run that needs no action clears it, and cleanup never deletes the open report.
- **Rule-drift notes repeat:** the repository-rules note shows at every session start while the finding holds, with its count, and names the step as due before the current task ends instead of "when convenient". It still never halts work.
- **Held programme refreshes are counted:** held runs keep `held_streak` and `held_since` like skips, an incomplete inventory is held rather than done, the session line shows the count, and TASK HEALTH flags three held runs in a row.
- **Task health shows age and peers:** a flag that has stood a day or more shows its age in days, and the session line names other computers' flags for the same repository.
- **Unverified is not conformant:** an online `toolkit governance check` that could not confirm a setting reports `unverified`, exits 3 and names the repository admin's step. Offline runs keep exit 0.
- **Merge-train ejections are listed:** the build prints a next step for each ejected member and the train body gets an `Ejected` section.
- **Plain-text check:** unreadable settings or baseline are drift in `--check`, and a stale baseline allowance fails a full run until `--prune-baseline` lowers it.
- **Hook pack:** a known-bad row over 30 days old fails the run unless it names its tracking issue in `issue`.
- **Bridge hook errors are counted:** a hook that keeps stopping on an error says how many session starts in a row and to tell the owner.
- **Work-queue-only attention:** when every open finding is on the work queue, the session-start action names the queue step and no longer offers an ack, which a work-queue finding refuses.

## 3.97.0 (Merge by card in Claude Code)

### Fixed

- **VPS daily security report template says notifications are required:** its notes line, the skill README, checklist, description, routing table and safety matrix now match the check, where a missing notification is a FAIL row, instead of saying notifications may be set up.
- **State commit read-back:** the check after a state commit now compares every written file with Git's own blob id of the written text, computed locally. It no longer depends on how GitHub shapes its answer for a created tree, which may list only the top-level folder of a nested file. An id GitHub does list must agree, and any mismatch is refused.
- **Large state documents:** the programme sweep now reads a state document over about 1 MB whole by its blob id, instead of holding it as unreadable. GitHub's one-request state read leaves out the text of such a file. A pass that cannot fit those extra reads in its budget stops before any write. The check after a state commit compares blob ids instead of reading those files again, so it never stops a commit that has already landed.
- **Queued sweep runs:** a cloud sweep run that only queues behind another sweep no longer cleans footers, since it ran no pass and holds no lease.

### Added

- In Claude Code on this computer, a tap can replace typed `merge N`. When the merge hold refuses a merge that names its full head SHA, it hands back one exact card: "Merge owner/name#N at <short SHA>?" with Merge and Not now. The owner's tap on Merge approves that pull request at that commit, once. Not now approves nothing and withdraws an unused approval for it.
- The card counts only in a chat the owner started, shown exactly as given, as a plain tap. A changed card, a card asked with its answer filled in, words typed into Other, an answer the host marks as idle, a follow-up, typed text or noted, an answer with a field the reader does not know, and a launched, resumed or unmarked session record nothing. Nothing is refused for the card's sake, so ordinary questions are untouched.
- A card event whose environment holds `TOOLKIT_HOST_SESSION` records nothing: the host's hook process carries none, and a session's shell commands do. Two command-line shapes are refused like a fed prompt, read from the text alone: one that names a hook script (or a file named after one, such as its tests) and a tool event (`PreToolUse`, `PostToolUse` or the card functions) and also runs node, bun or deno anywhere, unless the word straight after it is `--test` or `test`; and one that names a hook script and has a command starting `env` whose leading words (dash options or NAME=value) include `-i`, `--ignore-environment` or `-` as a word of its own. Ordinary work of either shape is refused too, such as a search or commit message about the hooks chained with any node run; run those as separate commands.
- Known limits: this is a tripwire, not a lock. Any command or script that starts a hook script without `TOOLKIT_HOST_SESSION` can still feed a card event in the owner's own chat, because the refusals catch only those two exact shapes (a wrapper before `env`, other `env` option spellings, clearing the variable another way, a node one-liner or a saved script all get through), as it can already feed typed `merge N`. A host that answers the card itself, with no tap, is not told apart either: a permission answer from an SDK callback, a permission hook (from any plugin or from settings), a permission-prompt tool or a launcher, a reply a connected client sends to a background session, and an automatic answer the host does not mark.

### Changed

- The order for a merge that needs the owner is now: task auto-merge when it applies, then the card, then typed `merge N`. Codex keeps typed `merge N`. This card records nothing in a cloud session, where the Claude Projects merge card applies instead.
- Hook pack rows may use a placeholder in an object key, so a card answer can be keyed by its question.

## 3.96.0

### Added

- **Speed-first CI in `secure-ci-cd`:** a new guide, `templates/cicd/ci-speed.md`, aims CI at the shortest wait from push to a trusted green check without dropping a security gate or a test. It says what to measure first (runs per commit, cancel causes, jobs per run, queue versus run time, peak jobs against the account's concurrent job cap, setup times) and ranks the fixes cheapest first: light runs for title and body edits, concurrency that cancels only stale runs, fewer and fuller jobs, docs-only skips that keep required checks reporting, shard balancing, caching only where setup is slow, and flake hunting. Free fixes come first; a paid plan raising the cap stays the owner's call. The Toolkit's own measured CI is the worked example. The skill and the setup prompt point to it.
- **New CI check-up rows:** `speed.edits` (an edit reruns heavy jobs), `speed.concurrency` (no group, a pull request group keyed on the commit SHA so stale runs are never cancelled, an edit cancelling the run on the same commit, or pushes sharing one group in a pull request and push workflow, so a burst of merges loses a waiting run) and `speed.slots` (a measured run that starts more than half the account's concurrent jobs). The settings file takes `concurrent_jobs` (default 20, the GitHub Free cap). All three are CHECK rows for the agent to judge.

## 3.95.1

### Fixed

- **Evidence-store merges in cloud sessions:** a cloud session can now merge its evidence store's pull requests under the standing custody permission, as a computer session already could. A cloud session starts in the folder that holds the project's clones, so it had no cached parent binding and the merge hold refused every store merge for want of the user's approval. The hold now reads the parent's merged binding on demand in cloud sessions, with the same bounded read session start uses, and accepts an explicitly named store merge from that folder when the parent's clone sits in it. Every other check stays: a fresh merged binding that names the exact store, a private writable store, its default branch as the base, the full head SHA and a plain merge commit. Other repositories stay gated as before.

## 3.95.0 (rolling merge trains)

### Changed

- Controllers now run rolling merge trains on their own. While a landing is in flight, ready pull requests board the open train; when main frees, boarding closes, the train catches up with main, bumps once and merges after one CI run, and the next train opens at once. A lone ready pull request merges alone, and no pull request waits on a train. The Controller routes its merge step to the page that holds the train rule, the Claude Projects skill points there, and the hourly nudge flags ready pull requests that no train holds.
- Running a merge train needs no planning or build gate and runs on the small model tier. The lane never fixes a conflict: it ejects the member and that member's builder fixes it. A train needs no review of its own once `verify` passes and CI is green; only files two or more members change get a short delta review.
- The Claude Projects coordinator never resolves its own project-chat post or the reply thread under it, since that hides the chat message; quiet reply threads no longer close after six hours. It resolves a thread only when the thread has its own session, is no task home, every pull request it lists is merged or closed, nothing is owed by the owner and its last report is final. The hourly nudge sweeps blocked, review-ready and done threads against that checklist.

### Added

- `toolkit-merge-train.cjs catchup` merges main into a stacked train after the earlier landing and adds the one bump, with no rebuild or force-push.
- A merge train holds at most six members (`build` refuses a seventh), and its body carries every member's `Pack changes` lines (`pack_changes` in the manifest). A member that fails CI or its delta review is ejected at once and the rest carry on; nobody edits a train or member body while its CI runs.
- A stacked train's pull request targets the running train's branch until that train lands, so the version check does not report its waiting fragments as unfolded; it then targets main before `catchup`.
- In Claude Projects the train's merge card goes up in the train thread, which runs `land` and the merge itself, because a relayed tap does not count there; the fallback is the owner typing `merge PR N at <full SHA> as a merge commit` in that thread.
- `toolkit-merge-train.cjs verify` lists the files two or more members change (`overlap`) and the review the train needs (`review`).

## 3.94.0

### Changed

- An acknowledged programme finding is now a promise: `ack` needs `--next <step>` and sets a due time (24 hours ahead unless `--due` gives one, at most 72). Past due the finding is new again, counts as waiting on the owner at once, and `attention` prints it as OVERDUE with the promised step. Acknowledgements made before this change fall due 24 hours after their last change.
- A holder order's dry run now runs every write against an in-memory copy with the real run's content checks (fence, finding state, field limits, document validation), and reports each write as `WOULD_RUN` or `REFUSED` with its code. An order whose `ack` step or `dispose` reason is over 200 characters is refused whole.
- Every reported finding prints its next step; findings that printed "undefined" now print their code's next action.
- The board's "Sweep stuck" warning is also a `SWEEP_STUCK` finding, so it reaches the Attention line. Only a sweep pass resolves it.
- Session-start lines for programme attention, a failing hourly sweep and a failed checkpoint now end with who acts and when.
- The Projects daily check-in reads device task-health files from the evidence store and adds their flags to `TASK FAILING`.
- A merge record names the G2 report's evidence-store path and PASS head, and the report is archived before the record. A cloud session that cannot write the state store hands holder orders to a computer session with the order's expiry as the deadline.

## 3.93.1 (PR edits no longer cancel CI checks; Work queue named at session start)

### Fixed

- The personal-data guard's git hooks now find the guard in the Toolkit's own checkout (`skills/secure-ci-cd/scripts/personal-data-guard.cjs`) when there is no `.github/scripts/` copy, so commits and pushes there run the real guard with no hand copy. With neither file present they still block.
- In a Toolkit checkout the installer now installs or refreshes only the hooks (no guard copy, no workflow) instead of refusing, so rerunning it repairs an older hook. `--check` there reports an outdated hook as drift; no hooks at all is still fine.
- The pre-push hook's plain-text step finds the check's in-repo source the same way, so a push from the Toolkit's own checkout runs it on the changed files, as other repositories with a copy already do.
- In a Toolkit checkout, a leftover `.github/scripts/personal-data-guard.cjs` would run in place of the in-repo guard, so the installer warns about it and `--check` reports it as drift. A repository counts as the Toolkit only when it has both the guard source and the governance conformance script, so one stray file does not make another repository skip its guard copy and workflow.
- **A pull request title or body edit no longer cancels the Validate run in progress.** The edit run now waits for it and then runs in full, so the newest event still finishes last and a fixed body still clears the required check. A new commit, an open or a reopen still cancels the older run.
- **A cancelled Validate run reports `validate` as cancelled, not failed.** The aggregate job now runs with `if: ${{ !cancelled() }}`: it still runs and fails when a shard failed or timed out, but a run that was cancelled no longer fails with "no shard summaries". The secure CI/CD prompt template says the same for the final job.
- **The programme sweep no longer reports a false `CHECKS_RED` from a cancelled run.** A cancelled result of a required check is set aside when the same check has another result at the head; a check whose only results were cancelled still counts as failed.
- **Governance App check test:** the check that a missing governance App never changes the conformance exit code now runs the App reader for both a found and a missing App, and compares the drift findings as well as the exit code. Before, it ran offline, so the reader never ran and the check proved nothing.
- **Code comment:** the evidence-store exemption comment in the governance state script sits above the function it describes again.
- **Large state documents, single reads:** a gate, checkpoint or other single read of a state document over 1 MB now reads it whole by its blob id. The Contents API leaves out the text of such a file, so these reads used to stop with "too large to read".
- The issue-closure check now refuses a `gh issue close` or closing PR write hidden in a PowerShell hash value (`@{a=gh ...}`), in a block inside a parenthesised group or hash literal after a data command, behind a `#` or `<#` or single quote inside a `cmd` script, in a here-string or heredoc given to `iex` or `pwsh -Command`, in `iex(...)`, or among the arguments after a POSIX `-c` script (as separate words, one word run by `$1` or `eval`, or several words joined by `$@`). A hash value that starts a runner or Start-Process, a data command's script block followed by `.Invoke()` or piped to an invoker, a PowerShell cmd script with embedded quotes and `iex` text built by `+`, `-f`, `-join` or a method call are read or refused too.
- Where PowerShell may run the command, a guarded gh command with a parenthesised argument (`gh ('issue','close','1')`) or an `@name` splat is refused by name; reads such as `gh api $url` and flag values such as `--assignee @me` stay allowed.
- Two `gh api graphql -f query="$query"` calls after one literal `query='...'` assignment are no longer refused with the wrong advice.

### Changed

- The Claude Code and Codex session-start attention line now names the longest-stalled work-queue task, its code, when it was flagged and its next step, read from this computer's attention cache.
- A task natively blocked by another open task on the graph that is itself moving is no longer raised as idle; a blocker written only on the page is answered by a dispose naming it.
- A refresh that could not read every open pull request raises no work-queue findings.
- Work-queue rows show the acknowledged marker for a stalled-task finding acknowledged before acknowledgements were refused.
- The controller takeover playbook says a work-queue finding takes an action or a dispose, never an acknowledgement.

## 3.93.0 (Coordinator resolves finished threads on relay; cloud merge hold; remove toolkit review fixes; one-app remove toolkit and a setup bank asked once)

### Changed

- The Projects coordinator now resolves a finished thread in the turn it relays the thread's final result, including when the thread's pull request merges or closes. The hourly nudge becomes the backstop rather than the only resolve path.
- The hourly nudge lists a finished thread even when it cannot prove the result reached project chat, marked "relay unverified", so the coordinator relays the one-line result and resolves it instead of the thread staying open.
- Controllers now own every finding: any warning, alert, failed or skipped check, review Low or owed step that a Toolkit check, task, hook, CI job, sweep or report raises gets an action and a deadline the turn it is seen. An acknowledgement, log line, count or relay is not an action, and a missed deadline or a repeat goes to the owner once with the exact step.
- A review's Low findings now go on a follow-up task that joins the lane's next slice or starts within 3 days, and each real gap found by the CI check-up during planning gets its own slice or task.
- The Projects daily check-in raises `TASK FAILING` for a task whose last run failed or missed its schedule, and `PR ATTENTION` for an open pull request with a failing check, a ready one with no UAT verdict, or one with no update for 3 days, review-notification pull requests included. A project whose missing tasks were reported 3 days ago is raised again so the owner can open that project.
- Source-watch notification pull requests are triaged by the controller within 3 days. Release-readiness audits give every unresolved or deferred finding an owner and a tracked follow-up. Leftover-file scans offer the removal pull request in the same turn. The agent reviewing the server daily security report escalates a warning seen three days running to the owner, leaving the status as the evidence shows.
- Review follow-ups now carry `POST_SHIP` items as well as Lows, a pending UAT ask stays on the owner's waiting list until it is answered, and stranded work gets a successor or a recorded hold.
- The daily check-in keeps a verified plugin gap on the owner's waiting list every run until it clears. Unreadable governance that lasts a day is raised with the owner once. A push whose credential check could not run is followed by the local security scan the same turn, and a secret pasted into chat stays an owed rotation until the user confirms it.
- **Cloud sessions run the merge hold:** a Claude Code cloud session, including every Claude Projects thread, now runs the merge hold as a computer does, instead of skipping it. The undecided-repository hold stays off there (a Projects override) until the no-freeze governance question ships, since a cloud container cannot keep the owner's answer. Issue closures the cloud check cannot prove unsafe stay advisory. `toolkit governance status` says "merge hold runs" for a cloud session.
- **Projects merge card taps count:** in a Projects thread, a tap on Merge on the decision card `Merge owner/name#N at <full head SHA>?` counts as the owner's approval for that pull request at that SHA, once. Only the host's own card answer counts: not Not now, another option, a relay or a replayed card. The merge thread posts the card itself, so the tap reaches the session that merges.
- **Projects task auto-merge switch read by the hook:** the project line `- Task auto-merge: On` is read from the owner's project instructions block in the host's session context at the start of a thread's first prompt (never from the shared-file, repository or folder lists beside it), and a refusal in a cloud session names the exact merge card to post, and with it On a merge with no tap passes on the computer's standing checks (fresh enabled binding, merge commit pinned to the full head SHA, clean merge scope). The Projects skill's parity table says the merge hold runs, and its overrides list now names only the undecided-repository hold as skipped.
- **Typed merge:** a pull request that changes `toolkit-remove.cjs`, `toolkit-remove-parts.cjs` or `toolkit-commands.cjs` now always waits for the owner's typed merge.
- **How-to:** typed Toolkit commands get no line on the message that carries the governance question.

### Added

- Hourly nudge first-line warnings `RESOLVE DUE: <n>` (finished threads waiting to be resolved) and `THREAD SCAN INCOMPLETE: <read> of <total>` (the thread sweep did not cover every open thread, so its "none" cannot be trusted).
- The nudge keeps its resolve candidates in its state file and repeats them on a no-change run until they are resolved.

### Fixed

- **Host pulse never sends a healthy ping for a sick host:** a degraded or emergency pulse with no failure heartbeat URL now skips the ping, so the off-host monitor raises its missed-ping alarm instead of seeing a healthy host. A state other than normal, or failing services, that stays the same is alerted again every `REMIND_EVERY_PULSES` pulses (default 24, a day on the hourly timer) instead of once.
- **VPS daily security check escalates:** it exits 2 on an overall FAIL and 3 when a configured notification fails to send, so the systemd unit shows failed. A daily notification is now required: with none set, the notification row is FAIL. The installer and docs name the owner as the reader.
- **Failed nightly n8n backups reach the owner:** the backup template's systemd unit names an `OnFailure=` alert unit (tested before the timer is enabled), and the cron example mails a failure line through `MAILTO`.
- **Workflow checks stop passing with personal data (breaking for some repositories):** the validator fails a workflow in the canonical folder that holds a real email or a production URL, which also stops the live import before it starts (prepared imports keep it as a warning), and names the JSON path, never the value. A host that is itself an expression is not a finding, and well-known public API hosts (a short built-in list, such as `api.openai.com`) pass with no policy file. **Remedy:** add each other host or email domain the workflows really need to `allowedUrlHosts` or `allowedEmailDomains` in `n8n-workflow-policy.json` at the repository root; entries now add to the defaults instead of replacing them. The sanitiser exits 2 when real data may remain, prints those findings even with `--quiet`, and passes only with `--accept-warnings` (`-AcceptWarnings` in the PowerShell wrapper) once reviewed.
- **Closed tasks can leave the programme parent:** GitHub caps a parent issue at 100 sub-issues. The reconciler no longer attaches, moves or reorders a closed `COMPLETED` or `RETIRED` task back under its parent, so the controller can detach closed tasks to make room for new ones. A closed task that still has open sub-issues or unfinished catalogued tasks under it keeps its native parent. A detached finished task is read on its rotation turn or when it changes, not every sweep pass. A reopened task needs its native parent again.
- **Parent completion checks the catalogue too:** the programme parent closes automatically only when every catalogued task is closed or finished, so a task that could not attach (or was detached) still holds it open.
- **Exact task removal:** `remove toolkit` now removes and exports the exact Task Scheduler task it found, so a task name with wildcard characters such as `[1]` can never match a different task. Two tasks with one name are left alone.
- **Copies and leftovers are kept:** a task carrying a recorded task's marker in another folder, and a recorded task that is still there but no longer Toolkit's, are now listed as changed by you and kept unless named with `--include`. Their record and the shared task runner stay with them.
- **Linked folders in the leftover report:** a linked `.github` folder is shown under "Not listed" instead of as the kept programme file, and a linked playbook folder is one line instead of one per playbook.
- **Plain results:** the apply result says "put back to the earlier value" and similar words instead of raw codes like `restored-previous`.
- **Damaged Codex line:** when the plan said Codex's `config.toml` is left alone because its Toolkit lines are damaged, apply no longer reports that as a failure or prints it twice.
- `remove toolkit` asks first whether to remove Toolkit from only the app it runs in or from every app, and `toolkit-remove.cjs` needs that answer as `--app codex`, `--app claude-code` or `--app all`. One app removes only its own plugin, global rules file, settings, helper files and skill copies; scheduled tasks, Antigravity's copies and the Toolkit folder stay while another app still has the plugin. Running it in Codex no longer uninstalls Claude Code's Toolkit.
- Codex `setup toolkit` no longer stops and shows the question bank again after its own plugin install writes the plugin's tables into `config.toml`. The approved helper limit carries over when only those tables changed and the edit is the same, so the instruction limit, Antigravity copy and global rules steps run in the same pass. Any other change to the file still asks again.
- A setup preview (`--plan`, `--explain`) shows the bank exactly as the run shows it, with the same reference, and runs from the managed checkout like the run does. Before, a preview's reference was never accepted by the run.

## 3.92.0 (the programme graph is the work queue)

### Changed

- The programme graph is now the controller's work queue. `CONTROLLER.md` says every NOW task always has a working lane, an owner wait or its next step done, and a freed lane takes NOW work first, then LATER by priority.
- The sweep's `TASK_IDLE` finding no longer treats an open PR with no update for 24 hours as moving its task, so work parked behind a stalled PR surfaces.
- The new `TASK_MERGED_OPEN` finding flags a task still shown in progress one quiet hour after every PR merged or closed.
- `TASK_IDLE` and `TASK_MERGED_OPEN` are work-queue findings. They are listed first in `programme.cjs attention` and in the parent's CURRENT block, and counted in the `Attention:` line. They cannot be acknowledged (`QUEUE_FINDING_NEEDS_ACTION`) and never count as waiting on the owner. A disposed one comes back when the task stalls again.
- The Programme Graph's PR cell says `merged` or `closed` when an open task's latest PR is no longer open.
- The Projects hourly nudge reads its lane queue from the programme graph first and raises `WORK QUEUE: <n>` for tasks that need the coordinator's step this turn.

## 3.91.11

### Changed

- **Governance App setup:** The steps to save the App's Client ID and private key now lead with GitHub's website (Settings, Secrets and variables, Actions: the variable on the Variables tab, the whole `.pem` text on the Secrets tab), each step stopping if the name is already there, then say to delete the `.pem` file. The guarded `gh` commands stay as the other way. Removal leads with the same page.
- **Governance on and off cover both halves:** The pull request that turns governance on always carries fresh cloud sweep copies (the sweep and its gate) pinned to the Toolkit checkout's own commit, which must be on main, and moves a version 1 binding to version 2; when the copies cannot be rendered it says why and how to fix it. The pull request that turns governance off also removes those copies. Both guides end with `toolkit governance check`, which now also reports cloud sweep copies left once governance is off.

## 3.91.10

### Fixed

- **Programme sweep docs:** the bridge doc no longer promises a footer-skip warning that a run never shows. When the refresh skips or fails, the footer step does not run, and the refresh's own warning, notice or failure says why.
- **Programme file reading tests:** the gate's parity table now covers a version 1 file carrying `parent_lifecycle`, and the `toolkit permissions` comment about the Codex block sits above its own code again.

## 3.91.9

### Fixed

- **New session after an update:** `setup toolkit` and `refresh toolkit` now end with a `## Start a new session` line naming each app (Claude Code, Codex, Antigravity) whose skill files or rules the run changed, because sessions already open keep using the old files; Codex, for one, keeps the old plugin folder's skill paths. Nothing is printed when the run changed none.

## 3.91.8

### Fixed

- **Skill descriptions in Codex:** Codex lists each skill with only about the first 200 characters of its description, so a trigger written further down was never seen there. `remove toolkit` and its full removal plan now open the setup skill's description (Codex had asked whether "remove" meant the computer, the repository or governance instead of showing the plan), and the Toolkit env and release-readiness skills put their trigger phrases first too. A check now keeps every quoted phrase or command in a skill description within the first 195 characters, and every description within 1,024 characters (the programme reconciler's was 1,051).

## 3.91.7

### Fixed

- **Programme file reading:** the cloud sweep gate and `toolkit permissions` now read the programme file the same way the sweep does. A hand-edited version 1 file that also carries a version 2 key, such as `governance: "disabled"`, no longer counts as governance on: the gate skips with a warning that the file is not valid, and `toolkit permissions` offers no repo block.
- **Remove Toolkit test:** the setup skill test now fails if the line allowing an app's own uninstall tool moves in front of the user's yes.

## 3.91.6

### Fixed

- Programme Sweep: a run started by hand from a branch or tag other than the default branch now stops with one warning before any App token is minted, and footer cleaning runs only after a programme refresh that ran on the run's own commit, so a skipped or failed refresh edits no posts.

## 3.91.5

### Fixed

- **Remove Toolkit in Codex:** `remove toolkit` always runs the full removal plan (scheduled tasks, app settings, hook records, helpers, skill copies, global rules, reinstall note and the Toolkit folder) after the user's OK. The setup skill's listing now names the plan script and says the app's own plugin uninstall tool is never the answer on its own, so a Codex session that cannot open the skill file still routes to the plan. Codex's own uninstall tool may do the Codex uninstall step once the user has said yes.

## 3.91.4

### Fixed

- Governance App setup now links an organisation-owned repository to its organisation's "New GitHub App" page, read from the repository's owner type. A personal App cannot be installed on an organisation's repository. When the owner type cannot be read, the steps show both pages.
- The cloud programme sweep, its gate, its merged-binding read and `toolkit permissions` now read a version 1 programme file as governance enabled, as the rest of Toolkit does. Such repositories were silently skipped.
- Every cloud sweep skip (no programme file, governance off, invalid or oversized file, another repository named, foreign evidence store, public state branch, App not set up) and the sweep gate's skip are now one visible warning that names the repository, the reason and the fix, instead of a quiet notice.

## 3.91.3

### Fixed

- **Setup's Antigravity question:** Once Toolkit's skills are copied into Antigravity, setup shows whether the copies match this Toolkit version ("Copied, up to date" or "Copied, N out of date"). It recommends "Keep current" when they match and "Copy and keep updated" only when some are out of date, instead of always recommending a refresh. If setup cannot read the copies, it says "Copied, could not check" and recommends a refresh, and the copies still count as there.

## 3.91.2 (fewer setup re-asks, and Antigravity in Claude Code setup)

### Changed

- **Codex hooks no longer void setup answers:** The "Toolkit hooks in Codex" status line takes no answer, and setup never changes it, so its state is no longer bound into the setup bank reference. Turning the hooks on in Codex's `/hooks` while the table is open keeps the same bank, and your answer still applies.
- **Antigravity in Claude Code setup:** Claude Code setup now offers "Copy Toolkit's skills into Antigravity?" too, whenever Antigravity is on the computer, as Codex setup already did. It is one folder on the computer, whichever app sets it up, so a removal run from Claude Code can be undone from Claude Code.

## 3.91.1

### Fixed

- **Merge train build:** `toolkit-merge-train.cjs build` refuses a branch that is checked out in another worktree, before it changes anything, so a train can no longer leave another checkout out of step with its branch.
- **Merge train body:** on a train whose UAT line waits on an owner test, members' closing lines become `Refs` lines, so the issue-closure check passes; each member's own closing line still closes its issue when the train lands.

## 3.91.0 (reinstall after remove toolkit without hand repair)

### Fixed

- **Cloud sweep follow-up:** after its wait the follow-up starts nothing when another sweep is already queued, running or newer. It also runs when the footer step fails, and its built-in token can read contents, so the checkout works on a private repository.
- **No paid waits:** on a private repository no runner waits an hour after a pass stopped mid-way at GitHub's hourly App limit; the hourly gate resumes it from its board note. A pass that found the limit already at the margin keeps its one follow-up, and a pass stopped by its own time limit still follows up at once.
- **Footer cleaning at the limit:** a run that stopped at GitHub's hourly App limit skips footer cleaning, so it never spends the safety margin.
- **No red runs on a GitHub blip:** a 5xx, a 429 or a dropped connection in the gate or the follow-up ends the run green with a notice; the next start tries again. A missing token or repository, a 401, 403 or 404, and any other error still show red.
- **Cloud jobs contract:** the programme sweep's row names the gate workflow that holds its hourly cron, and `toolkit governance check` says the gate starts the sweep.
- **Store push refusal:** the store command the raw-push refusal prints now includes `--store`, a path in the store and `--repo-root`, so it runs as printed from the store folder.
- **Going back a folder:** the merge hold now reads `cd -` and `Set-Location -` as a step back to the folder before (bash's previous folder, or any folder in PowerShell's location history) instead of a folder named `-`, so `cd <store>; cd -; git push origin main` is judged in the folder the push really runs in. `cd -- -` and `Set-Location -Path -` step back too, and a bare `cd` goes home first, so `cd <repo>; cd; cd -` comes back to the repository. A push after a step back to a folder the same command never showed, after a bare `pushd`, or after `pushd +N`/`-N`, is refused with advice to name the folder.
- **Switches are not folders:** `Push-Location <folder> -PassThru`, `-StackName <name>`, `-Path`/`-LiteralPath`, `cd -L`/`-P`, `pushd -n` and cmd's `cd /d` now give the merge hold the real folder.
- **Timing test:** the closure scanner timing test may now grow its baseline to 2 MiB, so a fast Windows runner no longer compares a sample of under 5 ms.
- **Re-runs clear CI:** each run attempt of a test shard uploads its own summary artifact, and the `validate` check keeps the newest attempt of each shard, so re-running a failed shard can turn `validate` green.
- The leftover-files scan now lists the cloud sweep workflow copies in repositories with governance off, and says when one was edited by hand.
- The cloud sweep workflows' header comments now hold both in the Toolkit and in a governed repository's copy (CI trigger, where the gate script and the refresh come from).
- `toolkit governance check` re-renders a cloud sweep copy at its own Toolkit commit, when the checkout has it and the render is unchanged since, so a hand edit with a recomputed hash shows as drift instead of an older copy. It uses the CI workflow the copy itself names, so renaming or removing that workflow only makes the copy outdated. This covers copies pinned from this release on: the render now lives in `repo/scripts/toolkit-cloud-workflows-render.cjs`, so copies pinned before it keep the hash check until their next rules refresh.
- The governance check's note for an out-of-date copy now says it differs from what a refresh writes (an older Toolkit commit, an action pin or the CI workflow it follows), not only that its commit is older.

### Changed

- **Codex hook records:** `remove toolkit` now also takes out Codex's approval records for the Toolkit hooks (`[hooks.state."ai-agent-toolkit@ai-agent-toolkit-local:..."]` in `config.toml`) and the empty Toolkit plugin cache folder, once the Codex plugin is uninstalled. It backs up the file first, and the edit must read, with Python's `tomllib`, as the old file without exactly those tables; otherwise the file is left alone with a by-hand step.
- **Codex reinstall:** Codex setup no longer treats leftover Toolkit hook records alone as an earlier install. A computer cleaned by an older `remove toolkit` now installs the plugin without being asked for the old marketplace folder.
- **Reinstall note:** `remove toolkit` saves a note in the kept backups (`~/.ai-agent-toolkit/backups/remove-toolkit/reinstall.json`). It names the helper stack each app had and the checkouts whose scheduled tasks it removed; no keys.
  - `setup toolkit` puts the helper agents back for that stack where none are installed.
  - On Windows, setup lists the removed tasks with their exact `plan` and `apply` lines for the owner's OK. It never creates the tasks itself.
- **MCP key warning:** The removal plan lists each MCP server whose key helper runs `toolkit-env.cjs` from inside the Toolkit folder. Such a server gets no key until Toolkit is reinstalled, and its key stays in the credential store.

## 3.90.0

### Added

- **Cloud sweep in every governed repository:** `repo/scripts/toolkit-cloud-workflows.cjs --repo <repo>` copies the Programme Sweep and its gate into a governed repository. Each copy is the Toolkit's own file, pinned to the Toolkit commit it came from, and checks the public Toolkit out into `.toolkit/` to run its scripts. The gate follows the repository's CI workflow when one is named with `--ci-workflow`. It pins only a commit on main from a checkout whose origin is the Toolkit repository, and refuses a Toolkit source checkout, a default branch other than `main`, and a same-named file that is not a Toolkit copy. Shard Timings is not copied.
- **Governance enable and refresh:** The repository rules install or refresh adds the copies while governance is on, and the governance enable pull request carries them. `toolkit governance check` reports a missing or hand-edited copy as drift and notes one pinned to an older Toolkit commit, including one whose action pins Dependabot bumped.

### Changed

- **Sweep action:** The cloud sweep runs the Toolkit's scripts from its own checkout and keeps the checked-out repository as the binding and working folder, so the same steps work in a governed repository's copy.

## 3.89.0 (merge trains)

### Added

- **Merge trains:** `repo/scripts/toolkit-merge-train.cjs` lands several reviewed pull requests with one version bump and one CI run. Each member boards at the exact head its review passed, as its own merge commit, so it keeps its own commits and review. `verify` refuses anything else in the train, `land` checks live heads, main and RISKY owner OKs and names the one head to merge, and a conflict, moved head or red CI ejects a member instead of patching the train.

## 3.88.1

### Fixed

- Governance App setup no longer lets a second person overwrite an existing App by accident. When the repository already has the App variable or secret, setup says to reuse that App instead of offering a new one, and every printed save command stops when it cannot read the names and asks for a typed `replace` before overwriting either fixed name; any other answer, or no answer, changes nothing. A half-set repository gets a command that sets only the missing name.

## 3.88.0 (remove toolkit does the full uninstall)

### Changed

- `remove toolkit` now removes everything Toolkit put on the computer after one OK, not only scheduled tasks and global rules: Codex's helper limit block, Claude Code's subagent limit (only while it holds Toolkit's value), the helper agent files Toolkit generated, the skill folders it copied, and last the Toolkit folder `~/.ai-agent-toolkit`, keeping `env` and the backups. The Claude Code preferences chosen at setup, such as no AI attribution, are listed and kept. The folder waits until no Toolkit plugin is installed, and the result prints the exact plan line to finish with. The plan prints each app's plugin uninstall lines, which the agent runs after the OK, and the app screen to use when the command line is missing.
- The README's Remove section is now one command plus what stays on purpose.
- The personal-data guard installer refuses to install into the Toolkit's own repository, and `--uninstall` removes a clone's guard hooks and puts back any hook they set aside. `--check` in a Toolkit checkout points at `--uninstall` when guard hooks are left over.

## 3.87.0 (cloud sweep runs to GitHub's limit and resumes)

### Changed

- **Cloud sweep has no request cap of its own:** the scheduled sweep on GitHub no longer stops at 1,500 requests. It reads until GitHub's remaining hourly count for the governance App reaches a safety margin, a tenth of the hourly limit GitHub reports (never under 200), then saves where it got to, and the next run resumes with changed and new tasks first. The margin keeps room for the repository's other governance jobs. The computer's caps stay as they were.
- **No fixed limits that can stall a big board:** the changed-issues list is read oldest change first from the last update time it reached, so a list longer than one pass can read carries on next pass instead of starting over. PR discovery's budget grows with the board (sixty requests, plus one per twenty tasks and two per task read), and the open and closed PR lists are read whole within the pass's own request budget.
- **A calm note instead of an alarm:** when a pass stops early, the board's freshness line keeps the pass's time and adds a short note, such as "Paused at GitHub's hourly App limit; the next run picks up the 340 tasks left." The warning `⚠️ Sweep stuck` appears only when no pass has finished for six hours and the passes in those hours read fewer than ten tasks. The evidence store keeps the recent unfinished passes in `sweep-history.json` beside the lease (a pass that finishes writes nothing there), so an older sweep's lease check is unaffected.
- **One governance App per repository:** setup and the docs now guide one GitHub App per governed repository, so each repository gets its own hourly allowance. The pre-filled "New GitHub App" link is named for the repository, within GitHub's 34-character limit. `toolkit governance check` still reads only the variable and secret names, so it cannot tell whether two repositories share an App.
- **A near-free gate in front of the sweep:** a new gate workflow holds the hourly start and also runs on issue, comment and pull request activity from people and when a Validate run finishes. With only the built-in token it starts the sweep when the board shows a saved place to resume, when anything changed or a CI run finished since the last successful sweep, or after six quiet hours; otherwise it ends in seconds. Activity during a running sweep queues one more run behind it, unless a follow-up is already waiting to start the next one. A pass that starts with the App's hourly count already at the margin ends green with a paused note instead of a stop, and follows up once the limit has reset. Bot activity, the sweep's own included, is ignored before a runner starts.
- **The sweep follows up on itself:** a pass that stops early after reading something starts one more run, once GitHub's hourly App limit has reset or at once after its own time limit, so a backlog keeps draining when GitHub drops an hourly start.
- **A pass that saves nothing keeps its place:** when the state branch is busy and a pass saves nothing, the changed-issues bookmark stays where it was, so the next pass reads those changes again.

## 3.86.1

### Fixed

- **Store push refusal wording:** the default-branch merge hold now follows `Push-Location` like `cd` and `Set-Location`, so a push to an evidence store reached that way is judged in the store's own folder and refused by the store guard with the store-command message. Before, it was judged in the starting folder and got "push to another branch and open one", which is wrong for a store and made an agent hold back the store command too. A default-branch push whose remote is a bound store not named `TRANSPORT-*` also shows the store-command message. The push stays refused either way, and a command with several refused pushes names each reason once.
- **Folder stack:** the merge hold now goes back a folder on `popd` and `Pop-Location`, so `Push-Location <folder>; Pop-Location; git push origin main` (or the `pushd`/`popd` pair) is judged in the folder the push really runs in, and a default-branch push there is refused. A `popd` or `Pop-Location` with nothing saved in the same command leaves the folder where it is, as the shell does.
- **Merge target after `Push-Location`:** a merge that names no repository, after a `Push-Location` in the same command, is now refused like one after `cd`, because its repository cannot be told.

## 3.86.0

### Changed

- **Shard timings catch-all:** The Toolkit Shard Timings workflow also starts on a push to `main`, in case the daily schedule stops firing. A push run first checks whether a refresh ran in the last 24 hours and skips the refresh when one did, and only one run goes at a time.

## 3.85.0

### Changed

- The cloud Programme Sweep now cleans the "Generated by Claude Code" footer from posts the repository owner wrote in the governed repository and its evidence store, after each refresh, so footer cleaning no longer needs a computer's sweep. It reads the last 26 hours, or further back when a manual run gives `footer_since`, and writes only counts to the run summary. Refused review-body edits warn and wait for a manual clean; any other failed edit fails the step. The evidence store token gains issues and pull requests write for this.
- `toolkit-github-footer-sweep.cjs` takes `--author <login>` to clean one named author's posts, for a sign-in, such as a GitHub App, that is not that person.

## 3.84.1

### Fixed

- The install check's header comment no longer says it reports Codex's Toolkit state.

## 3.84.0

### Added

- The Toolkit Shard Timings workflow refreshes the test shard timings on GitHub once a day and when started by hand, so it no longer depends on a computer being on. Its built-in token only reads. With the governance GitHub App it opens the refresh pull request with an App token limited to contents and pull requests write, so that pull request's checks start; without the App it only reports. It never runs for pull requests or forks, and the cloud jobs contract lists it.

### Changed

- `refresh-shard-timings.cjs --open-pr` opens no new pull request while an earlier shard timing pull request is still open. When `TOOLKIT_SHARD_PUBLISH_TOKEN` is set, the push and the pull request use that token through environment-only git settings, never a command-line argument or saved config.

## 3.83.1

### Fixed

- Claude no longer reports Codex's Toolkit state. Claude Code session start, a Claude app chat and Claude setup's install check stop saying that Codex runs an older Toolkit or that its Toolkit hooks are off, not reviewed or changed since approval. Codex still reports its own state in its own setup and checks.

## 3.83.0

### Changed

- The scheduled programme sweep can now read and redraw a whole board in one pass. Its request cap is 1,500 on GitHub and 600 on a computer, where it shares the signed-in account's hourly limit. Every other refresh keeps 300. A task now starts only when its reads and the pages already owed also fit within what GitHub reports as left for the hour, above the low-remaining mark, so a larger cap never draws pages past GitHub's limit.
- The cloud Programme Sweep workflow starts at minute 41 instead of 17, because GitHub delays and drops scheduled runs at the top of the hour. It also runs after every push to main, so each merge refreshes the board even when GitHub drops an hourly start. It never runs for pull requests or forks.
- The sweep's summary line now shows its request cap and whether the pass completed, beside the tasks read and the tasks still queued.

## 3.82.0

### Changed

- Projects posts: owner questions now come last, below the ELI5 line, as part of the "Text first, card last" rule. **Waiting on you** keeps the other asks just above the ELI5 line.
- Projects hourly nudge: flags a post with anything but its questions after the ELI5 line, or a question above it.

## 3.81.0

### Fixed

- **Raw pushes to the evidence store:** the shell hook (Claude Code and the Codex helper hook) now refuses a raw `git push` to an evidence store that an enabled binding cached on this computer names, whether reached by `cd`, `pushd`, `Set-Location`, `Push-Location`, `git -C`, `--git-dir`, a `GIT_DIR=` prefix, `--repo`, a URL (https, ssh with a port, `www.github.com`) or a nested shell, deletes included and dry runs excepted, and points at `toolkit-store.cjs save`. Before this, the permission blocks only left raw pushes out, so auto mode could run one with no prompt. Pushes to other repositories, the store command itself and computers with no cached binding are unchanged.

## 3.80.2

### Fixed

- The cloud programme sweep no longer refuses its evidence store as "not writable". A GitHub App installation token's repository read does not reliably show the token's own access, so the cloud sweep skips that one check. Its workflow mints the store token with Contents write, and the sweep lease's write proves it before any state is saved. The private-store and branch checks still apply, and a computer's pass still needs its signed-in account to have push access.

## 3.80.1

### Fixed

- The cloud programme sweep now names its stop code, and the HTTP status of a failed GitHub request, when a pass fails, so a failed run shows its cause. GitHub's own error text, tokens and keys are still never printed.

## 3.80.0 (command list as tables)

### Changed

- `toolkit cmd` now shows the Toolkit commands as small two-column tables (Type this, What it does), grouped Setup, Keys, Governance and Merge, instead of one long bulleted list.

### Added

- The toolkit-setup skill now handles a whole-message `toolkit cmd` or `toolkit command` when no prompt hook line came with it, for example when Codex hooks are off after an update: it runs the command list script and shows its output.

## 3.79.0 (faster setup and refresh)

### Changed

- Setup and refresh skip the Windows scheduled-task update while nothing it depends on has changed (Toolkit version, approval, task registry, discovered checkouts and each checkout's cached governance read) and the last clean update is under 24 hours old, and say so: `Scheduled tasks: unchanged since <time>; not rechecked.` The direct `toolkit update scheduled task` always checks in full.
- When the scheduled-task update is held, setup names each held row and its reason, so agents no longer run the slow direct plan again to find out why. The `toolkit-setup` skill tells agents not to run that plan during setup or refresh.
- A checkout whose cached governance read is fresh, certain and enabled is used without a network refresh or a wait for the refresh lock.
- The scheduled-task plan reports `timings_ms` per step and checkout, and setup prints `Scheduled tasks checked in N s.`

### Fixed

- Linked worktrees under the GitHub folder are no longer discovered as checkouts, so they no longer hold every scheduled-task update (and every setup) on the computer.

## 3.78.0

### Changed

- **Typed governance commands:** `toolkit governance status`, `check`, `discover`, `catalogue` and `security`, typed as a whole message, now tell the agent to run exactly that subcommand of `toolkit-governance.cjs` and nothing in its place. Typing `toolkit governance check` used to run `status` and the programme attention list instead. `toolkit governance migrate` gives you the command to run in your own terminal, because it asks for its own typed yes. `enable` and `disable` stay answers the governance gate reads. The command list and How to use show them all.

## 3.77.0 (holder orders and sweeps that finish)

### Programme reconciler

- **Holder orders:** a controller with no shell of its own (a web controller) writes its decisions into a holder order: the exact writes, for the parent's current holder and epoch, until an expiry at most a day ahead. The session it hands the order to runs `programme.cjs run-order --order <file> --session <id>`, which runs only those writes as the holder, stops at the first refusal and logs the order, its digest, the running session's hash and each outcome in the parent's private part. A rerun skips finished writes; `--dry-run` writes nothing. Claims, takeovers, `init-parent` and `migrate-state` never run from an order.
- **Sweeps draw their pages:** a sweep pass now budgets each task page at its measured cost (about seven requests) for every task likely to need one, and counts the requests that opened the store. A large parent no longer reads every task, runs out of requests and draws no page at all, pass after pass; its pages now fill in over a few passes and the stopped-pass finding clears.
- **A busy sweep says who holds it:** a refresh that meets another sweep's live lease prints the holder's host, start time and lease end, and its JSON carries them as `holder`.

### Issue closure guard

- **Merged owner-test PRs:** closing words for a task are refused while a merged PR in the same repository that references it still says `UAT: OWNER_TEST_NEEDED`, even if the task's page has not recorded the owed test.

## 3.76.0 (owner's one-command permissions apply)

### Added

- **`toolkit permissions --apply`:** the owner types it in their own PowerShell or terminal. It lists what would change, waits for the typed word `apply`, backs each file up next to itself, merges the computer blocks into Claude Code's user settings (every other key and line kept, stale Toolkit lines reported, never removed) and replaces Codex's own `toolkit.rules`, then reads each file back. `--host claude` or `--host codex` does one app. The repo block is still pasted by hand.

### Changed

- **Permission blocks:** every computer block now makes `--apply` ask: an ask line on Claude Code and a prompt rule on Codex, with `--apply` required as the first argument so the Codex rule matches. Printing and `--check` stay allowed and still write nothing.
- **Agents never run `--apply`:** the setup skill and safety playbooks tell agents to hand the owner the command instead. The app's ask for the exact command is the only hard block; the refusals in an agent's shell and without a terminal are speed bumps. Blocks pasted before this release allow `--apply` with no ask until `--apply` or a fresh paste adds the ask line.
- **Merge authority:** changes to the apply command wait for a typed merge, like the permission, cleanup and store scripts.

## 3.75.0 (typed commands and remove Toolkit)

### Added

- **Typed commands:** `toolkit cmd`, `toolkit command`, `toolkit refresh`, `toolkit setup` and `toolkit show env`, typed as the whole message on your own computer, are matched exactly by the Codex and Claude Code prompt hooks. The agent is told which action was asked for, so `toolkit show env` always opens the editor. A phrase inside a longer message, in a relayed message or in a cloud session stays plain text, and a governance hold is unchanged. `node repo/scripts/toolkit-commands.cjs` prints the command list.
- **Remove Toolkit from this computer:** `remove toolkit` routes to `repo/scripts/toolkit-remove.cjs`. `plan` lists every scheduled task that carries Toolkit's marker in any Task Scheduler folder, Toolkit's own task files, the Toolkit block in each global rules file and Toolkit's raised `project_doc_max_bytes` line in Codex's `config.toml`, with a plan code. `apply --confirm <plan code>` removes exactly that list after the owner's OK; a list that changed removes nothing. Tasks changed by hand stay unless named, the owner's own listed tasks always stay, apply puts Codex's earlier `project_doc_max_bytes` back (a backup first, then a Codex load check), and no repository, key, other app setting or plugin is touched.
- **Leftover file report:** `repo/scripts/toolkit-leftover-files.cjs scan` lists files that are provably Toolkit's in GitHub checkouts whose governance is off or undecided. It reports only and never deletes.

### Changed

- **Setup covers the computer only:** setup no longer prints a task plan for the managed checkout and the folder it was started in. The computer-wide task update under the saved approval stays, and the direct task plan still gives one repository's details.
- **Hook pack:** context checks now also read the context a prompt hook adds.

## 3.74.0 (merge before owner tests, bump once at merge, one real-host round per release)

### Changed

- Owner UAT no longer holds a merge. A pull request whose line is `UAT: OWNER_TEST_NEEDED` merges on its review and green CI; the owner tests the installed build afterwards, its tasks stay open on `Refs` until their OK, and a failed test gets a fix-forward or revert pull request. The task auto-merge check now exits 0 for an owner test once scope allows, and says the test follows the merge.
- Pull requests hold `main`'s version and carry only a changelog fragment plus a `Bump: patch|minor|major` body line. The merging agent bumps once, at merge time, so a merge no longer forces a re-bump, new CI and a stale merge card on every other open pull request. Older pull requests that already carry a bump still go through the re-bump workflow.
- Hook changes read the hook pack from CI's Linux and Windows runs. The real-host smoke and the qualification matrix run once per release batch, after its merges, on the installed build and before the owner tests.

## 3.73.0 (refresh toolkit keeps your answers with no questions)

### Changed

- `refresh toolkit` (and `toolkit refresh` or plain `refresh`) now runs setup with `--refresh`: it updates Toolkit and, while the questions match the last bank answered on this computer, keeps every current answer (each row's `A. Keep current`) with no bank, in Codex and in Claude Code. An installed, turned-on plugin that the update left behind is refreshed.
- A new or different question, no saved answers yet, or a missing or turned-off plugin shows the full bank as for `setup toolkit`, with a line naming each new or different row. A recommendation you already declined does not bring the bank back.
- `setup toolkit` still shows the bank. An answered bank saves each row's question shape and the recommendation it showed under `~/.ai-agent-toolkit/user-state/setup-question-shapes.json`, one record per app, with no setting values, paths or keys.
- A refresh never approves a Codex configuration proposal, a scheduled-task standing approval or a native trust step, and `--refresh` refuses choice flags, `--yes-recommended`, proposal approvals and `--plan`.

## 3.72.1 (closing words wait for a task's recorded UAT)

### Fixed

- **Owed UAT on the target:** the issue closure check now also refuses a closing word for an open issue whose generated programme status records UAT as `PENDING`, `UAT_PARTIAL_REQUIRED` or `UAT_FULL_REQUIRED`, whatever the pull request's own UAT line says, and names the `Refs` link to use. Before, a pull request that needed no UAT of its own could close a task still waiting on the owner's test, even through quoted text.

## 3.72.0 (self-checking evidence store command)

### Added

- **`toolkit store`:** `repo/scripts/toolkit-store.cjs` does every evidence store step on a computer (`status`, `sync`, `save`, `move`, `merge-branch`, `delete-merged-branch`) and checks the store itself first: the merged binding's store and branch, a checkout whose fetch and push addresses are that store and whose own config holds no push, rewrite or program setting, and a private, writable store on GitHub. `save` stages only the named paths under the binding's store path, `archives/` or `evidence/`, secret-scans exactly what it stages (refusing a binary or non-UTF-8 file it cannot read), commits, pushes the bound branch with a plain push and reads it back on GitHub. Ancestry is read from real commits only (no grafts, replace refs or commit-graph), a merged branch's whole history is scanned, and "already merged" before a branch delete is GitHub's answer, not the checkout's. It never force-pushes, rebases, deletes a file or pushes another branch, and deletes a store branch only when it is already merged.

### Changed

- **Permission blocks:** the exact store push line and its ask lines are replaced by one store command line in the computer block. On Codex it is an allow rule and no store prompt rule is printed, so store steps stop asking there too. `toolkit permissions` no longer takes `--store`.
- **Merge authority:** changes to the store command wait for a typed merge, like the permission and cleanup scripts.

## 3.71.0 (programme sweep on a saved queue, and on GitHub)

### Changed

- The programme refresh now works through a saved queue on the one reconciler. Each pass reads the whole graph, then the tasks GitHub changed since the last pass, tasks whose page shows another revision than their state, open tracked PRs whose head or checks moved, and a rotating share, so every task is read at least once in twelve passes. It saves the state in one commit, keeps every recovery step it had, and a pass that changes nothing writes no state.
- Requests run one at a time within a cap of 300 per pass, keep a reserve for saving and redrawing, and stop reading when GitHub's rate limit runs low or asks to wait. When GitHub refuses GraphQL, the state is read one document at a time instead.
- CURRENT on the parent page starts with when the board was last updated, or how long it has been out of date, why, and how many tasks are still to check.
- `reconcile --apply` saves its state phase in the same single commit.
- The hourly sweep pass (`refresh --scheduled`) now works for up to 50 minutes instead of 10, is killed at 55 minutes and, on GitHub, has its job stopped at 58, so it always ends before the next hourly start. The refresh a session starts after its own GitHub write keeps 10 minutes and still leaves a flag for the scheduled pass while that holds the lock.
- On a computer, the hourly task's budget rises to 55 minutes and its Windows stop-after limit to 56; the refresh in it takes what is left, less the attention step, and never less than 10 minutes. A task registered with the earlier 30-minute limit is updated in place by the next apply. A long pass renews its sweep lease.
- `toolkit permissions` keeps allowing the programme refresh line with the sweep's `--scheduled` and `--budget-ms`, and its note now says they only set how long one pass may run, 10 to 50 minutes.

### Added

- The hourly Toolkit Programme Sweep workflow runs the refresh on GitHub under the governance GitHub App, with one installation token for the governed repository and one for its evidence store, each with only its own permissions. Without the App it posts a notice and writes nothing; a repository whose state is on a public branch keeps the computer's sweep.
- A shared lease in the evidence store lets one sweep write at a time across the computer and GitHub; a run stopped by its timeout is reported by the next one. The lease makes every write of its own record in turn: while the pass saves its state, the renewal rides that one commit, so a long pass never mistakes its own renewal for another sweep. A lease never outlasts its pass's kill time, a pass that defers to another sweep leaves no stop behind, and a pass that ends with an error records its stop where the next pass on either host reads it.
- On GitHub, the sweep reads the binding merged on the default branch online, so a fresh runner with no saved copy runs its pass, and a run that started before main moved stops with a notice.
- `repo/contracts/cloud-jobs.json` lists the jobs that run on GitHub and their tokens. Each token names only which of the governance App's permissions it takes, at the App's level unless marked read-only, so the App's permission list is kept in one place. `toolkit governance check` lists the jobs beside the App's setup, in the same words.

## 3.70.1 (closing words wait for the owner's UAT)

### Fixed

- **Closing words wait for UAT:** the issue closure check (CI and the PreToolUse hook) now refuses `Closes`, `Fixes` or `Resolves` in a pull request's title, body or commits while its own UAT line is `OWNER_TEST_NEEDED` or invalid, and names the `Refs` link to use instead. Before, a merge could close a child issue before the owner tested it.

## 3.70.0 (Marked notes move off large programme pages)

### Added

- **Marked notes:** on a programme parent page, old hand-written notes under one line that reads exactly `## Archive` now move, byte for byte, into linked comments on a complete pass. The whole page is saved to the private store and read back first, each comment is read back exactly before one guarded page write removes the notes, and AGENT CONTEXT links every part. Note comments are never edited, reused for other text or deleted.
- **New finding:** `ARCHIVE_SECTION_UNSAFE` reports, with one fixed reason and no page text, why marked notes stayed on the page. Any doubt about where the marked area starts or ends moves nothing, and the redraw carries on. The reader accepts only a written subset of Markdown up to the end of the marked area: blank lines, heading lines, code fences at the start of a line, `<details>` folds (attributes without quote marks) and comments on their own lines at the start of a line, and text lines with no HTML-like text and no level one or two heading or code fence behind indentation, a quote, a list marker or a footnote. Any other line, a Unicode space other than a plain space or tab, a lone carriage return or a leading byte-order mark moves nothing. Notes that use inline HTML, raw HTML blocks or indented code fences stay on the page with a finding; rewrite the line or move it outside the marked area.
- **Stopped passes:** a pass that stops for time finishes its redraw but moves no notes; the next complete pass moves them.

### Changed

- **Archive registry:** `page_archive` now also records note parts (with the saved page copy they came from). A note comment that later changes or disappears keeps its link and raises `ARCHIVE_COMMENT_UNTRUSTED` once, naming the saved page copy that holds the notes; later passes stay quiet and the owner's answer to the finding stands. Putting the same notes back under `## Archive` posts a fresh comment for them and leaves the damaged one as found. Older Toolkit versions refuse the new entries and the new finding field; update Toolkit on every computer that runs the sweep before marking notes.
- **AGENT CONTEXT:** the fixed line now says that only notes under one `## Archive` heading move.

## 3.69.1

### Changed

- Projects controllers run cloud-capable work in the cloud by default and use the device only for work that needs it. Gate routes can place individual gates on the device while other gates run in the cloud.
- Cloud reviews and rechecks count towards the work-lane cap unless the project's own review-lane line allows a separate number alongside it. The managed instructions block carries the same cloud-first rule.

## 3.69.0 (Projects follows local Toolkit as its base)

### Added

- **Projects base rule:** the Projects controller skill now opens with the rule that local Toolkit (global, gate and governed rules and the controller file) is its base. Every place Projects differs is a row in the new overrides list with the owner's decision; any other difference is a clash for the owner.
- **Projects task auto-merge switch:** the gate rules name Claude Projects as a third app. Its switch is the project line `- Task auto-merge: On`, and its one named merge thread stands in for a session the owner started. The skill's Approvals section gives the cloud merge route: eligibility check at the exact head, effects notice, head-pinned merge commit, or the owner's card tap at that head.
- **Cloud hook table:** a new reference table says, for every hook in the plugin manifest, how its rule is covered in cloud sessions. A test fails when a hook has no row.
- **Weekly base clash check:** a new task step compares the base files with the copy the guidebook names, and raises each new clash as an owner question. The daily check-in runs it when a week has passed and no weekly audit covers it.
- **Guidebook BASE file:** the guidebook copy now carries `BASE`, the git blob SHA of each base file, so a coordinator can tell which base its copy follows.

### Fixed

- **Governance status in cloud sessions:** a Claude Code cloud container's own git rewrite (ssh spellings of github.com to canonical https, no credential prompts) no longer holds the binding read, so `toolkit governance status` reads the merged binding there. Any other command-scope config stays held.
- **Hook status lines:** `toolkit governance status` no longer says cloud sessions and Claude Projects have no hooks; account copy hooks run there, with the merge and undecided-repository holds skipped in cloud sessions.

## 3.68.0 (one-time permission blocks and checked cleanup)

### Added

- **`toolkit permissions`:** `repo/scripts/toolkit-permissions.cjs` prints two paste-once blocks so Toolkit's own reversible commands stop asking each time. The computer block covers the programme commands that keep records in step, the scheduled-task commands and the cleanup command. The repository block covers pull request and issue comments and one exact evidence store push to the store's own origin and branch; merges are never in a block. A line carries a wildcard only where the script behind it checks its own arguments, and ask lines cover a task repair, a folder override, a skipped first run, a keep-or-replace answer and a comment delete. Codex cannot ask for a flag, so those commands are prompt rules in the Codex block. It only prints and checks; the owner pastes. `--check <file>` reports missing and stale lines, and `--format allowed-tools` prints the same lines for a single launch.
- **`toolkit cleanup`:** `repo/scripts/toolkit-cleanup.cjs plan|apply` removes Toolkit scratch only: finished worktrees, temp files under the scratch folders and local branches already merged into the default branch. It never removes part of a worktree or a clone, a bare repository, anything whose path goes through a link, or anything behind a linked scratch root, and it counts every untracked and ignored file whatever Git's settings say. It always reads the evidence store back first, deletes nothing when there is no store to read back, and prints one line saying what it cleaned and what it kept.
- **Start a recorded scheduled task:** `repo/scripts/toolkit-windows-tasks.cjs start --task <id>` runs one Toolkit-owned task now, and refuses tasks Toolkit does not own, the owner stopped, Task Scheduler shows as turned off, or someone edited by hand.

### Changed

- **Safety gates:** the hard stop on saved permission rules now names the printed blocks as the supported route. Agents still never write host settings or rule files.
- **Merge authority:** changes to the permission and cleanup scripts wait for a typed merge.

### Not included

- Claiming a controller seat, removing or adopting tasks, repairs, closing issues, deleting remote branches, forced, mirror or deleting pushes, a push anywhere but the store's own origin and branch, settings edits and secrets stay outside every block and keep asking.

## 3.67.0 (governance GitHub App setup and removal guidance)

### Added

- **Governance GitHub App guidance:** publishing a pull request that turns governance on now shows the owner the one-time App setup: a pre-filled "New GitHub App" link with the right permissions, the install on the repository and its evidence store, and the `gh` lines that save the client ID variable and the private key secret. Publishing one that turns governance off suggests the removal: deleting the variable and the secret, removing the repository from the installation, and deleting the App when nothing else uses it. Toolkit never creates or deletes any of these itself.
- **`toolkit governance check` reports the App:** a missing App while governance is on, and a left-over variable or secret once it is off. It reads only the names, never changes the exit code, and reports anything it cannot read as unverified.

## 3.66.0 (automatic re-bump workflow and a narrower launch rule)

### Added

- A re-bump workflow for this repository: after every push to `main` it runs the re-bump command for the owner's open pull requests and pushes with the repository secret `TOOLKIT_REBUMP_TOKEN`, so their checks start by themselves. With no secret it prints a note and does nothing. A pull request it cannot re-bump gets one comment that says why.
- `toolkit-rebump-prs.cjs --authors <login,...>` skips other authors' pull requests before any of their code runs.

### Changed

- The re-bump command runs the pull request branch's own bump and validation scripts with every token variable and the Actions file-command paths removed from their environment.
- The merge hold no longer refuses a command that starts Claude or Codex when its only merge wording is branch upkeep: `git merge`, merge commits, merge conflicts or merge-base. Any other merge wording still refuses the launch, and pull request merges stay guarded.
- The merge hold's approval reader now skips a typed line whose only merge wording is the same branch upkeep, from one shared definition, so a launch the hold lets through carries no line the reader counts, as far as the hold can read the command (text the shell reshapes afterwards is not covered). A line such as `git merge 5` or `update #5 with a merge commit` no longer records an approval. This is one more reason to skip a line and nothing else in the reader changed: every line that was held before is still held, and `merge 5` and `merge owner/name#5` count as before.
- A pull request that changes the re-bump scripts (`toolkit-rebump-prs.cjs`, `toolkit-rebump-report.cjs`, `toolkit-rebump-action.sh`) now waits for the owner's typed merge.

## 3.65.0 (Controller enforcement map)

### Added

- A map says, for every controller rule, what enforces it: a hook, a script, a CI check or the programme reconciler, each with the test that proves it and one line on which part of the rule they cover. A rule nothing can enforce is marked instruction-only, with one line on why. Of the 40 rules today, 17 are enforced and 23 are instruction-only. The map lives beside the rules, so the rules files gain no bytes.
- A check fails when a controller rule has no row or two, when a row matches no rule or more than one, or when a row names an enforcer or test that does not exist or a test that never mentions its enforcer. It runs with the test suite, so a rule added, moved or reworded without updating the map fails CI.

## 3.64.0 (One layout for task pages and task PRs)

### Added

- Open task pages follow one fixed order: PATH, STATUS and COMMENT TRACE, then PROBLEM, FIX, IF WE SKIP, DONE WHEN and NOT IN SCOPE, then More with every other hand-written word in its original order. Older label lines and headings become the matching capital sections; the words under them do not change.
- A copy of a task page is saved to the private state store and read back before any write that moves its hand-written text. Without the copy the page is not written.
- Every open or draft PR that names a task gets PATH and STATUS at the top, with the gate, review at the head, UAT and release of each task it names. The PR description stays as written, and merged or closed PRs are never edited.
- A managed block shown as an example inside a code block, quote, list item, indented code, details section or other HTML block is hand-written text on every page: it is never updated, moved or cut.
- Where a block goes is read from the same top-level view of the page as the block search, and every block is read back before a page is written. A page whose block would not be found again is held with `MANAGED_BLOCK_BROKEN` and nothing is written to it.
- The plan says when a page's text will move ("Lay out #<n>'s page in the fixed order"), and the result names the saved copy.
- The task status block lists every PR found for the task, open first.
- A page that cannot be laid out safely keeps its text in place, still gets fresh blocks, and raises the new `PAGE_LAYOUT_HELD` finding with the reason. A pass re-lays at most ten pages.
- The new `TASK_IDLE` finding flags a task shown in progress with no open PR, no live gate assignment, no holder and no change for six hours.

### Changed

- The Programme Graph PR column shows one PR per row, the most recently opened one, with no count of other PRs.
- The generated blocks on task pages carry capital headings, matching the programme page.

## 3.63.1 (Update lines only on edited posts)

### Changed

- **Projects posts:** The guidebook now says Update lines start with a post's first edit. A first or fresh post has no Update lines and lays its points out as clean bold-label bullets under the Now line, with a short good and bad example.
- **Project instructions block:** The post layout line carries the same rule, and the problem, fix and skip lines are written as three one-line bullets.
- **Task relays:** A scheduled task relay that has to go in a fresh post is a plain bullet there, not an Update line.

## 3.63.0 (Controller core plus pages, mixed stack removed, device-offline alert)

### Changed

- Split `repo/CONTROLLER.md` into a small core that every controller always loads and three pages under `repo/controller/` that are read at the step they cover: roles and routes, gates, and evidence, progress and finish. Every rule moved word for word; only the relative link paths inside the pages changed.
- The core's new Pages section lists each page with a short hash of its content, so a page change also changes the core file and one bound CONTROLLER.md blob still covers every rule. `node repo/scripts/sync-controller-pages.cjs --write` refreshes the hashes, and the check fails on a stale hash, an unlisted or missing page, a rule with two homes or a broken link.
- Lowered the core's size budget from 18,500 to 9,500 bytes and gave each page a 5,000-byte budget.
- The pages are RISKY and always need the owner's merge OK, like the core, and both plugin setups check them in the installed copy.
- A gatekeeper is no registry role. It is a launcher session on the mid tier at medium effort, stated in the controller rules and on the cost-control ladder, never the small tier, and a raise needs its written reason.
- Installed Codex helper files that name a removed mixed stack are refreshed from `owner-gpt`, which has the same helper model and effort. Setup says so in one line. Any other unknown stack name is still held.

### Removed

- The stack registry ships two stacks only, `owner-gpt` and `owner-claude`. The mixed stack `claude-projects-stack` (older name `owner-mixed`) and its `GATEKEEPER` route are gone from the registry, its schemas and the role list, so a decision or a captured registry that names one is refused.

### Added

- The Projects coordinator alerts the owner when a device with unfinished lanes goes offline: one notifying ask per outage that names the device, links each affected thread and gives the one step, kept under the waiting list until the device is back. The hourly nudge lists such lanes under its owner steps and starts its report with `DEVICE OFFLINE: <n> | `. A failed status read is reported as not checked, never as offline.

## 3.62.0 (UAT verdict on every pull request)

### Added

- Every pull request body now carries one `UAT:` line that says whether the owner has to test the change: `UAT: NOT_REQUIRED (reason)`, `UAT: OWNER_TEST_NEEDED (what the owner tries)` or `UAT: PASSED (the owner's OK)`. The plan proposes it, the builder writes it and the reviewer confirms it. The portable Git completion playbook holds the format.
- The task auto-merge check reads that line: `toolkit-auto-merge-eligible.cjs --base <SHA> --head <SHA> --body-file <file>`. A pull request with no line, a malformed line or an owner test still open now exits 1 and names the reason (`Missing UAT verdict`, `UAT verdict invalid`, `Owner test needed`) together with any merge-rule path, so a finished pull request no longer waits in silence for an answer nobody was asked for.
- The hourly nudge and the daily check-in list a ready pull request with no `UAT:` line as `missing UAT verdict`.

### Changed

- The check no longer answers when it is called with neither `--body-file` nor `--scope-only`: it exits 2 with its usage, so an older habit cannot read a scope-only pass as merge readiness. `--scope-only` keeps the previous scope report and says it grants no readiness. The merge hold is unchanged and still checks scope only.
- The check reads a saved body safely. It reads UTF-8 and UTF-16 with a byte order mark (what Windows PowerShell 5.1 writes for `> file`) and exits 2 for any other bytes, so a wrongly saved body is never reported as a missing line. A line dressed up to look like a UAT line (invisible characters, unusual spaces, look-alike letters, a bullet, a heading, or a spot beside an HTML comment) counts as a line and makes the verdict invalid. It is never skipped. The playbook says how to save the body on Windows.
- A missing or invalid line goes back to the gate that owns the pull request and is never turned into a question for the owner. Only the owner's own answer turns `OWNER_TEST_NEEDED` into `PASSED`.

## 3.61.0 (Programme refresh reads only what changed)

### Added

- Programme refresh reads only what can have changed. One request for the parent's sub-issue list replaces a read per child, empty comment and sub-issue lists are not requested, the parent's comments are read from a bookmark, and a settled child that has not changed reuses its last comments and merged pull request. Every reused child is read in full again within twelve passes.
- Private timing, request counts and reuse counts show where a refresh spends its budget. The refresh report has a `Reads:` line.

### Fixed

- Programme state documents are replaced only against the version they were read with. A read that comes back without its version id writes nothing.

## 3.60.0 (Agent context comment under AGENT CONTEXT)

### Changed

- The programme parent's AGENT CONTEXT block now links the comment whose topic is "Agent context", and COMMENT TRACE no longer lists that comment. When more than one comment carries that topic, the block says so, names them and leaves them in COMMENT TRACE.

## 3.59.1 (Show queued programme refreshes)

### Fixed

- The scheduled programme sweep reports a queued refresh as held and still checks attention. A run that waits behind another pass no longer reports the refresh as done.

## 3.59.0

### Added

- A closing-story command for agents in any GitHub repository, with close-word and secret screening, duplicate protection, preview and readback.
- Governed refresh checks recent PR and issue closes for missing stories, seeds historic watermarks quietly, and carries unread items forward within the shared pass budget. After 24 hours it appends at most 20 facts comments per pass, using the existing intent journal to prevent duplicate posts after a crash. Facts stay waiting until an agent supplies the story.
- A portable closing-comments playbook and merge-ask pointers explaining who stays subscribed and records what shipped, verdicts and follow-ups.

## 3.58.0

### Added

- Programme parents show managed CURRENT, PROGRAMME GRAPH, AGENT CONTEXT and COMMENT TRACE headings.
- Large programme pages move only the needed graph rows into verified archive comments at the 55,000 safe limit, with linked Archived group counts and a shared five-comment budget per issue. Only the first exact CURRENT heading outside code fences and HTML comments migrates on first insertion (raw HTML blocks, a fence that starts on a list-marker line, a leading byte-order mark and a lone carriage return are not modelled yet); an exact adjacent CURRENT heading outside those examples and comments also migrates into an existing managed block. Recovery keeps unchanged graph parts verified read-only across logins, quietly excludes superseded parts within the bounded registry and detaches excluded, changed or missing comments without stopping redraws. Toolkit never moves hand-written sections. If the page nears its size limit, shorten them by hand.
- BODY_NEAR_LIMIT and BODY_TOO_LARGE remain visible as durable attention findings with exact section sizes, including refusals discovered while applying a redraw.

## 3.57.0

### Added

- Programme refresh has a ten-minute budget, reserving its last two minutes to record unfinished progress and redraw CURRENT. Applying passes clear interrupted notes only from exact verified stored diagnostics in any finding state, including when no changes are planned; issue-scoped applies preserve interruptions not yet stored. Different stopped-pass diagnostics reopen answered findings, waiting counts age from when a finding last became new, ordinary effect failures hold only their scope, and unposted parent repair notices remain recoverable.

### Changed

- Redraw the parent programme page before its link, order and task-page queue, and batch each group's intent commits on the parent while retaining fence checks and independent read-back.

## 3.56.1

### Fixed

- Codex configuration checks distinguish host refusals from unavailable probes and failed shutdowns without treating executable folder names as configuration errors.
- Codex setup, runtime detection and temporary configuration edits find npm command shims on Windows and start their wrapped program without a shell.
- Toolkit validation reports unused kept terms, and the plain-text check explains when an exemption is no longer needed.
- The Codex launch hold documentation uses platform-neutral wording and checks its reason list against the runtime code.
- Only Codex lookup skips command wrappers it cannot start directly when a working executable appears later on PATH, and start failures retain the specific reason.
- A crashed configuration probe reports that the write is not verified and keeps the written file.

## 3.56.0

### Added

- Refresh copies GitHub closes and reopens into programme child state and adopts newly observed native tasks at the end of Later.
- Task pages show all discovered pull requests, including merged commit links. The programme graph shows the current PR and a short count of other PRs, with compact table cells to keep its per-task size bounded. Unlinked open pull requests and those closed after the first complete scan raise an attention finding, excluding known bots and generated test-timing branches starting with `toolkit/shard-timings-`.
- Findings left new for 24 hours appear in the owner's waiting count, with at most five short entries and a count of the rest on the parent page. The attention command keeps the full list.

### Changed

- Child state uses a versioned schema; existing child documents remain readable and upgrade on their next changed write. Older readers hold rather than misread the new documents. Update Toolkit on a computer reporting unknown sweep fields, the old child schema requirement, or the parent error `attention[n].code is not a known finding code`.
- Refresh shares a bounded PR discovery budget; native sub-issue observations are outside it. Task discovery gaps retain the affected history while unrelated findings can resolve, and the parent timeline does not gate PR discovery.
- The first complete PR scan seeds a watermark without reporting historic closes. Later closed scans stop at that boundary with a five-minute overlap, retain discovered task history and use the scan start time for the next watermark. Failed watermark writes hold for retry.

### Fixed

- Waiting previews omit missing issue numbers and distinguish findings by their short commit hash.
- A copied completed close without accepted completion now raises a specific finding without inventing review or user acceptance.
- Reopened sweep-closed tasks regain their previous lifecycle once; an unchanged second refresh writes nothing.
- Controller-set terminal lifecycles are kept; disagreement with the issue close reason raises a state conflict.
- Ordinary reconciliation keeps refresh-owned findings and their acknowledgements until refresh checks them again. Untracked-task findings use open pull requests only.
- Native children of another registered programme parent are skipped during adoption planning, and an added-child notice is recorded only with a successful catalogue addition.

## 3.55.2

### Fixed

- The plain-text check now fails a full run when a kept term is no longer used, so stale exemptions are removed in the change that ends their use. Toolkit's two stale setup-bank entries are removed.
- The Host Contract lists "unexpected error" among the Codex hook check's hold reasons.

## 3.55.1

### Fixed

- A Projects thread or worker relays the takeover entry and stops only when it works on the coordinator's takeover.
- A new controller's governed takeover record is posted on the same route as its claim, straight before it, which narrows the window for a programme sweep to write the parent in between; if one still does, the claim refuses as unverified and a new record follows.
- Connector writes never push task or product source to a default branch, and their text is checked for AI attribution and personal data first.
- Relay packs ask the helper to run one step at a time.
- Projects setup writes the device folder into the gate route and runs the scheduled-task check once it names the device.
- The Projects guidebook refuses a second copy of the takeover playbook anywhere in the skill folder.

## 3.55.0

### Added

- A daily no-AI task checks scheduled jobs, reports missing and unhealthy runs, and shares a path-free health file through a verified private evidence store.
- Scheduled task updates cover enrolled and discovered GitHub checkouts under one saved owner approval, with host questions for hand edits and computer ownership.
- A surviving task launcher reports a missing Toolkit checkout and disables its own task after three misses without deleting it.

### Changed

- Setup asks about scheduled task updates in its task section and uses the same guarded updater. Cloud schedules remain coordinator work.
- The existing session task line includes cached health findings and explains when no verified evidence store is available.

### Fixed

- Computer-wide task health no longer borrows repository ownership or minutes, and repository removal leaves it alone. Existing mixed records are migrated during an approved update.
- Task updates preserve hand-edit questions for older enrolments and continue with other repositories when one is held. Setup still refreshes global rules and helper definitions when task work is held.
- A failed native task write stops the rest of the update run, including the computer-wide health task, and the update report always prints, including any health task failure. A damaged missing-checkout count or receipt no longer stops the launcher's self-disable.
- Each evidence store receives only its own repository's health results and computer-ownership choices, instead of one store receiving every repository's. A newly found checkout is checked against its own store's owner before any job is created.
- A computer whose tasks were enrolled before computer identities existed is no longer held by the evidence-store ownership check, and a held ownership check now names its cause.
- Concurrent missing-checkout launchers retain both disabled records and preserve footer scan, skip and deferral history. Current task updates restore missing launchers and refresh their code version.
- Health waits for busy stores, serialises checkout status reads, keeps a local report when sharing fails and records a safe failure reason. Expected quiet skips and stopped health checks no longer raise alerts.
- Explicit setup flags resolve the scheduled-task question without waiting for input. Setup regression suites are split without changing their coverage or time budget.
- Uncertain GitHub authentication reads defer weekly work visibly instead of treating a failed read as confirmed sign-out.
- Refresh lock takeovers log a plain line, and retry notes survive an exhausted task budget.
- The refresh-wait changelog wording now states the actual bounded wait.

## 3.54.1

### Fixed

- Controller takeover relay packs now record dependent heads and final reads so stale results are refused.
- Evidence-store pushes refused by the hook use a fixed records branch with read-back and a pull request where applicable, keeping merge approval requirements.
- Relay pack times come from observed timestamps, with an explicit unknown value when no time is available.
- Capability checks distinguish denied read probes from native write denials, preserve prepared files and offer only routes with their own permission.

## 3.54.0

### Added

- One shared controller takeover journey on every harness, using capability probes, own tools before executors and owner relays, structured proof and visible user-supplied evidence.
- Connector account, read-back, hook and approval guards. Programme, scheduled-task and shard checks require fresh enabled governance.

### Changed

- Projects runs the shared journey before its own setup extras; its guidebook includes the canonical takeover playbook.
- Relay groups use Read pack, Custody pack, Record pack, Task pack and Gate pack, with lower-case words in pack ids.
- Question cards follow their explanation, and the compact Controller points to the full journey and capability routes.
- Controller takeover playbook edits are in the highest risk tier and held from auto-merge until the owner's typed merge approval.

## 3.53.1

### Fixed

- Keep Toolkit's plain-text settings in `.github/plain-text.json` so direct runs and the required validation check use the same rules and existing empty baseline.
- Recognise Toolkit's source wrapper during governance checks and tell rules refreshes to leave the plain-text installer unused in a Toolkit source checkout.

## 3.53.0

### Fixed

- Report Codex hooks changed since approval or unverified instead of saying they are on, and provide a read-only hook check that holds gate launches until approval is current.
- Refuse unreadable issue-close calls and PowerShell quoting that hides a GitHub write under Codex Bash, while preserving ordinary reads and quoted examples.
- Correct code-mode hook guidance and require smoke tests to prove a guard refusal without editing the installed plugin folder.
- The Codex hook check now also asks Codex which Toolkit hooks it trusts, and holds a gate launch unless Codex reports every hook trusted at the hashes Toolkit recorded.
- A gate launch check passes only on exit 0 with the line saying all Toolkit hooks are on; no output, as from an older installed copy, holds the launch.
- The fallback checks used when the Toolkit hook cannot start or cannot read a call now catch issue close and pull request writes in any gh spelling.
- Clearer refusal and recovery wording for ambiguous shell quoting, a plugin folder Toolkit cannot fingerprint, and a missing hooks file.
- The Codex hook check keeps an answer Codex already gave when Codex then does not stop, always ends within about 35 seconds, and names the reason for each hold without repeating Codex's own output.
- The Codex hook check asks only the Codex program the gate will run, named with `--codex` or `CODEX_TOOLKIT_CODEX_CLI`, starts an npm `codex.cmd` without a shell, and holds when no Codex is named.

## 3.52.0

### Added

- Stable repository minutes for Windows scheduled jobs, with a warning when more than nine repositories share the available minutes.
- Recorded job-owner computers and a local programme lock to serialise scheduled store and programme writes, with logged stale-lock recovery.

### Changed

- Hourly cleaners start at their repository minute and run for 24 hours. Governed shard timing runs on Monday mornings at the same minute after 08:00.
- Exact earlier Toolkit task definitions migrate in place while owner stops and hand edits remain protected.

### Fixed

- Killed, failed or unreadable shard status reads remain visibly deferred for retry. Each status attempt has a complete busy-computer budget, a killed retry keeps the first failure, and checkout waiters allow the holder to finish within the shared task deadline.
- Lock release failures retain their summary, deferred shards retain skip history until work resumes, and failed catch-up notes name the repository and task.
- Printed task commands preserve native Linux paths, including removal recovery hints; Windows command paths retain their existing form.
- Scheduled jobs serialise checkout status refreshes with a sixty-five-second bounded wait and one bounded retry, and failed shard refreshes remain deferred for catch-up.
- Releasing a store lock starts eligible deferred jobs from other local repositories sharing that store. Deferrals retain their first time and count, show their age without hiding sweep failures or sign-out, and still raise the two-hour warning. Catch-up saves failed-start notes and matches repository names without case sensitivity.
- The governance hold allows the managed checkout's exact default-folder commands for independent footer tasks while retaining holds on governed tasks and unrelated commands.
- A first programme sweep without parent state skips with plain instructions for the appointed controller to initialise it in the private evidence store.
- Jobs that find another job holding the programme lock record a visible deferred result and retry, and a deferred weekly shard run is started by the next hourly sweep.
- The apply and remove commands the planner prints use the literal managed path, so the governance hold allows them.
- Scheduled jobs refresh the governance binding before choosing the lock and effects, so a stale cache no longer skips a sweep.
- Computer ownership uses a stable saved id instead of the host name, so renaming the computer keeps its jobs, and any other-owner state shows on the session line with a recovery step that exists.
- The setup reason shows once, a broken task policy module no longer refuses every shell call, and a lock file error records a failed result.

## 3.51.0

### Safety

- Refuse pull request text, merges and issue closures that would close a parent with open native descendants, including optional and uncatalogued children. Locally, unreadable text or incomplete GitHub state holds the affected write; cloud unknowns are advisory.

- Add a read-only closure check feeding the required validation job, and explicit binding permission for fenced parent reopening, completion and recoverable repair notices on refresh.

- Use Refs for programme-parent links; retain child acceptance and user testing requirements.

### Fixed

- Refuse guarded GitHub writes hidden in assignments, unknown wrappers and unreadable Start-Process arguments, and unmatched merge commands before consuming approval. Keep data commands and quoted examples inert. Also read gh with a brace or equals sign attached, PowerShell's stop-parsing word and block comments, and more shell option spellings; refuse gh commands whose noun or verb comes from a variable.

- Add a separate Windows closure shell family with retained controls; keep every family budget unchanged. Bound repeated wrapper and document scans, allow literal read-only query text, and name folder changes and proven refusals accurately.

- Read supported wrappers, condition positions, substitutions and unresolved closing targets; inspect literal quoted heredoc text without executing expansion. Preserve merge approvals when another guarded write refuses the call, and check cloud connector merge-message overrides.

- Preserve shell context and outer expansion across nested calls, and share generated-file and literal-stdin checks with merge-message overrides.

- Split the Windows closure command matrix into its own family, retaining every row and the 360-second budget.

- Codex code-mode exec shell calls remain an accepted gap, tracked separately.

- Update every computer together: older readers reject the parent lifecycle binding and pending lifecycle intents, holding governed work until updated.

- Repair executable command reading, flag arity, cloud unknown advisories, shared invocation deadlines, supplied-text edit checks and full unattended completion walks.

## 3.50.1

### Fixed

- Direct task listings on Windows read the repository's configured schedule folder without circular dependency warnings.

## 3.50.0

### Fixed

- Session start warns when recorded Windows tasks disagree with fresh confirmed governance. The advisory grants no approval and disappears as soon as current enrolments match; offline, stale and uncertain reads stay silent.

- Windows scheduled tasks follow confirmed governance changes, preserve footer scan history and leave existing GitHub material in place. Modified governance tasks ask whether to keep the owner's changes or restore Toolkit's definition. Interrupted switches hold when deletion is unproven and offer explicitly approved recovery. Task removal includes legacy and moved-checkout enrolments in the selected repository; agent guidance routes post-merge task checks to the device.

### Changed

- FOOTER SWEEP joins the fixed-task standing approval for verified github.com repositories with fresh matching disabled governance or confirmed binding absence. Fresh confirmed governance changes allow owned cleaner swaps in the same checkout and folder. Modified PROGRAMME SWEEP or SHARD TIMINGS tasks require the owner's keep-or-replace answer each time. Direct task removal, same-job repair, folder overrides and custom tasks still require explicit approval; the approved apply switch is the removal exception.

## 3.49.2

### Fixed

- New plain-text baselines store fingerprints instead of matched links. Legacy baselines remain recognised and can be migrated explicitly with allowances unchanged; ordinary checks and installer refreshes leave them unchanged.
- Malformed or unreadable baselines fail with a generic message. Scoped checks cannot be combined with baseline writes, and the repository wrapper supports explicit migration.

## 3.49.1

### Fixed

- Setup rejects restoration mixed with planning, explanation, execution or extra arguments before invoking recovery. Dedicated backup restoration still works.
- Plain-text stale-baseline notes retain file names, rules, counts and pruning guidance without printing matched text. Baseline storage remains unchanged.
- The hostile-input timing self-test uses a controlled monotonic clock to check growth, calibration and sample limits without scheduler-dependent assertions.
- Hook test pack guidance distinguishes the 15-minute job timeout from the 360-second pack budget.

## 3.49.0

### Changed

- Local agents register or update Toolkit's fixed Windows programme sweep and shard timing tasks under narrowly scoped standing approval, with verified enabled governance, ownership checks, owner stops and run-result verification. Setup continues to report tasks without changing them.
- The standing command refuses, instead of updating, any task owned by another repository or checkout, any run from a plugin copy or linked worktree, and any task the owner removed, disabled or hand-edited. A removal now records a lasting owner stop. A narrow, owner-approved repair option restores only Toolkit-owned tasks of the same repository.
- Every eligible governed repository gets the shard timing task. Runs report `no shards yet` without repository or external changes until the shard manifest appears, then use Toolkit's fixed refresher automatically.

### Fixed

- Raise the global instruction block budget from 18,500 to 19,400 bytes and the Projects skill budget from 44,200 to 44,900 bytes, preserving the existing wording and allowing for Windows CRLF line endings.
- Remove the old advice to paste a registration line from the reconciler skill, the recurring-tasks reference and the hourly nudge.

## 3.48.4

### Fixed

- Keep Bridge updates and shard refresh worktrees on their own fetched commit when another fetch runs at the same time, and remove only the invocation's temporary ref.
- Use a wider Linux shard-balance trigger while keeping the Windows trigger, and state the review and verification still needed for generated refresh candidates.

### Documentation

- Define version bumps by the files installed consumers read or copy, with the shard manifest as a development and CI example.

## 3.48.3

### Added

- A programme page redraw that is refused for being too large now leaves a lasting attention finding that names the total size, the limit, the reduction needed and the largest sections. It stays open until a complete redraw is written and read back.
- The session-start sweep line now names a recently held scheduled sweep, in addition to skipped, failed and overdue runs.

### Tests

- A new test proves that taking over a programme reads the same bounded set of resources whether the history is short or long.

## 3.48.2

### Fixed

- The CI check-up now reports a failing command hidden by a later `exit 0` line in PowerShell and cmd steps.
- The CI check-up decides whether a job runs on Windows only from its runner labels or the matrix values it names, so a step called "windows documentation" no longer makes a Linux job look like a Windows job. An unresolved runner produces a CHECK for the agent to judge only when a step ends in `exit 0` and sets no shell.

### Tests

- The external operation preflight tests now cover blank authority fields, empty target lists, secret patterns and key names, and secrets nested under secret-looking keys, and check that no secret value is echoed.

## 3.48.1

### Fixes

- Page large comment traces directly into bounded directory comments with a separate line per topic, preventing notification floods while retaining hand-written prose and decision links. Small moves use at most five topic comments per pass. Interrupted passes verify and reuse pages. The audit rejects missing, cyclic or unrelated links in generated indexes within two hops; hand-made indexes retain their one-hop reading and ignore foreign references.
- A deleted comment linked from a generated decision index no longer stops the programme page redrawing; the comments it no longer reaches are listed in the body again, and the audit finding says how to clear the dead link. Index links match the repository in any letter case.
- Keep recovery holds for unchecked writes when attention findings change. Hand-nested directories return as body links so their decisions stay reachable, and index-limit holds explain the correct recovery step.

## 3.48.0

### Changed

- Governance on or off now comes only from the programme file merged on origin's default branch, on every computer. Historical local answers are inert.
- Yes and no prepare a pending decision pull request. Prompt hooks capture answers without publishing; the assigned agent publishes, reads back and asks for the owner's merge. Yes carries the binding, governed rules and installed checks together in one setup pull request. Later asks again next chat.
- Verified read-only accounts continue with global rules and a plain note, without governance effects or standing task auto-merge. Pending proposal checks on prompts use one PR-state read, throttled per repository and limited to three seconds including any default-branch refresh after closure.
- Ordinary work continues when GitHub cannot be checked, without governance effects or standing task auto-merge. Evidence-store exemption requires an exact programme-binding relationship.

## 3.47.1

### Fixed

- Let pinned evidence-store pull request merges use the existing custody permission when a fresh merged parent binding names the exact separate store and live checks confirm privacy, write access, default-branch base and matching head. Other repositories keep their existing merge approval handling.
- Add isolated hook-pack coverage for verified evidence merges and failed verification, without contacting GitHub or reading real user state.

## 3.47.0

### Added

- Added the Claude Projects stack with a Sonnet gatekeeper, Codex discovery and building, Luna helpers and one fresh Opus review.
- Defined a gatekeeper's relay-only duties and the cross-host CLI launch exception with pinned model, effort and native launch-record proof. Launcher and hook enforcement remain separate work.

### Changed

- Replaced the bundled mixed profile with `claude-projects-stack`; pinned legacy two-profile and mixed-profile captures remain readable pending deliberate adoption.

## 3.46.1

### Fixed

- Threads reading the Controller for a Claude Projects coordinator's appointment, takeover or setup, or only to read or report on it, now relay its Projects setup instruction and guidebook link before takeover writes. Setup remains coordinator-only, with identity checked from its own host role and tools; relayed text never grants identity or authority.
- Restored the Projects skill's whole-session scope and clarified who routines ask when owner action is needed.
- The Projects setup relay now covers a brief that only asks to read or report on the Controller, and coordinator workers as well as threads. It also carries the missing-folder steps a coordinator needs to start setup, and the relaying session stops and waits after reporting.
- A setup step's own brief can now carry out that step, including the takeover record in a takeover from an existing controller, so the relay's write ban no longer stalls setup there.
- Ordinary build and review briefs that read the Controller continue on their brief without the setup relay.

### Changed

- Raised the Controller size budget from 18,000 to 18,500 bytes so rule wording is not cut.

## 3.46.0

### Added

- A small Claude Code shell session check prints only whether the Toolkit session entry exists and whether it equals the shell's own non-empty session ID. It grants no authority; installed delivery still needs checks in both real shells. Missing delivery needs fixing and does not switch task auto-merge off; select Off in this app's setup until fixed. Codex does not deliver the variable, so its absent result is expected.

### Fixed

- Merge guidance offers typing in a fresh eligible chat, while reconnected and revoked chat reasons offer only the other approval routes.

## 3.45.1

### Fixed

- Keep standing task auto-merge for a user-started Claude session reconnecting with the same session ID when the resume has no inherited host-session variable. Codex and unknown-host reconnects need explicit approval: in a new chat on this computer, as a direct Projects message to the lane, or by the Merge button on GitHub. Typing in a reconnected or revoked chat records no approval. A resume carrying the variable revokes standing for that session ID, including after later starts without it. Repeated startup events and failed mark replacements cannot clear recorded restrictions. A clear under a new ID has no standing origin but accepts a typed merge because its mark is not resumed.
- Refuse direct runs of Codex's session-start script and common commands that feed a session-start event to Toolkit's hook scripts. Refuse direct host-session variable clears through PowerShell's environment path and environment API, export and declare flags, assignments and unset commands. Refuse env's empty-environment flags only on commands starting Claude or Codex; ordinary searches, messages and tests remain allowed.
- Name the failed standing merge check in refusals and provide a read-only merge check through the session's hook context without consuming approval. A terminal check names its missing native session context before app preferences.

## 3.45.0

### Added

- Show Projects owners one linked list of Remote Control threads needing text to resume after recovery.

### Fixed

- Notify Projects owners in the same turn when a new actionable ask arrives, including after a coordinator restart, with hourly checks for missed asks.

## 3.44.3

### Fixed

- Fresh Claude Projects coordinators automatically bootstrap their guidebook and guided setup on appointment, only when the host identifies the top-level coordinator and provides native project tools and library access. Other hosts and executor threads keep their assigned roles, and failed bootstrap holds takeover.

## 3.44.2

### Fixed

- Correct Windows Codex review guidance for pinned model and effort, worktree dependencies, per-run temp grants and measured limits; assign hook-pack evidence and cleanup to the unsandboxed launch lane, and restore the shared-record rule for project memory.
- Document the qualified Windows Codex review launch with read-only source, one pre-created writable temp root and network refusal. Require an already elevated backend and set temp variables inside review commands. Keep required suite and hook-pack evidence separate from permission qualification; add explicit-root nested runner and grandchild cleanup coverage.

## 3.44.1

### Fixed

- Git folders without a github.com origin now report governance DISABLED automatically. Missing origins, multiple origin URLs and other hosts no longer hold prompts or ordinary tools for an acknowledgement.
- Removed the non-GitHub acknowledgement store, reply-ticket branches and recovery instructions. Existing acknowledgement files remain inert and untouched; adding a GitHub origin starts the normal governance question.

## 3.44.0

### Added

- Select `owner-mixed` for GPT discovery and building, Luna Max helpers and one Opus review. Adoption of a new captured registry revision is deliberate; existing selections retain their original capture.
- Mixed selection does not supply automated cross-host gate launches. Use Codex for GPT discovery and building and a fresh human-opened Claude session for Opus review of the same candidate, scope and evidence, without helpers.

## 3.43.3

### Fixed

- Daily check-ins compare the plugin copy with main when their own session started, keeping genuine lag alerts while avoiding false plugin cards for pinned copies. Reports retain an explicit fallback when session time is unavailable and one advisory when newer hook definitions or entry scripts changed.

## 3.43.2

### Fixed

- Make every merging agent responsible for reconciling open Toolkit versions after a merge, using a computer lane when needed.

## 3.43.1

### Fixed

- Env editing now says the editor is opening and tells you to open the file yourself if no window appears.

## 3.43.0 (hook review leftovers)

### Changed

- **Pushes through another shell:** the merge hold now refuses any git push handed to another shell or expression runner (`bash -c`, `pwsh -Command`, `cmd /c`, `eval`, `iex` or `Invoke-Expression`), whatever branch it names. It checks runner words throughout the command, including shell option bundles, call operators, wrappers, blocks and unquoted expressions. Encoded PowerShell commands are refused unread, even without a visible push. Run each push as its own git command; plain git pushes keep the exact target check. The attribution guard and the merge hold share one shell-word reader.
- **Codex pushes of the current branch with lane worktrees:** when Codex names no folder and several working trees are reachable from the chat's folder (lane worktrees nested under `.tmp/worktrees/`, for example), a push of the current branch is checked in every one of those working trees within the same 30-second budget only when the whole line is one plain git push command, and goes when each one passes. Pull requests of the current branch and lines with other commands, including a read before the push, stay refused because the folder is unknown. A check that runs out of time is still refused on Codex.
- **Helper launches outside gate runs:** the Claude and Codex helper-launch hooks now apply the named-helper policy only in a Toolkit gate run, a session a Toolkit launcher started (a launcher marker). In any other session, governed repositories included, the main session may start any subagent, as the global rules already said, and on Claude a subagent still never starts another in a governed repository, whatever the topology choice.

### Tests

- **Hook pack:** new rows for refused shell and expression-runner pushes, Codex pushes of the current branch with nested lane worktrees, and helper launches inside and outside a gate run. The evidence-store row now passes: its fixture gives another governed repository a cached binding that names the store, with a new row showing a same-named repository under another owner is still held. Fixtures can now set a gate role, nested worktrees with their own commits, a remote owner and a cached binding naming the store.

## 3.42.2

### Fixed

- Automatically recover missing PR links for completed tasks from merged PR body references, closing links and timeline references. Select the latest merge, then the higher PR number on an exact timestamp tie.
- Bound discovery requests, report missing or incomplete evidence, and preserve existing findings while reads are incomplete. Recheck eligibility through the guarded state writer before saving.
- Keep retired tasks out of discovery and show their PR cell as a dash without discarding historical state.

## 3.42.1

### Fixed

- Let free-wording replies outside github.com use a one-use ticket that can only acknowledge governance being off. Bare typed answers remain usable when reply-ticket state is damaged.
- Require eligible, fresh Projects deliveries with independent hashed replay receipts for governance and merge approvals. Preserve live tickets, confirmations and spent ids during reply-ticket conversion and keep launched sessions unable to answer governance questions. Both checks accept host timestamps up to 2 minutes ahead and retain receipts for 24 hours and 2 minutes.
- Explain why adding a GitHub remote asks the question again, and prepare Remote Control lanes by creating the remote repository before cloning it.

## 3.42.0 (keys open in your .env editor)

### Changed

- `toolkit env edit` opens the key file in the app this computer uses for `.env` files, through the Windows shell by full path, instead of always in Notepad. VS Code, VS Code Insiders, VSCodium and Cursor start by their own path in a new window with no folder, so workspace extensions and IDE links to agents do not attach to it.
- A deleted line no longer removes its key within seconds. It is marked (shown in the file's status line and in `status`), and "done" asks one yes/no that names every marked key before removing any; a no, no answer, a new edit or the 30-minute end keeps them. Putting the line back cancels it.
- Every end of an edit removes the copies VS Code-style editors keep of Toolkit's own edit files (Local History and hot-exit backups), overwriting each with zeros first, and says how many. The closing note is worded for the app the file opened in, and the file's header warns that extensions can read an open tab.
- The test guard that blocks Notepad launches also refuses opening an edit file in the shell or an editor, and is renamed to match.

## 3.41.2

### Changed

- **Projects post spacing:** every **[HH:MM] <zone> Update:** line, for example **[16:41] SGT Update:**, is its own paragraph with exactly one blank line before the next. Questions and labelled blocks take that same single blank line. The `&nbsp;` spacer line after Update lines is gone everywhere, in the Projects skill and the project instructions block.

## 3.41.1

### Fixed

- Keep explicit merge approvals during the governance question, and recognise repository names containing dates or SHA-like words.
- Read only the fresh human trigger in a supported Projects message, including after a session resumes, and prevent repeated delivery from restoring a used approval. Standing task auto-merge permissions are unchanged.
- Explain missing recorded approvals accurately and test prompt-to-merge sequences on both hook adapters.

## 3.41.0

### Added

- Each app asks its own task auto-merge question during setup, with On recommended and an accurate Current choice. Answers are stored separately on this computer, validated strictly and written atomically with read-back and recovery.

### Changed

- The app-local answer is the only task auto-merge switch. Repository bindings no longer carry task permission, and governance reports the effective app setting without asking another question.
- Hooks, setup, governance, bindings, preference readers and writers, and merge or approval rules always wait for an owner-typed merge, alongside CI workflows and major releases. Rule-refresh pull requests retain their typed-merge requirement.

## 3.40.0 (Refresh open release branches)

### Changed

- Keep each open release branch's patch, minor or major bump when main moves. A coordinator-run local command reports eligible branches and can merge main, regenerate version stamps, preserve released notes and fast-forward the branch after validation.
- Accept major version bumps in the release command and version guard, and report the resolved base commit used for a bump.
- Document the local reconciliation trigger, conflict recovery and renewed CI and review required for each updated head.

## 3.39.0 (setup rows stand on their own)

### Setup

- **Each Claude Code setting row recommends on its own.** A row recommends Turn on unless it is already on, or setup cannot read or change it, in which case it recommends Keep current. One row with a value no longer holds the other three on Keep current, so "All recommended" now turns on a setting that is still off.
- **Model switching is recommended on.** "Switch models without asking on a flag" recommends Turn on, which writes `"switchModelsOnFlag": true`; Turn off still writes `false`.
- **Choices list only what changes something.** In every row, the choice that matches the current state folds into Keep current whatever is recommended, so a row shows Keep current plus the choices that change something. "Keep Toolkit available in Codex?" retains its verification action under Keep current when Codex already runs the current Toolkit from the update copy.
- **Each app's setup talks only about that app.** The Claude Code question bank and summary no longer mention Codex, and the Codex ones no longer mention Claude Code.
- **Codex checks the chosen update source.** Keep current still checks the installed plugin and marketplace binding after the answers, so choosing another update copy cannot silently skip verification. Automatic updates and the Claude Code plugin also retain their source-following or verification action.
- **Keep current is always A.** Both setup banks put it first wherever it is available, including rows where another choice folds into it.
- **The coding apps section includes the current app.** Both banks call it "Toolkit in your coding apps", with the current app's plugin and settings alongside Antigravity.
- **Codex helper capacity has one way to keep things as they are.** The duplicate Skip choice is removed; old Skip flags and typed answers still mean Keep current. Migrate and Remove remain available only for matching Toolkit settings.

## 3.38.0 (every task run reaches the project chat)

### Claude Projects

- Each scheduled task run keeps its full report in `latest.md` and an immutable `runs/<run UTC>.md`, writes its own run stamp under `/mnt/project-files/toolkit/task-runs/<slug>/`, and posts one home-thread line naming the per-run report. Every slug includes its kind, a readable project prefix and a digest of the full kind, project and report folder. Stamps record the task name where known and the run's own thread link. The write guard permits only that task's reports, stamps and `.failed` receipts, never coordinator `.relayed` or `.done` files.
- The coordinator skips tasks marked `stopped by owner`, relays each run from its exact per-run report with its originating thread link, writes `.relayed` immediately after a successful post, and writes `.done` only after all prefix actions. Notification replay and wake catch-up handle every run without `.done`, oldest first, skipping only the post when `.relayed` exists. A replacement home never changes an old run's origin link.
- Unless a task is `stopped by owner`, the hourly nudge flags runs still unrelayed after 15 minutes (`UNRELAYED TASK RUNS`) and lists those posted but without `.done` as "relayed, actions not confirmed". It flags working lanes below the cap while work is queued (`LANES UNDER CAP`). Its quick check ignores home-thread lines and coordinator activity that only relays task runs; owner messages and other posts still count. The lane count excludes the extra lane for a sudden owner request, owner waits, and PRs waiting on CI or the review queue.
- The daily check-in reports each task's last run and whether it was relayed, flags any run unrelayed for over an hour (`RELAY GAP`), even when a newer run was acknowledged, and advises opting a project's own tasks into the Toolkit shell to get the same line and stamp. Both health checks skip every stamp of tasks marked `stopped by owner`.
- Existing task prompts check as outdated. The daily check-in swaps Toolkit-made tasks unless `stopped by owner`; custom shell updates still need the owner's OK. Until that task's update, the coordinator reads its old shell's `latest.md` immediately, relays and acts that turn only, with no stamp, catch-up or relay gap check. The check-in names this limitation under **Tasks:**.

## 3.37.0

### Added

- Show when each Programme Graph task last changed in Singapore time, using completion times for finished tasks and state writes or task comments for work in progress. Queued tasks show a dash.

### Fixed

- Render the parent graph from state documents written during the same reconcile pass, including task page and pull request link updates.

## 3.36.0 (setup host check)

### Setup

- Setup now works out which app started it. When Codex runs it with `--host claude-code`, or Claude Code runs it without, it stops with exit code 2 before any question, says which app started it, changes nothing and prints the command to run instead. The stop names only that app, never the other one. With no app markers, or both apps' markers, `--host` is used as before.
- The setup skill and setup docs now say that only Claude Code adds `--host claude-code`, Codex never adds `--host`, and agents show only the question bank setup prints, never questions copied from the setup question reference.

### Internals

- The exact Codex and Claude Code shell marker names live in one module, `repo/scripts/agent-host-markers.cjs`, used by setup and `toolkit-env`.

## 3.35.0

### Fixed

- The hourly programme sweep tells "offline" apart from "gh not signed in": when `gh auth status` fails, one short connection to github.com decides which, so a network outage no longer reads as a sign-out.
- Skipped sweep runs are no longer invisible. Each skip is counted in a row in the run's record, the session-start line in that repository shows `Programme sweep: skipped (<reason>), N runs in a row since <time>; see toolkit tasks.` (also for a failed run or no run for over 2 hours inside the sweep's hours), `toolkit tasks` shows the reason and count, and the first good run after them notes `Resumed after N skipped runs since <time> UTC.` Skips still exit 0.

## 3.34.0

### Changed

- Projects: every project now runs 1 working lane by default, with one extra lane always kept free for the owner's sudden asks. The owner sets another number with one project line outside the managed block, and an existing lane cap line still counts. Work waiting on the owner no longer counts, so the coordinator starts the next item instead of idling.
- Projects posts: one blank line between labelled blocks, the problem, fix and skip lines nested as bullets under Now, thread links titled by the thread's name, and every open owner ask carried into a fresh post. Once the owner writes after a post, that post is never edited again.
- Projects setup records a lane line only when the owner gives a number, and an instructions sync that brings in the 1-lane default says so once in its note.
- Projects links: posts link the chat thread that owns the work, UAT asks included. A direct PR link appears only on a merge ask for a merge-ready PR, and the hourly nudge flags any other PR link.
- Projects posts: choices under a question are lettered (a., b.) because the owner picks one, and a device is named by the name the project instructions record for it.
- Projects coordinator: relays every daily check-in and hourly nudge report with the waiting-on-you list, and keeps each owed decision-trace record on the promise list until it is posted and read back.
- Projects posts: **Waiting on you** sits second last, just above the ELI5 line, which always ends the post.
- Projects posts: every time shown to the owner, Update stamps included, uses the owner's profile time zone, never UTC.
- Projects hourly nudge: flags a post whose ELI5 line is not last, whose Waiting on you list is not just above it, or whose Update stamps are not in the owner's time zone.
- Projects daily check-in and hourly nudge: their reports give times in the owner's profile time zone; only their state files keep UTC.
- Projects posts: **Waiting on you** lists only items the owner can act on right now; work still being built or reviewed stays off it, and the hourly nudge flags any that slip on.

## 3.33.0

### Changed

- Each Claude Code setting row in setup lists only the choices that change something: a setting already on shows Turn off and Keep current, and one already off shows Turn on and Keep current. A different value, a blocked parent entry or an unreadable settings file still shows all three. The hidden choice's flag value still works and does the same as Keep current.
- The model-switch row now reads "Switch models without asking on a flag", so on means `"switchModelsOnFlag": true`, which is also Claude Code's default when the line is missing. Turn off writes `false` instead of removing the line, and setup still recommends Turn off. An existing `false` shows as off, so nothing in the settings file changes.

## 3.32.0 (auto-merge without a label)

### Changed

- Task auto-merge no longer uses a label. With the owner's yes merged in the programme binding, the controller merges any pull request once the gate conditions hold on one head. Only pull requests that change the merge rules themselves (the programme binding, its schema and reader, the merge hold and its helpers, the scope check, the controller, global and gate rules, the Approvals section of the Projects controller skill, CI workflows) or make a major version bump wait for the owner's typed `merge N`. Hooks, setup and agent instruction files leave that list: their risk tier already holds them for full review and owner testing.
- The merge hold runs the merge-scope check on this computer, on the head a no-typed-approval merge names, before letting it through. A head it has not fetched, or a scope it cannot read, needs a typed merge.
- The task auto-merge answer no longer needs a required `auto-merge-eligible` check, so `toolkit governance check` no longer reports a yes as not enforceable.

### Removed

- The `auto-merge-eligible` workflow, its `toolkit-owner-merge` label, the commit status that tied the label to a head, and the merge hold's refusal of commands that name the label.

## 3.31.1 (smaller Projects skill)

### Changed

- **Claude Projects controller skill fits a skill card again.** The skill's main file shrank from about 50 KB to about 41 KB, under the 48 KB a claude.ai skill card accepts. The detail for acting on check-in and nudge reports, refreshing the guidebook copy, device work and standing permission asks moved word for word into reference files beside it (`reference/periodic-runs.md`, `reference/guidebook.md`, `reference/device-work.md` and `reference/permission-asks.md`). The skill points to each one before the step that needs it, so no rule changed.
- **No hand upload.** The install check no longer tells you to upload the Projects skill folder by hand. It offers a skill card when the file fits one, says when the file is too large for a card, and in every case notes that the coordinator reads the copy pulled from the repo, so a missed card changes nothing it does. An account copy with its own reference files still gets the card, which replaces only the main file.
- **Size guard.** A test now keeps the skill's main file at or under 44,000 bytes, with the card's 48,000-byte body limit as a hard ceiling, and checks that every reference file the skill names exists.

## 3.31.0 (Claude Code settings on and off)

### Changed

- The four Claude Code setting rows in setup now offer Turn on, Turn off and Keep current, and their titles read "Claude Code setting: <name>?".
- Turn off removes that one setting from the Claude Code user settings file whoever added it, including the full attribution object form. Parent objects and the file itself are removed only when they end up empty and setup created them; the other settings are never touched.
- Turn on sets Toolkit's value, replacing a different value already in the settings file. A value that already does what Toolkit's does is left as it is.
- The Current column says where a value came from in plain words: On (added by setup), On (already in your settings), Different value in your settings, or Off (Claude Code default).
- A setting whose parent entry is not an object is held unchanged on Turn on and Turn off, and the row says why.

## 3.30.2

### Fixed

- Projects skill: work threads post fresh below an owner message the coordinator forwards to them again, as before the post hook was removed. This counts only for choosing which post to edit, never as approval.

## 3.30.1

### Fixed

- The `auto-merge-eligible` check no longer shows red on every always-manual pull request while task auto-merge is off. It reads the default branch's programme binding and, unless that says `after-gates`, passes and only lists what would be always manual. A binding it cannot read keeps the full check.

### Security

- The `toolkit-owner-merge` label now counts only when the repository owner's own user account adds it. A label added by a bot, an app or anyone else is removed and the check fails. A push after the label still removes it and turns the check red.
- Taking the `toolkit-owner-merge` label off, or a refused label, sets the head's `toolkit-owner-merge` status to failure, and only the newest status counts, so a label added back later cannot reuse an earlier OK.
- Before a task auto-merge, the controller runs the eligibility check itself, without `--binding-at`, on the head it merges, and merges only on exit 0 or when the head's newest `toolkit-owner-merge` status is success. This covers a pull request whose check went green while auto-merge was off.
- In a repository an organisation owns, no user is the owner, so the label never counts there (it fails closed).

## 3.30.0

### Setup

- **One row per Claude Code setting.** Setup now asks about each of Toolkit's four recommended Claude Code user settings in its own row: hide AI credit in commits and pull requests, let your other sessions wake this one, ask before switching model on a flag, and read AGENTS.md too. Each row offers Add, Remove Toolkit's value, or Keep current, so you can turn on one without the others. While none is set every row recommends Add; once any is set every row recommends Keep current, and a row still missing says to pick Add to turn it on.
- **Hidden attribution counts as on.** If you hide attribution yourself with `"attribution": {"commit": "", "pr": "", "sessionUrl": false}`, setup shows it as on, the same as Toolkit's `false`, and leaves it as it is. An object that hides only some of it still shows as a different value.
- **Answer one row from the command line.** `--claude-setting <name>=enable|disable|keep` answers one setting row and wins over `--claude-settings`, which still answers all four.

## 3.29.1

### Changed

- `toolkit env edit` now names its private edit file `env-edit-<id>.env` and still opens it in Notepad by its full path, never through the app Windows links to `.env` files. A leftover `.txt` edit file from an earlier version is wiped, never applied; after an update in the middle of an edit, the saves the earlier version already applied are still reported by name.

## 3.29.0 (per-repository task auto-merge)

### Added

- Task auto-merge for finished pull requests, bounded by governance, review, required checks and owner testing. See the gate rules for current permission storage and manual-merge exceptions.
- The `auto-merge-eligible` check (`.github/workflows/auto-merge-eligible.yml`, running the default branch's `repo/scripts/toolkit-auto-merge-eligible.cjs`) fails a pull request on the always-manual list: the programme binding and merge rules, hooks and every module they load, setup that writes hook config, CI workflows, agent instruction files and a major version bump. A change that only moves version stamps does not count. Such a pull request merges once the owner adds the `toolkit-owner-merge` label in GitHub; a new push removes it, and the merge hold refuses an agent that sets it.

### Changed

- With an enforceable yes (the binding and the default branch both require `auto-merge-eligible`), the merge hold lets one merge shape through without a typed approval: a merge commit pinned to the full head SHA, in a session the user started, from that repository's folder. Every other merge still needs the owner's typed merge.
- The global rules' merge line, the gate rules (new task auto-merge section) and the Projects skill say when the controller may merge on that answer: G2 PASS, every required check green and owner UAT passed or not required, on the same head, one merge at a time.
- The release-plan CI check-up rule moves from the delivery contract into the gate rules' G0 bullet, where gate sessions read it first.

## 3.28.0 (parallel lanes)

### Changed

- The Projects controller skill and its project-instructions block now say to run independent pull requests side by side: no ready or working pull request waits for an independent one, whatever their numbers or start order, and only merges land one at a time. At most 3 lanes of any type work at once unless the owner sets another number. The coordinator answers the owner's sudden requests itself and opens one extra lane only for a request that needs real thread work. The serial review route, the single gate device and any usage limit the owner records still apply.
- The project-instructions block size limit rises to 5,850 bytes to hold the lanes line, because the coordinator reads the block but not the skill.

## 3.27.0 (CI check-up)

### CI check-up

- **New CI check-up in `secure-ci-cd`:** `scripts/ci-checkup.cjs` compares what a repository contains with what its CI runs and lists `GAP` and `CHECK` items with a file and a fix hint: package test, lint, build or typecheck scripts no step runs, Go, Rust, Maven, Gradle or Python projects and Dockerfiles no step builds, test files or folders no step reaches, scripts no test names or imports (following `require`, `import` and package script names), missing or unchecked time budgets, job times over budget from recent green runs when `gh` is logged in, unpinned actions, missing `permissions:`, masked test steps, path filters on pull request triggers, a missing Dependabot `github-actions` entry, and a CI status document that is missing or does not match the workflows. Rules were tightened after measuring it on two other governed repositories: plain `shell: bash` counts as failing on error, path filters are raised only for workflows holding a required check (read through `gh`), a test runner given targets reaches only those, long jobs are raised for test jobs from measured times, and scripts CI or a package script starts, run through `python -m`, imported by bare name or matched on whole name parts by a test's name count as covered (a script CI only compiles, lints, syntax-checks or names in a comment does not). It is read-only and zero-dependency: it starts `git` and `gh` only from absolute PATH folders outside the target repository and from a working folder outside it, so a planted `git` or `gh` there never runs; it reads no file whose real location is outside the repository; `--base` uses git plumbing so the index is never rewritten; and required checks it cannot read, or cannot tie to a job because of an expression name or a reusable workflow, count as unknown, never as none. It never fails a build, and takes `--base <ref>` to cover only what a change touches. An optional `.github/ci-checkup.json` names the status document, sets budgets and holds ignores, each with a reason. The procedure in `templates/cicd/ci-checkup.md` says when to run it and how to judge and fix what it finds.
- **When it runs:** G0 runs it at each release plan in a governed repository (the delivery contract), the PR, CI and fast-tests playbooks run it when a change touches CI or adds a package, language or test folder, and `release-readiness-audit` runs it in final audits. The status template gains a "Last CI check-up" line. This repository's `.github/ci-checkup.json` names `repo/docs/VALIDATION-STRATEGY.md` as its status document.
- **Less noise:** a repository with no CI workflow gets one item saying so, not one per file, and an early `exit 0` counts as hiding a failure only in PowerShell or cmd, where a failing command does not stop the step.
- **Risk tiers:** `.github/ci-checkup.json`, `.github/dependabot.yml` and `package.json` are now RISKY, because the check-up's script reads them by path and data that RISKY code names by path is RISKY.

## 3.26.3

### Setup

- **Clearer Claude Code settings row.** The recommended Claude Code settings question now reads "Add Toolkit's recommended Claude Code settings that are missing?". Each setting is named by what it does and shows whether Toolkit set it, you set it to the same value, you set a different value (which Toolkit leaves alone), or it is not set. The add choice names exactly which settings it would add, and the remove choice says it removes only Toolkit's values.
- **Keep current once you have chosen.** The four settings are added together, so once any of them is set, setup recommends Keep current and treats the missing ones as left out on purpose; Add missing settings and Remove Toolkit's values stay listed. Add missing settings is recommended only when none is set.

## 3.26.2 (programme state on a protected public branch)

### Programme state branch

- **New:** a version 2 binding may add `"state": { "kind": "branch", "branch": "DO-NOT-DELETE-IF-TOOLKIT-GOVERNANCE-IS-ENABLED", "path": "state/" }`. Parent and child programme documents then live on that branch of the governed repository itself, as public views: no private part, no gate route, and sessions only as hashes. The private store stays required beside it and keeps the journals, one private sidecar per written revision and the checkpoint. Without `state` nothing changes.
- **Public-safe only:** every read and write checks the public view against closed key lists; free text may not hold a path, an address, an `@`, something that reads as a host name or a session ID, and a refused write changes nothing (`STATE_INVALID`). Commits on the branch end in `[skip ci]`.
- **Recovery:** a deleted branch is restored at its checkpoint commit when every file still matches, or rebuilt from the private sidecars when every digest matches, else held; it is never started empty. A branch pushed back below the checkpoint, a hand edit and a store that is no longer private all hold with a named code. This runs from any command or the hourly `refresh`, never from a hook.
- **Moving:** `programme.cjs migrate-state --dry-run` shows what would be written; `migrate-state --apply --plan-digest <digest>` creates the branch after the owner's typed yes in a terminal and prints the binding change for a pull request. Readers keep the private store until that pull request merges; stop the programme sweep and make no programme writes until then. A private-store write made after the move holds every branch read (`STATE_MIGRATION_STALE`) until the move is run again, which carries the newer documents over while the branch is untouched. The typed yes is never asked in a shell a coding agent started.
- **Protection:** `toolkit governance migrate` offers a "Toolkit: keep programme state" ruleset (no deletion of that branch) after its own typed yes, for repositories whose merged binding has `state`. A ruleset that lets someone bypass it does not count as protection.
- **Changed:** `refresh` now acts as the parent's holder by the hash of the holder's session only, so it can bring documents in line but never make a decision.

## 3.26.1

### Changed

- Gate rules: a writing gate's session opens in the folder it writes, never told to escalate its shells into another folder.
- Host contract: a new gate workspace section says how Codex Desktop gives a builder chat its own writable worktree (`create_thread` with a worktree environment, or `create_worktree` from the builder), why a forwarded approval is refused by Codex's automatic reviewer, where Codex gates keep scratch, and the known limit for successors in an existing worktree.

## 3.26.0 (the coordinator reads the latest Projects skill)

### Projects guidebook

- **Added:** `repo/scripts/toolkit-projects-guidebook.cjs`. `--out <folder>` copies the Projects controller skill (SKILL.md, its `reference/` and `tasks/` files) into a folder, writes `instructions-block.md` (main's project-instructions block with its real marker), then writes a one-line `VERSION` last and reads every file back. It prints `SKILL COPY REFRESHED <Version>`, plus `BLOCK CHANGED <version>` when the block changed, or `SKILL COPY FAILED <reason>`. `--check <folder>` only compares. It removes files a newer skill dropped and folders left empty, and it claims a folder only when its `VERSION` is in the exact format or its block file starts with the real marker, so it never takes over a folder it did not write.
- **Changed:** the Projects coordinator's runtime loads no account skills, so the skill now reaches it as that copy in the project library, `/mnt/project-files/toolkit/web-controller-projects/`. The project-instructions block gains one guidebook line: read `VERSION` every turn, read `SKILL.md` when that Version is new to the session, start a refresh thread when the copy is missing or older than the block, and replace the block with `instructions-block.md` only when a refresh from a fresh clone of main reports `BLOCK CHANGED` that turn, never on its own comparison of the library files. The skill adds that the guidebook never relaxes the safety floor or the owner's instructions. The block's size limit rose to 5,600 bytes for that line.
- **Changed:** the hourly nudge checks the copy against a fresh clone of main every run, so a stray write to the folder is caught within the hour, and refreshes a stale or changed copy itself, reporting `BLOCK CHANGED` or `SKILL COPY FAILED` on its first line. The daily check-in is the backstop: it refreshes a copy still stale two hours after main changed, or when the nudge is stopped or not armed, and reports `GUIDEBOOK MISSING` or `SKILL COPY STALE`. Its `SKILL UPDATE` now compares the copy's Version with the one on the BINDING line.
- **Changed:** the merge step's closing checklist carries "coordinator: refresh the guidebook", and setup reads the guidebook before step 1.
- **Removed:** the skill card route for the account copy of the Projects skill: the skill card thread brief (`reference/skill-card.md`), the check-in's `SKILL DRIFT`, `SKILL BEHIND` and `SKILL CARD` steps, the coordinator's card, Save and re-upload handling, and the account-copy setup inventory row. They kept an account copy current that the coordinator never loads.

## 3.25.0 (Codex host contract)

### Host contract

- The host contract now has a Codex helper table next to the Claude Code one: hook event, blocking output, failure and timeout, trust step, helper definitions, admission, depth, route proof and known limits.
- The first stored Codex helper result is in `repo/contracts/host-qualification/codex.json`: on Codex Desktop on Windows, the G1 helper served its pinned model and effort, and the hook refused a built-in agent and a model override.

### Codex qualification runner

- The unbound-launch cases now match the helper-launch rule: in governed work with no launcher binding, a named helper with no installed file is refused and one that matches the stack is admitted. They run against a scratch Codex home, so real helper files never decide them.

## 3.24.0 (your keys in Notepad, with every save kept)

### toolkit env

- **Changed:** `toolkit env edit` opens your keys in Notepad as `NAME=value` lines with their real values, like a `.env` file, in your saved order with your comment lines. Change a value, add a line, or delete a line to remove that key, then save: a small helper started with the file applies each save within a few seconds. Saying "done" (or `apply`) applies a save not applied yet, deletes the file and lists what was changed, added and removed, by name only. Deleting a line no longer needs a separate `remove`.
- **Safer saves:** a save is applied whole or not at all. Nothing is saved, and a `# Status:` line at the top of the file says why, for an unreadable line, a blank value, a key name used twice, a quoted value, a UTF-16 save, a save that would remove every key, or keys changed elsewhere while the tab was open, including straight in Credential Manager. A key added elsewhere during the edit is never removed. A value one line cannot show exactly appears as `<kept: change it with toolkit env set NAME>` and stays as it is.
- **Fixed:** a second edit reused an open edit file younger than 30 minutes without refreshing it, so it could show a key you had removed. Every edit now writes a fresh file from the store and wipes the earlier one; a save from an older Notepad tab is ignored and wiped, and the result says to use the newest tab. Edit files of earlier versions are wiped, never applied.
- **New:** every "done" says to close the Notepad tab without saving, because Notepad can keep its own copy of an open tab and bring it back, and how to stop that for good ("Start new session"). The file is deleted 30 minutes after its last save if "done" never comes.

### Skill

- The `toolkit-env` skill opens Notepad whenever you want to see or change your keys, in any words, keeps `status` for names-only questions, and tells agents never to open, read or search the edit file.

## 3.23.0 (hooks keep only the checks that stop real damage)

### Hooks cut down

- **Fixed:** shell commands that only name Claude or Codex next to a yes, no or ok, or next to a resume or fork word, are no longer refused as a governance answer or a session resume. This covers metadata saves (`--host claude --tracking yes`), summary reads (`head -c`, `grep -rn` and pipes over `.claude` and `.codex` folders), heredoc and here-string writes, SSH reads and loops over file names, in every folder that is not waiting for its governance answer.
- **Removed:** the short-answer launch reader, the session resume and fork reader (`toolkit-governance-continuation.cjs`) and the question asked from a parent folder for repositories a command reaches. A command or edit that works in a waiting repository from another folder is still refused, and the user answers in that repository's own chat. A session another session started, or a resumed run, still cannot answer, and the governance CLI with a decision and edits to Toolkit's user-state files are still refused everywhere.
- **Removed:** the gate route hook and the skill card hook. The Projects skill keeps both rules as written rules: a gate launch passes its pinned route and the gate's start record is the proof, and a skill card carries main's SKILL.md exactly.
- **Removed:** the Projects post hook (post layout, wording, links and the one running post). The coordinator it was written for runs where Toolkit's hooks do not, so it only ever checked Remote Control threads. The Projects skill keeps every post rule as a written rule, and finds the running post by reading the newest page of the chat instead of a `RUNNING POST:` line in project memory, which kept getting rewritten.
- **Removed:** the shell hook no longer refuses commands that skip a repository's commit or push checks (`--no-verify`, `core.hooksPath`), and the push check no longer refuses plain-text findings. Both are written rules now, with CI as the gate. The force-push, default-branch, merge, attribution and credential checks are unchanged.
- **Changed:** the Projects project instructions block now carries the post rules (find the running post in the chat, the post layout, and problem, fix and skip first), since the coordinator does not load the Projects skill. The block's size limit rose to 5,000 bytes.
- **Fixed:** in Codex, a push from a repository with other working trees elsewhere (sibling worktrees) is no longer refused as "Codex did not say which folder". Only working trees the chat's folder can reach count: the one holding it and any nested below it, since Codex Desktop refuses a workdir outside the chat's folder.
- **New:** the hook design playbook (`repo/docs/agent-playbooks/hook-design.md`) says when a hook is allowed, that it checks an exact effect and never guesses intent from text, and that every hook carries must-pass rows for ordinary commands as well as must-refuse rows.

### Evidence stores and scratch clones are never governed

- **Fixed:** a clone of an evidence store (such as a `TRANSPORT-*` repository) was treated like any undecided github.com repository: Toolkit asked the governance question there, held every prompt and tool (Claude Projects posting included), and a "yes" recorded it as ENABLED. A repository that a programme binding cached on this computer names as its evidence store is now DISABLED automatically: never asked, never held, and `enable` is refused. A `TRANSPORT-*` repository under the owner of such a binding's repository counts too, so a fresh clone on a new computer is not asked either. A binding merged in the store's own repository still decides.
- **Scratch clones:** a clone of another repository inside the ignored top-level `.tmp/` folder of a repository whose governance is decided is DISABLED automatically. A worktree of that repository itself keeps its state.
- **Recorded decisions:** an "enable" recorded earlier for a store or scratch clone decides nothing; `status` and `check` show it with the one command that clears it.
- **Discover:** reports a store or scratch clone as not applicable, and never proposes a repository as its own evidence store.
- **Default-branch push guard:** a push to an evidence store that a cached binding names is not refused, whatever its name. The guard also reads a folder named through a variable the same command assigned (`$d = 'C:\path'; git -C $d push`, `d=/path; cd "$d"`) and a leading home variable (`$env:USERPROFILE`, `$HOME`), so it judges the repository the push really comes from.
- **Held repositories in Claude Projects:** a thread can still post, react, update its checklist or end its turn in a held repository, so it can ask the owner the governance question. Its decision cards and every other tool stay held.

### A controller creates its gate chats without asking

- **Changed:** appointing a controller now counts as the owner's explicit request to create every gate session the controller procedure launches (G0, G1, G2, rechecks and their follow-ups) and to archive each once its evidence is stored and read back. A controller no longer asks before each one, including on hosts that create a chat only when the user asks (Codex `create_thread`, Claude Code desktop sessions). The controller procedure says so; a controller binds it on appointment, before its first launch. A new model or route, spend and anything on the safety floor still need the owner.

## 3.22.0 (plans and asks open with the problem, the fix and the cost of skipping)

### Projects skill

- **New rule:** every plan, G0 plan, decision ask and explanation, from the coordinator and from every thread, opens with three lines: **The problem:** (one plain sentence on what goes wrong for the owner), **The fix:** (what would be built, in everyday words) and **If we skip it:** (what happens if nothing is done). The owner can then turn work down before it is built or reviewed.
- **Where the lines go:** first in a plan, a decision card and a reply. In a running post the **Now:** line stays first and the lines sit under it, or under the question they belong to, before its choices. Plain status lines and a later reminder of the same ask need none.
- **Threads:** every brief passes the rule on, and a G0 brief asks for it at the top of the plan. The managed project-instructions block is unchanged.

## 3.21.0 (a hook test pack every hook change must pass)

### Hook test pack

- **New:** the hook test pack (`repo/scripts/toolkit-hook-pack.cjs`, rows in `repo/tests/hook-pack/corpus/`) runs tool calls through the hooks exactly as Claude Code and Codex start them: the real `hooks.json` matchers, the plugin folder written into each command, one process per hook with the call on stdin, and on Windows the Codex PowerShell launcher setup installs. It checks the decision the host would act on and that no fixture file changed, and prints a scoreboard of passes, known bugs, false blocks and leaks per family.
- **Suites:** ordinary daily commands that must pass, hostile calls that must stop, hooks that break (a missing, throwing or stalled module, unreadable input), a plugin version folder deleted mid-chat, and host parity. Rows for bugs not fixed yet are marked known-bad with the lane that fixes them, and the run fails when one starts passing, so the fix flips it. A refusal that comes only from a hook failing counts only for a row that names it.
- **Revert proof:** `run --against <commit>` runs a fix's new rows against the plugin as it was at that commit and passes only when they fail there, so a review never has to feed hook scripts by hand.
- **CI:** a `hook-pack` job runs the pack on Linux and Windows on every pull request, and the `validate` job waits for it. The validate job also fails a pull request that removes, lowers or otherwise changes a row (anything but a known-bad row moving toward passing) without a line for it under a "Pack changes" heading in the body.
- **Gate rules:** a new "Hook changes" section says what a hook change must show before it merges (the pack green on both systems, a pack row and revert proof for each bug it fixes, explained row changes, and a real-host smoke per release), and that an enforcing hook that breaks refuses only the calls it guards while advisory hooks stay fail-open.

## 3.20.0 (version at merge time)

### Version at merge time

- **Open branches keep `main`'s version:** a branch no longer changes `version.json`, the plugin manifests, the managed-block markers, the CHANGELOG version headings or the Projects skill Version line while it is open. Its notes go in its own fragment in `repo/docs/changelog.d/`, so open branches stop conflicting on version lines and renumbering after every merge. A branch that already keeps one `## Unreleased` section on top of the CHANGELOG (titled or not) may keep it; it is folded in at merge, and a `main` that already holds one counts the same; its notes cannot be dropped.
- **One step at merge time:** after the branch merges `main`, `node repo/scripts/bump-version.cjs --next patch` (or `minor`) reads `main`'s version, sets the next one, folds the fragments and any `## Unreleased` section into the CHANGELOG, deletes the fragments, refreshes every copy of the version and bumps the Projects skill Version line when the branch changed that skill. It refuses when the branch is behind `main`, the tree has uncommitted changes, the branch already set its own version, its CHANGELOG `##` headings differ from `main`'s (a heading of its own, a reused number or a heading below the top one), a fragment is malformed, or there are no notes. The explicit `bump-version.cjs <x.y.z>` form still works.
- **CI guard:** validation accepts a pull request that holds its base's version with the base's CHANGELOG headings, or one that sets exactly the next patch or minor version with that heading on top, the base's headings below it and no fragment left. A stale or skipped number, a stray heading, a half-done bump or a base that is not in the checkout fails with the fix to run.
- **Folding:** sections with the same name from several fragments become one section, a byte order mark is ignored, `##` headings are read as GitHub shows them (a tab after `##`, or up to three spaces before it), and every error names the heading that was added, dropped or repeated.
- **Review tier:** the merge-time bump commit stays a version-only change when it also bumps the Projects skill Version line.
- **Projects skill test:** the test no longer pins one exact skill Version, so branches that change the skill stop conflicting on it.

## 3.19.19 (see one key's value yourself, and env commands you can paste)

- **New:** `toolkit env show NAME` shows one stored value in a PowerShell window you opened yourself, after you type the key's name again; `show NAME --copy` puts it on the clipboard instead, marked so Windows clipboard history and sync skip it where Windows honours that. It refuses, before reading the store, in a shell an agent or an app's built-in terminal started, when it is not on a terminal (a pipe or a file), and on a wrong retype. There is no way to show every value, and nothing about it is recorded. The `toolkit-env` skill tells agents never to run it.
- **Fixed:** messages that told you to "run toolkit env apply" (or `edit`, `remove`, `connect` and the rest) named a command your terminal does not know. In your own terminal they now give the full PowerShell line, `node "$env:USERPROFILE\...\toolkit-env.cjs" apply`; agents still see the short name. The edit file's header gives the same line for `apply` and `remove`, and an edit file made by an earlier version still applies without its old header being kept as your comment.
- **Fixed:** with two edit files open, `apply` said to apply each, which it never could. It now says to close Notepad and wait 30 minutes for the old files to be deleted, then edit again.
- **Safer apply:** a value typed in quotes (`NAME="abc"`) was saved with its quotes; it is now refused by line number, with nothing saved. An edit file saved as UTF-16 now gets one plain message to save it as UTF-8, instead of a problem on every line. The header says spaces around a value are dropped. New tests cover values containing `=`, a byte order mark before the first key, and the edit file being overwritten with zeros before it is deleted.

## 3.19.18 (the Projects post hook keeps one running post after a handoff)

- **Fixed:** a new coordinator session no longer starts a fresh chat post when it should edit the running one. With no post of its own and no owner message yet, the post hook takes the running post from the `RUNNING POST:` line the session read from project memory (or wrote to it), and refuses a fresh status post until the owner writes. The refusal says to read the project chat if the owner wrote since or the post nears 8 KB.
- **Fixed:** while a running post is known, an edit of any other post (an older one, or one the session never saw) is refused and names the running post. Edits of replies stay exempt.
- **Fixed:** a project chat read passes over cards (thread starts, routing, activity, Remote Control) and gate anchors when it looks for the coordinator's newest post, and any page that shows the memory post gives its real size and any owner message after it.
- **Changed:** in the coordinator, an owner message in a work thread it started or listed no longer counts as the owner writing in the main chat. Beside a running post, two new posts still pass: a one-line `Gate: ...` anchor, which never becomes the running post, and a post starting "Re: your reply on" after an owner message in a thread or a reply.
- **New:** things go in lists. In a laid-out post, a new line of three or more sentences is refused with a request to split it into nested bullets; lines an edited post already had are passed over.
- **Removed:** the post hook no longer checks merges. The rule to post a summary of a merge's external effects and wait for the owner's OK stays in the Projects skill and the global rules; the hook now runs only on the Projects post and edit tools, keeping the post layout, wording, linked Waiting items and the running-post rule.
- **Unchanged:** a running post of 7,000 bytes or more still frees one fresh post, since the chat's 8 KB limit is real.

## 3.19.15 (CI runs the tests that pin a date a year ahead)

- **New CI check:** the Validate workflow has a `tests-clock-ahead` job. It runs every test file that pins a calendar date (an ISO date literal or `Date.UTC(`, in the file or in a test helper it loads) with Node's clock 400 days ahead, so a test that pins a date but lets the code read the real clock fails on its pull request instead of turning `main` red weeks later. The `validate` job waits for it. Locally, `node repo/scripts/run-tests.cjs --clock-ahead` runs the same check, and `--clock-offset-days <n>` moves the clock for a named, `--changed` or `--all` run.
- **Clearer CI failures:** a test shard that fails now still uploads its summary, so the `validate` job names the tests that failed instead of listing every file of that shard as not run. The shard-timing refresh reads times only from shards that passed.
- **Fixed:** the test runner's sweep of old run folders now uses the system clock, so a test that starts a nested run with Node's clock moved can never remove a live run's folder.
- **Tests:** seven lock tests that compared a file they had just written with Node's clock now date that file from Node's clock, so they pass with the clock moved too. The playbook for fast tests and sharding says how a test that pins a date stays correct.

## 3.19.14 (setup shows report-only rows as status lines)

- **Changed:** a setup row that only reports state and takes no answer is no longer a numbered question. "Toolkit hooks in Codex" now shows under its section as an unnumbered line, for example "Status (nothing to answer): Toolkit hooks in Codex: Off: Shell and agent check, File edit check. Turn them on in Codex: open /hooks and turn on Shell and agent check and File edit check." The questions after it move up one number (Antigravity becomes 3.2 in the Codex table), and the table heading counts only the numbered questions.
- **Every number has letters:** each numbered row in the Codex and Claude Code tables now always has lettered choices; the "(report only)" cell is gone. The generated setup question reference shows the hooks state under a "Status (nothing to answer)" heading with what to do; `--explain` takes a question number, so it does not show status lines.
- **Unchanged:** the hooks state is still read from Codex's config.toml and never edited, and it is still part of the bank reference, so a hooks change between the table and the answer still asks for the table again.

## 3.19.13 (the merge hold reads every GitHub connector's merge call)

- **Fixed:** the merge hold read only one connector shape (`owner`, `repo`, `pullNumber`, `expectedHeadSha`), so Codex's GitHub app merge (`repository_full_name`, `pr_number`, `expected_head_sha`) was always refused as a pull request Toolkit "cannot identify", even after the user approved it. One shared reader now reads the official GitHub server and Codex's GitHub app. A `sha` field is never read as the head commit (a server that drops it would merge whatever head is there), so older servers (`pull_number`, `sha`) stay refused and the refusal points to `gh pr merge N --match-head-commit <sha>`. A call whose fields are missing, cannot be read or disagree is still refused, and the refusal now names the fields it found and the one that is missing, never their values.
- **Wider:** any `mcp__` tool named `merge_pull_request`, `merge-pull-request` or `mergePullRequest` is held, whatever its server is called (claude.ai connectors name theirs with an ID), and every auto-merge spelling is refused. Read tools still pass.
- **Approval lines:** a line that is only one inline code span, such as `` `merge 618` `` (the way Codex and Claude show a suggested reply), now counts, read with every other rule. A short SHA right after "at" may be all digits (`merge 618 at 7384901`). Lines inside a fenced code block (``` or ~~~) never count, so pasted output cannot carry an approval. The refusal asks for the line as plain text, not in quotes.
- **Claude Projects:** the merge-summary check reads the pull request with the same reader, so a Codex-shaped merge needs an "external effects" line that names its pull request, and its hook now sees every merge tool spelling.

## 3.19.12 (setup shows the choices once when it updates itself)

- **Fixed:** when the Toolkit copy setup runs from was behind and automatic updates are on, setup showed the choices, took the answer, then updated itself, stopped and showed the choices again. Setup started from that copy now makes the same clean update the session start makes before it shows the choices. When the update changed setup's own files it stops before any question with `## Setup updated itself`, and the rerun shows the one table, built from the new setup.
- **Plainer message:** `## Setup updated itself` now names the Toolkit version it moved from and to, and says whether that happened before the choices or after the answer. After an answer it adds that the earlier answers were for the older setup, so the next run shows the choices again.
- **Setup skill:** when a table comes back after an answer, the agent says which version setup moved to and which questions changed, and does not quote the skill's rules as the reason.
- **Unchanged:** with automatic updates off or undecided, a run handed on from another Toolkit copy, a plan or explain run, a missing managed copy, or a copy on another branch, setup shows the choices first and updates only after the answer, as before. A dirty or diverged managed copy, a wrong remote or a failed fetch now stops setup before the choices instead of after them. The table now says "Review every visible choice before setup changes any settings."

## 3.19.11 (the local secret scan never stops git mid-read)

- **Fixed:** when the local secret scan reads a whole file from history to check it for a private key, it now asks git for the file's size first. A file over 5 MB is listed as not scanned without being read, so git is never stopped part way through. On Windows, stopping Git's launcher left the real `git.exe` running in the scanned folder for a short while, so a folder removed straight after the scan could fail as busy.
- **Unchanged:** the report is the same: a file over 5 MB is still listed with its commit as "larger than 5 MB", one git cannot read as "unreadable", and either makes the scan incomplete.

## 3.19.10 (Codex pushes from a lane worktree are checked there)

- **Fixed:** in Codex Desktop, a one-command `git add`, `git commit` and `git push` run in a lane worktree under the chat's folder went out unchecked, even with a new credential file. Codex tells the hook only the chat's folder, so the push check read the main checkout, which had nothing pending. The check now reads the working tree that has the pushed branch checked out, and refuses naming the file and "not committed yet".
- **Refused when the folder cannot be told:** for a Codex call that names no folder, a push from a chat folder that is not a repository is refused. In a repository with more than one working tree, so is a push or pull request of the current branch (`git push`, `git push origin HEAD`, `gh pr create` without `--head`), a branch the chat's repository does not have, and, after a commit in the same command, a branch no working tree has checked out, `--all` or `--tags`. The refusal says to name the branch and run the commit and the push as separate commands, or to name the folder with `git -C <full path>` or `cd <full path>` first.
- **Unchanged:** a Codex call with a `workdir`, or after a `cd` or `git -C` to a full path, is checked as before, and so is every Claude Code shell call. In a repository with one working tree, a Codex call is checked as before too, apart from the not-a-repository refusal above.

## 3.19.9 (writing a report that mentions Claude or Codex is no longer refused)

- **Fixed:** an agent's shell command that only mentions Claude or Codex and has a short word such as "no" or "ok" in it, for example a test report written to a file with a heredoc, is no longer refused with "only the user answers the governance question". The answer guard now counts Claude or Codex only where a shell would really start it, using the same command reader as the continuation guard; heredoc bodies, echo text, file names, here-strings and commit messages are data. A host's own subcommands (`claude config`, `codex login` and the like) still start no session.
- **Tightened:** a launch inside a shell script is now read too, so `bash -c "claude -p yes"`, `cmd /c "claude -p yes"`, `pwsh -Command "codex exec no"` and a second launch later in the same command are refused. A program that starts a host the reader does not list as a wrapper (`tmux new-session`, `screen -dm`, `ssh localhost`, `systemd-run`, `parallel`, `pkexec`, `wt.exe`) is no longer refused with a short answer, where it was before; the same-run rule still stops a session started that way from answering.
- **Informational:** a command that names Claude or Codex and holds the full `toolkit governance enable`, `disable` or `decline` is still refused anywhere in its text, as before. An interpreter script that names Claude or Codex together with a short answer word (`node -e "...Codex said no..."`), a command name computed at run time with host letters somewhere in the command, and text no shell can read that holds a host program name as a word are still refused too; these are rarer than a report write and fail closed.

## 3.19.8 (answers to forwarded owner messages show below them)

- **Fixed:** when the coordinator forwards one of your project chat messages into a work thread, the thread now answers with a new post under it. Before, the post hook did not count the forwarded copy as you writing, so it made the thread edit its older post, and the answer landed above your message where it was easy to miss.
- **How it is read:** only the server's own copy of your message counts (a citation of your message inside the coordinator's relay, in the local and cloud shapes). The coordinator's note, quoted or escaped text, other sessions' output and tool results never count.
- **Counted once:** a message that arrives more than once (queued, then delivered, or cited again later) counts once, so a thread that already answered it keeps editing its answer.
- **Coordinator unchanged for its own wakes:** in the coordinator, a citation counts only for a main chat message it had not seen, and only for its posts from before that message.
- **Projects skill 2026-10-30.1:** the post rule now says an owner message forwarded into a thread counts as the owner writing there.

## 3.19.7 (the continuation guard reads what a command runs)

- **Fewer false refusals:** the guard that refuses resuming or forking a Claude or Codex session now reads where a shell runs a program, instead of looking for host letters anywhere in the text. Read-only commands that name a `.codex`, `.claude`, `Claude-Data` or `Temp\claude` folder, or mention resume or fork, now run, with pipes, chains, loops, heredocs and here-strings: ssh and Docker comparisons, PowerShell reads at chat start and Python scripts piped into Codex's bundled Python among them.
- **Real resumes still refused:** a resume or fork as the command word, through a wrapper (`env`, `xargs`, `Start-Process`, `cmd /c`, `npx`, `find -exec`), in a shell script (`bash -c`, `pwsh -Command`, decoded `-EncodedCommand`, a heredoc or text piped in, or one argument string passed by `Start-Process`), through `eval` or `iex`, held in a variable (`$c = "claude --continue"; iex $c`, `M=resume; codex "$M"`), in a script written and run in the same command, with a split spelling (`c"o"dex`) or a computed name with host letters is refused as before. Option values and variables that some programs run (`git -c`, `--upload-pack`, `rg --pre`, `ssh -o`, `GIT_PAGER`) are checked too.
- **No slow reads:** a command with long chains of wrappers or nested shells is refused once it passes a fixed reading budget, instead of slowing the hook. cmd's reading keeps `;` inside one command, so a message like `'Fix x; codex resume refused'` is not refused there.
- **Clearer refusal:** the message says what it found (for example `claude -c`) and names the two forms Toolkit can verify, `claude --resume <full path to the session's .jsonl file>` and `codex exec resume --last`.
- **Informational:** a host name built inside an interpreter script or from character codes is out of this check's reach; the resumed session's own repository hold still applies.

## 3.19.6 (Codex setup table reads what Codex runs)

- **No Codex command before your answers:** the read-only Codex setup plan no longer starts Codex. It reads the Codex files instead: the Toolkit version in the installed plugin cache, whether the Toolkit plugin is turned on, the local marketplace folder, `project_doc_max_bytes`, each Toolkit hook's state and the setup journal. Codex's own checks run after you answer, and only when an answer needs them: the plugin commands for Install or refresh, and the helper feature check for a helper change.
- **New row "Keep Toolkit available in Codex?":** Install or refresh, Show instructions only, or Keep current, with a short Current such as `On, 3.19.3` or `On, 3.19.0 (3.19.3 available)`. Keep current is recommended only when Codex runs the update copy's version from the update copy with matching files; Keep current and Show instructions only make no plugin change and start no Codex command.
- **New report-only row "Toolkit hooks in Codex":** read from Codex's `[hooks.state]` in `~/.codex/config.toml`, it names any hook that is off or not reviewed (Session start updates, Prompt check, Shell and agent check, File edit check, Checkpoint after tool use, Checkpoint at stop) and says to turn them on in Codex's `/hooks`. It takes no answer, and setup never edits `hooks.state`. The plugin helper's verify output and the final setup summary report the same real hook state.
- **Instruction limit and helpers from config.toml:** "Raise Codex's instruction limit" shows what config.toml has (`Raised (65536)`, `Left alone (32 KiB default)`, `Yours (N)`, `Project docs off (0)`) and recommends Raise it when Toolkit's record and the file disagree. "Codex helper capacity" shows the form of Toolkit's block, for example `1 helper (V1 setting)`; Migrate legacy setting is offered for the V1 block and checked with Codex after your answers.
- **Claude Code start-up reminder:** when Codex has the Toolkit plugin on and runs an older Toolkit than this PC, or some Toolkit hooks are off or not reviewed, the Claude Code session-start install check prints one line, for example `Codex runs Toolkit 3.19.0; this PC has 3.19.3. In Codex say "refresh toolkit", then open /hooks and turn the Toolkit hooks on.` It reads files only and blocks nothing.
- **The same reminder in Claude app chats:** a Claude app chat started from the Toolkit copy in your claude.ai account shows that Codex line too, the same way as the Claude app update reminder: in the hook's message to you and as a line asking the chat to say it in its first reply. With both reminders due, the Claude app one comes first.

## 3.19.5 (a Claude app update reminder, and no Claude plugin update step)

- **Claude app reminder:** when a new Claude app chat starts from the Toolkit copy in your claude.ai account and that copy is older than this PC's Toolkit, the session-start hook shows you one reminder with both versions and the steps: Check for updates on claude.ai, then remove only the plugin on claude.ai in a web browser, then remove and add the marketplace again, then fully quit and reopen the Claude app. It goes out as the hook's message to you and as a line asking the chat to say it in its first reply. It reads two version files and writes nothing. Account copies from before this release stay quiet; the install check and the daily check-in still report them.
- **One set of steps:** the install check row, the daily check-in's plugin steps (skill version 2026-10-29.8, save the card) and the reminder now use the same four steps in that order.
- **Setup names both Claude copies:** instead of "Claude plugin updated this run", setup prints `Claude Code in a terminal: <version> (runs from this PC's Toolkit folder)` and `Claude app: claude.ai copy <version>, which only claude.ai updates`, pointing to the install check's steps when the app copy is behind.
- **No Claude plugin update step:** a probe on Claude Code 2.1.310 showed the terminal app runs Toolkit in place from this PC's Toolkit folder, picks up a new version without `claude plugin update`, and never runs the cache copy. Setup now judges such an install by the folder's version and no longer runs `claude plugin update` after each release; it still installs the plugin once.

## 3.19.4 (skill cards carry the exact file)

- **Skill card hook:** a new Claude Code hook on `propose_skills` checks every card for the Projects controller skill (`web-controller-projects`) against main's SKILL.md, downloaded fresh (raw file, then the GitHub contents API on a mismatch). The card must be kind `improvement` with name and target `web-controller-projects`, the frontmatter description and main's text exactly (only CR and the final newline may differ). Any other card is refused with both sizes and sha256 hashes, where they first differ and the likely cause (cut short, HTML-escaped or changed text). When main cannot be read, the card holds. Other skills' cards pass untouched.
- **One card route (skill version 2026-10-29.7, save the card):** the daily check-in no longer posts skill cards. When a card is due it writes `card due`, and the coordinator starts a fresh skill card thread that follows the new `reference/skill-card.md`: download main's SKILL.md, check its size, hash, Version and that it holds no HTML entities or CR, and pass it unchanged to `propose_skills` in that thread. The `skill cards: coordinator` memory line is gone. Guided setup compares the loaded Version with main's at step 0 and starts the card thread when one is due.
- **Daily check-in:** the **Skill:** line shows the account SKILL.md's size and sha256 next to main's, and a drifted copy that is a cut-short or HTML-escaped Toolkit revision is reported as `SKILL DRIFT: damaged card`, which the coordinator answers with a card thread instead of bringing that text into Toolkit.
- **Install check:** the `Skill card: offer` line names the file's size and sha256, and the setup agent checks them, the Version line and the frontmatter name before it calls `propose_skills` in its own session.

## 3.19.3 (Git Bash folder paths in the push checks)

- **Folders read as the shell reads them:** a folder or file in `cd`, `git -C`, `--work-tree`, a message or body file, a Codex `workdir` or a path word now resolves the way the shell does in every check (the attribution, bypass, force-push and push checks, the merge hold and the governance gate): a leading `~` is the home folder everywhere, and on Windows a Git Bash drive path (`/c/Users/...`, `/cygdrive/c/...`, any drive letter) names that drive and `/tmp` the user's temp folder. Before, `/c/Users` was read as a folder `c` on the current drive and `~/repo` as a folder `~`, neither of which exists, so in Claude Code a push from such a folder went out unchecked with only a note. Git Bash is the shell behind Claude Code's Bash tool on Windows.
- **A folder Toolkit cannot find refuses the push:** a push or new pull request whose folder cannot be found is now refused in both hosts, instead of letting it through with a note that the check could not run. When the same command creates the folder first (`git clone`, `mkdir`, `git worktree add`), the refusal says to run that step as its own command, then the push. A folder written as a variable or a command (`$HOME`, `$(...)`, `$env:USERPROFILE`) cannot be read, and the refusal says so.

## 3.19.2 (links only where the owner acts, and no flattened questions)

- **Projects post hook (skill version 2026-10-29.6, upload it again):** links are required only where the owner acts. A PR, thread or file named in prose or a plain bullet no longer needs a link, in posts and in replies. Every numbered item under the **Waiting on you** header (each question and merge ask) still needs one, and a pull request link there without `/files` is refused with the fix.
- **Exact Waiting list:** only a line that is exactly `**Waiting on you (n):**` (or `**Waiting on you:**`) opens the list, so a bullet or prose line that names it does not. Bullets after the items that do not follow a question are prose and pass. Link text may hold one level of brackets, as in `[[09:41] Update card](#cmsg_X)`.
- **No flattened questions:** a line starting `**Question:` must be a numbered item in that list. A bare label line, a bulleted question, a numbered question outside the list or a question in an Update line is refused, and so is a choice left unindented after a question, a "(my pick)" choice with no numbered question above it, or an indented choice with no numbered item above it. A question line also makes a short post take the layout. Every refusal says how to fix the post and not to flatten it to get past the check.
- **Replies:** the bare-label count now counts only lines that start with `**Question:**`, so prose that talks about the label passes.
- **Projects skill:** "Link everything worth opening" is now "Link where the owner acts", and the question format says never to write a question outside the numbered list or flatten its choices.

## 3.19.1 (Codex shell calls get every commit and push check)

**Codex asks you to trust the Toolkit hooks again after this update**, because their matchers changed. Trust them in Codex's hooks review, or the checks do not run.

- **One shell-call reader:** the attribution, bypass, force-push and push checks, the merge hold and the governance gate now read a shell call through one module, `repo/scripts/toolkit-shell-call.cjs`. It reads Codex's `cmd` and argument lists as well as `command`, and judges the folder the command runs in (Codex's `workdir`, else the tool's `cwd`, else the session folder). Before, the attribution, force-push and push checks read only a string `command` and the session folder, so a Codex call shaped another way, or run in another folder, skipped them.
- **Codex shell names:** the Codex hook checks every shell tool name Codex may report (`Bash`, `exec_command`, `shell`, `local_shell`, `PowerShell`), and both Codex hook files register them for the helper hook and the after-tool programme refresh. Codex documents its shell calls as `Bash`, so this changes nothing when it does.
- **Unreadable shell calls:** a shell call whose command or folder has a shape no host sends is refused when its raw input could commit, push, or create, edit or merge a pull request. Other such calls run.
- **Unchecked pushes in Codex:** Codex shows no hook warning (`systemMessage`), so when the push check cannot run, the Codex hook now refuses the push or new pull request with the reason and the way through for that cause (push fewer new commits at a time, fetch the base branch, fix the named setting, or run `setup toolkit` when git is missing), instead of letting it out unchecked. Claude Code still lets it run with the note. A refusal for another reason carries the note too.
- **Git by full path:** the push check runs git by its absolute path (`TOOLKIT_GIT_PATH`, else PATH, else the usual install locations), so a hook started with no git on PATH still checks, and a git program inside the pushed repository never runs. When none is found, the note says so.
- **Hook time limits:** the Claude Code attribution hook and the Codex helper hook now have an explicit 60-second limit, above the push check's own 30 seconds, which every push and pull request in one shell command now shares.
- **Commit and push in one command:** the push check runs before the whole command, so a `git add; git commit; git push` line used to send a new commit unchecked. Now, after a `git commit` earlier in the same command and repository, it also checks what that commit could add (staged and unstaged tracked changes, and untracked files after a `git add`), and names those items "not committed yet". A `git merge`, `cherry-pick`, `revert`, `am` or `rebase` before a push in the same command is refused with "run the push as its own command".

## 3.19.0 (Windows scheduled tasks)

**Update every computer that reads this repository's binding.** The binding now carries `schedule_folder`, and an older Toolkit copy reads a binding with an unknown key as invalid, so it shows governance as ERROR and holds governed writes until it updates. Update with `setup toolkit`. Upload the Projects controller skill again too: it is now version 2026-10-29.5.

### Scheduled tasks

- **No-AI Windows tasks:** `toolkit-windows-tasks.cjs` is the only code that creates, changes or removes Windows scheduled tasks. It keeps them in one Task Scheduler folder per repository (the binding's new optional `schedule_folder`, `TOOLKIT` for this repository, else the repository name in capitals), named `<FOLDER> - <TASK>`. A task is Toolkit's only when it is in that folder, carries Toolkit's marker and is in this computer's task registry; anything else is listed and never changed.
- **Programme sweep:** `<FOLDER> - PROGRAMME SWEEP` runs hourly from 08:00 to 23:59 for an ENABLED repository: the programme refresh, the attention line, then the footer sweep over the bound repository and its evidence store for the signed-in account's own posts since the last sweep that ended well. It skips with a reason when `gh` is signed out or the merged binding was not read in 24 hours. On Windows it replaces the AI local programme sweep task; an existing one is removed only after you say so.
- **Shard timings:** `TOOLKIT - SHARD TIMINGS` runs on Mondays at 09:15 for the Toolkit repository and opens a pull request only when the measured CI test times drifted.
- **Job runner:** both run `toolkit-scheduled-job.cjs`, which starts only node and gh, never a model, and writes each run's result to `~/.ai-agent-toolkit/user-state/tasks/<id>/last-run.json`. Tasks run as you while you are logged on, with no stored password and no console window (`conhost.exe --headless`), ignore a second start and stop at 30 minutes.
- **Setup:** on Windows, setup lists each task with its folder, name, schedule, purpose and state. It never creates one: when a task needs creating or updating, it prints one PowerShell line for you to paste, which registers the tasks and runs the programme sweep once, starting it again if a closing console stopped it. `setup-toolkit.cjs --remove-toolkit-tasks` removes only Toolkit's own tasks, then the folder when it is empty.
- **List every task:** `toolkit-tasks.cjs [--json]` lists Windows tasks live, Claude Code desktop tasks by name and description, and Codex and cloud tasks from the registry (`~/.ai-agent-toolkit/user-state/tasks.json`), saying where each row was read. `--record` and `--forget` keep cloud tasks in the registry; `toolkit-windows-tasks.cjs adopt` records a task you made yourself, which Toolkit never changes.
- **Projects skill:** on a Windows device the programme sweep is the Windows task, and "list my tasks" merges the project's own list with the device's list.

## 3.18.4 (clearer setup choices and a skill update card)

- **Projects controller skill:** when the copy on claude.ai is older than Toolkit's, setup's install check now has the setup agent offer the new SKILL.md as a skill card the owner saves (`propose_skills`). Uploading the folder by hand is only the fallback when the session has no card tool or the card fails. When the account copy has its own reference files that differ from Toolkit's, a card is not enough, so the check asks for the folder upload instead.
- **Setup question table:** the `Now` column is now `Current`, and holds a short state such as `On`, `7 days`, `Root only; subagent limit 1`, or each recommended Claude Code setting by name with its state; `explain` keeps the full text. When the recommended choice would change nothing, every question shows a single recommended `Keep current` instead of two choices that do the same thing, and the Recommended cell shows only that, since the Current column already says what stays. Otherwise the cell names the change, without repeating a label as its effect. Automatic updates read `Keep current` when they are on and already check the update source 1.1 recommends; the Claude agents question when root-only and its depth setting are in place; the Claude plugin question when Toolkit is installed, turned on, runs from the update copy at this copy's version (read from that folder's manifest, since Claude Code runs Toolkit in place) and Claude Code's install record matches it (a lagging record is shown, for example `On, 3.18.3 (Claude Code's record says 3.17.3)`, and recommends a refresh), which setup now reads from Claude Code's plugin registry files and user settings before you answer (no Claude session is started). There, `Keep current` still re-checks and follows the 1.1 source. A flag or typed word naming a hidden choice still works and applies as the shown one.
- **Antigravity skills question:** copying reads `Copy and keep updated`, so it no longer looks like `Keep current`. The update source's keep choice is now labelled `Keep current` like the others.

## 3.18.3 (security alert cleanup and Dependabot action updates)

- **CI drift guard:** a Dependabot update to a pinned action in `validate.yml` now passes when only the commit SHA and `# vX.Y.Z` version comment change and the action name stays the same. A different action, a tag or short ref, a missing version comment or any other edit to the file is still refused. The guard's tests find the pins in the live file and rerun every drift case with each pinned action updated, so the whole test run passes on such an update too. The portable sharding playbook says the same.
- **Personal-data guard config:** Dependabot's public sign-off address is on the role address allow list, so its commit trailers no longer fail the check. Other addresses at the same domain still block.
- **Action pins:** `setup-python` 7.1.0, `upload-artifact` 7.0.2 and `download-artifact` 8.0.2, each pinned to its verified tag commit.
- **Dependencies:** the test-only `fast-uri` package is locked at 3.1.9, which fixes four advisories.
- **Tests:** two test assertions escape every value they put into a regular expression, so they check the exact text instead of matching any character where a dot was meant.

## 3.18.2 (the project chat's newest post is the one to edit)

- **Projects post hook (skill version 2026-10-29.4, upload it again):** a hook cannot read the project chat, so in the main project chat it now uses the session's own reads of it. After a project chat read that reaches the last page, the newest top-level message decides: when it is the coordinator's own post (not a card), even one an earlier session wrote, and no owner message the session saw (a reply in a thread included) came after it, a fresh post is refused and the refusal names that post to edit with an **[HH:MM] Update:** line, and the post is then checked like the session's own (edits keep its Update lines, and a later owner message closes it to edits), unless the read's copy is near the 8 KB limit and may have been cut short, in which case the post is left untracked and a fresh post passes; when it is the owner's message, the owner counts as having written, so the session posts fresh and earlier posts stay closed to edits. Work-thread sessions (started by a spawn relay, or whose posts land in a thread) skip these reads. Replies under a post, cards and thread launches are not checked by this rule.
- **Queued owner messages:** an owner message that arrives while a turn runs is recorded first as a queued entry and may never appear as a prompt of its own. The hook now counts it as soon as it is queued, so it never asks for an edit that would land above that message.
- **Still not seen:** a coordinator session that has neither posted nor read the chat to its last page has nothing to go on, so its first fresh post passes as before. A live check would need the host to hand the chat's newest message to the hook, or a hook that can call the chat-reading tool.

## 3.18.1 (shorter review rounds)

- **Gate rules:** a G0 plan now splits the work into small slices, one reviewable PR each, with acceptance tests (action, expected result, test file). Before review, the builder checks its own diff against the G2 review section in the same session and notes the result in the PR; this replaces no review. Reviewers rate findings High, Medium or Low: High and Medium block exactly as before, and Low never blocks and goes into one follow-up record per PR. A recheck after a failed review reads the fix commits, the findings they close and the rules they depend on, and widens to the whole diff only where a fix reaches beyond them. The gate rules size cap rose from 10,500 to 11,000 bytes to hold this.
- **Controller:** findings map to ship blocker (High or Medium) and follow-up (Low). A small fix found mid-lane joins the lane's next slice not yet in review instead of its own PR, unless it repairs the default branch or a safety-floor gap or unblocks other work; the slice takes its highest risk tier. Four sentences that repeated other rules were removed.
- **Projects skill (version 2026-10-29.3, upload it again):** G1 briefs ask for the builder's self-check result, recheck briefs name the fix commits and the findings they close, small fixes go into the next slice's brief unless the controller's batching rule lets them go alone, and Low findings are relayed as one follow-up line.
- **Delivery contract:** Low findings are either a follow-up or a Later or optional outcome, and publication is tracked as its own state.

## 3.18.0 (programme attention)

**Update every computer that runs programme commands.** An older Toolkit copy refuses a parent document that carries attention findings ("unknown field(s): attention"), so it stops with an error instead of writing. Update with `setup toolkit`. Upload the Projects controller skill again too: it is now version 2026-10-29.2.

### Governance

- **Attention that lasts:** findings the controller must answer are now kept on the programme's parent document instead of only in one run's report. Each has a fixed code and next action, and is `new`, `acknowledged`, `resolved` or `disposed`. A complete run adds new ones and resolves only its own source's findings that are gone; an unchanged run writes nothing; only the parent's holder acknowledges or disposes (`programme.cjs ack` and `dispose`, with the reason kept private). At most 200 are kept, and new and acknowledged ones are never dropped.
- **Open-issue inventory:** `programme.cjs inventory`, and every `refresh`, put each open issue in one class: a registered parent, a child at any depth, outside the programme (the `programme:outside` label, or an `OUTSIDE-PROGRAMME` comment by an owner, member or collaborator) or needing placement, which becomes a finding. A closed parent with open children is a finding too. A run that misses its deadline or a page records that it was incomplete and resolves nothing. It never links, labels, comments or closes anything.
- **No move across programmes:** a catalogued task that sits under another registered parent is no longer reparented; the pass reports it for the controller to decide.
- **One-time findings stay open:** a captured return, a checkpoint error or an unusable journal is reported only on the pass that first reads the journal, so it no longer closes on the next pass. A captured return stays open while the live assignment's return waits for a verdict, even once acknowledged; a return left by an interrupted or superseded assignment does not keep it open. A checkpoint error or unusable journal stays new while the task has a live gate, until it is acknowledged. A late checkpoint from an ended assignment stays new until it is acknowledged or disposed of. A fresh report of any of them reopens it.
- **Second programme parents wait:** do not register a second parent in a binding yet. A task under a sub-issue of another programme could still be moved across programmes until a planning gate rules on it.
- **Where attention shows:** `programme.cjs attention [--refresh]` lists it, or says `unknown` when GitHub cannot be read (never clear). With `--refresh` it also prints any hold of the refresh pass and exits 1, as `refresh` does. The parent page's CURRENT summary ends with the same line and the open findings. Gate and finality commands print the stored line first, with no extra GitHub request. In Claude Code and Codex the session-start line adds it from this computer's cache. It shows `Attention: clear` once after each change, and starts a background refresh when the cache is missing or an hour old, at most once per 15 minutes per repository, saying so only when one started. It also names a session whose last turn-end record failed. The Projects skill reads it before gates, finality and settling, and the hourly nudge reports it.
- **Hooks and queue in `status`:** `toolkit governance status` shows which hosts run Toolkit's hooks here (`Hooks:` lines, counting the Claude desktop app's claude.ai account copy, with the by-hand path where none run) and how many turn-end records wait offline (`Queue:`).

### Offline queue

- Session start deletes the queues of a repository whose governance is confirmed off. A dropped, skipped or unreadable queued turn is noted once, however often the write keeps failing, and an unreadable entry no longer stops the rest. A replay that ends where it started writes nothing. A signed-out `gh` is an error, never queued. `status` names `GIT_SSH_COMMAND` with `GIT_SSH`, says what a permanent Plink setting means for queued turns, and gives a plain reason for any refresh held by an error code.

## 3.17.3 (fewer false continuation refusals)

- **Quoted text:** the continuation guard reads quotes the way bash and PowerShell do. A `|` or `&` inside a quoted search pattern (`rg 'a|b' path`, `--grep="a|b"`) is no longer a pipe, and a quoted path is no longer a command word, so host folder names next to it stay names. A quoted script after `-c`, `-lc`, `-e`, `-p`, `--eval`, `--print`, `-Command` or `/c` is still read as a script when a shell, an interpreter or a script runner (`su`, `script`, `flock`, `wsl`, `awk`, `sed`) comes earlier in the same command; after other programs (`git -C`, `tar -C`, `mkdir -p`) it is an ordinary argument. An explicit cmd shell, which does not quote with single quotes, and unbalanced quotes keep the earlier reading.
- **Data filters:** a pipe into `tr` or `uniq`, or into the PowerShell cmdlets `Sort-Object`, `Measure-Object`, `Format-Table`, `Format-List`, `Get-Unique` and `Out-Null`, keeps folder names as names. The cmdlets do not count under an explicit cmd shell.
- **Undotted host folders:** a `claude` or `codex` folder or a name joined to one by `-` or `_` (`Temp/claude/`, `claude/project-thread-x`, `scripts/toolkit-codex-hook.cjs`, `Claude-Data/`) is a name when it sits in a standalone path argument. A path whose last part is a host program (`.../claude`, `codex.exe`, `claude-code`), a path glued to another fragment by a quote or `+`, and command positions stay evidence.
- **Claude Code's Bash tool:** commands from the Bash tool are proved as data under bash only, because that tool always runs bash. The host comes from the hook entry point, never from the hook input. Codex, the Monitor tool and other omitted shells still need the proof under both bash and PowerShell.
- **More data commands:** `git apply`, `git switch`, `git checkout`, `git merge-base` and `git ls-tree` with fixed options, where patch paths, branch names, start points and revisions are operands only. A `sort` operand may not start with `-`.
- **Deep nesting:** the data proof stops at 64 nested `$(...)` levels and refuses, instead of running out of stack.
- **Still refused:** a host program in command position, in a substitution, behind a wrapper or built from fragments; pipes into shells, interpreters, `xargs` or unknown commands; inline scripts such as `node -e`; PowerShell script blocks and `"$(...)"` strings that build a path; and `VAR=value` prefixes. Resuming a session with `codex resume` or `claude --resume` is refused as before.
- **Correction to 3.16.6:** the fixed set of data commands also covers plain assignments and single-quoted here-string stages, which count as commands in that proof.

## 3.17.2 (spacer lines only in the update log)

- **Projects skill:** only the **[HH:MM] Update:** lines in a running post keep the `&nbsp;` spacer line after each one. A question's last choice no longer takes a spacer line; the next numbered item follows it directly. The post hook already passed over spacer lines, so it neither requires nor refuses one anywhere, and its tests now cover questions with and without a leftover spacer.

## 3.17.0 (gate route for Projects thread launches)

- **Gate route hook:** a new Claude Code hook on the Claude Projects thread launch tool holds gate threads to their pinned route. A brief that runs a gate carries a `Gate:` line (G0, G1, G2, G2 recheck, delta review, design challenge, or none). A gate launch must pass the effort and model of its stack registry route and the device the project's `GATE ROUTE:` memory line asks for (local Remote Control in a named folder, cloud, or any). Otherwise the launch is refused, and the refusal lists every wrong field with the exact values to pass. A brief that mentions a gate (a gate label, gate, recheck, reviewer or independent review) with no `Gate:` line is refused until it says which gate it is; an independent review declares `Gate: G2`. Other threads, other tools and a hook that cannot start pass.
- **Projects skill:** the Threads section says gate briefs carry the `Gate:` line and their route, Binding defines the `GATE ROUTE:` line, and setup writes it at the Bind step from the pinned profile and the owner's answer on where gate work runs. The setup inventory has a row for it.

## 3.16.7 (credentials and plain-text findings before a push)

### Check before a push

- **Credentials and plain-text findings are refused before they leave the computer:** the shell hook in Claude Code and Codex now reads what a `git push` or `gh pr create` would send and refuses it in the same turn when a line added by any commit being sent carries a credential (the shared formats in `skills/secure-ci-cd/scripts/secret-patterns.cjs`), or, in a repository that runs the plain-text check, the sent version of a changed file has a plain-text finding. It lists up to 10 items by file, line and rule (and commit, for a credential), never the matched text of a credential, link or reference (a banned term shows its short code). It reads the pushed remote and branch, `gh pr create --head` and `--base`, and the same command forms as the force-push check (`git -C`, a `cd` earlier in the line, PowerShell, nested shells). A check that cannot run or takes over 30 seconds lets the command run, and Claude Code shows the user a note. With `--all` or `--tags` only credentials are checked. It moves feedback earlier and does not replace CI or GitHub push protection.
- **Hand pushes:** where the personal-data guard's hooks and the plain-text check are both installed, the guard's pre-push hook also runs the plain-text check on the files the current branch changes, when the push sends the current commit (a branch or tag at it; a delete sends nothing). It is skipped with a note when the push sends another branch, when there is nothing to compare with or while the working folder has uncommitted changes, and a check that cannot run lets the push go on with a note. Its messages, like CI's, name the file, line and rule without the matched text of a link or reference. The guard installer's `--check` now reports a hook from an older template as outdated.

## 3.16.6 (host words used as data)

- **Host words as data:** the continuation guard no longer refuses commands whose host words (Claude, Codex) and selector words (resume, fork, --continue) appear only as data: issue and PR text, commit messages, search patterns, paths, branch names and Toolkit setup options. This step runs only where the guard would refuse, and only turns that refusal into an allow. Every raw owner, state, workdir and path guard still runs first.
- **What counts as data:** every command in the input, including commands inside `$(...)`, must be one of a fixed set: `gh issue` and `gh pr` (`comment`, `create`, `edit`, `view`, `list`) and `gh api` with fixed options; git `status`, `log`, `show`, `diff`, `rev-parse`, `branch`, `ls-remote`, `fetch`, `add`, `commit`, `push` and `worktree list|prune|remove|add`, optionally after `-C <folder>`; `grep`; `rg` without the options that run programs; the Toolkit setup, governance, risk-tier and install-health scripts, where only the `--host` value is data; PowerShell file and output cmdlets; POSIX file commands; `cat` or `tee` fed by a heredoc with a quoted delimiter; single-quoted here-strings; and plain variable values. Only the operands each one proves are data; the rest of the command must hold no host or selector word.
- **Shells:** an explicit bash, sh, PowerShell or pwsh shell is read as that shell, and Claude Code's PowerShell tool as PowerShell. Any other omitted shell must read the command as data under both bash and PowerShell, and its first line must also be safe under cmd. cmd and unknown shells keep the earlier refusal.
- **Still refused:** a host in command position, in a substitution or behind a wrapper; `eval`, `iex`, `&`, `Start-Process`, `xargs`, `find -exec` and `bash -c`; `git -c`, `--upload-pack` and `<transport>::` remotes; writes to anything other than a plain `.md`, `.txt`, `.log` or `.csv` file outside dot folders; PowerShell scope names such as `$function:` and `$env:` assignments; upper-case POSIX assignments; inline scripts such as `node -e`; and data that Windows PowerShell or cmd would split into extra arguments for git, rg or node.
- **Folder names:** `Start-Process`, `saps`, `start` and `call` count as command wrappers, git reads a pipe as data only when no option follows it, and the parameter-expansion check runs in linear time.
- **Correction to 3.16.4:** a folder name after a pipe stays a name for any listed pipe target, and some of those targets can still run code: `ForEach-Object { ... }` with any body, and `git`, `rg` or `sort` with options that run programs. Staged-file runs (`sh f`), `pwsh -File` with a dotted host folder and unquoted `bash -c ~/...` are not covered either.

## 3.16.5 (long runs and test time budgets)

### Guidance

- **Long runs:** a new global rule says to check long runs early against their usual time, stop one that is far over, and stop the process trees you started when a run ends or is interrupted. The fast-tests playbook gains a Long Runs section: note the usual time, check at about a quarter of it, rerun the narrowest form, and keep capture wrappers at a constant cost per write.
- **Windows leftovers:** `windows-local-dev-services` explains that stopping a parent process on Windows leaves its children running, stops whole trees with `taskkill /T`, and lists your own leftover `node` processes by path. Both command-hygiene playbooks use the tree form.

### Toolkit CI

- **Test time budgets:** the shard manifest sets 120 seconds per test file on Linux and Windows (180 seconds, with a recorded reason, for three files waiting to be split), and the `validate` job fails a file over its budget (`check-test-durations.cjs --ci`). A local `npm run validate:all` leaves that one check out and says so.
- **Timing refresh with no AI:** `refresh-shard-timings.cjs` reads the test summaries of the latest green Validate run on `main`, reports untimed files and unbalanced shards, and with `--write` or `--open-pr` records the times and moves files between the named shards.
- **Continuation tests split:** the continuation test is now five files, by area and by hook, and its hook cases start a few hook processes at a time, still one process per case, with the no-change snapshot compared around each batch.
- **Status document:** `VALIDATION-STRATEGY.md` lists the dependency auto-merge and source-watch workflows.

## 3.16.4 (continuation folder names)

- Dotted host folders used as arguments and the exact upper-case folder variables CODEX_HOME, CLAUDE_CONFIG_DIR, CLAUDE_PROJECT_DIR and CLAUDE_PLUGIN_ROOT count as names rather than continuation evidence.
- Names in command position, derived-text execution and pipes into unknown commands retain the earlier checks. Only fixed data-reading pipe targets qualify for the folder-name rule.
- Other variables, escaped or single-quoted variable names, unbalanced quotes, non-ASCII input, control characters and oversized commands retain the earlier evidence checks. Complete literal reader proofs remain independent.
- Every raw owner, state, workdir and path guard still runs first.

## 3.16.3 (offline queue for governed records)

### Governance

- **Governed records wait offline:** while governance is on but GitHub cannot be reached, or the merged binding has not been read in the last 24 hours, the turn-end checkpoint keeps each turn in an offline queue in Toolkit's own state next to the session (never in the repository; at most 200 turns, 7 days). The next turn end of that session that can write replays them in order, once, and deletes the queue after the write is confirmed. If governance is confirmed off, the queue is deleted without being written. A session that never resumes leaves its queued turns unwritten, and turns older than 7 days are dropped with a note.
- **Plink and TortoiseGit setups work:** `GIT_SSH` and `GIT_SSH_COMMAND` hold the read of the merged binding only for an ssh origin, where they matter; for https they are ignored. Your own environment, like your global and system git config, is trusted.
- **`status` says why:** when a refresh keeps the last read (offline, a redirected origin or override, a moved branch), `toolkit-governance.cjs status` says so in plain words.

## 3.16.2 (thread replies, parent folders and replies in your own words)

### Governance

- **Real thread replies are read again:** the app's own notes at the end of a Projects thread message, and files or images attached to a message, no longer make Toolkit ignore the user's reply. A message that carries a file or image is not an answer.
- **Asked from a parent folder:** a session working in a folder that holds several repositories (or in a decided repository) now asks Toolkit's question when a command or edit reaches github.com repositories that are waiting, naming them all, and one reply answers for every repository named. Before, the question was never asked there and no reply could answer it.
- **Replies in your own words:** a reply such as "no for both" goes to the agent with a one-use reply ticket; the agent reads what it means and records it with `toolkit-governance-answer.cjs`, and Toolkit only checks that it is the user's own reply after its question, in the same run. When the agent is unsure, or a bare yes, no or later arrives from a parent folder, it asks once more naming exactly what Toolkit would record, and the user's reply can then record only that answer.

## 3.16.0 (governance as a repository setting)

### Governance

- **The repository decides, on every computer:** `.github/toolkit-programme.json` as merged on the default branch is now the repository's governance setting. A repository with a merged binding is never asked about governance again, on any computer or fresh profile. A working tree, another branch, a fork's copy or this computer's own file never turns governance on, and never turns a merged "enabled" off.
- **Binding version 2:** `governance` is `enabled` or `disabled`, and `parents` lists the programme parent issues (children come from native sub-issues). A merged `disabled` stays off until an owner-merged pull request changes it. Version 1 bindings still read as enabled with one parent, and the next setup pull request moves them to version 2. This repository's own binding is now version 2.
- **No network per tool call:** `toolkit-governance.cjs status` and session start read the default branch's binding (a bounded fetch) into a cache next to your governance decisions; every hook reads only that cache. The read happens only when the URL git really uses for `origin` is the same repository, so a redirect in git's config changes nothing. Programme records take their store, parent and checks from the merged binding only. Offline, the last read keeps routine work going; governed records, gate admission and finality need a read from the last 24 hours.
- **An unusable merged binding is an error, not off:** a malformed binding or unknown schema on the default branch shows ERROR. Ordinary work continues; governed records, gate admission and finality hold until a pull request fixes it.
- **Repositories never set up still ask:** with no merged binding and no answer of yours, a github.com repository still pauses until you answer (yes, no or later), from any chat. Your earlier answers on this computer are kept as they are: a yes means setup is offered, a no means you are not asked again there, and where a binding is merged an old no becomes only a preference not to suggest governance.
- **Discovery before questions:** the new read-only `toolkit-governance.cjs discover` (also shown by `enable`) looks before asking: it reuses a merged binding, lists parent-issue candidates (programme parents and issues with native sub-issues) and evidence-store candidates (verified private, owned by you, with an `archives/` or `state/` folder; a name alone selects nothing), and puts one adoption proposal: what Toolkit would reuse, add, repair, keep and defer, as one setup pull request after one yes.

## 3.15.28 (footer hook follow-ups)

- **Footer hook shell routing:** each `gh api` call in a command is read for its own method, so a long command stays fast. In the cloud, only shell writes that post a body (`gh issue|pr create`, `comment`, `edit`, `review`, `close --comment`, and `gh api` calls other than DELETE or GET) get the read-back note; `gh issue close`, `gh pr ready` and similar writes no longer do. Every `gh` write's response is still read for the footer.
- **Code fences:** a fence closes only on the same character (backtick or tilde), at least as long as the opening and with nothing after it, so a footer after a long fence that quotes a shorter one is still found and one inside an open fence is left alone.

## 3.15.27 (numbered questions and fresh posts in Projects)

- **Claude Projects skill (2026-10-28.3):** several owner questions now go in a numbered list under **Waiting on you**, each written `1. **Question: ...?**` with its link, its choices as four-space-indented bullets marking "(my pick)", and an `&nbsp;` spacer line after the last choice. Each **[HH:MM] Update:** line is followed by the same spacer. Overlapping post-format rules are merged into one set, and work threads follow the same post rules.
- **Projects post hook:** choice bullets under a numbered question need no link of their own, and spacers or other non-list lines no longer end the **Waiting on you** check, so a later item with no link is still caught. Once the owner has written after a post, every edit of that post is refused and a fresh post is asked for, so an answer can no longer land above the owner's message; an owner reply under the running post itself still leaves it open. Lines now also split on a lone carriage return.

## 3.15.26 (cloud footer on GitHub posts)

### GitHub posts

- **Footer flagged after posting:** in cloud sessions the GitHub route appends a "Generated by Claude Code" footer to posts after they leave the session. In a governed, guarded or evidence-store checkout, a new Claude Code after-tool hook reads what GitHub sent back and tells the agent to remove the footer at once with the matching connector edit (issue and pull request comments, pull request and issue bodies). Review comments, review replies and review bodies, which the cloud cannot edit cleanly, are listed for the device sweep instead. The hook never stops a tool call and stays silent when it cannot read its input.
- **Device sweep:** `node repo/scripts/toolkit-github-footer-sweep.cjs --repo <owner/name> [--since <ISO time>] [--apply]` scans a repository's comments, review comments, reviews and issue and pull request bodies for the footer, with no AI step, so a scheduled task can run it. With `--apply` it edits the signed-in account's posts, skips any post changed since the scan, and reads each edit back. Exit codes: 0 none found, 3 found and left, 4 cleaned, 1 a failure, 2 bad arguments.

## 3.15.24 (answer from a Projects thread)

### Governance

- **Answer from a Claude Projects thread:** the user's yes, no, later or ok sent in a Projects thread now answers the governance question in the Remote Control session it reaches, and lifts the hold there. Before, the thread's wrapping meant the reply was never read as an answer, and the repository stayed held. Only the user's own message counts: a coordinator's relay, a scheduled task or anyone else's message does not.

## 3.15.23 (finished child issues close as completed)

- **Child issues close with their merge:** once a merge completes every criterion of a child issue and any owner UAT passed, the PR that completes it says `Closes #n` so the merge closes it as completed; when that could not apply (UAT after the merge, or work over several PRs), the controller closes it without asking. Closing a parent, a programme issue or as not planned still needs the owner. Staged, UAT-pending, blocked, partial or follow-up PRs keep using `Refs`.
- **Reconciler close list:** each ready-to-close entry is marked closable only with G1-or-later acceptance, UAT recorded as not required, passed or retained at the head, every review verdict at the head passed, a merge into the default branch and no open sub-issue. The reconciler itself still never closes.
- **Claude Projects skill (2026-10-28.2):** the skill and the managed project instructions no longer ask the owner before closing a completed child issue.

## 3.15.22 (no Codex-only settings in the Claude plugin)

- **Claude plugin manifest:** the Claude Code plugin no longer carries the Codex-only `interface` block, so syncing the plugin on claude.ai no longer warns that it strips an unknown key. The Codex plugin keeps its display name, prompts and icons.

## 3.15.21 (no model or effort asks in Projects setup)

- **Claude Projects skill (2026-10-28.1):** guided setup no longer asks the owner to choose a coordinator model or effort in the project's settings, and the setup inventory drops its models row. Thread effort is still set on every thread the coordinator starts, and scheduled tasks and gates keep their own model and effort rules.

## 3.15.20 (merge tripwire and stale-copy warning)

### Who may do what

- **Merges wait for the user (a tripwire, not a lock):** on Claude Code and Codex, the hooks hold an agent's merge until the user typed a line with "merge" next to the pull request number in their own session, such as "merge 618", "618 merge" or "ok to merge 618". A line with a quote, a question, or one of a fixed list of words for a no, a doubt, a condition, a delay, a report or another kind of merge ("merge main into 618") does not count. This covers `gh pr merge`, the GitHub API merge endpoint and the GitHub connector's merge tool. One approval allows one merge of that pull request in that repository within a day, and the merge must name the head commit it expects. Connector auto-merge, GraphQL merges, the merge queue, branch merges, ref writes and pushes to the default branch are refused when written directly. It reads command text, so it catches mistakes, not a determined agent: wrapped or nested sessions, scripts, files, other HTTP clients and direct commits through the API or the connector's file tools get past it. Agents act as the user on GitHub, so GitHub cannot tell their merges apart; the hard limit is the repository's own rules where it has them (a pull request for the default branch, no force-push, no deletion). Cloud sessions are not covered yet.
- **Stale plugin copies speak up:** when a session runs an account-synced Toolkit copy that is older than a Toolkit repository in its folder, the session-start message says so and that newer safety hooks do not run, instead of staying silent.

## 3.15.19 (proved binding separators and literal Git operands)

- Restored conservative collapsed continuation evidence for every unproved source byte, including implicit concatenation and joining pipelines. Only a bounded Python for-binding separator in a complete literal PowerShell here-string/stdin transport interrupts the projection; every source word, string, comment and executable neighbour remains inspected. Direct, quoted, template and ordered signals stay independent.
- Added complete fixed Git operand proofs for add, commit, push, fetch, rev-parse and status. Only proved literal data spans are excluded; executable neighbours, options, operators, exit guards and unsupported stages remain visible.
- Added anonymous boundary, schema, construction, raw-guard and source-hook tests with exact span and non-mutation checks. Native parsing, target authority and held-queue independence retain their boundaries; installed and actual-operation acceptance remain separate.

## 3.15.18 (multiline and pipeline reader operands)

- Extended fixed literal reader proofs across top-level newline and single-pipe stages while keeping every operator, unproved stage and nested block visible to continuation detection.
- Added separate literal option-value roles for the five bounded gh run list filters, including its enumerated JSON field tuple. Unknown options, expressions and alternate command forms remain unproved.
- Composed the same operand spans through one explicitly selected PowerShell literal script transport, preserving exact outer and inner source positions and the existing one-line wrapper behaviour.
- Added structural, acquisition-schema, hostile-input and source-hook regressions. Native parsing, target authority, generic guards and held-queue independence retain their existing boundaries; installed interception remains a separate acceptance step.

## 3.15.17 (literal reads and shell script operands)

- Fixed ordinary literal reader patterns and Windows file paths being mistaken for continuation commands. Only complete fixed reader schemas receive the data proof; subprocess options, unknown flags and executable syntax remain conservative.
- Proved reader operands also remain data inside bounded top-level semicolon lists, including Git metadata reads followed by a public Toolkit file read, both directly and inside one qualified PowerShell command wrapper. Every separator and unproved executable segment retains independent detection.
- Recognised shell command operands are inspected as executable source even when quoted. Proved non-native wrapper executable paths no longer contribute false host evidence; native target verification and every generic guard retain their existing rules.
- Added operand-role, wrapper, escape and source-hook regressions with synthetic non-mutation checks. Installed interception and ordinary-read replay remain separate acceptance steps.

## 3.15.16 (continuation target isolation)

### Governance continuations

- Both native tool hooks check verified continuation targets without consulting or repairing the account-wide held-message queue. Unrelated, rootless, malformed and unreadable held groups no longer block a proven decided target. Held targets, unreadable target state, owner answers, user-state edits, card/epoch controls and native helper transition restrictions retain their protections.
- The bounded reader admits exact native Claude transcript-path resumes and directory-filtered Codex `exec`/`e resume --last`. Unknown UUID/name/picker selectors, Claude implicit continue, interactive Codex worktree selection and unsupported shell syntax are refused independently of queue contents. Transcript acquisition returns only directories across a child-process boundary and detects incomplete records, excessive input, path links and file drift.
- Added the complete compact target-authority model, default-reader and hostile-input tests, plus both source-hook processes crossed with both CLI families in synthetic homes. Source-process results do not qualify installed hooks or desktop dispatch; no installation, real continuation or user-state migration is part of this repair.
- Plain literal output/grep data and verified native help/version forms retain ordinary-command behaviour. Balanced double quotes protect literal operators; single-quoted operators, shell evaluation/expansion and ambiguous quote forms are refused on both data and selector paths. Help-only exits were checked in disposable native CLI homes without starting sessions.
- Computed host or selector spellings remain unverified when unsupported syntax leaves recognisable continuation evidence, including addition, arrays, format and join inside data or help-looking commands. Whole-atom prefix recognition preserves evidence across irrelevant quoted arguments, casts, methods and edge whitespace, including mixed fixed-letter format holes. Detection does not evaluate expressions or expand arbitrary-script enforcement.

## 3.15.15 (agent cost control)

### Agent cost control

- **New skill `agent-cost-control`:** every scheduled task, routine, loop, automation, helper, spawned thread and workflow model call starts on the cheapest of three tiers (small, mid, top) that can do its job, with medium effort as the floor and no lowest-effort setting anywhere. A step up needs a written reason kept where the setting lives, a controller proposes the next step at once when output falls short, and a recorded raise survives rebuilds. The skill lists where Claude, Codex, OpenCode-style harnesses, n8n and CI keep their model and effort settings, and how long-running threads rotate with a short handoff file (never the controller's own thread). Coding gates keep their pinned routes.
- **Global rules:** the Delegation paragraph now says to run each non-gate automation, thread and helper cheapest first at medium effort or above, pointing to the skill for the detail. Gate sessions and the helpers a G0 or G1 lead launches keep their pinned routes. A few nearby sentences are reworded more tightly, and the skipping-delegation sentence drops its "no note is needed" clause, which contradicted the gate contract's exception record for substantial gate work done without delegation; this keeps the global block inside its size budget.
- **Claude Projects skill (2026-10-26.7):** non-gate threads no longer start on High; they start on the cheapest fitting step, and the brief names the step and any reason. One job per thread, with automatic rotation of long-lived workers. A chat reply thread under a coordinator post now closes after 6 quiet hours (`QUIET-6H`); work threads still close only once their output is saved and relayed, and home threads never. The scheduled-task reference drops "start one notch higher" for the ladder, and the `SCHEDULED TASKS:` memory line takes an optional `raised <tier>/<effort> <date>: <reason>` field that swaps keep.
- **Task prompts:** `toolkit-projects-tasks.cjs` takes a `model` tier (default small for the hourly nudge and custom tasks, mid for the daily check-in) and an optional `raise_reason`, required above the default tier or above medium effort; `low` effort is refused. RUN SETUP states the tier and effort, and each run flags a `TIER GAP` when it was served something else. The daily check-in reports `model` and `effort` gaps, and the hourly nudge lists `QUIET-6H` resolve candidates and threads due for rotation under **Rotate:**. Prompts rendered before this release still check and refresh: they take their kind's default tier, `low` effort rises to medium, and effort above medium is kept with a reason asking the coordinator to confirm or lower it. A model or effort gap on a fresh-session task is listed as advice only, and a gap the last swap left is reported once, so neither causes a daily swap. Rotation applies to non-gate work only; gate sessions keep the gate rules. Every swap and rebuild first makes the saved params match the task's entry (a recorded raise, or the template's tier at medium effort once a raise is removed), so the prompt sets the right effort itself. A raise reason, in params and in memory alike, is 3 to 200 printable ASCII characters on one line and cannot read as the owner's stop or schedule mark in any case or spacing.

## 3.15.14 (no paid GitHub features)

### GitHub governance

- **No paid GitHub features:** Toolkit never asks about, turns on or reports as drift a GitHub feature that needs billing. Governance setup no longer asks about GitHub Secret Protection or Code Security, `toolkit governance security` and `migrate` never write them, and the check no longer wants a paid-features answer in a private repository's binding. On a private or internal repository secret scanning, push protection and CodeQL show as not applicable (private repository); on a public repository they still turn on by default, as do Dependabot alerts and security updates everywhere. A binding's `paid_security` key is deprecated and ignored: older bindings that carry off or on stay valid and nothing changes, and any other value makes the binding invalid.

## 3.15.13 (post layout)

### Projects skill

- **Post layout enforced:** the Claude Projects post hook now also checks the approved post layout on top-level posts of about 25 words or more: a **Now:** line first, **[HH:MM] Update:** one-liners with no question or numbered options inside, every **Waiting on you** item linked to its card or thread, and one **ELI5:** line as the very last line. An edit of an earlier post must keep every Update line word for word and add at least one new one. Every post and reply is refused if it has an em-dash or an arrow outside code, or more than one **Question:**. Replies under a post keep only the wording and link checks.
- **Merge summary before merge:** in a Projects session, a PR merge (`gh pr merge`, a `gh api` merge call or a merge tool) is refused until a line in one of that session's own posts or edits says "external effects" and names the PR. It reads only the command text: it reads the command word by word with bash or PowerShell quoting rules (quotes, escapes, heredocs, here-strings and option values never hide or replace the PR number, and a redirection's stream number or target is never read as it; a command it cannot finish reading counts as a merge with no number) and checks every merge in one command; curl, GraphQL, wrapper shells, prefixes, aliases, scripts, direct pushes and a command inside a double-quoted `$(...)` or backticks are not seen, and an unreadable transcript lets the merge pass. Sessions outside Projects never see it.
- The skill describes the layout in a new **Post layout** rule. The Claude Projects controller skill is 2026-10-26.6 (save the new skill card).

## 3.15.12 (governance tap card)

### Governance question

- **Tap to answer in Claude Code:** in a github.com repository with no governance decision, Claude Code shows a Yes, No, Later card with the question as three short lines of text above it, so the question is seen in the mobile app and Remote Control too, where a hook's hold message is not shown. The held message is kept and handed back after the answer, as before; on the turn that shows the card nothing else runs, read-only tools included. Only the user answers: a card with an answer already filled in is refused, and a tap counts only on the card Toolkit let through, once, in the session that was asked. Typing yes, no or later still works.
- **Shorter notices:** the held-message notice is three lines in both hosts (Codex shows it as text), and the follow-up and not-on-github.com notices are one or two lines. What each answer does is in the bridge guide.

## 3.15.11 (input readers)

### Input readers

- **Gate rules name the reader design:** a safety decision read from YAML, shell or free text now uses a default-deny reader over a subset its G0 states, and G1 tests it with the shared hostile-input set. To make room, four gate-rules sentences that are said elsewhere were removed: the G0 and G2 skip rules (in the G0 Discovery bullet and the global rules), "tests and CI run on every edit" (the global rules) and "two failed fixes of the same thing: stop and rethink" (the global rules now carry the stop after two failed fixes).
- **Shared hostile-input set:** `repo/tests/support/hostile-inputs.cjs` holds the input shapes past reviews found readers getting wrong (line breaks, continued lines, quoting and escapes, YAML structure, indents and spaces, invisible and look-alike characters, free-text lists and labels, large inputs), each built from code points so the source holds no raw invisible characters. It adds `variants` (every line-break and byte-order-mark form of an input), `timing` (a growth-ratio check for quadratic work) and `expectDefaultDeny` (every case refused unless a test names it as an allowed exception). It holds data and assertions only and never decides whether an input is safe.
- **First adopter:** the default-branch protection check's tests run the YAML, line-break, indent and invisible families and the large-input check. Every case comes back unverified except four the reader decodes exactly as YAML does: a CRLF line end, a quoted `on` key with no escapes, a consistent odd indent and one leading byte order mark.
- **Protection check fix:** the workflow reader no longer accepts a doubled single quote (`'it''s'`) in a value, a list item or a flow list. It read `'x''y'` as `x''y` while GitHub reads `x'y`, so two jobs named `"x'y"` and `'x''y'` (one skipped on pull requests) passed the one-producer check. A workflow that doubles a quote is now outside the subset, so unverified. For the same reason the reader refuses a plain value holding " #" (in YAML a comment always starts there, but a quote earlier in the value made the reader keep it, so `name: x' #'` read as `x' #'` while GitHub reads `x'`), and a job name that YAML reads as a number or a boolean (`1.10` is the number 1.1, `True` is true), which it reports as an unreadable name.
- **One-producer check counts every job that could report the name:** a matrix job (any `strategy`, including an expression; GitHub adds " (values)", also before a reusable call's " / <called job>", and a skipped one reports its bare name) or a reusable workflow call (GitHub adds " / <called job>") whose name could be a required check now leaves that check unverified instead of being left out. An expression name is read as GitHub reads it, so a `}}` inside a quoted string no longer ends it, and one that never closes could produce any name. A job name that matches a required check only in letter case, or a quoted name with spaces at either end, also leaves it unverified, since the check does not rely on how GitHub compares or trims names. Checks that GitHub-managed workflows report without a file, such as CodeQL default setup, and checks a step posts with a token that can write them are not counted; the check names this as a limit. The shared hostile-input set gains a `check-names` family of such names, each with the name GitHub reports.

## 3.15.10 (flexible setup answers)

- **You answer setup in your own words:** after the setup question bank, reply `all recommended`, `allrecommended`, `use all the recommended ones` or `change 3.1 to D, rest recommended`. The agent turns a clear reply into the exact answer, adds the bank reference itself and shows one line saying what it sent; it never asks you to type the reference. It asks one short question when the reply is unclear, never treats a bare `yes` or `ok` as an answer, and uses only your reply to the newest bank.
- **Setup accepts sloppy spelling:** `all recommended` in any case, with spaces, hyphens, underscores or nothing between the words and one optional full stop; the bank reference in any case, with or without hyphens, with O read as 0 and I or L as 1, followed by a colon or spaces; and changes separated by commas, semicolons or spaces. A missing, wrong or old reference, duplicates, unknown questions or choices, and mixed answers still stop before any change. A live terminal accepts the same spellings.
- The reply guide under the bank now reads "Reply with either: `all recommended` or only your changes", and still prints the bank reference above it.

## 3.15.9 (setup launch on Windows)

### Setup launch on Windows

- **One setup line for PowerShell and cmd.exe:** agents now run the managed checkout's setup script by its resolved full path, written with forward slashes inside double quotes and with no `$env:` or `%...%` variables: `node "<home folder>/.ai-agent-toolkit/source/ai-agent-toolkit/repo/scripts/setup-toolkit.cjs" --execute --profile auto-main`. The old PowerShell-only line failed when Codex ran it through `cmd.exe`, because `cmd.exe` does not expand `$env:`, so "refresh toolkit" never started setup. The shell keeps the chat's own folder, so setup still fast-forwards your own Toolkit clone and measures that project's instructions.
- **Same form for toolkit env, the setup help and `--codex-cli`:** the `toolkit-env` skill, `setup-toolkit.cjs --help` and the `--codex-cli` hint all use a resolved full path in quotes.
- **PowerShell blocks for people:** commands people type themselves in the README, the bridge guide, How to use and the toolkit env guide keep their PowerShell form and are labelled as PowerShell for a person to type.
- **Windows launch test:** a new test launches setup from a different folder whose path has a space, with a home folder that has a space, through both `cmd.exe` and PowerShell, and shows the old line failing through `cmd.exe`.

## 3.15.8 (pull request text checks)

### Pull request text is checked before review

- **New personal-data guard rules for pull request text:** the guard's `pr` mode and the pull request part of its `ci` mode now also block real home-folder paths (`PDG-HOME-PATH`: Windows, Linux and macOS, where the account name is not a placeholder such as `example`, `<you>` or `%USERNAME%`) and AI attribution: claude.ai session, chat and project-thread links (`PDG-AI-SESSION-LINK`), "Generated with" or "Generated by" Claude Code footers (`PDG-AI-FOOTER`), and the Projects attribution marker and its "Requested by ... project thread" line (`PDG-AI-MARKER`). Findings name the place and rule only, never the value. File content, paths, branch names and commit messages keep the existing rules.
- **Opt-out for attribution only:** a repository that wants AI attribution in pull requests sets `scope.pull_request_attribution` to `false` in its guard config. The key is optional and on when absent, so existing configs stay valid. The home-path rule always runs with `pull_request_text`, and in CI a change cannot switch attribution off for itself.
- **Edits are re-checked:** the `Validate` workflow also runs when a pull request's title or body is edited, so a footer a tool adds after the last push fails the required check, and removing it clears the check without a new commit. The personal-data CI template also runs on edits, and both workflows cancel an older run for the same pull request.
- **Repositories that already have the guard workflow:** the installer keeps an existing `.github/workflows/personal-data-guard.yml`, so add `types: [opened, edited, reopened, synchronize]` under its `pull_request:` trigger by hand to get the re-check on edits.
- **Open pull requests:** after this change, an open pull request whose body still has an AI attribution footer or session link fails the personal-data check on its next push or edit. Remove those lines from the body.
- **Projects instructions:** the attribution line now says to strip the platform's requester header and project-thread links too, and to remove anything the platform adds, because the guard fails a PR that keeps them.
- **Protection check reads activity types:** the governance protection check now treats a pull request `types:` list that keeps `opened`, `synchronize` and `reopened` as running on every push, so adding `edited` keeps a required check verified. Any other list, or one it cannot read, stays unverified.

## 3.15.7 (task moves and catch-ups)

### Projects skill

- **Moving a task or catching up a run:** moving or recreating a scheduled task to a time already passed today skips today's run unless it already ran today (a swap's test run counts). The coordinator says which run is skipped and catches it up the same turn by messaging the task's home thread to run its prompt, and confirms the report arrived. A bound task's prompt never runs in another thread or the coordinator, and a bound task is never fired with fire_trigger from another thread, since that run starts with no project tools, files or memory. A cron change keeps the binding. Tasks marked stopped by owner are never moved or caught up.
- **Stray runs stop cleanly:** every rendered task's run setup now starts with a check. A run with no project tools (deferred tools count) or no access to the project files makes no other tool call, skips delivery and ends with the single line "skipped: started outside its home thread".
- **Nudge timing:** the daily check-in reads the time the nudge should last have fired from the nudge's own cron, so hours outside its waking window never count; a nudge that fires less often than hourly allows its interval plus 5 minutes, and a nudge with no run yet, as after a swap, counts as armed while its next run is within one interval.
- The Claude Projects controller skill is 2026-10-26.5 (save the new skill card). Live check-in and nudge tasks pick up the new run setup through the daily check-in's task swap.

## 3.15.6 (standing permission asks)

- **Standing permission asks:** when a step stops on the owner, an agent checks the standing-permission ledger and, if nothing covers it, asks once in plain English: just this once, from now on for this exact scope, or no. The ledger is `standing-permissions/ledger.json` in the owner's evidence store, so every project and computer reads the same list. An entry covers a step only when it is an active standing grant, in date, an exact match, traceable to the owner's own answer with the same decision and scope, given on the date it was last reviewed and backing no other entry, and not a hard stop; only the owner's answer creates one, a "just this once" answer never covers a later step, and a standing grant counts as the fresh approval for that one step but never as current-turn approval. Hard stops (keys and credentials, force-pushes, deleting the only copy of evidence, pushes to the default branch, merges without the owner's OK, live and security changes, turning off checks, editing their own permission settings or adding allow rules to saved settings, host hard-denies, acting as the owner, and the rest of the safety floor) are one list in the safety-gates playbooks and are never offered or honoured. Each entry has a 90-day review (its `review_by` must be 90 days after its last review), unique ids, revoke by id with a revoke date, and an all-projects scope the owner can pick but is never the default or the recommendation. A grant is owner authority only: where the host still blocks, the card names the one native change the owner makes and the entry records it in `native_rule` (in Claude Code an allow rule or `autoMode.allow` entry in user settings, or narrowing the owner's own ask rule, which an allow rule never clears; in Codex the allow choice at an approval prompt), and agents never write their own permission settings by any route. Each entry keeps a copy of the card and the owner's answer beside the ledger as a record only: the original answer wins, a mismatch beyond the label swaps means the entry covers nothing, a session that can read only the copy (such as one on the owner's computer) asks the owner one restating line first, and each answer backs one entry; a revoked entry met later still names the host change to undo. The rule is in the global rules, the procedure in both safety-gates playbooks, and the Projects skill (2026-10-26.4; the owner saves it from the skill update card) uses a decision card; the project instructions block is unchanged, since it has no room and threads already read the global rules. To make room, one docs-cleanup sentence moved from the global rules into the docs-governance playbooks.

## 3.15.5

### Plain-text check

- **One portable check for plain user-facing text:** `skills/secure-ci-cd/scripts/plain-text-check.cjs` fails when a user-facing doc carries a link to one GitHub issue, pull request, discussion, commit or comparison, a hash-number reference or a "PR" or "issue" number label, or one of the repository's own shorthand codes listed as banned terms in `.github/plain-text.json`. Each banned term carries its reason and the plain wording to use, and a banned term can also catch a lowercase letter after its digits. Reviewed exemptions show in the diff: text kept per file with a reason (a stored job name, a heading level, a score), and a line marker `plain-text: allow <reason>` with a real reason, which covers only a `#number` on that line. Whole same-file links to numbered headings and `issues/new` links pass. Structured files are checked on their names, titles, descriptions and prompts only. Items already there sit in a baseline written once that only shrinks. It points; it never rewrites text. `--files` checks named files only.
- **Installer and CI template:** `install-plain-text-check.cjs` copies the check into `.github/scripts/` with a version and hash header, writes the settings and starting baseline only when missing, adds `templates/github-actions/plain-text.yml` with `--workflow` (read-only permissions, pinned actions) and reports drift with `--check`. It refuses to replace a repository's own file at the copy path.
- **On in every governed repository:** `repository-agent-rules` installs the check with a governed repository's materials and offers it elsewhere next to the personal-data guard; a refresh re-checks it. `toolkit governance check` reports a governed repository without the check, or with an outdated or edited copy, as drift; a repository switches it off only with a recorded reason.
- **Startup note for outdated checks:** in a repository whose Toolkit GitHub governance is on, the session-start rules check also compares its vendored Toolkit checks (the plain-text check and the personal-data guard) with the running Toolkit, notes a missing plain-text check unless it was switched off with a reason, and prints one read-only note per finding.
- **Toolkit runs the same check:** `repo/scripts/check-plain-references.cjs` now runs the portable check with Toolkit's settings in `repo/contracts/plain-references/config.json`, which bans Toolkit's own release, lane, record and test-row codes across skills, docs, contracts and the readable fields of JSON and YAML files.
- **Whole-repository sweep:** the remaining issue references and codes in docs, skills, contracts, setup questions, helper titles and plugin blurbs were rewritten in plain words, so the baseline is empty. The delivery contract is now `repo/docs/TOOLKIT-DELIVERY.md`. The setup topology choice reads "Toolkit repos: main session + Toolkit planning and build helpers only. Elsewhere: one layer of subagents."
- **Chat replies count:** the global plain-language rule now names chat replies among the human-facing work it covers.

## 3.15.4 (final-product UAT)

### Coding gates

- **Owner UAT tests only the final product:** the owner is asked to try only features the user runs and sees, such as hook setup in Codex or Claude Code, a quote run or a design run. Internals (governance, programme state, gate plumbing) are proven by CI, tests, G2 and agent UAT; with no final-product step, UAT is not required. Each ask says in plain words what the feature does, the one thing to try and what the owner should see.
- **Device steps stay with the agent:** a step on the user's computer that an agent there can do, such as creating a local scheduled task, is done by the Remote Control session itself; the user is asked only when a safety check blocks it.

### Projects skill

- Owner UAT lists and the hybrid work list follow the two rules above; Toolkit text says "computer" or "Remote Control session" rather than naming one kind of device. The Claude Projects controller skill is 2026-10-26.3 (save the new skill card).

## 3.15.3

### Projects skill

- **Running post and links enforced:** a new Toolkit hook runs before every Claude Projects post, in the coordinator and in work threads. It refuses a fresh post while the owner has not written since that session's newest post (unless that post nears 8 KB) and tells it to edit that post instead, and it refuses any post that names "PR <n>" without a link. It reads the session's own transcript, so the rule survives a context reset. Replies under a post are exempt from the fresh-post check but still need their links, decision cards are not checked, and sessions without the Claude Projects post tools never see it. Every PR in a list needs its own link. The skill now also has the coordinator keep its running post id as the first memory line, and links every PR, thread, file or artifact it names: a PR's changed files only once it is ready for the owner to check and merge, otherwise the chat thread that owns it. Briefs tell work threads to keep one running post with one-line updates. The hourly nudge flags back-to-back posts, a stale running post id and missing links. The Claude Projects controller skill is 2026-10-26.2 (save the new skill card).

## 3.15.2

### Claude Projects

- **A card each when the account copies fall behind:** Claude Projects controller skill 2026-10-26.1 (tap Save on its card). The skill card is one Save tap. After the first card, a coordinator that can post skill cards adds the memory line `skill cards: coordinator`; from then on the check-in writes "card due" instead of posting its own card, and the coordinator posts it in the project chat, so the owner gets one card where they read. On "card failed" the coordinator posts it too when it can. No agent can update a claude.ai plugin, so when the Toolkit plugin is more than a day behind, the coordinator posts one plugin card in the project chat with two clicks in Customize > Plugins (remove the Toolkit plugin only and let it reinstall), with Check for updates and a marketplace re-add as fallbacks. A retired skill card in the chat gets a "don't save" line.
- **Plugin line on every run:** the check-in shows `**Plugin:** current` or how far behind it is, names the commit where `main` moved past the account version, and puts `PLUGIN BEHIND` on its first line once per `main` version (the "plugin behind" record in its state file).
- **No false skill drift from a short clone:** before the check-in calls an account file a direct edit, it fetches the full history of its shallow Toolkit clone and checks every revision again, so an old but unedited account copy is reported as behind, not edited. If that fetch fails, it reports drift as unverified and posts no card.

## 3.15.1 (local secret scan)

### Secure CI/CD skill

- **Local secret scan:** `skills/secure-ci-cd/scripts/local-security-scan.cjs` checks one repository on the owner's computer for committed credentials, read-only, across every tracked or unignored file and every line ever added on any branch or tag (merges against their first parent, every file as text, no line too long). It needs only Node and git, taken from an absolute PATH folder outside the scanned repository, installs nothing and sends nothing off the computer; vulnerable dependencies stay with Dependabot. The report (`--out`, outside the scanned repository) names places only (file, line, column, short commit, format), never any part of a match, an author or a commit message, and classes each finding as a release blocker or a likely false positive. `--recheck` shows what is fixed, still open or new. Exit codes: 0 clean, 1 release blocker, 2 could not scan (including a report that cannot be written), 3 incomplete (a shallow clone, or a file over 5 MB or unreadable).
- **Shared secret formats:** `skills/secure-ci-cd/scripts/secret-patterns.cjs` holds providers' published token shapes (fixed prefix, exact length, fixed characters) with no entropy guessing, finds armoured PGP and encrypted PEM private keys, skips plain placeholders and honours a same-line `secret-scan: allow <reason>` marker for matches before it. Other Toolkit secret checks reuse it.

## 3.15.0 (dependency updates)

### Dependency and security settings

- **`toolkit governance check` checks dependency and security settings:** for an ENABLED github.com repository with a programme binding it reports drift when Dependabot alerts or security updates are off, `.github/dependabot.yml` (or `.yaml`) misses a package ecosystem found in the repository, or, on a public repository, secret scanning, push protection, CodeQL (default setup, or an advanced setup in a workflow) or private vulnerability reporting is off. On a private or internal repository the paid features are required only when the owner answered on; without an answer the check reports the missing answer.
- **Safe Dependabot auto-merge:** the programme binding takes an optional `dependency_updates` (`auto_merge`: `off`, the default, or `patch-minor`; `github_actions`: `owner`, the default, or `auto-merge`). With `patch-minor`, a new workflow template turns on GitHub auto-merge, merge commit only, for Dependabot patch and minor updates, so GitHub merges once every required check passes. It uses only the built-in token, never checks out the pull request's code, acts only on pull requests to the default branch whose every commit is Dependabot's, reads the policy from the default branch, does nothing unless a ruleset requires at least one check, pins auto-merge to the head commit it checked, and never turns it on for a re-run someone else started. Major updates, minor updates from a 0.x version, updates whose maintainers changed and, by default, GitHub Actions updates get one comment for the owner and stay open. When anyone but Dependabot pushes to or re-runs the pull request, or its base branch changes, auto-merge is turned off again; when that cannot be confirmed the job fails rather than saying so. A merge made with the built-in token starts no push workflows on the base branch; they run on its next push.
- **Free settings on by default:** GitHub's free dependency and security settings are on by default for a governed repository, covered by the owner's yes to governance. The new `toolkit governance security` (agents may run it) and `toolkit governance migrate` turn them on without another question, write a `dependabot.yml` (weekly, cooldown, patch and minor grouped) and the workflow only where none exists, and read everything back. They never edit a file they did not write, never turn on CodeQL default setup over an advanced setup, write nothing when GitHub cannot be read, report a read-back that fails for any written setting as unverified (exit 2), count CodeQL as an advanced setup when a default-branch workflow that runs on its own or as a reusable workflow has init and analyze steps in one job that is not switched off, or GitHub received CodeQL results on the default branch in the last 90 days from anything but default setup (any other workflow whose text names CodeQL, other than its upload-sarif step, keeps default setup off and is reported for a hand check), leave alone a setting GitHub does not allow on the plan or under an organisation policy, and record every change with what GitHub showed before. On a private repository the update pull requests use the owner's Actions minutes.
- **Paid features are always asked, default off:** on a private repository, secret scanning, push protection and CodeQL need GitHub's paid Secret Protection and Code Security. Governance setup now asks about them every time, says they are paid, and records only the owner's own answer as `paid_security` (`off` or `on`) in the programme binding; the check reports a private repository without an answer, and nothing paid is turned on without "on". The paid answer and auto-merge are read from the binding merged on the default branch, never from the working tree, so an unmerged edit turns nothing on. The terminal `enable` question says the same.
- **This repository:** Dependabot now also covers npm, with a cooldown and grouping, and carries the auto-merge workflow; the owner gave standing permission for Dependabot patch and minor updates to merge on green (`auto_merge: patch-minor`, effective once this binding is merged), and GitHub Actions updates stay with the owner. Dependabot does not bump the auto-merge workflow's own pinned action: it moves with Toolkit's template.

## 3.14.0 (programme pages)

### Programme pages refresh without a token

- **New `refresh` command in `programme.cjs`:** the full reconcile pass with `--apply`, which any session in a governed checkout may run, executors included. It writes under the controller that holds the parent now and takes no session, patch or verdict, so every decision stays the controller's. It refuses when nobody holds the parent (`PARENT_UNHELD`).
- **After-write hook:** the plugins' after-tool hook marks a session that wrote to GitHub (connector write tools, `gh issue` or `gh pr` writes, `gh api` writes, `git push`), and the turn-end hook starts `refresh` in the background once for each governed repository it wrote for. It uses the computer's own `gh` sign-in. Codex users trust one more hook (`PostToolUse`) in `/hooks`.
- **One pass at a time per repository on a computer:** while another pass holds the lock, `refresh` queues one more pass for it and ends (a failed pass or a long burst leaves it to the next refresh or the hourly sweep), and `reconcile --apply` refuses (`PASS_RUNNING`). The lock is taken over only from an owner whose process has ended, whose lock was written before a restart the computer can tell (by its boot id on Linux, or elsewhere by an uptime lower than the lock recorded; on Windows a Fast Startup shutdown is not a restart), or who has been silent for 6 hours (a killed pass whose process id was reused). A pass that loses its lock stops before its next GitHub request, and an owner removes only its own lock.
- **Hourly sweep:** the Projects hourly nudge gains a programme step that runs `refresh` where `gh` is signed in, and Projects setup now has a local Remote Control thread create the one local sweep task on the device when the repository's GitHub governance is ENABLED and a device is named (never otherwise), because cloud threads cannot refresh the pages themselves. The sweep also catches edits made on the web.
- **Removed the token-based programme reconcile workflow** and its secret and writer-variable setup. Nothing stores a GitHub token for the programme pages.

## 3.13.8

### Now and Later

- **Two roadmap groups:** the Programme Graph's Class column shows `NOW` for work in progress (an open or draft PR, or an active, owner-waiting or held gate) and `LATER` for every other committed, unfinished task. Optional work still sorts last as `OPTIONAL`. There is no `NEXT` group: a planned release still shows on the task page but no longer moves a task.
- **Later is in priority order:** the catalogue `order` is the priority again. Inside each group rows sort by `order`, lowest first, then by child number, and native sub-issues follow. The top Later task is what starts next.
- **Start next:** the CURRENT summary ends with one **Start next** line naming the top Later task, or None. A task whose PR merged or whose issue closed is skipped, even before its state catches up.
- **Ties are named:** a reconcile finding `ORDER_TIE` lists queued tasks in one group that share an `order`, so the controller can set a distinct priority with `update-parent`. While older classes are still reported, migrate first, or set COMMITTED and the priority in one patch.
- **Older classes:** the CORE, HARDENING and LATER migration patch renumbers `order` in the old sequence, which becomes the priority. Before migration their old per-class numbers tie, so a pass may reorder them.
- **Rules text:** the governed rules order work Now, then Later by priority; Toolkit V3, CONTROLLER.md and the reconciler skill say the same.

## 3.13.7

### Programme pages

- **Generated parts first:** the parent page reads the CURRENT summary, then the Programme Graph directly under it, then the controller's hand-written notes and everything else, with the comment trace last. A task page reads its links, title and status block, then its direction note and everything else, with the comment trace last. PR pages are unchanged. A block found anywhere else, higher or lower, moves to its place once; hand-written text is never edited, only moved past, and a hand-kept index the graph replaces is removed in the same pass.
- **Comment links open the comment:** every link the reconciler writes is the comment's full address. The old short links only worked when the comment was already on the page, so on a long issue, or in the GitHub mobile app, they opened the top of the issue instead.
- **Shorter CURRENT summary:** it lists only the work in progress, each with its gate, PR, anything waiting on the owner and next step. Queued work shows in the graph.
- **Graph columns and order:** the columns are Task, Task Description, Child #, PR #, Class and Status. The gate a task is in shows in CURRENT and on its own page. Inside each class, in-progress rows come before queued ones, then rows go by child number; native sub-issues follow the same order.
- **The catalogue `order` no longer sets a position:** rows and native sub-issues sort by class, status and child number, so the first pass after updating may reorder sub-issues, including tasks still on the older CORE, HARDENING and LATER classes. The older-class migration patch still works and moves nothing itself.
- **Older copies hold instead of flipping a page:** a copy of the reconciler that finds a page written by a newer Toolkit leaves it alone and says to update Toolkit on that computer, so two computers on different versions never swap a page between layouts.
- **Joins keep your formatting:** when a block moves, only blank lines are trimmed where text is joined, so a two-space line break or an indented code line next to it is kept. A replaced hand-kept section now ends at the next managed block too, so it never takes the comment trace or the text after it with it. The comment trace is added at the end of a page once and then stays where it is.
- **One line per topic:** the comment trace lists each topic on one line, every comment as a link named by its comment ID, with "(replaced by ...)" after a replaced record. A topic is the task's name as the graph shows it, or a short subject for a programme-wide comment, and may now contain spaces. On a task page, comments without a topic fall under the task's own name; on the parent they fall under "Other comments", as before. A task name containing `&` or another escaped character stays one topic. When a page fills up, a topic's links move into one index comment and the line shrinks to a link to it. The trace audit accepts "replaced by" or "superseded by" right after a link.

## 3.13.6 (repository protection)

### Default-branch protection

- **`toolkit governance check` checks the default branch:** for an ENABLED github.com repository with a programme binding, it reports drift unless the default branch requires exactly the binding's `required_checks` (rulesets and classic branch protection together), each pinned to an app; exactly one workflow job produces each check; that job's workflow runs on every pull request to the default branch (no path filter, no branch filter that leaves it out); its job condition is absent or exactly `always()` or `!cancelled()`; a job that waits for others has a step whose result is the declared aggregate command's (plain node command lines ending with `node repo/scripts/run-tests.cjs --verify-ci`, `TEST_LEGS: ${{ toJSON(needs) }}`, no step condition, `continue-on-error`, custom shell or working directory); and only merge commits are allowed. The workflow reader is default-deny: a workflow with any line outside a plain YAML subset (printable ASCII on every line, comments included; block scalars only for `run`, `if`, `shell` and `continue-on-error`; no anchors, tags, explicit keys, flow mappings, continued values, misplaced indents, duplicate keys, tabs, control characters, Unicode line breaks, non-ASCII spaces, lone carriage returns or second documents) is unverified, and a job name written as a YAML null counts as no name. A waiting job without such a step, a job named by an expression that could produce the check, or anything GitHub would not show leaves protection unverified, never conformant, and the first line counts unverified items. `--offline` still checks the workflow files.
- **`toolkit governance migrate` offers the fix:** after its own typed yes it creates or updates one ruleset named "Toolkit: protected default branch" (the default branch, a pull request for every change, the binding's checks pinned to GitHub Actions, merge commits only, no bypass; an update replaces that ruleset's rules) where a binding check is not required or squash or rebase merges are allowed. Workflow problems are shown before the question, and a repository where no job produces a binding check, or its workflow skips pull requests to the default branch, is not offered the ruleset, since it would block those merges. It never edits a ruleset or branch protection it did not create; what its own ruleset cannot fix is listed to change by hand, and a refused write is reported once, not retried.

### Removed

- **Old CI Gate machinery:** the unused trusted-CI repository protection scripts, contracts, templates, fixtures and tests are gone, and so is the rule that every edit to the Validate workflow had to rewrite a pinned blob.
- **Control-plane kernel:** removed with its contracts and tests. The capability registry stays, because it is the per-computer governance store; the kernel's one used part, the remote-identity check, now lives in the registry under the same contract name, so identities already stored keep their keys.

## 3.13.5

### Projects skill

- **Daily check-in posts the skill update card:** when the account copy of the Projects skill is an older Toolkit revision, the check-in posts the update card in its own thread, once per Version, so the owner only taps Save. It never posts one over direct account edits. The coordinator lists the Save tap on the owner's pending list and keeps the card's thread open until the owner saves, releasing older cards once a newer one is posted, the owner declines, or the copy drifts. When the card cannot be posted, the old re-upload note stays.

## 3.13.4

### Projects skill

- **Pending lists name every owner-hands step:** whenever the coordinator tells the owner what waits on them, it lists every step only the owner can do, optional ones and ones posted only inside a thread included, each with its link. The hourly nudge's **Waiting on owner:** list now carries those steps too, so its live task prompt is swapped after merge. The Claude Projects controller skill is 2026-10-25.7 (re-upload it).

## 3.13.3

### Workspace and temp hygiene

- **Test runs leave nothing behind:** every test file that left temp folders behind now removes them after its tests, also when they fail, and the test runner fails a run whose tests left anything in its temp folder, naming each item; anything a test leaves outside that folder is not checked. Before, the runner quietly removed dozens of leftovers per CI shard, and a test file run on its own with plain `node --test` wrote them into your real temp folder.
- **The stale sweep deletes only its own folders:** each run folder now carries a marker file, and the next run removes a folder an interrupted run left only when it carries that marker and is more than a day old. A `run-*` folder without the marker, such as one you or another tool made in the same temp root, is reported and left alone, and a link is never followed.
- **One place for worktrees:** worktrees an agent makes go in the repository's ignored `.tmp/worktrees/<lane>-<gate>-<sha>`, so two gates of one lane never share a path; worktrees Claude Code or Codex make stay where the host puts them. Gate sessions use the primary checkout unless they need their own worktree, which then starts at the exact admitted commit with its HEAD recorded. After a lane's PR merges, the controller removes the lane's worktree with `git worktree remove` and `git worktree prune`, and deletes its local branch with `git branch -d` only once the branch is in the default branch, never with `--force` or `-D`. A worktree that is dirty, locked, unmerged or holds ignored files (such as kept evidence in `.tmp/` or a `.env`, which `git worktree remove` would delete), and the branch of a PR closed unmerged, are reported and kept.
- **Leftover report:** `node repo/scripts/workspace-residue-report.cjs [--repo <checkout>] [--base <ref>] [--json]` lists a checkout's extra worktrees and local branches as ready to remove or look first (uncommitted changes, ignored files, locked, folder gone, not merged, host-made, default branch), with the commands to run. Paths are shown relative to the checkout. It only reads git state, reads no file contents itself and changes nothing.

## 3.13.2

### Source watch

- **Notifier works under the no-force-push rule:** the notice branch only grows. A changed report becomes one new report-only commit on top of the branch, pushed without force, so the scheduled run no longer fails when the report changes. A branch in any other shape is refused and nothing is pushed, instead of being overwritten.
- **Notice closes itself:** when nothing is left to review, the notifier closes the one notice pull request it opened, unmerged, with a short comment. It keeps the branch and never closes a pull request anyone else opened.
- **Trackers shown as history:** reports call a cursor's tracker the tracker at last review, so a closed task is never shown as the current owner.
- **Host drift review recorded:** the first Codex and Claude Code drift review is recorded, with findings routed to their owners and no Toolkit component changed. Its evidence links point at the current Codex and Claude Code docs.
- **design.md upstream reviewed:** the latest upstream change lets design tokens also sit in YAML blocks inside each section. No Toolkit code reads or writes those tokens; the design.md reference is left for its separate refresh.

## 3.13.1

### Gate rules: no-weakening review checks

- **No-weakening proof:** when a change touches detection or guard code, G2 compares head against base, runs the base tests and fixtures against the head, and requires a reason for every case that was blocked or flagged before and is now allowed.
- **Early returns keep the guards:** every early return, skip or fast path in changed code must show that the generic guards still run first or are provably not needed, with a test for the return path.

## 3.13.0

### Now, Next and Later

- **The roadmap groups come from the release:** the Programme Graph's Class column is worked out from each task, never set by hand: `NOW` when it is in progress (an open or draft PR, or an active gate, including merged work still waiting on UAT or review), `NEXT` when it is queued with a planned release (by convention a name, not a version number), `LATER` when it is committed with no release, and `OPTIONAL` for an optional task with no release. Rows and native sub-issues sort in that order, then completed and retired work as before, so a task moves up when its release is set or its PR opens. Finished rows show `-` in the Class column.
- **The catalogue keeps only what the owner decides:** an outcome's class is `COMMITTED`, `OPTIONAL`, `COMPLETED` or `RETIRED`. The older `CORE`, `HARDENING` and `LATER` still read as `COMMITTED` and keep their old CORE, HARDENING, LATER sequence, so reconciling before the migration moves nothing. Each reconcile reports `CLASS_LEGACY` with a patch; applying it whole with `update-parent` sets `COMMITTED` and renumbers `order` in that sequence, so the migration moves nothing either. No write adds an older class, and `init-parent` refuses them. The CURRENT summary's queued list is now headed **Queued**.
- **Hardening is gone:** the rules order work Now, then Next, then Later. A G2 finding that adds protection without breaking acceptance is a follow-up that joins an existing or new outcome, whose release makes it Next or Later; ship blocker, Later or optional, and unsupported or duplicate are unchanged.

## 3.12.1 (n8n helper review follow-ups)

- **One live rule everywhere:** the transport module's own postcondition check now uses the same fail-closed rule as the live helpers, so a published version or a missing state never passes as unpublished.
- **Truthful messages:** preparing a new workflow says it gets no MCP exposure or error workflow, the prepared-import validator says preparation checked the setting against the target, and the helper README states the fail-closed rule and which machine check reads Docker.
- **Killed runs:** every helper file name now starts with the process id of the run that wrote it. A run that is killed before its clean-up leaves its stored live workflow list behind until the next run starts, and that run deletes the helper files of any run that is no longer running. A file is kept only while a process with its id is running and started before the file was written, so a process id reused by a later process does not keep a killed run's list. The clean-up touches only the helpers' own file names, and nothing when the list folder or `.tmp` is a link; the helpers also refuse to store the list when either is a link.

## 3.12.0 (server operations)

### External operation preflight

- **New skill `external-operation-preflight`:** it checks a live change on an outside system before the owner approves it. Its offline checker, `scripts/preflight-check.cjs`, reads one JSON operation plan and returns ALLOW, ALLOW_WITH_NOTICE or HOLD with typed reasons and a plan hash the approval covers. It holds when a name and the provider disagree about an environment, when a binding crosses environments or one store is writable from two, when a temporary resource lacks a cleanup owner or end date, when an action has no authority entry or contradictory ones, when a merge would auto-deploy without an approved deployment or a read-back trigger pause, when a fallback route changes target, privilege, credential or effect, and when a plan that touches production anywhere (including a store reached through an owner exception) has no rollback plan naming the operation's environment or no backup evidence at the retrievable level. Matching whole words in the name, any environment that is not plainly non-production (alpha, staging, dev, qa and similar) counts as production, so `main` or `prd` do too; names with the whole word test, testing, preview, restore or drill must be temporary. A missing or malformed field holds the plan rather than being read as no restriction. It never calls a provider or reads credentials. The skill also owns the backup and restore evidence contract: production only by default, seven local copies, and separate evidence for configured, uploaded, retrievable and restored. Plain owner-managed SSH stays the default; no SSH broker is built.

### Host observability

- **New skill `host-observability`:** one read-only monitor per Linux host, assuming the provider offers none. An hourly pulse reads CPU load, memory, swap, out-of-memory kills, disk and inodes, uptime and reboots, failed systemd units, Docker container state and optional health URLs, and gives the host one of five states: `NORMAL`, `REVIEW_CAPACITY`, `UPGRADE_OR_REBALANCE_REQUIRED`, `EMERGENCY_PRESSURE` or `OBSERVABILITY_DEGRADED`. Thresholds are per-host settings; load counts only when sustained, and fast disk growth needs a review. A pulse older than 60 minutes, a failed collector, a missing tool, a failed alert delivery, or missing alerting or heartbeat is degraded, never healthy.
- **Off-host heartbeat and alerts, with no default:** the pulse pings an owner-chosen dead-man's-switch URL every run, so the host is never the only witness to its own uptime. The skill asks the owner how alerts and the heartbeat should reach them and suggests options (Slack, Discord, ntfy, Telegram, email, any webhook; a hosted or self-hosted heartbeat service). Alerts go out on a change, at once on emergency pressure, on a reboot, and again after a failed delivery, which is never recorded as sent.
- **Installer:** installs the hourly timer only when run with `--install` (or removes it with `--remove`) and otherwise prints its plan; it refuses without Linux and systemd, puts back what was there if an install fails, keeps an existing env file (tightened to mode 600), and keeps one backup of replaced files. The service runs as `host-pulse`, an unprivileged system user with no login that the installer creates and `--remove` deletes, with no capabilities, a read-only view of the system and one writable state folder. Docker checks are opt-in with `--with-docker`, and the plan says plainly that Docker socket access equals root on the host. Two test units send a test alert and a test heartbeat with the same env file and sandbox. Explicit-only skill; installing it on a host needs the owner's approval for that host.

## 3.11.0

### Rules audit: leaner always-loaded rules

- **Risk tiers pick the checking:** `node repo/scripts/toolkit-risk-tier.cjs` matches the changed paths against `.github/toolkit-risk-tiers.json` and prints RISKY, NORMAL or LIGHT; a mixed change takes its highest tier, and a change that only bumps the product version is LIGHT. RISKY work (governance and helper hooks, setup, the bridge, installers, home-folder and app-config writes, the rules themselves, toolkit-env, cleanup code) gets agent UAT, owner UAT for any owner-hands steps and a full G2; NORMAL work (tests, developer tools and other code outside the RISKY paths) gets one independent review; LIGHT work (docs and wording) gets the builder's own diff read. G0 still runs for every new task, repository or environment; only LIGHT edits and fixes inside an already-discovered task skip it. Every tier runs tests and CI.
- **Risk tiers hold their ground:** only a product version bump counts as LIGHT, and on a risky path only a JSON `"version"` key or a managed-block marker's `toolkit=` value (a `version` constant counts only outside the risky paths); a behaviour setting such as a minimum version keeps the path's tier. Risky patterns ignore letter case, so a path typed in another case on Windows stays RISKY; a `!` entry matches its one file exactly, so a new file that differs only in case stays RISKY. RISKY now follows one rule instead of a file list: everything setup, the bridge, a hook or an installer runs or copies out, everything a workflow with a write token or secret runs, the data files RISKY code names by path, and instructions, governance and host config. Script folders are RISKY as a whole, so a new script starts RISKY; a `!` entry takes one named developer tool or read-only CI step back out of a script folder (never a wildcard, a bare name, a workflow, an instruction or a data file), and a test fails if any RISKY file reaches one through `require`, a `path.join` or `path.resolve` with literal parts, or a repository path written in its code, hook commands or workflow steps (from its own folder, the repository root, a `$VAR/` or `$PSScriptRoot` prefix, or a folder a shell line moves into). A workflow without a `permissions:` key counts as holding a write token. That test cannot follow a path built only at run time, a folder a script lists, or commands named inside data files, which is why the folders default to RISKY.
- **Version bumps read from git:** a bump counts as LIGHT only when each removed line pairs with an added line that differs only in the version, marker names with a dot (such as the Antigravity bootstrap) included. Reading from git, a path keeps the tier the list at the merge base gave it (or the built-in list when there was none), so a change cannot lower its own tier by editing or adding the list. Only lines inside hunks count, each removed line must pair with the added line at the same place (a moved line is never a bump), paths are read literally and unquoted, and a typed path is tidied first (`./`, `..`, doubled slashes, a trailing space or dot). A typed absolute path inside the checkout is read relative to its top, and `--repo` with a subfolder still reads the list at the top.
- **Delegation by default:** G0 still delegates suitable separable evidence gathering and G1 suitable independent implementation or validation, skipping it for trivial or inseparable work; outside gates, delegate when it saves context or wall time.
- **Windows installed-mode qualification:** Claude Code 2.1.310 on Windows with the installed 3.10.0 plugin passed 42 of 43 helper cases, A14 being the recorded limit; the install check's Helper routes line names this run.
- **Qualification rules kept:** V3 still says a fail-open host needs an enforceable launcher, an unenforceable helper path is unqualified, host PASS needs route, wrong-route and failure proof, and stale copies go only after the new version is proved.
- **Gate rules on demand:** the gate mechanics (fresh contexts, recoverable work, design policy, UAT, review, delta reviews and route proof) moved out of the global rules into `repo/contracts/agent-rules/gate-rules.md`, which gate sessions read before starting. The global block is about a fifth smaller, and with a typical hand-written user file, the global block and this repository's `AGENTS.md` together come to just over Codex's default 32 KiB limit, so setup's offer to raise the limit is needed for the whole of this repository's `AGENTS.md` to load.
- **No handover packets:** state lives in the branch, the PR or brief, the programme comments or the evidence store, so a controller or executor can be switched at any time. Generic rules never rely on chat or host memory.
- **Route proof reads the host's record:** pin model and effort in the launch command or config and read the host's own launch record once; a host that keeps none is recorded as not checkable. A model's self-report proves nothing.
- **No dollar caps:** failure budgets count attempts, never dollars.
- **Evidence without ritual:** in a Git evidence store the commit is the manifest and a push plus one fetch is the read-back. Archive once, at gate end, and keep run streams only for a FAIL or a disputed verdict. The expiry clock, pins and cleanup ledger are gone: scratch is deleted once its report and kept evidence are stored and read back.
- **Decision traces:** only decision comments (a tag or record ID) must be linked from the programme issue; other comments need no index entry.
- **One home per rule:** the takeover record lives in `CONTROLLER.md`, the issue rules in the governed block, and the finish rule in the global Shipping section. Full SHAs appear only in review verdicts, UAT results and merge summaries. One PR bumps the version once, and its body is refreshed when scope changes and once before asking to merge.
- **Toolkit V3:** the contract is now a short statement of current law; the dated decisions and one-off evaluations that produced it stay in git history.
- **Promise checker removed:** the promise list is a plain list in project memory, read by the hourly nudge; `toolkit-promise-check.cjs` and its fenced block are gone.

### Claude Projects

- **One running post:** after your last message, the Projects coordinator keeps all its output in one post that it edits, appending each new result, PR or question and keeping every earlier detail. The running post is always its newest top-level post, including the note it posts when it starts a thread, and before every edit it checks whether you have written in the main project chat since; if you have, it posts fresh. Each appended update starts with its local time, such as **[16:41] Update:**. It also starts a fresh post when the running post nears about 8 KB; its reply to a message you write inside a thread is appended to the running post. When you reply under one of its earlier posts, it answers in the main project chat with a fresh post starting "Re: your reply on" and a short topic, and never edits the older post. It still answers a burst of your messages in one post. The Projects skill and the managed project instructions block say the same.
- **Skill split:** guided setup, the instructions sync and the recurring-task procedures moved into `reference/` files beside the Projects skill, which is now 2026-10-25.3. Upload the skill together with its reference files.
- **Cheaper nudge:** the hourly nudge checks first whether anything moved since its last run and stops early when nothing did; it runs in waking hours on a small model. The binding check runs only in the daily check-in.
- **Every Toolkit scheduled task has a home thread:** the daily check-in is now bound to its own home thread like the hourly nudge, and that thread carries the task's model and effort. A fresh session per run is only the fallback, and every swap tries bound first (`--refresh` now needs `--session` for these tasks, so a swap always sets the session its replacement runs in), so a check-in set up fresh before this release moves to its own home thread on its next swap. The check-in reports a task whose prompt was rendered for a different session than its entry says. A home thread is never resolved; only a fresh-session run resolves its own run thread. The hourly nudge also reports the check-in as not armed when its home thread is resolved.
- **Feedback intake:** record only rejections and downgrades, one line each with the reason.
- **Skill drift in the daily check-in:** the check-in now compares the account copy of the Projects skill and its reference files with every Toolkit revision. A copy that matches an older revision reports `SKILL BEHIND`; one that matches none is saved and reports `SKILL DRIFT`, so direct edits come into Toolkit before anyone re-uploads. A separate drift task is no longer needed.
- **Loud check-in, silent nudge:** the coordinator posts the check-in's first line to the owner every run, so a missing day shows. The hourly nudge never posts in its home thread except to report a failed delivery, and asks for its own rebuild once a week.
- **Stopped tasks stay stopped:** when you stop the check-in or the nudge, its `SCHEDULED TASKS:` entry is marked `stopped by owner`. The project's own checks then never report it missing, outdated or due a rebuild, and nothing swaps or recreates it until you ask. The Toolkit project's watch over other projects may mention it once, and that project's coordinator leaves it stopped. Every automatic path follows one rule: a stopped task is never re-armed, updated, swapped, rebuilt or recreated, and restarting it removes the mark. A test checks every line in the skill folder that uses one of those verbs, whatever it calls the task.
- **Deleted tasks come back:** the check-in and the nudge each report the other as missing, and the coordinator recreates it from the template on `main` the same turn, unless you stopped it. If both are gone, the coordinator's once-a-day `list_triggers` check starts a cloud thread that recreates them and tells the owner once. Task runs stay read-only.
- **The Toolkit project watches the others:** its daily check-in reuses the same `list_triggers` read to spot any other Claude project missing its check-in or nudge, and reports it as one `PROJECT TASKS MISSING` line. It never recreates another project's tasks; that project's coordinator does on its next wake, unless its owner stopped them.

### Governance question

- **A locked session mark now fails safe.** The 3.10.0 notes said a mark that cannot be replaced fails safe, but a mark that could be neither replaced nor removed (a file another process held open, or a read-only folder) still let a resumed or continued run answer. Now the repository's mark is handled even when the session's cannot be, and when an old mark stays in place, the held messages and "later" answers that carry it lose their marks, so the question is asked again. Only if the held-messages file is locked too can the old run still answer, which is part of the speed-bump limit. This touches only a question still waiting for your answer: once you answer yes or no, that repository is not asked again on that computer, in any session.
- **Replayed messages from a resumed run are flagged.** The session mark now records whether a run was a resume or a fork. When any held message came from such a run, the messages handed over after your answer carry the "confirm with the user first" wording, whatever order they came in.
- **No more copy of the state in your folders.** Toolkit no longer writes `.ai-agent-toolkit/governance.json` into repositories or plain folders. Your answers stay where they always decided things, in the user-state files on your computer, and yes, no and later work as before. A copy an earlier version left behind is read by nothing and never changed; if you want it gone, ask your agent to delete it; it asks you first.
- **Every hold says never to act as the user.** The question, the not-on-github.com notice, the no-mark and resumed notices, and both hosts' "governance check failed" texts now end with the never-act line, so an agent that started the run itself and reads the hold is told not to answer it.

### Global rules

- **Delivery no longer assumes GitHub.** Commit, push and open-a-PR now apply to a git repository with a remote; elsewhere the agent just reports its changes. `gh pr checks` and `gh run watch` are named as the GitHub way to check CI, and a full local test run is the gate where there is no CI.
- **Offer to clean up after a merge.** After a merge, the agent offers to delete the branches of closed unmerged PRs that are not default, protected or in use. Deleting still needs your yes.
- **Kept run streams are evidence.** Deleting scratch needs no approval once its report and any evidence kept are stored and read back, and the agent then deletes it. A run stream or log is kept only for a FAIL or a disputed verdict; for a PASS the report and its cost line are enough. `CONTROLLER.md` and the Projects instructions block say the same, so a kept stream is not deleted before its archive is read back.
- Repeated lines were folded into the rules they repeated, to stay within the size budget.

### Helpers and hosts

- **The bridge doc no longer says the hooks decide the same way in and outside gate work:** a G2 session launches no helper, and a launcher-bound session is checked against its binding. A Codex test now pins the full "only the main session launches helpers" refusal, as the Claude Code test does. `CONTROLLER.md` now says subagents are helpers, never gates, without limiting helpers to gate work.
- **Helper hand check:** the bridge doc suggests "Launch a toolkit-g0-helper to list the top-level folders of this checkout. Stay on the current branch.", since naming another branch makes agents try to switch first.
- **Codex size line:** setup's "Codex instructions" line now counts the `AGENTS.md` of the repository you are in, and 0 bytes when it has none, instead of falling back to the Toolkit checkout's own file.

### Claude Code qualification runner

- **Rows A14 and A16 are unit-tested.** A16 now also requires a successful result, run records where the runner reads them, and the lead on its route, so a held, signed-out or unrecorded run no longer passes. Both row checks are tested with stub run summaries.
- **The runner cleans up the config file it creates.** With `CLAUDE_CONFIG_DIR` set, Claude Code keeps its global config in `<config>/.claude.json`; a file the live runs created there is now removed at the end. The runner notes that macOS is not supported.

### Owner UAT

- **Owner UAT is narrowed:** it holds only steps that need the owner's own hands, such as real app UI, signed-in accounts and device behaviour CI cannot reach. CI (Windows runners included), automated tests and G2 review prove everything else, and each UAT list names the passing check for every step it leaves out. When nothing needs the owner's hands, UAT is recorded as not required.
- **Where it lives:** the Coding Gates in the global rules, the issue-closing rule in the governed block ("any owner UAT"), the controller's admission rule, the V3 direction and one Projects skill line for UAT lists. The Claude Projects controller skill is 2026-10-25.3 (re-upload it). Duplicated sentences in the global rules and the controller file were trimmed to keep both inside their size budgets.

### Plain-English skill text

- **Skill descriptions and Codex cards in plain words:** `controller-bootstrap`, `github-program-reconciler`, `skill-product-review`, `n8n-workflow-transport` and `n8n-environment-setup` no longer show internal programme codes or Toolkit shorthand in the text hosts show in skill lists. Gate names stay, explained in brackets, for example "a planning, build or review session (G0, G1 or G2)". The controller-bootstrap and reconciler READMEs follow.
- **No more label exception:** the readable-text test no longer allows an unexplained programme code in any skill description.

### CI checks

- **The CI drift guard pins the whole of `validate.yml`:** the file must match its pinned text everywhere except the gate command list, including the final `validate` job, comments and anything before the jobs. Each gate command must be a plain repository script line with no shell syntax, and the usual spellings of `set +e`, `|| echo` and a `shell:` key are refused as a second check.
- **No test file is skipped silently:** a `.test.cjs` entry in `repo/tests` with a name outside the allowed pattern, or a folder or link named like a test, now fails every runner mode instead of never running.

## 3.10.2 (n8n helpers that work on any machine, and n8n 2.x publish state)

### n8n import and export helpers on any machine

- **Reading n8n's output:** n8n prints `export:workflow` through its own log, so a container set to a quieter log level, file-only logs or JSON log lines hid or wrapped the workflow list, and an empty list was read as "no workflows". The helpers now pin the log settings for that one call, read the list with Node while tolerating warning lines around it, and treat an empty list from a successful command as an error. The stored copy of the list is deleted when the run finishes or fails.
- **No PowerShell rewrites of workflow JSON:** PowerShell 6 and later turned date-like strings into dates and wrote them back in the machine's time zone, and every edition refused keys that differ only by case. Workflow JSON is now read and written only by Node (`n8n-cli-workflow-json.cjs`); PowerShell sees small summaries.
- **Container detection:** the official image is found from Docker Hub or `docker.n8n.io` under any tag or digest, not only `n8nio/n8n` and `n8nio/n8n:stable`. Images from other registries still need an explicit target.
- **One complete helper set:** `n8n-helper-set.json` stamps every helper file with a content hash that ignores line endings. The live helpers check it first and name any missing or changed file; repository-local scripts are reported and kept. `n8n-helper-set.cjs refresh` previews and then copies a new set into a repository without deleting anything, and keeps a repository's own edited helper README.
- **Check this machine:** `check-n8n-helper-machine.cjs` (menu option 10) reports Node.js, PowerShell, the helper set, Docker, the n8n container, its version and its log settings, with one next step. It is read-only, and `--offline` skips Docker.
- **No restart:** the helpers still never restart n8n; a restart prompt from older copies stays out of the set.

### n8n 2.x publish state and instance-only settings

- **Live unless clearly unpublished:** a workflow counts as unpublished only when `active` is false and no published version (`activeVersionId`) is set; a missing or unexpected state counts as live. The import postcondition, the published-target block and the validator all use this, and helper output says "unpublished" and "publish".
- **Instance-only settings:** canonical Git leaves out `settings.errorWorkflow` and `settings.availableInMCP` and says so. An import replaces the whole workflow, so a prepared import carries the target's own values for both (none for a new workflow), keeping its MCP exposure and error workflow as they were; preparation refuses any other value. The validator warns about either in committed files. Newer live-only fields (`activeVersion`, `parentFolder`, `parentFolderId`, `sourceWorkflowId`) are stripped too.
- **Risky-node report:** the validator lists Code, Execute Command, Read/Write Files, HTTP Request and credentialed nodes per workflow before any test or run, including their AI-agent tool variants; `--fail-on-risky-nodes` makes it fail.
- **Adapter installer:** in the canonical Toolkit source repository it reports that no n8n adapter is needed and writes nothing.
## 3.10.0 (host support, governance states, decision history and the personal-data guard)

### Decision history before planning

- **Comment tags:** a decision comment starts with its tag on the first line, then a `---` line. Each tag is its own list, and within a tag the latest comment wins; untagged comments go under "Other comments". One parser, `decision-tags.cjs`, is shared by the reconciler and the new history reader.
- **G0 reads the history first:** before planning a programme child, G0 runs the read-only `decision-history.cjs`. It reads the parent's and the child's comment traces separately, takes the latest comment per tag as live, and marks earlier ones as replaced (by an explicit `SUPERSEDES=`, by inference, or confirmed by the owner). It lists the untagged comments to read and prints a short live-scope summary with exact counts. It writes nothing: only the appointed controller writes programme state.
- **The owner confirms before it is the spec:** the summary becomes the child's spec only after the owner confirms it. The controller records that as a `SCOPE-CONFIRMED` comment on the child, and each correction is its own tagged comment.
- **Enablement backfill:** when governance is first enabled, the first reconcile pass writes every trace, and `decision-history.cjs --programme` reports each issue's coverage for the owner. An existing crawl can be read with `--ledger`.
- **Rules:** the governed Decision traces rule, a new portable decision-trace playbook routed from both playbook indexes, one Projects skill brief line and one `CONTROLLER.md` clause.

### Governance states

- **What is always on, and what is per folder:** wherever the plugin is installed, the global rules apply in every folder: the coding gates (G0, G1, G2), subagent limits, routes, safety rules and the portable skills. The coding gates, delegation and routes moved from the governed block into the global rules for this. GitHub governance is the part switched per folder: parent and child issues for programme tracking, records and decision traces, a private evidence store, the governed rules block and the no-force-push ruleset. A repository's own `AGENTS.md`, `CLAUDE.md` and `GEMINI.md` are changed only when it is ENABLED; only the user-level global files are the plugin's to write. Controllers stay a Toolkit default anywhere the owner appoints one; their GitHub records (CURRENT, takeover records, issue intake) apply only when ENABLED. The Claude Projects controller skill is 2026-10-24.3 (re-upload it).
- **Three kinds of folder, one function (`toolkit-governance-state.cjs`):** a folder without git is DISABLED automatically and never asked, and Toolkit records that in the folder's own `.ai-agent-toolkit/governance.json` (never at a drive root, in the home folder, or in the Desktop, Documents or Downloads folders themselves). A git repository that is not on github.com (no origin remote, or another host such as GitLab) is held once with a notice that GitHub governance works only on github.com; you reply ok and it is recorded as DISABLED. A github.com repository asks the question below. A github.com decision is stored in your own registry on this computer, keyed by repository identity, so every clone and worktree shares one answer. HTTPS, SSH and `git@` clones of a repository map to the same identity, and decisions stored under older key forms are still read. `node <Toolkit>/repo/scripts/toolkit-governance.cjs` has `status`, `enable`, `disable` (`decline` still works as the older word), `reopen`, `check` (a read-only conformance report), `catalogue` (skills per state) and `migrate` (one pass over the repositories under the `--root` folders: it proposes enable or disable for each, enable for one carrying the governed block, writes after a typed yes, then offers missing no-force-push rulesets after a second yes).
- **Rules follow the state:** the governed rules apply only in ENABLED github.com repositories that also carry `.github/toolkit-programme.json`. Every other folder gets the global rules, gates, subagents and portable skills, and portable skills are offered while a repository is still undecided too. The programme reconciler refuses every command unless GitHub governance is ENABLED. Repository rules can ship the binding from a new template, and a governed repository is offered a no-force-push branch ruleset.
- **Hard stop until you decide:** in a github.com repository with no decision, Claude Code and Codex hold every message, and every tool that changes something, and ask "Enable Toolkit's automated GitHub tracking governance for this repository? Reply yes, no or later", listing what it does (parent and child GitHub issues, records of plans, reviews and decisions, a private evidence store, the no-force-push ruleset). Reply `yes`, `no` or `later` (`later`, or `not now`, carries on under the global rules for that session only and asks again next session); `toolkit governance enable` or `disable` also work. Held messages come back on the turn you answer, and each session gets back only the messages it sent itself. After a yes, the agent asks the setup questions in one message (evidence store, parent issue, defaults to confirm) and opens one pull request with the governed block and binding; until it lands, each new session reminds you, without holding anything. Only your answer decides: the governed block and binding in a repository are files an agent can write, so a repository that carries them is still asked once. Only the session that was shown the question can answer it, in the same run, with a short reply or the full `toolkit governance` answer: a resumed session is asked again, and so is a session's question once another session has started in that repository, so a separate process cannot answer for you. A session started from a Claude Code session's shell command, or by a Toolkit launcher, is refused in a held repository with nothing kept. An edit or command from another folder that reaches into a held repository is refused, and so is resuming a Claude Code or Codex session while a message is held for an undecided repository; held messages are dropped after seven days. These command checks read the agent's command text, so they are a speed bump, not a security boundary, and the session marks are files an agent's own shell can reach. A mark that cannot be replaced fails safe, so that run cannot answer. The global rules also say never to act as the owner: no answering owner-only questions, and no sessions, scripts, UIs or computer use to supply an answer; every governance refusal an agent sees repeats it. One process an agent feeds several messages can still answer the question it was shown; that is a known limit. When messages replayed after your answer came from more than one run of the session, the agent is told to confirm them with you first. The answer is also recorded in the repository as `.ai-agent-toolkit/governance.json`, which Toolkit keeps out of git with a `.gitignore` inside that folder; Toolkit never edits your root `.gitignore`. That copy grants nothing by itself: the hook checks it against your user-state files and rewrites it when it is missing or wrong, and a copy that cannot be written never holds a decided repository. Codex setup names all four hooks to trust in `/hooks`. Each session start says the folder's state.
- **A damaged decisions file has a way out:** when your governance decisions file cannot be read, every hold, the session line, `status` and `check` name the file, and `toolkit-governance.cjs repair` in your own terminal moves it aside (kept next to the original) after you type yes, so Toolkit can ask about each repository again.
- **github.com means github.com:** github.com, ssh.github.com and SSH aliases such as `github-work` count; a GitHub Enterprise server does not, and gets the not-on-github.com notice. The governance state, the reconciler and `migrate` share this one test.
- **Limits:** Claude Code cloud sessions are not gated, because they keep no registry. On Codex, a hook that crashes or times out lets the message through, because Codex has no fail-closed setting for hooks. Codex also runs the new hooks only after you trust them in `/hooks`.
- **Force pushes and skipped checks:** the guard that refuses them now also covers an ENABLED repository whose governed block has not landed yet.
- **Helper launches follow the state:** the helper hooks on both hosts treat a repository as governed only when its state is ENABLED with the binding, or when a Toolkit launcher started the session.
- **Who may launch a helper:** in gate work, the G0 or G1 lead; outside gate work, the main session, for a bounded task on the route its installed helper file sets, with no admission. The global rules, both helper files and both hosts' hooks now say the same thing, so a one-off request such as "launch a toolkit-g0-helper to list the top-level folders" works the same in Codex Desktop, the Codex CLI and Claude Code.

### Executor checkpoints and host contract

- **Gate assignments:** only the appointed controller writes programme state. It assigns each gate to an executor with `assign --issue <n> --role G0|G1|G2 --assignment <id>`; a live assignment refuses another one unless `--supersede --reason` interrupts it. `reopen` and `interrupt` take a reason. Executors no longer claim gates.
- **Executor checkpoints:** an assigned executor runs `bind` once with its own session ID and then writes only its own checkpoint journal in the private store: branch, head, tree, dirty flag, ahead and behind, its route read-back and any `toolkit-return` block in its final message. A new turn-end (`Stop`) hook in both plugins refreshes the journal after each turn. It returns at once for any session that has not bound, never blocks a turn, prints nothing and records failures locally. Codex asks you to trust the new hook in `/hooks`.
- **Reconcile reads journals:** the controller's `reconcile --apply --controller` moves an assigned gate to `ACTIVE` when its journal appears and to `SUBMITTED` when a return is captured. A journal from an old assignment is reported once as `STALE_ASSIGNMENT`, and two sessions on one assignment hold that child with `DUPLICATE_SESSION`.
- **Returns:** the controller records a return from a thread or chat with `return --record <id> --assignment <id>` and decides with `return --consume <id> --verdict ACCEPT|REOPEN|WAITING_OWNER`. A G1 acceptance needs a G2 review passed at the live PR head.
- **Takeover proof:** a parent takeover needs `--takeover-record <comment id>`: the tool reads back a comment on the parent issue from the same account, with a decision ID, naming the current epoch and posted after the last state write. The replaced holder is refused from then on.
- **Host contract:** `repo/docs/HOST-CONTRACT.md` and its JSON twin record what custody needs from Claude Code and Codex: session identity, the turn-end hook rules, completion modes, duplicate-launch and handover checks, and honest limits.
- **Executors stay read-only:** a session a Toolkit launcher started (a gate or a pinned helper) never writes programme state, even with `--controller`. The turn-end hook writes nothing to the store once the repository's GitHub governance is off or its setup is not finished.
- **Clearer messages:** next actions addressed to the controller name `--controller`; a write without a session says it needs this session's own ID; an unsupported store kind names the supported one; whitespace-only values are refused.

### Generated CURRENT

- **CURRENT writes itself.** The parent's status section opens with a generated summary from the programme state: what is in progress (gate, PR, next action), what waits on the owner (a decision, a UAT or a blocker) and the next five queued tasks. Hand-written notes below it are kept as they are.

### Programme page: tags, retired and links

- **Comment traces by tag.** A comment's tag is its first line when its second line is `---`. Each page lists every comment per tag, with untagged comments under "Other comments"; tags are never combined. On overflow, tag lists move out largest first, each into its own index comment that carries the tag. The parent's list and a task's list stay separate.
- **RETIRED is its own status.** Retired tasks sort in their own group below COMPLETED and no longer show as completed.
- **Parent > Child > PR links.** Every task page, and every open or draft PR for a task, opens with `Path: #<parent> > ... > #<task> > PR #<pr>`, kept current by the reconcile pass; merged and closed PRs are left alone.
- **Over-threshold pages are caught.** A page at or over the size threshold is re-planned even when nothing else changed, so its largest tag lists move out or it is held as `BODY_TOO_LARGE`.

### Projects skill and block fixes

- **Edited blocks keep only real edits.** When the project-instructions block was edited by hand, `toolkit-projects-instructions.cjs --place` now compares it with the block version its marker was written from (found in Toolkit's history by the marker's digest), so lines of an older block are no longer kept as your edits next to the new ones.
- **Projects keep themselves current.** Claude Projects controller skill 2026-10-24.2 (re-upload it; it replaces 2026-10-24.1 below). Toolkit is now the base layer of every project and the project builds on top: only text inside Toolkit markers, the Toolkit-made scheduled tasks, the format of fenced `toolkit-*` blocks and the binding and scheduled-tasks memory lines ever change. Project memory, the project's own instruction lines and its own tasks are never overwritten, and where a project line differs from the base, the project line wins. `setup-inventory.json` lists everything setup creates, how the daily check-in checks it and how it is brought current.
- **The daily check-in finds what is out of date, and the coordinator fixes it without asking.** It runs every day, weekends included, and its first line carries SKILL UPDATE, BLOCK OUTDATED, BINDING STALE or UNKNOWN, TOOLKIT CHANGED, MEMORY FORMAT, TASKS OUTDATED, NUDGE NOT ARMED and PLUGIN BEHIND. The project-instructions sync now applies itself: the coordinator saves the old instructions and reads the copy back, changes only the Toolkit block and the lines that repeat it, checks the result (restoring the copy if anything is off) and posts a note with a one-line undo. The block always sits at the top of the instructions; `toolkit-projects-instructions.cjs --check` reports `misplaced` when it does not and lists project lines that repeat block lines (`overlaps:`), and `--place` prints the instructions with the block moved to the top and every project line kept.
- **Scheduled task prompts come from Toolkit.** The daily check-in and hourly nudge are rendered by `toolkit-projects-tasks.cjs` from templates, named `<PROJECT>: Daily check-in` and `<PROJECT>: Hourly nudge`, and checked on every check-in. When Toolkit changes them, the coordinator swaps each task automatically: it saves the old one, creates the new one, test-fires it, deletes the old one only after the test run reports, and posts a note with an undo. Hand-written prompts move over once the same way, with their project-specific steps kept word for word. The project's own tasks are only reported on, and local or device tasks are never recreated or moved to the cloud. Trigger ids live only on the project's `SCHEDULED TASKS:` memory line, so recreating one task no longer means editing another.
- **The hourly nudge runs in its own home thread,** so it no longer posts a run card in project chat every hour. The home thread is never resolved, the daily check-in watches that the nudge ran in the last 65 minutes, and the thread and task are rebuilt once a week. The daily check-in stays a fresh session per run.
- **Threads close once their result is out, with no waiting period.** Threads never resolve themselves; the hourly pass resolves a thread as soon as its output is saved, its result has reached you in project chat (or you replied after it) and nothing is waiting on you. The nudge also catches results that were resolved before being relayed, and answers hidden in reply threads you closed; the coordinator posts a one-line pointer in project chat for any answer there that needs you.
- **Posts and setup.** The coordinator edits its own post only while it is still the latest message in that chat or thread, in the main project chat and reply threads alike; otherwise it posts again, answers a burst of your messages in one post, and always posts a new result, PR or question as a new post. Setup asks you for one model setting only, the coordinator's (strongest Opus, effort High). The block's attribution line keeps any attribution header the platform requires on PRs, and the binding line now records the Toolkit version.
- **Controller law no longer goes stale between launches.** Claude Projects controller skill 2026-10-24.1 (re-upload it). The coordinator keeps one binding line in project memory with the bound commit and the full `CONTROLLER.md` blob, and compares `main`'s blob with it before every launch, rebinding first when the law changed. The daily check-in and the hourly nudge now run the same check: a mismatch puts `BINDING STALE` on the report's first line, and a missing binding line or a failed read puts `BINDING UNKNOWN` there. Briefs name the bound commit and blob, and when a skill update changes what the check-in or nudge does, the coordinator updates those task prompts in the same turn. The block's law-order line now says bound by commit and blob, so the next instructions check reports the block as outdated.
- **Claude Projects controller skill 2026-10-23.18** (re-upload it). Toolkit no longer asks for feedback about Toolkit itself: the project-instructions block, the skill and the global rules drop their `TOOLKIT_FEEDBACK` rules. If you want such feedback, keep the rule in your own instructions, outside the Toolkit markers. The next instructions check reports the block as outdated, and the sync replaces it after your OK.
- **Sync dedupes and reads the settings itself.** When the block is added or replaced, the coordinator also removes the lines outside the markers that the block now fully covers and trims the repeated part of lines that partly repeat it, in the same change and under the same OK; project-specific text and anything that differs stays. Threads can't read project settings, so the coordinator reads them and runs the check itself or hands a thread the exact text.
- **Briefs name sibling PRs.** A G0 lists the open sibling PRs it checked for overlap, and the G1 brief requires a re-check against them before building.

### claude.ai account copy check

- **The Claude Code install check reports a stale claude.ai account copy of Toolkit.** The Claude desktop app runs the copy from your claude.ai account, and only claude.ai updates it (from main). Setup and each Claude Code session start now read that copy's version from the app's local plugin folder and, when it is older than the Toolkit on this computer, say so with the fix: check that Sync automatically is on for the ai-agent-toolkit marketplace in claude.ai, or remove that marketplace and add it again. Read only: Toolkit never changes the account copy, reports no ids or paths, and the notice blocks nothing.

### Programme page and state read-back

- **The Programme Graph replaces the hand-kept Programme index.** It sits below the status section (the binding's new `projection`: `replace_section` "Programme index", `after_section` "CURRENT"), and child status blocks move under the title and the current-direction note. A block at the very top moves once.
- **Seven columns, sorted by class then completion.** `Task | Child # | PR # | Class | Status | Lane | Task Description`, with classes `CORE`, `HARDENING`, `LATER` and statuses `QUEUED`, `IN PROGRESS`, `COMPLETED`, `RETIRED` (retired tasks have their own status; `OPTIONAL` shows as `LATER`; a planned task with an open PR shows as in progress). Rows sort `CORE`, `HARDENING`, `LATER`, then `COMPLETED` by completion time with the latest last; nested children sort like any row, and native sub-issues follow the same order. The catalogue gains `name` and `description`, and child state gains `completed_at` (filled once from the issue close time, or set by the controller).
- **Every body lists every comment.** A generated comment trace closes each catalogued body: one line per comment with date, record, summary and link, marked `SUPERSEDES=` or "superseded by", under the rule that the body comes first and the latest comment wins. When the body would overflow, the whole list moves into one new index comment and the body keeps its link, repeating as comments grow.
- **Trace audit and repair.** The decision-trace audit fails on a superseded record left unmarked; reconcile reports `TRACE_STALE`, `TRACE_UNLINKED` and `TRACE_SUPERSEDED_UNMARKED`; `--repair` writes lines in the same shape, plus topic tags from a decision ledger with `--ledger`.
- **Untracked PRs are flagged.** `PR_UNTRACKED` (report only) names an open PR that says `Refs #n` (or Completes, Closes, Fixes, Resolves) for an open task whose state records no PR or branch.
- **State writes read back at the commit they created.** GitHub can serve the previous version of a file on a branch read made right after a write, which stopped the first programme apply with `STATE_READBACK_MISMATCH` although the stored copy was correct. The store now reads each write back at the commit the write returned and takes the next compare-and-swap sha from the write itself.
### Setup self-update

- **Fix: setup no longer runs old code after updating itself.** When setup fast-forwards the Toolkit copy it is running from and the update changes setup's own scripts or the Toolkit version, it now stops right there, before any plugin, settings or config step, says so under `## Setup updated itself`, and asks for one more run (exit code 24). Before, the rest of the run kept using the scripts it had loaded before the update, so a just-shipped setup message could still read "diagnostics withheld". The setup skill reruns the same command straight away.

### Personal-data guard

- **Personal-data guard.** `secure-ci-cd` now ships `scripts/personal-data-guard.cjs`, a zero-dependency check for email addresses, phone numbers (with a `+` country code, or Singapore numbers written as 65 and eight digits) and WhatsApp number links. It reads file content, including the text of Word, Excel, PowerPoint and PDF files, plus file names, commit and tag messages, branch names and pull request titles and bodies, after folding Unicode spaces, dashes, zero-width and direction marks, full-width digits, and percent or HTML-entity encodings. In CI and range checks, a change cannot switch off checks for itself: the base commit's settings apply until it is merged. Only content a change introduces is checked, every commit of a range is checked, and a merge is not blamed for lines from its other parent. Output names the place, class and rule, never the value, part of it or a hash of it. Any error that stops a complete scan fails. Images, legacy Office files and archives block unless the config lists them with a reason, and every run prints what it did not scan.
- **Hooks and CI for any repository.** `scripts/install-personal-data-guard.cjs` installs it on the owner's opt-in: a copy with a managed version and hash header, the config `.github/personal-data-guard.json` (the owner chooses whether author and committer addresses are scanned; public role addresses can be allowed; other exceptions need a line-level reason marker), `pre-commit`, `commit-msg` and `pre-push` hooks in the folder git really uses (`core.hooksPath` included, an existing hook kept and run after it), and with `--workflow` a CI job that checks every pull request and every branch push. `--check` reports drift. The repository-agent-rules install offers it.
- **Toolkit checks itself.** A new `personal-data` job in `validate.yml` runs on every pull request and every push to `main`, and the `validate` job waits for it, so the existing required check covers it.
- **Privacy rules for every repository.** A new `privacy-safe-checks.md` playbook: reserved fake values in fixtures, acquisition before projection, hashing where the data lives, synthetic baselines, no echo of matched data, and how to review a range. `safety-gates.md` gains the pushed-by-mistake steps: pushed to a public repository means public, agents never force-push to hide it, and the GitHub removal route is the owner's call.
- **Agents cannot skip the checks.** In a Toolkit-governed or personal-data-guarded repository, the Claude Code and Codex hooks refuse an agent's `git commit -n` or `--no-verify`, `git push --no-verify`, and a changed `core.hooksPath` (`git -c`, `--config-env` or `git config`), including inside `bash -c` and `pwsh -Command`. A person, a script or an alias can still skip local hooks, so CI stays the backstop.
- **No force pushes from agents.** The same hooks refuse `git push --force`, `-f`, `--force-with-lease`, `--mirror` and `+refspec` in governed and guarded repositories and to evidence stores (`TRANSPORT-*` repositories). The personal-data guard's `ci` and `range` modes stop on a shallow clone instead of reading its cut-off history as a rewrite, and `safety-gates.md` says to fetch full history before concluding that history was rewritten.
- **Rules:** G2 in governed repositories scans every commit, title and body of a pull request for personal data and checks where a computation ran before accepting that data stayed in place.
- **Names-only key listing proven.** New tests show that a synthetic value stored in Windows Credential Manager never crosses the `toolkit env` listing child's output, including malformed, partial and failing answers.

### Setup fixes

- **Claude Code setup no longer asks about Codex's instruction limit.** That question is Codex-only now; Claude Code setup keeps whatever choice is stored.
- **Clearer Claude Code rows.** The plugin row says setup checks the plugin after you answer and installs or refreshes it only if needed. The settings row recommends keeping them when all four are already set, and otherwise sets only the values that are not set yet.
- **Codex sandbox.** On Codex the setup skill asks up front to run setup outside the sandbox, because setup writes the managed checkout, `~/.codex` and `~/.ai-agent-toolkit`. A git failure with exit code 128 now says to run setup outside the Codex sandbox.
- The "explain" example in the bank names question 1.2, which every bank has.
- **Codex on Windows now really stops a held message or a refused tool call.** Before, it showed a hook failure and carried on. Rerun `setup toolkit` in Codex, then trust the updated hooks in `/hooks`.

## 3.9.1 (controller sweep, promises and the Projects instructions block)

Planned as 3.7.2; numbered 3.9.1 because it ships after 3.9.0.

- **Setup prompts:** at the one-question-at-a-time prompts, typing "all recommended" applies the displayed recommendation to that question and every remaining one (Enter still takes one recommendation). When Codex's Toolkit plugin is registered to a different Toolkit copy, setup now says so, says Codex's Toolkit plugin was not changed, and prints the one command that approves the switch, instead of "diagnostics withheld". A refused Codex downgrade says which versions conflict and that Codex's Toolkit plugin was not changed. When the configured Toolkit source checkout has uncommitted changes, the update report names it, says startup updates stay skipped until it is clean, and no longer promises a retry that cannot succeed.
- **Issues close only after their PR merged and the owner's UAT passed**, with any remainder moved to a linked follow-up first (`Closes`/`Fixes` only when UAT has already passed). **User-facing text describes current behaviour only**: versions, release qualifiers and roadmap labels go in changelogs and records. Claude Projects controller skill: the owner's post format applies to every project-chat post, quick replies included; a follow-up result edits your earlier post only while it is still the latest message there, with no later message from anyone including the user, otherwise (or when the user must act) it is a new post; and the default idle window before a finished thread is resolved is 2 days. The daily check-in also compares the claude.ai account copy of the Toolkit plugin with the default branch and reports a copy more than a day behind, with the fix (remove and re-add the account marketplace with Sync automatically on).

- **Fix: Codex setup no longer breaks Codex.** "All recommended" wrote `agents.max_threads = 0` on Codex V1 (`multi_agent`), and Codex then refused to start any turn ("agents.max_concurrent_threads_per_session must be at least 1"). The recommended helper capacity is now one helper, so G0 and G1 can start helpers. On V1 Toolkit writes the helper count (Codex does not count the main thread, per its config reference) and never below 1; "no helpers" is not offered there because Codex cannot express it. A Toolkit block that already holds 0 is offered for repair. After any Toolkit write to Codex's `config.toml`, Codex itself is asked to load the file; if it refuses the file, Toolkit puts the backup back and says so; a slow start or a failure unrelated to the file is reported as not verified and the write stays. Claude Code settings writes are read back, parsed and rolled back the same way. The "config changed" pause now says that `config.toml` changed on disk after setup read it, that nothing was written, and to close Codex and run setup again.
- **Skill metadata:** `api` is removed from every skill's `policy.products` (Codex accepts only `chatgpt`, `codex` and `atlas`), and a test enforces the list.
- **Host config writes rule** ([playbook](agent-playbooks/host-config-writes.md)): value limits come from the host's cited docs or source and tests derive from them; the host must load what Toolkit wrote, with automatic rollback; G1 UAT runs "all recommended", restarts the real host and completes one turn, for Codex and Claude Code; G2 checks all three.
- **Invariant models before building**, in the global rules, the governed block and a new portable `invariant-models.md` playbook: features that touch authority, custody, state machines or host configuration start from a written model of who may do what in which state and a closure test matrix (command x state x role, or config key x host limit), tested table-driven and reviewed against; a missing path reopens the matrix. Size caps for `CONTROLLER.md` (19,000) and the global block (17,200) rose for the new rules; the combined Codex limit check is unchanged.
- **Source watch works again.** `review-state.json` records are back in order (an out-of-order record made every scheduled notifier run fail), and the validator now parses the file the way the notifier does. ui-ux-pro-max keeps its pin; the review through `d14efff` is recorded as no action (its new CVEs are in files Toolkit does not use).

- **Promises are checked, not remembered.** `CONTROLLER.md` now says every "I'll ..." to the owner goes into the controller's promise list (id, action, trigger, status), follow-ups travel in the briefs of the sessions whose merge, review PASS or release triggers them, and those sessions end with a checklist. New `repo/scripts/toolkit-promise-check.cjs --list <file>` checks the list (JSON, or one `toolkit-promises` block in a Markdown file such as project memory) against merged PRs, PASS files and shipped versions, and exits 1 with an `Overdue promise:` line when a trigger has happened but the promise is still open. It works for Claude Projects, Codex and terminal controllers.
- **Run standard for every controller.** Gates (G0, G1, G2) run as a fresh session in the controller's own harness: a project thread or Remote Control session in Claude Projects, a new session of the same tool for Claude Code or Codex. The session's own start record proves its model and effort, never a headless run. Subagents are helpers inside a gate only, with their model and effort pinned in the agent file and confirmed from the run log; nested helpers need the host's spawn depth at 2 or more. The coordinator and non-gate threads never take over a gate's verdict.
- **Scratch goes first in the repo's gitignored `.tmp/`**, then a folder under your user profile only when an outside path is needed, never a drive root, and is deleted as soon as its report or evidence is recorded (worktrees through `git worktree remove` and `git worktree prune`). The global rules let an agent delete scratch it created in the same task without asking, never the only copy of evidence, your data or anything it did not create.
- **Feedback is input, not spec.** Task intake vets every feedback item against current `main` and rules and records accept, downgrade or reject with a reason before slotting it. Routines and executors never end a post with a question unless you must act.
- **G2's supported matrix starts from the supported-OS policy** (the README `Supported OS:` line: Windows only, Linux only as the CI and cloud build machine). Tests that existed only for macOS or FreeBSD support are trimmed; the tests proving that setup and `toolkit env` stop on other computers stay.
- **Claude Projects controller skill 2026-10-23.17** (re-upload it). Project instructions now carry a Toolkit-managed, versioned block that `repo/scripts/toolkit-projects-instructions.cjs --render` prints and `--check` compares (current, outdated, edited, missing, or declined); the coordinator replaces it only after your OK, flags edits inside it, and never re-offers a version you declined. The hourly nudge is the full sweep: every unresolved thread and project-chat post, stale labels, resolve candidates only once output is durably recorded, finished Remote Control sessions, overdue promises, and one reminder listing every item still waiting on you. Scheduled tasks run as a fresh session per run on the cheapest model and effort that does the job, write their report to a file, send a short capped message with retry and resolve their own thread. The "raise a G2 thread's effort and review in the thread" guidance is gone.
- **Attribution check follow-ups.** `--trailer "Co-Authored-By=Claude ..."` and `Claude-Session=` are caught; `(git commit -F msg.txt)` and bundled options such as `-sF msg.txt` are read; file options are capped at 64 per command and each file is read once, so very long `-C` paths and repeated options stay fast.
- **Setup question bank:** in the terminal each other choice is on its own line instead of joined with semicolons; the chat bank stays one table per section. After the questions there is one reply line, and the setup skill stops there with no summary until setup finishes.

## 3.9.0 (programme state and reconciler)

- **State documents:** one private JSON document per programme outcome plus one for the parent, kept in a private store (`store.kind` `github`: `weijunswj/TRANSPORT-ai-agent-toolkit` under `state/weijunswj/ai-agent-toolkit/` for Toolkit) and bound by the new `.github/toolkit-programme.json`. Writes use compare-and-swap with readback and never write unchanged state; a fence epoch refuses stale writers after a takeover; gate returns are consumed by return ID, so reopen, resubmit and accept work in one session. Only the controller (the parent's holder) accepts a return or records UAT, review or completion; UAT and review must name the head they apply to; secret-shaped values are refused anywhere in a document. Schemas are in `repo/contracts/programme-state/`.
- **Reconcile pass:** `skills/github-program-reconciler/scripts/programme.cjs reconcile` dry-runs by default and, with `--apply`, attaches, reparents and reorders native sub-issues (fewest moves), tracks each PR's head and required checks at that head (never `GREEN` when a check is missing, pending, skipped or off-head, or none is required), and keeps a generated state block in the parent and each child body, rendered from the same revisions. A running pass re-reads the fence before every write, so a takeover stops it at the next effect. Every GitHub change writes an intent first and is read back; an interrupted pass is settled by readback, never replayed. Bodies change only between their markers, a body edited mid-pass is left alone, and a body that would reach 60,000 characters is refused. It never closes, deletes or merges.
- **Outcome order and close list:** outcomes sort by class (`CORE`, `HARDENING`, `LATER`, `OPTIONAL`, `COMPLETED`, `RETIRED`), then order within the class and issue number, in rendered rows and native sub-issues. `READY_TO_CLOSE` lists open issues with merged PRs and green required checks at the head, including the current gate, UAT and review states, gate acceptance and completion acceptance (G1 or later, retired with its latest return consumed as ACCEPT); the controller decides, and nothing is closed automatically.
- **Skill and scope:** `github-program-reconciler` loads on its own at significant events, including when the binding is added. Any session may run the dry-run reconcile or show and report it. Only the appointed controller writes programme state: it holds the parent document and runs every writing command itself, including gates, returns, UAT, review and completion. Executors (G0, G1, G2) and helpers never write. Every write needs `--controller`, and every write except creating the parent and a deliberate parent takeover comes from the session holding the parent document; a controller stopped by a takeover stops and reports to the owner. The reconciler, its state documents, managed blocks and sub-issue links act only where `.github/toolkit-programme.json` exists; every `programme.cjs` command refuses without it. Toolkit-governed rules (the `TOOLKIT-GOVERNED-RULES` block in `AGENTS.md`) and their issue records are unchanged. Company or third-party repositories without that block get no governed issue writes, only coding-governance gates, subagents and portable skills; global rules still apply, including PRs after requested edits and task issues when the user asks to add one. The reconciler supports github.com only and a `kind: github` state store. The separate decision-trace audit remains read-only. The private evidence store may use any backend and is separate from the state store.

## 3.8.0 (CI and test speed)

- **Every pull request now runs the tests on Windows too.** The suite runs in shards, two on Linux and four on Windows, side by side. A final `validate` job runs the repository checks and then proves from the shard summaries that each system ran every test file once with no failure; a failed, cancelled or skipped shard fails it. A pull request takes about 2 to 3 minutes; the single Linux job took 3.5 to 4 and never ran the 35 Windows-only tests (#465).
- **One test runner, locally and in CI.** `npm test` runs every file, `npm run test:changed` runs the files your change affects, and CI runs one shard each. Every run gets its own scratch temp folder, under `%USERPROFILE%\t` for local runs or under the runner's own temp folder in CI, set for every child process, never at a drive root and never an 8.3 short name, and removed when the run finishes, also when tests fail. The next run removes a folder left by an interrupted run once it is more than a day old. The shard list is `repo/contracts/ci/test-shards.json`; a new test file always runs in a shard.
- **A drift guard** pins the test steps in `validate.yml` and refuses narrowed file lists, test filters, `if: false`, masked exit codes, `continue-on-error`, matrix edits and a final job that does not wait for every shard.
- **Windows failures fixed by cause**, none skipped: tests that read CRLF checkouts as LF, source-watch tests that handed Git Bash a path it could not use, a launcher test that found the runner's own Docker, and `CLAUDE.md` checked out with CRLF.
- **Faster:** the validator runs in about half the time (it reads the topology policy once), and the slowest test files are split so they run in parallel, with the same tests.
- **Removed:** the manual-only `validate-toolkit.yml` and the separate `env-store.yml` workflows; Validate runs both of their checks on every change.
- **For every repository:** a new `fast-tests-and-sharding.md` playbook, a governed rule that asks for before-and-after measurement and a per-file budget, and a `secure-ci-cd` change that asks for commit-SHA action pins and sharded tests with one aggregate required check. Toolkit's own per-file budget check, `repo/scripts/check-test-durations.cjs`, only reports until a budget is set.

## 3.7.1 (toolkit env comments)

- **The `toolkit env edit` file keeps accepted comment and section lines.** The env record stores key names without assignment values, accepted comments verbatim and blank lines, and shows them in the same place next time; new keys come after them. `apply` refuses suspicious comments by line number only. Its duplicate-key and value-too-long messages also no longer name the key. `toolkit env remove` drops the name from the layout.
- **`import-codex-env` and `retire-codex-env` keep the comment lines** from `~/.codex/.env` when Toolkit has no layout yet, so they survive the file being retired. Retire now says when its backup is also the only copy of some comment lines.

- **Stricter comment screen.** Comments over 200 characters are refused before screening. The screen checks `NAME=value` assignments with non-empty values other than `<unchanged>`, common token prefixes, opaque runs of at least 24 characters containing letters or digits, and hidden controls. NFKC catches look-alikes it maps to `=`, such as fullwidth equals, not every look-alike or assignment syntax. Repeated equals are decoration; decorated headings, empty or unchanged commented-out keys and Unicode headings can be kept. HTTP(S) URLs and file paths ending in an extension are screened component by component for opaque runs. Zero-width joiners are allowed between emoji pictographs, with optional variation selectors or skin-tone modifiers before the joiner; other hidden controls are refused. Stored layouts are checked again before use or writes, with errors identifying positions in the manifest's `layout` list. This is a conservative screen, not a proof: never put a password, key or token in a comment. See [Toolkit Env](TOOLKIT-ENV.md#what-it-protects-and-what-it-does-not).
- **3.7.0 review follow-ups.** The attribution check screens the whole text of commit and PR commands, including wrappers, substitutions and here-documents. Its file parser tokenises quoted separators and Bash/PowerShell line continuations, skips git global-option values and composes repeated `-C` folders only for files in that git command. Unpaired files are also checked in the base folder; `gh` body files use that folder. Command detection is linear, each git command is limited to 64 `-C` options, and commands over 1,048,576 characters are refused. A quoted PATH entry (`"C:\Program Files\Git\cmd"`) counts when setup looks for git. Without Antigravity consent, n8n copies an earlier build left there are removed and reported separately from retired skills. The Antigravity question says the n8n skills come along. `explain` replaces `--execute` with `--plan --explain`. Claude Projects controller skill 2026-10-23.10 (re-upload it).

## 3.7.0 (setup and hooks)

- **Review fixes:** every git command setup and the bridge start comes from PATH by full path, so a `git.exe` in the opened folder never runs; the local clone step also works when setup hands off to the managed copy. The attribution check also covers Claude Code's PowerShell tool and `gh pr merge`. A failed settings write leaves no "set by Toolkit" record. The n8n skills go into Antigravity only when you keep Toolkit's skills there, and removing those removes the n8n copies too. Skill copies prune retired skills and never act on a malformed ledger entry.
- **Compact question bank** (#486). The bank is one table per section: each row shows what is true now, the recommended choice and its effect, and the other choices. Say "explain 1.5" (or run setup with `--explain 1.5`) for the full text of one question; the reference document keeps the full text. A new test checks that no question, default, "all recommended" answer or flag can turn on any merge.
- **Claude Projects controller skill 2026-10-23.9:** another project edits the uploaded copy only at your request, and project setup now also creates a recurring hourly stalled-work nudge (read-only, reports to the coordinator, pings you only when something needs you). The nudge reviews every open thread and is the only place threads get resolved. It replaces the one-shot active-work reminder. Upload the new file to claude.ai after this merges.
- **Commands you paste work in PowerShell.** Printed and documented `node` commands use `"$env:USERPROFILE\..."` instead of the cmd-only `"%USERPROFILE%\..."`.
- **Antigravity copy question is back** (#472). When Antigravity is installed, setup asks "Copy Toolkit's skills into Antigravity?" (opt-in). Choosing it copies the portable skills into `~/.gemini/config/skills` and keeps Toolkit's copies current; a later answer removes only Toolkit's copies. The per-workspace bridge copy stays.
- **Windows only in setup.** Setup stops before any step on a computer that is not Windows (Linux runs only as a CI build machine), and `toolkit env` loses the Linux key store. The install check builds the key store only when it needs it, so it skips `toolkit env` on a computer without one (#532).
- **Recommended Claude Code settings.** New setup question "Use Toolkit's recommended Claude Code settings?" sets four values in `~/.claude/settings.json`: `attribution: false`, `crossSessionInbound: "accept"`, `switchModelsOnFlag: false`, and read `AGENTS.md` as well as `CLAUDE.md`. A value you set yourself is never changed; turning it off removes only what Toolkit set.
- **No AI attribution.** Claude Code and Codex refuse a `git commit` or `gh pr create`/`edit` that carries a Co-Authored-By trailer naming Claude, a Claude-Session trailer, a claude.ai session link or a "Generated with Claude Code" footer.
- **Codex hooks on Windows** now use Codex's own `commandWindows`: a full PowerShell path and a `.ps1` launcher, so neither PowerShell nor `cmd.exe` runs a `node` or `powershell` file planted in the folder you open.
- **New session, not restart:** the install check says "new session needed" (start a new Claude Code session and close older ones), and Codex users are told to open `/hooks` and trust the updated Toolkit hooks.
- **Your local clone:** when setup runs from your own clone of Toolkit and it is clean and on `main`, setup fast-forwards it; otherwise it says why it did not. It never resets, forces, stashes or switches branches.
- **Codex refresh report** no longer says "refresh failed" after a successful update across a version change; it says "Codex plugin updated to <version>. It takes effect in your next Codex session."
- **Official n8n skills** ship as plain skill folders: the 15 folders of `n8n-io/skills` at a pinned commit, reviewed (Apache-2.0) and copied unchanged by setup into Claude Code's or Codex's skills folder and Antigravity's when it is installed. Your own copies are never changed; `toolkit-n8n-official-skills.cjs --remove` removes only Toolkit's. No plugin, hook or script comes along. After a good copy, setup turns off the `n8n-skills@n8n-io` plugin in Claude Code so the skills do not load twice; in Codex it says how. Older copies you keep (names without `-official`, or in Antigravity's older skills folder) are reported, never deleted.
- **Helper settings changed mid-session:** a Toolkit helper whose file was rewritten after the session started is refused with "Start a new session to use them."
- **Removed:** the n8n Skills plugin hook repair, and the rule-refresh PR auto-merge setup question; refresh PRs always stop for you to merge.

## 3.6.0 (instructions, README and packaging)

- **Windows only.** Toolkit supports Windows 10 and 11 computers. The README says so on its first line, the validator keeps that line there, and setup docs drop the POSIX commands and `$HOME` paths. Linux stays for CI, cloud agent sessions and the remote servers some skills manage (#532).
- **A short README.** The front page now covers what Toolkit is, install, update, remove, the skills and where the docs live; the detail moved to [How To Use](HOW-TO-USE.md).
- **`CLAUDE.md` is one line, `@AGENTS.md`.** The shim has no markers; the sync and the session-start check recognise it by its content, and an old marked shim reads as stale. **`GEMINI.md` is gone**: Antigravity reads `AGENTS.md` itself. `repository-agent-rules` removes an old Toolkit `GEMINI.md` shim on refresh and never touches anyone else's.
- **Global rules:** your own instructions rank with your current request; a shorter line for reading `AGENTS.md`; no AI attribution in commits or PRs; never create files at a drive root; and a task-intake rule (find the owning issue, else add a native sub-issue and read it back). The block stays inside its 16,500-byte budget (16,484).
- **`CONTROLLER.md`:** the same task-intake rule; the owner's own custom instructions and the Projects skill at the top of the order; and the owner's standing rules: only merges, deletions, real keys and irreversible steps need the owner's OK, and agents fully manage evidence (transport) stores on any backend, with the secret scan and the sole-copy rule kept. The global floor's opening sentence and the governed evidence line now carry that one exception, and both `safety-gates.md` playbooks point at it. To stay in budget, Tool Preference no longer offers to remove unused connectors.
- **Claude Projects controller skill** now lives in the repo at `repo/contracts/claude-projects/web-controller-projects/SKILL.md` (version 2026-10-23.7), outside `skills/` so no plugin offers it. You upload it to claude.ai yourself after a merge that changes it. You or another project may edit the uploaded copy directly; a coordinator brings those edits into Toolkit before the next upload.
- **Packaging:** the Skill Safety Matrix has a Packaging table that marks each skill portable or internal. The Antigravity copy now leaves out the four Toolkit-only skills (`controller-bootstrap`, `github-program-reconciler`, `toolkit-env`, `toolkit-setup`), and the validator keeps the table and the copier in step (#424).
- **This repository** tracks a `.claude/settings.json` that allows WebFetch and WebSearch here only.

## 3.5.0 (keys and tokens)

- **`toolkit env`:** one place for the API keys and tokens your coding apps use, kept in the computer's own credential store (Windows Credential Manager on this PC only, or the Linux Secret Service, with built-in tools only and no fallback file; macOS is not supported). `status` shows names only; `edit` opens a private Notepad file and `apply` saves it; `set`, `remove` (after a yes/no naming the key), `run --names A,B -- <tool>`, and `header` for the apps. See [Toolkit Env](TOOLKIT-ENV.md).
- **Apps read keys at use time:** `connect SERVER --name NAME` points a Claude Code MCP entry (`headersHelper`, through the `claude mcp` command) and a Codex MCP entry (`http_headers_helper`, removing `bearer_token_env_var`) at the store, with a preview, a yes/no and a backup; `revoke --feeders` puts them back. OpenCode has a reserved slot.
- **Moving off `~/.codex/.env`:** `import-codex-env` copies its keys into the store with a read-back check and leaves the file alone; `retire-codex-env`, which you run yourself, moves it into a private backup once nothing needs it.
- **Skill and checks:** a new `toolkit-env` skill routes "edit my env", "what keys do I have" and similar requests in every app, one global-rules line points to it, and the install check reports missing keys, changed entries and entries still on the old `~/.codex/.env` helper, by name only. A new CI job runs the store tests on Windows.

## 3.4.0 (rules and records)

- **Two instruction layers.** Generic rules now live in one global block (`repo/contracts/agent-rules/global-rules.md`) that setup installs into `~/.claude/CLAUDE.md` and `~/.codex/AGENTS.md` (and `~/.gemini/GEMINI.md` when enabled), refreshed at session start and checked by the install check. Repositories carry only the Toolkit-governed block (`toolkit-governed-rules.md`), which is also the opt-in. Root `AGENTS.md` dropped from 42.5 KB to under 14 KB, and a new setup question, "Raise Codex's instruction limit" (recommended yes), raises Codex's `project_doc_max_bytes` to 65536, because Codex desktop 26.1016 cut repository rules off at the 32 KiB default with the global block installed (open-source Codex does not count the user file; the owner's UAT showed the cut and the fix). The edit is checked with a real TOML parser, leaves 0 and higher values alone, sits inside Toolkit markers that keep the exact replaced line, is reported at every change, and is undone exactly on removal; setup and `--check` report the combined size.
- **Versioned, hashed markers** on every Toolkit insert (`BEGIN <NAME> v2 toolkit=<version> sha256=<12 hex>`). Refresh writes only between markers, keeps every other byte, restores hand-edited blocks with a backup, and `toolkit-global-rules.cjs --remove` removes the global block cleanly; the removal holds through session starts until `setup toolkit` installs again.
- **New global rules:** entry routing (ordinary task, ungoverned repository, substantial new project with no repository, governed repository, controller role), repository-wins precedence above a fixed safety floor, merge only after the owner's OK on external effects, tool preference order, model safety flags, fast-forward after merge, parallel builders on disjoint files, and an installed-result check before UAT. The hand-written "Toolkit Controller Bootstrap" content is folded in; setup reports the now-duplicate section and never edits it.
- **New governed rules:** release plan and one PR per lane, finish-fast batching, fast tests, decision traces (with the new read-only `github-program-reconciler` trace audit), short-plus-full SHA links, takeover records, session folders are never custody, a compact repo map, an authorised-context note, and route proof by the launched session's own metadata with effort pinned at launch.
- **Controller and docs:** `repo/CONTROLLER.md` shortened with every rule kept or moved to the governed block, plus the takeover record and host-neutral route proof; `repo/ARCHITECTURE.md` is now a compact repo map checked by a test; `controller-bootstrap` rebound to the current sources; stale contract references fixed in the skill safety matrix and reconciler skill.
- **Helpers:** G0 and G1 helper turn caps raised to 50 and 60.
- **Removed:** the three manual global templates (`AGENTS/CLAUDE/GEMINI.template.md`) and their generator, older marker spellings, the stale "one pending owner question" stack-selection text, and the source-of-truth block in root `AGENTS.md` (still in the README).
