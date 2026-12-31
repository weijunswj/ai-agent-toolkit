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
