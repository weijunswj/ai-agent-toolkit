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
const { userStateDirectory } = require('./toolkit-user-state.cjs');

const WORDS_BASENAME = 'governance-owner-words.v1.json';
const WORDS_SCHEMA = 'toolkit.governance-owner-words.v1';
const KEPT_FOLDER = 'governance-kept-answers';
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_CHATS = 100;
// Words about every repository's governance question, said in a chat that was shown none.
const ANY = '*';
const NAMES_IT = /\b(?:governance|settings?|rulesets?|branch protection|programme file|instruction copies|answers?)\b/i;
// Words that may say no, a choice of B included. Read widely: one too many only asks the owner again.
const MAY_SAY_NO = /\b(?:no|nope|not|don'?t|don\u2019t|never|stop|cancel|undo|withdraw|revert|leave|skip|wait|hold|back|later|instead|changed my mind)\b|\b\d{1,2}\s?[.:]?\s?b\b|^\s*b\b/i;

const short = value => crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 16);

function writeWhole(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  try {
    fs.writeFileSync(temp, `${JSON.stringify(value)}\n`, { mode: 0o600 });
    // Another program can hold the file for a moment on Windows.
    for (let tries = 1; ; tries += 1) {
      try { fs.renameSync(temp, file); break; } catch (error) {
        if (tries > 5 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40);
      }
    }
  } finally { fs.rmSync(temp, { force: true }); }
}

class OwnerWords {
  #file; #now;

  constructor({ registryOptions = {}, now = () => new Date() } = {}) {
    this.#file = path.join(userStateDirectory(registryOptions), WORDS_BASENAME);
    this.#now = now;
  }

  // { answer, yes, chats }: by repository the mark of the newest words that may end a kept answer and a standing
  // yes, and by chat the repositories whose question it was shown. Throws where it cannot be read.
  #read() {
    let text;
    try { text = fs.readFileSync(this.#file, 'utf8'); } catch (error) {
      if (error.code === 'ENOENT') return { answer: {}, yes: {}, chats: {} };
      throw error;
    }
    const data = JSON.parse(text);
    if (data?.schema !== WORDS_SCHEMA || ![data.answer, data.yes, data.chats].every(map => map && typeof map === 'object' && !Array.isArray(map))) throw Object.assign(new Error('OWNER_WORDS_MALFORMED'), { code: 'OWNER_WORDS_MALFORMED' });
    return data;
  }

  // The marks an answer about this repository given now carries: { answer, yes }, or null where they cannot be
  // read, which matches nothing.
  marks(repositoryId) {
    try {
      const data = this.#read();
      const of = map => `${map[repositoryId] || ''}/${map[ANY] || ''}`;
      return { answer: of(data.answer), yes: of(data.yes) };
    } catch { return null; }
  }

  // Whether nothing the owner said since the marks `given` (marks) may end that 'answer' or 'yes'.
  stands(kind, repositoryId, given) {
    const now = this.marks(repositoryId);
    return Boolean(now) && typeof given?.[kind] === 'string' && given[kind] === now[kind];
  }

  // The owner's own message: `text` in chat `sessionId`, which was shown the question of `repositories` (by id);
  // `asked` where they asked for it there and were not shown it yet. A chat stays one that was shown it for a day,
  // also while its answer is being used. Throws where it cannot be saved.
  heard({ text, sessionId = null, repositories = [], asked = false }) {
    let data;
    // A damaged record is made anew: no mark given before matches it.
    try { data = this.#read(); } catch { data = { answer: {}, yes: {}, chats: {} }; }
    const at = this.#now().getTime();
    const chat = sessionId ? short(sessionId) : null;
    const known = data.chats[chat]?.at > at - DAY_MS ? data.chats[chat].repositories : [];
    const ids = [...new Set([...repositories, ...known])];
    const keys = [...ids, ...(asked || NAMES_IT.test(text) ? [ANY] : [])];
    if (!keys.length) return;
    const mark = crypto.randomBytes(8).toString('hex');
    for (const map of [data.answer, ...(MAY_SAY_NO.test(text) ? [data.yes] : [])]) for (const key of keys) map[key] = mark;
    if (chat && ids.length) data.chats[chat] = { repositories: ids, at };
    const chats = Object.entries(data.chats).filter(([, entry]) => entry.at > at - DAY_MS).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_CHATS);
    writeWhole(this.#file, { schema: WORDS_SCHEMA, answer: data.answer, yes: data.yes, chats: Object.fromEntries(chats) });
  }
}

// An owner's answer kept because a read it needs did not finish (owner decision INT-TK421-1775), one file per chat.
// It is used only by the run of the chat it was given in, only for exactly what that run was shown, within a day,
// only while it is their newest word (OwnerWords), and once.
class KeptAnswers {
  #folder; #words; #now;

  constructor({ registryOptions = {}, now = () => new Date() } = {}) {
    this.#folder = path.join(userStateDirectory(registryOptions), KEPT_FOLDER);
    this.#words = new OwnerWords({ registryOptions, now });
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
    this.#prune();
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

  // Removes files over a day old, with what a run that stopped halfway left.
  #prune() {
    let names = [];
    try { names = fs.readdirSync(this.#folder); } catch { return; }
    for (const name of names) {
      const file = path.join(this.#folder, name);
      try { if (fs.statSync(file).mtimeMs < this.#now().getTime() - DAY_MS) fs.rmSync(file, { force: true }); } catch { /* another run removed it */ }
    }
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

module.exports = Object.freeze({ KEPT_FOLDER, KeptAnswers, OwnerWords, WORDS_BASENAME });
