'use strict';

// What the owner already settled about a governance table (#1546; owner decisions INT-TK421-1768 and
// INT-TK421-1775): their yes to one offer, which stands until that offer is done or changes, and the table
// last shown to them, which is not shown again while nothing in it changed. Both are kept per repository
// with the readiness parts (toolkit-governance-parts.cjs).

const crypto = require('node:crypto');
const util = require('node:util');
const records = require('./toolkit-governance-parts.cjs');
const protection = require('./toolkit-governance-protection.cjs');
const security = require('./toolkit-governance-security.cjs');

const identityOf = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);

// Said where a yes given earlier is used, by what it was a yes to.
const STANDS = Object.freeze({
  settings: 'GitHub settings: your earlier yes to this same fix stands (it changes nothing else), so Toolkit applies it now and does not ask again. A fix that changes is asked once. To take the yes back, say do not fix the settings.',
  update: 'Programme file: your earlier yes to this same update stands (it changes nothing else), so Toolkit prepares it now and does not ask again. An update that changes is asked once. To take the yes back, say do not update the programme file.',
  copies: 'Toolkit instruction copies: your earlier yes to removing these same copies stands, so Toolkit removes them now and does not ask again. A list that changes is asked once. To take the yes back, say do not clean up copies.',
});
// The same, as they are named to the owner and as their answers are parsed.
const YESES = Object.freeze({
  settings: { name: 'the GitHub settings fix', chosen: { fix: 'yes' } },
  update: { name: 'the programme file update', chosen: { update: 'yes' } },
  copies: { name: 'the instruction copies cleanup', chosen: { cleanCopies: true } },
});
// The yes an answer (`chosen`, as parsed) is, or null.
const yesIn = chosen => Object.keys(YESES).find(kind => util.isDeepStrictEqual(YESES[kind].chosen, chosen)) || null;
const waitsLine = asks => `GitHub settings: your earlier yes to this same fix is kept. Part of it could not be read just now, so nothing was written${asks ? '; once every part of it reads, Toolkit asks you whether it still goes ahead' : ' and it is not asked again; Toolkit applies it once every part of it reads'}. To take the yes back, say do not fix the settings.`;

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
// done: the same offer coming back later is a new one, asked again. What the owner said since is checked in
// front of the write (toolkit-governance-later-words.cjs), from the mark the yes was given under. Anything that
// cannot be read or saved means the owner is asked.
class StandingYes {
  #registryOptions; #id; #given;

  // `given` is the mark the answer being applied was given under, so words said while it was still being read count.
  constructor({ registryOptions, repositoryId, given = null }) {
    this.#registryOptions = registryOptions;
    this.#id = repositoryId;
    this.#given = given;
  }

  // Saves the owner's yes to `offer`; `parts` ({ part: what it changes }) names what it covers where one part can be done alone.
  say(kind, offer, parts = {}) {
    this.#record(kind, { words: this.#given, of: identityOf(offer), parts: Object.fromEntries(Object.entries(parts).map(([part, what]) => [part, identityOf(what)])) });
  }

  // The mark the yes was given under, and a new one once the owner said it still goes.
  mark(kind) { return this.#yesTo(kind)?.words ?? null; }
  renew(kind, mark) { this.#change(kind, { words: mark, asked: false }); }

  // Notes that the owner is asked whether the yes still goes ahead, and whether that waits for their word: kept with the
  // yes itself, so no other chat and no later run takes it as answered.
  doubt(kind) { this.#change(kind, { asked: true }); }
  waits(kind) { return this.#yesTo(kind)?.asked === true; }

  #yesTo(kind) { return this.#id ? records.yesOf(this.#registryOptions, this.#id, kind) : null; }
  #change(kind, change) {
    const yes = this.#yesTo(kind);
    if (yes) this.#record(kind, { ...yes, ...change });
  }

  spend(kind) { if (this.#yesTo(kind)) this.#record(kind, null); }

  // Notes what a yes of theirs just wrote, and how to undo it, and gives what was written since `at`: an answer another chat
  // was still asked for says so, never that nothing was written (#1546 row 220).
  wrote(what, undo) {
    if (!this.#id) return;
    try { records.recordWrote(this.#registryOptions, this.#id, { what, undo }); } catch { /* not saved: another chat's no says less */ }
  }
  wroteSince(at) { return this.#id ? records.wroteOf(this.#registryOptions, this.#id).filter(entry => entry.at > at) : []; }

  // Whether a saved yes covers `offer` as it stands now: 'stands', 'waits' (the offer is smaller only because
  // part of what the yes covers could not be read, `unread`) or null. A yes to anything else is dropped here,
  // so what is offered now is asked once.
  judge(kind, offer, { parts = {}, unread = false } = {}) {
    const yes = this.#yesTo(kind);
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
    const yes = this.#yesTo('settings');
    if (yes && Object.keys(yes.parts).some(part => inPlace(reads, part))) this.spend('settings');
  }

  #record(kind, yes) {
    if (!this.#id) return;
    try { records.recordYes(this.#registryOptions, this.#id, kind, yes); } catch { /* not saved: the owner is asked again */ }
  }
}

// What the owner is told of what their yeses wrote (StandingYes.wroteSince), after `lead`; [] where that is nothing.
function writtenLines(written, lead) {
  const all = key => [...new Set(written.map(entry => entry[key]))].join('; ');
  return written.length ? [`${lead}, your yes in another chat or in your own terminal went ahead. What was written: ${all('what')}.`, `To undo it: ${all('undo')}.`] : [];
}

// The offers of a summary (`facts`) the owner already said yes to (`yes`): { facts, kinds, waits }, `facts` with none of
// them asked, `kinds` those a yes covers, and `waits` what is said where the settings fix among them waits for a part to be
// read, else null.
function settled(yes, facts, { root, copies }) {
  const kinds = [];
  const { fix = null, fixParts = {} } = facts.settings || {};
  const settings = yes.judge('settings', fix, { parts: fixParts, unread: facts.partly });
  if (settings) {
    kinds.push('settings');
    facts = { ...facts, settings: { ...facts.settings, fix: null } };
  }
  const { update } = facts;
  // Its pull request is open, so the yes did its work, also where GitHub's answer to making it ran out of time: once
  // the owner closes that pull request, the same update is a new question (PR 2205 G2 L1).
  if (update?.open) yes.spend('update');
  else if (yes.judge('update', update?.offer && [update.offer, update.raise?.url || null])) {
    kinds.push('update');
    facts = { ...facts, update: { ...update, offer: null, agreed: true } };
  }
  if (copies?.ok && facts.copies?.files > 0 && yes.judge('copies', [root, copies.offer])) {
    kinds.push('copies');
    facts = { ...facts, copies: { ...facts.copies, agreed: true } };
  }
  return { facts, kinds, waits: settings === 'waits' ? waitsLine(yes.waits('settings')) : null };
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

module.exports = Object.freeze({ LastShown, STANDS, YESES, StandingYes, settled, writtenLines, yesIn });
