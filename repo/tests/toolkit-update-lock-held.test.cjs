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
function refusingRemoval(t, pattern, times = 1) {
  let left = times, refused = 0;
  Object.defineProperty(process, 'platform', { ...REAL_PLATFORM, value: 'win32' });
  fs.rmSync = (file, ...rest) => {
    if (left > 0 && pattern.test(path.basename(String(file)))) {
      left -= 1; refused += 1;
      throw Object.assign(new Error('EPERM: operation not permitted, unlink'), { code: 'EPERM' });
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
const endedPid = () => spawnSync(process.execPath, ['-e', ''], { windowsHide: true }).pid;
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
    fs.writeFileSync(path.join(hub, name), JSON.stringify({ created_at: new Date().toISOString(), pid: endedPid(), token: 'ended' }));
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
