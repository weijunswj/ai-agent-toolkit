'use strict';

// What a finished pull request waits for, as the lane count, the status, the pick, the merge train finder and the turn end
// say it (#1808 rows 382, 397, 398, 399, 400 and 401). The failures this prevents: one that only waited for the owner's OK
// kept a lane for six hours, and a stopped train kept one with no end; a landing lost its lane at its second review; and a
// pull request whose review still stood was called ready for a review.
//
// Every row goes through real passes (`reconcile --apply`), the real commands or the turn end's own check, on made-up boards.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const owed = require('../scripts/toolkit-owed-landing-items.cjs');
const { LaneWorld, head } = require('./support/lane-world.cjs');
const { NOW, HOUR, iso, fixture, writeSide, GREEN_RUN, returnText, readyTurn, builderCli, builderDoc, sectionOf } = require('./support/owed-check-fixture.cjs');

const [A, B, C] = [110, 120, 130];
const PR = 1100;
const VERSION = 'repo/contracts/toolkit-local-bridge/version.json';
const { model: MODEL } = require('../scripts/toolkit-gate-route.cjs').loadRegistry().profiles['owner-claude'].routes.BUILDER;
const ROUTE = `Route: host-verified ${MODEL}/xhigh pin=owner-claude/opus`;
const BUILT = `Route: host-verified ${MODEL}/high pin=owner-claude/BUILDER`;
const verdictOf = (word, at, tier = 'NORMAL') => ({ body: `Toolkit-G2: ${word} ${at} tier=${tier}\n${ROUTE}${word === 'PASS' ? '\nLows: 0\nMediums: 0' : ''}`, association: 'OWNER' });

const on = (w, number, facts) => Object.assign(w.github.prs.get(number), facts);
const stamped = (w, number) => on(w, number, { body: `${w.github.prs.get(number).body.replaceAll(`\n\n${BUILT}`, '')}\n\n${BUILT}` });
const later = (w, hours) => { w.github.clock += hours * HOUR; };
const queue = w => w.ok('show --queue').queue;
const status = (w, issue) => { const docs = w.docs(); return state.statusCell(w.parent().outcomes.find(entry => entry.issue === issue), docs.get(issue), w.board(docs)).replace('WORKING · ', ''); };
const says = (w, issue) => w.row(issue)[1].replace(/^Progress: \d+\/\d+, /, '');
function lanes(w) {
  const { board, queue: counted, cached } = w.told();
  assert.deepEqual([counted, cached], [board, board], 'the page, the queue and the turn-end check count the same lanes');
  return board;
}
// One whole pass, with the queue order it takes work in.
const pass = w => { w.ok('reconcile --apply'); w.ok(`number --set ${w.tasks.map((issue, at) => `${issue}=${at + 1}`).join(',')} --reason order`); };
const byController = w => { w.binding.task_prs = { auto_merge: 'after-gates' }; };
const unread = (w, pattern) => w.github.intercept(call => (pattern.test(JSON.stringify(call.body ?? '')) ? { status: 502, json: { message: 'Bad gateway' } } : undefined));
// GitHub's answers on the commits since a reviewed head: one commit that changes `files`, the version alone by default, so the
// PASS carries. `files` null: GitHub does not answer.
const BUMP = [{ filename: VERSION, status: 'modified', patch: '@@ -1,3 +1,3 @@\n {\n-  "version": "3.282.0",\n+  "version": "3.282.1",\n   "schema": 1' }];
const CODE = [{ filename: 'src/a.cjs', status: 'modified', patch: '@@ -1,1 +1,1 @@\n-const a = 1;\n+const a = 2;' }];
const since = (github, from, to, files = BUMP) => github.intercept(call => {
  if (call.method !== 'GET' || !(call.path.endsWith(`/compare/${from}...${to}`) || call.path.endsWith(`/commits/${to}`))) return undefined;
  if (files === null) return { status: 502, json: { message: 'Bad gateway' } };
  return { status: 200, json: call.path.includes('/compare/') ? { status: 'ahead', total_commits: 1, commits: [{ sha: to, parents: [{ sha: from }] }] } : { sha: to, files } };
});
// Task `issue`'s pull request finished and reviewed, RISKY, so its merge asks the owner also where the controller merges.
function finished(w, issue = A, number = PR, tier = 'RISKY') {
  w.built(issue, number);
  stamped(w, number);
  w.gate(issue, 'G2', `g2-${number}`, { over: true });
  w.github.addComment(number, verdictOf('PASS', head(number), tier));
  w.ok(`return --issue ${issue} --consume ${w.back(issue, `g2-${number}`, head(number))} --verdict ACCEPT`);
}
// Its landing pushed to it, an hour after its review: main merged in or a version, as `files` say.
function landing(w, { files = BUMP, brings = ['src/a.cjs'], issue = A, number = PR } = {}) {
  later(w, 1);
  w.pr(number, [issue], 2);
  on(w, number, { files: brings });
  stamped(w, number);
  since(w.github, head(number), head(number, 2), files);
}
const next = w => w.start(B, 'G0', 'g0-next', { queue: [] }).error;

// Row 398: whether only the owner's OK is left, asked of every finished pull request.
for (const [who, setup] of [['the owner merges here', () => {}], ['the controller merges, and this one asks the owner', byController]]) {
  for (const [what, brings] of [['brings its own version number', [VERSION, 'src/a.cjs']], ['was reviewed before its landing\'s push, and the review still stands', ['src/a.cjs']]]) {
    test(`red-first (#1808 row 398): ${who}: one that ${what} and waits only for the owner holds no lane`, () => {
      const w = new LaneWorld({ tasks: [A, B, C] });
      w.lanes(1);
      setup(w);
      finished(w);
      landing(w, { brings });
      pass(w);
      assert.deepEqual([lanes(w), status(w, A), says(w, A)], [0, 'WAITING MERGE', `PR #${PR} - waits for the owner's OK`]);
      later(w, 7);
      pass(w);
      const { landing: named, next: task } = queue(w);
      assert.deepEqual([named, task], [null, B], 'nor is it offered to a lane hours later');
      assert.equal(next(w), null, 'the one lane takes the next task');
    });
  }
}

const TRAIN = members => ['## Merge train', '', '| Member | Reviewed head | Tier |', '|---|---|---|', ...members.map(number => `| #${number} | \`${head(number)}\` | NORMAL |`)].join('\n');
const RED = contexts => contexts.map(check => ({ ...check, conclusion: 'FAILURE' }));
// Two finished pull requests of two tasks in one open train, on one lane.
function train(w, facts = {}) {
  w.lanes(1);
  byController(w);
  for (const [issue, number] of [[A, PR], [B, 1200]]) finished(w, issue, number, 'NORMAL');
  const { contexts } = w.github.prs.get(PR);
  w.github.addPr(900, { head: head(900), contexts, branch: 'train/900', body: TRAIN([PR, 1200]), committedAt: w.now(), createdAt: w.now() });
  on(w, 900, facts.contexts ? { ...facts, contexts: facts.contexts(contexts) } : facts);
  pass(w);
}
for (const [what, facts] of [['a failed check', { contexts: RED }], ['its checks done and no answer to its merge', {}], ['a draft, so its checks were never read', { isDraft: true }]]) {
  test(`red-first (#1808 row 398): a train with ${what} keeps its lane while its landing goes on, then is offered to a lane once`, () => {
    const w = new LaneWorld({ tasks: [A, B, C] });
    train(w, facts);
    assert.deepEqual([lanes(w), status(w, A), status(w, B)], [1, 'IN PROGRESS', 'IN PROGRESS']);
    later(w, 30);
    pass(w);
    assert.deepEqual([lanes(w), status(w, A), status(w, B)], [0, 'WAITING MERGE', 'WAITING MERGE']);
    assert.deepEqual(w.cached().picks.map(({ issue, landing: lands }) => [issue, lands?.prs ?? null]), [[A, [{ issue: A, pr: 900, why: 'a merge train that stopped' }]], [C, null]], 'one lane for the train, not one for each member');
  });
}

for (const [what, asks] of [['only waits for the owner', true], ['is landing', false]]) {
  test(`red-first (#1808 row 398): a train that ${what} is still that where a pass cannot read it, and holds no lane for ever`, () => {
    const w = new LaneWorld({ tasks: [A, B, C] });
    train(w, asks ? { files: ['src/a.cjs'] } : {});
    if (asks) { w.binding.task_prs = undefined; pass(w); }
    const before = [lanes(w), status(w, A), says(w, A)];
    assert.equal(before[0], asks ? 0 : 1);
    unread(w, /toolkitMarker/);
    pass(w);
    assert.deepEqual([lanes(w), status(w, A), says(w, A)], [before[0], before[1], `${before[2]}, as last read`]);
    later(w, 30);
    pass(w);
    assert.equal(lanes(w), 0);
  });
}

test('red-first (#1808 row 398): one that waits for the owner is still that where a pass cannot read it, and the row says so', () => {
  const w = new LaneWorld({ tasks: [A, B, C] });
  w.lanes(1);
  finished(w);
  landing(w);
  pass(w);
  unread(w, /toolkitMarker/);
  pass(w);
  assert.deepEqual([lanes(w), status(w, A), says(w, A)], [0, 'WAITING MERGE', `PR #${PR} - waits for the owner's OK, as last read`]);
  assert.equal(queue(w).next, B);
});

// Row 400, and the landing PR 2472 was in on 30 December 2026.
const delta = (w, id = 'g2-delta', word = 'PASS') => {
  w.reopened(A, 'G2', id);
  w.github.addComment(PR, verdictOf(word, head(PR, 2)));
  w.ok(`return --issue ${A} --consume ${w.back(A, id, head(PR, 2))} --verdict ${word === 'PASS' ? 'ACCEPT' : 'REOPEN'}`);
};
test('red-first (#1808 row 400): a landing that needed a second review keeps its lane from that PASS until the merge', () => {
  const w = new LaneWorld({ tasks: [A, B, C] });
  w.lanes(1);
  byController(w);
  finished(w, A, PR, 'NORMAL');
  landing(w, { files: CODE });
  pass(w);
  assert.deepEqual([lanes(w), status(w, A), says(w, A)], [1, 'IN PROGRESS', `PR #${PR} - needs a second review`]);
  later(w, 5);
  delta(w);
  later(w, 2);
  pass(w);
  assert.deepEqual([lanes(w), status(w, A), says(w, A)], [1, 'IN PROGRESS', `PR #${PR} - merge due`], 'seven hours after the push, two after the second PASS');
  assert.equal(next(w)?.code, 'LANE_CAP');
  later(w, 7);
  pass(w);
  assert.deepEqual([lanes(w), status(w, A)], [0, 'WAITING MERGE'], 'nobody went on with it');
});

test('red-first (#1808 row 398, PR 2472): main merged in while the review ran keeps the landing\'s lane once the review passes', () => {
  const w = new LaneWorld({ tasks: [A, B, C] });
  w.lanes(1);
  byController(w);
  w.built(A, PR);
  w.gate(A, 'G2', 'g2-1100', { over: true });
  w.pr(PR, [A], 2);
  since(w.github, head(PR), head(PR, 2));
  pass(w);
  w.github.addComment(PR, verdictOf('PASS', head(PR)));
  w.ok(`return --issue ${A} --consume ${w.back(A, 'g2-1100', head(PR))} --verdict ACCEPT`);
  assert.deepEqual([lanes(w), status(w, A)], [1, 'IN PROGRESS'], 'before any other pass');
  pass(w);
  assert.deepEqual([lanes(w), says(w, A)], [1, `PR #${PR} - merge due`]);
});

// The turn end on the same pull request: the builder's report names the head it merged main into, reviewed one commit before.
const readyOf = result => sectionOf(result, 'Ready for the next gate');
function handedOver(t, files) {
  const fx = fixture(t).controller(), [from, to] = ['d'.repeat(40), 'e'.repeat(40)];
  fx.launch(1, { gate: 'G1', hoursAgo: 5, brief: 'Assignment: g1-11-a1' }).writeTranscript().net([]);
  fx.desktop({}, [builderDoc(1)]);
  writeSide(fx, readyTurn({ n: 1, text: returnText({ head: to }) }), { cli: builderCli(1) });
  fx.github.mainContexts = GREEN_RUN;
  fx.github.addPr(21, { head: to, contexts: GREEN_RUN, createdAt: iso(NOW - 8 * HOUR), body: 'Refs #11' });
  fx.github.addComment(21, { ...verdictOf('PASS', from), createdAt: iso(NOW - HOUR) });
  since(fx.github, from, to, files);
  return fx.run();
}
test('red-first (#1808 row 398, PR 2472): the turn end calls no pull request ready for review whose review still stands at its head', t => {
  assert.equal(readyOf(handedOver(t, BUMP)), '');
  assert.match(readyOf(handedOver(t, CODE)), /- PR #21 \(#11\) is ready for review at eeeeeee; its review has not started/);
  assert.match(readyOf(handedOver(t, null)), /- PR #21 \(#11\) is ready for review at eeeeeee/, 'in doubt it is still named');
});

// Row 399.
for (const [what, change, reason] of [
  ['whose review ran on a route off its pin', w => { for (const comment of w.github.comments.values()) comment.body = comment.body.replace('/xhigh', '/low'); }, /^PR #1100 - a route stamp of its build or its review is missing or off its pin$/],
  ['of another account', w => on(w, PR, { author: 'someone-else' }), /^PR #1100 - another account's, so it is not ours to land$/],
]) test(`red-first (#1808 row 399): merge due is not said of one ${what}`, () => {
  const w = new LaneWorld({ tasks: [A, B] });
  byController(w);
  finished(w, A, PR, 'NORMAL');
  change(w);
  pass(w);
  assert.match(says(w, A), reason);
});

// Row 401.
const report = () => ({ held: [], line: '' });
const turnEnd = (w, live, read = {}) => owed.freeSlots({ cache: { lanes: w.cached(), net: [] }, landing: { read: true, open: [], ownerWait: [], items: [], ...read }, governed: [], liveLanes: () => live, report }).items.map(item => item.text);
for (const cap of [1, 2]) test(`red-first (#1808 row 401): the turn end names a landing that needs a repair, with ${cap} lane${cap === 1 ? '' : 's'} free`, () => {
  const w = new LaneWorld({ tasks: [A, B] });
  w.lanes(cap);
  finished(w);
  on(w, PR, { mergeable: 'CONFLICTING' });
  pass(w);
  const why = `PR #${PR} of #${A} (conflicts with main)`;
  const [said, ...more] = turnEnd(w, cap);
  assert.deepEqual(more, []);
  if (cap === 1) assert.equal(said, `1 lane free (0 in use, cap 1): land ${why} before any new gate`);
  else assert.ok(said.startsWith(`1 lane free (0 in use, cap 2, and ${why} lands first): `) && said.includes('#120'), said);
});

// Row 382: a push during a review, on a task whose merged pull requests fill the list of heads.
test('red-first (#1808 row 382): a review keeps the number of its pull request through a push, on a task with more than 20', () => {
  const w = new LaneWorld({ tasks: [A, B] });
  w.built(A, 1000);
  w.change(A, doc => { doc.gate.state = 'RETIRED'; return doc; });
  w.reopened(A, 'G1', 'g1-1100');
  w.built(A, PR, { fresh: false, tracks: 1000, others: [PR] });
  const old = Array.from({ length: 24 }, (_, at) => 2000 + at);
  for (const number of old) w.github.addPr(number, { head: head(number), state: 'MERGED', merged: true, body: `Refs #${A}` });
  w.change(A, doc => {
    doc.prs = [...old.map(number => ({ number, state: 'MERGED', merge_sha: null })), ...doc.prs];
    doc.private.pr_heads = [...old.slice(0, 18).map(number => ({ pr: number, head: head(number) })), ...doc.private.pr_heads];
    return doc;
  });
  w.gate(A, 'G2', 'g2-1100', { over: true });
  const before = says(w, A);
  assert.match(before, /^PR #1100 - G2/);
  w.pr(PR, [A], 2);
  w.ok('refresh');
  assert.equal(says(w, A), before);
});

// Row 397: the board's landing and the merge train finder's manifest, of twelve finished pull requests numbered against the queue.
const { fixture: trainFixture } = require('./support/merge-train-fixture.cjs');
const { liveAll } = require('./support/check-facts.cjs');
const ME = 'example-builder';
function twelve(t, facts = {}) {
  const tasks = Array.from({ length: 12 }, (_, at) => 10 + at), pulls = tasks.map((issue, at) => ({ issue, number: 200 - at }));
  const f = trainFixture(t), live = path.join(f.root, 'facts.json'), out = path.join(f.root, 'found.json');
  fs.writeFileSync(live, JSON.stringify({ default_branch: 'main', viewer: ME, permissions: { [ME]: 'read' },
    pulls: pulls.map(({ issue, number }) => ({ number, draft: false, user: { login: ME }, base: { ref: 'main' }, head: { sha: head(number) }, body: `Change ${number}.\n\n${BUILT}\nUAT: NOT_REQUIRED (internal)\n\nRefs #${issue}` })),
    comments: Object.fromEntries(pulls.map(({ number }) => [number, [{ body: verdictOf('PASS', head(number)).body, user: { login: ME }, author_association: 'OWNER', created_at: '2026-11-15T00:01:00Z', html_url: `https://example.com/${number}` }]])),
    ...liveAll(pulls.map(({ number }) => [head(number), [{ id: 1, name: 'validate', status: 'completed', conclusion: 'success' }]])), files: Object.fromEntries(pulls.map(({ number }) => [number, ['b.txt']])),
    queue: Object.fromEntries(tasks.map((issue, at) => [issue, at + 1])), ...facts }));
  const found = require('../scripts/toolkit-merge-train.cjs').run(['find', '--out', out, '--live', live], f.repo, f.opts);
  return { found, tasks, pulls, members: JSON.parse(fs.readFileSync(out, 'utf8')).members.map(({ pr }) => pr) };
}
test('red-first (#1808 row 397): of twelve finished pull requests the board and the train finder name the same nine, by queue number', t => {
  const { tasks, pulls, members } = twelve(t);
  const w = new LaneWorld({ tasks });
  w.lanes(1);
  for (const { issue, number } of pulls) w.change(issue, doc => {
    const at = head(number);
    w.pr(number, [issue]);
    doc.pr = { ...doc.pr, number, state: 'OPEN', head: at, checks: { state: 'GREEN', at_head: at, required_total: 1, required_passed: 1 } };
    doc.prs = [{ number, state: 'OPEN', merge_sha: null }];
    doc.review = { ...doc.review, state: 'PASSED', verdicts: [{ reviewer: 'G2', head: at, verdict: 'PASSED' }] };
    doc.private = { ...doc.private, open_prs: [{ pr: number, head: at, checks: 'GREEN', draft: false, conflict: false, behind: false, owner: false }], pr_heads: [{ pr: number, head: at }] };
    return doc;
  });
  const board = queue(w).landing.prs.map(({ pr }) => pr);
  assert.deepEqual(board, [200, 199, 198, 197, 196, 195, 194, 193, 192]);
  assert.deepEqual([...members].sort((a, b) => b - a), board);
});
test('red-first (#1808 row 397): a finder that cannot read the queue numbers says that it took them by pull request number', t => {
  const { found, members } = twelve(t, { queue: undefined });
  assert.deepEqual(members, [189, 190, 191, 192, 193, 194, 195, 196, 197]);
  assert.match(found.next.join('\n'), /the queue numbers could not be read, so the 9 lowest pull request numbers go first/);
});
