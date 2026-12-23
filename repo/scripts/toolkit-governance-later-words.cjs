'use strict';

// The one check in front of every write made under an owner's governance answer (#1546; PR 2205 G2 H2 and M3 to M5):
// whether the answer is used at once, was kept for a later read, or is a yes that still stands
// (toolkit-governance-standing.cjs). LaterWords reads what the owner said after the answer (toolkit-governance-words.cjs):
//   - nothing, or only that same answer again: the write goes on;
//   - a clear no to it (1B): nothing is written and nothing is asked;
//   - anything else: Toolkit neither writes nor drops the answer. It asks once, quoting both, and the answer waits.
// The answer's own message counts too: an agent puts "1A, but leave the rulesets alone" as 1A, so a message that holds a
// plain answer and more words is asked about, quoted whole (saysMore; PR 2218). Putting that question is never its answer:
// only the owner's yes to it (replied, `confirmed`) lets the answer go on, whatever runs or can be read meanwhile. How a
// message is read, as a plain answer or as more than one, is toolkit-governance-reading.cjs's alone.
// No list of phrases decides it: one let "forget it" through and ended an answer on "thanks" at the same time. A letter or
// a plain yes or no counts only for the question it was typed to: A is Turn off all on one and Keep on on another (#1546
// row 181). Keeping governance on in remove toolkit bears on a turn-off alone (row 182).
// AnswerCheck runs an answer's work under it, and the work's writers call beforeWrite: the words are read once more
// just before the first write, since they can arrive while GitHub is being read. Every command that spends an answer
// goes through it: toolkit-governance.cjs, its migrate (OwnerEnter) and remove toolkit's turn-off (toolkit-remove.cjs).

const util = require('node:util');
const { ownerFormat } = require('./toolkit-owner-format.cjs');
const { AnswerError } = require('./toolkit-governance-journey.cjs');
const { REFERENCE_PREFIX } = require('./toolkit-governance-replies.cjs');
const { STANDS, YESES, yesIn } = require('./toolkit-governance-standing.cjs');
const { answerIn, plainAnswer, saysMore } = require('./toolkit-governance-reading.cjs');
const { parseChange } = require('./toolkit-governance-summary.cjs');
const { REMOVE_QUESTION, plainWords } = require('./toolkit-governance-words.cjs');
const { WrittenAnswers, doesOf } = require('./toolkit-governance-written.cjs');

// What a parsed answer (toolkit-governance-summary.cjs parseChange, toolkit-governance-journey.cjs parseStep) says
// where it says no.
const NO = new Set(['no', 'later', 'none', 'keep']);
// An answer that writes nothing needs no check: a no, a row kept as it is, the store's pointer to the controller, and
// turn off governance, which only shows its own card. Keep is checked: on a turn-off whose pull request was closed it
// puts Toolkit's rulesets back.
const writes = chosen => !Object.values(chosen).some(value => value !== 'keep' && NO.has(value)) && !chosen.kept && !chosen.changeStore && chosen.governance !== 'off';
// What a turn-off recorded earlier (or the owner's own `disable`) is checked as. A letter means something else on each
// turn-off card, so none said since counts as the same answer: the card asks again.
const noAnswer = () => { throw new AnswerError('said since'); };
const SAID_OFF = Object.freeze({ chosen: Object.freeze({ value: 'off' }), parse: noAnswer, first: 'turn off governance', to: Object.freeze([]) });
// Whether an answer (`chosen`) turns governance off, here or for the repositories remove toolkit lists.
const turnsOff = chosen => chosen.value === 'off' || Object.hasOwn(chosen, 'turnOff');
// Whether an answer is a yes to a yes or no question, a setup step's too: beside one, any words the reading does not know ask.
const isYes = chosen => yesIn(chosen) !== null || ['yes', 'on'].includes(chosen.value);
const SHOWN = 80;
const listed = names => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]);

// The owner's words in quotes, as plain text; null is a message whose words cannot be read back. More than three: the
// first two, how many more, and the last.
function quoted(said) {
  const quote = text => text === null ? 'a message Toolkit could not read back' : `"${(text.length > SHOWN ? `${text.slice(0, SHOWN).trimEnd()}...` : text).replace(/"/g, '\'').replace(/[\\*_`<]/g, '\\$&')}"`;
  const quotes = [...new Set(said.map(quote))], more = quotes.length - 3;
  return listed(more > 0 ? [...quotes.slice(0, 2), `${more} more ${more === 1 ? 'message' : 'messages'}`, `last ${quotes.at(-1)}`] : quotes);
}

// Thrown where the owner said more: { no, first, said, from, alone }, `first` the answer as it is quoted and `said` the words
// after it, null where they could not be read back; `no` where they are a clear no, `from` then that message's entry.
// `alone` is the answer without the rest of its own message, where that says more.
class SaidMore extends Error {
  constructor(more) {
    super('the owner said more after this answer');
    this.more = more;
  }
}

// What the owner said after one answer: `mark` it was given under, `chosen` as it was parsed, `parse` the reader of
// the question it answers, `first` how it is quoted, and `to` the references of that question. `asked` is the reference
// of the question whether it still goes ahead, where that was put (a plain A or B answers it), and `confirmed` the one of
// those they said yes to; `waits` says a question about it was put, in any chat, and is not answered yet. `chat` is the chat it
// was given in, `stands` whether it is a yes that stands, and `sender` the pointer to its own message.
class LaterWords {
  #since; #chosen; #parse; #first; #asked; #to; #stands; #own; #waits; #writing = false;

  constructor({ words, repositoryId, mark, chosen, parse, first, to, asked = null, confirmed = null, waits = Boolean(asked) && confirmed !== asked, chat = null, stands = false, sender = null }) {
    this.#since = () => words.since(repositoryId, mark, chat)?.filter(({ off }) => !off || turnsOff(chosen)) ?? null;
    this.#chosen = LaterWords.#meant(chosen);
    this.#parse = parse;
    this.#first = first;
    this.#asked = Boolean(asked);
    this.#to = to;
    this.#stands = stands;
    // Once they said yes to the question, that covers the rest of their message too. Until then it waits for them.
    this.#own = () => (asked && confirmed === asked ? null : words.whole(sender));
    this.#waits = waits;
  }

  // The owner's own wording beside a value (the live lanes) is no part of what they chose.
  static #meant({ said: _said, ...meant }) { return meant; }

  // 'same' (this answer again, or a yes), 'no' (a no to all of it) or 'unclear'. A plain answer said where another
  // question was open, politely put or not, is neither: what it means there is not known here. It takes a yes that stands back only where it
  // reads as a no. Where no question was open, only the chat the answer was given in can say it again.
  #bears({ text, to, here, off }) {
    if (text === null || off) return 'unclear';
    const bears = this.#reads(text);
    if (bears === 'unclear' || (answerIn(text) ?? answerIn(plainAnswer(text).answer)) === null || (to ? this.#to.includes(to) : here)) return bears;
    return bears === 'same' ? (this.#stands ? 'same' : 'unclear') : to ? 'unclear' : 'no';
  }

  // The same from the words alone. A yes to another item takes nothing back; a no to one might, since the numbers of the
  // questions change.
  #reads(text) {
    const still = this.#asked ? stillAnswer(text, this.#first, yesIn(this.#chosen)) : null;
    if (still) return still === 'yes' ? 'same' : 'no';
    let meant;
    try { meant = LaterWords.#meant(this.#parse(text)); } catch (error) {
      if (!(error instanceof AnswerError)) throw error;
      return /^y(?:es)?[.!]*$/i.test(text) ? 'same' : 'unclear';
    }
    const keys = Object.keys(this.#chosen);
    if (util.isDeepStrictEqual(meant, this.#chosen) || Object.entries(meant).every(([key, value]) => !keys.includes(key) && ['yes', true].includes(value))) return 'same';
    return keys.every(key => NO.has(meant[key])) ? 'no' : 'unclear';
  }

  // Whether `text` is this very answer, or a plain yes.
  #means(text) {
    try { return util.isDeepStrictEqual(LaterWords.#meant(this.#parse(text)), this.#chosen); } catch (error) {
      if (!(error instanceof AnswerError)) throw error;
      return /^y(?:es)?$/i.test(text);
    }
  }

  // { no, first, said } (SaidMore), or null where the answer still goes.
  more() {
    const said = this.#since(), own = this.#own(), alone = own !== null && saysMore(own, text => this.#means(text), isYes(this.#chosen)) ? this.#first : null;
    const first = alone ? quoted([plainWords(own)]) : this.#first;
    if (said === null) return { no: false, first, said: null, alone };
    const bears = said.map(entry => this.#bears(entry)), no = bears.lastIndexOf('no');
    if (no >= 0 && !bears.includes('same', no)) return { no: true, first, said: [said[no].text], from: said[no] };
    // A yes after a no is as unclear as any other words.
    const unclear = said.filter((_entry, index) => bears[index] !== 'same' || (no >= 0 && index > no));
    return unclear.length || alone || this.#waits ? { no: false, first, said: unclear.map(({ text }) => text), alone } : null;
  }

  check() {
    const more = this.more();
    if (more) throw new SaidMore(more);
  }

  // True in front of the first write alone.
  beforeWrite() {
    if (this.#writing) return false;
    this.check();
    this.#writing = true;
    return true;
  }
}

// The owner's Enter in their own terminal that covers several repositories (migrate), given when this is made: `first` is
// how it is quoted, `ids` the repositories. mayWrite is called in front of each repository's writes. Any words since are
// asked about there, once for all that is left; a no to that ends it.
class OwnerEnter {
  #words; #ids; #first; #confirm; #print; #marks; #wrote = false; #over = false;

  constructor({ words, ids, first, confirm, print }) {
    this.#words = words;
    this.#ids = ids;
    this.#first = first;
    this.#confirm = confirm;
    this.#print = print;
    this.#entered();
  }

  #entered() { this.#marks = new Map(this.#ids.map(id => [id, this.#words.mark(id)])); }

  async mayWrite(id) {
    if (this.#over) return false;
    const more = new LaterWords({ words: this.#words, repositoryId: id, mark: this.#marks.get(id), chosen: { value: 'yes' }, parse: noAnswer, first: this.#first, to: [] }).more();
    if (more) {
      this.#print([`${then(more)} ${nothingLine({ part: this.#wrote })}`]);
      this.#over = await this.#confirm(`go on with ${this.#wrote ? 'the rest of ' : ''}these changes`) !== true;
      if (this.#over) return false;
      this.#entered();
    }
    this.#wrote = true;
    return true;
  }
}

// The same for several yeses that stand, as one.
const together = mores => ({ no: false, first: listed(mores.map(({ first }) => first)), said: mores.some(({ said }) => said === null) ? null : mores.map(({ said }) => said).sort((a, b) => b.length - a.length)[0] });

const then = ({ first, said }) => `You said ${first}${said ? (said.length ? `, then: ${quoted(said)}` : '') : ', and Toolkit cannot tell whether you wrote more since'}.`;
// What was written: where part of the work was done before the words came (`more.part`), only the rest was stopped.
const nothing = ({ part }) => (part ? 'nothing more' : 'nothing');
const nothingLine = more => `${more.part ? 'Nothing more' : 'Nothing'} was written.`;
// After a clear no.
const noLine = more => `${then(more)} Your newest word is no, so ${nothing(more)} was written.`;
// Where nothing can be asked: in the owner's own terminal, or in a chat nothing can be noted for.
const unsureLine = (more, next) => `${then(more)} ${nothingLine(more)} ${next}`;
// The one question: `what` the answer does, where that is not plain from the answer itself. It says what to answer, since
// other words beside a yes may have it asked again.
const stillLines = (more, what = null) => [`${then(more)} ${nothingLine(more)}`, 'Answer with a plain A or B: with other words beside it, Toolkit may have to ask again.', '', ...ownerFormat.questionLines({ text: 'Still go ahead?', choices: [
  { label: 'Yes', reason: more.alone ? `Toolkit goes on with ${what || more.alone} as it was put to you, whatever else you wrote.` : `Toolkit does what you said first${what ? `: ${what}` : ` (${more.first})`}.` },
  { label: 'No', reason: 'nothing is written, and Toolkit asks about it again next time.' },
] })];

// The reply to that question about `answer`, a yes of `kind` (yesIn) where it is one: 'yes' (the same answer again, or
// what it does, too), 'no', or null for anything else, such as a yes and a no in one.
function stillAnswer(reply, answer, kind = null) {
  const plain = text => text.trim().replace(/[.!]+$/, '').toLowerCase(), { answer: left, agrees } = plainAnswer(reply), said = plain(left);
  if (/^(?:1 ?\.? ?)?b(?:\W+no)?$|^no?$/.test(said)) return agrees ? null : 'no';
  return /^(?:1 ?\.? ?)?a$|^yes$/.test(said) || [said, plain(reply)].includes(plain(answer)) || (kind && names(agrees ? left.replace(/^and /i, '') : left, kind)) ? 'yes' : null;
}
// Whether `text` names what a yes of `kind` does ("fix the settings").
function names(text, kind) {
  try { return yesIn(parseChange(text, { fix: kind === 'settings', update: kind === 'update', copies: kind === 'copies' })) === kind; } catch (error) {
    if (!(error instanceof AnswerError)) throw error;
    return false;
  }
}

// Whether `text` is an answer to the question or table `view` shows.
function placed(view, text) {
  if (!view.parse) return false;
  try { view.parse(text.replace(REFERENCE_PREFIX, '')); return true; } catch (error) {
    if (!(error instanceof AnswerError)) throw error;
    return false;
  }
}

// The check itself, for one run of the governance command: `replies` is this chat's side (ChatReplies), `yes(state)` the
// owner's yeses that stand (StandingYes), `print(lines)` shows the owner lines, and `expected(error)` says whether a
// refusal's own message is for the owner. `yes` and `expected` are left out where no answer stands (toolkit-remove.cjs).
class AnswerCheck {
  #replies; #yes; #print; #expected; #written; #current = null; #told = [];
  // Whether this run ended with the question (ask), for its Agents line.
  asking = false;

  constructor({ replies, yes = null, print, expected = null }) {
    this.#replies = replies;
    this.#yes = yes;
    this.#print = lines => print(lines.map(line => this.say(line)));
    this.#expected = expected;
    this.#written = new WrittenAnswers({ words: replies.words, session: replies.session });
  }

  // Does `work` under `answer` (LaterWords): { result }, or { more } where the owner said more before its first write.
  // Then the yes the work may have just saved goes too; one that stood before it (`stands`) goes only on a no.
  // A turn-off is noted for its repository (`state.off` where the answer covers several) and for remove toolkit's question,
  // so an answer in either place is told of it.
  async under(state, { stands = false, step = null, ...answer }, work) {
    const does = doesOf(answer.chosen, step), off = state.off || (does[0] === 'off' ? state : null);
    const notes = () => (off ? this.#written.started([off.repository_id, REMOVE_QUESTION], ['off', `off ${off.repository}`]) : this.#written.started([state.repository_id], does));
    const later = writes(answer.chosen) ? new LaterWords({ words: this.#replies.words, repositoryId: state.repository_id, chat: this.#replies.session, stands, ...answer }) : null;
    try {
      later?.check();
      this.#current = later && { later, ended: null, noted: false, shown: false, started: notes };
      return { result: await work() };
    } catch (error) {
      if (!(error instanceof SaidMore)) throw error;
      const kind = yesIn(answer.chosen);
      if (kind && (!stands || error.more.no)) this.#yes(state).spend(kind);
      return { more: error.more };
    } finally {
      if (this.#current?.ended && !this.#current.noted) this.#current.ended({ over: true });
      this.#current = null;
    }
  }

  // Called by every writer just before it writes, outside any catch of its own. Work no answer stands for (a finish
  // after the owner's merge) has nothing to check.
  beforeWrite() {
    if (this.#current?.later.beforeWrite() || this.#current?.shown) Object.assign(this.#current, { ended: this.#current.started(), noted: false, shown: false });
  }

  // A table is read now, to show next (ChatReplies.reading): it shows what this answer wrote so far, so that has ended, and
  // is not told again to the answer to that table. The failure this prevents: every setup card's answer told that the card
  // before it "started writing".
  reads(state) {
    if (this.#current?.ended && !this.#current.noted) {
      this.#current.ended({ over: true });
      Object.assign(this.#current, { noted: true, shown: true });
    }
    this.#replies.reading(state.repository_id, { table: true });
  }

  // Notes what that answer wrote (toolkit-governance-written.cjs WROTE), null where it ended with nothing written.
  wrote(what) {
    if (!this.#current?.ended) return;
    this.#current.ended(what);
    this.#current.noted = true;
  }

  // Says what the owner's answers wrote since what `entry` answers was read (`entry.read`, ChatReplies.reading), each once,
  // before anything else is said to that answer. `leadOf` gives how it starts, from what they did (doesOf). Gives what they
  // did, or null where there was nothing to say.
  tell(state, entry, leadOf = () => 'Since Toolkit showed it') {
    const now = this.#replies.reading(state.repository_id), did = [];
    const lines = this.#written.lines(state.repository_id, entry.read || { at: entry.at }, does => { did.push(...does); return leadOf(does); });
    entry.read = now;
    if (!lines.length) return null;
    this.#told = lines;
    this.#print([...lines, '']);
    return did;
  }

  // The same for the owner's yeses that stand (`kinds`), since they gave them, then `lines` about them.
  tellStanding(state, kinds, lines = []) {
    const given = kinds.map(kind => this.#yes(state).given(kind)).filter(Boolean).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    if (given.length) this.tell(state, { read: given[0] }, () => 'Since you said yes');
    if (lines.length) this.#print(lines);
  }

  // What this run told of (tell), [] where nothing.
  get told() { return this.#told; }

  // `text` as this run may say it. Once it told of a write, nothing after reads as if there was none: every line a
  // governance command prints goes through here. The failure this prevents: "What was written: ..." followed by "so the answer was
  // not used and nothing was written".
  say(text) {
    if (!this.#told.length) return text;
    return text.replace(/\b([Nn])othing (?=(?:was (?:written|changed|made|turned off|prepared)|changed)\b)/g, '$1othing more ').replace(/: not (?:changed|updated|removed)\b/g, ': left as it is now');
  }

  // The check for an Enter that covers several repositories (OwnerEnter), given now.
  entered(given) { return new OwnerEnter({ words: this.#replies.words, ...given }); }

  // Asks once whether an earlier answer (`chosen`, as parsed) still goes ahead (ChatReplies.ask `about`); `again` says how
  // the owner sees the question where that cannot be noted. Returns the exit code.
  ask(more, { step = null, kinds = null, entry, answer, state, reference, parts }, chosen = {}, again = 'Type toolkit governance to see it again.') {
    const kind = yesIn(chosen);
    this.asking = this.#replies.ask({ entry, answer, state, reference, parts, kinds, kind, part: entry?.part || this.#told.length > 0, does: kinds || doesOf(chosen, step) });
    this.#print(this.asking ? stillLines(more, kind && YESES[kind].name) : [unsureLine(more, `Toolkit could not note the question (its user-state folder could not be written), so your answer is not used. ${again}`)]);
    return 0;
  }

  // Whether Toolkit asks about a kept answer (`entry`) once more before it uses it: its question is still open, it said it
  // would (`asks`), or its own message said more than the answer. A no writes nothing, so it is never asked about.
  asksFirst({ asks = false, question = null, confirmed = null, answer, sender = null }) {
    if (question) return confirmed !== question;
    const own = this.#replies.words.whole(sender), given = answer.replace(REFERENCE_PREFIX, ''), sent = stillAnswer(given.replace(/^\d\W*/, ''), '');
    return asks || (own !== null && sent !== 'no' && saysMore(own, text => stillAnswer(text, given) === 'yes', sent === 'yes'));
  }

  // What the owner's reply (`entry`, its spent ticket) answers: { entry, answers }. One to that question gives the
  // earlier answer back on a yes, with `answers` null for yeses that stand (setup goes on under them), and ends it on a
  // no (`entry` false, with `only`: whether a message is nothing but that no). Anything else may answer the table in its
  // place (`instead`).
  replied(state, entry, answers) {
    const asked = this.#replies.asked(entry);
    if (!asked) return { entry, answers };
    const { kinds } = asked, kind = kinds ? (kinds.length === 1 ? kinds[0] : null) : asked.about;
    const reads = text => stillAnswer(text, asked.answer, kind), still = reads(answers.replace(REFERENCE_PREFIX, ''));
    if (!still) return { entry: { ...asked, words: entry.words, sender: entry.sender, question: null }, answers, instead: true };
    if (still === 'no') {
      this.#replies.drop();
      for (const kind of kinds || []) this.#yes(state).spend(kind);
      const same = does => !does.length || does.some(name => asked.does.includes(name));
      const did = this.tell(state, asked, does => (same(does) ? 'Not done here, but since Toolkit asked' : 'Since Toolkit asked'));
      if (!did || !same(did)) this.#print([`Not done: ${nothing(asked)} was written.`]);
      if (!kinds) this.#replies.rearm(asked, { bankReference: asked.bank_reference, used: true, parts: asked.shown_parts || null });
      return { entry: false, only: text => reads(text) === 'no' };
    }
    // Words said in another chat between the question and this yes may take it back, and so may more words beside it, so
    // the question is put again. A Keep all on there ends a turn-off alone: the check of the answer itself reads it.
    this.tell(state, asked, () => 'Since Toolkit asked');
    const { words } = this.#replies, own = words.whole(entry.sender);
    const before = own !== null && saysMore(own, text => reads(text) === 'yes') ? null : words.between(state.repository_id, asked.asked, entry.words, this.#replies.session);
    const alone = before?.every(({ off }) => off) === true;
    for (const kind of alone && kinds || []) this.#yes(state).renew(kind, entry.words);
    const taken = !alone || kinds ? null : this.#replies.claim(state.repository_id);
    return taken ? { entry: { ...taken, read: asked.read, confirmed: taken.question, words: before.length ? asked.asked : entry.words }, answers: taken.answer } : { entry: null, answers: null };
  }

  // Does what the owner's earlier yeses cover (`view.due`), each said first. One that fails says why and keeps its yes.
  // True where the owner said more since and is asked whether they still go ahead.
  async agreed(state, { view, reference, referenceOf, parts }) {
    const asking = view.asked?.() || view, { parse } = asking;
    // Their yes to that question moved the mark of each past the words it was about (replied). Without one each is asked
    // about again, in any chat, also where nothing was said since (#1546 row 193).
    const asked = this.#replies.askedYes(state.repository_id);
    const doubts = [];
    this.tellStanding(state, view.due.map(({ kind }) => kind));
    for (const { kind, run } of view.due) {
      const { name, chosen } = YESES[kind];
      const { more } = await this.under(state, { stands: true, mark: this.#yes(state).mark(kind), chosen, parse, first: `yes to ${name}`, to: [referenceOf(asking), asked], asked, waits: this.#yes(state).waits(kind) }, async () => {
        this.#print([STANDS[kind]]);
        try { await run(); } catch (error) {
          if (!this.#expected(error)) throw error;
          this.#print([error.message]);
        }
        this.#print(['']);
      });
      if (more?.no) this.#print([noLine(more), '']);
      else if (more) {
        this.#yes(state).doubt(kind);
        doubts.push({ kind, more });
      }
    }
    if (asked) this.#replies.drop();
    if (!doubts.length) return false;
    const kinds = doubts.map(({ kind }) => kind), more = together(doubts.map(doubt => doubt.more));
    if (this.#replies.session) { this.ask(more, { kinds, state, reference, parts }); return true; }
    // The owner's own terminal has no chat to ask in: the table asks it in full, right below.
    for (const kind of kinds) this.#yes(state).spend(kind);
    this.#print([unsureLine(more, 'Toolkit asks about it again below.'), '']);
    return false;
  }
}

module.exports = Object.freeze({ AnswerCheck, SAID_OFF, noLine, placed, unsureLine });
