#!/usr/bin/env node
'use strict';

// `toolkit permissions`: with no flags, one line naming each settings file with its missing and old
// Toolkit lines, the owner's one --apply command when it would change something, and an offer of the
// details; `--details` prints the paste-once permission blocks in full. It only reads and prints. It
// never writes, creates or edits a settings or rules file: the owner pastes a block or runs --apply,
// and an agent writes one only when the owner asks it to (safety-gates playbook).
// `--apply` or `--remove` (first argument only) hands over to toolkit-permissions-apply.cjs, the
// owner's own one command that brings the lines up to date or takes them out, typed in their own
// terminal; agents never run it, and every block asks for it.
//
//   node repo/scripts/toolkit-permissions.cjs [--host claude|codex] [--scope computer|repo|all]
//                                             [--repo-root <checkout>] [--details]
//   node repo/scripts/toolkit-permissions.cjs [--host claude|codex] [--scope computer|repo|all]
//                                             [--repo-root <checkout>] [--format allowed-tools] [--json]
//   node repo/scripts/toolkit-permissions.cjs --check <settings file> [--scope computer|repo]
//   node repo/scripts/toolkit-permissions.cjs --review [--repo-root <checkout>] [--all] [--drop <ids>] [--json]   (read-only list
//                                             of every line in scope: toolkit-permissions-review.cjs)
//   node repo/scripts/toolkit-permissions.cjs --apply [--host claude|codex] [--repo-root <checkout>] [--drop <ids> --preview <code>]    (the owner only)
//   node repo/scripts/toolkit-permissions.cjs --remove [--host claude|codex] [--repo-root <checkout>]   (the owner only)
//
// Two blocks:
//   computer  pasted once per computer into the app's user settings. Toolkit's own reversible
//             commands, each pinned to the managed checkout's full path and one subcommand, and the
//             evidence store command, which checks the store itself. It names no repository.
//   repo      pasted once per governed repository into that repository's local settings, for its
//             GitHub comments. Merges are never in a block.
//
// A line ends in ` *` only where the script behind it checks its own arguments. Where a flag
// would change what the command does, the line is exact (no wildcard) or an ask line names the
// flag. Codex prefix rules allow anything after the prefix and cannot ask for a flag, so every
// row that needs an exact form or an ask line is left out of the Codex block and prompts there.
//
// Every printed line comes from one row of ROWS below, and every row names the guard that still
// checks the command after the host stops asking. A line the table does not hold is never printed.
// --check reads the file you name and reports missing and stale lines; it changes nothing.
//
// Exit codes: 0 printed, 1 stopped (nothing or only part could be printed safely, or a settings file
// could not be read), 2 usage.

const nodeFs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { quotedPath } = require('./toolkit-canonical-path.cjs');

class PermissionsError extends Error {
  constructor(stopped, next, exitCode = 1) { super(`Stopped: ${stopped} Next: ${next}`); this.exitCode = exitCode; }
}

// ---- the table ---------------------------------------------------------------------------------

const PROGRAMME = 'skills/github-program-reconciler/scripts/programme.cjs';
const CLEANUP = 'repo/scripts/toolkit-cleanup.cjs';
const STORE = 'repo/scripts/toolkit-store.cjs';
const GOVERNANCE = 'repo/scripts/toolkit-governance.cjs';
const TRAIN = 'repo/scripts/toolkit-merge-train.cjs';
const WORKFLOWS = 'repo/scripts/toolkit-cloud-workflows.cjs';

const GUARDS = Object.freeze({
  programme: "The script's own controller-holder check, programme lock and merged binding read. A parent lifecycle write needs the merged binding's permission and the closure guard. refresh --scheduled and --budget-ms set only how long one refresh pass may run, 10 to 50 minutes, under the same checks and request cap. run-order runs only the writes listed here, from an unexpired order for the parent's current holder and epoch, never a claim, takeover, init-parent or migrate-state.",
  readOnly: 'Read-only: it lists or prints and changes nothing.',
  cleanup: 'The script checks every path itself: inside a scratch root after links are resolved, a clean and fully pushed worktree, and the evidence store read back first. Anything else is reported, never deleted.',
  comment: 'The owner approved comment lines. Nothing checks the target or the words: the footer hook and the footer sweep check only the footer, so the repository rules on what to post still bind the agent.',
  bank: "Exact `setup` shows the guided governance setup (its summary where governance is on) and notes it for this session. Until the owner has merged a governance turn-on it writes nothing on GitHub; after that merge it carries out what the turn-on set up: branch protection, rulesets and the free security settings, a task for the controller for each CI fix, the parent issue's programme state and its first sweep. `setup --wait` runs that same exact `setup` once a minute while the step it was started for reads Running, for at most 15 minutes in all, then prints the first result that is not that step running. `setup --answers` writes only with the owner's live one-use reply ticket for this session, repository and what was shown, which the tool gate and the script both check and the script spends; without it nothing is written. With it, it makes only what the owner's answer asks for: at most one governance pull request for the owner to merge, plus, on a turn-on, the parent issue and private evidence store that pull request needs.",
  landCheck: 'It checks and prints: it reads GitHub with the owner\'s own login, fetches into this computer\'s checkout and (`--land-refresh`) stores its proof receipt on this computer, and never merges, pushes or writes to GitHub. The merge it names still goes through the merge hold.',
  store: 'The store command checks every step itself: the merged binding\'s store, a checkout whose fetch and push addresses are that store and whose own config holds no push, rewrite or program setting, a private writable store on its default branch, a secret scan of exactly what it commits, a plain push of the bound branch only, no file deletions, and a branch delete only when the branch is already merged.',
});

// Every subcommand of the two multi-command scripts is classified here. A test compares these
// lists with the scripts' own command lists, so a new subcommand fails until someone decides.
const PROGRAMME_ALLOW = Object.freeze(['reconcile', 'refresh', 'show', 'status', 'inventory', 'attention', 'update', 'update-parent', 'number', 'takeover-steps', 'bind', 'checkpoint',
  'assign', 'return', 'reopen', 'interrupt', 'gate-session', 'ack', 'dispose', 'closing-comment', 'run-order', 'file', 'rows']);
const PROGRAMME_ASK = Object.freeze({
  takeover: 'Taking over the controller role is an authority change, and its line carries the owner\'s own answers: --owner-stop, and --live-lanes with --lanes-said, which saves their lane number on this computer. No other command takes them.',
  claim: 'A lane controller taking a task it was delegated is an authority change.',
  'init-parent': 'Creating a programme parent is a one-time owner decision.',
  'migrate-state': 'Moving the state documents asks for the owner in that run.',
  'mark-archive': 'It edits a page\'s hand-written text; agents run it through a holder order, which the cloud sweep applies.',
  'done-when-rows': 'With --apply it edits the DONE WHEN rows of many task pages at once; the controller runs it after reading its dry run.',
  'row-write': 'It edits the DONE WHEN rows of a task page, or records open ones as checked; the controller runs it.',
  shape: 'It rewrites the hand-written text of a task page in the fixed shape; agents run it through a holder order, which the cloud sweep applies.',
});
// The programme file that turns governance on for the repository at `root`, read as governance reads
// it (toolkit-governance-state.cjs mergedBindingRead): origin's default-branch file in this computer's
// cache, checked as the sweep checks it (validateBinding, then bindingEnabled), as { binding, status }
// (binding null when it does not turn governance on; status says why). The working tree's copy
// decides nothing: right after a turn-on merges it is not there yet, and after a turn-off merges it
// still is (the failure this prevents: governance setup's step 6 said Done with no repository block,
// while the summary then wanted it).
const mergedReadOf = root => require('./toolkit-governance-state.cjs').mergedBindingRead(root);
// A merged read that did not happen: no cache entry this computer can read, or a read that failed.
const UNREAD = Object.freeze(['unknown', 'unreadable']);

// Where Toolkit's lines are still missing or old, in the owner's words, from permissionsState:
// "on this computer", "in this repository" or both; "on this computer" when nothing is left.
function linesPlaces(found) {
  const left = (found?.missing || 0) + (found?.stale || 0);
  const here = found?.repo ? (found.repo.missing || 0) + (found.repo.stale || 0) : 0;
  if (here && left > here) return 'on this computer and in this repository';
  return here ? 'in this repository' : 'on this computer';
}

// Why a row is left out of the Codex block. A Codex prefix rule allows any arguments after its
// prefix, so it cannot hold an exact line or ask for a flag that appears later in the command.
const CODEX_OPEN = 'Codex would allow any flag after this command, including the ones that must ask.';

// forms: what follows the command in an allow line. ' *' is any arguments; '' and ' --json' are
// exact lines. Default: [' *'].
const scriptRow = (id, script, sub, guard, extra = {}) => Object.freeze({ id, scope: 'computer', kind: 'script', script, sub, guard, ...extra });

const ROWS = Object.freeze([
  ...PROGRAMME_ALLOW.map(sub => scriptRow(`programme-${sub}`, PROGRAMME, sub, GUARDS.programme)),
  scriptRow('permissions-print', 'repo/scripts/toolkit-permissions.cjs', null, GUARDS.readOnly),
  scriptRow('cleanup-plan', CLEANUP, 'plan', GUARDS.readOnly),
  scriptRow('cleanup-apply', CLEANUP, 'apply', GUARDS.cleanup),
  scriptRow('store', STORE, null, GUARDS.store),
  // The two checks that name a merge the controller may run, so auto mode does not stop the check
  // itself. Exact form for the refresh check: the same script also opens refresh pull requests
  // (--refresh-pr) and refuses two modes at once; Codex would allow any flag after its prefix.
  scriptRow('train-land', TRAIN, 'land', GUARDS.landCheck),
  scriptRow('refresh-land', WORKFLOWS, null, GUARDS.landCheck, { forms: [' --repo * --land-refresh'], codex: false }),
  // The governance question bank, so the owner clicks Allow once, not on every run. Exact forms:
  // `refresh`, `--json` and every other governance subcommand still prompt. Codex would allow any
  // flag after `setup`, so it prompts there.
  scriptRow('governance-bank', GOVERNANCE, 'setup', GUARDS.bank, { forms: ['', ' --wait', ' --answers *'], codex: false }),
  Object.freeze({ id: 'gh-pr-comment', scope: 'repo', kind: 'command', command: 'gh pr comment', guard: GUARDS.comment, codex: false }),
  Object.freeze({ id: 'gh-issue-comment', scope: 'repo', kind: 'command', command: 'gh issue comment', guard: GUARDS.comment, codex: false }),
]);

// Auto mode (Claude Code): one plain rule in the computer file's autoMode.allow, so the auto mode
// classifier does not block a merge Toolkit's merge hold has already let through (the hook still checks
// every merge). The rule names only what the classifier can see in the conversation: the exact command,
// and the Toolkit check or the user's approval that named it; it cannot see a hook's decision. Claude Code reads autoMode from user or managed settings only, as prose rules, and an
// allow list without the literal "$defaults" replaces its built-in rules
// (https://code.claude.com/docs/en/auto-mode-config, read 26 Nov 2026). So Toolkit writes it to the
// computer file only and puts "$defaults" first in a list it creates. A rule that starts with
// AUTO_MODE_MARK and is not today's is an old Toolkit rule. Evidence store merges are left out: the
// store command merges on its own.
const AUTO_MODE_MARK = 'Toolkit: ';
const AUTO_MODE_ALLOW = Object.freeze([`${AUTO_MODE_MARK}merging a pull request with exactly \`gh pr merge <number> --merge --match-head-commit <full commit>\` is allowed when the conversation shows Toolkit named that exact command (its \`--land-refresh\` or merge train \`land\` check), or the user approved that merge in their own message or by tapping Merge on Toolkit's merge card. Toolkit's merge hold hook checks every merge again before it runs and refuses anything else.`]);

// Scripts Toolkit shipped in a block once and no longer does (from the blocks' git history). A node
// line for one of these, or for a script in today's rows, is an old Toolkit line wherever it points;
// any other node line is the owner's.
const RETIRED_SCRIPTS = Object.freeze(['repo/scripts/toolkit-windows-tasks.cjs', 'repo/scripts/toolkit-tasks.cjs', 'repo/scripts/toolkit-update-scheduled-task.cjs']);

// The script a `node "<path>"` line runs, as a forward-slash path, or null.
function nodeScript(line) {
  const match = /^(?:Bash|PowerShell)\(\s*node\s+(?:"([^"]+)"|([^\s")]+))/.exec(String(line));
  return match ? (match[1] || match[2]).replace(/\\/g, '/') : null;
}

function shippedScripts(rows) {
  return Object.freeze([...new Set([...rows.filter(row => row.kind === 'script').map(row => row.script), ...RETIRED_SCRIPTS])]);
}

function oldToolkitLine(line, shipped) {
  const script = nodeScript(line);
  return Boolean(script) && shipped.some(name => script === name || script.endsWith(`/${name}`));
}

// The decision and pattern of each rule in a Codex rules file, as `<decision> <tokens>`.
const ruleKeys = text => [...String(text || '').matchAll(/pattern = (\[[^\n]+\]),\n {4}decision = "(\w+)"/g)].map(match => `${match[2]} ${JSON.parse(match[1]).join(' ')}`);

// `--apply` writes the owner's own app settings: only the owner runs it, so every block asks for it.
const APPLY_WHY = 'Writing the app\'s permission settings is the owner\'s own step, typed in their own terminal; agents never run it.';
const OWNER_FLAGS = Object.freeze(['--apply', '--remove']);

// Ask lines: the host asks even when an allow line above matches, because ask beats allow.
// `after` is appended to the row's command; each entry names why it still asks.
const ASK_NETS = Object.freeze({
  'permissions-print': OWNER_FLAGS.map(flag => ({ after: `*${flag}*`, why: APPLY_WHY })),
  'gh-pr-comment': [{ after: '*--delete-last*', why: 'Deleting a comment is a delete.' }],
  'gh-issue-comment': [{ after: '*--delete-last*', why: 'Deleting a comment is a delete.' }],
});

// ---- commands Toolkit names for an agent to run -------------------------------------------------

// Shell text that turns one command into more than one or sends its output elsewhere. An allow line
// matches a command run alone, so a step named with any of these goes to auto mode's own check
// instead (10 Dec 2026: a piped train `land` was refused there).
const NOT_ALONE = /[|&;<>`\r\n]|\$\(/;

// Whether a Claude Code allow line (`Bash(<pattern>)` or `PowerShell(<pattern>)`) matches `command`, as
// the host reads its wildcard: `*` stands for any text, everything else is literal.
function allowLineMatches(line, command) {
  const match = /^(?:Bash|PowerShell)\(([\s\S]*)\)$/.exec(String(line));
  if (!match || typeof command !== 'string') return false;
  const pattern = match[1].split('*').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s\\S]*');
  return new RegExp(`^${pattern}$`).test(command);
}

// The exact command a Toolkit line names for a script row the blocks allow (train-land, refresh-land):
// node, the managed checkout's copy of the script by its absolute path in forward slashes inside double
// quotes (managedToolkitFile, the path the block pins), the row's subcommand and `rest`, run alone. It
// is built from the same row the block prints its allow lines from, so the command an agent is told to
// run and the owner's allow line cannot drift apart (the failure: a landing step named by the
// checkout's `repo/scripts/...` path, or piped, was refused by auto mode before the merge card could
// show). Throws for a row the table does not hold, for `rest` that adds a pipe, redirection or second
// command, and for a command none of the row's forms matches.
function allowedCommand(id, rest = '', { userHome } = {}) {
  const row = ROWS.find(entry => entry.id === id && entry.kind === 'script');
  if (!row) throw new Error(`No allowed script row ${id}.`);
  // A `<word>` placeholder in a printed step (`--manifest <file>`) is text the agent fills in, not a
  // redirection.
  if (NOT_ALONE.test(String(rest).replace(/<[^<>\r\n]+>/g, 'x'))) throw new Error(`${id}: the command must run alone, with no pipe, redirection or second command.`);
  const script = require('./toolkit-user-state.cjs').managedToolkitFile(row.script, userHome ? { userHome } : {}).replace(/\\/g, '/');
  const base = `node ${quotedPath(script)}${row.sub ? ` ${row.sub}` : ''}`;
  const command = rest ? `${base} ${rest}` : base;
  if (!(row.forms || [' *']).some(form => allowLineMatches(`Bash(${base}${form})`, command))) throw new Error(`${id}: ${command} matches none of its allow lines.`);
  return command;
}

// The plain-English table `toolkit permissions` prints first: one row per Toolkit command a block
// allows, what it lets an agent do, what still asks and what still checks it. Every allowed row
// belongs to one group here; a test holds that, so a new row needs its explanation.
const TABLE_GROUPS = Object.freeze([
  { key: 'programme', ids: PROGRAMME_ALLOW.map(sub => `programme-${sub}`), name: 'Programme pages (`programme.cjs`)', does: 'Keep the programme issue pages, records and attention list in step on GitHub.', asks: Object.keys(PROGRAMME_ASK), checked: 'Controller check, programme lock and the merged binding.' },
  { key: 'permissions', ids: ['permissions-print'], name: 'Permissions (`toolkit-permissions.cjs`)', does: 'Print these blocks and check a settings file.', asks: [...OWNER_FLAGS], checked: 'Read-only.' },
  { key: 'cleanup', ids: ['cleanup-plan', 'cleanup-apply'], name: 'Cleanup (`toolkit-cleanup.cjs`)', does: "List and remove Toolkit's rebuildable scratch.", asks: [], checked: 'Checks every path; never removes unpushed or unsaved work.' },
  { key: 'bank', ids: ['governance-bank'], name: 'Governance setup (`toolkit-governance.cjs setup`)', does: 'Show the guided setup or summary, and send the owner\'s reply with its one-use ticket.', asks: ['refresh', '--json', 'every other governance subcommand'], checked: 'The reply ticket; changes are pull requests the owner merges.' },
  { key: 'land-checks', ids: ['train-land', 'refresh-land'], name: 'Land checks (`toolkit-merge-train.cjs land`, `toolkit-cloud-workflows.cjs --land-refresh`)', does: 'Say whether a merge train or a Toolkit refresh may land now, and name its exact merge.', asks: ['--refresh-pr and the train\'s other subcommands'], checked: 'Reads GitHub, fetches, and stores its proof receipt on this computer; never writes to GitHub, and the merge it names still goes through the merge hold.' },
  { key: 'store', ids: ['store'], name: 'Evidence store (`toolkit-store.cjs`)', does: 'Save evidence to the bound evidence store.', asks: [], checked: 'Bound store only, secret scan, plain push, no file deletes.' },
  { key: 'pr-comment', ids: ['gh-pr-comment'], name: '`gh pr comment`', does: "Comment on this repository's pull requests.", asks: ['--delete-last'], checked: 'Footer checks only; the repository rules on what to post.' },
  { key: 'issue-comment', ids: ['gh-issue-comment'], name: '`gh issue comment`', does: "Comment on this repository's issues.", asks: ['--delete-last'], checked: 'Footer checks only; the repository rules on what to post.' },
]);

// What no block may ever hold. Each entry is checked against every printed line (tests and print).
const START = String.raw`^(?:Bash|PowerShell)\(\s*`;
const NEVER = Object.freeze([
  ['a bare or blanket tool rule', /^(?:Bash|PowerShell)(?:\(\s*\*?\s*\))?$/],
  ['an interpreter with no script', new RegExp(`${START}(?:node|python[0-9.]*|pwsh|powershell|bash|sh|cmd|npx|npm|pnpm|yarn)\\s*\\*`, 'i')],
  ['a wildcard before the command', new RegExp(`${START}\\*`)],
  ['a merge', new RegExp(`${START}gh\\s+pr\\s+merge\\b|mcp__\\w*merge`, 'i')],
  ['a close', new RegExp(`${START}gh (?:pr|issue) close\\b`, 'i')],
  ['a delete', new RegExp(`${START}(?:rm|rmdir|del|erase|rd|Remove-Item|git worktree remove|git branch -[dD]|gh repo delete|Unregister-ScheduledTask)\\b`, 'i')],
  ['a history rewrite', new RegExp(`${START}git (?:reset|rebase|filter-branch|commit --amend)\\b`, 'i')],
  ['a settings or rules file', /(?:settings(?:\.local)?\.json|\.codex[\\/]rules)/i],
  ['a secret or key command', new RegExp(`${START}(?:gh auth|gh secret|cmdkey)\\b|toolkit-env`, 'i')],
  ['an MCP tool', /^mcp__/i],
]);

// ---- paths: a default-deny reader ----------------------------------------------------------------

// A path may go into a permission line only when every character is a letter, a digit or one of
// space _ . - / : and it is absolute with no `..` part and no network share. Anything else is
// refused: a quote, a wildcard or a shell character would change what the line matches.
function safePath(input, platform) {
  if (typeof input !== 'string' || !input || input.length > 400) return null;
  const text = platform === 'win32' ? input.replace(/\\/g, '/') : input;
  if (!/^[\p{L}\p{N} _.\-/:]+$/u.test(text)) return null;
  if (text.startsWith('//') || text.split('/').some(part => part === '..' || part === '.')) return null;
  if (platform === 'win32' ? !/^[A-Za-z]:\/[^:]*$/.test(text) : !(text.startsWith('/') && !text.includes(':'))) return null;
  if (/\/$/.test(text) || /\/\//.test(text) || /(?:^|\/) | (?:\/|$)/.test(text)) return null;
  return text;
}
// Toolkit's own convention for a path in a command: forward slashes inside double quotes.

// owner/name from a github.com remote URL, lower case; null for anything else.
function githubSlug(remote) {
  const match = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec(String(remote || '').trim());
  return match ? match[1].toLowerCase() : null;
}

// ---- the owner object ----------------------------------------------------------------------------

class PermissionBlocks {
  // #path follows the platform the lines are for, so a path is read the way that computer reads it.
  #fs; #home; #platform; #environment; #run; #cwd; #path; #mergedRead;

  // `mergedRead` (root => { binding, status }) is mergedReadOf unless a test's temporary computer
  // gives its own.
  constructor({ fs = nodeFs, home = os.homedir(), platform = process.platform, environment = process.env, run = spawnSync, cwd = process.cwd(), mergedRead = mergedReadOf } = {}) {
    this.#fs = fs; this.#home = home; this.#platform = platform; this.#environment = environment; this.#run = run; this.#cwd = cwd; this.#mergedRead = mergedRead;
    this.#path = platform === 'win32' ? path.win32 : path.posix;
  }

  #readJson(file) {
    try { return JSON.parse(this.#fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); } catch { return null; }
  }

  // The managed checkout Toolkit runs from on this computer, as a safe forward-slash path.
  // requireScripts: false lets --remove name the lines of a recorded Toolkit folder that is gone.
  managedCheckout({ requireScripts = true } = {}) {
    const state = this.#readJson(path.join(this.#home, '.ai-agent-toolkit', 'current', 'state.json'));
    const recorded = state && typeof state.repo_path === 'string' ? state.repo_path : '';
    if (!recorded) throw new PermissionsError('this computer has no recorded Toolkit folder, so no line can be pinned to it.', 'run setup toolkit, then toolkit permissions again.');
    const safe = safePath(recorded, this.#platform);
    if (!safe) throw new PermissionsError('the Toolkit folder path holds a character a permission line cannot carry safely (only letters, digits, space, _ . - are printed).', 'move the Toolkit folder to a plain path with setup toolkit, then run toolkit permissions again.');
    if (requireScripts && !this.#fs.existsSync(this.#path.join(recorded, ...PROGRAMME.split('/')))) throw new PermissionsError('the recorded Toolkit folder does not hold the Toolkit scripts.', 'run setup toolkit to repair it, then toolkit permissions again.');
    return { recorded, safe };
  }

  #git(cwd, args) {
    const result = this.#run('git', ['-C', cwd, ...args], { encoding: 'utf8', timeout: 15000, windowsHide: true });
    return result && result.status === 0 ? String(result.stdout || '').trim() : null;
  }

  // The repository the repo block is for: the main checkout of --repo-root or the current folder,
  // with a readable binding that says governance is enabled. Null with a reason otherwise.
  repository(repoRoot) {
    const start = this.#path.resolve(repoRoot || this.#cwd);
    const common = this.#git(start, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
    if (!common) return { ok: false, reason: 'this folder is not inside a Git repository.' };
    const root = this.#path.basename(common) === '.git' ? this.#path.dirname(common) : this.#git(start, ['rev-parse', '--show-toplevel']);
    if (!root) return { ok: false, reason: 'the repository\'s main folder could not be found.' };
    // A read that fails adds no block, as an unread merged file decides nothing everywhere else, and
    // says so with the step that reads it.
    let read = null;
    try { read = this.#mergedRead(root); } catch { read = null; }
    if (read && read.binding) return { ok: true, root, binding: read.binding };
    if (!read || UNREAD.includes(read.status)) {
      return { ok: false, reason: 'this computer has not read this repository\'s programme file from its default branch yet, or could not read what it saved.', next: 'say toolkit governance in this repository, which reads it, then ask for toolkit permissions again.', unread: true };
    }
    return { ok: false, reason: 'this repository\'s default branch has no Toolkit programme file with governance enabled, as this computer last read it.' };
  }

  // Builds the blocks. Returns { blocks: [...], stops: [...], coverage: [...] }.
  build({ host = 'claude', scope = 'all', repoRoot = null, requireScripts = true } = {}) {
    const managed = this.managedCheckout({ requireScripts });
    const windows = this.#platform === 'win32';
    const tools = host === 'claude' ? (windows ? ['Bash', 'PowerShell'] : ['Bash']) : ['codex'];
    const stops = [];
    const blocks = [];
    const coverage = [];
    const tableIds = new Set();
    const commandOf = row => (row.kind === 'script' ? `node ${quotedPath(`${managed.safe}/${row.script}`)}${row.sub ? ` ${row.sub}` : ''}` : row.command);
    const emit = rows => {
      const allow = [], ask = [], entries = [], prompts = [];
      for (const row of rows) {
        const command = commandOf(row);
        const forms = row.forms || [' *'];
        const tokens = row.kind === 'script' ? ['node', `${managed.safe}/${row.script}`, ...(row.sub ? [row.sub] : [])] : command.split(' ');
        if (host === 'codex' && row.codex === false) { prompts.push({ command, tokens, why: CODEX_OPEN }); continue; }
        entries.push({ id: row.id, command, tokens, guard: row.guard });
        tableIds.add(row.id);
        const name = row.kind === 'script' ? path.posix.basename(row.script) : command;
        for (const form of forms) coverage.push({ line: `${command}${form}`, name, rest: `${row.sub ? ` ${row.sub}` : ''}${form}`, guard: row.guard });
        for (const tool of tools) {
          if (tool === 'codex') continue;
          for (const form of forms) allow.push(`${tool}(${command}${form})`);
          for (const net of ASK_NETS[row.id] || []) ask.push(`${tool}(${command} ${net.after})`);
        }
      }
      return { allow, ask, entries, prompts };
    };

    if (scope === 'computer' || scope === 'all') {
      const made = emit(ROWS.filter(row => row.scope === 'computer'));
      const excluded = [
        ...Object.keys(PROGRAMME_ASK).map(sub => ({ command: `node ${quotedPath(`${managed.safe}/${PROGRAMME}`)} ${sub}`, tokens: ['node', `${managed.safe}/${PROGRAMME}`, sub], why: PROGRAMME_ASK[sub] })),
        // Codex rules match from the start of the command, so --apply and --remove must be the first argument.
        ...OWNER_FLAGS.map(flag => ({ command: `node ${quotedPath(`${managed.safe}/repo/scripts/toolkit-permissions.cjs`)} ${flag}`, tokens: ['node', `${managed.safe}/repo/scripts/toolkit-permissions.cjs`, flag], why: APPLY_WHY })),
      ];
      blocks.push(this.#block({ host, scope: 'computer', made, excluded: [...excluded, ...made.prompts],
        target: host === 'claude' ? path.join(this.#environment.CLAUDE_CONFIG_DIR || path.join(this.#home, '.claude'), 'settings.json') : path.join(this.#environment.CODEX_HOME || path.join(this.#home, '.codex'), 'rules', 'toolkit.rules') }));
    }

    if (scope === 'repo' || scope === 'all') {
      const repo = this.repository(repoRoot);
      if (!repo.ok) stops.push({ scope: 'repo', stopped: `no repo block: ${repo.reason}`, next: repo.next || 'run toolkit permissions inside a repository with Toolkit governance on.', ...(repo.unread ? { unread: true } : {}) });
      else {
        const made = emit(ROWS.filter(row => row.scope === 'repo'));
        blocks.push(this.#block({ host, scope: 'repo', made, excluded: made.prompts, root: safePath(repo.root, this.#platform),
          target: host === 'claude' ? this.#path.join(repo.root, '.claude', 'settings.local.json') : this.#path.join(repo.root, '.codex', 'rules', 'toolkit.rules') }));
      }
    }

    for (const block of blocks) for (const line of block.allow) {
      const hit = NEVER.find(([, pattern]) => pattern.test(line));
      if (hit) throw new PermissionsError(`a line would hold ${hit[0]}, which no block may carry.`, 'report this as a Toolkit bug; nothing was printed.');
    }
    const table = TABLE_GROUPS.filter(group => group.ids.some(id => tableIds.has(id)))
      .map(group => ({ name: group.name, does: group.does, asks: group.asks, checked: group.checked, scope: ROWS.find(row => row.id === group.ids[0]).scope }));
    return { managed: managed.safe, blocks, stops, coverage, table };
  }

  #block({ host, scope, made, excluded, target, root = null }) {
    if (host === 'claude') {
      const ask = [...made.ask];
      const autoMode = scope === 'computer' ? [...AUTO_MODE_ALLOW] : [];
      const settings = { permissions: { allow: made.allow, ...(ask.length ? { ask } : {}) }, ...(autoMode.length ? { autoMode: { allow: ['$defaults', ...autoMode] } } : {}) };
      return { host, scope, target, ...(scope === 'repo' ? { root } : {}), allow: made.allow, ask, autoMode, autoMark: AUTO_MODE_MARK, excluded, text: JSON.stringify(settings, null, 2) };
    }
    const rule = (tokens, decision, why) => `prefix_rule(\n    pattern = ${JSON.stringify(tokens)},\n    decision = "${decision}",\n    justification = ${JSON.stringify(why)},\n    match = [${JSON.stringify(tokens)}],\n)`;
    const rules = [
      ...made.entries.map(entry => rule(entry.tokens, 'allow', entry.guard)),
      ...excluded.map(entry => rule(entry.tokens, 'prompt', entry.why)),
    ];
    const text = `# Toolkit permission block (${scope}). Printed by toolkit permissions; pasted by the owner.\n${rules.join('\n')}\n`;
    return { host, scope, target, allow: made.entries.map(entry => entry.command), ask: excluded.map(entry => entry.command), excluded, text };
  }

  // Read-only: which of the block's lines the named Claude Code settings file holds.
  check(file, built) {
    const settings = this.#readJson(path.resolve(file));
    if (!settings) throw new PermissionsError('that file could not be read as JSON.', 'name a Claude Code settings file.');
    const list = key => (Array.isArray(settings.permissions?.[key]) ? settings.permissions[key].filter(item => typeof item === 'string') : []);
    // An old Toolkit line is a node line for a script Toolkit has shipped in a block (today's rows or a
    // retired one), in any folder, that the block no longer holds. Any other node line is the owner's.
    const shipped = shippedScripts(ROWS);
    const auto = Array.isArray(settings.autoMode?.allow) ? settings.autoMode.allow.filter(item => typeof item === 'string') : [];
    return built.blocks.map(block => ({
      scope: block.scope,
      missing: [...block.allow.filter(line => !list('allow').includes(line)), ...block.ask.filter(line => !list('ask').includes(line))],
      stale: list('allow').filter(line => oldToolkitLine(line, shipped) && !block.allow.includes(line)),
      // Old Toolkit ask lines the block no longer carries (an earlier block's asks).
      stale_ask: list('ask').filter(line => oldToolkitLine(line, shipped) && !block.ask.includes(line)),
      // Toolkit's auto mode rule (computer file only): missing, or an old Toolkit rule.
      auto_missing: (block.autoMode || []).filter(rule => !auto.includes(rule)),
      auto_old: block.scope === 'computer' ? auto.filter(rule => rule.startsWith(AUTO_MODE_MARK) && !(block.autoMode || []).includes(rule)) : [],
    }));
  }

  // Read-only: how each built block's file compares with it, as { scope, host, target, wanted, missing,
  // stale, unreadable }. The one place lines are counted: the short print and permissionsState (the
  // hooks, the governance bank and setup) both use it. A file that is not there misses every line; a
  // Claude Code file that is not JSON is unreadable, with no count.
  fileStates(built) {
    return built.blocks.map(block => {
      const base = { scope: block.scope, host: block.host, target: block.target };
      if (block.host === 'codex') {
        let text = null;
        try { text = this.#fs.readFileSync(block.target, 'utf8'); } catch { text = null; }
        const have = ruleKeys(text);
        const want = ruleKeys(block.text);
        return { ...base, wanted: want.length, missing: want.filter(key => !have.includes(key)).length, stale: have.filter(key => !want.includes(key)).length, unreadable: false };
      }
      const wanted = block.allow.length + block.ask.length + (block.autoMode || []).length;
      if (!this.#fs.existsSync(block.target)) return { ...base, wanted, missing: wanted, stale: 0, unreadable: false };
      let report;
      try { report = this.check(block.target, { blocks: [block] })[0]; } catch (error) {
        if (!(error instanceof PermissionsError)) throw error;
        return { ...base, wanted, missing: null, stale: null, unreadable: true };
      }
      return { ...base, wanted, missing: report.missing.length + report.auto_missing.length, stale: report.stale.length + report.stale_ask.length + report.auto_old.length, unreadable: false };
    });
  }
}

// ---- command line --------------------------------------------------------------------------------

const USAGE = 'Usage: node repo/scripts/toolkit-permissions.cjs [--host claude|codex] [--scope computer|repo|all] [--repo-root <checkout>] [--details]\n'
  + '       node repo/scripts/toolkit-permissions.cjs [--host claude|codex] [--scope computer|repo|all] [--repo-root <checkout>] [--format allowed-tools] [--json]\n'
  + '       node repo/scripts/toolkit-permissions.cjs --check <settings file> [--scope computer|repo]\n'
  + '       node repo/scripts/toolkit-permissions.cjs --review [--host claude] [--repo-root <checkout>] [--all] [--drop <ids>] [--json]   (read-only)\n'
  + '       node repo/scripts/toolkit-permissions.cjs --apply|--remove [--host claude|codex] [--repo-root <checkout>] [--drop <ids> --preview <code>]   (the owner, in their own terminal)\n';

function parseArgs(argv) {
  const options = { host: 'claude', scope: 'all', format: 'text', json: false, details: false, repoRoot: null, check: null };
  const values = { '--host': ['host', ['claude', 'codex']], '--scope': ['scope', ['computer', 'repo', 'all']], '--format': ['format', ['text', 'allowed-tools']], '--repo-root': ['repoRoot'], '--check': ['check'] };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (OWNER_FLAGS.includes(arg)) throw new PermissionsError(`${arg} goes first, on its own or with --host and --repo-root only.`, 'see the usage line.', 2);
    if (arg === '--json') { options.json = true; continue; }
    if (arg === '--details') { options.details = true; continue; }
    const spec = values[arg];
    const value = spec ? argv[index += 1] : undefined;
    if (!spec || value === undefined || value.startsWith('--') || (spec[1] && !spec[1].includes(value))) throw new PermissionsError(`unknown or incomplete argument ${JSON.stringify(arg)}.`, 'see the usage line.', 2);
    options[spec[0]] = value;
  }
  if (options.check && options.host !== 'claude') throw new PermissionsError('--check reads a Claude Code settings file only.', 'drop --host codex.', 2);
  if (options.details && (options.check || options.json || options.format !== 'text')) throw new PermissionsError('--details goes with the plain print only, not with --check, --json or --format allowed-tools.', 'drop one of them.', 2);
  return options;
}

// The short print, the default: one state line naming each file with its missing and old counts, any
// stop, the owner's one --apply command only when it would change something, and the offer of the
// details (--details) last. It reads the files and writes nothing.
const OFFER = 'Want to see what these lines let an agent do and what still checks them? Say yes for the details.';
function brief(built, states, options) {
  const app = options.host === 'codex' ? 'Codex' : 'Claude Code';
  // The Codex repo rules are pasted by hand: --apply writes only Toolkit's files that it names.
  const byHand = state => state.host === 'codex' && state.scope === 'repo';
  const count = state => {
    if (state.unreadable) return 'could not be read as JSON';
    const parts = [state.missing ? `${state.missing} missing` : '', state.stale ? `${state.stale} old` : ''].filter(Boolean);
    if (!parts.length) return 'up to date';
    return `${parts.join(', ')}${byHand(state) ? ', pasted by hand (say yes for the details)' : ''}`;
  };
  const kind = state => `${state.scope === 'computer' ? 'computer' : 'repository'} ${state.host === 'codex' ? 'rules' : 'settings'}`;
  // In backticks: the agent shows this as chat text, where a bare Windows path loses the backslash
  // before `.claude` and `.codex` (Markdown reads `\.` as an escaped dot).
  const file = target => `\`${target}\``;
  // No file to name (only a repo block was asked for, and it stopped): the stop line says why.
  const lines = states.length ? [`Toolkit permission lines for ${app}: ${states.map(state => `${kind(state)} (${file(state.target)}) ${count(state)}`).join('; ')}.`] : [];
  const unreadable = states.filter(state => state.unreadable);
  for (const state of unreadable) lines.push(`Stopped: ${file(state.target)} could not be read as JSON, so its lines were not counted and --apply would stop on it. Next: fix that file by hand, then run toolkit permissions again.`);
  for (const stop of built.stops) lines.push(`Stopped: ${stop.stopped} Next: ${stop.next}`);
  if (!unreadable.length && states.some(state => !byHand(state) && (state.missing || state.stale))) {
    const shortcut = applyLine(built);
    lines.push('', `Run this once in your own PowerShell or terminal, then press Enter. It shows the changes first, backs up each file and merges ${shortcut.what}. Agents never run it.`, '```powershell', shortcut.command, '```');
  }
  lines.push('', OFFER);
  return lines;
}

function describe(built, options) {
  const shortcut = applyLine(built);
  // The owner's one command opens the print and closes it, so it is not lost below the blocks.
  const lines = [`Toolkit permission blocks. To add them, paste this one command into your own PowerShell or terminal, then press Enter. It shows the changes first, backs up each file and merges ${shortcut.what}. Agents never run it. Or paste the blocks below by hand; an agent writes them only when you ask it to.`, '', `    ${shortcut.command}`, ''];
  lines.push(...permissionsTable(built), '');
  for (const block of built.blocks) {
    const app = block.host === 'claude' ? 'Claude Code' : 'Codex';
    lines.push(`== ${block.scope === 'computer' ? 'Computer block' : 'Repo block'} for ${app} ==`);
    lines.push(`Paste into: ${block.target}`);
    lines.push(block.host === 'claude'
      ? 'Add these lines to the "permissions" lists already in that file; keep every line that is there. Paste nothing else.'
      : 'Add these rules to that file; keep every rule that is there. Check each with: codex execpolicy check --rules <that file> <the command>. These Codex rules are not yet proven on a real Windows install. A Codex rule allows anything after its prefix, so the commands that need an exact form or must ask for a flag are prompt rules here.');
    lines.push('', block.text.trimEnd(), '');
    if (block.excluded.length) lines.push('Left out on purpose, so they keep asking:', ...block.excluded.map(entry => `- ${entry.command}: ${entry.why}`), '');
  }
  for (const stop of built.stops) lines.push(`Stopped: ${stop.stopped} Next: ${stop.next}`);
  if (built.stops.length) lines.push('');
  lines.push('What still checks each line:', ...guardLines(built.coverage), '');
  lines.push('Never in a block: merges, closes, deletes outside the cleanup and store commands, raw git pushes, history rewrites, settings edits, secrets and real keys. Those keep asking. Evidence store work goes through the store command, which pushes only the bound store branch and never forces; the shell hook refuses a raw push to a store bound on this computer.');
  lines.push(`Agents: write each command exactly as its line shows (node, then the full path in forward slashes inside double quotes), one command per call, so the line matches. A line with no * matches only that exact command.`);
  if (options.host === 'claude') lines.push(`To take every Toolkit line out again, run ${applyLine(built, '--remove').command} in your own terminal. Run toolkit permissions again after the Toolkit folder moves.`);
  lines.push(`Owner shortcut: paste this one command into your own PowerShell or terminal, then press Enter. It shows the changes first, backs up each file and merges ${shortcut.what}. Agents never run it.`, '', `    ${shortcut.command}`);
  return lines;
}

// One line per guard, naming every line it covers in short (the script's file name, then each
// subcommand), so a guard shared by many lines is said once.
function guardLines(coverage) {
  const groups = new Map();
  for (const row of coverage) {
    if (!groups.has(row.guard)) groups.set(row.guard, []);
    const items = groups.get(row.guard);
    items.push(items.length && coverage.find(other => other.guard === row.guard && other.name === row.name) !== row ? row.rest.trim() : `${row.name}${row.rest}`);
  }
  return [...groups].map(([guard, items]) => `- ${items.join(', ')}: ${guard}`);
}

// The plain-English table of what the blocks allow. Only Toolkit's own commands and this
// repository's comments: nothing else is ever in a block.
function permissionsTable(built) {
  const cell = text => String(text).replace(/[\\|]/g, match => `\\${match}`);
  return [
    'What these blocks let an agent do without asking (Toolkit\'s own commands only):',
    '',
    '| Command | Lets the agent | Still asks for | Still checked by |',
    '| --- | --- | --- | --- |',
    ...built.table.map(row => `| ${cell(row.name)}${row.scope === 'repo' ? ' (this repository)' : ''} | ${cell(row.does)} | ${cell(row.asks.length ? row.asks.map(item => (/^--/.test(item) ? `\`${item}\`` : item)).join(', ') : 'nothing extra')} | ${cell(row.checked)} |`),
    '',
    'Never in any block: merges, closes, deletes outside cleanup and the store, force-pushes, history rewrites, settings edits, secrets and keys.',
  ];
}

// The owner's one command (--apply, or --remove), with --repo-root when a Claude Code repo block was
// printed for a repository whose path a command line can carry safely.
// `host` limits it to one app (the governance bank asks per app).
function applyLine(built, flag = '--apply', host = null) {
  const repo = built.blocks.find(block => block.host === 'claude' && block.scope === 'repo');
  const command = `node ${quotedPath(`${built.managed}/repo/scripts/toolkit-permissions.cjs`)} ${flag}${host ? ` --host ${host}` : ''}${repo && repo.root ? ` --repo-root ${quotedPath(repo.root)}` : ''}`;
  const what = repo ? (repo.root ? 'the computer blocks and this repository\'s Claude Code block' : 'the computer blocks, and this repository\'s Claude Code block when you run it from the repository\'s folder') : 'the computer blocks';
  return { command, what };
}

// --review, --apply and --remove run toolkit-permissions-cli.cjs as their own process, in this
// terminal: hooks load this file, and that one holds Claude Code's own tool names (see its header).
const CLI_FLAGS = Object.freeze(['--review', ...OWNER_FLAGS]);
// Set only for the CLI process this file starts; the CLI refuses to run as a script without it.
const CLI_MARK = 'TOOLKIT_PERMISSIONS_CLI';
function runCli(argv) {
  const result = spawnSync(process.execPath, [path.join(__dirname, 'toolkit-permissions-cli.cjs'), ...argv], { stdio: 'inherit', windowsHide: false, env: { ...process.env, [CLI_MARK]: '1' } });
  return Number.isInteger(result.status) ? result.status : 1;
}

function main(argv = process.argv.slice(2), deps = {}) {
  if (CLI_FLAGS.includes(argv[0])) {
    // Handed deps (a test's temporary computer) would be lost in the child, which reads the real files.
    if (Object.keys(deps).length) throw new Error(`${argv[0]} runs in toolkit-permissions-cli.cjs: call its main with these deps.`);
    return runCli(argv);
  }
  const out = deps.stdout || (text => process.stdout.write(text));
  const err = deps.stderr || (text => process.stderr.write(text));
  let options;
  try { options = parseArgs(argv); }
  catch (error) { err(`${error.message}\n${USAGE}`); return 2; }
  try {
    const owner = new PermissionBlocks(deps);
    const built = owner.build(options);
    if (options.check) {
      const report = owner.check(options.check, built);
      const wanted = report.filter(item => options.scope === 'all' || item.scope === options.scope);
      if (options.json) out(`${JSON.stringify({ check: wanted }, null, 2)}\n`);
      else for (const item of wanted) {
        const missing = [...item.missing, ...item.auto_missing.map(rule => `auto mode rule: ${rule}`)];
        const stale = [...item.stale, ...item.stale_ask, ...item.auto_old.map(rule => `auto mode rule: ${rule}`)];
        out(`${item.scope} block: ${missing.length} missing, ${stale.length} stale.\n${[...missing.map(line => `- missing: ${line}`), ...stale.map(line => `- stale (points at another Toolkit folder or a retired line): ${line}`)].join('\n')}${missing.length + stale.length ? '\n' : ''}`);
      }
      return wanted.some(item => item.missing.length || item.stale.length || item.stale_ask.length || item.auto_missing.length || item.auto_old.length) ? 1 : 0;
    }
    if (options.json) out(`${JSON.stringify(built, null, 2)}\n`);
    else if (options.format === 'allowed-tools') out(`${built.blocks.flatMap(block => block.allow).join('\n')}\n`);
    else if (options.details) out(`${describe(built, options).join('\n')}\n`);
    else {
      const states = owner.fileStates(built);
      out(`${brief(built, states, options).join('\n')}\n`);
      return built.stops.length || states.some(state => state.unreadable) ? 1 : 0;
    }
    return built.stops.length ? 1 : 0;
  } catch (error) {
    if (!(error instanceof PermissionsError)) throw error;
    err(`${error.message}\n`);
    return error.exitCode;
  }
}

// How this computer's Toolkit permission lines for this app compare with what Toolkit would write:
// { checked, host, app (its name for the owner), missing, stale, update, remove }. Reads local files only, so the governance bank and the
// session-start line both use it. The lines that are not Toolkit's: toolkit-permissions-cli.cjs
// permissionsWithReview.
function permissionsState(root, { host = require('./agent-host-markers.cjs').detectAgentHost() === 'codex' ? 'codex' : 'claude' } = {}) {
  const owner = new PermissionBlocks();
  const built = owner.build({ host, scope: host === 'claude' ? 'all' : 'computer', repoRoot: root });
  const states = owner.fileStates(built);
  // A file that is not JSON stops the count, as it stops --apply; callers show it as not checked.
  if (states.some(state => state.unreadable)) throw new PermissionsError('that file could not be read as JSON.', 'name a Claude Code settings file.');
  // Every Toolkit line this app should have: missing equal to it, with no old line, means the lines
  // were never set up on this computer (toolkit-governance-ready.cjs holds on that, not on drift).
  const sum = key => states.reduce((total, state) => total + state[key], 0);
  const [wanted, missing, stale] = [sum('wanted'), sum('missing'), sum('stale')];
  // The repository's own block, counted in the totals whenever governance is on here; null when not.
  const repoState = states.find(state => state.scope === 'repo');
  const repo = repoState ? { missing: repoState.missing, stale: repoState.stale } : null;
  return { checked: true, host, app: host === 'codex' ? 'Codex' : 'Claude Code', wanted, missing, stale, repo, update: applyLine(built, '--apply', host).command, remove: applyLine(built, '--remove', host).command };
}

// Exports first: --apply loads toolkit-permissions-apply.cjs, which reads PermissionBlocks from here.
module.exports = Object.freeze({ CLI_MARK, AUTO_MODE_MARK, AUTO_MODE_ALLOW, RETIRED_SCRIPTS, USAGE, allowedCommand, allowLineMatches, nodeScript, shippedScripts, oldToolkitLine, ruleKeys, PermissionBlocks, permissionsState, linesPlaces, PermissionsError, applyLine, permissionsTable, TABLE_GROUPS, ROWS, ASK_NETS, NEVER, GUARDS, githubSlug, PROGRAMME_ALLOW, PROGRAMME_ASK, safePath, parseArgs, main });

if (require.main === module) Promise.resolve(main()).then((code) => { process.exitCode = code; });
