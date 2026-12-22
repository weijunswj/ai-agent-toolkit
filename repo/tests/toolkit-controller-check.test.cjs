'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { parseArgs, controllerCheck, format, main, SCRIPTS } = require('../scripts/toolkit-controller-check.cjs');

const GOVERNED = { repository: 'acme/app', governance: 'enabled', parents: [{ issue: 7, record_prefix: 'INT-7-' }] };
const CLEAN = {
  [SCRIPTS.guidebook]: { status: 0, stdout: 'current 2026-11-14.8\n' },
  [SCRIPTS.instructions]: { status: 0, stdout: 'current\n' },
  [SCRIPTS.tasks]: { status: 0, stdout: 'current\n' },
  [SCRIPTS.programme]: { status: 0, stdout: 'Attention: clear\n' },
  [SCRIPTS.landing]: { status: 0, stdout: JSON.stringify({ ok: true, command: 'load', governance: 'on', count: 3, cap: 9, wait: false, line: 'Open task work: 3 of 9 (3 PRs #1, #2, #3, 0 builds with no PR yet); new builds may start', steps: [] }) },
  [SCRIPTS.ci]: { status: 0, stdout: JSON.stringify({ items: [{ level: 'CHECK', check: 'speed.jobs', path: '', message: 'judge' }] }) },
  [SCRIPTS.footer]: { status: 0, stdout: 'GitHub footer sweep (report only) of acme/app: no posts with the footer\n' },
  [SCRIPTS.refs]: { status: 0, stdout: 'SCRIPT REFERENCES: clear\n' },
  [SCRIPTS.ownerLines]: { status: 0, stdout: 'Nothing to fix.\n' },
};

const NOW = new Date('2026-11-14T12:00:00Z');

// The programme script runs twice: `attention` and, for the queue numbers, `number --check`.
const NUMBERS = `${SCRIPTS.programme} number`;
CLEAN[NUMBERS] = { status: 0, stdout: 'Queue numbers: every open task has its own.\n' };

// A fake child-process runner: canned results per script, and every call recorded.
function world({ results = {}, binding = GOVERNED, library = true, hub = null, git = null } = {}) {
  const calls = [];
  const resultOf = key => results[key] || CLEAN[key];
  const deps = {
    run(script, args, options) { calls.push({ script, args, options }); return { stderr: '', error: null, ...resultOf(script === SCRIPTS.programme && args[0] === 'number' ? NUMBERS : script) }; },
    exists: () => library,
    readBinding: checkout => (checkout ? binding : null),
    readHubState: () => hub,
    git(cwd, args) { calls.push({ git: args, cwd }); return { stderr: '', error: null, ...(git ? git(args) : { status: 1, stdout: '' }) }; },
    now: () => NOW,
  };
  return { deps, calls };
}
const run = (argv, setup) => {
  const { deps, calls } = world(setup);
  let text = '';
  const code = main(argv, { ...deps, stdout: chunk => { text += chunk; }, stderr: chunk => { text += chunk; } });
  return { code, text, calls };
};
const ALL = ['--checkout', '/repo', '--instructions', 'i.md', '--memory', 'm.md', '--task', 'hourly-nudge=h.md', '--owner-lines', 'o.md'];

test('a clean run prints one line and exits 0', () => {
  const { code, text } = run(ALL);
  assert.equal(code, 0);
  assert.equal(text, 'CONTROLLER CHECK: clear (ok: guidebook instructions memory tasks owner-lines programme queue-numbers ci footer refs; skipped: toolkit landing)\n');
});

test('checks are segregated by host and governance, and skip cleanly with the reason', () => {
  const chat = controllerCheck(parseArgs(ALL), world({ library: false }).deps);
  assert.equal(chat.host, 'chat');
  for (const name of ['guidebook', 'instructions', 'memory', 'tasks']) {
    assert.deepEqual(chat.checks.find(check => check.name === name), { name, state: 'skipped', lines: ['Claude Projects only'] });
  }
  assert.deepEqual(chat.checks.filter(check => check.state === 'ok').map(check => check.name), ['owner-lines', 'programme', 'queue-numbers', 'landing', 'ci', 'footer', 'refs']);
  const off = controllerCheck(parseArgs(['--host', 'chat', '--checkout', '/repo']), world({ binding: { ...GOVERNED, governance: 'disabled' } }).deps);
  assert.deepEqual(off.checks.find(check => check.name === 'programme').lines, ['governance off']);
  const none = controllerCheck(parseArgs(['--host', 'chat', '--checkout', '/repo']), world({ binding: null }).deps);
  assert.equal(none.checks.find(check => check.name === 'programme').lines[0], 'no programme binding in the checkout');
  assert.equal(none.checks.find(check => check.name === 'footer').lines[0], 'pass --repo <owner/name>');
  const bare = controllerCheck(parseArgs([]), world().deps);
  assert.equal(bare.host, 'projects');
  assert.match(bare.checks.find(check => check.name === 'instructions').lines[0], /^pass --instructions/);
  assert.match(bare.checks.find(check => check.name === 'ci').lines[0], /^pass --checkout/);
});

test('--skip leaves out checks the caller already ran', () => {
  const { calls, text } = run([...ALL, '--skip', 'guidebook,programme']);
  assert.equal(calls.some(call => call.script === SCRIPTS.guidebook || call.args?.[0] === 'attention'), false);
  assert.equal(calls.some(call => call.args?.[0] === 'number'), true, 'skipping the stored findings never skips the live queue number check');
  assert.match(text, /skipped: toolkit guidebook programme/);
});

test('findings print compactly: counts by code and the top items, full detail behind --expand', () => {
  const findings = Array.from({ length: 6 }, (_, index) => `- F${index} new ${index < 4 ? 'CLOSING_STORY' : 'STALE_PR'} #${index}: do it`);
  const results = { [SCRIPTS.programme]: { status: 0, stdout: ['Attention: 6 new, 0 acknowledged', '', ...findings, '', 'The controller answers each new finding'].join('\n') } };
  const compact = run(ALL, { results });
  assert.equal(compact.code, 1);
  assert.deepEqual(compact.text.trimEnd().split('\n'), [
    'CONTROLLER CHECK: 1 need attention, 0 could not run (ok: guidebook instructions memory tasks owner-lines queue-numbers ci footer refs; skipped: toolkit landing)',
    'ATTENTION programme: Attention: 6 new, 0 acknowledged (CLOSING_STORY 4, STALE_PR 2)',
    `  ${findings[0]}`, `  ${findings[1]}`, `  ${findings[2]}`,
    `  ... 3 more (--expand, or ${require('../scripts/toolkit-user-state.cjs').programmeCommand('attention')})`,
  ]);
  const expanded = run([...ALL, '--expand'], { results });
  for (const line of findings) assert.ok(expanded.text.includes(`  ${line}\n`));
  assert.match(expanded.text, /\nOK ci: 0 GAP, 1 CHECK/);
});

test('the Open PRs list of attention is neither counted nor listed as a finding', () => {
  const finding = '- aaaaaaaaaaaa new PR_UNOWNED PR #1261: Controller: today, land this open pull request';
  const stdout = ['Attention: 1 new, 0 acknowledged', '', 'Owner waits (0)', '', 'Open PRs (3)', '- PR #1261 "Upstream updates", open 7 d, owner none, flagged aaaaaaaaaaaa',
    '- PR #1523 "A slice", open 3 h, owner #1242, next: Builder: finish it', '- store PR 12 "Clean-up", open 2 h, owner none, flagged after 2026-11-25T09:00:00.000Z', '', finding].join('\n');
  const { text } = run([...ALL, '--expand'], { results: { [SCRIPTS.programme]: { status: 0, stdout } } });
  assert.ok(text.includes(`ATTENTION programme: Attention: 1 new, 0 acknowledged (PR_UNOWNED 1)\n  ${finding}\n`), text);
  assert.doesNotMatch(text, /Upstream updates|A slice|Clean-up/);
});

// INT-TK421-1744: the once-a-day check judges the live task list itself, so a task with no queue number shows
// even when the stored findings are clear because no sweep ran.
test('red-first: the live queue number check names each task due and its command while the stored findings are clear; governance off skips it', () => {
  const due = 'Queue numbers due: no queue number: #12. Controller: give each its own number now';
  const results = { [NUMBERS]: { status: 1, stdout: `${due}\n` } };
  const { code, text, calls } = run(ALL, { results });
  assert.equal(code, 1);
  assert.match(text, /^CONTROLLER CHECK: 1 need attention, 0 could not run \(ok: [^)]*\bprogramme\b/);
  assert.ok(text.includes(`ATTENTION queue-numbers: ${due}\n`), text);
  assert.deepEqual(calls.find(call => call.args?.[0] === 'number').args, ['number', '--check', '--repo-root', path.resolve('/repo')]);
  const unread = controllerCheck(parseArgs(ALL), world({ results: { [NUMBERS]: { status: 2, stdout: '', stderr: 'GH_FAILED: refused\n' } } }).deps);
  assert.equal(unread.checks.find(check => check.name === 'queue-numbers').state, 'failed', 'an unread list is never clear');
  const off = controllerCheck(parseArgs(ALL), world({ binding: { ...GOVERNED, governance: 'disabled' } }).deps);
  assert.deepEqual(off.checks.find(check => check.name === 'queue-numbers').lines, ['governance off']);
});

test('each checker maps its own exit codes and output to attention or could-not-run', () => {
  const results = {
    [SCRIPTS.guidebook]: { status: 1, stdout: 'stale skill 2026-11-14.7, main 2026-11-14.8\n' },
    [SCRIPTS.instructions]: { status: 2, stdout: '', stderr: 'Project instructions could not be processed (PROJECT_INSTRUCTIONS_INVALID).\n' },
    [SCRIPTS.tasks]: { status: 1, stdout: 'outdated\n' },
    [SCRIPTS.programme]: { status: 1, stdout: 'Attention: unknown (gh not signed in)\n' },
    [SCRIPTS.ci]: { status: 0, stdout: JSON.stringify({ items: [{ level: 'GAP', check: 'parts.docker', path: 'Dockerfile', message: 'no CI step builds this Dockerfile' }] }) },
    [SCRIPTS.footer]: { status: 3, stdout: 'FOUND pull_request https://github.com/acme/app/pull/9 (me)\nGitHub footer sweep (report only) of acme/app: 1 FOUND\n' },
    [SCRIPTS.refs]: { status: 1, stdout: 'SCRIPT REFERENCES: 1 found\nRETIRED permission row tasks-plan runs repo/scripts/old.cjs\n' },
  };
  const report = controllerCheck(parseArgs(ALL), world({ results }).deps);
  const byName = Object.fromEntries(report.checks.map(check => [check.name, check]));
  assert.equal(byName.guidebook.state, 'attention');
  assert.deepEqual(byName.instructions, { name: 'instructions', state: 'failed', lines: ['Project instructions could not be processed (PROJECT_INSTRUCTIONS_INVALID).'] });
  assert.equal(byName.memory.state, 'attention');
  assert.deepEqual(byName.tasks.lines, ['hourly-nudge: outdated']);
  assert.deepEqual(byName.programme, { name: 'programme', state: 'failed', lines: ['Attention: unknown (gh not signed in)'] });
  assert.deepEqual(byName.ci.lines, ['1 GAP, 0 CHECK (CHECK needs judgement: ci-checkup.cjs lists them)', 'parts.docker Dockerfile: no CI step builds this Dockerfile']);
  assert.equal(byName.footer.state, 'attention');
  assert.deepEqual(byName.refs.lines, ['SCRIPT REFERENCES: 1 found', 'RETIRED permission row tasks-plan runs repo/scripts/old.cjs']);
  assert.equal(report.attention, 6);
  assert.equal(report.failed, 2);
  const unreadable = controllerCheck(parseArgs(['--host', 'chat', '--checkout', '/repo']), world({ results: { [SCRIPTS.footer]: { status: 1, stdout: 'FAILED scan acme/app: HTTP 403\n' } } }).deps);
  assert.equal(unreadable.checks.find(check => check.name === 'footer').state, 'failed');
});

test('every child runs in its read-only mode with the inputs given', () => {
  const { calls } = run([...ALL, '--repo', 'acme/other', '--since', '2026-11-13T00:00:00Z']);
  const args = Object.fromEntries(calls.map(call => [`${call.script} ${call.args[0]}`, call.args]));
  assert.deepEqual(args[`${SCRIPTS.guidebook} --check`], ['--check', '/mnt/project-files/toolkit/web-controller-projects']);
  assert.deepEqual(args[`${SCRIPTS.instructions} --check`], ['--check', path.resolve('i.md')]);
  assert.deepEqual(args[`${SCRIPTS.tasks} --check-memory`], ['--check-memory', path.resolve('m.md')]);
  assert.deepEqual(args[`${SCRIPTS.tasks} --check`], ['--check', 'hourly-nudge', path.resolve('h.md')]);
  assert.deepEqual(args[`${SCRIPTS.programme} attention`], ['attention', '--repo-root', path.resolve('/repo')]);
  assert.deepEqual(args[`${SCRIPTS.ci} --repo`], ['--repo', path.resolve('/repo'), '--json']);
  assert.deepEqual(args[`${SCRIPTS.footer} --repo`], ['--repo', 'acme/other', '--since', '2026-11-13T00:00:00Z']);
  assert.deepEqual(calls.find(call => call.script === SCRIPTS.refs).args, []);
  for (const call of calls) for (const flag of ['--apply', '--out', '--refresh', '--repair', '--write']) assert.equal(call.args.includes(flag), false);
  const defaults = run(['--host', 'chat', '--checkout', '/repo']).calls.find(call => call.script === SCRIPTS.footer);
  assert.deepEqual(defaults.args, ['--repo', 'acme/app', '--since', '2026-11-13T10:00:00.000Z']);
});

test('a chat controller sees when this computer\'s Toolkit checkout is behind its origin branch, with the update command', () => {
  const HEAD = 'a'.repeat(40), NEWER = 'b'.repeat(40);
  const hub = { repo_path: '/home/me/.ai-agent-toolkit/source', repo_branch: 'main' };
  const gitAt = (upstream, lsRemoteStatus = 0) => (args) => (args[0] === 'rev-parse' ? { status: 0, stdout: `${HEAD}\n` }
    : { status: lsRemoteStatus, stdout: lsRemoteStatus ? '' : `${upstream}\trefs/heads/main\n`, stderr: lsRemoteStatus ? 'fatal: unable to access remote\n' : '' });
  const toolkit = (setup, argv = ['--host', 'chat']) => {
    const { deps, calls } = world(setup);
    return { check: controllerCheck(parseArgs(argv), deps).checks.find(check => check.name === 'toolkit'), calls };
  };
  const current = toolkit({ hub, git: gitAt(HEAD) });
  assert.deepEqual(current.check, { name: 'toolkit', state: 'ok', lines: ["this computer's Toolkit is current with origin main at aaaaaaa"] });
  // Read-only: one local read and one remote read, in the checkout.
  assert.deepEqual(current.calls.filter(call => call.git).map(call => [call.cwd, call.git.join(' ')]),
    [[hub.repo_path, 'rev-parse HEAD'], [hub.repo_path, 'ls-remote --exit-code origin refs/heads/main']]);
  const behind = toolkit({ hub, git: gitAt(NEWER) }).check;
  assert.equal(behind.state, 'attention');
  assert.equal(behind.command, 'node "/home/me/.ai-agent-toolkit/source/repo/scripts/toolkit-local-bridge.cjs" --repo-update-now --write');
  assert.equal(behind.lines[0], `this computer's Toolkit is at aaaaaaa, origin main is at bbbbbbb: run ${behind.command}, then reread CONTROLLER.md and the global rules`);
  const offline = toolkit({ hub, git: gitAt(NEWER, 128) }).check;
  assert.deepEqual(offline, { name: 'toolkit', state: 'failed', lines: ['cannot read origin main: fatal: unable to access remote'] });
  assert.deepEqual(toolkit({ hub: null }).check.lines, ['no managed Toolkit checkout on this computer (setup toolkit records one)']);
  const projects = toolkit({ hub, git: gitAt(NEWER) }, []);
  assert.deepEqual(projects.check.lines, ['chat only']);
  assert.equal(projects.calls.some(call => call.git), false);
});

test('bad arguments exit 2 with the usage', () => {
  for (const argv of [['--host', 'web'], ['--task', 'nightly=x.md'], ['--skip', 'nothing'], ['--skip', 'handoff'], ['--skip', 'programme,handoff,refs'], ['--handoff', '/store'], ['--repo', 'bad'], ['--since', 'soon'], ['--checkout'], ['--what']]) {
    const { code, text } = run(argv);
    assert.equal(code, 2, argv.join(' '));
    assert.match(text, /Usage: toolkit-controller-check\.cjs/);
  }
});

test('--json prints the report as data', () => {
  const { text } = run([...ALL, '--json']);
  const report = JSON.parse(text);
  assert.equal(report.host, 'projects');
  assert.equal(report.governed, true);
  assert.equal(report.checks.length, 12);
  assert.equal(format(report).split('\n')[0].startsWith('CONTROLLER CHECK: clear'), true);
});

test('a run where every check is skipped says nothing ran and exits 1, never clear', () => {
  const { code, text } = run(['--host', 'chat', '--skip', 'refs']);
  assert.equal(code, 1);
  assert.match(text, /^CONTROLLER CHECK: nothing ran \(skipped: toolkit guidebook instructions memory tasks owner-lines programme queue-numbers landing ci footer refs\): pass the inputs each skipped check names/);
  // With no inputs at all only the Toolkit's own script-reference check runs, which is not a clear run.
  const bare = run(['--host', 'chat']);
  assert.equal(bare.code, 1);
  assert.match(bare.text, /^CONTROLLER CHECK: nothing ran \(ok: refs; skipped: toolkit guidebook instructions memory tasks owner-lines programme queue-numbers landing ci footer\)/);
});

test('there is no stale or traces check: a stored task prompt that still skips one runs the rest', () => {
  for (const name of ['stale', 'traces']) assert.equal(require('../scripts/toolkit-controller-check.cjs').CHECKS.includes(name), false, name);
  const { code, text, calls } = run([...ALL, '--skip', 'programme,landing,traces,stale,ci']);
  assert.equal(code, 0);
  assert.equal(text, 'CONTROLLER CHECK: clear (ok: guidebook instructions memory tasks owner-lines queue-numbers footer refs; skipped: toolkit programme landing ci)\n');
  assert.equal(calls.some(call => call.gh), false, 'no GitHub read of its own');
});

// Decision records are comments found by `programme.cjs trace`; the body-index audit is retired (the
// reconcile pass no longer runs it). A daily check-in relayed its "72 unlinked decision comments" to the
// controller as work. The controller check never runs that audit, so nothing raises it.
test('the retired decision-trace audit never runs, so unlinked decision comments are never raised', () => {
  for (const argv of [ALL, [...ALL, '--expand'], ['--host', 'projects', '--checkout', '/repo', '--repo', 'acme/app', '--skip', 'guidebook,instructions,memory,tasks,programme,footer,refs']]) {
    const { text, calls } = run(argv);
    assert.equal(calls.some(call => /decision-trace-audit/.test(String(call.script))), false, argv.join(' '));
    assert.doesNotMatch(text, /unlinked decision|decision traces|traces/, argv.join(' '));
  }
  assert.equal(Object.values(SCRIPTS).some(script => /decision-trace-audit/.test(script)), false);
});

// #1242 S4: the owner's own lines are linted on any host, against the controller settings when given,
// and against Toolkit's block only on a Projects host.
test('owner-lines lints the owner\'s lines on any host, with the settings and, on Projects, the block', () => {
  const chat = run(['--host', 'chat', '--owner-lines', 'CLAUDE.md', '--settings', 's.json']);
  const lint = chat.calls.find(call => call.script === SCRIPTS.ownerLines);
  assert.deepEqual(lint.args, ['check', '--file', path.resolve('CLAUDE.md'), '--settings', path.resolve('s.json')]);
  // Where the controlled repository is known, the settings must be its own.
  for (const named of [['--repo', 'acme/app'], ['--checkout', '/repo']]) {
    const owned = run(['--host', 'chat', ...named, '--owner-lines', 'CLAUDE.md', '--settings', 's.json']);
    assert.deepEqual(owned.calls.find(call => call.script === SCRIPTS.ownerLines).args, ['check', '--file', path.resolve('CLAUDE.md'), '--settings', path.resolve('s.json'), '--repository', 'acme/app'], named[0]);
  }
  const projects = run(['--owner-lines', 'i.md']);
  assert.deepEqual(projects.calls.find(call => call.script === SCRIPTS.ownerLines).args, ['check', '--file', path.resolve('i.md'), '--block', 'projects']);
  const fixes = run(['--host', 'chat', '--owner-lines', 'CLAUDE.md'], { results: { [SCRIPTS.ownerLines]: { status: 1, stdout: 'line 3: "- Lanes: 1" It says live lanes 1, but the controller settings say 2. Fix 3-conflicts-setting-abcd1234: replace it.\n' } } });
  assert.equal(fixes.code, 1);
  assert.match(fixes.text, /ATTENTION owner-lines: line 3: "- Lanes: 1" It says live lanes 1/);
  // A lint that could not run is said so, never as something to settle.
  const stopped = run(['--host', 'chat', '--owner-lines', 'CLAUDE.md', '--settings', 's.json'], { results: { [SCRIPTS.ownerLines]: { status: 2, stdout: '', stderr: 'The controller settings file is not JSON.' } } });
  assert.match(stopped.text, /0 need attention, 1 could not run/);
  assert.match(stopped.text, /The controller settings file is not JSON/);
  const none = run(['--host', 'chat']);
  assert.ok(none.calls.every(call => call.script !== SCRIPTS.ownerLines), 'no file, no lint');
});

test('a shard finding from the CI check-up is ATTENTION on the ci row with the playbook as its next action', () => {
  const ciCheckup = require('../../skills/secure-ci-cd/scripts/ci-checkup.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'controller-check-shards-'));
  try {
    fs.mkdirSync(path.join(dir, '.github', 'workflows'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.github', 'workflows', 'ci.yml'), 'name: CI\non:\n  pull_request:\njobs:\n  validate:\n    name: Validate app\n    runs-on: ubuntu-latest\n    steps:\n      - run: python -m unittest discover -s tests\n');
    // The real check-up's report, as the ci child prints it, from measured job times.
    const report = ciCheckup.checkup(dir, { github: false, jobTimes: new Map([['CI / Validate app', 2880]]) });
    const results = { [SCRIPTS.ci]: { status: 0, stdout: JSON.stringify(report) } };
    const ci = controllerCheck(parseArgs(ALL), world({ results }).deps).checks.find(check => check.name === 'ci');
    assert.equal(ci.state, 'attention');
    const line = ci.lines.find(text => text.startsWith('speed.shards '));
    assert.match(line, /^speed\.shards \.github\/workflows\/ci\.yml: CI \/ Validate app took up to 48 min with no sharding; about 5 shards would bring it near 10 min/);
    assert.match(line, /; next: arrange shards for this job in this repository's own CI \(fast-tests-and-sharding playbook, section Arrange Shards In This Repository's CI\)/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// A relative --checkout once reached the ci child unresolved; the child runs in the Toolkit folder, so
// the path pointed at a folder that is not there and the check could not run. Real process, real child.
test('a relative --checkout or file path is resolved against the caller\'s folder, once', () => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'controller-check-relative-'));
  try {
    const repo = path.join(parent, 'app');
    fs.mkdirSync(path.join(repo, '.github', 'workflows'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.github', 'workflows', 'ci.yml'), 'name: CI\non:\n  pull_request:\njobs:\n  validate:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ok\n');
    const script = path.join(__dirname, '..', 'scripts', 'toolkit-controller-check.cjs');
    const result = require('node:child_process').spawnSync(process.execPath, [script, '--host', 'chat', '--checkout', 'app', '--skip', 'toolkit,programme,footer,refs,owner-lines', '--json'], { cwd: parent, encoding: 'utf8', windowsHide: true, timeout: 120000 });
    const ci = JSON.parse(result.stdout).checks.find(check => check.name === 'ci');
    assert.notEqual(ci.state, 'failed', ci.lines.join('\n'));
    assert.match(ci.lines[0], /^\d+ GAP, \d+ CHECK/);
    const options = parseArgs(['--checkout', 'app', '--instructions', 'i.md', '--memory', 'm.md', '--owner-lines', 'o.md', '--settings', 's.json', '--guidebook', 'g', '--task', 'daily-check-in=d.md']);
    for (const key of ['checkout', 'instructions', 'memory', 'owner-lines', 'settings', 'guidebook']) assert.equal(path.isAbsolute(options[key]), true, key);
    assert.equal(options.tasks[0].file, path.resolve('d.md'));
  } finally { fs.rmSync(parent, { recursive: true, force: true }); }
});

// #1307 L3: the owner-wait line `- #1399 UAT at b82dead ...` was counted as finding code `UAT`, and an
// unanswered finding (listed under the 4-hour callout and again in the full list) counted twice.
test('owner waits are counted apart from findings, and each finding counts once', () => {
  const finding = '- aaaaaaaaaaaa new READY_TO_CLOSE #12: Controller: close it';
  const stdout = ['Attention: 1 new, 0 acknowledged', '', 'Unanswered past their callout time (1): answer each this turn', '- aaaaaaaaaaaa READY_TO_CLOSE #12: new for 5 h', '',
    'Owner waits (2)', '- #1399 UAT at b82dead · PR #1400 · b82dead', '- #1401 decision', '', 'Open PRs (0)', '', finding].join('\n');
  const { text } = run([...ALL, '--expand'], { results: { [SCRIPTS.programme]: { status: 0, stdout } } });
  assert.match(text, /^ATTENTION programme: Attention: 1 new, 0 acknowledged \(READY_TO_CLOSE 1, owner waits 2\)$/m, text);
  assert.doesNotMatch(text, /\bUAT 1\b|\bdecision 1\b/);
  assert.ok(text.includes('  - #1399 UAT at b82dead · PR #1400 · b82dead\n'), 'the owner waits are still listed');
});

// L3b: attention's first line carries where and when its line was stored, so a clear programme read as
// needing attention.
test('a clear stored attention line, with where and when it was stored, is ok', () => {
  const stored = 'Attention: clear (stored on #7, written 5 min ago)';
  const { code, text } = run(ALL, { results: { [SCRIPTS.programme]: { status: 0, stdout: `${stored}\n` } } });
  assert.equal(code, 0, text);
  assert.match(text, /^CONTROLLER CHECK: clear /);
  const other = run(ALL, { results: { [SCRIPTS.programme]: { status: 0, stdout: 'Attention: clear-ish (stored on #7)\n' } } });
  assert.equal(other.code, 1, 'only the clear line with its stored note is clear');
});

// The landing row (toolkit-merge-train.cjs load, the read assign refuses a new G1 build from): every ready
// PR and the open-PR cap's load, so ready PRs land before any new slice starts. Red on the parent: the
// controller check had no landing row, so a run never named a ready PR or the load.
test('the landing row names the load and every ready PR, from the merge train load, where governance is on', () => {
  const load = more => ({ status: 0, stdout: JSON.stringify({ ok: true, command: 'load', governance: 'on', cap: 9, steps: [], ready: [], ...more }) });
  const landing = (results, argv = ['--host', 'chat', '--checkout', '/repo'], setup = {}) => {
    const { deps, calls } = world({ results: { [SCRIPTS.landing]: results }, ...setup });
    return { check: controllerCheck(parseArgs(argv), deps).checks.find(check => check.name === 'landing'), calls };
  };
  // A ready PR under the cap holds only its own task's build (INT-TK1467-1), so new builds may start, yet it
  // still waits to land: attention.
  const ready = landing(load({ count: 4, wait: false, ready: [{ number: 9, head: 'a'.repeat(40), tasks: [12] }], line: "Open task work: 4 of 9 (4 PRs #1, #2, #3, #9, 0 builds with no PR yet); new builds may start; 1 ready PR #9 (task #12) waits to land first, holding only its own task's next build",
    steps: ['#9 at aaaaaaa is ready to land: node repo/scripts/toolkit-merge-train.cjs find --pr 9'] }));
  assert.deepEqual(ready.check, { name: 'landing', state: 'attention', command: 'toolkit-merge-train.cjs load',
    lines: ["Open task work: 4 of 9 (4 PRs #1, #2, #3, #9, 0 builds with no PR yet); new builds may start; 1 ready PR #9 (task #12) waits to land first, holding only its own task's next build", '#9 at aaaaaaa is ready to land: node repo/scripts/toolkit-merge-train.cjs find --pr 9'] });
  // It runs the merge train's load, read only, in the checkout.
  assert.deepEqual(ready.calls.filter(call => call.script === SCRIPTS.landing).map(call => [call.args, call.options]), [[['load', '--json'], { cwd: path.resolve('/repo') }]]);
  const full = landing(load({ count: 9, wait: true, line: 'Open task work: 9 of 9 (9 PRs #1, #2, #3, #4, #5, #6, #7, #8, #9, 0 builds with no PR yet); new builds wait (at the cap, until it drops below 9)' }));
  assert.equal(full.check.state, 'attention');
  const clear = landing(load({ count: 2, wait: false, line: 'Open task work: 2 of 9 (2 PRs #1, #2, 0 builds with no PR yet); new builds may start' }));
  assert.deepEqual(clear.check, { name: 'landing', state: 'ok', lines: ['Open task work: 2 of 9 (2 PRs #1, #2, 0 builds with no PR yet); new builds may start'] });
  // A read that did not finish is a check that could not run, never a clear one.
  const failed = landing({ status: 2, stdout: JSON.stringify({ ok: false, error: 'the open PRs and task states could not be read (GH_FAILED), so the open-PR cap\'s load is unknown; run it again' }) });
  assert.deepEqual(failed.check, { name: 'landing', state: 'failed', lines: ["the open PRs and task states could not be read (GH_FAILED), so the open-PR cap's load is unknown; run it again"] });
  assert.equal(landing({ status: 0, stdout: 'not json' }).check.state, 'failed');
  assert.equal(landing(load({ count: 2, wait: false })).check.state, 'failed', 'a report with no line');
  // Where governance is off, or there is no binding or checkout, it is skipped and nothing runs.
  const off = landing(load({}), undefined, { binding: { ...GOVERNED, governance: 'disabled' } });
  assert.deepEqual(off.check.lines, ['governance off']);
  assert.equal(off.calls.some(call => call.script === SCRIPTS.landing), false);
  assert.deepEqual(landing(load({}), undefined, { binding: null }).check.lines, ['no programme binding in the checkout']);
  assert.deepEqual(landing(load({}), ['--host', 'chat']).check.lines, ['pass --checkout <dir>']);
  // A Claude Projects thread has no GitHub CLI or programme store: its hourly run lists ready PRs itself.
  const projects = landing(load({}), ['--host', 'projects', '--checkout', '/repo']);
  assert.deepEqual(projects.check.lines, ['chat only']);
  assert.equal(projects.calls.some(call => call.script === SCRIPTS.landing), false);
  // It counts toward the run's exit: a ready PR left waiting is never a clear run.
  const { code, text } = run(['--host', 'chat', '--checkout', '/repo'], { results: { [SCRIPTS.landing]: load({ count: 4, wait: false, ready: [{ number: 9, head: 'a'.repeat(40), tasks: [12] }], line: 'Open task work: 4 of 9 (...); new builds may start; 1 ready PR #9 (task #12) waits to land first, holding only its own task\'s next build', steps: ['#9 at aaaaaaa is ready to land: node repo/scripts/toolkit-merge-train.cjs find --pr 9'] }) } });
  assert.equal(code, 1);
  assert.match(text, /\nATTENTION landing: Open task work: 4 of 9 \(\.\.\.\); new builds may start; 1 ready PR #9 \(task #12\) waits to land first, holding only its own task's next build\n  #9 at aaaaaaa is ready to land: node repo\/scripts\/toolkit-merge-train\.cjs find --pr 9\n/);
});

// G2 round 1 L3 (PR 1933): with four or more ready PRs the default (compact) check prints three detail
// lines, so the load line from the merge train's own loadReport must name every ready PR. Red on 0ba541a:
// the compact output named only the first three ready PRs.
test('S2 fix 1 L3: the compact controller check names every ready PR, more than three included', () => {
  const route = require('../../skills/github-program-reconciler/scripts/landing-route.cjs');
  // Seven open PRs, five of them ready: the counted list alone does not say which five.
  const numbers = [11, 12, 13, 14, 15];
  const report = route.loadReport({ findStep: args => new (require('../scripts/toolkit-landing-commands.cjs').LandingCommands)().train('find', args), load: { count: 7, prs: [10, ...numbers, 16], builds: [] }, ready: numbers.map(number => ({ number, head: String(number).repeat(20), tasks: [number + 100] })) });
  const { code, text } = run(['--host', 'chat', '--checkout', '/repo'], { results: { [SCRIPTS.landing]: { status: 0, stdout: JSON.stringify({ ok: true, command: 'load', governance: 'on', ...report }) } } });
  assert.equal(code, 1);
  assert.match(text, /\.\.\. 2 more \(--expand/, 'compact: three of the five steps shown');
  assert.doesNotMatch(text, /#14 at |#15 at /, 'the last two steps are not shown');
  const landingLines = text.split('\n').filter(line => line.startsWith('ATTENTION landing:'));
  assert.equal(landingLines.length, 1);
  assert.match(landingLines[0], /; new builds may start; 5 ready PRs #11 \(task #111\), #12 \(task #112\), #13 \(task #113\), #14 \(task #114\), #15 \(task #115\) wait to land first, holding only their own task's next build$/, 'the shown line names every ready PR');
});
