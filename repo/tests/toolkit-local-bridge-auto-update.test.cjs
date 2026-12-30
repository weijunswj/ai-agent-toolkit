'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// Automatic updates on a computer: always on once a managed checkout is recorded, a session start
// with nothing new does no fetch or validation, a session whose start moved the checkout gets one
// notice, and readers wait while git moves the checkout. Every case uses a temporary home, Claude
// config folder, hub and git remote.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { changesBetween, updateNotice, MAX_CHANGES, UNRECORDED_SETTINGS } = require('../scripts/toolkit-update-notice.cjs');
const marker = require('../scripts/toolkit-update-marker.cjs');
const {
  repoRoot, script, NOTICE, tmpRoot, writeJson, readJson, git, installToolkit, staleManagedCheckout, sharedManagedCheckout, recordCheckout, hook, validations,
} = require('./support/toolkit-auto-update-fixture.cjs');

test('an update gives one notice; a session start with nothing new does no fetch or validation and stays silent', (t) => {
  const root = tmpRoot(t);
  const { origin, seed, managed, upstream } = staleManagedCheckout(root);
  installToolkit(root, managed);
  const hub = recordCheckout(root, managed, origin);
  const log = path.join(root, 'validations.log');
  const run = () => hook(root, hub, managed, { bridge: path.join(managed, 'repo', 'scripts', 'toolkit-local-bridge.cjs'), extra: { TOOLKIT_TEST_VALIDATION_LOG: log } });

  const first = run();
  assert.equal(first.status, 0, first.stderr);
  assert.equal(git(managed, ['rev-parse', 'HEAD']), upstream);
  assert.equal(first.stdout.match(new RegExp(NOTICE.source, 'gm')).length, 1, 'one notice');
  assert.match(first.stdout, /hook scripts in this session run the new code from the next tool call/, 'in place, the hooks run the checkout');
  assert.equal(validations(log), 1);

  const fetchHead = path.join(managed, '.git', 'FETCH_HEAD');
  const fetchedAt = fs.statSync(fetchHead).mtimeMs;
  const second = run();
  assert.equal(second.status, 0, second.stderr);
  assert.doesNotMatch(second.stdout, NOTICE, 'nothing changed, so no notice');
  assert.equal(validations(log), 1, 'no validation when the checkout matches the remote');
  assert.equal(fs.statSync(fetchHead).mtimeMs, fetchedAt, 'no fetch when the checkout matches the remote');
  const check = readJson(path.join(root, '.ai-agent-toolkit', 'remote-check.json'));
  assert.equal(check.commit, upstream);

  // Within ten minutes of that check the remote is not even asked: an unreachable origin changes nothing.
  fs.renameSync(origin, `${origin}.away`);
  const third = run();
  assert.equal(third.status, 0, third.stderr);
  assert.equal(readJson(path.join(hub, 'state.json')).last_repo_update_status, 'updated', 'an unchanged start writes no state');
  assert.equal(validations(log), 1);
  assert.equal(third.stdout.trim(), '', 'an unchanged start prints nothing');

  // After ten minutes it asks again, finds no remote, and the full path reports the fetch failure.
  writeJson(path.join(root, '.ai-agent-toolkit', 'remote-check.json'), { ...check, checked_at: new Date(Date.now() - 11 * 60 * 1000).toISOString() });
  const fourth = run();
  assert.equal(fourth.status, 0, fourth.stderr);
  assert.equal(readJson(path.join(hub, 'state.json')).last_repo_update_status, 'skipped');
  assert.match(readJson(path.join(hub, 'state.json')).last_repo_update_error, /fetch failed/);

  // A new upstream commit is picked up again once the remote is back.
  fs.renameSync(`${origin}.away`, origin);
  fs.writeFileSync(path.join(seed, 'NEWS.txt'), 'two\n');
  git(seed, ['commit', '-am', 'two']);
  git(seed, ['push', 'origin', 'main']);
  const fifth = run();
  assert.equal(fifth.status, 0, fifth.stderr);
  assert.equal(git(managed, ['rev-parse', 'HEAD']), git(seed, ['rev-parse', 'HEAD']));
  assert.match(fifth.stdout, NOTICE);
});

test('a checkout moved by hand runs the full path once even when it matches the remote', (t) => {
  const root = tmpRoot(t);
  const { origin, managed, upstream } = sharedManagedCheckout(t);
  installToolkit(root, managed);
  const hub = recordCheckout(root, managed, origin, { last_repo_update_status: 'up-to-date', last_repo_update_to_commit: git(managed, ['rev-parse', 'HEAD']) });
  git(managed, ['pull', '--ff-only', 'origin', 'main']);
  const log = path.join(root, 'validations.log');
  const result = hook(root, hub, managed, { bridge: path.join(managed, 'repo', 'scripts', 'toolkit-local-bridge.cjs'), extra: { TOOLKIT_TEST_VALIDATION_LOG: log } });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(validations(log), 1, 'the hand-moved tree is validated');
  const state = readJson(path.join(hub, 'state.json'));
  assert.equal(state.last_repo_update_to_commit, upstream);
  assert.doesNotMatch(result.stdout, NOTICE, 'this start moved nothing itself');
});

test('a computer where automatic updates were turned off updates anyway and records when that was overridden', (t) => {
  const root = tmpRoot(t);
  const { origin, managed, upstream } = sharedManagedCheckout(t);
  installToolkit(root, managed);
  const hub = recordCheckout(root, managed, origin, { repo_auto_update_enabled: false, auto_sync_enabled: false });
  const result = hook(root, hub, managed, { bridge: path.join(managed, 'repo', 'scripts', 'toolkit-local-bridge.cjs') });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(git(managed, ['rev-parse', 'HEAD']), upstream);
  const state = readJson(path.join(hub, 'state.json'));
  assert.equal(state.repo_auto_update_enabled, true, 'older Toolkit copies reading the key keep updating too');
  assert.match(state.auto_update_forced_at, /^\d{4}-\d{2}-\d{2}T/);
});

test('the bridge no longer takes the automatic-update switches', () => {
  for (const flag of ['--enable-repo-auto-update', '--disable-repo-auto-update']) {
    const result = spawnSync(process.execPath, [script, flag], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, new RegExp(`Unknown argument: ${flag}`));
  }
  const help = spawnSync(process.execPath, [script, '--help'], { encoding: 'utf8' });
  assert.doesNotMatch(help.stdout, /enable-repo-auto-update|disable-repo-auto-update/);
});

// The setup rows each app's setup asks, as the registry lists them (a CI test keeps them equal to each
// app's own setup bank). Some rows belong to one app only.
const REGISTRY = JSON.parse(fs.readFileSync(path.join(repoRoot, 'repo', 'contracts', 'toolkit-switches.json'), 'utf8'));
const SETUP_ROWS = Object.fromEntries(Object.keys(REGISTRY.setup_app_names).map((app) => [app, [...new Set(REGISTRY.switches
  .filter((entry) => typeof entry.asked?.setup_bank === 'string' && entry.setup_apps.includes(app)).map((entry) => entry.asked.setup_bank))].sort()]));
const CODEX = SETUP_ROWS.codex;
const CLAUDE = SETUP_ROWS['claude-code'];
const CODEX_ONLY = CODEX.find((id) => !CLAUDE.includes(id));
const CLAUDE_ONLY = CLAUDE.find((id) => !CODEX.includes(id));
const without = (list, id) => list.filter((item) => item !== id);
const unsetLine = (name) => new RegExp(`^1 new ${name} Toolkit setting has no value yet: tell the user once to say refresh toolkit in ${name}\\.$`, 'm');

// A newer release's setting with no value on this computer: the bridge counts it after the move that
// brought it, for each app whose setup recorded its rows and only from that app's rows, from the
// checkout's files with no git or network call of its own, and the one update notice names it with its
// app. Red on main: nothing was counted or said; red on the first build: one app's row was counted for
// the other.
test('a move that brings a setup row an app\'s last setup run did not show is counted for that app only and named once', (t) => {
  assert.ok(CODEX_ONLY && CLAUDE_ONLY, 'each app has a row of its own');
  const cases = [
    { name: 'a Codex-only row new where both apps recorded', seen: { codex: without(CODEX, CODEX_ONLY), 'claude-code': CLAUDE }, unset: { codex: 1 }, said: ['Codex'] },
    { name: 'a Claude Code row new where both apps recorded', seen: { codex: CODEX, 'claude-code': without(CLAUDE, CLAUDE_ONLY) }, unset: { 'claude-code': 1 }, said: ['Claude Code'] },
    { name: 'only Claude Code recorded: Codex rows are not its settings', seen: { 'claude-code': CLAUDE }, unset: {}, said: [] },
    // PR 2036 G2 L4: Claude Code's plugin ran here (the fixture records its source) but its setup
    // recorded no rows, so it is told once on its own.
    { name: 'only Codex recorded, a Claude Code row is not its new setting', seen: { codex: CODEX }, unset: {}, said: [], told: ['claude-code'] },
    { name: 'every row seen', seen: { codex: CODEX, 'claude-code': CLAUDE }, unset: {}, said: [] },
    // Row 14: setup ran before rows were recorded, so nothing can be counted; the move says so once.
    { name: 'no setup run recorded its rows', seen: undefined, unset: {}, said: [], unrecorded: true },
  ];
  const { origin, managed, upstream, reset } = sharedManagedCheckout(t);
  for (const row of cases) {
    const root = tmpRoot(t);
    reset();
    installToolkit(root, managed);
    const hub = recordCheckout(root, managed, origin, row.seen ? { setup_rows_seen: row.seen } : {});
    const result = hook(root, hub, managed, { bridge: path.join(managed, 'repo', 'scripts', 'toolkit-local-bridge.cjs') });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(git(managed, ['rev-parse', 'HEAD']), upstream, row.name);
    assert.match(result.stdout, NOTICE, row.name);
    const state = readJson(path.join(hub, 'state.json'));
    assert.deepEqual(state.setup_rows_unset, row.unset, row.name);
    for (const name of row.said) assert.equal((result.stdout.match(new RegExp(unsetLine(name).source, 'gm')) || []).length, 1, `${row.name}: ${name}`);
    assert.equal((result.stdout.match(/no value yet/g) || []).length, row.said.length, row.name);
    assert.equal(result.stdout.split(UNRECORDED_SETTINGS).length - 1, row.unrecorded ? 1 : 0, `${row.name}: the line for a computer with no setup rows recorded`);
    assert.equal(state.setup_rows_unrecorded, row.unrecorded ? 'said' : '', row.name);
    assert.equal((result.stdout.match(/'s last setup on this computer: tell the user once to say setup toolkit in /g) || []).length, (row.told || []).length, `${row.name}: the per-app line`);
    assert.deepEqual(state.setup_rows_unrecorded_apps ?? {}, Object.fromEntries((row.told || []).map((app) => [app, 'said'])), row.name);
  }
});

// The count adds no git, process or network call: the bridge reads the moved checkout's registry file,
// and the prompt hook reads the hub's state file only when a refresh is already due.
test('counting and saying the new setup rows reads files only', () => {
  const body = (file, name) => {
    // A Windows checkout has CRLF line endings, so the function's end is found on LF text.
    const text = fs.readFileSync(path.join(repoRoot, 'repo', 'scripts', file), 'utf8').replace(/\r\n/g, '\n');
    const start = text.indexOf(`function ${name}(`);
    const end = text.indexOf('\n}\n', start);
    assert.ok(start >= 0 && end > start, `${file} has ${name}`);
    return text.slice(start, end);
  };
  for (const [file, name] of [['toolkit-local-bridge.cjs', 'setupBankRows'], ['toolkit-local-bridge.cjs', 'setupRowsAfterMove'], ['toolkit-governance-hook.cjs', 'unsetSettings'], ['toolkit-update-notice.cjs', 'unsetSettingsPhrase']]) {
    assert.doesNotMatch(body(file, name), /spawn|exec|child_process|gitCommand|\bgit\(|https?|fetch\(/, `${file} ${name}`);
  }
});

// A setup run records as seen only the rows its own app's setup asks, and clears only that app's count:
// another app's rows stay unseen and its count stays, since this setup never asked them.
test('a setup run records its own app\'s setup rows as seen and clears only that app\'s count', (t) => {
  const cases = [
    { app: 'claude-code', seen: { 'claude-code': CLAUDE, codex: ['gone-row'] }, unset: { codex: 2 } },
    { app: 'codex', seen: { codex: CODEX, 'claude-code': ['gone-row'] }, unset: { 'claude-code': 3 } },
  ];
  for (const row of cases) {
    const root = tmpRoot(t);
    const hub = path.join(root, '.ai-agent-toolkit', 'current');
    writeJson(path.join(hub, 'state.json'), { schema_version: 1, architecture_version: 2, setup_rows_seen: { codex: ['gone-row'], 'claude-code': ['gone-row'] }, setup_rows_unset: { codex: 2, 'claude-code': 3 } });
    const result = spawnSync(process.execPath, [script, '--hub', hub, '--setup-rows-seen', row.app, '--write'], { cwd: root, encoding: 'utf8', timeout: 120000, env: { ...process.env, HOME: root, USERPROFILE: root } });
    assert.equal(result.status, 0, result.stderr);
    const state = readJson(path.join(hub, 'state.json'));
    assert.deepEqual(state.setup_rows_seen, row.seen, row.app);
    assert.deepEqual(state.setup_rows_unset, row.unset, row.app);
    assert.equal(state.setup_rows_seen[row.app].includes(row.app === 'codex' ? CLAUDE_ONLY : CODEX_ONLY), false, `${row.app} never records the other app's row`);
  }
  // An app the registry does not name records nothing.
  const root = tmpRoot(t);
  const hub = path.join(root, '.ai-agent-toolkit', 'current');
  writeJson(path.join(hub, 'state.json'), { schema_version: 1, architecture_version: 2 });
  const unknown = spawnSync(process.execPath, [script, '--hub', hub, '--setup-rows-seen', 'other-app', '--write'], { cwd: root, encoding: 'utf8', timeout: 120000, env: { ...process.env, HOME: root, USERPROFILE: root } });
  assert.equal(unknown.status, 0, unknown.stderr);
  assert.equal(readJson(path.join(hub, 'state.json')).setup_rows_seen, null);
  // Setup passes its own app on every run that writes its preferences.
  const setup = fs.readFileSync(path.join(repoRoot, 'repo', 'scripts', 'setup-toolkit-core.cjs'), 'utf8');
  assert.equal(setup.split("const reportArgs = ['--setup-rows-seen', host];").length - 1, 2);
});

test('the update notice lists the changelog titles between the versions and the global rules and new-session lines', () => {
  const changelog = [
    '# Changelog', '', '## 2.1.0 (title words)', '', '### Added', '', '- **Newest thing:** detail.', '- plain bullet without a title', '',
    '## 2.0.1', '', '- **Middle fix:** detail.', '', '## 2.0.0', '', '- **Old thing:** never shown.', '',
  ].join('\n');
  assert.deepEqual(changesBetween(changelog, '2.0.0', '2.1.0'), ['Newest thing', 'plain bullet without a title', 'Middle fix']);
  assert.deepEqual(changesBetween(changelog, '2.1.0', '2.1.0'), []);
  assert.deepEqual(changesBetween(changelog, 'abc', '2.1.0'), []);

  const files = { from: { 'repo/contracts/toolkit-local-bridge/version.json': '{"version":"2.0.0"}' },
    to: { 'repo/contracts/toolkit-local-bridge/version.json': '{"version":"2.1.0"}', 'repo/docs/CHANGELOG.md': changelog } };
  const git = (args) => {
    if (args[0] === 'show') { const [commit, file] = args[1].split(':'); const text = files[commit][file]; return text ? { ok: true, stdout: text } : { ok: false, stdout: '' }; }
    if (args[0] === 'diff') return { ok: true, stdout: 'skills/new-skill/SKILL.md\n' };
    return { ok: false, stdout: '' };
  };
  const environment = { USERPROFILE: path.join(os.tmpdir(), 'home'), HOME: path.join(os.tmpdir(), 'home') };
  const notice = updateNotice({ git, fromCommit: 'from', toCommit: 'to', changedFiles: ['repo/contracts/agent-rules/global-rules.md'], environment });
  const lines = notice.split('\n');
  assert.equal(lines[0], 'Toolkit update notice: this session start updated Toolkit on this computer from 2.0.0 to 2.1.0.');
  assert.ok(lines.includes('- Newest thing') && lines.includes('- Middle fix'));
  assert.ok(notice.includes("Toolkit's global rules changed: before your next step, read the GLOBAL-RULES block in ~/.claude/CLAUDE.md again"), notice);
  assert.match(notice, /take effect only in a new session/);
  assert.equal(updateNotice({ git, fromCommit: 'to', toCommit: 'to' }), '', 'nothing moved, no notice');

  // Bounded: at most MAX_CHANGES titles and a count of the rest, far inside the 10,000-character limit.
  const many = ['## 3.0.0', ...Array.from({ length: 40 }, (_, index) => `- **${'x'.repeat(300)} ${index}:** y`)].join('\n');
  files.to['repo/docs/CHANGELOG.md'] = many;
  files.to['repo/contracts/toolkit-local-bridge/version.json'] = '{"version":"3.0.0"}';
  const big = updateNotice({ git, fromCommit: 'from', toCommit: 'to', changedFiles: [], environment });
  assert.equal(big.split('\n').filter((line) => line.startsWith('- ') && !line.startsWith('- and ')).length, MAX_CHANGES);
  assert.match(big, /- and 25 more in repo\/docs\/CHANGELOG\.md/);
  assert.ok(big.length < 4000, `${big.length} characters`);
  assert.doesNotMatch(big, /global rules changed/);
});

// Stand-ins for the owner reader: no program runs, or only this one does.
const noneRuns = { liveness: () => 'dead' };
const onlyThisRuns = { liveness: ({ pid }) => (pid === process.pid ? 'alive' : 'dead') };

test('the tree-moving marker makes a reader wait, and a stale, dead or missing one does not', (t) => {
  const root = tmpRoot(t);
  assert.equal(marker.waitForSteadyTree(root, { timeoutMs: 0 }), true, 'no marker');
  let seen = false;
  marker.whileTreeMoves(root, () => { seen = fs.existsSync(marker.markerPath(root)); });
  assert.equal(seen, true);
  assert.equal(fs.existsSync(marker.markerPath(root)), false, 'removed after the move');
  // A live writer: the reader waits, then gives up at the deadline.
  fs.writeFileSync(marker.markerPath(root), JSON.stringify({ pid: process.pid }));
  let clock = Date.now();
  let sleeps = 0;
  const waited = marker.waitForSteadyTree(root, { timeoutMs: 1000, now: () => clock, sleep: (ms) => { sleeps += 1; clock += ms; } });
  assert.equal(waited, false);
  assert.ok(sleeps >= 9, `${sleeps} polls`);
  // The writer finishing mid-wait releases the reader.
  let polls = 0;
  assert.equal(marker.waitForSteadyTree(root, { timeoutMs: 1000, sleep: () => { polls += 1; if (polls === 2) fs.rmSync(marker.markerPath(root)); } }), true);
  // A writer that has exited, or an old marker that does not say when its program started, does not hold anyone.
  fs.writeFileSync(marker.markerPath(root), JSON.stringify({ pid: 999999 }));
  assert.equal(marker.waitForSteadyTree(root, { timeoutMs: 0, owners: noneRuns }), true);
  fs.writeFileSync(marker.markerPath(root), JSON.stringify({ pid: process.pid }));
  assert.equal(marker.waitForSteadyTree(root, { timeoutMs: 0, now: () => Date.now() + marker.STALE_MS + 1000 }), true);
});

test('a session start that finds another one updating is told it may run moved files without the notice', (t) => {
  const root = tmpRoot(t);
  const { origin, managed } = sharedManagedCheckout(t);
  installToolkit(root, managed);
  const hub = recordCheckout(root, managed, origin);
  const head = git(managed, ['rev-parse', 'HEAD']);
  // Another session start's live bridge holds the update lock.
  writeJson(path.join(path.dirname(hub), 'update.lock'), { created_at: new Date().toISOString(), pid: process.pid, token: 'other-start' });
  const result = hook(root, hub, managed, { bridge: path.join(managed, 'repo', 'scripts', 'toolkit-local-bridge.cjs') });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^Toolkit: another session start is updating Toolkit on this computer now\. If it moves Toolkit's files, this session runs the new hook scripts without an update notice; start a new session for new hooks and skills\.$/m);
  assert.doesNotMatch(result.stdout, NOTICE);
  assert.equal(git(managed, ['rev-parse', 'HEAD']), head);
});

// A bridge in another process trying to move the tree, as the bridge hook at the same session start
// does; prints what whileTreeMoves returned ('moved', or null when a reader held it off).
const markerScript = path.join(repoRoot, 'repo', 'scripts', 'toolkit-update-marker.cjs');
function moveFromAnotherProcess(controlRoot, timeoutMs) {
  const code = `const m = require(${JSON.stringify(markerScript)});\n`
    + `process.stdout.write(String(m.whileTreeMoves(${JSON.stringify(controlRoot)}, () => 'moved', { timeoutMs: ${timeoutMs} })));`;
  const result = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8', timeout: 60000 });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

test('a reader holds a move off for its whole run; a dead or stale reader does not', (t) => {
  const root = tmpRoot(t);
  assert.deepEqual(marker.whileReading(root, () => moveFromAnotherProcess(root, 300)), { steady: true, value: 'null' });
  assert.equal(moveFromAnotherProcess(root, 300), 'moved', 'the reader released it');
  fs.mkdirSync(marker.readersPath(root), { recursive: true });
  fs.writeFileSync(path.join(marker.readersPath(root), 'gone'), JSON.stringify({ pid: 999999 }));
  const stale = path.join(marker.readersPath(root), 'stale');
  fs.writeFileSync(stale, JSON.stringify({ pid: process.pid }));
  const old = new Date(Date.now() - marker.STALE_MS - 1000);
  fs.utimesSync(stale, old, old);
  assert.equal(marker.whileTreeMoves(root, () => 'moved', { timeoutMs: 300, owners: onlyThisRuns }), 'moved');
  // A reader that arrives while a move is running waits for it, then reads.
  const began = Date.now();
  let clock = began;
  const steps = [];
  fs.writeFileSync(marker.markerPath(root), JSON.stringify({ pid: process.pid }));
  const read = marker.whileReading(root, () => { steps.push('read'); return 'value'; }, {
    now: () => clock, sleep: (ms) => { clock += ms; if (clock >= began + 300) { steps.push('moved'); fs.rmSync(marker.markerPath(root), { force: true }); } },
  });
  assert.deepEqual(read, { steady: true, value: 'value' });
  assert.deepEqual(steps, ['moved', 'read']);
  assert.deepEqual(fs.readdirSync(marker.readersPath(root)), [], 'readers clean up after themselves');
});

// A move held off by a reader runs at the next session start; it once read as a failure that opened an
// action-needed update report.
test('a move a reader holds off past the wait is one plain line, not an action-needed report', (t) => {
  const root = tmpRoot(t);
  const { origin, managed } = sharedManagedCheckout(t);
  installToolkit(root, managed);
  const hub = recordCheckout(root, managed, origin, { update_report_enabled: true });
  const head = git(managed, ['rev-parse', 'HEAD']);
  const readers = marker.readersPath(path.dirname(hub));
  fs.mkdirSync(readers, { recursive: true });
  fs.writeFileSync(path.join(readers, 'live'), JSON.stringify({ pid: process.pid, started_at: new Date().toISOString() }));
  const result = hook(root, hub, managed, { bridge: path.join(managed, 'repo', 'scripts', 'toolkit-local-bridge.cjs') });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(git(managed, ['rev-parse', 'HEAD']), head, 'nothing moved');
  assert.match(result.stdout, /^Toolkit local bridge hook skipped: another session start was still reading Toolkit's files after 15 seconds; the update runs at the next session start$/m);
  assert.doesNotMatch(result.stdout, /action needed|git merge|git switch/);
  assert.equal(readJson(path.join(hub, 'state.json')).last_repo_update_error, 'readers busy');
});

test('the governance hook holds a move off while it reads the governance state', (t) => {
  const root = tmpRoot(t);
  const { respond } = require(path.join(repoRoot, 'repo', 'scripts', 'toolkit-governance-hook.cjs'));
  const environment = { HOME: root, USERPROFILE: root };
  const controlRoot = marker.defaultControlRoot(environment);
  // The governance reads (here the session line) run while the bridge hook tries to move the tree.
  const gate = {
    HOST_SESSION_VARIABLE: 'TOOLKIT_HOST_SESSION', sessionIdOf: () => 's1', startSession: () => {},
    sessionLine: () => `a move during the read returned ${moveFromAnotherProcess(controlRoot, 300)}`,
  };
  const output = respond('SessionStart', { cwd: root, session_id: 's1' }, { gate, environment });
  assert.equal(output.hookSpecificOutput.additionalContext, 'a move during the read returned null');
  assert.equal(moveFromAnotherProcess(controlRoot, 300), 'moved', 'released once the hook is done');
});

test('the governance hook reads no governance state while an update is moving the checkout, and does once it is steady', (t) => {
  const root = tmpRoot(t);
  const home = path.join(root, 'home');
  const cwd = path.join(root, 'work');
  fs.mkdirSync(cwd, { recursive: true });
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  // Run from a Claude app chat, these would add that app's own lines to the hook's answer.
  for (const name of ['CLAUDE_CODE_REMOTE', 'CLAUDE_CODE_ENTRYPOINT']) delete env[name];
  const hookScript = path.join(repoRoot, 'repo', 'scripts', 'toolkit-governance-hook.cjs');
  const sessionStart = (environment) => {
    const result = spawnSync(process.execPath, [hookScript, '--event', 'SessionStart'],
      { input: JSON.stringify({ cwd, session_id: 's1', source: 'startup' }), env: environment, encoding: 'utf8', timeout: 60000 });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout).hookSpecificOutput?.additionalContext || '';
  };
  const { ASKING_LINE, TREE_MOVING } = require(hookScript);
  const file = marker.markerPath(marker.defaultControlRoot(env));
  // A live update holds the marker for longer than the hook waits.
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ pid: process.pid }));
  // The chat's earlier rules record goes too: this start gave no rules, so no later message refreshes
  // them (toolkit-session-rules.cjs; its line promises nothing until the next start).
  const { SessionRules } = require('../scripts/toolkit-session-rules.cjs');
  const given = new SessionRules({ directory: path.join(home, '.ai-agent-toolkit', 'user-state') });
  given.record('s1', '3.200.0:0123456789ab');
  const started = Date.now();
  // In the desktop app that start still says how to ask the owner: that line needs no file read while the tree moves.
  assert.equal(sessionStart({ ...env, CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' }), `${TREE_MOVING}\n\n${ASKING_LINE}`);
  assert.ok(Date.now() - started >= marker.WAIT_MS, 'waited for the update first');
  assert.equal(given.given('s1'), null, 'the rules record is forgotten');
  fs.rmSync(file);
  assert.notEqual(sessionStart(env), TREE_MOVING, 'a steady tree gets the governance state');
  // A cloud session has no managed checkout to wait for.
  fs.writeFileSync(file, JSON.stringify({ pid: process.pid }));
  assert.notEqual(sessionStart({ ...env, CLAUDE_CODE_REMOTE: 'true' }), TREE_MOVING);
});
