'use strict';

// The queue numbers at work (the rules are programme-queue-numbers.cjs): the number command, the one live read that
// it, the once-a-day check and the controller takeover share, and what `show --queue` prints.
//
//   programme.cjs number --set <task>=<number>[,...] --reason <why> [--shift]   give or change them, the only way
//                                                                               (a number an open task has: only after the owner agreed, named in <why>;
//                                                                               0 is urgent work, once every Toolkit copy here reads it)
//   programme.cjs number --check                                                read the live task list; exit 1 while one is due

const state = require('./programme-state.cjs');
const queueNumbers = require('./programme-queue-numbers.cjs');
const { queueAnswers } = require('./programme-queue-answers.cjs');
const { cycleText } = require('./programme-lane-cycles.cjs');
const { ProgrammeError } = state;

// The numbers against the LIVE task list: the repository's open issues under the parent, read now in one
// request per hundred open issues, never the stored finding a sweep may have missed.
class QueueNumberReader {
  // `binding` names the programme's parent and every registered one; the open issues and their parent chains are
  // read as the inventory reads them (programme-state.cjs ProgrammeInventory).
  constructor({ transport, repository, binding }) {
    this.inventory = new state.ProgrammeInventory({ transport, repository, parents: state.registeredParents(binding) });
    this.parent = binding.parent_issue;
  }

  // The issue numbers of the programme's open tasks: every open issue whose chain of parents reaches the
  // programme's parent, and a catalogued one that hangs under no parent.
  openTasks(outcomes) {
    const issues = this.inventory.openIssues();
    const known = new Map(issues);
    const catalogued = new Set(outcomes.map(outcome => outcome.issue));
    return new Set([...issues.values()].filter(issue => !this.inventory.parents.has(issue.number)
      && (issue.parent === null ? catalogued.has(issue.number) : this.inventory.registeredRoot(issue.number, known) === this.parent)).map(issue => issue.number));
  }

  // { open, problems }: the open tasks, and their problems against the stored parent document.
  read(doc) {
    const open = this.openTasks(doc.outcomes);
    return { open, problems: queueNumbers.openProblems(doc, open) };
  }
}

const CHECK_KEYS = ['check'];
const SET_KEYS = ['set', 'reason', 'shift', 'controller', 'session', 'prefix'];
// What is wrong with a command line's use of number, --set, --shift and --check, or null.
function argsProblem(args) {
  if (args.command !== 'number') return args.set === undefined && !args.shift && !args.check ? null : '--set, --shift and --check go with number.';
  const extra = Object.keys(args).filter(key => !['command', 'json', 'repo-root', ...(args.check ? CHECK_KEYS : SET_KEYS)].includes(key));
  if (extra.length && args.check) return `number --check takes only --json and --repo-root (got --${extra[0]}); it reads and writes nothing.`;
  if (extra.length) return `number takes only --set, --reason, --shift, --controller, --session, --json and --repo-root (got --${extra[0]}).`;
  return args.check || (args.set && args.reason) ? null : 'number needs --set <task>=<number>[,...] and --reason <why>, or --check.';
}

// Queue 0 is written only once no Toolkit copy here could refuse the parent document for it (programme-readers.cjs):
// an older copy knows no `urgent` on a catalogue entry and refuses the whole parent, so every programme command there
// would stop.
function refuseQueueZeroTooEarly(binding, pairs) {
  const { readersReady, QUEUE_ZERO_READERS_SINCE } = require('./programme-readers.cjs');
  const zero = pairs.filter(([, number]) => number === queueNumbers.QUEUE_ZERO).map(([issue]) => `#${issue}`);
  if (!zero.length || readersReady(binding, QUEUE_ZERO_READERS_SINCE)) return;
  throw new ProgrammeError('READERS_NOT_READY', `Queue 0 (${zero.join(', ')}) is written only once every Toolkit copy here can read it: the binding's min_toolkit must be ${QUEUE_ZERO_READERS_SINCE} or later (now ${binding?.min_toolkit || 'not set'}), as an older copy refuses the whole parent document. No queue number was changed. Controller: raise min_toolkit to that release first (refresh governance), then run this again.`);
}

class NumberCommand {
  // `context` is the command's own; `holder(doc)` gives the writer that holds the parent, or refuses; `paint(run)`
  // draws with a row painter, and `written(result, writer)` words a parent write; both return what to report.
  constructor({ context, now, holder, paint, written }) { Object.assign(this, { context, now, holder, paint, written }); }

  // The open tasks are read live first. --check stops there; --set writes the numbers with when and why, and
  // draws the programme page's Queue # column and row order at once.
  run(args, parentDoc) {
    const { open, problems } = new QueueNumberReader(this.context).read(parentDoc);
    if (args.check) return { mode: 'check', parent_issue: parentDoc.parent_issue, open: open.size, problems, text: problems ? state.queueDueText(problems) : `Queue numbers: every open task has its own (${open.size})` };
    return this.set(args, parentDoc.parent_issue, open, this.holder(parentDoc));
  }

  set(args, issue, open, writer) {
    const given = queueNumbers.readPairs(args.set);
    const why = String(args.reason).trim();
    if (given.error) throw new ProgrammeError('USAGE', `--set: ${given.error}.`);
    if (why.length > queueNumbers.WHY_LIMIT) throw new ProgrammeError('USAGE', `--reason is at most ${queueNumbers.WHY_LIMIT} characters.`);
    refuseQueueZeroTooEarly(this.context.binding, given.pairs);
    let changed = [];
    const result = this.context.store.mutate('parent', issue, { writer, change: doc => {
      const set = queueNumbers.giveNumbers(doc, given.pairs, { open, shift: Boolean(args.shift), why, at: this.now });
      if (set.refused) throw new ProgrammeError('NUMBER_REFUSED', `No queue number was changed: ${set.refused}.`);
      changed = set.changed;
      // The open QUEUE_NUMBER_DUE settles in this same write, against the same live task list.
      return state.settleQueueFinding(set.doc, queueNumbers.openProblems(set.doc, open), this.now, state.factsReady(this.context.binding));
    } });
    const left = queueNumbers.openProblems(result.doc, open);
    return { ...this.written(result, writer), changed, problems: left, ...this.paint(painter => painter.paintNumbers({ parentDoc: result.doc })),
      next_action: left ? state.queueDueText(left) : 'Every open task has its own queue number, so QUEUE_NUMBER_DUE is settled; the next refresh redraws the pages.' };
  }
}

// The queue with what can start in the lanes left (programme-state.cjs explainQueue), and those lanes: the pull
// request cycles that move (programme-state.cjs liveCycles), those that wait (`waiting`), the lane cap `live` (1 to 9, or null for a settings file that cannot be
// used; `cloud` where no settings are kept, so Toolkit's default), `unseen`, what the count cannot see
// (programme-takeover-work.cjs unseenNote), and `passed`, why each open start went past the tasks ahead of it
// (programme-queue-answers.cjs queueAnswers).
function queueLanes(parentDoc, children, facts, { live, cloud = false, unseen }) {
  const lanes = { cycles: state.liveCycles(parentDoc, children, facts), waiting: state.waitingCycles(parentDoc, children, facts), live, cloud, unseen, passed: queueAnswers(children) };
  const lanesFree = Number.isSafeInteger(live) ? Math.max(0, live - lanes.cycles.length) : Infinity;
  return { queue: state.explainQueue(parentDoc, children, facts, { lanesFree }), lanes };
}

// The queue's next pick as its header says it (state.explainQueue): a landing names its pull requests, a task at
// work its next slice, then the next task.
function nextText({ next, more, then, land }) {
  if (!next) return 'none';
  if (land.length) return `land PR ${land.map(pr => `#${pr}`).join(', ')} of #${next}`;
  return more ? `another conflict-free slice of #${next} beside its running one, if it has one${then ? `, then #${then}` : ''}` : `#${next}`;
}

function formatQueue(result) {
  const { rows, cycles, problems } = result.queue;
  const lines = [`Queue of #${result.parent_issue} (state revision ${result.revision}): every open task in the order a free lane takes them: WAITING MERGE first, then UNBLOCKED, then new work, each by its own queue number, lowest first; a task a start skipped as no chat could open for it goes ahead of its group. A free lane takes the first that can start; a task that cannot is passed over and keeps its number, and a task already at work takes another conflict-free slice beside its running one, as many as it has. Next: ${nextText(result.queue)}.`,
    ...(rows.length ? rows.map(row => `${row.number ?? '-'}. #${row.issue} · ${row.band} · ${row.why}`) : ['No open tasks.']),
    ...(problems ? [`Queue numbers due: ${state.queueDueText(problems)}.`] : []),
    ...cycles.map(loop => `Loop (after set aside, DEPENDENCY_CYCLE): ${loop.map(number => `#${number}`).join(', ')}`),
    ...(result.verdicts_unread ? ['The G2 verdicts could not be read this time: a merge due here may be a builder\'s fix due.'] : []),
    ...laneLines(result.lanes)];
  return `${lines.join('\n')}\n`;
}

// The lanes in use against the lane cap, under the queue (#1808 row 186): "N lanes in use, cap C", each live cycle named.
// Over a lowered cap every running cycle goes on and no new one starts until the count is under it.
function laneLines(lanes) {
  if (!lanes) return [];
  const used = lanes.cycles.length;
  const cap = lanes.live === null ? 'cap not known (the controller settings file on this computer cannot be used)' : `cap ${lanes.live}${lanes.cloud ? " (Toolkit's default: no controller settings are kept where this runs)" : ''}`;
  const over = Number.isSafeInteger(lanes.live) && used > lanes.live ? ` Over the cap: every running cycle goes on, and no new one starts until fewer than ${lanes.live} run.` : '';
  return [`${used} ${used === 1 ? 'lane' : 'lanes'} in use, ${cap}: ${lanes.cycles.map(cycleText).join(', ') || 'none'}.${over}`,
    ...(lanes.waiting.length ? [`Waiting, so they hold no lane: ${lanes.waiting.map(cycleText).join(', ')}.`] : []), ...(lanes.unseen ? [lanes.unseen] : []),
    ...lanes.passed.map(({ issue, assignment, answer }) => `#${issue} ${assignment}: ${answer}`)];
}

module.exports = Object.freeze({ NumberCommand, QueueNumberReader, argsProblem, formatQueue, queueLanes });
