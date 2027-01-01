# How To Use

This repo is a reusable toolkit for AI-agent work. It gives humans and agents a stable place to find canonical skills, machine contracts, provenance records, and maintenance scripts.

## Find Canonical Material

- `skills/<skill-name>/` is the complete copyable skill unit.
- `repo/contracts/` contains schemas, policies, fixtures, templates, agent-rule inputs, and the Toolkit Local Bridge package contract.
- `repo/scripts/` contains deterministic maintenance and runtime helpers.
- `repo/tests/` contains focused contract and runtime tests.
- `repo/source-watch/provenance/` contains the two active third-party source locks.

To refresh the two retained managed instruction surfaces:

```bash
node repo/scripts/sync-agent-instruction-shims.cjs --write
node repo/scripts/sync-agent-instruction-shims.cjs --check
node repo/scripts/sync-repo-doc-contract.cjs --write
node repo/scripts/sync-repo-doc-contract.cjs --check
```

To inspect source update status:

```bash
node repo/scripts/watch-project-sources.cjs
```

To run the same active third-party commit drift check used by the scheduled PR notifier:

```bash
node repo/scripts/check-project-source-updates.cjs
```

Retired internal sources are provenance-only, not active update targets. Third-party active sources require manual review. The scheduled source-watch PR is a notification only; it must not copy upstream files, update SOURCE-LOCK pins, update advisory records, or change toolkit components. Host-harness capability drift reviews live under [repo/source-watch/](../source-watch/) and can only recommend separate evidence-backed PRs.

## Install Toolkit Skills

### Native Toolkit Setup

For normal human setup, keep the journey short:

1. Pull or update this Toolkit repo from `weijunswj/ai-agent-toolkit`.
2. In Codex or Claude Code, open the repo and say `setup toolkit`, `refresh toolkit`, or plain `refresh` while the conversation is clearly about Toolkit setup/update state. Agents must run the one-question-bank setup journey from the managed checkout instead of stopping after plugin verification or using the active repo worktree as the canonical source. The agent runs the managed script by its resolved full path, `node "<home folder>/.ai-agent-toolkit/source/ai-agent-toolkit/repo/scripts/setup-toolkit.cjs" --execute --profile auto-main`, with the real home folder written in forward slashes and no environment variables, so the line starts the same way in PowerShell and `cmd.exe`; Claude Code appends `--host claude-code`; Codex never adds `--host`, and setup stops before any question if the two do not match the app that started it. `setup toolkit` always shows the questions. `refresh toolkit` updates Toolkit and keeps all your current answers with no questions, as long as the questions are the same as the last ones you answered on this computer; a new or different question brings the questions back.
3. Setup is handled by the root agent alone and must not spawn subagents for instructions, state, choices, or validation. In chat, the complete compact bank must be visible in the same response as any recommended-default shortcut; hidden command output or a summary does not count. Managed delegation uses one execution with an explicit child/parent visibility acknowledgement; missing, partial, duplicate, misordered, or wrong-stream bank output blocks approval and writes without retry. Do not rerun with `--yes-recommended` unless the user explicitly accepts the displayed recommendations.
4. **Toolkit will use a dedicated clean `main` checkout as the single update source. Active coding sessions may remain on PR branches, but plugin updates will not depend on those branches.**
5. The default managed checkout path is `%USERPROFILE%\.ai-agent-toolkit\source\ai-agent-toolkit`. Use `node repo/scripts/setup-toolkit.cjs --execute --profile auto-main` from the active repo only as bootstrap/fallback when the managed checkout script is missing, then hand off to the managed checkout script after it exists.
6. Let the host install, verify, or refresh its own Toolkit native plugin path, then run the lite setup validation.
7. If Codex installs or updates the plugin, manually approve the startup hook when Codex prompts.
8. Start a new session when setup says "new session needed" or ends with "Start a new session in ...": sessions already open keep using the old skill files. In the Codex app, open `/hooks` and trust the updated Toolkit hooks.
9. Keep native plugin installs host-local: Codex must not install/update Claude Code, and Claude Code must not install/update Codex.
10. Answer the complete setup wizard before any preference, target, or Codex configuration write. One semantic model drives chat, terminal, piped, flag, plan, JSON, summary, and execution modes, and rejects unexpected extra non-empty piped answers for every host before mutation. The normal Codex capacity recommendation is one helper in both Codex multi-agent modes, V1 (`multi_agent`) and V2 (`multi_agent_v2`). V1 refuses zero and keeps max_depth at 1. V2 keeps its existing formula and explicit root-only opt-out. Counts are memory backstops, never a strict launch profile or launch permission. Effective runtime details, exact keys, root-inclusive capacity arithmetic, backups, and restore commands appear only in a technical proposal. Structurally complete user-owned controls already matching the selected outcome are preserved byte-for-byte without `apply`, editor, backup, replacement, or Toolkit markers; different replaceable controls require one `apply` confirmation. Isolated malformed recognised Toolkit marker material may receive the same explicit proposal/`apply` transaction only when one regular active config, valid UTF-8/TOML, one effective explicit table, canonical Toolkit assignments, exact affected ranges, and no user or structural ambiguity are proven. Marker-only repair preserves compatible user-owned values; unknown/obsolete markers, mixed families, interleaved content, unsupported tables/topology, and stale proposals remain unchanged and fail closed. Unsupported child tables of V2 (`multi_agent_v2`), explicit false or non-boolean V2 enablement, and unknown or unsupported detection make no mutation. Current host paths without verified admission, medium effort, and child-only non-fast enforcement stay root-only. Codex Security never raises normal capacity automatically or relabels a sequential review as official Deep Scan.
11. The current wizard groups `Updates and reports`, `Computer performance`, and `Toolkit in your coding apps`. It reports dynamic totals, shows one quick index, numbers resolved questions contiguously, and letters choices deterministically, with Keep current always A wherever available. You reply `all recommended` or changed-only input such as `1.2=B, 3.1=B` in your own words, and the agent adds the displayed privacy-safe bank reference before passing it to setup, which accepts any letter case and optional hyphens in the reference, and spaces, hyphens, underscores or nothing between the answer's words; the reference prevents reinterpretation against another host, order, target set, recommendation, or choice bank. A live terminal offers one same-process concise-command stage, with Enter falling back to one-at-a-time questions and invalid input re-prompted. Empty or partial input never means all recommended. The Codex wizard shows a helper-capacity choice with one helper recommended. V1 explains why zero is unavailable; V2 allows an explicit root-only opt-out. The Claude wizard does not ask for capacity. Technical runtime, raw setting, backup, and restore details appear only when an explicit advanced repair choice requires a proposal.
12. The bridge writes into no other app. Antigravity uses the explicit portable skills copy in [Antigravity 2](#antigravity-2).
13. Meaningful update reports stay enabled by default. Each report starts with what happened and what to do, with a line to paste to your AI agent after a failure, and the technical details below. Action-required reports open automatically, once per problem, successful update/refresh/repair/sync reports remain closed, true no-ops create no report, and legacy all-report auto-open state migrates to this failure-only behavior. Toolkit-managed reports/logs older than 7 days are cleaned up best-effort from the Toolkit report/log directory.

Codex and Claude Code update Toolkit through their own native plugin systems:

- Codex updates Toolkit through the Codex native plugin system using [`.codex-plugin/plugin.json`](../../.codex-plugin/plugin.json).
- Claude Code updates Toolkit through the Claude Code native plugin system using [`.claude-plugin/plugin.json`](../../.claude-plugin/plugin.json).
- Codex does not install or update Claude Code.
- Claude Code does not install or update Codex.
- OpenCode is not a Toolkit bridge target; copy skill folders by hand as described below. Antigravity receives portable skills through an explicit copy only.

Detailed plugin verification and bridge command mechanics live in [Toolkit Local Bridge](TOOLKIT-LOCAL-BRIDGE.md).

### Commands You Can Type

Type one of these as your whole message in Codex or Claude Code. `toolkit cmd`, `toolkit command`, `toolkit setup`, `toolkit refresh`, `toolkit env`, `toolkit show env`, `toolkit governance`, `governance setup`, `turn off governance`, `toolkit governance off`, `controller takeover` and `toolkit memory tidy` are read by Toolkit's prompt hooks, and by `toolkit-commands.cjs`, which the Toolkit setup skill runs on your message, so the agent is told which action you asked for instead of guessing; Toolkit's skills read the others. They are read by intent: word order, a few plain synonyms (such as `update` for refresh, `keys` for env, `help` for cmd) and one small typo do not matter, so `governance refresh` opens the governance setup. A message close to more than one command, such as `toolkit setup env`, gets one question asking which to run, and nothing runs until you answer. `controller takeover` is read only as those two words. Typing `toolkit governance` again while a bank is open asks for it afresh; it never counts as your answer. If GitHub cannot be read even after a second try, you get one line asking you to type it again in a moment, never a status summary. A message with other words in it, or on more than one line, is ordinary text. Everything else is plain language: ask in your own words.

- `toolkit cmd` or `toolkit command`: show this list.
- `setup toolkit` or `toolkit setup`: set up Toolkit on this computer, or change your setup answers.
- `refresh toolkit` or `toolkit refresh`: update Toolkit on this computer to the newest version.
- `remove toolkit`: choose this app only or every app, see what Toolkit put there, then remove it after your OK, plugin included. See [Remove Toolkit from this computer](TOOLKIT-LOCAL-BRIDGE.md#remove-toolkit-from-this-computer).
- `toolkit memory tidy`: in a controller chat, compare this repository's Claude Code memory notes on this computer with the installed Toolkit. You get one table of only the notes and index lines proposed for removal or a rewrite (number, note, what changes, why), each removal of a note backed by the Toolkit text or the other note it repeats, with the number of its lines that go (for a repeat, the number the other note does not hold word for word), and one line that counts the rest; then, for the numbers you pick, exactly what would change, before anything does: a removed note is shown whole, and a rewritten note and the index show their changed lines, always with the headings and opening lines above them (a rule is never shown without its "Never"), so nothing goes unseen. Index lines that point at no note, second lines for one note and notes that repeat another are offered in the same table. If Toolkit updates part-way, the agent carries its earlier verdicts over and judges again only the ones whose evidence changed. "Keep everything" is always an answer, a backup of every folder it will change comes first (in `~/.ai-agent-toolkit/backups/memory-tidy`), a failure puts everything back, and the agent can put it back later too. Each removal is checked again at every later tidy and after each Toolkit update: if a later release drops or retires the Toolkit text that covered a removed note, or the sentence it was removed for is in no other note and no Toolkit file any more, you are told which note and what to do: the agent offers to put just that note back, or, when a different note now has its name, to compare the two by hand. Every removed note is checked, newest first, however many there are. Your own preference notes are only counted; one goes only if you name it. A note an agent saved to work around a bug names this repository's task that fixes it; once that task has closed, the agent checks whether this release has the fix: if it does, the note is in the table with that reason and goes only if you pick it, like any other; if not, it is counted among the notes that stay. It reads those tasks' states from GitHub; if that read fails it says so and flags nothing. The agent is also shown each note that names an earlier controller, a different lane count or a Toolkit file this release no longer has, and the list gives or counts it; the agent opens every note before judging it. A controller taking over a governed repository runs it once, and its predecessor's takeover note is offered there, removed or rewritten with its index line. It never touches another repository's memory, your own instructions or the repository's files.
- `toolkit env` or `toolkit show env`: open your keys in your editor. Values stay on this computer and never pass through chat.
- `toolkit governance` or `governance setup`: Toolkit's guided governance setup for this repository, three short questions; where governance is on, one table of every part and the steps left (below). Each change is one pull request for you to merge.
- `turn off governance` or `toolkit governance off`: turn governance off for this repository. It starts with one step, Turn off or Keep on; Turn off removes Toolkit's own rulesets, then opens one pull request for you to merge that deletes the programme file and every Toolkit file you have not changed (a file you changed stays and is named). Once it merges, this copy of the repository keeps your no, and a second step asks whether to keep the Governance App. The evidence store, the parent issue and its tasks stay.
- `controller takeover`: in a new chat, make it the controller of the repository of the folder the chat is open in, where Toolkit's GitHub governance is on. It says which repository, takes over by the [takeover playbook](agent-playbooks/controller-takeover.md), settles what it took over before it starts new work, and ends as that playbook's [ending](agent-playbooks/controller-takeover.md#the-ending) says. Until someone does, each session start there says "No controller yet", but only while this computer's last read of the parent issue, under an hour old, found setup's own placeholder holder. It counts only when you type it yourself, as the whole message; for another repository, or in an app that cannot run it, type the sentence at the top of that playbook.
- `merge N`: approve the merge of pull request N.

`node repo/scripts/toolkit-commands.cjs` prints the same list.

Governance has one entry:

- `toolkit governance`, `setup governance` or `refresh governance` (with or without `toolkit` in front): where governance is not on yet, setup goes one step at a time, each shown as Step N of 7 with one short line and one question, its choices one per line with a short reason and the recommended one marked: step 1 turns governance on (yes, later or no; where it is off already, yes or no), step 2 picks the evidence store (this repository's own private `TRANSPORT-<name>`, found or created right away, another private repository of yours, or no store, which keeps governance off) and step 3 sets task auto-merge with merge train (yes or no). Each step takes only its own answer, in your own words or with its letter, such as `1A`; an answer that does not fit it, such as `2A 2A 3A`, is refused and the same step is asked again. Whether a step shows as text or a card is your app's choice, and a tap counts like a typed reply. Toolkit checks that the answer is your own before it acts, and keeps your answers on this computer, so a step that stops never asks the earlier ones again. Then Toolkit makes the parent issue and one setup pull request holding only the programme file, the Toolkit CI checks and Toolkit's cloud workflows. You approve its merge when Toolkit asks; Toolkit then finishes the setup (branch rules where GitHub allows them, the free security settings, one report of any personal data already in the repository: places and rule names only, nothing changed or posted) and shows the summary. Where governance is on, the summary is all you see: what is still needed from you (the Toolkit permissions command first, then the Governance App line, each in a PowerShell block), then one table of every part, its state and what it does. Say done once you have run them, and the table shows again. To change something later, say turn off governance, task auto-merge on or off, or change store; each change is one pull request for you to merge, and applies only after your merge. Where the programme file was set up by an older Toolkit and is behind (it does not ask for the setup hold, or it lacks checks your default branch already requires or Toolkit's own), the summary ends with one question, Bring the programme file up to date: yes prepares one pull request that sets it to this Toolkit's version and adds the missing checks, keeping yours; no writes nothing. You never edit the programme file by hand. Each time, the summary also reads branch protection and rulesets, merge settings and the security settings from GitHub (read only) and shows each as on, drifted (with what differs), not available on GitHub Free, waiting for you, or not checked with the reason GitHub could not be read. Where something drifted that Toolkit sets up itself (merge methods other than merge commits, a missing ruleset, a free security setting off), it asks one more question, Fix the drifted GitHub settings: yes makes the same changes a turn-on makes and reads each one back; no writes nothing.

When Toolkit asks whether to turn on governance, reply yes, no or later in your own words. Yes or no prepares a pull request for you to merge, and counts only while that question is open for this repository.

A setup step that is still running, such as the first sweep drawing the parent issue, waits by itself for up to 15 minutes and then shows its result, so you never type the command again to see it. Every step shows its own line, even one with nothing to do. Setup ends with the one table of its parts; while no controller holds the parent issue, one line under it says what is next: type controller takeover in a new chat.

### Finding What Was Already Decided

In Claude Code, in a repository where Toolkit's GitHub governance is on, Toolkit searches the repository's tasks, rows, decisions, pull requests and documents with the words of each message you type and shows the agent the closest ones, with links, before it answers. You do nothing for it, and your message never leaves this computer for it. It takes a few seconds at most, never holds your message, and stays quiet for short answers such as "ok go" and for messages another chat sent.

Any agent on any app can look by itself, with governance on or off:

- `node repo/scripts/toolkit-lookup.cjs --find "<topic>"`: the closest records on a topic.
- `--name <decision tag, #number or GitHub link>`: one record, what it names and what names it.
- `--affected <draft file, decision tag or link>`: the open rows a new or changed decision may have made wrong. It is a first list, never all of them.
- `--accepted <file, folder or finding family>`: the rare findings reviews accepted there without a task row, each with its reason, so one is recognised if it is ever seen to happen. `.` lists them all.

What it finds is checked on GitHub before it is shown. When GitHub cannot be read, or time runs out, the answer says since when its records were last checked; it never says "nothing found" for a search it could not make. A decision that a newer one replaced says so wherever it is shown. A pull request by somebody who cannot write to the repository is left out until it is merged, and so is such a person's task where decision tags are in use; asking for one by its number says so. To be quick it keeps a copy of the repository's records on this computer, in `~/.ai-agent-toolkit/user-state/tmp/lookup`. The copy holds nothing that is not on GitHub and is made again when it is deleted; the first one can take a few minutes in a large repository. `toolkit cleanup` clears an unused copy and `remove toolkit` removes the folder.

### Evidence Store

Do you need an evidence store? Only while GitHub governance is on. With governance off (a plain folder, a repository not on github.com, or a GitHub repository whose governance is off) everything else works with no store: the global rules, the coding gates, pull requests and reviews keep their records in the pull request.

While governance is on, a private GitHub repository store is required. It holds the programme state: the parent and child state documents, checkpoint journals, holder orders, the cloud sweep lease and handover files, and the plans and reviews agents archive. Private repositories cost nothing, and turning governance on uses this repository's own private `TRANSPORT-<name>` when it exists or makes it for you, so you never set one up by hand. Another private repository of yours is used only when you name it in your answer.

| Store kind | Governance on | Governance off |
|---|---|---|
| A separate private GitHub repository under the same owner | Works: the full programme engine | Not needed; a valid store block may stay |
| A GitHub repository that is public, or the governed repository itself | Refused: every state read and write stops, or the programme file is invalid | Not needed |
| A shared folder | Refused: the programme file is invalid, and governance reads as an error, never as on | Not needed; remove the store block. A folder may still hold evidence copies |
| A drive (OneDrive, Google Drive and the like) | Same as a shared folder | Same as a shared folder |
| No store at all | Refused, like a shared folder | Works: nothing needs a store |
| One store shared by several repositories | Works: each repository gets its own `state/<owner>/<name>/` folder in it | Not needed |

Three limits:

- **Same owner only:** a store under another owner is never reused. A repository in an organisation cannot use a personal store, so turning governance on there needs permission to create a repository in that organisation.
- **A shared store is shared trust:** each repository's governance App can write anywhere in a store they share, not only in its own folder. Use separate stores when that matters.
- **Folders and drives hold copies only:** they can keep evidence copies, with their own manifest and read-back, but never programme state.

### Manual Skill-Folder Copying

Manual installation means copying a Toolkit-owned `skills/<skill-name>/` folder into one supported location. It is separate from native plugin setup.

1. Use the whole `skills/<skill-name>/` folder as the install unit.
2. Copy whole skill folders, not just `SKILL.md`.
3. Keep `README.md`, `references/`, `templates/`, `agents/`, and other supporting files beside `SKILL.md` when present.
4. Choose **ANY ONE** supported install location per platform.
5. Do not paste secrets, tokens, `.env` values, or credentials into repo files.

Repo-local agent instruction installs need a selected or open target repo, or an explicit target path. Generic rules reach every session through the global rules that `setup toolkit` installs in each harness's user-level file. After the owner merges the enabled governance decision on origin's default branch, the installed Toolkit gives every session there the governed rules, and the playbooks come from the `toolkit-playbooks` skill. The repository carries only its programme file and the Toolkit CI checks, never a copy of the governed rules, and never this toolkit repo's root [AGENTS.md](../../AGENTS.md). Its own `AGENTS.md` stays its own. From 2.1.277 Claude Code reads it itself where the repository has no `CLAUDE.md`, and reads both while its "Read AGENTS.md as well as CLAUDE.md" setting is on (setup turns it on), so Toolkit writes no `CLAUDE.md`. A one-line `CLAUDE.md` (`@AGENTS.md`) an older setup wrote stays as it is.

### Manual Skill Folder Locations

| Platform | Manual Toolkit-owned skill folder locations | Active instruction files |
|---|---|---|
| Codex | `<repo>\.agents\skills\<skill-name>\`<br>`%USERPROFILE%\.agents\skills\<skill-name>\` | `AGENTS.md` |
| Claude Code | `<repo>\.claude\skills\<skill-name>\`<br>`%USERPROFILE%\.claude\skills\<skill-name>\` | `AGENTS.md`, or the repository's own `CLAUDE.md` |
| OpenCode | `<repo>\.opencode\skills\<skill-name>\`<br>`%USERPROFILE%\.config\opencode\skills\<skill-name>\`<br>`<repo>\.claude\skills\<skill-name>\`<br>`%USERPROFILE%\.claude\skills\<skill-name>\`<br>`<repo>\.agents\skills\<skill-name>\`<br>`%USERPROFILE%\.agents\skills\<skill-name>\` | `AGENTS.md` |
| Antigravity 2 | `<workspace>\.agents\skills\<skill-name>\` (portable copy only; no native plugin) | `AGENTS.md` |

This repo does not commit package archives. Keep `_dist/`, `.zip`, and `.tgz` artifacts out of commits.

Humans and agents use the same canonical `skills/**` and `repo/**` surfaces. No intermediate publication step is required.

### Codex

Manual whole-skill-folder copying is for installing a specific Toolkit skill without the native plugin.

**Choose any one supported Codex skill-folder location:**

| Scope | Skill folder location |
|---|---|
| Repo-level | `<repo>\.agents\skills\<skill-name>\SKILL.md` |
| User-level | `%USERPROFILE%\.agents\skills\<skill-name>\SKILL.md` |

Codex scans repo skills from `.agents/skills` from the current working directory up to the repo root. It initially sees each skill's name, description, and file path, then loads the full `SKILL.md` only when selected. Use `/skills` or `$skill-name` for explicit invocation; implicit invocation depends on the `description` frontmatter. `~/.codex/config.toml` is for Codex configuration, including disabling skills by `SKILL.md` path, not the main skill install surface.

### Claude Code

Manual whole-skill-folder copying is for installing a specific Toolkit skill without the native plugin.

**Choose any one supported Claude Code skill-folder location:**

| Scope | Skill folder location |
|---|---|
| Project-level | `<repo>\.claude\skills\<skill-name>\SKILL.md` |
| User-level | `%USERPROFILE%\.claude\skills\<skill-name>\SKILL.md` |

Use `CLAUDE.md`, `CLAUDE.local.md`, or `.claude/rules/` for always-on Claude Code instructions.

### OpenCode

Manual whole-skill-folder copying is the way to install a Toolkit skill for OpenCode; the Toolkit bridge has no OpenCode target.

**Choose any one supported OpenCode skill-folder location:**

| Scope | Skill folder location |
|---|---|
| Project OpenCode config | `<repo>\.opencode\skills\<skill-name>\SKILL.md` |
| User OpenCode config | `%USERPROFILE%\.config\opencode\skills\<skill-name>\SKILL.md` |
| Project Claude-compatible | `<repo>\.claude\skills\<skill-name>\SKILL.md` |
| User Claude-compatible | `%USERPROFILE%\.claude\skills\<skill-name>\SKILL.md` |
| Project agent-compatible | `<repo>\.agents\skills\<skill-name>\SKILL.md` |
| User agent-compatible | `%USERPROFILE%\.agents\skills\<skill-name>\SKILL.md` |

OpenCode walks upward from the current working directory to the git worktree for project-local skill paths, and it also loads global skill definitions. Use `AGENTS.md`, `AGENTS.override.md`, or the configured OpenCode rules file for always-on OpenCode instructions.

### Antigravity 2

Antigravity receives portable Toolkit skills only. There is no native Antigravity plugin or bridge sync target. For now that skills copy is all Antigravity gets, apart from the global rules when setup runs with `--antigravity-global-rules`: no plugin, no hooks, no Toolkit-only skills (so no `toolkit-playbooks`) and no governed rules, also in a governed repository. Its sessions follow the repository's own `AGENTS.md`. A plugin route may come later.

When Antigravity is installed, `setup toolkit` asks "Copy Toolkit's skills into Antigravity?". Choosing it copies the portable skills and the official n8n skills into Antigravity's global skills folder (`~/.gemini/config/skills`). After that, each Claude Code or Codex session start refreshes Toolkit's copies from the managed checkout once Toolkit has updated (an unchanged Toolkit costs it two small file reads), and setup shows the answer as Keep current; a later answer can remove only Toolkit's copies. Folders you copied yourself are never changed. Start a new Antigravity session after a refresh to load the changed skills.

For one workspace only, use the copy below instead.

Preview the copy into one workspace first:

```bash
node repo/scripts/toolkit-local-bridge.cjs --copy-antigravity-skills --antigravity-project-root <absolute-path>
```

After explicit approval of that exact write:

```bash
node repo/scripts/toolkit-local-bridge.cjs --copy-antigravity-skills --antigravity-project-root <absolute-path> --write
```

The copy writes only skill files under `<workspace>\.agents\skills\` and leaves out the Toolkit-only skills (see Packaging in the [Skill Safety Matrix](SKILL-SAFETY-MATRIX.md#packaging)). It does not install Python, Antigravity 2, AG2 or pip packages, change global settings or enable auto-sync.

**Use the portable workspace location for Toolkit skills:**

| Location type | Skill folder path |
|---|---|
| Workspace portable copy | `<workspace>\.agents\skills\<skill-name>\SKILL.md` |

Antigravity 2 reads `AGENTS.md` itself, so Toolkit installs no `GEMINI.md` shim. Toolkit writes no other repo-local rule file for it either: no bootstrap file and no copy of the governed rules.

`skills/**/SKILL.md` files are complete canonical toolkit surfaces. Edit the relevant skill folder directly and run the targeted skill portability and surface audits.

## Documentation Links

Human-facing navigational paths and URLs must be clickable Markdown links. Do not leave important links only inside code fences or inline code. Code blocks are for commands, payloads, literal examples, and copy/paste prompts.

## Use The Toolkit Local Bridge

The Toolkit Local Bridge is for user-local, PC-level adapter state. It is not a project-repo installer.

Default hub path: `%USERPROFILE%\.ai-agent-toolkit\current`.

Audit without writes:

```bash
node repo/scripts/toolkit-local-bridge.cjs --audit
```

Sync already-enabled targets after approval:

```bash
node repo/scripts/toolkit-local-bridge.cjs --sync-enabled --write
```

Point automatic updates at the managed clean Toolkit checkout (PowerShell, for a person to type):

```powershell
node repo/scripts/toolkit-local-bridge.cjs --repo-path "$env:USERPROFILE\.ai-agent-toolkit\source\ai-agent-toolkit" --repo-branch main --enable-auto-sync --write
```

Once the source is recorded, Codex and Claude Code Toolkit plugin SessionStart hooks use the managed checkout as source of truth: they validate the repo and remote, refuse dirty worktrees without stashing or switching, switch the clean managed checkout back to the configured branch if it is on another one, fetch the configured branch, fast-forward only, run hook-light validation (`node repo/scripts/validate-toolkit.cjs` + `node --test repo/tests/toolkit-local-bridge-hook-light.test.cjs`), and then record the updated hub state from the updated repo script. An update by hand (`--repo-update-now --write`) runs the same checks. Neither runs the full suite; CI does, on every pull request and on `main`. When a change touches the bridge, run its tests locally:

```bash
node --test repo/tests/toolkit-local-bridge.test.cjs repo/tests/toolkit-local-bridge-codex.test.cjs repo/tests/toolkit-local-bridge-claude.test.cjs repo/tests/toolkit-local-bridge-repo-update.test.cjs repo/tests/toolkit-local-bridge-hook-update.test.cjs
```

Disable auto-sync:

```bash
node repo/scripts/toolkit-local-bridge.cjs --disable-auto-sync --write
```

Toolkit updates itself at each Claude Code or Codex session start; `remove toolkit` is the only way to stop it.

The bridge is Toolkit setup and maintenance infrastructure with one compact `toolkit-setup` discoverability skill, not a command-per-bridge skill family. It never silently sets up new non-native targets. Repo, Codex, and Claude Code bridge copies record and enforce their versions independently, while `hub_version` remains a reporting and older-cache compatibility watermark only. Disabled and never-enabled targets are not touched.

Codex hooks run the bridge copy in Codex's plugin cache. Claude Code runs Toolkit in place from the managed checkout. After a bridge fix is merged:

- In Codex, run `setup toolkit` to refresh its cache.
- In Claude Code, the fix arrives when the managed checkout updates: that happens at the next session start. To update at once, run `setup toolkit --host claude-code` (or `setup toolkit` from Claude Code), then restart Claude Code.

Refreshing one host never mutates the other host's cache.

Claude strict root-only enforcement is applied only when native plugin installation freshness, enabled state, host-reported trust, and active hook execution all verify for proof schema 3: exact plugin version, cache identity, hooks configuration, controller bytes, process-launch bytes, and executed native-agent hook-script bytes. Every bound installed path must be a non-symlink regular file. Schema-2 proof is stale and unsupported. Setup does not approve trust or manufacture activation proof, and an install/update or restart instruction is not proof that the current session executes the hook. The verified setup CLI is persisted, with explicit and current environment overrides taking precedence without rewriting the profile. Relative path-like commands are rejected. Bare commands resolve only from absolute PATH entries and execute that exact candidate, so project-local shims cannot shadow the trusted launcher. Missing or lost proof leaves strict state root-only/unapplied; broader-native remains available explicitly outside Toolkit control.

The Toolkit direct (`toolkit-direct`) Claude worker and checker topology is retired. Setup offers root-only, broader-native and keep, runs no launch-capability probes, and resolves a stored direct profile to root-only. Governed workers use the Toolkit worker launchers pinned in the stack registry.

Policy layering stays portable:

1. `AGENTS.md` is compact context and routing.
2. Skills/docs carry detailed portable workflows.
3. Validators and schemas enforce deterministic rules.
4. Hooks provide optional native automation around the shared updater.

## Use Skill-Local Templates Manually

Templates are canonical material. Review them before copying into a consumer repo and update the owning `skills/**` or `repo/contracts/**` surface directly.

- [Repository agent rules](../../skills/repository-agent-rules/) holds the programme file template only; the rules themselves come from the installed Toolkit.
- [n8n agent rules](../../skills/n8n-safety-router/) contain the full n8n operating ruleset; the global rules carry its short n8n section, so a repository needs no n8n block.
- [n8n local setup](../../skills/n8n-environment-setup/references/n8n/local-setup.md), [production Cloudflare Tunnel self-hosting](../../skills/n8n-environment-setup/references/n8n/production-cloudflare-tunnel.md), and [Hostinger Coolify VPS n8n](../../skills/n8n-environment-setup/references/n8n/hostinger-vps.md) contain the full local dev, local/CGNAT production, and hosted n8n setup guides.
- [Codex SSH Hostinger Coolify Setup Maintainer](../../skills/codex-ssh-hostinger-coolify-setup-maintainer/) is the separate skill for Hostinger VPS plus Coolify setup, SSH preflight, maintenance, and incident response. Use it before the hosted n8n guide when Coolify is not already running.
- n8n work with AI agents uses the [official n8n Skills](https://github.com/n8n-io/skills) and the n8n API.
- [n8n local stack templates](../../skills/n8n-environment-setup/templates/.n8n-local/) contain the localhost/ngrok dev Docker Compose, placeholder environment, launcher, and menu files.
- [n8n production Cloudflare stack templates](../../skills/n8n-environment-setup/templates/.n8n-production-cloudflare/) contain the separate production Docker Compose, placeholder environment, launcher, and menu files for local/CGNAT self-hosting through Cloudflare Tunnel.
- [CI/CD templates](../../skills/secure-ci-cd/templates/cicd/) contain CI/CD installer prompts and status templates.

Managed template outputs are intentional. `node repo/scripts/sync-agent-instruction-shims.cjs --write` updates the n8n safety derivatives from `repo/contracts/agent-rules/`. Other skill templates are maintained directly in their skill folders.

For n8n work, install or load `skills/n8n-safety-router`. The global rules that setup installs carry its short n8n section, so no repository instruction file needs an n8n block; an older one in `AGENTS.md` is a leftover. Do not copy the full n8n rules into global always-on instructions unless you intentionally accept the context cost.

## Codex Setup

Use:

- [n8n agent rules skill](../../skills/n8n-safety-router/)
- [Local n8n setup reference](../../skills/n8n-environment-setup/references/n8n/local-setup.md)
- [Local stack templates](../../skills/n8n-environment-setup/templates/.n8n-local/)
- [Production Cloudflare Tunnel reference](../../skills/n8n-environment-setup/references/n8n/production-cloudflare-tunnel.md)
- [Production Cloudflare stack templates](../../skills/n8n-environment-setup/templates/.n8n-production-cloudflare/)
- [Local n8n setup skill](../../skills/n8n-environment-setup/)

Keep live n8n tokens in user environment variables, not repo files. Codex n8n work uses the [official n8n Skills](https://github.com/n8n-io/skills) and the n8n API; that setup is secondary and not part of the beginner local setup path.

## Claude Code Setup

Use:

- [n8n agent rules skill](../../skills/n8n-safety-router/)
- [Local n8n setup reference](../../skills/n8n-environment-setup/references/n8n/local-setup.md)
- [Local stack templates](../../skills/n8n-environment-setup/templates/.n8n-local/)
- [Production Cloudflare Tunnel reference](../../skills/n8n-environment-setup/references/n8n/production-cloudflare-tunnel.md)
- [Production Cloudflare stack templates](../../skills/n8n-environment-setup/templates/.n8n-production-cloudflare/)

Claude Code n8n work uses the [official n8n Skills](https://github.com/n8n-io/skills) and the n8n API; that setup is secondary and not part of the beginner local setup path.

## OpenCode Setup

Use:

- [n8n agent rules skill](../../skills/n8n-safety-router/)
- [Local n8n setup reference](../../skills/n8n-environment-setup/references/n8n/local-setup.md)
- [Local stack templates](../../skills/n8n-environment-setup/templates/.n8n-local/)
- [Production Cloudflare Tunnel reference](../../skills/n8n-environment-setup/references/n8n/production-cloudflare-tunnel.md)
- [Production Cloudflare stack templates](../../skills/n8n-environment-setup/templates/.n8n-production-cloudflare/)

OpenCode [official n8n Skills](https://github.com/n8n-io/skills) support is platform-dependent and not part of the beginner local setup path.

## Antigravity 2 Setup

Use:

- [n8n agent rules skill](../../skills/n8n-safety-router/)
- [Local n8n setup reference](../../skills/n8n-environment-setup/references/n8n/local-setup.md)
- [Local stack templates](../../skills/n8n-environment-setup/templates/.n8n-local/)
- [Production Cloudflare Tunnel reference](../../skills/n8n-environment-setup/references/n8n/production-cloudflare-tunnel.md)
- [Production Cloudflare stack templates](../../skills/n8n-environment-setup/templates/.n8n-production-cloudflare/)

Antigravity 2 [official n8n Skills](https://github.com/n8n-io/skills) support is platform-dependent and not part of the beginner local setup path.

## ChatGPT Web And Claude Web

ChatGPT web and Claude web can use instruction-only skills when custom skills are available in the account or workspace. They cannot safely run local shell commands unless the platform provides a tool with that access.

Do not automate ChatGPT web or Claude web with cookies, sessions, browser automation, or session hacks.

## MCP Status

Repo-wide MCP is intentionally not shipped, generated, maintained, or advertised as a supported surface for now.

The supported path is direct and skills-first: humans and agents use `skills/**` and `repo/**`.

n8n work uses the [official n8n Skills](https://github.com/n8n-io/skills) and the n8n API, with setup guidance in [skills/n8n-environment-setup/](../../skills/n8n-environment-setup/). This is not a repo-wide MCP surface.

## Optional Design Tool

Use [skills/frontend-art-direction/tools/design-system-generator/](../../skills/frontend-art-direction/tools/design-system-generator/) for local-only CSV-backed design-system recommendations. It does not require internet access and is separate from the instruction-only [design skill](../../skills/frontend-art-direction/).

## What Not To Do

- Do not paste real secrets into repo files.
- Do not copy live n8n exports into this toolkit.
- Pause before installing pack files: review the target writes, name the exact files, and ask for explicit current-turn approval.
- Do not copy the full n8n rules into global always-on instructions unless the extra context cost is intentional.
- Do not run live n8n import/export from this toolkit repo.
- Do not run live n8n import/export in CI.
- Do not auto-merge or auto-apply upstream updates. Treat upstream changes as review prompts, then use a separate human-approved PR for any source update.
- Edit the direct canonical AI-facing skill or contract surface; run retained synchronizer checks only for managed root blocks and derivatives.

Governance is a repository choice on every computer: the programme file merged on the default branch decides it. Where none is merged, a no is kept in this clone only (in its own git folder), so it reads off here while other clones and computers ask once. Yes prepares the setup pull request, and turning governance off the turn-off pull request; after showing its effects and checks, the agent runs its merge, and Toolkit's merge hold asks you. Until then it is pending. A repository with no decision counts as off: Toolkit asks once per session, and no message or tool waits on the answer. Later asks again next session. If GitHub cannot be checked, ordinary work continues with a plain note, without governance effects or standing task auto-merge. Historical local answers are inert.
