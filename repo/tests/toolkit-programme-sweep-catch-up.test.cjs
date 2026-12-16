'use strict';

// The sweep gate's catch-up start: a change the hour's wait put off gets one start of its own when the
// hour is up, since GitHub runs an hourly schedule many hours late.
const assert = require('node:assert/strict');
const test = require('node:test');
const { HOUR, MIN, T, iso, done, PAUSED, fakeGitHub, gateEnv, gateScript, note, streakGitHub, CATCH_UP_DISPATCH, SWEEP_DISPATCH } = require('./toolkit-programme-sweep-gate-support.cjs');

const catchUpRun = (status, at) => ({ id: 9, status, event: 'workflow_dispatch', display_title: `Programme Sweep catch-up at ${iso(at)}` });

test('catch-up: what each event does in each state of the sweep', async () => {
  const { gate, catchUp } = gateScript();
  const changed = [{ updated_at: iso(T - MIN) }];
  const states = {
    'sweep queued': { runs: [{ id: 5, status: 'queued' }, done(20 * MIN)], changed },
    'sweep running': { runs: [{ id: 5, status: 'in_progress' }, done(20 * MIN)], changed },
    'last sweep under an hour ago': { runs: [done(20 * MIN)], changed },
    'no sweep for an hour': { runs: [done(2 * HOUR)], changed },
    'App limit not reset': { runs: [done(20 * MIN, 30 * MIN)], changed, body: PAUSED },
  };
  const table = {
    //                    queued   running  under 1 h          none for 1 h  App limit
    issue_comment:       ['none', 'sweep', iso(T + 41 * MIN), 'sweep',      iso(T + 41 * MIN)],
    pull_request:        ['none', 'sweep', iso(T + 41 * MIN), 'sweep',      iso(T + 41 * MIN)],
    workflow_run:        ['none', 'sweep', iso(T + 41 * MIN), 'sweep',      iso(T + 41 * MIN)],
    'issues closed':     ['none', 'sweep', 'sweep',           'sweep',      'none'],
    schedule:            ['none', 'none',  'sweep',           'sweep',      'none'],
    workflow_dispatch:   ['none', 'none',  'sweep',           'sweep',      'none'],
    'catch-up':          ['none', 'none',  'sweep',           'sweep',      'none'],
  };
  for (const [event, row] of Object.entries(table)) {
    for (const [index, [state, facts]] of Object.entries(states).entries()) {
      const github = fakeGitHub(facts);
      const [name, action] = event.split(' ');
      if (event === 'catch-up') await catchUp({ env: { ...gateEnv, EVENT_NAME: 'workflow_dispatch', CATCH_UP_AT: iso(T) }, fetchImpl: github.fetchImpl, now: () => T, sleep: async () => {}, log: () => {} });
      else await gate({ env: { ...gateEnv, EVENT_NAME: name, EVENT_ACTION: action || '' }, fetchImpl: github.fetchImpl, now: T, log: () => {} });
      const posts = github.calls.filter(call => call.startsWith('POST'));
      const expected = row[index] === 'none' ? [[], []] : row[index] === 'sweep' ? [[SWEEP_DISPATCH], [{ ref: 'main' }]]
        : [[CATCH_UP_DISPATCH], [{ ref: 'main', inputs: { catch_up_at: row[index] } }]];
      assert.deepEqual([posts, github.sent], expected, `${event}, ${state}`);
    }
  }
});

test('catch-up: the time it is asked for is never under the App limit, however short the pass that met it', async () => {
  const { gate, catchUp } = gateScript();
  const short = { runs: [done(20 * MIN, 20 * MIN + 1000)], changed: [{ updated_at: iso(T - MIN) }], body: PAUSED };
  const deferred = fakeGitHub(short);
  await gate({ env: { ...gateEnv, EVENT_NAME: 'issue_comment' }, fetchImpl: deferred.fetchImpl, now: T, log: () => {} });
  const at = deferred.sent[0].inputs.catch_up_at;
  const woke = fakeGitHub(short);
  const verdict = await catchUp({ env: { ...gateEnv, CATCH_UP_AT: at }, fetchImpl: woke.fetchImpl, now: () => Date.parse(at), sleep: async () => {}, log: () => {} });
  assert.deepEqual([verdict.start, woke.calls.at(-1)], [true, SWEEP_DISPATCH]);
});

test('catch-up: one that will still read the change is enough; one that has woken is not', async () => {
  const { gate } = gateScript();
  const asks = async gateRuns => {
    const github = fakeGitHub({ runs: [done(20 * MIN)], changed: [{ updated_at: iso(T - MIN) }], gateRuns });
    const lines = [];
    await gate({ env: { ...gateEnv, EVENT_NAME: 'issue_comment' }, fetchImpl: github.fetchImpl, now: T, log: line => lines.push(line) });
    assert.ok(github.calls.includes('GET actions/workflows/toolkit-programme-sweep-gate.yml/runs?event=workflow_dispatch&per_page=20'));
    return [github.calls.includes(CATCH_UP_DISPATCH), lines.join('\n')];
  };
  for (const status of ['queued', 'pending', 'waiting', 'requested']) assert.deepEqual((await asks([catchUpRun(status, T - MIN)]))[0], false, `${status}: it has read nothing yet`);
  const [asked, said] = await asks([catchUpRun('in_progress', T + MIN)]);
  assert.equal(asked, false, 'still waiting for its time');
  assert.match(said, /a catch-up start is already waiting/);
  assert.equal((await asks([catchUpRun('in_progress', T)]))[0], true, 'its time has come, so it may have read past this change');
  assert.equal((await asks([catchUpRun('completed', T + MIN)]))[0], true, 'ended or cancelled');
  assert.equal((await asks([{ ...catchUpRun('in_progress', T), display_title: 'Toolkit Programme Sweep Gate' }]))[0], true, 'a start by hand is not a catch-up');
  assert.equal((await asks([{ ...catchUpRun('in_progress', T), display_title: 'Programme Sweep catch-up at soon' }]))[0], true, 'an unreadable time covers nothing');
});

test('catch-up: an older copy on main that takes no catch-up start is a notice, any other refusal stays red', async () => {
  const { gate } = gateScript();
  const route = 'actions/workflows/toolkit-programme-sweep-gate.yml/dispatches';
  const facts = { runs: [done(20 * MIN)], changed: [{ updated_at: iso(T - MIN) }] };
  const lines = [];
  const env = { ...gateEnv, EVENT_NAME: 'pull_request' };
  const verdict = await gate({ env, fetchImpl: fakeGitHub({ ...facts, answers: { [route]: 422 } }).fetchImpl, now: T, log: line => lines.push(line) });
  assert.equal(verdict.start, false);
  assert.match(lines.join('\n'), /^::notice::Programme Sweep gate: .*takes no catch-up start.*refresh the repository's Toolkit files/m);
  await assert.rejects(gate({ env, fetchImpl: fakeGitHub({ ...facts, answers: { [route]: 403 } }).fetchImpl, now: T, log: () => {} }), /GitHub answered 403/);
});

test('catch-up: it waits for its time, then decides on what it reads after the wait, and asks for no other', async () => {
  const { catchUp, RESET_WAIT_MS } = gateScript();
  const run = async (at, facts) => {
    const github = fakeGitHub(facts);
    const waits = [];
    let clock = T;
    const verdict = await catchUp({ env: { ...gateEnv, EVENT_NAME: 'workflow_dispatch', CATCH_UP_AT: at }, fetchImpl: github.fetchImpl, now: () => clock,
      sleep: async ms => { assert.deepEqual(github.calls, [], 'nothing is read before the wait'); waits.push(ms); clock += ms; }, log: () => {} });
    return { verdict, waits, calls: github.calls };
  };
  const changed = [{ updated_at: iso(T - MIN) }];
  const woke = await run(iso(T + 40 * MIN), { runs: [done(20 * MIN)], changed });
  assert.deepEqual([woke.waits, woke.verdict.start, woke.calls.at(-1)], [[40 * MIN], true, SWEEP_DISPATCH]);
  assert.deepEqual((await run(iso(T - MIN), { runs: [done(20 * MIN)], changed })).waits, [], 'a time already past starts at once');
  assert.deepEqual((await run('2027-11-13T03:00:00.000Z', { runs: [done(20 * MIN)], changed })).waits, [RESET_WAIT_MS], 'never longer than the longest wait the gate asks for');
  const covered = await run(iso(T + 40 * MIN), { runs: [done(5 * MIN)], changed: [] });
  assert.deepEqual([covered.verdict, covered.calls.filter(call => call.startsWith('POST'))], [{ start: false, reason: 'nothing changed since the last sweep' }, []], 'a sweep during the wait already read the change');
  for (const bad of ['soon', '1', '2026-11-13', '2026-13-45T99:00:00.000Z', iso(T) + ' x']) await assert.rejects(run(bad, {}), /needs its time/, bad);
});

test('catch-up: its run never turns red for a held streak, which the hourly start and a start by hand report', async () => {
  const { gate, catchUp } = gateScript();
  const held = note('Programme Sweep held', '(PASS_STOPPED) Programme Sweep held: this pass held and the next run retries.');
  const env = { ...gateEnv, EVENT_NAME: 'workflow_dispatch' };
  assert.match((await gate({ env, fetchImpl: streakGitHub([held, held, held]).fetchImpl, now: T, log: () => {} })).alert, /held 3 runs in a row/);
  const woke = await catchUp({ env: { ...env, CATCH_UP_AT: iso(T) }, fetchImpl: streakGitHub([held, held, held]).fetchImpl, now: () => T, sleep: async () => {}, log: () => {} });
  assert.equal(woke.alert, undefined);
});
