'use strict';

// What memory tidy reads on this computer, before anything is judged: a checkout's Git identity, the
// working folders recorded in chat transcripts, a note's frontmatter, the state of tied issues, and one
// memory folder with its notes and MEMORY.md lines. It writes nothing. toolkit-memory-tidy.cjs is the
// command; its header has the rules these follow.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const noteFacts = require('./toolkit-memory-tidy-facts.cjs');
const { canon } = require('./toolkit-memory-tidy-tombstones.cjs');

const INDEX = 'MEMORY.md';
const START_LINES = 200;
const START_BYTES = 25 * 1024;
const MAX_NOTE = 256 * 1024;
const TRANSCRIPT_HEAD = 64 * 1024;
const TRANSCRIPTS_READ = 20;
const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const RELATIVE_PATH = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;
const RULE_LINE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;

class TidyError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const sha = data => crypto.createHash('sha256').update(data).digest('hex');

// A repository's address in one form: github.com/<owner>/<name> for every address the programme reads as that repository
// (programme-state.cjs originSlug: SSH over another port, an SSH alias, a port), small letters throughout; null for none.
function normOrigin(url) {
  if (!url) return null;
  const slug = require('../../skills/github-program-reconciler/scripts/programme-state.cjs').originSlug(url);
  if (slug) return `github.com/${slug}`.toLowerCase();
  let value = url.trim().toLowerCase().replace(/\.git\/?$/, '').replace(/\/+$/, '');
  value = value.replace(/^[a-z+]+:\/\/(?:[^@/]+@)?/, '').replace(/^[^@/]+@([^:/]+):/, '$1/');
  return value || null;
}

function git(cwd, args) {
  const result = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true });
  // Git that did not run is no answer: taken as "no repository", a folder of notes would be left out unsaid.
  if (result.error || result.status === null) throw new TidyError('TIDY_UNREADABLE', `git gave no answer in ${cwd} (${result.error?.code || result.signal || 'stopped'}), so nothing was decided. Run it again.`);
  return result.status === 0 ? result.stdout.trim() : null;
}

// The origin of the checkout at `folder`, as Git uses it: its short forms (url.<x>.insteadOf) written out.
const originOf = folder => normOrigin(git(folder, ['remote', 'get-url', 'origin']));

// The Git identity of the checkout at `folder`: { common, main, origin() }, or null outside Git.
function repositoryAt(folder) {
  if (!fs.existsSync(folder)) return null;
  const out = git(folder, ['rev-parse', '--path-format=absolute', '--git-common-dir', '--show-toplevel']);
  if (!out) return null;
  const [common, top] = out.split(/\r?\n/);
  const main = path.basename(common) === '.git' ? path.dirname(path.resolve(common)) : path.resolve(top);
  let origin;
  return { common: canon(common), main, origin: () => (origin === undefined ? (origin = originOf(folder)) : origin) };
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

module.exports = Object.freeze({
  INDEX, START_LINES, START_BYTES, MAX_NOTE, STRICT_UTF8, RELATIVE_PATH, TidyError, sha, normOrigin, originOf, git,
  repositoryAt, transcriptFolders, frontmatter, readIssueStates, indexLines, indexProblems, filesIn,
  readFolder,
});
