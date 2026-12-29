'use strict';

// This chat's side of a governance question (toolkit-governance.cjs): what it was shown, the owner's reply
// with its one-use ticket, and an answer kept because a read it needs did not finish. The notes themselves are
// BankTickets (toolkit-governance-bank.cjs) and KeptAnswers (toolkit-governance-words.cjs); this object binds them
// to the chat and its run.

const crypto = require('node:crypto');
const gate = require('./toolkit-governance-gate.cjs');
const governanceBank = require('./toolkit-governance-bank.cjs');
const summary = require('./toolkit-governance-summary.cjs');
const { LastShown } = require('./toolkit-governance-standing.cjs');
const { KeptAnswers, OwnerWords } = require('./toolkit-governance-words.cjs');
const { userStateDirectory } = require('./toolkit-user-state.cjs');

// What the owner is told when a read their answer needs did not finish: the answer is kept, neither used nor
// refused, and used by itself once a read works and shows nothing changed (owner decision INT-TK421-1775), or asked
// about then (`asks`: AnswerCheck.asksFirst).
const MERGED_SETTINGS = 'the settings merged for this repository';
const heldLines = (what, { again = false, asks = false } = {}) => [`Your answer is ${again ? 'still ' : ''}kept, not used yet: a read of ${what} ran out of time on this computer (as when it is busy) or failed, so Toolkit cannot tell whether what it showed has changed. Nothing was written.`, asks
  ? 'Once the read works, Toolkit asks you whether it still goes ahead, and writes nothing before you say yes. To change it or take it back, just say so here.'
  : 'Toolkit uses it by itself once the read works and shows nothing changed, so it need not be said again. To change it or take it back, just say so here: once you write anything else in this chat, Toolkit asks you once before it uses it.'];

// ---- an answer against what stands now ----

// The merged programme file as the summary read it, kept with what was shown: a reply after it changed
// meets a change, even where that change makes a row need a read that cannot be made.
const CHOSEN_PART = 'Programme file as merged';
// Parts that tell a reply how to read a change, never named to the owner as what changed.
const QUIET_PARTS = new Set([summary.UNREAD_PART, CHOSEN_PART]);
// The reference the agent puts in front of the owner's answer, read off before the answer is parsed.
const REFERENCE_PREFIX = /^\s*[0-9A-Za-z-]{16,19}\s*:\s*/;

const listed = names => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] || '');
// What could not be read now that the owner's answer (`entry`, what it was shown) needs, in words, or null
// where what stands now can be compared with what was shown. A row unread while the programme file itself
// changed is a change.
function notTold(entry, { view, reference, parts }) {
  if (view.kind === 'line') return view.code ? 'this repository on GitHub' : null;
  if (entry.bank_reference === reference || view.kind !== 'summary') return null;
  const { unread } = view.standing();
  const changed = governanceBank.changedParts(entry.shown_parts, parts);
  return unread.length && changed.includes(summary.UNREAD_PART) && !changed.includes(CHOSEN_PART) ? listed(unread) : null;
}

// The kept answer's own words, as Toolkit names them.
const saidIn = entry => entry.answer.replace(REFERENCE_PREFIX, '').replace(/\s+/g, ' ');

// The read (#readView) as the table the owner answers (`entry`) had it: a yes that stands takes its question out of
// the table, and an answer to the table that still asked it goes to that one (PR 2205 G2 M1).
function answered(entry, read) {
  const asked = entry.bank_reference === read.reference ? null : read.view.asked?.();
  const reference = asked ? read.referenceOf(asked) : null;
  return reference === entry.bank_reference ? { ...read, view: asked, reference, parts: governanceBank.shownParts(asked.parts) } : read;
}

// Said where what was shown changed since the answer (`entry`), naming what changed where the note says.
function changedLead(entry, parts) {
  const changed = governanceBank.changedParts(entry.shown_parts, parts).filter(name => !QUIET_PARTS.has(name));
  return `What Toolkit showed has changed since, so ${entry.answer ? `your earlier answer (${saidIn(entry)})` : 'the answer'} was not used and nothing was written.${changed.length ? ` What changed: ${listed(changed)}.` : ''}`;
}

class ChatReplies {
  #registryOptions; #tickets; #epochs; #kept;
  // From when the table this run read last holds (reading), null before the first.
  read = null;

  // `session` this chat's id where the host gave one; `cloud` a cloud session, which skips the reply check, so the
  // owner's chat answer there can never be recorded.
  constructor({ registryOptions, session, cloud }) {
    this.#registryOptions = registryOptions;
    this.#tickets = new governanceBank.BankTickets({ registryOptions });
    this.#epochs = new gate.SessionEpochs({ registryOptions });
    const folder = userStateDirectory(registryOptions);
    this.#kept = new KeptAnswers({ folder });
    this.words = new OwnerWords({ folder });
    this.session = typeof session === 'string' && session !== '' ? session : null;
    this.cloud = cloud;
  }

  epoch() { return this.session ? this.#epochs.get(this.session) : null; }

  // From when what other answers wrote is told (toolkit-governance-later-words.cjs tell): { mark, at }, as of now. Taken
  // before GitHub is read for a table (`table`), it goes with whatever this run shows from that read.
  reading(repositoryId, { table = false } = {}) {
    const read = { mark: this.words.mark(repositoryId), at: new Date().toISOString() };
    if (table) this.read = read;
    return read;
  }

  // Whether the owner said yes to the session-start governance question in this run.
  agreed(repositoryId) {
    try { return Boolean(this.session) && this.#tickets.agreedFor(this.session, { epoch: this.epoch(), repositoryMark: this.#epochs.repository(repositoryId), repositoryId }); } catch { return false; }
  }

  // Spends the ticket of the owner's reply to what this chat was shown for this repository; its entry, or null.
  // A message the owner did not send throws (SENDER_REFUSED).
  take(ticket, repositoryId) {
    let entry = null;
    try { entry = this.session ? this.#tickets.take(ticket, this.session, this.epoch()) : null; } catch (error) {
      if (error.code === governanceBank.SENDER_REFUSED) throw error;
    }
    return entry && entry.repository_id === repositoryId ? entry : null;
  }

  // Keeps the owner's answer for a later read, with what it answers open for a new one; false where it could not be kept.
  keep(entry, answer) {
    try {
      this.#kept.keep(this.session, entry, answer);
      return this.rearm(entry, { bankReference: entry.bank_reference, parts: entry.shown_parts || null });
    } catch { return false; }
  }

  #waiting(repositoryId) { return this.session && !this.cloud ? this.#kept.of(this.session, this.epoch(), repositoryId) : null; }

  // The answer kept for this run and repository (KeptAnswers.of), or null. A yes that stands is kept with its offer, so
  // only its question waits here (ask).
  kept(repositoryId) {
    const entry = this.#waiting(repositoryId);
    return entry?.kinds ? null : entry;
  }

  // What the question a ticket (`entry`) replies to asked about (ask), or null where it was no such question.
  asked(entry) {
    const waiting = this.#waiting(entry.repository_id);
    return waiting?.question && waiting.question === entry.bank_reference ? waiting : null;
  }

  // Notes the question whether `answer` still goes ahead (toolkit-governance-later-words.cjs), open for the owner's next
  // reply: the answer waits with it. `entry` is its spent ticket, `kind` what it is a yes to and `does` what it would write
  // (toolkit-governance-written.cjs doesOf), `part` whether something was already written; for yeses that stand (`kinds`),
  // what was shown now (`state`, `reference`, `parts`). False where it could not be noted.
  ask({ entry = null, answer = 'yes', kind = null, does = null, part = false, kinds = null, state = null, reference = null, parts = null }) {
    const question = `${governanceBank.STILL_PREFIX}${crypto.randomBytes(5).toString('hex')}`;
    try {
      const about = entry || { epoch: this.epoch(), repository_mark: this.#epochs.repository(state.repository_id), repository_id: state.repository_id, root: state.root, bank_reference: reference, shown_parts: parts, kinds };
      if (!this.session || !about.epoch) return false;
      // `asked` is the mark the question is put under: what was said between it and the reply counts too.
      const read = about.read || this.reading(about.repository_id);
      this.#kept.keep(this.session, { ...about, read, about: kind, does, part, asks: false, question, asked: this.words.mark(about.repository_id) }, answer);
      return this.#tickets.shown(this.session, { epoch: about.epoch, repositoryMark: about.repository_mark ?? null, repositoryId: about.repository_id, root: about.root, bankReference: question, read });
    } catch { return false; }
  }

  // The reference of the question whether this chat's yeses that stand still go ahead, or null where it was not asked.
  askedYes(repositoryId) { const entry = this.#waiting(repositoryId); return entry?.kinds ? entry.question : null; }

  // Ends the answer kept for this chat: a newer one takes its place.
  drop() { try { this.#kept.drop(this.session); } catch { /* the newer words are asked about before it is ever used */ } }

  // The kept answer taken off the record for this run alone to use; null where it is gone or cannot be taken.
  claim(repositoryId) { return this.#kept.claim(this.session, this.epoch(), repositoryId); }

  // Opens what a kept answer answers for a new one, where this chat no longer has it open (the owner typed toolkit
  // governance since), so the new one gets its ticket.
  reopen(entry) {
    try { if (this.#tickets.standing(this.session, this.epoch()).entry) return; } catch { return; }
    this.rearm(entry, { bankReference: entry.bank_reference, parts: entry.shown_parts || null });
  }

  // The owner's answer typed in their own terminal to the question `to`, heard as any words of theirs; the mark it is
  // given under.
  typed(text, repositoryId, to) {
    try { this.words.heard({ text, repositories: [repositoryId], to }); } catch { this.#kept.endAll(); }
    return this.words.mark(repositoryId);
  }

  // The owner's message `sender` points to kept governance on for `repositories` (OwnerWords.keptOn).
  keptOn(sender, repositories, only) {
    try { this.words.keptOn({ sender, sessionId: this.session }, repositories, only); } catch { this.#kept.endAll(); }
  }

  // Notes that this chat was shown the one line about a table, so what the owner says under it counts.
  lineShown(repositoryId) {
    try { if (this.session) this.words.shown(this.session, [repositoryId]); } catch { /* words that name governance still count */ }
  }

  // Notes the same questions again for this run, so the owner's next own reply answers them; false where that failed.
  rearm(entry, note) {
    try { return this.#tickets.rearm(this.session, entry, { ...note, read: this.read || entry.read }); } catch { return false; }
  }

  // Notes what an answer led to as newly shown, so the next reply answers that.
  next(entry, reference, parts, overWhen = null) {
    try {
      return this.#tickets.shown(this.session, { epoch: entry.epoch, repositoryMark: entry.repository_mark ?? null, repositoryId: entry.repository_id, root: entry.root, bankReference: reference, parts: governanceBank.shownParts(parts), read: this.read, overWhen });
    } catch { return false; }
  }

  // Notes what is shown for this chat and repository, so the owner's next own reply can answer it, with when it asks nothing
  // any more (`overWhen`, toolkit-governance-bank.cjs overNow). False where it could not be noted.
  note(state, reference, parts, overWhen = null) {
    try {
      return Boolean(this.session) && Boolean(this.#tickets.shown(this.session, {
        epoch: this.epoch(), repositoryMark: this.#epochs.repository(state.repository_id), repositoryId: state.repository_id, root: state.root, bankReference: reference, parts, read: this.read, overWhen,
      }));
    } catch { return false; }
  }

  // Records the table just shown as the one the owner last saw for this repository.
  tableShown(state, reference, parts) {
    new LastShown({ registryOptions: this.#registryOptions, repositoryId: state.repository_id }).record(reference, parts);
  }

  // Where the owner last saw this same table, every part of it unchanged: { chat: 'this' }, { chat: 'another', at } or
  // null, where it is shown. A chat the owner asked for the table in, or that was shown another one, gets it in full,
  // as does one Toolkit's hooks did not mark: nothing can note there that the owner asked for it.
  seen(state, reference, parts) {
    if (!this.epoch()) return null;
    try {
      const standing = this.#tickets.standing(this.session, this.epoch());
      if (standing.entry) return this.#tickets.sameAsShown(this.session, this.epoch(), reference, parts) ? { chat: 'this' } : null;
      if (this.#tickets.askedFor(this.session)) return null;
      const at = new LastShown({ registryOptions: this.#registryOptions, repositoryId: state.repository_id }).at(reference, parts);
      return at ? { chat: 'another', at } : null;
    } catch { return null; }
  }
}

module.exports = Object.freeze({ CHOSEN_PART, ChatReplies, MERGED_SETTINGS, REFERENCE_PREFIX, answered, changedLead, heldLines, notTold, saidIn });
