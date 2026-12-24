'use strict';

// The owner's own steps that are not done yet, one list per repository (#1808 row 308): what a controller's
// **Needs you:** list asks the owner to do, such as a sign-in or a setting only they can change. The failure it
// prevents: a step named once in a reply was kept nowhere, so it scrolled away and was gone after the next turn, a
// compaction or a takeover, with nobody told it was never done.
//
// It works as the list of open questions does (toolkit-owner-questions.cjs), beside it on this computer and in the
// same kind of files (toolkit-numbered-files.cjs), under labels of its own: N3. Every numbered item of a controller's
// Needs you list joins it, unless it is a question (the question list keeps those, or says it did not), a start the
// reply check sends back (toolkit-owner-format.cjs asksToStart), or, by its exact title, a step programme state holds
// (`Test #7`, `Decide #7`, `Merge OK #7`, `Close #7`). What is unsure is kept: a step too many is closed by hand, one
// too few is lost.
//
// An item is a step already kept when its words are the same, or when it carries that step's own label and title,
// whatever follows them; then the newest words stand. Anything else is a step of its own.
//
// How it leaves: `step close N3`, with the owner's words, what the controller read, or why it is not needed, which
// stay in the chat. One that comes to wait on something else is put aside with `step wait N3 --on "<what>"`: it leaves
// the owner's list, every stop still names it to the controller, and after a day it is owed a look (waitedItems), so
// it is never forgotten there. It comes back with `step ready N3`, or by being on a Needs you list again.
//
// Accepted gaps: one numbered item is one step or one question, so a step written behind a question, or behind a step
// programme state holds, goes with that one; and a step outside the numbered items is no step.

const path = require('node:path');
const { NumberedFiles } = require('./toolkit-numbered-files.cjs');
const { numberedItem, ownerFormat } = require('./toolkit-owner-format.cjs');
const { questionsIn, sameWords } = require('./toolkit-owner-questions.cjs');

const SCHEMA = 'toolkit.owner-step.v1';
const DAY_MS = 24 * 60 * 60 * 1000;
// A step is kept and shown whole, never cut.
const TEXT_MAX = 1000;
const ON_MAX = 200;
// What the prompt line shows of one, and how many it names.
const NAME_MAX = 200;
const NAMED_MAX = 12;
// The title of a step programme state holds, by the kind of owner step (programme-owner-steps.cjs).
const HELD_TITLES = Object.freeze({ uat: 'Test', decision: 'Decide', merge: 'Merge OK', close_ok: 'Close' });

const oneLine = text => String(text ?? '').replace(/[\s\x85]+/g, ' ').trim();
const cut = (text, max) => { const line = oneLine(text); return line.length > max ? `${line.slice(0, max - 3).trimEnd()}...` : line; };
const nameOf = number => `N${number}`;
const command = args => `node "${path.join(__dirname, 'toolkit-owed-check-hook.cjs')}" step ${args}`;
const CLOSE_ANY = `${command('close N<n> --answer "<the owner\'s words>"')} (or --read "<what you read>", or --because "<why it is not needed>")`;

// A step's words as { label, title, step }: `step` without its label and bold, `title` its bold lead, or its words up
// to the first colon, or all of them.
function shapedStep(text) {
  const lead = /^\s*(\*\*|__)(.+?)\1/.exec(text);
  const strip = value => oneLine(value.replace(/\*\*|__/g, '')).replace(/^N[1-9]\d{0,6}[ \t]*:[ \t]*/i, '');
  const label = /^N([1-9]\d{0,6})[ \t]*:/i.exec(oneLine(text.replace(/\*\*|__/g, '')));
  const step = strip(text);
  const bold = lead ? strip(lead[2]).replace(/[\s:.]+$/, '') : '';
  return { label: label ? Number(label[1]) : null, title: bold || step.split(/:(?:\s|$)/)[0], step };
}
const wholeStep = value => typeof value.step === 'string' && typeof value.title === 'string'
  && (value.waits === undefined || (typeof value.waits?.on === 'string' && Number.isFinite(Date.parse(value.waits.since))));
// Which of `entries` an item is: the one whose label and title it carries, else the one with its very words.
const keptAs = (entries, item) => entries.find(entry => item.label === entry.number && sameWords(entry.title, item.title))
  || entries.find(entry => sameWords(entry.step, item.step));
const lineOf = entry => `${nameOf(entry.number)}: ${entry.step}`;

// Whether an item of a Needs you list (its own lines) is a question, or an ask to start a gate, which other checks
// keep or send back.
function keptElsewhere(lines) {
  const list = `**Needs you:**\n1. ${lines.join('\n')}`;
  return questionsIn(list).some(ask => ask.whole || ask.choose) || ownerFormat.asksToStart(list);
}
// The steps a reply's Needs you list asks for, `held` being the owner steps programme state holds.
function stepsIn(reply, held = []) {
  const titles = (Array.isArray(held) ? held : []).map(step => `${HELD_TITLES[step.merge ? 'merge' : step.kind]} #${step.issue}`);
  return ownerFormat.needsYouItems(reply).filter(lines => !keptElsewhere(lines)).map(lines => shapedStep(lines.join('\n')))
    .filter(item => item.step && !titles.some(title => sameWords(title, item.title)));
}

class OwnerSteps {
  #files;
  #nowMs;
  constructor({ folder, nowMs = Date.now() }) {
    this.#nowMs = nowMs;
    this.#files = new NumberedFiles({ folder, letter: 'N', schema: SCHEMA, whole: wholeStep, nowMs });
  }
  static of(repository, deps = {}) { return new OwnerSteps({ folder: NumberedFiles.folderOf(repository, 'steps', deps.home), nowMs: deps.nowMs }); }

  get folder() { return this.#files.folder; }

  // { open, waiting, unread }: the steps the owner can do now, the ones put aside, oldest first, and the labels of
  // those that could not be read, each of which may be open.
  read() {
    const { open, unread } = this.#files.read();
    return { open: open.filter(entry => !entry.waits), waiting: open.filter(entry => entry.waits), unread };
  }

  // Keeps a step and returns it with its number; one already kept is back on the list, with its newest words.
  add({ label = null, title, step }) {
    if (step.length > TEXT_MAX) throw Object.assign(new Error('too long'), { code: 'TOO_LONG' });
    const { open, waiting } = this.read();
    const kept = keptAs([...open, ...waiting], { label, title, step });
    if (!kept) return this.#files.add(() => ({ title, step }));
    if (kept.step === step && !kept.waits) return kept;
    const { waits, ...entry } = kept;
    return this.#files.save({ ...entry, step });
  }

  // Closes a step; false when none has that number. The words that closed it stay in the chat.
  close(number) { return this.#files.close(number, { kept: ({ title, step }) => ({ title, step }), blank: { title: '', step: '' } }); }

  // Puts a step aside until `on` is there, or back on the list with none; false when none has that number.
  wait(number, on = null) {
    const entry = this.#files.load(number);
    if (!entry || entry.closed_at) return false;
    const { waits, ...rest } = entry;
    this.#files.save({ ...rest, ...(on ? { waits: { on, since: this.#files.now } } : {}) });
    return true;
  }

  // What a turn end does with the list: keeps the steps its reply names, then gives { open, waiting, unread, missing,
  // dropped, added, relabelled, failed }: `missing`, those the owner does not see in this reply; `dropped`, those open
  // before it that a Needs you list in it left out; `added`, the ones it is the first to name; `relabelled`, those it
  // named under another one's label ({ entry, label }); and `failed`, those that could not be kept ({ step, why }).
  atTurnEnd({ reply, held = [], needsYou = false }) {
    const before = this.read();
    const known = new Set([...before.open, ...before.waiting].map(entry => entry.number));
    const named = new Set(), added = [], relabelled = [], failed = [];
    for (const item of stepsIn(reply, held)) {
      try {
        const entry = this.add(item);
        if (!known.has(entry.number) && !named.has(entry.number)) added.push(entry);
        if (item.label && item.label !== entry.number) relabelled.push({ entry, label: item.label });
        named.add(entry.number);
      } catch (error) { failed.push({ step: item.step, why: error.code === 'TOO_LONG' ? `over ${TEXT_MAX} characters` : error.code || 'error' }); }
    }
    const list = this.read();
    const missing = list.open.filter(entry => !named.has(entry.number));
    return { ...list, missing, added, relabelled, failed, dropped: needsYou ? missing.filter(entry => known.has(entry.number)) : [] };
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
        const { open, waiting, unread } = steps.read();
        if (unread.length) stderr.write(`Could not be read: ${unread.join(', ')} in ${steps.folder}.\n`);
        say([...open.map(lineOf), ...waiting.map(entry => `${lineOf(entry)} (waits on ${entry.waits.on})`)].join('\n') || (unread.length ? 'No other open steps.' : 'No open steps.'));
        return unread.length ? 1 : 0;
      }
      if (verb === 'add') {
        const kept = steps.add({ ...shapedStep(words), label: null });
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

// What a stop tells the controller of the steps, or ''.
function stopText({ open = [], waiting = [] }) {
  return [
    ...(open.length ? [`Steps of the owner's that are not done (${open.length}):`, ...open.map(entry => `- ${lineOf(entry)}`),
      `Each stays on the Needs you list, as "**N<n>: <title>:** <what they do>", until it is closed. Once one is done, by the owner's words or by what you read yourself, run ${CLOSE_ANY}. One that now waits on something else leaves the list with ${command('wait N<n> --on "<what it waits on>"')}. Programme state keeps its own steps: name one by its title alone, **Test #<n>:**, **Decide #<n>:**, **Merge OK #<n>:** or **Close #<n>:**, and close a copy of it here with --because.`] : []),
    ...(waiting.length ? [`Owner steps put aside, not for the Needs you list (${waiting.length}):`, ...waiting.map(entry => `- ${lineOf(entry)} (waits on ${entry.waits.on})`),
      `Once one can be done, run ${command('ready N<n>')} and put it on the Needs you list.`] : []),
  ].join('\n');
}

// The faults of a reply against the list (atTurnEnd), as toolkit-owner-questions.cjs listFault gives its own, or null.
function listFault({ dropped = [], added = [], relabelled = [] }) {
  const names = entries => entries.map(entry => `${nameOf(entry.number)} ("${cut(entry.title, NAME_MAX)}")`).join(', ');
  const said = [
    ...relabelled.map(({ entry, label }) => `your step "${cut(entry.title, NAME_MAX)}" carries the label ${nameOf(label)}, which is not its own. It is kept as ${nameOf(entry.number)}: name it by that label.`),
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
