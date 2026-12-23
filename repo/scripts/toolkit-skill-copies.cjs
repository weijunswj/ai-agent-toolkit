'use strict';

// Copies skill folders from a Toolkit source folder into apps' skills folders. Toolkit records each
// folder it created in a ledger under ~/.ai-agent-toolkit and only ever updates or removes those. A
// folder of the same name that Toolkit did not create (a hand copy) is reported and never changed.
// Only skill files are copied; nothing runs.

const fs = require('node:fs');
const path = require('node:path');
const { RECORD, ToolkitRecordFile, recordTrouble, unread } = require('./toolkit-record-file.cjs');

const normalized = (buffer) => buffer.toString('utf8').replace(/\r\n/g, '\n');
const SKILL_FOLDER = /^[A-Za-z0-9]+(?:[-_][A-Za-z0-9]+)*$/;

// A ledger entry Toolkit may act on: a plain skill-folder name inside an absolute `skills` folder.
function safeEntry(target, name) {
  return typeof target === 'string' && path.isAbsolute(target) && path.basename(target) === 'skills' && typeof name === 'string' && SKILL_FOLDER.test(name);
}

function listFiles(root, relative = '') {
  const files = [];
  for (const entry of fs.readdirSync(path.join(root, relative), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = path.join(relative, entry.name);
    const info = fs.lstatSync(path.join(root, rel));
    if (info.isSymbolicLink()) throw new Error(`The skills copy found a symbolic link and stopped: ${rel}`);
    if (info.isDirectory()) files.push(...listFiles(root, rel));
    else if (info.isFile()) files.push(rel);
  }
  return files;
}

// The record of Toolkit's copies is there but does not read. Without it no folder is known to be Toolkit's own, so
// whatever needed it stops: nothing is copied, removed or recorded.
class CopiesRecordUnread extends Error {
  constructor(record) {
    super(`Toolkit's record of these copies ${recordTrouble(record)}`);
    this.record = record.state;
  }
}

class ManagedSkillCopies {
  #sourceRoot; #record; #ledgerSchema; #targets; #claimTargets; #include;

  // targets: () => the folders to copy into. include: (name) => whether a source folder is copied.
  // claimTargets: () => the folders in which rebuildRecord may take an exact copy as Toolkit's own.
  constructor({ sourceRoot, ledgerPath, ledgerSchema, targets, claimTargets = targets, include = () => true }) {
    this.#sourceRoot = sourceRoot;
    this.#record = new ToolkitRecordFile(ledgerPath, { understand: (parsed) => this.#understood(parsed),
      backupDir: path.join(path.dirname(ledgerPath), 'backups', 'damaged-records') });
    this.#ledgerSchema = ledgerSchema;
    this.#targets = targets;
    this.#claimTargets = claimTargets;
    this.#include = include;
  }

  targets() { return this.#targets(); }

  skillNames() {
    return fs.readdirSync(this.#sourceRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && this.#include(entry.name)).map((entry) => entry.name).sort();
  }

  // The recorded folders by target, or null when this is not a record of these copies.
  #understood(parsed) {
    if (parsed?.schema !== this.#ledgerSchema || !parsed.targets || typeof parsed.targets !== 'object' || Array.isArray(parsed.targets)) return null;
    // Entries that are not a plain skill folder inside a skills folder are dropped, never acted on.
    return Object.fromEntries(Object.entries(parsed.targets)
      .map(([target, names]) => [target, Array.isArray(names) ? names.filter((name) => safeEntry(target, name)) : []])
      .filter(([target, names]) => safeEntry(target, 'x') && names.length));
  }

  // Every read of the record goes through here, so none takes a record that does not read for "no copies".
  #readLedger() {
    const record = this.#record.read();
    if (unread(record)) throw new CopiesRecordUnread(record);
    return record.value || {};
  }

  #saveLedger(targets) {
    const live = Object.fromEntries(Object.entries(targets).filter(([, names]) => names.length));
    this.#record.save(Object.keys(live).length ? { schema: this.#ledgerSchema, targets: live } : null);
  }

  // The folders a damaged record still names: whole names, each under the skills folder it was recorded for. A
  // record in another format names none: what its names mean is not known.
  #namedIn(text) {
    const targets = {};
    if (!text.includes(`"${this.#ledgerSchema}"`)) return targets;
    let target = '';
    for (const [, raw, key] of text.matchAll(/"((?:[^"\\]|\\.)*)"(\s*:)?/g)) {
      let value = '';
      try { value = JSON.parse(`"${raw}"`); } catch { /* not a whole name */ }
      if (key) target = safeEntry(value, 'x') ? value : '';
      else if (target && safeEntry(target, value)) targets[target] = [...(targets[target] || []), value];
    }
    return targets;
  }

  // Whether a folder holds exactly what Toolkit would copy there. A link in it is the user's own.
  #exactCopy(skill, targetDir) {
    try { return this.#current(path.join(this.#sourceRoot, skill), targetDir); }
    catch (error) { if (error.code) throw error; return false; }
  }

  // Setup's repair of a damaged record: false when there was none to repair, else { matched }, how many folders count
  // as Toolkit's only because they match this version. The new record holds the folders the damaged
  // one still names and the folders that are exact copies of this Toolkit version. Any other folder of the same
  // name counts as the user's own copy, so a copy Toolkit can no longer prove is its own is never written over.
  // The damaged record is kept in the backups folder. A record another program holds is no damage: this throws.
  rebuildRecord() {
    const record = this.#record.read();
    if (record.state === RECORD.UNREADABLE) throw new CopiesRecordUnread(record);
    if (record.state !== RECORD.DAMAGED) return false;
    const ledger = this.#namedIn(record.text);
    let matched = 0;
    for (const target of this.#claimTargets()) {
      const named = new Set(ledger[target] || []);
      const exact = this.skillNames().filter((skill) => !named.has(skill) && this.#exactCopy(skill, path.join(target, skill)));
      ledger[target] = [...named, ...exact].sort();
      matched += exact.length;
    }
    this.#record.backUp();
    this.#saveLedger(ledger);
    return { matched };
  }

  // Whether a Toolkit-owned folder matches the source (CRLF and LF count as the same text).
  #current(sourceDir, targetDir) {
    if (!fs.existsSync(targetDir)) return false;
    const sourceFiles = listFiles(sourceDir);
    const targetFiles = listFiles(targetDir);
    if (JSON.stringify(sourceFiles) !== JSON.stringify(targetFiles)) return false;
    return sourceFiles.every((rel) => normalized(fs.readFileSync(path.join(sourceDir, rel))) === normalized(fs.readFileSync(path.join(targetDir, rel))));
  }

  // The folders Toolkit recorded as its own copies, as [{ target, skill }], read-only.
  recorded() {
    return Object.entries(this.#readLedger()).flatMap(([target, names]) => names.map((skill) => ({ target, skill })))
      .sort((a, b) => `${a.target}/${a.skill}`.localeCompare(`${b.target}/${b.skill}`));
  }

  // Whether Toolkit has copies recorded.
  hasCopies() { return Object.values(this.#readLedger()).some((names) => names.length); }

  // The skills whose folder in this target Toolkit has not recorded as its own.
  unrecorded(target) {
    const owned = new Set(this.#readLedger()[target] || []);
    return this.skillNames().filter((skill) => !owned.has(skill) && fs.existsSync(path.join(target, skill)));
  }

  // { target, skill, state: 'current' | 'stale' | 'missing' | 'hand-copy' } for every skill and target.
  inspect() { return this.#inspect(this.#readLedger()); }

  #inspect(ledger) {
    const rows = [];
    for (const target of this.targets()) {
      const owned = new Set(ledger[target] || []);
      for (const skill of this.skillNames()) {
        const targetDir = path.join(target, skill);
        let state = 'missing';
        if (fs.existsSync(targetDir)) state = !owned.has(skill) ? 'hand-copy' : (this.#current(path.join(this.#sourceRoot, skill), targetDir) ? 'current' : 'stale');
        rows.push({ target, skill, state });
      }
    }
    return rows;
  }

  // How many folders a copy run would change in this owner's folders: Toolkit's copies that are out of
  // date, skills Toolkit added since, and Toolkit's copies of skills the source no longer has (a copy run
  // removes those). Hand copies never count.
  outOfDate() {
    const targets = new Set(this.targets());
    const names = new Set(this.skillNames());
    const retired = this.recorded().filter((row) => targets.has(row.target) && !names.has(row.skill)).length;
    return retired + this.inspect().filter((row) => row.state === 'stale' || row.state === 'missing').length;
  }

  // Copies missing and stale Toolkit-owned folders and removes Toolkit's copies of skills that are no
  // longer in the source; hand copies stay as they are. The record is read once, before anything changes.
  install() {
    const ledger = this.#readLedger();
    const result = { copied: [], current: [], handCopies: [], pruned: [] };
    const names = new Set(this.skillNames());
    for (const target of this.targets()) {
      const stale = (ledger[target] || []).filter((name) => !names.has(name));
      for (const name of stale) { fs.rmSync(path.join(target, name), { recursive: true, force: true }); result.pruned.push({ target, skill: name }); }
      if (stale.length) { ledger[target] = ledger[target].filter((name) => names.has(name)); this.#saveLedger(ledger); }
    }
    for (const row of this.#inspect(ledger)) {
      if (row.state === 'hand-copy') { result.handCopies.push(row); continue; }
      if (row.state === 'current') { result.current.push(row); continue; }
      const targetDir = path.join(row.target, row.skill);
      // Record first, so an interrupted copy is still Toolkit's to finish or remove.
      ledger[row.target] = [...new Set([...(ledger[row.target] || []), row.skill])].sort();
      this.#saveLedger(ledger);
      fs.rmSync(targetDir, { recursive: true, force: true });
      const sourceDir = path.join(this.#sourceRoot, row.skill);
      for (const rel of listFiles(sourceDir)) {
        fs.mkdirSync(path.dirname(path.join(targetDir, rel)), { recursive: true });
        fs.copyFileSync(path.join(sourceDir, rel), path.join(targetDir, rel));
      }
      result.copied.push(row);
    }
    return result;
  }

  // Removes only the folders Toolkit recorded (in one target, when given).
  remove(onlyTarget = null) {
    const ledger = this.#readLedger();
    const removed = [];
    for (const [target, names] of Object.entries(ledger)) {
      if (onlyTarget && target !== onlyTarget) continue;
      for (const skill of names) {
        fs.rmSync(path.join(target, skill), { recursive: true, force: true });
        removed.push({ target, skill });
      }
      delete ledger[target];
    }
    this.#saveLedger(ledger);
    return removed;
  }
}

// One line for setup's summary; names only, no private paths.
function copySummary(result) {
  const parts = [];
  if (result.copied.length) parts.push(`${result.copied.length} folder copies updated`);
  if (result.current.length) parts.push(`${result.current.length} already current`);
  if (result.pruned?.length) parts.push(`removed ${result.pruned.length} retired skill cop${result.pruned.length === 1 ? 'y' : 'ies'}`);
  if (result.handCopies.length) {
    const names = [...new Set(result.handCopies.map((row) => row.skill))].join(', ');
    parts.push(`kept your own copies of ${names} (Toolkit never changes them; delete them yourself to let Toolkit manage them)`);
  }
  return parts;
}

module.exports = Object.freeze({ CopiesRecordUnread, ManagedSkillCopies, copySummary });
