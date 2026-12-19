'use strict';

// The one check in front of every write made under an owner's governance answer (#1546; PR 2205 G2 H2 and M3 to M5):
// whether the answer is used at once, was kept for a later read, or is a yes that still stands
// (toolkit-governance-standing.cjs). LaterWords reads what the owner said after the answer (toolkit-governance-words.cjs):
//   - nothing, or only that same answer again: the write goes on;
//   - a clear no to it (1B): nothing is written and nothing is asked;
//   - anything else: Toolkit neither writes nor drops the answer. It asks once, quoting both, and the answer waits.
// No list of phrases decides it: one let "forget it" through and ended an answer on "thanks" at the same time.
// AnswerCheck runs an answer's work under it, and the work's writers call beforeWrite: the words are read once more
// just before the first write, since they can arrive while GitHub is being read. Every command that spends an answer
// goes through it: toolkit-governance.cjs and remove toolkit's turn-off (toolkit-remove.cjs).

const util = require('node:util');
const { ownerFormat } = require('./toolkit-owner-format.cjs');
const { AnswerError } = require('./toolkit-governance-journey.cjs');
const { REFERENCE_PREFIX } = require('./toolkit-governance-replies.cjs');
const { STANDS, YESES, yesIn } = require('./toolkit-governance-standing.cjs');

// What a parsed answer (toolkit-governance-summary.cjs parseChange, toolkit-governance-journey.cjs parseStep) says
// where it says no.
const NO = new Set(['no', 'later', 'none', 'keep']);
// An answer that writes nothing needs no check: a no, a row kept as it is, the store's pointer to the controller, and
// turn off governance, which only shows its own card. Keep is checked: on a turn-off whose pull request was closed it
// puts Toolkit's rulesets back.
const writes = chosen => !Object.values(chosen).some(value => value !== 'keep' && NO.has(value)) && !chosen.kept && !chosen.changeStore && chosen.governance !== 'off';
// What a turn-off recorded earlier (or the owner's own `disable`) is checked as. A letter means something else on each
// turn-off card, so none said since counts as the same answer: the card asks again.
const SAID_OFF = Object.freeze({ chosen: Object.freeze({ value: 'off' }), parse: () => { throw new AnswerError('said since'); }, first: 'turn off governance' });
const SHOWN = 80;
const listed = names => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]);

// The owner's words in quotes, as plain text; null is a message whose words cannot be read back. More than three: the
// first two, how many more, and the last.
function quoted(said) {
  const quote = text => text === null ? 'a message Toolkit could not read back' : `"${(text.length > SHOWN ? `${text.slice(0, SHOWN).trimEnd()}...` : text).replace(/"/g, '\'').replace(/[\\*_`<]/g, '\\$&')}"`;
  return listed(said.length > 3 ? [quote(said[0]), quote(said[1]), `${said.length - 3} more ${said.length === 4 ? 'message' : 'messages'}`, `last ${quote(said.at(-1))}`] : said.map(quote));
}

// Thrown where the owner said more: { no, first, said }, `first` the answer as it is quoted and `said` the words after
// it, null where they could not be read back; `no` where they are a clear no.
class SaidMore extends Error {
  constructor(more) {
    super('the owner said more after this answer');
    this.more = more;
  }
}

// What the owner said after one answer: `mark` it was given under, `chosen` as it was parsed, `parse` the reader of
// the question it answers, `first` how it is quoted, and `asked` where they were asked whether it still goes ahead,
// so a plain A or B answers that.
class LaterWords {
  #since; #chosen; #parse; #first; #asked; #writing = false;

  constructor({ words, repositoryId, mark, chosen, parse, first, asked = false }) {
    this.#since = () => words.since(repositoryId, mark)?.map(({ text }) => text) ?? null;
    this.#chosen = LaterWords.#meant(chosen);
    this.#parse = parse;
    this.#first = first;
    this.#asked = asked;
  }

  // The owner's own wording beside a value (the live lanes) is no part of what they chose.
  static #meant({ said: _said, ...meant }) { return meant; }

  // 'same' (this answer again, or a yes), 'no' (a no to all of it) or 'unclear'. A yes to another question takes
  // nothing back; a no to one might, since the numbers of the questions change.
  #bears(text) {
    if (text === null) return 'unclear';
    const still = this.#asked ? stillAnswer(text, this.#first) : null;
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

  // { no, first, said } (SaidMore), or null where the answer still goes.
  more() {
    const said = this.#since();
    if (said === null) return { no: false, first: this.#first, said: null };
    const bears = said.map(text => this.#bears(text)), no = bears.lastIndexOf('no');
    if (no >= 0 && !bears.includes('same', no)) return { no: true, first: this.#first, said: [said[no]] };
    // A yes after a no is as unclear as any other words.
    const unclear = said.filter((_text, index) => bears[index] !== 'same' || (no >= 0 && index > no));
    return unclear.length ? { no: false, first: this.#first, said: unclear } : null;
  }

  check() {
    const more = this.more();
    if (more) throw new SaidMore(more);
  }

  beforeWrite() {
    if (this.#writing) return;
    this.check();
    this.#writing = true;
  }
}

// The same for several yeses that stand, as one.
const together = mores => ({ no: false, first: listed(mores.map(({ first }) => first)), said: mores.some(({ said }) => said === null) ? null : mores.map(({ said }) => said).sort((a, b) => b.length - a.length)[0] });

const then = ({ first, said }) => `You said ${first}, ${said ? `then: ${quoted(said)}` : 'and wrote more since that Toolkit could not read back'}.`;
// What was written: where part of the work was done before the words came (`more.part`), only the rest was stopped.
const nothing = ({ part }) => (part ? 'nothing more' : 'nothing');
const nothingLine = more => `${more.part ? 'Nothing more' : 'Nothing'} was written.`;
// After a clear no.
const noLine = more => `${then(more)} Your newest word is no, so ${nothing(more)} was written.`;
// Where nothing can be asked: in the owner's own terminal, or in a chat nothing can be noted for.
const unsureLine = (more, next) => `${then(more)} ${nothingLine(more)} ${next}`;
// The one question: `what` the answer does, where that is not plain from the answer itself.
const stillLines = (more, what = null) => [`${then(more)} ${nothingLine(more)}`, '', ...ownerFormat.questionLines({ text: 'Still go ahead?', choices: [
  { label: 'Yes', reason: `Toolkit does what you said first${what ? `: ${what}` : ` (${more.first})`}.` },
  { label: 'No', reason: 'nothing is written, and Toolkit asks about it again next time.' },
] })];

// The reply to that question about `answer`: 'yes' (the same answer again too), 'no', or null for anything else.
function stillAnswer(reply, answer) {
  const plain = text => text.trim().replace(/[.!]+$/, '').toLowerCase();
  const said = plain(reply);
  if (/^(?:1 ?\.? ?)?b(?:\W+no)?$|^no?$/.test(said)) return 'no';
  return /^(?:1 ?\.? ?)?a(?:\W+yes)?$|^(?:y|yes|(?:yes,? )?go ahead)$/.test(said) || said === plain(answer) ? 'yes' : null;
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
  #replies; #yes; #print; #expected; #current = null;
  // Whether this run ended with the question (ask), for its Agents line.
  asking = false;

  constructor({ replies, yes = null, print, expected = null }) {
    this.#replies = replies;
    this.#yes = yes;
    this.#print = print;
    this.#expected = expected;
  }

  // Does `work` under `answer` (LaterWords): { result }, or { more } where the owner said more before its first write.
  // Then the yes the work may have just saved goes too; one that stood before it (`stands`) goes only on a no.
  async under(state, { stands = false, ...answer }, work) {
    const later = writes(answer.chosen) ? new LaterWords({ words: this.#replies.words, repositoryId: state.repository_id, ...answer }) : null;
    try {
      later?.check();
      this.#current = later;
      return { result: await work() };
    } catch (error) {
      if (!(error instanceof SaidMore)) throw error;
      const kind = yesIn(answer.chosen);
      if (kind && (!stands || error.more.no)) this.#yes(state).spend(kind);
      return { more: error.more };
    } finally { this.#current = null; }
  }

  // Called by every writer just before it writes, outside any catch of its own. Work no answer stands for (a finish
  // after the owner's merge) has nothing to check.
  beforeWrite() { this.#current?.beforeWrite(); }

  // Asks once whether an earlier answer (`chosen`, as parsed) still goes ahead (ChatReplies.ask `about`); `again` says how
  // the owner sees the question where that cannot be noted. Returns the exit code.
  ask(more, about, chosen = {}, again = 'Type toolkit governance to see it again.') {
    const kind = yesIn(chosen);
    this.asking = this.#replies.ask(about);
    this.#print(this.asking ? stillLines(more, kind && YESES[kind].name) : [unsureLine(more, `Toolkit could not note the question (its user-state folder could not be written), so your answer is not used. ${again}`)]);
    return 0;
  }

  // What the owner's reply (`entry`, its spent ticket) answers: { entry, answers }. One to that question gives the
  // earlier answer back on a yes, with `answers` null for yeses that stand (setup goes on under them), and ends it on a
  // no (`entry` false). Anything else may answer the table in its place (`instead`).
  replied(state, entry, answers) {
    const asked = this.#replies.asked(entry);
    if (!asked) return { entry, answers };
    const { kinds } = asked;
    const still = stillAnswer(answers.replace(REFERENCE_PREFIX, ''), asked.answer);
    if (!still) return { entry: { ...asked, words: entry.words, question: null }, answers, instead: true };
    if (still === 'no') {
      this.#replies.drop();
      for (const kind of kinds || []) this.#yes(state).spend(kind);
      this.#print(['Not done: nothing was written.']);
      if (!kinds) this.#replies.rearm(asked, { bankReference: asked.bank_reference, used: true, parts: asked.shown_parts || null });
      return { entry: false };
    }
    // Words said in another chat between the question and this yes may take it back, so the question is put again.
    const alone = this.#replies.words.between(state.repository_id, asked.asked, entry.words, this.#replies.session)?.length === 0;
    for (const kind of alone && kinds || []) this.#yes(state).renew(kind, entry.words);
    const taken = !alone || kinds ? null : this.#replies.claim(state.repository_id);
    return taken ? { entry: { ...taken, words: entry.words }, answers: taken.answer } : { entry: null, answers: null };
  }

  // Does what the owner's earlier yeses cover (`view.due`), each said first. One that fails says why and keeps its yes.
  // True where the owner said more since and is asked whether they still go ahead.
  async agreed(state, { view, reference, parts }) {
    const { parse } = view.asked?.() || view;
    const asked = this.#replies.askedYes(state.repository_id);
    const doubts = [];
    for (const { kind, run } of view.due) {
      const { name, chosen } = YESES[kind];
      const { more } = await this.under(state, { stands: true, mark: this.#yes(state).mark(kind), chosen, parse, first: `yes to ${name}`, asked }, async () => {
        this.#print([STANDS[kind]]);
        try { await run(); } catch (error) {
          if (!this.#expected(error)) throw error;
          this.#print([error.message]);
        }
        this.#print(['']);
      });
      if (more?.no) this.#print([noLine(more), '']);
      else if (more) doubts.push({ kind, more });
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
