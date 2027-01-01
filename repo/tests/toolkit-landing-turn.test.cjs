'use strict';

// The landing turn (landing-route.cjs landingTurn): once the owner's yes finds the default branch moved, that yes gives
// the train that asks one turn of at most 60 minutes, in which every other merge waits. Red before: work that asks
// nobody kept landing, so main moved again before the owner could answer, and a train that asks never landed.

const assert = require('node:assert/strict');
const test = require('node:test');

const { TURN_MINUTES, landingTurn, landingTurns, turnComment } = require('../../skills/github-program-reconciler/scripts/landing-route.cjs');
const { OwnAccount } = require('../../skills/github-program-reconciler/scripts/own-account.cjs');
const train = require('../scripts/toolkit-merge-train.cjs');
const { VIEWER, find, merge, world } = require('./support/landing-kinds-world.cjs');
const { green } = require('./support/landing-facts.cjs');

const MINUTE = 60000;
const iso = ms => new Date(ms).toISOString();
const YES = 'a'.repeat(12);
const NEXT = 'b'.repeat(12);
const words = (pr, until, yes = YES) => turnComment({ pr, until, yes });

test('a landing turn counts from our own account alone, once for a yes, and never past 60 minutes', () => {
  const now = Date.parse('2030-01-01T12:00:00Z');
  const ours = OwnAccount.of(VIEWER, 'the test');
  const said = (body, minutes = -10, login = VIEWER) => ({ body, user: { login, type: 'User' }, author_association: 'OWNER', created_at: iso(now + minutes * MINUTE) });
  const full = minutes => now + (minutes + TURN_MINUTES) * MINUTE;
  const rows = {
    'none posted': [[], null],
    'running': [[said(words(60, full(-10)))], full(-10)],
    'its hour is over': [[said(words(60, full(-61)), -61)], null],
    'at its very end': [[said(words(60, now), -60)], null],
    'a later end than an hour is cut to an hour': [[said(words(60, now + 9000 * MINUTE))], full(-10)],
    'an end nobody can read as a time': [[said(words(60, now).replace(iso(now), '2030-99-99T99:99:99Z'))], null],
    'an earlier end stands': [[said(words(60, now + 5 * MINUTE))], now + 5 * MINUTE],
    'posted again for the same yes: the first counts': [[said(words(60, full(-1)), -1), said(words(60, full(-70)), -70)], null],
    'another yes gives another': [[said(words(60, full(-70)), -70), said(words(60, full(-1), NEXT), -1)], full(-1)],
    'another account': [[said(words(60, full(-10)), -10, 'example-stranger')], null],
    'another train\'s': [[said(words(61, full(-10)))], null],
    'quoted': [[said(`> ${words(60, full(-10))}`)], null],
    'below other words': [[said(`Landing now.\n${words(60, full(-10))}`)], null],
    'told of, not given': [[said('Landing turn: train #60 until later')], null],
    'no time on the comment': [[{ ...said(words(60, full(-10))), created_at: undefined }], null],
  };
  for (const [name, [comments, until]] of Object.entries(rows)) assert.equal(landingTurn(comments, ours, 60, now)?.until ?? null, until, name);
  // With the account unknown nobody's comment counts.
  assert.equal(landingTurns([said(words(60, full(-10)))], OwnAccount.unread('no answer'), 60).size, 0);
});

test('land gives the turn once the owner\'s yes finds main moved, asks again at the new head, and gives no second one', t => {
  const w = world(t);
  w.board(60, [3]);
  const ready = w.land(60, { ok: [3] });
  assert.deepEqual([ready.ok, ready.problems, ready.next], [true, [], undefined], 'main has not moved, so it lands');
  w.moveMain();
  const next = (comments = [], ok = [3]) => { const result = w.land(60, { ok, comments: { 60: comments } }); assert.deepEqual([result.ok, result.merge], [false, null], 'a yes never carries to another head'); return (result.next || []).join('\n'); };
  const step = next();
  const [, comment] = /post "(Landing turn: train #60 until .*?It approves nothing\.)" as a comment on train pull request #60 now, by itself/.exec(step) || [];
  assert.ok(comment, step);
  assert.match(step, /the owner is asked once more$/);
  const said = (login, minutes) => ({ body: comment, user: { login, type: 'User' }, author_association: 'OWNER', created_at: iso(Date.now() + minutes * MINUTE) });
  const [turn] = landingTurns([said(VIEWER, 0)], OwnAccount.of(VIEWER, 'the test'), 60).values();
  assert.ok(turn.until > Date.now() + 50 * MINUTE && turn.until <= Date.now() + TURN_MINUTES * MINUTE, iso(turn.until));
  // Without the owner's yes there is no turn: the step is the ask itself.
  assert.doesNotMatch(next([], []), /Landing turn/);
  assert.match(next([said('example-stranger', 0)]), /^the owner said yes .* post "Landing turn/, 'a comment of another account gives and ends nothing');
  assert.match(next([said(VIEWER, 0)]), /^this train's landing turn runs until 20\d\d-\d\d-\d\d \d\d:\d\d UTC: catch it up now/);
  assert.match(next([said(VIEWER, -61)]), /^the landing turn that yes gave this train is over \(.*\), so other merges go on: catch it up as named above, then ask the owner again/);
});

// Red before: a train knew only the one it was rebuilt from, so rebuilt twice it was given a second turn for the same yes.
test('a train rebuilt twice gets no second landing turn for the yes that gave the first one its turn', t => {
  const w = world(t);
  w.board(60, [3]);
  w.moveMain();
  const [, comment] = /post "(Landing turn: train #60 until .*?It approves nothing\.)"/.exec(w.land(60, { ok: [3] }).next.join('\n'));
  w.board(70, [3], { replaces: 60 });
  w.board(80, [3], { replaces: 70 });
  w.moveMain();
  const said = w.land(80, { ok: [3], as: 60, comments: { 60: [{ body: comment, user: { login: VIEWER, type: 'User' }, author_association: 'OWNER', created_at: iso(Date.now() - 61 * MINUTE) }] } });
  assert.match(said.next.join('\n'), /^the landing turn that yes gave this train is over \(/);
});

test('a manifest whose list of earlier trains cannot be read is refused, never taken for a train with no turn behind it', () => {
  const manifest = earlier => ({ repository: 'example/repo', members: [{ pr: 3, head: 'a'.repeat(40), g2: 'G2 PASS report', tier: 'NORMAL', uat: 'UAT: NOT_REQUIRED (internal)', links: ['Refs #30'] }], replaces: { pr: 70, branch: 'toolkit-train/a', head: 'b'.repeat(40), earlier } });
  for (const earlier of ['60', [60, '61'], [0], [null], { 0: 60 }, null]) assert.throws(() => train.checkManifest(manifest(earlier)), /"replaces": "earlier" must list the numbers of the trains/, JSON.stringify(earlier));
  for (const earlier of [undefined, [], [60, 61]]) assert.doesNotThrow(() => train.checkManifest(manifest(earlier)), JSON.stringify(earlier));
});

test('while a train has its landing turn every other merge waits, and a failed check, its end or a forged one lets them on', t => {
  const w = world(t);
  w.board(60, [3]);
  const turn = (minutes, login = VIEWER) => ({ 60: [{ body: words(60, Date.now() + (minutes + TURN_MINUTES) * MINUTE), user: { login, type: 'User' }, author_association: 'OWNER', created_at: iso(Date.now() + minutes * MINUTE) }] });
  const lone = state => merge(w, state, 4);
  assert.match(lone({ ready: [4], open: [60], comments: turn(-1) }), /^train #60 has its landing turn .*, so #4 waits/);
  for (const [name, state] of Object.entries({
    'no turn': {}, 'its hour is over': { comments: turn(-61) }, 'another account\'s comment': { comments: turn(-1, 'example-stranger') },
    'a required check of the train failed': { comments: turn(-1), checks: { 60: [{ ...green[0], conclusion: 'failure' }] } },
  })) assert.equal(lone({ ready: [4], open: [60], ...state }), null, name);
  // find says the same, for each kind, and the train takes no joiners.
  const { result } = find(w, { ready: [4, 5], open: [60], comments: turn(-1) });
  assert.match(result.next[1], /^\(asks nobody\) train #60 has its landing turn .*: #4 waits until then; run find again then$/);
  assert.match(result.next[2], /^\(asks the owner\) train #60 has its landing turn .*, so it takes no joiners: this starts the next train behind it$/);
  const join = w.join(60, [5], { comments: turn(-1) });
  assert.equal(join.ok, false);
  assert.match(join.problems[1], /landing turn .*, so it takes no joiners: run find again/);
});

test('a train that asks nobody waits for another train\'s landing turn too, and lands once that is over', t => {
  const w = world(t);
  w.board(50, [2]);
  w.board(60, [3]);
  const said = minutes => ({ 60: [{ body: words(60, Date.now() + (minutes + TURN_MINUTES) * MINUTE), user: { login: VIEWER, type: 'User' }, author_association: 'OWNER', created_at: iso(Date.now() + minutes * MINUTE) }] });
  const held = w.land(50, { open: [50, 60], comments: said(-1) });
  assert.equal(held.ok, false);
  assert.match(held.problems.join('\n'), /^train #60 has its landing turn .*: land this train after that$/);
  const after = w.land(50, { open: [50, 60], comments: said(-61) });
  assert.deepEqual([after.ok, after.problems, after.merge?.route], [true, [], 'auto']);
});

test('with no list a landing turn comment holds nothing up', t => {
  const w = world(t, { list: null });
  w.board(60, [3]);
  const said = { 60: [{ body: words(60, Date.now() + 50 * MINUTE), user: { login: VIEWER, type: 'User' }, author_association: 'OWNER', created_at: iso(Date.now() - MINUTE) }] };
  const answer = comments => merge(w, { ready: [4], open: [60], comments }, 4);
  assert.equal(answer(said), answer({}));
  assert.match(answer(said), /^train #60 is open, so #4 lands with a merge train/);
});
