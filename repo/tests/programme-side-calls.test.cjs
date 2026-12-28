'use strict';

// A programme save's GitHub calls (programme-side-calls.cjs, programme-joined-reads.cjs, programme-save-tail.cjs): one
// start of `gh` answers many reads, and reads that do not wait for each other share a wait. Time is counted in waits on a
// clock of the test's own, where every call takes one unit, so a full computer changes nothing here. On the code before
// this every call was a start and a wait of its own: 20 for `update`, 33 for `assign`.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { sideCalls, GhThread, AT_ONCE } = require('../../skills/github-program-reconciler/scripts/programme-side-calls.cjs');
const checkpoint = require('../../skills/github-program-reconciler/scripts/programme-checkpoint.cjs');
const { RowPainter } = require('../../skills/github-program-reconciler/scripts/programme-row-paint.cjs');
const { joinReads } = require('../../skills/github-program-reconciler/scripts/programme-joined-reads.cjs');
const { fixture, tmp, removeTemps, PARENT, LIVE, TASK, controller } = require('./support/programme-paint-board.cjs');
const { laneSettingsHome } = require('./support/lane-settings.cjs');
const { ghStandin } = require('./support/gh-standin.cjs');

test.after(removeTemps);

const DOC = `state/acme/app/issue-${TASK}.json`;
const FILE = `handover/issue-${TASK}.md`;
const nameOf = (method, endpoint, body) => `${method} ${endpoint}${endpoint === 'graphql' ? ` ${/(?:query|mutation)\s*(\w+)/.exec(body?.query || '')?.[1]}` : ''}`;
const lost = () => new state.ProgrammeError('GH_FAILED', 'gh returned no HTTP status: read ECONNRESET');
const late = () => new state.ProgrammeError('GH_FAILED', 'gh could not run: no answer came in time', { timed_out: true });
const unstarted = () => new state.ProgrammeError('GH_FAILED', 'gh could not be started.');

// Puts a runner on the board whose calls GitHub's stand-in answers when they start, each one unit of time long.
// `fault(name, at)` may return an error for the call numbered `at`: `before` it reaches GitHub, or after. Gives
// { waits, calls }: the units one command took and its calls, each one start of `gh`, by name. With `inTurn` there is no
// runner, as in the cloud sweep.
function timed(fx, fault = () => null, { inTurn = false } = {}) {
  const seen = { waits: 0, calls: [] };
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
    transport: Object.assign(Object.create(fx.github), { request: (...call) => { seen.waits += 1; return send(...call); } }),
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

test('red-first: a save starts gh and waits for GitHub a few times, not once per read', () => {
  const fx = fixture({ quiet: 3, rows: true });
  const on = ['--issue', String(TASK)];
  // [starts, waits] at most; before, each was one number: 20, 9, 33, 21, 22 and 14.
  const most = {
    update: [10, 8, ['update', ...on, '--patch', fx.patch(PATCH)]],
    'a ticked row': [5, 5, ['row-write', ...on, '--tick', 'First row']],
    'a new build': [15, 11, ['assign', ...on, '--assignment', 'g1-424-a', '--role', 'G1']],
    'a recorded return': [10, 8, ['return', ...on, '--record', 'r1', '--assignment', 'g1-424-a', '--at-head', 'a'.repeat(40)]],
    'an answered return': [10, 8, ['return', ...on, '--consume', 'r1', '--verdict', 'REOPEN', '--reason', 'fix it']],
    'a closed gate chat': [6, 6, ['gate-session', ...on, '--assignment', 'g1-424-a', '--closed']],
  };
  for (const [name, [starts, waits, argv]] of Object.entries(most)) {
    const seen = timed(fx);
    fx.run(argv);
    assert.ok(seen.calls.length <= starts && seen.waits <= waits, `${name}: ${seen.calls.length} starts in ${seen.waits} waits, ${starts} in ${waits} at most:\n${seen.calls.join('\n')}`);
  }
});

// Closes the gate chat of #424 while this computer keeps a failed turn record for each of `records` ([task, repository]).
// Gives the other tasks read, how often gh started, and how many of the records are still open.
function closeWith(records, meanwhile = () => undefined) {
  const fx = fixture({ quiet: 3 });
  fx.run(['assign', '--issue', String(TASK), '--assignment', 'g1-424-a', '--role', 'G1']);
  const sessionsDir = tmp();
  records.forEach(([issue, repository = 'acme/app'], at) => {
    const hash = checkpoint.sessionHash(`chat-${at}`);
    checkpoint.writeLocalBinding({ session_hash: hash, repository, issue, assignment: `g1-${issue}-${at}`, role: 'G1', repo_root: sessionsDir, bound_at: '2026-08-01T00:00:00Z' }, { sessionsDir });
    checkpoint.recordError(hash, 'GH_FAILED', 'no answer', { sessionsDir });
  });
  const seen = timed(fx);
  Object.assign(fx.more, { sessionsDir });
  const reads = [];
  fx.github.intercept(call => { const read = /issue-(50\d)\.json/.exec(call.path); if (read) reads.push(Number(read[1])); return meanwhile(call); });
  assert.equal(fx.run(['gate-session', '--issue', String(TASK), '--assignment', 'g1-424-a', '--closed']).outcome, 'WRITTEN');
  return [reads.sort(), seen.calls.length, checkpoint.failedRecords({ sessionsDir }).length];
}
// Read of #500 refused: the joined call, then each read of it alone.
const no500 = call => (call.path.includes('issue-500.json') ? { status: 502, json: { message: 'bad' } } : undefined);
for (const [input, records, right, meanwhile] of [
  ['three tasks', [[500], [501], [502]], [[500, 501, 502], 6, 3]],
  ['two records of one task', [[501], [501]], [[501], 6, 2]],
  ['a record of the closed task itself', [[TASK]], [[], 6, 1]],
  ['a record of another repository', [[500, 'acme/other'], [501]], [[501], 6, 2]],
  ['a task that cannot be read, twice, and one that can', [[500], [500], [501]], [[500, 500, 500, 501, 501], 13, 3], no500],
]) test(`red-first and break list: a task with a failed turn record is read once, in the save's own call | ${input}`, () => assert.deepEqual(closeWith(records, meanwhile), right));

test('a save, its pages and its handover file through real starts of gh: right in GitHub', async t => {
  const { gh, log } = ghStandin(t, { board: {} });
  const fx = fixture();
  const transport = new state.GitHubTransport({ ghPath: gh });
  fx.more = { transport, sideRunner: new GhThread({ transport }) };
  const result = update(fx);
  assert.deepEqual([result.outcome, result.paint.task.outcome, result.paint.parent.outcome, result.handover.outcome], ['WRITTEN', 'DONE', 'DONE', 'WRITTEN'], JSON.stringify(result));
  const { calls } = await log();
  assert.equal(count(calls, `PUT /repos/acme/state-store/contents/${DOC}`), 1);
  assert.equal(edited(calls), 2);
  assert.ok(calls.length <= 10, calls.join('\n'));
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
// error or status that `run` (the runner) or `gh` (the transport, in turn) meets there. The paths here are ones no joined
// call can answer, so each is a call of its own.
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
const query = (text, variables) => ['POST', 'graphql', { query: text, variables }];

// The break list: each place that takes two things as the same, drops, skips or says done. [place, input, run, answer].
const CALL_ROWS = [
  ['the same read', 'at a commit, after one at the branch', steps({}, ahead('a?ref=main'), get('a?ref=c1')), '200 from call 2: run GET a?ref=main, gh GET a?ref=c1'],
  ['the same read', 'asked twice, started once', steps({}, ahead('a'), get('a'), get('a')), '200 from call 2: run GET a, gh GET a'],
  ['the same read', 'started twice, asked three times', steps({}, ahead('a', 'a'), get('a'), get('a'), get('a')), '200 from call 3: run GET a, run GET a, gh GET a'],
  ['the same read', 'started again before it was taken', steps({}, ahead('a'), ahead('a'), get('a')), '200 from call 2: run GET a, run GET a'],
  ['the same read', 'started again among others', steps({}, ahead('a', 'c'), ahead('d', 'a'), get('c'), get('a')), '200 from call 4: run GET a, run GET c, run GET d, run GET a'],
  ['the same read', 'one query with other variables', steps({}, ahead(query('query q', { n: 1 })), api => api.request(...query('query q', { n: 2 }))), '200 from call 2: run POST graphql, gh POST graphql'],
  ['the same read', 'its read failed at GitHub', steps({ 'run a': 502 }, ahead('a'), get('a')), '200 from call 2: run GET a, gh GET a'],
  ['the same read', 'its read failed twice at GitHub', steps({ 'run a': 502, 'gh a': 502 }, ahead('a'), get('a')), '502 from call 2: run GET a, gh GET a'],

  ['a write drops what was started', 'a write between', steps({}, ahead('a'), put('b'), get('a')), '200 from call 3: run GET a, gh PUT b, gh GET a'],
  ['a write drops what was started', 'two started, one taken before the write', steps({}, ahead('a', 'c'), get('a'), put('b'), get('c')), '200 from call 4: run GET a, run GET c, gh PUT b, gh GET c'],
  ['a write drops what was started', 'a mutation', steps({}, ahead('a'), api => api.request(...query('mutation m')), get('a')), '200 from call 3: run GET a, gh POST graphql, gh GET a'],
  ['a write drops what was started', 'a write that failed', steps({ 'gh b': 'lost' }, ahead('a'), put('b'), get('a')), '200 from call 3: run GET a, gh PUT b, gh GET a'],

  ['asked again in turn', 'a read that lost its connection', steps({ 'run a': 'lost' }, ahead('a'), get('a')), '200 from call 2: run GET a, gh GET a'],
  ['asked again in turn', 'a read GitHub answered late waits no second time', steps({ 'run a': 'late' }, ahead('a'), get('a')), 'late: run GET a'],
  ['asked again in turn', 'a read that never started', steps({ 'run a': 'unstarted' }, ahead('a'), get('a')), '200 from call 2: run GET a, gh GET a'],
  ['asked again in turn', 'a read lost both ways', steps({ 'run a': 'lost', 'gh a': 'lost' }, ahead('a'), get('a')), 'GH_FAILED: run GET a, gh GET a'],
  ['asked again in turn', 'a read GitHub refused', steps({ 'run a': 403 }, ahead('a'), get('a')), '403 from call 1: run GET a'],
  ['asked again in turn', 'a write that lost its connection', steps({ 'gh b': 'lost' }, ahead('b'), put('b')), 'GH_FAILED: run GET b, gh PUT b'],
  ['asked again in turn', 'a write GitHub answered late', steps({ 'gh b': 'late' }, put('b')), 'late: gh PUT b'],

  ['only reads go ahead', 'a write among the reads', () => { const { api, log } = side(); assert.throws(() => api.ahead([['GET', 'a'], ['PUT', 'b', {}]]), TypeError); return String(log.length); }, '0'],
  ['only reads go ahead', 'a deletion', () => { const { api, log } = side(); assert.throws(() => api.ahead([['DELETE', 'b']]), TypeError); return String(log.length); }, '0'],
  ['only reads go ahead', 'a mutation', () => { const { api, log } = side(); assert.throws(() => api.ahead([query('mutation m')]), TypeError); return String(log.length); }, '0'],
  ['only reads go ahead', 'a mutation after a line break', () => { const { api, log } = side(); assert.throws(() => api.ahead([query('\n  mutation m')]), TypeError); return String(log.length); }, '0'],
];
for (const [place, input, run, right] of CALL_ROWS) test(`break list: ${place} | ${input}`, () => assert.equal(run(), right));

// What a joined call proves. `answer(data)` is what GitHub says, by the name of each read; null: that read asks alone.
const STORE = 'repos/acme/state-store';
const at = (file, ref = 'main') => ['GET', `${STORE}/contents/${file}?ref=${ref}`];
const text = (value, more = {}) => ({ file: { __typename: 'Blob', oid: createHash('sha1').update(`blob ${Buffer.byteLength(value)}\0${value}`).digest('hex'), isBinary: false, isTruncated: false, text: value, ...more } });
const repo = more => ({ nameWithOwner: 'acme/state-store', isPrivate: true, visibility: 'PRIVATE', viewerPermission: 'WRITE', ...more });
const joined = (reads, data, { status = 200, errors } = {}) => {
  const { joined: call, alone } = joinReads(reads);
  assert.equal(alone.length, 0);
  return call.answers({ status, headers: {}, json: { data, ...(errors ? { errors } : {}) } }).map(said => said && (said.status !== 200 ? said.status : said.json.content ? Buffer.from(said.json.content, 'base64').toString('utf8') : said.json));
};
const [REPO, USER] = [['GET', STORE], ['GET', 'user']];
const COMMIT = 'c'.repeat(40);
const branchOf = target => ({ ref: target && { target } });
const JOIN_ROWS = [
  ['a file that is not there', 'beside a file read at the same branch', () => joined([at('a'), at('b')], { r0: text('A'), r1: { file: null } }), ['A', 404]],
  ['a file that is not there', 'with no other file read there', () => joined([at('a'), REPO], { r0: { file: null }, r1: repo() }), [null, { full_name: 'acme/state-store', private: true, visibility: 'private', permissions: { push: true } }]],
  ['a file that is not there', 'at a commit, beside a file at the branch', () => joined([at('a'), at('a', COMMIT)], { r0: text('A'), r1: { file: null } }), ['A', null]],
  ['a file that is not there', 'in another repository', () => joined([at('a'), ['GET', 'repos/acme/app/contents/a?ref=main']], { r0: text('A'), r1: { file: null } }), ['A', null]],
  ['a file that is not there', 'and GitHub named an error', () => joined([at('a'), at('b')], { r0: text('A'), r1: { file: null } }, { errors: [{ message: 'timeout' }] }), [null, null]],
  ['a file that is not there', 'where the other file could not be proved', () => joined([at('a'), at('b')], { r0: text('A', { isTruncated: true }), r1: { file: null } }), [null, null]],

  ['a text is the file', 'letters past plain ones', () => joined([at('a'), at('b')], { r0: text('n\u00e9 \u{1f600}\r\n'), r1: text('B') }), ['n\u00e9 \u{1f600}\r\n', 'B']],
  ['a text is the file', 'cut by GitHub', () => joined([at('a'), at('b')], { r0: text('A', { isTruncated: true }), r1: text('B') }), [null, 'B']],
  ['a text is the file', 'a binary', () => joined([at('a'), at('b')], { r0: text('A', { isBinary: true, text: null }), r1: text('B') }), [null, 'B']],
  ['a text is the file', 'its bytes are not those its id names', () => joined([at('a'), at('b')], { r0: { file: { ...text('A').file, text: 'A\ufffd' } }, r1: text('B') }), [null, 'B']],
  ['a text is the file', 'whether it is a binary is not said', () => joined([at('a'), at('b')], { r0: text('A', { isBinary: null }), r1: text('B') }), [null, 'B']],

  ['the store can be used', 'read only', () => joined([REPO, USER], { r0: repo({ viewerPermission: 'READ' }), r1: { login: 'wj' } })[0].permissions, { push: false }],
  ['the store can be used', 'triage only', () => joined([REPO, USER], { r0: repo({ viewerPermission: 'TRIAGE' }), r1: { login: 'wj' } })[0].permissions, { push: false }],
  ['the store can be used', 'the permission is not said', () => joined([REPO, USER], { r0: repo({ viewerPermission: null }), r1: { login: 'wj' } })[0], null],
  ['the store can be used', 'a permission of a new name', () => joined([REPO, USER], { r0: repo({ viewerPermission: 'constructor' }), r1: { login: 'wj' } })[0], null],
  ['the store can be used', 'it turned public', () => joined([REPO, USER], { r0: repo({ isPrivate: false, visibility: 'PUBLIC' }), r1: { login: 'wj' } })[0].private, false],
  ['the store can be used', 'whether it is private is not said', () => joined([REPO, USER], { r0: repo({ isPrivate: null }), r1: { login: 'wj' } })[0], null],

  ['a joined answer', 'the call failed', () => joined([at('a'), USER], { r0: text('A'), r1: { login: 'wj' } }, { status: 502 }), [null, null]],
  ['a joined answer', 'one piece is missing', () => joined([at('a'), USER], { r0: text('A') }), ['A', null]],
  ['a joined answer', 'the branch is not there', () => joined([['GET', `${STORE}/branches/main`], USER], { r0: branchOf(null), r1: { login: 'wj' } }), [null, { login: 'wj' }]],
  ['a joined answer', 'the branch names no commit', () => joined([['GET', `${STORE}/branches/main`], USER], { r0: branchOf({ oid: COMMIT }), r1: { login: 'wj' } }), [null, { login: 'wj' }]],
  ['a joined answer', 'the same file asked twice', () => joined([at('a'), at('a')], { r0: text('A') }), ['A', 'A']],
  ['a joined answer', 'a page GitHub does not have', () => joined([RowPainter.pagesRead('acme/app', [1]), USER], { r0: { i1: null }, r1: { login: 'wj' } }, { errors: [{ type: 'NOT_FOUND' }] }), [null, null]],
];
for (const [place, input, run, right] of JOIN_ROWS) test(`break list: ${place} | ${input}`, () => assert.deepEqual(run(), right));

const ALONE_ROWS = [
  ['the whole board', new state.StateStore({ transport: null, store: { repository: 'acme/state-store', branch: 'main', path: 'state/acme/app/' } }).treeRead(COMMIT)],
  ['a page of a list', ['GET', 'repos/acme/app/issues/1/comments?per_page=100&page=1']],
  ['a file with no place in history', ['GET', `${STORE}/contents/a`]],
  ['a file with a second question', ['GET', `${STORE}/contents/a?ref=main&x=1`]],
  ['a query of another shape', query('query paintPages($owner:String!){viewer{login}}', {})],
  ['a repository as gh writes it', ['HEAD', STORE]],
];
for (const [input, read] of ALONE_ROWS) test(`break list: which reads are joined | ${input} is asked alone`, () => {
  assert.deepEqual(joinReads([read, USER, REPO]).alone, [read]);
  assert.deepEqual(joinReads([read, USER]), { joined: null, alone: [read, USER] }, 'one read left is no joined call');
});

// The real thread, each call a real program start. [place, input, options, path, what the caller gets, the calls that
// reached the server and those made in turn].
const THREAD_ROWS = [
  ['an answer', 'a path', {}, 'ok/a', /^200 \{"path":"\/ok\/a","method":"GET","body":null\}$/, [1, 0]],
  ['an answer', 'a refusal', {}, 'status/404', /^404 \{"message":"status 404"\}$/, [1, 0]],
  ['an answer', 'words', {}, 'words', /^200 \{"message":"Bad gateway, in words"\}$/, [1, 0]],
  ['an answer', 'three million letters', {}, 'large/3000000', /^200 \{"text":"x{100}/, [1, 0]],

  ['no good answer', 'its connection closed', {}, 'cut/a', /in turn/, [1, 1]],
  ['no good answer', 'GitHub failed', {}, 'status/502', /in turn/, [1, 1]],
  ['no good answer', 'gh is signed out', {}, 'signed-out', /in turn/, [0, 1]],
  ['no good answer', 'an answer after its limit is not waited for again', { timeoutMs: 4000 }, 'slow/60000', /^late/, [1, 0]],

  ['a call that never started', 'gh is not there', { gh: '/no/such/gh' }, 'ok/a', /in turn/, [0, 1]],
  ['a call that never started', 'the thread does not come up in time', { startMs: 0 }, 'ok/a', /in turn/, [0, 1]],
];
for (const [place, input, { gh: other, startMs, timeoutMs }, path, right, went] of THREAD_ROWS) {
  test(`break list: ${place} | ${input}`, async t => {
    const { gh, log } = ghStandin(t);
    let inTurn = 0;
    const transport = Object.assign(new state.GitHubTransport({ ghPath: other || gh, ...(timeoutMs ? { timeoutMs } : {}) }), { request: () => { inTurn += 1; return { status: 200, json: 'in turn' }; } });
    const api = sideCalls(transport, new GhThread({ transport, ...(startMs === undefined ? {} : { startMs }) }));
    let said;
    api.ahead([['GET', path]]);
    try { const { status, json } = api.request('GET', path); said = `${status} ${JSON.stringify(json)}`; } catch (error) { said = `${error.details?.timed_out ? 'late' : error.code}: ${error.message}`; }
    assert.match(said, right);
    assert.deepEqual([(await log()).calls.length, inTurn], went);
  });
}

test('break list: how many reads run at once | a dozen reads', async t => {
  const { gh, log } = ghStandin(t);
  const transport = new state.GitHubTransport({ ghPath: gh });
  const api = sideCalls(transport, new GhThread({ transport }));
  const reads = Array.from({ length: 12 }, (_, n) => ['GET', `slow/300/${n}`]);
  api.ahead(reads);
  assert.deepEqual(reads.map(read => api.request(...read).json.path), reads.map(([, path]) => `/${path}`));
  const first = await log();
  assert.equal(first.calls.length, 12);
  assert.ok(first.most > 1 && first.most <= AT_ONCE, `${first.most} at once`);
});

// The writes of one command go out in the order they always did, each after the answer to the one before it.
const ORDER = [`PUT repos/acme/state-store/contents/${DOC}`, `PATCH repos/acme/app/issues/${TASK}`, `PATCH repos/acme/app/issues/${PARENT}`, `PUT repos/acme/state-store/contents/state/acme/app/${FILE}`];
for (const inTurn of [false, true]) test(`the writes of a save keep their order: the document, the two pages, then the handover file (${inTurn ? 'in turn' : 'side by side'})`, () => {
  const fx = fixture();
  const seen = timed(fx, undefined, { inTurn });
  const kept = fx.more.sideRunner;
  if (kept) fx.more.sideRunner = { start(...call) { assert.match(nameOf(...call), /^(?:GET|POST graphql (?!undefined))/); return kept.start(...call); } };
  update(fx);
  assert.deepEqual(seen.calls.filter(call => /^(?:PUT|PATCH) /.test(call)), ORDER);
});

test('a file drawn before a page was marked in the task document is drawn again from the marked one', () => {
  const fx = fixture();
  const seen = timed(fx);
  fx.github.intercept(call => (call.method === 'PATCH' && call.path.endsWith(`/${PARENT}`) ? { status: 429, json: { message: 'secondary rate limit' } } : undefined));
  assert.equal(update(fx).handover.outcome, 'WRITTEN');
  const last = seen.calls.findLastIndex(call => call === ORDER[0]);
  const reads = seen.calls.slice(last, seen.calls.indexOf(ORDER[3]));
  assert.ok(reads.some(call => call.startsWith(`GET repos/acme/state-store/contents/${DOC}?ref=main`)), reads.join('\n'));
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
