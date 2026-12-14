'use strict';

// Memory tidy's record of the notes it removed, and the check that each still deserved to go.
//
// apply writes `removed.json` into each backup folder it makes, before it changes any note: every
// note it will remove, with the note's checksum, its verdict and the evidence verify accepted (a
// quote of Toolkit text, a Toolkit path that was gone, or a confirmed flag). Each entry starts
// `pending`; after the change it is `applied`, or `put-back` when the run put the folder back. A
// later restore marks entries `put-back` (the whole folder) or `restored` (one note).
//
// recheck reads those records and, for each applied entry, checks that the note is still gone from
// memory, that its backup copy is there and matches its checksum, and that the Toolkit text its
// removal quoted is still in the release (or, for a missing path, that the path is still gone). A
// quote found in another current Toolkit file counts as moved, not lost. A lost quote, a path that is
// back or a backup copy that is gone names the note and its folder, and a lost quote or a returned
// path offers to put the note back from the backup on the owner's yes. A pending entry (a run that
// stopped part-way) is reported for a look, never dropped. recheck only reads: it writes no memory
// folder, backup or record, so any session may run it. It reads no governance or programme state, so
// it works the same in every repository.
//
// The failure it prevents: a note removed as covered by Toolkit text loses that cover when a later
// release drops or rewords the text, and nobody notices that a rule the owner relied on is gone.
//
// recheck checks every record, newest first, so no removal is passed over and no limit needs naming;
// each backup's manifest is read, and each cited quote looked up, once per recheck. The bridge calls
// `afterUpdateLine` once after a session start moved the managed checkout: local reads only, and one
// line only when something needs a look, or when the recheck could not run, with its reason.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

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
const VERDICTS = Object.freeze(['default', 'outdated', 'repo-fact', 'owner-preference']);
const STATES = Object.freeze(['pending', 'applied', 'put-back', 'restored']);
const FLAGS = Object.freeze(['controller-superseded', 'lane-count']);
const MAX_LEDGER = 1024 * 1024;
const MAX_CORPUS_FILE = 1024 * 1024;

// Where a removal's quote may come from: the release's current rules, docs, skills and hooks. History,
// audits and third-party text never stand in for a current rule.
const EVIDENCE_ROOTS = Object.freeze(['repo/contracts/', 'repo/docs/', 'skills/']);
const EVIDENCE_EXCLUDED = Object.freeze(['repo/contracts/third-party/', 'repo/docs/CHANGELOG.md', 'repo/docs/changelog.d/', 'repo/docs/audits/']);
const HOOK_SCRIPT = /^repo\/scripts\/[A-Za-z0-9._-]*(?:hook|guard)[A-Za-z0-9._-]*\.(?:cjs|js|ps1)$/;

const sha = data => crypto.createHash('sha256').update(data).digest('hex');
const fold = text => String(text).replace(/\s+/g, ' ').trim();
const wordCount = text => (fold(text).match(/\S+/g) || []).length;

// Whether a file's text holds a removal's quote as verify takes it, and recheck checks it: word for
// word, and a quote under 8 words only as a whole line of rule text of 4 words or more (a list
// marker aside), never a heading. Returns null when it holds, else 'absent' or 'short'.
function quoteProblem(text, quote) {
  const wanted = fold(quote);
  if (!fold(text).includes(wanted)) return 'absent';
  if (wordCount(wanted) >= 8) return null;
  if (wordCount(wanted) >= 4 && String(text).split(/\r?\n/).some(line => !/^\s*#/.test(line) && fold(line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '')) === wanted)) return null;
  return 'short';
}
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
const exactKeys = (value, keys) => isObject(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const canon = file => { let full = path.resolve(file); try { full = fs.realpathSync.native(full); } catch { /* not there */ } return WIN ? full.toLowerCase() : full; };
const folderId = folder => `f${sha(canon(folder)).slice(0, 8)}`;
const evidenceFile = file => typeof file === 'string' && RELATIVE_PATH.test(file) && !file.split('/').includes('..')
  && (EVIDENCE_ROOTS.some(root => file.startsWith(root)) || HOOK_SCRIPT.test(file)) && !EVIDENCE_EXCLUDED.some(excluded => file === excluded || file.startsWith(excluded));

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
// preference, a moved repository fact).
function validEvidence(evidence) {
  if (evidence === null) return true;
  if (exactKeys(evidence, ['file', 'quote'])) return evidenceFile(evidence.file) && typeof evidence.quote === 'string' && evidence.quote.trim() !== '' && evidence.quote.length <= 1000;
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
  #root; #files = null; #covers = new Map();
  constructor(root) { this.#root = root; }

  // Whether a removal's quote still covers it: { status: 'holds' } when the cited file holds it,
  // 'moved' with the file that holds it now, or 'lost'. Worked out once per cited file and quote.
  cover(file, quote) {
    const key = `${file}\0${quote}`;
    if (!this.#covers.has(key)) {
      let text = null;
      try { text = fs.readFileSync(path.join(this.#root, ...file.split('/')), 'utf8'); } catch { /* gone: not evidence */ }
      let result = { status: 'holds' };
      if (text === null || quoteProblem(text, quote) !== null) {
        const moved = this.find(quote, file);
        result = moved ? { status: 'moved', moved_to: moved } : { status: 'lost' };
      }
      this.#covers.set(key, result);
    }
    return this.#covers.get(key);
  }

  // The first current evidence file other than `skip` that holds the quote as verify takes it, or null.
  find(quote, skip) {
    const wanted = fold(quote);
    for (const [file, text, folded] of this.#all()) if (file !== skip && folded.includes(wanted) && quoteProblem(text, quote) === null) return file;
    return null;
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
          try { if (fs.statSync(full).size <= MAX_CORPUS_FILE) { const text = fs.readFileSync(full, 'utf8'); this.#files.push([child, text, fold(text)]); } } catch { /* unreadable: not evidence */ }
        }
      }
    };
    for (const root of EVIDENCE_ROOTS) walk(root);
    let scripts = [];
    try { scripts = fs.readdirSync(path.join(this.#root, 'repo', 'scripts')).sort(); } catch { /* none */ }
    for (const name of scripts) {
      const file = `repo/scripts/${name}`;
      if (!HOOK_SCRIPT.test(file)) continue;
      try { const text = fs.readFileSync(path.join(this.#root, 'repo', 'scripts', name), 'utf8'); this.#files.push([file, text, fold(text)]); } catch { /* unreadable */ }
    }
    return this.#files;
  }
}

// What recheck finds, one result per entry it looked at:
//   { dir, folder, preview, file, verdict, evidence, status, moved_to? }
// status: 'holds' (gone, in its backup, its cover still there), 'moved' (its quote is in another
// current file), 'unchecked' (gone and in its backup; the release could not be compared), 'by-hand'
// (the same note is back in memory: put back by hand, no longer checked), and, needing a look:
// 'lost' (its quote is in no current file), 'path-back' (its missing path is in the release again),
// 'no-backup' (its backup copy is gone or does not match), 'pending' (the run that removed it stopped
// part-way), 'unread' (the record cannot be read; file is null). A different note that reuses the
// removed note's file name is not itself a problem: the removed note is still gone, so it is checked
// as any other, with `reused` set so a lost cover says to compare the two by hand.
const NEEDS_LOOK = Object.freeze(['lost', 'path-back', 'no-backup', 'pending', 'unread']);
const OFFERS_PUT_BACK = Object.freeze(['lost', 'path-back']);

class Tombstones {
  #backupRoot; #root; #compare; #corpus;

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

  // Every entry of the chosen folders, checked: { results, counts, notCompared }. Records go newest
  // first (by when apply made them); one that cannot be read, so cannot be dated, comes first.
  recheck({ ids = null } = {}) {
    const results = [];
    const records = [];
    for (const dir of this.#recordDirs(ids)) {
      try { records.push({ dir, ledger: readLedger(dir) }); } catch (error) {
        results.push({ dir, folder: null, preview: path.basename(dir), file: null, verdict: null, evidence: null, status: 'unread', why: error.message });
      }
    }
    const made = record => { const at = Date.parse(record.ledger.made_at); return Number.isNaN(at) ? -Infinity : at; };
    records.sort((a, b) => made(b) - made(a) || (a.dir < b.dir ? -1 : 1));
    const manifests = new Map();
    for (const { dir, ledger } of records) {
      for (const entry of ledger.notes) {
        if (!['pending', 'applied'].includes(entry.state)) continue;
        results.push({ dir, folder: ledger.folder, preview: ledger.preview, file: entry.file, verdict: entry.verdict, evidence: entry.evidence, ...this.#check(dir, ledger, entry, manifests) });
      }
    }
    const counts = {};
    for (const result of results) counts[result.status] = (counts[result.status] || 0) + 1;
    return { results, counts, notCompared: this.#compare === true ? null : this.#compare };
  }

  #check(dir, ledger, entry, manifests) {
    if (entry.state === 'pending') return { status: 'pending' };
    const inMemory = path.join(ledger.folder, entry.file);
    let present = null;
    try { present = fs.readFileSync(inMemory); } catch { /* gone, as it should be */ }
    if (present && sha(present) === entry.sha256) return { status: 'by-hand' };
    const result = this.#cover(dir, ledger, entry, manifests);
    return present ? { ...result, reused: true } : result;
  }

  // A removed note's backup copy and cover, checked.
  #cover(dir, ledger, entry, manifests) {
    if (!Tombstones.#inBackup(dir, ledger, entry, manifests)) return { status: 'no-backup' };
    const evidence = entry.evidence;
    if (!evidence || evidence.flag) return { status: 'holds' };
    if (this.#compare !== true) return { status: 'unchecked' };
    if (evidence.missing_path) return { status: fs.existsSync(path.join(this.#root, ...evidence.missing_path.split('/'))) ? 'path-back' : 'holds' };
    return { ...this.#corpus.cover(evidence.file, evidence.quote) };
  }

  // Whether the backup holds the note's copy, matching both the manifest and the removed note. The
  // manifest is read and checked once per backup: its files map, or null when it is not one for
  // this record's folder.
  static #inBackup(dir, ledger, entry, manifests) {
    if (!manifests.has(dir)) {
      let files = null;
      try {
        const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
        if (isObject(manifest) && manifest.schema === MANIFEST_SCHEMA && canon(manifest.folder) === canon(ledger.folder) && isObject(manifest.files)) files = manifest.files;
      } catch { /* no readable manifest: no copy */ }
      manifests.set(dir, files);
    }
    const files = manifests.get(dir);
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
    const words = { lost: 'the Toolkit text that covered it is gone', 'path-back': 'the Toolkit path it relied on is back', 'no-backup': 'its backup copy is gone', pending: 'the run that removed it stopped part-way', unread: 'its backup record cannot be read' };
    const named = look.slice(0, 3).map(item => `${item.file || 'a backup'} in ${homeRelative(item.folder || item.dir, environment)}: ${words[item.status]}`);
    const more = look.length > 3 ? `; and ${look.length - 3} more` : '';
    return `Memory tidy: ${plural(look.length, 'note')} it removed ${look.length === 1 ? 'needs' : 'need'} a look after this update (${named.join('; ')}${more}); say toolkit memory tidy in that repository to see them and what to do.`;
  } catch (error) {
    return `Memory tidy: the notes it removed were not checked again after this update (${error.code || error.name}); say toolkit memory tidy in a repository to check them.`;
  }
}

module.exports = Object.freeze({
  SCHEMA, MANIFEST_SCHEMA, LEDGER, ENTRY_LIMIT, EVIDENCE_ROOTS, EVIDENCE_EXCLUDED, HOOK_SCRIPT, NEEDS_LOOK, OFFERS_PUT_BACK,
  Tombstones, LedgerError, afterUpdateLine, backupRootFor, canon, evidenceFile, folderId, homeRelative, quoteProblem, readLedger, recheckText, recordRemovals, settle,
});
