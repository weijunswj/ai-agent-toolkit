'use strict';

// Finished pull requests on a made-up board, at each step of their landing, for the tests that ask what one waits for
// (programme-landing-answer.test.cjs and its breaks): a review, a landing's push, a merge train, a second review, the turn end
// on a build that returned, and twelve at once for the merge train finder.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const state = require('../../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { LaneWorld, head, since, VERSION, BUMP, CODE } = require('./lane-world.cjs');
const { NOW, HOUR, iso, fixture, writeSide, GREEN_RUN, returnText, readyTurn, builderCli, builderDoc, sectionOf } = require('./owed-check-fixture.cjs');

const [A, B, C] = [110, 120, 130];
const PR = 1100;
const { model: MODEL } = require('../../scripts/toolkit-gate-route.cjs').loadRegistry().profiles['owner-claude'].routes.BUILDER;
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

const TRAIN = (members, tier = 'NORMAL') => ['## Merge train', '', '| Member | Reviewed head | Tier |', '|---|---|---|', ...members.map(number => `| #${number} | \`${head(number)}\` | ${tier} |`)].join('\n');
const RED = contexts => contexts.map(check => ({ ...check, conclusion: 'FAILURE' }));
// Two finished pull requests of two tasks in one open train, on one lane; RISKY ones ask the owner though the controller merges.
function train(w, facts = {}, tier = 'NORMAL') {
  w.lanes(1);
  byController(w);
  for (const [issue, number] of [[A, PR], [B, 1200]]) finished(w, issue, number, tier);
  const { contexts } = w.github.prs.get(PR);
  w.github.addPr(900, { head: head(900), contexts, branch: 'train/900', body: TRAIN([PR, 1200], tier), committedAt: w.now(), createdAt: w.now() });
  on(w, 900, { updated_at: w.now() });
  on(w, 900, facts.contexts ? { ...facts, contexts: facts.contexts(contexts) } : facts);
  pass(w);
}

// A second review of PR, at the head its landing's push made.
const delta = (w, id = 'g2-delta', word = 'PASS') => {
  w.reopened(A, 'G2', id);
  w.github.addComment(PR, verdictOf(word, head(PR, 2)));
  w.ok(`return --issue ${A} --consume ${w.back(A, id, head(PR, 2))} --verdict ${word === 'PASS' ? 'ACCEPT' : 'REOPEN'}`);
};

// The turn end on a pull request whose builder's report names the head pushed after the reviewed one; `others` are builds ready beside it.
const readyOf = result => sectionOf(result, 'Ready for the next gate');
function handedOver(t, files, { more = () => {}, others = [] } = {}) {
  const fx = fixture(t).controller(), [from, to] = ['d'.repeat(40), 'e'.repeat(40)];
  for (const n of [1, ...others]) fx.launch(n, { gate: 'G1', hoursAgo: 5, brief: `Assignment: g1-1${n}-a1` });
  fx.writeTranscript().net([]);
  fx.desktop({}, [1, ...others].map(n => builderDoc(n)));
  for (const n of others) {
    const at = `${n}`.repeat(40);
    writeSide(fx, readyTurn({ n, text: returnText({ id: `g1-r${n}`, head: at }) }), { cli: builderCli(n) });
    fx.github.addPr(20 + n, { head: at, contexts: GREEN_RUN, createdAt: iso(NOW - 8 * HOUR), body: `Refs #1${n}` });
  }
  writeSide(fx, readyTurn({ n: 1, text: returnText({ head: to }) }), { cli: builderCli(1) });
  fx.github.mainContexts = GREEN_RUN;
  fx.github.addPr(21, { head: to, contexts: GREEN_RUN, createdAt: iso(NOW - 8 * HOUR), body: 'Refs #11' });
  fx.github.addComment(21, { ...verdictOf('PASS', from), createdAt: iso(NOW - HOUR) });
  since(fx.github, from, to, files);
  more(fx);
  return fx.run();
}

const report = () => ({ held: [], line: '' });

// The merge train finder on twelve finished pull requests numbered against the queue.
const { fixture: trainFixture } = require('./merge-train-fixture.cjs');
const { liveAll } = require('./check-facts.cjs');
const ME = 'example-builder';
function twelve(t, facts = {}, change = () => {}) {
  const tasks = Array.from({ length: 12 }, (_, at) => 10 + at), pulls = tasks.map((issue, at) => ({ issue, number: 200 - at }));
  const f = trainFixture(t), live = path.join(f.root, 'facts.json'), out = path.join(f.root, 'found.json');
  const read = { default_branch: 'main', viewer: ME, permissions: { [ME]: 'read' },
    pulls: pulls.map(({ issue, number }) => ({ number, draft: false, user: { login: ME }, base: { ref: 'main' }, head: { sha: head(number) }, body: `Change ${number}.\n\n${BUILT}\nUAT: NOT_REQUIRED (internal)\n\nRefs #${issue}` })),
    comments: Object.fromEntries(pulls.map(({ number }) => [number, [{ body: verdictOf('PASS', head(number)).body, user: { login: ME }, author_association: 'OWNER', created_at: '2026-11-15T00:01:00Z', html_url: `https://example.com/${number}` }]])),
    ...liveAll(pulls.map(({ number }) => [head(number), [{ id: 1, name: 'validate', status: 'completed', conclusion: 'success' }]])), files: Object.fromEntries(pulls.map(({ number }) => [number, ['b.txt']])),
    queue: Object.fromEntries(tasks.map((issue, at) => [issue, at + 1])), ...facts };
  change(read);
  fs.writeFileSync(live, JSON.stringify(read));
  const found = require('../../scripts/toolkit-merge-train.cjs').run(['find', '--out', out, '--live', live], f.repo, f.opts);
  return { found, tasks, pulls, members: JSON.parse(fs.readFileSync(out, 'utf8')).members.map(({ pr }) => pr) };
}

module.exports = { A, B, C, PR, BUILT, verdictOf, on, stamped, later, queue, status, says, lanes, pass, byController, unread, finished, landing, RED, TRAIN, train, delta, readyOf, handedOver, report, twelve };
