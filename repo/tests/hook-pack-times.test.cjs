'use strict';

// The Windows hook pack times: read from CI's own logs by repo/scripts/measure-hook-pack-times.cjs, never typed.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const times = require('../scripts/measure-hook-pack-times.cjs');

// A zip as GitHub sends a run's logs: each file compressed or stored, then the list of files, then the end record.
function zip(files, { stored = false } = {}) {
  const parts = [], list = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = stored ? Buffer.from(text) : zlib.deflateRawSync(Buffer.from(text));
    const local = Buffer.alloc(30), entry = Buffer.alloc(46), label = Buffer.from(name);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(label.length, 26); local.writeUInt16LE(4, 28);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(stored ? 0 : 8, 10); entry.writeUInt32LE(data.length, 20);
    entry.writeUInt16LE(label.length, 28); entry.writeUInt32LE(at, 42);
    parts.push(local, label, Buffer.alloc(4), data); list.push(entry, label);
    at += 30 + label.length + 4 + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, ...list, end]);
}

// A Windows job's log as GitHub stores it: a mark at the start, CRLF line ends, a time before each line. `rows` are
// [family, cases, passed, known bad, failed, seconds].
function jobLog(rows, { ended = true, system = 'win32' } = {}) {
  const lines = ['family              cases   pass  known-bad  lowered  fail  not-run  seconds',
    ...rows.map(([family, cases, pass, bad, fail, seconds]) => `${family.padEnd(20)}${String(cases).padStart(5)}  ${String(pass).padStart(5)}  ${String(bad).padStart(9)}  ${'0'.padStart(7)}  ${String(fail).padStart(4)}  ${'0'.padStart(7)}  ${seconds.toFixed(1).padStart(7)}`),
    ...(ended ? [`${rows.length} case(s) in 200.0 s on ${system}.`] : [])];
  return `\uFEFF${lines.map(line => `2026-12-23T08:00:00.1234567Z ${line}`).join('\r\n')}\r\n`;
}
const job = (name, rows, options) => ({ [`7_hook-pack-windows (${name}).txt`]: jobLog(rows, options) });
const CASES = { push: 10, fault: 20 };
const clean = (push, fault, pushCases = 10) => ({ ...job('push', [['push', pushCases, pushCases, 0, 0, push]]), ...job('fault and 1 more', [['fault', 20, 18, 2, 0, fault]]) });

// GitHub as the script asks it: the list of runs, then each attempt's logs. An Error in place of the logs is thrown.
function github(runs) {
  const asked = [];
  return Object.assign(async args => {
    asked.push(args);
    if (args.includes('--paginate')) return Buffer.from(runs.map(({ logs, ...run }) => JSON.stringify(run)).join('\n'));
    const [, id, attempt] = /runs\/(\d+)\/attempts\/(\d+)\/logs$/.exec(args[1]);
    const answer = runs.find(run => run.id === Number(id)).logs[attempt - 1];
    if (answer instanceof Error) throw answer;
    return Buffer.isBuffer(answer) ? answer : zip(answer);
  }, { asked });
}
const run = (id, logs, rest = {}) => ({ id, created: '2026-12-22T08:00:00Z', event: 'pull_request', status: 'completed', conclusion: 'success', attempts: logs.length, logs, ...rest });

function sink() {
  const said = [];
  return { write: text => { said.push(text); return true; }, text: () => said.join('') };
}

async function measure(t, runs, { args = ['--write'], last, cases = CASES } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-pack-times-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, ...times.TIMES_REL.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (last) fs.writeFileSync(file, JSON.stringify({ windows: Object.fromEntries(last.map(name => [name, {}])) }));
  const [out, err, gh] = [sink(), sink(), github(runs)];
  const code = await times.main(['--days', '2026-12-22..2026-12-23', ...args], { root, out, err, gh, cases });
  return { code, out: out.text(), err: err.text(), root, asked: gh.asked, record: fs.existsSync(file) ? times.loadTimes(root) : null };
}
const seconds = record => Object.fromEntries(Object.entries(record.windows).map(([family, time]) => [family, time.seconds]));

test('red-first: the recorded times are the slowest of every full run of the days, read from the logs', async t => {
  const { code, record, out, asked } = await measure(t, [
    run(1, [clean(100, 300)], { event: 'push' }),
    run(2, [clean(140.5, 250)]),
    run(3, [clean(90, 260)], { conclusion: 'failure' }),
    run(4, [{ '1_gate.txt': 'light run' }]),
  ]);
  assert.equal(code, 0);
  assert.deepEqual(record, { ...record, schema: times.TIMES_SCHEMA, days: { from: '2026-12-22', to: '2026-12-23' }, runs: 3, runs_on_main: 1, first_run: 1, last_run: 3 });
  assert.deepEqual(record.windows, { fault: { seconds: 300, measured: 300, cases: 20, run: 1 }, push: { seconds: 140.5, measured: 140.5, cases: 10, run: 2 } });
  assert.match(out, /^3 of 4 finished Validate runs from 2026-12-22 to 2026-12-23 hold every hook pack family \(1 on main\)\./);
  assert.ok(asked.every(args => args[0] === 'api' && !args.some(arg => /^(?:-X|--method|-f|-F|--field|--raw-field|--input)/.test(arg))), 'GitHub is only read');
});

test('without --write nothing is recorded, and a kept folder measures the same with GitHub away', async t => {
  const keep = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-pack-times-kept-'));
  t.after(() => fs.rmSync(keep, { recursive: true, force: true }));
  const runs = [run(1, [clean(100, 300)])];
  const first = await measure(t, runs, { args: ['--keep', keep] });
  assert.equal(first.record, null);
  assert.match(first.out, /Run again with --write to record this measurement\.\n$/);
  const again = await measure(t, runs, { args: ['--keep', keep] });
  assert.equal(again.asked.length, 1, 'a kept run is not read again');
  const out = sink();
  const away = async () => { throw new Error('GitHub was asked'); };
  assert.equal(await times.main(['--from', keep], { root: first.root, out, err: sink(), gh: away, cases: CASES }), 0);
  assert.equal(out.text(), first.out);
});

test('the log reader takes stored and compressed files, and refuses an archive that is cut off or no zip', () => {
  const wanted = name => name.startsWith('7_');
  for (const stored of [true, false]) assert.deepEqual([...times.zipTexts(zip({ '7_a.txt': 'one', '8_b.txt': 'two', '7_c.txt': 'three' }, { stored }), wanted)], [['7_a.txt', 'one'], ['7_c.txt', 'three']]);
  const whole = zip({ '7_a.txt': 'one' });
  assert.throws(() => times.zipTexts(whole.subarray(0, whole.length - 22), wanted), /not a whole zip file/);
  assert.throws(() => times.zipTexts(Buffer.from('{"message":"Not Found"}'), wanted), /not a whole zip file/);
  const damaged = Buffer.from(whole);
  damaged.writeUInt32LE(0, damaged.readUInt32LE(damaged.length - 6));
  assert.throws(() => times.zipTexts(damaged, wanted), /damaged file list/);
});

test('arguments: one source, real days in order, absolute folders', () => {
  assert.deepEqual(times.parseArgs(['--days', '2026-12-22']), { write: false, days: { from: '2026-12-22', to: '2026-12-22' } });
  for (const bad of [[], ['--write'], ['--days'], ['--days', '2026-02-30'], ['--days', '2026-12-23..2026-12-22'], ['--days', '2026-12-22', '--from', path.resolve('x')], ['--from', 'x'], ['--from', path.resolve('x'), '--keep', path.resolve('y')], ['--runs', '3'], ['--days', '2026-12-22', '--faster'], ['--days', '2026-12-22', '--split'], ['--days', '2026-12-22', '--split', 'late=push,late'], ['--days', '2026-12-22', '--faster', '4,'], ['--days', '2026-12-22', '--faster', 'x'], ['--days', '2026-12-22', '--faster', '--write']]) {
    assert.throws(() => times.parseArgs(bad), Error, bad.join(' '));
  }
});

test('red-first: --faster cuts the older times by what the runs of a faster pack show, and the record says so', async t => {
  // The middle older run takes 10 s a case for push; the faster pack's slowest takes 8, so 80% of an older time is left.
  const { code, record, out } = await measure(t, [run(1, [clean(100, 300)]), run(2, [clean(180, 300)]), run(3, [clean(90, 300)]), run(4, [clean(70, 330)]), run(5, [clean(80, 330)])], { args: ['--faster', '4,5', '--write'] });
  assert.equal(code, 0);
  assert.deepEqual(record.faster, [4, 5]);
  assert.deepEqual(record.windows.push, { seconds: 144, measured: 180, cases: 10, share: 0.8, run: 2 });
  assert.deepEqual(record.windows.fault, { seconds: 330, measured: 330, cases: 20, run: 4 }, 'a family that is no faster keeps every time whole');
  assert.match(out, /^push +144\.0 s {2}\(180 s for 10 of today's 10 cases, 0\.8 of it left, run 2\)$/m);
});

// A pack whose push rows were split: ten stay and ten are the family late now.
const HALVES = { cases: { ...CASES, late: 10 }, last: ['push', 'fault'], args: ['--split', 'late=push', '--write'] };
const late = (cases, time) => job('late', [['late', cases, cases, 0, 0, time]]);
test('red-first: --split parts the older times of a family between it and the one that left it, and the record says so', async t => {
  const { code, record, out } = await measure(t, [run(1, [clean(200, 300, 20)]), run(2, [{ ...clean(90, 300), ...late(10, 140) }])], HALVES);
  assert.equal(code, 0);
  assert.deepEqual(record.split, { late: 'push' });
  assert.deepEqual(record.windows.push, { seconds: 100, measured: 200, cases: 20, of: 'push', run: 1 });
  assert.deepEqual(record.windows.late, { seconds: 140, measured: 140, cases: 10, run: 2 }, 'its own run was slower');
  assert.match(out, /^push +100\.0 s {2}\(200 s for all 20 cases of push, parted by today's cases, run 1\)$/m);
});

// The break list: each place that leaves a run or a time out, or takes one as it is. `right` is the slowest push time
// recorded, or the text of the refusal.
const gone = Object.assign(new Error('gh api failed: HTTP 404'), { gone: true });
const refused = new Error('gh api failed: HTTP 502');
const only = files => Object.fromEntries(Object.entries(files).filter(([name]) => name.includes('(push)')));
const many = Array.from({ length: 1000 }, (_, index) => run(index + 1, [clean(100, 300)]));
for (const [place, input, runs, right, options] of [
  ['a run is left out', 'it failed on another job', [run(1, [clean(100, 300)]), run(2, [clean(200, 300)], { conclusion: 'failure' })], 200],
  ['a run is left out', 'it was cancelled after the whole pack ended', [run(1, [clean(100, 300)]), run(2, [clean(200, 300)], { conclusion: 'cancelled' })], 200],
  ['a run is left out', 'it holds a family that is gone from the corpus as well', [run(1, [clean(100, 300)]), run(2, [{ ...clean(200, 300), ...job('old', [['old', 3, 3, 0, 0, 9]]) }])], 200],
  ['a run is left out', 'the pack is another one with a family missing', [run(1, [clean(100, 300)]), run(2, [only(clean(619, 300))])], 100],
  ['a run is left out', 'it came before a new family', [run(1, [only(clean(200, 300))]), run(2, [clean(100, 300)])], 200, { last: ['push'] }],
  ['a run is left out', 'every one is short of a family', [run(1, [only(clean(200, 300))])], /no run of 2026-12-22 to 2026-12-23 holds all 2 hook pack families/],
  ['a run is left out', 'it still runs, and the output says so', [run(1, [clean(100, 300)]), run(2, [clean(200, 300)], { status: 'in_progress', conclusion: null })], 100, { says: /1 run\(s\) of those days had not finished and are not counted/ }],
  ['a new family has no time yet', 'no full run holds it', [run(1, [only(clean(200, 300))])], /no full run of 2026-12-22 to 2026-12-23 has a time for fault: it is new/, { last: ['push'] }],
  ['a failed family gives no time', 'the other family of its run still counts', [run(1, [clean(100, 300)]), run(2, [{ ...clean(200, 300), ...job('fault and 1 more', [['fault', 20, 17, 2, 1, 900]]) }])], 200],
  ['a failed family gives no time', 'its own long time is not taken', [run(1, [clean(100, 300)]), run(2, [{ ...clean(1, 300), ...job('push', [['push', 10, 9, 0, 1, 900]]) }])], 100],
  ['a failed family gives no time', 'the job passed when it ran again', [run(1, [{ ...clean(1, 300), ...job('push', [['push', 10, 9, 0, 1, 900]]) }, only(clean(150, 300))])], 150],
  ['a failed family gives no time', 'it failed in every run', [run(1, [{ ...clean(1, 300), ...job('push', [['push', 10, 9, 0, 1, 900]]) }])], /has a time for push: it is new, or a case of it failed in each/],
  ['one time stands for a run', 'its second attempt was slower', [run(1, [clean(100, 300), only(clean(180, 300))])], 180],
  ['one time stands for a run', 'its first attempt was slower', [run(1, [clean(180, 300), only(clean(100, 300))])], 180],
  ['one time stands for a run', 'its second attempt failed', [run(1, [clean(180, 300), job('push', [['push', 10, 9, 0, 1, 900]])])], 180],
  ['logs are gone', 'the run was cancelled before a job started', [run(1, [clean(100, 300)]), run(2, [gone], { conclusion: 'cancelled' })], 100],
  ['logs are gone', 'the run passed', [run(1, [clean(100, 300)]), run(2, [gone])], /run 2: gh api failed: HTTP 404/],
  ['logs are gone', 'the read of a cancelled run failed', [run(1, [clean(100, 300)]), run(2, [refused], { conclusion: 'cancelled' })], /run 2: gh api failed: HTTP 502/],
  ['logs are gone', 'the archive came cut off', [run(1, [clean(100, 300)]), run(2, [zip(clean(200, 300)).subarray(0, 200)])], /run 2: the log archive is not a whole zip file/],
  ['a time counts as it is', 'its run had one case less', [run(1, [clean(180, 300, 9)])], 200],
  ['a time counts as it is', 'its run had a fifth fewer cases', [run(1, [clean(180, 300, 8)])], 225],
  ['a time counts as it is', 'its run had most of its cases missing', [run(1, [clean(180, 300, 5)])], 180],
  ['a time counts as it is', 'its run had more cases', [run(1, [clean(180, 300, 12)])], 180],
  ['a time counts as it is', 'a shorter time with fewer cases beats a longer one', [run(1, [clean(180, 300, 9)]), run(2, [clean(190, 300)])], 200],
  ['an older time is cut', 'one faster run was slow, and the slowest one counts', [run(1, [clean(100, 300)]), run(2, [clean(200, 300)]), run(3, [clean(100, 300)]), run(4, [clean(50, 300)]), run(5, [clean(90, 300)])], 180, { args: ['--faster', '4,5', '--write'] }],
  ['an older time is cut', 'the faster run is slower than the cut leaves', [run(1, [clean(100, 300)]), run(2, [clean(110, 300)]), run(3, [clean(100, 300)]), run(4, [clean(95, 300)])], 104.5, { args: ['--faster', '4', '--write'] }],
  ['an older time is cut', 'the faster run took longer than the older ones', [run(1, [clean(100, 300)]), run(2, [clean(130, 300)])], 130, { args: ['--faster', '2', '--write'] }],
  ['an older time is cut', 'its family met only a fast runner, so the middle family decides', [['merge', 100], ['merge', 90]].map(([name, time], index) => run(index + 1, [{ ...clean(index ? 40 : 100, index ? 270 : 300), ...job(name, [[name, 10, 10, 0, 0, time]]) }])), 90, { args: ['--faster', '2', '--write'], cases: { ...CASES, merge: 10 } }],
  ['an older time is cut', 'the family failed in the faster run', [run(1, [clean(100, 300)]), run(2, [{ ...clean(1, 300), ...job('push', [['push', 10, 9, 0, 1, 20]]) }])], 100, { args: ['--faster', '2', '--write'] }],
  ['an older time is cut', 'the faster run had most of its cases missing', [run(1, [clean(100, 300)]), run(2, [clean(20, 300, 5)])], 100, { args: ['--faster', '2', '--write'] }],
  ['an older time is cut', 'every older run had most of its cases missing', [run(1, [clean(180, 300, 5)]), run(2, [clean(100, 300)])], 180, { args: ['--faster', '2', '--write'] }],
  ['an older time is cut', 'the named run is a light one', [run(1, [clean(100, 300)]), run(2, [{ '1_gate.txt': 'light run' }])], /--faster names 2, which is no full run of/, { args: ['--faster', '2', '--write'] }],
  ['an older time is cut', 'the second named run is of another day', [run(1, [clean(100, 300)]), run(2, [clean(50, 300)])], /--faster names 9, which is no full run of/, { args: ['--faster', '2,9', '--write'] }],
  ['an older time is parted', 'rows were added since', [run(1, [clean(180, 300, 18)])], 100, HALVES],
  ['an older time is parted', 'the run had too few of the rows to raise it, and no less a case', [run(1, [clean(120, 300, 12)])], 100, HALVES],
  ['an older time is parted', 'the run is from after the split and its new job was stopped', [run(1, [clean(200, 300, 20)]), run(2, [clean(130, 300)])], 130, HALVES],
  ['an older time is parted', 'the family failed in that run', [run(1, [{ ...clean(1, 300), ...job('push', [['push', 20, 19, 0, 1, 900]]) }]), run(2, [clean(120, 300, 20)])], 60, HALVES],
  ['an older time is parted', 'a faster run cuts its part too', [run(1, [clean(200, 300, 20)]), run(2, [{ ...clean(80, 240), ...late(10, 80) }])], 80, { ...HALVES, args: ['--split', 'late=push', '--faster', '2', '--write'] }],
  ['an older time is parted', 'the pack has no such family', [run(1, [clean(200, 300, 20)])], /--split names later, which is no family of the pack/, { ...HALVES, args: ['--split', 'later=push', '--write'] }],
  ['an older time is parted', 'the second pair splits the first one again', [run(1, [clean(200, 300, 20)])], /--split names late as a new family and as an old one/, { ...HALVES, args: ['--split', 'late=push,fault=late', '--write'] }],
  ['a job has no table', 'the pack was stopped before its end', [run(1, [clean(100, 300)]), run(2, [{ ...clean(1, 300), ...job('push', [['push', 10, 10, 0, 0, 900]], { ended: false }) }])], 100],
  ['a job has no table', 'the table is of another system', [run(1, [clean(100, 300)]), run(2, [{ ...clean(1, 300), ...job('push', [['push', 10, 10, 0, 0, 900]], { system: 'linux' }) }])], 100],
  ['the list of runs is whole', 'GitHub stops at 1,000', many, /1,000 runs or more/],
]) test(`break list: ${place}: ${input}`, async t => {
  const { code, err, out, record } = await measure(t, runs, options);
  if (right instanceof RegExp) {
    assert.equal(code, 2);
    assert.match(err, /^The hook pack times could not be measured: /);
    assert.match(err, right);
    assert.ok(!record || !record.schema, 'nothing is recorded');
  } else {
    assert.equal(code, 0, err);
    assert.equal(seconds(record).push, right);
    if (options && options.says) assert.match(out, options.says);
  }
});
