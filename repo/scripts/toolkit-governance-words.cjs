'use strict';

// What the owner said, in their own words, where it may bear on a governance answer of theirs (#1546). OwnerWords
// is the one record of it: the prompt check tells it every own message in a chat that was shown the question (and the
// governance command each answer typed in a terminal), each answer carries the mark that stood when it was given, and
// `since` gives what they said after that mark. Whether an answer may still be used is decided from it in one place,
// in front of every write (toolkit-governance-later-words.cjs). KeptAnswers holds an answer that waits: for a read
// that ran out of time, or for the owner to say whether it still goes ahead.
//
// The owner's words themselves are never stored: a record holds the pointer to the message in the app's own transcript
// (toolkit-message-sender.cjs), read back when an answer is checked, and a plain answer to a question of Toolkit's (1B,
// A, no) as it is. Words with neither, as from an app that gives no pointer, are known to have been said, not what.
// Beside them it holds which question the chat had open (`to`): an A means something else on each question.
//
// The failures this prevents: a kept 1A, and one used at once, wrote a ruleset after the owner's 1B in the same
// chat, after their 1B in another chat, and after "cancel that" (PR 2205 G2 H1 and H2); after words that could not be
// saved at that moment (#1546 row 178); and a C to remove toolkit ended an agreed settings fix as a "no" (row 182).

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const util = require('node:util');
const { afterReminders, recordSoon } = require('./toolkit-message-sender.cjs');

const WORDS_FOLDER = 'governance-owner-words';
const KEPT_FOLDER = 'governance-kept-answers';
const DAY_MS = 24 * 60 * 60 * 1000;
// Words about every repository's governance question, said in a chat that was shown none.
const ANY = '*';
// The name remove toolkit's question goes by in place of a repository's id (toolkit-remove.cjs). It is about every
// governed repository, so words about any of them count for it too.
const REMOVE_QUESTION = 'toolkit-remove';
// What names a governance question in a chat that was shown none (#1546 row 177). Settings and answers count by
// themselves, but not an app's own page or file of them ("the settings page does not load"), unless it is GitHub's or
// the repository's. A list never holds every way to say it: "stop Toolkit from changing my repository" names none of
// these, so there it is not heard (it is in a chat shown the question, where every message counts).
const NAMES_IT = /\b(?:governance|rulesets?|branch (?:protection|rules?)|programme file|instruction copies|(?:github|repo|repository|branch)(?:'s)? settings?|(?:settings?|answers?)(?![ ./_-]?(?:pages?|screens?|tabs?|panels?|menus?|dialogs?|buttons?|icons?|json|toml|ya?ml|[cm]?[jt]sx?|py|css|html)\b))\b/i;
const MAX_WORDS = 200;
// A record past this starts afresh, so it never grows without end; an answer given before that is asked about once.
const MAX_RECORD = 64 * 1024;
// How many messages are read back from the transcripts for one check; with more, what was said is not known.
const MAX_READ = 12;
// The words as they are read and quoted back: on one line, cut short, with anything that could be a key or a token
// left out.
const plainWords = text => {
  const line = String(text).replace(/[\s\p{C}]+/gu, ' ').trim().replace(/[\w+/=.-]{24,}/g, '[...]');
  return line.length > MAX_WORDS ? `${line.slice(0, MAX_WORDS)}...` : line;
};
// A plain answer to a question of Toolkit's, also as a tap on a card that put one gives it, or null for any other words.
const CARD = /^"(?:\d\. )?(?:Question: )?(?:Still go ahead|Fix the drifted GitHub settings|Bring the programme file up to date)\?": /;
const answerIn = text => {
  const said = String(text).trim().replace(CARD, '');
  return /^(?:(?:\d{1,2}(?:\.\d{1,2})?[ .:]*)?[a-e]|yes|no)(?:[ ,]+\d{1,2}(?:\.\d{1,2})?[ .:]*[a-e])*[.!]*$|^[ab]\. (?:yes|no)$/i.test(said) ? said : null;
};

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

// One small file per repository, only ever added to, so two chats that speak at once never lose one another's
// words; a mark is how long that file is and the id of what was added last.
class OwnerWords {
  #folder; #seal; #now;

  // `folder` is Toolkit's private user state (toolkit-user-state.cjs userStateDirectory).
  constructor({ folder, now = () => new Date() }) {
    this.#folder = path.join(folder, WORDS_FOLDER);
    // Beside the folder, so it can still go where nothing in there can be written.
    this.#seal = path.join(folder, `${WORDS_FOLDER}.seal`);
    this.#now = now;
  }

  #file(kind, key) { return path.join(this.#folder, `${kind}-${key === ANY ? 'any' : short(key)}`); }

  #record(key) {
    try { return fs.readFileSync(this.#file('said', key), 'utf8'); } catch (error) {
      if (error.code === 'ENOENT') return '';
      throw error;
    }
  }

  // The id every mark carries. Words that could not be saved remove it (#save), which works on a full disk too: no mark
  // given before then can be placed any more, so each answer under one is asked about. `make` starts a new one.
  #sealed(make = false) {
    const read = () => {
      try { return JSON.parse(fs.readFileSync(this.#seal, 'utf8')); } catch (error) {
        if (error.code && error.code !== 'ENOENT') throw error;
        return null;
      }
    };
    if (make && read() === null) writeWhole(this.#seal, crypto.randomBytes(4).toString('hex'));
    const id = read();
    if (typeof id !== 'string') throw new Error('no seal');
    return id;
  }

  static #mark(record) { return record ? `${record.length}:${record.slice(-11, -3)}` : ''; }

  #entry(value) { return { at: this.#now().getTime(), ...value, id: crypto.randomBytes(4).toString('hex') }; }

  #add(key, said) {
    const file = this.#file('said', key);
    if ((fs.statSync(file, { throwIfNoEntry: false })?.size || 0) > MAX_RECORD) writeWhole(file, this.#entry({ afresh: true }));
    whileHeld(() => fs.appendFileSync(file, `${JSON.stringify(said)}\n`, { mode: 0o600 }));
  }

  // Adds one message to the record of each of `keys`. `said` is { by, sender, answer, to, off }: the chat it was said in
  // (null for a terminal), what its words are read from, the reference of the question that chat had open, and whether
  // it only kept governance on (keptOn). Throws where neither the words nor that they were said can be saved.
  #save(keys, said) {
    const entry = this.#entry(said);
    try { fs.mkdirSync(this.#folder, { recursive: true }); } catch { /* the writes below say so */ }
    // Where one repository's file cannot be written, the words count for every repository.
    try { keys.forEach(key => this.#add(key, entry)); } catch {
      try { this.#add(ANY, entry); } catch { whileHeld(() => fs.rmSync(this.#seal, { force: true })); }
    }
  }

  // The mark an answer about this repository given now carries, or null where it cannot be read.
  mark(repositoryId) {
    try { return [...[repositoryId, ANY].map(key => OwnerWords.#mark(this.#record(key))), this.#sealed(true)].join('/'); } catch { return null; }
  }

  // What the owner said after `mark` that may bear on an answer about this repository, the oldest first, as
  // [{ id, text, by, here, to, off, sender, answer }], `text` null where the words cannot be read back and `here` whether
  // they were said in chat `sessionId`; null where that cannot be told at all.
  since(repositoryId, mark, sessionId = null) {
    const entries = this.#after(repositoryId, mark);
    if (!entries || entries.length > MAX_READ) return null;
    // The message that kept governance on is also on the record as it was heard: it is the one message.
    const kept = entries.filter(({ off, sender }) => off && sender);
    return entries.filter(entry => entry.off || !kept.some(({ sender }) => util.isDeepStrictEqual(sender, entry.sender)))
      .map(entry => ({ ...entry, here: Boolean(sessionId) && entry.by === short(sessionId), text: this.#read(entry.sender, entry.answer) })).filter(({ text }) => text !== undefined);
  }

  // The words of one message: undefined where the app's own record of it shows the owner did not send it, null where
  // they cannot be read back.
  #read(sender, answer) {
    const record = sender ? recordSoon(sender, this.#now().getTime()) : null;
    if (!record?.own) return answer;
    return record.name === 'other' ? undefined : plainWords(afterReminders(record.text) ?? record.text);
  }

  #after(repositoryId, mark) {
    const marks = typeof mark === 'string' ? mark.split('/') : [];
    if (marks.length !== 3) return null;
    try {
      if (this.#sealed() !== marks[2]) return null;
      const entries = [repositoryId, ANY].flatMap((key, index) => {
        const record = this.#record(key), given = marks[index] ? Number.parseInt(marks[index], 10) : 0;
        if (OwnerWords.#mark(record.slice(0, given)) !== marks[index]) throw new Error('not the record the mark was read from');
        return record.slice(given).split('\n').filter(Boolean).map(line => JSON.parse(line));
      });
      return entries.some(entry => entry.afresh) ? null : entries.sort((a, b) => a.at - b.at);
    } catch { return null; }
  }

  // The same between a question (`asked`, its mark) and the reply chat `sessionId` then gave (`mark`, its ticket's),
  // without that reply, which its ticket reads.
  between(repositoryId, asked, mark, sessionId) {
    const all = this.since(repositoryId, asked), after = this.since(repositoryId, mark);
    if (!all || !after) return null;
    const before = all.filter(entry => !after.some(({ id }) => id === entry.id));
    const reply = before.findLastIndex(({ by }) => by === short(sessionId));
    return before.filter((_entry, index) => index !== reply);
  }

  // The repositories whose question chat `sessionId` was shown in the last day, also while its answer is being used.
  #shownTo(sessionId) {
    try {
      const { at, repositories } = JSON.parse(fs.readFileSync(this.#file('chat', sessionId), 'utf8'));
      return at > this.#now().getTime() - DAY_MS ? repositories : [];
    } catch (error) { return error.code === 'ENOENT' ? [] : [ANY]; }
  }

  // Notes that chat `sessionId` was shown the question of `repositories` (by id), or a line that names it.
  shown(sessionId, repositories) {
    const ids = [...new Set([...repositories, ...this.#shownTo(sessionId)])];
    if (!ids.length) return;
    prune(this.#folder, /^chat-/, this.#now().getTime());
    writeWhole(this.#file('chat', sessionId), { at: this.#now().getTime(), repositories: ids });
  }

  // The owner's own message: `text` in chat `sessionId`, which was shown the question of `repositories`, and `sender`,
  // the pointer to it; `asked` where they asked for it there and were not shown it yet, and `to` the reference of the
  // question open there. Throws where it cannot be saved.
  heard({ text, sender = null, sessionId = null, repositories = [], asked = false, to = null }) {
    const ids = [...new Set([...repositories, ...(sessionId ? this.#shownTo(sessionId) : [])])];
    const keys = asked || ids.includes(ANY) || NAMES_IT.test(text) ? [ANY] : ids.length ? [...new Set([...ids, REMOVE_QUESTION])] : ids;
    if (!keys.length) return;
    this.#save(keys, { by: sessionId ? short(sessionId) : null, sender, answer: answerIn(text), to });
    if (sessionId) this.shown(sessionId, repositories);
  }

  // The owner's message `said` ({ sender, answer }) kept governance on for `repositories` (remove toolkit): words of theirs
  // about each, which end a turn-off of it and nothing else.
  keptOn({ sender = null, answer = null }, repositories) {
    if (repositories.length) this.#save(repositories, { by: null, sender, answer: answerIn(answer ?? ''), to: REMOVE_QUESTION, off: true });
  }
}

// An owner's answer that waits, one file per chat: for a read it needs that did not finish (owner decision
// INT-TK421-1775), or for their word on whether it still goes ahead. It is used only by the run of the chat it was
// given in, only for exactly what that run was shown, within a day, and once.
class KeptAnswers {
  #folder; #now;

  constructor({ folder, now = () => new Date() }) {
    this.#folder = path.join(folder, KEPT_FOLDER);
    this.#now = now;
  }

  #file(sessionId) { return path.join(this.#folder, `${short(sessionId)}.json`); }

  #entry(file) {
    let entry;
    try { entry = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
    return entry && typeof entry.answer === 'string' && typeof entry.epoch === 'string' && Date.parse(entry.at) > this.#now().getTime() - DAY_MS ? entry : null;
  }

  // `entry` is the spent ticket's (BankTickets.take): what the answer answers, and the mark it was given under.
  keep(sessionId, entry, answer) {
    // With what a run that stopped halfway left.
    prune(this.#folder, /./, this.#now().getTime());
    writeWhole(this.#file(sessionId), { ...entry, answer: String(answer).slice(0, 400), at: this.#now().toISOString(), id: crypto.randomBytes(8).toString('hex') });
  }

  // The answer kept for this run and repository, or null.
  of(sessionId, epoch, repositoryId) {
    const entry = this.#entry(this.#file(sessionId));
    return entry && entry.epoch === epoch && entry.repository_id === repositoryId ? entry : null;
  }

  // Takes the kept answer off the record for this one run, or null where it is gone, another run has it or it
  // cannot be taken. Only one run can make the claim file: on Windows two renames of one file can both succeed (PR
  // 2205 G2 L2). It goes only once the answer itself is gone.
  claim(sessionId, epoch, repositoryId) {
    const file = this.#file(sessionId), entry = this.of(sessionId, epoch, repositoryId);
    if (!entry) return null;
    const claim = `${file}.claim-${entry.id}`;
    try {
      fs.closeSync(fs.openSync(claim, 'wx', 0o600));
      const still = this.of(sessionId, epoch, repositoryId);
      if (still?.id === entry.id) whileHeld(() => fs.rmSync(file));
      fs.rmSync(claim, { force: true });
      return still?.id === entry.id ? entry : null;
    } catch { return null; }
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

module.exports = Object.freeze({ KeptAnswers, OwnerWords, REMOVE_QUESTION, answerIn });
