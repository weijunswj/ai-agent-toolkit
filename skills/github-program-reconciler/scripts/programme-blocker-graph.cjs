'use strict';

// Blocker graph checks (#1808, owner 13 Dec 2026, INT-TK421-1721): every controller pass follows each task's
// `task #<n>` blockers through the graph of tasks, so a wait that can never clear is found instead of leaving
// the tasks behind it out of the queue with no finding. On 13 Dec #1256 and #1546 waited on each other, so
// #1047 and the P0 #1678 behind them could never start; #1256 also waited on all of #1467, which gains review
// rows as fast as it ticks them; and #1047 still named closed #1293. Four things are found, each once:
//   loop    tasks whose blockers wait on each other in a loop: every task in it, its blockers, and the
//           tasks waiting behind it; one blocker removed or narrowed clears it
//   closed  a task whose blocker names a closed task while it is still blocked: remove that blocker
//   whole   a task whose blocker waits on the whole of a task that keeps gaining rows (its page lists an
//           open review row, `PR <n> G2 <id>`, the rows every review round adds, INT-TK421-1643): narrow
//           it to what it needs
//   stuck   a chain of waits ending at a task no lane holds and no build can start: that task, the
//           first that could move, and the tasks waiting behind it
// The edges are each task's holding `task #<n>` blockers (not its lane's own waits) and, for a task never
// started, the unfinished tasks its `after` names, as the pick order reads them. Only a loop holding at least
// one blocker is this check's: a loop of `after` alone is DEPENDENCY_CYCLE's. Pure: the caller reads the
// facts and passes them in.

// An open review row's label, as gate rules write them: `**PR <n> G2 <id>` (a delta review `G2d` too).
const REVIEW_ROW = /^\*\*PR [1-9][0-9]{0,8} G2d? [A-Z][0-9]{1,3}\b/;

// True when one of a page's open rows (programme-rows.cjs closureRows.open) is a review row.
function gainsRows(rows) {
  return (Array.isArray(rows) ? rows : []).some(row => REVIEW_ROW.test(String(row?.text || '').trim()));
}

// The strongly connected groups of two or more tasks over `edges` (issue -> [issue]), each lowest first,
// the groups by their lowest issue.
function loopsOf(edges) {
  const index = new Map(), low = new Map(), stack = [], onStack = new Set(), groups = [];
  let next = 0;
  const visit = issue => {
    index.set(issue, next); low.set(issue, next); next += 1;
    stack.push(issue); onStack.add(issue);
    for (const target of edges.get(issue) || []) {
      if (!index.has(target)) { visit(target); low.set(issue, Math.min(low.get(issue), low.get(target))); }
      else if (onStack.has(target)) low.set(issue, Math.min(low.get(issue), index.get(target)));
    }
    if (low.get(issue) !== index.get(issue)) return;
    const group = [];
    for (let member = stack.pop(); ; member = stack.pop()) { onStack.delete(member); group.push(member); if (member === issue) break; }
    if (group.length > 1) groups.push(group.sort((a, b) => a - b));
  };
  for (const issue of [...edges.keys()].sort((a, b) => a - b)) if (!index.has(issue)) visit(issue);
  return groups.sort((a, b) => a[0] - b[0]);
}

// The tasks that reach any of `targets` through `edges`, outside `targets`, lowest first.
function behind(edges, targets) {
  const reverse = new Map();
  for (const [from, list] of edges) for (const to of list) reverse.set(to, [...(reverse.get(to) || []), from]);
  const seen = new Set(targets);
  const queue = [...targets];
  while (queue.length) for (const from of reverse.get(queue.shift()) || []) if (!seen.has(from)) { seen.add(from); queue.push(from); }
  return [...seen].filter(issue => !targets.includes(issue)).sort((a, b) => a - b);
}

// The graph's findings. `tasks` maps each unfinished task that waits to { blockers: [{ target, text }]
// (its holding `task #<n>` blockers), after: [issue] (the unfinished tasks its `after` names while never
// started) }. `state(n)` is 'open', 'closed' or undefined (not read); `gaining(n)` true, false or undefined
// (its page not read); `moves(n)` is { moves, why } or undefined (not a task of this programme, or not read).
// Returns { loops: [{ tasks, links, behind }], closed: [{ issue, blockers }], whole: [{ issue, blockers }],
// stuck: [{ issue, why, behind }], undecided: { graph, whole: [issue] } }: `graph` is true when a task's
// state was not read, so no loop, closed or stuck finding is decided this pass; `whole` lists the tasks
// whose whole-task wait could not be judged.
function blockerGraph({ tasks, state, gaining, moves }) {
  const targets = [...tasks.values()].flatMap(task => [...task.blockers.map(entry => entry.target), ...task.after]);
  const graph = targets.some(target => state(target) === undefined);
  const open = target => state(target) === 'open';
  const edges = new Map([...tasks].map(([issue, task]) => [issue, [...new Set([...task.blockers.map(entry => entry.target), ...task.after].filter(open))]]));
  const blockerEdge = (from, to) => (tasks.get(from)?.blockers || []).some(entry => entry.target === to);
  const loops = graph ? [] : loopsOf(edges).filter(group => group.some(from => group.some(to => blockerEdge(from, to))))
    .map(group => ({ tasks: group, links: group.flatMap(from => tasks.get(from).blockers.filter(entry => group.includes(entry.target)).map(entry => ({ from, ...entry }))), behind: behind(edges, group) }));
  const looped = new Set(loops.flatMap(loop => loop.tasks));
  const closed = graph ? [] : [...tasks].map(([issue, task]) => ({ issue, blockers: task.blockers.filter(entry => state(entry.target) === 'closed') })).filter(entry => entry.blockers.length);
  const whole = [];
  const wholeUndecided = [];
  for (const [issue, task] of tasks) {
    const named = task.blockers.filter(entry => open(entry.target));
    if (named.some(entry => gaining(entry.target) === undefined)) { wholeUndecided.push(issue); continue; }
    const gainers = named.filter(entry => gaining(entry.target) === true);
    if (gainers.length) whole.push({ issue, blockers: gainers });
  }
  // A chain's end: a task waited on that waits on no open task itself, is in no loop and names no closed
  // task (UNBLOCKED or the closed finding clears that one).
  const ends = graph ? [] : [...new Set([...edges.values()].flat())].filter(issue => !looped.has(issue) && !(edges.get(issue) || []).length
    && !(tasks.get(issue)?.blockers || []).some(entry => state(entry.target) === 'closed')).sort((a, b) => a - b);
  const stuck = ends.map(issue => ({ issue, moving: moves(issue) })).filter(entry => entry.moving && entry.moving.moves === false)
    .map(({ issue, moving }) => ({ issue, why: moving.why, behind: behind(edges, [issue]) }));
  return { loops, closed, whole, stuck, undecided: { graph, whole: wholeUndecided } };
}

module.exports = Object.freeze({ REVIEW_ROW, gainsRows, loopsOf, behind, blockerGraph });
