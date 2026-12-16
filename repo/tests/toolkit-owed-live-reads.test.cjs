'use strict';

// The turn-end owed check's live reads (repo/scripts/toolkit-owed-live-reads.cjs) as the hook uses them: a
// failed read names its cause and reaches the owner only when it keeps failing, our login comes with the
// boarding read, and no list asks to close or archive a chat still at work under a newer assignment.

const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { NOW, HOUR, iso, fixture, finished, GREEN_RUN, ready, noMemory } = require('./support/owed-check-fixture.cjs');

// INT-TK421-1727: on 16 December 2026 the controller was asked to archive builders still at work under a newer assignment.
test('1727: a close due for an old assignment is left out while its chat works on under a newer one, and listed once that one ends', t => {
  const OLD = { id: 'dddddddddddd', code: 'CLOSE_DUE', state: 'new', kind: 'g1-7-one', changed_at: iso(NOW - HOUR) };
  const NEW = { ...OLD, id: 'eeeeeeeeeeee', kind: 'g1-7-two' };
  const at = (records, net = [OLD]) => {
    const fx = fixture(t).controller().launch(1).writeTranscript().desktop().net(net);
    for (const [n, assignment, options] of records) fx.record(n, assignment, { issue: 7, ...options });
    return fx.run();
  };
  const listed = result => [...(result.output?.reason || '').matchAll(/- assignment (\S+) on #7/g)].map(match => match[1]);
  assert.deepEqual(listed(at([[1, 'g1-7-one'], [1, 'g1-7-two']])), [], 'the chat works on');
  assert.deepEqual(listed(at([[1, 'g1-7-one'], [1, 'g1-9-b', { issue: 9 }]])), [], 'on another task too');
  assert.deepEqual(listed(at([[1, 'g1-7-one']])), ['g1-7-one'], 'nothing newer');
  assert.deepEqual(listed(at([[1, 'g1-7-one'], [2, 'g1-7-two']])), ['g1-7-one'], 'another chat has the newer one');
  assert.deepEqual(listed(at([[1, 'g1-7-one'], [1, 'g1-7-two', { closed: true }]])), ['g1-7-one'], 'the newer one is closed');
  assert.deepEqual(listed(at([[1, 'g1-7-one'], [1, 'g1-7-two']], [OLD, NEW])), ['g1-7-one', 'g1-7-two'], 'both are finished');
  // The live re-check before a stop leaves it out as well.
  const fx = fixture(t).controller().launch(1).writeTranscript().desktop().net([OLD, { id: 'aaaaaaaaaaaa', code: 'TASK_IDLE', state: 'new', changed_at: iso(NOW - 5 * HOUR) }])
    .parent([{ code: 'CLOSE_DUE', kind: 'g1-7-one', changed_at: OLD.changed_at }, { code: 'TASK_IDLE', changed_at: iso(NOW - 5 * HOUR) }]);
  fx.record(1, 'g1-7-one', { issue: 7 }).record(1, 'g1-7-two', { issue: 7 });
  const stop = fx.run();
  assert.equal(stop.outcome, 'BLOCK', JSON.stringify(stop));
  assert.deepEqual(listed(stop), []);
});

test('1727: a side session whose pull requests all landed is not asked to be archived while it works on under a newer assignment', t => {
  const DUE = { id: 'dddddddddddd', code: 'CLOSE_DUE', state: 'new', kind: 'g1-7-two', changed_at: iso(NOW - HOUR) };
  const listed = (records, net = []) => {
    const fx = fixture(t).controller().launch(100).writeTranscript().desktop({}, [finished()]).net(net);
    for (const [assignment, options] of records) fx.record(100, assignment, { issue: 7, ...options });
    return /Finished side sessions, not archived \(1\)/.test(fx.run().output?.reason || '');
  };
  assert.equal(listed([['g1-7-one', { closed: true }], ['g1-7-two']]), false, 'its old assignment closed, the newer one open');
  assert.equal(listed([['g1-7-one'], ['g1-7-two']]), false, 'both still open');
  assert.equal(listed([['g1-7-one']]), true, 'one assignment, its pull requests landed');
  assert.equal(listed([['g1-7-one', { closed: true }], ['g1-7-two', { closed: true }]]), true, 'both closed');
  assert.equal(listed([['g1-7-one', { closed: true }], ['g1-7-two']], [DUE]), true, 'the newer one is finished too');
});

// gh's own transport over a run of its process that ends as given: a real one stopped at its time limit, or one
// that printed GitHub's answer.
const overGh = (run, timeoutMs = 8000) => new state.GitHubTransport({ ghPath: 'gh', timeoutMs, run });
const slowGh = () => overGh((command, args, options) => childProcess.spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { ...options, timeout: 50 }));
const answering = status => overGh(() => ({ status: 1, stdout: `HTTP/2.0 ${status} X\r\ncontent-type: application/json\r\n\r\n{"message":"x"}`, stderr: '' }));

test('O-38 a live read that fails or runs out of time never stops a turn, and the owner hears of it once, after three turn ends in a row; other owed entries still stop the turn', t => {
  const failing = slowGh();
  const fx = fixture(t).controller().writeTranscript().desktop().net([]);
  fx.deps.landingTransport = failing;
  const quiet = { outcome: 'NOTHING_OWED', output: null };
  assert.deepEqual([fx.run(), fx.run()], [quiet, quiet], 'one or two slow reads are no news');
  const third = fx.run();
  assert.equal(third.outcome, 'NOTE', JSON.stringify(third));
  assert.match(third.output.systemMessage, /^Toolkit could not read everything for the owed check, 3 turn ends in a row: the live read of the open pull requests did not finish \(timed out: its gh calls share 8 seconds\), so ready pull requests left waiting were not checked here\.$/);
  assert.deepEqual(fx.run(), quiet, 'told once while it goes on failing');
  // A read that works starts the count again.
  fx.deps.landingTransport = fx.github;
  assert.deepEqual(fx.run(), quiet);
  fx.deps.landingTransport = failing;
  assert.deepEqual([fx.run().outcome, fx.run().outcome, fx.run().outcome], ['NOTHING_OWED', 'NOTHING_OWED', 'NOTE']);
  // With the cache's landing finding kept, and another entry owed, the turn is still stopped.
  const busy = fixture(t).controller().writeTranscript().desktop().net([{ id: 'aaaaaaaaaaaa', code: 'LAND_DUE', issue: 2, state: 'new', changed_at: iso(NOW - HOUR) }]);
  busy.deps.landingTransport = failing;
  const stop = busy.run();
  assert.equal(stop.outcome, 'BLOCK');
  assert.match(stop.output.reason, /Findings due \(1\):\n- LAND_DUE on PR #2 \(aaaaaaaaaaaa\), new for 1 h/);
  assert.match(stop.output.reason, /Toolkit could not read everything: the live read of the open pull requests did not finish/);
  // A stop on the third failure leaves the owner's line for the next turn end that shows one.
  busy.run();
  busy.net([{ id: 'aaaaaaaaaaaa', code: 'LAND_DUE', issue: 2, state: 'new', changed_at: iso(NOW - HOUR) }, { id: 'bbbbbbbbbbbb', code: 'LAND_DUE', issue: 3, state: 'new', changed_at: iso(NOW - HOUR) }]);
  assert.equal(busy.run().outcome, 'BLOCK');
  const after = busy.run();
  assert.equal(after.outcome, 'NOTE', JSON.stringify(after));
  assert.match(after.output.systemMessage, /, 4 turn ends in a row: the live read/);
  // An unreadable programme file is a note too.
  const bad = fixture(t).controller().writeTranscript().desktop().net([]);
  fs.writeFileSync(path.join(bad.work, '.github', 'toolkit-programme.json'), '{ not json');
  ready(bad, 2, 'a'.repeat(40));
  assert.equal(bad.run().outcome, 'NOT_GOVERNED', 'an unreadable programme file is no governed repository');
});

test('1726: a failed live read names its cause: the HTTP status, gh not signed in, or no answer from gh', t => {
  const why = transport => {
    const fx = fixture(t).controller().writeTranscript().desktop().net([]);
    fx.deps.landingTransport = transport;
    fx.run(); fx.run();
    return fx.run().output?.systemMessage.match(/did not finish \((.+?)\), so/)?.[1];
  };
  assert.equal(why(answering(502)), 'GitHub answered HTTP 502');
  assert.equal(why(answering(401)), 'GitHub answered HTTP 401');
  assert.equal(why(overGh(() => ({ status: 4, stdout: '', stderr: '' }))), 'gh is not signed in');
  assert.equal(why(overGh(() => ({ status: 1, stdout: '', stderr: 'error connecting to api.github.com' }))), 'gh gave no answer (GH_FAILED)');
  // A read GitHub answered with 200 and refused in its body keeps the reader's own code.
  assert.equal(why(overGh(() => ({ status: 0, stdout: 'HTTP/2.0 200 OK\r\n\r\n{"data":null,"errors":[{"type":"FORBIDDEN"}]}', stderr: '' }))), 'PR_DISCOVERY_INCOMPLETE');
});

test('1726: with no memory file, each failed live read is told, since failures in a row cannot be counted', t => {
  const fx = fixture(t).controller().writeTranscript().desktop().net([]);
  fx.deps.landingTransport = answering(503);
  noMemory(fx);
  for (const turn of [1, 2]) assert.match(fx.run().output?.systemMessage || '', /for the owed check: the live read of the open pull requests did not finish \(GitHub answered HTTP 503\)/, `turn ${turn}`);
});

test('1726: the boarding read brings our GitHub login, so the live landing read makes no call of its own for it', t => {
  const fx = fixture(t).controller().writeTranscript().desktop().net([]);
  fx.github.mainContexts = GREEN_RUN;
  ready(fx, 2, 'a'.repeat(40));
  const calls = [];
  fx.deps.landingTransport = { request: (method, route, ...rest) => { calls.push(route); return fx.github.request(method, route, ...rest); } };
  assert.match(fx.run().output.reason, /LAND_DUE on PR #2/);
  assert.equal(calls.includes('user'), false, calls.join(', '));
  // Another account's login from that same read still leaves our rules off its pull request.
  const other = fixture(t).controller().writeTranscript().desktop().net([]);
  other.github.mainContexts = GREEN_RUN;
  ready(other, 2, 'a'.repeat(40));
  other.github.login = 'someone-else';
  assert.doesNotMatch(JSON.stringify(other.run()), /LAND_DUE/);
});

test('O-38 an unread GitHub login is a failed live read: a held landing finding still stops the turn', t => {
  // Every read answers but the signed-in user's (a deadline hit there, or a token that cannot read /user).
  const busy = () => {
    const fx = fixture(t).controller().writeTranscript().desktop().net([{ id: 'aaaaaaaaaaaa', code: 'LAND_DUE', issue: 2, state: 'new', changed_at: iso(NOW - HOUR) }]);
    fx.github.mainContexts = GREEN_RUN;
    ready(fx, 2, 'a'.repeat(40));
    return fx;
  };
  assert.equal(busy().run().outcome, 'BLOCK', 'with the login read, the ready pull request is owed');
  const fx = busy();
  const real = fx.github;
  real.viewerUnread = true;
  fx.deps.landingTransport = { request: (method, route, ...rest) => (route === 'user' ? { status: 502, json: null } : real.request(method, route, ...rest)) };
  const stop = fx.run();
  assert.equal(stop.outcome, 'BLOCK', JSON.stringify(stop));
  assert.match(stop.output.reason, /LAND_DUE on PR #2 \(aaaaaaaaaaaa\)/);
  assert.match(stop.output.reason, /your GitHub login could not be read \(reading the signed-in user failed \(502\)\), so ready pull requests left waiting were not checked here/);
});
