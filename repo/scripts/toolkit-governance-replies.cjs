'use strict';

// This chat's side of a governance question (toolkit-governance.cjs): what it was shown, the owner's reply
// with its one-use ticket, and an answer kept because a read it needs did not finish. The notes themselves are
// BankTickets (toolkit-governance-bank.cjs); this object binds them to the chat and its run.

const gate = require('./toolkit-governance-gate.cjs');
const governanceBank = require('./toolkit-governance-bank.cjs');
const { LastShown } = require('./toolkit-governance-standing.cjs');

// What the owner is told when a read their answer needs did not finish: the answer is kept, neither used nor
// refused, and used by itself once a read works and shows nothing changed (owner decision INT-TK421-1775).
const MERGED_SETTINGS = 'the settings merged for this repository';
const heldLines = (what, again = false) => [`Your answer is ${again ? 'still ' : ''}kept, not used yet: a read of ${what} ran out of time on this computer (as when it is busy) or failed, so Toolkit cannot tell whether what it showed has changed. Nothing was written.`, 'Toolkit uses it by itself once the read works and shows nothing changed, so it need not be said again. A new answer takes its place.'];

class ChatReplies {
  #registryOptions; #tickets; #epochs;

  constructor({ registryOptions, environment }) {
    this.#registryOptions = registryOptions;
    this.#tickets = new governanceBank.BankTickets({ registryOptions });
    this.#epochs = new gate.SessionEpochs({ registryOptions });
    const id = environment.TOOLKIT_HOST_SESSION || environment.CODEX_THREAD_ID;
    this.session = typeof id === 'string' && id !== '' ? id : null;
    // A cloud session skips the reply check, so the owner's chat answer there can never be recorded.
    this.cloud = environment.CLAUDE_CODE_REMOTE === 'true';
  }

  epoch() { return this.session ? this.#epochs.get(this.session) : null; }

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

  // Keeps the owner's answer for a later read; false where it could not be kept.
  keep(entry, answer) {
    try { return this.#tickets.hold(this.session, entry, answer); } catch { return false; }
  }

  // The answer kept for this run and repository, or null.
  kept(repositoryId) {
    try { return this.session && !this.cloud ? this.#tickets.heldFor(this.session, this.epoch(), repositoryId) : null; } catch { return null; }
  }

  // Takes the kept answer off the record; false where it is not proven off, so it is not used.
  release() {
    try { return this.#tickets.release(this.session); } catch { return false; }
  }

  // Notes the same questions again for this run, so the owner's next own reply answers them; false where that failed.
  rearm(entry, note) {
    try { return this.#tickets.rearm(this.session, entry, note); } catch { return false; }
  }

  // Notes what an answer led to as newly shown, so the next reply answers that.
  next(entry, reference, parts) {
    try {
      return this.#tickets.shown(this.session, { epoch: entry.epoch, repositoryMark: entry.repository_mark ?? null, repositoryId: entry.repository_id, root: entry.root, bankReference: reference, parts: governanceBank.shownParts(parts) });
    } catch { return false; }
  }

  // Notes what is shown for this chat and repository, so the owner's next own reply can answer it. False
  // where it could not be noted.
  note(state, reference, parts) {
    try {
      return Boolean(this.session) && Boolean(this.#tickets.shown(this.session, {
        epoch: this.epoch(), repositoryMark: this.#epochs.repository(state.repository_id), repositoryId: state.repository_id, root: state.root, bankReference: reference, parts,
      }));
    } catch { return false; }
  }

  // Records the table just shown as the one the owner last saw for this repository.
  tableShown(state, reference, parts) {
    new LastShown({ registryOptions: this.#registryOptions, repositoryId: state.repository_id }).record(reference, parts);
  }

  // Where the owner last saw this same table, every part of it unchanged: { chat: 'this' }, { chat: 'another', at } or
  // null, where it is shown. A chat the owner asked for the table in, or that was shown another one, gets it in full.
  seen(state, reference, parts) {
    if (!this.session) return null;
    try {
      const standing = this.#tickets.standing(this.session, this.epoch());
      if (standing.entry) return this.#tickets.sameAsShown(this.session, this.epoch(), reference, parts) ? { chat: 'this' } : null;
      if (this.#tickets.askedFor(this.session)) return null;
      const at = new LastShown({ registryOptions: this.#registryOptions, repositoryId: state.repository_id }).at(reference, parts);
      return at ? { chat: 'another', at } : null;
    } catch { return null; }
  }
}

module.exports = Object.freeze({ ChatReplies, MERGED_SETTINGS, heldLines });
