'use strict';

// Codex setup's record of the native step it is at (setup-codex-toolkit-plugin.cjs writes it), and the
// one rule for what a later run may do about a record an earlier run left open.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

// A plain x.y.z version, or '' for anything else. A version read from Codex or a journal names a
// plugin cache folder, so only this shape is used to build a path.
function releaseVersion(value) {
  return typeof value === 'string' && /^\d+\.\d+\.\d+$/.test(value) ? value : '';
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
}

function writeFileAtomically(filePath, bytes) {
  const tempPath = `${filePath}.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  try {
    fs.writeFileSync(tempPath, bytes, { mode: 0o600 });
    fs.renameSync(tempPath, filePath);
  } finally {
    fs.rmSync(tempPath, { force: true });
  }
}

const SETUP_JOURNAL_FILE = 'ai-agent-toolkit-setup-journal.json';
// 'carried-on': a later run read the home again and went on from there (carryOnReason below).
const SETUP_JOURNAL_RESOLVED = new Set(['completed', 'failed-no-effect', 'rolled-back', 'carried-on']);
// The two ways a step stays open: the run was cut off, or it ended without a verified readback.
const SETUP_JOURNAL_OPEN = new Set(['in-progress', 'failed-unverified']);
// Steps after a rebind's new source was read back as bound.
const AFTER_REBIND = new Set(['marketplace-rebound', 'plugin-replacement', 'plugin-add']);
const ADD_CUT_PART_WAY = 'add-cut-part-way';
const UNREADABLE_ENTRY = Object.freeze({ status: 'unreadable', step: 'unknown' });

function setupJournalPath(codexHome) {
  return path.join(codexHome, SETUP_JOURNAL_FILE);
}

// Records each native mutation before it starts so an interrupted or ambiguous outcome is never
// retried blindly. Holds identities, versions and digests only, never Codex config contents.
// A file here that cannot be read as an entry is evidence too: it is moved aside, never written over.
class CodexSetupJournal {
  #path; #rename; #entry = null; #resolved = null;

  constructor(codexHome, { rename = fs.renameSync } = {}) {
    this.#path = setupJournalPath(codexHome);
    this.#rename = rename;
  }

  get path() { return this.#path; }
  get isOpen() { return this.#entry?.status === 'in-progress'; }

  unresolved() {
    if (!fs.existsSync(this.#path)) return null;
    let entry;
    try {
      entry = readJson(this.#path);
    } catch {
      return { ...UNREADABLE_ENTRY };
    }
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return { ...UNREADABLE_ENTRY };
    return SETUP_JOURNAL_RESOLVED.has(entry.status) ? null : entry;
  }

  // Records moved aside: unreadable ones by a run, others with the command a refusal prints. Oldest first.
  setAside() {
    const { dir, name, ext } = path.parse(this.#path);
    let files;
    try { files = fs.readdirSync(dir); } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
    const aside = (file) => ['unreadable', 'set-aside'].some((kind) => file.startsWith(`${name}.${kind}-`)) && file.endsWith(ext);
    return files.filter(aside).sort().map((file) => path.join(dir, file));
  }

  // A step begun after this run resolved an earlier entry keeps that entry inside the new one, so
  // the earlier record stays as recovery evidence.
  begin(step, fields) {
    const previous = this.#resolved ? { previous_entry: this.#resolved } : {};
    this.#entry = { schema: 1, status: 'in-progress', step, steps: [step], started_at: new Date().toISOString(), ...fields, ...previous };
    this.#flush();
  }

  step(step, fields = {}) {
    Object.assign(this.#entry, fields, { step });
    this.#entry.steps.push(step);
    this.#flush();
  }

  finish(status, fields = {}) {
    if (!this.isOpen) return;
    Object.assign(this.#entry, fields, { status, finished_at: new Date().toISOString() });
    this.#flush();
  }

  // Returns the path an unreadable record was moved to, or '' when the entry itself was kept.
  resolveByReadback(previous) {
    const aside = previous.status === UNREADABLE_ENTRY.status ? this.#moveAside() : '';
    const entry = aside ? { schema: 1, step: previous.step, unreadable_record: path.basename(aside) } : { ...previous };
    this.#resolve(entry, { status: 'completed', resolved_by: 'verified-readback' });
    return aside;
  }

  // Closes an open record whose step did not finish, before the run goes on from what it reads now. Written at
  // once, so a run that then stops for any reason leaves no open record behind. Nothing was verified, so the
  // record never says completed.
  carryOn(previous, reason) {
    this.#resolve(previous, { status: 'carried-on', resolved_by: 'fresh-readback', carried_on: reason });
  }

  #resolve(previous, outcome) {
    const { previous_entry: dropped, ...entry } = previous; // one earlier record is enough evidence; the chain never grows
    this.#entry = { ...entry, ...outcome, resolved_at: new Date().toISOString() };
    this.#resolved = this.#entry;
    this.#flush();
  }

  // A free name beside the record. The random part keeps two records moved in the same moment apart, so none
  // replaces another.
  asidePath(kind) {
    const { dir, name, ext } = path.parse(this.#path);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    return path.join(dir, `${name}.${kind}-${stamp}-${crypto.randomBytes(4).toString('hex')}${ext}`);
  }

  #moveAside() {
    const aside = this.asidePath('unreadable');
    try { this.#rename(this.#path, aside); } catch (error) {
      throw new Error(`The setup journal at ${this.#path} cannot be read and could not be moved aside (${error.message}). It stays as it was and setup made no native marketplace or plugin change; close whatever holds the file and rerun.`);
    }
    return aside;
  }

  #flush() {
    writeFileAtomically(this.#path, Buffer.from(`${JSON.stringify(this.#entry, null, 2)}\n`, 'utf8'));
  }
}

// Why a run may go on from what it reads now although an earlier step never finished, or '' to refuse. It never
// replays the recorded step: the run then decides as if no record were left. `reading` is what this run read:
//   binding    { status, root } of Toolkit's marketplace (evaluateMarketplaceBinding)
//   entries    Codex's list entries for the Toolkit plugin, or null when the list could not be read as one
//   leftovers  whether any Toolkit plugin config or cache is in the home (asked only while the marketplace is absent)
//   samePath   compares two folders
function carryOnReason(pending, { binding, entries, leftovers, samePath }) {
  if (!isSetupStep(pending) || !Array.isArray(entries)) return '';
  const same = (left, right) => typeof left === 'string' && left !== '' && samePath(left, right);
  const previousSource = pending.rollback?.marketplace_root;
  // A first install cut off before its marketplace landed, or a home Toolkit was removed from since. A rebind that had
  // not bound its new source yet still has its old one to restore.
  if (binding.status === 'absent') return !rebindUnbound(pending) && !entries.length && !leftovers() ? 'nothing-installed' : '';
  // A rebind cut off before it changed anything, or whose old source is back; or a step of the Toolkit folder that is
  // still bound. Setup then asks for the rebind, so nothing moves without its approval.
  if (binding.status === 'mismatch') {
    if (same(previousSource, binding.root)) return 'previous-source-bound';
    return same(pending.requested?.marketplace_root, binding.root) ? 'other-folder-bound' : '';
  }
  if (binding.status !== 'bound' || entries.length > 1) return '';
  if (!entries.length) return 'no-copy';
  const version = releaseVersion(entries[0].version);
  if (!version) return '';
  const asBefore = version === pending.preimage?.installed_version;
  // The recorded add left this copy, and it does not verify: one fresh replacement may follow, never a second. Once
  // the add had begun, a copy of the same version as before is the add's too. (Records of older releases have no
  // 'plugin-add' step; those are upgraded here until no computer holds an open one.)
  const asked = version === pending.requested?.version && same(pending.requested.marketplace_root, binding.root);
  if (asked && (pending.step === 'plugin-add' || (pending.step === 'plugin-replacement' && !asBefore))) {
    return freshCopyFailed(pending) ? '' : ADD_CUT_PART_WAY;
  }
  return asBefore ? 'copy-as-before' : '';
}

// A record this setup wrote and left open.
const isSetupStep = (pending) => pending.schema === 1 && SETUP_JOURNAL_OPEN.has(pending.status);
const rebindUnbound = (pending) => Boolean(pending.rollback) && !AFTER_REBIND.has(pending.step);
const freshCopyFailed = (pending) => pending.step === 'plugin-add' && pending.previous_entry?.carried_on === ADD_CUT_PART_WAY;

const folderOf = (part) => (typeof part?.marketplace_root === 'string' ? part.marketplace_root : '');

function restoreMarketplaceCommand(root) {
  return `codex plugin marketplace add "${root}" --json`;
}

// The next step for a refused record, from what this run read (`reading`, as for carryOnReason): only what the record
// or the reading shows, and a command wherever one leads on. `mv "a" "b"` works in PowerShell and in Bash.
function nextStepFor(pending, journal, pluginName, { binding, entries }) {
  const moveAside = (kind) => `keep the record under another name with \`mv "${journal.path}" "${journal.asidePath(kind)}"\` and run setup again`;
  if (!isSetupStep(pending)) {
    return `the record cannot be read as one this setup wrote, so it cannot say what was there before. Check the two lists below, ${moveAside('unreadable')}; it then decides from what Codex reports.`;
  }
  if (!entries) return 'the Codex plugin list could not be read. Once `codex plugin list --json` prints it, run setup again.';
  if (binding.status === 'absent') {
    const previousSource = folderOf(pending.rollback);
    if (rebindUnbound(pending)) {
      const found = 'the marketplace is missing, and the record is at a rebind that had not bound the new source yet';
      if (!previousSource) return `${found}, but it does not name the previous one. Check the two lists below and ${moveAside('set-aside')}; it then decides from what Codex reports.`;
      return `${found}. Restore the previous source with \`${restoreMarketplaceCommand(previousSource)}\` and run setup again; it then says how to approve the rebind. If that folder is gone and no Toolkit plugin config or cache is left, ${moveAside('set-aside')} instead.`;
    }
    const asked = folderOf(pending.requested);
    return `the marketplace is missing, but leftover Toolkit state is still in the Codex home. Put the marketplace back with ${asked ? `\`${restoreMarketplaceCommand(asked)}\`` : '`codex plugin marketplace add` and the folder it came from'} and run setup again.`;
  }
  if (binding.status !== 'bound' && binding.status !== 'mismatch') {
    return `setup cannot tell which source the marketplace is bound to (${binding.reason}). Put that right, check it with \`codex plugin marketplace list --json\` and run setup again.`;
  }
  if (binding.status === 'bound' && freshCopyFailed(pending)) {
    return `the one fresh copy that may follow a cut-off add was already begun, and the copy listed now does not verify. Remove it with \`codex plugin remove ${pluginName} --json\` and run setup again; it then installs from the start.`;
  }
  const found = binding.status === 'mismatch' ? `the marketplace is bound to ${binding.root}`
    : entries.length > 1 ? `Codex lists ${entries.length} Toolkit plugins` : `Codex lists a Toolkit plugin of version ${entries[0].version || 'unknown'}`;
  return `${found}, which the record does not account for. Check the two lists below, ${moveAside('set-aside')}; it then decides from what Codex reports.`;
}

function pendingJournalMessage(pending, journal, pluginName, reading) {
  return [
    `A previous Toolkit Codex setup step (${pending.step || 'unknown'}, status ${pending.status || 'unknown'}) did not finish with verified readback. Not retrying any native marketplace or plugin operation.`,
    `  Next: ${nextStepFor(pending, journal, pluginName, reading)}`,
    `  Review \`codex plugin marketplace list --json\`, \`codex plugin list --json\` and the Toolkit plugin cache. The journal at ${journal.path} records what was attempted; keep it as recovery evidence.`,
    '  Deleting or moving the journal does not authorise replaying the step: a later --write rechecks everything and still refuses a missing marketplace with leftover Toolkit state.'
  ].join('\n');
}

// What --verify says about an open record: it reads only, so it cannot tell yet what the next --write will do.
function openJournalNotice(pending, journal) {
  return `A previous Toolkit Codex setup step (${pending.step || 'unknown'}, status ${pending.status || 'unknown'}) did not finish with verified readback. The next --write goes on from what it reads then, or stops and says what to do next. The journal at ${journal.path} records what was attempted; keep it as recovery evidence.`;
}

module.exports = {
  CodexSetupJournal, carryOnReason, openJournalNotice, pendingJournalMessage, readJson, releaseVersion, restoreMarketplaceCommand, setupJournalPath, writeFileAtomically
};
