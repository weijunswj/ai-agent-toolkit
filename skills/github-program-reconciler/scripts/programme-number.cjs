'use strict';

// The queue numbers at work (the rules are programme-queue-numbers.cjs): the number command, the one live read that
// it, the once-a-day check and the controller takeover share, and what `show --queue` prints.
//
//   programme.cjs number --set <task>=<number>[,...] --reason <why> [--shift]   give or change them, the only way
//                                                                               (a number an open task has: only after the owner agreed, named in <why>)
//   programme.cjs number --check                                                read the live task list; exit 1 while one is due

const state = require('./programme-state.cjs');
const queueNumbers = require('./programme-queue-numbers.cjs');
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
    let changed = [];
    const result = this.context.store.mutate('parent', issue, { writer, change: doc => {
      const set = queueNumbers.giveNumbers(doc, given.pairs, { open, shift: Boolean(args.shift), why, at: this.now });
      if (set.refused) throw new ProgrammeError('NUMBER_REFUSED', `No queue number was changed: ${set.refused}.`);
      changed = set.changed;
      // The open QUEUE_NUMBER_DUE settles in this same write, against the same live task list.
      return state.settleQueueFinding(set.doc, queueNumbers.openProblems(set.doc, open), this.now);
    } });
    const left = queueNumbers.openProblems(result.doc, open);
    return { ...this.written(result, writer), changed, problems: left, ...this.paint(painter => painter.paintNumbers({ parentDoc: result.doc })),
      next_action: left ? state.queueDueText(left) : 'Every open task has its own queue number, so QUEUE_NUMBER_DUE is settled; the next refresh redraws the pages.' };
  }
}

/// The queue with what can start in the lanes left (programme-state.cjs explainQueue), and those lanes: the tasks
// that hold one now, lowest queue number first, split into the seated ones within the lane cap `live` (1 to 9, or
// null for a settings file that cannot be used) and the ones that wait (programme-state.cjs laneSeats), and
// `unseen`, what the count cannot see (programme-takeover-work.cjs unseenNote).
// The rows are seated by `live` too, so their bands agree with the lanes said under them.
function queueLanes(parentDoc, children, facts, { live, unseen }) {
  const seats = state.laneSeats(parentDoc, children, facts, live ?? Infinity);
  const lanes = { ...seats, live, unseen };
  const lanesFree = Number.isSafeInteger(live) ? Math.max(0, live - seats.seated.length - seats.waiting.length) : Infinity;
  const seen = Number.isSafeInteger(live) ? { ...facts, laneCap: live, seats: new Set(seats.seated) } : facts;
  return { queue: state.explainQueue(parentDoc, children, seen, { lanesFree }), lanes };
}

function formatQueue(result) {
  const { rows, cycles, problems } = result.queue;
  const lines = [`Queue of #${result.parent_issue} (state revision ${result.revision}): every open task by its own queue number, lowest first. A free slot takes the lowest number that can start; a task that cannot is skipped and keeps its number, and a lent lane goes back to its own task. Next: ${result.queue.next ? `#${result.queue.next}` : 'none'}.`,
    ...(rows.length ? rows.map(row => `${row.number ?? '-'}. #${row.issue} · ${row.band} · ${row.why}`) : ['No open tasks.']),
    ...(problems ? [`Queue numbers due: ${state.queueDueText(problems)}.`] : []),
    ...cycles.map(loop => `Loop (after set aside, DEPENDENCY_CYCLE): ${loop.map(number => `#${number}`).join(', ')}`),
    ...(result.verdicts_unread ? [`G2 verdicts not read (${result.verdicts_unread}): a merge due here may be a builder's fix due.`] : []),
    ...laneLines(result.lanes)];
  return `${lines.join('\n')}\n`;
}

/// The tasks that hold a lane now against the lane cap, under the queue.
function laneLines(lanes) {
  if (!lanes) return [];
  const cap = lanes.live === null ? 'not known (the controller settings file on this computer cannot be used)' : `${lanes.live} at once`;
  const named = list => list.map(issue => `#${issue}`).join(', ');
  return [`Tasks holding a lane now: ${named(lanes.seated) || 'none'} (${lanes.seated.length}; cap: ${cap}).`,
    ...(lanes.waiting.length ? [`Next up for a lane (lower queue numbers hold every lane): ${named(lanes.waiting)}.`] : []),
    ...(lanes.unseen ? [lanes.unseen] : [])];
}

module.exports = Object.freeze({ NumberCommand, QueueNumberReader, argsProblem, formatQueue, queueLanes });
