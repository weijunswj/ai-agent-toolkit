'use strict';

// Memory tidy's record of the notes it removed, and the check that each still deserved to go.
//
// apply writes `removed.json` into each backup folder it makes, before it changes any note: every
// note it will remove, with the note's checksum, its verdict and the evidence verify accepted (a
// quote of Toolkit text, a quote of another note, a Toolkit path that was gone, or a confirmed flag).
// Each entry starts `pending`; after the change it is `applied`, or `put-back` when the run put the folder back. A
// later restore marks entries `put-back` (the whole folder) or `restored` (one note).
//
// recheck reads those records and, for each applied entry, checks that the note is still gone from
// memory, that its backup copy is there and matches its checksum, and that the Toolkit text its
// removal quoted is still in the release (or, for a missing path, that the path is still gone). A
// repeated note is followed by its own words: each line the owner was not shown when it went, and the
// quote, must still be a whole sentence of a note in the folder or of a current Toolkit file, whichever
// note that is and whatever happened to the one it repeated. A quote whose paragraph now says it is retired
// or no longer so, in words the release it went by did not have there, no longer covers its note (when that
// release can be read from this checkout's history). A quote found in another current Toolkit file counts
// as moved, not lost. A lost quote, a path that is back or a backup copy that is gone names the note and
// its folder, and a lost quote or a returned path offers to put the note back from the backup on the owner's yes. A pending entry (a run that
// stopped part-way) is reported for a look, never dropped. recheck only reads: it writes no memory
// folder, backup or record, so any session may run it. It reads no governance or programme state, so
// it works the same in every repository.
//
// The failure it prevents: a note removed as covered by Toolkit text loses that cover when a later
// release drops or rewords the text, and nobody notices that a rule the owner relied on is gone. The
// same for a repeat: the note that said it too is removed or rewritten in a later run, on other grounds.
// `leaning` names, before such a run, the notes removed earlier that it would leave without their words.
//
// recheck checks every record, newest first, so no removal is passed over and no limit needs naming;
// each backup's manifest is read, and each cited quote looked up, once per recheck. The bridge calls
// `afterUpdateLine` once after a session start moved the managed checkout: local reads only, and one
// line only when something needs a look, or when the recheck could not run, with its reason.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { heldItems, quoted, says, saidUnits, scriptUnits, sentencesOf, takenBackSince } = require('./toolkit-memory-tidy-words.cjs');

const SCHEMA = 'toolkit-memory-tidy-removed/1';
const MANIFEST_SCHEMA = 'toolkit-memory-tidy-backup/1';
const LEDGER = 'removed.json';
const ENTRY_LIMIT = 200;
const WIN = process.platform === 'win32';
const CODE = /^[0-9a-f]{16}$/;
const FOLDER_ID = /^f[0-9a-f]{8}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const NOTE_FILE = /^[A-Za-z0-9._-]{1,200}\.md$/;
const RELATIVE_PATH = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;
const VERDICTS = Object.freeze(['default', 'outdated', 'repeat', 'repo-fact', 'owner-preference']);
const STATES = Object.freeze(['pending', 'applied', 'put-back', 'restored']);
const FLAGS = Object.freeze(['controller-superseded', 'lane-count']);
const MAX_LEDGER = 1024 * 1024;
const MAX_CORPUS_FILE = 1024 * 1024;

// Where a removal's quote may come from: the release's current rules, docs, skills, controller pages and
// scripts, and AGENTS.md, the Toolkit repository's own rules (verify takes that one only for the
// Toolkit repository's notes, whose chats load it). History, audits and third-party text never stand in
// for a current rule.
const EVIDENCE_ROOTS = Object.freeze(['repo/contracts/', 'repo/docs/', 'skills/']);
const EVIDENCE_EXCLUDED = Object.freeze(['repo/contracts/third-party/', 'repo/docs/CHANGELOG.md', 'repo/docs/changelog.d/', 'repo/docs/audits/']);
const REPOSITORY_RULES = 'AGENTS.md';
const CONTROLLER_PAGE = /^repo\/(?:CONTROLLER|controller\/[A-Za-z0-9._-]+)\.md$/;
const SCRIPT = /^repo\/scripts\/(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+\.(?:cjs|js|ps1|sh)$/;
const HOOK_SCRIPT = /^repo\/scripts\/[A-Za-z0-9._-]*(?:hook|guard)[A-Za-z0-9._-]*\.(?:cjs|js|ps1)$/;

const sha = data => crypto.createHash('sha256').update(data).digest('hex');
const fold = text => String(text).replace(/\s+/g, ' ').trim();
const wordCount = text => (fold(text).match(/\S+/g) || []).length;

// A script that is no hook or guard.
const codeFile = file => SCRIPT.test(file) && !HOOK_SCRIPT.test(file);

// Whether a quote from a script is only part of a sentence there: words cut after "no longer" would prove
// the opposite of what the script says. Never for another file.
const cutFromScript = (text, quote, file) => SCRIPT.test(file) && !quoted(scriptUnits(text, file), quote).length;

// Whether a file's text holds a removal's quote as verify takes it, and recheck checks it: word for
// word, and a quote under 8 words only as a whole line of rule text of 4 words or more (a list
// marker aside), never a heading. In a script that is no hook or guard a short line is ordinary code,
// so there a quote needs its 8 words, and it counts only as whole sentences of one comment or message.
// Returns null when it holds, else 'absent', 'short' or 'cut'.
function quoteProblem(text, quote, file = '') {
  const wanted = fold(quote);
  // A comment's sentence may run over several lines, so in a script it is read without the comment marks.
  const whole = SCRIPT.test(file) && !cutFromScript(text, quote, file);
  if (!whole && !fold(text).includes(wanted)) return 'absent';
  if (wordCount(wanted) >= 8) return whole || !codeFile(file) ? null : 'cut';
  if (codeFile(file)) return 'short';
  if (wordCount(wanted) >= 4 && String(text).split(/\r?\n/).some(line => !/^\s*#/.test(line) && fold(line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '')) === wanted)) return null;
  return 'short';
}
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
const exactKeys = (value, keys) => isObject(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const canon = file => { let full = path.resolve(file); try { full = fs.realpathSync.native(full); } catch { /* not there */ } return WIN ? full.toLowerCase() : full; };
const folderId = folder => `f${sha(canon(folder)).slice(0, 8)}`;
const evidenceFile = file => typeof file === 'string' && RELATIVE_PATH.test(file) && !file.split('/').includes('..')
  && (EVIDENCE_ROOTS.some(root => file.startsWith(root)) || SCRIPT.test(file) || CONTROLLER_PAGE.test(file) || file === REPOSITORY_RULES) && !EVIDENCE_EXCLUDED.some(excluded => file === excluded || file.startsWith(excluded));

// Toolkit's memory tidy backups folder for a user's home, as apply writes it.
function backupRootFor(environment = process.env) {
  const home = (WIN ? environment.USERPROFILE : environment.HOME) || environment.HOME || os.homedir();
  return path.join(home, '.ai-agent-toolkit', 'backups', 'memory-tidy');
}

// A file under the home folder as ~/..., so a line names no private path.
function homeRelative(file, environment = process.env) {
  const home = (WIN ? environment.USERPROFILE || environment.HOME : environment.HOME || environment.USERPROFILE) || os.homedir();
  const relative = path.relative(home, file);
  return relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? `~/${relative.replace(/\\/g, '/')}` : file.replace(/\\/g, '/');
}

class LedgerError extends Error {
  constructor(message) { super(message); this.code = 'TIDY_LEDGER'; }
}

// One removal's evidence as verify accepted it, or null for a removal that cites none (an owner's
// preference, a moved repository fact). A repeat's also says under which headings the quote stands
// (`head`) and which lines of the removed note the owner was not shown, as the other note held them (`held`).
function validEvidence(evidence) {
  if (evidence === null) return true;
  if (exactKeys(evidence, ['file', 'quote'])) return evidenceFile(evidence.file) && typeof evidence.quote === 'string' && evidence.quote.trim() !== '' && evidence.quote.length <= 1000;
  if (exactKeys(evidence, ['note', 'quote', 'head', 'held'])) {
    return typeof evidence.note === 'string' && NOTE_FILE.test(evidence.note) && typeof evidence.quote === 'string' && evidence.quote.trim() !== '' && evidence.quote.length <= 1000
      && typeof evidence.head === 'string' && Array.isArray(evidence.held) && evidence.held.every(range => Array.isArray(range) && range.length === 2 && range.every(line => Number.isSafeInteger(line) && line > 0) && range[0] <= range[1]);
  }
  if (exactKeys(evidence, ['missing_path'])) return typeof evidence.missing_path === 'string' && RELATIVE_PATH.test(evidence.missing_path) && !evidence.missing_path.split('/').includes('..');
  if (exactKeys(evidence, ['flag'])) return FLAGS.includes(evidence.flag);
  return false;
}

const ENTRY_KEYS = ['file', 'sha256', 'verdict', 'evidence', 'state'];
const LEDGER_KEYS = ['schema', 'folder', 'preview', 'release', 'made_at', 'notes'];

// A backup folder's record, checked whole (default-deny over the fixed schema), or a LedgerError.
function readLedger(dir) {
  let bytes;
  try { bytes = fs.readFileSync(path.join(dir, LEDGER)); } catch (error) { throw new LedgerError(`its record of removed notes could not be read (${error.code || error.name})`); }
  if (bytes.length > MAX_LEDGER) throw new LedgerError('its record of removed notes is over 1 MB');
  let ledger;
  try { ledger = JSON.parse(bytes.toString('utf8')); } catch { throw new LedgerError('its record of removed notes is not valid JSON'); }
  const valid = exactKeys(ledger, LEDGER_KEYS) && ledger.schema === SCHEMA && typeof ledger.folder === 'string' && path.isAbsolute(ledger.folder)
    && ledger.preview === path.basename(dir) && CODE.test(ledger.preview) && folderId(ledger.folder) === path.basename(path.dirname(dir))
    && exactKeys(ledger.release, ['version', 'commit']) && typeof ledger.made_at === 'string' && Array.isArray(ledger.notes) && ledger.notes.length <= ENTRY_LIMIT
    && ledger.notes.every(entry => exactKeys(entry, ENTRY_KEYS) && NOTE_FILE.test(entry.file) && SHA256.test(entry.sha256) && VERDICTS.includes(entry.verdict) && validEvidence(entry.evidence) && STATES.includes(entry.state))
    && new Set(ledger.notes.map(entry => entry.file)).size === ledger.notes.length;
  if (!valid) throw new LedgerError('its record of removed notes is not one memory tidy wrote');
  return ledger;
}

// Writes a record and reads it back, through a temporary file so a reader never sees half of one.
function writeLedger(dir, ledger) {
  const file = path.join(dir, LEDGER);
  const text = `${JSON.stringify(ledger, null, 2)}\n`;
  const temp = `${file}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  try {
    fs.writeFileSync(temp, text, { flag: 'wx' });
    fs.renameSync(temp, file);
  } finally {
    try { fs.rmSync(temp, { force: true }); } catch { /* the result below decides */ }
  }
  if (fs.readFileSync(file, 'utf8') !== text) throw new LedgerError('its record of removed notes did not read back the same');
  readLedger(dir);
}

// The record apply writes before it changes a folder: each note it will remove, `pending`.
function recordRemovals(dir, { folder, preview, release, madeAt, removes }) {
  writeLedger(dir, {
    schema: SCHEMA,
    folder,
    preview,
    release: { version: release.version, commit: release.commit || null },
    made_at: madeAt,
    notes: removes.map(entry => ({ file: entry.file, sha256: entry.sha256, verdict: entry.verdict, evidence: entry.evidence, state: 'pending' })),
  });
}

// Moves entries in `from` states to `to` (all of them, or only `file`), and reads the record back.
function settle(dir, to, { from = ['pending'], file = null } = {}) {
  const ledger = readLedger(dir);
  let changed = 0;
  for (const entry of ledger.notes) {
    if ((file === null || entry.file === file) && from.includes(entry.state)) { entry.state = to; changed += 1; }
  }
  if (changed) writeLedger(dir, ledger);
  return changed;
}

// The text of the release's current evidence files, read once per recheck and only when a quote is
// not in the file its removal cited (to tell a moved quote from a lost one).
class EvidenceCorpus {
  #root; #files = null; #covers = new Map(); #units = new Map();
  constructor(root) { this.#root = root; }

  // Whether a removal's quote still covers it: { status: 'holds' } when the cited file holds it,
  // 'moved' with the file that holds it now, or 'lost'. Worked out once per cited file and quote.
  cover(file, quote) {
    const key = `${file}\0${quote}`;
    if (!this.#covers.has(key)) {
      let text = null;
      try { text = fs.readFileSync(path.join(this.#root, ...file.split('/')), 'utf8'); } catch { /* gone: not evidence */ }
      let result = { status: 'holds' };
      if (text === null || quoteProblem(text, quote, file) !== null) {
        const moved = this.find(quote, file);
        result = moved ? { status: 'moved', moved_to: moved } : { status: 'lost' };
      }
      this.#covers.set(key, result);
    }
    return this.#covers.get(key);
  }

  // The first current evidence file other than `skip` that holds the quote as verify takes it, or null.
  // Never AGENTS.md: only the Toolkit repository's chats load it, and a record does not say whose note it
  // was. A script that is no hook or guard only when `skip` is one too: a script may hold a dropped
  // rule's words just to clean them up.
  find(quote, skip) {
    const wanted = fold(quote);
    const fromCode = codeFile(skip);
    for (const [file, text, folded] of this.#all()) if (file !== skip && (fromCode || !codeFile(file)) && folded.includes(wanted) && quoteProblem(text, quote, file) === null) return file;
    return null;
  }

  // Whether a current rule, doc, skill or controller page says a removed note's words ({ head, text }) as
  // whole sentences, under the same lines. Never AGENTS.md or a script, as in find.
  says(item, since) {
    const [first] = sentencesOf(item.text);
    for (const [file, whole, folded] of this.#all()) {
      if (SCRIPT.test(file) || !folded.includes(first)) continue;
      if (!this.#units.has(file)) this.#units.set(file, saidUnits(whole));
      if (says(this.#units.get(file), item, since)) return true;
    }
    return false;
  }

  #all() {
    if (this.#files) return this.#files;
    this.#files = [];
    const walk = rel => {
      let entries = [];
      try { entries = fs.readdirSync(path.join(this.#root, ...rel.split('/').filter(Boolean)), { withFileTypes: true }); } catch { return; }
      for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
        const child = `${rel}${entry.name}`;
        if (entry.isDirectory()) walk(`${child}/`);
        else if (entry.isFile() && evidenceFile(child)) {
          const full = path.join(this.#root, ...child.split('/'));
          try { if (fs.statSync(full).size <= MAX_CORPUS_FILE) { const text = fs.readFileSync(full, 'utf8'); this.#files.push([child, text, fold(SCRIPT.test(child) ? text.replace(/^[ \t]*(?:\/\/+|#+|\*+) ?/gm, '') : text)]); } } catch { /* unreadable: not evidence */ }
        }
      }
    };
    for (const root of [...EVIDENCE_ROOTS, 'repo/controller/', 'repo/scripts/']) walk(root);
    try { const text = fs.readFileSync(path.join(this.#root, 'repo', 'CONTROLLER.md'), 'utf8'); this.#files.push(['repo/CONTROLLER.md', text, fold(text)]); } catch { /* none */ }
    return this.#files;
  }
}

// What recheck finds, one result per entry it looked at:
//   { dir, folder, preview, file, verdict, evidence, status, moved_to? }
// status: 'holds' (gone, in its backup, its cover still there), 'moved' (its quote is in another
// current file), 'unchecked' (gone and in its backup; the release could not be compared), 'by-hand'
// (the same note is back in memory: put back by hand, no longer checked), and, needing a look:
// 'lost' (its quote is in no current file), 'note-lost' (words of a repeat, in `lost`, are in no note of the
// folder and no current file as whole sentences), 'taken-back' (new words around its quote, in `now_in`, say it
// is retired or no longer so), 'path-back' (its missing path is in the release again),
// 'no-backup' (its backup copy is gone or does not match), 'pending' (the run that removed it stopped
// part-way), 'unread' (the record cannot be read; file is null). A different note that reuses the
// removed note's file name is not itself a problem: the removed note is still gone, so it is checked
// as any other, with `reused` set so a lost cover says to compare the two by hand.
const NEEDS_LOOK = Object.freeze(['lost', 'note-lost', 'taken-back', 'path-back', 'no-backup', 'pending', 'unread']);
const OFFERS_PUT_BACK = Object.freeze(['lost', 'note-lost', 'taken-back', 'path-back']);

class Tombstones {
  #backupRoot; #compare; #root; #corpus; #manifests = new Map(); #notes = new Map();

  // `backupRoot` is the memory tidy backups folder; `root` the Toolkit release the quotes are checked
  // in; `compare` false when that release cannot be compared (the reason goes in the result).
  constructor({ backupRoot, root, compare = true }) {
    this.#backupRoot = backupRoot;
    this.#root = root;
    this.#compare = compare;
    this.#corpus = new EvidenceCorpus(root);
  }

  // The backup folders that hold a record, for the given folder ids (all ids when null), newest
  // name last. Throws when the backups folder exists but cannot be listed.
  #recordDirs(ids) {
    let names;
    try { names = fs.readdirSync(this.#backupRoot); } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
    const dirs = [];
    for (const id of names.filter(name => FOLDER_ID.test(name) && (ids === null || ids.includes(name))).sort()) {
      let previews = [];
      try { previews = fs.readdirSync(path.join(this.#backupRoot, id)).filter(name => CODE.test(name)).sort(); } catch { continue; }
      for (const preview of previews) {
        const dir = path.join(this.#backupRoot, id, preview);
        if (fs.existsSync(path.join(dir, LEDGER))) dirs.push(dir);
      }
    }
    return dirs;
  }

  // The chosen folders' records, newest first (by when apply made them), and those that cannot be read.
  #load(ids) {
    const unread = [];
    const records = [];
    for (const dir of this.#recordDirs(ids)) {
      try { records.push({ dir, ledger: readLedger(dir) }); } catch (error) { unread.push({ dir, why: error.message }); }
    }
    const made = record => { const at = Date.parse(record.ledger.made_at); return Number.isNaN(at) ? -Infinity : at; };
    records.sort((a, b) => made(b) - made(a) || (a.dir < b.dir ? -1 : 1));
    this.#manifests = new Map();
    this.#notes = new Map();
    return { records, unread };
  }

  // Every entry of the chosen folders, checked: { results, counts, notCompared }. Records go newest
  // first; one that cannot be read, so cannot be dated, comes first.
  recheck({ ids = null } = {}) {
    const { records, unread } = this.#load(ids);
    const results = unread.map(({ dir, why }) => ({ dir, folder: null, preview: path.basename(dir), file: null, verdict: null, evidence: null, status: 'unread', why }));
    for (const { dir, ledger } of records) {
      for (const entry of ledger.notes) {
        if (!['pending', 'applied'].includes(entry.state)) continue;
        results.push({ dir, folder: ledger.folder, preview: ledger.preview, file: entry.file, verdict: entry.verdict, evidence: entry.evidence, ...this.#check(dir, ledger, entry) });
      }
    }
    const counts = {};
    for (const result of results) counts[result.status] = (counts[result.status] || 0) + 1;
    return { results, counts, notCompared: this.#compare === true ? null : this.#compare };
  }

  #check(dir, ledger, entry) {
    if (entry.state === 'pending') return { status: 'pending' };
    const inMemory = path.join(ledger.folder, entry.file);
    let present = null;
    try { present = fs.readFileSync(inMemory); } catch { /* gone, as it should be */ }
    if (present && sha(present) === entry.sha256) return { status: 'by-hand' };
    const result = this.#cover(dir, ledger, entry);
    return present ? { ...result, reused: true } : result;
  }

  // A removed note's backup copy and cover, checked.
  #cover(dir, ledger, entry) {
    if (!this.#inBackup(dir, ledger, entry)) return { status: 'no-backup' };
    const evidence = entry.evidence;
    if (!evidence || evidence.flag) return { status: 'holds' };
    if (evidence.note) {
      const { items, since } = this.#repeated(dir, entry);
      const lost = [...new Set(items.filter(item => !this.#stillSaid(this.#notesIn(ledger.folder), item, since)).map(item => `${item.head ? `${item.head} > ` : ''}${(item.plain || item.text).replace(/\.$/, '')}`))];
      if (!lost.length) return { status: 'holds' };
      return this.#compare === true ? { status: 'note-lost', lost } : { status: 'unchecked' };
    }
    if (this.#compare !== true) return { status: 'unchecked' };
    if (evidence.missing_path) return { status: fs.existsSync(path.join(this.#root, ...evidence.missing_path.split('/'))) ? 'path-back' : 'holds' };
    const result = { ...this.#corpus.cover(evidence.file, evidence.quote) };
    if (result.status === 'lost') return result;
    const file = result.moved_to || evidence.file;
    const { commit } = ledger.release;
    const before = () => {
      if (!/^[0-9a-f]{40}$/.test(commit)) return null;
      const { status, stdout } = spawnSync('git', ['-C', this.#root, 'show', `${commit}:${evidence.file}`], { encoding: 'utf8', windowsHide: true });
      return status === 0 ? { text: stdout, file: evidence.file } : null;
    };
    return takenBackSince(fs.readFileSync(path.join(this.#root, ...file.split('/')), 'utf8'), evidence.quote, file, before) ? { status: 'taken-back', now_in: file } : result;
  }

  // What must still be said for a removed repeat: the lines the owner was not shown when it went, and the
  // quote, each under its headings; `since` is what both notes said then, from the backup.
  #repeated(dir, entry) {
    const copy = file => { try { return fs.readFileSync(path.join(dir, 'files', file), 'utf8'); } catch { return ''; } };
    const { note, quote, head, held } = entry.evidence;
    const text = copy(entry.file);
    return { items: [...heldItems(text, held), { head, text: fold(quote).replace(/^(?:[-*+]|\d{1,9}[.)]) /, '') }], since: fold(`${text} ${copy(note)}`) };
  }

  // The notes in a memory folder now, as { file: units }; MEMORY.md is no note.
  #notesIn(folder) {
    const key = canon(folder);
    if (!this.#notes.has(key)) {
      const notes = new Map();
      let names = [];
      try { names = fs.readdirSync(folder); } catch { /* gone: it says nothing */ }
      for (const name of names.filter(item => item.endsWith('.md') && item !== 'MEMORY.md')) try { notes.set(name, saidUnits(fs.readFileSync(path.join(folder, name), 'utf8'))); } catch { /* unreadable: it says nothing */ }
      this.#notes.set(key, notes);
    }
    return this.#notes.get(key);
  }

  #stillSaid(notes, item, since) {
    return [...notes.values()].some(units => says(units, item, since)) || (this.#compare === true && this.#corpus.says(item, since));
  }

  // The notes removed earlier that lean on a note a run would change. `after` maps each such file to its
  // new text, null for a removal. Returns { leaning: [{ file, on: [files], stays }], unread: [{ dir, why }] },
  // `stays` when all it said is still in a note or a Toolkit file after the run.
  leaning(folder, after) {
    const { records, unread } = this.#load([folderId(folder)]);
    const now = this.#notesIn(folder);
    const next = new Map([...now].filter(([file]) => !after.has(file)));
    for (const [file, text] of after) if (text !== null) next.set(file, saidUnits(text));
    const leaning = [];
    for (const { dir, ledger } of records) {
      for (const entry of ledger.notes.filter(item => item.evidence && item.evidence.note && ['applied', 'pending'].includes(item.state))) {
        if (this.#check(dir, ledger, { ...entry, state: 'applied' }).status === 'by-hand') continue;
        const { items, since } = this.#repeated(dir, entry);
        const stays = this.#inBackup(dir, ledger, entry) && items.every(item => this.#stillSaid(next, item, since));
        const on = [...after.keys()].filter(file => file === entry.evidence.note || (!stays && items.some(item => says(now.get(file) || [], item, since) && !this.#stillSaid(next, item, since))));
        if (on.length) leaning.push({ file: entry.file, on, stays });
      }
    }
    return { leaning, unread };
  }

  // Whether the backup holds the note's copy, matching both the manifest and the removed note. The
  // manifest is read and checked once per backup: its files map, or null when it is not one for
  // this record's folder.
  #inBackup(dir, ledger, entry) {
    if (!this.#manifests.has(dir)) {
      let files = null;
      try {
        const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
        if (isObject(manifest) && manifest.schema === MANIFEST_SCHEMA && canon(manifest.folder) === canon(ledger.folder) && isObject(manifest.files)) files = manifest.files;
      } catch { /* no readable manifest: no copy */ }
      this.#manifests.set(dir, files);
    }
    const files = this.#manifests.get(dir);
    if (!files) return false;
    try {
      const digest = files[entry.file];
      return digest === entry.sha256 && sha(fs.readFileSync(path.join(dir, 'files', entry.file))) === digest;
    } catch { return false; }
  }
}

// The recheck's lines for a chat (check, apply and recheck print them). `script` is the tidy script
// for the put-back command; `all` when the recheck read every memory folder on this computer, not only
// this repository's. Returns '' when there is nothing recorded and `quiet` is set.
function recheckText(result, { script, environment = process.env, quiet = false, version = null, all = false }) {
  const { results, counts, notCompared } = result;
  if (!results.length) {
    if (quiet) return '';
    const where = all ? 'no notes from any memory folder' : 'none of this repository\'s notes';
    return `**Removed notes:** memory tidy has removed ${where} on this computer, so there is nothing to check again.`;
  }
  const out = [`**Removed notes, checked again** (${plural(results.filter(item => item.file).length, 'removed note')}${version ? ` against Toolkit ${version}` : ''})`];
  const where = item => `\`${homeRelative(item.folder, environment)}\`, removed by preview ${item.preview}`;
  // The put-back offer or, when a different note now has that name (restore-note refuses to write
  // over it), the backup copy to compare with it by hand.
  const putBack = item => (item.reused
    ? `A different note of that name is in the folder now, so restore-note will not put it back over it: compare that note with the backup copy \`${homeRelative(path.join(item.dir, 'files', item.file), environment)}\` by hand with the owner.`
    : `**Offer the owner:** put it back from its backup on their yes: \`node "${script}" restore-note --backup "${item.dir}" --note ${item.file}\``);
  for (const item of results) {
    if (item.status === 'lost') out.push(`- **Needs a look: ${item.file}** (${where(item)}): the Toolkit text its removal quoted is no longer in this release: "${fold(item.evidence.quote)}" (\`${item.evidence.file}\`). ${putBack(item)}`);
    else if (item.status === 'note-lost') out.push(`- **Needs a look: ${item.file}** (${where(item)}): it went because ${item.evidence.note} said the same, and now no note there and no Toolkit file says "${fold(item.lost[0])}"${item.lost.length > 1 ? ` and ${plural(item.lost.length - 1, 'more line')} of it` : ''}. ${putBack(item)}`);
    else if (item.status === 'taken-back') out.push(`- **Needs a look: ${item.file}** (${where(item)}): this release still holds the text its removal quoted, but new words around it in \`${item.now_in}\` say it is retired or no longer so: "${fold(item.evidence.quote)}". ${putBack(item)}`);
    else if (item.status === 'path-back') out.push(`- **Needs a look: ${item.file}** (${where(item)}): this release has \`${item.evidence.missing_path}\` again, which its removal said was gone. ${putBack(item)}`);
    else if (item.status === 'no-backup') out.push(`- **Needs a look: ${item.file}** (${where(item)}): its backup copy in \`${homeRelative(item.dir, environment)}\` is gone or does not match its checksum, so it cannot be put back from there.`);
    else if (item.status === 'pending') out.push(`- **Needs a look: ${item.file}** (${where(item)}): the run that removed it stopped part-way, so its record is still pending. Look at the folder and its backup \`${homeRelative(item.dir, environment)}\`; restore the folder from that backup on the owner's OK if notes are missing.`);
    else if (item.status === 'unread') out.push(`- **Needs a look:** the backup \`${homeRelative(item.dir, environment)}\`: ${item.why}, so its removed notes were not checked.`);
    else if (item.status === 'moved') out.push(`- **Moved, still covered: ${item.file}** (${where(item)}): the text its removal quoted is now in \`${item.moved_to}\`.`);
  }
  if (counts['by-hand']) out.push(`- **Put back by hand:** ${results.filter(item => item.status === 'by-hand').map(item => item.file).join(', ')} (back in memory as they were, so no longer checked).`);
  if (counts.holds) out.push(`- **Hold:** ${plural(counts.holds, 'removed note')}: gone from memory, in ${counts.holds === 1 ? 'its' : 'their'} backup, and what ${counts.holds === 1 ? 'its' : 'their'} removal cited still holds in this release.`);
  if (counts.unchecked) out.push(`- **Not checked against this release:** ${plural(counts.unchecked, 'removed note')} (gone from memory and in ${counts.unchecked === 1 ? 'its' : 'their'} backup): ${notCompared}.`);
  return out.join('\n');
}

// The one line the bridge adds to its update notice, or '' when every removed note on this computer
// still holds (or there are none). It names the newest three that need a look and ends "what to do",
// not a put-back offer: a removed note whose name a different note now has gets a compare-by-hand step
// instead. Never throws: a recheck that cannot run is one line with its reason.
function afterUpdateLine({ root, environment = process.env } = {}) {
  try {
    const { results } = new Tombstones({ backupRoot: backupRootFor(environment), root }).recheck();
    const look = results.filter(item => NEEDS_LOOK.includes(item.status));
    if (!look.length) return '';
    const words = { lost: 'the Toolkit text that covered it is gone', 'note-lost': 'no note or Toolkit file says its words any more', 'taken-back': 'new words around the Toolkit text that covered it take it back', 'path-back': 'the Toolkit path it relied on is back', 'no-backup': 'its backup copy is gone', pending: 'the run that removed it stopped part-way', unread: 'its backup record cannot be read' };
    const named = look.slice(0, 3).map(item => `${item.file || 'a backup'} in ${homeRelative(item.folder || item.dir, environment)}: ${words[item.status]}`);
    const more = look.length > 3 ? `; and ${look.length - 3} more` : '';
    return `Memory tidy: ${plural(look.length, 'note')} it removed ${look.length === 1 ? 'needs' : 'need'} a look after this update (${named.join('; ')}${more}); say toolkit memory tidy in that repository to see them and what to do.`;
  } catch (error) {
    return `Memory tidy: the notes it removed were not checked again after this update (${error.code || error.name}); say toolkit memory tidy in a repository to check them.`;
  }
}

module.exports = Object.freeze({
  SCHEMA, MANIFEST_SCHEMA, LEDGER, ENTRY_LIMIT, EVIDENCE_ROOTS, EVIDENCE_EXCLUDED, HOOK_SCRIPT, REPOSITORY_RULES, NEEDS_LOOK, OFFERS_PUT_BACK,
  Tombstones, LedgerError, afterUpdateLine, backupRootFor, canon, cutFromScript, evidenceFile, folderId, homeRelative, quoteProblem, readLedger, recheckText, recordRemovals, settle,
});
