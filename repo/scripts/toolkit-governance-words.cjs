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
// saved at that moment (#1546 rows 178 and 220); and a C to remove toolkit ended an agreed settings fix as a "no" (row 182).

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const util = require('node:util');
const { answerIn, leavesOut, spelled } = require('./toolkit-governance-reading.cjs');
const { afterReminders, recordSoon } = require('./toolkit-message-sender.cjs');

const WORDS_FOLDER = 'governance-owner-words';
const KEPT_FOLDER = 'governance-kept-answers';
const DAY_MS = 24 * 60 * 60 * 1000;
// Words about every repository's governance question, said in a chat that was shown none.
const ANY = '*';
// The name remove toolkit's question goes by in place of a repository's id (toolkit-remove.cjs). It is about every
// governed repository, so words about any of them count for it too.
const REMOVE_QUESTION = 'toolkit-remove';
// What names a governance question in a chat that was shown none (#1546 row 177). A list never holds every way to say it:
// "stop Toolkit from changing my repository" names none of these, so there it is not heard (it is in a chat shown the
// question, where every message counts).
const NAMES_IT = /\b(?:governance|rulesets?|branch (?:protection|rules?)|programme file|instruction copies|settings?|answers?)\b/i;
// An app's own page or file of settings or answers names none where the message plainly reports it broken or builds it
// ("the settings page does not load"), and holds no word that may tell Toolkit to leave GitHub's, which is a page and a
// tab too ("leave the settings page alone"; PR 2218 G2 M1). Anything else counts: that costs one question, missing it writes.
const APP_PAGE = /\b(?:settings?|answers?)[ ./_-]?(?:(?:pages?|screens?|tabs?|panels?|menus?|dialogs?|buttons?|icons?)|(json|toml|ya?ml|[cm]?[jt]sx?|py|css|html))\b/gi;
const BROKEN = /\b(?:(?:do|does|did|is|are|was|were|will|can) ?(?:not|n't)|won't|can't) (?:load|open|work|show|render|save|fit|scroll|respond)(?:ing)?\b/gi;
const BUILDS = /\b(?:make|add|put|move|build|create|design|style|rename|typo|bug|blank|crash(?:es|ed)?)\b/i;
const GITHUBS = /\b(?:off|back|toolkit|github|repo|repository|branch)\b/i;
function namesIt(words) {
  const text = spelled(words);
  if (!NAMES_IT.test(text)) return false;
  if (NAMES_IT.test(text.replace(APP_PAGE, ' '))) return true;
  const rest = text.replace(BROKEN, ' '), file = [...text.matchAll(APP_PAGE)].every(match => match[1]);
  return leavesOut(rest) || GITHUBS.test(rest) || !(file || rest !== text || BUILDS.test(text));
}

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
  #folder; #seal; #lost; #now;

  // `folder` is Toolkit's private user state (toolkit-user-state.cjs userStateDirectory).
  constructor({ folder, now = () => new Date() }) {
    this.#folder = path.join(folder, WORDS_FOLDER);
    // Beside the folder, so it can still go where nothing in there can be written.
    this.#seal = path.join(folder, `${WORDS_FOLDER}.seal`);
    // Beside Toolkit's own folder (~/.ai-agent-toolkit): there only from words nothing in that folder could hold until the
    // next read (#settle).
    this.#lost = path.join(folder, '..', '..', `.toolkit-words-not-saved-${short(folder)}`);
    this.#now = now;
  }

  #file(kind, key) { return path.join(this.#folder, `${kind}-${key === ANY ? 'any' : short(key)}`); }

  #record(key, kind = 'said') {
    try { return fs.readFileSync(this.#file(kind, key), 'utf8'); } catch (error) {
      if (error.code === 'ENOENT') return '';
      throw error;
    }
  }

  // Removes the id every mark carries. Where nothing in Toolkit's folder can be changed, a note outside it has the next read
  // that can do so.
  #endMarks() {
    try { whileHeld(() => fs.rmSync(this.#seal, { force: true })); } catch { fs.writeFileSync(this.#lost, ''); }
  }
  #settle() {
    if (!fs.existsSync(this.#lost)) return;
    for (const file of [this.#seal, this.#lost]) whileHeld(() => fs.rmSync(file, { force: true }));
  }

  // The id every mark carries. Words that could not be saved remove it (#save), which works on a full disk too: no mark
  // given before then can be placed any more, so each answer under one is asked about. `make` starts a new one.
  #sealed(make = false) {
    this.#settle();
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

  #add(key, said, kind = 'said') {
    const file = this.#file(kind, key);
    if ((fs.statSync(file, { throwIfNoEntry: false })?.size || 0) > MAX_RECORD) writeWhole(file, this.#entry({ afresh: true }));
    whileHeld(() => fs.appendFileSync(file, `${JSON.stringify(said)}\n`, { mode: 0o600 }));
  }

  // Adds one message to the record of each of `keys`. `said` is { by, sender, answer, to, off }: the chat it was said in
  // (null for a terminal), what its words are read from, the reference of the question that chat had open, and whether
  // it kept governance on and says nothing more (keptOn). Throws where neither the words nor that they were said can be saved.
  #save(keys, said) {
    const entry = this.#entry(said);
    try { fs.mkdirSync(this.#folder, { recursive: true }); } catch { /* the writes below say so */ }
    // Where one repository's file cannot be written, the words count for every repository.
    try { keys.forEach(key => this.#add(key, entry)); } catch {
      try { this.#add(ANY, entry); } catch { this.#endMarks(); }
    }
  }

  // Whether words said now could still be saved, or end every mark. Where they could not, the owner may have said something
  // that left no trace yet, so nothing is known to be unsaid (#1546 row 186).
  #canSave() {
    const probe = path.join(path.dirname(this.#folder), `${WORDS_FOLDER}.probe`);
    try {
      for (const [file, flag] of [[this.#seal, 'r+'], [probe, 'w']]) whileHeld(() => fs.closeSync(fs.openSync(file, flag, 0o600)));
      whileHeld(() => fs.rmSync(probe, { force: true }));
      return true;
    } catch { return false; }
  }

  // What an answer about this repository wrote, kept the same way (toolkit-governance-written.cjs): adds `value` and gives its
  // id. One that starts a write (`does`) and cannot be kept ends every mark, so no answer given before it is told that nothing
  // was written.
  note(repositoryId, value) {
    const entry = this.#entry(value);
    try {
      fs.mkdirSync(this.#folder, { recursive: true });
      this.#add(repositoryId, entry, 'wrote');
    } catch (error) {
      if (!value.does) throw error;
      this.#endMarks();
    }
    return entry.id;
  }

  // Those notes, and whether they are all there were since `mark` was given: { notes, sure }.
  notes(repositoryId, mark) {
    let notes = [];
    try {
      notes = OwnerWords.#entries(this.#record(repositoryId, 'wrote'));
      return { notes, sure: this.#sealed() === String(mark).split('/')[3] };
    } catch { return { notes, sure: false }; }
  }

  // The mark an answer about this repository given now carries, or null where it cannot be read. It covers remove
  // toolkit's record too, which says what was said before it there.
  mark(repositoryId) {
    try { return [...[repositoryId, ANY, REMOVE_QUESTION].map(key => OwnerWords.#mark(this.#record(key))), this.#sealed(true)].join('/'); } catch { return null; }
  }

  // What the owner said after `mark` that may bear on an answer about this repository, the oldest first, as
  // [{ id, text, by, here, to, off, sender, answer }], `text` null where the words cannot be read back and `here` whether
  // they were said in chat `sessionId`; null where that cannot be told at all.
  since(repositoryId, mark, sessionId = null) {
    const entries = this.#canSave() ? this.#after(repositoryId, mark) : null;
    if (!entries || entries.length > MAX_READ) return null;
    // A message that kept governance on is also on the record as it was heard: it is the one message.
    const twice = entry => entries.some(other => (entry.off ? false : entry.of ? other.id === entry.of : other.off && other.of === entry.id));
    return entries.filter(entry => !twice(entry))
      .map(entry => ({ ...entry, here: Boolean(sessionId) && entry.by === short(sessionId), text: this.#read(entry.sender, entry.answer) })).filter(({ text }) => text !== undefined);
  }

  // The words of one message: undefined where the app's own record of it shows the owner did not send it, null where
  // they cannot be read back.
  #read(sender, answer) {
    const record = sender ? recordSoon(sender, this.#now().getTime()) : null;
    if (!record?.own) return answer;
    return record.name === 'other' ? undefined : plainWords(afterReminders(record.text) ?? record.text);
  }

  // The whole text of the owner's message `sender` points to, or null where it cannot be read back.
  whole(sender) {
    const record = sender ? recordSoon(sender, this.#now().getTime()) : null;
    return record?.own && record.name !== 'other' ? afterReminders(record.text) ?? record.text : null;
  }

  // The message `sender` points to as it was heard, or, for an app that gives no pointer, the last one of chat
  // `sessionId`; null where neither is on the record.
  #heard(sender, sessionId) {
    try {
      const said = [REMOVE_QUESTION, ANY].flatMap(key => OwnerWords.#entries(this.#record(key)));
      return said.filter(entry => (sender ? util.isDeepStrictEqual(sender, entry.sender) : sessionId && entry.by === short(sessionId))).sort((a, b) => a.at - b.at).at(-1) ?? null;
    } catch { return null; }
  }

  static #entries(record) { return record.split('\n').filter(Boolean).map(line => JSON.parse(line)); }

  #after(repositoryId, mark) {
    const marks = typeof mark === 'string' ? mark.split('/') : [];
    if (marks.length !== 4) return null;
    try {
      if (this.#sealed() !== marks[3]) return null;
      const before = new Set();
      const [said, any] = [repositoryId, ANY, REMOVE_QUESTION].map((key, index) => {
        const record = this.#record(key), given = marks[index] ? Number.parseInt(marks[index], 10) : 0;
        if (OwnerWords.#mark(record.slice(0, given)) !== marks[index]) throw new Error('not the record the mark was read from');
        for (const { id } of OwnerWords.#entries(record.slice(0, given))) before.add(id);
        return OwnerWords.#entries(record.slice(given));
      });
      // A message said before the mark stays before it, however late the command that kept governance on noted it (#1546
      // row 190).
      const entries = [...said, ...any].filter(({ of }) => !before.has(of));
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
    const keys = asked || ids.includes(ANY) || namesIt(text) ? [ANY] : ids.length ? [...new Set([...ids, REMOVE_QUESTION])] : ids;
    if (!keys.length) return;
    this.#save(keys, { by: sessionId ? short(sessionId) : null, sender, answer: answerIn(text), to });
    if (sessionId) this.shown(sessionId, repositories);
  }

  // The owner's message `sender` points to, in chat `sessionId`, kept governance on for `repositories` (remove toolkit).
  // Where `only(text)` says it is nothing but that answer, it ends a turn-off of each and nothing else. With more in it, or
  // where it cannot be read back, it stays the owner's newer words about each: a C that also said no to the settings fix
  // once hid that no (PR 2218 G2 H1).
  keptOn({ sender = null, sessionId = null }, repositories, only) {
    if (!repositories.length) return;
    const heard = this.#heard(sender, sessionId), text = sender ? this.whole(sender) : heard?.answer ?? null, off = text !== null && only(text);
    // In the order it was said, as the message it is (`of`).
    this.#save(repositories, { by: null, sender, answer: off ? answerIn(text) : null, to: REMOVE_QUESTION, ...(heard ? { of: heard.id, at: heard.at } : {}), ...(off ? { off } : {}) });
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

module.exports = Object.freeze({ KeptAnswers, OwnerWords, REMOVE_QUESTION, plainWords });
