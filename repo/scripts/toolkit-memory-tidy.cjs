#!/usr/bin/env node
'use strict';

// Memory tidy: the controller of any repository compares that repository's Claude Code memory notes
// with the installed Toolkit release and, only on the owner's yes to an exact preview, removes,
// rewrites or retires the notes the owner picked. It prevents notes that restate a Toolkit default,
// contradict a newer one or work around a fixed bug from winning over Toolkit in later chats, and
// keeps rules that only one repository's memory carries from staying hidden from every other user.
//
//   node toolkit-memory-tidy.cjs find    [--repo-root <checkout>]
//   node toolkit-memory-tidy.cjs check   --out <worksheet.json> [--carry <earlier worksheet.json>] [--include <memory folder>]... [--repo-root <checkout>]
//   node toolkit-memory-tidy.cjs verify  --worksheet <worksheet.json> [--repo-root <checkout>]
//   node toolkit-memory-tidy.cjs preview --worksheet <worksheet.json> --plan <code> --pick <n,n,...> [--repo-root <checkout>]
//   node toolkit-memory-tidy.cjs keep-all --worksheet <worksheet.json>
//   node toolkit-memory-tidy.cjs apply   --worksheet <worksheet.json> --pick <n,n,...> --preview <code> [--repo-root <checkout>]
//   node toolkit-memory-tidy.cjs restore --backup <folder> [--repo-root <checkout>]
//   node toolkit-memory-tidy.cjs restore-note --backup <folder> --note <file> [--repo-root <checkout>]
//   node toolkit-memory-tidy.cjs recheck [--all] [--repo-root <checkout>]
//
// Flow: find lists the folders; check writes a worksheet (one row per note and per index problem)
// outside any tracked tree; the agent fills one verdict per note; verify checks every verdict against
// this release's own text and prints the owner's list and a plan code; the owner answers "keep
// everything" (keep-all) or picks numbers; preview shows exactly the lines that would change, as diffs,
// and a preview code; only after the owner's yes to that preview, apply backs up each touched folder
// whole and makes exactly those changes; restore puts a backup back.
//
// Verdicts: default (already a Toolkit default: goes), outdated (out of date or against Toolkit: goes
// or is rewritten), repo-fact (this repository's own fact: stays, or goes once its new home in the
// repository holds its line), owner-preference (the owner's own preference: only marked; it stays
// unless the owner picks it), gap (a Toolkit gap: stays until Toolkit fixes it), keep (kept as
// memory, with why). A note goes only with a quote this release holds verbatim in its rules, docs,
// skills or hooks (or, for outdated, a Toolkit path the note names that this release lacks).
//
// What the owner sees (toolkit-memory-tidy-text.cjs): the list is one table of only what is proposed for
// removal or a rewrite, with one line that counts the rest; the preview shows a removed note as one line
// and its MEMORY.md line, and a rewritten one as its changed lines, never a full text. The failure it
// prevents: the few notes to decide on are lost among the many that stay.
//
// Repeats: check lists the MEMORY.md lines that point at no note file (`no-note`), a second line for a
// note (`duplicate`) and a line to a note that is gone (`missing`), and flags a note whose words are
// largely in another (`repeats`). A note that repeats another goes with the `repeat` verdict and a quote
// the other note holds, and only while that other note stays; a no-note line goes with the agent's
// one-line `why`. The failure it prevents: the same facts kept twice, the old copy still steering chats.
//
// Carried verdicts: `check --carry <earlier worksheet>` starts from the verdicts given before Toolkit or
// the memory changed, matched by note file. A verdict whose note, flags or evidence changed keeps its
// text but is marked in `recheck`, and verify refuses it until the agent judged it again and set
// `recheck` to null. The failure it prevents: an update in the middle of a tidy throws every verdict away.
//
// Reading: each verdict carries `read`, 6 or more words copied from the note's body that are not in
// its description or name; it is null only when check found the body adds no such words (body_new
// false), and the list (for a proposed note) and the store summary say so. The failure it prevents:
// verdicts written from the index descriptions alone, with no note opened.
//
// Workaround notes: a note that works around a bug names the task that fixes it,
// `Works around: <owner>/<repo>#<n>, Toolkit <x.y.z>` (a bare `#<n>` is this repository's), anywhere
// in the note (at most 5 ties, outside code). check reads each tie with a default-deny reader
// (another form counts as unread and is listed) and makes one bounded GitHub read (at most 20
// issues, through gh, of this repository's own issues); a note whose issue has closed is flagged
// `issue-closed`. A failed read, or an issue GitHub cannot resolve, is one visible note and flags
// nothing for it. verify reads the same issues again and refuses flags GitHub does not show now. The
// agent checks that the fix shipped in this release before it judges a flagged note out of date.
// The failure it prevents: a note written to work around a bug outlives the fix.
//
// Programme facts: check also flags a note (or its MEMORY.md line) that names an earlier controller
// writer or epoch than the parent document holds (`controller-superseded`), a lane count other than
// this computer's controller settings (`lane-count`), or a Toolkit path this release lacks
// (`missing-path`), with what each names; facts it cannot read are one visible note and flag
// nothing. verify reads them again and refuses flags that differ. A flag never removes a note: the
// agent judges it, an outdated verdict may cite a confirmed controller or lane flag as `{ flag }`
// evidence, and a rewrite may replace the note's MEMORY.md line too (`index_line`). Every change
// goes only on the owner's pick and yes to the exact preview. The failure it prevents: a note that
// contradicts the current holder, lane setting or release keeps steering later chats.
//
// Removed notes: apply records each note it removes in its backup (toolkit-memory-tidy-tombstones.cjs)
// before changing any, and recheck (after apply, at each check, by hand, and from the bridge after a
// Toolkit update) checks that each is still gone, still in its backup and still covered by the text
// its removal quoted. A lost cover names the note and offers restore-note, which puts back only that
// note and its MEMORY.md line on the owner's yes. The failure it prevents: a later release drops the
// Toolkit text a removal relied on, and the owner's rule is gone from both places unnoticed.
//
// Scope: only the memory folders of the repository it runs for (by Git identity), never another
// repository's, a parent folder's, Projects or Codex. It writes no file outside those memory folders
// except the worksheet and its store summary at the path the agent names, and its backups in
// Toolkit's backups folder (~/.ai-agent-toolkit/backups/memory-tidy/<folder id>/<preview code>/,
// outside every memory folder and Claude Code's cleanup, and kept by remove toolkit). It never writes
// AGENTS.md or the owner's instructions: a moved note goes only once its new home already holds its
// line. apply is all or nothing: it backs up every folder it will change before changing any, and on
// any failure puts every changed folder back. apply, restore and restore-note refuse gate and helper
// sessions; recheck only reads, in any session.
//
// Host facts, from the Claude Code memory docs (https://code.claude.com/docs/en/memory, sections
// "Auto memory", "How it works" and "Storage location", read 26 Nov 2026): each git repository has
// one memory folder, <config dir>/projects/<project>/memory, shared by all its worktrees and
// subfolders; `autoMemoryDirectory` (any settings scope; an absolute path or one starting with ~/)
// moves it; `CLAUDE_CODE_PROJECT_DIR_NAME` beside `CLAUDE_CONFIG_DIR` names <project>; the first 200
// lines or 25 KB of MEMORY.md, whichever comes first, load at session start and topic notes are read
// on demand; memory files are plain markdown the user may edit or delete; memory is per machine.
// Not in the docs: how <project> is spelled from a path. find therefore also reads the working folder
// recorded in each project folder's chat transcripts. A policy or --settings `autoMemoryDirectory`
// is not visible to this tool, and find says so.
//
// Exit codes: 0 done, 1 refused or held (the message says why and what to do), 2 could not run.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { findBlocks } = require('./toolkit-managed-block.cjs');
const noteFacts = require('./toolkit-memory-tidy-facts.cjs');
const tombstones = require('./toolkit-memory-tidy-tombstones.cjs');
const { VERDICTS, actionOf, ownerList, previewText, problemWords } = require('./toolkit-memory-tidy-text.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const SCHEMA = 'toolkit-memory-tidy/3';
const ANY_SCHEMA = /^toolkit-memory-tidy\/[1-9][0-9]{0,3}$/;
const { MANIFEST_SCHEMA, canon, folderId } = tombstones;
const INDEX = 'MEMORY.md';
const START_LINES = 200;
const START_BYTES = 25 * 1024;
const MAX_WORKSHEET = 5 * 1024 * 1024;
const MAX_NOTE = 256 * 1024;
const TRANSCRIPT_HEAD = 64 * 1024;
const TRANSCRIPTS_READ = 20;
const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const CODE = /^[0-9a-f]{16}$/;
const WIN = process.platform === 'win32';

const VERDICT_ORDER = Object.keys(VERDICTS);
const FOLDER_KINDS = Object.freeze({ main: 'main folder', worktree: 'old worktree folder', clone: 'another clone', setting: 'folder set by autoMemoryDirectory', named: 'folder named by CLAUDE_CODE_PROJECT_DIR_NAME', included: 'unresolved folder, included' });

// Where a removal's quote may come from (tombstones.evidenceFile): the release's current rules, docs,
// skills, controller pages and scripts, never history, audits or third-party text. AGENTS.md is the
// Toolkit repository's own file, so it is proof only for that repository's notes.
const { EVIDENCE_ROOTS, REPOSITORY_RULES } = tombstones;
const RELATIVE_PATH = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;
const RULE_LINE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const TOOLKIT_PATH = /^(?:repo|skills|\.claude-plugin|\.codex-plugin)\/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;
const ROUTE = /^(?:#[1-9][0-9]{0,6}|new)$/;
const { INVISIBLE, bodyOf, tiesOf } = noteFacts;
const TIES_READ = 20;
// What check flags on a note, in this order: a closed fix task, an earlier controller or epoch, a lane
// count other than this computer's setting, a Toolkit path this release lacks, another note that says
// much the same. A flag never removes a note; the owner's list says it for a proposed note and counts it
// for the rest.
const NOTE_FLAGS = Object.freeze(['issue-closed', 'controller-superseded', 'lane-count', 'missing-path', 'repeats']);
const PROGRAMME_FLAGS = NOTE_FLAGS.slice(1, 4);
// Flags an outdated verdict may cite as its evidence ({ flag }), once verify confirms them again.
const EVIDENCE_FLAGS = Object.freeze(['controller-superseded', 'lane-count']);
const FLAG_WORDS = Object.freeze({ 'controller-superseded': 'an earlier controller', 'lane-count': 'another lane count', 'missing-path': 'a Toolkit path this release lacks' });

class TidyError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

// ---- Small pure helpers ----

const sha = data => crypto.createHash('sha256').update(data).digest('hex');
const code16 = value => sha(JSON.stringify(value)).slice(0, 16);
const fold = text => String(text).replace(/\s+/g, ' ').trim();
const plain = (value, max) => typeof value === 'string' && value.trim() !== '' && value.length <= max && !/[\r\n\t]/.test(value) && !INVISIBLE.test(value);
const wordCount = text => (fold(text).match(/\S+/g) || []).length;
const inside = (child, parent) => { const rel = path.relative(parent, child); return rel === '' || (!!rel && !rel.startsWith('..') && !path.isAbsolute(rel)); };
const projectName = folder => folder.replace(/[^A-Za-z0-9]/g, '-');
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const kb = bytes => `${(bytes / 1024).toFixed(1)} KB`;
// A failed read's reason for a visible note: its error code, else the start of its message.
const reasonOf = error => (error && /^[A-Z][A-Z0-9_]{2,60}$/.test(String(error.code)) ? error.code : String((error && error.message) || 'no answer').slice(0, 80));

function normOrigin(url) {
  if (!url) return null;
  let value = url.trim().toLowerCase().replace(/\.git\/?$/, '').replace(/\/+$/, '');
  value = value.replace(/^[a-z+]+:\/\/(?:[^@/]+@)?/, '').replace(/^[^@/]+@([^:/]+):/, '$1/');
  return value || null;
}

function git(cwd, args) {
  const result = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true });
  return result.status === 0 ? result.stdout.trim() : null;
}

// The Git identity of the checkout at `folder`: { common, main, origin() }, or null outside Git.
function repositoryAt(folder) {
  if (!fs.existsSync(folder)) return null;
  const out = git(folder, ['rev-parse', '--path-format=absolute', '--git-common-dir', '--show-toplevel']);
  if (!out) return null;
  const [common, top] = out.split(/\r?\n/);
  const main = path.basename(common) === '.git' ? path.dirname(path.resolve(common)) : path.resolve(top);
  let origin;
  return { common: canon(common), main, origin: () => (origin === undefined ? (origin = normOrigin(git(folder, ['config', '--get', 'remote.origin.url']))) : origin) };
}

// The working folders recorded in a project folder's chat transcripts (the first lines of each).
function transcriptFolders(projectFolder) {
  const found = new Set();
  let names = [];
  try { names = fs.readdirSync(projectFolder).filter(name => name.endsWith('.jsonl')); } catch { return []; }
  for (const name of names.slice(0, TRANSCRIPTS_READ)) {
    let text = '';
    try {
      const handle = fs.openSync(path.join(projectFolder, name), 'r');
      try { const buffer = Buffer.alloc(TRANSCRIPT_HEAD); text = buffer.subarray(0, fs.readSync(handle, buffer, 0, buffer.length, 0)).toString('utf8'); } finally { fs.closeSync(handle); }
    } catch { continue; }
    for (const line of text.split('\n')) {
      if (!line.includes('"cwd"')) continue;
      try { const cwd = JSON.parse(line).cwd; if (typeof cwd === 'string' && cwd) { found.add(cwd); break; } } catch { /* a cut line */ }
    }
  }
  return [...found];
}

// A note's frontmatter fields, or null when it has none.
function frontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!match) return null;
  const fields = {};
  let section = null;
  const unquote = value => value.trim().replace(/^(['"])(.*)\1$/, '$2');
  for (const raw of match[1].split(/\r?\n/)) {
    const top = /^([A-Za-z_][\w-]*):[ \t]*(.*)$/.exec(raw);
    const nested = /^[ \t]+([A-Za-z_][\w-]*):[ \t]*(.*)$/.exec(raw);
    if (top) { section = top[2].trim() === '' ? top[1] : null; if (!section) fields[top[1]] = unquote(top[2]); } else if (nested && section) fields[`${section}.${nested[1]}`] = unquote(nested[2]);
  }
  return { name: fields.name || null, description: fields.description || null, type: fields.type || fields['metadata.type'] || null };
}

// One gh GraphQL request for the state of each named issue: `asks` is [{ owner, name, numbers }].
// Returns { states, unread }: a Map of 'owner/name#n' to 'CLOSED' or 'OPEN' (issues only; a pull
// request is answered but gives no state), and how many asked issues got no answer (a number, or a
// whole repository, GitHub could not resolve). Throws when gh fails with no answer. gh prints the
// data it got before exiting non-zero for an error, so that answer is still read. `run` is the
// process runner (spawnSync; tests give gh's answer shapes).
function readIssueStates(asks, run = spawnSync) {
  const fields = [];
  const args = ['api', 'graphql'];
  const declared = [];
  asks.forEach((ask, at) => {
    declared.push(`$o${at}:String!`, `$n${at}:String!`);
    args.push('-f', `o${at}=${ask.owner}`, '-f', `n${at}=${ask.name}`);
    fields.push(`r${at}: repository(owner: $o${at}, name: $n${at}) { ${ask.numbers.map(n => `i${n}: issueOrPullRequest(number: ${n}) { __typename ... on Issue { state } }`).join(' ')} }`);
  });
  args.push('-f', `query=query(${declared.join(', ')}) { ${fields.join(' ')} }`);
  const result = run('gh', args, { encoding: 'utf8', windowsHide: true, timeout: 20000, maxBuffer: 1024 * 1024 });
  let data = null;
  try { data = JSON.parse(result.stdout).data; } catch { /* no answer */ }
  if (!data || typeof data !== 'object') throw new Error(result.error ? result.error.code || 'gh did not run' : `gh exited ${result.status}`);
  const states = new Map();
  let unread = 0;
  asks.forEach((ask, at) => {
    for (const n of ask.numbers) {
      const found = data[`r${at}`] && data[`r${at}`][`i${n}`];
      if (!found || typeof found !== 'object') { unread += 1; continue; }
      if (found.__typename === 'Issue' && ['OPEN', 'CLOSED'].includes(found.state)) states.set(`${ask.owner}/${ask.name}#${n}`, found.state);
    }
  });
  return { states, unread };
}

// MEMORY.md as lines, each with the local notes it links: by a plain link, and, for the folder's own
// `notes` when given, in any other form too.
function indexLines(text, notes = []) {
  return text.split('\n').map((raw, index) => {
    const line = raw.replace(/\r$/, '');
    const targets = [...line.matchAll(/\]\(<?([^()<>\s]+?\.md)>?\)/g)].map(match => match[1]).filter(target => RELATIVE_PATH.test(target) && !target.includes('/'));
    return { line: index + 1, text: line, targets: [...new Set([...targets, ...noteFacts.notesLinked(line, notes)])] };
  });
}

// What is wrong with a folder's index: duplicate and missing links (fixable when the line links
// nothing else that stays), lines that point at no note file (every line but a blank one or a rule
// across the page: a heading or plain text can hold a fact too), notes with no line, no index, and an
// index past the start-load limit.
function indexProblems(index, notes) {
  const rows = [];
  const names = new Set(notes.map(note => note.file));
  if (!index) {
    if (notes.length) rows.push({ kind: 'no-index', line: null, target: null, line_sha256: null, fixable: false });
    return rows;
  }
  const lines = indexLines(index.text, notes);
  const seen = new Map();
  for (const entry of lines) {
    if (!entry.targets.length && entry.text.trim() && !RULE_LINE.test(entry.text)) rows.push({ kind: 'no-note', line: entry.line, target: null, line_sha256: sha(entry.text), fixable: true });
    for (const target of entry.targets) {
      if (!names.has(target)) rows.push({ kind: 'missing', line: entry.line, target, line_sha256: sha(entry.text), fixable: entry.targets.every(other => !names.has(other)) });
      else if (seen.has(target)) rows.push({ kind: 'duplicate', line: entry.line, target, line_sha256: sha(entry.text), fixable: entry.targets.every(other => seen.has(other) || !names.has(other)) });
    }
    for (const target of entry.targets) if (!seen.has(target)) seen.set(target, entry.line);
  }
  for (const note of notes) if (!seen.has(note.file)) rows.push({ kind: 'unindexed', line: null, target: note.file, line_sha256: null, fixable: false });
  const count = index.text.replace(/\r?\n$/, '').split('\n').length;
  if (count > START_LINES || index.bytes.length > START_BYTES) rows.push({ kind: 'over-limit', line: null, target: null, line_sha256: null, fixable: false });
  return rows;
}

// Every regular file in a folder, recursively, as { rel (forward slashes), full }. A link refuses.
function filesIn(folder) {
  const out = [];
  const walk = (dir, prefix) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) throw new TidyError('TIDY_LINK', `The memory folder ${folder} holds a link (${rel}), so nothing was changed in any folder. Look at it by hand.`);
      if (entry.isDirectory()) walk(full, rel);
      else if (entry.isFile()) out.push({ rel, full });
    }
  };
  walk(folder, '');
  return out.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
}

// One memory folder as read now: its index and notes (top-level .md files other than MEMORY.md).
function readFolder(folder) {
  const notes = [];
  let index = null;
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
    const full = path.join(folder, entry.name);
    const bytes = fs.readFileSync(full);
    if (bytes.length > MAX_NOTE) throw new TidyError('TIDY_UNREADABLE', `${entry.name} in ${folder} is over 256 KB, so this tool does not read the folder. Look at it by hand.`);
    let text;
    try { text = STRICT_UTF8.decode(bytes); } catch { throw new TidyError('TIDY_UNREADABLE', `${entry.name} in ${folder} is not valid UTF-8, so this tool does not read the folder. Look at it by hand.`); }
    if (entry.name === INDEX) index = { bytes, text };
    else notes.push({ file: entry.name, bytes, text, front: frontmatter(text) });
  }
  notes.sort((a, b) => (a.file < b.file ? -1 : 1));
  const linkName = note => (note.front && note.front.name) || note.file.replace(/\.md$/, '');
  const links = new Map(notes.map(note => [note.file, [...new Set([...note.text.matchAll(/\[\[([^\]\n]{1,120})\]\]/g)].map(match => match[1].trim()))]]));
  return {
    index,
    notes: notes.map(note => ({
      ...note,
      links_out: links.get(note.file),
      links_in: notes.filter(other => other !== note && links.get(other.file).includes(linkName(note))).map(other => other.file),
      link_name: linkName(note),
    })),
  };
}

// ---- The worksheet reader: default-deny over the fixed schema ----

// The mark a carried row already had, kept as it was written.
const earlierMark = mark => (plain(mark, 400) ? mark : 'it was already marked for another look');

// `ties`, `ties_unread` and `body_new` are facts read again from the note; `flags` and `named` are
// what check found against GitHub, the programme's facts and this release, confirmed again by verify;
// `read` is the agent's quote from the note's body, proving it was opened; `recheck` is why a carried
// verdict needs another look, null once the agent judged the row again. An index row's `repeats` names
// what holds most of a no-note line's words (a hint), and its `why` is the agent's reason to remove one.
const NOTE_KEYS = ['n', 'folder', 'file', 'sha256', 'bytes', 'name', 'description', 'type', 'indexed', 'links_in', 'links_out', 'ties', 'ties_unread', 'body_new', 'flags', 'named', 'verdict', 'gist', 'read', 'why', 'evidence', 'gap', 'move', 'rewrite', 'index_line', 'recheck'];
const AGENT_KEYS = ['verdict', 'gist', 'read', 'why', 'evidence', 'gap', 'move', 'rewrite', 'index_line'];
const NOTE_FACTS = NOTE_KEYS.slice(0, 14);
const INDEX_KEYS = ['n', 'folder', 'kind', 'line', 'target', 'line_sha256', 'fixable', 'repeats', 'verdict', 'why', 'recheck'];
const INDEX_FACTS = INDEX_KEYS.slice(0, 8);
const FOLDER_KEYS = ['id', 'path', 'kind', 'index_sha256'];
const TOP_KEYS = ['schema', 'run', 'release', 'repository', 'folders', 'notes', 'index', 'workarounds', 'programme'];
const PROGRAMME_KEYS = ['holder', 'epoch', 'lanes', 'note'];
const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
const exactKeys = (value, keys) => isObject(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

// A row's flags and what each names, as check writes them: known flags in their fixed order, each
// with 1 to 10 plain names, and a closed-issue flag only on a tied note.
function validFlags(row) {
  const { flags, named } = row;
  if (!Array.isArray(flags) || !isObject(named) || JSON.stringify(flags) !== JSON.stringify(NOTE_FLAGS.filter(flag => flags.includes(flag)))) return false;
  if (Object.keys(named).length !== flags.length || !flags.every(flag => Array.isArray(named[flag]) && named[flag].length >= 1 && named[flag].length <= 10 && named[flag].every(item => plain(item, 200)))) return false;
  return !flags.includes('issue-closed') || (Array.isArray(row.ties) && row.ties.length > 0);
}

function readSheetJson(file, label) {
  let bytes;
  try { bytes = fs.readFileSync(file); } catch (error) { throw new TidyError('TIDY_WORKSHEET', `The ${label} could not be read (${error.code || error.name}).`); }
  if (bytes.length > MAX_WORKSHEET) throw new TidyError('TIDY_WORKSHEET', `The ${label} is over 5 MB.`);
  try { return JSON.parse(STRICT_UTF8.decode(bytes)); } catch { throw new TidyError('TIDY_WORKSHEET', `The ${label} is not valid UTF-8 JSON.`); }
}

// An earlier worksheet, read only for the verdicts in it: from any release's memory tidy (an update in
// the middle of a tidy may have changed the format), for this repository. Every verdict taken from it is
// checked by the same rules as a new one.
function readCarried(file, repository) {
  const sheet = readSheetJson(file, 'earlier worksheet');
  if (!isObject(sheet) || typeof sheet.schema !== 'string' || !ANY_SCHEMA.test(sheet.schema) || !Array.isArray(sheet.notes) || !Array.isArray(sheet.index) || !Array.isArray(sheet.folders)) throw new TidyError('TIDY_WORKSHEET', 'The earlier worksheet is not one memory tidy wrote, so no verdict was carried over and no worksheet was written.');
  if (!isObject(sheet.repository) || sheet.repository.main !== repository.main) throw new TidyError('TIDY_SCOPE', 'The earlier worksheet is for another repository, so no verdict was carried over and no worksheet was written.');
  return sheet;
}

function readWorksheetFile(file) {
  const sheet = readSheetJson(file, 'worksheet');
  if (isObject(sheet) && typeof sheet.schema === 'string' && sheet.schema !== SCHEMA && ANY_SCHEMA.test(sheet.schema)) throw new TidyError('TIDY_STALE', `This worksheet is from another release's memory tidy (${sheet.schema}). Run check again.`);
  if (!exactKeys(sheet, TOP_KEYS) || sheet.schema !== SCHEMA || typeof sheet.run !== 'string' || !CODE.test(sheet.run)) throw new TidyError('TIDY_WORKSHEET', 'The worksheet is not one this tool wrote (schema, run id or top-level fields differ). Run check again.');
  if (![sheet.folders, sheet.notes, sheet.index].every(Array.isArray)) throw new TidyError('TIDY_WORKSHEET', 'The worksheet lists are missing.');
  return sheet;
}

// ---- The owner object ----

class MemoryTidy {
  #root; #repoRoot; #environment; #home; #configDir; #now; #files; #refused; #issues; #programme; #lanes; #toolkitOrigin;

  // `files` holds the file operations apply and restore write with (write, remove); `refused` says
  // which sessions may not write (toolkit-controller-settings.cjs refusedSession by default); `issues`
  // reads issue states for check (readIssueStates, one gh request, by default); `programme` reads the
  // parent's { holder, epoch } for a checkout (programme.cjs ownerParentHolder by default; null with
  // no parent document, throws when it cannot be read); `lanes` reads this computer's live lanes for a
  // checkout (toolkit-memory-tidy-facts.cjs readLiveLanes by default; null for a settings file that cannot be used).
  constructor({ root = ROOT, repoRoot = process.cwd(), environment = process.env, now = () => new Date(), files = null, refused = null, issues = readIssueStates, programme = noteFacts.readProgramme, lanes = noteFacts.readLiveLanes } = {}) {
    this.#issues = issues;
    this.#programme = programme;
    this.#lanes = lanes;
    this.#root = root;
    this.#repoRoot = repoRoot;
    this.#environment = environment;
    this.#home = (WIN ? environment.USERPROFILE : environment.HOME) || environment.HOME || os.homedir();
    this.#configDir = environment.CLAUDE_CONFIG_DIR || path.join(this.#home, '.claude');
    this.#now = now;
    this.#files = files || {
      write: (file, before, next) => require('./toolkit-controller-settings.cjs').replaceFile(file, before, next),
      remove: file => fs.unlinkSync(file),
    };
    this.#refused = refused || (env => require('./toolkit-controller-settings.cjs').refusedSession(env));
  }

  // ---- find ----

  #repository() {
    const repository = repositoryAt(this.#repoRoot);
    if (!repository) throw new TidyError('TIDY_NOT_GIT', 'This folder is in no Git repository, so there is no repository memory to tidy. Run it from the repository\'s folder or name it with --repo-root.');
    return repository;
  }

  // The memory folder `autoMemoryDirectory` names, and the settings file it came from, or null.
  // Precedence follows Claude Code's settings order: local over project over user.
  #settingFolder(repository) {
    const files = [path.join(repository.main, '.claude', 'settings.local.json'), path.join(repository.main, '.claude', 'settings.json'), path.join(this.#configDir, 'settings.json')];
    for (const file of files) {
      let value;
      try { value = JSON.parse(fs.readFileSync(file, 'utf8')).autoMemoryDirectory; } catch { continue; }
      if (typeof value !== 'string' || !value) continue;
      const folder = value.startsWith('~/') ? path.join(this.#home, value.slice(2)) : value;
      if (path.isAbsolute(folder)) return { folder: path.resolve(folder), from: file };
    }
    return null;
  }

  // The repository's memory folders on this computer: { repository, included, unresolved, empty, others }.
  find() {
    const repository = this.#repository();
    const projects = path.join(this.#configDir, 'projects');
    const included = [];
    const unresolved = [];
    const add = (list, folder, kind, extra = {}) => { if (![...included, ...unresolved].some(entry => canon(entry.path) === canon(folder))) list.push({ id: folderId(folder), path: folder, kind, ...extra }); };
    const setting = this.#settingFolder(repository);
    if (setting) add(included, setting.folder, 'setting', { from: setting.from });
    const named = this.#environment.CLAUDE_CODE_PROJECT_DIR_NAME && this.#environment.CLAUDE_CONFIG_DIR ? this.#environment.CLAUDE_CODE_PROJECT_DIR_NAME : null;
    if (named && RELATIVE_PATH.test(named) && !named.includes('/')) add(included, path.join(projects, named, 'memory'), 'named');
    const mainName = projectName(repository.main);
    let empty = 0;
    let others = 0;
    let entries = [];
    try { entries = fs.readdirSync(projects, { withFileTypes: true }).filter(entry => entry.isDirectory()); } catch { /* no projects yet */ }
    const repositories = new Map();
    const identity = folder => { if (!repositories.has(folder)) repositories.set(folder, repositoryAt(folder)); return repositories.get(folder); };
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const project = path.join(projects, entry.name);
      const memory = path.join(project, 'memory');
      let hasNotes = false;
      try { hasNotes = fs.readdirSync(memory).some(name => name.endsWith('.md')); } catch { continue; }
      const mine = entry.name === mainName || entry.name.startsWith(`${mainName}-`);
      if (!hasNotes) { if (mine) empty += 1; continue; }
      const kind = this.#classify(project, repository, identity);
      if (kind === 'unresolved') add(unresolved, memory, kind);
      else if (kind) add(included, memory, kind);
      else if (mine) others += 1;
    }
    return { repository, included, unresolved, empty, others, setting, named, identity };
  }

  // Whose memory a Claude Code project folder holds, from the working folders its chats recorded:
  // 'main', 'worktree' or 'clone' (this repository), 'unresolved' (no chat names a folder that still
  // exists, but one named a folder inside this checkout, or none did and the name is this checkout's), or null.
  #classify(project, repository, identity) {
    const name = path.basename(project);
    const mainName = projectName(repository.main);
    const cwds = transcriptFolders(project);
    const live = cwds.filter(cwd => fs.existsSync(cwd));
    const ids = live.map(identity).filter(Boolean);
    if (ids.some(id => id.common === repository.common)) return name === mainName ? 'main' : 'worktree';
    if (repository.origin() && ids.some(id => !inside(canon(id.main), canon(repository.main)) && id.origin() === repository.origin())) return 'clone';
    if (name === mainName && !ids.length) return 'main';
    const mine = name === mainName || name.startsWith(`${mainName}-`);
    if (!live.length && (cwds.some(cwd => inside(canon(cwd), canon(repository.main))) || (mine && !cwds.length))) return 'unresolved';
    return null;
  }

  // Whether `folder` is a memory folder of this repository, notes or not (restore's scope).
  #belongs(folder) {
    const found = this.find();
    const target = canon(folder);
    if ([...found.included, ...found.unresolved].some(entry => canon(entry.path) === target)) return true;
    if (found.setting && canon(found.setting.folder) === target) return true;
    const project = path.dirname(folder);
    return path.basename(folder) === 'memory' && canon(path.dirname(project)) === canon(path.join(this.#configDir, 'projects')) && Boolean(this.#classify(project, found.repository, found.identity));
  }

  // Each folder's counts and index health, for find's list (no note text).
  #describe(folder) {
    const { index, notes } = readFolder(folder.path);
    const problems = indexProblems(index, notes);
    const lines = index ? index.text.replace(/\r?\n$/, '').split('\n').length : 0;
    return { ...folder, notes: notes.length, index_lines: lines, index_bytes: index ? index.bytes.length : 0, problems };
  }

  findReport() {
    const found = this.find();
    const label = repoLabel(found.repository);
    const out = [`**Memory folders of ${label}** (Claude Code, this computer)`, ''];
    const describe = (folder, title) => {
      const info = this.#describe(folder);
      const health = problemWords(info.problems) || 'healthy';
      out.push(`- **${title}** \`${folder.path}\`: ${plural(info.notes, 'note')}; ${INDEX} ${plural(info.index_lines, 'line')}, ${kb(info.index_bytes)} (up to ${START_LINES} lines or ${START_BYTES / 1024} KB load at start); index: ${health}.`);
    };
    for (const folder of found.included) describe(folder, capital(FOLDER_KINDS[folder.kind]) + (folder.from ? ` (from ${folder.from})` : ''));
    for (const folder of found.unresolved) describe(folder, 'Unresolved (no chat in it names a folder that still exists; left out unless check gets --include with this path)');
    if (!found.included.length && !found.unresolved.length) out.push('- **No memory notes** for this repository on this computer.');
    out.push(`- **Empty memory folders:** ${found.empty} (left alone).`);
    if (found.others) out.push(`- **Folders of other repositories with a similar name:** ${found.others} (left alone).`);
    out.push('- **Not visible here:** a memory folder set by a policy or --settings `autoMemoryDirectory`.');
    return out.join('\n');
  }

  // ---- check ----

  // The release this checkout is and the one the user's Claude Code global rules came from.
  #release() {
    const version = JSON.parse(fs.readFileSync(path.join(this.#root, 'repo/contracts/toolkit-local-bridge/version.json'), 'utf8')).version;
    return { version, commit: git(this.#root, ['rev-parse', 'HEAD']) };
  }

  #requireLoadedRelease() {
    const release = this.#release();
    let text = '';
    try { text = fs.readFileSync(path.join(this.#configDir, 'CLAUDE.md'), 'utf8'); } catch { /* none */ }
    const block = findBlocks(text).blocks.find(found => found.name === 'GLOBAL-RULES');
    if (!block) throw new TidyError('TIDY_RELEASE', 'Your Claude Code CLAUDE.md has no Toolkit global rules block, so there is no installed release to compare the notes with. Run setup toolkit first.');
    if (block.version !== release.version) throw new TidyError('TIDY_RELEASE', `This Toolkit checkout is ${release.version} but your Claude Code global rules came from ${block.version}, so the notes would be judged against a release your chats do not load. Run refresh toolkit, then check again.`);
    return release;
  }

  // The output paths the worksheet and its summary may use: never in a memory folder, and never in a
  // Git working tree unless Git ignores them (note text must not be committed by accident).
  #requireLocalPath(file, label) {
    const full = path.resolve(file);
    if (inside(canon(full), canon(path.join(this.#configDir, 'projects')))) throw new TidyError('TIDY_OUT', `The ${label} may not go inside Claude Code's project folders. Put it in a scratch folder.`);
    let dir = path.dirname(full);
    while (!fs.existsSync(dir) && path.dirname(dir) !== dir) dir = path.dirname(dir);
    const top = git(dir, ['rev-parse', '--show-toplevel']);
    if (top && spawnSync('git', ['-C', top, 'check-ignore', '-q', '--', full], { windowsHide: true }).status !== 0) throw new TidyError('TIDY_OUT', `The ${label} would be inside the Git working tree ${path.resolve(top)} and Git does not ignore it, so note text could be committed. Put it in a scratch folder outside any repository, or in an ignored folder such as .tmp/.`);
    return full;
  }

  // The worksheet rows for the folders as they are now, each note's text as the flags read it
  // (`texts`, by row number: the note whole plus its MEMORY.md lines, which load in every chat) and
  // its MEMORY.md lines alone (`lines`, which a read quote may not come from); `indexTexts` holds each
  // index row's own line, and `repeated` the notes each note says much the same as.
  #sheetFacts(folders) {
    const notes = [];
    const index = [];
    const folderRows = [];
    const texts = [];
    const ownLines = [];
    const indexTexts = [];
    const repeated = [];
    for (const folder of folders) {
      const { index: file, notes: read } = readFolder(folder.path);
      folderRows.push({ id: folder.id, path: folder.path, kind: folder.kind, index_sha256: file ? sha(file.bytes) : null });
      const lines = file ? indexLines(file.text, read) : [];
      const problems = indexProblems(file, read);
      const close = noteFacts.repeatedNotes(read);
      for (const note of read) {
        const { ties, unread } = tiesOf(note.text);
        const linking = lines.filter(entry => entry.targets.includes(note.file)).map(entry => entry.text);
        notes.push({ n: 0, folder: folder.id, file: note.file, sha256: sha(note.bytes), bytes: note.bytes.length, name: note.front ? note.front.name : null, description: note.front ? note.front.description : null, type: note.front ? note.front.type : null, indexed: !problems.some(row => (row.kind === 'unindexed' && row.target === note.file) || row.kind === 'no-index'), links_in: note.links_in, links_out: note.links_out, ties, ties_unread: unread, body_new: noteFacts.bodyNew(note.text, note.front, linking) });
        texts.push([note.text, ...linking].join('\n'));
        ownLines.push(linking);
        repeated.push(close.get(note.file) || []);
      }
      const sources = problems.some(row => row.kind === 'no-note') ? [...read.map(note => ({ name: note.file, words: noteFacts.tellingWords(note.text) })), ...lines.map(entry => ({ name: `${INDEX} line ${entry.line}`, words: noteFacts.tellingWords(entry.text) }))] : [];
      for (const row of problems) {
        const text = row.line ? lines[row.line - 1].text : null;
        index.push({ n: 0, folder: folder.id, ...row, repeats: row.kind === 'no-note' ? noteFacts.lineRepeats(text, sources.filter(source => source.name !== `${INDEX} line ${row.line}`)) : [] });
        indexTexts.push(text);
      }
    }
    notes.forEach((row, at) => { row.n = at + 1; });
    index.forEach((row, at) => { row.n = notes.length + at + 1; });
    return { folders: folderRows, notes, index, texts: new Map(notes.map((row, at) => [row.n, texts[at]])), lines: new Map(notes.map((row, at) => [row.n, ownLines[at]])), indexTexts: new Map(index.map((row, at) => [row.n, indexTexts[at]])), repeated: new Map(notes.map((row, at) => [row.n, repeated[at]])) };
  }

  // What check flags on each note, read now: { rows: Map of row number to { flags, named }, workarounds
  // (the GitHub read's record), issueFailure (why that read gave no answer, or null), programme (the
  // record of the programme's facts, and which of them could be read) }.
  #findings(facts, repository) {
    const issues = this.#closedTies(facts.notes, repository);
    const programme = this.#programmeFacts(repository);
    const rows = new Map();
    for (const row of facts.notes) {
      const text = facts.texts.get(row.n);
      const named = {};
      if (issues.closed.has(row.n)) named['issue-closed'] = issues.closed.get(row.n);
      if (programme.controller) named['controller-superseded'] = noteFacts.controllerNamed(text, programme.record);
      if (programme.lanes) named['lane-count'] = noteFacts.lanesNamed(text, programme.record.lanes);
      named['missing-path'] = noteFacts.missingPaths(text, this.#root, TOOLKIT_PATH).filter(item => !this.#repositoryOwns(item, repository));
      named.repeats = facts.repeated.get(row.n);
      for (const flag of NOTE_FLAGS) if (named[flag] && !named[flag].length) delete named[flag];
      rows.set(row.n, { flags: NOTE_FLAGS.filter(flag => named[flag]), named });
    }
    return { rows, workarounds: issues.workarounds, issueFailure: issues.failure, programme };
  }

  // Whether a Toolkit-shaped path may be this repository's own: in a repository other than Toolkit
  // (another origin) whose checkout has its own top folder of that name (its own skills/ or repo/),
  // the path cannot be told from a Toolkit path, so it is never flagged or taken as missing.
  #repositoryOwns(named, repository) {
    return !this.#isToolkit(repository) && fs.existsSync(path.join(repository.main, named.split('/')[0]));
  }

  // Whether this is the Toolkit repository itself (its origin is this release's own).
  #isToolkit(repository) {
    if (this.#toolkitOrigin === undefined) this.#toolkitOrigin = normOrigin(git(this.#root, ['config', '--get', 'remote.origin.url']));
    return Boolean(this.#toolkitOrigin) && repository.origin() === this.#toolkitOrigin;
  }

  // The programme's facts for this repository: the parent's holder and epoch, and this computer's
  // live lanes. Facts that cannot be read flag nothing of their kind and say so in the record's note.
  #programmeFacts(repository) {
    const notes = [];
    let holder = null;
    let epoch = null;
    let failure = null;
    let parent;
    try { parent = this.#programme(repository.main); } catch (error) { failure = `the programme could not be read (${reasonOf(error)})`; }
    if (!failure && parent !== null && parent !== undefined && !(isObject(parent) && (parent.holder === null || (typeof parent.holder === 'string' && /^[A-Za-z0-9._-]{1,100}$/.test(parent.holder))))) failure = 'the programme could not be read (an answer this tool does not read)';
    if (failure) notes.push(`the controller and epoch were not checked: ${failure}`);
    else if (parent === null || parent === undefined) notes.push('the controller and epoch were not checked: this repository has no programme parent document');
    else if (!parent.holder) notes.push('the controller and epoch were not checked: no controller holds the parent');
    else { holder = parent.holder; epoch = Number.isSafeInteger(parent.epoch) && parent.epoch >= 0 ? parent.epoch : null; }
    let lanes = null;
    try {
      const value = this.#lanes(repository.main);
      if (Number.isSafeInteger(value) && value > 0) lanes = value;
      else notes.push(value === undefined ? 'lane counts were not checked: this checkout has no remote, so no controller settings belong to it' : 'lane counts were not checked: this computer\'s controller settings file for this repository is damaged or names another repository');
    } catch { notes.push('lane counts were not checked: the controller settings could not be read'); }
    return { record: { holder, epoch, lanes, note: notes.join('; ') || null }, controller: holder !== null, lanes: lanes !== null, failure };
  }

  check({ out, include = [], carry = null }) {
    const release = this.#requireLoadedRelease();
    const target = this.#requireLocalPath(out, 'worksheet');
    const found = this.find();
    const earlier = carry === null ? null : readCarried(carry, found.repository);
    const folders = [...found.included];
    for (const extra of include) {
      const match = found.unresolved.find(folder => canon(folder.path) === canon(extra));
      if (!match) throw new TidyError('TIDY_INCLUDE', `${extra} is not one of the unresolved folders find lists for this repository, so it is not read.`);
      folders.push({ ...match, kind: 'included' });
    }
    const facts = this.#sheetFacts(folders);
    const findings = this.#findings(facts, found.repository);
    const sheet = {
      schema: SCHEMA,
      run: crypto.randomBytes(8).toString('hex'),
      release,
      repository: { main: found.repository.main, origin: found.repository.origin() },
      folders: facts.folders,
      notes: facts.notes.map(row => ({ ...row, ...findings.rows.get(row.n), verdict: null, gist: null, read: null, why: null, evidence: null, gap: null, move: null, rewrite: null, index_line: null, recheck: null })),
      index: facts.index.map(row => ({ ...row, verdict: null, why: null, recheck: null })),
      workarounds: findings.workarounds,
      programme: findings.programme.record,
    };
    const carried = earlier && this.#carry(sheet, earlier, folders, facts);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    try { fs.writeFileSync(target, `${JSON.stringify(sheet, null, 2)}\n`, { flag: 'wx' }); } catch (error) {
      if (error.code === 'EEXIST') throw new TidyError('TIDY_OUT', `${target} already exists, so it was not overwritten. Name a new file for the worksheet.`);
      throw error;
    }
    return { file: target, sheet, carried };
  }

  // Puts the verdicts of an earlier worksheet on the rows of a new one: a note's by its folder and file,
  // a MEMORY.md line's by its text. Each carried row whose note, flags or evidence is not what the
  // verdict was given on is marked in `recheck` with why; a mark not yet cleared in the earlier sheet
  // stays. Returns { kept, marked: rows, gone: names of verdicts with no row now }.
  #carry(sheet, earlier, folders, facts) {
    const usable = list => list.filter(row => isObject(row) && typeof row.folder === 'string' && row.verdict !== null && row.verdict !== undefined);
    const own = (row, key) => (Object.hasOwn(row, key) ? row[key] : null);
    const differs = (a, b) => JSON.stringify(a) !== JSON.stringify(b);
    const notes = new Map(usable(earlier.notes).map(row => [`${row.folder}/${row.file}`, row]));
    const lineKey = row => JSON.stringify([row.folder, row.kind, row.target, row.line_sha256]);
    const lines = new Map();
    for (const row of usable(earlier.index)) lines.set(lineKey(row), [...(lines.get(lineKey(row)) || []), row]);
    const taken = [];
    for (const row of sheet.notes) {
      const key = `${row.folder}/${row.file}`;
      const was = notes.get(key);
      if (!was) continue;
      notes.delete(key);
      for (const field of AGENT_KEYS) row[field] = own(was, field);
      taken.push([row, was]);
    }
    const was = new Map(earlier.notes.filter(isObject).map(row => [`${row.folder}/${row.file}`, row.sha256]));
    const changed = new Set(sheet.notes.filter(row => was.get(`${row.folder}/${row.file}`) !== row.sha256).map(row => `${row.folder}/${row.file}`));
    const now = new Set(sheet.notes.map(row => `${row.folder}/${row.file}`));
    for (const key of was.keys()) if (!now.has(key)) changed.add(key);
    for (const [row, old] of taken) row.recheck = this.#recheckReason(row, old, { sheet, earlier, folders, facts, differs });
    for (const row of sheet.index) {
      const [old, ...rest] = lines.get(lineKey(row)) || [];
      if (!old) continue;
      lines.set(lineKey(row), rest);
      row.verdict = old.verdict;
      row.why = own(old, 'why');
      const leansOn = [...changed].filter(key => key.startsWith(`${row.folder}/`)).map(key => key.slice(row.folder.length + 1)).filter(file => row.repeats.includes(file) || String(row.why).includes(file));
      if (own(old, 'recheck') !== null) row.recheck = earlierMark(old.recheck);
      else if (differs(own(old, 'repeats'), row.repeats) && row.kind === 'no-note') row.recheck = 'what holds the same words changed';
      else if (leansOn.length) row.recheck = `${leansOn.join(', ')} changed`;
      taken.push([row, old]);
    }
    const marked = taken.map(([row]) => row).filter(row => row.recheck !== null);
    const gone = [...[...notes.values()].map(row => String(row.file)), ...[...lines.values()].flat().map(row => `${INDEX} line ${row.line}`)];
    return { kept: taken.length - marked.length, marked, gone };
  }

  // Why a carried note verdict needs another look, or null when all it was given on still holds.
  #recheckReason(row, old, { sheet, earlier, folders, facts, differs }) {
    if (Object.hasOwn(old, 'recheck') && old.recheck !== null) return earlierMark(old.recheck);
    if (old.sha256 !== row.sha256) return 'the note changed';
    if (differs(old.flags, row.flags) || differs(old.named, row.named)) return 'what check flags on it changed';
    const [problem] = this.#noteProblems(row, folders, facts.lines.get(row.n), sheet.notes);
    if (problem) return problem.replace(/^Row \d+ \([^)]*\): /, '').replace(/\.$/, '');
    const indexOf = list => (list.find(folder => isObject(folder) && folder.id === row.folder) || {}).index_sha256;
    if (row.index_line !== null && indexOf(earlier.folders) !== indexOf(sheet.folders)) return `${INDEX} changed`;
    return null;
  }

  // The repository a tie names, as { owner, name }, when it is this repository's github.com origin
  // (a bare #n means it), else null: no other repository is read.
  static #tieRepository(tie, repository) {
    const match = /^github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(repository.origin() || '');
    const own = match ? `${match[1]}/${match[2]}` : null;
    const named = tie.repository ? tie.repository.toLowerCase() : own;
    if (!named || named !== own) return null;
    const [owner, name] = named.split('/');
    return { owner, name };
  }

  // Which note rows are tied to an issue that has closed, from one bounded read: `closed`, a Map of
  // row number to the closed ties as written (such as #12); the worksheet's `workarounds` record:
  // { tied, read, closed, note } (note says why issues were not checked, or null); and `failure`, the
  // reason when the read gave no answer.
  #closedTies(notes, repository) {
    const closed = new Map();
    const tied = notes.filter(row => row.ties.length);
    const record = (read, note, failure = null) => ({ closed, failure, workarounds: { tied: tied.length, read, closed: closed.size, note } });
    if (!tied.length) return record(0, null);
    const wanted = new Map();
    const skipped = new Set();
    for (const row of tied) {
      for (const tie of row.ties) {
        const where = MemoryTidy.#tieRepository(tie, repository);
        const key = where && `${where.owner}/${where.name}#${tie.issue}`;
        if (!where || (!wanted.has(key) && wanted.size >= TIES_READ)) { skipped.add(row.n); continue; }
        if (!wanted.has(key)) wanted.set(key, { ...where, number: tie.issue, rows: [] });
        wanted.get(key).rows.push([row.n, tieText(tie)]);
      }
    }
    const skippedNote = skipped.size ? `${plural(skipped.size, 'tied note')} named an issue this tool does not read (another repository, or past the first ${TIES_READ} issues), so they were not checked` : null;
    if (!wanted.size) return record(0, skippedNote);
    const asks = [];
    for (const entry of wanted.values()) {
      let ask = asks.find(item => item.owner === entry.owner && item.name === entry.name);
      if (!ask) asks.push(ask = { owner: entry.owner, name: entry.name, numbers: [] });
      ask.numbers.push(entry.number);
    }
    let answer;
    try { answer = this.#issues(asks); } catch (error) {
      const reason = String(error.message || error.code || 'no answer').slice(0, 80);
      return record(0, `closed issues were not checked: the GitHub read failed (${reason}), so no note is flagged`, reason);
    }
    for (const [key, entry] of wanted) {
      if (answer.states.get(key) !== 'CLOSED') continue;
      for (const [n, text] of entry.rows) closed.set(n, [...(closed.get(n) || []), text]);
    }
    for (const [n, list] of closed) closed.set(n, notes.find(row => row.n === n).ties.map(tieText).filter(text => list.includes(text)));
    const unread = Number.isSafeInteger(answer.unread) ? answer.unread : 0;
    const unresolved = !unread ? null : unread >= wanted.size
      ? `GitHub could not resolve any of the ${wanted.size} tied issues (a number or repository it does not find), so none was checked`
      : `GitHub could not resolve ${unread} of the ${wanted.size} tied issues (a number or repository it does not find), so those were not checked`;
    return record(wanted.size, [skippedNote, unresolved].filter(Boolean).join('; ') || null);
  }

  // ---- verify ----

  // The worksheet, checked whole against the memory as it is now and this release: every row's
  // facts unchanged, one valid verdict per note, every removal's evidence found. Returns the checked
  // sheet, its folders as read now and its plan code, or throws with every problem listed.
  #checked(file) {
    const sheet = readWorksheetFile(file);
    const release = this.#release();
    if (!isObject(sheet.release) || sheet.release.version !== release.version || sheet.release.commit !== release.commit) throw new TidyError('TIDY_STALE', 'Toolkit changed since this worksheet was made, so its evidence may no longer hold. Run check again.');
    const found = this.find();
    if (!isObject(sheet.repository) || sheet.repository.main !== found.repository.main) throw new TidyError('TIDY_SCOPE', 'This worksheet is for another repository. Run check in this repository.');
    const allowed = [...found.included, ...found.unresolved.map(folder => ({ ...folder, kind: 'included' }))];
    const folders = sheet.folders.map(row => {
      const match = exactKeys(row, FOLDER_KEYS) && allowed.find(folder => folder.id === row.id && folder.path === row.path && (folder.kind === row.kind));
      if (!match) throw new TidyError('TIDY_SCOPE', 'The worksheet names a memory folder that is not this repository\'s. Run check again.');
      return match;
    });
    const now = this.#sheetFacts(folders);
    const same = (a, b, keys) => keys.every(key => JSON.stringify(a[key]) === JSON.stringify(b[key]));
    const fresh = now.folders.length === sheet.folders.length && now.folders.every((row, at) => same(row, sheet.folders[at], FOLDER_KEYS))
      && now.notes.length === sheet.notes.length && now.notes.every((row, at) => exactKeys(sheet.notes[at], NOTE_KEYS) && same(row, sheet.notes[at], NOTE_FACTS))
      && now.index.length === sheet.index.length && now.index.every((row, at) => exactKeys(sheet.index[at], INDEX_KEYS) && same(row, sheet.index[at], INDEX_FACTS));
    if (!fresh) throw new TidyError('TIDY_STALE', 'The memory changed since this worksheet was made (or the worksheet\'s note facts were edited). Run check again and fill the verdicts again.');
    const problems = [];
    const work = sheet.workarounds;
    if (!exactKeys(work, ['tied', 'read', 'closed', 'note']) || ![work.tied, work.read, work.closed].every(Number.isSafeInteger) || !(work.note === null || plain(work.note, 400))) problems.push('The workarounds record is not the one check wrote. Run check again.');
    const record = sheet.programme;
    if (!exactKeys(record, PROGRAMME_KEYS) || !(record.holder === null || plain(record.holder, 100)) || !(record.epoch === null || Number.isSafeInteger(record.epoch))
      || !(record.lanes === null || Number.isSafeInteger(record.lanes)) || !(record.note === null || plain(record.note, 600))) problems.push('The programme record is not the one check wrote. Run check again.');
    for (const row of sheet.notes) {
      if (!validFlags(row)) problems.push(`Row ${row.n} (${row.file}): its flags are not the ones check wrote. Run check again.`);
      if (row.recheck !== null) problems.push(`Row ${row.n} (${row.file}): its verdict was carried over and needs another look (${fold(row.recheck).slice(0, 300)}). Judge the note again, then set its recheck to null.`);
      problems.push(...this.#noteProblems(row, folders, now.lines.get(row.n), sheet.notes));
    }
    for (const row of sheet.index) {
      if (row.recheck !== null) problems.push(`Row ${row.n}: its verdict was carried over and needs another look (${fold(row.recheck).slice(0, 300)}). Judge the line again, then set its recheck to null.`);
      if (row.verdict === 'fix' && row.kind === 'no-note' ? !plain(row.why, 240) : row.why !== null) problems.push(`Row ${row.n}: ${row.kind === 'no-note' ? 'why is the one-line reason to remove a line that points at no note, given only with the verdict fix' : 'why goes only with a line that points at no note; leave it null'}.`);
      if (row.verdict === 'fix' && !row.fixable) problems.push(`Row ${row.n}: this index row cannot be fixed by the tool; its verdict is keep.`);
      else if (!['fix', 'keep'].includes(row.verdict)) problems.push(`Row ${row.n}: an index row's verdict is fix or keep.`);
    }
    if (problems.length) throw new TidyError('TIDY_VERDICTS', `The worksheet is not ready, so nothing is shown to the owner:\n${problems.map(problem => `- ${problem}`).join('\n')}`);
    return { sheet, folders, now, plan: code16({ run: sheet.run, release: sheet.release, folders: sheet.folders, notes: sheet.notes, index: sheet.index, programme: sheet.programme }) };
  }

  #noteText(row, folders) {
    return fs.readFileSync(path.join(folders.find(folder => folder.id === row.folder).path, row.file), 'utf8');
  }

  // Why a note row's verdict cannot stand, as a list (empty when it stands). `peers` are the sheet's
  // note rows, which a repeated note's cover is one of.
  #noteProblems(row, folders, lines, peers) {
    const at = `Row ${row.n} (${row.file})`;
    const out = [];
    if (!Object.hasOwn(VERDICTS, row.verdict)) return [`${at}: give exactly one verdict: ${VERDICT_ORDER.join(', ')}.`];
    if (!plain(row.gist, 240)) out.push(`${at}: the gist is one line of plain text, up to 240 characters.`);
    const text = this.#noteText(row, folders);
    const unread = noteFacts.readProblem(row.read, text, frontmatter(text), row.body_new === true, lines);
    if (unread) {
      out.push({
        'description-only': `${at}: the note's body holds no 6 words in a row beyond its description and ${INDEX} line, so read is null.`,
        missing: `${at}: give read, 6 or more words copied from the note's body (not its description), to show the note was opened.`,
        'not-in-body': `${at}: the read quote is not in the note's body word for word, so the note was not opened. Copy 6 or more words from the body.`,
        'mid-word': `${at}: the read quote starts or ends inside a word of the note's body. Start and end it on whole words.`,
        known: `${at}: the read quote only repeats the note's description, name or ${INDEX} line, which load without the note, so the note was not opened. Copy 6 or more words from the body that those do not hold.`,
      }[unread]);
    }
    if (row.index_line !== null) {
      const links = typeof row.index_line === 'string' ? indexLines(row.index_line)[0].targets : [];
      if (row.verdict !== 'outdated' || typeof row.rewrite !== 'string') out.push(`${at}: index_line goes only with a rewrite of an outdated note; leave it null.`);
      else if (!plain(row.index_line, 500) || links.length !== 1 || links[0] !== row.file) out.push(`${at}: an index_line is the note's whole new MEMORY.md line: one line of plain text that links this note and no other.`);
    }
    const wants = { default: ['evidence'], outdated: ['evidence', 'rewrite'], repeat: ['evidence'], 'repo-fact': ['move'], 'owner-preference': [], gap: ['gap'], keep: ['why'] }[row.verdict];
    for (const key of ['why', 'evidence', 'gap', 'move', 'rewrite']) if (row[key] !== null && !wants.includes(key)) out.push(`${at}: ${key} does not go with the verdict ${row.verdict}; leave it null.`);
    if (row.verdict === 'keep' && !plain(row.why, 240)) out.push(`${at}: kept as memory needs a one-line why.`);
    if (row.verdict === 'gap') {
      if (!exactKeys(row.gap, ['failure', 'route']) || !plain(row.gap.failure, 240) || typeof row.gap.route !== 'string' || !ROUTE.test(row.gap.route)) out.push(`${at}: a gap needs { failure: the one-line failure it prevents, route: "#<issue>" or "new" }.`);
    }
    if (['default', 'outdated'].includes(row.verdict)) out.push(...this.#evidenceProblems(row, at, folders));
    if (row.verdict === 'repeat') out.push(...this.#coverProblems(row, at, folders, peers));
    if (row.verdict === 'outdated' && row.rewrite !== null) {
      const front = typeof row.rewrite === 'string' ? frontmatter(row.rewrite) : null;
      if (typeof row.rewrite !== 'string' || Buffer.byteLength(row.rewrite) > MAX_NOTE || !front || !front.name || !front.description || INVISIBLE.test(row.rewrite.replace(/[\r\n\t]/g, ' '))) out.push(`${at}: a rewrite is the note's whole new text, starting with frontmatter that has a name and a description.`);
    }
    if (row.verdict === 'repo-fact' && row.move !== null) {
      if (!exactKeys(row.move, ['to', 'file', 'line']) || row.move.to !== 'repository' || !plain(row.move.line, 500) || wordCount(row.move.line) < 3
        || typeof row.move.file !== 'string' || !RELATIVE_PATH.test(row.move.file) || row.move.file.split('/').includes('..') || !row.move.file.endsWith('.md')) {
        out.push(`${at}: a move is { to: "repository", file: "<path in the repository>.md", line }, with the whole line its new home must hold (3 words or more).`);
      }
    }
    return out;
  }

  // Why the note a repeated note names does not cover it, as a list: it is another note of the same
  // folder, it holds the quote as a Toolkit file would (its proposed new text too), and it is not itself
  // proposed to go.
  #coverProblems(row, at, folders, peers) {
    const evidence = row.evidence;
    if (!exactKeys(evidence, ['note', 'quote'])) return [`${at}: evidence is { note, quote }: the other note's file name and words copied from it.`];
    const cover = peers.find(item => item.folder === row.folder && item.file === evidence.note && item !== row);
    if (!cover || !RELATIVE_PATH.test(cover.file)) return [`${at}: the evidence note must be another note in the same memory folder.`];
    if (typeof evidence.quote !== 'string' || !evidence.quote.trim() || evidence.quote.length > 1000 || INVISIBLE.test(evidence.quote.replace(/[\r\n\t]/g, ' '))) return [`${at}: the quote is plain text copied from ${cover.file}.`];
    if (['remove', 'move'].includes(actionOf(cover)) && cover.verdict !== 'owner-preference') return [`${at}: ${cover.file} is itself proposed to go, so it cannot cover this note. Judge this note on its own.`];
    const texts = [bodyOf(this.#noteText(cover, folders)), ...(typeof cover.rewrite === 'string' ? [bodyOf(cover.rewrite)] : [])];
    const problem = texts.map(text => tombstones.quoteProblem(text, evidence.quote)).find(Boolean);
    if (problem === 'absent') return [`${at}: ${cover.file} does not hold that quote word for word in its body${texts.length > 1 ? ', now and in its proposed new text' : ''}.`];
    if (problem) return [`${at}: the quote is under 8 words and is not a whole line of ${cover.file}.`];
    return [];
  }

  #evidenceProblems(row, at, folders) {
    const evidence = row.evidence;
    if (row.verdict === 'outdated' && exactKeys(evidence, ['missing_path'])) {
      const missing = evidence.missing_path;
      if (typeof missing !== 'string' || !TOOLKIT_PATH.test(missing) || missing.split('/').includes('..')) return [`${at}: missing_path is a Toolkit path such as repo/scripts/<name>.cjs.`];
      if (fs.existsSync(path.join(this.#root, missing))) return [`${at}: ${missing} is still in this release, so it is not missing.`];
      if (this.#repositoryOwns(missing, this.#repository())) return [`${at}: this repository has its own ${missing.split('/')[0]}/ folder, so ${missing} may be its own path, not Toolkit's.`];
      if (!this.#noteText(row, folders).includes(missing)) return [`${at}: the note does not name ${missing}, so it does not rely on it.`];
      return [];
    }
    // A flag verify confirms again (an earlier controller, another lane count) is evidence on its own.
    if (row.verdict === 'outdated' && exactKeys(evidence, ['flag'])) {
      if (!EVIDENCE_FLAGS.includes(evidence.flag)) return [`${at}: evidence is { file, quote }, { missing_path } or { flag } with ${EVIDENCE_FLAGS.join(' or ')}.`];
      if (!Array.isArray(row.flags) || !row.flags.includes(evidence.flag)) return [`${at}: the evidence flag ${evidence.flag} is not on this row, so it cannot stand as evidence.`];
      return [];
    }
    if (!exactKeys(evidence, ['file', 'quote'])) return [`${at}: ${row.verdict === 'outdated' ? 'evidence is { file, quote }, { missing_path } or { flag }' : 'evidence is { file, quote }'}.`];
    const { file, quote } = evidence;
    if (!tombstones.evidenceFile(file)) {
      return [`${at}: the evidence file must be a current rule, doc, skill, controller page or script of this release (under ${EVIDENCE_ROOTS.join(', ')}, repo/controller/ or repo/scripts/, or repo/CONTROLLER.md or AGENTS.md), not a changelog, audit or third-party file.`];
    }
    if (file === REPOSITORY_RULES && !this.#isToolkit(this.#repository())) return [`${at}: ${REPOSITORY_RULES} here is the Toolkit repository's own file, which chats in this repository do not load, so it does not cover this note.`];
    if (typeof quote !== 'string' || !quote.trim() || quote.length > 1000 || INVISIBLE.test(quote.replace(/[\r\n\t]/g, ' '))) return [`${at}: the quote is plain text copied from ${file}.`];
    let text;
    try { text = fs.readFileSync(path.join(this.#root, file), 'utf8'); } catch { return [`${at}: ${file} is not in this release.`]; }
    // The same rule recheck uses later: a short quote counts only as a whole line of rule text.
    const problem = tombstones.quoteProblem(text, quote, file);
    if (problem === 'absent') return [`${at}: ${file} does not hold that quote word for word.`];
    if (problem === 'short') return [`${at}: the quote is under 8 words and is not a whole line of ${file}.`];
    return [];
  }

  verify({ worksheet }) {
    const { sheet, folders, plan, now } = this.#checked(worksheet);
    this.#confirmFindings(sheet, now);
    const list = ownerList({ sheet, repository: repoName(sheet.repository.origin, sheet.repository.main), where: this.#where(folders), lines: now.indexTexts, plan });
    const summaryFile = this.#requireLocalPath(path.join(path.dirname(path.resolve(worksheet)), 'store-summary.md'), 'store summary');
    const summary = storeSummary(sheet, plan, this.#now());
    const secrets = require('../../skills/secure-ci-cd/scripts/secret-patterns.cjs');
    const found = [...secrets.scanText(list).map(hit => `owner list line ${hit.line} (${hit.label})`), ...secrets.scanText(summary).map(hit => `store summary line ${hit.line} (${hit.label})`)];
    // A kept row's words are in neither text; they are still read, so a secret never waits in a worksheet.
    for (const row of sheet.notes) for (const field of ['gist', 'why', 'gap', 'index_line', 'rewrite']) if (row[field] && secrets.scanText(typeof row[field] === 'string' ? row[field] : JSON.stringify(row[field])).length) found.push(`row ${row.n}'s ${field}`);
    if (found.length) throw new TidyError('TIDY_SECRET', `Something shaped like a secret is in ${found.join(', ')}, so nothing was written or shown. Reword it.`);
    // Answers already recorded here (an earlier keep-all or apply) stay in the record.
    let earlier = '';
    try { earlier = fs.readFileSync(summaryFile, 'utf8').split('\n## Answers\n\n')[1] || ''; } catch { /* first run */ }
    fs.writeFileSync(summaryFile, `${summary}${earlier}`);
    return { plan, list, summaryFile, counts: countsLine(sheet) };
  }

  // A row's folder in words, when the tidy covers more than one.
  #where(folders) {
    return row => (folders.length > 1 ? ` (${FOLDER_KINDS[folders.find(folder => folder.id === row.folder).kind]})` : '');
  }

  // The worksheet's flags must be what check would find now: the same bounded GitHub read, the
  // programme's facts and this release, read again. A flag that cannot be confirmed (its read fails)
  // or that differs refuses, so the owner's list never marks a note by an edited or stale flag. A
  // sheet with no flags of a kind needs nothing of that kind confirmed when its read fails.
  #confirmFindings(sheet, facts) {
    const now = this.#findings(facts, this.find().repository);
    const kindOf = (row, kinds) => JSON.stringify(kinds.map(flag => [row.flags.includes(flag), row.named[flag] || null]));
    const differing = (kinds, nowRow) => sheet.notes.filter(row => kindOf(row, kinds) !== kindOf(nowRow(row), kinds)).map(row => row.file);
    if (now.issueFailure) {
      if (sheet.notes.some(row => row.flags.includes('issue-closed'))) throw new TidyError('TIDY_STALE', `The workaround flags could not be confirmed on GitHub (${now.issueFailure}). Run check again when GitHub can be read.`);
    } else {
      const differ = differing(['issue-closed'], row => now.rows.get(row.n));
      if (differ.length) throw new TidyError('TIDY_STALE', `The workaround flags differ from what GitHub shows now (${differ.join(', ')}). Run check again.`);
    }
    if (now.programme.failure && sheet.notes.some(row => row.flags.includes('controller-superseded'))) throw new TidyError('TIDY_STALE', `The programme flags could not be confirmed (${now.programme.failure}). Run check again when they can be read.`);
    const unlike = differing(['repeats'], row => now.rows.get(row.n));
    if (unlike.length) throw new TidyError('TIDY_STALE', `The flags for notes that say much the same differ from the memory now (${unlike.join(', ')}). Run check again.`);
    const differ = differing(PROGRAMME_FLAGS, row => now.rows.get(row.n));
    if (differ.length) throw new TidyError('TIDY_STALE', `The programme flags differ from this repository's programme facts and this release now (${differ.join(', ')}). Run check again.`);
    const record = now.programme.record;
    const same = sheet.programme.lanes === record.lanes && (!now.programme.controller || (sheet.programme.holder === record.holder && sheet.programme.epoch === record.epoch));
    if (!same) throw new TidyError('TIDY_STALE', 'The programme record is not what this repository\'s programme facts show now. Run check again.');
  }

  // ---- preview ----

  // What the picks would change, folder by folder, as read now, and the preview code binding it.
  #changes(checked, picks) {
    const { sheet, folders, plan } = checked;
    const rows = new Map([...sheet.notes, ...sheet.index].map(row => [row.n, row]));
    const bad = picks.filter(n => !rows.has(n) || actionOf(rows.get(n)) === 'keep');
    if (bad.length) throw new TidyError('TIDY_PICK', `Not a row that can change: ${bad.join(', ')}. Pick from the numbers the list says can be picked.`);
    const plans = [];
    for (const folder of folders) {
      const mine = picks.map(n => rows.get(n)).filter(row => row.folder === folder.id);
      if (!mine.length) continue;
      const { index, notes } = readFolder(folder.path);
      const byFile = new Map(notes.map(note => [note.file, note]));
      const change = { folder, index_sha256: index ? sha(index.bytes) : null, removes: [], rewrites: [], held: [], fixes: [], drops: [], links: [] };
      for (const row of mine) {
        if (!Object.hasOwn(row, 'file')) continue;
        const note = byFile.get(row.file);
        const action = actionOf(row);
        if (action === 'rewrite') change.rewrites.push({ row, before: note.text, after: row.rewrite });
        else if (action === 'remove') change.removes.push({ row, text: note.text });
        else {
          const holds = this.#destinationHolds(row.move);
          if (holds.holds) change.removes.push({ row, text: note.text, moved: holds });
          else change.held.push({ row, holds });
        }
      }
      const gone = new Set(change.removes.map(entry => entry.row.file));
      // Each removal goes on the backup's record of removed notes, which holds at most ENTRY_LIMIT.
      if (gone.size > tombstones.ENTRY_LIMIT) throw new TidyError('TIDY_PICK', `These picks would remove ${gone.size} notes from ${folder.path}; memory tidy removes at most ${tombstones.ENTRY_LIMIT} notes from one folder in one run, so that each removal stays on its record. Pick ${tombstones.ENTRY_LIMIT} or fewer, and tidy the rest in a second run.`);
      if (gone.size && gone.size >= notes.length) throw new TidyError('TIDY_WIPE', `These picks would remove every note in ${folder.path}. A tidy never empties a folder: keep at least one note, or remove them by hand if the owner truly wants that.`);
      const uncovered = change.removes.filter(entry => entry.row.verdict === 'repeat' && gone.has(entry.row.evidence.note));
      if (uncovered.length) throw new TidyError('TIDY_PICK', `${uncovered.map(entry => `${entry.row.file} goes only because ${entry.row.evidence.note} says the same`).join('; ')}, and these picks remove both. Pick one of the two.`);
      const lines = index ? indexLines(index.text, notes) : [];
      for (const entry of lines) {
        const goes = entry.targets.filter(target => gone.has(target));
        if (!goes.length) continue;
        const stays = entry.targets.filter(target => !gone.has(target) && byFile.has(target));
        if (stays.length) throw new TidyError('TIDY_PICK', `${INDEX} line ${entry.line} links ${goes.join(', ')} and also ${stays.join(', ')}, which stays. Edit that line by hand first, or pick those notes too.`);
        change.drops.push({ line: entry.line, text: entry.text, files: goes });
      }
      for (const row of mine.filter(item => !Object.hasOwn(item, 'file'))) {
        const entry = lines.find(line => line.line === row.line);
        if (!entry || sha(entry.text) !== row.line_sha256) throw new TidyError('TIDY_STALE', `${INDEX} changed since check (row ${row.n}). Run check again.`);
        change.fixes.push(row);
        if (!change.drops.some(drop => drop.line === entry.line)) change.drops.push({ line: entry.line, text: entry.text, files: [] });
      }
      change.drops.sort((a, b) => a.line - b.line);
      // A rewrite's new MEMORY.md line takes the place of the one line that links only that note.
      change.swaps = [];
      for (const entry of change.rewrites.filter(item => item.row.index_line !== null)) {
        const linking = lines.filter(line => line.targets.includes(entry.row.file));
        if (linking.length !== 1 || linking[0].targets.length !== 1 || change.drops.some(drop => drop.line === linking[0].line)) {
          throw new TidyError('TIDY_PICK', `${INDEX} has ${plural(linking.length, 'line')} linking ${entry.row.file}${linking.length === 1 ? ', and it links other notes too' : ''}, so its line cannot be swapped for the new one. Edit ${INDEX} by hand first, or leave index_line null.`);
        }
        if (linking[0].text !== entry.row.index_line) change.swaps.push({ line: linking[0].line, text: linking[0].text, next: entry.row.index_line, file: entry.row.file });
      }
      for (const note of notes) {
        if (gone.has(note.file)) continue;
        const dangling = change.removes.filter(entry => note.links_out.includes(byFile.get(entry.row.file).link_name)).map(entry => entry.row.file);
        if (dangling.length) change.links.push({ file: note.file, to: dangling });
      }
      const leaving = change.removes.map(entry => byFile.get(entry.row.file));
      for (const line of lines.filter(item => !change.drops.some(drop => drop.line === item.line))) {
        const named = noteFacts.notesLinked(line.text, leaving, { mentions: true });
        if (named.length) change.links.push({ file: `${INDEX} line ${line.line}`, to: named });
      }
      if (change.removes.length || change.rewrites.length || change.drops.length) filesIn(folder.path);
      plans.push(change);
    }
    const preview = code16({
      plan,
      picks: [...picks].sort((a, b) => a - b),
      folders: plans.map(change => ({
        id: change.folder.id,
        index: change.index_sha256,
        removes: change.removes.map(entry => [entry.row.file, sha(entry.text), entry.moved ? entry.moved.label : null]),
        rewrites: change.rewrites.map(entry => [entry.row.file, sha(entry.before), sha(entry.after)]),
        held: change.held.map(entry => entry.row.file),
        drops: change.drops.map(drop => [drop.line, sha(drop.text)]),
        swaps: change.swaps.map(swap => [swap.line, sha(swap.text), sha(swap.next)]),
      })),
    });
    return { changes: plans, preview };
  }

  // Whether a move's new home already holds its line, as a whole line (a list marker aside). The
  // repository's file is read from the default branch as this clone last fetched it (a merged,
  // reviewed change). This tool never writes it.
  #destinationHolds(move) {
    const wanted = fold(move.line);
    const { main } = this.#repository();
    const head = git(main, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
    const label = `${move.file} on ${head || 'the default branch'}`;
    if (!head) return { holds: false, label, where: move.file, line: move.line, why: 'this clone does not know its default branch (run git remote set-head origin --auto)' };
    const text = git(main, ['show', `${head}:${move.file}`]);
    return { holds: text !== null && text.split(/\r?\n/).some(line => fold(line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '')) === wanted), label, where: move.file, line: move.line };
  }

  previewReport({ worksheet, plan, picks }) {
    const checked = this.#checked(worksheet);
    if (plan !== checked.plan) throw new TidyError('TIDY_STALE', 'That plan code is not the one for this worksheet as it is now. Run verify again and show the owner the new list.');
    const { changes, preview } = this.#changes(checked, picks);
    return { preview, text: previewText({ sheet: checked.sheet, changes, picks, preview, backupDir: this.#backupDir.bind(this) }), changes };
  }

  #backupRoot() {
    return path.join(this.#home, '.ai-agent-toolkit', 'backups', 'memory-tidy');
  }

  #backupDir(folder, preview) {
    return path.join(this.#backupRoot(), folder.id, preview);
  }

  // ---- keep-all ----

  keepAll({ worksheet }) {
    readWorksheetFile(worksheet);
    const summaryFile = this.#requireLocalPath(path.join(path.dirname(path.resolve(worksheet)), 'store-summary.md'), 'store summary');
    const line = `- ${this.#now().toISOString()}: the owner kept everything; no note changed and no backup was made.\n`;
    fs.appendFileSync(summaryFile, fs.existsSync(summaryFile) ? line : `# Memory tidy record\n\n## Answers\n\n${line}`);
    return { summaryFile };
  }

  // ---- apply ----

  #requireController(what) {
    const refused = this.#refused(this.#environment);
    if (refused) throw new TidyError('TIDY_ROLE', `${refused} cannot ${what}: only the controller does, after the owner's yes.`);
  }

  apply({ worksheet, picks, preview }) {
    this.#requireController('change memory notes');
    if (typeof preview !== 'string' || !CODE.test(preview)) throw new TidyError('TIDY_PREVIEW', 'apply needs --preview with the code of the preview the owner said yes to.');
    const checked = this.#checked(worksheet);
    const { changes, preview: now } = this.#changes(checked, picks);
    if (now !== preview) throw new TidyError('TIDY_PREVIEW', 'That preview code does not match these picks and the memory as it is now, so nothing was changed. Run preview again and show the owner exactly what would change.');
    const summaryFile = path.join(path.dirname(path.resolve(worksheet)), 'store-summary.md');
    const record = line => { if (fs.existsSync(summaryFile)) fs.appendFileSync(summaryFile, line); };
    const touched = changes.filter(change => change.removes.length || change.rewrites.length || change.drops.length);
    // Every folder that will change is backed up and read back before any of them changes.
    const backups = new Map();
    const removing = touched.filter(change => change.removes.length);
    try {
      for (const change of touched) backups.set(change, this.#backup(change.folder, preview));
      // Each backup also records the notes its folder loses, before any note changes, so a later
      // recheck can tell whether what covered them still holds.
      for (const change of removing) {
        tombstones.recordRemovals(backups.get(change).dir, { folder: change.folder.path, preview, release: checked.sheet.release, madeAt: this.#now().toISOString(),
          removes: change.removes.map(entry => ({ file: entry.row.file, sha256: entry.row.sha256, verdict: entry.row.verdict, evidence: entry.row.evidence })) });
      }
    } catch (error) {
      for (const made of backups.values()) if (made.created) fs.rmSync(made.dir, { recursive: true, force: true });
      const said = String(error.message || error.code);
      throw new TidyError(/^TIDY_/.test(String(error.code)) ? error.code : 'TIDY_BACKUP', /nothing was changed/i.test(said) ? said : `The backup failed (${said}). Nothing was changed in any folder.`);
    }
    const written = [];
    try {
      for (const change of touched) {
        written.push(change);
        this.#write(change);
        const after = readFolder(change.folder.path);
        const before = new Set(change.problemsBefore || []);
        const added = indexProblems(after.index, after.notes).filter(row => ['missing', 'unindexed', 'duplicate'].includes(row.kind)).map(row => `${row.kind} ${row.target}`).filter(key => !before.has(key));
        if (added.length) throw new TidyError('TIDY_HEALTH', `the index check after the change found: ${added.join(', ')}`);
      }
    } catch (error) {
      const states = written.map(change => {
        const dir = backups.get(change).dir;
        try { this.#putBack(dir, change.folder.path); return `- ${change.folder.path}: put back and read back (backup ${dir})`; } catch (restoreError) {
          return `- ${change.folder.path}: NOT put back (${restoreError.message}); restore it with node "${__filename}" restore --backup "${dir}"`;
        }
      });
      // A folder put back, or never changed, lost no note; one not put back keeps its record pending.
      for (const change of removing) {
        if (states.some(state => state.startsWith(`- ${change.folder.path}: NOT put back`))) continue;
        try { tombstones.settle(backups.get(change).dir, 'put-back'); } catch { /* stays pending: recheck reports it */ }
      }
      const all = states.every(state => !state.includes('NOT put back'));
      record(`- ${this.#now().toISOString()}: preview ${preview} failed (${error.message || error.code}); ${all ? 'every changed folder was put back from its backup' : 'some folders were not put back'}: ${written.map(change => change.folder.id).join(', ')}.\n`);
      throw new TidyError('TIDY_APPLY', `The change failed (${error.message || error.code}). ${all ? 'Nothing stays changed: every folder this run changed was put back from its backup and read back.' : 'Some folders could not be put back: restore each one with its command below.'}\n${states.join('\n')}`);
    }
    const done = changes.map(change => ({ change, backup: backups.has(change) ? backups.get(change).dir : null }));
    record(applySummary(done, preview, this.#now()));
    const unsettled = [];
    for (const change of removing) {
      try { tombstones.settle(backups.get(change).dir, 'applied'); } catch (error) { unsettled.push(`- **The record of removed notes in \`${backups.get(change).dir}\` was not updated** (${error.message}); a recheck shows its notes as pending.`); }
    }
    const recheck = this.#recheckText({ ids: removing.map(change => change.folder.id), quiet: true });
    return { done, text: [appliedText(done, preview), ...unsettled, recheck].filter(Boolean).join('\n\n') };
  }

  #write(change) {
    const folder = change.folder.path;
    const { index, notes } = readFolder(folder);
    const shown = [...change.rewrites.map(entry => [entry.row.file, entry.before]), ...change.removes.map(entry => [entry.row.file, entry.text])];
    const moved = shown.filter(([name, was]) => !notes.some(note => note.file === name && note.bytes.equals(Buffer.from(was)))).map(([name]) => name);
    if ((index ? sha(index.bytes) : null) !== change.index_sha256) moved.push(INDEX);
    if (moved.length) throw new TidyError('FILE_CHANGED', `${moved.join(', ')} changed after the preview`);
    change.problemsBefore = indexProblems(index, notes).filter(row => ['missing', 'unindexed', 'duplicate'].includes(row.kind)).map(row => `${row.kind} ${row.target}`);
    const byFile = new Map(notes.map(note => [note.file, note]));
    for (const entry of change.rewrites) this.#files.write(path.join(folder, entry.row.file), byFile.get(entry.row.file).bytes, Buffer.from(entry.after));
    if (change.drops.length || change.swaps.length) {
      const dropped = new Set(change.drops.map(drop => drop.line));
      const swapped = new Map(change.swaps.map(swap => [swap.line, swap.next]));
      const kept = index.text.split('\n').flatMap((line, at) => {
        if (dropped.has(at + 1)) return [];
        return swapped.has(at + 1) ? [`${swapped.get(at + 1)}${line.endsWith('\r') ? '\r' : ''}`] : [line];
      });
      this.#files.write(path.join(folder, INDEX), index.bytes, Buffer.from(kept.join('\n')));
    }
    for (const entry of change.removes) {
      const file = path.join(folder, entry.row.file);
      if (!fs.readFileSync(file).equals(byFile.get(entry.row.file).bytes)) throw new TidyError('FILE_CHANGED', `${entry.row.file} changed while this ran`);
      this.#files.remove(file);
    }
  }

  // Copies the whole folder to its backup with a checksum manifest, and reads it all back.
  #backup(folder, preview) {
    const dir = this.#backupDir(folder, preview);
    const files = filesIn(folder.path);
    if (fs.existsSync(dir)) {
      // A run of this preview that failed and was put back left this backup; it still serves when
      // the folder holds exactly what it holds.
      const kept = this.#readBackup(dir, folder.path);
      const now = files.map(entry => [entry.rel, sha(fs.readFileSync(entry.full))]);
      if (JSON.stringify(now) === JSON.stringify(Object.entries(kept.files))) return { dir, created: false };
      throw new TidyError('TIDY_PREVIEW', `A backup for this preview already exists (${dir}) and the folder no longer matches it. Run check and preview again. Nothing was changed in any folder.`);
    }
    const manifest = { schema: MANIFEST_SCHEMA, folder: folder.path, preview, made_at: this.#now().toISOString(), files: {} };
    fs.mkdirSync(dir, { recursive: true });
    for (const entry of files) {
      const bytes = fs.readFileSync(entry.full);
      const copy = path.join(dir, 'files', ...entry.rel.split('/'));
      fs.mkdirSync(path.dirname(copy), { recursive: true });
      fs.writeFileSync(copy, bytes, { flag: 'wx' });
      manifest.files[entry.rel] = sha(bytes);
    }
    fs.writeFileSync(path.join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx' });
    this.#readBackup(dir, folder.path);
    for (const entry of files) if (sha(fs.readFileSync(entry.full)) !== manifest.files[entry.rel]) throw new TidyError('TIDY_BACKUP', `${entry.rel} changed while it was backed up. Nothing was changed in any folder. Run check again.`);
    return { dir, created: true };
  }

  // The backup's manifest, with every copy checked against it.
  #readBackup(dir, folderPath) {
    let manifest;
    try { manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')); } catch { throw new TidyError('TIDY_BACKUP', `The backup ${dir} has no readable manifest, so it is not used.`); }
    if (!exactKeys(manifest, ['schema', 'folder', 'preview', 'made_at', 'files']) || manifest.schema !== MANIFEST_SCHEMA || canon(manifest.folder) !== canon(folderPath) || !isObject(manifest.files)) throw new TidyError('TIDY_BACKUP', `The backup ${dir} is not a memory tidy backup of ${folderPath}, so it is not used.`);
    for (const [rel, digest] of Object.entries(manifest.files)) {
      if (!RELATIVE_PATH.test(rel) || rel.split('/').includes('..') || typeof digest !== 'string') throw new TidyError('TIDY_BACKUP', `The backup ${dir} names a file it may not (${rel}), so it is not used.`);
      let bytes;
      try { bytes = fs.readFileSync(path.join(dir, 'files', ...rel.split('/'))); } catch { throw new TidyError('TIDY_BACKUP', `The backup ${dir} lacks ${rel}, so it is not used.`); }
      if (sha(bytes) !== digest) throw new TidyError('TIDY_BACKUP', `The backup copy of ${rel} does not match its checksum, so the backup is not used.`);
    }
    return manifest;
  }

  // Writes every backed-up file back where it differs, then reads the folder back. A file made after
  // the backup stays and is listed.
  #putBack(dir, folderPath) {
    const manifest = this.#readBackup(dir, folderPath);
    for (const [rel, digest] of Object.entries(manifest.files)) {
      const target = path.join(folderPath, ...rel.split('/'));
      let stat = null;
      try { stat = fs.lstatSync(target); } catch { /* gone */ }
      if (stat && !stat.isFile()) throw new TidyError('TIDY_RESTORE', `${rel} is no longer a plain file (a folder or link is there now); move it aside by hand, then restore again.`);
      if (stat && sha(fs.readFileSync(target)) === digest) continue;
      const bytes = fs.readFileSync(path.join(dir, 'files', ...rel.split('/')));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const temp = `${target}.restore-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
      fs.writeFileSync(temp, bytes, { flag: 'wx' });
      fs.renameSync(temp, target);
    }
    const extra = filesIn(folderPath).map(entry => entry.rel).filter(rel => !Object.hasOwn(manifest.files, rel));
    for (const [rel, digest] of Object.entries(manifest.files)) if (sha(fs.readFileSync(path.join(folderPath, ...rel.split('/')))) !== digest) throw new TidyError('TIDY_RESTORE', `${rel} did not read back the same after the restore.`);
    return { manifest, extra };
  }

  // ---- restore ----

  // A backup folder named as apply printed it, and the memory folder of this repository it belongs to.
  #namedBackup(backup) {
    const dir = path.resolve(backup);
    const id = path.basename(path.dirname(dir));
    if (canon(path.dirname(path.dirname(dir))) !== canon(this.#backupRoot()) || !/^f[0-9a-f]{8}$/.test(id) || !CODE.test(path.basename(dir))) {
      throw new TidyError('TIDY_BACKUP', `Name a backup folder as apply printed it: ${this.#backupRoot()}${path.sep}<folder id>${path.sep}<preview code>.`);
    }
    let named;
    try { named = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')).folder; } catch { throw new TidyError('TIDY_BACKUP', `The backup ${dir} has no readable manifest, so it is not used.`); }
    if (typeof named !== 'string' || !path.isAbsolute(named) || folderId(named) !== id) throw new TidyError('TIDY_BACKUP', `The backup ${dir} does not belong to the folder its manifest names, so it is not used.`);
    const folderPath = path.resolve(named);
    if (!this.#belongs(folderPath)) throw new TidyError('TIDY_SCOPE', `${folderPath} is not a memory folder of this repository, so nothing was restored.`);
    return { dir, folderPath };
  }

  restore({ backup }) {
    this.#requireController('restore memory notes');
    const { dir, folderPath } = this.#namedBackup(backup);
    fs.mkdirSync(folderPath, { recursive: true });
    const { manifest, extra } = this.#putBack(dir, folderPath);
    // The notes this backup's run removed are back, so a recheck no longer counts them as removed.
    let unsettled = null;
    if (fs.existsSync(path.join(dir, tombstones.LEDGER))) {
      try { tombstones.settle(dir, 'put-back', { from: ['pending', 'applied'] }); } catch (error) { unsettled = error.message; }
    }
    return { folder: folderPath, files: Object.keys(manifest.files).length, extra, unsettled };
  }

  // ---- restore-note ----

  // Puts one removed note back from its backup, with its MEMORY.md line from the backup's index
  // (appended when the index has no line for it), and marks its record restored. Everything else in
  // the folder stays as it is now, later edits included. Refuses when a different file of that name is
  // in the folder.
  restoreNote({ backup, note }) {
    this.#requireController('put a memory note back');
    const { dir, folderPath } = this.#namedBackup(backup);
    let ledger;
    try { ledger = tombstones.readLedger(dir); } catch (error) { throw new TidyError('TIDY_BACKUP', `The backup ${dir}: ${error.message}, so nothing was put back.`); }
    const entry = ledger.notes.find(item => item.file === note);
    if (!entry || !['applied', 'pending'].includes(entry.state)) throw new TidyError('TIDY_BACKUP', `The backup ${dir} records no removed note ${note} that is still removed, so nothing was put back.`);
    const manifest = this.#readBackup(dir, folderPath);
    const bytes = fs.readFileSync(path.join(dir, 'files', note));
    if (manifest.files[note] !== entry.sha256) throw new TidyError('TIDY_BACKUP', `The backup copy of ${note} is not the note that was removed, so nothing was put back.`);
    const target = path.join(folderPath, note);
    let now = null;
    try { now = fs.readFileSync(target); } catch { /* gone, as expected */ }
    if (now && !now.equals(bytes)) throw new TidyError('TIDY_RESTORE', `A different ${note} is in ${folderPath} now, so nothing was put back. Look at both by hand.`);
    let index = null;
    try { index = fs.readFileSync(path.join(folderPath, INDEX)); } catch { /* no index now */ }
    let saved = '';
    try { saved = fs.readFileSync(path.join(dir, 'files', INDEX), 'utf8'); } catch { /* the backup had no index */ }
    const here = readFolder(folderPath).notes.filter(item => item.file !== note).concat({ file: note, link_name: (frontmatter(bytes.toString('utf8')) || {}).name });
    const present = new Set(here.map(item => item.file));
    const indexText = index ? index.toString('utf8') : '';
    const has = indexLines(indexText, here).some(line => line.targets.includes(note));
    const line = has ? null : indexLines(saved, here).find(item => item.targets.includes(note) && item.targets.every(other => present.has(other)));
    if (!now) this.#files.write(target, null, bytes);
    if (line) {
      const eol = /\r\n/.test(indexText) ? '\r\n' : '\n';
      const next = `${indexText}${indexText && !/\n$/.test(indexText) ? eol : ''}${line.text}${eol}`;
      try { this.#files.write(path.join(folderPath, INDEX), index, Buffer.from(next)); } catch (error) {
        throw new TidyError('TIDY_RESTORE', `${note} is back in ${folderPath}, but its ${INDEX} line was not added (${error.message}). Add this line to ${INDEX} by hand: ${line.text}`);
      }
    }
    if (!fs.readFileSync(target).equals(bytes)) throw new TidyError('TIDY_RESTORE', `${note} did not read back the same after it was put back.`);
    let unsettled = null;
    try { tombstones.settle(dir, 'restored', { from: ['applied', 'pending'], file: note }); } catch (error) { unsettled = error.message; }
    return { folder: folderPath, note, line: line ? line.text : null, hadLine: has, unsettled };
  }

  // ---- recheck ----

  // The removed notes of this repository's memory folders (`all`: every folder on this computer),
  // checked against this release when the user's global rules came from it, as one text for a chat.
  #recheckText({ ids = null, quiet = false } = {}) {
    let compare = true;
    try { this.#requireLoadedRelease(); } catch (error) { compare = error.message.replace(/\.$/, ''); }
    let release = null;
    try { release = this.#release().version; } catch { /* named as unknown */ }
    try {
      const result = new tombstones.Tombstones({ backupRoot: this.#backupRoot(), root: this.#root, compare }).recheck({ ids });
      return tombstones.recheckText(result, { script: __filename, environment: this.#environment, quiet, version: release, all: ids === null });
    } catch (error) {
      return `**Removed notes were not checked again:** the backups folder could not be read (${error.code || error.name}).`;
    }
  }

  recheck({ all = false, quiet = false } = {}) {
    if (all) return this.#recheckText({ quiet });
    const found = this.find();
    return this.#recheckText({ ids: [...found.included, ...found.unresolved].map(folder => folder.id), quiet });
  }
}

// ---- What the store and the agent see (the owner's texts are in toolkit-memory-tidy-text.cjs) ----

const tieText = tie => `${tie.repository || ''}#${tie.issue}`;

const capital = text => text.charAt(0).toUpperCase() + text.slice(1);
// The repository's short name: the last two parts of its origin (owner/name), else its folder name.
const repoName = (origin, main) => (origin ? origin.split(/[\\/:]+/).filter(Boolean).slice(-2).join('/') : path.basename(main));
const repoLabel = repository => repoName(repository.origin(), repository.main);

// What check carried over from an earlier worksheet, for the agent.
function carriedText({ kept, marked, gone }, from, sheet) {
  const name = row => (row.file ? `${row.n}. ${row.file}` : `${row.n}. ${INDEX} line ${row.line}`);
  const open = [...sheet.notes, ...sheet.index].filter(row => row.verdict === null).length;
  return [`Carried over from ${from}: ${plural(kept, 'verdict')} as given.`,
    marked.length ? `Judge ${marked.length === 1 ? 'this one' : `these ${marked.length}`} again, then set recheck to null: ${marked.map(row => `${name(row)} (${row.recheck})`).join('; ')}.` : 'None needs another look.',
    gone.length ? `No row now for ${plural(gone.length, 'earlier verdict')} (gone, changed or in a folder left out): ${gone.join(', ')}.` : '',
    open ? `${plural(open, 'row')} ${open === 1 ? 'has' : 'have'} no verdict yet.` : ''].filter(Boolean).join(' ');
}

function countsLine(sheet) {
  const counts = VERDICT_ORDER.map(verdict => [verdict, sheet.notes.filter(row => row.verdict === verdict).length]).filter(([, count]) => count);
  return `${plural(sheet.notes.length, 'note')} in ${plural(sheet.folders.length, 'folder')}: ${counts.map(([verdict, count]) => `${count} ${VERDICTS[verdict].toLowerCase()}`).join(', ') || 'none'}; ${plural(sheet.index.length, 'index row')}.`;
}

function storeSummary(sheet, plan, now) {
  const commit = sheet.release.commit ? ` (${sheet.release.commit.slice(0, 7)})` : '';
  const out = ['# Memory tidy record', '', `- **Run:** ${sheet.run}`, `- **Toolkit:** ${sheet.release.version}${commit}`, `- **Plan code:** ${plan}`, `- **Made:** ${now.toISOString()}`, `- **Counts:** ${countsLine(sheet)}`, '', '## Notes', ''];
  for (const row of sheet.notes) {
    let line = `- \`${row.folder}/${row.file}\`: ${VERDICTS[row.verdict].toLowerCase()}`;
    if (row.evidence && row.evidence.note) line += ` (\`${row.evidence.note}\`)`;
    if (row.evidence && row.evidence.file) line += `. Toolkit: \`${row.evidence.file}\`, "${fold(row.evidence.quote)}"`;
    if (row.evidence && row.evidence.missing_path) line += `. Toolkit no longer has \`${row.evidence.missing_path}\``;
    if (row.rewrite) line += '; proposed rewrite';
    if (row.move) line += `; moves to the repository's \`${row.move.file}\` once it holds the line`;
    if (row.gap) line += `; routed to ${row.gap.route === 'new' ? 'a new Toolkit issue' : row.gap.route}`;
    if (row.evidence && row.evidence.flag) line += `. Flag: ${row.evidence.flag}`;
    if (row.index_line) line += ` with its ${INDEX} line`;
    if (row.named && row.named['issue-closed']) line += `; its fix task ${row.named['issue-closed'].join(', ')} has closed`;
    if (row.body_new === false) line += '; its body adds nothing quotable to its description';
    out.push(/[."]$/.test(line) ? line : `${line}.`);
  }
  if (sheet.index.length) {
    out.push('', '## Index', '');
    for (const row of sheet.index) out.push(`- \`${row.folder}/${INDEX}\`${row.line ? ` line ${row.line}` : ''}: ${row.kind}${row.target ? ` \`${row.target}\`` : ''}; ${row.verdict}.`);
  }
  out.push('', '## Answers', '');
  return `${out.join('\n')}\n`;
}

function appliedText(done, preview) {
  const out = [`**Memory tidy done** (preview ${preview})`];
  for (const { change, backup } of done) {
    out.push('', `**${change.folder.path}**`);
    if (change.removes.length) out.push(`- **Removed:** ${change.removes.map(entry => entry.row.file).join(', ')}`);
    if (change.rewrites.length) out.push(`- **Rewritten:** ${change.rewrites.map(entry => entry.row.file).join(', ')}`);
    if (change.swaps.length) out.push(`- **${INDEX} lines rewritten:** ${change.swaps.length}`);
    if (change.drops.length) out.push(`- **${INDEX} lines removed:** ${change.drops.length}`);
    if (change.held.length) out.push(`- **Held (new home lacks the line):** ${change.held.map(entry => entry.row.file).join(', ')}`);
    if (change.links.length) out.push(`- **[[links]] now pointing at a removed note:** ${change.links.map(link => `${link.file} (${link.to.join(', ')})`).join('; ')}`);
    if (backup) out.push(`- **Backup (read back):** \`${backup}\``, `- **Undo, on the owner's OK:** \`node "${__filename}" restore --backup "${backup}"\``);
    else out.push('- **Nothing changed** in this folder, so no backup was made.');
  }
  return out.join('\n');
}

function applySummary(done, preview, now) {
  const parts = [];
  for (const { change, backup } of done) {
    const bits = [];
    if (change.removes.length) bits.push(`removed ${change.removes.map(entry => entry.row.file).join(', ')}`);
    if (change.rewrites.length) bits.push(`rewrote ${change.rewrites.map(entry => entry.row.file).join(', ')}`);
    if (change.swaps.length) bits.push(`rewrote ${plural(change.swaps.length, 'index line')}`);
    if (change.drops.length) bits.push(`removed ${plural(change.drops.length, 'index line')}`);
    if (change.held.length) bits.push(`held ${change.held.map(entry => entry.row.file).join(', ')}`);
    parts.push(`${change.folder.id}: ${bits.join('; ') || 'nothing'}${backup ? `; backup ${change.folder.id}/${preview}` : ''}`);
  }
  return `- ${now.toISOString()}: the owner said yes to preview ${preview}; ${parts.join(' | ')}.\n`;
}

// ---- Command line ----

const USAGE = 'Usage: toolkit-memory-tidy.cjs find | check --out <file> [--carry <earlier file>] [--include <folder>]... | verify --worksheet <file> | preview --worksheet <file> --plan <code> --pick <n,...> | keep-all --worksheet <file> | apply --worksheet <file> --pick <n,...> --preview <code> | restore --backup <folder> | restore-note --backup <folder> --note <file> | recheck [--all]   [--repo-root <checkout>]';
const FLAGS = Object.freeze({
  find: [], check: ['out', 'include', 'carry'], verify: ['worksheet'], preview: ['worksheet', 'plan', 'pick'],
  'keep-all': ['worksheet'], apply: ['worksheet', 'pick', 'preview'], restore: ['backup'], 'restore-note': ['backup', 'note'], recheck: ['all'],
});
const REQUIRED = Object.freeze({ check: ['out'], verify: ['worksheet'], preview: ['worksheet', 'plan', 'pick'], 'keep-all': ['worksheet'], apply: ['worksheet', 'pick', 'preview'], restore: ['backup'], 'restore-note': ['backup', 'note'] });
// Flags that take no value.
const SWITCHES = Object.freeze(['all']);

function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (!Object.hasOwn(FLAGS, command)) throw new TidyError('TIDY_ARGUMENTS', USAGE);
  const options = { command, include: [] };
  for (let at = 0; at < rest.length; at += 2) {
    const flag = rest[at];
    const value = rest[at + 1];
    const key = typeof flag === 'string' && flag.startsWith('--') ? flag.slice(2) : null;
    if (!key || !(FLAGS[command].includes(key) || key === 'repo-root')) throw new TidyError('TIDY_ARGUMENTS', `Unknown flag ${flag} for ${command}. ${USAGE}`);
    if (SWITCHES.includes(key)) {
      if (options[key] !== undefined) throw new TidyError('TIDY_ARGUMENTS', `${flag} is given twice.`);
      options[key] = true;
      at -= 1;
      continue;
    }
    if (value === undefined || value.startsWith('--')) throw new TidyError('TIDY_ARGUMENTS', `${flag} needs a value.`);
    if (key === 'include') { options.include.push(value); continue; }
    if (options[key] !== undefined) throw new TidyError('TIDY_ARGUMENTS', `${flag} is given twice.`);
    options[key] = value;
  }
  for (const key of REQUIRED[command] || []) if (options[key] === undefined) throw new TidyError('TIDY_ARGUMENTS', `${command} needs --${key}. ${USAGE}`);
  if (options.pick !== undefined) {
    const picks = options.pick.split(',').map(part => part.trim());
    if (!picks.length || picks.some(part => !/^[1-9][0-9]{0,5}$/.test(part)) || new Set(picks).size !== picks.length) throw new TidyError('TIDY_ARGUMENTS', '--pick takes the row numbers the owner picked, each once, such as 1,3,10.');
    options.picks = picks.map(Number);
  }
  return options;
}

function main(argv = process.argv.slice(2), { stdout = process.stdout, stderr = process.stderr, environment = process.env, root = ROOT, now, files, refused, issues, programme, lanes } = {}) {
  let options;
  try { options = parseArgs(argv); } catch (error) { stderr.write(`${error.message}\n`); return 2; }
  const tidy = new MemoryTidy({ root, repoRoot: options['repo-root'] || process.cwd(), environment, now, files, refused, issues, programme, lanes });
  try {
    const say = text => stdout.write(`${text}\n`);
    switch (options.command) {
      case 'find': say(tidy.findReport()); return 0;
      case 'check': {
        const { file, sheet, carried } = tidy.check({ out: options.out, include: options.include, carry: options.carry });
        say(`Worksheet written: ${file}\n${plural(sheet.notes.length, 'note')} and ${plural(sheet.index.length, 'index row')} to judge, against Toolkit ${sheet.release.version}. Fill one verdict per note, then run verify. Compare ${sheet.release.version} with the Toolkit version your session started with; if they differ, refresh first.`);
        if (carried) say(carriedText(carried, options.carry, sheet));
        const flagged = sheet.notes.filter(row => row.flags.includes('issue-closed'));
        if (flagged.length) say(`Workaround notes whose fix task has closed: ${flagged.map(row => `${row.n}. ${row.file} (${row.named['issue-closed'].join(', ')})`).join(', ')}. Check that the fix shipped in this release before you list it: if it did, give the note the outdated verdict with this release's quote or the path it lacks, and the owner's list marks it; if not, judge it as usual. Nothing goes until the owner picks it and says yes to the exact preview.`);
        const unreadTies = sheet.notes.filter(row => row.ties_unread);
        if (unreadTies.length) say(`Notes that say Works around in a form this tool cannot read: ${unreadTies.map(row => `${row.n}. ${row.file}`).join(', ')}. When one names the task that fixes it, it reads as \`Works around: <owner>/<repo>#<n>, Toolkit <x.y.z>\`; the agent may fix the line by an ordinary edit.`);
        const contradicting = sheet.notes.filter(row => row.flags.some(flag => PROGRAMME_FLAGS.includes(flag)));
        if (contradicting.length) say(`Notes that disagree with this repository's programme facts or this release: ${contradicting.map(row => `${row.n}. ${row.file} (${row.flags.filter(flag => PROGRAMME_FLAGS.includes(flag)).map(flag => FLAG_WORDS[flag]).join(', ')})`).join(', ')}. Read each one whole and judge it as usual: a flag never removes a note. For an earlier controller or another lane count, the outdated verdict may cite { "flag": "<that flag>" } and either remove the note or rewrite it to the current facts, with index_line for its new ${INDEX} line; the owner's list marks each one, and nothing changes until the owner picks it and says yes to the exact preview.`);
        const close = sheet.notes.filter(row => row.flags.includes('repeats'));
        if (close.length) say(`Notes that say much the same as another: ${close.map(row => `${row.n}. ${row.file} (${row.named.repeats.join(', ')})`).join(', ')}. Read each with the note it names: when one adds nothing, give it the verdict repeat with { note, quote } from the one that stays. Two notes can repeat each other in other words too, which this tool does not see; the same verdict serves.`);
        const loose = sheet.index.filter(row => row.kind === 'no-note');
        if (loose.length) say(`${INDEX} lines that point at no note file: ${loose.map(row => `${row.n}. line ${row.line}${row.repeats.length ? ` (most of its words are in ${row.repeats.join(', ')})` : ''}`).join(', ')}. Read each line: give it fix with a one-line why when it is old or says what a note already does, else keep.`);
        for (const note of [sheet.workarounds.note, sheet.programme.note]) if (note) say(`Note: ${note}.`);
        const recheck = tidy.recheck({ quiet: true });
        if (recheck) say(`\n${recheck}`);
        return 0;
      }
      case 'verify': {
        const { list, summaryFile, counts } = tidy.verify({ worksheet: options.worksheet });
        say(`${list}\n\nStore summary written (file names, verdicts and cited Toolkit text only): ${summaryFile}\nFor GitHub (counts only): ${counts}`);
        return 0;
      }
      case 'preview': say(tidy.previewReport({ worksheet: options.worksheet, plan: options.plan, picks: options.picks }).text); return 0;
      case 'keep-all': { const { summaryFile } = tidy.keepAll({ worksheet: options.worksheet }); say(`**Kept everything:** no note changed and no backup was made. Recorded in ${summaryFile}.`); return 0; }
      case 'apply': say(tidy.apply({ worksheet: options.worksheet, picks: options.picks, preview: options.preview }).text); return 0;
      case 'restore': {
        const { folder, files: count, extra, unsettled } = tidy.restore({ backup: options.backup });
        say(`**Restored** ${folder} from the backup: ${plural(count, 'file')} read back.${extra.length ? ` Files made after the backup were left in place: ${extra.join(', ')}.` : ''}${unsettled ? ` The backup's record of removed notes was not updated (${unsettled}); a recheck shows those notes as put back by hand.` : ''}`);
        return 0;
      }
      case 'restore-note': {
        const { folder, note, line, hadLine, unsettled } = tidy.restoreNote({ backup: options.backup, note: options.note });
        const index = line ? ` Its ${INDEX} line is back: ${line}` : hadLine ? ` ${INDEX} already links it.` : ` The backup's ${INDEX} has no line for it that links only notes in the folder now; add one by hand.`;
        say(`**Put back** ${note} in ${folder} from the backup, read back; every other file in the folder is as it was.${index}${unsettled ? ` The backup's record was not updated (${unsettled}); a recheck shows it as put back by hand.` : ''}`);
        return 0;
      }
      case 'recheck': say(tidy.recheck({ all: options.all === true })); return 0;
      default: return 2;
    }
  } catch (error) {
    const known = /^TIDY_/.test(String(error && error.code));
    const carries = known && error.code === 'TIDY_STALE' && options.worksheet && / Run check again/.test(error.message);
    stderr.write(known ? `${error.message}${carries ? ` To keep the verdicts already given, add --carry "${path.resolve(options.worksheet)}" (and the same --include, if any) and name a new --out file; only the rows check marks need judging again.` : ''}\n` : `Memory tidy stopped on an unexpected problem (${(error && (error.code || error.name)) || 'Error'}: ${error && error.message}). Nothing after that point ran.\n`);
    return known && error.code !== 'TIDY_ARGUMENTS' ? 1 : 2;
  }
}

if (require.main === module) process.exitCode = main();
module.exports = Object.freeze({ MemoryTidy, VERDICTS, folderId, frontmatter, indexLines, indexProblems, normOrigin, projectName, readIssueStates, tiesOf, main });
