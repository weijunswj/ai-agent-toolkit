'use strict';

// A programme save's GitHub calls (programme-joined-reads.cjs, programme-early-reads.cjs, programme-save-tail.cjs): one start
// of `gh` answers many reads. Time is counted in calls, each a start of `gh` and a wait for GitHub, so a full computer
// changes nothing here. On the code before this every read was a call of its own: 20 for `update`, 33 for `assign`.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const checkpoint = require('../../skills/github-program-reconciler/scripts/programme-checkpoint.cjs');
const { RowPainter } = require('../../skills/github-program-reconciler/scripts/programme-row-paint.cjs');
const { PageWriter } = require('../../skills/github-program-reconciler/scripts/programme-page-write.cjs');
const { joinReads, joinedCalls } = require('../../skills/github-program-reconciler/scripts/programme-joined-reads.cjs');
const { githubReads, storedFile } = require('../../skills/github-program-reconciler/scripts/programme-reads.cjs');
const { fixture, lateEditList, tmp, removeTemps, PARENT, LIVE, TASK, controller } = require('./support/programme-paint-board.cjs');
const { laneSettingsHome } = require('./support/lane-settings.cjs');

test.after(removeTemps);

const DOC = `state/acme/app/issue-${TASK}.json`;
const FILE = `handover/issue-${TASK}.md`;
const nameOf = (method, endpoint, body) => `${method} ${endpoint}${endpoint === 'graphql' ? ` ${/(?:query|mutation)\s*(\w+)/.exec(body?.query || '')?.[1]}` : ''}`;
const lost = () => new state.ProgrammeError('GH_FAILED', 'gh returned no HTTP status: read ECONNRESET');
const late = () => new state.ProgrammeError('GH_FAILED', 'gh could not run: no answer came in time', { timed_out: true });
const signedOut = () => new state.ProgrammeError('GH_AUTH', 'gh is not signed in on this computer.');

// Puts a count on the board's calls. `fault(name, at)` may return an error for the call numbered `at`: `before` it reaches
// GitHub, or after; like the real `gh`, a call gives its answer once. `after(name, at)` runs once GitHub answered. Gives
// { calls }: the calls of one command, each one start of `gh`, by name. With `inTurn` no read is joined, as in the cloud sweep.
function timed(fx, fault = () => null, { inTurn = false, after = () => undefined } = {}) {
  const seen = { calls: [] };
  const counted = Object.assign(Object.create(fx.github), { request: (method, endpoint, body) => {
    const name = nameOf(method, endpoint, body);
    const at = seen.calls.push(name);
    const error = fault(name, at);
    if (error?.before) throw error;
    const response = fx.github.request(method, endpoint, body);
    if (error) throw error;
    after(name, at);
    return response;
  } });
  fx.more = { transport: inTurn ? counted : joinedCalls(counted) };
  return seen;
}
const before = error => Object.assign(error, { before: true });
const PATCH = { lifecycle: 'ACTIVE', next_action: 'Controller: assign G0' };
const update = fx => fx.run(['update', '--issue', String(TASK), '--patch', fx.patch(PATCH)]);
const count = (calls, words) => calls.filter(name => name.includes(words)).length;
const edited = calls => count(calls, 'PATCH repos/acme/app/issues/');

test('red-first: a save starts gh a few times, not once per read', () => {
  const fx = fixture({ quiet: 3, rows: true });
  const on = ['--issue', String(TASK)];
  // Starts at most. With a read of its own each, these were 20, 9, 33, 21, 22 and 14; with the pages, the holder and the
  // task's issue and comments each asked for after the save, 11, 5, 16, 11, 11 and 7. An answered return that sends the gate back
  // is 8 and the two that say whether a lane is free: the board and when its chats last wrote. A start that takes a lane is saved
  // as one commit on the store's branch, in three calls and not one, so no other start can take that lane beside it.
  const most = {
    update: [8, ['update', ...on, '--patch', fx.patch(PATCH)]],
    'a ticked row': [5, ['row-write', ...on, '--tick', 'First row']],
    'a new build': [15, ['assign', ...on, '--assignment', 'g1-424-a', '--role', 'G1']],
    'a build that takes over its lane': [13, ['assign', ...on, '--assignment', 'g1-424-b', '--role', 'G1', '--supersede', '--reason', 'its chat was lost']],
    'a recorded return': [8, ['return', ...on, '--record', 'r1', '--assignment', 'g1-424-b', '--at-head', 'a'.repeat(40)]],
    'an answered return': [10, ['return', ...on, '--consume', 'r1', '--verdict', 'REOPEN', '--reason', 'fix it']],
    'a closed gate chat': [6, ['gate-session', ...on, '--assignment', 'g1-424-b', '--closed']],
  };
  for (const [name, [starts, argv]] of Object.entries(most)) {
    const seen = timed(fx);
    fx.run(argv);
    assert.ok(seen.calls.length <= starts, `${name}: ${seen.calls.length} starts, ${starts} at most:\n${seen.calls.join('\n')}`);
    // The longest part of a real save was from its record to its first page edit: four calls, one after another. It is one.
    const saved = seen.calls.findIndex(isSave);
    if (saved !== -1) assert.deepEqual(seen.calls.slice(saved + 1, saved + 3), [JOINED, ORDER[1]], `${name}: ${seen.calls.join('\n')}`);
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
  ['a task that cannot be read, twice, and one that can', [[500], [500], [501]], [[500, 500, 500, 501, 501], 12, 3], no500],
]) test(`red-first and break list: a task with a failed turn record is read once, in the save's own call | ${input}`, () => assert.deepEqual(closeWith(records, meanwhile), right));

// The board behind `gh` itself: what the real transport starts and reads back, and with `lose` how a start whose
// connection broke ends.
function throughGh(fx, lose = () => false) {
  const calls = [];
  const run = (file, args, { input }) => {
    const [, , , method, endpoint] = args;
    const body = input === undefined ? undefined : JSON.parse(input);
    calls.push(nameOf(method, endpoint, body));
    if (lose(calls.at(-1), calls.length)) return { status: 1, stdout: '', stderr: 'error connecting to api.github.com' };
    const { status, json } = fx.github.request(method, endpoint, body);
    return { status: status < 400 ? 0 : 1, stdout: `HTTP/2.0 ${status}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(json)}`, stderr: '' };
  };
  fx.more = { transport: joinedCalls(new state.GitHubTransport({ ghPath: 'gh', run })) };
  return calls;
}
const JOINED = 'POST graphql joinedReads';
const readsOf = call => call.body.query.match(/\br\d+:/g).length;
test('a save through gh itself is right in GitHub, and a joined call that lost its connection costs that one call and its reads alone', () => {
  const plain = fixture(); const all = throughGh(plain);
  assert.ok(claimsDone(update(plain)));
  assert.equal(count(all, JOINED), 3, all.join('\n'));
  // With the one after the save lost, the pages and their holder are not taken from reads made one by one: they are asked
  // for together again, right before the first edit.
  for (const [nth, joinedAgain] of [[1, 0], [2, 1], [3, 0]]) {
    const fx = fixture();
    let seen = 0;
    const calls = throughGh(fx, name => { if (name === JOINED) seen += 1; return name === JOINED && seen === nth; });
    const result = update(fx);
    assert.ok(claimsDone(result), `joined call ${nth}: ${JSON.stringify(result)}`);
    const joined = plain.github.calls.filter(call => String(call.body?.query || '').startsWith('query joinedReads'))[nth - 1];
    assert.equal(calls.length, all.length + readsOf(joined), `joined call ${nth}:\n${calls.join('\n')}`);
    assert.equal(count(calls, JOINED), 3 + joinedAgain);
  }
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
      if (calls[at - 1] === JOINED) assert.ok(claimsDone(result), `${why}: ${JSON.stringify(result)}`);
      if (writes) assert.ok(!result || !claimsDone(result), `${why}: ${JSON.stringify(result)}`);
      settled(fx, why);
    }
  });
}

// The transport on its own: what a caller gets, and the calls that went out, by their number. Each answer names the call it
// came from. `meets(what, at)` gives the error or status that a call (`joined`, or the path asked alone) meets.
const [A, B, USER, PAGE] = [['GET', 'repos/o/a'], ['GET', 'repos/o/b'], ['GET', 'user'], number => RowPainter.pagesRead('o/a', [number])];
const pageOf = (number, said) => ({ [`i${number}`]: { __typename: 'Issue', number, title: said, body: '', state: 'OPEN', closedAt: null } });
function side(meets) {
  const log = [];
  const request = (method, endpoint, body) => {
    const query = String(body?.query || '');
    const what = query.startsWith('query joinedReads') ? 'joined' : query ? query.match(/i\d+|mutation/)[0] : `${method === 'GET' ? '' : `${method} `}${endpoint.replace('repos/o/', '')}`;
    const said = `call ${log.push(what)}`;
    const met = meets(what, log.length);
    if (met instanceof Error) throw met;
    if (met) return { status: met, json: { message: 'bad' } };
    if (what !== 'joined') return { status: 200, json: query ? { data: { repository: pageOf(Number(what.slice(1)), said) } } : { login: said, full_name: said } };
    const data = Object.fromEntries([...query.matchAll(/\b(r\d+):(viewer|repository)\S*?\{(\w+)/g)].map(([, name, kind, field]) => [name,
      kind === 'viewer' ? { login: said } : field === 'nameWithOwner' ? { nameWithOwner: said, isPrivate: true, visibility: 'PRIVATE', viewerPermission: 'WRITE' } : pageOf(Number(field.slice(1)), said)]));
    return { status: 200, json: { data } };
  };
  return { api: joinedCalls({ request }), log };
}
const tells = (api, call) => {
  try {
    const { status, json } = api.request(...call);
    return status === 200 ? json.login || json.full_name || Object.values(json.data.repository)[0].title : String(status);
  } catch (error) { return error.details?.timed_out ? 'late' : error.code || error.message; }
};
// Every step's answer (a list of reads is named ahead, or with `latest` as what a write stands on, which says nothing), then every
// call that went out.
const latest = (...reads) => ({ reads });
const steps = (meets, ...todo) => () => {
  const { api, log } = side(meets);
  const said = todo.flatMap(step => (step.reads ? (api.latest(step.reads), []) : Array.isArray(step[0]) ? (api.ahead(step), []) : [tells(api, step)]));
  return `${said.join(', ')} | ${log.join(', ')}`;
};
const put = ['PUT', 'repos/o/p', {}];
const query = (text, variables) => ['POST', 'graphql', { query: text, variables }];
const never = () => null;
const at1 = error => (_, at) => (at === 1 ? error() : null);
const THREE = [A, B, USER];

// The break list: each place that takes two things as the same, drops, skips or says done. [place, input, run, answer].
const CALL_ROWS = [
  ['the same read', 'asked twice, named once', steps(never, [A, B], A, A, B), 'call 1, call 2, call 1 | joined, a'],
  ['the same read', 'named twice, asked three times', steps(never, [A, A, B], A, A, A), 'call 1, call 1, call 2 | joined, a'],
  ['the same read', 'named again before it was asked for', steps(never, [A, B], [A, USER], A, B, USER), 'call 1, call 2, call 1 | joined, joined'],
  ['the same read', 'named again after its call was made', steps(never, [A, B], B, [A, USER], A, USER), 'call 1, call 2, call 2 | joined, joined'],
  ['the same read', 'a query for another page', steps(never, [A, PAGE(1)], PAGE(2), PAGE(1)), 'call 1, call 2 | i2, joined'],
  ['the same read', 'named, and none of them asked for', steps(never, [A, B], USER), 'call 1 | user'],
  ['the same read', 'named alone', steps(never, [A], A), 'call 1 | a'],

  ['a write drops what was read before it', 'a write between', steps(never, [A, B], A, put, B), 'call 1, call 2, call 3 | joined, PUT p, b'],
  ['a write drops what was read before it', 'nothing asked for before the write', steps(never, [A, B], put, A, B), 'call 1, call 2, call 3 | PUT p, a, b'],
  ['a write drops what was read before it', 'a mutation', steps(never, [A, B], A, query('mutation m'), B), 'call 1, call 2, call 3 | joined, mutation, b'],
  ['a write drops what was read before it', 'a write that failed', steps(what => (what === 'PUT p' ? lost() : null), [A, B], A, put, B), 'call 1, GH_FAILED, call 3 | joined, PUT p, b'],

  ['a joined call that ended badly is made once', 'it lost its connection', steps(at1(lost), THREE, ...THREE), 'call 2, call 3, call 4 | joined, a, b, user'],
  ['a joined call that ended badly is made once', 'it ran out of time', steps(at1(late), THREE, ...THREE), 'call 2, call 3, call 4 | joined, a, b, user'],
  ['a joined call that ended badly is made once', 'gh said it is signed out', steps(at1(signedOut), THREE, ...THREE), 'call 2, call 3, call 4 | joined, a, b, user'],
  ['a joined call that ended badly is made once', 'GitHub failed', steps(at1(() => 502), THREE, ...THREE), 'call 2, call 3, call 4 | joined, a, b, user'],
  ['a joined call that ended badly is made once', 'GitHub refused it under its rate limit', steps(at1(() => 403), THREE, ...THREE), 'call 2, call 3, call 4 | joined, a, b, user'],
  ['a joined call that ended badly is made once', 'and so did the first read alone', steps((_, at) => (at < 3 ? lost() : null), THREE, ...THREE), 'GH_FAILED, call 3, call 4 | joined, a, b, user'],
  ['a joined call that ended badly is made once', 'every call is lost', steps(lost, THREE, ...THREE), 'GH_FAILED, GH_FAILED, GH_FAILED | joined, a, b, user'],
  ['a joined call that ended badly is made once', 'the computer stopped', steps(at1(() => new Error('stopped')), THREE, ...THREE), 'stopped, call 2, call 3 | joined, b, user'],
  ['a joined call that ended badly is made once', 'the last read asked for first', steps(at1(lost), THREE, USER, B, A), 'call 2, call 3, call 4 | joined, user, b, a'],
  ['a joined call that ended badly is made once', 'two joined calls, the first one lost', steps(at1(lost), [A, B], [USER, PAGE(1)], A, USER, B, PAGE(1)), 'call 2, call 3, call 4, call 3 | joined, a, joined, b'],

  ['a check before a write takes the last answer', 'it came with the newest call', steps(never, [A, B], A, latest(B), B), 'call 1, call 1 | joined'],
  ['a check before a write takes the last answer', 'another call went out before it was named', steps(never, [A, B], A, USER, latest(B), B), 'call 1, call 2, call 3 | joined, user, b'],
  ['a check before a write takes the last answer', 'another call went out after it was named', steps(never, [A, B], A, latest(B), USER, B), 'call 1, call 2, call 3 | joined, user, b'],
  ['a check before a write takes the last answer', 'another joined call went out after it was named', steps(never, [A, B], [USER, PAGE(1)], A, latest(B), USER, B), 'call 1, call 2, call 3 | joined, joined, b'],
  ['a check before a write takes the last answer', 'a call that failed went out after it was named', steps(what => (what === 'user' ? lost() : null), [A, B], A, latest(B), USER, B), 'call 1, GH_FAILED, call 3 | joined, user, b'],
  ['a check before a write takes the last answer', 'another read of that call had to be asked alone', steps((what, at) => (at === 2 ? 502 : null), [A, B], A, latest(B, PAGE(1)), PAGE(1), B), 'call 1, call 3, call 4 | joined, joined, i1, b'],
  ['a check before a write takes the last answer', 'one of two was taken already', steps(never, [A, B], A, latest(A, B), A, B), 'call 1, call 2, call 2 | joined, joined'],
  ['a check before a write takes the last answer', 'its call was named and not made yet', steps(never, [A, B], latest(A, B), USER, A, B), 'call 1, call 2, call 2 | user, joined'],
  ['a check before a write takes the last answer', 'its call was lost', steps(at1(lost), [A, B], latest(A, B), A, B), 'call 2, call 3 | joined, a, b'],
  ['a check before a write takes the last answer', 'a write went out after it was named', steps(never, [A, B], A, latest(B), put, B), 'call 1, call 2, call 3 | joined, PUT p, b'],
  ['a check before a write takes the last answer', 'an older answer to the same read waits too', steps(never, [A, B, B], A, B, [USER, PAGE(1)], USER, latest(B), B, B), 'call 1, call 1, call 2, call 3, call 4 | joined, joined, b, b'],
  ['a check before a write takes the last answer', 'only a write among them', () => { assert.throws(() => side(never).api.latest([put]), TypeError); }, undefined],

  ['only reads go ahead', 'a write among the reads', () => { const { api, log } = side(never); assert.throws(() => api.ahead([A, B, put]), TypeError); return `${tells(api, A)} | ${log}`; }, 'call 1 | a'],
  ['only reads go ahead', 'a deletion', () => { assert.throws(() => side(never).api.ahead([['DELETE', 'b']]), TypeError); }, undefined],
  ['only reads go ahead', 'a mutation', () => { assert.throws(() => side(never).api.ahead([query('mutation m')]), TypeError); }, undefined],
  ['only reads go ahead', 'a mutation after a line break', () => { assert.throws(() => side(never).api.ahead([query('\n  mutation m')]), TypeError); }, undefined],
];
for (const [place, input, run, right] of CALL_ROWS) test(`break list: ${place} | ${input}`, () => assert.equal(run(), right));

// What a joined call proves. `answer(data)` is what GitHub says, by the name of each read; null: that read asks alone.
const STORE = 'repos/acme/state-store';
const at = (file, ref = 'main') => ['GET', `${STORE}/contents/${file}?ref=${ref}`];
const text = (value, more = {}) => ({ file: { __typename: 'Blob', oid: createHash('sha1').update(`blob ${Buffer.byteLength(value)}\0${value}`).digest('hex'), isBinary: false, isTruncated: false, text: value, ...more } });
const repo = more => ({ nameWithOwner: 'acme/state-store', isPrivate: true, visibility: 'PRIVATE', viewerPermission: 'WRITE', ...more });
const joined = (reads, data, { status = 200, errors } = {}) => {
  const call = joinReads(reads);
  assert.equal(call.reads.length, reads.length);
  return call.answers({ status, headers: {}, json: { data, ...(errors ? { errors } : {}) } }).map(said => said && (said.status !== 200 ? said.status : said.json.content ? Buffer.from(said.json.content, 'base64').toString('utf8') : said.json));
};
const REPO = ['GET', STORE];
const COMMIT = 'c'.repeat(40);
const branchOf = target => ({ ref: target && { target } });
const reads = new state.StateStore({ transport: null, store: { repository: 'acme/state-store', branch: 'main', path: 'state/acme/app/' } }).reads;
const JOURNALS = reads.journalFolders([1]);
test('a file from a joined answer is whole at the first read, with letters past plain ones too', () => {
  const words = 'n\u00e9 \u{1f600}\r\n', [answer] = joinReads([at('a'), at('b')]).answers({ status: 200, headers: {}, json: { data: { r0: text(words), r1: text('B') } } });
  let asked = 0;
  assert.equal(storedFile(() => { asked += 1; return answer; }, 'a').text, words);
  assert.equal(asked, 1);
});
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
  ['a joined answer', 'its errors are no list', () => joined([at('a'), USER], { r0: text('A'), r1: { login: 'wj' } }, { errors: { message: 'bad' } }), [null, null]],
  ['a joined answer', 'its list of errors is empty', () => joined([at('a'), USER], { r0: text('A'), r1: { login: 'wj' } }, { errors: [] }), ['A', { login: 'wj' }]],
  ['a joined answer', 'a folder of journals that is not there', () => joined([JOURNALS, USER], { r0: { j0: null }, r1: { login: 'wj' } })[0], { data: { repository: { j0: null } } }],
  ['a joined answer', 'a page GitHub does not have', () => joined([RowPainter.pagesRead('acme/app', [1]), USER], { r0: { i1: null }, r1: { login: 'wj' } }, { errors: [{ type: 'NOT_FOUND' }] }), [null, null]],
];
for (const [place, input, run, right] of JOIN_ROWS) test(`break list: ${place} | ${input}`, () => assert.deepEqual(run(), right));

// Every read a command joins, with a right answer. Whatever piece of that answer is gone, null or of another type, the read
// gets no answer and is asked alone; only the pieces of `open` may differ, which its reader takes as they are.
const PAGE_NODE = { __typename: 'Issue', number: 1, title: 'T', body: 'B', state: 'OPEN', closedAt: null, userContentEdits: { nodes: [{ diff: 'B' }] } };
const SHAPES = [
  ['the store', REPO, repo(), []],
  ['the branch', ['GET', `${STORE}/branches/main`], branchOf({ oid: COMMIT, tree: { oid: COMMIT } }), []],
  ['the account', USER, { login: 'wj' }, []],
  ['a file', at('a'), text('A'), []],
  ['a folder', at('a'), { file: { __typename: 'Tree', entries: [{ name: 'x', type: 'blob', oid: COMMIT }, { name: 'y', type: 'tree', oid: COMMIT }] } }, []],
  // A folder that is not there is null; a text that is, is read again from its own file.
  ['the journals', JOURNALS, { j0: { entries: [{ name: 'a.json', type: 'blob', object: { text: '{}', isTruncated: false } }] } }, [/^j0$/, /object/]],
  ['two pages', RowPainter.pagesRead('acme/app', [1, 2]), { i1: { ...PAGE_NODE }, i2: { ...PAGE_NODE, number: 2 } }, [/closedAt|userContentEdits/]],
  ['a page and its edits', RowPainter.pagesRead('acme/app', [1], 2), { i1: PAGE_NODE }, [/closedAt|nodes\.0/]],
  // Its reader proves the rest of a task's facts, or reads them over REST.
  ['a task\'s facts', githubReads.taskFacts('acme/app', [1]), { t1: { number: 1, comments: { nodes: [] }, blockedBy: { nodes: [] } } }, [/^t1$/]],
  ['a page with its history', PageWriter.pageRead('acme/app', 1), { issue: { state: 'OPEN', body: 'B', userContentEdits: { nodes: [{ id: 'e', editedAt: 't', diff: 'B' }] } } }, [/nodes\.0/]],
];
const pieces = (value, path = []) => (value && typeof value === 'object' ? Object.entries(value).flatMap(([key, inner]) => [[...path, key], ...pieces(inner, [...path, key])]) : []);
const OTHER = [['gone'], ['null', null], ['a number', 7], ['a truth value', true], ['no text', ''], ['a text', 'words'], ['a list', []], ['a list of nothing', [null]], ['an object', {}]];
for (const [name, read, right, open] of SHAPES) test(`break list: an answer that cannot be read is none | ${name}`, () => {
  const other = read === USER ? REPO : USER;
  const said = piece => joined([read, other], { r0: piece, r1: other === USER ? { login: 'wj' } : repo() });
  assert.ok(said(right)[0], 'the right answer is one');
  for (const [what, ...value] of OTHER) assert.equal(said(value[0])[0], null, `the whole answer is ${what}`);
  for (const path of pieces(right)) {
    if (open.some(free => free.test(path.join('.')))) continue;
    for (const [what, ...value] of OTHER) {
      const piece = structuredClone(right);
      const holder = path.slice(0, -1).reduce((inner, key) => inner[key], piece);
      const was = holder[path.at(-1)];
      if (value.length) [holder[path.at(-1)]] = value; else if (Array.isArray(holder)) continue; else delete holder[path.at(-1)];
      // Another text where a text stands, or an empty folder, is an answer like any other.
      const alike = (typeof was === 'string' && typeof value[0] === 'string' && !/oid|__typename|type|visibility|Permission/.test(path.at(-1)) && !(value[0] === '' && /state|name|login/i.test(path.at(-1)))) || (Array.isArray(was) && Array.isArray(value[0]) && (!value[0].length || path.at(-1) === 'nodes')) || value[0] === was;
      const [answer, beside] = said(piece);
      assert.ok(beside, `${path.join('.')} ${what}: the other read keeps its answer`);
      // A file's own text is held to its blob id.
      if (!alike || name === 'a file') assert.equal(answer, null, `${path.join('.')} is ${what}`);
    }
  }
});

const ALONE_ROWS = [
  ['the whole board', reads.tree(COMMIT)],
  ['a page of a list', ['GET', 'repos/acme/app/issues/1/comments?per_page=100&page=1']],
  ['a file with no place in history', ['GET', `${STORE}/contents/a`]],
  ['a file with a second question', ['GET', `${STORE}/contents/a?ref=main&x=1`]],
  ['a query of another shape', query('query paintPages($owner:String!){viewer{login}}', {})],
  ['a repository as gh writes it', ['HEAD', STORE]],
];
for (const [input, read] of ALONE_ROWS) test(`break list: which reads are joined | ${input} is asked alone`, () => {
  assert.deepEqual(joinReads([read, USER, REPO]).reads, [USER, REPO]);
  assert.equal(joinReads([read, USER]), null, 'one read left is no joined call');
});

// The writes of one command go out in the order they always did, each after the answer to the one before it.
const ORDER = [`PUT repos/acme/state-store/contents/${DOC}`, `PATCH repos/acme/app/issues/${TASK}`, `PATCH repos/acme/app/issues/${PARENT}`, `PUT repos/acme/state-store/contents/state/acme/app/${FILE}`];
// The call that saves a task's document: its file's own write or, for a start that takes a lane, the store branch's.
function isSave(call) { return call === ORDER[0] || call === 'PATCH repos/acme/state-store/git/refs/heads/main'; }
for (const inTurn of [false, true]) test(`the writes of a save keep their order: the document, the two pages, then the handover file (${inTurn ? 'in turn' : 'joined'})`, () => {
  const fx = fixture();
  const seen = timed(fx, undefined, { inTurn });
  update(fx);
  assert.deepEqual(seen.calls.filter(call => /^(?:PUT|PATCH) /.test(call)), ORDER);
});

// A check that stands right before a write is read right before it. What it guards against is let in after every call from the
// save to that write: only one that lands after the very last read may be missed, as in turn.
// Where GitHub lists a page's edits late, the pages are read again after a wait, and the privacy with them each time.
const LATE = [['', () => {}], [', the edit list late once', fx => lateEditList(fx, 1)], [', the edit list late twice', fx => lateEditList(fx, 2)], [', the edit list never there', fx => lateEditList(fx, Infinity)],
  [', the edit list late and its re-read refused', fx => { lateEditList(fx, 1); let reads = 0; fx.github.intercept(call => (String(call.body?.query || '').includes('userContentEdits') && (reads += 1) > 1 ? { status: 502, json: { message: 'bad' } } : undefined)); }]];
const GUARDS = [
  ['a takeover', 'the first page edit', `PATCH repos/acme/app/issues/${TASK}`, fx => takeover(fx), seen => edited(seen.calls) === 0, LATE.slice(0, 1)],
  ['the store turning public', 'the handover file', ORDER[3], fx => { fx.github.repos.set('acme/state-store', { ...fx.github.repos.get('acme/state-store'), private: false }); }, seen => count(seen.calls, ORDER[3]) === 0, LATE],
];
for (const [what, write, sent, act, held, boards] of GUARDS) for (const [meanwhile, setUp] of boards) for (const inTurn of [false, true]) for (const argv of [['update'], ['assign', '--assignment', 'g1-424-a', '--role', 'G1']]) {
  test(`break list: a check right before a write | ${what} after each call before ${write}, ${argv[0]}${meanwhile} (${inTurn ? 'in turn' : 'joined'})`, () => {
    const run = fx => fx.run([argv[0], '--issue', String(TASK), ...(argv[0] === 'update' ? ['--patch', fx.patch(PATCH)] : argv.slice(1))]);
    const plain = fixture(); setUp(plain); const order = timed(plain, undefined, { inTurn }); run(plain);
    // The last one: a page that could not be proved is marked in the task's document, and the file goes out after that.
    const [from, to] = [order.calls.findIndex(isSave) + 1, order.calls.lastIndexOf(sent)];
    assert.ok(from > 0 && to > from, order.calls.join('\n'));
    const missed = [];
    for (let at = from; at <= to; at += 1) {
      const fx = fixture(); setUp(fx);
      const seen = timed(fx, undefined, { inTurn, after: (_, n) => { if (n === at) act(fx); } });
      run(fx);
      if (!held(seen)) missed.push(at);
    }
    assert.deepEqual(missed, [to], order.calls.slice(from - 1, to + 1).join('\n'));
  });
}

test('a file drawn before a page was marked in the task document is drawn again from the marked one', () => {
  const fx = fixture();
  const seen = timed(fx);
  fx.github.intercept(call => (call.method === 'PATCH' && call.path.endsWith(`/${PARENT}`) ? { status: 429, json: { message: 'secondary rate limit' } } : undefined));
  assert.equal(update(fx).handover.outcome, 'WRITTEN');
  const last = seen.calls.findLastIndex(isSave);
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
  ['the file is said written once it read back', 'the task and its comments cannot be read in one request', fx => { fx.github.taskFactsRefused = true; }, /^WRITTEN pages DONE DONE file WRITTEN$/, '1 save, 2 pages, 1 file'],
  ['the file is said written once it read back', 'the read of its task fails', fx => fx.github.intercept(call => (String(call.body?.query || '').includes('taskFacts') || (call.method === 'GET' && call.path === `repos/acme/app/issues/${TASK}`) ? { status: 502, json: { message: 'bad' } } : undefined)), /^WRITTEN pages DONE DONE file FAILED/, '1 save, 2 pages, 0 file'],
];
for (const [place, input, setUp, right, went] of SAVE_ROWS) {
  for (const inTurn of [false, true]) test(`break list: ${place} | ${input} (${inTurn ? 'in turn' : 'joined'})`, () => {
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

// The file reads the task and its comments in one request. Where that request cannot prove them, it reads them over REST: the file is
// the same as one drawn from REST alone. [input, set up, the decisions the file lists].
const says = (fx, id, more = {}) => fx.github.addComment(TASK, { body: `${id === 901 ? 'SCOPE' : 'PLAN'}\n---\nINT-TK421-${id} Decision ${id}.`, ...more });
const facts = (fx, answer) => fx.github.intercept((call, github) => (String(call.body?.query || '').includes('query taskFacts') ? answer(call, github) : undefined));
const altered = change => fx => { says(fx, 901); says(fx, 902); facts(fx, (call, github) => { const said = github.route(call.method, call.path, call.body); change(said.json.data.repository[`t${TASK}`]); return said; }); };
const FACT_ROWS = [
  ['two decisions', fx => { says(fx, 901); says(fx, 902); }, [901, 902]],
  ['a decision before two hundred other comments', fx => { says(fx, 901); for (let at = 0; at < 205; at += 1) fx.github.addComment(TASK, { body: `Note ${at}` }); }, [901]],
  ['the same, and the earlier comments cannot be read back', fx => { says(fx, 901); for (let at = 0; at < 205; at += 1) fx.github.addComment(TASK, { body: `Note ${at}` }); facts(fx, call => (call.body.variables.before ? { status: 502, json: { message: 'bad' } } : undefined)); }, [901]],
  ['one by somebody who cannot write here', fx => { says(fx, 901); says(fx, 902, { login: 'stranger', association: 'NONE' }); }, [901]],
  ['one by an account that is gone', fx => { says(fx, 901); says(fx, 902, { login: 'ghost', association: 'NONE' }); }, [901]],
  ['fewer comments than the count says', altered(task => { task.comments.nodes.pop(); }), [901, 902]],
  ['a comment without its text', altered(task => { task.comments.nodes[0].body = null; }), [901, 902]],
  ['whether earlier comments are there is not said', altered(task => { delete task.comments.pageInfo.hasPreviousPage; }), [901, 902]],
  ['another task\'s facts', altered(task => { task.number = 999; }), [901, 902]],
  ['no title', altered(task => { task.title = null; }), [901, 902]],
  ['a state of another name', altered(task => { task.state = 'LOCKED'; }), [901, 902]],
  ['its parent without a repository', altered(task => { task.parent.repository = null; }), [901, 902]],
];
for (const [input, setUp, right] of FACT_ROWS) test(`break list: the task's facts in one request | ${input}`, () => {
  const [joined, alone] = [false, true].map(refused => {
    const fx = fixture(); setUp(fx);
    if (refused) facts(fx, () => ({ status: 502, json: { message: 'bad' } }));
    timed(fx);
    assert.equal(update(fx).handover.outcome, 'WRITTEN');
    return String(fx.github.files.get(`state/acme/app/${FILE}`)?.text ?? fx.github.files.get(`state/acme/app/${FILE}`)).replace(/^- Last updated: .*$/m, '');
  });
  assert.equal(joined, alone);
  assert.deepEqual([...joined.matchAll(/INT-TK421-(\d+) Decision/g)].map(match => Number(match[1])).sort(), right);
});

// The board a start is judged on is the newest one: with one lane, another task's start that lands before the check's own
// read of the branch (the second one) is seen.
const board = call => call.path === 'graphql' && String(call.body?.query || '').includes('stateSnapshot');
const branch = call => call.path.includes('/branches/');
const fails = () => ({ status: 502, json: { message: 'bad' } });
function assignOther(fx) {
  fx.store.mutate('child', LIVE, { writer: controller, parentDoc: fx.parent(), change: doc => state.assignGate(doc, { slice: null, assignment: 'g1-423-b', role: 'G1', supersede: false, reason: null, now: new Date(fx.github.clock).toISOString(), forPr: null, seen: [] }) });
}
const START_ROWS = [
  ['nothing moved', () => () => undefined, 'WRITTEN', 1],
  ['another controller filled the last lane meanwhile', fx => once(branch, () => { assignOther(fx); }), 'LANE_CAP', 1],
  ['the board read fails once', () => once(board, fails), 'WRITTEN', 1],
  ['the branch read fails once', () => once(branch, fails), 'WRITTEN', 1],
  ['the branch read keeps failing', () => call => (branch(call) ? fails() : undefined), 'GH_FAILED', 0],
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
