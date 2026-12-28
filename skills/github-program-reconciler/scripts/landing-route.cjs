'use strict';

// Landing route: how the ready pull requests land right now, under the owner's landing rule
// (INT-TK421-1443 and -1444: if main can merge, merge; if it cannot, make or board a train; if a train
// fails, split). It is the one home of that rule: the merge-train finder (`toolkit-merge-train.cjs find`)
// builds its manifest from it, and attention builds its ready-pull-request findings from it. It is also
// the home of the open-PR cap and land before launch (INT-TK421-1643, INT-TK1467-1: a ready PR holds its
// own task's next build, and at 9 open task PRs new builds wait): openPrLoad counts the open task work and
// buildRefusal says why a new G1 build waits, for `programme.cjs assign` and `reopen`; loadReport gives the same answer as
// the load line `toolkit-merge-train.cjs load` and `find` print. Pure: it reads only what it is
// given, and it never reads GitHub.
//
// The rule, by main's state:
//   - Main free (its required checks done, nothing landing), no open train: one ready pull request
//     merges alone (LAND_ALONE); two or more ready at once go as one train on main (TRAIN_NEW).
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
//   landingRoute({ branch, mainRunning, lone, trains, ready, maxMembers, nextTrain })
//     branch       the default branch's name
//     mainRunning  whether main's required checks are running at its head
//     lone         the pull request numbers landing alone now (see above), any order
//     trains       the open train pull requests, oldest first: { pr, branch, base, head, aboard, closed, green, new_head }
//                  with `aboard` the pull requests its member table lists, carried ones included, `closed` a failed boarding (failedBoardings)
//                  and, optional (a reader that does not look leaves them out) and only for a train based on the default
//                  branch, `green` whether it can merge at its head and `new_head` why it needs a new one first
//     ready        the ready pull request numbers, oldest first
//     maxMembers   a train's cap
//     nextTrain    start the next train behind the last one instead of joining it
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
// The open-PR cap: at this much open task work a new G1 build waits (openPrLoad, buildRefusal). It counts
// G1 and G2 work (an open task PR keeps its slot from build through review and fix rounds until it lands,
// plus each build with no PR yet); G0 is outside it. It is the second layer of the gate start check, after
// the lane cap (programme.cjs refuseStart), and never frees or adds a lane. It holds
// in every repository with Toolkit's GitHub governance on (`programme.cjs assign` and `reopen` run only
// there), always at 9 (INT-TK1467-1), with no per-repository setting and no override: land pull requests to go on.
const OPEN_PR_CAP = 9;
// Branches of automation pull requests, which are never task work. Matched whole, so a task branch that
// only looks like one still counts: the programme file update (toolkit-governance-proposal.cjs) and the
// shard timings refresh (shard-timing-pulls.cjs REFRESH_BRANCH, also a bot's) open from these.
const AUTOMATION_BRANCHES = Object.freeze([/^toolkit\/programme-update-[0-9a-f]{32}$/, /^toolkit\/shard-timings-[0-9a-f]{7}(?:-[1-9][0-9]*)?$/]);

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
function failedBoardings(body, comments = [], account = null) {
  if (Array.isArray(comments) && comments.length && !(account instanceof OwnAccount)) throw new TypeError('failedBoardings needs the controller\'s own account (own-account.cjs) to read comments');
  const linesOf = text => String(text || '').split(/\r?\n/).map(line => line.trim());
  const ejected = line => {
    const named = /^Ejected: #(\d+) (?:at `?([0-9a-f]{12,40})\b)?/.exec(line);
    return named ? [{ pr: Number(named[1]), head: named[2] || null, reason: /\((.+)\)(?=;|\.?$)/.exec(line)?.[1] || 'no reason recorded' }] : [];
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

function landingRoute({ branch, mainRunning = false, lone = [], trains = [], ready = [], maxMembers, nextTrain = false }) {
  if (!Number.isInteger(maxMembers) || maxMembers < 1) throw new TypeError('landingRoute needs a train cap');
  const { tip, others } = stackTip(trains);
  const waiting = tip ? [] : [...new Set(lone)].filter(Number.isInteger).sort((a, b) => a - b);
  const main = waiting.length ? 'lone' : mainRunning ? 'running' : 'free';
  const out = (route, board, later, extra = {}) => ({ main, route, tip: null, others: [], board, later, wait_for: null, ...extra });
  if (!ready.length) return out('NONE', [], []);
  if (waiting.length) return out('WAIT_FOR', [], [...ready], { wait_for: waiting[0] });
  if (!tip) {
    if (ready.length < 2 && main === 'free') return out('LAND_ALONE', [...ready], []);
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

// The open task work the open-PR cap counts: every open task pull request (drafts, ones waiting on the
// owner's merge and ones held on purpose included, stacked ones too), plus each G1 build that no
// counted pull request claims yet. Never counted: a merge train (this repository's own pull request with
// the member table; its members count once each), a bot's pull request (dependency updates included),
// an automation branch (AUTOMATION_BRANCHES), or a fork's head (or one whose head repository is gone).
// Nor does the work of a task another open task blocks with nobody at work on it (INT-TK421-1759, -1837): `blocked` names each of those tasks, and a
// pull request whose every task is one of them, or a build on one, is listed in `waits` and counts again once the
// task is unblocked. A pull request another task shares, or no task owns, counts. The failure it prevents: on 17 Dec
// 2026 a pull request held a slot for three days while its task waited for another one.
// Only the task pull requests `account` opened count (one controller per GitHub account, #1934): another
// account's are listed in `others`, never counted, and a build whose only claiming pull request is
// another account's still counts as a build with no PR yet. With `account` unknown every task pull
// request counts and `unread` says why, so the cap never reads lower than it is.
//   open        the open pull requests: { number, state, branch, author, head_repo, train, tasks }, `tasks` the
//               tasks each belongs to (none given: no task is known)
//   blocked     the blocked tasks: [{ issue, on }], `on` the open tasks each waits for (programme-state.cjs blockedTasks)
//   builds      the live G1 gates: { issue, on, prs } with `on` the pull request it surely works on (buildOf `fix`) or null
//               and `prs` the build's own open pull requests (ownPrs). Two
//               slices at build on one task are two builds, and one pull request stands in for only one of them
//   repository  this repository, owner/name
//   isBot       whether a pull request author is a bot
//   account     the controller's own account (own-account.cjs)
// returns { count, prs, builds, others, waits, unread }: the counted pull request numbers, the task number of each build
// and the other accounts' task pull request numbers, each ascending, the work left out as [{ pr, issue, on }] (`pr`
// null for a build with no pull request), and why the account is unknown (or null).
function openPrLoad({ open = [], builds = [], blocked = [], repository, isBot, account }) {
  if (!repository || typeof isBot !== 'function') throw new TypeError('openPrLoad needs the repository and a bot test');
  if (!(account instanceof OwnAccount)) throw new TypeError('openPrLoad needs the controller\'s own account (own-account.cjs)');
  const here = String(repository).toLowerCase();
  const taskPr = pr => pr.state === 'OPEN' && Boolean(pr.head_repo) && String(pr.head_repo).toLowerCase() === here && !(pr.train || []).length
    && !isBot(String(pr.author || '')) && !AUTOMATION_BRANCHES.some(pattern => pattern.test(String(pr.branch || '')));
  const tasks = open.filter(taskPr);
  const ours = pr => !account.known || account.opened(pr);
  const numbers = list => [...new Set(list.map(pr => pr.number))].sort((a, b) => a - b);
  const waitsOn = new Map(blocked.map(entry => [entry.issue, entry.on]));
  const held = pr => Boolean(pr.tasks?.length) && pr.tasks.every(issue => waitsOn.has(issue));
  const prs = numbers(tasks.filter(pr => ours(pr) && !held(pr)));
  const left = tasks.filter(pr => ours(pr) && held(pr)).sort((a, b) => a.number - b.number);
  const claimed = new Set([...prs, ...left.map(pr => pr.number)]);
  const alone = buildsAlone(builds, claimed);
  const waiting = alone.filter(issue => !waitsOn.has(issue));
  const waits = [...left.flatMap(pr => pr.tasks.map(issue => ({ pr: pr.number, issue, on: waitsOn.get(issue) }))),
    ...alone.filter(issue => waitsOn.has(issue)).map(issue => ({ pr: null, issue, on: waitsOn.get(issue) }))];
  return { count: prs.length + waiting.length, prs, builds: waiting, others: numbers(tasks.filter(pr => !ours(pr))), waits, unread: account.known ? null : account.reason };
}

// The task number of each build no counted pull request (`claimed`) stands in for, ascending: each pull request
// stands in for one build at most, whichever tasks it names, matched so that as many builds as can be have one. Those a
// build surely works on stand in for every such build and no other: a fix round and the builder it helps are on one.
function buildsAlone(builds, claimed) {
  const taken = new Map();
  const sure = build => claimed.has(build.on);
  const theirs = new Set(builds.filter(sure).map(build => build.on));
  const place = (build, seen) => (build.prs || []).filter(number => claimed.has(number) && !theirs.has(number)).some(number => {
    if (seen.has(number)) return false;
    seen.add(number);
    if (taken.has(number) && !place(taken.get(number), seen)) return false;
    taken.set(number, build);
    return true;
  });
  return builds.filter(build => !sure(build) && !place(build, new Set())).map(build => build.issue).sort((a, b) => a - b);
}

// The work openPrLoad left out (its `waits`), in words: '' for none.
function waitsNote(load) {
  const list = numbers => numbers.map(number => `#${number}`).join(', ');
  const parts = (load.waits || []).map(entry => `${entry.pr === null ? 'the build' : `PR #${entry.pr}`} on #${entry.issue}, which waits for ${list(entry.on)}`);
  return parts.length ? `; not counted while another task blocks it: ${parts.join('; ')}` : '';
}

// The build that live G1 assignment of task `issue`'s document is, for the count above: { issue, pr, since, fix, others }.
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
// with no pull request yet were left out of the count because their tasks had other pull requests open, so a
// slot that was taken read as free. Where either time is unknown the pull request stands in.
function ownPrs(build, prs) {
  const made = pr => (build.others || []).includes(pr.number);
  return prs.filter(pr => pr.number === build.fix || (!made(pr) && (!build.since || !pr.created_at || Date.parse(pr.created_at) >= Date.parse(build.since)))).map(pr => pr.number);
}

// The load line's read-only part about other accounts (openPrLoad's `others` and `unread`): the other
// accounts' open task pull requests, named and left alone, or why every one counts. '' for neither.
function accountsNote(load) {
  const others = Array.isArray(load.others) ? load.others : [];
  if (load.unread) return `; your GitHub login could not be read (${load.unread}), so every open task PR counts, whoever opened it`;
  return others.length ? `; other accounts' open PRs ${others.map(number => `#${number}`).join(', ')} ${others.length === 1 ? 'is' : 'are'} left alone and not counted` : '';
}

// Why a new G1 build on task `issue` may not start now, or null when it may: a ready pull request of that
// same task waits to land (LAND_FIRST), or the open task work is at the cap (OPEN_PR_CAP). A ready PR holds
// only its own task's next build (INT-TK1467-1): a build on another task starts beside it, and the cap still
// counts all task work. The failure this prevents: on 11 Dec 2026 two ready PRs held every new build on
// unrelated tasks. `load` is openPrLoad's; `ready` the ready pull requests left waiting: { number, head,
// tasks, ejected? } with `tasks` the tasks each belongs to (programme-state.cjs readyTasks) and `ejected` { train,
// reason } on one an open train ejected at that head, whose step is ejectedWhy's, since find skips it; `skipped` the
// tasks whose G1 gate is still live though the task is finished, which count as nothing; `interruptStep`
// the runnable interrupt command the caller builds (programmeCommand), which clears a counted build that
// is no longer running; `findStep` the caller's merge train find, args => command (findCommand). The message
// names the count, what counts, what is left out and what to land, that step when a build is counted, and that
// fix rounds, G2 and G0 need no room under it (the lane cap still holds them).
function buildRefusal({ issue, load, ready = [], skipped = [], interruptStep = null, findStep = null, cap = OPEN_PR_CAP }) {
  if (!Number.isSafeInteger(issue) || issue < 1) throw new TypeError('buildRefusal needs the task the build is for');
  const own = holding(ready, issue);
  const over = atCap(load, cap);
  if (!own.length && !over) return null;
  needsFind(findStep);
  const list = numbers => numbers.map(number => `#${number}`).join(', ');
  const counted = [load.prs.length ? `PRs ${list(load.prs)}` : 'no PRs', ...(load.builds.length ? [`builds with no PR yet on ${list(load.builds)}`] : [])].join('; ');
  const left = `${skipped.length ? `; not counted: G1 gates left live on finished tasks ${list(skipped)}` : ''}${waitsNote(load)}`;
  const work = `Open task work is ${load.count} of ${cap} (${counted}${left}${accountsNote(load)})`;
  const clear = load.builds.length && interruptStep ? ` A counted build that is no longer running is cleared with \`${interruptStep}\`.` : '';
  const rest = 'A fix round, main merge or CI fix on an open PR starts with --for-pr <n>; a G2 reviews work its PR already counts, and G0 is outside this cap, though every start still needs a free lane. Nothing was written.';
  if (own.length) {
    const land = own.map(entry => `#${entry.number}${entry.head ? ` at ${String(entry.head).slice(0, 7)}` : ''} (${entry.ejected ? ejectedWhy(entry.ejected.train, entry.head, entry.ejected.reason) : `\`${findStep(`--pr ${entry.number}`)}\``})`).join(', ');
    return { code: 'LAND_FIRST', message: `G1 build not assigned: a ready PR holds its own task's next build, and #${issue}'s ${list(own.map(entry => entry.number))} ${own.length === 1 ? 'waits' : 'wait'} to land: ${land}. Builds on other tasks may start beside it. ${work}${over ? ', at the cap, so new builds also wait for that to drop' : ''}. ${rest}` };
  }
  return { code: 'OPEN_PR_CAP', message: `G1 build not assigned: ${work.charAt(0).toLowerCase()}${work.slice(1)}, at the cap, so new builds wait until it drops below ${cap}. Land or close open PRs first (\`${findStep('')}\` names the ready ones).${clear} ${rest}` };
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
function needsFind(findStep) { if (typeof findStep !== 'function') throw new TypeError('findStep (args => the installed merge train find) is required to name a ready PR or the cap'); }

// Whether the open task work is at the cap: buildRefusal and loadReport both ask here, so the refusal at
// assign and the load line can never disagree.
function atCap(load, cap = OPEN_PR_CAP) { return load.count >= cap; }

// The load line and the ready steps the merge train's `load` and `find` print and the controller check's
// `landing` row shows, from the same read assign makes (openPrLoad, the ready PRs, the skipped tasks):
// { count, cap, prs, builds, others, waits, skipped, ready, held, wait, line, steps }. `wait` is true exactly when
// buildRefusal would refuse a build on a task with no ready PR (the cap); `held` the tasks whose own ready PR
// holds their next build, which buildRefusal refuses as well. The line names every ready PR with its tasks,
// and each gets its `find --pr` step from `findStep` (as buildRefusal's), as the refusal names it; one an open
// train ejected is named apart, with ejectedWhy for its step.
function loadReport({ load, ready = [], skipped = [], findStep = null, cap = OPEN_PR_CAP }) {
  if (ready.length) needsFind(findStep);
  const list = numbers => numbers.map(number => `#${number}`).join(', ');
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const over = atCap(load, cap);
  const held = [...new Set(needsTasks(ready).flatMap(entry => entry.tasks))].sort((a, b) => a - b);
  // The ready PRs are named in the line itself, so a reader that shows only the line (the controller
  // check's compact output keeps three detail lines) still names every one.
  const owners = entry => (entry.tasks.length ? `task${entry.tasks.length === 1 ? '' : 's'} ${list(entry.tasks)}` : 'no task');
  const waiting = (entries, word, name, wait) => (entries.length ? `; ${plural(entries.length, word)} ${entries.map(name).join(', ')} ${entries.length === 1 ? 'waits' : 'wait'} ${wait}, holding only ${entries.length === 1 ? 'its' : 'their'} own task's next build` : '');
  const landing = waiting(ready.filter(entry => !entry.ejected), 'ready PR', entry => `#${entry.number} (${owners(entry)})`, 'to land first')
    + waiting(ready.filter(entry => entry.ejected), 'ejected PR', entry => `#${entry.number} (${owners(entry)}; ${ejectedWhy(entry.ejected.train, entry.head, entry.ejected.reason)})`, 'for that');
  const counted = [`${plural(load.prs.length, 'PR')}${load.prs.length ? ` ${list(load.prs)}` : ''}`,
    `${plural(load.builds.length, 'build')} with no PR yet${load.builds.length ? ` on ${list(load.builds)}` : ''}`].join(', ');
  const left = `${skipped.length ? `; not counted: G1 gates left live on finished tasks ${list(skipped)}` : ''}${waitsNote(load)}`;
  const line = `Open task work: ${load.count} of ${cap} (${counted}${left}); ${over ? `new builds wait (at the cap, until it drops below ${cap})` : 'new builds may start'}${landing}${accountsNote(load)}`;
  const steps = ready.map(entry => `#${entry.number}${entry.head ? ` at ${String(entry.head).slice(0, 7)}` : ''} ${entry.ejected ? `waits: ${ejectedWhy(entry.ejected.train, entry.head, entry.ejected.reason)}` : `is ready to land: ${findStep(`--pr ${entry.number}`)}`}`);
  return { count: load.count, cap, prs: [...load.prs], builds: [...load.builds], others: [...(load.others || [])], waits: [...(load.waits || [])], skipped: [...skipped], ready: ready.map(entry => ({ number: entry.number, head: entry.head || null, tasks: [...entry.tasks] })), held, wait: over, line, steps };
}

module.exports = { ROUTES, TRAIN_CAP, OPEN_PR_CAP, AUTOMATION_BRANCHES, atCap, buildOf, buildRefusal, ejectedAt, ejectedWhy, failedBoardings, fixRound, fixRoundValid, landingPlans, landingRoute, landingTurn, landingTurns, loadReport, openPrLoad, ownPrs, stackTip, theirLandings, trainsOfKind, TURN_MINUTES, turnComment, waitsNote };
