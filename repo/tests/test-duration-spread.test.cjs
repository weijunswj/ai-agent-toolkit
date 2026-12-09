'use strict';

// Each test file's CI time limit rests on a recorded measurement of recent CI runs: the recorded
// 99th percentile of every file sits under its limit, so the duration check does not fail changes
// that touch no slow code. These tests hold the real record to that, and prove the measurement keeps
// only passing shards, raises a budget only for a file whose 99th percentile reaches it (with the
// measurement as its reason) and removes such a raise once the file is back under.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const shards = require('../scripts/ci-test-shards.cjs');
const spread = require('../scripts/measure-test-spread.cjs');

const A = 'repo/tests/a.test.cjs';
const B = 'repo/tests/b.test.cjs';
const BUDGETS = Object.freeze({ seconds_per_file: { linux: 120, windows: 120 }, raised: {} });

function sink() {
  const chunks = [];
  return { write: (chunk) => { chunks.push(String(chunk)); return true; }, text: () => chunks.join('') };
}

function summary(system, times, extra = {}) {
  return { schema: shards.SUMMARY_SCHEMA, system, exit_code: 0, shard: `${system}-1`, run_attempt: 1, run_id: '1', files: Object.entries(times).map(([file, seconds]) => ({ file, seconds })), missing: [], ...extra };
}

function record(files) {
  return { schema: spread.SPREAD_SCHEMA, measured: { from: '2026-12-02', to: '2026-12-09', runs: 3, summaries: 9 }, columns: [...spread.COLUMNS], files: { linux: {}, windows: {}, ...files } };
}

test('the recorded measurement puts every file\'s 99th percentile under its time limit', () => {
  const recorded = spread.loadSpread();
  assert.equal(recorded.schema, spread.SPREAD_SCHEMA);
  assert.deepEqual(recorded.columns, spread.COLUMNS);
  assert.match(recorded.measured.from, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(recorded.measured.summaries > 0 && recorded.measured.runs > 0, 'the record names what it measured');
  const budgets = shards.loadManifest().budgets;
  for (const system of shards.SYSTEMS) {
    assert.ok(Object.keys(recorded.files[system]).length > 0, `${system} has measured files`);
    assert.ok(budgets.seconds_per_file[system] > 0, `${system} has a per-file budget`);
  }
  assert.deepEqual(spread.spreadErrors(budgets, recorded), []);
  // A raise the measurement wrote names it; every other raise keeps its own recorded reason.
  for (const [key, raise] of Object.entries(budgets.raised || {})) {
    if (!raise.reason.startsWith(spread.RAISE_REASON_PREFIX)) continue;
    assert.ok(raise.reason.includes(spread.SPREAD_REL), `${key} names the measurement`);
    const [system, ...file] = key.split(':');
    assert.ok(recorded.files[system][file.join(':')], `${key} is a measured file`);
  }
});

test('the spread counts every passing shard summary once per file and leaves out failing shards and removed files', () => {
  const summaries = [];
  for (let index = 1; index <= 100; index += 1) summaries.push(summary('windows', { [A]: index, 'repo/tests/gone.test.cjs': 999 }));
  summaries.push(summary('windows', { [A]: 500 }, { exit_code: 1 }));
  summaries.push(summary('linux', { [A]: 2.04, [B]: 7 }), summary('linux', { [A]: 3 }));
  const result = spread.spreadFromSummaries(summaries, [A, B]);
  assert.equal(result.summaries, 102, 'the failing shard is not counted');
  // Nearest rank: the 50th and 99th of 100 samples; the failing shard's 500 s is not among them.
  assert.deepEqual(result.files.windows, { [A]: [100, 50, 99, 100] });
  assert.deepEqual(result.files.linux, { [A]: [2, 2, 3, 3], [B]: [1, 7, 7, 7] });
  assert.throws(() => spread.spreadFromSummaries([{ schema: 'other' }], [A]), /is not a toolkit-test-summary\/v1 file/);
});

test('a 99th percentile at or over its limit is an error; under it, or under a raised limit, is not', () => {
  const at = record({ windows: { [A]: [50, 60, 120, 130] } });
  assert.match(spread.spreadErrors(BUDGETS, at)[0], /^windows: repo\/tests\/a\.test\.cjs has a measured p99 of 120 s, not under its 120 s limit;/);
  assert.equal(spread.spreadErrors(BUDGETS, record({ windows: { [A]: [50, 60, 135, 140] } })).length, 1);
  assert.deepEqual(spread.spreadErrors(BUDGETS, record({ windows: { [A]: [50, 60, 119.9, 130] } })), []);
  const raised = { ...BUDGETS, raised: { [`windows:${A}`]: { seconds: 150, reason: 'a reason recorded by hand' } } };
  assert.deepEqual(spread.spreadErrors(raised, at), []);
  // A system with no budget has no limit to check.
  assert.deepEqual(spread.spreadErrors({ seconds_per_file: { linux: 120 } }, at), []);
});

test('a file whose 99th percentile reaches the budget gets a raise just above it naming the measurement; a measured raise goes once it is back under', () => {
  const measured = record({ windows: { [A]: [80, 70, 121.3, 140], [B]: [80, 20, 30, 35] }, linux: { [A]: [80, 50, 90, 100] } });
  const plan = spread.planBudgets(BUDGETS, measured);
  assert.deepEqual(plan.budgets.raised, { [`windows:${A}`]: { seconds: 140, reason: `measured p99 121.3 s over 80 passing CI shard runs, 2026-12-02 to 2026-12-09 (${spread.SPREAD_REL})` } });
  assert.deepEqual(plan.changes, [`windows: ${A} has a measured p99 of 121.3 s, at or over the 120 s per-file budget; raised to 140 s`]);
  assert.deepEqual(spread.spreadErrors(plan.budgets, measured), []);
  assert.deepEqual(BUDGETS.raised, {}, 'the input budgets are not changed');

  const back = record({ windows: { [A]: [80, 50, 100, 110] } });
  const again = spread.planBudgets(plan.budgets, back);
  assert.deepEqual(again.budgets.raised, {});
  assert.deepEqual(again.changes, [`windows: ${A} has a measured p99 of 100 s, under the 120 s per-file budget again; its measured raise is removed`]);

  // A raise written by hand stays while it is above the measured 99th percentile, and is replaced by
  // a measured one when the measurement reaches it.
  const hand = { ...BUDGETS, raised: { [`windows:${A}`]: { seconds: 180, reason: 'until it is split by area' } } };
  assert.deepEqual(spread.planBudgets(hand, back).budgets.raised, hand.raised);
  assert.deepEqual(spread.planBudgets(hand, measured).budgets.raised, hand.raised);
  const reached = spread.planBudgets(hand, record({ windows: { [A]: [80, 150, 185, 190] } }));
  assert.equal(reached.budgets.raised[`windows:${A}`].seconds, 210);
  assert.match(reached.budgets.raised[`windows:${A}`].reason, /^measured p99 185 s over 80 passing CI shard runs/);
});

test('a measured raise for a file the new measurement no longer has (split, renamed or removed) goes; a raise written by hand stays', () => {
  const gone = 'repo/tests/gone.test.cjs';
  const budgets = { ...BUDGETS, raised: {
    [`windows:${gone}`]: { seconds: 150, reason: `measured p99 128.1 s over 80 passing CI shard runs, 2026-12-02 to 2026-12-09 (${spread.SPREAD_REL})` },
    [`linux:${gone}`]: { seconds: 150, reason: 'until it is split by area' },
  } };
  const plan = spread.planBudgets(budgets, record({ windows: { [A]: [80, 50, 100, 110] } }));
  assert.deepEqual(plan.budgets.raised, { [`linux:${gone}`]: budgets.raised[`linux:${gone}`] });
  assert.deepEqual(plan.changes, [`windows: ${gone} is not in this measurement (split, renamed, removed or never in a passing shard); its measured raise is removed`]);
});

// A temporary checkout with two test files, the shard manifest and a kept download folder.
function checkout(t, times) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'test-spread-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'repo', 'tests'), { recursive: true });
  for (const file of [A, B]) fs.writeFileSync(path.join(root, ...file.split('/')), '');
  fs.mkdirSync(path.join(root, 'repo', 'contracts', 'ci'), { recursive: true });
  const manifest = { schema: 'toolkit-test-shards/v1', budgets: BUDGETS, durations_seconds: {} };
  fs.writeFileSync(path.join(root, ...shards.MANIFEST_REL.split('/')), `${JSON.stringify(manifest, null, 2)}\n`);
  const kept = path.join(root, 'kept');
  fs.mkdirSync(path.join(kept, '101'), { recursive: true });
  times.forEach((value, index) => fs.writeFileSync(path.join(kept, '101', `s${index}.json`), JSON.stringify(summary('windows', value))));
  // A run kept from an earlier, longer window is not part of this one.
  fs.mkdirSync(path.join(kept, '100'));
  fs.writeFileSync(path.join(kept, '100', 's.json'), JSON.stringify(summary('windows', { [A]: 999 })));
  fs.writeFileSync(path.join(kept, spread.WINDOW_FILE), JSON.stringify({ run_ids: ['101'], from: '2026-12-02', to: '2026-12-09' }));
  return { root, kept, read: (rel) => JSON.parse(fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8')) };
}

test('measuring a kept download reports without writing, and --write records it and raises the budget it needs', async (t) => {
  const f = checkout(t, [{ [A]: 10, [B]: 125 }, { [A]: 12, [B]: 30 }]);
  const before = fs.readFileSync(path.join(f.root, ...shards.MANIFEST_REL.split('/')), 'utf8');
  let out = sink();
  assert.equal(await spread.main(['--repo-root', f.root, '--from', f.kept], { out, err: sink() }), 0);
  assert.match(out.text(), /^Measured 2 passing shard summaries from 1 Validate run\(s\), 2026-12-02 to 2026-12-09\.$/m);
  assert.match(out.text(), /^- windows: repo\/tests\/b\.test\.cjs has a measured p99 of 125 s, at or over the 120 s per-file budget; raised to 140 s$/m);
  assert.equal(fs.existsSync(path.join(f.root, ...spread.SPREAD_REL.split('/'))), false, 'a report writes nothing');
  assert.equal(fs.readFileSync(path.join(f.root, ...shards.MANIFEST_REL.split('/')), 'utf8'), before);

  out = sink();
  assert.equal(await spread.main(['--repo-root', f.root, '--from', f.kept, '--write'], { out, err: sink() }), 0);
  const written = f.read(spread.SPREAD_REL);
  assert.deepEqual(written.files.windows, { [A]: [2, 10, 12, 12], [B]: [2, 30, 125, 125] });
  assert.deepEqual(written.measured, { from: '2026-12-02', to: '2026-12-09', runs: 1, summaries: 2 });
  assert.equal(f.read(shards.MANIFEST_REL).budgets.raised[`windows:${B}`].seconds, 140);
  assert.deepEqual(spread.spreadErrors(f.read(shards.MANIFEST_REL).budgets, written), []);
  assert.match(out.text(), /Updated repo\/contracts\/ci\/test-duration-spread\.json and the budgets in repo\/contracts\/ci\/test-shards\.json\./);

  // B is then split away: the next --write drops its measured raise, so the record and the budgets
  // agree again (the record test above holds every measured raise to a measured file).
  fs.rmSync(path.join(f.root, ...B.split('/')));
  out = sink();
  assert.equal(await spread.main(['--repo-root', f.root, '--from', f.kept, '--write'], { out, err: sink() }), 0);
  assert.match(out.text(), /^- windows: repo\/tests\/b\.test\.cjs is not in this measurement \(split, renamed, removed or never in a passing shard\); its measured raise is removed$/m);
  assert.deepEqual(f.read(shards.MANIFEST_REL).budgets.raised, {});
  assert.deepEqual(Object.keys(f.read(spread.SPREAD_REL).files.windows), [A]);
});

test('a measurement with no passing shard, or a folder that was never a kept download, is refused', async (t) => {
  const failing = checkout(t, []);
  fs.writeFileSync(path.join(failing.kept, '101', 'only.json'), JSON.stringify(summary('windows', { [A]: 5 }, { exit_code: 1 })));
  let err = sink();
  assert.equal(await spread.main(['--repo-root', failing.root, '--from', failing.kept, '--write'], { out: sink(), err }), 2);
  assert.match(err.text(), /no passing shard summary was found/);
  fs.rmSync(path.join(failing.kept, spread.WINDOW_FILE));
  err = sink();
  assert.equal(await spread.main(['--repo-root', failing.root, '--from', failing.kept], { out: sink(), err }), 2);
  assert.match(err.text(), /has no window\.json; make it with --runs <n> --keep <folder>/);
});

// A stand-in for gh: `run list` gives the runs, `run download` writes each run's summaries into its
// --dir, or fails as `failures` says (a count of broken tries, or 'none' for a run with no summaries).
function fakeGh(runs, failures = {}) {
  const calls = [];
  const gh = async (root, args) => {
    calls.push(args.slice(0, 3).join(' '));
    if (args[1] === 'list') return JSON.stringify(runs.map(({ id, createdAt }) => ({ databaseId: Number(id), createdAt })));
    const id = args[2];
    const dir = args[args.indexOf('--dir') + 1];
    if (failures[id] === 'none') throw new Error('gh run download failed: no valid artifacts found to download');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'half.json'), '{');
    if (failures[id] > 0) { failures[id] -= 1; throw new Error('gh run download failed: TLS handshake timeout'); }
    fs.writeFileSync(path.join(dir, 'half.json'), JSON.stringify(summary('windows', runs.find((run) => run.id === id).times)));
    return '';
  };
  return { gh, calls };
}

test('a download retries a broken run, skips runs with no summaries, keeps the window and never downloads a kept run twice', async (t) => {
  const keep = fs.mkdtempSync(path.join(os.tmpdir(), 'test-spread-keep-'));
  t.after(() => fs.rmSync(keep, { recursive: true, force: true }));
  const runs = [
    { id: '303', createdAt: '2026-12-09T08:00:00Z', times: { [A]: 3 } },
    { id: '302', createdAt: '2026-12-08T08:00:00Z', times: { [A]: 2 } },
    { id: '301', createdAt: '2026-12-07T08:00:00Z', times: { [A]: 1 } },
  ];
  const first = fakeGh(runs, { 302: 1, 301: 'none' });
  const result = await spread.downloadRecent(keep, 3, keep, first.gh);
  assert.deepEqual({ runs: result.runs, from: result.from, to: result.to }, { runs: 2, from: '2026-12-08', to: '2026-12-09' });
  assert.deepEqual(result.summaries.map((value) => value.files[0].seconds).sort(), [2, 3], 'the broken try left nothing behind');
  assert.equal(first.calls.filter((call) => call === 'run download 302').length, 2);
  assert.deepEqual(fs.readdirSync(keep).sort(), ['302', '303', spread.WINDOW_FILE]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(keep, spread.WINDOW_FILE), 'utf8')).run_ids.sort(), ['302', '303']);

  const again = fakeGh(runs, { 301: 'none' });
  await spread.downloadRecent(keep, 3, keep, again.gh);
  assert.deepEqual(again.calls.filter((call) => call.startsWith('run download')), ['run download 301'], 'kept runs are not downloaded again');

  const broken = fakeGh([{ id: '304', createdAt: '2026-12-09T09:00:00Z', times: { [A]: 4 } }], { 304: spread.DOWNLOAD_TRIES });
  await assert.rejects(spread.downloadRecent(keep, 1, keep, broken.gh), /run 304: gh run download failed: TLS handshake timeout \(tried 3 times\)/);
  assert.equal(fs.existsSync(path.join(keep, '304')), false, 'a run that never downloaded is not kept');
  const none = fakeGh(runs.slice(2), { 301: 'none' });
  await assert.rejects(spread.downloadRecent(keep, 1, keep, none.gh), /none of the newest 1 finished validate\.yml runs has shard summaries/);
});

test('a download that gives up hands out no more runs and removes its temporary folder only after every download has stopped', async (t) => {
  // Run 400 fails every try; the next seven are still downloading when it gives up and finish only
  // after that; two more are never handed out.
  const runs = Array.from({ length: 10 }, (_, index) => ({ id: String(400 + index), createdAt: '2026-12-09T08:00:00Z', times: { [A]: index } }));
  let gaveUp;
  const givenUp = new Promise((resolve) => { gaveUp = resolve; });
  const calls = [];
  const pending = [];
  const dirs = new Set();
  let badTries = 0;
  const gh = (root, args) => {
    if (args[1] === 'list') return Promise.resolve(JSON.stringify(runs.map(({ id, createdAt }) => ({ databaseId: Number(id), createdAt }))));
    const id = args[2];
    const dir = args[args.indexOf('--dir') + 1];
    calls.push(id);
    dirs.add(path.dirname(dir));
    const call = (async () => {
      if (id === '400') {
        badTries += 1;
        // Resolved on a later turn of the event loop, after the third failure has been thrown.
        if (badTries === spread.DOWNLOAD_TRIES) setTimeout(gaveUp, 0);
        throw new Error('gh run download failed: TLS handshake timeout');
      }
      await givenUp;
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 's.json'), JSON.stringify(summary('windows', runs.find((run) => run.id === id).times)));
      return '';
    })();
    pending.push(call.catch(() => {}));
    return call;
  };
  t.after(() => { for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true }); });

  await assert.rejects(spread.downloadRecent(os.tmpdir(), runs.length, undefined, gh), /run 400: gh run download failed: TLS handshake timeout \(tried 3 times\)/);
  // Let anything still running finish before looking.
  for (let seen = -1; seen !== pending.length;) { seen = pending.length; await Promise.all(pending); await new Promise((resolve) => setImmediate(resolve)); }
  assert.equal(dirs.size, 1);
  assert.equal(fs.existsSync([...dirs][0]), false, 'the temporary folder is gone after the last download stopped');
  assert.deepEqual([...new Set(calls)].sort(), runs.slice(0, 8).map((run) => run.id), 'no run is handed out after the first gives up');
});

test('the command line takes one source and absolute paths', () => {
  assert.throws(() => spread.parseArgs([]), /Use one of --runs or --from/);
  assert.throws(() => spread.parseArgs(['--runs', '7', '--from', path.resolve('x')]), /Use one of --runs or --from/);
  assert.throws(() => spread.parseArgs(['--runs', '0']), /--runs needs a whole number/);
  assert.throws(() => spread.parseArgs(['--from', 'relative']), /--from needs an absolute path/);
  assert.throws(() => spread.parseArgs(['--from', path.resolve('x'), '--keep', path.resolve('y')]), /--keep goes with --runs/);
  assert.deepEqual(spread.parseArgs(['--runs', '200', '--write']), { write: true, runs: 200 });
});
