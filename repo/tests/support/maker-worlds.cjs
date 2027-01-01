'use strict';

// Small worlds made by program for one question: whose is an open pull request, and how many lanes does that leave
// (programme-maker-worlds.test.cjs)? A world is task #250 with one to three jobs in the order they began, up to three open pull requests that
// no return has named, what the task tracks, and task #260 beside it. From the same facts it writes the two tasks' documents with the jobs,
// the pull requests and the tasks in any order, and says what every way the pull requests can have been made allows.

const state = require('../../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { boardFactsOf, openPr } = require('./board-facts.cjs');

const REPOSITORY = 'acme/app', A = 250, B = 260, MINUTE = 60000, START = Date.parse('2026-12-20T00:00:00.000Z'), ELSEWHERE = 170;
const iso = minutes => new Date(START + minutes * MINUTE).toISOString();
const headOf = number => String(number).padEnd(40, 'a');
// Each job or push begins ten minutes after the one before it; now is soon after the last of them.
const began = at => (at + 1) * 10, openedAt = (slot, nth) => began(slot - 1) + 1 + nth, NOW = iso(60);

// What a job is: `loose`, its builder has no known pull request; `works`, it holds a lane: a gate of it is at work, between two chats or back at a head nobody has read; `own`, the one its records name.
const KINDS = {
  work: { loose: true, works: true },
  again: { loose: true, works: true }, // Landed one before, and builds the next.
  stopped: { loose: true },
  unheard: { loose: true, works: true }, // Returned at a head no pass has recorded, so it holds a lane till one does.
  accepted: { own: 'OPEN' },
  landed: { own: 'MERGED' },
  fix: { own: 'OPEN', works: true },
  returned: { own: 'OPEN', works: true },
  left: { own: 'OPEN' }, // Returned, then stopped.
  looked: { works: true }, // A review with no build of its own, back at a head no pass has recorded.
};
const SECOND = {
  none: {}, tracks: { lists: true, tracks: true }, landed: { lists: true, tracks: true, own: true },
  'works since before': { lists: true, works: true, since: -3 }, 'works since after': { lists: true, works: true, since: 50 },
};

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
    stopped: () => ({ gate: gate(first, 'G1', 'INTERRUPTED'), review: none, history: [{ assignment: first, ended: 'INTERRUPTED', reason: 'ended', role: 'G1' }], chats: [chat(first, 'G1', at)] }),
    unheard: () => ({ gate: gate(first, 'G1', 'SUBMITTED', [{ ...back(first, null), at_head: headOf(190 + at) }]), review: none, history: [], chats: [chat(first, 'G1', at)] }),
    accepted: () => ({ gate: gate(review, 'G2', 'RETIRED', passed), review: judged('PASSED'), history: accepted, chats }),
    fix: () => ({ gate: gate(last, 'G1', 'ASSIGNED', [back(first, null), { ...back(review, 'REOPEN') }]), review: judged('NOT_PASSED'), fix: { assignment: last, pr: own },
      history: [over, { assignment: review, at: iso(at + 4), ended: 'CONSUMED', return_id: `ret-${review}`, role: 'G2', verdict: 'REOPEN' }, { assignment: review, ended: 'SUPERSEDED', reason: 'goes on', role: 'G2' }], chats: [...chats, chat(last, 'G1', at + 5)] }),
    returned: () => ({ gate: gate(first, 'G1', 'SUBMITTED', [back(first, null)]), review: none, history: [], chats: [chat(first, 'G1', at)] }),
    looked: () => ({ gate: gate(review, 'G2', 'SUBMITTED', [{ ...back(review, null), at_head: headOf(190 + at) }]), review: none, history: [], chats: [chat(review, 'G2', at)] }),
    left: () => ({ gate: gate(first, 'G1', 'INTERRUPTED', [back(first, null)]), review: none, history: [{ assignment: first, ended: 'INTERRUPTED', reason: 'ended', role: 'G1' }], chats: [chat(first, 'G1', at)] }),
  };
  return { ...(parts[kind] || parts.accepted)(), next: 'Controller: the next step' };
}

// The document of task `issue`: `jobs` [{ kind, key, own, at, name }], the first `main` where it is the task's own; `prs` [{ number, state, running, opened }] as listed.
function document(issue, jobs, prs, tracked) {
  const doc = { ...state.newChild({ repository: REPOSITORY, outcome: { issue, class: 'COMMITTED', parent: 421, order: issue === A ? 1 : 2 } }), lifecycle: 'ACTIVE' };
  const sessions = [], named = [];
  for (const { name, ...job } of jobs) {
    const { gate, review, history, chats, fix, next } = jobParts(job.kind, job.key, job.own, job.at);
    sessions.push(...chats.map(entry => ({ ...entry, ...(name === 'main' ? {} : { job: name }) })));
    sessions.sort((a, b) => Date.parse(a.at) - Date.parse(b.at)); // Oldest first, as every command keeps them.
    if (name === 'main') Object.assign(doc, { gate, review, next_action: next, private: { ...doc.private, ...(history.length ? { gate_history: history } : {}), ...(fix ? { fix_round: fix } : {}) } });
    else named.push({ name, gate, review, next_action: next, history, ...(fix ? { fix_round: fix } : {}) });
  }
  const at = prs.find(pr => pr.number === tracked), open = prs.filter(pr => pr.state === 'OPEN');
  if (at) doc.pr = { ...doc.pr, number: at.number, state: at.state, head: headOf(at.number), checks: { state: at.running ? 'PENDING' : 'GREEN', at_head: headOf(at.number), required_total: 1, required_passed: at.running ? 0 : 1 } };
  doc.prs = prs.map(pr => ({ number: pr.number, state: pr.state, merge_sha: null }));
  doc.private = { ...doc.private, ...(named.length ? { jobs: named } : {}), ...(sessions.length ? { gate_sessions: sessions } : {}),
    ...(open.length ? { open_prs: open.map(pr => openPr(pr.number, headOf(pr.number), { checks: pr.running ? 'RUNNING' : 'GREEN', opened: pr.opened, pushed: pr.pushed })) } : {}), ...(prs.length ? { pr_heads: prs.map(pr => ({ pr: pr.number, head: headOf(pr.number) })) } : {}) };
  return doc;
}

const ordersOf = list => (list.length < 2 ? [list] : list.flatMap((item, at) => ordersOf(list.filter((_, other) => other !== at)).map(rest => [item, ...rest])));
const chosen = (list, count) => (count === 0 ? [[]] : list.flatMap((item, at) => chosen(list.slice(at), count - 1).map(rest => [item, ...rest])));
const sequences = (list, count) => (count === 0 ? [[]] : list.flatMap(item => sequences(list, count - 1).map(rest => [item, ...rest])));

// Every world: { kinds, pulls, tracks, second, on, unread }. `kinds` stand in the order they began, those whose builder is not sought first, as when they
// began decides nothing. A pull request's `slot` is how many of them had begun when it was opened, 0 for one opened by hand before them all. `on` is the one
// #260 lists, asked with up to two open, as a build back at a head nobody has read is; a review back at one is asked with one. `unread`: when each was opened is not known, so there is one such world for all its slots.
function* worlds() {
  const names = Object.keys(KINDS), loose = names.filter(kind => KINDS[kind].loose), known = names.filter(kind => !KINDS[kind].loose);
  for (let count = 1; count <= 3; count += 1) for (let seeking = 0; seeking <= count; seeking += 1) for (const first of chosen(known, count - seeking)) for (const then of sequences(loose, seeking)) {
    const kinds = [...first, ...then], slots = [0, ...then.map((_, at) => first.length + at + 1)], own = kinds.flatMap((kind, at) => (KINDS[kind].own === 'OPEN' ? [ownOf(at)] : []));
    for (const unread of [false, true]) for (let open = unread ? 1 : 0; open <= (kinds.includes('looked') ? 1 : kinds.includes('unheard') ? 2 : 3); open += 1) for (const pulls of chosen((unread ? slots.slice(-1) : slots).flatMap(slot => [true, false].map(running => ({ slot, running }))), open)) {
      const numbers = pulls.map((_, nth) => 140 + nth);
      for (const tracks of [null, ELSEWHERE, ...numbers, ...own]) for (const second of open > 2 ? ['none'] : Object.keys(SECOND)) for (const on of SECOND[second].lists ? numbers : [null]) yield { kinds, pulls, tracks, second, on, unread };
    }
  }
}
const nameOf = world => `${world.kinds.join(', ')} | ${world.pulls.map(({ slot, running }, nth) => `${140 + nth} opened after ${slot} began, checks ${running ? 'run' : 'done'}`).join('; ') || 'none open'} | tracks ${world.tracks ?? 'none'} | #260 ${world.second}${world.on ? ` ${world.on}` : ''}${world.unread ? ' | opening times not read' : ''}`;

// The orders a record can hold the same facts in: which job is the task's own (null: none is), the order of the others, of the pull requests and of the tasks.
function ordersFor({ kinds, pulls }) {
  const at = kinds.map((_, index) => index), prs = ordersOf(pulls.map((_, nth) => nth));
  const jobs = ordersOf(at).flatMap(order => [{ own: null, order }, { own: order[0], order: order.slice(1) }]);
  return jobs.flatMap(job => prs.flatMap(pulls => [false, true].map(turned => ({ ...job, pulls, turned }))));
}

// What the code answers to `world` kept in `order`: the lanes of both tasks, whose each open pull request is, the gate each is shown with and the two board lines.
// A job is told by when it began, so the same answer reads the same whatever its name.
function answer(world, { own, order, pulls, turned }, { valid = false } = {}) {
  const named = [...(own === null ? [] : [[own, 'main']]), ...order.map(at => [at, `job-${at}`])];
  const jobs = named.map(([at, name]) => ({ kind: world.kinds[at], key: `a${at}`, own: ownOf(at), at: began(at), name })), of = new Map(named.map(([at, name]) => [name, at]));
  const mine = world.kinds.flatMap((kind, at) => (KINDS[kind].own ? [{ number: ownOf(at), state: KINDS[kind].own, running: false, opened: iso(began(at) + 1), pushed: iso(began(at) + 1) }] : []));
  const free = pulls.map(nth => { const { slot, running } = world.pulls[nth], opened = world.unread ? null : iso(openedAt(slot, nth)); return { number: 140 + nth, state: 'OPEN', running, opened, pushed: opened }; });
  const other = { number: ELSEWHERE, state: 'OPEN', running: false, opened: iso(0), pushed: iso(0) }, second = SECOND[world.second];
  const turn = list => (turned ? [...list].reverse() : list);
  const a = document(A, jobs, turn([...mine, ...free, ...(world.tracks === ELSEWHERE ? [other] : [])]), world.tracks);
  const on = free.find(pr => pr.number === world.on), landed = { number: 139, state: 'MERGED', running: false, opened: iso(-5), pushed: iso(-5) };
  const b = document(B, [...(second.works ? [{ kind: 'work', key: 'b', own: null, at: second.since, name: 'main' }] : second.own ? [{ kind: 'landed', key: 'b', own: 139, at: -6, name: 'main' }] : []), ...(world.tracks === ELSEWHERE ? [{ kind: 'accepted', key: 'c', own: ELSEWHERE, at: -5, name: 'other' }] : [])],
    turn([...(on ? [on] : []), ...(second.own ? [landed] : []), ...(world.tracks === ELSEWHERE ? [other] : [])]), second.tracks ? world.on : null);
  if (valid) for (const doc of [a, b]) state.assertValid('child', doc);
  const outcomes = turn([A, B].map((issue, at) => ({ issue, class: 'COMMITTED', parent: 421, order: at + 1 })));
  const parent = { ...state.newParent({ repository: REPOSITORY, parentIssue: 421, outcomes }), revision: 1 }, docs = new Map(turn([[A, a], [B, b]]));
  const facts = boardFactsOf(state, parent, docs, { now: NOW }), cycles = state.liveCycles(parent, docs, facts);
  // A task with no slice names no job: what is its own job's is that job's.
  const jobOf = (issue, name) => (issue !== A ? `#${issue}` : name === null ? 'the task' : of.get(name) ?? 'the task');
  // A task with no slice names no job on a lane: what its own job surely made is that job's.
  const makerOf = ({ issue, pr }) => (facts.makers?.().of(pr).some(made => made.issue === issue && made.name !== null) ? 'main' : null);
  const assigned = new Map([...jobs.map(job => [job.key, of.get(job.name)]), ['b', `#${B}`]]), gateOf = id => assigned.get(/^g\d-(\w+?)(?:-[ab])?$/.exec(id)[1]);
  return { lanes: cycles.length, by: [A, B].map(issue => cycles.filter(cycle => cycle.issue === issue).length),
    whose: facts.makers ? Object.fromEntries(free.map(({ number }) => [number, facts.makers().of(number).map(({ issue, name }) => jobOf(issue, name)).sort().join('+') || 'nobody']).sort(([x], [y]) => x - y)) : null,
    shown: cycles.filter(cycle => cycle.pr !== null).map(cycle => `${cycle.pr}: ${cycle.assignment ? `gate of ${gateOf(cycle.assignment)}` : `no gate, ${jobOf(cycle.issue, cycle.slice ?? (order.length || world.kinds.length > 1 ? null : makerOf(cycle)))}`}`).sort(),
    gates: cycles.filter(cycle => cycle.pr !== null && cycle.assignment).map(cycle => [cycle.pr, gateOf(cycle.assignment)]),
    lines: [A, B].map(issue => state.graphRow(outcomes.find(outcome => outcome.issue === issue), docs.get(issue), null, facts, null).text.split('|').slice(3, 5).join('|').trim()) };
}

// What is so, whoever made each: `could(job, number)`, whether that job can have made that one, and the lanes in between. `most`: each gate and
// each running pull request, but for those a builder at work can have made, one for each such builder (`theirs` aside); no way of making them leaves fewer. `least`: each gate and each
// running one that no builder at work can have made and that is a task's work, as one tracks it or a stopped builder can have made the only one open.
function truth(world) {
  const second = SECOND[world.second], numbers = world.pulls.map((_, nth) => 140 + nth), running = numbers.filter((_, nth) => world.pulls[nth].running);
  const could = (job, number) => {
    const pull = world.pulls[number - 140];
    if (!pull) return number === ownOf(job);
    if (job === `#${B}`) return Boolean(second.works) && world.on === number && (world.unread || second.since < openedAt(pull.slot, number - 140));
    return Boolean(KINDS[world.kinds[job]]?.loose) && (world.unread || job < pull.slot);
  };
  const builders = [...world.kinds.flatMap((kind, at) => (KINDS[kind].loose && KINDS[kind].works ? [at] : [])), ...(second.works ? [`#${B}`] : [])];
  // One that #260 tracks and that is only one of more than #250 has builders for stands as #260's own: #250 seeks none of them, and a task's track is the better record.
  const seeks = world.kinds.filter(kind => KINDS[kind].loose).length, sought = numbers.filter(number => world.kinds.some((_, at) => could(at, number))).length;
  const theirs = number => Boolean(second.tracks) && world.on === number && sought > seeks && world.tracks !== number;
  const matched = new Map();
  const place = (builder, seen) => running.some(number => !seen.has(number) && !theirs(number) && could(builder, number) && (seen.add(number), !matched.has(number) || place(matched.get(number), seen)) && matched.set(number, builder));
  for (const builder of builders) place(builder, new Set());
  const gates = world.kinds.filter(kind => KINDS[kind].works).length + (second.works ? 1 : 0);
  const tracked = number => world.tracks === number || (second.tracks && world.on === number), stopped = number => numbers.length === 1 && world.kinds.some((_, at) => could(at, number));
  // A review back at a head nobody has read may have read the one its task tracks where that is no job's, which then stands for it.
  const sure = gates - (world.tracks >= 140 ? world.kinds.filter(kind => kind === 'looked').length : 0);
  return { could, most: gates + running.length - matched.size, least: sure + running.filter(number => (theirs(number) || !builders.some(builder => could(builder, number))) && (tracked(number) || stopped(number))).length };
}

// What of a board line is asked in every order: its status with its lanes and, where it counts any, the pull requests it names with those a gate at work is on. The
// words on a piece nobody is at work on, its place in the line and the words of a row with no lane are not about whose a pull request is.
const drawn = line => { const [status, words] = line.split('|'); return [status, ...new Set((/ lanes?$/.test(status) && words.match(/PR #\d+( - G[012](?! (?:returned|interrupted)))?|new (?:build|plan)/g)) || [])].sort().join(' '); };

// What is wrong with the answers to `world`, in words, asked in every order of its jobs with the orders of the rest taken in turn, or in every order of all (`whole`).
function wrongs(world, { whole = false } = {}) {
  const all = ordersFor(world), by = key => [...new Map(all.map(order => [JSON.stringify(key(order)), key(order)])).values()], pulls = by(order => order.pulls);
  const orders = whole ? all : by(({ own, order }) => ({ own, order })).map((order, at) => ({ ...order, pulls: pulls[at % pulls.length], turned: at % 2 === 1 }));
  const { could, most, least } = truth(world), out = new Set();
  let first = null;
  for (const order of orders) {
    const said = answer(world, order, { valid: first === null }), kept = { lanes: said.by, whose: said.whose, shown: said.shown, line: said.lines.map(drawn) };
    first ??= kept;
    for (const key of Object.keys(kept)) if (JSON.stringify(kept[key]) !== JSON.stringify(first[key])) out.add(`the order changes its ${key}`);
    if (said.lanes > most) out.add('a build counts twice');
    if (said.lanes < least) out.add('a lane is lost');
    if (said.gates.some(([number, job]) => !could(job, number))) out.add('a gate is shown on one it cannot have made');
    if (Object.entries(said.whose || {}).some(([number, who]) => who.split('+').some(job => !['nobody', 'the task', `#${A}`].includes(job) && !could(/^\d+$/.test(job) ? Number(job) : job, Number(number))))) out.add('one is named for a job that cannot have made it');
  }
  return { asked: orders.length, wrong: [...out] };
}

module.exports = { A, B, KINDS, SECOND, answer, drawn, nameOf, ordersFor, truth, worlds, wrongs };
