'use strict';

// #1983 S2: one session's failed refresh of the merged binding no longer stops every session's
// governed writes. A transient failure leaves a read under 24 hours old fresh, as a note; a failure
// that says the read may not be the merged binding (or one this copy does not know) still holds; and
// refreshes of one repository run one at a time, a waiting session using the read the other finished.

const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { governedHome, makeGoverned, recordMerged } = require('./toolkit-governed-fixture-support.cjs');

const repoRoot = path.resolve(__dirname, '..', '..');
const scripts = path.join(repoRoot, 'repo', 'scripts');
const governance = require(path.join(scripts, 'toolkit-governance-state.cjs'));
const bindingCache = require(path.join(scripts, 'toolkit-governance-binding.cjs'));
const gate = require(path.join(scripts, 'toolkit-governance-gate.cjs'));
const programme = require(path.join(repoRoot, 'skills', 'github-program-reconciler', 'scripts', 'programme.cjs'));

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const SHA = 'c'.repeat(40);
// The codes a read under 24 hours old stands through, written out so a copy without the list fails on
// what it does, not on the missing list.
const TRANSIENT = ['cache-unwritable', 'fetch-failed', 'git-not-started', 'hooks-unguarded', 'read-timed-out', 'refresh-busy', 'refresh-failed', 'remote-unreachable'];
// Every code the reader treats as untrusted, and one no copy writes yet.
const UNTRUSTED = ['remote-redirected', 'shell-setting-refused', 'ref-moved', 'default-branch-unknown', 'commit-unreadable', 'tree-unreadable', 'blob-unreadable', 'config-unreadable', 'repository-unreadable', 'zz-new-code'];

function scratch(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-refresh-freshness-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

// A governed repository in the shared scratch home, with a good read of its enabled binding `ageMs` old.
function governed(t, name, { ageMs = MINUTE } = {}) {
  governedHome();
  const repo = makeGoverned(path.join(scratch(t), name), name);
  recordMerged(repo, { text: JSON.stringify(enabledBinding(name)), now: new Date(Date.now() - ageMs) });
  return repo;
}

function enabledBinding(name) {
  return { schema: 'toolkit.programme-binding.v2', repository: `toolkit-test-fixture/${name}`, governance: 'enabled', parents: [{ issue: 7, record_prefix: 'INT-FX-' }],
    store: { kind: 'github', repository: 'toolkit-test-fixture/store', branch: 'main', path: 'state/' }, required_checks: ['validate'] };
}

const stateFolder = () => governance.userStateDirectory({});
const entryOf = repo => bindingCache.readBindingCache(governance.readIdentity(repo), stateFolder());
// Another session's later refresh failed with `code`, as an older or this Toolkit copy records it.
// `good` is the read to mark (by default the one cached now).
function markFailed(repo, code, { at = true, good = entryOf(repo) } = {}) {
  const { refresh_error: _error, refresh_error_at: _at, ...read } = good;
  bindingCache.writeCache(stateFolder(), { ...read, refresh_error: code, ...(at ? { refresh_error_at: new Date().toISOString() } : {}) });
}

// A programme command stopped right after governance admitted it.
const STOP = { request: () => { throw Object.assign(new Error('admitted'), { code: 'ADMITTED' }); }, graphql: () => { throw Object.assign(new Error('admitted'), { code: 'ADMITTED' }); } };
function programmeOpens(repo) {
  try { programme.openContext({ 'repo-root': repo }, { transport: STOP, toolkitVersion: '0.0.0' }); } catch (error) { return error; }
  return null;
}

const ok = text => ({ status: 0, stdout: Buffer.from(text), stderr: Buffer.alloc(0) });
const failed = () => ({ status: 1, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) });
// A git stand-in for one repository: `answers` replaces any subcommand's answer.
function standIn(repo, answers = {}) {
  const remote = governance.readIdentity(repo).remote.canonical;
  return (args, options) => {
    while (args[0] === '-c') args = args.slice(2);
    const key = args[0] === 'ls-remote' && args[1] === '--get-url' ? 'get-url' : args[0];
    if (answers[key]) return answers[key](args, options);
    if (key === 'get-url') return ok(`${remote}\n`);
    if (key === 'ls-remote') return ok(`ref: refs/heads/main\tHEAD\n${SHA}\tHEAD\n`);
    if (key === 'fetch') return ok('');
    if (key === 'rev-parse') return ok(`${SHA}\n`);
    if (key === 'ls-tree') return ok('');
    return failed();
  };
}
const refresh = (repo, options) => bindingCache.refreshBindingCache(governance.readIdentity(repo), stateFolder(), { environment: {}, deadline: Date.now() + 5000, ...options });

// ---- reader: transient failures leave a fresh read fresh (DONE WHEN 1) -------------------------------

test('a transient failure after a good read under 24 hours old keeps it fresh, and a programme write still opens', (t) => {
  const repo = governed(t, 'transient');
  const good = entryOf(repo);
  for (const code of TRANSIENT) {
    markFailed(repo, code, { good });
    const state = governance.governanceState(repo);
    assert.deepEqual([state.state, state.rule, state.merged.fresh, state.programme_records_bind, state.governed_effects_hold], ['ENABLED', 'M1', true, true, false], code);
    assert.ok(state.notes.includes('last-refresh-failed'), code);
    assert.ok(!state.notes.includes('could-not-check-governance'), code);
    const refused = programmeOpens(repo);
    assert.equal(refused && refused.code, 'ADMITTED', `${code}: ${refused && refused.message}`);
    assert.equal(governance.taskAutoMerge(repo).fresh, true, `${code}: the merged switches stay read`);
    const line = gate.decidedLine(state);
    assert.match(line, /^Toolkit governance: ENABLED for this repository\./, code);
    assert.ok(line.includes(`A later read of GitHub failed (${bindingCache.refreshCause(code)}); the last good read of the merged binding (`), line);
    assert.doesNotMatch(line, /couldn't check governance|over 24 hours ago/, code);
  }
});

test('the same failure on a read over 24 hours old still holds, naming the age', (t) => {
  const repo = governed(t, 'transient-stale', { ageMs: 24 * HOUR + MINUTE });
  markFailed(repo, 'fetch-failed');
  const state = governance.governanceState(repo);
  assert.deepEqual([state.state, state.merged.fresh, state.programme_records_bind, state.governed_effects_hold], ['ENABLED', false, false, true]);
  assert.ok(state.notes.includes('merged-binding-stale'));
  const refused = programmeOpens(repo);
  assert.equal(refused && refused.code, 'GITHUB_GOVERNANCE_OFF');
  assert.match(refused.message, /last read over 24 hours ago or not at all/);
});

// ---- reader: untrusted and unknown failures hold (DONE WHEN 2) ---------------------------------------

test('a failure that means the read may not be the merged binding holds governed writes, naming the cause', (t) => {
  const repo = governed(t, 'untrusted');
  const good = entryOf(repo);
  for (const code of UNTRUSTED) {
    for (const at of [true, false]) {
      markFailed(repo, code, { at, good });
      const state = governance.governanceState(repo);
      assert.deepEqual([state.state, state.merged.fresh, state.programme_records_bind, state.governed_effects_hold], ['ENABLED', false, false, true], `${code} (${at ? 'with' : 'without'} a time)`);
      assert.ok(state.notes.includes('could-not-check-governance'), code);
      const refused = programmeOpens(repo);
      assert.equal(refused && refused.code, 'GITHUB_GOVERNANCE_OFF', code);
      assert.ok(refused.message.includes(`the last read of the binding merged on the default branch failed (${bindingCache.refreshCause(code)})`), refused.message);
      assert.doesNotMatch(refused.message, /over 24 hours ago/, `${code}: a read minutes old is never called a day old`);
      assert.equal(governance.taskAutoMerge(repo).fresh, false, code);
    }
  }
  // A mark that is not a plain code reads as untrusted too.
  bindingCache.writeCache(stateFolder(), { ...good, refresh_error: 42 });
  assert.equal(governance.governanceState(repo).programme_records_bind, false);
});

test('only the listed transient codes leave a read standing', () => {
  assert.deepEqual([...bindingCache.TRANSIENT_REFRESH_ERRORS].sort(), TRANSIENT);
  for (const code of UNTRUSTED) assert.equal(bindingCache.transientRefreshError(code), false, code);
  for (const value of [null, undefined, '', 'FETCH-FAILED', ' fetch-failed', 7]) assert.equal(bindingCache.transientRefreshError(value), false, String(value));
  for (const code of bindingCache.TRANSIENT_REFRESH_ERRORS) assert.notEqual(bindingCache.refreshCause(code), 'an unrecognised read failure', code);
});

// ---- writer: what a failed refresh records -----------------------------------------------------------

test('a refresh that fails transiently marks the read it began from, with its time, and the read stays fresh', (t) => {
  const repo = governed(t, 'writer-fetch-failed');
  const before = entryOf(repo);
  const result = refresh(repo, { runGit: standIn(repo, { fetch: failed }) });
  assert.deepEqual([result.refreshed, result.error], [false, 'fetch-failed']);
  const after = entryOf(repo);
  assert.deepEqual([after.fetched_at, after.commit, after.refresh_error], [before.fetched_at, before.commit, 'fetch-failed']);
  assert.ok(Number.isFinite(Date.parse(after.refresh_error_at)));
  assert.equal(governance.governanceState(repo).programme_records_bind, true);
});

test('a failure never marks a newer good read another session wrote meanwhile', (t) => {
  const repo = governed(t, 'writer-compare');
  const newer = { ...entryOf(repo), fetched_at: new Date().toISOString(), commit: 'd'.repeat(40) };
  // An older Toolkit copy takes no lock: its good read lands while this refresh's fetch fails.
  const result = refresh(repo, { runGit: standIn(repo, { fetch: () => { bindingCache.writeCache(stateFolder(), newer); return failed(); } }) });
  assert.equal(result.error, 'fetch-failed');
  const after = entryOf(repo);
  assert.deepEqual([after.fetched_at, after.commit, after.refresh_error], [newer.fetched_at, newer.commit, undefined]);
  // The same for an untrusted failure.
  const again = { ...newer, fetched_at: new Date(Date.now() + 1000).toISOString() };
  refresh(repo, { runGit: standIn(repo, { 'get-url': () => { bindingCache.writeCache(stateFolder(), again); return ok('https://example.com/elsewhere.git\n'); } }) });
  assert.equal(entryOf(repo).refresh_error, undefined);
});

test('a transient failure never replaces a mark that holds', (t) => {
  const repo = governed(t, 'writer-keeps-hold');
  markFailed(repo, 'remote-redirected');
  refresh(repo, { runGit: standIn(repo, { fetch: failed }) });
  assert.equal(entryOf(repo).refresh_error, 'remote-redirected');
  assert.equal(governance.governanceState(repo).programme_records_bind, false);
  // A good read clears it.
  assert.equal(refresh(repo, { runGit: standIn(repo) }).refreshed, true);
  assert.equal(entryOf(repo).refresh_error, undefined);
});

test('the default branch moving once during a read is read again; moving twice holds', (t) => {
  const repo = governed(t, 'writer-ref-moved');
  let reads = 0;
  const movingOnce = standIn(repo, { 'rev-parse': () => ok(`${++reads === 1 ? 'e'.repeat(40) : SHA}\n`) });
  const once = refresh(repo, { runGit: movingOnce });
  assert.deepEqual([once.refreshed, once.error, reads], [true, null, 2]);
  assert.equal(entryOf(repo).refresh_error, undefined);
  const always = refresh(repo, { runGit: standIn(repo, { 'rev-parse': () => ok(`${'e'.repeat(40)}\n`) }) });
  assert.equal(always.error, 'ref-moved');
  assert.equal(entryOf(repo).refresh_error, 'ref-moved');
  assert.equal(governance.governanceState(repo).programme_records_bind, false);
});

// ---- one refresh per repository at a time (DONE WHEN 3) ----------------------------------------------

function runChildren(count, repo, folder, log, { startAt = Date.now() + 1500, refuseMarkerMs = 0 } = {}) {
  const child = path.join(__dirname, 'support', 'governance-refresh-child.cjs');
  return Promise.all(Array.from({ length: count }, () => new Promise((resolve, reject) => {
    const run = childProcess.spawn(process.execPath, [child, repo, folder, log, String(startAt), String(refuseMarkerMs)],{ stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    let err = '';
    run.stdout.on('data', data => { out += data; });
    run.stderr.on('data', data => { err += data; });
    run.on('error', reject);
    run.on('close', status => (status === 0 ? resolve(JSON.parse(out)) : reject(new Error(`child ${status}: ${err}`))));
  })));
}

test('two session starts refreshing one repository together fetch one at a time, and neither records a failure', async (t) => {
  const repo = governed(t, 'together');
  const log = path.join(scratch(t), 'fetches.log');
  fs.writeFileSync(log, '');
  const results = await runChildren(2, repo, stateFolder(), log);
  assert.deepEqual(results.map(result => [result.refreshed, result.error]), [[true, null], [true, null]], JSON.stringify(results));
  const spans = new Map();
  for (const line of fs.readFileSync(log, 'utf8').trim().split('\n')) {
    const [kind, pid, at] = line.trim().split(' ');
    spans.set(pid, { ...spans.get(pid), [kind]: Number(at) });
  }
  const sorted = [...spans.values()].sort((a, b) => a.start - b.start);
  for (let index = 1; index < sorted.length; index += 1) assert.ok(sorted[index].start >= sorted[index - 1].end, `fetches overlapped: ${JSON.stringify(sorted)}`);
  // The waiting session used the read the first one finished.
  assert.equal(sorted.length + results.filter(result => result.shared).length, 2, JSON.stringify({ sorted, results }));
  const entry = entryOf(repo);
  assert.deepEqual([entry.commit, entry.refresh_error], [SHA, undefined], 'the cache holds the new read, with no failure');
});

// #1983 PR 2230 G2 M1. Windows refused the removal of the lock's recovery marker for longer than one 50 ms
// wait: the removal threw out of the try that had just taken the lock, the next try reclaimed its own marker
// and left that marker's reclaim record behind, and every later session, in any process, was refused until the
// record was a day old. A session whose marker removal is refused keeps the lock it took and reads; once it
// has ended, the next session in another process takes the lock and reads.
test('a session whose lock marker Windows will not let it remove for a while keeps its lock, and later sessions take it', async (t) => {
  const repo = governed(t, 'marker-refused');
  const folder = bindingCache.refreshLockFolder(stateFolder(), governance.readIdentity(repo).repository_id);
  const log = path.join(scratch(t), 'fetches.log');
  fs.writeFileSync(log, '');
  const [first] = await runChildren(1, repo, stateFolder(), log, { startAt: Date.now(), refuseMarkerMs: 400 });
  assert.ok(first.refusals > 0, 'the removal was refused');
  assert.deepEqual([first.refreshed, first.error], [true, null], JSON.stringify(first));
  for (const later of ['second', 'third']) {
    const [result] = await runChildren(1, repo, stateFolder(), log, { startAt: Date.now() });
    assert.deepEqual([result.refreshed, result.error], [true, null], `${later}: ${JSON.stringify(result)}`);
  }
  assert.equal(fs.readFileSync(log, 'utf8').trim().split('\n').filter(line => line.startsWith('start ')).length, 3, 'each session read');
  assert.deepEqual(fs.readdirSync(folder).filter(name => /^update\.lock(\.recovery)?$/.test(name)), [], 'no lock or marker is left');
});

test('a refresh lock whose session ended is taken over; a live one past the deadline is refresh-busy and changes nothing', async (t) => {
  const repo = governed(t, 'lock-owner');
  const folder = bindingCache.refreshLockFolder(stateFolder(), governance.readIdentity(repo).repository_id);
  fs.mkdirSync(folder, { recursive: true });
  const ended = childProcess.spawnSync(process.execPath, ['-e', ''], { windowsHide: true }).pid;
  fs.writeFileSync(path.join(folder, 'update.lock'), JSON.stringify({ created_at: new Date().toISOString(), pid: ended, token: 'left-behind' }));
  assert.equal(refresh(repo, { runGit: standIn(repo) }).refreshed, true, 'a lock left by an ended session does not stop the read');

  const holder = childProcess.spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'ignore', windowsHide: true });
  t.after(() => holder.kill());
  await new Promise(resolve => holder.once('spawn', resolve));
  fs.writeFileSync(path.join(folder, 'update.lock'), JSON.stringify({ created_at: new Date().toISOString(), pid: holder.pid, token: 'live' }));
  const cached = fs.readFileSync(bindingCache.cacheFileFor(stateFolder(), governance.readIdentity(repo).repository_id));
  // The live session's fetch has just locked the tracking ref; a waiter never runs git, so never clears it.
  const fetchLock = path.join(repo, '.git', 'refs', 'remotes', 'origin', 'main.lock');
  fs.mkdirSync(path.dirname(fetchLock), { recursive: true });
  fs.writeFileSync(fetchLock, '');
  let gitCalls = 0;
  const busy = refresh(repo, { deadline: Date.now() + 300, runGit: (...args) => { gitCalls += 1; return standIn(repo)(...args); } });
  assert.deepEqual([busy.refreshed, busy.error, gitCalls], [false, 'refresh-busy', 0]);
  assert.deepEqual(fs.readFileSync(bindingCache.cacheFileFor(stateFolder(), governance.readIdentity(repo).repository_id)), cached, 'the cache is unchanged');
  assert.ok(fs.existsSync(path.join(folder, 'update.lock')), 'the live session\'s lock stays');
  assert.ok(fs.existsSync(fetchLock), 'the live session\'s fetch lock on the tracking ref stays');
});

// A session that ended abnormally (a power cut, a killed hook) can leave its lock, recovery record or
// displaced lock behind, and the system can give its process id to another live process. A refresh
// never runs for ten minutes, so anything older than that is taken over whatever process has the id.
test('a refresh lock older than any refresh can run is taken over, even when its process id is now a live process', async (t) => {
  const repo = governed(t, 'lock-overdue');
  const folder = bindingCache.refreshLockFolder(stateFolder(), governance.readIdentity(repo).repository_id);
  const other = childProcess.spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'ignore', windowsHide: true });
  t.after(() => other.kill());
  await new Promise(resolve => other.once('spawn', resolve));
  const leftBehind = { created_at: new Date(Date.now() - 48 * HOUR).toISOString(), pid: other.pid, token: 'left-behind', sync_source: 'governance-refresh' };
  for (const name of ['update.lock', 'update.lock.recovery', `update.lock.displaced.${'0'.repeat(8)}-0000-0000-0000-${'0'.repeat(12)}`]) {
    fs.rmSync(folder, { recursive: true, force: true });
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, name), JSON.stringify(leftBehind));
    markFailed(repo, 'refresh-busy');
    let gitCalls = 0;
    const result = refresh(repo, { deadline: Date.now() + 1000, runGit: (...args) => { gitCalls += 1; return standIn(repo)(...args); } });
    assert.deepEqual([result.refreshed, result.error], [true, null], name);
    assert.ok(gitCalls > 0, `${name}: the read ran`);
    assert.equal(entryOf(repo).refresh_error, undefined, `${name}: the new read clears the mark`);
    assert.ok(!fs.existsSync(path.join(folder, name)), `${name} is gone`);
  }
  // Under ten minutes old, a live owner's lock is still respected.
  fs.writeFileSync(path.join(folder, 'update.lock'), JSON.stringify({ ...leftBehind, created_at: new Date(Date.now() - 9 * MINUTE).toISOString() }));
  assert.equal(refresh(repo, { deadline: Date.now() + 200, runGit: standIn(repo) }).error, 'refresh-busy');
  // The bridge's own update lock is unchanged: with no limit given, a live owner is respected however old.
  const updateLock = require(path.join(scripts, 'toolkit-update-lock.cjs'));
  const hub = path.join(scratch(t), 'hub');
  fs.mkdirSync(hub, { recursive: true });
  fs.writeFileSync(path.join(hub, 'update.lock'), JSON.stringify(leftBehind));
  assert.equal(updateLock.acquireLock(hub, { hook: true, syncSource: 'test' }).acquired, false);
});

// The wait for another session counts against the read: a session-start refresh (no deadline of its
// own) that waited reads only in what is left of that time, and one whose time is gone runs no git.
// The clock, the sleep and the lock are stand-ins, so no real time passes and a loaded runner changes nothing.
test('a refresh that waited for another session reads only in the time left, and none left is refresh-busy', (t) => {
  const repo = governed(t, 'lock-budget');
  const waits = ({ busyTries, overrun = 0 }) => {
    const seen = { at: Date.now(), tries: 0, timeouts: [] };
    const result = refresh(repo, { deadline: undefined, timeout: 2000, clock: () => seen.at, now: () => new Date(seen.at), sleep: ms => { seen.at += ms + overrun; },
      refreshLock: () => { seen.tries += 1; return { acquired: seen.tries > busyTries, release: () => {} }; },
      runGit: (args, options) => { seen.timeouts.push(options.timeout); return standIn(repo)(args, options); } });
    return { ...seen, result };
  };
  // Three waits of 50 ms come off the 2 seconds every git call would have had.
  const waited = waits({ busyTries: 3 });
  assert.deepEqual([waited.result.refreshed, waited.result.error, waited.tries], [true, null, 4]);
  assert.ok(waited.timeouts.length > 0 && waited.timeouts.every(ms => ms === 1850), `each git call gets only what is left of the wait: ${waited.timeouts}`);
  assert.equal(Math.max(...waits({ busyTries: 0 }).timeouts), 2000, 'a refresh that did not wait keeps its whole time');
  // The lock comes free only after the wait's time is up (the sleep overran): no read, no mark. The
  // cached read predates this refresh, so the read another session might have finished is not this one.
  bindingCache.writeCache(stateFolder(), { ...entryOf(repo), fetched_at: new Date(Date.now() - MINUTE).toISOString() });
  const cached = fs.readFileSync(bindingCache.cacheFileFor(stateFolder(), governance.readIdentity(repo).repository_id));
  const late = waits({ busyTries: 1, overrun: 2000 });
  assert.deepEqual([late.result.refreshed, late.result.error, late.timeouts.length, late.tries], [false, 'refresh-busy', 0, 2]);
  assert.deepEqual(fs.readFileSync(bindingCache.cacheFileFor(stateFolder(), governance.readIdentity(repo).repository_id)), cached, 'the cache is unchanged');
});

// The system the refresh runs on, for one test. Each call's restore puts back the real one, so a test that sets it
// more than once still leaves the real system to the tests after it (each test checks it starts on the real one).
const REAL_PLATFORM = Object.getOwnPropertyDescriptor(process, 'platform');
test.beforeEach(() => assert.equal(process.platform, REAL_PLATFORM.value, 'an earlier test left a platform stand-in in place'));
function onPlatform(t, value) {
  t.after(() => Object.defineProperty(process, 'platform', REAL_PLATFORM));
  Object.defineProperty(process, 'platform', { ...REAL_PLATFORM, value });
}
const thrown = code => () => { throw Object.assign(new Error(code), { code }); };

// A lock try that throws what a folder that cannot be written throws ends at once: one try, no wait, no read.
// Elsewhere than Windows even an error Windows gives while a file is held means what it says; on Windows an error
// it never gives for a held file does too.
test('a lock folder that cannot be written is a transient cache-unwritable at once, with no read', (t) => {
  const repo = governed(t, 'lock-unwritable');
  for (const [platform, code] of [['win32', 'ENOTDIR'], ['linux', 'EACCES'], ['win32', 'ENOENT'], ['darwin', 'EBUSY'], ['linux', 'EPERM']]) {
    onPlatform(t, platform);
    let at = 0, tries = 0, slept = 0, gitCalls = 0;
    const result = refresh(repo, { deadline: 2000, clock: () => at, sleep: ms => { at += ms; slept += 1; },
      refreshLock: () => { tries += 1; return thrown(code)(); }, runGit: () => { gitCalls += 1; return failed(); } });
    assert.deepEqual([result.refreshed, result.error, gitCalls, tries, slept], [false, 'cache-unwritable', 0, 1, 0], `${platform} ${code}`);
  }
  assert.equal(entryOf(repo).refresh_error, undefined);
});

// #1983 row 30. On PR 2197 a Windows CI leg's second session start got cache-unwritable at once, with no read
// of its own, while the first read: a lock try threw, and any throw was taken as a folder that cannot be
// written. Windows refuses a file another program has open or is removing (EPERM, EBUSY, EACCES), so while
// another session takes or releases the lock, a try can throw although the folder can be written. Such a
// throw is tried again like a refused create, and only one that never passes is cache-unwritable, at the limit.
test('a lock try Windows refuses while another session uses the lock folder is tried again, not cache-unwritable', (t) => {
  const repo = governed(t, 'lock-try-thrown');
  onPlatform(t, 'win32');
  // Through the real lock: the first removal of its recovery marker is refused, as when another program
  // (a second session reading it, a virus scanner) has it open, so the try that took the lock throws.
  const remove = fs.rmSync;
  t.after(() => { fs.rmSync = remove; });
  let refusals = 0;
  fs.rmSync = (file, ...rest) => {
    if (/refresh-locks.*update\.lock\.recovery$/.test(String(file)) && refusals++ === 0) throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' });
    return remove(file, ...rest);
  };
  let gitCalls = 0;
  const result = refresh(repo, { runGit: (...args) => { gitCalls += 1; return standIn(repo)(...args); } });
  assert.deepEqual([result.refreshed, result.error, refusals > 0], [true, null, true], JSON.stringify(result));
  assert.ok(gitCalls > 0, 'the read went ahead');
  const folder = bindingCache.refreshLockFolder(stateFolder(), governance.readIdentity(repo).repository_id);
  assert.ok(!fs.existsSync(path.join(folder, 'update.lock')), 'the lock is released');
  assert.equal(refresh(repo, { runGit: standIn(repo) }).error, null, 'the next refresh takes the lock as usual');

  // Another session holds the lock between two refused tries: the wait met it, so the read waits on and goes ahead.
  let tries = 0;
  const stand = refresh(repo, { refreshLock: () => { tries += 1; if (tries % 2) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); return { acquired: tries >= 4, release: () => {} }; },
    clock: () => tries, sleep: () => {}, deadline: 100, runGit: standIn(repo) });
  assert.deepEqual([stand.refreshed, stand.error, tries], [true, null, 4]);
});

test('a lock try Windows refuses every time is cache-unwritable at the limit, with no read', (t) => {
  const repo = governed(t, 'lock-try-thrown-always');
  onPlatform(t, 'win32');
  for (const code of ['EPERM', 'EBUSY', 'EACCES']) {
    let at = 0, tries = 0, gitCalls = 0;
    const result = refresh(repo, { deadline: 2000, clock: () => at, sleep: ms => { at += ms; }, refreshLock: () => { tries += 1; return thrown(code)(); }, runGit: () => { gitCalls += 1; return failed(); } });
    assert.deepEqual([result.refreshed, result.error, gitCalls, at, tries], [false, 'cache-unwritable', 0, 2000, 41], code);
  }
  assert.equal(entryOf(repo).refresh_error, undefined);
});

// Task 1030 row 128. Windows refuses to make the lock file (EPERM) both while another session removes the last one and
// where this account may not write in the folder. Red before: the second read as another session being busy, and the
// waits inside each try took the read up to 1.6 s past its limit.
function onWindows(t, refused) {
  const platform = REAL_PLATFORM, write = fs.writeFileSync, wait = Atomics.wait;
  let waits = 0;
  t.after(() => { Object.defineProperty(process, 'platform', platform); fs.writeFileSync = write; Atomics.wait = wait; });
  Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
  fs.writeFileSync = (file, ...rest) => {
    if (/refresh-locks.*update\.lock/.test(String(file)) && refused()) throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' });
    return write(file, ...rest);
  };
  Atomics.wait = (...args) => { waits += 1; return wait(...args); };
  return () => waits;
}

test('a lock file Windows never lets this account make is cache-unwritable, found inside the time limit', (t) => {
  const repo = governed(t, 'lock-refused');
  const waits = onWindows(t, () => true);
  let at = 0, slept = 0, gitCalls = 0;
  const result = refresh(repo, { deadline: 2000, clock: () => at, sleep: ms => { at += ms; slept += 1; }, runGit: () => { gitCalls += 1; return failed(); } });
  assert.deepEqual([result.refreshed, result.error, gitCalls, at], [false, 'cache-unwritable', 0, 2000]);
  assert.equal(slept, 40, 'it tries again until the limit, as the refusal passes when another session caused it');
  assert.equal(waits(), 0, 'and waits nowhere the limit does not count');
  assert.equal(entryOf(repo).refresh_error, undefined);
});

test('a lock file Windows refuses for a moment, as another session removes the last one, is made on a later try', (t) => {
  const repo = governed(t, 'lock-refused-once');
  let at = 0;
  onWindows(t, () => at < 300);
  let gitCalls = 0;
  const result = refresh(repo, { deadline: 2000, clock: () => at, sleep: ms => { at += ms; }, runGit: () => { gitCalls += 1; return failed(); } });
  assert.ok(gitCalls > 0, 'the read went ahead');
  assert.ok(!['cache-unwritable', 'refresh-busy'].includes(result.error), result.error);
});

test('a wait that met another session reads as busy, though Windows refuses the lock file on its last try', (t) => {
  const repo = governed(t, 'lock-held-then-refused');
  let at = 0, tries = 0;
  const result = refresh(repo, { deadline: 2000, clock: () => at, sleep: ms => { at += ms; }, refreshLock: () => { tries += 1; return { acquired: false, refused: at >= 1950 }; } });
  assert.deepEqual([result.refreshed, result.error, at, tries], [false, 'refresh-busy', 2000, 41]);
});

// Task 1030 row 134. Red before: only Windows refusing the new file was read as the other session's doing, so any other
// error on the last try (here a marker file of the lock that cannot be removed) read as a cache that cannot be written.
// Not on Windows, where this error is a refusal tried again until the limit (WINDOWS_SHARING_REFUSALS): here the try ends.
test('a wait that met another session reads as busy, whatever error its last try ends on', (t) => {
  const repo = governed(t, 'lock-held-then-error');
  onPlatform(t, 'linux');
  let at = 0;
  const result = refresh(repo, { deadline: 2000, clock: () => at, sleep: ms => { at += ms; },
    refreshLock: () => { if (at >= 1950) throw Object.assign(new Error('EBUSY: resource busy or locked, unlink'), { code: 'EBUSY' }); return { acquired: false, refused: false }; } });
  assert.deepEqual([result.refreshed, result.error, at], [false, 'refresh-busy', 1950]);
  assert.equal(entryOf(repo).refresh_error, undefined);
});

test('a lock another session still holds at the limit is refresh-busy', (t) => {
  const repo = governed(t, 'lock-held');
  let at = 0;
  const result = refresh(repo, { deadline: 2000, clock: () => at, sleep: ms => { at += ms; }, refreshLock: () => ({ acquired: false, refused: false }) });
  assert.deepEqual([result.refreshed, result.error, at], [false, 'refresh-busy', 2000]);
});

// ---- cloud start: folders of one repository share one read ------------------------------------------

test('a cloud start reads two folders of one repository once, and each gets that result', (t) => {
  const refresher = require(path.join(scripts, 'toolkit-governance-refresh.cjs'));
  const root = scratch(t);
  const log = path.join(root, 'reads.log');
  const module = path.join(root, 'stand-in.cjs');
  fs.writeFileSync(module, `'use strict';\nconst fs = require('node:fs');\nmodule.exports = { refreshMergedBinding(folder) { fs.appendFileSync(${JSON.stringify(log)}, folder + '\\n'); return { refreshed: true, error: null }; } };\n`);
  const folders = ['clone-a', 'clone-b', 'other'].map(name => path.join(root, name));
  const repositoryOf = folder => (folder.endsWith('other') ? 'other-repository' : 'one-repository');
  const results = refresher.refreshAll(folders, { deadline: Date.now() + 3000, module, repositoryOf, grace: 500 });
  assert.deepEqual(folders.map(folder => results.get(folder)), [{ refreshed: true, error: null }, { refreshed: true, error: null }, { refreshed: true, error: null }]);
  assert.deepEqual(fs.readFileSync(log, 'utf8').trim().split('\n').sort(), [folders[0], folders[2]].sort());
  // The cloud session start names each folder's repository from its origin: two clones of one
  // repository under the start folder are read once.
  governedHome();
  const start = path.join(root, 'start');
  const clones = ['clone-a', 'clone-b', 'other'].map(name => makeGoverned(path.join(start, name), name === 'other' ? 'other' : 'shared'));
  fs.rmSync(log, { force: true });
  gate.cloudSessionText(start, { deadline: Date.now() + 3000, refreshWorker: module });
  const read = fs.readFileSync(log, 'utf8').trim().split('\n');
  assert.equal(read.length, 2, read.join(', '));
  assert.ok(read.includes(clones[2]) && (read.includes(clones[0]) !== read.includes(clones[1])), read.join(', '));
});
