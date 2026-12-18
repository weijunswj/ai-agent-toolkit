'use strict';

// What the owner already settled about a governance table (#1546; owner decisions INT-TK421-1768 and
// INT-TK421-1775): their yes to one offer, which stands until that offer is done or changes, and the table
// last shown to them, which is not shown again while nothing in it changed. Both are kept per repository
// with the readiness parts (toolkit-governance-parts.cjs).

const crypto = require('node:crypto');
const records = require('./toolkit-governance-parts.cjs');
const protection = require('./toolkit-governance-protection.cjs');
const security = require('./toolkit-governance-security.cjs');

const identityOf = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);

// Said where a yes given earlier is used, by what it was a yes to.
const STANDS = Object.freeze({
  settings: 'GitHub settings: your earlier yes to this same fix stands (it changes nothing else), so Toolkit applies it now and does not ask again. A fix that changes is asked once.',
  update: 'Programme file: your earlier yes to this same update stands (it changes nothing else), so Toolkit prepares it now and does not ask again. An update that changes is asked once.',
  copies: 'Toolkit instruction copies: your earlier yes to removing these same copies stands, so Toolkit removes them now and does not ask again. A list that changes is asked once.',
});
const WAITS = 'GitHub settings: your earlier yes to this same fix is kept. Part of it could not be read just now, so nothing was written and it is not asked again; Toolkit applies it once every part of it reads.';

// Whether one part of a settings fix (toolkit-governance-summary.cjs settingsRows `fixParts`) now reads back
// in place on GitHub. A part that could not be read, or that only writes into the working tree, is never in
// place: only GitHub's own answer says so.
function inPlace(reads, part) {
  const [kind, name] = [part.slice(0, part.indexOf(':')), part.slice(part.indexOf(':') + 1)];
  if (kind === 'ruleset') {
    const read = name === 'keep-state' ? reads.keepState : reads.rulesetResult;
    return read?.status === 'present' || (name.startsWith('old-') && read?.status === 'old-shape' && !read.old.some(entry => `old-${entry.id}` === name));
  }
  const checks = reads.protectionResult?.checks;
  const branchRead = Boolean(checks) && protection.SETTINGS_CHECKS.every(id => checks[id] && checks[id].status !== 'unverified');
  if (kind === 'own') return branchRead && !(reads.protectionResult.own_rulesets || []).some(entry => String(entry.id) === name);
  if (kind === 'protection') return branchRead && protection.SETTINGS_CHECKS.every(id => checks[id].status === 'ok');
  if (kind === 'security') return (security.READ_BACK[name] || []).length > 0 && security.READ_BACK[name].every(key => ['enabled', true].includes(reads.securityResult?.settings?.[key]));
  if (kind === 'workflow') return reads.workflows?.active?.has(name) === true;
  return false;
}

// The owner's yes answers for one repository, by what each is a yes to: 'settings' (the GitHub settings
// fix), 'update' (the programme file update) or 'copies' (the instruction copies cleanup). A yes is bound to
// exactly what was offered, is used only while that is still offered, and is gone once any part of it is
// done: the same offer coming back later is a new one, asked again. Anything that cannot be read or saved
// means the owner is asked.
class StandingYes {
  #registryOptions; #id;

  constructor({ registryOptions, repositoryId }) {
    this.#registryOptions = registryOptions;
    this.#id = repositoryId;
  }

  // Saves the owner's yes to `offer`; `parts` ({ part: what it changes }) names what it covers where one part can be done alone.
  say(kind, offer, parts = {}) {
    this.#record(kind, { of: identityOf(offer), parts: Object.fromEntries(Object.entries(parts).map(([part, what]) => [part, identityOf(what)])) });
  }

  spend(kind) { this.#record(kind, null); }

  // Whether a saved yes covers `offer` as it stands now: 'stands', 'waits' (the offer is smaller only because
  // part of what the yes covers could not be read, `unread`) or null. A yes to anything else is dropped here,
  // so what is offered now is asked once.
  judge(kind, offer, { parts = {}, unread = false } = {}) {
    const yes = this.#id ? records.yesOf(this.#registryOptions, this.#id, kind) : null;
    if (!yes || !offer) return null;
    if (yes.of === identityOf(offer)) return 'stands';
    const covered = Object.entries(parts);
    if (unread && covered.length && covered.every(([part, what]) => yes.parts[part] === identityOf(what))) return 'waits';
    this.spend(kind);
    return null;
  }

  // Spends the settings yes once any part it covers reads back in place, whatever else could not be read. The
  // failure this prevents: the ruleset was written and read back while the security read ran out of time, the
  // yes stayed, and after the owner removed the ruleset the next setup wrote it again with no question (PR
  // 2186 G2 M6).
  settle(reads) {
    const yes = this.#id ? records.yesOf(this.#registryOptions, this.#id, 'settings') : null;
    if (yes && Object.keys(yes.parts).some(part => inPlace(reads, part))) this.spend('settings');
  }

  #record(kind, yes) {
    if (!this.#id) return;
    try { records.recordYes(this.#registryOptions, this.#id, kind, yes); } catch { /* not saved: the owner is asked again */ }
  }
}

// The governance table last shown in full for one repository, in any chat on this computer, so a chat the owner
// did not ask for it in says one line while nothing in it changed (PR 2186 G2 L4).
class LastShown {
  #registryOptions; #id;

  constructor({ registryOptions, repositoryId }) {
    this.#registryOptions = registryOptions;
    this.#id = repositoryId;
  }

  record(reference, parts) {
    if (!this.#id || !parts) return;
    try { records.recordShown(this.#registryOptions, this.#id, identityOf([reference, parts])); } catch { /* not saved: the next chat shows it in full */ }
  }

  // When this same table was last shown, or null where it was not, or changed since.
  at(reference, parts) {
    const shown = this.#id && parts ? records.shownOf(this.#registryOptions, this.#id) : null;
    return shown && shown.table === identityOf([reference, parts]) ? shown.at : null;
  }
}

module.exports = Object.freeze({ LastShown, STANDS, WAITS, StandingYes });
