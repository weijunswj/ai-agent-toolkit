'use strict';

// Small worlds made by program for one question: whose is an open pull request, and how many lanes does that leave
// (programme-maker-worlds.test.cjs)? A world is task #250 with one to three jobs in the order they began, up to three open pull requests that
// no return has named, what the task tracks, and a second task beside it. From the same facts it writes the two tasks' documents with the jobs,
// the pull requests and the tasks in any order. What is right it takes from those facts alone: it goes through every way the pull requests can
// have been made, counts the pieces that move in each, and takes the fewest (`truth`).

const state = require('../../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { boardFactsOf, openPr } = require('./board-facts.cjs');

const REPOSITORY = 'acme/app', A = 250, B = 260, LOWER = 240, MINUTE = 60000, START = Date.parse('2026-12-20T00:00:00.000Z'), ELSEWHERE = 170;
const iso = minutes => new Date(START + minutes * MINUTE).toISOString();
const headOf = number => String(number).padEnd(40, 'a');
// Each job or push begins ten minutes after the one before it; now is soon after the last of them.
const began = at => (at + 1) * 10, openedAt = (slot, nth) => began(slot - 1) + 1 + nth, NOW = iso(60);

// What a job is: `loose`, its builder has no known pull request; `works`, it moves: a gate of it is at work, between two chats or back at a head nobody has read; `own`, the one its records name;
// `runs`, that one's checks run; `reads`, a review with no build of its own, so it reads the one its task tracks; `seldom`, one of them at most stands beside two others.
const KINDS = {
  work: { loose: true, works: true },
  again: { loose: true, works: true, seldom: true }, // Landed one before, and builds the next.
  next: { loose: true, works: true, own: 'MERGED', seldom: true }, // The same, and the landed one is listed still.
  shut: { loose: true, seldom: true }, // Recorded at work, its chat closed.
  asks: { loose: true, seldom: true }, // Waits for the owner.
  stopped: { loose: true },
  unheard: { loose: true, works: true }, // Returned at a head no pass has recorded, so it holds a lane till one does.
  accepted: { own: 'OPEN', seldom: true },
  pushed: { own: 'OPEN', runs: true, seldom: true }, // Accepted, and main was brought into it since.
  landed: { own: 'MERGED', seldom: true },
  fix: { own: 'OPEN', works: true, runs: true },
  returned: { own: 'OPEN', works: true, seldom: true },
  checked: { own: 'OPEN', works: true, runs: true, seldom: true }, // Its review is at work.
  left: { own: 'OPEN', seldom: true }, // Returned, then stopped.
  seen: { own: 'OPEN', runs: true, late: true, seldom: true }, // Only its review returned on that one, which was opened after every other job began.
  plan: { works: true, seldom: true },
  reads: { works: true, reads: true },
  looked: { works: true, reads: true }, // A review back at a head no pass has recorded.
};
// The second task: whether it `lists` and `tracks` one of them, and its jobs, each with when it began. `lower`: its number is below the first one's.
const job = (kind, since) => ({ kind, since });
const SECOND = {
  none: { jobs: [] }, lists: { lists: true, jobs: [] }, tracks: { lists: true, tracks: true, jobs: [] }, 'tracks, lower': { lists: true, tracks: true, lower: true, jobs: [] }, landed: { lists: true, tracks: true, own: true, jobs: [] },
  'works since before': { lists: true, jobs: [job('work', -3)] }, 'works since before, lower': { lists: true, lower: true, jobs: [job('work', -3)] }, 'works since after': { lists: true, jobs: [job('work', 50)] },
  'stopped since before': { lists: true, tracks: true, jobs: [job('stopped', -3)] }, 'two at work': { lists: true, tracks: true, jobs: [job('work', -3), job('work', -2)] }, 'a review at work': { lists: true, tracks: true, jobs: [job('reads', -3)] },
};
const secondOf = world => (SECOND[world.second].lower ? LOWER : B);

const ownOf = (at, second = false) => (second ? 139 : 130 + at);
// One job's gate, review, trail, fix round and chats, as the real commands write them. `key` names its assignments.
function jobParts(kind, key, own, at) {
  const first = `g1-${key}-a`, last = `g1-${key}-b`, review = `g2-${key}`;
  const chat = (assignment, role, minutes, closed = null) => ({ assignment, at: iso(minutes), closed_at: closed, host: 'codex-app', role, session: `chat-${assignment}` });
  const back = (assignment, verdict) => ({ assignment, at_head: headOf(own), consumed: verdict !== null, epoch: 0, mode: 'toolkit_assisted', return_id: `ret-${assignment}`, verdict });
  const gate = (id, role, stands, returns = []) => ({ assignment: { id, role }, returns, role, route: null, session_id: null, state: stands });
  const none = { state: null, verdicts: [] }, judged = verdict => ({ state: verdict, verdicts: [{ head: headOf(own), reviewer: review, verdict }] });
  const over = { assignment: first, ended: 'SUPERSEDED', reason: 'goes on', role: 'G1' }, accepted = [over, { assignment: first, at: iso(at + 4), ended: 'CLOSED_BY_G2', return_id: `ret-${first}`, role: 'G1', verdict: 'ACCEPT' }, { assignment: review, at: iso(at + 4), ended: 'CONSUMED', return_id: `ret-${review}`, role: 'G2', verdict: 'ACCEPT' }];
  const passed = [back(first, 'ACCEPT'), back(review, 'ACCEPT')], chats = [chat(first, 'G1', at), chat(review, 'G2', at + 3)];
  const parts = {
    work: () => ({ gate: gate(first, 'G1', 'ASSIGNED'), review: none, history: [], chats: [chat(first, 'G1', at)] }),
    again: () => ({ gate: gate(last, 'G1', 'ASSIGNED', passed), review: none, history: [...accepted, { assignment: review, ended: 'ACCEPTED', reason: 'next', role: 'G2' }], chats: [chat(first, 'G1', -9), chat(review, 'G2', -8), chat(last, 'G1', at)] }),
    shut: () => ({ gate: gate(first, 'G1', 'ACTIVE'), review: none, history: [], chats: [chat(first, 'G1', at, iso(59))] }),
    asks: () => ({ gate: gate(first, 'G1', 'WAITING_OWNER'), review: none, history: [], chats: [chat(first, 'G1', at)] }),
    plan: () => ({ gate: gate(`g0-${key}`, 'G0', 'ACTIVE'), review: none, history: [], chats: [chat(`g0-${key}`, 'G0', at)] }),
    reads: () => ({ gate: gate(review, 'G2', 'ACTIVE'), review: none, history: [], chats: [chat(review, 'G2', at)] }),
    checked: () => ({ gate: gate(review, 'G2', 'ACTIVE', [back(first, null)]), review: none, history: [over], chats }),
    stopped: () => ({ gate: gate(first, 'G1', 'INTERRUPTED'), review: none, history: [{ assignment: first, ended: 'INTERRUPTED', reason: 'ended', role: 'G1' }], chats: [chat(first, 'G1', at)] }),
    unheard: () => ({ gate: gate(first, 'G1', 'SUBMITTED', [{ ...back(first, null), at_head: headOf(190 + at) }]), review: none, history: [], chats: [chat(first, 'G1', at)] }),
    accepted: () => ({ gate: gate(review, 'G2', 'RETIRED', passed), review: judged('PASSED'), history: accepted, chats }),
    fix: () => ({ gate: gate(last, 'G1', 'ASSIGNED', [back(first, null), { ...back(review, 'REOPEN') }]), review: judged('NOT_PASSED'), fix: { assignment: last, pr: own },
      history: [over, { assignment: review, at: iso(at + 4), ended: 'CONSUMED', return_id: `ret-${review}`, role: 'G2', verdict: 'REOPEN' }, { assignment: review, ended: 'SUPERSEDED', reason: 'goes on', role: 'G2' }], chats: [...chats, chat(last, 'G1', at + 5)] }),
    returned: () => ({ gate: gate(first, 'G1', 'SUBMITTED', [back(first, null)]), review: none, history: [], chats: [chat(first, 'G1', at)] }),
    seen: () => ({ gate: gate(review, 'G2', 'RETIRED', [back(review, 'ACCEPT')]), review: judged('PASSED'), history: [], chats: [chat(review, 'G2', at)] }),
    looked: () => ({ gate: gate(review, 'G2', 'SUBMITTED', [{ ...back(review, null), at_head: headOf(190 + at) }]), review: none, history: [], chats: [chat(review, 'G2', at)] }),
    left: () => ({ gate: gate(first, 'G1', 'INTERRUPTED', [back(first, null)]), review: none, history: [{ assignment: first, ended: 'INTERRUPTED', reason: 'ended', role: 'G1' }], chats: [chat(first, 'G1', at)] }),
  };
  return { ...(parts[{ next: 'again' }[kind] ?? kind] || parts.accepted)(), next: 'Controller: the next step' };
}

// The document of task `issue`: `jobs` [{ kind, key, own, at, name }], the first `main` where it is the task's own; `prs` [{ number, state, checks, draft, opened }] as listed.
function document(issue, jobs, prs, tracked) {
  const doc = { ...state.newChild({ repository: REPOSITORY, outcome: { issue, class: 'COMMITTED', parent: 421, order: issue === A ? 2 : issue === LOWER ? 1 : 3 } }), lifecycle: 'ACTIVE' };
  const sessions = [], named = [];
  for (const { name, ...job } of jobs) {
    const { gate, review, history, chats, fix, next } = jobParts(job.kind, job.key, job.own, job.at);
    sessions.push(...chats.map(entry => ({ ...entry, ...(name === 'main' ? {} : { job: name }) })));
    sessions.sort((a, b) => Date.parse(a.at) - Date.parse(b.at)); // Oldest first, as every command keeps them.
    if (name === 'main') Object.assign(doc, { gate, review, next_action: next, private: { ...doc.private, ...(history.length ? { gate_history: history } : {}), ...(fix ? { fix_round: fix } : {}) } });
    else named.push({ name, gate, review, next_action: next, history, ...(fix ? { fix_round: fix } : {}) });
  }
  const at = prs.find(pr => pr.number === tracked), open = prs.filter(pr => pr.state === 'OPEN');
  if (at) doc.pr = { ...doc.pr, number: at.number, state: at.state, head: headOf(at.number), ...(at.checks === 'UNREAD' ? {} : { checks: { state: at.checks === 'RUNNING' ? 'PENDING' : 'GREEN', at_head: headOf(at.number), required_total: 1, required_passed: at.checks === 'RUNNING' ? 0 : 1 } }) };
  doc.prs = prs.map(pr => ({ number: pr.number, state: pr.state, merge_sha: null }));
  doc.private = { ...doc.private, ...(named.length ? { jobs: named } : {}), ...(sessions.length ? { gate_sessions: sessions } : {}),
    ...(open.length ? { open_prs: open.map(pr => openPr(pr.number, headOf(pr.number), { checks: pr.checks, draft: Boolean(pr.draft), opened: pr.opened, pushed: pr.pushed })) } : {}), ...(prs.length ? { pr_heads: prs.map(pr => ({ pr: pr.number, head: headOf(pr.number) })) } : {}) };
  return doc;
}

const ordersOf = list => (list.length < 2 ? [list] : list.flatMap((item, at) => ordersOf(list.filter((_, other) => other !== at)).map(rest => [item, ...rest])));
const chosen = (list, count) => (count === 0 ? [[]] : list.flatMap((item, at) => chosen(list.slice(at), count - 1).map(rest => [item, ...rest])));
const sequences = (list, count) => (count === 0 ? [[]] : list.flatMap(item => sequences(list, count - 1).map(rest => [item, ...rest])));

// Every world: { kinds, pulls, tracks, second, on, unread }. `kinds` stand in the order they began, those whose builder is not sought first, as when they
// began decides nothing. A pull request's `slot` is how many of them had begun when it was opened, 0 for one opened by hand before them all; `moves`, whether its checks run or were
// not read, and `look`, which of the two and whether it is a draft, each in turn. `on` is the one the second task lists, asked with up to two open. Three jobs are asked with up to two open, and beside a second task
// with one. `unread`: which opening times are not known, 'all', so there is one such world for all its slots, or 'one' of them, each in turn.
function* worlds() {
  const names = Object.keys(KINDS), loose = names.filter(kind => KINDS[kind].loose), known = names.filter(kind => !KINDS[kind].loose);
  let turn = 0;
  for (let count = 1; count <= 3; count += 1) for (let seeking = 0; seeking <= count; seeking += 1) for (const first of chosen(known, count - seeking)) for (const then of sequences(loose, seeking)) {
    const kinds = [...first, ...then], slots = [0, ...then.map((_, at) => first.length + at + 1)], own = kinds.flatMap((kind, at) => (KINDS[kind].own === 'OPEN' ? [ownOf(at)] : []));
    if (count > 2 && kinds.filter(kind => KINDS[kind].seldom).length > 1) continue;
    for (const unread of [null, 'all', 'one']) for (let open = { all: 1, one: 2 }[unread] ?? 0; open <= (count > 2 ? 2 : 3); open += 1) for (const made of chosen((unread === 'all' ? slots.slice(-1) : slots).flatMap(slot => [true, false].map(moves => ({ slot, moves }))), open)) {
      const numbers = made.map((_, nth) => 140 + nth), alone = open > 2 || (count > 2 && open > 1) || unread === 'one';
      for (const tracks of [null, ELSEWHERE, ...numbers, ...own]) for (const second of alone ? ['none'] : Object.keys(SECOND)) for (const on of SECOND[second].lists ? numbers : [null]) {
        turn += 1;
        const pulls = made.map((pull, nth) => ({ ...pull, look: (turn + nth) % 4, unread: unread === 'all' || (unread === 'one' && turn % open === nth) }));
        yield { kinds, pulls, tracks, second, on, unread };
      }
    }
  }
}
const checksOf = ({ moves, look }) => (!moves ? 'GREEN' : look === 1 ? 'UNREAD' : 'RUNNING'), isDraft = ({ look }) => look === 2;
const nameOf = world => `${world.kinds.join(', ')} | ${world.pulls.map((pull, nth) => `${140 + nth}${isDraft(pull) ? ', a draft,' : ''} opened ${pull.unread ? 'at a time not read' : `after ${pull.slot} began`}, checks ${{ GREEN: 'done', RUNNING: 'run', UNREAD: 'not read' }[checksOf(pull)]}`).join('; ') || 'none open'} | tracks ${world.tracks ?? 'none'} | the second task ${world.second}${world.on ? ` ${world.on}` : ''}`;

// The orders a record can hold the same facts in: which job is the task's own (null: none is), the order of the others, of the pull requests and of the tasks.
function ordersFor({ kinds, pulls }) {
  const at = kinds.map((_, index) => index), prs = ordersOf(pulls.map((_, nth) => nth));
  const jobs = ordersOf(at).flatMap(order => [{ own: null, order }, { own: order[0], order: order.slice(1) }]);
  return jobs.flatMap(job => prs.flatMap(pulls => [false, true].map(turned => ({ ...job, pulls, turned }))));
}

// The record of `world` kept in `order`: { parent, docs } as the commands read them, with the jobs and the open pull requests they were written from.
function record(world, { own, order, pulls, turned }, { valid = false } = {}) {
  const named = [...(own === null ? [] : [[own, 'main']]), ...order.map(at => [at, `job-${at}`])];
  const jobs = named.map(([at, name]) => ({ kind: world.kinds[at], key: `a${at}`, own: ownOf(at), at: began(at), name })), of = new Map(named.map(([at, name]) => [name, at]));
  const mine = world.kinds.flatMap((kind, at) => (KINDS[kind].own ? [{ number: ownOf(at), state: KINDS[kind].own, checks: KINDS[kind].runs ? 'RUNNING' : 'GREEN', opened: iso(KINDS[kind].late ? 58 : began(at) + 1), pushed: iso(began(at) + 1) }] : []));
  const free = pulls.map(nth => { const pull = world.pulls[nth], opened = iso(openedAt(pull.slot, nth)); return { number: 140 + nth, state: 'OPEN', checks: checksOf(pull), draft: isDraft(pull), opened: pull.unread ? null : opened, pushed: opened }; });
  const other = { number: ELSEWHERE, state: 'OPEN', checks: 'GREEN', opened: iso(0), pushed: iso(0) }, second = SECOND[world.second], beside = secondOf(world);
  const turn = list => (turned ? [...list].reverse() : list);
  const a = document(A, jobs, turn([...mine, ...free, ...(world.tracks === ELSEWHERE ? [other] : [])]), world.tracks);
  const on = free.find(pr => pr.number === world.on), landed = { number: 139, state: 'MERGED', checks: 'GREEN', opened: iso(-5), pushed: iso(-5) };
  const theirs = turn(second.jobs.map(({ kind, since }, at) => ({ kind, key: `b${at}`, own: null, at: since }))).map((entry, at) => ({ ...entry, name: at ? `job-b${at}` : 'main' }));
  const b = document(beside, [...theirs, ...(second.own ? [{ kind: 'landed', key: 'b', own: 139, at: -6, name: 'main' }] : []), ...(world.tracks === ELSEWHERE ? [{ kind: 'accepted', key: 'c', own: ELSEWHERE, at: -5, name: 'other' }] : [])],
    turn([...(on ? [on] : []), ...(second.own ? [landed] : []), ...(world.tracks === ELSEWHERE ? [other] : [])]), second.tracks ? world.on : null);
  if (valid) for (const doc of [a, b]) state.assertValid('child', doc);
  const outcomes = turn([A, beside].map(issue => ({ issue, class: 'COMMITTED', parent: 421, order: issue })));
  const parent = { ...state.newParent({ repository: REPOSITORY, parentIssue: 421, outcomes }), revision: 1 }, docs = new Map(turn([[A, a], [beside, b]]));
  return { parent, docs, outcomes, beside, jobs, theirs, free, of };
}

// What the code answers to it: the lanes of both tasks, whose each open pull request is, the gate each is shown with and the two board lines.
// A job is told by when it began, so the same answer reads the same whatever its name.
function answer(world, { order, ...rest }, options) {
  const { parent, docs, outcomes, beside, jobs, theirs, free, of } = record(world, { order, ...rest }, options);
  const facts = boardFactsOf(state, parent, docs, { now: NOW }), cycles = state.liveCycles(parent, docs, facts);
  // A task with no slice names no job: what is its own job's is that job's.
  const jobOf = (issue, name) => (issue !== A ? (name === null ? 'the other task' : theirs.find(entry => entry.name === name)?.key ?? 'the other task') : name === null ? 'the task' : of.get(name) ?? 'the task');
  // A task with no slice names no job on a lane: what its own job surely made is that job's.
  const makerOf = ({ issue, pr }) => (facts.makers?.().of(pr).some(made => made.issue === issue && made.name !== null) ? 'main' : null);
  const assigned = new Map([...jobs.map(job => [job.key, of.get(job.name)]), ...theirs.map(({ key }) => [key, key])]), gateOf = id => assigned.get(/^g\d-(\w+?)(?:-[ab])?$/.exec(id)[1]);
  const rows = [A, beside].map(issue => state.graphRow(outcomes.find(outcome => outcome.issue === issue), docs.get(issue), null, facts, null).text.split('|').slice(3, 5));
  return { lanes: cycles.length, by: [A, beside].map(issue => cycles.filter(cycle => cycle.issue === issue).length), drawn: rows.reduce((sum, [status]) => sum + Number(/ (\d+) lanes?\s*$/.exec(status)?.[1] ?? 0), 0),
    whose: facts.makers ? Object.fromEntries(free.map(({ number }) => [number, facts.makers().of(number).map(({ issue, name }) => jobOf(issue, name)).sort().join('+') || 'nobody']).sort(([x], [y]) => x - y)) : null,
    shown: cycles.filter(cycle => cycle.pr !== null).map(cycle => `${cycle.pr}: ${cycle.assignment ? `gate of ${gateOf(cycle.assignment)}` : `no gate, ${jobOf(cycle.issue, world.kinds.length > 1 ? cycle.slice ?? (order.length ? null : makerOf(cycle)) : null)}`}`).sort(),
    gates: cycles.filter(cycle => cycle.pr !== null && cycle.assignment).map(cycle => [cycle.pr, gateOf(cycle.assignment)]),
    lines: rows.map(cells => cells.join('|').trim()) };
}

// The jobs of `world` as facts, told by when they began: whether each moves, is a builder with none known, what it is known for (`own`: its pull request, open), what it `reads`, and which were opened since it began.
function buildsOf(world) {
  const second = SECOND[world.second], pull = number => world.pulls[number - 140];
  const fact = (id, kind, more) => ({ id, kind, works: Boolean(KINDS[kind].works), loose: Boolean(KINDS[kind].loose), own: null, runs: false, ...more, reading: KINDS[kind].reads ? more.reading : null });
  return [...world.kinds.map((kind, at) => fact(at, kind, { own: KINDS[kind].own === 'OPEN' ? ownOf(at) : null, runs: KINDS[kind].runs, began: number => at < pull(number).slot, lists: () => true, reading: world.tracks >= 140 ? world.tracks : null })),
    ...second.jobs.map(({ kind, since }, at) => fact(`b${at}`, kind, { began: number => since < openedAt(pull(number).slot, number - 140), lists: number => world.on === number, reading: world.on }))];
}

// What is so, from the facts of `world` alone. `could(job, number)`: whether that job can have made that one, or reads it. `fewest`: the pieces that move in the way of making them that
// leaves the fewest. In one way each pull request has one maker: the job that is known for it, else a builder with none known that had begun when it was opened (or may have), on a task that lists it, or somebody by hand.
// A review with no build of its own reads the one its task tracks, unless the record names that for another job of its task. The pieces are each job that moves, and each moving pull request that is a task's work, but for one that a job
// that moves is on: of those it made one, as it works on one at a time, and the one it reads. It is a task's work where a task tracks it or one of its jobs can have made it; one that a page only lists is not.
// `steps`: the landings under way, each by its number. Each moves and is work, whoever lists it. `builds`: the jobs, else those the world began with.
function truth(world, { builds = buildsOf(world), steps = [] } = {}) {
  const second = SECOND[world.second], numbers = world.pulls.map((_, nth) => 140 + nth), pull = number => world.pulls[number - 140];
  const named = number => builds.filter(({ own }) => own === number);
  const made = (job, number) => (named(number).length ? job.own === number : Boolean(pull(number)) && job.loose && job.lists(number) && (pull(number).unread || job.began(number)));
  const reads = (job, number) => job.reading === number && named(number).every(other => other === job || typeof other.id !== typeof job.id);
  const could = (id, number) => { const one = builds.find(build => build.id === id); return reads(one, number) || made(one, number); };
  const tracked = number => world.tracks === number || (Boolean(second.tracks) && world.on === number);
  const moving = [...numbers.filter(number => pull(number).moves && (tracked(number) || builds.some(build => made(build, number) || reads(build, number)))), ...builds.filter(({ runs }) => runs).map(({ id }) => ownOf(id)), ...steps];
  const left = [...new Set(moving)].filter(number => !builds.some(build => build.works && reads(build, number)));
  const HAND = { id: 'by hand' }, ways = left.reduce((all, number) => all.flatMap(way => [...(named(number).length ? [] : [HAND]), ...builds.filter(build => made(build, number))].map(maker => [...way, maker])), [[]]);
  const beside = way => way.filter((maker, at) => !maker.works || way.indexOf(maker) !== at).length;
  const movers = builds.filter(({ works }) => works);
  return { could, fewest: movers.length + Math.min(...ways.map(beside)), own: [movers.filter(({ id }) => typeof id === 'number').length, movers.filter(({ id }) => typeof id === 'string').length] };
}

// What of a board line is asked in every order: its status with its lanes and, where it counts any, the pull requests it names with those a gate at work is on. The
// words on a piece nobody is at work on, its place in the line and the words of a row with no lane are not about whose a pull request is.
const drawn = line => { const [status, words] = line.split('|'); return [status, ...new Set((/ lanes?$/.test(status) && words.match(/PR #\d+( - G[012](?! (?:returned|interrupted)|, (?:waits|chat)))?|new (?:build|plan)/g)) || [])].sort().join(' '); };

// What is wrong with the answers to `world`, in words, asked in every order of its jobs with the orders of the rest taken in turn, or in every order of all (`whole`).
function wrongs(world, { whole = false } = {}) {
  const all = ordersFor(world), by = key => [...new Map(all.map(order => [JSON.stringify(key(order)), key(order)])).values()], pulls = by(order => order.pulls);
  const orders = whole ? all : by(({ own, order }) => ({ own, order })).map((order, at) => ({ ...order, pulls: pulls[at % pulls.length], turned: at % 2 === 1 }));
  const { could, fewest, own } = truth(world), out = new Set();
  let first = null;
  for (const order of orders) {
    const said = answer(world, order, { valid: first === null }), kept = { lanes: said.by, whose: said.whose, shown: said.shown, line: said.lines.map(drawn) };
    first ??= kept;
    for (const key of Object.keys(kept)) if (JSON.stringify(kept[key]) !== JSON.stringify(first[key])) out.add(`the order changes its ${key}`);
    if (said.lanes > fewest) out.add('too many lanes');
    if (said.lanes < fewest) out.add('too few lanes');
    if (said.drawn !== said.lanes) out.add('the board draws another number of lanes');
    if (said.by.some((lanes, at) => lanes < own[at])) out.add('a job that moves has no lane on its own task');
    if (said.gates.some(([number, job]) => !could(job, number))) out.add('a gate is shown on one it cannot have made');
    if (Object.entries(said.whose || {}).some(([number, who]) => who.split('+').some(job => !['nobody', 'the task', 'the other task'].includes(job) && !could(/^\d+$/.test(job) ? Number(job) : job, Number(number))))) out.add('one is named for a job that cannot have made it');
  }
  return { asked: orders.length, wrong: [...out] };
}

// The worlds a run asks: part <part> of <parts> of them all by `MAKER_WORLDS=<parts>/<part>`, else one of each set of jobs with each number of pull requests, the next one further on in each, so that what the
// task tracks, the second task, the times and the checks all change.
function asked(environment = process.env) {
  const [parts, part] = (environment.MAKER_WORLDS || '').split('/').map(Number), sets = new Map();
  if (parts) return { worlds: [...worlds()].filter((_, at) => at % parts === part), whole: false };
  for (const world of worlds()) { const key = `${[...world.kinds].sort()} ${world.pulls.length}`; sets.set(key, [...(sets.get(key) || []), world]); }
  return { worlds: [...sets.values()].map((set, at) => set[(at * 7919) % set.length]), whole: true };
}

module.exports = { A, B, ELSEWHERE, KINDS, NOW, REPOSITORY, SECOND, answer, asked, buildsOf, drawn, headOf, iso, nameOf, ordersFor, record, truth, worlds, wrongs };
