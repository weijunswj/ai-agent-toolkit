'use strict';

// The owner's newest own words win (#1546). An answer of theirs can be used later with no new message: one kept
// because a read ran out of time (KeptAnswers below), or a yes that stands until its fix is done
// (toolkit-governance-standing.cjs StandingYes). Both may be used only while nothing they said since could take it
// back. OwnerWords is the one place that decides it: the prompt check tells it every own message (and the
// governance command each answer typed in a terminal), each answer carries the marks that stood when it was given,
// and an answer whose mark is no longer the current one is never used: the owner is asked again.
//
// The failures this prevents: a kept 1A wrote a ruleset after the owner's 1B in the same chat, after their 1B in
// another chat, and after "cancel that" (PR 2205 G2 H1). No list of phrases tells a withdrawal from other words,
// so for a kept answer any own message in a chat that was shown the question ends it, and one in any other chat
// does where it names governance. A standing yes lasts for days, so it ends on words that may say no.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const WORDS_FOLDER = 'governance-owner-words';
const KEPT_FOLDER = 'governance-kept-answers';
const DAY_MS = 24 * 60 * 60 * 1000;
// Words about every repository's governance question, said in a chat that was shown none.
const ANY = '*';
const NAMES_IT = /\b(?:governance|settings?|rulesets?|branch protection|programme file|instruction copies|answers?)\b/i;
// Words that may say no, a choice of B included. Read widely: one too many only asks the owner again.
const MAY_SAY_NO = /\b(?:no|nope|not|don'?t|don\u2019t|never|stop|cancel|undo|withdraw|revert|leave|skip|wait|hold|back|later|instead|changed my mind)\b|\b\d{1,2}\s?[.:]?\s?b\b|^\s*b\b/i;

const short = value => crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 16);

// Runs `write` again while another program holds the file, as happens for a moment on Windows.
function whileHeld(write) {
  for (let tries = 1; ; tries += 1) {
    try { return write(); } catch (error) {
      if (tries > 10 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40);
    }
  }
}

function writeWhole(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  try {
    fs.writeFileSync(temp, `${JSON.stringify(value)}\n`, { mode: 0o600 });
    whileHeld(() => fs.renameSync(temp, file));
  } finally { fs.rmSync(temp, { force: true }); }
}

// Removes the files in `folder` named `kind` that are over a day old at `at`.
function prune(folder, kind, at) {
  let names = [];
  try { names = fs.readdirSync(folder); } catch { return; }
  for (const name of names.filter(name => kind.test(name))) {
    const file = path.join(folder, name);
    try { if (fs.statSync(file).mtimeMs < at - DAY_MS) fs.rmSync(file, { force: true }); } catch { /* another run removed it */ }
  }
}

// One small file per repository and kind, only ever added to, so two chats that speak at once never lose one
// another's words; a mark is how long that file is and what was added last.
class OwnerWords {
  #folder; #now;

  // `folder` is Toolkit's private user state (toolkit-user-state.cjs userStateDirectory).
  constructor({ folder, now = () => new Date() }) {
    this.#folder = path.join(folder, WORDS_FOLDER);
    this.#now = now;
  }

  #file(kind, key) { return path.join(this.#folder, `${kind}-${key === ANY ? 'any' : short(key)}`); }

  #mark(kind, key) {
    try {
      const text = fs.readFileSync(this.#file(kind, key), 'utf8');
      return `${text.length}:${text.slice(-9)}`;
    } catch (error) {
      if (error.code === 'ENOENT') return '';
      throw error;
    }
  }

  #add(kind, key) { whileHeld(() => fs.appendFileSync(this.#file(kind, key), `${crypto.randomBytes(4).toString('hex')}\n`, { mode: 0o600 })); }

  // The marks an answer about this repository given now carries: { answer, yes }, or null where they cannot be
  // read, which matches nothing.
  marks(repositoryId) {
    const of = kind => `${this.#mark(kind, repositoryId)}/${this.#mark(kind, ANY)}`;
    try { return { answer: of('answer'), yes: of('yes') }; } catch { return null; }
  }

  // Whether nothing the owner said since the marks `given` (marks) may end that 'answer' or 'yes'.
  stands(kind, repositoryId, given) {
    const now = this.marks(repositoryId);
    return Boolean(now) && typeof given?.[kind] === 'string' && given[kind] === now[kind];
  }

  // The repositories whose question chat `sessionId` was shown in the last day, also while its answer is being used.
  #shownTo(sessionId) {
    try {
      const { at, repositories } = JSON.parse(fs.readFileSync(this.#file('chat', sessionId), 'utf8'));
      return at > this.#now().getTime() - DAY_MS ? repositories : [];
    } catch (error) { return error.code === 'ENOENT' ? [] : [ANY]; }
  }

  // The owner's own message: `text` in chat `sessionId`, which was shown the question of `repositories` (by id);
  // `asked` where they asked for it there and were not shown it yet. Throws where it cannot be saved.
  heard({ text, sessionId = null, repositories = [], asked = false }) {
    const ids = [...new Set([...repositories, ...(sessionId ? this.#shownTo(sessionId) : [])])];
    const keys = [...new Set([...ids, ...(asked || NAMES_IT.test(text) ? [ANY] : [])])];
    if (!keys.length) return;
    fs.mkdirSync(this.#folder, { recursive: true });
    const kinds = ['answer', ...(MAY_SAY_NO.test(text) ? ['yes'] : [])];
    const add = all => kinds.forEach(kind => all.forEach(key => this.#add(kind, key)));
    // Where one repository's file cannot be written, the words count for every repository.
    try { add(keys); } catch { add([ANY]); }
    if (!sessionId || !ids.length) return;
    prune(this.#folder, /^chat-/, this.#now().getTime());
    writeWhole(this.#file('chat', sessionId), { at: this.#now().getTime(), repositories: ids });
  }
}

// An owner's answer kept because a read it needs did not finish (owner decision INT-TK421-1775), one file per chat.
// It is used only by the run of the chat it was given in, only for exactly what that run was shown, within a day,
// only while it is their newest word (OwnerWords), and once.
class KeptAnswers {
  #folder; #words; #now;

  constructor({ folder, now = () => new Date() }) {
    this.#folder = path.join(folder, KEPT_FOLDER);
    this.#words = new OwnerWords({ folder, now });
    this.#now = now;
  }

  #file(sessionId) { return path.join(this.#folder, `${short(sessionId)}.json`); }

  #entry(file) {
    let entry;
    try { entry = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
    return entry && typeof entry.answer === 'string' && typeof entry.epoch === 'string' && Date.parse(entry.at) > this.#now().getTime() - DAY_MS ? entry : null;
  }

  // `entry` is the spent ticket's (BankTickets.take): what the answer answers, and the marks it was given under.
  keep(sessionId, entry, answer) {
    // With what a run that stopped halfway left.
    prune(this.#folder, /./, this.#now().getTime());
    writeWhole(this.#file(sessionId), { ...entry, answer: String(answer).slice(0, 400), at: this.#now().toISOString() });
  }

  // The answer kept for this run and repository: { entry, newest }, `newest` false once the owner said anything
  // that may end it; or null.
  of(sessionId, epoch, repositoryId) { return this.#judged(this.#entry(this.#file(sessionId)), epoch, repositoryId); }

  #judged(entry, epoch, repositoryId) {
    return entry && entry.epoch === epoch && entry.repository_id === repositoryId ? { entry, newest: this.#words.stands('answer', repositoryId, entry.words) } : null;
  }

  // Takes the kept answer off the record for this one run, as `of` gives it, or null where it is gone or cannot be
  // taken. The rename is the claim: of two runs at once only one finds the file (PR 2205 G2 L2).
  claim(sessionId, epoch, repositoryId) {
    const taken = `${this.#file(sessionId)}.taken-${crypto.randomBytes(4).toString('hex')}`;
    try { fs.renameSync(this.#file(sessionId), taken); } catch { return null; }
    const entry = this.#entry(taken);
    fs.rmSync(taken, { force: true });
    return this.#judged(entry, epoch, repositoryId);
  }

  drop(sessionId) { fs.rmSync(this.#file(sessionId), { force: true }); }

  // The repositories of the answers kept for this chat, or for the run it carries on (a cleared chat keeps the run's mark).
  repositoriesFor(sessionId, epoch) { return this.#all().filter(({ file, entry }) => file === this.#file(sessionId) || entry.epoch === epoch).map(({ entry }) => entry.repository_id); }

  // Ends every kept answer: for words that could not be saved.
  endAll() { for (const { file } of this.#all()) fs.rmSync(file, { force: true }); }

  #all() {
    let names;
    try { names = fs.readdirSync(this.#folder); } catch { return []; }
    return names.filter(name => name.endsWith('.json')).map(name => path.join(this.#folder, name)).map(file => ({ file, entry: this.#entry(file) })).filter(({ entry }) => entry);
  }
}

module.exports = Object.freeze({ KeptAnswers, OwnerWords });
