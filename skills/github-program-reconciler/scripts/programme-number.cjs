'use strict';

// The queue numbers at work (the rules are programme-queue-numbers.cjs): the number command, the one live read that
// it, the once-a-day check and the controller takeover share, and what `show --queue` prints.
//
//   programme.cjs number --set <task>=<number>[,...] --reason <why> [--shift]   give or change them, the only way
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
      return set.doc;
    } });
    const left = queueNumbers.openProblems(result.doc, open);
    return { ...this.written(result, writer), changed, problems: left, ...this.paint(painter => painter.paintNumbers({ parentDoc: result.doc })),
      next_action: left ? state.queueDueText(left) : 'Every open task has its own queue number; the next refresh redraws the pages and settles the finding.' };
  }
}

// The lane-hop flag (INT-TK421-1603, -1604): a lane stays on its task until every row is done, so more held
// tasks than live lanes means a lane already left a task with open rows. The next pick never hops: it is a held
// task, or one a free lane takes (programme-queue-numbers.cjs startPicks). Null when nothing hops, the live
// lanes are unknown, or there is no lane cap (`uncapped`, INT-TK421-1673).
function laneHop({ held, live }) {
  return Number.isSafeInteger(live) && held.length > live ? { kind: 'over', held: held.length, live } : null;
}

function formatQueue(result) {
  const { rows, cycles, problems } = result.queue;
  const lines = [`Queue of #${result.parent_issue} (state revision ${result.revision}): every open task by its own queue number, lowest first. A free slot takes the lowest number that can start; a task that cannot is skipped and keeps its number, and a lane goes back to its own task. Next: ${result.queue.next ? `#${result.queue.next}` : 'none'}.`,
    ...(rows.length ? rows.map(row => `${row.number ?? '-'}. #${row.issue} · ${row.band} · ${row.why}`) : ['No open tasks.']),
    ...(problems ? [`Queue numbers due: ${state.queueDueText(problems)}.`] : []),
    ...cycles.map(loop => `Loop (after set aside, DEPENDENCY_CYCLE): ${loop.map(number => `#${number}`).join(', ')}`),
    ...(result.verdicts_unread ? [`G2 verdicts not read (${result.verdicts_unread}): a merge due here may be a builder's fix due.`] : []),
    ...laneLines(result.lanes)];
  return `${lines.join('\n')}\n`;
}

// The held tasks and the lane-hop flag under the queue.
function laneLines(lanes) {
  if (!lanes) return [];
  const named = lanes.held.length ? lanes.held.map(number => `#${number}`).join(', ') : 'none';
  const lines = [`Held by their lanes (open rows, no prerequisite block): ${named}; live lanes: ${lanes.live === null ? 'unknown on this computer, so lane-hops were not checked' : lanes.live === 'uncapped' ? 'no cap, so nothing is a lane-hop' : lanes.live}.`];
  if (lanes.hop?.kind === 'over') lines.push(`Lane-hop: ${lanes.hop.held} tasks are held for ${lanes.hop.live} lanes, so a new task started while a lane's task still had open rows. Finish a held task before starting another.`);
  return lines;
}

module.exports = Object.freeze({ NumberCommand, QueueNumberReader, argsProblem, formatQueue, laneHop });
