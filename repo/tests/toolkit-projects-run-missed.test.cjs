'use strict';

// The no-model missed-run check the hourly nudge runs on every scheduled task: each fire time of
// the task's own cron in the last 48 hours that no run stamp answers, more than 20 minutes past, is a
// missed run. Fixtures list every stamp in the folder, as the hourly nudge does.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { check, report, fireTimes } = require('../scripts/toolkit-projects-run-missed.cjs');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'toolkit-projects-run-missed.cjs');
// The Projects hourly nudge's own schedule: ten past each hour from 07:10 to 23:10 Singapore time.
const HOURLY = 'CRON_TZ=Asia/Singapore 10 7-23 * * *';

function task(extra = {}) {
  return { name: 'Hourly nudge', cron_expression: HOURLY, created_at: '2026-11-18T15:00:00Z', last_fired_at: '2026-11-18T15:10:04Z', stamps: ['20261118T151200Z'], ...extra };
}

const missed = (now, tasks) => check({ now, tasks }).missed.map(entry => `${entry.task} ${entry.at} (${entry.why})`);

test('the hourly nudge passes its own quiet hours (00:10 to 06:10 Singapore) with no missed run', () => {
  // The last run is 23:10 Singapore time; the next fire is 07:10 Singapore, 23:10 UTC.
  assert.deepEqual(missed('2026-11-18T22:59:00Z', [task()]), []);
});

test('a fire with no stamp is missed only once it is more than 20 minutes past', () => {
  assert.deepEqual(missed('2026-11-18T23:29:00Z', [task()]), [], '19 minutes after the fire');
  assert.deepEqual(missed('2026-11-18T23:30:00Z', [task()]), [], 'exactly 20 minutes is not over');
  assert.deepEqual(missed('2026-11-18T23:31:00Z', [task()]), ['Hourly nudge 2026-11-18T23:10Z (not fired)']);
  const fired = task({ last_fired_at: '2026-11-18T23:10:05Z' });
  assert.deepEqual(missed('2026-11-18T23:31:00Z', [fired]), ['Hourly nudge 2026-11-18T23:10Z (fired, no stamp)'], 'the trigger fired but the run left no stamp');
  const ran = task({ stamps: ['20261118T151200Z', '20261118T231300Z'] });
  assert.deepEqual(missed('2026-11-18T23:31:00Z', [ran]), [], 'a stamp after the fire covers it');
});

test('the checking run sees its own missed fires: its own time covers only the fire it answers', () => {
  // The hourly nudge checks itself. Its last stamp is 07:10 Singapore (23:12Z on the 17th); the 08:10
  // Singapore run (00:10Z) never happened, and this run answers the 09:10 Singapore fire (01:10Z).
  const self = extra => task({ created_at: '2026-11-17T23:00:00Z', last_fired_at: '2026-11-18T01:10:04Z', stamps: ['20261117T231200Z'], ...extra });
  assert.deepEqual(missed('2026-11-18T01:12:00Z', [self({ own_run: '2026-11-18T01:12:00Z' })]), ['Hourly nudge 2026-11-18T00:10Z (no stamp)']);
  assert.deepEqual(missed('2026-11-18T01:35:00Z', [self({ own_run: '2026-11-18T01:35:00Z' })]), ['Hourly nudge 2026-11-18T00:10Z (no stamp)'],
    'a run that starts 25 minutes late still covers the fire it answers, and only that one');
  const three = self({ created_at: '2026-11-17T15:00:00Z', stamps: ['20261117T151200Z'], own_run: '2026-11-18T02:12:00Z' });
  assert.deepEqual(missed('2026-11-18T02:12:00Z', [three]).map(line => line.slice(13, 30)), ['2026-11-17T23:10Z', '2026-11-18T00:10Z', '2026-11-18T01:10Z'],
    'every miss since the last stamp (23:10 Singapore), across the quiet hours');
  assert.deepEqual(missed('2026-11-18T01:12:00Z', [self({ stamps: ['20261117T231200Z', '20261118T001300Z'], own_run: '2026-11-18T01:12:00Z' })]), [], 'nothing missed');
  assert.deepEqual(missed('2026-11-18T23:31:00Z', [task({ own_run: '2026-11-18T23:31:00Z' })]), [], 'its first run of the morning answers the 07:10 fire');
  assert.throws(() => check({ now: '2026-11-18T01:12:00Z', tasks: [self({ own_run: 'now' })] }), /^RunInputError: own_run$|own_run/);
});

test('CRON_TZ is honoured: the same cron without it fires on UTC hours', () => {
  assert.deepEqual(missed('2026-11-18T23:31:00Z', [task()]), ['Hourly nudge 2026-11-18T23:10Z (not fired)']);
  const utc = missed('2026-11-18T23:31:00Z', [task({ cron_expression: '10 7-23 * * *' })]);
  assert.equal(utc.length, 8, utc.join('\n'));
  assert.equal(utc[0], 'Hourly nudge 2026-11-18T16:10Z (not fired)');
});

test('stopped tasks are skipped, created_at bounds a new task and the look-back stops at 48 hours', () => {
  assert.deepEqual(missed('2026-11-18T23:31:00Z', [task({ stopped: true })]), []);
  const daily = task({ name: 'Daily check-in', cron_expression: 'CRON_TZ=Asia/Singapore 0 8 * * *', created_at: '2026-11-18T10:00:00Z', stamps: [], last_fired_at: null });
  assert.deepEqual(missed('2026-11-18T23:31:00Z', [daily]), [], 'no fire since the task was created');
  const old = task({ cron_expression: '0 * * * *', created_at: '2026-11-01T00:00:00Z', stamps: [], last_fired_at: null });
  const result = check({ now: '2026-11-18T23:31:00Z', tasks: [old] });
  assert.equal(result.missed.length, 48, 'one per hour for 48 hours');
  assert.equal(result.missed[0].at, '2026-11-17T00:00Z');
});

test('cron fields take lists, ranges and steps, and day of month or week matches either', () => {
  const at = (cron, from, to) => fireTimes(cron, Date.parse(from), Date.parse(to)).map(ms => new Date(ms).toISOString().slice(0, 16));
  assert.deepEqual(at('*/30 9-17/4 * * *', '2026-11-18T00:00:00Z', '2026-11-18T23:59:00Z'),
    ['2026-11-18T09:00', '2026-11-18T09:30', '2026-11-18T13:00', '2026-11-18T13:30', '2026-11-18T17:00', '2026-11-18T17:30']);
  assert.deepEqual(at('5 1 * * 1,3', '2026-11-16T00:00:00Z', '2026-11-22T23:59:00Z'), ['2026-11-16T01:05', '2026-11-18T01:05'], 'Monday and Wednesday');
  assert.deepEqual(at('0 0 20 * 7', '2026-11-16T00:00:00Z', '2026-11-22T23:59:00Z'), ['2026-11-20T00:00', '2026-11-22T00:00'], 'the 20th or a Sunday (7)');
});

test('the report lists each missed run under one summary line', () => {
  const text = report(check({ now: '2026-11-18T23:31:00Z', tasks: [task(), task({ name: 'Daily check-in', stopped: true })] }));
  assert.equal(text, 'RUN CHECK: tasks 2, checked 1, missed 1\nRUN MISSED: Hourly nudge 2026-11-18T23:10Z (not fired)\n');
});

test('the command exits 0 when clear, 1 on a missed run and 2 on bad input', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-missed-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const run = input => {
    const file = path.join(dir, 'input.json');
    fs.writeFileSync(file, typeof input === 'string' ? input : JSON.stringify(input));
    return spawnSync(process.execPath, [SCRIPT, '--input', file], { encoding: 'utf8' });
  };
  assert.equal(run({ now: '2026-11-18T22:59:00Z', tasks: [task()] }).status, 0);
  const late = run({ now: '2026-11-18T23:31:00Z', tasks: [task()] });
  assert.equal(late.status, 1);
  assert.match(late.stdout, /^RUN MISSED: Hourly nudge 2026-11-18T23:10Z \(not fired\)$/m);
  for (const cron of ['61 * * * *', '* * *', 'CRON_TZ=Nowhere/City 0 * * * *', '0 25 * * *', '*/0 * * * *', '0 * * JAN *']) {
    const bad = run({ now: '2026-11-18T23:31:00Z', tasks: [task({ cron_expression: cron })] });
    assert.equal(bad.status, 2, cron);
    assert.match(bad.stderr, /^Run check input could not be read \(cron_expression\)/, cron);
  }
  for (const input of ['{', { now: 'later', tasks: [] }, { now: '2026-11-18T23:31:00Z', tasks: [task({ stamps: ['yesterday'] })] }]) {
    assert.equal(run(input).status, 2, JSON.stringify(input));
  }
  assert.equal(spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' }).status, 2, 'no --input');
});

// Receipt ledger: each stamp's .relayed and .done files, read from the task's run folder. Every
// state that breaks "`.done` only after `.relayed`, each with its content line" or leaves a run
// unfinished prints a line, so nobody counts receipts by hand. Fixtures copy real folder shapes.
const BIHOURLY = 'CRON_TZ=Asia/Singapore 10 7-23/2 * * *';
const ledger = (receipts, extra = {}) => task({ cron_expression: BIHOURLY, created_at: '2026-11-20T11:00:00Z', last_fired_at: '2026-11-20T11:10:04Z', stamps: Object.keys(receipts).filter(run => receipts[run].stamp !== false), receipts: Object.fromEntries(Object.entries(receipts).map(([run, { stamp, ...files }]) => [run, files])), ...extra });
const lines = (now, tasks) => report(check({ now, tasks })).trim().split('\n').slice(1);

test('receipt ledger: every broken or unfinished receipt state prints its line', () => {
  const rows = [
    ['relayed then done, each with content', { '20261120T111000Z': { relayed: 'relayed 20261120T111000Z at x', done: 'done 20261120T111000Z at x' } }, []],
    ['empty .done', { '20261120T111000Z': { relayed: 'relayed x', done: '' } }, ['RECEIPT BROKEN: Hourly nudge 20261120T111000Z (empty .done)']],
    ['empty .relayed', { '20261120T111000Z': { relayed: '  ', done: 'done x' } }, ['RECEIPT BROKEN: Hourly nudge 20261120T111000Z (empty .relayed)']],
    ['.done without .relayed', { '20261120T111000Z': { done: 'done x' } }, ['RECEIPT BROKEN: Hourly nudge 20261120T111000Z (.done without .relayed)']],
    ['stamp only, under 15 minutes old', { '20261120T112200Z': {} }, []],
    ['stamp only, over 15 minutes old', { '20261120T111000Z': {} }, ['RUN PENDING: Hourly nudge 20261120T111000Z (not relayed, 26 min)']],
    ['relayed, not done, before the next fire', { '20261120T111000Z': { relayed: 'relayed x' } }, []],
    ['receipt with no stamp', { '20261120T091000Z': { stamp: false, relayed: 'relayed x', done: 'done x' }, '20261120T111000Z': { relayed: 'r', done: 'd' } }, ['RECEIPT ORPHAN: Hourly nudge 20261120T091000Z (.relayed, .done with no stamp)']]
  ];
  for (const [label, receipts, want] of rows) assert.deepEqual(lines('2026-11-20T11:36:00Z', [ledger(receipts)]), want, label);
  // Past the next fire (13:10Z, 21:10 Singapore): a relayed run without .done is pending, with its age.
  assert.deepEqual(lines('2026-11-20T13:11:00Z', [ledger({ '20261120T111000Z': { relayed: 'relayed x' }, '20261120T131000Z': { relayed: 'r', done: 'd' } }, { last_fired_at: '2026-11-20T13:10:04Z' })]),
    ['RUN PENDING: Hourly nudge 20261120T111000Z (not done, 2 h)']);
});

test('receipt ledger: the paused weekly run is flagged until it is finished, and stopped tasks are skipped', () => {
  const weekly = { name: 'Weekly session audit', cron_expression: 'CRON_TZ=Asia/Singapore 30 8 * * 3', created_at: '2026-11-10T00:00:00Z', last_fired_at: '2026-11-18T00:30:04Z',
    stamps: ['20261118T003530Z'], receipts: { '20261118T003530Z': {} } };
  assert.deepEqual(lines('2026-11-20T19:50:00Z', [weekly]), ['RUN PENDING: Weekly session audit 20261118T003530Z (not relayed, 67 h)']);
  assert.deepEqual(lines('2026-11-20T19:50:00Z', [{ ...weekly, stopped: true }]), []);
  const result = check({ now: '2026-11-20T19:50:00Z', tasks: [weekly] });
  assert.equal(report(result).split('\n')[0], 'RUN CHECK: tasks 1, checked 1, missed 0, pending 1, broken 0, orphan 0');
});

test('receipt ledger: long lists keep five lines per task and state, then a count', () => {
  const receipts = {};
  for (let hour = 1; hour <= 8; hour += 1) receipts[`20261120T0${hour}1000Z`] = { relayed: 'r', done: '' };
  receipts['20261120T111000Z'] = { relayed: 'r', done: 'd' };
  // Hourly runs on a two-hourly cron: the 02:10 to 08:10 runs answer no fire of their own, and 09:10 had no run.
  const out = lines('2026-11-20T11:36:00Z', [ledger(receipts, { created_at: '2026-11-20T01:00:00Z' })]);
  assert.equal(out.length, 7, out.join('\n'));
  assert.equal(out[0], 'RUN MISSED: Hourly nudge 2026-11-20T09:10Z (no stamp)');
  assert.equal(out[1], 'RECEIPT BROKEN: Hourly nudge 20261120T011000Z (empty .done)');
  assert.equal(out[6], 'RECEIPT BROKEN: Hourly nudge and 3 more');
});

test('receipt ledger: input without receipts gives the same output as before, and bad receipts are refused', t => {
  const old = check({ now: '2026-11-18T23:31:00Z', tasks: [task()] });
  assert.equal(report(old), 'RUN CHECK: tasks 1, checked 1, missed 1\nRUN MISSED: Hourly nudge 2026-11-18T23:10Z (not fired)\n');
  for (const receipts of [[], { yesterday: {} }, { '20261120T111000Z': { relayed: 3 } }, { '20261120T111000Z': { seen: 'x' } }]) {
    assert.throws(() => check({ now: '2026-11-20T11:36:00Z', tasks: [task({ receipts })] }), /receipts/, JSON.stringify(receipts));
  }
});

test('receipt ledger: ISO run times match the receipts of the stamp they name, so finished runs are neither orphans nor pending', () => {
  // The same two runs as stamp names, written as ISO times (UTC, and +08:00 for 09:10 UTC); their receipts are keyed by stamp name.
  const receipts = { '20261120T111000Z': { relayed: 'r', done: 'd' }, '20261120T091000Z': { relayed: 'r', done: 'd' } };
  const iso = ledger(receipts, { created_at: '2026-11-20T09:00:00Z', stamps: ['2026-11-20T11:10:00Z', '2026-11-20T17:10:00+08:00'] });
  assert.deepEqual(lines('2026-11-20T11:36:00Z', [iso]), [], 'finished ISO runs are read as done');
  assert.equal(report(check({ now: '2026-11-20T11:36:00Z', tasks: [iso] })).split('\n')[0], 'RUN CHECK: tasks 1, checked 1, missed 0, pending 0, broken 0, orphan 0');
  // An ISO run with no receipt is pending under its stamp name, as a stamp name would be.
  const unrelayed = ledger({}, { stamps: ['2026-11-20T11:10:00Z'] });
  assert.deepEqual(lines('2026-11-20T11:36:00Z', [unrelayed]), ['RUN PENDING: Hourly nudge 20261120T111000Z (not relayed, 26 min)']);
});

test('receipt ledger: each first-fire lookup stops at the next fire, and 60 unfinished runs over 90 days are counted in full', () => {
  // 60 runs relayed but not done, one every 36 hours, the newest at 11:10 UTC on the 20th. The cron fires
  // at most 8 hours apart (23:10 to 07:10 Singapore), so one lookup reads at most 480 minutes.
  const newest = Date.parse('2026-11-20T11:10:00Z');
  const MISSED_60 = 15;
  const receipts = {};
  for (let i = 0; i < 60; i += 1) receipts[new Date(newest - (59 - i) * 36 * 3600000).toISOString().slice(0, 19).replace(/[-:]/g, '') + 'Z'] = { relayed: 'relayed x' };
  // Every minute the check reads goes through this method, so counting calls counts the minutes scanned.
  const probe = Intl.DateTimeFormat.prototype.formatToParts;
  let calls = 0;
  Intl.DateTimeFormat.prototype.formatToParts = function countedFormatToParts(...args) {
    calls += 1;
    return probe.apply(this, args);
  };
  let result;
  try {
    result = check({ now: '2026-11-20T13:11:00Z', tasks: [ledger(receipts, { created_at: new Date(newest - 59 * 36 * 3600000 - 60000).toISOString() })] });
  } finally {
    Intl.DateTimeFormat.prototype.formatToParts = probe;
  }
  // One run every 36 hours: in the 48-hour window only the 23:10Z run on the 18th and the 11:10Z run on
  // the 20th answer a fire, so the other MISSED_60 fires of the window are missed.
  const out = report(result).trim().split('\n');
  assert.equal(out[0], `RUN CHECK: tasks 1, checked 1, missed ${MISSED_60}, pending 60, broken 0, orphan 0`);
  assert.equal(out.filter(line => line.startsWith('RUN MISSED: ')).length, MISSED_60);
  assert.equal(out.length, 1 + MISSED_60 + 6, out.join('\n'));
  assert.equal(out.at(-1), 'RUN PENDING: Hourly nudge and 55 more');
  // The missed-run scan reads the 48-hour window once, and each lookup reads only up to its next fire; a
  // scan that reads every minute from each stamp to now is far over this bound.
  assert.ok(calls <= 60 * 480 + 200, `minute reads (formatToParts calls): ${calls}`);
});

// Fires between two stamps were never checked: the scan started at the newest stamp, so an hourly task
// that fired for days with no stamp, then left one, printed "missed 0".
test('a fire between two stamps with no stamp of its own is missed', () => {
  // Created 08:00 Singapore; stamps answer the 08:10 and 11:10 Singapore fires; 09:10 and 10:10 left none.
  const gap = task({ created_at: '2026-11-18T00:00:00Z', last_fired_at: '2026-11-18T03:10:04Z', stamps: ['20261118T001300Z', '20261118T031300Z'] });
  assert.deepEqual(missed('2026-11-18T03:31:00Z', [gap]), ['Hourly nudge 2026-11-18T01:10Z (no stamp)', 'Hourly nudge 2026-11-18T02:10Z (no stamp)']);
  // Every fire answered: nothing missed. A stamp answers only the newest still-unanswered fire at or before it.
  assert.deepEqual(missed('2026-11-18T03:31:00Z', [task({ ...gap, stamps: ['20261118T001300Z', '20261118T011200Z', '20261118T021500Z', '20261118T031300Z'] })]), []);
  assert.deepEqual(missed('2026-11-18T03:31:00Z', [task({ ...gap, stamps: ['20261118T001300Z', '20261118T005900Z', '20261118T031300Z'] })]).length, 2, 'two stamps for one fire cover only that fire');
  // The checking run's own time answers its fire the same way, and the stamps still answer theirs.
  assert.deepEqual(missed('2026-11-18T03:31:00Z', [task({ ...gap, stamps: ['20261118T001300Z'], own_run: '2026-11-18T03:31:00Z' })]).map(line => line.slice(13, 30)), ['2026-11-18T01:10Z', '2026-11-18T02:10Z']);
});

// A fire with no stamp of its own could never be answered, so one missed run was listed on every
// hourly check for 48 hours, and a run that started after the next fire was listed as missed.
test('a missed fire is listed until a check that listed it is finished, and a late or catch-up run answers its fire', () => {
  // The hourly nudge checks itself. 08:10 Singapore ran; 09:10 (01:10Z) left no stamp.
  const nudge = extra => task({ created_at: '2026-11-18T00:00:00Z', last_fired_at: '2026-11-18T03:10:04Z', ...extra });
  const done = run => ({ relayed: `relayed ${run}`, done: `done ${run}` });
  const first = nudge({ last_fired_at: '2026-11-18T02:10:04Z', stamps: ['20261118T001200Z'], receipts: { '20261118T001200Z': done('20261118T001200Z') }, own_run: '2026-11-18T02:35:00Z' });
  assert.deepEqual(missed('2026-11-18T02:35:00Z', [first]), ['Hourly nudge 2026-11-18T01:10Z (no stamp)'], 'the first check lists it');
  // The next check: the 02:35 check's run is finished (.done), so the fire it listed is not listed again.
  const next = nudge({ stamps: ['20261118T001200Z', '20261118T023500Z'], receipts: { '20261118T001200Z': done('20261118T001200Z'), '20261118T023500Z': done('20261118T023500Z') }, own_run: '2026-11-18T03:35:00Z' });
  assert.deepEqual(missed('2026-11-18T03:35:00Z', [next]), []);
  assert.equal(report(check({ now: '2026-11-18T03:35:00Z', tasks: [next] })).split('\n')[0], 'RUN CHECK: tasks 1, checked 1, missed 0 (and 1 missed earlier, already reported), pending 0, broken 0, orphan 0');
  // Until that check's run is finished, it stays listed.
  const unfinished = nudge({ ...next, receipts: { '20261118T001200Z': done('20261118T001200Z'), '20261118T023500Z': { relayed: 'relayed 20261118T023500Z' } } });
  assert.deepEqual(missed('2026-11-18T03:35:00Z', [unfinished]), ['Hourly nudge 2026-11-18T01:10Z (no stamp)']);
  // A fire that fell due after the finished check is still listed.
  const later = nudge({ stamps: ['20261118T001200Z', '20261118T023500Z'], receipts: next.receipts, own_run: '2026-11-18T04:35:00Z' });
  assert.deepEqual(missed('2026-11-18T04:35:00Z', [later]), ['Hourly nudge 2026-11-18T03:10Z (fired, no stamp)']);
  // The 09:10 run started at 10:15 Singapore, after the 10:10 fire, and the 10:10 run at 10:16: every fire ran.
  const late = nudge({ last_fired_at: '2026-11-18T02:10:04Z', stamps: ['20261118T001200Z', '20261118T021500Z', '20261118T021600Z'] });
  assert.deepEqual(missed('2026-11-18T02:40:00Z', [late]), []);
  // A catch-up run of the missed fire, after the next fire ran, answers it.
  const caughtUp = nudge({ last_fired_at: '2026-11-18T02:10:04Z', stamps: ['20261118T001200Z', '20261118T021200Z', '20261118T025000Z'] });
  assert.deepEqual(missed('2026-11-18T02:55:00Z', [caughtUp]), []);
});

// The hourly nudge is a ping: it stamps its run at its fire, before the coordinator works step 10
// later that turn, so step 10 lists that stamp beside `own_run` (this run's own time, which may be
// the check time). Counted as two runs, the pair answered this run's fire and the newest older
// missed one, so the nudge's own newest miss was never listed and two misses in a row showed as one.
test('the checking run counts once when its own stamp is listed beside own_run', () => {
  const nudge = extra => task({ created_at: '2026-11-18T00:00:00Z', last_fired_at: '2026-11-18T03:10:04Z', ...extra });
  // 08:10 Singapore (00:10Z) ran, 09:10 (01:10Z) left no stamp; the 10:10 ping stamped at 02:12Z and
  // the coordinator runs the check at 02:35Z, giving that time as own_run.
  assert.deepEqual(missed('2026-11-18T02:35:00Z', [nudge({ stamps: ['20261118T001200Z', '20261118T021200Z'], own_run: '2026-11-18T02:35:00Z' })]),
    ['Hourly nudge 2026-11-18T01:10Z (no stamp)']);
  // own_run as the run's own stamp name, or a moment before the second its stamp took, is the same run.
  assert.deepEqual(missed('2026-11-18T02:35:00Z', [nudge({ stamps: ['20261118T001200Z', '20261118T021200Z'], own_run: '20261118T021200Z' })]),
    ['Hourly nudge 2026-11-18T01:10Z (no stamp)']);
  assert.deepEqual(missed('2026-11-18T02:35:00Z', [nudge({ stamps: ['20261118T001200Z', '20261118T021201Z'], own_run: '2026-11-18T02:12:00.900Z' })]),
    ['Hourly nudge 2026-11-18T01:10Z (no stamp)']);
  // Two misses in a row (01:10Z and 02:10Z) are both listed, so "two in a row" can be seen.
  assert.deepEqual(missed('2026-11-18T03:35:00Z', [nudge({ stamps: ['20261118T001200Z', '20261118T031200Z'], own_run: '2026-11-18T03:35:00Z' })]),
    ['Hourly nudge 2026-11-18T01:10Z (no stamp)', 'Hourly nudge 2026-11-18T02:10Z (no stamp)']);
  // Left out, as before, the own time still answers this run's fire.
  assert.deepEqual(missed('2026-11-18T03:35:00Z', [nudge({ stamps: ['20261118T001200Z'], own_run: '2026-11-18T03:35:00Z' })]).length, 2);
});

// "Already reported" was assumed for every task, so a task the finished check never covered (stopped
// then resumed, added to the SCHEDULED TASKS line later, or held as unknown then) had its older
// missed fires only counted, never listed.
test('a fire counts as already reported only for a task the finished check covered', () => {
  const done = run => ({ relayed: `relayed ${run}`, done: `done ${run}` });
  // The nudge's 02:35Z check is finished; this check runs at 03:35Z.
  const nudge = task({ created_at: '2026-11-18T00:00:00Z', last_fired_at: '2026-11-18T03:10:04Z', stamps: ['20261118T001200Z', '20261118T011200Z', '20261118T023500Z'],
    receipts: { '20261118T001200Z': done('20261118T001200Z'), '20261118T011200Z': done('20261118T011200Z'), '20261118T023500Z': done('20261118T023500Z') }, own_run: '2026-11-18T03:35:00Z' });
  // Two other hourly tasks miss their 01:10Z fire. One had a run finished before that check; the other had none.
  const other = (name, receipts) => task({ name, created_at: '2026-11-18T00:00:00Z', last_fired_at: '2026-11-18T03:10:04Z', stamps: ['20261118T001300Z', '20261118T021300Z', '20261118T031300Z'], receipts });
  const covered = other('Covered', { '20261118T001300Z': done('20261118T001300Z'), '20261118T021300Z': done('20261118T021300Z') });
  const unseen = other('Unseen', {});
  const result = check({ now: '2026-11-18T03:35:00Z', tasks: [nudge, covered, unseen] });
  assert.deepEqual(result.missed.map(entry => `${entry.task} ${entry.at}`), ['Unseen 2026-11-18T01:10Z'], 'a task with no run finished by then keeps its fire listed');
  assert.equal(result.earlier, 1, 'the covered task\'s fire was in the finished report');
  // A finished run of its own after that check does not show the check covered it.
  const after = other('After', { '20261118T031300Z': done('20261118T031300Z') });
  assert.deepEqual(missed('2026-11-18T03:35:00Z', [nudge, after]), ['After 2026-11-18T01:10Z (no stamp)']);
});

// The trigger keeps only its newest fire time, so it proves only that fire ran (#1307 L1). Before, every
// missed fire at or before it read "fired, no stamp", though the older ones may never have fired.
test('the label reads each missed fire on its own: only the fire the trigger last fired is "fired, no stamp"', () => {
  // 09:10 and 10:10 Singapore (01:10Z, 02:10Z) left no stamp.
  const gap = extra => task({ created_at: '2026-11-18T00:00:00Z', stamps: ['20261118T001300Z'], ...extra });
  assert.deepEqual(missed('2026-11-18T02:31:00Z', [gap({ last_fired_at: '2026-11-18T02:10:04Z' })]),
    ['Hourly nudge 2026-11-18T01:10Z (no stamp)', 'Hourly nudge 2026-11-18T02:10Z (fired, no stamp)'], 'the older fire may or may not have fired');
  assert.deepEqual(missed('2026-11-18T02:31:00Z', [gap({ last_fired_at: '2026-11-18T01:10:04Z' })]),
    ['Hourly nudge 2026-11-18T01:10Z (fired, no stamp)', 'Hourly nudge 2026-11-18T02:10Z (not fired)'], 'a fire after the last one never fired');
  assert.deepEqual(missed('2026-11-18T02:31:00Z', [gap({ last_fired_at: null })]),
    ['Hourly nudge 2026-11-18T01:10Z (not fired)', 'Hourly nudge 2026-11-18T02:10Z (not fired)']);
});

// The checker walked UTC minutes, so in a zone with daylight saving an hour the clocks go back over
// fired twice (#1307 L4). Europe/London went back at 02:00 BST on 25 Oct 2026 and forward at 01:00 GMT
// on 29 Mar 2026.
test('daylight saving: an hour the clocks go back over fires once, and an hour they skip is not expected', () => {
  const autumn = fireTimes('CRON_TZ=Europe/London 30 1 * * *', Date.parse('2026-10-24T22:00:00Z'), Date.parse('2026-10-25T04:00:00Z')).map(ms => new Date(ms).toISOString());
  assert.deepEqual(autumn, ['2026-10-25T00:30:00.000Z'], 'the first 01:30 (BST) only, not the second (GMT)');
  const spring = fireTimes('CRON_TZ=Europe/London 30 1 * * *', Date.parse('2026-03-28T22:00:00Z'), Date.parse('2026-03-29T04:00:00Z'));
  assert.deepEqual(spring, [], '01:30 never comes on the day the clocks go forward');
  // A task that ran the first 01:30 has no missed run in the repeated hour.
  const nightly = { name: 'Nightly', cron_expression: 'CRON_TZ=Europe/London 30 1 * * *', created_at: '2026-10-24T12:00:00Z', last_fired_at: '2026-10-25T00:30:02Z', stamps: ['20261025T003100Z'] };
  assert.deepEqual(missed('2026-10-25T03:00:00Z', [nightly]), []);
  // An hourly cron fires 24 times on the 25-hour day, once per wall-clock hour.
  assert.equal(fireTimes('CRON_TZ=Europe/London 0 * * * *', Date.parse('2026-10-24T22:59:00Z'), Date.parse('2026-10-25T23:59:00Z')).length, 24);
});
