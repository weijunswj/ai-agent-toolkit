'use strict';

// The copy proof's receipts: when the copy proof (toolkit-copies-proof.cjs) proves a Toolkit refresh
// pull request, it notes the commits it proved here, so the next reader on this computer agrees without
// rendering again. The failure this prevents: `--land-refresh` (no time limit) says a refresh is proved
// and names its merge, and the merge hold, which proves it again inside the hook's few seconds, runs out
// of time and refuses the same head as "not a proved Toolkit refresh". With a receipt, whichever reader
// proves first stores it and the other reads it.
//
// A receipt is keyed only on commits, which never change: the repository, its default branch, the pull
// request's merge base with it and its head, and the Toolkit checkout's HEAD that rendered the copies
// (the renderer). The head names the Toolkit commit, so that is fixed too. A new head, a new merge base,
// another renderer or another branch finds no receipt and proves again. Receipts are kept for 24 hours.
//
// They live in Toolkit's user-state folder, which only Toolkit itself writes (the hooks refuse an
// agent's edit or shell command that reaches it). The reader is default-deny: a file it cannot read
// exactly, or any receipt with an unknown key, a malformed value or a time outside the last 24 hours,
// counts as no receipt, and the proof runs in full.
//
// Accepted gaps: a receipt written by one Toolkit copy on this computer (the managed checkout running
// `--land-refresh`) is read by another (the plugin copy the hook runs from), though their versions
// may differ. Both compare the same bytes against the same renderer's output; only the code that
// compares may differ. And a script that loads this module from any Toolkit checkout writes a receipt
// without naming the user-state folder, so neither hook sees it: the same gap as any script that calls
// git or GitHub itself, which the merge hold already lists as not covered.

const fs = require('node:fs');
const path = require('node:path');

const BASENAME = 'refresh-proof-receipts.v1.json';
const SCHEMA = 'toolkit.refresh-proof-receipts.v1';
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MOST_RECEIPTS = 32;
const MOST_FILES = 64;
const MOST_BYTES = 256 * 1024;
const SHA = /^[0-9a-f]{40}$/;
const SLUG = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const BRANCH = /^[A-Za-z0-9_][A-Za-z0-9._/-]{0,199}$/;
// A repository path as `git diff --raw` lists one a refresh writes: plain parts, no `.` or `..`.
const FILE = /^(?!.*(?:^|\/)\.{1,2}(?:\/|$))[A-Za-z0-9_.][A-Za-z0-9_./-]{0,199}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const KEYS = Object.freeze(['repository', 'branch', 'merge_base', 'head', 'renderer', 'toolkit_commit', 'files', 'proved_at']);
const FACTS = Object.freeze(['repository', 'branch', 'merge_base', 'head', 'renderer']);

// Whether `facts` is a complete, well-formed key: { repository, branch, merge_base, head, renderer }.
function validFacts(facts) {
  return Boolean(facts) && typeof facts === 'object' && SLUG.test(String(facts.repository)) && BRANCH.test(String(facts.branch))
    && ['merge_base', 'head', 'renderer'].every(key => SHA.test(String(facts[key])));
}

function sameFacts(receipt, facts) {
  return FACTS.every(key => key === 'repository' ? receipt.repository.toLowerCase() === String(facts.repository).toLowerCase() : receipt[key] === facts[key]);
}

class ProofReceipts {
  #file;
  #now;

  // `registryOptions` say where this computer's user-state folder is; `now()` gives the time in ms.
  constructor({ registryOptions = {}, now = () => Date.now() } = {}) {
    this.#file = path.join(require('./toolkit-user-state.cjs').userStateDirectory(registryOptions), BASENAME);
    this.#now = now;
  }

  get file() { return this.#file; }

  // The receipts that read exactly and are under 24 hours old, newest first; [] for anything else.
  #read() {
    let text;
    try {
      const stat = fs.lstatSync(this.#file);
      if (!stat.isFile() || stat.size > MOST_BYTES) return [];
      text = fs.readFileSync(this.#file, 'utf8');
    } catch { return []; }
    let data;
    try { data = JSON.parse(text); } catch { return []; }
    if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).length !== 2 || data.schema !== SCHEMA
      || !Array.isArray(data.receipts) || data.receipts.length > MOST_RECEIPTS) return [];
    const now = this.#now();
    return data.receipts.filter(receipt => this.#valid(receipt, now));
  }

  #valid(receipt, now) {
    if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) return false;
    const keys = Object.keys(receipt);
    if (keys.length !== KEYS.length || !KEYS.every(key => keys.includes(key))) return false;
    if (!validFacts(receipt) || !SHA.test(String(receipt.toolkit_commit))) return false;
    const files = receipt.files;
    if (!Array.isArray(files) || !files.length || files.length > MOST_FILES || !files.every(file => typeof file === 'string' && FILE.test(file))
      || new Set(files).size !== files.length) return false;
    if (typeof receipt.proved_at !== 'string' || !ISO.test(receipt.proved_at)) return false;
    const at = Date.parse(receipt.proved_at);
    return Number.isFinite(at) && at <= now && now - at < MAX_AGE_MS;
  }

  // { toolkit_commit, files } for a receipt matching every fact, or null.
  find(facts) {
    if (!validFacts(facts)) return null;
    const found = this.#read().find(receipt => sameFacts(receipt, facts));
    return found ? { toolkit_commit: found.toolkit_commit, files: [...found.files] } : null;
  }

  // Notes a proof of `facts` (the proved Toolkit commit and files). Best effort: a receipt that cannot
  // be written only means the next reader proves again, so a failure is returned, never thrown.
  save(facts, { toolkit_commit, files }) {
    const receipt = { ...Object.fromEntries(FACTS.map(key => [key, facts?.[key]])), toolkit_commit, files: Array.isArray(files) ? [...files] : files, proved_at: new Date(this.#now()).toISOString() };
    if (!this.#valid(receipt, this.#now())) return false;
    const kept = this.#read().filter(entry => !sameFacts(entry, facts));
    const text = `${JSON.stringify({ schema: SCHEMA, receipts: [receipt, ...kept].slice(0, MOST_RECEIPTS) }, null, 2)}\n`;
    const temporary = `${this.#file}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`;
    try {
      fs.mkdirSync(path.dirname(this.#file), { recursive: true });
      fs.writeFileSync(temporary, text, { encoding: 'utf8', flag: 'wx' });
      fs.renameSync(temporary, this.#file);
      return true;
    } catch {
      try { fs.rmSync(temporary, { force: true }); } catch { /* nothing more to do */ }
      return false;
    }
  }
}

module.exports = Object.freeze({ BASENAME, MAX_AGE_MS, ProofReceipts, SCHEMA });
