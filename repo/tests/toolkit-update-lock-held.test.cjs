'use strict';

// #1030 row 117: while one process removes a lock file another still has open, Windows keeps its name and refuses
// a create there with EPERM, and the bridge stopped on that bare error (train PR 2199 on windows-4, 18 Dec 2026:
// "EPERM: operation not permitted, open <file>"). The create now waits for it, or refuses in words the bridge's
// callers retry on. Here another process really holds the file that way.

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { spawn, spawnSync } = require('node:child_process');
const { acquireLock, releaseLock } = require('../scripts/toolkit-update-lock.cjs');

const BRIDGE = path.join(__dirname, '..', 'scripts', 'toolkit-local-bridge.cjs');
const ONLY = { skip: process.platform === 'win32' ? false : 'only Windows keeps the name of a file being removed' };

// Opens `file`, removes it while it is open (0x40, O_TEMPORARY: removed when that handle closes) and holds it so
// until its input ends, or for `ms` after the file named by `until` is there.
const HOLDER = `
const fs = require('node:fs');
const [file, until, ms] = process.argv.slice(1);
fs.writeFileSync(file, '');
const held = fs.openSync(file, 'r');
fs.closeSync(fs.openSync(file, fs.constants.O_RDWR | 0x40));
process.stdout.write('held');
process.stdin.on('end', () => process.exit(0)).resume();
if (until) { const look = setInterval(() => { if (fs.existsSync(until)) { clearInterval(look); setTimeout(() => { fs.closeSync(held); }, Number(ms)); } }, 5); }
`;

async function holding(t, name, { until = '', ms = 0 } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-lock-held-'));
  const hub = path.join(root, 'hub');
  fs.mkdirSync(hub);
  const file = path.join(hub, name);
  const holder = spawn(process.execPath, ['-e', HOLDER, file, until && path.join(hub, until), String(ms)], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  const ended = new Promise(resolve => holder.on('exit', resolve));
  t.after(async () => { holder.stdin.end(); await ended; fs.rmSync(root, { recursive: true, force: true }); });
  await new Promise((resolve, reject) => { holder.stdout.once('data', resolve); holder.once('exit', code => reject(new Error(`the holder ended: ${code}`))); });
  assert.equal(fs.existsSync(file), false, 'the file reads as gone');
  assert.throws(() => fs.writeFileSync(file, '', { flag: 'wx' }), { code: 'EPERM' }, 'and cannot be created yet');
  return { root, hub };
}

test('a lock file another process is still removing is waited for, and the lock is taken', ONLY, async t => {
  // The holder lets go a moment after the recovery marker shows this process at the create it is refused.
  const { hub } = await holding(t, 'update.lock', { until: 'update.lock.recovery', ms: 150 });
  // On a busy computer the holder can let go after the waits: then this is the plain refusal, and a retry works.
  let lock = acquireLock(hub, { hook: true, syncSource: 'test' });
  for (let tries = 0; !lock.acquired && tries < 20; tries += 1) {
    assert.match(lock.skipReason, /^Toolkit bridge lock file .* could not be created \(EPERM\)/);
    lock = acquireLock(hub, { hook: true, syncSource: 'test' });
  }
  assert.equal(lock.acquired, true);
  assert.equal(JSON.parse(fs.readFileSync(lock.lockPath, 'utf8')).token, lock.token);
  releaseLock(lock);
  assert.deepEqual(fs.readdirSync(hub), []);
});

test('one held past the waits is refused in plain words: a hook run skips, a manual run fails, and nothing is left behind', ONLY, async t => {
  for (const name of ['update.lock', 'update.lock.recovery']) {
    const { root, hub } = await holding(t, name);
    const refused = new RegExp(`^Toolkit bridge lock file .*${name.replaceAll('.', '\\.')} could not be created \\(EPERM\\): Windows refuses it while another process is still removing the last one\\. Run this again in a moment`);
    const hook = acquireLock(hub, { hook: true, syncSource: 'test' });
    assert.equal(hook.acquired, false);
    assert.match(hook.skipReason, refused);
    assert.throws(() => acquireLock(hub, { hook: false, syncSource: 'test' }), error => refused.test(error.message));
    assert.deepEqual(fs.readdirSync(hub).filter(entry => entry !== name), [], 'no marker of its own is left');
    if (name !== 'update.lock') continue;
    // The bridge's own command, as the failed run printed it.
    const bridge = spawnSync(process.execPath, [BRIDGE, '--hub', path.join(hub, 'current'), '--write', '--enable-auto-sync', '--sync-source', 'repo'],
      { cwd: path.join(__dirname, '..', '..'), encoding: 'utf8', windowsHide: true, env: { ...process.env, PATH: '', USERPROFILE: root, HOME: root, LOCALAPPDATA: root } });
    assert.notEqual(bridge.status, 0);
    assert.match(bridge.stderr, /Toolkit bridge lock file .*could not be created \(EPERM\)/);
  }
});

// #1983 PR 2230 G2 M1: Windows also refuses to remove a file another program has open (a scanner reading a file
// just written). A refused removal threw a bare error out of the lock: after a take, it lost the lock just taken;
// under a reclaim record (tombstone), it left the record behind, so that generation could not be reclaimed for a
// day. Every removal the lock makes is now a plain refusal that leaves no record behind, and a take keeps its lock.
// Each stand-in restores the real ones, so a test that sets several leaves none behind.
const REAL_PLATFORM = Object.getOwnPropertyDescriptor(process, 'platform');
const remove = fs.rmSync;
function refusingRemoval(t, pattern, times = 1, { platform = 'win32', code = 'EPERM' } = {}) {
  let left = times, refused = 0;
  Object.defineProperty(process, 'platform', { ...REAL_PLATFORM, value: platform });
  fs.rmSync = (file, ...rest) => {
    if (left > 0 && pattern.test(path.basename(String(file)))) {
      left -= 1; refused += 1;
      throw Object.assign(new Error(`${code}: operation not permitted, unlink`), { code });
    }
    return remove(file, ...rest);
  };
  t.after(() => { fs.rmSync = remove; Object.defineProperty(process, 'platform', REAL_PLATFORM); });
  return () => refused;
}
function emptyHub(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-lock-refused-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
// A process id no system gives. The id of a program that has really ended can be given to a new one at any moment, and
// the lock then rightly waits for that one.
const ENDED_PID = 2147483646;
const take = hub => acquireLock(hub, { hook: true, syncSource: 'test' });
const claims = hub => fs.readdirSync(hub).filter(name => /\.(claim|retired)-[0-9a-f]{16}$/.test(name));

test('a take whose recovery marker Windows will not let it remove keeps the lock, and the next take clears the marker', t => {
  const hub = emptyHub(t);
  const refused = refusingRemoval(t, /^update\.lock\.recovery$/);
  const lock = take(hub);
  assert.equal(refused(), 1);
  assert.equal(lock.acquired, true, JSON.stringify(lock));
  assert.equal(JSON.parse(fs.readFileSync(lock.lockPath, 'utf8')).token, lock.token, 'the lock on disk is this take\'s');
  releaseLock(lock);
  const next = take(hub);
  assert.equal(next.acquired, true, JSON.stringify(next));
  releaseLock(next);
  assert.deepEqual(fs.readdirSync(hub).filter(name => /^update\.lock(\.recovery)?$/.test(name)), [], 'no lock or marker is left');
});

test('a reclaim Windows refuses is a plain refusal that leaves no reclaim record, and the next take reclaims', t => {
  const cases = [
    // A recovery marker an ended session left.
    ['update.lock.recovery', /^update\.lock\.recovery$/],
    // A displaced lock an ended session left.
    [`update.lock.displaced.${crypto.randomUUID()}`, /^update\.lock\.displaced\.[0-9a-f-]+$/],
    // A lock an ended session left: it is displaced, and the displaced copy's removal is refused.
    ['update.lock', /^update\.lock\.displaced\.[0-9a-f-]+$/],
  ];
  for (const [name, pattern] of cases) {
    const hub = emptyHub(t);
    fs.writeFileSync(path.join(hub, name), JSON.stringify({ created_at: new Date().toISOString(), pid: ENDED_PID, token: 'ended' }));
    const refused = refusingRemoval(t, pattern);
    const first = take(hub);
    assert.equal(refused(), 1, name);
    assert.deepEqual([first.acquired, first.refused], [false, true], `${name}: ${JSON.stringify(first)}`);
    assert.match(first.skipReason, /could not be removed \(EPERM\)/, name);
    assert.deepEqual(claims(hub), [], `${name}: no reclaim record is left`);
    const next = take(hub);
    assert.equal(next.acquired, true, `${name}: ${JSON.stringify(next)}`);
    releaseLock(next);
    assert.deepEqual(fs.readdirSync(hub).filter(entry => !/\.(claim|retired)-[0-9a-f]{16}$/.test(entry)), [], `${name}: only spent records are left`);
  }
});

// #1983 PR 2230 G2 round 2. L5: four branches had no test that failed without them. L4: the lock's own release threw
// a bare EPERM, so a bridge run failed after its work was done. L3: a session Windows refused both the marker removal
// and its reclaim record's removal for its whole life left that record, so later sessions were refused for a day.
const markerFrom = (hub, pid = ENDED_PID) => {
  const marker = path.join(hub, 'update.lock.recovery');
  fs.writeFileSync(marker, JSON.stringify({ created_at: new Date().toISOString(), pid, token: 'ended' }));
  return marker;
};
const identity = raw => crypto.createHash('sha256').update(raw, 'utf8').digest('hex').slice(0, 16);
// A reclaim record as a run makes it, for the marker at `marker`.
const recordFor = (marker, pid) => {
  const of = identity(fs.readFileSync(marker, 'utf8'));
  const record = `${marker}.claim-${of}`;
  fs.writeFileSync(record, JSON.stringify({ created_at: new Date().toISOString(), pid, token: 'ended', reclaimed_marker_identity: of }));
  return record;
};
const busy = () => Object.assign(new Error('EBUSY: resource busy or locked, open'), { code: 'EBUSY' });

test('a reclaim that cannot re-read the marker leaves no reclaim record, and the next take reclaims', t => {
  const hub = emptyHub(t);
  const marker = markerFrom(hub);
  const read = fs.readFileSync;
  let reads = 0;
  // The first read is the inspection; the second is the re-read under the record.
  fs.readFileSync = (file, ...rest) => { if (String(file) === marker && ++reads === 2) throw busy(); return read(file, ...rest); };
  t.after(() => { fs.readFileSync = read; });
  const first = take(hub);
  fs.readFileSync = read;
  assert.equal(reads, 2);
  assert.equal(first.acquired, false, JSON.stringify(first));
  assert.match(first.skipReason, /could not be read while being reclaimed \(EBUSY\)/);
  assert.deepEqual(claims(hub), [], 'no reclaim record is left');
  const next = take(hub);
  assert.equal(next.acquired, true, JSON.stringify(next));
  releaseLock(next);
});

test('a retirement that cannot re-read the displaced lock leaves no record, and the next take retires it', t => {
  const hub = emptyHub(t);
  const displaced = path.join(hub, `update.lock.displaced.${crypto.randomUUID()}`);
  fs.writeFileSync(displaced, JSON.stringify({ created_at: new Date().toISOString(), pid: ENDED_PID, token: 'ended' }));
  const first = acquireLock(hub, { hook: true, syncSource: 'test' }, {
    readDisplacedEvidence: (file, phase) => { if (phase === 'retirement-verification') throw busy(); return fs.readFileSync(file, 'utf8'); }
  });
  assert.equal(first.acquired, false, JSON.stringify(first));
  assert.match(first.skipReason, /became unreadable during retirement verification \(EBUSY\)/);
  assert.deepEqual(claims(hub), [], 'no retirement record is left');
  assert.equal(fs.existsSync(displaced), true, 'the displaced lock is kept while it cannot be read');
  const next = take(hub);
  assert.equal(next.acquired, true, JSON.stringify(next));
  assert.equal(fs.existsSync(displaced), false, 'the next take retired it');
  releaseLock(next);
});

test('a reclaim record Windows would not let go of is removed at the next lock call, not left beside a new one', t => {
  const hub = emptyHub(t);
  markerFrom(hub);
  // The marker's removal is refused, then the removal of the record it was reclaimed under.
  const refused = refusingRemoval(t, /^update\.lock\.recovery(\.claim-[0-9a-f]{16})?$/, 2);
  const first = take(hub);
  assert.equal(refused(), 2);
  assert.deepEqual([first.acquired, first.refused], [false, true], JSON.stringify(first));
  assert.equal(claims(hub).length, 1, 'the record is kept for now');
  const next = take(hub);
  assert.equal(next.acquired, true, JSON.stringify(next));
  assert.equal(claims(hub).length, 1, 'the kept record went first, so the reclaim made the only one there');
  releaseLock(next);
});

test('a removal refused on another system, or for a reason that does not pass, is thrown as it is', t => {
  for (const [platform, code] of [['linux', 'EPERM'], ['darwin', 'EACCES'], ['win32', 'EIO']]) {
    const hub = emptyHub(t);
    markerFrom(hub);
    const refused = refusingRemoval(t, /^update\.lock\.recovery$/, 1, { platform, code });
    assert.throws(() => take(hub), error => error.code === code && !error.refused, `${platform} ${code}`);
    assert.equal(refused(), 1, `${platform} ${code}`);
    // The lock's own release too: only a Windows refusal is reported and left; anything else is thrown.
    const lock = take(hub);
    assert.equal(lock.acquired, true, JSON.stringify(lock));
    const release = refusingRemoval(t, /^update\.lock$/, 1, { platform, code });
    assert.throws(() => releaseLock(lock), error => error.code === code && !error.refused, `release: ${platform} ${code}`);
    assert.equal(release(), 1, `release: ${platform} ${code}`);
    releaseLock(lock);
  }
});

test('a release Windows refuses for a moment is tried again, and one it keeps refusing is reported in plain words and taken over later', t => {
  const hub = emptyHub(t);
  const lock = take(hub);
  const refused = refusingRemoval(t, /^update\.lock$/, 2);
  releaseLock(lock);
  assert.equal(refused(), 2);
  assert.equal(fs.existsSync(lock.lockPath), false, 'the third try removed it');

  // A run that tries once more after each of two short waits, then reports and leaves the lock with its own id.
  const kept = acquireLock(hub, { hook: true, syncSource: 'test', createWaits: [1, 1] });
  const keeps = refusingRemoval(t, /^update\.lock$/, 3);
  const written = [];
  const write = process.stderr.write;
  process.stderr.write = chunk => { written.push(String(chunk)); return true; };
  try {
    assert.doesNotThrow(() => releaseLock(kept));
  } finally {
    process.stderr.write = write;
  }
  assert.equal(keeps(), 3);
  assert.equal(written.length, 1, written.join(''));
  assert.match(written[0], /^Toolkit bridge lock file .*update\.lock could not be removed \(EPERM\): Windows refuses it while another program has it open\. It keeps this run's id, so the next run takes it over once this one has ended\.\n$/);
  assert.equal(JSON.parse(fs.readFileSync(kept.lockPath, 'utf8')).token, kept.token, 'the lock is left with this run\'s id');
  const next = take(hub);
  assert.equal(next.acquired, true, JSON.stringify(next));
  releaseLock(next);
  assert.deepEqual(fs.readdirSync(hub), []);
});

// A session of its own: it may refuse, as Windows does, removals of names matching `always` for its whole life and of
// names matching `once` the first time. It tries the lock again on a plain refusal, as the lock's callers do (up to
// `tries` times), prints its take, holds what it took until its input ends, then releases. It poses as Windows only
// while it takes the lock, and ends by itself if a test stops waiting for it. With `at` it stops in the middle of its
// take, the first time it gets there, until the test lets it go on: once it has 'created' a file whose name matches
// `file` and not written it yet, once it has 'written' that file whole, or once it has 'removed' it.
const LOCK = path.join(__dirname, '..', 'scripts', 'toolkit-update-lock.cjs');
const SESSION = `
const fs = require('node:fs');
const path = require('node:path');
const [lockModule, hub, always, once, tries, at, file, signals] = process.argv.slice(1);
const { acquireLock, releaseLock } = require(lockModule);
const { stdin, stdout } = process;
// A session never outlives a test that stopped waiting for it.
setTimeout(() => process.exit(3), 60000).unref();
let stopped = false;
const stop = (step, target) => {
  if (stopped || step !== at || !new RegExp(file).test(path.basename(String(target)))) return;
  stopped = true;
  fs.closeSync(fs.openSync(path.join(signals, 'stopped'), 'w'));
  for (const until = Date.now() + 60000; !fs.existsSync(path.join(signals, 'go-on'));) {
    if (Date.now() > until) process.exit(3);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
  }
};
if (at) {
  // As fs.writeFileSync creates a file: it opens it, then writes it. Its time is this process's own, which a test run
  // can move ahead, since a file that names no owner is judged by that.
  fs.writeFileSync = (target, body, options) => {
    const open = fs.openSync(target, options.flag);
    fs.futimesSync(open, new Date(), new Date());
    try { stop('created', target); fs.writeSync(open, body); } finally { fs.closeSync(open); }
    stop('written', target);
  };
  const remove = fs.rmSync;
  fs.rmSync = (target, ...rest) => { remove(target, ...rest); stop('removed', target); };
}
const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
if (always || once) {
  const remove = fs.rmSync;
  const refusedOnce = new Set();
  fs.rmSync = (file, ...rest) => {
    const name = path.basename(String(file));
    const refuse = (always && new RegExp(always).test(name)) || (once && new RegExp(once).test(name) && !refusedOnce.has(name));
    if (refuse) { refusedOnce.add(name); throw Object.assign(new Error('EPERM: operation not permitted, unlink'), { code: 'EPERM' }); }
    return remove(file, ...rest);
  };
}
const take = () => {
  if (always || once) Object.defineProperty(process, 'platform', { ...realPlatform, value: 'win32' });
  try { return acquireLock(hub, { hook: true, syncSource: 'test' }); } finally { Object.defineProperty(process, 'platform', realPlatform); }
};
let lock = take();
for (let n = 1; lock.refused && n < Number(tries); n += 1) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  lock = take();
}
stdout.write(JSON.stringify(lock) + '\\n');
stdin.on('end', () => releaseLock(lock)).resume();
`;
function session(t, hub, { always = '', once = '', tries = 1, at = '', file = '' } = {}) {
  const signals = at ? fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-lock-signals-')) : '';
  const child = spawn(process.execPath, ['-e', SESSION, LOCK, hub, always, once, String(tries), at, file, signals], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  const ended = new Promise(resolve => child.on('exit', resolve));
  const took = new Promise((resolve, reject) => {
    let out = '';
    child.stdout.on('data', chunk => { out += chunk; if (out.includes('\n')) resolve(JSON.parse(out)); });
    child.once('exit', code => reject(new Error(`the session ended before it printed its take: ${code}`)));
  });
  const goOn = () => { if (at) fs.writeFileSync(path.join(signals, 'go-on'), ''); };
  const end = () => { goOn(); child.stdin.end(); return ended; };
  t.after(async () => { await end(); if (at) fs.rmSync(signals, { recursive: true, force: true }); });
  // Settles once the session has stopped at `at`; a session that ends or takes the lock first never got there.
  const stopped = async () => {
    let over = '';
    took.then(taken => { over = JSON.stringify(taken); }, error => { over = error.message; });
    while (!fs.existsSync(path.join(signals, 'stopped'))) {
      assert.equal(over, '', `the session never stopped at ${at} ${file}`);
      await new Promise(resolve => setTimeout(resolve, 5));
    }
  };
  return { took, end, goOn, stopped };
}

test('a reclaim record Windows would not let go of is removed when its session ends', { timeout: 120000 }, async t => {
  const hub = emptyHub(t);
  markerFrom(hub);
  const refused = session(t, hub, { always: '^update\\.lock\\.recovery$', once: '\\.claim-[0-9a-f]{16}$' });
  const first = await refused.took;
  assert.deepEqual([first.acquired, first.refused], [false, true], JSON.stringify(first));
  assert.equal(claims(hub).length, 1, 'the record is kept while the session runs');
  await refused.end();
  assert.deepEqual(claims(hub), [], 'its exit removed it');
});

// Every refusal one of two sessions can get while the other clears what an ended session left, and takes the lock. The
// tests below stop a session at each point of that, and get each. A file is created first and written next, so a
// session can also read one the other has created and not written yet: it names no owner, and counts as fresh.
const YIELDS = {
  reclaimed: /^Toolkit bridge lock recovery marker at .*update\.lock\.recovery was already reclaimed by another process$/,
  recreated: /^Toolkit bridge lock recovery marker at .*update\.lock\.recovery was re-created by another process$/,
  markerUnwritten: /^fresh Toolkit bridge lock recovery marker exists at .*update\.lock\.recovery$/,
  markerHeld: /^Toolkit bridge lock recovery at .*update\.lock\.recovery is in progress by live process \d+$/,
  lockUnwritten: /^fresh Toolkit bridge lock exists at .*update\.lock$/,
  lockHeld: /^Toolkit bridge lock at .*update\.lock is held by live process \d+$/
};
// The two takes of a pair: one has the lock, and the other yielded for a reason of `why`.
function oneTakesOneYields(takes, why = Object.keys(YIELDS)) {
  assert.equal(takes.filter(one => one.acquired).length, 1, JSON.stringify(takes));
  const { skipReason } = takes.find(one => !one.acquired);
  assert.ok(why.some(name => YIELDS[name].test(skipReason)), `${why}: ${skipReason}`);
}

// What a pair must never pass with, however its refusals read.
for (const [input, takes] of [
  ['both yield, so the lock is wedged', ['update.lock.recovery was already reclaimed by another process', 'update.lock.recovery was already reclaimed by another process']],
  ['both have the lock', ['', '']],
  ['one yields to a displaced lock that nobody here left', ['', 'Toolkit bridge acquisition blocked: fresh displaced lock evidence at /hub/update.lock.displaced.1 has no verifiable owner; failing closed']],
  ['one could not read the marker', ['', 'Toolkit bridge lock recovery marker at /hub/update.lock.recovery could not be read while being reclaimed (EBUSY)']]
]) test(`a pair of takes is not called good when ${input}`, () => {
  assert.throws(() => oneTakesOneYields(takes.map(skipReason => ({ acquired: !skipReason, skipReason }))), { code: 'ERR_ASSERTION' });
});

test('a session Windows refuses every removal for its whole life leaves no wedge: of two later sessions one takes the lock, and the other yields while it holds it', { timeout: 120000 }, async t => {
  const hub = emptyHub(t);
  markerFrom(hub);
  const refused = session(t, hub, { always: '^update\\.lock\\.recovery(\\.claim-[0-9a-f]{16})?$' });
  const first = await refused.took;
  assert.deepEqual([first.acquired, first.refused], [false, true], JSON.stringify(first));
  await refused.end();
  assert.equal(claims(hub).length, 1, 'the ended session left its reclaim record, and the marker it was for');
  assert.equal(fs.existsSync(path.join(hub, 'update.lock.recovery')), true);

  const later = [session(t, hub, { tries: 50 }), session(t, hub, { tries: 50 })];
  const takes = await Promise.all(later.map(one => one.took));
  oneTakesOneYields(takes);
  await Promise.all(later.map(one => one.end()));
  const next = take(hub);
  assert.equal(next.acquired, true, JSON.stringify(next));
  releaseLock(next);
});

const RECORD = '\\.claim-[0-9a-f]{16}$', MARKER = '^update\\.lock\\.recovery$', LOCK_FILE = '^update\\.lock$';
for (const [input, firstStop, winner, why, secondStop] of [
  ['the first has created its reclaim record and not written it', ['created', RECORD], 'first', 'reclaimed'],
  ['the first has written its reclaim record', ['written', RECORD], 'first', 'reclaimed'],
  ['the first has removed the marker the ended session left, and the second makes its own', ['removed', MARKER], 'second', 'recreated', ['written', MARKER]],
  ['the first has removed the marker the ended session left, and the second takes the lock', ['removed', MARKER], 'second', 'lockHeld'],
  ['the first has created its own marker and not written it', ['created', MARKER], 'first', 'markerUnwritten'],
  ['the first has written its own marker', ['written', MARKER], 'first', 'markerHeld'],
  ['the first has created the lock and not written it', ['created', LOCK_FILE], 'first', 'lockUnwritten'],
  ['the first has written the lock', ['written', LOCK_FILE], 'first', 'lockHeld']
]) test(`of two sessions that clear what an ended one left, one takes the lock, the other yields, and nothing is wedged: ${input}`, { timeout: 120000 }, async t => {
  const hub = emptyHub(t);
  recordFor(markerFrom(hub), ENDED_PID);
  const stopAt = ([at, file] = []) => session(t, hub, { at, file });
  const first = stopAt(firstStop);
  await first.stopped();
  const second = stopAt(secondStop);
  // The second gets as far as it can, or to its own stop, before the first goes on.
  await (secondStop ? second.stopped() : second.took);
  first.goOn();
  await first.took;
  second.goOn();
  const takes = [await first.took, await second.took];
  oneTakesOneYields(takes, [why]);
  assert.equal(takes[winner === 'first' ? 0 : 1].acquired, true, JSON.stringify(takes));
  await Promise.all([first.end(), second.end()]);
  const next = take(hub);
  assert.equal(next.acquired, true, JSON.stringify(next));
  releaseLock(next);
  assert.deepEqual(fs.readdirSync(hub).filter(name => !claims(hub).includes(name)), [], 'only spent records are left');
});

test('of two takes that find a reclaim record its maker left, only the first to claim it goes ahead', t => {
  const hub = emptyHub(t);
  const marker = markerFrom(hub, 999999);
  recordFor(marker, 999999);
  // Another take runs whole between this one reading the ended record and claiming it.
  const liveness = pid => (Number(pid) === process.pid ? 'alive' : 'dead');
  let inner = null;
  const outer = acquireLock(hub, { hook: true, syncSource: 'test' }, {
    liveness,
    afterRecordInspect: () => { if (!inner) inner = acquireLock(hub, { hook: true, syncSource: 'test' }, { liveness }); }
  });
  assert.equal(inner?.acquired, true, JSON.stringify(inner));
  assert.equal(outer.acquired, false, JSON.stringify(outer));
  assert.match(outer.skipReason, /already reclaimed by another process/);
  assert.equal(JSON.parse(fs.readFileSync(inner.lockPath, 'utf8')).token, inner.token, 'the lock is the first take\'s');
  assert.equal(claims(hub).length, 2, 'the ended record and the one claim of it');
  releaseLock(inner);
});

test('a take that claims an ended record which has meanwhile been replaced yields, and leaves the marker alone', t => {
  const hub = emptyHub(t);
  const marker = markerFrom(hub, 999999);
  const record = recordFor(marker, 999999);
  const before = fs.readFileSync(marker, 'utf8');
  // After this take reads the ended record, it is aged out and a live run makes it again for the same marker.
  const liveness = pid => (Number(pid) === process.pid ? 'alive' : 'dead');
  const taken = acquireLock(hub, { hook: true, syncSource: 'test' }, {
    liveness,
    afterRecordInspect: () => fs.writeFileSync(record, JSON.stringify({ created_at: new Date().toISOString(), pid: process.pid, token: 'live' }))
  });
  assert.equal(taken.acquired, false, JSON.stringify(taken));
  assert.match(taken.skipReason, /already reclaimed by another process/);
  assert.equal(fs.readFileSync(marker, 'utf8'), before, 'the marker the live run reclaims is not touched');
  assert.deepEqual(claims(hub), [path.basename(record)], 'this take dropped its own claim');
});

// A record whose bytes are the marker's own names itself: taking it over would mean claiming it again, without end.
// (Two tests here once wrote such a record when the marker and it were made in the same millisecond, and the test
// file never ended.) The take runs in a process of its own, so a walk that never ends fails here instead.
test('a reclaim record whose bytes name itself is passed over, so a take always ends', t => {
  const hub = emptyHub(t);
  const marker = markerFrom(hub);
  const raw = fs.readFileSync(marker, 'utf8');
  fs.writeFileSync(`${marker}.claim-${identity(raw)}`, raw);
  const run = spawnSync(process.execPath, ['-e', "process.stdout.write(JSON.stringify(require(process.argv[1]).acquireLock(process.argv[2], { hook: true, syncSource: 'test' })))", LOCK, hub],
    { encoding: 'utf8', timeout: 20000, windowsHide: true });
  assert.equal(run.error?.code, undefined, 'the take ended in time');
  const taken = JSON.parse(run.stdout);
  assert.equal(taken.acquired, false, run.stdout);
  assert.match(taken.skipReason, /already reclaimed by another process/);
});

// #1983 PR 2243 G2 L2: the retirement of a displaced lock takes over a record an ended run left, as a marker reclaim
// does; with a plain create instead, the record refused every later take for a day.
test('a retirement record a run left when it ended is taken over, and the next take retires the displaced lock and takes the lock', t => {
  const hub = emptyHub(t);
  const displaced = path.join(hub, `update.lock.displaced.${crypto.randomUUID()}`);
  fs.writeFileSync(displaced, JSON.stringify({ created_at: new Date().toISOString(), pid: ENDED_PID, token: 'ended' }));
  const of = identity(fs.readFileSync(displaced, 'utf8'));
  const record = `${displaced}.retired-${of}`;
  fs.writeFileSync(record, JSON.stringify({ created_at: new Date().toISOString(), pid: ENDED_PID, retired_identity: of }));
  const taken = take(hub);
  assert.equal(taken.acquired, true, JSON.stringify(taken));
  assert.equal(fs.existsSync(displaced), false, 'the displaced lock was retired');
  assert.equal(fs.existsSync(record), true, 'the ended record is taken over, never removed');
  assert.equal(claims(hub).length, 2, 'the ended record and the one that took it over');
  releaseLock(taken);
});

test('a record that took over an ended one, left in turn by a run that ended, is taken over the same way', t => {
  const hub = emptyHub(t);
  const marker = markerFrom(hub);
  const first = recordFor(marker, ENDED_PID);
  const raw = fs.readFileSync(first, 'utf8');
  const second = `${marker}.claim-${identity(raw)}`;
  fs.writeFileSync(second, JSON.stringify({ created_at: new Date().toISOString(), pid: ENDED_PID, token: 'ended-too', took_over: path.basename(first) }));
  const taken = take(hub);
  assert.equal(taken.acquired, true, JSON.stringify(taken));
  assert.equal(fs.existsSync(marker), false, 'the marker the ended runs left was reclaimed');
  assert.equal(claims(hub).length, 3, 'both ended records and the one that took the second over');
  releaseLock(taken);
});

// #1983 PR 2243 G2 L1 and L3: a record of a chain can reach the 24 h cleanup age while a take walks the chain, and a
// live run can then make it again and go ahead with the marker. The take re-read only the last record (a swap of the
// first went ahead, so two runs held the marker), and re-reading only the first lets a swap of the last through. A
// record cleaned up and not made again yet is a change too, since a live run may make it next.
for (const [position, change] of [['first', 'a live run makes again'], ['last', 'a live run makes again'], ['first', 'the cleanup removes']]) {
  test(`a take over a chain whose ${position} record ${change} mid-walk yields, and leaves the marker alone`, t => {
    const hub = emptyHub(t);
    const marker = markerFrom(hub, 999999);
    const before = fs.readFileSync(marker, 'utf8');
    const first = recordFor(marker, 999999);
    const last = `${marker}.claim-${identity(fs.readFileSync(first, 'utf8'))}`;
    fs.writeFileSync(last, JSON.stringify({ created_at: new Date().toISOString(), pid: 999999, token: 'ended-too', took_over: path.basename(first) }));
    const swapped = position === 'first' ? first : last;
    const removed = change === 'the cleanup removes';
    const liveness = pid => (Number(pid) === process.pid ? 'alive' : 'dead');
    let inspected = 0;
    // The change comes once the take has read both records, as it is about to make the next one.
    const taken = acquireLock(hub, { hook: true, syncSource: 'test' }, {
      liveness,
      afterRecordInspect: () => {
        if (++inspected !== 2) return;
        if (removed) fs.rmSync(swapped);
        else fs.writeFileSync(swapped, JSON.stringify({ created_at: new Date().toISOString(), pid: process.pid, token: 'live' }));
      }
    });
    assert.equal(inspected, 2, 'the take walked both records');
    assert.equal(taken.acquired, false, JSON.stringify(taken));
    assert.match(taken.skipReason, /already reclaimed by another process/);
    assert.equal(fs.readFileSync(marker, 'utf8'), before, 'the marker a live run reclaims is not touched');
    const left = [first, last].filter(record => !removed || record !== swapped).map(record => path.basename(record));
    assert.deepEqual(claims(hub).sort(), left.sort(), 'this take dropped its own record');
  });
}
