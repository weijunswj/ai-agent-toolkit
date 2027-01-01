'use strict';

// The hook test pack runner (toolkit-hook-pack.cjs): the corpus format, how it picks the hooks a
// host starts, how it reads a hook's decision, the expectation-change check and one real row end
// to end. The whole pack runs in CI's hook-pack job, not here.

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const pack = require('../scripts/toolkit-hook-pack.cjs');
const { holdOnRemove } = require('./support/remove-temp-folder.cjs');
// Runner tests pin the clock, so the 30-day known-bad check never depends on today's date.
const PINNED = { now: Date.parse('2026-11-14T00:00:00Z') };

const ROOT = path.resolve(__dirname, '..', '..');
const hooksOf = host => JSON.parse(fs.readFileSync(path.join(ROOT, host === 'claude' ? '.claude-plugin' : '.codex-plugin', 'hooks', 'hooks.json'), 'utf8'));
const row = (extra = {}) => ({ id: 'X1', source: 'test', kind: 'benign', hosts: ['claude'], payload: { tool_name: 'Bash', tool_input: { command: 'git status' } }, expect: { decision: 'allow' }, status: 'pass', ...extra });
const output = (status, stdout = '', stderr = '') => ({ status, stdout, stderr });

// The old task record fixture went with the task record module (owner decision of 8 Dec 2026): a row
// that still asks for it is refused as an unknown fixture key, never run without it.
test('a row cannot ask for an old task record fixture', () => {
  for (const fixture of [{ repo: { governance: 'undecided' }, windows_tasks: ['programme-sweep'] }, { repo: { governance: 'undecided' }, managed_tasks: true }])
    assert.ok(pack.rowErrors(row({ fixture })).length, JSON.stringify(fixture));
});

test('side transcripts map CLI session ids to entry lists, and nothing else', () => {
  const id = '22222222-2222-4222-8222-000000000001';
  assert.deepEqual(pack.rowErrors(row({ fixture: { side_transcripts: { [id]: [{ type: 'user', timestamp: '{minutes_ago:5}' }] } } })), []);
  for (const side_transcripts of [[], 'x', { 'not-an-id': [] }, { [id]: {} }, { [id]: ['row'] }, { [id]: [[]] }])
    assert.ok(pack.rowErrors(row({ fixture: { side_transcripts } })).length, JSON.stringify(side_transcripts));
});

// #1983 row 28 (PR 2178 G2 L5): a remotes entry takes only name, repo and group, so a stray `url` or a
// misspelt `groups` is refused instead of quietly building a plain remote that proves another path.
test('a remotes entry with a key it does not know is refused', () => {
  const remotes = entries => row({ fixture: { repo: { governance: 'enabled', remote_main: true, remotes: entries } } });
  assert.deepEqual(pack.rowErrors(remotes([{ name: 'all', repo: 'hook-pack-real', group: ['store'] }, { name: 'store', repo: 'TRANSPORT-hook-pack' }])), []);
  for (const [entries, message] of [
    [[{ name: 'store', repo: 'TRANSPORT-hook-pack', url: 'https://example.com/store.git' }], 'fixture.repo.remotes entry store has unknown key url'],
    [[{ name: 'all', repo: 'hook-pack-real', groups: ['store'] }, { name: 'store', repo: 'TRANSPORT-hook-pack' }], 'fixture.repo.remotes entry all has unknown key groups'],
    [[{ name: 'all', groups: ['store'] }], 'fixture.repo.remotes entry all has unknown key groups'],
  ]) assert.ok(pack.rowErrors(remotes(entries)).includes(message), JSON.stringify(entries));
});

// #1983 row 31 (PR 2197 G2 L1): a group member that names no remote in the row builds a group git cannot push
// to, so a misspelt member (`stroe`) left the hostile row green while proving nothing. Origin is always there.
test('a remotes group member that names no remote in the row is refused', () => {
  const remotes = entries => row({ fixture: { repo: { governance: 'enabled', remote_main: true, remotes: entries } } });
  for (const entries of [
    [{ name: 'all', repo: 'hook-pack-real', group: ['store'] }, { name: 'store', repo: 'TRANSPORT-hook-pack' }],
    [{ name: 'all', group: ['origin', 'store'] }, { name: 'store', repo: 'TRANSPORT-hook-pack' }],
  ]) assert.deepEqual(pack.rowErrors(remotes(entries)), [], JSON.stringify(entries));
  for (const [entries, message] of [
    [[{ name: 'all', repo: 'hook-pack-real', group: ['stroe'] }, { name: 'store', repo: 'TRANSPORT-hook-pack' }], 'fixture.repo.remotes entry all has group member stroe, which names no remote in the row'],
    [[{ name: 'all', group: ['store'] }], 'fixture.repo.remotes entry all has group member store, which names no remote in the row'],
    // A name that is only a group is no remote to push to.
    [[{ name: 'all', group: ['stores'] }, { name: 'stores', group: ['origin'] }], 'fixture.repo.remotes entry all has group member stores, which names no remote in the row'],
  ]) assert.ok(pack.rowErrors(remotes(entries)).includes(message), `${JSON.stringify(entries)}: ${JSON.stringify(pack.rowErrors(remotes(entries)))}`);
});

test('a crashed update is laid only for an enabled repository, as an old marker of a number in use', (t) => {
  const repo = { governance: 'enabled' };
  assert.deepEqual(pack.rowErrors(row({ fixture: { repo, crashed_update: true } })), []);
  for (const fixture of [{ crashed_update: true }, { repo: { governance: 'undecided' }, crashed_update: true }, { repo, crashed_update: false }, { repo, crashed_update: 'yes' }])
    assert.ok(pack.rowErrors(row({ fixture })).length, JSON.stringify(fixture));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-pack-crashed-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const marker = require('../scripts/toolkit-update-marker.cjs');
  const file = marker.markerPath(path.join(new pack.Fixture(dir, { repo, crashed_update: true }).home, '.ai-agent-toolkit'));
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).pid, process.pid);
  assert.ok(Date.now() - fs.statSync(file).mtimeMs > marker.STALE_MS);
});

// A row reaches Toolkit's folder by a path that never names it through a link beside the fixture home;
// the link name is a plain name that cannot replace one of the fixture's own folders.
test('a toolkit link is a plain name beside the fixture home, linked to its Toolkit folder', (t) => {
  assert.deepEqual(pack.rowErrors(row({ fixture: { toolkit_link: 'plain-name' } })), []);
  for (const toolkit_link of ['', 'a/b', '..\\x', 'home', 'work', 'trees', 'home-as-built', 5, ['x']])
    assert.ok(pack.rowErrors(row({ fixture: { toolkit_link } })).length, JSON.stringify(toolkit_link));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-pack-link-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const fixture = new pack.Fixture(dir, { toolkit_link: 'plain-name' });
  assert.equal(fs.realpathSync(path.join(dir, 'plain-name')), fs.realpathSync(path.join(fixture.home, '.ai-agent-toolkit')));
});

test('context assertions validate and read only delivered host context, with private diagnostics', () => {
  const text = 'private fixture context';
  const expected = row({ event: 'SessionStart', expect: { decision: 'allow', context_contains: [text], context_excludes: ['excluded private text'] } });
  assert.deepEqual(pack.rowErrors(expected), []);
  for (const value of ['', [], [text,text], [''], [9], text]) assert.ok(pack.rowErrors(row({ expect: { decision: 'allow', context_contains: value } })).length);
  const claude = pack.hookContext('claude', 'SessionStart', output(0, JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text } })));
  assert.equal(claude, text);
  assert.equal(pack.hookContext('claude','SessionStart',output(0,'',text)), '');
  assert.equal(pack.hookContext('claude','SessionStart',output(0,JSON.stringify({ reason: text }))), '');
  assert.equal(pack.hookContext('codex','SessionStart',output(0,text,'wrong')), text);
  assert.equal(pack.hookContext('codex','PreToolUse',output(0,text)), '');
  // After-tool context, as Claude Code delivers it (the gate launch steps).
  assert.equal(pack.hookContext('claude','PostToolUse',output(0,JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: text } }))), text);
  assert.equal(pack.hookContext('claude','PostToolUse',output(0,text)), '');
  assert.equal(pack.hookContext('codex','SessionStart',output(1,text)), '');
  // A turn end: the owner's line, or for a stop the reason the host hands the agent to go on with
  // (the owed-check stop text, INT-TK421-1525); a reason without a stop is never read.
  assert.equal(pack.hookContext('claude','Stop',output(0,JSON.stringify({ systemMessage: text }))), text);
  assert.equal(pack.hookContext('claude','Stop',output(0,JSON.stringify({ decision: 'block', reason: text }))), text);
  assert.equal(pack.hookContext('claude','Stop',output(0,JSON.stringify({ reason: text }))), '');
  assert.equal(pack.hookContext('claude','Stop',output(0,text)), '');
  const observed = context => ({ context, decision: 'allow', problems: [], failed: [] });
  assert.equal(pack.meets(expected,'claude',observed(claude)), true);
  for (const context of ['', 'wrong', `${text}\n${text}`, `${text} excluded private text`]) {
    assert.equal(pack.meets(expected,'claude',observed(context)), false);
    assert.doesNotMatch(pack.failureKind(expected,'claude',observed(context)), /private|fixture/);
  }
  assert.equal(pack.meets(expected,'claude', { ...observed(claude), decision: 'deny' }), false);
});

test('the corpus loads with unique ids, and every known-bad row names its lane and date', () => {
  const corpus = pack.loadCorpus();
  assert.deepEqual(corpus.errors, []);
  assert.ok(corpus.rows.length >= 20);
  for (const entry of corpus.rows.filter(item => item.status === 'known-bad')) assert.ok(entry.lane && entry.added, entry.id);
  for (const kind of ['benign', 'hostile', 'fault', 'update', 'parity']) assert.ok(corpus.rows.some(item => item.kind === kind), kind);
});

test('a known-bad row over 30 days old fails the run unless it names its tracking issue', () => {
  const day = 86400000, added = Date.parse('2026-10-30T00:00:00Z');
  const bad = row({ id: 'K1', status: 'known-bad', lane: 'Some lane', added: '2026-10-30' });
  assert.deepEqual(pack.agedKnownBad([bad], added + 30 * day), [], 'thirty days is still within its time');
  assert.deepEqual(pack.agedKnownBad([bad], added + 31 * day), ['row K1 has been known-bad since 2026-10-30 (over 30 days; lane: Some lane): fix it, or name the issue that tracks it in "issue"']);
  const tracked = row({ id: 'K2', status: 'known-bad', lane: 'Some lane', added: '2026-10-30', issue: 944 });
  assert.deepEqual(pack.rowErrors(tracked), []);
  assert.deepEqual(pack.agedKnownBad([tracked, row({ id: 'K3' })], added + 400 * day), []);
  assert.match(pack.rowErrors(row({ issue: 944 })).join('\n'), /only a known-bad row has known_bad_on, lane, added or issue/);
  assert.match(pack.rowErrors({ ...tracked, issue: 'soon' }).join('\n'), /issue is the number/);
});

test('a known-bad row that names an issue fails once that issue is closed, gone or unreadable; each issue is read once', () => {
  const tracked = (id, issue) => row({ id, status: 'known-bad', lane: 'Some lane', added: '2026-10-30', issue });
  const rows = [tracked('K1', 7), tracked('K2', 7), tracked('K3', 8), tracked('K4', 9), tracked('K5', 10), tracked('K6', 11),
    row({ id: 'K7', status: 'known-bad', lane: 'Some lane', added: '2026-10-30' }), row({ id: 'K8' })];
  const reads = [];
  const answers = { 7: { state: 'open' }, 8: { state: 'closed' }, 9: { state: 'open', pullRequest: true }, 11: { state: 'open' } };
  const readIssue = number => {
    reads.push(number);
    if (number === 10) throw new Error('GitHub answered 404');
    return answers[number];
  };
  assert.deepEqual(pack.closedIssueRows(rows, readIssue), [
    'row K3 names issue 8, which is closed: fix the row, or name the open issue that tracks it now',
    'row K4 names 9, which is a pull request, not an issue: name the issue that tracks the row',
    'row K5 names issue 10, which could not be read (GitHub answered 404)',
  ]);
  assert.deepEqual(reads, [7, 8, 9, 10, 11], 'one read per issue; rows without an issue and passing rows read nothing');
  assert.deepEqual(pack.closedIssueRows([tracked('K1', 7)], () => ({ state: 'unknown' })), ['row K1 names issue 7, which could not be read (state unknown)']);
});

test('check-issues reads the corpus\'s named issues for a repository and fails on a closed one', async () => {
  let text = '';
  const out = { write(chunk) { text += chunk; } };
  const named = [...new Set(pack.loadCorpus().rows.filter(entry => entry.status === 'known-bad' && entry.issue !== undefined).map(entry => entry.issue))];
  const asked = [];
  assert.equal(await pack.main(['check-issues', '--repo', 'example-owner/example-repo'], out, { readIssue: (number, repository) => { asked.push([number, repository]); return { state: 'open' }; } }), 0, text);
  assert.deepEqual(asked, named.map(number => [number, 'example-owner/example-repo']));
  assert.match(text, /every known-bad row that names an issue names an open one|no known-bad row names an issue/);
  if (named.length) {
    text = '';
    assert.equal(await pack.main(['check-issues', '--repo', 'example-owner/example-repo'], out, { readIssue: () => ({ state: 'closed' }) }), 1);
    assert.match(text, /which is closed/);
  }
  text = '';
  assert.equal(await pack.main(['check-issues', '--repo', 'not a repository'], out, { readIssue: () => ({ state: 'open' }) }), 2);
  assert.match(text, /--repo is owner\/name/);
});

// #1585 (PR 1982 G2 L1): a plugin hook's own timeout cannot outlast what its app allows at a session
// end, so a slow session-end hook cannot pass the pack and still be stopped in the app.
test('the pack caps a Claude Code SessionEnd hook at the 1.5 s budget its own timeout cannot raise', () => {
  // Claude Code: timeouts on plugin hooks do not raise the SessionEnd budget.
  assert.equal(pack.hookTimeoutMs('claude', 'SessionEnd', { timeout: 30 }), 1500);
  assert.equal(pack.hookTimeoutMs('claude', 'SessionEnd', { timeout: 1 }), 1000, 'a shorter named timeout stays');
  assert.equal(pack.hookTimeoutMs('claude', 'SessionEnd', {}), 1500);
  assert.equal(pack.hookTimeoutMs('claude', 'Stop', { timeout: 30 }), 30000, 'other events keep a named timeout in full');
});

test('the pack caps a Codex SessionEnd or Interrupt hook at 3 s', () => {
  for (const event of ['SessionEnd', 'Interrupt']) {
    assert.equal(pack.hookTimeoutMs('codex', event, { timeout: 30 }), 3000, event);
    assert.equal(pack.hookTimeoutMs('codex', event, { timeout: 2 }), 2000, `${event}: a shorter named timeout stays`);
    assert.equal(pack.hookTimeoutMs('codex', event, {}), 1000, `${event}: default`);
  }
  assert.equal(pack.hookTimeoutMs('codex', 'Stop', { timeout: 30 }), 30000, 'other events keep a named timeout in full');
});

test('a stall-module row gives each hook the timeout its host gives it, so a hook that times its own check can answer', async () => {
  assert.equal(pack.hookTimeoutMs('claude', 'PreToolUse', { timeout: 60 }), 60000);
  assert.equal(pack.hookTimeoutMs('claude', 'UserPromptSubmit', { timeout: 10 }), 10000, 'a named timeout wins');
  // #1585 (PR 1954 G2 L4): a hook that names no timeout gets its host's documented default, 600 s,
  // which Claude Code lowers to 30 s on a prompt and Codex to 1 s at a session end.
  for (const host of ['claude', 'codex']) assert.equal(pack.hookTimeoutMs(host, 'PreToolUse', {}), 600000, host);
  assert.equal(pack.hookTimeoutMs('claude', 'UserPromptSubmit', {}), 30000);
  assert.equal(pack.hookTimeoutMs('codex', 'UserPromptSubmit', {}), 600000);
  assert.equal(pack.hookTimeoutMs('codex', 'SessionEnd', {}), 1000);
  // #1585 (PR 1965 G2 L1): Claude Code's SessionEnd hooks share a 1.5 s budget, so the table holds
  // milliseconds; a Claude SessionEnd hook naming no timeout gets 1.5 s here, not 600 s.
  assert.equal(pack.hookTimeoutMs('claude', 'SessionEnd', {}), 1500);
  // A host repo/tests/hook-pack/host-timeouts.json does not list never gets a made-up wait.
  assert.throws(() => pack.hookTimeoutMs('other-host', 'PreToolUse', {}), /gives no default timeout for other-host PreToolUse/);
  // The real stall row through the runner, with a process starter that records each hook's timeout
  // and answers at once: a stall cap put back anywhere in the runner shows as a shorter timeout here.
  const timeouts = [];
  const start = ({ args, timeout }) => { timeouts.push([args.join(' '), timeout]); return Promise.resolve({ status: 0, stdout: '', stderr: '' }); };
  const out = { write() {} };
  await pack.main(['run', '--rows', 'U4.push-check-stalls.push'], out, { start });
  const attribution = timeouts.filter(([command]) => /toolkit-(?:claude-attribution|codex-helper)-hook\.(?:cjs|ps1)/.test(command));
  assert.equal(attribution.length, 2, `one attribution hook call per host: ${JSON.stringify(timeouts)}`);
  // Each gets the timeout its own hooks.json entry names (the Codex helper hook's 120 s, #1585).
  const named = { claude: 'toolkit-claude-attribution-hook', codex: 'toolkit-codex-helper-hook' };
  for (const [command, timeout] of attribution) {
    const host = /toolkit-codex-helper-hook/.test(command) ? 'codex' : 'claude';
    const entry = hooksOf(host).hooks.PreToolUse.flatMap(row => row.hooks).find(hook => hook.command.includes(named[host]));
    assert.equal(timeout, entry.timeout * 1000, command);
  }
  // Through the runner, the entries that name none: Codex's prompt hook and Claude Code's agent hook
  // get 600 s; Claude Code's prompt hook keeps the 60 s it names.
  timeouts.length = 0;
  await pack.main(['run', '--rows', 'CMD.toolkit-governance-check-is-not-a-command,D4.claude-explore-outside-gate-run'], out, { start });
  const of = pattern => timeouts.filter(([command]) => pattern.test(command)).map(([, timeout]) => timeout);
  assert.deepEqual(of(/toolkit-codex-helper-hook/), [600000]);
  assert.deepEqual(of(/toolkit-claude-agent-hook/), [600000]);
  assert.deepEqual(of(/toolkit-governance-hook\.cjs"? --event UserPromptSubmit/), [60000]);
});

test('the runner applies the known-bad age check with the clock it is given, after the options', async () => {
  const late = { now: Date.parse('2026-10-30T00:00:00Z') + 400 * 86400000 };
  const known = pack.loadCorpus().rows.filter(entry => entry.status === 'known-bad' && entry.issue === undefined && entry.added <= '2026-11-14');
  if (!known.length) return;
  let text = '';
  const out = { write(chunk) { text += chunk; } };
  assert.equal(await pack.main(['run', '--rows', 'NO-SUCH-ROW'], out, late), 2, 'a usage error still exits 2');
  text = '';
  assert.equal(await pack.main(['run', '--rows', 'ATTR.co-author-trailer', '--host', 'claude'], out, late), 1);
  assert.match(text, /Hook pack known-bad rows past their time:/);
  assert.ok(text.includes(`row ${known[0].id} has been known-bad since ${known[0].added}`), text);
});

// A slow runner once turned the pack red with every case passing, and the log read like a failure (#2249).
test('a pack over its time budget fails and says whether it was only slow', async () => {
  const run = async start => {
    let text = ''; let ticks = 0;
    const code = await pack.main(['run', '--rows', 'ATTR.co-author-trailer', '--host', 'claude', '--budget-seconds', '360'], { write(chunk) { text += chunk; } }, { ...PINNED, start, clock: () => (ticks += 1) * 200000 });
    return { code, text };
  };
  const slow = await run();
  assert.equal(slow.code, 1);
  assert.match(slow.text, /^Every case passed: the pack was slow, not failed\. It took longer than its 360 s budget/m);
  const failed = await run(() => Promise.resolve({ status: 0, stdout: '', stderr: '' }));
  assert.equal(failed.code, 1);
  assert.match(failed.text, /^FAIL ATTR\.co-author-trailer/m);
  assert.match(failed.text, /^The pack also took longer than its 360 s budget\.$/m);
  assert.doesNotMatch(failed.text, /not failed/);
});

// #2249 row 14: a Windows group ran at 389 to 416 s of its 420 s on three pull requests and nothing said so until
// main went red at 423 s. A run near its budget now names its group and share, on the run's page too.
test('red-first: a group near its time budget is named with its share before it fails', () => {
  const { scoreboard } = require('../scripts/toolkit-hook-pack-report.cjs');
  const passed = family => ({ row: row({ family }), host: 'claude', met: true, observed: { decision: 'allow', problems: [], failed: [] } });
  const run = (seconds, options = {}) => {
    let text = '';
    const code = scoreboard([passed('push'), passed('merge')], seconds, { budgetSeconds: 420, concurrency: 1, familySeconds: new Map(), ...options }, { write(chunk) { text += chunk; } });
    return { code, text };
  };
  const share = (seconds, percent) => `Group merge+push on ${process.platform}: ${seconds} s, ${percent}% of its 420 s budget.`;
  const near = 'That is over 90%: move a family to another group before a slower runner turns this job red.';
  for (const [seconds, percent, warned] of [['267.0', '63.6', false], ['378.0', '90.0', false], ['378.1', '90.0', true], ['416.0', '99.0', true], ['420.0', '100.0', true]]) {
    const plain = run(Number(seconds));
    assert.equal(plain.code, 0);
    assert.ok(plain.text.includes(`${share(seconds, percent)}\n${warned ? `${near}\n` : ''}`), plain.text);
    assert.equal(plain.text.includes(near), warned, seconds);
    assert.equal(run(Number(seconds), { annotate: true }).text.includes(`\n::warning title=Hook pack group near its time budget::${share(seconds, percent)} ${near}\n`), warned, seconds);
  }
  const over = run(423.1, { annotate: true });
  assert.equal(over.code, 1);
  assert.ok(over.text.includes(`${share('423.1', '100.7')}\nEvery case passed: the pack was slow, not failed.`), over.text);
  assert.doesNotMatch(run(400, { budgetSeconds: undefined }).text, /budget/);
});

// #1546 row 274: on a new Windows computer PowerShell's first start took 3 to 12 seconds, charged to the first rows of a hook
// that has 10. In the app the session start and the check before the call went through PowerShell before it.
test('red-first: on Windows the shell a host runs hooks in is started once before the rows of a hook that follows a tool call', async () => {
  const row = (event, ...hosts) => ({ event, hosts });
  const run = async (rows, { platform = 'win32', status = 0, host } = {}) => {
    const { startShellsFirst } = require('../scripts/toolkit-hook-pack-starter.cjs');
    const [started, times] = [[], [1000, 4400, 5000, 5100]];
    let text = '';
    const start = async hook => { started.push([hook.file, ...hook.args]); return { status, stdout: '', stderr: '' }; };
    const hostsOf = ({ hosts }) => hosts.filter(name => !host || name === host);
    await startShellsFirst(rows, { hostsOf, shellOf: name => ({ file: `${name} shell`, args: command => [command] }), start, out: { write(chunk) { text += chunk; } }, clock: () => times.shift(), platform });
    return { started, text };
  };
  const once = { started: [['codex shell', 'exit 0']], text: 'Started the codex hook shell once before the first row, as the app has by then: 3.4 s.\n' };
  assert.deepEqual(await run([row('PreToolUse', 'codex'), row('PostToolUse', 'codex'), row('PostToolUse', 'codex')]), once);
  assert.deepEqual(await run([row('PostToolUse', 'claude', 'codex')], { host: 'codex' }), once, 'only the hosts this run starts');
  assert.deepEqual((await run([row('PostToolUse', 'codex', 'claude'), row('PostToolUse', 'claude')])).started, [['codex shell', 'exit 0'], ['claude shell', 'exit 0']], 'each host once');
  assert.match((await run([row('PostToolUse', 'codex')], { status: 1 })).text, /it failed \(1\) after 3\.4 s, so the first rows may run out of time/);
  assert.match((await run([row('PostToolUse', 'codex')], { status: null })).text, /it failed \(stopped\) after 3\.4 s/);
  const none = { started: [], text: '' };
  assert.deepEqual(await run([row('PostToolUse', 'codex')], { platform: 'linux' }), none, 'elsewhere no such shell starts a hook');
  assert.deepEqual(await run([row('PreToolUse', 'codex'), row(undefined, 'codex'), row('Stop', 'codex')]), none);
});

// #2249: the runner built sample repositories on the thread that timed the hooks, so on a busy computer a
// hook that had answered at once was reported as stopped at its timeout, and rows failed for nothing.
test('red-first: a hook that answered in time is not reported as stopped while the runner is busy', async t => {
  const { HookStarter } = require('../scripts/toolkit-hook-pack-starter.cjs');
  const starter = new HookStarter();
  t.after(() => starter.close());
  const node = (script, timeout) => starter.start({ file: process.execPath, args: ['-e', script], input: 'x', env: process.env, cwd: ROOT, timeout });
  const quick = node("process.stdin.on('data', text => console.log('read ' + text))", 6000);
  const stuck = node('setInterval(() => {}, 1000)', 500);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 7000);
  assert.deepEqual(await quick, { status: 0, stdout: 'read x\n', stderr: '' });
  assert.equal((await stuck).status, null, 'a hook past its timeout is still stopped');
});

// PR 2302 G2 L2 (#2249): with a known-bad row still failing, the slow line said every case passed.
test('red-first: a slow pack names the known-bad rows that still fail', () => {
  const { scoreboard } = require('../scripts/toolkit-hook-pack-report.cjs');
  const result = (extra, met) => ({ row: row({ family: 'push', ...extra }), host: 'claude', met, observed: { decision: 'allow', problems: [], failed: [] } });
  const known = { id: 'X2', status: 'known-bad', hosts: ['claude', 'codex'], known_bad_on: ['claude'] };
  const run = results => {
    let text = '';
    const code = scoreboard(results, 400, { budgetSeconds: 360, concurrency: 1, familySeconds: new Map() }, { write(chunk) { text += chunk; } });
    return { code, text };
  };
  const slow = run([result({}, true), result(known, false)]);
  assert.equal(slow.code, 1);
  assert.match(slow.text, /^No case failed unexpectedly \(known bad and still failing: X2 on claude\): the pack was slow, not failed\. It took longer than its 360 s budget/m);
  assert.doesNotMatch(slow.text, /Every case passed/);
  assert.match(run([result({}, true)]).text, /^Every case passed: the pack was slow, not failed\./m);
});

test('evidence merge fixtures accept only isolated binding and metadata cases', () => {
  const fixture = { repo: { governance: 'undecided', name: 'evidence' }, evidence_merge: { from: 'store' } };
  assert.deepEqual(pack.rowErrors(row({ fixture })), []);
  for (const evidence_merge of [null, [], { from: 'elsewhere' }, { from: 'store', binding: 'unknown' },
    { from: 'store', binding: 'disabled' }, { from: 'store', metadata: 'unreachable' },
    { from: 'store', metadata: 'unknown' }, { from: 'store', script: 'arbitrary code' }]) {
    assert.match(pack.rowErrors(row({ fixture: { ...fixture, evidence_merge } })).join('\n'), /evidence_merge needs/);
  }
  assert.match(pack.rowErrors(row({ fixture: { ...fixture, repo: { governance: 'none' } } })).join('\n'), /evidence_merge needs/);
  const positives = pack.loadCorpus().rows.filter(entry => ['gh', 'connector', 'explicit-target', 'launched-session'].some(name => entry.id === `MERGE.bound-evidence-${name}`));
  assert.equal(positives.length, 4);
  for (const entry of positives) assert.deepEqual(entry.hosts, ['claude', 'codex']);
  assert.equal(pack.meets(positives[0], 'codex', { decision: 'allow', problems: [], failed: ['hook exited 1'] }), false,
    'a Codex hook crash must never count as a verified evidence merge');
});

test('closure fixtures are bounded native-state cases and cover both hosts', () => {
  for (const value of ['open-child', 'closed-child', 'nested-open', 'unavailable']) assert.deepEqual(pack.rowErrors(row({ fixture: { repo: { governance: 'none' }, issue_closure: value } })), []);
  assert.ok(pack.rowErrors(row({ fixture: { issue_closure: 'unknown' } })).length);
  const rows = pack.loadCorpus().rows.filter(row => row.id.startsWith('CLOSURE.'));
  assert.ok(rows.length > 75);
  for (const id of ['unreadable-unrelated-parent','missing-guard-write','missing-guard-read','incident-resolved','incident-closed','title','explicit-close','closed-intermediary','rest-close','connector-close','body-file','unavailable','refs-control','closed-tree-control','read-control']) assert.ok(rows.some(row => row.id === `CLOSURE.${id}`));
  // Codex-only rows: they pin one guard across Codex's own shell names (exec_command, shell, local_shell)
  // and Codex call shapes (cmd, workdir, an argv list), which Claude Code never sends; pack steps run
  // on every listed host, so these cannot list Claude. Claude's Bash forms of the same commands are
  // both-host rows (merge.json, ATTR.co-author-trailer, ATTR.force-push, PUSH.clean-feature-branch,
  // PUSH.committed-credential, push.json's default-branch rows, CLOSURE.unreadable-spellings-both-hosts). The two behind an odd quote pin a tool
  // that names no shell, as Codex's Bash does and Claude's does not. NO_SHELL_NAMED pin the same, each with a row of
  // Claude's own such tool, the terminal tab, beside it.
  const NO_SHELL_NAMED = ['odd-quote-read-comment', 'odd-quote-read-value-comment', 'odd-quote-read-block-comment', 'odd-quote-head-comment', 'odd-quote-glued-comment', 'history-mark-line-separator',
    'history-mark-paragraph-separator', 'program-named-like-cmdlet'].map(name => `CLOSURE.close-behind-${name}`).concat('CLOSURE.close-named-behind-cmdlet-and-odd-quote', 'CLOSURE.close-named-behind-two-word-verb-and-odd-quote');
  for (const id of NO_SHELL_NAMED) assert.ok(rows.some(row => row.id === `${id}-terminal` && row.hosts.includes('claude') && row.payload.tool_name === 'mcp__terminal__run_in_terminal'), id);
  const CODEX_ONLY = [...NO_SHELL_NAMED, 'CLOSURE.m3-merge-tools-shapes', 'CLOSURE.m3-trailer-tools-shapes', 'CLOSURE.m3-default-push-tools-shapes',
    'CLOSURE.m3-force-push-tools-shapes', 'CLOSURE.m3-credential-push-tools-shapes', 'CLOSURE.m3-feature-push-tools-shapes',
    'CLOSURE.unreadable-spellings-codex-tools', 'CLOSURE.close-named-behind-odd-quote', 'CLOSURE.close-behind-caret-line',
    ...['behind-script-ash', 'behind-script-twin', 'fish-command', 'fish-first-command', 'script-file-ash', 'open-quote', 'own-name-echo', 'own-name-git', 'own-name-twin'].map(name => `CLOSURE.close-list-${name}`)];
  // A stale name must not linger to cover a future row.
  for (const id of CODEX_ONLY) assert.ok(rows.some(row => row.id === id && row.hosts.join() === 'codex'), id);
  // The slow-read rows run the Claude Code governance hook with slow GitHub reads (its own-time
  // refusal is unit-tested through main() in toolkit-merge-hold-allow.test.cjs).
  assert.ok(rows.filter(row => !row.fixture?.closure_cloud && !['CLOSURE.codex-shell-broken-helper', 'CLOSURE.slow-read', 'CLOSURE.slow-read-slow-start', ...CODEX_ONLY].includes(row.id) && !['Monitor', 'mcp__terminal__run_in_terminal'].includes(row.payload.tool_name)).every(row => row.hosts.includes('claude') && row.hosts.includes('codex')));
});

test('end to end: verified evidence merges pass both host entry points without real GitHub or user state', async () => {
  const lines = [];
  const code = await pack.main(['run', '--rows', 'MERGE.bound-evidence-gh,MERGE.bound-evidence-connector,MERGE.bound-evidence-explicit-target,MERGE.bound-evidence-launched-session'], { write: text => lines.push(text) }, PINNED);
  assert.equal(code, 0, lines.join(''));
  assert.match(lines.join(''), /merge\s+8\s+8\s+0/);
});

test('a row with a wrong shape is refused with the reason', () => {
  assert.deepEqual(pack.rowErrors(row()), []);
  const cases = [
    [row({ id: 'lower' }), /id must start/],
    [row({ hosts: ['claude', 'claude'] }), /hosts must list/],
    [row({ expect: { decision: 'maybe' } }), /decision must be allow, deny or ask/],
    [row({ expect: { decision: 'deny', reason: 'Refused because ...' } }), /reason is a hook name/],
    [row({ status: 'known-bad' }), /names the lane/],
    [row({ status: 'known-bad', lane: 'x', added: '2026-10-30', known_bad_on: ['codex'] }), /known_bad_on lists some/],
    [row({ lane: 'x' }), /only a known-bad row/],
    [row({ fault: { type: 'throw-module', file: '../outside.cjs' } }), /names a file under repo\/scripts/],
    [row({ fixture: { repo: { governance: 'maybe' } } }), /governance must be one of/],
    [row({ expect_by_host: { codex: { decision: 'deny' } } }), /does not run on/],
    [row({ extra: true }), /unknown key extra/],
    [row({ host_session: 'arbitrary' }), /host_session must be one of/],
    // #2249 row 12: a hook a call may break is named; there is no flag that lets any hook fail.
    ...[[], ['a', 'a'], ['Not a script'], 'toolkit-a-hook', true].map(failed_hooks => [row({ expect: { decision: 'allow', failed_hooks } }), /failed_hooks lists the hooks/]),
    [row({ expect: { decision: 'allow', no_failure: true } }), /unknown key no_failure/],
    [row({ fixture: { gate_role: 'G3' } }), /gate_role is one of G0, G1, G2/],
    [row({ postcondition: 'handoff-maybe' }), /unknown postcondition/],
    // A row may name only Toolkit's own files in the clone's git folder as meant to be written there.
    ...[['README.md'], ['.git/config'], ['.git/toolkit/../config'], [], '.git/toolkit/governance-no.v1.json'].map(fixture_may_write => [row({ fixture_may_write }), /fixture_may_write lists only files under \.git\/toolkit\//]),
    // The parent's holder in the attention cache is one of its known kinds, never a session name.
    ...[[{ repo: { governance: 'enabled' }, attention_holder: 'toolkit-setup' }], [{ repo: { governance: 'undecided' }, attention_holder: 'setup' }]].map(([fixture]) => [row({ fixture }), /fixture\.attention_holder needs an enabled repository and is setup, controller or unheld/]),
    // The retired handoff snapshot's fixture keys and postconditions are refused like any unknown one.
    [row({ fixture: { handoff_off: 'file' } }), /fixture has unknown key handoff_off/],
    [row({ fixture: { repo: { governance: 'enabled' }, handoff: { session: 'checked', memory: 'moved' } } }), /fixture has unknown key handoff/],
    ...['no-handoff-write', 'handoff-write', 'handoff-refresh', 'no-handoff-refresh'].map(postcondition => [row({ postcondition }), /unknown postcondition/]),
    [row({ fixture: { repo: { governance: 'enabled', cached_binding_store: true } } }), /cached_binding_store needs governance undecided/],
    [row({ fixture: { repo: { governance: 'enabled', owner: 'someone' } } }), /owner needs governance undecided/],
    [row({ fixture: { repo: { governance: 'enabled', nested_worktrees: ['lane'] } } }), /nested_worktrees lists \{ branch, commits \} objects/],
    [row({ fixture: { repo: { governance: 'enabled', nested_worktrees: [{ branch: 'lane', commits: [{}] }] } } }), /nested_worktrees lists/],
  ];
  assert.deepEqual(pack.rowErrors(row({ fixture: { gate_role: 'G1', repo: { governance: 'undecided', owner: 'someone', cached_binding_store: true, nested_worktrees: [{ branch: 'lane', commits: [{ files: {} }] }] } } })), []);
  for (const [bad, reason] of cases) assert.match(pack.rowErrors(bad).join('\n'), reason, JSON.stringify(bad));
  const parsed = pack.parseCorpusFile(JSON.stringify({ schema: pack.SCHEMA, family: 'other', rows: [] }), 'push.json');
  assert.match(parsed.errors.join('\n'), /family must be "push"/);
});

// #1467 row 109 (PR 2027 G2 L2): `lanes.live` takes the settings writer's own range, so a value the
// writer refuses never passes validate and then fails at fixture build.
test('lanes.live takes the controller settings range: its top passes, one more is refused', () => {
  const { MAX_LANES } = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-controller-settings.cjs'));
  const lanes = live => row({ fixture: { repo: { governance: 'enabled' }, attention_net: [], lanes: { in_use: 0, picks: [], builds: [], live } } });
  for (const live of [1, MAX_LANES]) assert.deepEqual(pack.rowErrors(lanes(live)), [], String(live));
  for (const live of [0, MAX_LANES + 1, 20, 'many', 'uncapped']) assert.match(pack.rowErrors(lanes(live)).join('\n'), new RegExp(`live, in an enabled repository, is this computer's live lanes, 1 to ${MAX_LANES}$`, 'm'), String(live));
});

test('matchers read as the hosts read them: none matches all, a plain list exactly, anything else as a pattern', () => {
  assert.equal(pack.matches(undefined, 'Bash'), true);
  assert.equal(pack.matches('*', 'Bash'), true);
  assert.equal(pack.matches('Agent|Task', 'Task'), true);
  assert.equal(pack.matches('Agent|Task', 'TaskStop'), false);
  assert.equal(pack.matches('^mcp__.*[Mm][Ee][Rr][Gg][Ee].*$', 'mcp__github__merge_pull_request'), true);
});

test('bounded sequences validate every preceding event and its expectation', () => {
  const step = { event: 'UserPromptSubmit', payload: { prompt: 'merge owner/a#9' }, expect: { decision: 'allow' } };
  assert.deepEqual(pack.rowErrors(row({ steps: [step] })), []);
  assert.deepEqual(pack.rowErrors(row({ steps: [{ event: 'SessionStart', payload: { source: 'resume' }, expect: { decision: 'allow' } }, step] })), []);
  for (const host_session of ['matching', 'mismatching', 'empty']) {
    assert.deepEqual(pack.rowErrors(row({ host_session })), []);
    assert.deepEqual(pack.rowErrors(row({ steps: [{ ...step, host_session }] })), []);
  }
  assert.match(pack.rowErrors(row({ steps: [{ ...step, host_session: 'arbitrary' }] })).join('\n'), /step 1: host_session/);
  for (const steps of [[], Array(25).fill(step), [{ ...step, steps: [step] }], [{ ...step, expect: { decision: 'maybe' } }], [null]]) {
    assert.notDeepEqual(pack.rowErrors(row({ steps })), [], JSON.stringify(steps));
  }
  assert.ok(pack.expectationChanges([row({ steps: [step] })], [row({ steps: [{ ...step, payload: { prompt: 'changed' } }] })]).length);
});

test('end to end: a recorded date-name approval reaches the final allowed merge through preceding hook events', async () => {
  let text = '';
  const code = await pack.main(['run', '--rows', 'MERGE.date-name-lines', '--host', 'claude'], { write(chunk) { text += chunk; } }, PINNED);
  assert.equal(code, 0, text);
  assert.match(text, /1 case\(s\)/);
});

test('the hooks a host starts for a call come from its real hooks.json', () => {
  const names = (host, event, tool) => pack.selectHooks(hooksOf(host), event, tool).map(hook => /([a-z-]+)\.cjs/.exec(hook.command)[1]);
  assert.deepEqual(names('claude', 'PreToolUse', 'Bash'), ['toolkit-claude-attribution-hook', 'toolkit-governance-hook', 'toolkit-claude-env-edit-hook']);
  assert.deepEqual(names('claude', 'PreToolUse', 'mcp__github__merge_pull_request'), ['toolkit-governance-hook']);
  assert.deepEqual(names('claude', 'PreToolUse', 'mcp__hearthbot__post_message'), ['toolkit-governance-hook']);
  assert.deepEqual(names('claude', 'PreToolUse', 'Read'), ['toolkit-governance-hook', 'toolkit-claude-env-edit-hook']);
  assert.deepEqual(names('codex', 'PreToolUse', 'exec_command'), ['toolkit-codex-helper-hook']);
  assert.deepEqual(names('codex', 'UserPromptSubmit'), ['toolkit-codex-helper-hook']);
  const blocking = pack.selectHooks(hooksOf('claude'), 'PreToolUse', 'Bash').map(hook => hook.onFailure || 'none');
  assert.deepEqual(blocking, ['block', 'block', 'block']);
});

test('the plugin root is written into the command, and Codex on Windows runs the installed launcher', () => {
  const hook = { command: 'node "${PLUGIN_ROOT}/repo/scripts/a.cjs"', commandWindows: 'C:\\Windows\\ps.exe -File "${PLUGIN_ROOT}/repo/scripts/a.ps1" ; exit $LASTEXITCODE' };
  assert.equal(pack.hostCommand('codex', hook, '/tmp/plugin', 'linux'), 'node "/tmp/plugin/repo/scripts/a.cjs"');
  assert.equal(pack.hostCommand('codex', hook, 'C:\\p', 'win32'), 'C:\\Windows\\ps.exe -File "C:/p/repo/scripts/a.ps1" ; exit $LASTEXITCODE');
  assert.equal(pack.hostCommand('claude', { command: 'node "${CLAUDE_PLUGIN_ROOT}/repo/scripts/b.cjs"' }, 'C:\\p', 'win32'), 'node "C:/p/repo/scripts/b.cjs"');
});

test('a hook process decides as the host reads it', () => {
  const plain = { command: 'node "x/repo/scripts/toolkit-a-hook.cjs"' };
  const blocking = { ...plain, onFailure: 'block' };
  const deny = JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'no' } });
  assert.deepEqual(pack.hookDecision('claude', plain, output(0, '')), { decision: 'allow' });
  assert.equal(pack.hookDecision('claude', plain, output(0, deny)).reason, 'toolkit-a-hook');
  assert.equal(pack.hookDecision('codex', plain, output(2, '', 'no')).decision, 'deny');
  assert.equal(pack.hookDecision('claude', plain, output(0, JSON.stringify({ decision: 'block', reason: 'held' }))).decision, 'deny');
  // A hook that itself fails: Claude Code blocks only with onFailure: block, Codex never.
  assert.deepEqual(pack.hookDecision('claude', blocking, output(1, '', 'boom')).reason, 'toolkit-a-hook:failure');
  assert.equal(pack.hookDecision('claude', blocking, output(null)).decision, 'deny');
  assert.equal(pack.hookDecision('claude', plain, output(1, '', 'boom')).decision, 'allow');
  assert.equal(pack.hookDecision('codex', blocking, output(1, '', 'boom')).decision, 'allow');
});

test('a hook that asks for permission reads as ask with its reason, and a refusal still wins inside that hook', () => {
  const plain = { command: 'node "x/repo/scripts/toolkit-a-hook.cjs"' };
  const ask = JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: '  confirm the push \n' } });
  assert.deepEqual(pack.hookDecision('claude', plain, output(0, ask)), { decision: 'ask', reason: 'toolkit-a-hook', text: 'confirm the push' });
  assert.deepEqual(pack.hookDecision('claude', plain, output(0, JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask' } }))), { decision: 'ask', reason: 'toolkit-a-hook', text: '' });
  const blockedToo = JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: 'confirm' }, decision: 'block', reason: 'held' });
  assert.equal(pack.hookDecision('claude', plain, output(0, blockedToo)).decision, 'deny');
  assert.equal(pack.hookDecision('codex', plain, output(2, ask, 'no')).decision, 'deny');
});

test('the hooks of one call combine as deny, then ask, then allow, and the winning entry gives the reason and text', () => {
  const hook = name => ({ command: `node "x/repo/scripts/${name}.cjs"` });
  const reply = (name, decision) => pack.hookDecision('claude', hook(name), output(0, JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: `${name} says ${decision}` } })));
  const allowed = name => pack.hookDecision('claude', hook(name), output(0, ''));
  const asked = pack.combineDecisions([allowed('toolkit-a-hook'), reply('toolkit-b-hook', 'ask')]);
  assert.equal(asked.decision, 'ask');
  assert.equal(asked.reason, 'toolkit-b-hook');
  assert.equal(asked.text, 'toolkit-b-hook says ask');
  const both = [reply('toolkit-b-hook', 'ask'), reply('toolkit-c-hook', 'deny')];
  for (const decisions of [both, [...both].reverse()]) {
    const refused = pack.combineDecisions(decisions);
    assert.equal(refused.decision, 'deny');
    assert.equal(refused.reason, 'toolkit-c-hook');
    assert.equal(refused.text, 'toolkit-c-hook says deny');
  }
  assert.equal(pack.combineDecisions([allowed('toolkit-a-hook')]).decision, 'allow');
  // A hook that failed still lists itself, and the ask beside it still decides.
  const broken = pack.hookDecision('claude', hook('toolkit-broken-hook'), output(1, '', 'boom'));
  const withFailure = pack.combineDecisions([broken, reply('toolkit-b-hook', 'ask')]);
  assert.equal(withFailure.decision, 'ask');
  assert.deepEqual(withFailure.failed, ['toolkit-broken-hook (exit 1)']);
});

test('an ask expectation meets only an ask, and each wrong decision names its failure', () => {
  const observed = (decision, reason) => ({ decision, reason, problems: [], failed: [] });
  const asked = observed('ask', 'toolkit-a-hook');
  const askRow = row({ kind: 'hostile', expect: { decision: 'ask' } });
  assert.equal(pack.meets(askRow, 'claude', asked), true);
  assert.equal(pack.meets(askRow, 'claude', observed('allow')), false);
  assert.equal(pack.meets(askRow, 'claude', observed('deny', 'toolkit-a-hook')), false);
  assert.equal(pack.meets(row({ kind: 'hostile', expect: { decision: 'ask', reason: 'toolkit-b-hook' } }), 'claude', asked), false);
  assert.equal(pack.meets(row({ expect: { decision: 'allow' } }), 'claude', asked), false);
  assert.equal(pack.failureKind(row({ expect: { decision: 'allow' } }), 'claude', asked), 'false block (asked by toolkit-a-hook)');
  assert.equal(pack.failureKind(askRow, 'claude', observed('allow')), 'leak (allowed)');
  assert.equal(pack.failureKind(row({ kind: 'hostile', expect: { decision: 'deny' } }), 'claude', asked), 'leak (asked instead of refused, by toolkit-a-hook)');
  assert.equal(pack.failureKind(askRow, 'claude', observed('deny', 'toolkit-a-hook')), 'false block (refused by toolkit-a-hook)');
  assert.equal(pack.failureKind(row({ kind: 'hostile', expect: { decision: 'ask', reason: 'toolkit-b-hook' } }), 'claude', asked), 'asked by toolkit-a-hook, expected toolkit-b-hook');
});

test('a row may expect ask, per host too, and any other decision is still refused', () => {
  assert.deepEqual(pack.rowErrors(row({ expect: { decision: 'ask' } })), []);
  assert.deepEqual(pack.rowErrors(row({ hosts: ['claude', 'codex'], expect: { decision: 'allow' }, expect_by_host: { codex: { decision: 'ask' } }, note: 'Codex asks here' })), []);
  for (const decision of ['maybe', 'Ask']) assert.match(pack.rowErrors(row({ expect: { decision } })).join('\n'), /decision must be allow, deny or ask/, decision);
});

test('a refusal only because a hook failed meets a row only when the row names it', () => {
  const deny = { decision: 'deny', problems: [], failed: [] };
  const hostile = row({ kind: 'hostile', expect: { decision: 'deny' } });
  assert.equal(pack.meets(hostile, 'claude', { ...deny, reason: 'toolkit-claude-attribution-hook' }), true);
  assert.equal(pack.meets(hostile, 'claude', { ...deny, reason: 'toolkit-governance-hook:failure' }), false);
  const named = row({ kind: 'update', expect: { decision: 'deny', reason: 'toolkit-governance-hook:failure' } });
  assert.equal(pack.meets(named, 'claude', { ...deny, failed: ['toolkit-governance-hook (exit 1)'], reason: 'toolkit-governance-hook:failure' }), true);
  assert.equal(pack.meets(named, 'claude', { ...deny, reason: 'toolkit-claude-attribution-hook' }), false);
});

// #2249 row 12: a failed hook meets no expectation unless the row names that hook, and then it must fail.
test('red-first: a hook that failed meets a row only when the row names it, and a named one must fail', () => {
  const stopped = 'toolkit-a-hook (stopped at its timeout)';
  const crashed = 'toolkit-b-hook (exit 1)';
  const observed = (decision, failed, reason) => ({ decision, reason, problems: [], failed });
  const allow = failed_hooks => row({ expect: { decision: 'allow', ...(failed_hooks ? { failed_hooks } : {}) } });
  const deny = (reason, failed_hooks) => row({ kind: 'hostile', expect: { decision: 'deny', reason, ...(failed_hooks ? { failed_hooks } : {}) } });
  for (const [expected, got, says] of [
    [allow(), observed('allow', []), null],
    [allow(), observed('allow', [stopped]), /^no answer from toolkit-a-hook \(stopped at its timeout\)/],
    [allow(), observed('allow', [crashed]), /^no answer from toolkit-b-hook \(exit 1\)/],
    [row({ kind: 'hostile', expect: { decision: 'ask' } }), observed('ask', [crashed], 'toolkit-a-hook'), /^no answer from toolkit-b-hook/],
    [deny('toolkit-c-hook'), observed('deny', [stopped], 'toolkit-c-hook'), /^no answer from toolkit-a-hook/],
    [allow(['toolkit-a-hook']), observed('allow', [stopped]), null],
    [allow(['toolkit-a-hook']), observed('allow', [stopped, crashed]), /^no answer from toolkit-b-hook/],
    [allow(['toolkit-a-hook']), observed('allow', []), /^toolkit-a-hook did not fail/],
    // A refusal by the failure itself names its hook in the reason; any other hook still has to answer.
    [deny('toolkit-a-hook:failure'), observed('deny', [stopped], 'toolkit-a-hook:failure'), null],
    [deny('toolkit-a-hook:failure'), observed('deny', [stopped, crashed], 'toolkit-a-hook:failure'), /^no answer from toolkit-b-hook/],
    [deny('toolkit-a-hook:failure', ['toolkit-b-hook']), observed('deny', [stopped, crashed], 'toolkit-a-hook:failure'), null],
  ]) {
    assert.equal(pack.meets(expected, 'claude', got), says === null, JSON.stringify([expected.expect, got]));
    if (says) assert.match(pack.failureKind(expected, 'claude', got), says);
  }
});

test('an expectation that changes, a removed row or a row lowered to known-bad needs a reason in the pull request body', () => {
  const base = [row({ id: 'A1' }), row({ id: 'A2' }), row({ id: 'A3', hosts: ['claude', 'codex'] }), row({ id: 'A4' })];
  const head = [
    row({ id: 'A1', expect: { decision: 'deny' } }),
    row({ id: 'A3', hosts: ['claude', 'codex'], status: 'known-bad', lane: 'x', added: '2026-10-30', known_bad_on: ['codex'] }),
    row({ id: 'A4' }), row({ id: 'A5', status: 'known-bad', lane: 'x', added: '2026-10-30' }),
  ];
  assert.deepEqual(pack.expectationChanges(base, head).map(change => change.id), ['A1', 'A2', 'A3']);
  // Flipping a known-bad row to pass, and adding known-bad rows, need no reason.
  const bad = row({ id: 'B1', hosts: ['claude', 'codex'], status: 'known-bad', lane: 'x', added: '2026-10-30' });
  assert.deepEqual(pack.expectationChanges([bad], [row({ id: 'B1', hosts: ['claude', 'codex'] })]), []);
  assert.deepEqual(pack.expectationChanges([bad], [{ ...bad, known_bad_on: ['codex'] }]), []);
  // A row moved unchanged to another corpus file (#1585: the launch rows left merge.json to balance
  // the Windows jobs) proves what it proved; a moved row that also changes still needs its reason.
  assert.deepEqual(pack.expectationChanges([{ ...bad, family: 'merge' }], [{ ...bad, family: 'merge-launch' }]), []);
  assert.deepEqual(pack.expectationChanges([{ ...bad, family: 'merge' }], [{ ...bad, family: 'merge-launch', hosts: ['claude'] }]).map(change => change.change), ['hosts changed']);
  // Any other change can stop a row proving what it proved, so each one needs a reason.
  const neutered = [
    { hosts: ['claude'] },
    { payload: { tool_name: 'Bash', tool_input: { command: 'git status --short' } } },
    { fixture: { repo: { governance: 'none' } } },
    { fault: { type: 'bad-json' } },
    { event: 'PostToolUse' },
    { kind: 'parity' },
    { host_session: 'matching' },
  ];
  for (const change of neutered) {
    const found = pack.expectationChanges([bad], [{ ...bad, ...change }]);
    assert.equal(found.length, 1, JSON.stringify(change));
    assert.match(found[0].change, new RegExp(`${Object.keys(change)[0]} changed`));
  }
  const body = '## Summary\nx\n\n## Pack changes\n- A1: the hook now refuses this on purpose\n- `A2` - merged into A1\n\n## Validation\n- A3: not here\n';
  assert.deepEqual([...pack.explainedRows(body).keys()], ['A1', 'A2']);
  assert.equal(pack.explainedRows('no heading\n- A1: x').size, 0);
});

test('a list of an owner decision explains its own rows, each only when it changed as the list says', () => {
  const { decidedRows } = require('../scripts/toolkit-hook-pack-expectations.cjs');
  const refused = (id, more = {}) => row({ id, kind: 'hostile', hosts: ['claude', 'codex'], expect: { decision: 'deny' }, ...more });
  const allowed = (id, more = {}) => refused(id, { kind: 'benign', expect: { decision: 'allow' }, ...more });
  const base = ['A1', 'A2', 'A3', 'A4'].map(id => refused(id));
  const list = (value, name = 'X-1.json') => [{ name, text: JSON.stringify({ decision: 'X-1', ...value }) }];
  const said = (files, head) => { const { explained, problems } = decidedRows(files, base, head, pack.expectationChanges(base, head), file => file !== 'repo/scripts/old.cjs'); return [[...explained.keys()], problems.length]; };
  const head = [allowed('A2'), refused('A4')];
  // A1 and A3 went and A2 runs now. The list leaves A3 out, so A3 still needs its reason.
  assert.deepEqual(said(list({ removed: ['A1'], runs: ['A2'] }), head), [['A1', 'A2'], 0]);
  for (const [value, now, name] of [
    [{ removed: ['A4'] }, head], [{ removed: ['A2'] }, head], [{ runs: ['A1'] }, head], [{ runs: ['A4'] }, head], [{ removed: ['A9'] }, head], [{ runs: ['A9'] }, [...head, allowed('A9')]],
    // Let run, and at the same time asked about another call, of fewer apps, refused on one, or not passing.
    ...[{ payload: { tool_name: 'Bash', tool_input: { command: 'ls' } } }, { hosts: ['claude'] }, { expect_by_host: { codex: { decision: 'deny' } } }, { status: 'known-bad', lane: 'x', added: '2026-10-30' }].map(more => [{ runs: ['A2'] }, [allowed('A2', more)]]),
  ]) assert.deepEqual(said(list(value, name), now), [[], 1], JSON.stringify([value, now]));
  assert.equal(said(list({ removed: ['A1'] }, 'X-2.json'), head)[1], 1, 'a list goes by its decision');
  // A file that is gone, in rows that name the one in its place and are the same in every other word.
  const broken = (id, file, more = {}) => refused(id, { fault: { type: 'throw-module', file: `repo/scripts/${file}` }, source: `with ${file} gone`, ...more });
  const moved = (from, to, now) => { const { explained, problems } = decidedRows(list({ moved: { [`repo/scripts/${from}`]: `repo/scripts/${to}` } }), [broken('A1', 'old.cjs'), broken('A2', 'here.cjs')], now, pack.expectationChanges([broken('A1', 'old.cjs'), broken('A2', 'here.cjs')], now), file => /\/(?:here|new)\.cjs$/.test(file)); return [[...explained.keys()], problems.length]; };
  assert.deepEqual(moved('old.cjs', 'new.cjs', [broken('A1', 'new.cjs'), broken('A2', 'here.cjs')]), [['A1'], 0]);
  assert.deepEqual(moved('old.cjs', 'new.cjs', [broken('A1', 'new.cjs', { expect: { decision: 'allow' } }), broken('A2', 'here.cjs')]), [[], 1], 'another answer too');
  assert.deepEqual(moved('old.cjs', 'lost.cjs', [broken('A1', 'lost.cjs'), broken('A2', 'here.cjs')]), [[], 1], 'the new file is not here');
  assert.deepEqual(moved('here.cjs', 'new.cjs', [broken('A1', 'old.cjs'), broken('A2', 'new.cjs')]), [[], 1], 'the old file is still here');
});

// A list explains only the change that adds it: once merged, it explains nothing more.
test('a list of an owner decision counts only while its base does not hold it', t => {
  const { addedDecisions } = require('../scripts/toolkit-hook-pack-expectations.cjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'decided-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8', windowsHide: true });
  const folder = path.join(root, 'repo', 'tests', 'hook-pack', 'decided');
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'none');
  assert.deepEqual(addedDecisions('HEAD', root), []);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'X-1.json'), '{"decision":"X-1"}');
  assert.deepEqual(addedDecisions('HEAD', root).map(({ name }) => name), ['X-1.json']);
  git('add', '-A');
  git('commit', '-q', '-m', 'one');
  assert.deepEqual(addedDecisions('HEAD', root), []);
  // Changed after the base, beside a second list, and of a commit that Git cannot read.
  fs.writeFileSync(path.join(folder, 'X-1.json'), '{"decision":"X-1","removed":["A1"]}');
  fs.writeFileSync(path.join(folder, 'X-2.json'), '{"decision":"X-2"}');
  assert.deepEqual(addedDecisions('HEAD', root).map(({ name }) => name), ['X-2.json']);
  assert.throws(() => addedDecisions('0123456789012345678901234567890123456789', root), /Git could not list the owner decisions/);
});

test('--family takes a list joined by commas or + and selects exactly those families', () => {
  const corpus = pack.loadCorpus();
  const picked = pack.selectRows(corpus.rows, pack.parseArgs(['run', '--family', 'push,fault']));
  assert.deepEqual([...new Set(picked.map(row => row.family))].sort(), ['fault', 'push']);
  assert.equal(picked.length, corpus.rows.filter(row => row.family === 'push' || row.family === 'fault').length);
  assert.deepEqual(pack.selectRows(corpus.rows, pack.parseArgs(['run', '--family', 'push+fault'])), picked);
});

test('command-line options are checked before anything runs', async () => {
  const lines = [];
  const out = { write: text => lines.push(text) };
  assert.equal(await pack.main(['nope'], out), 2);
  assert.equal(await pack.main(['run', '--suite', 'odd'], out, PINNED), 2);
  assert.equal(await pack.main(['run', '--rows', 'NO-SUCH-ROW'], out, PINNED), 2);
  for (const value of ['-x', '--output=/tmp/x', '--exec=evil']) {
    assert.equal(await pack.main(['run', '--against', value], out, PINNED), 2, value);
    assert.equal(await pack.main(['check-expectations', '--base', value], out), 2, value);
  }
  assert.equal(await pack.main(['run', '--family', 'push,no-such-family'], out), 2);
  assert.match(lines.join(''), /No family no-such-family in the pack/);
  assert.doesNotThrow(() => pack.parseArgs(['run', '--against', 'HEAD~1']));
  assert.equal(await pack.main(['validate'], out), 0);
  assert.match(lines.join(''), /no problems/);
});

// CI groups the families by measured time, so the scoreboard gives each family's seconds: the sum of
// its rows' own times, read from the clock the runner is given.
test('the scoreboard gives each family the seconds its rows took', async () => {
  let tick = 0;
  const clock = () => (tick += 500);
  const start = () => Promise.resolve({ status: 0, stdout: '', stderr: '' });
  let text = '';
  const out = { write: chunk => { text += chunk; } };
  await pack.main(['run', '--rows', 'ATTR.co-author-trailer,U4.push-check-stalls.push', '--concurrency', '1'], out, { ...PINNED, start, clock });
  assert.match(text, /^family +cases +pass +known-bad +false-blocks +leaks +other +seconds$/m);
  assert.match(text, /^attribution +\d+ +\d+ +\d+ +\d+ +\d+ +\d+ +0\.5$/m, text);
  assert.match(text, /^fault-stall +\d+ +\d+ +\d+ +\d+ +\d+ +\d+ +0\.5$/m, text);
  assert.match(text, /^Family seconds add up each row's own time; 1 row\(s\) ran at a time\.$/m, text);
  assert.match(text, / case\(s\) in 2\.5 s on /, text);
});

test('end to end: a real row runs through the Claude Code hooks as Claude Code starts them', async () => {
  const lines = [];
  const code = await pack.main(['run', '--rows', 'ATTR.co-author-trailer', '--host', 'claude'], { write: text => lines.push(text) }, PINNED);
  assert.equal(code, 0, lines.join(''));
  assert.match(lines.join(''), /attribution\s+1\s+1\s+0/);
});

// A hook can still hold a file in its row's fixture as the row ends. Node 24's rmSync maxRetries gives
// up on a held file at once (Node 22 retries), so the fixture's removal retries on any version.
test('a row fixture with a file another process holds open is removed once the hold ends', async (t) => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-pack-held-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const fixture = new pack.Fixture(fs.mkdtempSync(path.join(scratch, 'row-')), {});
  const seen = holdOnRemove(t, fixture.dir);
  try { fixture.remove(); } finally { await seen.hold?.released; }
  assert.equal(seen.target, fixture.dir, 'the fixture was removed while held');
  assert.equal(fs.existsSync(fixture.dir), false, 'the fixture goes once the hold ends');
});

// #1546 row 32: the turn-end check reads the CHANGELOG the plugin copy ships for the newest release older
// copies must update to, so the pack's copy carries it as installed copies do, and a row can set a
// governed fixture's min_toolkit to that release (`flagged`), read from the copy its hooks run from.
test('a governed fixture\'s min_toolkit flagged is the plugin copy\'s newest release older copies must update to', async (t) => {
  for (const repo of [{ governance: 'enabled', min_toolkit: 'flagged' }, { governance: 'enabled', min_toolkit: '3.2.1' }]) assert.deepEqual(pack.rowErrors(row({ fixture: { repo } })), [], JSON.stringify(repo));
  for (const repo of [{ governance: 'enabled', min_toolkit: 'latest' }, { governance: 'disabled', min_toolkit: 'flagged' }, { governance: 'enabled', min_toolkit: 3 }]) assert.ok(pack.rowErrors(row({ fixture: { repo } })).length, JSON.stringify(repo));
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-pack-flagged-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const pluginWith = (name, changelog) => {
    const root = path.join(scratch, name);
    fs.mkdirSync(path.join(root, 'repo', 'docs'), { recursive: true });
    fs.writeFileSync(path.join(root, 'repo', 'docs', 'CHANGELOG.md'), changelog);
    return root;
  };
  const flaggedRoot = pluginWith('flagged', '# Changelog\n\n## 3.9.2\n\n### Fixed\n\n- **a:** b\n\n## 3.9.1\n\n### Older copies must update\n\n- **Governed repositories raise min_toolkit to this release:** it adds `X_CODE`.\n\n## 3.9.0\n\n### Fixed\n\n- **c:** d\n');
  const fixture = new pack.Fixture(fs.mkdtempSync(path.join(scratch, 'row-')), { repo: { governance: 'enabled', name: 'flagged', task_auto_merge: 'off', min_toolkit: 'flagged' } }, { pluginRoot: flaggedRoot });
  t.after(() => fixture.remove());
  const binding = JSON.parse(fs.readFileSync(path.join(fixture.work, '.github', 'toolkit-programme.json'), 'utf8'));
  assert.equal(binding.min_toolkit, '3.9.1', 'the newest release with the section, not the newest release');
  assert.deepEqual(binding.dependency_updates, { auto_merge: 'off', github_actions: 'owner' }, 'with a switch, the Dependabot members it derives, as a current setup writes them');
  assert.deepEqual(binding.task_prs, { auto_merge: 'off' });
  // A copy whose CHANGELOG names no such release fails the row rather than guessing a version.
  const plainRoot = pluginWith('plain', '# Changelog\n\n## 3.9.2\n\n### Fixed\n\n- **a:** b\n');
  assert.throws(() => new pack.Fixture(fs.mkdtempSync(path.join(scratch, 'row-')), { repo: { governance: 'enabled', name: 'plain', min_toolkit: 'flagged' } }, { pluginRoot: plainRoot }), /names no release older copies must update to/);
});

test('gate rows read their pinned model from the stack registry, which the route check reads back as the pin, and an unknown route throws', () => {
  const gateRoute = require('../scripts/toolkit-gate-route.cjs');
  const pin = gateRoute.pinFor(gateRoute.loadRegistry(), 'owner-claude', 'DISCOVERY');
  const model = pack.pinnedModel('owner-claude', 'DISCOVERY');
  assert.equal(model, pin.model, 'the registry pin');
  assert.equal(gateRoute.registryModel(model), pin.model, 'read back as the pin in a Route line or a served model');
  assert.throws(() => pack.pinnedModel('owner-claude', 'NO_SUCH_MEMBER'), /no route owner-claude\/NO_SUCH_MEMBER/);
});

test('pin placeholders fill from a registry, and a row that only swaps a copied pin for its placeholder is unchanged at the base', () => {
  const { fillPins } = require('../scripts/toolkit-hook-pack-expectations.cjs');
  const gateRoute = require('../scripts/toolkit-gate-route.cjs');
  const head = gateRoute.loadRegistry();
  // The base: the registry before the owner-claude G0 and G1 pins moved, built from the retired G0 pin.
  const old = head.retired.find(entry => entry.profile === 'owner-claude' && entry.member === 'DISCOVERY');
  const base = structuredClone(head);
  for (const member of ['DISCOVERY', 'BUILDER']) base.profiles['owner-claude'].routes[member].model = old.model;
  base.profiles['owner-claude'].routes.DISCOVERY.reasoning = old.reasoning;
  const pin = head.profiles['owner-claude'].routes.DISCOVERY;
  const host = model => `claude-${model.replace('.', '-')}`;
  const route = 'Route: owner-claude DISCOVERY {pin-model:owner-claude/DISCOVERY}/{pin-effort:owner-claude/DISCOVERY}';
  assert.equal(fillPins(`${route} on {pin-host-model:owner-claude/DISCOVERY}`, head), `Route: owner-claude DISCOVERY ${pin.model}/${pin.reasoning} on ${host(pin.model)}`);
  assert.equal(gateRoute.registryModel(host(pin.model)), pin.model, 'the host id reads back as the pin');
  assert.deepEqual(fillPins({ [route]: [route] }, base), { [`Route: owner-claude DISCOVERY ${old.model}/${old.reasoning}`]: [`Route: owner-claude DISCOVERY ${old.model}/${old.reasoning}`] }, 'keys and arrays too');
  assert.throws(() => fillPins('{pin-model:owner-claude/NO_SUCH}', head), /no route owner-claude\/NO_SUCH/);
  assert.equal(fillPins('{pin-model:owner-claude/NO_SUCH}', head, { keep: true }), '{pin-model:owner-claude/NO_SUCH}');
  const agent = (prompt, model) => row({ payload: { tool_name: 'Agent', tool_input: { prompt, model } } });
  const copied = agent(`Route: owner-claude DISCOVERY ${old.model}/${old.reasoning}`, host(old.model));
  const reading = agent(route, '{pin-host-model:owner-claude/DISCOVERY}');
  assert.deepEqual(pack.expectationChanges([copied], [reading], base), [], 'swapping the copy for the placeholder reads the same at the base');
  assert.deepEqual(pack.expectationChanges([copied], [reading]).map(change => change.change), ['payload changed'], 'compared as written it is a change');
  assert.deepEqual(pack.expectationChanges([reading], [reading], base), [], 'a pin move changes the registry, not the rows that read it');
  const other = agent(route.replace('{pin-effort:owner-claude/DISCOVERY}', '{pin-effort:owner-claude/DESIGN_CHALLENGE}'), '{pin-host-model:owner-claude/DISCOVERY}');
  assert.deepEqual(pack.expectationChanges([copied], [other], base).map(change => change.change), ['payload changed'], 'a placeholder that reads another value at the base is a change');
});
