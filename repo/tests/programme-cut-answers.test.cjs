'use strict';

// A stored file whose answer from GitHub came back incomplete (#2366 row 150): `gh api` output that was cut off is no JSON, so the answer
// holds neither the text nor the blob id, with status 200. It is read once more and is then a failed read, never a word about the file.
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const SCRIPTS = path.join(ROOT, 'skills/github-program-reconciler/scripts');
const { GitHubTransport, sha256 } = require(path.join(SCRIPTS, 'programme-state.cjs'));
const { OrderQueue, RESULT_SCHEMA } = require(path.join(SCRIPTS, 'programme-order-queue.cjs'));
const { fixture } = require('./support/programme-net-fixture.cjs');

const FILE = 'state/acme/app/issue-30.json', INCOMPLETE = /came back incomplete twice.*run the same command again/;
// What the real transport hands on of an answer cut off half way.
const cutOff = json => { const text = JSON.stringify(json); return GitHubTransport.parse(`HTTP/2.0 200 OK\r\nContent-Type: application/json\r\n\r\n${text.slice(0, Math.floor(text.length / 2))}`); };
const cutText = json => ({ status: 200, json: { ...json, size: Buffer.from(json.content, 'base64').length, content: json.content.slice(0, 80) } });
const empty = () => ({ status: 200, json: null });
const whole = json => ({ status: 200, json: { ...json, size: Buffer.from(json.content, 'base64').length } });
// GitHub's answers for the file `name`, one per read: `shapes` in order, the last one again and again. Returns how often it was read.
function answers(github, name, shapes) {
  const reads = { count: 0 };
  github.intercept(call => {
    if (call.method !== 'GET' || !call.path.includes(`/contents/${name}`)) return null;
    const answer = github.route(call.method, call.path, call.body);
    if (answer.status !== 200) return answer;
    reads.count += 1;
    return shapes[Math.min(reads.count, shapes.length) - 1](answer.json);
  });
  return reads;
}
const task = () => fixture([{ issue: 30 }]);
const show = fx => fx.run(['show', '--issue', '30'], { writer: false });

for (const [what, shape] of [['cut off on its way', cutOff], ['with a text cut off', cutText], ['with nothing in it', empty]]) {
  test(`#2366 row 150: an answer ${what} is read once more, and the command goes on`, () => {
    const fx = task(), reads = answers(fx.github, FILE, [shape, whole]), { error, result } = show(fx);
    assert.equal(error, null, error?.message);
    assert.ok(result);
    assert.equal(reads.count, 2);
  });
  test(`#2366 row 150: an answer ${what} twice is a failed read that a retry settles, and says nothing of the file`, () => {
    const fx = task(), reads = answers(fx.github, FILE, [shape, shape, whole]), { error } = show(fx);
    assert.equal(error?.code, 'GH_FAILED', error?.message);
    assert.match(error.message, INCOMPLETE);
    assert.doesNotMatch(error.message, /too large|not valid JSON/);
    assert.equal(reads.count, 2);
    assert.equal(show(fx).error, null, 'the same command again');
  });
}

// What the file itself is like still shows, each at the first read.
test('a file that is really damaged still says so', () => {
  const fx = task(), text = '{"schema": "toolkit.pro';
  const reads = answers(fx.github, FILE, [json => whole({ ...json, content: Buffer.from(text).toString('base64') })]), { error } = show(fx);
  assert.deepEqual([error?.code, reads.count], ['STATE_INVALID', 1]);
  assert.match(error.message, /is not valid JSON/);
});
test('"too large" is said of a file whose size says so, and of no other', () => {
  const sized = size => json => ({ status: 200, json: { size, encoding: 'none', content: '', name: json.name } });
  const large = task(), read = answers(large.github, FILE, [sized(3 * 1024 * 1024)]), { error } = show(large);
  assert.deepEqual([error?.code, read.count], ['STATE_INVALID', 1]);
  assert.match(error.message, /is too large to read/);
  const small = task(); answers(small.github, FILE, [sized(311 * 1024)]);
  assert.match(show(small).error?.message ?? 'nothing was said', INCOMPLETE);
});
test('a file that is not there is none, at the first read', () => {
  const fx = task(), before = fx.github.calls.length;
  assert.deepEqual(fx.store.read('child', 99), { doc: null, sha: null });
  assert.equal(fx.github.calls.length - before, 1);
});

// The other readers of a stored file that took what is missing for a cause.
test('#2366 row 150: a saved page copy whose answer came back incomplete is never "no copy"', () => {
  const fx = task(), page = 'A page as it stood.\n';
  fx.store.savePageCopy(30, page);
  answers(fx.github, 'state/acme/app/page-copies/', [cutOff]);
  assert.throws(() => fx.store.readPageCopy(30, sha256(page)), { code: 'GH_FAILED', message: INCOMPLETE });
});
// An order in the queue of the cloud sweep. `ran` counts the runs of the order itself.
function queued(file) {
  const fx = task(), at = 'state/acme/app/orders/', name = 'order-9.json', ran = { count: 0 };
  fx.github.putFile(`${at}pending/${name}`, { order_id: 'order-9', words: 'x'.repeat(200) });
  const queue = () => new OrderQueue({ store: fx.store, session: 'cloud-1', runId: '1', now: () => new Date(fx.github.clock).toISOString(), runOrder: () => { ran.count += 1; return { outcome: 'DONE', digest: 'd', results: [] }; } }).run();
  if (file) fx.github.putFile(`${at}${file}/${name}`, { schema: RESULT_SCHEMA, order_id: 'order-9', mode: 'apply', outcome: 'DONE', queued_by: null });
  return { fx, at, name, ran, queue };
}
for (const [what, shape] of [['cut off on its way', cutOff], ['with a text cut off', cutText]]) test(`#2366 row 150: an order whose answer came back ${what} is never refused; the next run takes it`, () => {
  const { fx, at, name, ran, queue } = queued(null);
  answers(fx.github, `${at}pending/${name}`, [shape, shape, whole]);
  const first = queue();
  assert.deepEqual([first.refused, first.retrying, first.results[0].code, ran.count], [0, 1, 'GH_FAILED', 0]);
  assert.deepEqual([queue().done, ran.count], [1, 1]);
});
test('#2366 row 150: an order whose filed result came back incomplete does not run a second time', () => {
  const { fx, at, name, ran, queue } = queued(null);
  // The first run files the result and cannot take the order off the queue.
  let refuse = true;
  fx.github.intercept(call => { if (refuse && call.method === 'DELETE') { refuse = false; return { status: 502, json: {} }; } return null; });
  assert.deepEqual([queue().retrying, ran.count], [1, 1]);
  const reads = answers(fx.github, `${at}done/${name}`, [cutOff, cutOff, whole]);
  assert.deepEqual([queue().retrying, ran.count], [1, 1], 'it waits');
  assert.deepEqual([queue().done, ran.count, reads.count], [1, 1, 3]);
});

test('#2366 row 150: a page copy that GitHub leaves out for its size is read by its blob id, and is never "no copy"', () => {
  const fx = task(), page = 'A page as it stood.\n', { digest } = fx.store.savePageCopy(30, page);
  answers(fx.github, `state/acme/app/page-copies/issue-30/${digest}`, [json => ({ status: 200, json: { ...json, size: 3 * 1024 * 1024, encoding: 'none', content: '' } })]);
  assert.equal(fx.store.readPageCopy(30, digest), page);
});
// The whole state in one answer of GitHub, with neither the text nor the blob id of one file.
test('#2366 row 150: a state file without text and blob id among all of them is a failed read, not a damaged file', () => {
  const fx = task();
  fx.github.intercept(call => {
    if (call.path !== 'graphql' || !call.body.query.includes('stateSnapshot')) return null;
    const answer = fx.github.route(call.method, call.path, call.body);
    for (const entry of answer.json.data.repository.snapshot.entries) if (entry.name === 'issue-30.json') Object.assign(entry, { oid: null, object: null });
    return answer;
  });
  const { error } = fx.store.readSnapshot().documents.get('child:30');
  assert.equal(error?.code, 'GH_FAILED');
  assert.doesNotMatch(error.message, /in full|not valid JSON|too large/);
});

// ---- Break list ----

// Each place where a reader takes an answer for the file, for no file, or for a result: four answers that come close, with the right word on each.
const gone = () => ({ status: 404, json: { message: 'Not Found' } }), bad = status => () => ({ status, json: { message: 'bad' } }), noText = size => json => ({ status: 200, json: { ...json, size, encoding: 'none', content: '' } });
const text = words => json => whole({ ...json, content: Buffer.from(words).toString('base64') }), LARGE = 3 * 1024 * 1024, blobsOf = (fx, shapes) => { let nth = 0; fx.github.intercept(call => (/\/git\/blobs\//.test(call.path) ? shapes[Math.min(nth += 1, shapes.length) - 1](fx.github.route(call.method, call.path, call.body).json) : null)); };
const READS = {
  // The answer is whole, so what it says is the file's own.
  'whole, and the file is empty': [[text('')], /is not valid JSON/],
  'whole at the second read, and the file is damaged': [[cutOff, text('{"schema": ')], /is not valid JSON/],
  'whole, and another file\'s text': [[text('{"schema":"x"}')], /state document is invalid/],
  'cut off, and the second read is refused': [[cutOff, bad(502)], /502/],
  // GitHub leaves the text out for the size.
  'no text for its size, and its blob is cut off once': [[noText(LARGE)], null, [cutOff, whole]],
  'no text for its size, and its blob is cut off twice': [[noText(LARGE)], INCOMPLETE, [cutText, cutText]],
  'no text, but a size that is no reason for it': [[noText(311 * 1024)], INCOMPLETE],
  'no text for its size, and its blob is refused': [[noText(LARGE)], /502/, [bad(502)]],
  // The size is missing, so nothing says that the text is whole.
  'a text without its size': [[json => ({ status: 200, json: { ...json, size: undefined, content: json.content.slice(0, 80) } })], INCOMPLETE],
  // No file is said of a 404 alone.
  'refused for this account': [[bad(403)], /403/],
  'an answer that is no answer': [[() => ({ status: 200, json: [] })], INCOMPLETE],
  'a text in another encoding': [[json => ({ status: 200, json: { ...json, encoding: 'utf-8', size: 10 } })], INCOMPLETE],
};
for (const [what, [shapes, says, blobs]] of Object.entries(READS)) test(`break list | a state file, ${what}`, () => {
  const fx = task();
  if (blobs) blobsOf(fx, blobs);
  answers(fx.github, FILE, shapes);
  const { error } = show(fx);
  if (says) assert.match(error?.message ?? 'nothing was said', says); else assert.equal(error, null, error?.message);
});
// An order that waits, by the answers for its own file: how often it ran in two passes of the sweep, and how often it was refused.
const ORDERS = {
  'cut off once': [[cutOff, whole], 1, 0], 'no text, but a size that is no reason for it, then whole': [[noText(900), noText(900), whole], 1, 0],
  'refused by GitHub, then whole': [[bad(502), whole], 1, 0], 'cut off once, and really too large': [[cutOff, noText(LARGE)], 0, 1],
};
for (const [what, [shapes, runs, refusals]] of Object.entries(ORDERS)) test(`break list | an order in the queue, ${what}`, () => {
  const { fx, at, name, ran, queue } = queued(null);
  answers(fx.github, `${at}pending/${name}`, shapes);
  const passes = [queue(), queue()];
  assert.deepEqual([ran.count, passes.reduce((sum, pass) => sum + pass.refused, 0)], [runs, refusals]);
});
// Its filed result, by the answers for that file in the pass after a run that could not take the order off the queue: it never runs again.
const RESULTS = { 'cut off once': [cutOff, whole], 'a text cut off twice': [cutText, cutText, whole], 'refused by GitHub': [bad(502), whole], 'no text, but a size that is no reason for it': [noText(400), noText(400), whole] };
for (const [what, shapes] of Object.entries(RESULTS)) test(`break list | the result of an order that ran, ${what}`, () => {
  const { fx, at, name, ran, queue } = queued(null);
  let refuse = true;
  fx.github.intercept(call => { if (refuse && call.method === 'DELETE') { refuse = false; return { status: 502, json: {} }; } return null; });
  queue();
  answers(fx.github, `${at}done/${name}`, shapes);
  queue(); queue();
  assert.equal(ran.count, 1);
});
