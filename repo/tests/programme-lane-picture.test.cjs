'use strict';

// Every question about a lane is judged on one picture: the open pull requests as GitHub has them when it is asked (#1808 rows 443,
// 250 and 414), through the real commands on a store of its own.
// The failure it prevents: a landing step pushed main to its pull request, the next one counted lanes by the head the last pass had
// recorded, and two landings ran at a limit of one.

const assert = require('node:assert/strict');
const test = require('node:test');
const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { LaneWorld, head, since } = require('./support/lane-world.cjs');

const [A, B, C, D, E] = [250, 260, 270, 280, 290];
const HOUR = 3600000;
const world = (live, ...all) => { const w = new LaneWorld({ tasks: [A, B, C, D, E] }); for (const step of all) step(w); w.lanes(live); return w; };
const gate = (issue, role, id, options) => w => w.gate(issue, role, id, options);
const read = (issue, number, facts) => w => w.pass(issue, number, [], new Map([[number, facts]]));
const built = (issue, number) => w => w.built(issue, number);
const finished = (issue, number, facts = {}) => w => { w.built(issue, number); w.passed(issue, number); read(issue, number, facts)(w); };
const now = (number, facts) => w => w.onGitHub(number, facts);
const later = hours => w => { w.github.clock += hours * HOUR; };
const unread = w => w.unread();
const red = w => { w.github.mainContexts = [{ __typename: 'CheckRun', name: 'validate', status: 'COMPLETED', conclusion: 'FAILURE', completedAt: '2026-12-17T00:00:00Z', databaseId: 9, checkSuite: { app: { databaseId: 15368 }, workflowRun: { event: 'push', file: { path: '.github/workflows/validate.yml' } } } }]; };
// What a landing step or a fix round leaves on GitHub, with no pass since: a new head whose checks run.
const pushed = (issue, number, turn = 2) => w => { w.pr(number, [issue], turn); since(w.github, head(number), head(number, turn)); w.onGitHub(number, { checks: 'RUNNING', since: w.now() }); w.github.prs.get(number).updated_at = w.now(); };
const setAside = (number, turn = 1) => w => w.store.mutate('parent', 421, { writer: { session: 'controller-1', prefix: 'INT-TK421-' }, change: doc => ({ ...doc, attention: [...(doc.attention || []), { id: state.findingId('reconcile', 'LAND_DUE', number, head(number, turn)), source: 'reconcile', code: 'LAND_DUE', issue: number, head: head(number, turn), state: 'disposed', first_seen: w.now(), changed_at: w.now() }] }) });
const waitsForOwner = (issue, role) => w => {
  if (role === 'G1') { w.built(issue, 140); w.ok(`return --issue ${issue} --consume ret-1 --verdict WAITING_OWNER`); return; }
  w.gate(issue, role, `${role.toLowerCase()}-a`);
  w.ok(`return --issue ${issue} --consume ${w.back(issue, `${role.toLowerCase()}-a`, head(140))} --verdict WAITING_OWNER`);
};

const code = ({ error }) => error?.code ?? 'starts';
const full = answers => ['--queue-full', Object.entries(answers).map(([issue, choice]) => `${issue}=${choice}`).join('; ')];
const plan = (issue, answers = null) => w => code(w.start(issue, 'G0', 'g0-new', { queue: answers ? full(answers) : [] }));
const look = issue => w => code(w.reopen(issue, 'G2', 'g2-look'));
const goesOn = issue => w => code(w.run(`reopen --issue ${issue}`, '--reason', 'goes on'));
const givenBack = (issue, id, ...more) => w => code(w.run(`return --issue ${issue} --consume ${id} --verdict REOPEN`, ...more));
const asked = (w, ...prs) => cli.landingLane('.', prs, w.deps());
const step = (...prs) => w => { const said = asked(w, ...prs); return said?.refuse ? 'waits' : said?.note ? 'goes on and says so' : 'goes on'; };
const last = (...all) => w => { let said; for (const one of all) said = one(w); return said; };
const next = w => { const { queue } = w.ok('show --queue'); return queue.landing ? queue.landing.prs.map(({ pr }) => `PR ${pr}`).join(' ') : `${queue.next}`; };
const PR = { [A]: 'pr #140', [B]: 'pr #150', [D]: 'pr #180' };
// A finished pull request whose fix round came back at a new head, with no pass since; then it is given up, or merged.
const fixedAgain = (issue, number) => w => { finished(issue, number)(w); w.reopened(issue, 'G1', 'g1-again', { fix: number }); w.pr(number, [issue], 2); since(w.github, head(number), head(number, 2)); w.back(issue, 'g1-again', head(number, 2)); };
const gone = (number, state = 'CLOSED') => w => { if (state === 'MERGED') w.merged(number); else w.github.prs.get(number).state = 'CLOSED'; };
const anyPlan = w => code(w.start(B, 'G0', 'g0-b'));
const listUnread = w => w.github.intercept(call => (/\/pulls\?state=open/.test(call.path) ? { status: 502, json: { message: 'Bad gateway' } } : undefined));
const noneListed = w => w.github.intercept(call => (/commits\/[0-9a-f]+\/pulls|commitPulls|associatedPullRequests/.test(`${call.path}${JSON.stringify(call.body ?? '')}`) ? { status: 502, json: { message: 'Bad gateway' } } : undefined));

for (const limit of [1, 2]) test(`with a limit of ${limit}, ${limit + 1} landing steps in a row with no pass between them: the last one waits`, () => {
  const landings = [[A, 140], [B, 150], [C, 160]].slice(0, limit + 1);
  const w = world(limit, ...landings.map(([issue, number]) => finished(issue, number, { behind: true })));
  landings.forEach(([issue, number], at) => {
    assert.equal(step(number)(w), at < limit ? 'goes on' : 'waits', `PR #${number}`);
    if (at < limit) pushed(issue, number)(w);
  });
  assert.match(asked(w, landings.at(-1)[1]).refuse, new RegExp(`every lane is in use \\(${limit} of ${limit}: #250 PR #140 \\(checks running\\)`));
  assert.equal(step(140)(w), 'goes on', 'the one that has its lane goes on in it');
});

// [the board, what is asked of it, the right answer]
const ROWS = {
  'a push with no pass since holds its lane': {
    'a fix round after it': [() => world(2, w => { w.built(C, 160); w.reviewed(C, 160, 'FAIL'); }, later(7), read(C, 160), finished(A, 140, { behind: true }), gate(B, 'G0', 'g0-b'), pushed(A, 140)), w => code(w.start(C, 'G1', 'g1-fix', { fix: 160, over: true, queue: [] })), 'LANE_CAP'],
    'a plan after it': [() => world(1, finished(A, 140, { behind: true }), pushed(A, 140)), w => code(w.start(B, 'G0', 'g0-b')), 'LANE_CAP'],
    'the queue counts it before a pass does': [() => world(2, finished(A, 140, { behind: true }), pushed(A, 140)), w => w.ok('show --queue').lanes.cycles.map(({ pr }) => pr).join(), '140'],
    'its own next step': [() => world(1, finished(A, 140, { behind: true }), pushed(A, 140)), step(140), 'goes on'],
    'pushed back to an older head': [() => world(1, finished(A, 140), finished(B, 150), pushed(A, 140, 2), read(A, 140), pushed(A, 140, 1)), step(150), 'waits'],
    'a draft pushed to': [() => world(1, finished(B, 150), built(A, 140), later(7), read(A, 140), pushed(A, 140), now(140, { checks: 'RUNNING', draft: true })), step(150), 'waits'],
    'a draft pushed to seven hours ago': [() => world(1, finished(B, 150), built(A, 140), later(7), read(A, 140), pushed(A, 140), now(140, { draft: true }), later(7)), step(150), 'goes on'],
  },
  'a pull request that is gone or a draft takes nothing from new work, whatever the last pass wrote (rows 461 and 462)': {
    'its fix round came back, then it closed': [() => world(1, fixedAgain(A, 140), gone(140)), anyPlan, 'starts'],
    'its fix round came back, then it merged': [() => world(1, fixedAgain(A, 140), gone(140, 'MERGED')), anyPlan, 'starts'],
    'the same, and a landing step': [() => world(1, finished(B, 150), fixedAgain(A, 140), gone(140)), step(150), 'goes on'],
    'its fix round came back and it is open: its lane stands': [() => world(1, fixedAgain(A, 140)), plan(B, PR), 'LANE_CAP'],
    'a build came back with no pull request yet: its lane stands': [() => world(1, gate(A, 'G1', 'g1-a'), w => w.back(A, 'g1-a', head(999))), plan(B, { [A]: 'files g1-a' }), 'LANE_CAP'],
    'another task\'s closed, the open one\'s fix round came back': [() => world(1, fixedAgain(C, 160), fixedAgain(A, 140), gone(160)), anyPlan, 'LANE_CAP'],
    'whose head it is cannot be read': [() => world(1, fixedAgain(A, 140), gone(140), noneListed), plan(B, PR), 'LANE_CAP'],
    'finished, then a draft, and nothing else open': [() => world(1, finished(A, 140), now(140, { draft: true })), plan(B, PR), 'starts'],
    'a build came back on a draft that no pass has listed, and nothing else is open': [() => world(1, w => w.built(A, 140, { seen: false }), now(140, { draft: true })), anyPlan, 'LANE_CAP'],
    'the same seven hours later': [() => world(1, w => w.built(A, 140, { seen: false }), now(140, { draft: true }), w => { w.github.prs.get(140).updated_at = w.now(); }, later(7)), anyPlan, 'starts'],
    'both finished ones are drafts now': [() => world(1, finished(A, 140), finished(D, 180), ...[140, 180].map(number => now(number, { draft: true }))), plan(B, PR), 'starts'],
    'one a draft, one finished': [() => world(1, finished(A, 140), finished(D, 180), now(140, { draft: true })), plan(B, PR), 'LANE_CAP'],
    'a draft at the last pass, ready again': [() => world(1, finished(A, 140), read(A, 140, { draft: true }), now(140, {})), plan(B, PR), 'LANE_CAP'],
    'all drafts, and the list cannot be read': [() => world(1, finished(A, 140), now(140, { draft: true }), listUnread), plan(B, PR), 'LANE_CAP'],
  },
  'what stopped since the last pass holds none': {
    'its checks ran then, and new work starts': [() => world(1, finished(A, 140, { owner: true }), read(A, 140, { checks: 'RUNNING', owner: true }), now(140, { owner: true })), plan(B, PR), 'starts'],
    'its checks ran then, and a fix round takes main in': [() => world(2, finished(A, 140, { owner: true }), gate(B, 'G1', 'g1-b'), read(A, 140, { checks: 'RUNNING', owner: true }), now(140, { owner: true })),
      last(w => assert.equal(plan(C, { ...PR, [B]: 'files g1-b' })(w), 'starts'), now(140, { owner: true, behind: true }), w => code(w.reopen(A, 'G1', 'g1-main', { fix: 140 }))), 'LANE_CAP'],
    'the checks of a build ran then, and its review starts': [() => world(2, finished(D, 180, { owner: true }), built(A, 140), gate(B, 'G1', 'g1-b'), later(7), w => w.pr(140, [A]), read(A, 140, { checks: 'RUNNING' }), now(140, {})),
      last(w => assert.equal(plan(C, { ...PR, [B]: 'files g1-b' })(w), 'starts'), w => code(w.start(A, 'G2', 'g2-a', { over: true }))), 'LANE_CAP'],
    'the checks of its train ran then, and a member is looked at': [() => world(2, ...[[A, 140], [D, 180]].map(([issue, number]) => finished(issue, number, { train: { pr: 900, checks: 'RUNNING', owner: true } })), gate(B, 'G1', 'g1-b'), ...[140, 180].map(number => now(number, { train: { pr: 900, checks: 'GREEN', owner: true } }))),
      last(w => assert.equal(plan(C, { ...PR, [B]: 'files g1-b' })(w), 'starts'), look(A)), 'LANE_CAP'],
  },
  'where GitHub cannot be read the last pass stands': {
    'its checks ran then': [() => world(1, finished(A, 140, { checks: 'RUNNING' }), now(140, {}), unread), plan(B, PR), 'LANE_CAP'],
    'they were done then': [() => world(1, finished(A, 140, { owner: true }), pushed(A, 140), unread), plan(B, PR), 'starts'],
    'a landing step': [() => world(1, finished(A, 140), gate(C, 'G1', 'g1-c'), unread), step(140), 'goes on and says so'],
    'two landing steps': [() => world(1, finished(A, 140), finished(B, 150), gate(C, 'G1', 'g1-c'), unread), last(step(140), step(150)), 'goes on and says so'],
  },
  'while main is red no lane is kept for a landing': {
    'the build that repairs it': [() => world(1, finished(A, 140), red), w => code(w.start(B, 'G1', 'g1-repair', { queue: full(PR) })), 'starts'],
    'beside other work': [() => world(2, finished(A, 140), gate(C, 'G1', 'g1-c'), red), w => code(w.start(B, 'G1', 'g1-repair', { queue: full({ ...PR, [C]: 'files g1-c' }) })), 'starts'],
    'the limit stands': [() => world(1, finished(A, 140), gate(C, 'G1', 'g1-c'), red), w => code(w.start(B, 'G1', 'g1-repair')), 'LANE_CAP'],
    'a landing step waits as any other': [() => world(1, finished(A, 140), gate(C, 'G1', 'g1-c'), red), step(140), 'waits'],
    'a landing step in a free lane': [() => world(1, finished(A, 140), red), step(140), 'goes on'],
    'the queue offers no landing': [() => world(1, finished(A, 140), red), next, '260'],
    'main cannot be read': [() => world(1, finished(A, 140), red, unread), plan(B, PR), 'LANE_CAP'],
    'main is green': [() => world(1, finished(A, 140)), plan(B, PR), 'LANE_CAP'],
  },
  'a landing held on purpose keeps no lane': {
    'a draft': [() => world(1, finished(A, 140, { draft: true })), plan(B, PR), 'starts'],
    'a draft that clashes with main': [() => world(1, finished(A, 140, { draft: true, conflict: true })), plan(B, PR), 'starts'],
    'its finding set aside': [() => world(1, finished(A, 140), setAside(140)), plan(B, PR), 'starts'],
    'set aside, and pushed since': [() => world(1, finished(A, 140), setAside(140), w => { w.pr(140, [A], 2); since(w.github, head(140), head(140, 2)); w.onGitHub(140, { behind: true }); }), plan(B, PR), 'LANE_CAP'],
    'another one ready beside it': [() => world(1, finished(A, 140), setAside(140), finished(B, 150)), plan(C, PR), 'LANE_CAP'],
    'a draft, and another one ready': [() => world(1, finished(A, 140, { draft: true }), finished(B, 150)), plan(C, PR), 'LANE_CAP'],
    'both of two set aside': [() => world(1, finished(A, 140), setAside(140), finished(B, 150), setAside(150)), plan(C, { ...PR }), 'starts'],
    'its finding only acknowledged': [() => world(1, finished(A, 140), setAside(140), w => w.store.mutate('parent', 421, { writer: { session: 'controller-1', prefix: 'INT-TK421-' }, change: doc => ({ ...doc, attention: doc.attention.map(entry => ({ ...entry, state: 'acknowledged' })) }) })), plan(B, PR), 'LANE_CAP'],
    'a draft at the last pass, and GitHub cannot be read': [() => world(1, finished(A, 140, { draft: true }), unread), plan(B, PR), 'starts'],
    'a draft at the last pass, ready since': [() => world(1, finished(A, 140, { draft: true }), now(140, {})), plan(B, PR), 'LANE_CAP'],
    'its own step still waits at the limit': [() => world(1, finished(A, 140), setAside(140), gate(C, 'G1', 'g1-c')), step(140), 'waits'],
  },
  'a start in the lane its own work holds is not asked': {
    'its build was quiet for hours': [() => world(1, gate(A, 'G1', 'g1-a'), later(5)), w => code(w.start(A, 'G1', 'g1-two', { over: true })), 'starts'],
    'a plan in place of a fix round, whose pull request keeps its checks running': [() => world(1, finished(A, 140, { behind: true }), w => { w.lanes(1); w.ok(`reopen --issue ${A} --role G1 --assignment g1-fix --reason main --model claude-opus-5-6 --effort high --for-pr 140`); }, read(A, 140, { checks: 'RUNNING' })), w => code(w.start(A, 'G0', 'g0-two', { over: true })), 'LANE_CAP'],
    'a second slice beside it': [() => world(1, gate(A, 'G1', 'g1-a')), w => code(w.start(A, 'G1', 'g1-two', { slice: 'two' })), 'LANE_CAP'],
    'its chat was closed, and other work took the lane': [() => world(1, gate(A, 'G1', 'g1-a'), w => w.ok(`interrupt --issue ${A} --reason stopped`), gate(B, 'G1', 'g1-b')), w => code(w.start(A, 'G1', 'g1-two')), 'LANE_CAP'],
    'over a lowered limit, and GitHub cannot be read': [() => world(1, w => w.lanes(2), gate(A, 'G1', 'g1-a'), gate(B, 'G1', 'g1-b'), unread), w => code(w.start(A, 'G1', 'g1-two', { over: true })), 'starts'],
  },
  'a build on a pull request no pass has listed': {
    'open': [() => world(1, built(A, 140), w => w.pr(140, [A])), plan(B), 'LANE_CAP'],
    'merged since, so only the queue order is asked': [() => world(1, built(A, 140), w => w.merged(140)), plan(B), 'QUEUE_ORDER'],
    'one merged, one open': [() => world(1, built(A, 140), built(B, 150), w => w.merged(140)), plan(C), 'LANE_CAP'],
    'merged since, and GitHub cannot be read': [() => world(1, built(A, 140), w => w.merged(140), w => { const { request } = w.github; w.github.request = (method, path, ...rest) => (/\/(pulls|commits)\b/.test(path) ? { status: 502, json: null } : request.call(w.github, method, path, ...rest)); }), plan(B), 'LANE_CAP'],
  },
  'the queue offers a landing only where the reviews were read': {
    'they were': [() => world(2, finished(A, 140)), next, 'PR 140'],
    'they were not': [() => world(2, finished(A, 140), unread), next, '250'],
    'two are ready, and they were not': [() => world(2, finished(A, 140), finished(B, 150), unread), next, '250'],
    'one is ready behind other work, and they were not': [() => world(2, gate(A, 'G1', 'g1-a'), finished(B, 150), unread), next, '250'],
  },
  'work that goes on after its lane went to other work asks for one': {
    'a return sent back seven hours later (reopen)': [() => world(1, built(A, 140), later(7), gate(B, 'G1', 'g1-b')), goesOn(A), 'LANE_CAP'],
    'a return given back seven hours later (return --verdict REOPEN)': [() => world(1, built(A, 140), later(7), gate(B, 'G1', 'g1-b')), givenBack(A, 'ret-1'), 'LANE_CAP'],
    'a plan whose question the owner answered (reopen)': [() => world(1, waitsForOwner(A, 'G0'), gate(B, 'G1', 'g1-b')), goesOn(A), 'LANE_CAP'],
    'a build whose question the owner answered (reopen)': [() => world(1, waitsForOwner(A, 'G1'), gate(B, 'G1', 'g1-b')), goesOn(A), 'LANE_CAP'],
    'a build whose question the owner answered (return --verdict REOPEN)': [() => world(1, waitsForOwner(A, 'G1'), gate(B, 'G1', 'g1-b')), givenBack(A, 'ret-1', '--reason', 'the owner said yes'), 'LANE_CAP'],
    'an accepted gate opened again (reopen --role)': [() => world(1, finished(A, 140), gate(B, 'G1', 'g1-b')), look(A), 'LANE_CAP'],
    'stopped work given out again (assign)': [() => world(1, w => { w.gate(A, 'G1', 'g1-a'); w.ok(`interrupt --issue ${A} --reason stopped`); }, gate(B, 'G1', 'g1-b')), w => code(w.start(A, 'G1', 'g1-again')), 'LANE_CAP'],
    'a return sent back within the hour': [() => world(1, built(A, 140)), goesOn(A), 'starts'],
    'a return given back within the hour': [() => world(1, built(A, 140)), givenBack(A, 'ret-1'), 'starts'],
    'an answer with a lane free': [() => world(2, waitsForOwner(A, 'G1'), gate(B, 'G1', 'g1-b')), goesOn(A), 'starts'],
    'a review that failed is taken in, seven hours later': [() => world(1, built(A, 140), gate(A, 'G2', 'g2-a', { over: true }), w => { w.github.addComment(140, { body: `Toolkit-G2: FAIL ${head(140)} tier=NORMAL`, association: 'OWNER' }); w.back(A, 'g2-a', head(140)); }, later(7), gate(B, 'G1', 'g1-b')), givenBack(A, 'ret-2'), 'starts'],
    'a new chat takes work over in its lane (assign --supersede)': [() => world(1, gate(A, 'G1', 'g1-a')), w => code(w.start(A, 'G1', 'g1-two', { over: true })), 'starts'],
    'the same order given again': [() => world(1, gate(A, 'G1', 'g1-a')), w => code(w.start(A, 'G1', 'g1-a', { queue: [] })), 'starts'],
    'GitHub cannot be read, and a lane is free': [() => world(9, waitsForOwner(A, 'G1'), unread), goesOn(A), 'starts'],
  },
};
for (const [place, inputs] of Object.entries(ROWS)) for (const [input, [board, ask, right]] of Object.entries(inputs)) test(`${place}: ${input}`, () => assert.equal(ask(board()), right));

test('while main is red a refusal sends nobody to a landing', () => {
  const { error } = world(1, finished(A, 140), gate(C, 'G1', 'g1-c'), red).start(B, 'G1', 'g1-repair');
  assert.equal(error.code, 'LANE_CAP');
  assert.doesNotMatch(error.message, /PR #140|the landing of/);
  assert.match(error.message, /When a lane frees, it goes to #260/);
});

test('the queue says merge or fix due where the reviews could not be read, and offers no landing', () => {
  const w = world(2, finished(A, 140), unread), said = w.ok('show --queue');
  assert.equal(said.verdicts_unread, 'BOARDING_UNREAD');
  assert.equal(said.queue.landing, null);
  assert.match(said.queue.rows.find(row => row.issue === A).why, /merge due/);
  assert.doesNotMatch(said.queue.rows.find(row => row.issue === A).why, /can land now/);
});

test('a step of a train that stopped is told of its own train', () => {
  const broken = { train: { pr: 900, checks: 'RED' } };
  const w = world(1, finished(A, 140, broken), finished(B, 150, broken), later(7), gate(C, 'G0', 'g0-c'));
  assert.match(asked(w, 140, 150).refuse, /it goes to this landing first, PR #900 of #250/);
  assert.match(w.reopen(A, 'G2', 'g2-look').error.message, /it goes to this landing first, PR #900 of #250/);
  assert.match(asked(w, 160).refuse, /it goes to the landing of PR #900 of #250/, 'another one is sent there');
});

test('a read that ran out of time says so, and the whole of it has a limit', () => {
  const at = world(1, finished(A, 140), gate(C, 'G1', 'g1-c')), late = () => { throw new state.ProgrammeError('GH_FAILED', 'gh could not run', { timed_out: true }); };
  at.github.intercept(call => (/toolkitMarker/.test(JSON.stringify(call.body ?? '')) ? late() : undefined));
  assert.match(asked(at, 140).note, /ran out of time/);
  assert.doesNotMatch(asked(at, 140).note, /GH_FAILED|GitHub/);
  assert.match(at.start(B, 'G0', 'g0-b').error.message, /ran out of time/);
  // Each answer comes a little late: none is over its own limit, all together are.
  const slow = world(1, finished(A, 140), gate(C, 'G1', 'g1-c')), left = [];
  let clock = 0, asks = 0;
  const { request } = slow.github;
  slow.github.request = (method, endpoint, body, options) => { left.push(options?.timeoutMs); asks += 1; clock += 100000; return request.call(slow.github, method, endpoint, body, options); };
  assert.match(cli.landingLane('.', [140], { ...slow.deps(), readClock: () => clock }).note, /ran out of time/);
  assert.ok(left.filter(Number.isFinite).length && left.filter(Number.isFinite).every((ms, i, all) => i === 0 || ms < all[i - 1]), 'each read gets the time that is left');
  assert.ok(asks < 40);
});

// Two of three starts of a week go on between two chats of one cycle, whose lane every picture counts while its pull request is as it was.
const PASSED_ON = {
  'as its last chat left it': [w => w, ['starts', 0]],
  'pushed to since, its checks done, and its lane went to other work': [w => { w.launched(A, 'g2-140'); w.ok(`gate-session --issue ${A} --assignment g2-140 --closed`); w.pr(140, [A], 2); w.onGitHub(140, {}); w.gate(B, 'G1', 'g1-b'); }, ['LANE_CAP', 1]],
  'closed since, and its lane went to other work': [w => { w.github.prs.get(140).state = 'CLOSED'; w.gate(B, 'G1', 'g1-b'); }, ['LANE_CAP', 1]],
  'its own page cannot be read': [w => w.github.intercept(call => (/\/pulls\/140$/.test(call.path ?? call.endpoint ?? '') ? { status: 502, json: null } : undefined)), ['starts', 1]],
};
for (const [what, [step, right]] of Object.entries(PASSED_ON)) test(`a fix round after a failed review, its pull request ${what}`, () => {
  const w = world(1, w => { w.built(A, 140); w.reviewed(A, 140, 'FAIL'); }, read(A, 140, {}), finished(C, 160, { owner: true }), step);
  let count = 0; const { request } = w.github;
  w.github.request = (method, endpoint, body, ...rest) => { if (/toolkitMarker/.test(JSON.stringify(body ?? ''))) count += 1; return request.call(w.github, method, endpoint, body, ...rest); };
  assert.deepEqual([code(w.start(A, 'G1', 'g1-fix', { fix: 140, over: true, queue: [] })), count], right);
});

test('GitHub is read only where the answer hangs on it', () => {
  const reads = (w, ask) => { let count = 0; w.github.intercept(call => { if (/toolkitMarker/.test(JSON.stringify(call.body ?? ''))) count += 1; }); const said = ask(w); return [said, count]; };
  assert.deepEqual(reads(world(3, finished(A, 140), gate(C, 'G1', 'g1-c')), plan(B, { ...PR, [C]: 'files g1-c' })), ['starts', 0], 'a lane is free even if every open pull request held one');
  assert.deepEqual(reads(world(3, finished(A, 140)), step(140)), ['goes on', 0]);
  assert.deepEqual(reads(world(2, finished(A, 140), gate(C, 'G1', 'g1-c')), plan(B, { ...PR, [C]: 'files g1-c' })), ['LANE_CAP', 1], 'one read for the count, what it is kept for and the words');
  assert.deepEqual(reads(world(1, finished(A, 140), gate(C, 'G1', 'g1-c')), step(140)), ['waits', 1]);
  assert.deepEqual(reads(world(1, gate(A, 'G1', 'g1-a')), w => code(w.start(A, 'G1', 'g1-two', { over: true }))), ['starts', 0], 'a chat that takes over work in its lane');
});
