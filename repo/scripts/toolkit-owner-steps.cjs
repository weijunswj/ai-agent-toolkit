'use strict';

// The owner's own steps that are not done yet, one list per repository (#1808 row 308): what a controller's
// **Needs you:** list asks the owner to do, such as a sign-in or a setting only they can change. The failure it
// prevents: a step named once in a reply was kept nowhere, so it scrolled away and was gone after the next turn, a
// compaction or a takeover, with nobody told it was never done.
//
// It works as the list of open questions does (toolkit-owner-questions.cjs), beside it on this computer and in the
// same kind of files (toolkit-numbered-files.cjs), under labels of its own: N3. Every item of a controller's Needs you
// list joins it (toolkit-needs-you-list.cjs), unless it is a question (the question list keeps those, or says it did
// not), one that only points at the app's question box, a start the reply check sends back (toolkit-owner-format.cjs
// asksToStart), or a step programme state holds (toolkit-owner-held-steps.cjs). What is unsure is kept: a step too many is closed by hand,
// one too few is lost.
//
// Two rules hold it together. A step is all of its item, code block and later paragraphs included, on one line with
// each line of code in backticks; an item is a step already kept only when all of that is the same, letter case
// included, or when it carries that step's own label, title and code: then the newest words stand. And a step programme
// state holds lives there alone: a copy kept before that is not shown meanwhile, and ends once programme state holds
// it no more. Where only its words say that it is that step ('worded', toolkit-owner-held-steps.cjs), a copy is kept
// aside and named to the controller once: until a stop has said so (`unsaid`) it is not closed, and `step ready N3` makes
// it a step of its own (`apart`). New words are judged again.
//
// Toolkit 3.348.0 kept the words after the list with the last step. A step without `own_words` may hold such words: an
// item that is the same without them is that step, and its words stand; until it is named again, each turn end asks for
// that (`aged`). Both go once no computer holds a step kept by 3.348.0.
//
// How it leaves: `step close N3`, with the owner's words, what the controller read, or why it is not needed, which
// stay in the chat. One that comes to wait on something else is put aside with `step wait N3 --on "<what>"`: it leaves
// the owner's list, every stop still names it to the controller, and after a day it is owed a look (waitedItems), so
// it is never forgotten there. It comes back with `step ready N3`, or by being on a Needs you list again.
//
// Accepted gaps: one numbered item is one step or one question, so a step written behind a question, or behind a step
// named by programme state's own title, goes with that one; and a step outside the numbered items is no step.

const path = require('node:path');
const { NumberedFiles } = require('./toolkit-numbered-files.cjs');
const { instructs, needsYouLists, partsOf, unreadHeadings } = require('./toolkit-needs-you-list.cjs');
const { ownerFormat } = require('./toolkit-owner-format.cjs');
const { heldAs } = require('./toolkit-owner-held-steps.cjs');
const { questionsIn } = require('./toolkit-owner-questions.cjs');

const SCHEMA = 'toolkit.owner-step.v1';
const DAY_MS = 24 * 60 * 60 * 1000;
// A step is kept and shown whole, never cut.
const TEXT_MAX = 1000;
const ON_MAX = 200;
// What the prompt line shows of one, and how many it names.
const NAME_MAX = 200;
const NAMED_MAX = 12;
const oneLine = text => String(text ?? '').replace(/[\s\x85]+/g, ' ').trim();
const cut = (text, max) => { const line = oneLine(text); return line.length > max ? `${line.slice(0, max - 3).trimEnd()}...` : line; };
const nameOf = number => `N${number}`;
const command = args => `node "${path.join(__dirname, 'toolkit-owed-check-hook.cjs')}" step ${args}`;
const CLOSE_ANY = `${command('close N<n> --answer "<the owner\'s words>"')} (or --read "<what you read>", or --because "<why it is not needed>")`;

// ---- a step's words ----

// Words in backticks.
const SPAN = /(?<!`)(`+)(?!`)(.*?[^`])\1(?!`)/g;
// Bold marks around words; the "**" of "releases/**" and the "__" of a name are no marks.
const BOLD = /(^|[\s(])(\*\*|__)(?=\S)(.+?)(?<=\S)\2(?=$|[\s).,:;!?])/g;
// Text on one line without its bold, what stands in backticks as it is. One far too long to keep is only put on one line.
function plain(text) {
  if (text.length > 4 * TEXT_MAX) return oneLine(text);
  const spans = [];
  const held = text.replace(/[\0\t\v\f\r\n\x85\u2028\u2029]/g, ' ').replace(SPAN, span => { spans.push(span); return `\0${spans.length - 1}\0`; });
  return oneLine(held).replace(BOLD, '$1$3').replace(/\0(\d+)\0/g, (mark, at) => spans[at]);
}
// A line of code in backticks, one more than it holds in a row.
function inTicks(code) {
  const ticks = '`'.repeat(1 + Math.max(0, ...(code.match(/`+/g) || []).map(run => run.length)));
  return ticks.length > 1 ? `${ticks} ${code} ${ticks}` : `\`${code}\``;
}
const codeOf = step => (step.match(SPAN) || []).join('\n');
const LABEL = /^N([1-9]\d{0,6})[ \t]*:[ \t]*/i;
// The parts of an item ({ text, code }) as { label, title, step }: `step` is all of it on one line, without its label and
// bold, and `title` its bold lead, or its words up to the first colon, or all of them.
function shapedStep(parts) {
  const words = parts.map(({ text, code }) => (code ? inTicks(text) : text));
  const all = plain(words.join(' '));
  const lead = /^\s*(\*\*|__)(.+?)\1/.exec(words[0] ?? '');
  const step = all.replace(LABEL, '');
  const bold = lead ? plain(lead[2]).replace(LABEL, '').replace(/[\s:.]+$/, '') : '';
  return { label: Number(LABEL.exec(all)?.[1]) || null, title: bold || step.split(/:(?:\s|$)/)[0], step };
}
const wholeStep = value => typeof value.step === 'string' && typeof value.title === 'string'
  && (value.waits === undefined || (typeof value.waits?.on === 'string' && Number.isFinite(Date.parse(value.waits.since))));
// Whether `entry`, kept by 3.348.0, is `step` with closing words behind it: a sentence more that asks nothing of the owner
// and holds no code.
function withClosingWords(entry, step) {
  if (entry.own_words || !entry.step.startsWith(`${step} `)) return false;
  const more = entry.step.slice(step.length + 1);
  return !codeOf(more) && !instructs(more) && (/[.!?:][)"'*\u201d]*$/.test(step) || /^[\p{Lu}[#"\u201c]/u.test(more));
}
// Which of `entries` an item is, or null: the one with all its words, else the one whose label, title and code it
// carries, else the one with closing words behind it, but for one the reply has named already (`named`) or names in full
// (`said`).
function keptAs(entries, item, named, said) {
  const free = entries.filter(entry => !named.has(entry.number));
  return entries.find(entry => entry.step.normalize('NFC') === item.step.normalize('NFC'))
    ?? free.find(entry => item.label === entry.number && entry.title === item.title && codeOf(entry.step) === codeOf(item.step))
    ?? free.find(entry => !said.includes(entry.step) && withClosingWords(entry, item.step)) ?? null;
}
const lineOf = entry => `${nameOf(entry.number)}: ${entry.step}`;

// ---- items that are no step of this list ----

// An item that only points at the app's question box ("tap a button below"): the box holds the question.
const POINTS_AT_BOX = /^(?:please )?(?:tap|click|press|pick|choose|select|use|answer|reply)\b[^.;:,`]{0,60}\b(?:buttons?|box|choices?|options?|question|card)\b[^.;:,`]{0,20}\b(?:below|underneath|at the (?:end|bottom)(?: of this (?:turn|message|reply))?)[.!]?$/i;
// Whether another check keeps an item or sends it back: a question, or one of the reply's asks to start a gate
// (`starts`, ownerFormat.startAsks).
function keptElsewhere({ parts, title, step }, starts) {
  const list = `**Needs you:**\n1. ${parts.filter(part => !part.code).map(part => part.text).join('\n')}`;
  return POINTS_AT_BOX.test(step.slice(title.length).replace(/^[\s:.]+/, '')) || questionsIn(list).some(ask => ask.whole || ask.choose) || starts.has(parts);
}

// The items of a reply's Needs you list that no other check keeps, each with `as`, how it is one of `held`, the owner
// steps programme state holds for `repository` (heldAs); and the steps among them.
function itemsIn(reply, held, repository) {
  const starts = ownerFormat.startAsks(reply);
  return needsYouLists(reply).flatMap(list => list.items).map(parts => ({ parts, ...shapedStep(parts) }))
    .filter(item => item.step && !keptElsewhere(item, starts)).map(item => ({ ...item, as: heldAs(item, held, repository) }));
}
const stepsIn = (reply, held = [], repository = '') => itemsIn(reply, held, repository).filter(item => !item.as);

class OwnerSteps {
  #files;
  #nowMs;
  #repository;
  constructor({ folder, repository = '', nowMs = Date.now() }) {
    this.#nowMs = nowMs;
    this.#repository = repository;
    this.#files = new NumberedFiles({ folder, letter: 'N', schema: SCHEMA, whole: wholeStep, nowMs });
  }
  static of(repository, deps = {}) { return new OwnerSteps({ folder: NumberedFiles.folderOf(repository, 'steps', deps.home), repository, nowMs: deps.nowMs }); }

  get folder() { return this.#files.folder; }

  // { open, waiting, elsewhere, unread }: the steps the owner can do now, the ones put aside and the copies of a step
  // programme state holds, oldest first, and the labels of those that could not be read, each of which may be open.
  read() {
    const { open, unread } = this.#files.read();
    const own = open.filter(entry => !entry.held);
    return { open: own.filter(entry => !entry.waits), waiting: own.filter(entry => entry.waits), elsewhere: open.filter(entry => entry.held), unread };
  }

  // Marks each kept step that programme state holds now, but for one made a step of its own, and closes one it held and
  // holds no more, once the controller knows of it. With what it holds not known (no list), nothing changes. Returns those
  // that could not be written ({ step, why }), which stay as they were until the next turn end.
  settle(held) {
    const failed = [];
    if (!Array.isArray(held)) return failed;
    const { open, waiting, elsewhere } = this.read();
    const each = (entries, change) => { for (const entry of entries) try { change(entry); } catch (error) { failed.push({ step: entry.step, why: error.code || 'error' }); } };
    each([...open, ...waiting].filter(entry => !entry.apart), entry => {
      const as = heldAs(entry, held, this.#repository);
      if (as) this.#files.save({ ...entry, held: true, ...(as === 'worded' ? { unsaid: true } : {}) });
    });
    each(elsewhere.filter(entry => !entry.unsaid && !heldAs(entry, held, this.#repository)), entry => this.close(entry.number));
    return failed;
  }

  // A stop has named `entries` to the controller. One that cannot be written is named again.
  told(entries) {
    for (const { unsaid, ...entry } of entries) try { this.#files.save(entry); } catch { /* named again at the next stop */ }
  }

  // The kept step an item is, or null.
  find(item, named = new Set(), said = []) {
    const { open, waiting, elsewhere } = this.read();
    return keptAs([...open, ...waiting, ...elsewhere], item, named, said);
  }

  // Keeps a step and returns it with its number; one already kept (`kept`) is back on the list, with its newest words.
  // `held` is how programme state holds it (heldAs), or null when that is not known: then the mark goes with new words alone.
  add({ label = null, title, step }, { kept = this.find({ label, title, step }), held = null } = {}) {
    if (step.length > TEXT_MAX) throw Object.assign(new Error('too long'), { code: 'TOO_LONG' });
    const same = kept?.step === step;
    const mark = Boolean(held ?? (same && kept.held));
    if (same && !kept.waits && kept.own_words && mark === Boolean(kept.held)) return kept;
    const said = same && kept.held && !kept.unsaid;
    const marks = { own_words: true, ...(mark ? { held: true } : {}), ...(mark && !said && (held === 'worded' || (same && kept.unsaid)) ? { unsaid: true } : {}) };
    if (!kept) return this.#files.add(() => ({ title, step, ...marks }));
    const { waits, held: marked, unsaid, ...entry } = kept;
    return this.#files.save({ ...entry, title, step, ...marks });
  }

  // Closes a step; false when none has that number. The words that closed it stay in the chat.
  close(number) { return this.#files.close(number, { kept: ({ title, step }) => ({ title, step }), blank: { title: '', step: '' } }); }

  // Puts a step aside until `on` is there, or back on the list with none; false when none has that number. A copy of a
  // step programme state holds is a step of its own from then on.
  wait(number, on = null) {
    const entry = this.#files.load(number);
    if (!entry || entry.closed_at) return false;
    const { waits, held, unsaid, ...rest } = entry;
    this.#files.save({ ...rest, ...(held ? { apart: true } : {}), ...(on ? { waits: { on, since: this.#files.now } } : {}) });
    return true;
  }

  // What a turn end does with the list: settles it with what programme state holds, keeps the steps its reply names, then
  // gives { open, waiting, unread, missing, dropped, added, relabelled, failed }: `missing`, those the owner does not see
  // in this reply; `dropped`, those open before it that a Needs you list in it left out; `added`, the ones it is the first
  // to name; `relabelled`, those it named under another one's label ({ entry, label }); `failed`, those that could not
  // be kept ({ step, why }); `taken`, those held aside for their words that no stop has named yet (told); `aged`,
  // those that may still hold closing words; and what of the reply reads as the owner's and is in no step: `aside`, lines
  // after a list, and `headings`, those not read as its heading.
  atTurnEnd({ reply, held = [], needsYou = false }) {
    const failed = this.settle(held);
    // With what programme state holds not known, a copy of it is the owner's to see.
    const now = () => { const { elsewhere, ...list } = this.read(); return Array.isArray(held) ? list : { ...list, open: [...list.open, ...elsewhere] }; };
    const before = now();
    const known = new Set([...before.open, ...before.waiting].map(entry => entry.number));
    const named = new Set(), added = [], relabelled = [];
    const items = itemsIn(reply, held, this.#repository);
    const said = items.map(item => item.step);
    for (const item of items) {
      try {
        const kept = this.find(item, named, said);
        if (item.as && !kept?.apart) {
          // Nothing new is kept of one that is surely the held step; one that only reads so is, to be named only once.
          if (item.as === 'sure' && !kept) continue;
          named.add(this.add(item, { kept, held: item.as }).number);
          continue;
        }
        const entry = this.add(item, { kept, held: Array.isArray(held) ? false : null });
        if (!known.has(entry.number) && !named.has(entry.number)) added.push(entry);
        if (item.label && item.label !== entry.number) relabelled.push({ entry, label: item.label });
        named.add(entry.number);
      } catch (error) { failed.push({ step: item.step, why: error.code === 'TOO_LONG' ? `over ${TEXT_MAX} characters` : error.code || 'error' }); }
    }
    const list = now();
    const missing = list.open.filter(entry => !named.has(entry.number));
    return {
      ...list, missing, added, relabelled, failed,
      dropped: needsYou ? missing.filter(entry => known.has(entry.number)) : [],
      taken: this.read().elsewhere.filter(entry => entry.unsaid),
      aged: list.open.filter(entry => !entry.own_words),
      aside: needsYouLists(reply).flatMap(found => found.aside),
      headings: unreadHeadings(reply),
    };
  }

  // The steps put aside a day ago or more, as items of the owed check's list: each is owed a look at what it waits on.
  waitedItems(waiting) {
    return waiting.filter(entry => this.#nowMs - Date.parse(entry.waits.since) >= DAY_MS)
      .map(entry => ({ key: `ownerstep:${entry.number}:${entry.waits.since}`, section: 'stepwait', daily: true, text: `${lineOf(entry)} (waits on ${entry.waits.on})` }));
  }

  // `step add --text "<title>: <what they do>" | close N<n> --answer|--read|--because "<words>" | wait N<n> --on "<what>" |
  // ready N<n> | list`. Returns the exit code.
  static command(args, { steps, stdout, stderr }) {
    const usage = 'Usage: toolkit-owed-check-hook.cjs step add --text "<title>: <what they do>" | step close N<n> --answer "<the owner\'s words>" | step close N<n> --read "<what you read>" | step close N<n> --because "<why it is not needed>" | step wait N<n> --on "<what it waits on>" | step ready N<n> | step list';
    const fail = text => { stderr.write(`${text}\n`); return 1; };
    const say = text => { stdout.write(`${text}\n`); return 0; };
    const FLAGS = { add: ['--text'], close: ['--answer', '--read', '--because'], wait: ['--on'], ready: [], list: [] };
    const [verb, ...rest] = args;
    if (!Object.hasOwn(FLAGS, verb ?? '')) return fail(usage);
    const number = ['close', 'wait', 'ready'].includes(verb) ? Number(/^N([1-9]\d{0,6})$/i.exec(String(rest.shift()))?.[1]) : null;
    const words = oneLine(rest[1]);
    if (Number.isNaN(number) || rest.length !== (FLAGS[verb].length ? 2 : 0) || (rest.length && (!FLAGS[verb].includes(rest[0]) || !words))) return fail(usage);
    const none = `Not saved: no open step ${nameOf(number)}.`;
    try {
      if (verb === 'list') {
        const { open, waiting, elsewhere, unread } = steps.read();
        if (unread.length) stderr.write(`Could not be read: ${unread.join(', ')} in ${steps.folder}.\n`);
        say([...open.map(lineOf), ...waiting.map(entry => `${lineOf(entry)} (waits on ${entry.waits.on})`), ...elsewhere.map(entry => `${lineOf(entry)} (programme state holds it)`)].join('\n') || (unread.length ? 'No other open steps.' : 'No open steps.'));
        return unread.length ? 1 : 0;
      }
      if (verb === 'add') {
        const kept = steps.add({ ...shapedStep(partsOf(rest[1])), label: null });
        return say(`Saved as ${nameOf(kept.number)}. Name it with that label: **${nameOf(kept.number)}: ${kept.title}:**`);
      }
      if (verb === 'close') return steps.close(number) ? say(`Closed ${nameOf(number)}.`) : fail(none);
      if (words.length > ON_MAX) return fail(`Not saved: say what it waits on in ${ON_MAX} characters.`);
      if (!steps.wait(number, words || null)) return fail(none);
      return say(verb === 'wait' ? `${nameOf(number)} is off the owner's list until step ready ${nameOf(number)}.` : `${nameOf(number)} is on the owner's list again.`);
    } catch (error) {
      if (error.code === 'TOO_LONG') return fail(`Not saved: a step is at most ${TEXT_MAX} characters.`);
      return fail(`Not saved: the owner's steps in ${steps.folder} could not be read or written (${error.code || 'error'}). Check that folder, then run the command again.`);
    }
  }
}

// What a stop tells the controller of the steps, or ''. `lines` are the exact titles of the steps programme state holds that the owner can do now (toolkit-owner-held-steps.cjs heldTitle).
function stopText({ open = [], waiting = [] }, lines = []) {
  return [
    ...(lines.length ? [`Steps programme state holds for the owner (${lines.length}): put each on the Needs you list by exactly this title, then what it needs, and it is not kept twice:`, ...lines.map(title => `- **${title}:** <what they do>`)] : []),
    ...(open.length ? [`Steps of the owner's that are not done (${open.length}):`, ...open.map(entry => `- ${lineOf(entry)}`),
      `Each stays on the Needs you list, as "**N<n>: <title>:** <what they do>", until it is closed. Once one is done, by the owner's words or by what you read yourself, run ${CLOSE_ANY}. One that now waits on something else leaves the list with ${command('wait N<n> --on "<what it waits on>"')}.`] : []),
    ...(waiting.length ? [`Owner steps put aside, not for the Needs you list (${waiting.length}):`, ...waiting.map(entry => `- ${lineOf(entry)} (waits on ${entry.waits.on})`),
      `Once one can be done, run ${command('ready N<n>')} and put it on the Needs you list.`] : []),
  ].join('\n');
}

// The faults of a reply against the list (atTurnEnd), as toolkit-owner-questions.cjs listFault gives its own, or null.
function listFault({ dropped = [], added = [], relabelled = [], taken = [], aged = [], aside = [], headings = [] }) {
  const names = entries => entries.map(entry => `${nameOf(entry.number)} ("${cut(entry.title, NAME_MAX)}")`).join(', ');
  const quoted = lines => `${lines.slice(0, NAMED_MAX).map(line => `"${cut(line, NAME_MAX)}"`).join(', ')}${lines.length > NAMED_MAX ? ` and ${lines.length - NAMED_MAX} more` : ''}`;
  const said = [
    ...(headings.length ? [`${quoted(headings)} is not read as the heading of a Needs you list, so nothing under it is kept: write it as **Needs you:**.`] : []),
    ...(aside.length ? [`these words after the last step read as something the owner does, and no step holds them: ${quoted(aside)}. Put what belongs to a step under it, indented by three spaces, give a step of its own the next number, and leave out what is not the owner's.`] : []),
    ...(taken.length ? [`${names(taken)} ${taken.length === 1 ? 'reads as a step' : 'read as steps'} programme state holds, so the owner sees that record alone, and the copy closes with it. If one asks for anything else, run ${command('ready N<n>')} and it is a step of its own.`] : []),
    ...(aged.length ? [`${names(aged)} ${aged.length === 1 ? 'was' : 'were'} kept by an older Toolkit, which kept words that stood after the list too. Name each by its label and title with only what the owner does: those words replace the old.`] : []),
    ...relabelled.map(({ entry, label }) => `your step "${cut(entry.title, NAME_MAX)}" carries the label ${nameOf(label)}, which is not its own: ${nameOf(label)} is closed, or stands for other words. It is kept as ${nameOf(entry.number)}: name it by that label.`),
    ...(dropped.length ? [`your Needs you list left out ${names(dropped)}, which ${dropped.length === 1 ? 'is' : 'are'} not recorded as done.${added.length ? ` New on it: ${names(added)}; if one is a second copy, close that copy with --because.` : ''} Close one that is done or not needed with ${CLOSE_ANY}, or put one that waits on something else aside with ${command('wait N<n> --on "<what>"')}.`] : []),
  ];
  return said.length ? { outcome: dropped.length ? 'STEP_DROPPED' : 'STEP_UNCLEAR', note: `Toolkit owed check: ${said.join(' Also, ')} Then reply with only the whole **Needs you:** list, with every step on it as "**N<n>: <title>:** <what they do>".` } : null;
}

// What the controller is told of the open steps when a message arrives in its chat, or ''.
function replyContext({ open = [], unread = [] }) {
  if (!open.length && !unread.length) return '';
  const named = open.slice(-NAMED_MAX).map(entry => `${nameOf(entry.number)} ("${cut(entry.step, NAME_MAX)}")`);
  return `Toolkit owner steps: ${[...(open.length ? [`not done yet: ${named.join('; ')}${open.length > NAMED_MAX ? ` and ${open.length - NAMED_MAX} older (${command('list')} lists them)` : ''}. If the owner sent this message and says one is done, record it and run ${CLOSE_ANY}.`] : []), ...(unread.length ? [`${unread.join(', ')} could not be read and may be open too.`] : [])].join(' ')}`;
}

module.exports = Object.freeze({ OwnerSteps, lineOf, listFault, replyContext, shapedStep, stepsIn, stopText });
