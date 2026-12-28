'use strict';

// A programme save's GitHub calls (programme-side-calls.cjs, programme-save-tail.cjs): a command starts no program per
// call, and calls that do not wait for each other share a wait. Time is counted in waits on a clock of the test's own,
// where every call takes one unit, so a full computer changes nothing here. On the code before this, `update` waited 20
// times in a row, `assign` 33, and each wait was one start of `gh`.

const test = require('node:test');
const assert = require('node:assert/strict');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { sideCalls, GitHubThread } = require('../../skills/github-program-reconciler/scripts/programme-side-calls.cjs');
const { fixture, tmp, removeTemps, PARENT, LIVE, TASK, controller } = require('./support/programme-paint-board.cjs');
const { laneSettingsHome } = require('./support/lane-settings.cjs');
const { githubApi, GH } = require('./support/github-api-standin.cjs');

test.after(removeTemps);

const DOC = `state/acme/app/issue-${TASK}.json`;
const FILE = `handover/issue-${TASK}.md`;
const nameOf = (method, endpoint, body) => `${method} ${endpoint}${endpoint === 'graphql' ? ` ${/(?:query|mutation)\s*(\w+)/.exec(body?.query || '')?.[1]}` : ''}`;
const lost = () => new state.ProgrammeError('GH_FAILED', 'GitHub gave no answer: read ECONNRESET', { timed_out: false });
const late = () => new state.ProgrammeError('GH_FAILED', 'GitHub gave no answer: none came in time', { timed_out: true });
const unstarted = () => Object.assign(new Error('the call was not started'), { code: 'NOT_STARTED', notStarted: true });

// Puts a runner on the board whose calls GitHub's stand-in answers when they start, each one unit of time long.
// `fault(name, at)` may return an error for the call numbered `at`: `before` it reaches GitHub, or after. Gives
// { waits, calls, gh }: the units one command took, its calls by name, and those that went through `gh`. With `inTurn`
// there is no runner, as in the cloud sweep.
function timed(fx, fault = () => null, { inTurn = false } = {}) {
  const seen = { waits: 0, calls: [], gh: [] };
  const send = (method, endpoint, body) => {
    const name = nameOf(method, endpoint, body);
    seen.calls.push(name);
    const error = fault(name, seen.calls.length);
    if (error?.before) throw error;
    const response = fx.github.request(method, endpoint, body);
    if (error) throw error;
    return response;
  };
  fx.more = {
    transport: Object.assign(Object.create(fx.github), { request: (...call) => { seen.waits += 1; seen.gh.push(nameOf(...call)); return send(...call); } }),
    ...(inTurn ? {} : { sideRunner: { start(...call) {
      const end = seen.waits + 1;
      let response; let failed = null;
      try { response = send(...call); } catch (error) { failed = error; }
      return () => { seen.waits = Math.max(seen.waits, end); if (failed) throw failed; return response; };
    } } }),
  };
  return seen;
}
const before = error => Object.assign(error, { before: true });
const PATCH = { lifecycle: 'ACTIVE', next_action: 'Controller: assign G0' };
const update = fx => fx.run(['update', '--issue', String(TASK), '--patch', fx.patch(PATCH)]);
const count = (calls, words) => calls.filter(name => name.includes(words)).length;
const edited = calls => count(calls, 'PATCH ');

test('red-first: a save waits for GitHub a few times, not once per call, and starts no gh', () => {
  const fx = fixture({ quiet: 3 });
  const took = argv => { const seen = timed(fx); fx.run(argv); return [seen.waits, seen.gh.length]; };
  const most = {
    update: [6, ['update', '--issue', String(TASK), '--patch', fx.patch(PATCH)]],
    'a new build': [9, ['assign', '--issue', String(TASK), '--assignment', 'g1-424-a', '--role', 'G1']],
    'a recorded return': [6, ['return', '--issue', String(TASK), '--record', 'r1', '--assignment', 'g1-424-a', '--at-head', 'a'.repeat(40)]],
    'an answered return': [7, ['return', '--issue', String(TASK), '--consume', 'r1', '--verdict', 'REOPEN', '--reason', 'fix it']],
  };
  for (const [name, [waits, argv]] of Object.entries(most)) {
    const [took_, gh] = took(argv);
    assert.ok(took_ <= waits, `${name}: ${took_} waits in a row, ${waits} at most`);
    assert.equal(gh, 0, `${name}: no call through gh`);
  }
});

test('red-first: a start reads the whole board once, for the lane cap, the queue and the open pull request cap', () => {
  const fx = fixture({ quiet: 3 });
  const seen = timed(fx);
  fx.run(['assign', '--issue', String(TASK), '--assignment', 'g1-424-a', '--role', 'G1']);
  assert.equal(count(seen.calls, 'stateSnapshot'), 1, seen.calls.join('\n'));
});

test('a save, its pages and its handover file through the real thread: right in GitHub, and gh never starts', async t => {
  const github = githubApi(t, { board: {} });
  const fx = fixture();
  const transport = new state.GitHubTransport({ ghPath: GH, run: () => { throw new Error('gh was started'); } });
  fx.more = { transport, sideRunner: new GitHubThread({ transport, api: github.api }) };
  const result = update(fx);
  assert.deepEqual([result.outcome, result.paint.task.outcome, result.paint.parent.outcome, result.handover.outcome], ['WRITTEN', 'DONE', 'DONE', 'WRITTEN'], JSON.stringify(result));
  const calls = await github.log();
  assert.equal(count(calls, `PUT /repos/acme/state-store/contents/${DOC}`), 1);
  assert.equal(edited(calls), 2);
});

// The save is right whatever stops it: the document, both pages and the handover file, after the same command ran again.
function settled(fx, why) {
  fx.more = {};
  const again = update(fx);
  assert.ok(['WRITTEN', 'NOOP'].includes(again.outcome), `${why}: ${again.outcome}`);
  assert.ok(['DONE', 'UNCHANGED'].includes(again.paint.task.outcome) && ['DONE', 'UNCHANGED'].includes(again.paint.parent.outcome), `${why}: ${JSON.stringify(again.paint)}`);
  assert.ok(['WRITTEN', 'NOOP'].includes(again.handover.outcome), `${why}: ${JSON.stringify(again.handover)}`);
  const doc = fx.child(TASK);
  assert.deepEqual([doc.lifecycle, doc.next_action], [PATCH.lifecycle, PATCH.next_action], why);
  assert.match(fx.page(TASK), new RegExp(`programme-state child=\\d+@${doc.revision} `), why);
  assert.match(fx.github.files.get(`state/acme/app/${FILE}`)?.text ?? String(fx.github.files.get(`state/acme/app/${FILE}`)), /Next action: Controller: assign G0/, why);
}
const claimsDone = result => result.outcome === 'WRITTEN' && result.paint?.task?.outcome === 'DONE' && result.paint?.parent?.outcome === 'DONE' && result.handover?.outcome === 'WRITTEN';
const calls = (() => { const fx = fixture(); const seen = timed(fx); update(fx); return seen.calls; })();

for (const [name, error] of [
  ['stopped before', () => before(new Error('the computer stopped'))],
  ['stopped right after', () => new Error('the computer stopped')],
]) test(`a save ${name} any one of its calls says nothing is done, and the same command again finishes it`, () => {
  for (let at = 1; at <= calls.length; at += 1) {
    const fx = fixture();
    const stop = error();
    const seen = timed(fx, (_, n) => (n >= at ? (n === at ? stop : before(new Error('the computer stopped'))) : null));
    let result = null;
    // The painter answers for what stops it, so a stop at the last read-back is a result that says the pages failed.
    try { result = update(fx); } catch (thrown) { assert.equal(thrown.message, 'the computer stopped', `call ${at}: ${thrown.stack}`); }
    assert.ok(!result || !claimsDone(result), `call ${at} (${calls[at - 1]}): ${JSON.stringify(result)}`);
    assert.ok(count(seen.calls, `PUT repos/acme/state-store/contents/${DOC}`) <= 1);
    settled(fx, `${name} call ${at} (${calls[at - 1]})`);
  }
});

for (const [name, error] of [['never answered in time', late], ['lost its connection', lost]]) {
  test(`a save where any one call ${name}: no write goes out twice, and nothing unread is said done`, () => {
    for (let at = 1; at <= calls.length; at += 1) {
      const fx = fixture();
      const why = `${name}: call ${at} (${calls[at - 1]})`;
      const writes = /^(?:PUT|PATCH) /.test(calls[at - 1]);
      const seen = timed(fx, (_, n) => (n === at ? error() : null));
      let result = null;
      try { result = update(fx); } catch (thrown) { assert.equal(thrown.code, 'GH_FAILED', `${why}: ${thrown.stack}`); }
      const sent = seen.calls.filter(call => /^(?:PUT|PATCH) /.test(call));
      assert.equal(new Set(sent).size, sent.length, `${why}: ${sent.join(', ')}`);
      if (writes) assert.ok(!result || !claimsDone(result), `${why}: ${JSON.stringify(result)}`);
      settled(fx, why);
    }
  });
}

// One answer in a row of its own: what a caller gets, and what went where. `answers` holds, by `<who> <path>`, the
// error or status that `run` (the runner) or `gh` (the transport) meets there.
const SAYS = { lost, late, unstarted };
function side(answers = {}) {
  const log = [];
  const said = (who, method, endpoint) => {
    log.push(`${who} ${method} ${endpoint}`);
    const at = log.length;
    const list = answers[`${who} ${endpoint}`];
    const answer = Array.isArray(list) ? list.shift() : list;
    return () => { if (SAYS[answer]) throw SAYS[answer](); return { status: answer || 200, json: { at } }; };
  };
  const api = sideCalls({ request: (method, endpoint) => said('gh', method, endpoint)() }, { start: (method, endpoint) => said('run', method, endpoint) });
  return { api, log };
}
const tells = run => { try { const response = run(); return `${response.status} from call ${response.json.at}`; } catch (error) { return error.details?.timed_out ? 'late' : error.code || error.message; } };
// The answer of the last step, then every call that went out.
const steps = (answers, ...todo) => () => { const { api, log } = side(answers); const last = todo.map(step => tells(() => step(api) || { status: 0, json: { at: 0 } })).at(-1); return `${last}: ${log.join(', ')}`; };
const ahead = (...paths) => api => api.ahead(paths.map(path => (Array.isArray(path) ? path : ['GET', path])));
const get = path => api => api.request('GET', path);
const put = path => api => api.request('PUT', path, {});
const begin = path => api => api.begin('PUT', path, {})();
const query = (text, variables) => ['POST', 'graphql', { query: text, variables }];

// The break list: each place that takes two things as the same, drops, skips or says done. [place, input, run, answer].
const CALL_ROWS = [
  ['the same read', 'at a commit, after one at the branch', steps({}, ahead('a?ref=main'), get('a?ref=c1')), '200 from call 2: run GET a?ref=main, run GET a?ref=c1'],
  ['the same read', 'asked twice, started once', steps({}, ahead('a'), get('a'), get('a')), '200 from call 2: run GET a, run GET a'],
  ['the same read', 'started twice, asked three times', steps({}, ahead('a', 'a'), get('a'), get('a'), get('a')), '200 from call 3: run GET a, run GET a, run GET a'],
  ['the same read', 'one query with other variables', steps({}, ahead(query('query q', { n: 1 })), api => api.request(...query('query q', { n: 2 }))), '200 from call 2: run POST graphql, run POST graphql'],
  ['the same read', 'its read failed at GitHub', steps({ 'run a': [502, 200] }, ahead('a'), get('a')), '200 from call 2: run GET a, run GET a'],
  ['the same read', 'its read failed twice at GitHub', steps({ 'run a': 502 }, ahead('a'), get('a')), '502 from call 2: run GET a, run GET a'],

  ['a write drops what was started', 'a write between', steps({}, ahead('a'), put('b'), get('a')), '200 from call 3: run GET a, run PUT b, run GET a'],
  ['a write drops what was started', 'two started, one taken before the write', steps({}, ahead('a', 'c'), get('a'), put('b'), get('c')), '200 from call 4: run GET a, run GET c, run PUT b, run GET c'],
  ['a write drops what was started', 'a write that runs beside', steps({}, ahead('a'), begin('b'), get('a')), '200 from call 3: run GET a, run PUT b, run GET a'],
  ['a write drops what was started', 'a mutation', steps({}, ahead('a'), api => api.request(...query('mutation m')), get('a')), '200 from call 3: run GET a, run POST graphql, run GET a'],
  ['a write drops what was started', 'a write that failed', steps({ 'run b': 'lost' }, ahead('a'), put('b'), get('a')), '200 from call 3: run GET a, run PUT b, run GET a'],

  ['through gh instead', 'a read that lost its connection', steps({ 'run a': 'lost' }, get('a')), '200 from call 2: run GET a, gh GET a'],
  ['through gh instead', 'a write that lost its connection', steps({ 'run b': 'lost' }, put('b')), 'GH_FAILED: run PUT b'],
  ['through gh instead', 'a write beside that lost its connection', steps({ 'run b': 'lost' }, begin('b')), 'GH_FAILED: run PUT b'],
  ['through gh instead', 'a write GitHub answered late', steps({ 'run b': 'late' }, put('b')), 'late: run PUT b'],
  ['through gh instead', 'a read GitHub answered late waits no second time', steps({ 'run a': 'late' }, ahead('a'), get('a')), 'late: run GET a'],
  ['through gh instead', 'a write that never started', steps({ 'run b': 'unstarted' }, put('b')), '200 from call 2: run PUT b, gh PUT b'],
  ['through gh instead', 'a write that never started, and gh loses it', steps({ 'run b': 'unstarted', 'gh b': 'lost' }, put('b')), 'GH_FAILED: run PUT b, gh PUT b'],
  ['through gh instead', 'a write beside that never started', steps({ 'run b': 'unstarted' }, begin('b')), '200 from call 2: run PUT b, gh PUT b'],
  ['through gh instead', 'a write GitHub refused', steps({ 'run b': 409 }, put('b')), '409 from call 1: run PUT b'],
  ['through gh instead', 'a write GitHub failed on', steps({ 'run b': 502 }, put('b')), '502 from call 1: run PUT b'],
  ['through gh instead', 'a deletion that lost its connection', steps({ 'run b': 'lost' }, api => api.request('DELETE', 'b')), 'GH_FAILED: run DELETE b'],

  ['no more than so many ahead', 'the thirteenth', () => { const { api, log } = side(); api.ahead(Array.from({ length: 13 }, (_, at) => ['GET', `r${at}`])); const started = log.length; api.request('GET', 'r12'); return `${started}, then ${log.at(-1)}`; }, '12, then run GET r12'],
  ['no more than so many ahead', 'a second dozen while the first waits', () => { const { api, log } = side(); const list = Array.from({ length: 12 }, (_, at) => ['GET', `r${at}`]); api.ahead(list); api.ahead(list); return String(log.length); }, '12'],
  ['no more than so many ahead', 'room again after a write', () => { const { api, log } = side(); const list = Array.from({ length: 12 }, (_, at) => ['GET', `r${at}`]); api.ahead(list); api.request('PUT', 'b', {}); api.ahead(list); return String(log.length); }, '25'],
  ['no more than so many ahead', 'a write among the reads', () => { const { api, log } = side(); assert.throws(() => api.ahead([['PUT', 'b', {}]]), TypeError); return String(log.length); }, '0'],
];
for (const [place, input, run, right] of CALL_ROWS) test(`break list: ${place} | ${input}`, () => assert.equal(run(), right));

// The real thread against a server on this computer. `gh` answers what went through it.
const THREAD_ROWS = [
  ['an answer', 'a read', {}, api => api.request('GET', 'ok/a b'), /^200 \{"path":"\/ok\/a%20b","method":"GET","body":null,"signedIn":true\}$/, { gh: 0, server: 1 }],
  ['an answer', 'a write with a body', {}, api => api.request('PUT', 'ok/a', { text: 'n\u00e9' }), /"method":"PUT","body":\{"text":"n\u00e9"\},"signedIn":true/, { gh: 0, server: 1 }],
  ['an answer', 'a refusal', {}, api => api.request('PUT', 'status/409', {}), /^409 \{"message":"status 409"\}$/, { gh: 0, server: 1 }],
  ['an answer', 'words, as gh gives them', {}, api => api.request('GET', 'words'), /^200 \{"message":"Bad gateway, in words"\}$/, { gh: 0, server: 1 }],
  ['an answer', 'three million letters, packed', {}, api => ({ status: 200, json: api.request('GET', 'large/3000000').json.text.length }), /^200 3000000$/, { gh: 0, server: 1 }],

  ['nothing was sent', 'a read GitHub sends elsewhere', {}, api => api.request('GET', 'away'), /by gh/, { gh: 1, server: 1 }],
  ['nothing was sent', 'a write GitHub sends elsewhere', {}, api => api.request('PUT', 'away', {}), /by gh/, { gh: 1, server: 1 }],
  ['nothing was sent', 'another host by its whole address', {}, api => api.request('GET', 'https://example.com/a'), /by gh/, { gh: 1, server: 0 }],
  ['nothing was sent', 'another host by two slashes', {}, api => api.request('PUT', '//example.com/a', {}), /by gh/, { gh: 1, server: 0 }],
  ['nothing was sent', 'a write to a server that is not there', { api: 'http://127.0.0.1:1/' }, api => api.request('PUT', 'ok/a', {}), /by gh/, { gh: 1, server: 0 }],

  ['a write that was sent', 'its connection closed with no answer', {}, api => api.request('PUT', 'cut/a', {}), /^GH_FAILED/, { gh: 0, server: 1 }],
  ['a write that was sent', 'half an answer', {}, api => api.request('PUT', 'half/a', {}), /^GH_FAILED/, { gh: 0, server: 1 }],
  ['a write that was sent', 'an answer after its limit', { timeoutMs: 1500 }, api => api.request('PUT', 'slow/60000', {}), /^late/, { gh: 0, server: 1 }],
  ['a write that was sent', 'a mutation cut off', {}, api => api.request('POST', 'cut/graphql', { query: 'mutation m' }), /^GH_FAILED/, { gh: 0, server: 1 }],
  ['a write that was sent', 'a read cut off is asked again by gh', {}, api => api.request('GET', 'cut/a'), /by gh/, { gh: 1, server: 1 }],

  ['no sign-in', 'gh is not signed in', { signIn: 'none' }, api => api.request('GET', 'ok/a'), /by gh/, { gh: 1, server: 0 }],
  ['no sign-in', 'gh prints words instead', { signIn: 'words' }, api => api.request('PUT', 'ok/a', {}), /by gh/, { gh: 1, server: 0 }],
  ['no sign-in', 'gh is not there', { ghPath: '/no/such/gh' }, api => api.request('GET', 'ok/a'), /by gh/, { gh: 1, server: 0 }],
  ['no sign-in', 'two calls, one started ahead', { signIn: 'none' }, api => { api.ahead([['GET', 'ok/a']]); api.request('PUT', 'ok/b', {}); return api.request('GET', 'ok/a'); }, /by gh/, { gh: 2, server: 0 }],
  ['no sign-in', 'the thread does not come up in time', { startMs: 0 }, api => api.request('PUT', 'ok/a', {}), /by gh/, { gh: 1, server: 0 }],
];
for (const [place, input, { signIn, ...given }, run, right, went] of THREAD_ROWS) {
  test(`break list: ${place} | ${input}`, async t => {
    const github = githubApi(t, { ...(signIn ? { signIn } : {}) });
    let gh = 0;
    const transport = Object.assign(new state.GitHubTransport({ ghPath: given.ghPath || GH, ...(given.timeoutMs ? { timeoutMs: given.timeoutMs } : {}) }), { request: () => { gh += 1; return { status: 200, json: 'by gh' }; } });
    const api = sideCalls(transport, new GitHubThread({ transport, api: given.api || github.api, ...(given.startMs === undefined ? {} : { startMs: given.startMs }) }));
    let said;
    try { const { status, json } = run(api); said = `${status} ${JSON.stringify(json)}`; } catch (error) { said = `${error.details?.timed_out ? 'late' : error.code}: ${error.message}`; }
    assert.match(said, right);
    assert.ok(!said.includes('stand-in-sign-in'), 'the sign-in is never said');
    assert.deepEqual({ gh, server: (await github.log()).length }, went);
  });
}

test('break list: gh goes elsewhere | another host or a proxy leaves every call to gh', t => {
  githubApi(t);
  const transport = new state.GitHubTransport({ ghPath: GH });
  const on = environment => (GitHubThread.on({ transport, environment }) === null ? 'gh' : 'thread');
  assert.deepEqual([{ GH_HOST: 'github.example.com' }, { HTTPS_PROXY: 'http://proxy.test:1' }, { https_proxy: 'http://proxy.test:1' }, { GH_HOST: 'GitHub.com', HTTPS_PROXY: 'http://proxy.test:1' }, { GH_HOST: 'GitHub.com' }, {}].map(on), ['gh', 'gh', 'gh', 'gh', 'thread', 'thread']);
});

// What one update says and does when GitHub or another session gets in between: [place, input, set up, its result, what it
// wrote]. A page not drawn is marked in the task's document, which is one more save for each mark.
const wrote = seen => `${count(seen.calls, `PUT repos/acme/state-store/contents/${DOC}`)} save, ${edited(seen.calls)} pages, ${count(seen.calls, `PUT repos/acme/state-store/contents/state/acme/app/${FILE}`)} file`;
// Does `act` at the first call that `fits`, and answers what it gives (nothing: GitHub answers).
const once = (fits, act) => { let done = false; return call => { if (done || !fits(call)) return undefined; done = true; return act(); }; };
const onSave = call => call.method === 'PUT' && call.path.endsWith(DOC);
const onFile = call => call.method === 'PUT' && call.path.endsWith(FILE);
const atCommit = call => call.method === 'GET' && /issue-424\.json\?ref=c\d+$/.test(call.path);
// Another controller session's own change of the task, as it lands between this command's read and its write.
const other = (fx, patch) => fx.store.mutate('child', TASK, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, ...patch }) });
const takeover = fx => fx.store.mutate('parent', PARENT, { writer: controller, authorise: false, change: doc => state.claimDocument(doc, { session: 'controller-2', prefix: controller.prefix }, { takeover: true }) });
const SAVE_ROWS = [
  ['a save counts once it read back', 'the read-back shows another text', fx => fx.github.intercept(call => (atCommit(call) ? { status: 404, json: { message: 'Not Found' } } : undefined)), /^STATE_READBACK_MISMATCH/, '1 save, 0 pages, 0 file'],
  ['a save counts once it read back', 'GitHub refuses the save', fx => fx.github.intercept(call => (onSave(call) ? { status: 403, json: { message: 'no' } } : undefined)), /^STORE_WRITE_REFUSED/, '1 save, 0 pages, 0 file'],
  ['a save counts once it read back', 'another controller changed the same line', fx => fx.github.intercept(once(onSave, () => { other(fx, { next_action: 'Controller: wait' }); return { status: 409, json: { message: 'moved' } }; })), /^STATE_CONFLICT/, '1 save, 0 pages, 0 file'],
  ['a save counts once it read back', 'another controller changed another line', fx => fx.github.intercept(once(onSave, () => { other(fx, { release: 'R9' }); return { status: 409, json: { message: 'moved' } }; })), /^WRITTEN pages DONE DONE file WRITTEN$/, '2 save, 2 pages, 1 file'],

  ['only the holder draws', 'a takeover lands right after the save', fx => fx.github.intercept(once(atCommit, () => { takeover(fx); })), /^WRITTEN pages NOT_DRAWN NOT_DRAWN file WRITTEN$/, '1 save, 0 pages, 1 file'],
  ['only the holder draws', 'the read of the holder fails', fx => { let saved = false; fx.github.intercept(call => { if (onSave(call)) saved = true; return saved && call.path.includes(`parent-${PARENT}.json`) ? { status: 502, json: { message: 'bad' } } : undefined; }); }, /^WRITTEN pages undefined undefined file FAILED/, '1 save, 0 pages, 0 file'],
  ['only the holder draws', 'the page read is refused', fx => fx.github.intercept(call => (String(call.body?.query || '').includes('paintPages') ? { status: 429, json: { message: 'secondary rate limit' } } : undefined)), /^WRITTEN pages NOT_DONE NOT_DONE file WRITTEN$/, '3 save, 0 pages, 1 file'],
  ['only the holder draws', 'the second page edit is refused', fx => fx.github.intercept(call => (call.method === 'PATCH' && call.path.endsWith(`/${PARENT}`) ? { status: 429, json: { message: 'secondary rate limit' } } : undefined)), /^WRITTEN pages NOT_DONE NOT_DONE file WRITTEN$/, '3 save, 2 pages, 1 file'],

  ['the file is said written once it read back', 'another session wrote it first', fx => fx.github.intercept(call => (onFile(call) ? { status: 409, json: { message: 'moved' } } : undefined)), /^WRITTEN pages DONE DONE file FAILED STATE_CONFLICT/, '1 save, 2 pages, 1 file'],
  ['the file is said written once it read back', 'its read-back is missing', fx => fx.github.intercept(call => (call.method === 'GET' && call.path.includes(`${FILE}?ref=c`) ? { status: 404, json: { message: 'Not Found' } } : undefined)), /^WRITTEN pages DONE DONE file FAILED STATE_READBACK_MISMATCH/, '1 save, 2 pages, 1 file'],
  ['the file is said written once it read back', 'the store turned public', fx => { let saved = false; fx.github.intercept(call => { if (onSave(call)) saved = true; return saved && call.method === 'GET' && call.path === 'repos/acme/state-store' ? { status: 200, json: { private: false } } : undefined; }); }, /^WRITTEN pages DONE DONE file FAILED STORE_NOT_PRIVATE/, '1 save, 2 pages, 0 file'],
  ['the file is said written once it read back', 'the read of its task fails', fx => fx.github.intercept(call => (call.method === 'GET' && call.path === `repos/acme/app/issues/${TASK}` ? { status: 502, json: { message: 'bad' } } : undefined)), /^WRITTEN pages DONE DONE file FAILED/, '1 save, 2 pages, 0 file'],
];
for (const [place, input, setUp, right, went] of SAVE_ROWS) {
  for (const inTurn of [false, true]) test(`break list: ${place} | ${input} (${inTurn ? 'in turn' : 'side by side'})`, () => {
    const fx = fixture();
    const seen = timed(fx, undefined, { inTurn });
    setUp(fx);
    let said;
    try { const result = update(fx); said = `${result.outcome} pages ${result.paint?.task?.outcome} ${result.paint?.parent?.outcome} file ${result.handover.outcome}${result.handover.reason ? ` ${result.handover.reason}` : ''}`; }
    catch (error) { said = `${error.code}: ${error.message}`; }
    assert.match(said, right);
    assert.equal(wrote(seen), went);
  });
}

// The board a start is judged on is the newest one, though it was asked for before the check knew that: with one lane,
// another task's start that lands before the check's own read of the branch (the second one) is seen.
const early = call => call.path === 'graphql' && String(call.body?.query || '').includes('stateSnapshot');
const branch = call => call.path.includes('/branches/');
const fails = () => ({ status: 502, json: { message: 'bad' } });
function assignOther(fx) {
  fx.store.mutate('child', LIVE, { writer: controller, parentDoc: fx.parent(), change: doc => state.assignGate(doc, { slice: null, assignment: 'g1-423-b', role: 'G1', supersede: false, reason: null, now: new Date(fx.github.clock).toISOString(), forPr: null, seen: [] }) });
}
const START_ROWS = [
  ['nothing moved', () => () => undefined, 'WRITTEN', 1],
  ['another controller filled the last lane meanwhile', fx => once(branch, () => { assignOther(fx); }), 'LANE_CAP', 2],
  ['the early board read fails', () => once(early, fails), 'WRITTEN', 2],
  ['the branch read fails once', () => once(branch, fails), 'WRITTEN', 1],
  ['the branch read keeps failing', () => call => (branch(call) ? fails() : undefined), 'GH_FAILED', 1],
];
for (const [input, meanwhile, right, boards] of START_ROWS) test(`break list: the board a start is judged on | ${input}`, () => {
  const fx = fixture();
  fx.lanesHome = laneSettingsHome({ repository: 'acme/app', directory: tmp(), live: 1 });
  const seen = timed(fx);
  const hook = meanwhile(fx);
  let branches = 0;
  fx.github.intercept(call => {
    if (branch(call)) branches += 1;
    return branches < 2 ? undefined : hook(call);
  });
  let said;
  try { said = fx.run(['assign', '--issue', String(TASK), '--assignment', 'g1-424-a', '--role', 'G1']).outcome; } catch (error) { said = error.code || error.stack; }
  assert.deepEqual([said, count(seen.calls, 'stateSnapshot')], [right, boards]);
});
