'use strict';

// The turn-end owed check's moved-head line (repo/scripts/toolkit-owed-check-hook.cjs, its landing-read
// items in toolkit-owed-landing-items.cjs): an open pull request whose head moved past its G2 PASS with no
// review running is named at the controller's turn end. Every test builds its own temp home, checkout,
// transcript, desktop session files and fake GitHub (repo/tests/support/owed-check-fixture.cjs).

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const { NOW, HOUR, iso, fixture, writeSide, GREEN_RUN, returnText, readyTurn, builderCli, builderDoc, sectionOf } = require('./support/owed-check-fixture.cjs');

// The reviewer's route stamp, its model read from the stack registry's owner-claude stack rather than copied here.
const REGISTRY = require(path.join(__dirname, '..', 'contracts', 'controller-kernel', 'stack-registry-v3.json'));
const stack = (function find(node) {
  if (!node || typeof node !== 'object') return null;
  return node['owner-claude'] || Object.values(node).map(find).find(Boolean) || null;
}(REGISTRY));
const ROUTE = `Route: host-verified ${stack.routes.BUILDER.model}/xhigh pin=owner-claude/opus`;
const readyOf = result => sectionOf(result, 'Ready for the next gate');

// #1808 row 38 (INT-TK421-1703): a moved head with no review running is owed. On 10 Dec 2026 PR 1977 sat
// about 30 minutes after a Lows fix round moved its head past its G2 PASS: the builder's report carried no
// return block (so no ready line), and `toolkit-merge-train.cjs find` already said it needed a delta review.
// The moved head is judged by the finder's own rule (g2-verdict.cjs movedPast with the carry reader); here
// GitHub's compare and commit reads answer as they did for a fix commit and for a version-only bump.
const PASSED_AT = 'd'.repeat(40);
const MOVED_TO = 'e'.repeat(40);
const MOVED_TITLE = 'Pull requests whose head moved past their G2 PASS, with no review running (read live from GitHub)';
const movedOf = result => sectionOf(result, MOVED_TITLE);
const FIX_FILES = [{ filename: 'repo/scripts/toolkit-owed-check-hook.cjs', status: 'modified', patch: '@@ -1,1 +1,1 @@\n-const a = 1;\n+const a = 2;' }];
const BUMP_FILES = [{ filename: 'repo/contracts/toolkit-local-bridge/version.json', status: 'modified', patch: '@@ -1,3 +1,3 @@\n {\n-  "version": "3.282.0",\n+  "version": "3.282.1",\n   "schema": 1' }];
// One controller chat with PR #21 (task #11) passed at PASSED_AT 6 hours ago and now at MOVED_TO by one
// commit changing `files`; `then(fx)` adds launches or records before the transcript is written.
function movedCase(t, { files = FIX_FILES, then = fx => fx, builders = [], unread = false } = {}) {
  const fx = fixture(t).controller();
  then(fx).writeTranscript().desktop();
  fx.builders = builders;
  fx.net([]);
  fx.github.mainContexts = GREEN_RUN;
  fx.github.addPr(21, { head: MOVED_TO, contexts: GREEN_RUN, createdAt: iso(NOW - 8 * HOUR), body: 'Refs #11' });
  fx.github.addComment(21, { body: `Toolkit-G2: PASS ${PASSED_AT} tier=RISKY\n${ROUTE}\nLows: 3\nMediums: 0`, association: 'OWNER', createdAt: iso(NOW - 6 * HOUR) });
  fx.github.intercept(call => {
    if (call.method !== 'GET') return undefined;
    if (call.path.endsWith(`/compare/${PASSED_AT}...${MOVED_TO}`)) return unread ? { status: 502, json: {} } : { status: 200, json: { status: 'ahead', total_commits: 1, commits: [{ sha: MOVED_TO, parents: [{ sha: PASSED_AT }] }] } };
    if (call.path.endsWith(`/commits/${MOVED_TO}`)) return { status: 200, json: { sha: MOVED_TO, files } };
    return undefined;
  });
  return fx.run();
}

test('red-first (#1808 row 38): a fix-round head with no return and no review is named at turn end; a delta review assigned or started quiets it', t => {
  const named = movedCase(t);
  assert.equal(named.outcome, 'BLOCK', JSON.stringify(named));
  const section = movedOf(named);
  assert.ok(section.startsWith(`${MOVED_TITLE} (1):\n- PR #21 moved from its G2 PASS at ddddddd to eeeeeee (more than a clean main merge or a version-only bump), and no review of that head is assigned or running\n`), section);
  assert.match(section, /Each needs a delta review \(`node "[^"]+\/repo\/scripts\/toolkit-merge-train\.cjs" find --pr <n> --out <file>` says so\): assign it this turn \(node "[^"]*programme\.cjs" assign --issue <task> --role G2 --assignment g2d-<task>-pr<n>, its id naming pr<n>\) and start it/);
  // The task from the cache's builders, when it records one.
  assert.match(movedOf(movedCase(t, { builders: [{ issue: 11, pr: 21, builder: 'f'.repeat(32) }] })), /- PR #21 \(#11\) moved from its G2 PASS/);
  // A delta review this chat launched after the PASS (parked or not), or assigned on this computer after it: quiet.
  assert.equal(movedOf(movedCase(t, { then: fx => fx.launch(61, { gate: 'G2', hoursAgo: 1, brief: 'Assignment: g2d-11-pr21' }) })), '', 'started');
  assert.equal(movedOf(movedCase(t, { then: fx => fx.held(62, { gate: 'G2', hoursAgo: 1, brief: 'FIRST TURN: reply only READY, then stop. The controller sends the go-ahead.\nAssignment: g2d-11-pr21' }) })), '', 'parked');
  assert.equal(movedOf(movedCase(t, { then: fx => fx.record(null, 'g2d-11-pr21', { issue: 11 }) })), '', 'assigned here (its id names pr21)');
  assert.equal(movedOf(movedCase(t, { builders: [{ issue: 11, pr: 21, builder: 'f'.repeat(32) }], then: fx => fx.record(null, 'g2d-11-r2', { issue: 11 }) })), '', 'assigned here on its task');
  // Not a review of this head: the reviewer that wrote the PASS (launched before it), one since archived, a
  // closed assignment, a G1, or a G2 for another pull request.
  for (const [why, then] of [
    ['the review that wrote the PASS', fx => fx.launch(63, { gate: 'G2', hoursAgo: 7, brief: 'Assignment: g2-11-pr21' })],
    ['an archived review', fx => fx.launch(64, { gate: 'G2', hoursAgo: 2, brief: 'Assignment: g2d-11-pr21' }).archive(64, { hoursAgo: 1 })],
    ['a closed assignment', fx => fx.record(null, 'g2d-11-pr21', { issue: 11, closed: true })],
    ['a fix-round builder', fx => fx.launch(65, { gate: 'G1', hoursAgo: 2, brief: 'Assignment: g1-11-pr21' })],
    ['another pull request\'s review', fx => fx.launch(66, { gate: 'G2', hoursAgo: 1, brief: 'Assignment: g2-12-pr22' })],
  ]) assert.match(movedOf(movedCase(t, { then })), /- PR #21 moved from its G2 PASS at ddddddd to eeeeeee/, why);
});

test('#1808 row 38: a head moved only by a version-only bump is carried, never named; one the read cannot follow is named', t => {
  assert.equal(movedOf(movedCase(t, { files: BUMP_FILES })), '', 'a version-only bump: the PASS still stands, as `find` reads it');
  assert.match(movedOf(movedCase(t, { unread: true })), /- PR #21 moved from its G2 PASS at ddddddd to eeeeeee \(the commits since could not be read in full\)/);
});

test('#1808 row 38: a ready line for the same pull request and head names it once, as ready', t => {
  const fx = fixture(t).controller();
  fx.launch(1, { gate: 'G1', hoursAgo: 5, brief: 'Assignment: g1-11-a1' }).writeTranscript().net([]);
  fx.desktop({}, [builderDoc(1)]);
  writeSide(fx, readyTurn({ n: 1, text: returnText({ head: MOVED_TO }) }), { cli: builderCli(1) });
  fx.github.mainContexts = GREEN_RUN;
  fx.github.addPr(21, { head: MOVED_TO, contexts: GREEN_RUN, createdAt: iso(NOW - 8 * HOUR), body: 'Refs #11' });
  fx.github.addComment(21, { body: `Toolkit-G2: PASS ${PASSED_AT} tier=RISKY\n${ROUTE}\nLows: 3\nMediums: 0`, association: 'OWNER', createdAt: iso(NOW - 6 * HOUR) });
  fx.github.intercept(call => (call.method === 'GET' && call.path.endsWith(`/compare/${PASSED_AT}...${MOVED_TO}`) ? { status: 200, json: { status: 'ahead', total_commits: 1, commits: [{ sha: MOVED_TO, parents: [{ sha: PASSED_AT }] }] } }
    : call.method === 'GET' && call.path.endsWith(`/commits/${MOVED_TO}`) ? { status: 200, json: { sha: MOVED_TO, files: FIX_FILES } } : undefined));
  const run = fx.run();
  assert.match(readyOf(run), /- PR #21 \(#11\) is ready for review at eeeeeee; its review has not started/);
  assert.equal(movedOf(run), '', 'not named twice');
});
