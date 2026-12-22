'use strict';

// The questions a controller asked the owner that have no answer yet, one list per repository (#1808,
// INT-TK421-1747). The failure it prevents: a question asked once scrolled away, the next turn's reply left it out
// (the owed check itself said never to ask again), and with two open a bare "A" was taken for the wrong one.
//
// Two rules hold it together. A question is the same as another only when its words, its choices and their order
// are the same (sameQuestion); anything else is a question of its own. And what was asked but could not be read or
// kept counts as open: it is said, and a bare letter then answers nothing (replyContext).
//
// Where it lives: this computer's Toolkit user-state, beside the repository's gate-session records
// (programme-attention-cache.cjs), so it outlives a compaction, a restart and a controller takeover here. A
// takeover on another computer does not see it. One small file per question, Q<n>.json: a number is taken by
// creating its file, so two chats never share one, and it is never used again while the list is kept.
//
// How a question gets in: `question add` (toolkit-owed-check-hook.cjs), or the turn-end check itself, which reads
// the house-format questions of the reply that ends the turn (questionsIn) and the app's end-of-turn box
// (toolkit-claude-owner-questions.cjs). How it leaves: `question close`, with the owner's words or why it is not needed,
// which stay in the chat.
// Toolkit's own cards (the merge card, the governance questions) keep their own records and never get in.
//
// The turn-end check shows each open one until then (atTurnEnd), and the prompt hook tells the controller how the
// owner's reply reads (replyContext): a bare letter counts only while exactly one question is open.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { patiently } = require('./toolkit-owed-turn-end.cjs');

const SCHEMA = 'toolkit.owner-question.v1';
const DAY_MS = 24 * 60 * 60 * 1000;
// Closed questions go after this long, all but the newest number, which holds the count.
const KEEP_MS = 30 * DAY_MS;
// A question is kept and shown whole, never cut: two long ones that start alike would read as one.
const TEXT_MAX = 1000;
const LABEL_MAX = 300;
// What the prompt line and the notes show of it.
const NAME_MAX = 200;
const LETTERS = 'ABCDEFGH';
const FILE = /^Q([1-9]\d{0,6})\.json$/;

const oneLine = text => String(text ?? '').replace(/[\s\x85]+/g, ' ').trim();
const cut = (text, max) => { const line = oneLine(text); return line.length > max ? `${line.slice(0, max - 3).trimEnd()}...` : line; };
// Words alone, to find a question in a reply: case, marks (all but # and +, as in C#) and spacing aside.
const wordsOf = text => oneLine(text).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}#+]+/gu, ' ').trim();
// What two texts must share to be the same: all but case, spacing, code ticks and the mark they end with, since
// other marks can be the whole difference ("C" and "C++").
const textKey = text => oneLine(text).normalize('NFC').toLowerCase().replace(/`/g, '').replace(/[\s.!?:;,]+$/, '');
const sameQuestion = (a, b) => textKey(a.question) === textKey(b.question) && a.options.length === b.options.length
  && a.options.every((option, index) => textKey(option.label) === textKey(b.options[index].label));
// A question asked under a listed one's own label and in its own words: that one, whatever its choices say.
const ownLabel = (entry, ask) => ask.number === entry.number && textKey(entry.question) === textKey(ask.question);
const nameOf = number => `Q${number}`;
const command = args => `node "${path.join(__dirname, 'toolkit-owed-check-hook.cjs')}" question ${args}`;
const CLOSE_ANY = command('close Q<n> --answer "<the owner\'s words>"');

// Questions Toolkit asks in its own exact words, each with a record of its own (toolkit-merge-hold.cjs,
// toolkit-governance-gate.cjs, toolkit-governance-journey.cjs, toolkit-governance-turnoff.cjs,
// toolkit-governance-summary.cjs, toolkit-remove.cjs): never kept here. Any other question about a merge or
// governance is an ordinary one.
const SLUG = String.raw`[\w.-]{1,100}\/[\w.-]{1,100}`;
const REPOSITORY = String.raw`(?:this repository|${SLUG})`;
const OWN = Object.freeze([
  new RegExp(String.raw`^merge ${SLUG}#[1-9]\d{0,5} at [0-9a-f]{7}\?$`, 'i'),
  new RegExp(String.raw`^turn on github governance(?: \(issues, records, evidence store\))? for ${REPOSITORY}\?$`, 'i'),
  new RegExp(String.raw`^turn github governance back on for ${REPOSITORY}\?$`, 'i'),
  new RegExp(String.raw`^use ${SLUG}, folder [^\n]{1,300} \((?:already there|toolkit creates it)\), as the evidence store\?$`, 'i'),
  /^turn on auto-merge for task pull requests, merge trains and dependabot\?$/i,
  /^make the setup pull request now\?$/i,
  new RegExp(String.raw`^turn off governance for ${REPOSITORY}\?$`, 'i'),
  /^put toolkit's rulesets back\?$/i,
  new RegExp(String.raw`^keep the governance app on ${REPOSITORY}\?$`, 'i'),
  /^turn governance off first\?$/i,
  /^bring the programme file up to date\?$/i,
  /^fix the drifted github settings\?$/i,
]);
const toolkitsOwn = question => OWN.some(shape => shape.test(question));

// A question as it was asked: { question, options: [{ letter, label }], number, whole }. `number` is the label its
// words carry ("Question Q12: ...", "Q12: ...") or null. Not `whole`, it has no 2 to 8 choices that can be read: it
// cannot be kept, its `options` are empty, and `tail` is what followed it, where its choices may be.
function shaped(question, labels, tail = '') {
  const [, own, words] = /^(?:Question[ \t]*:[ \t]*|(?:Question[ \t]+)?(Q\d{1,7})[ \t]*:[ \t]*)?(.*)$/i.exec(oneLine(question));
  const options = labels.map((label, index) => ({ letter: LETTERS[index], label: oneLine(label) }));
  const whole = Boolean(wordsOf(words)) && options.length >= 2 && options.length <= LETTERS.length && options.every(option => wordsOf(option.label));
  return { question: words, options: whole ? options : [], number: own ? Number(own.slice(1)) : null, whole, ...(whole ? {} : { tail }) };
}

// ---- reading a question ----

// The house format (toolkit-owner-format.cjs), and the shape the global rules ask for: a numbered, fully bold
// question, each lettered choice nested under it, with or without a bullet or bold.
const QUESTION_LINE = /^ {0,3}\d{1,3}[.)][ \t]+(?:\*\*|__)(.+\?)(?:\*\*|__)[ \t]*$/;
const CHOICE_LINE = /^[ \t]+(?:[-*+][ \t]+)?(?:\*\*|__)?([A-Z])[.)][ \t]*(.+)$/;
const MARK = /\s*\((?:my pick|recommended)(?:[:;,][^)\n]*)?\)/i;
// Near the house format: any bold text that ends in a question mark, and a line that starts with choice A.
const BOLD_QUESTION = /\*\*([^*]+\?)\*\*|__([^_]+\?)__/g;
// A choice's letter as a reply can show it. In either case with "." or ")"; in upper case also with ",", ":" or a
// closing bold before a space ("A, near", "A: Near", "**A** - Near"); "Option" may come first. At the start of a
// line also a table cell, "| A |". `cued` false is a Needs you heading alone, with no "?", pick mark or "Reply A":
// there "a." and "b." are steps, and within a line only "A." and "A)" mark a choice ("tap A, then tap B" is a step).
const markOf = (letter, small, loose) => String.raw`(?:Option[ \t]+)?(?:\*\*|__)?\(?(?:[${letter}${small ? letter.toLowerCase() : ''}][.)]${loose ? String.raw`|[${letter}](?:,[ \t]+[a-z]|:(?:\*\*|__)?[ \t]|(?:\*\*|__)[ \t])` : ''})`;
const atStart = (letter, cued = true) => String.raw`^[ \t]*(?:[-*+][ \t]+)?(?:${markOf(letter, cued, true)}|\|[ \t]*[${letter}][ \t]*\|)`;
const inLine = (letter, cued = true) => String.raw`(?:^|[\s(*_])${markOf(letter, cued, cued)}`;
const FIRST_CHOICE = new RegExp(atStart('A'));
const ANY_CHOICE = new RegExp(atStart('A-H'));
const A_IN_LINE = new RegExp(inLine('A'));
// "Reply A to ... Reply B to ..." names two choices in its own words.
const REPLY_PAIR = String.raw`\b[Rr]eply A\b[^\n]*\b[Rr]eply B\b`;
// Lettered choices in a text: a line that starts with choice A, an A and a B in one text, or a reply pair. In one
// line, "reply A. or B." names choices and shows none.
const lettered = cued => new RegExp(`${atStart('A', cued)}|${inLine('A', cued)}[\\s\\S]*${inLine('B', cued)}|${REPLY_PAIR}`, 'm');
const letteredLine = cued => new RegExp(`${inLine('A', cued)}(?![*_ \\t]*(?:or|and)\\b).*${inLine('B', cued)}|${REPLY_PAIR}`);
const LETTERED = Object.freeze({ any: lettered(true), listed: lettered(false), line: letteredLine(true), listedLine: letteredLine(false) });
// A line that tells what the owner already chose, and asks nothing, has no choices ("you picked A. Near, not B.
// Far."); with a "?" it may ask a new one.
const RECORDED = /\b(?:you|they|the owner)[ \t]+(?:picked|chose|went with|answered)\b/i;
const recapOnly = line => RECORDED.test(line) && !line.includes('?');
// What asks for a choice without a question mark (cued): a choice marked as the pick, or "Reply A".
const PICKED = /(?:^|[\s(*_])[A-H][.),][^\n]*\b(?:my pick|recommended)\b[^)\n]{0,80}\)/im;
const REPLY_LETTER = /\b[Rr]eply (?:with )?(?:\*\*|["'`])?(?:[A-H]|[a-h] or [a-h])\b/;
const cued = text => PICKED.test(text) || REPLY_LETTER.test(text);
const ITEM = /^[ \t]*(?:[-*+]|\d{1,3}[.)])[ \t]+/;
// A line's words without its list or heading mark and its bold.
const plain = line => oneLine(line.replace(/^ {0,3}#{1,6}[ \t]+/, '').replace(ITEM, '').replace(/\*\*|__/g, ''));

// The choices' labels. A label is the choice's bold text; with only the letter bold it ends at the first colon, and
// with nothing bold at the first colon or dash between spaces. Where that makes two labels the same ("Mode: fast",
// "Mode: slow"), each choice is its whole line.
function labelsOf(choices) {
  const labels = choices.map(choice => {
    const [head, ...rest] = choice.split(/\*\*|__/).map(text => text.replace(MARK, ''));
    if (!rest.length) return head.split(/:(?:\s|$)|\s[-\u2013\u2014]\s/)[0];
    return wordsOf(head) ? head.replace(/:\s*$/, '') : rest.join('').split(/:(?:\s|$)/)[0];
  });
  return new Set(labels.map(textKey)).size === labels.length ? labels : choices.map(choice => choice.replace(/\*\*|__/g, ' ').replace(MARK, ''));
}

// The questions a reply asks the owner, each as shaped. Whole ones are in the house format
// (toolkit-owner-format.cjs): a numbered, fully bold question with its lettered choices nested under it, the letters
// in order from A. One near that format is given too, not whole, so it can still count as asked; its `choose` says
// whether it asks for a choice: lettered choices with a question mark, a pick mark or "Reply A", or under a Needs you
// heading; its `lettered` whether it shows lettered choices at all. Fenced code asks nothing.
function questionsIn(message) {
  if (typeof message !== 'string') return [];
  const { ATX_HEADING, fenceStep, needsYouRest, replyLines } = require('./toolkit-owner-format.cjs');
  const found = [];
  let fence = null;
  let open = null;
  // A near question whose first choice line may still come, the last line that asked anything, the words that lead
  // to the line being read, whether an empty line came before it, and whether it is under a Needs you heading.
  let near = false;
  let last = '';
  let lead = '';
  let gap = true;
  let owner = false;
  for (const line of replyLines(message)) {
    const step = fenceStep(fence, line);
    fence = step.fence;
    if (step.code) continue;
    const asked = QUESTION_LINE.exec(line);
    if (asked) {
      open = { text: asked[1], choices: [], tail: '' };
      lead = '';
      found.push(open);
      near = true;
      continue;
    }
    const before = found.at(-1);
    const choice = open && CHOICE_LINE.exec(line);
    // A choice past H, or with its letter out of order, is never left out unsaid: its empty label makes the question not whole.
    if (choice) { open.choices.push(choice[1] === LETTERS[open.choices.length] ? choice[2] : ''); open.tail += `\n${line}`; near = false; continue; }
    if (line.trim() && !/^[ \t]/.test(line)) open = null;
    const rest = needsYouRest(line);
    const heading = rest !== null || ATX_HEADING.test(line);
    if (heading) owner = rest !== null;
    if (heading || /^ {0,3}\d{1,3}[.)][ \t]/.test(line)) near = false;
    if (line.trim() && !ANY_CHOICE.test(line)) {
      const starts = heading || (!/^[ \t]/.test(line) && (ITEM.test(line) || (gap && !lead.endsWith('?'))));
      lead = oneLine(`${starts ? '' : lead} ${plain(rest ?? line)}`);
    }
    gap = !line.trim();
    const bold = [...line.matchAll(BOLD_QUESTION)];
    if (bold.length) found.push(...bold.map((match, index) => ({ text: match[1] || match[2], choices: [], tail: line.slice(match.index + match[0].length, bold[index + 1]?.index) })));
    else if (FIRST_CHOICE.test(line) && !near && !(open && !open.choices.length)) found.push({ text: lead, last, owner, choices: [], tail: line });
    else if (!near && (line.includes('?') || cued(line) ? LETTERED.line : owner ? LETTERED.listedLine : null)?.test(line) && !recapOnly(line)) {
      // The question is what comes before the first letter, from its own label on where the line holds more than one;
      // with the letters in brackets it is the whole line.
      const first = /\(A[,)]/i.test(lead) ? -1 : lead.search(A_IN_LINE);
      const at = first < 0 ? lead.length : first;
      found.push({ text: lead.slice(0, at).replace(/^.*\b(?=Q\d{1,7}:)/i, ''), owner, choices: [], tail: lead.slice(at) });
      lead = '';
    } else if (before) before.tail += `\n${line}`;
    near = bold.length > 0 || (near && !FIRST_CHOICE.test(line));
    if (line.includes('?')) last = plain(line);
  }
  return found.map(({ text, last: earlier, owner: listed, choices, tail }) => {
    const all = `${text}\n${tail}`;
    const plainly = text.includes('?') || cued(all);
    const asks = listed || plainly;
    const ask = shaped(asks ? text : earlier || text, labelsOf(choices), tail);
    const letters = (listed && !plainly ? LETTERED.listed : LETTERED.any).test(all);
    return ask.whole ? ask : { ...ask, question: ask.question || 'a question with lettered choices', lettered: choices.length > 0 || letters, choose: (choices.length > 0 || letters) && (asks || Boolean(earlier)) };
  });
}

// ---- the list ----

class OwnerQuestions {
  #folder;
  #nowMs;
  // Tries left for busy files, shared by all the files one read or write touches, so a list whose files all stay
  // busy costs about a second and not one for each.
  #patience = null;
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
    try { names = patiently(() => fs.readdirSync(this.#folder), this.#patience); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    return names.map(name => Number(FILE.exec(name)?.[1])).filter(Number.isInteger).sort((a, b) => b - a);
  }
  // One question with its number; null when its file is gone. A file that cannot be read, or holds no question
  // (code DAMAGED), throws.
  #load(number) {
    let text;
    try { text = patiently(() => fs.readFileSync(this.#file(number), 'utf8'), this.#patience); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    let value = null;
    try { value = JSON.parse(text); } catch { /* damaged, below */ }
    const whole = value?.schema === SCHEMA && typeof value.question === 'string' && Array.isArray(value.options) && Number.isFinite(Date.parse(value.asked_at))
      && (value.closed_at ? Number.isFinite(Date.parse(value.closed_at)) : value.options.length >= 2) && value.options.every((option, index) => option?.letter === LETTERS[index] && typeof option.label === 'string');
    if (!whole) throw Object.assign(new Error('not a question'), { code: 'DAMAGED' });
    return { ...value, number };
  }
  // Writes a question over its own file; a save that fails leaves nothing beside it.
  #save({ number, ...value }) {
    const beside = `${this.#file(number)}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(beside, `${JSON.stringify(value)}\n`, { mode: 0o600 });
      patiently(() => fs.renameSync(beside, this.#file(number)), this.#patience);
    } catch (error) { fs.rmSync(beside, { force: true }); throw error; }
    return { ...value, number };
  }
  // Takes the question's number by making its file; false when another chat has it. A write that fails part way
  // gives the number back.
  #take({ number, ...value }) {
    let handle;
    try { handle = patiently(() => fs.openSync(this.#file(number), 'wx', 0o600), this.#patience); } catch (error) { if (error.code === 'EEXIST') return false; throw error; }
    try { fs.writeFileSync(handle, `${JSON.stringify(value)}\n`); } catch (error) {
      fs.closeSync(handle);
      fs.rmSync(this.#file(number), { force: true });
      throw error;
    }
    fs.closeSync(handle);
    return true;
  }

  // { open, closed, unread }: the open and the closed questions, oldest first, and the labels of those that could
  // not be read, each of which may be open.
  read() {
    this.#patience = { tries: 25 };
    const list = { open: [], closed: [], unread: [] };
    for (const number of this.#numbers().reverse()) {
      try {
        const value = this.#load(number);
        if (value) list[value.closed_at ? 'closed' : 'open'].push(value);
      } catch { list.unread.push(nameOf(number)); }
    }
    return list;
  }

  // Keeps a question and returns it with its number. The same question still open (sameQuestion) keeps the number it
  // has. A label it was asked under that is not its own is kept in `asked_as`, since the owner may answer by it.
  add({ question, options, number: label = null }) {
    if (question.length > TEXT_MAX || options.some(option => option.label.length > LABEL_MAX)) throw Object.assign(new Error('too long'), { code: 'TOO_LONG' });
    const same = this.read().open.find(entry => sameQuestion(entry, { question, options }));
    const under = number => (label && label !== number ? [label] : []);
    if (same) {
      const asked = [...new Set([...(same.asked_as || []), ...under(same.number)])];
      return asked.length > (same.asked_as || []).length ? this.#save({ ...same, asked_as: asked }) : same;
    }
    fs.mkdirSync(this.#folder, { recursive: true });
    const first = (this.#numbers()[0] || 0) + 1;
    for (let number = first; number < first + 50; number += 1) {
      const value = { schema: SCHEMA, question, options, asked_at: new Date(this.#nowMs).toISOString(), ...(under(number).length ? { asked_as: under(number) } : {}), number };
      if (!this.#take(value)) continue;
      this.#prune();
      return value;
    }
    throw Object.assign(new Error('no number is free'), { code: 'EEXIST' });
  }

  // Closes an open question; false when none has that number. The owner's answer, or why it is not needed, stays in
  // the chat that closed it: what is kept is what the list reads back, the question, its choices and when it closed
  // (a question closed since it was asked is not asked again). A damaged file is closed too, so it does not count as
  // open for good.
  close(number) {
    this.#patience = { tries: 25 };
    let value;
    try { value = this.#load(number); } catch (error) {
      if (error.code !== 'DAMAGED') throw error;
      value = { schema: SCHEMA, question: '', options: [], asked_at: new Date(this.#nowMs).toISOString(), number };
    }
    if (!value || value.closed_at) return false;
    const { schema, question, options, asked_at: askedAt } = value;
    this.#save({ schema, question, options, asked_at: askedAt, number, closed_at: new Date(this.#nowMs).toISOString() });
    return true;
  }

  // Old closed questions, and a save cut off by a stopped program.
  #prune() {
    const remove = file => { try { fs.rmSync(file, { force: true }); } catch { /* the next one tries again */ } };
    for (const number of this.#numbers().slice(1)) {
      try {
        const value = this.#load(number);
        if (value?.closed_at && this.#nowMs - Date.parse(value.closed_at) > KEEP_MS) remove(this.#file(number));
      } catch { /* not read: it may be open */ }
    }
    for (const name of fs.readdirSync(this.#folder).filter(entry => entry.endsWith('.tmp'))) {
      const file = path.join(this.#folder, name);
      try { if (this.#nowMs - fs.statSync(file).mtimeMs > DAY_MS) remove(file); } catch { /* gone already */ }
    }
  }

  // What a turn end does with the list: keeps the questions its reply asks and the one in the app's box (`box`, with
  // `at`, when it was asked), then gives { open, missing, dropped, relabelled, twins, unread, failed }: the open ones;
  // those of them the owner does not see whole in this reply; those a Needs-you list in it left out, though they were
  // open before it; those this reply asked under a label that is not their own ({ entry, label }); those it asked
  // in the words of another open one with other choices ([older, newer]); the ones that cannot be read; and the
  // questions that could not be kept ({ question, why }).
  atTurnEnd({ reply, box = null, needsYou = false }) {
    const before = this.read();
    const inReply = questionsIn(reply);
    // The same box is read again at every stop of its turn: one closed since it was shown stays closed.
    const settled = box && before.closed.some(entry => sameQuestion(entry, box) && Date.parse(entry.closed_at) >= box.at);
    const asked = [...inReply, ...(box && !settled ? [box] : [])];
    const failed = [], relabelled = [], twins = [];
    for (const ask of asked.filter(entry => entry.whole && !toolkitsOwn(entry.question))) {
      try {
        const earlier = this.read().open;
        // An open question shown under its own label in its own words is that question, whatever its choices say:
        // the owner answers it by that label.
        if (earlier.some(entry => ownLabel(entry, ask))) continue;
        const entry = this.add(ask);
        const known = earlier.find(({ number }) => number === entry.number);
        if ((entry.asked_as || []).length > (known?.asked_as || []).length) relabelled.push({ entry, label: ask.number });
        const twin = known ? null : earlier.find(({ question }) => textKey(question) === textKey(entry.question));
        if (twin) twins.push([twin, entry]);
      } catch (error) { failed.push({ question: ask.question, why: error.code === 'TOO_LONG' ? `over ${TEXT_MAX} characters, or ${LABEL_MAX} in a choice` : error.code || 'error' }); }
    }
    const { open, closed, unread } = this.read();
    // The only open question needs no label to be answered, so one just asked alone and without a label is seen whole.
    const alone = open.length === 1 && !unread.length && asked.length === 1 && asked[0].number === null && sameQuestion(asked[0], open[0]);
    const missing = alone ? [] : open.filter(entry => !showsWhole(reply, entry));
    const was = new Set(before.open.map(entry => entry.number));
    // A Needs you list that names one by its label and its own words left nothing out, though the owner's line still
    // shows its choices as kept.
    return { open, closed, unread, failed, missing, relabelled, twins, dropped: needsYou ? missing.filter(entry => was.has(entry.number) && !afterHead(reply, entry).length) : [] };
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
        const asked = shaped(given.text[0], given.option);
        if (!asked.whole || !given.text[0].endsWith('?')) return fail(`Not saved: a question ends with a question mark and has 2 to ${LETTERS.length} choices.\n${usage}`);
        if (toolkitsOwn(asked.question)) return fail('Not saved: Toolkit keeps its own record of that question (the merge card, governance).');
        const twin = questions.read().open.find(entry => textKey(entry.question) === textKey(asked.question) && !sameQuestion(entry, asked));
        const kept = questions.add(asked);
        stdout.write(`Saved as ${nameOf(kept.number)}. Ask it with that label: **Question ${nameOf(kept.number)}: ${kept.question}**\n${twin ? `${nameOf(twin.number)} asks the same words with other choices, or in another order, and is still open: close it if this one takes its place.\n` : ''}`);
        return 0;
      }
      if (verb === 'close' && only('answer', 'because') && given.answer.length + given.because.length === 1) {
        const number = Number(/^Q([1-9]\d{0,6})$/i.exec(String(label))?.[1]);
        if (!number) return fail(usage);
        if (!questions.close(number)) return fail(`Not saved: no open question ${nameOf(number)}.`);
        stdout.write(`Closed ${nameOf(number)}.\n`);
        return 0;
      }
    } catch (error) {
      if (error.code === 'TOO_LONG') return fail(`Not saved: a question is at most ${TEXT_MAX} characters, and a choice ${LABEL_MAX}.`);
      return fail(`Not saved: the question list in ${questions.folder} could not be read or written (${error.code || 'error'}). Check that folder, then run the command again.`);
    }
    return fail(usage);
  }
}

// ---- showing them ----

const choicesOf = entry => entry.options.map(option => `${option.letter}. ${option.label}`).join('; ');
// One open question, on one line, as the owner reads it at a turn end and the controller in a stop.
const lineOf = entry => `Open question ${nameOf(entry.number)}: ${entry.question} ${choicesOf(entry)}. Reply "${nameOf(entry.number)} A" or in your own words.`;

// Whether `words` (wordsOf) holds every choice of a question with its letter, in order.
function showsChoices(words, entry) {
  let at = 0;
  return entry.options.every(option => {
    const choice = ` ${wordsOf(`${option.letter} ${option.label}`)} `;
    const found = ` ${words} `.indexOf(choice, at);
    at = found + choice.length - 1;
    return found >= 0;
  });
}

// A label that starts a question ("Q4:", "Question Q4:"); one inside a choice or a reason ("In Q4") starts none.
const LABEL_START = /(?=(?<![\p{L}\p{N}])Q\d{1,7}[ \t]*:)/iu;
// What follows an open question's label and its own words, up to the label that starts the next question, as
// wordsOf gives it: one for each place the reply shows them.
function afterHead(reply, entry) {
  if (typeof reply !== 'string') return [];
  const head = ` ${wordsOf(`${nameOf(entry.number)} ${entry.question}`)} `;
  return reply.split(LABEL_START).flatMap(piece => {
    const said = ` ${wordsOf(piece)} `;
    const at = said.indexOf(head);
    return at < 0 ? [] : [said.slice(at + head.length - 1).trim()];
  });
}
// Whether a reply shows an open question whole: its label with its own words right after it, then, before the label
// that starts the next question, every choice with its letter, in order.
const showsWhole = (reply, entry) => afterHead(reply, entry).some(rest => showsChoices(rest, entry));

// What a stop tells the controller while questions are open, or ''.
const stopText = open => (open.length ? [`Questions the owner has not answered (${open.length}):`, ...open.map(entry => `- ${nameOf(entry.number)}: ${entry.question} ${choicesOf(entry)}`),
  `Each is the owner's step until it is closed: put every one on the Needs you list with its label, its words and all its lettered choices. Once the owner answers one, record the answer and run ${CLOSE_ANY}; close one no longer needed with --because "<why>".`].join('\n') : '');

// The faults of a reply against the list (atTurnEnd), as ownerFormat.replyNote gives its own: a question in a shape
// that cannot be kept (unshaped), and one of them shown under an open question's label in other words; one asked
// under a label that is not its own; one asked again with other choices; and a Needs-you list that leaves one out;
// or null.
function listFault({ open = [], dropped = [], relabelled = [], twins = [], unkept = [] }) {
  const listedUnder = ask => open.find(entry => (ask.asked_as || []).includes(entry.number));
  const fresh = unkept.filter(ask => !listedUnder(ask));
  const said = [
    ...unkept.filter(ask => listedUnder(ask)).map(ask => { const listed = listedUnder(ask); return `your question "${cut(ask.question, NAME_MAX)}" is shown under ${nameOf(listed.number)}, which the list holds as "${cut(listed.question, NAME_MAX)}": show ${nameOf(listed.number)} in those words, with its choices, or ask a new question under no label.`; }),
    ...fresh.map(({ question }) => `your question "${cut(question, NAME_MAX)}" was not kept on the list of open questions: that reads only a numbered, fully bold question that ends in "?", each lettered choice nested under it, or the app's box with two reply buttons or more. Keep it with ${command('add --text "<question>?" --option "<choice>" --option "<choice>"')}.`),
    ...relabelled.map(({ entry, label }) => `your question "${cut(entry.question, NAME_MAX)}" carries the label ${nameOf(label)}, which is not its own. It is kept as ${nameOf(entry.number)}: ask it under that label, so the owner's answer reaches it.`),
    ...twins.map(([older, newer]) => `${nameOf(older.number)} and ${nameOf(newer.number)} ask the same words with other choices, or in another order, and both are open: close the one no longer needed.`),
    ...(dropped.length ? [`your Needs you list left out ${dropped.map(entry => nameOf(entry.number)).join(', ')}, which the owner has not answered.`] : []),
  ];
  return said.length ? { outcome: dropped.length ? 'QUESTION_DROPPED' : fresh.length ? 'QUESTION_NOT_KEPT' : 'QUESTION_UNCLEAR', note: `Toolkit owed check: ${said.join(' Also, ')} Now reply with only the whole **Needs you:** list, with every open question on it as "Q<n>: <question> A. <choice>; B. <choice>".` } : null;
}

// ---- reading the owner's reply ----

const LABELLED_ANSWER = /^Q\d{1,7}[ :.)=-]{0,3}[A-H](?:(?:[ ,;.&]{1,3}|,? and )Q\d{1,7}[ :.)=-]{0,3}[A-H])*$/i;
const answerText = prompt => oneLine(prompt).replace(/[.!]+$/, '');
const letterOf = text => /^\(?([A-H])\)?$/i.exec(text)?.[1].toUpperCase();
// Whether a message is only a letter, or letters by label.
const answerShaped = prompt => { const text = answerText(prompt); return Boolean(letterOf(text)) || LABELLED_ANSWER.test(text); };

// What the controller is told when what is open could not be read at all: `why` in a few words.
const unreadContext = why => `Toolkit owner questions: ${why}, so which questions to the owner are open is not known. Apply a letter to none of them: ask the owner, in one line, which question it answers.`;

// Of the questions this chat's last turn asked (`asks`, as shaped, each with `at`, when, and `last`, whether the turn
// ended with it), those open and not on the list, so no question counts as answered or missing because it was never
// kept: the turn end did not run, could not save it, or cannot keep its shape. Each as { question, options, number:
// null, asked_as, remind }: `remind` is false for one that only makes a letter unclear (Toolkit's own, one that is
// not whole, or one from the middle of a turn). A listed one asked under another label gets that label too. Text that
// shows no lettered choices (bold words that end in "?") asks nothing; one that shows them holds a letter wherever its "?"
// is; the app's box always asks.
function notKept(asks, { open, closed }) {
  const loose = [];
  // One whose choices were not read is the listed one with its words, unless it shows lettered choices of its own.
  const same = (entry, ask) => ownLabel(entry, ask) || (ask.whole ? sameQuestion(entry, ask)
    : textKey(entry.question) === textKey(ask.question) && (!A_IN_LINE.test(ask.tail) || showsChoices(wordsOf(ask.tail), entry)));
  for (const ask of asks.filter(entry => entry.whole || entry.lettered || 'box' in entry)) {
    const listed = open.find(entry => same(entry, ask));
    if (listed) {
      if (ask.number && ask.number !== listed.number) listed.asked_as = [...(listed.asked_as || []), ask.number];
      continue;
    }
    if (closed.some(entry => same(entry, ask) && Date.parse(entry.closed_at) >= ask.at)) continue;
    const again = loose.find(entry => sameQuestion(entry, ask));
    const remind = ask.whole && ask.last && !toolkitsOwn(ask.question);
    if (again) again.remind ||= remind;
    else loose.push({ question: ask.question, options: ask.options, number: null, asked_as: ask.number ? [ask.number] : [], remind });
  }
  return loose;
}

// Of `asks` (as questionsIn gives them; `box` marks the app's box), the questions that ask for a choice, in a shape
// that cannot be kept, and are not on the list: the controller is told of each once, with how to keep it (listFault).
const unshaped = (asks, list) => notKept(asks.filter(ask => !ask.whole && (ask.box ? ask.question.includes('?') || cued(ask.question) : ask.choose) && !toolkitsOwn(ask.question)
  && !list.open.some(entry => ownLabel(entry, ask))), list);

// What the controller is told when the owner's message arrives while questions are open: which one it answers, where
// its shape alone says so, and how to close it. Only exact shapes are read: "Q12 A" (one or more), a letter alone, or
// one choice's own words (a tapped button sends those); any other message gets a reminder of what is open. A letter,
// or a choice's words, answers a question only when nothing else may be open: not `unread` (labels of the list that
// could not be read), not `unkept` (notKept), not `governance` (Toolkit's own question, which read this message
// first), and not `blind` (this chat's last turn could not be read). '' when there is nothing to say. It is advice:
// the controller reads every reply itself.
function replyContext(prompt, open, { unread = [], unkept = [], governance = false, blind = false } = {}) {
  if (!open.length && !unread.length && !unkept.some(entry => entry.remind)) return '';
  const text = answerText(prompt);
  const all = [...open, ...unkept];
  const named = entry => `${entry.number ? nameOf(entry.number) : 'one not found on the list'} ("${cut(entry.question, NAME_MAX)}")`;
  const unsure = [...(unread.length ? [`${unread.join(', ')} could not be read and may be open too.`] : []), ...(blind ? ['The end of this chat could not be read, so it may have asked another.'] : [])];
  const say = (...parts) => `Toolkit owner questions: ${[...parts, ...unsure].join(' ')}`;
  const answered = (entry, letter) => {
    const option = entry.options.find(item => item.letter === letter);
    if (!option) return `${named(entry)} has no choice ${letter}: ask in one line which of ${choicesOf(entry)} they mean.`;
    return `${named(entry)}: ${letter}, ${option.label}. If the owner sent this, record the answer, act on it and ${entry.number ? `run ${command(`close ${nameOf(entry.number)} --answer "<the owner's words>"`)}` : 'close nothing, since it is not on the list'}.`;
  };
  if (LABELLED_ANSWER.test(text)) {
    return say('this reply answers by label.', ...[...text.matchAll(/Q(\d{1,7})[ :.)=-]{0,3}([A-H])/gi)].map(([, digits, letter]) => {
      const number = Number(digits);
      const meant = all.filter(entry => entry.number === number || entry.asked_as?.includes(number));
      if (unread.includes(nameOf(number))) return `${nameOf(number)} could not be read: ask in one line what they mean.`;
      if (meant.length > 1) return `${nameOf(number)} was shown for ${meant.length} open questions: ${meant.map(named).join('; ')}. Apply it to none of them: ask the owner, in one line, which question it answers.`;
      return meant.length ? answered(meant[0], letter.toUpperCase()) : `${nameOf(number)} is not open: say so in one line.`;
    }));
  }
  const list = [...all.map(named), ...unread.map(name => `${name} (not read)`), ...(governance ? ['Toolkit\'s own governance question'] : [])];
  const only = list.length === 1 && !unread.length && !blind && !governance;
  const none = `Apply it to none of them${governance ? ', the governance question included' : ''}: ask the owner, in one line, which question it answers`;
  const letter = letterOf(text);
  if (letter && only) return say('one question is open, so this letter answers it.', answered(all[0], letter));
  if (letter) return say(`"${letter}" names no question${unsure.length ? ', and these may be open' : ` and ${list.length} are open`}: ${list.join('; ')}. ${none}${open.length ? ` (they can reply "${nameOf(open[0].number)} ${letter}")` : ''}.`);
  const chosen = all.flatMap(entry => entry.options.filter(option => textKey(option.label) === textKey(text)).map(option => ({ entry, option })));
  if (chosen.length === 1 && !unsure.length && !governance && unkept.every(entry => entry.options.length)) return say('this reply is one choice\'s own words.', answered(chosen[0].entry, chosen[0].option.letter));
  if (chosen.length) return say(`"${cut(text, NAME_MAX)}" is a choice of ${chosen.map(({ entry }) => named(entry)).join(' and ')}, and others may be open too. ${none}.`);
  const reminded = [...open, ...unkept.filter(entry => entry.remind)].map(named);
  return say(...(reminded.length ? [`still open: ${reminded.join('; ')}.`] : []), `If the owner sent this message and it answers one, record it, act on it and run ${CLOSE_ANY}; if one is no longer needed, close it with --because "<why>" instead.`);
}

module.exports = Object.freeze({ KEEP_MS, NAME_MAX, OwnerQuestions, answerShaped, lineOf, listFault, notKept, questionsIn, replyContext, shaped, stopText, unreadContext, unshaped });
