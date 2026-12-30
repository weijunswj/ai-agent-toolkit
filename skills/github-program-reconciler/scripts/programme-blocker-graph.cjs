'use strict';

// Blocker graph checks (#1808, owner 13 Dec 2026, INT-TK421-1721): every controller pass follows each task's
// `task #<n>` blockers through the graph of tasks, so a wait that can never clear is found instead of leaving
// the tasks behind it out of the queue with no finding. On 13 Dec #1256 and #1546 waited on each other, so
// #1047 and the P0 #1678 behind them could never start; #1256 also waited on all of #1467, which gains review
// rows as fast as it ticks them; and #1047 still named closed #1293. Four things are found, each once:
//   loop    tasks whose blockers wait on each other in a loop: every task in it, its blockers, and the
//           tasks waiting behind it; one blocker removed or narrowed clears it
//   closed  a task whose blocker names a closed task, or a row that is ticked, while it is still blocked: remove that
//           blocker
//   whole   a task whose blocker waits on the whole of a task that keeps gaining rows (its page lists an
//           open review row, `PR <n> G2 <id>`, the rows every review round adds, INT-TK421-1643): narrow
//           it to what it needs
//   stuck   a chain of waits ending at a task no lane holds and no build can start: that task, the
//           first that could move, and the tasks waiting behind it
// The edges are each task's holding `task #<n>` blockers (not its lane's own waits) and, for a task never
// started, the unfinished tasks its `after` names, as the pick order reads them. A loop is followed by row too (#1808
// rows 49 and 118): a wait on row 5 of a task follows only what holds that row, so two tasks that wait on different
// rows of each other are no loop, and two rows that wait on each other are one though both tasks have other work. Only a loop holding at least
// one blocker is this check's: a loop of `after` alone is DEPENDENCY_CYCLE's. blockerGraph is pure: the
// caller reads the facts and passes them in. blockerGraphFindings is the sweep's step (Reconciler, after the
// per-task blocker recheck): it builds those facts from the pass and words the findings.

const { checkBlocker } = require('./programme-blockers.cjs');
const { compareVersions } = require('../../../repo/scripts/toolkit-version.cjs');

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

// The loops in what must be done first, as groups of tasks: a node is a task's finish or one named row of it. A finish
// waits for every blocker the task lists, a row for those that hold the whole task or that row, and either for the
// task's unfinished `after`.
function waitLoops(tasks, live, open) {
  const ids = new Map(), owners = new Map();
  const node = (issue, row = null) => {
    const key = row === null ? `${issue}` : `${issue} ${row}`;
    if (!ids.has(key)) { ids.set(key, ids.size); owners.set(ids.get(key), issue); }
    return ids.get(key);
  };
  const waited = new Map([...tasks.keys()].map(issue => [issue, new Set([null])]));
  for (const { blockers } of tasks.values()) for (const entry of blockers) if (entry.row && waited.has(entry.target)) waited.get(entry.target).add(entry.row);
  const edges = new Map();
  for (const [issue, task] of tasks) for (const row of waited.get(issue)) {
    const held = task.blockers.filter(entry => live(entry) && (row === null || !entry.holds || (entry.holds.rows || []).some(number => String(number) === row)));
    edges.set(node(issue, row), [...new Set([...held.map(entry => node(entry.target, entry.row || null)), ...task.after.filter(open).map(target => node(target))])]);
  }
  return loopsOf(edges).map(group => [...new Set(group.map(id => owners.get(id)))].sort((a, b) => a - b)).sort((a, b) => a[0] - b[0]);
}

// The graph's findings. `tasks` maps each unfinished task that waits to { blockers: [{ target, text, row?, holds?, part? }]
// (its `task #<n>` blockers: `row` the row waited on, `holds` the part held, `part` when the rest of the task goes on beside it), after: [issue] (the unfinished tasks its `after` names while never
// started) }. `state(n)` is 'open', 'closed' or undefined (not read); `gaining(n)` true, false or undefined
// (its page not read); `ticked(entry)` true or false for a blocker on a row, or undefined (not read); `moves(n)` is { moves, why } or undefined (not a task of this programme, or not read).
// Returns { loops: [{ tasks, links, behind }], closed: [{ issue, blockers }], whole: [{ issue, blockers }],
// stuck: [{ issue, why, behind }], undecided: { graph, whole: [issue] } }: `graph` is true when a task's
// state was not read, so no loop, closed or stuck finding is decided this pass; `whole` lists the tasks
// whose whole-task wait could not be judged.
function blockerGraph({ tasks, state, gaining, moves, ticked = () => false }) {
  const targets = [...tasks.values()].flatMap(task => [...task.blockers.map(entry => entry.target), ...task.after]);
  const graph = targets.some(target => state(target) === undefined) || [...tasks.values()].some(task => task.blockers.some(entry => entry.row && ticked(entry) === undefined));
  const open = target => state(target) === 'open';
  const live = entry => open(entry.target) && !(entry.row && ticked(entry));
  const holding = task => task.blockers.filter(entry => !entry.part);
  const edges = new Map([...tasks].map(([issue, task]) => [issue, [...new Set([...holding(task).filter(live).map(entry => entry.target), ...task.after.filter(open)])]]));
  const blockerEdge = (from, to) => (tasks.get(from)?.blockers || []).some(entry => entry.target === to);
  const loops = graph ? [] : waitLoops(tasks, live, open).filter(group => group.some(from => group.some(to => blockerEdge(from, to))))
    .map(group => ({ tasks: group, links: group.flatMap(from => tasks.get(from).blockers.filter(entry => group.includes(entry.target)).map(entry => ({ from, ...entry }))), behind: behind(edges, group) }));
  const looped = new Set(loops.flatMap(loop => loop.tasks));
  const closed = graph ? [] : [...tasks].map(([issue, task]) => ({ issue, blockers: task.blockers.filter(entry => (entry.row ? ticked(entry) : state(entry.target) === 'closed')) })).filter(entry => entry.blockers.length);
  const whole = [];
  const wholeUndecided = [];
  for (const [issue, task] of tasks) {
    const named = task.blockers.filter(entry => !entry.row && open(entry.target));
    // One page that could not be read hides no other task that is seen gaining rows.
    const gainers = named.filter(entry => gaining(entry.target) === true);
    if (gainers.length) whole.push({ issue, blockers: gainers });
    else if (named.some(entry => gaining(entry.target) === undefined)) wholeUndecided.push(issue);
  }
  // A chain's end: a task waited on that waits on no open task itself, is in no loop and names no closed
  // task (UNBLOCKED or the closed finding clears that one).
  const ends = graph ? [] : [...new Set([...edges.values()].flat())].filter(issue => !looped.has(issue) && !(edges.get(issue) || []).length
    && !holding(tasks.get(issue) || { blockers: [] }).some(entry => (entry.row ? ticked(entry) : state(entry.target) === 'closed'))).sort((a, b) => a - b);
  const stuck = ends.map(issue => ({ issue, moving: moves(issue) })).filter(entry => entry.moving && entry.moving.moves === false)
    .map(({ issue, moving }) => ({ issue, why: moving.why, behind: behind(edges, [issue]) }));
  return { loops, closed, whole, stuck, undecided: { graph, whole: wholeUndecided } };
}

// The sweep step: the findings to add for this pass, given the parent, its task docs, what the pass observed,
// the findings raised so far, the board facts (Reconciler boardFactsFor), the pass's blocker facts
// (programme-blockers.cjs BlockerFacts) and `helpers`, programme-state.cjs's exports (passed in, not required
// back). Each unfinished task's holding `task #<n>` blockers (and, while never
// started, its unfinished `after` tasks) are followed through the graph, raising BLOCKER_LOOP (on the loop's
// lowest task), BLOCKER_CLOSED (a blocker naming a closed task, unless this pass raised UNBLOCKED for it),
// BLOCKER_WHOLE_TASK (a wait on the whole of a task whose page lists an open review row) and
// BLOCKER_CHAIN_STUCK (on a chain's end that no lane holds and no build can start: parked on hold or set back
// to planned, or out of the pick order with nothing outside the task graph to wait for). A task with an
// UNBLOCKED standing waits on nothing here. A task state this pass could not read decides no loop, closed or
// stuck finding, and a page it did not read no whole-task one: those open and disposed findings are carried as they stand.
// The caller writes them only once the binding's readers know the codes (newReadersReady).
function blockerGraphFindings({ parent, docs, observed, findings, board, facts, helpers }) {
  const { openFindings, isFinished, splitWaits, holdingWaits, taskStarted, pickOrder, workLive, laneHeld, controllerChore, canStart, ownerAsk, uatOwer, taskBand, cutText, publicText, closureRows } = helpers;
  const added = [];
  // A finding this pass cannot decide is carried as it stands, open or disposed: one dropped here would settle as resolved
  // and come back new on the next readable pass, losing the controller's disposal (PR 2107 G2 L4). `carried`: it says nothing of whether the answer still stands.
  const open = [...openFindings(parent.attention || []), ...(parent.attention || []).filter(entry => entry.state === 'disposed')];
  const carry = (codes, issue = null) => added.push(...open.filter(entry => codes.includes(entry.code) && (issue === null || entry.issue === issue)).map(entry => ({ code: entry.code, issue: entry.issue, detail: entry.detail, carried: true })));
  const byIssue = new Map(parent.outcomes.map(outcome => [outcome.issue, outcome]));
  const unblockedNow = new Set(findings.filter(entry => entry.code === 'UNBLOCKED').map(entry => entry.issue));
  const tasks = new Map();
  // A row named by its label is followed by its number, so it meets the blocker that holds that row.
  const rowName = wait => String(facts.row(wait.target, wait.row)?.number ?? wait.row);
  for (const outcome of parent.outcomes) {
    const doc = docs.get(outcome.issue);
    if (!doc || isFinished(outcome, doc) || observed.issues.get(outcome.issue)?.state === 'closed' || board.unblocked.has(outcome.issue) || unblockedNow.has(outcome.issue)) continue;
    const { holding, parts } = splitWaits(doc, parent.parent_issue);
    const blockers = [...holding, ...parts].filter(entry => entry.wait?.kind === 'task').map(entry => ({ target: entry.wait.target, text: entry.text, ...(holding.includes(entry) ? {} : { part: true }),
      ...(entry.wait.row ? { row: rowName(entry.wait) } : {}), ...(entry.wait.holds ? { holds: entry.wait.holds } : {}) }));
    const after = taskStarted(doc) ? [] : (outcome.after || []).filter(number => number !== outcome.issue && byIssue.has(number) && !board.finished.has(number));
    if (blockers.length || after.length) tasks.set(outcome.issue, { blockers, after });
  }
  if (!tasks.size) return added;
  const issueState = number => { const fact = facts.issue(number); return fact === undefined ? undefined : fact === null ? 'missing' : fact.state === 'closed' ? 'closed' : 'open'; };
  const ticked = entry => { const fact = facts.row(entry.target, entry.row); return fact === undefined ? undefined : fact?.state === 'ticked'; };
  const gaining = number => {
    const issue = observed.issues.get(number);
    if (typeof issue?.body !== 'string') return undefined;
    const page = closureRows.open(issue.body);
    return page.unreadable ? undefined : gainsRows(page.rows);
  };
  const picks = new Map(pickOrder(parent, docs, board).rows.map(row => [row.outcome.issue, row]));
  const moves = number => {
    const outcome = byIssue.get(number);
    const doc = docs.get(number);
    if (!outcome || !doc) return undefined;
    if (isFinished(outcome, doc)) return { moves: true };
    const live = workLive(outcome, doc, board);
    const parked = taskStarted(doc) ? require('./programme-lane-cycles.cjs').laneParked(doc) : null;
    if (parked && !live) return { moves: false, why: parked };
    const row = picks.get(number);
    if (live || laneHeld(outcome, doc, board) || controllerChore(outcome, doc, board) || (row && canStart(row))) return { moves: true };
    // The owner's decision, or a UAT owed by the owner or the agent (uatOwer; after merge too), clears without any task moving;
    // so does an owner test owed only through the newest merged PR's UAT line, not yet recorded in state (owedMerged).
    if (ownerAsk(doc) === 'decision' || uatOwer(doc) || board.owedMerged?.has(number)) return { moves: true };
    // A wait outside the task graph (a pull request, a release, the owner, a note) moves on its own; its own findings cover it.
    if (holdingWaits(doc, parent.parent_issue).some(entry => entry.wait?.kind !== 'task')) return { moves: true };
    return { moves: false, why: cutText(publicText(taskBand(outcome, doc, board).reason), 120) };
  };
  const result = blockerGraph({ tasks, state: issueState, gaining, moves, ticked });
  const label = number => `#${number}`;
  const quote = text => `"${cutText(publicText(text), 120)}"`;
  const names = list => list.map(label).join(', ');
  if (result.undecided.graph) carry(['BLOCKER_LOOP', 'BLOCKER_CLOSED', 'BLOCKER_CHAIN_STUCK']);
  for (const loop of result.loops) {
    added.push({ code: 'BLOCKER_LOOP', issue: loop.tasks[0], detail: `${names(loop.tasks)} wait on each other in a loop, so none of them can start: ${loop.links.map(link => `${label(link.from)} ${quote(link.text)}`).join('; ')}${loop.behind.length ? `; waiting behind it: ${names(loop.behind)}` : ''}. Any one of these blockers removed or narrowed clears it` });
  }
  for (const entry of result.closed) {
    // One whose words name something still open holds it yet.
    entry.blockers = entry.blockers.filter(({ text }) => checkBlocker(text, facts, compareVersions, { issue: entry.issue, parent: parent.parent_issue }).result === 'met');
    if (!entry.blockers.length) continue;
    added.push({ code: 'BLOCKER_CLOSED', issue: entry.issue, detail: `it names ${entry.blockers.map(blocker => `${blocker.row ? `row ${blocker.row} of #${blocker.target}, ticked` : `closed #${blocker.target}`}: ${quote(blocker.text)}`).join('; ')}, which holds nothing now: remove it with update --patch` });
  }
  for (const entry of result.whole) {
    added.push({ code: 'BLOCKER_WHOLE_TASK', issue: entry.issue, detail: `it waits on the whole of ${entry.blockers.map(blocker => `#${blocker.target}`).join(', ')}, which keeps gaining rows (its page lists open review rows), so the wait may never clear: ${entry.blockers.map(blocker => quote(blocker.text)).join('; ')}. Controller: narrow it to the row it needs. Where the step it waits for has no row there, add one (row-write --issue ${entry.blockers[0].target} --add --file <the row>), then name it (update --issue ${entry.issue} --patch <file>, the blocker reading "task #${entry.blockers[0].target} row <id>: <why>")` });
  }
  for (const issue of result.undecided.whole) carry(['BLOCKER_WHOLE_TASK'], issue);
  for (const entry of result.stuck) {
    added.push({ code: 'BLOCKER_CHAIN_STUCK', issue: entry.issue, detail: `${names(entry.behind)} wait on it through their blockers, but no lane holds it and no build can start (${entry.why}): it is the first task that could move. Controller: start it, or rewrite the blockers behind it` });
  }
  return added;
}

module.exports = Object.freeze({ REVIEW_ROW, gainsRows, loopsOf, behind, blockerGraph, blockerGraphFindings });
