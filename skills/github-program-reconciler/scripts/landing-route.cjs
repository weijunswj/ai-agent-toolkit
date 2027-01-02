'use strict';

// Landing route: how the ready pull requests land right now, under the owner's landing rule
// (INT-TK421-1443 and -1444: if main can merge, merge; if it cannot, make or board a train; if a train
// fails, split). It is the one home of that rule: the merge-train finder (`toolkit-merge-train.cjs find`)
// builds its manifest from it, and attention builds its ready-pull-request findings from it. It is also
// the home of land before launch (INT-TK421-1643, INT-TK1467-1): a ready PR holds its own task's next build, and
// nothing else limits builds but the live lane cap (INT-TK1808-6). buildRefusal says why a new G1 build waits, for
// `programme.cjs assign` and `reopen`, and readyReport the same for every task at once. Pure: it reads only what it is
// given, and it never reads GitHub.
//
// The rule, by main's state:
//   - Main free (its required checks done, nothing landing), no open train: one ready pull request
//     merges alone (LAND_ALONE); two or more ready at once go as one train on main (TRAIN_NEW), but one that can
//     merge as it is (`asItIs`) goes first, alone, and the rest after it: a train would only have it wait for a new CI run.
//   - Main busy with its required checks after a merge, no open train: even one ready pull request
//     starts a train on main (TRAIN_NEW); later ready ones board it.
//   - A lone landing in flight (an open pull request that carries its own version bump, with a required
//     check still running at its head), no open train: main is busy, but a train built now would sit on
//     the old main and fight that landing over one version. The ready ones wait for it (WAIT_FOR) and
//     start the next train once it merges. Once its checks are done main counts as free again, so a
//     merge waiting only for the owner's card holds nothing.
//   - An open train: the last train in the queue (the newest at the end of a chain) takes joiners
//     (JOIN) while it waits behind another train, or, at the front, while main's required checks run.
//     It is closed to joiners once they finish, once its own required checks are green at its head while it is
//     at the front (`green`: it is next to merge, and a join would restart its CI and move the owner's merge card
//     back; INT-TK1030-4, narrowed by INT-TK1030-5: a stacked train takes joiners green or not, as catchup reruns
//     its checks). Green means its listed checks passed and GitHub does not hold its merge back; a front train
//     that needs a new head before it can merge (`new_head`: it still owes its catch-up with main, or GitHub blocks it
//     with its listed checks passed) counts as stacked and takes joiners whatever main's checks do. It is also
//     closed once a boarding failed (a member ejected after red CI,
//     or a joiner or member dropped for a conflict: the train body's `Ejected:` lines and `### Ejected`
//     conflict rows, or an `Ejected:` line in a writer's comment on the train pull request, posted at
//     once because its body is not edited while its CI runs), or with `nextTrain`: the ready ones then
//     start the next train behind it (STACK_ONTO). A full train boards none and the rest start the next train (`later`).
//   - With an open train, a lone landing in flight is not looked at: the train rules hold (a rare case).
//
//   landingRoute({ branch, mainRunning, lone, trains, ready, maxMembers, nextTrain, asItIs })
//     branch       the default branch's name
//     mainRunning  whether main's required checks are running at its head
//     lone         the pull request numbers landing alone now (see above), any order
//     trains       the open train pull requests, oldest first: { pr, branch, base, head, aboard, closed, green, new_head }
//                  with `aboard` the pull requests its member table lists, carried ones included, `closed` a failed boarding (failedBoardings)
//                  and, optional (a reader that does not look leaves them out) and only for a train based on the default
//                  branch, `green` whether it can merge at its head and `new_head` why it needs a new one first
//     ready        the ready pull request numbers, in the order they board
//     maxMembers   a train's cap
//     nextTrain    start the next train behind the last one instead of joining it
//     asItIs       optional (a reader that does not look leaves it out): whether a ready one holds main's newest
//                  commit and needs no version bump, asked only where two are ready and main is free
//   returns { main, route, tip, others, board, later, wait_for }
//     main      'free', 'running' (main's required checks) or 'lone' (a lone landing in flight)
//     route     NONE (nothing ready), LAND_ALONE, TRAIN_NEW, JOIN, STACK_ONTO or WAIT_FOR
//     tip       the train joined or stacked onto, else null; others: the other chain ends, if any
//     board     the ready pull requests the route takes now; later: the ones left for the next train
//     wait_for  the lone landing waited for (WAIT_FOR only), else null
//
// In a repository with an always-ask list (owner-ask.cjs) landings that ask the owner and landings that ask nobody are
// kept apart, so work the owner did not list never waits for a card (landingPlans: the same rule once for each kind). A
// landing that asks nobody sees only the open trains that ask nobody. One that asks goes with the open trains that ask,
// or, with none, behind the last one that asks nobody, never the other way round. With no list there is one plan, as above.
// One bounded exception, or asking work could wait for ever while main keeps moving: once the owner's yes finds main
// moved, that yes gives its train one landing turn (landingTurn) of at most TURN_MINUTES, in which other merges wait
// while it catches up, its checks run and the owner is asked again at the new head.

const { counted } = require('./writer-standing.cjs');
const { OwnAccount } = require('./own-account.cjs');

const ROUTES = Object.freeze(['NONE', 'LAND_ALONE', 'TRAIN_NEW', 'JOIN', 'STACK_ONTO', 'WAIT_FOR']);
// A train's cap: `toolkit-merge-train.cjs build` refuses a tenth member (INT-TK1467-1).
const TRAIN_CAP = 9;
// Branches of automation pull requests, which are never task work. Matched whole, so a task branch that
// only looks like one is still task work: the programme file update (toolkit-governance-proposal.cjs) and the
// shard timings refresh (shard-timing-pulls.cjs REFRESH_BRANCH, also a bot's) open from these.
const AUTOMATION_BRANCHES = Object.freeze([/^toolkit\/programme-update-[0-9a-f]{32}$/, /^toolkit\/shard-timings-[0-9a-f]{7}(?:-[1-9][0-9]*)?$/]);

// What keeps a merge train from landing whatever the owner answers: the one rule `land` (toolkit-merge-train.cjs) and find refuse it
// by, with the way out, and the board says it by. mergeHold: GitHub's merge state, as REST or GraphQL spells it. memberHolds: a
// member boarded at `head`, as it is now ({ state, head }; the board also knows what it `lacks`, a word of HOLD_WORDS).
const mergeHold = state => ({ behind: 'behind', dirty: 'conflict', unknown: 'unread' })[String(state ?? 'unknown').toLowerCase()] ?? null;
const memberHolds = ({ head }, now) => [now.state !== 'OPEN' && 'closed', now.head !== head && 'moved', now.lacks].filter(Boolean);
const HOLD_WORDS = Object.freeze({ behind: 'behind main', conflict: 'conflicts with main', unread: 'not known whether it can merge', closed: 'is no longer open', moved: 'moved after boarding', failed: 'failed its review since',
  uat: 'has no valid `UAT:` line', agent: 'has no `Agent UAT: PASSED` line' });
// The first of them in the board's words, or null: { why, sure }, `sure` false where GitHub's answer was not known.
function trainHold(rows, live, state) {
  const [member] = rows.flatMap(row => memberHolds(row, live(row)).map(what => `PR #${row.pr} ${HOLD_WORDS[what]}`)), merge = mergeHold(state);
  return member || merge ? { why: member ?? HOLD_WORDS[merge], sure: Boolean(member) || merge !== 'unread' } : null;
}

// The train new members stack onto: the newest open train no other open train is stacked on, and the
// other chain ends, if any. { tip: null, others: [] } when no train is open.
function stackTip(trains) {
  const bases = new Set(trains.map(entry => entry.base));
  const ends = trains.filter(entry => !bases.has(entry.branch));
  const tip = ends.length ? ends[ends.length - 1] : (trains[trains.length - 1] || null);
  return { tip, others: ends.filter(entry => entry !== tip) };
}

// The failed boardings a train pull request records, as [{ pr, head, reason }]: an `Ejected:` line (a
// member that boarded and left again, after red CI or a failed delta review) or a row of its `### Ejected`
// table whose reason is a conflict with the train (build's or join's). A row for a member already on main
// is not a failure. `head` is the head it left at (its first twelve characters in a line), null when the line names none. Any one closes the train to
// joiners, and ejectedAt keeps the pull request itself off a train until that head moves. `comments` are the train pull request's comments (REST `author_association` or
// GraphQL `authorAssociation`): an `Ejected:` line in one from an account that can write here counts
// too, since eject and join have it posted there at once while the body waits for the train's CI, but
// only when `account` (own-account.cjs: the controller's own account) wrote it; with that account
// unknown no comment counts and only the body decides.
// The body is read as written, not as the page shows it: one more failed boarding read here only makes a pull request wait.
function failedBoardings(body, comments = [], account = null) {
  if (Array.isArray(comments) && comments.length && !(account instanceof OwnAccount)) throw new TypeError('failedBoardings needs the controller\'s own account (own-account.cjs) to read comments');
  const linesOf = text => String(text || '').split(/\r?\n/).map(line => line.trim());
  const ejected = line => {
    const named = /^Ejected: #(\d+) (?:at `?([0-9a-f]{12,40})\b)?/.exec(line);
    return named ? [{ pr: Number(named[1]), head: named[2] || null, reason: /^[^(]*\((.+)\)(?=;|\.?$)/.exec(line)?.[1] || 'no reason recorded' }] : [];
  };
  const found = counted(comments, comment => account.wrote(comment) && linesOf(comment.body).some(line => ejected(line).length)).flatMap(comment => linesOf(comment.body).flatMap(ejected));
  const lines = linesOf(body);
  found.push(...lines.flatMap(ejected));
  const start = lines.findIndex(line => /^#{2,3} Ejected$/.test(line));
  if (start < 0) return found;
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,6} /.test(line)) break;
    const cells = line.split('|').map(cell => cell.trim());
    if (/^#\d+$/.test(cells[1] || '') && /^conflicts with the train\b/.test(cells[3] || '')) found.push({ pr: Number(cells[1].slice(1)), head: /^`?([0-9a-f]{40})`?$/.exec(cells[2])?.[1] || null, reason: cells[3] });
  }
  return found;
}

// The failed boarding among an open train's `failed` (failedBoardings) that keeps pull request `pr` at
// `head` off every train, or null: it left that train at this very head, so boarding it again would fail the
// same way. Its next commit clears it. Find and the turn-end check (TRAIN_BOARD_DUE) both ask here.
function ejectedAt(failed, pr, head) {
  return failed.find(entry => entry.pr === pr && entry.head && String(head || '').startsWith(entry.head)) || null;
}

// Why a pull request open train `train` ejected at its `head` waits, and the way out. A conflict's own next step
// ("land it on its own") is left off: beside that train a lone landing is refused.
function ejectedWhy(train, head, reason) {
  return `train #${train} ejected it at its head ${String(head).slice(0, 12)} (${String(reason).replace(/; land it on its own\b.*$/, '')}): it boards no train until it has a new commit, or that train lands or closes`;
}

// Another account's landing in flight (#1934, one controller per GitHub account, owner decision D2 A),
// the one rule `find` (loneLandings), the sweep (boardingOf) and `build` (trainsBeside) read, so a train
// find writes is one build accepts: of the open trains, `trains` as [{ pr, draft, ours }], each one
// another account opened (every one while the login is unread) that is not a draft, on any base: main,
// another train of theirs, a draft train of theirs or any other branch. Ours waits for it until it lands
// or closes and never joins or stacks onto it, whatever its checks say. A draft train lands nothing until
// it is marked ready, so it holds nothing. Their numbers, lowest first.
function theirLandings(trains) {
  return trains.filter(train => train.ours !== true && train.draft !== true).map(train => train.pr).sort((a, b) => a - b);
}

function landingRoute({ branch, mainRunning = false, lone = [], trains = [], ready = [], maxMembers, nextTrain = false, asItIs = () => false }) {
  if (!Number.isInteger(maxMembers) || maxMembers < 1) throw new TypeError('landingRoute needs a train cap');
  const { tip, others } = stackTip(trains);
  const waiting = tip ? [] : [...new Set(lone)].filter(Number.isInteger).sort((a, b) => a - b);
  const main = waiting.length ? 'lone' : mainRunning ? 'running' : 'free';
  const out = (route, board, later, extra = {}) => ({ main, route, tip: null, others: [], board, later, wait_for: null, ...extra });
  if (!ready.length) return out('NONE', [], []);
  if (waiting.length) return out('WAIT_FOR', [], [...ready], { wait_for: waiting[0] });
  if (!tip) {
    const first = main === 'free' && (ready.length < 2 ? ready[0] : ready.find(asItIs));
    if (first) return out('LAND_ALONE', [first], ready.filter(pr => pr !== first));
    return out('TRAIN_NEW', ready.slice(0, maxMembers), ready.slice(maxMembers));
  }
  const open = !nextTrain && !tip.closed && (tip.base !== branch || Boolean(tip.new_head) || (mainRunning && !tip.green));
  if (open) {
    const room = Math.max(0, maxMembers - (Number.isInteger(tip.aboard) ? tip.aboard : 0));
    return out('JOIN', ready.slice(0, room), ready.slice(room), { tip, others });
  }
  return out('STACK_ONTO', ready.slice(0, maxMembers), ready.slice(maxMembers), { tip, others });
}

// The open trains a landing of one kind goes with, of `trains`: one that asks nobody (`asks` false) goes only with
// those that ask nobody, one that asks with those that ask, or with the others where none does. `asking` is the Set of
// the pull requests, trains included, that ask. find, build and the sweep all read it here.
function trainsOfKind(trains, asking, asks) {
  const some = trains.filter(train => asking.has(train.pr) === asks);
  return asks && !some.length ? trains.filter(train => !asking.has(train.pr)) : some;
}

// landingRoute for each kind of ready pull request, those that ask nobody first: [{ asks, ...landingRoute's answer }].
// With `asking` null (no always-ask list) it is landingRoute's one answer, with no `asks`. `turn` is the train whose
// landing turn runs ({ pr, until }), or null: work that asks nobody waits for it, and it takes no joiners.
// A plan's `behind` says that its train starts behind one of the other kind, and `turn` that a landing turn decided it.
function landingPlans({ asking = null, turn = null, ready = [], trains = [], lone = [], nextTrain = false, ...rest }) {
  if (!asking) return [landingRoute({ ...rest, ready, trains, lone, nextTrain })];
  const plans = [false, true].map(asks => {
    const mine = ready.filter(pr => asking.has(pr) === asks);
    const open = trainsOfKind(trains, asking, asks);
    if (mine.length && turn && !asks) return { asks, main: 'lone', route: 'WAIT_FOR', tip: null, others: [], board: [], later: mine, wait_for: turn.pr, turn };
    const behind = asks && open.length > 0 && !asking.has(open[0].pr);
    const at = turn && open.some(train => train.pr === turn.pr) ? turn : null;
    const plan = landingRoute({ ...rest, ready: mine, trains: open.map(train => (at?.pr === train.pr ? { ...train, closed: true } : train)),
      // Work that asks nobody waits for no other landing that asks.
      lone: asks ? lone : lone.filter(pr => !asking.has(pr)), nextTrain: nextTrain || behind });
    return { asks, ...plan, ...(behind ? { behind } : {}), ...(at && plan.tip?.pr === at.pr ? { turn: at } : {}) };
  });
  const due = plans.filter(plan => plan.route !== 'NONE');
  return due.length ? due : [plans[0]];
}

// The landing turn of open train `train`: { until: its end in milliseconds, yes }, or null when none runs at `now`. It is
// recorded as a comment on the train pull request (turnComment), which the train tool's land words, and it approves
// nothing. Only `account`'s own comments count (own-account.cjs), so nobody else can hold landings up. A comment names
// each answer of the owner it is for, and an answer gives one turn: its first comment decides, which ends at the time it
// names and never later than TURN_MINUTES after GitHub says it was posted. The caller ends it at the landing (the train is open no more) and at a failed check.
const TURN_MINUTES = 60;
const TURN = /^Landing turn: train #([1-9]\d{0,8}) until (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z) \(yes ([0-9a-f]{12}(?: [0-9a-f]{12})*)\)/;
const turnComment = ({ pr, until, yes }) => `Landing turn: train #${pr} until ${new Date(until).toISOString()} (yes ${[yes].flat().join(' ')}): the owner said yes and the default branch moved, so other merges wait while this train catches up. It ends when the train lands, when a required check of it fails, or then. It approves nothing.`;
function landingTurns(comments, account, train) {
  const turns = new Map();
  for (const comment of account.ownComments(comments)) {
    const [, pr, stated, yes] = TURN.exec(String(comment.body || '').split(/\r?\n/)[0].trim()) || [];
    const at = Date.parse(comment.created_at || comment.createdAt);
    if (Number(pr) !== train || !Number.isFinite(at)) continue;
    for (const mark of yes.split(' ')) if (!(turns.get(mark)?.at <= at)) turns.set(mark, { at, until: Math.min(Date.parse(stated) || at, at + TURN_MINUTES * 60000) });
  }
  return turns;
}
function landingTurn(comments, account, train, now) {
  const running = [...landingTurns(comments, account, train)].filter(([, turn]) => turn.until > now).sort(([, a], [, b]) => a.until - b.until);
  return running.length ? { until: running.at(-1)[1].until, yes: running.at(-1)[0] } : null;
}

// The build that live G1 assignment of task `issue`'s document is: { issue, pr, since, fix, others }.
// `doc` is the document as that build's job sees it (programme-jobs.cjs view).
// `pr` is the pull request the task tracks (or null), `since` when the build was handed out (null when the
// document does not say) and `fix` the open pull request it surely works on, or null: its fix round's (fixRound), else the one it returned on (`made`). A
// builder that goes on with another's work (`line`, programme-jobs.cjs worked) has a build that dates from the first of them.
// `others` lists the open pull requests another builder made (programme-jobs.cjs builtByOthers), left out when there is none.
function buildOf(issue, doc, others, build) {
  const { line, pr: made } = build ?? { line: [], pr: null };
  const sessions = doc.private?.gate_sessions;
  const since = (Array.isArray(sessions) ? sessions : []).find(entry => entry.assignment === line.at(-1))?.at ?? null;
  const fix = doc.private?.fix_round;
  return { issue, pr: Number.isSafeInteger(doc.pr?.number) && doc.pr.number > 0 ? doc.pr.number : null, since, fix: fix?.assignment === doc.gate.assignment?.id ? fix?.pr ?? made : made, ...(others.length ? { others } : {}) };
}

// The task's document part `held` (its `private`) with the fix round a new assignment is: `fix_round`
// { assignment, pr }, the open pull request --for-pr named, which a G1 that supersedes another keeps. A review keeps the
// record as it is, so what it reads is still known, and no other start has one. The failures it prevents: a fix round on
// an older pull request counted as one more build, and so did its recheck.
function fixRound(held, { assignment, role, forPr = null }) {
  if (role === 'G2') return held || {};
  const { fix_round: old, ...rest } = held || {};
  const last = Array.isArray(rest.gate_history) ? rest.gate_history.at(-1) : null;
  const pr = role !== 'G1' ? null : forPr ?? (old && last?.ended === 'SUPERSEDED' && last.assignment === old.assignment ? old.pr : null);
  return pr === null ? rest : { ...rest, fix_round: { assignment, pr } };
}
const fixRoundValid = value => Boolean(value) && Object.keys(value).sort().join() === 'assignment,pr' && typeof value.assignment === 'string' && Number.isSafeInteger(value.pr) && value.pr > 0;

// The numbers of `build`'s (buildOf) own pull requests among `prs`, the open ones that claim or track its
// task: the one it surely works on (`fix`), and each opened since the build was handed out. An older one is
// another build's, as is one another builder made (`others`), so neither stands in for this one. The failure this prevents: on 17 Dec 2026 two builds
// with no pull request yet were taken for the other pull requests open on their tasks. Where either time is unknown the pull request stands in.
function ownPrs(build, prs) {
  const made = pr => (build.others || []).includes(pr.number);
  return prs.filter(pr => pr.number === build.fix || (!made(pr) && (!build.since || !pr.created_at || Date.parse(pr.created_at) >= Date.parse(build.since)))).map(pr => pr.number);
}

// Why a new G1 build on task `issue` may not start now, or null when it may: a ready pull request of that same task
// waits to land (LAND_FIRST). It holds only its own task's next build (INT-TK1467-1): a build on another task starts
// beside it. The failure this prevents: on 11 Dec 2026 two ready PRs held every new build on unrelated tasks.
// `ready` are the ready pull requests left waiting: { number, head, tasks, ejected? } with `tasks` the tasks each
// belongs to (programme-state.cjs readyTasks) and `ejected` { train, reason } on one an open train ejected at that
// head, whose step is ejectedWhy's, since find skips it; `findStep` the caller's merge train find, args => command
// (findCommand).
function buildRefusal({ issue, ready = [], findStep = null }) {
  if (!Number.isSafeInteger(issue) || issue < 1) throw new TypeError('buildRefusal needs the task the build is for');
  const own = holding(ready, issue);
  if (!own.length) return null;
  needsFind(findStep);
  const land = own.map(entry => `#${entry.number}${entry.head ? ` at ${String(entry.head).slice(0, 7)}` : ''} (${entry.ejected ? ejectedWhy(entry.ejected.train, entry.head, entry.ejected.reason) : `\`${findStep(`--pr ${entry.number}`)}\``})`).join(', ');
  return { code: 'LAND_FIRST', message: `G1 build not assigned: a ready PR holds its own task's next build, and #${issue}'s ${own.map(entry => `#${entry.number}`).join(', ')} ${own.length === 1 ? 'waits' : 'wait'} to land: ${land}. Builds on other tasks may start beside it. A fix round, main merge or CI fix on an open PR starts with --for-pr <n>. Nothing was written.` };
}

// The ready pull requests that hold task `issue`'s next build: the ones that belong to it. Each entry must
// say which tasks it belongs to, so a ready PR is never silently read as nobody's.
function holding(ready, issue) { return needsTasks(ready).filter(entry => entry.tasks.includes(issue)); }
function needsTasks(ready) {
  if (!ready.every(entry => Array.isArray(entry.tasks))) throw new TypeError('each ready PR needs the tasks it belongs to (programme-state.cjs readyTasks)');
  return ready;
}

// A printed find step must be the installed copy's command (toolkit-landing-commands.cjs train), never a
// checkout's repo/scripts path, which exists only in the Toolkit repository: the caller passes it in.
function needsFind(findStep) { if (typeof findStep !== 'function') throw new TypeError('findStep (args => the installed merge train find) is required to name a ready PR'); }

// The ready pull requests and their steps, as the merge train's `ready` prints them and the controller check's
// `landing` row shows them, from the same read assign makes: { ready, held, line, steps }. `held` are the tasks
// whose own ready PR holds their next build, which buildRefusal refuses. The line names every ready PR with its
// tasks, so a reader that shows only the line (the controller check's compact output keeps three detail lines) still
// names every one, and each gets its `find --pr` step from `findStep`, as the refusal names it; one an open train
// ejected is named apart, with ejectedWhy for its step.
function readyReport({ ready = [], findStep = null }) {
  if (ready.length) needsFind(findStep);
  const list = numbers => numbers.map(number => `#${number}`).join(', ');
  const held = [...new Set(needsTasks(ready).flatMap(entry => entry.tasks))].sort((a, b) => a - b);
  const owners = entry => (entry.tasks.length ? `task${entry.tasks.length === 1 ? '' : 's'} ${list(entry.tasks)}` : 'no task');
  const waiting = (entries, word, name, wait) => (entries.length ? [`${entries.length} ${word}${entries.length === 1 ? '' : 's'} ${entries.map(name).join(', ')} ${entries.length === 1 ? 'waits' : 'wait'} ${wait}, holding only ${entries.length === 1 ? 'its' : 'their'} own task's next build`] : []);
  const line = [...waiting(ready.filter(entry => !entry.ejected), 'ready PR', entry => `#${entry.number} (${owners(entry)})`, 'to land first'),
    ...waiting(ready.filter(entry => entry.ejected), 'ejected PR', entry => `#${entry.number} (${owners(entry)}; ${ejectedWhy(entry.ejected.train, entry.head, entry.ejected.reason)})`, 'for that')].join('; ') || 'no ready PR waits to land';
  const steps = ready.map(entry => `#${entry.number}${entry.head ? ` at ${String(entry.head).slice(0, 7)}` : ''} ${entry.ejected ? `waits: ${ejectedWhy(entry.ejected.train, entry.head, entry.ejected.reason)}` : `is ready to land: ${findStep(`--pr ${entry.number}`)}`}`);
  return { ready: ready.map(entry => ({ number: entry.number, head: entry.head || null, tasks: [...entry.tasks] })), held, line, steps };
}

module.exports = { ROUTES, TRAIN_CAP, AUTOMATION_BRANCHES, buildOf, buildRefusal, ejectedAt, ejectedWhy, failedBoardings, fixRound, fixRoundValid, landingPlans, landingRoute, landingTurn, landingTurns, memberHolds, mergeHold, ownPrs, readyReport, stackTip, theirLandings, trainHold, trainsOfKind, TURN_MINUTES, turnComment };
