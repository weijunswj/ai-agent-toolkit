'use strict';

// The questions a controller asked the owner that have no answer yet, one list per repository (#1808,
// INT-TK421-1747). The failure it prevents: a question asked once scrolled away, the next turn's reply left it out
// (the owed check itself said never to ask again), and with two open a bare "A" was taken for the wrong one.
//
// Where it lives: this computer's Toolkit user-state, beside the repository's gate-session records
// (programme-attention-cache.cjs), so it outlives a compaction, a restart and a controller takeover here. A
// takeover on another computer does not see it. One small file per question, Q<n>.json: a number is taken by
// creating its file, so two chats never share one, and it is never used again while the list is kept.
//
// How a question gets in: `question add` (toolkit-owed-check-hook.cjs), or the turn-end check itself, which reads
// the house-format questions of the reply that ends the turn (questionsIn), and the app's end-of-turn box when the
// reply has none (boxQuestion). How it leaves: `question close`, with the owner's words or why it is not needed.
// Toolkit's own cards (the merge card, the governance questions) keep their own records and never get in.
//
// The turn-end check shows each open one until then (atTurnEnd), and the prompt hook tells the controller how the
// owner's reply reads (promptContext): a bare letter counts only while exactly one question is open.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SCHEMA = 'toolkit.owner-question.v1';
const DAY_MS = 24 * 60 * 60 * 1000;
// Closed questions go after this long, all but the newest number, which holds the count.
const KEEP_MS = 30 * DAY_MS;
const TEXT_MAX = 400;
const LABEL_MAX = 120;
const LETTERS = 'ABCDEFGH';
const FILE = /^Q([1-9]\d{0,6})\.json$/;

const oneLine = text => String(text ?? '').replace(/[\s\x85]+/g, ' ').trim();
const cut = (text, max) => { const line = oneLine(text); return line.length > max ? `${line.slice(0, max - 3).trimEnd()}...` : line; };
// Words alone: case, marks and spacing never make two questions, or two labels, differ.
const wordsOf = text => oneLine(text).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}#]+/gu, ' ').trim();
const nameOf = number => `Q${number}`;
const command = args => `node "${path.join(__dirname, 'toolkit-owed-check-hook.cjs')}" question ${args}`;
const CLOSE_ANY = command('close Q<n> --answer "<the owner\'s words>"');

// Questions Toolkit asks in its own words, each with a record of its own (toolkit-merge-hold.cjs,
// toolkit-governance-bank.cjs, toolkit-governance-summary.cjs): never kept here.
const OWN = Object.freeze([
  /^merge\b.*#\d+/i,
  /^turn (?:on|off) github governance\b/i,
  /^turn governance off first\?$/i,
  /^bring the programme file up to date\?$/i,
  /^fix the drifted github settings\?$/i,
]);
const toolkitsOwn = question => OWN.some(shape => shape.test(question));

// A question as it is kept: { question, options: [{ letter, label }], number }, `number` the label its words carry
// ("Question Q12: ...", "Q12: ...") or null; null when it is not a whole one.
function shaped(question, labels) {
  const [, own, words] = /^(?:Question[ \t]*:[ \t]*|(?:Question[ \t]+)?(Q\d{1,7})[ \t]*:[ \t]*)?(.*)$/i.exec(oneLine(question));
  const text = cut(words, TEXT_MAX);
  const options = labels.map((label, index) => ({ letter: LETTERS[index], label: cut(label, LABEL_MAX) }));
  const whole = wordsOf(text) && options.length >= 2 && options.length <= LETTERS.length && options.every(option => wordsOf(option.label));
  return whole ? { question: text, options, number: own ? Number(own.slice(1)) : null } : null;
}

// ---- reading a question ----

const QUESTION_LINE = /^ {0,3}\d{1,3}[.)][ \t]+(?:\*\*|__)(.+\?)(?:\*\*|__)[ \t]*$/;
const CHOICE_LINE = /^[ \t]+[-*+][ \t]+(?:\*\*|__)([A-H])[.)][ \t]*(.+)$/;
const MARK = /\s*\((?:my pick|recommended)\)/i;

// The owner questions a reply asks in the house format (toolkit-owner-format.cjs): a numbered, fully bold question
// with its lettered choices nested under it, the letters in order from A. Fenced code asks nothing. Each as shaped.
function questionsIn(message) {
  if (typeof message !== 'string') return [];
  const { fenceStep, replyLines } = require('./toolkit-owner-format.cjs');
  const found = [];
  let fence = null;
  let open = null;
  for (const line of replyLines(message)) {
    const step = fenceStep(fence, line);
    fence = step.fence;
    if (step.code) continue;
    const asked = QUESTION_LINE.exec(line);
    if (asked) {
      open = { text: asked[1], labels: [] };
      found.push(open);
      continue;
    }
    const choice = open && CHOICE_LINE.exec(line);
    if (choice && choice[1] === LETTERS[open.labels.length]) {
      // The label ends where its bold does; with only the letter bold it ends at the first colon.
      const [head, ...rest] = choice[2].split(/\*\*|__/);
      const label = wordsOf(head) ? head : rest.join('');
      open.labels.push(label.replace(MARK, '').split(/:(?:\s|$)/)[0]);
    } else if (line.trim() && !/^[ \t]/.test(line)) open = null;
  }
  return found.map(({ text, labels }) => shaped(text, labels)).filter(Boolean);
}

// The question the app's end-of-turn box asks: the last wrap_up call since the turn's opening in `rows` (a
// transcript's newest rows, oldest first), with two or more reply buttons; null otherwise. A button that runs an app
// action (commit, open a pull request) is the app's own step.
function boxQuestion(rows) {
  const { turnOpening } = require('./toolkit-claude-waiting-launches.cjs');
  for (let index = (rows || []).length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (turnOpening(row)) return null;
    if (row?.type !== 'assistant' || row.isSidechain || !Array.isArray(row.message?.content)) continue;
    const call = row.message.content.findLast(part => part?.type === 'tool_use' && /(?:^|__)wrap_up$/.test(String(part.name)));
    if (!call) continue;
    const { ask, actions } = call.input || {};
    if (typeof ask !== 'string' || !Array.isArray(actions)) return null;
    return shaped(ask, actions.filter(action => !action?.action).map(action => action?.label));
  }
  return null;
}

// ---- the list ----

class OwnerQuestions {
  #folder;
  #nowMs;
  constructor({ folder, nowMs = Date.now() }) { this.#folder = folder; this.#nowMs = nowMs; }

  // The list of one repository on this computer; `deps.home` as in programme-attention-cache.cjs.
  static of(repository, deps = {}) {
    const { cacheFile } = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
    const file = cacheFile(repository, { home: deps.home || os.homedir() });
    if (!file) throw new Error('no repository to keep questions for');
    return new OwnerQuestions({ folder: file.replace(/\.json$/, '.questions'), nowMs: deps.nowMs });
  }

  get folder() { return this.#folder; }
  #file(number) { return path.join(this.#folder, `${nameOf(number)}.json`); }
  // The numbers taken, highest first. A folder that is not there yet holds none; any other failure throws.
  #numbers() {
    let names;
    try { names = fs.readdirSync(this.#folder); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    return names.map(name => Number(FILE.exec(name)?.[1])).filter(Number.isInteger).sort((a, b) => b - a);
  }
  #read(number) {
    try {
      const value = JSON.parse(fs.readFileSync(this.#file(number), 'utf8'));
      const whole = value?.schema === SCHEMA && typeof value.question === 'string' && Array.isArray(value.options) && value.options.length >= 2
        && value.options.every((option, index) => option?.letter === LETTERS[index] && typeof option.label === 'string') && Number.isFinite(Date.parse(value.asked_at));
      return whole ? { ...value, number } : null;
    } catch { return null; }
  }

  // { open, unread }: the open questions, oldest first, and the labels of those that could not be read.
  read() {
    const all = this.#numbers().reverse().map(number => ({ number, value: this.#read(number) }));
    return { open: all.filter(({ value }) => value && !value.closed_at).map(({ value }) => value), unread: all.filter(({ value }) => !value).map(({ number }) => nameOf(number)) };
  }

  // Keeps a question and returns it with its number. One already open in the same words keeps the number it has.
  add({ question, options }) {
    const same = this.read().open.find(entry => wordsOf(entry.question) === wordsOf(question));
    if (same) return same;
    fs.mkdirSync(this.#folder, { recursive: true });
    const value = { schema: SCHEMA, question, options, asked_at: new Date(this.#nowMs).toISOString() };
    for (let number = (this.#numbers()[0] || 0) + 1, tries = 0; ; number += 1, tries += 1) {
      try {
        fs.writeFileSync(this.#file(number), `${JSON.stringify(value)}\n`, { flag: 'wx', mode: 0o600 });
        this.#prune();
        return { ...value, number };
      } catch (error) { if (error.code !== 'EEXIST' || tries >= 50) throw error; }
    }
  }

  // Closes an open question with the owner's answer or why it is not needed; false when none has that number.
  close(number, { answer = null, because = null }) {
    const value = this.#read(number);
    if (!value || value.closed_at) return false;
    const { number: _, ...kept } = value;
    const beside = `${this.#file(number)}.${process.pid}.tmp`;
    fs.writeFileSync(beside, `${JSON.stringify({ ...kept, closed_at: new Date(this.#nowMs).toISOString(), ...(answer ? { answer: cut(answer, TEXT_MAX) } : { because: cut(because, TEXT_MAX) }) })}\n`, { mode: 0o600 });
    fs.renameSync(beside, this.#file(number));
    return true;
  }

  #prune() {
    for (const number of this.#numbers().slice(1)) {
      const value = this.#read(number);
      if (value?.closed_at && this.#nowMs - Date.parse(value.closed_at) > KEEP_MS) { try { fs.rmSync(this.#file(number)); } catch { /* the next one tries again */ } }
    }
  }

  // What a turn end does with the list: keeps the questions its reply asks (or, with none there, the one in the
  // app's box), then gives { open, missing, dropped, unread, failed }: the open ones; those of them the owner does not
  // see whole in this reply; those a Needs-you list in it left out, though they were open before it; the ones that
  // cannot be read; and the questions that could not be kept.
  atTurnEnd({ reply, box = null, needsYou = false }) {
    const before = new Set(this.read().open.map(entry => entry.number));
    const inReply = questionsIn(reply);
    const asked = inReply.length ? inReply : box ? [box] : [];
    const failed = [];
    for (const entry of asked) {
      if (toolkitsOwn(entry.question) || before.has(entry.number)) continue;
      try { this.add(entry); } catch { failed.push(entry.question); }
    }
    const { open, unread } = this.read();
    // The only open question needs no label to be answered, so one just asked without it is seen whole.
    const alone = open.length === 1 && asked.some(entry => wordsOf(entry.question) === wordsOf(open[0].question));
    const missing = alone ? [] : open.filter(entry => !showsWhole(reply, entry));
    return { open, unread, failed, missing, dropped: needsYou ? missing.filter(entry => before.has(entry.number)) : [] };
  }

  // `question add --text "<question>" --option "<label>" --option "<label>"... | close Q<n> --answer "<the owner's
  // words>" | close Q<n> --because "<why it is not needed>" | list`. Returns the exit code.
  static command(args, { questions, stdout, stderr }) {
    const usage = 'Usage: toolkit-owed-check-hook.cjs question add --text "<question>?" --option "<choice>" --option "<choice>"... | question close Q<n> --answer "<the owner\'s words>" | question close Q<n> --because "<why it is not needed>" | question list';
    const fail = text => { stderr.write(`${text}\n`); return 1; };
    const [verb, ...rest] = args;
    const label = verb === 'close' ? rest.shift() : null;
    const given = { text: [], option: [], answer: [], because: [] };
    while (rest.length) {
      const name = /^--(text|option|answer|because)$/.exec(rest.shift())?.[1];
      const value = oneLine(rest.shift());
      if (!name || !value) return fail(usage);
      given[name].push(value);
    }
    const only = (...names) => Object.entries(given).every(([name, values]) => names.includes(name) || !values.length);
    try {
      if (verb === 'list' && only()) {
        const { open, unread } = questions.read();
        if (unread.length) stderr.write(`Could not be read: ${unread.join(', ')} in ${questions.folder}.\n`);
        stdout.write(open.length ? `${open.map(lineOf).join('\n')}\n` : 'No open questions.\n');
        return unread.length ? 1 : 0;
      }
      if (verb === 'add' && only('text', 'option') && given.text.length === 1) {
        const whole = given.text[0].endsWith('?') ? shaped(given.text[0], given.option) : null;
        if (!whole) return fail(`Not saved: a question ends with a question mark and has 2 to ${LETTERS.length} choices.\n${usage}`);
        if (toolkitsOwn(whole.question)) return fail('Not saved: Toolkit keeps its own record of that question (the merge card, governance).');
        const kept = questions.add(whole);
        stdout.write(`Saved as ${nameOf(kept.number)}. Ask it with that label: **Question ${nameOf(kept.number)}: ${kept.question}**\n`);
        return 0;
      }
      if (verb === 'close' && only('answer', 'because') && given.answer.length + given.because.length === 1) {
        const number = Number(/^Q([1-9]\d{0,6})$/i.exec(String(label))?.[1]);
        if (!number) return fail(usage);
        if (!questions.close(number, { answer: given.answer[0], because: given.because[0] })) return fail(`Not saved: no open question ${nameOf(number)}.`);
        stdout.write(`Closed ${nameOf(number)}.\n`);
        return 0;
      }
    } catch (error) {
      return fail(`Not saved: the question list in ${questions.folder} could not be read or written (${error.code || 'error'}). Check that folder, then run the command again.`);
    }
    return fail(usage);
  }
}

// ---- showing them ----

const choicesOf = entry => entry.options.map(option => `${option.letter}. ${option.label}`).join('; ');
// One open question, on one line, as the owner reads it at a turn end and the controller in a stop.
const lineOf = entry => `Open question ${nameOf(entry.number)}: ${entry.question} ${choicesOf(entry)}. Reply "${nameOf(entry.number)} A" or in your own words.`;

// Whether a reply shows an open question whole: its label, and every choice.
function showsWhole(reply, entry) {
  if (typeof reply !== 'string') return false;
  const said = ` ${wordsOf(reply)} `;
  return said.includes(` ${wordsOf(nameOf(entry.number))} `) && entry.options.every(option => said.includes(` ${wordsOf(option.label)} `));
}

// What a stop tells the controller while questions are open, or ''.
const stopText = open => (open.length ? [`Questions the owner has not answered (${open.length}):`, ...open.map(entry => `- ${nameOf(entry.number)}: ${entry.question} ${choicesOf(entry)}`),
  `Each is the owner's step until it is closed: put every one on the Needs you list with its label and all its choices. Once the owner answers one, record the answer and run ${CLOSE_ANY}; close one no longer needed with --because "<why>".`].join('\n') : '');
// The fault of a reply whose Needs-you list leaves out open questions, as ownerFormat.replyNote gives its own, or null.
const droppedNote = dropped => (dropped.length ? { outcome: 'QUESTION_DROPPED', note: `Toolkit owed check: your Needs you list left out ${dropped.map(entry => nameOf(entry.number)).join(', ')}, which the owner has not answered. Now reply with only the whole **Needs you:** list, with those on it too.` } : null);

// ---- reading the owner's reply ----

// What the controller is told when the owner's message arrives while questions are open: which one it answers, where
// its shape alone says so, and how to close it. Only exact shapes are read: "Q12 A" (one or more), a letter alone, or
// one choice's own words (a tapped button sends those). A letter alone answers the only open question; with more
// open it is applied to none. `taken` is the card of Toolkit's own that read this message first: 'merge' (its
// approval is recorded already) or 'governance' (that question is open too). `answersOnly` leaves out the reminder a
// message in any other shape gets. '' when there is nothing to say. It is advice: the controller reads every other
// reply itself.
function replyContext(prompt, open, { taken = null, answersOnly = false } = {}) {
  if (!open.length) return '';
  const text = oneLine(prompt).replace(/[.!]+$/, '');
  const named = entry => `${nameOf(entry.number)} ("${entry.question}")`;
  const answered = (entry, letter) => {
    const option = entry.options.find(item => item.letter === letter);
    return option ? `${named(entry)}: ${letter}, ${option.label}. Record the answer, act on it and run ${command(`close ${nameOf(entry.number)} --answer "<the owner's words>"`)}.`
      : `${named(entry)} has no choice ${letter}: ask in one line which of ${choicesOf(entry)} they mean.`;
  };
  if (/^Q\d{1,7}[ :.)=-]{0,3}[A-H](?:(?:[ ,;.&]{1,3}|,? and )Q\d{1,7}[ :.)=-]{0,3}[A-H])*$/i.test(text)) {
    return `Toolkit owner questions: this reply answers by label. ${[...text.matchAll(/Q(\d{1,7})[ :.)=-]{0,3}([A-H])/gi)].map(([, number, letter]) => {
      const entry = open.find(item => item.number === Number(number));
      return entry ? answered(entry, letter.toUpperCase()) : `${nameOf(Number(number))} is not open: say so in one line.`;
    }).join(' ')}`;
  }
  const list = open.map(named).join('; ');
  const letter = /^\(?([A-H])\)?$/i.exec(text)?.[1].toUpperCase();
  if (letter && taken === 'merge') return `Toolkit owner questions: this letter was recorded for the merge card, so it answers none of the questions still open: ${list}.`;
  if (letter && open.length === 1 && !taken) return `Toolkit owner questions: one question is open, so this letter answers it. ${answered(open[0], letter)}`;
  if (letter) {
    return `Toolkit owner questions: "${letter}" names no question and ${open.length + (taken ? 1 : 0)} are open: ${list}${taken ? '; and Toolkit\'s own governance question' : ''}. Apply it to none of them${taken ? ', the governance question included' : ''}: ask the owner, in one line, which question it answers (they can reply "${nameOf(open[0].number)} ${letter}").`;
  }
  const chosen = open.flatMap(entry => entry.options.filter(option => wordsOf(option.label) === wordsOf(text)).map(option => ({ entry, option })));
  if (chosen.length === 1) return `Toolkit owner questions: this reply is one choice's own words. ${answered(chosen[0].entry, chosen[0].option.letter)}`;
  if (chosen.length > 1) return `Toolkit owner questions: "${cut(text, LABEL_MAX)}" is a choice of ${chosen.map(({ entry }) => named(entry)).join(' and ')}. Apply it to none of them: ask the owner, in one line, which question it answers.`;
  if (answersOnly) return '';
  return `Toolkit owner questions still open: ${list}. If this message answers one, record it, act on it and run ${CLOSE_ANY}; if one is no longer needed, close it with --because "<why>" instead.`;
}

// The prompt hook's line for a message that reaches a controller's chat, or ''. A chat is a controller's when the
// turn-end check keeps a memory of it. A message in an answer's shape is read whoever the host says sent it, since
// one sent into a running turn has no row yet that names its sender; any other message gets the reminder only when
// the owner's own message opened the turn. Cost per message: one folder listing while no question is open; then one
// small file for each and one read of the transcript's end. Advice: any failure is ''.
function promptContext(input, { taken = null, ...deps } = {}) {
  try {
    if (!require('../../skills/github-program-reconciler/scripts/programme-refresh-trigger.cjs').governedRoot(input.cwd)) return '';
    const { controllersChat, questionsHere } = require('./toolkit-owed-check-hook.cjs');
    const questions = questionsHere(input.cwd, deps);
    const { open } = questions ? questions.read() : { open: [] };
    if (!open.length || !controllersChat(input.session_id, deps)) return '';
    return replyContext(input.prompt, open, { taken, answersOnly: true })
      || (require('./toolkit-claude-waiting-launches.cjs').ownerOpened(input, deps) ? replyContext(input.prompt, open, { taken }) : '');
  } catch { return ''; }
}

module.exports = Object.freeze({ KEEP_MS, OwnerQuestions, boxQuestion, droppedNote, lineOf, promptContext, questionsIn, replyContext, stopText });
