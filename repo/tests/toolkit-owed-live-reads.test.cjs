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
const cache = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
const { profiles } = require('../contracts/controller-kernel/stack-registry-v3.json');
const { CHILD, NOW, HOUR, iso, fixture, finished, GREEN_RUN, reads, ready, noMemory } = require('./support/owed-check-fixture.cjs');

// The lanes part of the cache, naming the chats with live work: { chat number: task }, or a list none is in.
const lanesWith = working => ({ in_use: 1, picks: [], chores: { items: [], count: 0 }, working: Object.entries(working).map(([n, issue]) => ({ issue, session: cache.gateSessionHash(CHILD(Number(n))) })) });
// INT-TK421-1727: on 16 December 2026 the controller was asked to archive builders still at work under a newer assignment.
test('1727: a close due for an old assignment is left out while its chat works on under a newer one, and listed once that one ends', t => {
  const OLD = { id: 'dddddddddddd', code: 'CLOSE_DUE', state: 'new', kind: 'g1-7-one', changed_at: iso(NOW - HOUR) };
  const NEW = { ...OLD, id: 'eeeeeeeeeeee', kind: 'g1-7-two' };
  const at = (records, net = [OLD], working = {}) => {
    const fx = fixture(t).controller().launch(1).writeTranscript().desktop();
    if (working) fx.lanes = lanesWith(working);
    fx.net(net);
    for (const [n, assignment, options] of records) fx.record(n, assignment, { issue: 7, ...options });
    return fx.run();
  };
  const listed = result => [...(result.output?.reason || '').matchAll(/- assignment (\S+) on #7/g)].map(match => match[1]);
  assert.deepEqual(listed(at([[1, 'g1-7-one'], [1, 'g1-7-two']], [OLD], { 1: 7 })), [], 'the chat works on');
  assert.deepEqual(listed(at([[1, 'g1-7-one'], [1, 'g1-7-two']])), ['g1-7-one'], 'red-first (M1): the newer one is open on record but nothing works on there');
  assert.deepEqual(listed(at([[1, 'g1-7-one'], [1, 'g1-9-b', { issue: 9 }]], [OLD], { 1: 9 })), [], 'on another task too');
  assert.deepEqual(listed(at([[1, 'g1-7-one']])), ['g1-7-one'], 'nothing newer');
  assert.deepEqual(listed(at([[1, 'g1-7-one']], [OLD], { 1: 7 })), [], 'the newer one was recorded on another computer');
  assert.deepEqual(listed(at([[1, 'g1-7-one'], [2, 'g1-7-two']])), ['g1-7-one'], 'another chat has the newer one');
  assert.deepEqual(listed(at([[1, 'g1-7-one'], [1, 'g1-7-two', { closed: true }]])), ['g1-7-one'], 'the newer one is closed');
  assert.deepEqual(listed(at([[1, 'g1-7-one'], [1, 'g1-7-two']], [OLD, NEW])), ['g1-7-one', 'g1-7-two'], 'both are finished');
  // Which chats work is not known: never listed on a guess, and never left out without a word.
  const unknown = at([[1, 'g1-7-one'], [1, 'g1-7-two']], [OLD], null);
  assert.deepEqual(listed(unknown), []);
  assert.match(reads(unknown), /1 chat that may have a newer assignment was left out of the closes and archives: the attention cache does not say which chats are at work \(an older Toolkit wrote it, or it was never read here\)\. Run node/);
  // The live re-check before a stop leaves it out as well.
  const fx = fixture(t).controller().launch(1).writeTranscript().desktop();
  fx.lanes = lanesWith({ 1: 7 });
  fx.net([OLD, { id: 'aaaaaaaaaaaa', code: 'TASK_IDLE', state: 'new', changed_at: iso(NOW - 5 * HOUR) }])
    .parent([{ code: 'CLOSE_DUE', kind: 'g1-7-one', changed_at: OLD.changed_at }, { code: 'TASK_IDLE', changed_at: iso(NOW - 5 * HOUR) }]);
  fx.record(1, 'g1-7-one', { issue: 7 }).record(1, 'g1-7-two', { issue: 7 });
  const stop = fx.run();
  assert.equal(stop.outcome, 'BLOCK', JSON.stringify(stop));
  assert.deepEqual(listed(stop), []);
});

test('1727: a side session whose pull requests all landed is not asked to be archived while it works on under a newer assignment', t => {
  const listed = (records, working = {}) => {
    const fx = fixture(t).controller().launch(100).writeTranscript().desktop({}, [finished()]);
    if (working) fx.lanes = lanesWith(working);
    fx.net([]);
    for (const [assignment, options] of records) fx.record(100, assignment, { issue: 7, ...options });
    return /Finished side sessions, not archived \(1\)/.test(fx.run().output?.reason || '');
  };
  assert.equal(listed([['g1-7-one', { closed: true }], ['g1-7-two']], { 100: 7 }), false, 'its old assignment closed, the newer one live');
  assert.equal(listed([['g1-7-one'], ['g1-7-two']], { 100: 7 }), false, 'both still open, the newer one live');
  assert.equal(listed([['g1-7-one'], ['g1-7-two']]), true, 'red-first (M1): both still open on record and no live work');
  assert.equal(listed([['g1-7-one'], ['g1-7-two']], null), false, 'which chats work is not known');
  assert.equal(listed([['g1-7-one']]), true, 'one assignment, its pull requests landed');
  assert.equal(listed([['g1-7-one', { closed: true }], ['g1-7-two', { closed: true }]]), true, 'both closed');
  assert.equal(listed([['g1-7-one', { closed: true }], ['g1-7-two']]), true, 'the newer one is finished too');
});

// gh's own transport over a run of its process that ends as given: a real one stopped at its time limit, or one
// that printed GitHub's answer.
const overGh = (run, timeoutMs = 8000) => new state.GitHubTransport({ ghPath: 'gh', timeoutMs, run });
const slowGh = () => overGh((command, args, options) => childProcess.spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { ...options, timeout: 50 }));
const answering = (status, { message = 'x', headers = '' } = {}) => overGh(() => ({ status: 1, stdout: `HTTP/2.0 ${status} X\r\ncontent-type: application/json\r\n${headers}\r\n${JSON.stringify({ message })}`, stderr: '' }));

test('O-38 live reads that run out of time are one step for the controller, at most every 4 hours, rest for 15 minutes, and never reach the owner', t => {
  const fx = fixture(t).controller().writeTranscript().desktop().net([]);
  let calls = 0;
  const slow = slowGh();
  fx.deps.landingTransport = { request: (...args) => { calls += 1; return slow.request(...args); } };
  const turn = (minutes, input) => { fx.deps.nowMs = NOW + minutes * 60000; fx.net([], [], { asOf: fx.deps.nowMs }); return fx.run(input); };
  const first = turn(0);
  assert.equal(first.output.systemMessage, undefined, 'nothing to the owner');
  const what = /^Reads that did not finish \(1\):\n- Not checked live: the open pull requests \(ready ones left waiting, moved heads, findings with no row, free build slots\)\. This computer ran out of time \(timed out: its gh calls share 8 seconds\); that is not a GitHub fault\. The list here uses the last good answer, [^.]+ old\. Check by hand: `gh pr list`, then node "[^"]+programme\.cjs" attention\n/;
  assert.match(reads(first), what);
  const spent = calls;
  assert.ok(spent > 0);
  // It rests: no live read for 15 minutes, and the same key stays quiet for 4 hours.
  assert.deepEqual(turn(14), { outcome: 'SHOWN', output: null });
  assert.equal(calls, spent, 'no read started while it rests');
  assert.deepEqual(turn(16), { outcome: 'SHOWN', output: null }, 'tried again, failed again: no news');
  assert.ok(calls > spent, 'the rest is over');
  // A stop for another reason names it all the same, and starts the 4 hours again.
  const format = turn(120, { last_assistant_message: 'Merged.\n\n.' });
  assert.match(format.output.reason, /Reads that did not finish:\n- Not checked live: the open pull requests/);
  assert.equal(turn(4 * 60 + 30).outcome, 'SHOWN', '4 hours from the last stop that named it, not from the first');
  assert.equal(turn(6 * 60 + 1).outcome, 'BLOCK');
  // With the cache's landing finding kept, and another entry owed, the turn is still stopped.
  const busy = fixture(t).controller().writeTranscript().desktop().net([{ id: 'aaaaaaaaaaaa', code: 'LAND_DUE', issue: 2, state: 'new', changed_at: iso(NOW - HOUR) }]);
  busy.deps.landingTransport = slow;
  const stop = busy.run();
  assert.match(stop.output.reason, /Findings due \(1\):\n- LAND_DUE on PR #2 \(aaaaaaaaaaaa\), new for 1 h/);
  assert.match(reads(stop), /\(1\):\n- Not checked live: the open pull requests/);
  // An unreadable programme file governs nothing.
  const bad = fixture(t).controller().writeTranscript().desktop().net([]);
  fs.writeFileSync(path.join(bad.work, '.github', 'toolkit-programme.json'), '{ not json');
  ready(bad, 2, 'a'.repeat(40));
  assert.equal(bad.run().outcome, 'NOT_GOVERNED', 'an unreadable programme file is no governed repository');
});

test('1726: a failed live read names its cause: the HTTP status, gh not signed in, or no answer from gh', t => {
  const why = transport => {
    const fx = fixture(t).controller().writeTranscript().desktop().net([]);
    fx.deps.landingTransport = transport;
    const line = reads(fx.run());
    assert.doesNotMatch(line, /ran out of time/);
    return /- Not checked live: the open pull requests \([^)]+\) \((.+?)\)\. The list/.exec(line)?.[1];
  };
  assert.equal(why(answering(502)), 'GitHub answered HTTP 502');
  assert.equal(why(answering(401)), 'GitHub answered HTTP 401');
  const signedOut = fixture(t).controller().writeTranscript().desktop().net([]);
  signedOut.deps.landingTransport = answering(401);
  assert.match(reads(signedOut.run()), /Run `gh auth status` and try another saved login \(`toolkit env status` names them\); only when none works is signing in the owner's step, for the Needs you list\n/);
  assert.equal(why(overGh(() => ({ status: 4, stdout: '', stderr: '' }))), 'gh is not signed in');
  assert.equal(why(overGh(() => ({ status: 1, stdout: '', stderr: 'error connecting to api.github.com' }))), 'gh gave no answer');
  // A new cause is said at once, inside the 4 hours the one before it stays quiet.
  const changing = fixture(t).controller().writeTranscript().desktop().net([]);
  const turn = (minutes, transport) => { changing.deps.nowMs = NOW + minutes * 60000; changing.deps.landingTransport = transport; return changing.run(); };
  assert.match(reads(turn(0, answering(502))), /GitHub answered HTTP 502/);
  assert.equal(turn(5, answering(503)).output, null, 'the same cause again');
  assert.match(reads(turn(10, answering(401))), /GitHub answered HTTP 401/);
  // A read GitHub answered with 200 and refused in its body.
  assert.equal(why(overGh(() => ({ status: 0, stdout: 'HTTP/2.0 200 OK\r\n\r\n{"data":null,"errors":[{"type":"FORBIDDEN"}]}', stderr: '' }))), 'GitHub answered without what was asked');
});

test('red-first: a used-up GitHub request limit is told as one, never as a sign-in problem, and names no owner step', t => {
  const told = transport => {
    const fx = fixture(t).controller().writeTranscript().desktop().net([]);
    fx.deps.landingTransport = transport;
    return reads(fx.run());
  };
  for (const [why, transport] of [
    ['403, by its message', answering(403, { message: 'API rate limit exceeded for user ID 1.' })],
    ['403, the second limit', answering(403, { message: 'You have exceeded a secondary rate limit.' })],
    ['403, by its header', answering(403, { message: 'Forbidden', headers: 'x-ratelimit-remaining: 0\r\n' })],
    ['429', answering(429)],
    ['200 with the limit in its body', overGh(() => ({ status: 0, stdout: 'HTTP/2.0 200 OK\r\n\r\n{"data":null,"errors":[{"type":"RATE_LIMITED","message":"API rate limit already exceeded"}]}', stderr: '' }))],
  ]) {
    const line = told(transport);
    assert.match(line, /- Not checked live: the open pull requests \([^)]+\) \(GitHub's limit on requests from this login is reached(?:, HTTP \d+)?\)\. The list here uses/, why);
    assert.match(line, /It clears by itself, as a rule within the hour \(`gh api rate_limit` shows when\); signing in again does not help\n/, why);
    assert.doesNotMatch(line, /gh auth status|owner's step/, why);
  }
  // Any other 403 is still the login's.
  assert.match(told(answering(403, { message: 'Resource not accessible by personal access token' })), /\(GitHub answered HTTP 403\).*Run `gh auth status`/);
});

test('red-first: no cause of an unfinished read reaches the controller as a code', t => {
  const CODE = /\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/;
  const busy = () => {
    const fx = fixture(t).controller().writeTranscript().desktop();
    fx.waits = [{ issue: 12, on: [{ kind: 'task', number: 30 }] }];
    return fx.net([]);
  };
  const body = json => overGh(() => ({ status: 0, stdout: `HTTP/2.0 200 OK\r\n\r\n${JSON.stringify(json)}`, stderr: '' }));
  for (const [why, transport] of [
    ['no answer', overGh(() => ({ status: 1, stdout: '', stderr: 'error connecting' }))],
    ['an empty answer', body(null)],
    ['an answer with no data', body({ data: { repository: null } })],
    ['refused in its body', body({ errors: [{ type: 'FORBIDDEN' }] })],
    ['gh not found', { request() { throw Object.assign(new Error('x'), { code: 'EXECUTABLE_NOT_FOUND' }); } }],
  ]) {
    const fx = busy();
    fx.deps.landingTransport = transport;
    const line = reads(fx.run());
    assert.match(line, /Not checked live: /, why);
    assert.doesNotMatch(line, CODE, why);
    assert.doesNotMatch(line, /\((?:refused|unreadable)\)/, why);
  }
  // What the cache's own writer could not read, part by part.
  const fx = fixture(t).controller().writeTranscript().desktop();
  cache.writeCache(fx.repository, { complete: true, net: [], ownerSteps: null, ownerStepsUnknown: 'CHILDREN_UNREADABLE', agentUats: null, agentUatsUnknown: 'GH_FAILED', waits: null, waitsUnknown: 'CHILDREN_UNREADABLE',
    lanes: null, lanesUnknown: 'LANES_UNREAD', builders: null, buildersUnknown: 'PR_DISCOVERY_INCOMPLETE' }, { home: fx.home, now: () => iso(NOW) });
  const parts = reads(fx.run());
  assert.match(parts, /the attention cache does not hold them \(the last pass could not read it\)/);
  assert.doesNotMatch(parts, CODE);
});

test('red-first: right after an update, the cache an older Toolkit wrote is called older, never damaged', t => {
  const owing = builders => {
    const fx = fixture(t).controller().writeTranscript().desktop();
    fx.github.mainContexts = GREEN_RUN;
    fx.github.addPr(2, { head: 'a'.repeat(40), contexts: GREEN_RUN, createdAt: iso(NOW - 2 * HOUR) });
    fx.github.addComment(2, { body: `Toolkit-G2: FAIL ${'a'.repeat(40)} tier=NORMAL\nRoute: host-verified ${profiles['owner-claude'].routes.BUILDER.model}/xhigh pin=owner-claude/opus\nLows: 0\nMediums: 1`, association: 'OWNER' });
    fx.net([]);
    const file = cache.cacheFile(fx.repository, fx.deps);
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), builders }));
    return reads(fx.run());
  };
  const entry = { issue: 7, pr: 3, builder: 'a'.repeat(32) };
  assert.match(owing([entry]), /builders \(an older Toolkit wrote it, or it was never read here\)/);
  assert.match(owing([{ ...entry, at: 'soon' }]), /builders \(the list on this computer is damaged\)/);
});

test('1726: with no memory file and no turn opening known, a failed live read stops nothing and tells the owner nothing', t => {
  const fx = fixture(t).controller().writeTranscript().desktop().net([]);
  fx.deps.landingTransport = answering(503);
  noMemory(fx);
  for (const turn of [1, 2]) assert.deepEqual(fx.run(), { outcome: 'SHOWN', output: null }, `turn ${turn}`);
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
  assert.match(reads(stop), /Not checked live: the open pull requests/);
});

test('red-first (#1808 L1): a stop for the reply format alone names the failed read, at every such stop', t => {
  const fx = fixture(t).controller().writeTranscript().desktop().net([]);
  fx.deps.landingTransport = answering(502);
  for (let turn = 1; turn <= 4; turn += 1) {
    const stop = fx.run({ last_assistant_message: 'Merged.\n\n.' });
    assert.equal(stop.output?.decision, 'block', JSON.stringify(stop));
    assert.match(stop.output.reason, /Reads that did not finish(?: \(1\))?:\n- Not checked live: the open pull requests .*\(GitHub answered HTTP 502\)/, `stop ${turn}`);
  }
  // The owner hears nothing of it at the next turn end either.
  assert.deepEqual(fx.run(), { outcome: 'SHOWN', output: null });
  // Reads that work leave the stop as it was.
  const fine = fixture(t).controller().writeTranscript().desktop().net([]).run({ last_assistant_message: 'Merged.\n\n.' });
  assert.equal(fine.output?.decision, 'block');
  assert.doesNotMatch(fine.output.reason, /did not finish/);
});

test('red-first (#1808 L3): with this computer\'s gate records unreadable, a side session at work is still not asked to be archived', t => {
  const run = working => {
    const fx = fixture(t).controller().launch(100).writeTranscript().desktop({}, [finished()]);
    if (working) fx.lanes = lanesWith(working);
    fx.net([]);
    fs.writeFileSync(cache.cacheFile(fx.repository, fx.deps).replace(/\.json$/, '.gates'), 'not a folder');
    const text = JSON.stringify(fx.run().output);
    assert.match(text, /the gate sessions recorded on this computer could not be read/);
    return [/Finished side sessions, not archived \(1\)/.test(text), /does not say which chats are at work/.test(text)];
  };
  assert.deepEqual(run({ 100: 7 }), [false, false], 'the cache names it at work');
  assert.deepEqual(run({}), [true, false], 'the cache names none at work');
  assert.deepEqual(run(null), [false, true], 'nothing says whether it works');
});
