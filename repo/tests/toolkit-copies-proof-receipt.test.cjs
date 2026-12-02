'use strict';

// The copy proof's receipts (toolkit-copies-receipt.cjs): a proof stores one, keyed on the commits it
// proved and the Toolkit checkout that rendered them, and a later proof of exactly those commits reads
// it instead of rendering again, so `--land-refresh` and the merge hold agree on one head (#827).
// Every other receipt is ignored and the proof renders in full: another head, merge base, branch,
// repository, renderer or named Toolkit commit, one over 24 hours old or dated ahead, and any file or
// entry the default-deny reader cannot read exactly. A proof that fails or holds stores nothing.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const hostile = require('./support/hostile-inputs.cjs');
const realRefresh = require('../scripts/toolkit-cloud-workflows-refresh.cjs');
const { ProofReceipts, SCHEMA, MAX_AGE_MS } = require('../scripts/toolkit-copies-receipt.cjs');
const { bindingFor, context, git } = require('./support/refresh-proof-fixture.cjs');

// The refresh module with its render counted, so a test can tell a receipt from a render. Every head
// here has the same merge base and names the same Toolkit commit, so they share one render (`cache`),
// worked out once per fixture to keep the file quick.
function counted(cache) {
  const renders = { count: 0 };
  const module = { ...realRefresh, changes: (...args) => { renders.count += 1; return (cache.value ??= realRefresh.changes(...args)); } };
  return { module, renders };
}

function build(t) {
  const ctx = context(t);
  ctx.head = ctx.refreshHead();
  ctx.clock = { now: Date.now() };
  ctx.render = {};
  ctx.receipts = new ProofReceipts({ registryOptions: ctx.registryOptions, now: () => ctx.clock.now });
  ctx.prove = (head = ctx.head, extra = {}) => {
    const { module, renders } = counted(ctx.render);
    const result = ctx.proof({ receipts: ctx.receipts, refresh: module, ...extra }).prove(ctx.main, head);
    return { result, rendered: renders.count };
  };
  ctx.stored = () => JSON.parse(fs.readFileSync(ctx.receipts.file, 'utf8'));
  ctx.write = data => fs.writeFileSync(ctx.receipts.file, typeof data === 'string' ? data : JSON.stringify(data));
  return ctx;
}

// One fixture for the file (each git call is slow on Windows), with no receipt, the clock at now and a
// fresh binding read at the start of each test.
const cleanups = [];
test.after(() => { for (const clean of cleanups) clean(); });
let shared = null;
function setup() {
  shared ??= build({ after: clean => cleanups.push(clean) });
  fs.rmSync(shared.receipts.file, { recursive: true, force: true });
  shared.clock.now = Date.now();
  shared.merged();
  return shared;
}

test('a proof stores its receipt; the same commits are then proved from it without a render', () => {
  const ctx = setup();
  const first = ctx.prove();
  assert.equal(first.result.proved, true, first.result.reason);
  assert.equal(first.rendered, 1);
  const [receipt] = ctx.stored().receipts;
  assert.equal(ctx.stored().schema, SCHEMA);
  assert.deepEqual(Object.keys(receipt).sort(), ['branch', 'files', 'head', 'merge_base', 'proved_at', 'renderer', 'repository', 'toolkit_commit']);
  assert.equal(receipt.head, ctx.head);
  assert.equal(receipt.merge_base, ctx.main);
  assert.equal(receipt.toolkit_commit, ctx.toolkit.main);
  assert.equal(receipt.renderer, git(ctx.toolkit.dir, ['rev-parse', 'HEAD']));
  const second = ctx.prove();
  assert.equal(second.result.proved, true);
  assert.equal(second.result.receipt, true);
  assert.equal(second.rendered, 0, 'proved from the receipt');
  assert.deepEqual(second.result.files, first.result.files);
  assert.equal(second.result.commit, first.result.commit);
  // With no time left a receipt still proves: it is the step a deadline cannot starve.
  const late = ctx.proof({ receipts: ctx.receipts }).prove(ctx.main, ctx.head, { deadline: globalThis.performance.now() - 1 });
  assert.equal(late.proved, true);
  // Without a receipt store the same proof renders, as before.
  assert.equal(ctx.prove(ctx.head, { receipts: null }).rendered, 1);
});

test('closure matrix: a receipt for anything but these exact commits and renderer is ignored and the proof renders', () => {
  const ctx = setup();
  assert.equal(ctx.prove().result.proved, true);
  const good = ctx.stored();
  const [receipt] = good.receipts;
  const other = 'e'.repeat(40);
  const rows = [
    // [row, what, receipt change]
    ['other head', { head: other }],
    ['other merge base', { merge_base: other }],
    ['other renderer HEAD', { renderer: other }],
    ['other default branch', { branch: 'develop' }],
    ['other repository', { repository: 'owner/b' }],
    ['another Toolkit commit than the head names', { toolkit_commit: other }],
    ['fewer files than the pull request changes', { files: receipt.files.slice(1) }],
    ['a file the pull request does not change', { files: [...receipt.files.slice(1), 'README.md'] }],
    ['24 hours old', { proved_at: new Date(ctx.clock.now - MAX_AGE_MS).toISOString() }],
    ['dated ahead of now', { proved_at: new Date(ctx.clock.now + 60000).toISOString() }],
    ['a date in another form', { proved_at: new Date(ctx.clock.now).toUTCString() }],
    ['an upper-case commit', { head: receipt.head.toUpperCase() }],
    ['a short commit', { head: receipt.head.slice(0, 12) }],
    ['a path with ..', { files: [...receipt.files.slice(1), '.github/../x.yml'] }],
    ['a path from the root', { files: [...receipt.files.slice(1), '/etc/x.yml'] }],
    ['a file listed twice', { files: [...receipt.files, receipt.files[0]] }],
    ['no files', { files: [] }],
    ['files not a list', { files: receipt.files.join(',') }],
    ['an extra key', { proved_by: 'agent' }],
    ['a missing key', { renderer: undefined }],
  ];
  for (const [what, change] of rows) {
    ctx.write({ ...good, receipts: [{ ...receipt, ...change }] });
    const { result, rendered } = ctx.prove(ctx.head, { receipts: new ProofReceipts({ registryOptions: ctx.registryOptions, now: () => ctx.clock.now }) });
    assert.equal(rendered, 1, `${what}: rendered`);
    assert.equal(result.proved, true, `${what}: ${result.reason}`);
    assert.equal(result.receipt, undefined, what);
  }
  // A receipt read over 24 hours after it was written is ignored by the clock too.
  ctx.write(good);
  ctx.clock.now += MAX_AGE_MS;
  assert.equal(ctx.prove().rendered, 1, 'expired');
});

test('a whole receipt file the reader cannot read exactly counts as none', () => {
  const ctx = setup();
  assert.equal(ctx.prove().result.proved, true);
  const good = ctx.stored();
  const files = [
    ['not JSON', '{'],
    ['another schema', { ...good, schema: 'toolkit.refresh-proof-receipts.v2' }],
    ['an extra top-level key', { ...good, note: 'x' }],
    ['receipts not a list', { ...good, receipts: good.receipts[0] }],
    ['more receipts than are kept', { ...good, receipts: Array.from({ length: 33 }, () => good.receipts[0]) }],
    ['a list at the top', [good]],
    ['too large', `${JSON.stringify(good)}${' '.repeat(256 * 1024)}`],
  ];
  for (const [what, data] of files) {
    ctx.write(data);
    assert.equal(ctx.prove().rendered, 1, what);
  }
  // A folder where the file should be is no receipt either, and the proof still proves.
  fs.rmSync(ctx.receipts.file, { force: true });
  fs.mkdirSync(ctx.receipts.file);
  const blocked = ctx.prove();
  assert.equal(blocked.result.proved, true);
  assert.equal(blocked.rendered, 1);
  // Hostile text in the file: never a receipt.
  fs.rmSync(ctx.receipts.file, { recursive: true, force: true });
  hostile.expectDefaultDeny(assert, text => { ctx.write(text); return ctx.receipts.find({ repository: 'owner/a', branch: 'main', merge_base: ctx.main, head: ctx.head, renderer: good.receipts[0].renderer }) !== null; }, hostile.shapes);
});

test('a proof that fails or holds stores nothing, and a fixed head keeps its own receipt beside others', () => {
  const ctx = setup();
  const edited = ctx.refreshHead({ change: repo => fs.appendFileSync(path.join(repo, '.github', 'workflows', 'toolkit-programme-sweep.yml'), ' ') });
  const failed = ctx.prove(edited);
  assert.equal(failed.result.proved, false);
  assert.equal(fs.existsSync(ctx.receipts.file), false, 'no receipt for a failed proof');
  const late = ctx.proof({ receipts: ctx.receipts }).prove(ctx.main, ctx.head, { deadline: globalThis.performance.now() - 1 });
  assert.equal(late.proved, false);
  assert.equal(late.hold, true);
  assert.equal(fs.existsSync(ctx.receipts.file), false, 'no receipt for a proof that ran out of time');
  // Two heads, two receipts; proving one again keeps one receipt for it.
  const second = ctx.refreshHead({ text: `${realRefresh.TITLE}\n\nToolkit commit: ${ctx.toolkit.main}` });
  assert.equal(ctx.prove().result.proved, true);
  assert.equal(ctx.prove(second).result.proved, true);
  assert.equal(ctx.prove().rendered, 0);
  assert.equal(ctx.prove(second).rendered, 0);
  assert.deepEqual(ctx.stored().receipts.map(entry => entry.head).sort(), [ctx.head, second].sort());
  // The governed state still decides first: a binding read over a day ago proves nothing, receipt or not.
  ctx.merged(bindingFor(), { ageMs: 25 * 60 * 60 * 1000 });
  assert.equal(ctx.prove().result.proved, false);
});
