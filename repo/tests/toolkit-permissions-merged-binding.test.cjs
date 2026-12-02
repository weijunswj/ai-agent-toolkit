'use strict';

// Governance setup's step 6 (Toolkit permissions) and the governance summary read one answer to
// "are this computer's Toolkit permissions current": the computer block plus, whenever governance is
// on, this repository's own block. Governance is on when origin's default-branch programme file says
// so, as this computer last read it; the working tree's copy decides nothing. Right after step 4's
// pull request merges, the local checkout has no programme file yet, so a reading from the working
// tree left the repository block out: step 6 printed its command without --repo-root and said Done,
// and the summary later showed the repository's lines missing (owner rerun, 2 Dec 2026).
//
// Each case is a real temporary computer: a Git repository whose origin is on github.com, origin's
// programme file in this computer's cache as a refresh writes it, and Toolkit's computer lines
// current. The reads and --apply run in their own process with that computer as its home, through
// the same calls step 6 makes, so no real settings file is read or written.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const SCRIPTS = path.join(ROOT, 'repo', 'scripts');
const bindingCache = require('../scripts/toolkit-governance-binding.cjs');
const governance = require('../scripts/toolkit-governance-state.cjs');

const SLUG = 'example-owner/governed';
const ENABLED = { schema: 'toolkit.programme-binding.v2', repository: SLUG, governance: 'enabled', parents: [{ issue: 7, record_prefix: 'TEST-' }], store: { kind: 'github', repository: 'example-owner/store', branch: 'main', path: 'state/' }, required_checks: [] };

function git(cwd, args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

// The child: `computer` writes Toolkit's current computer lines (as --apply leaves them); `read` prints
// what step 6 reads and shows; `short` prints the owner's `toolkit permissions` output; `apply` runs
// the --apply step 6 printed, with the owner's Enter given.
const DRIVER = `'use strict';
const [scripts, repo, mode, args] = process.argv.slice(2);
const fs = require('node:fs');
const path = require('node:path');
const permissions = require(path.join(scripts, 'toolkit-permissions.cjs'));
(async () => {
  if (mode === 'computer') {
    const block = new permissions.PermissionBlocks().build({ host: 'claude', scope: 'computer' }).blocks[0];
    fs.mkdirSync(path.dirname(block.target), { recursive: true });
    fs.writeFileSync(block.target, JSON.stringify({ permissions: { allow: block.allow, ask: block.ask }, ...(block.autoMode.length ? { autoMode: { allow: ['$defaults', ...block.autoMode] } } : {}) }));
    return;
  }
  if (mode === 'apply') {
    const out = [];
    const code = await require(path.join(scripts, 'toolkit-permissions-apply.cjs')).main(JSON.parse(args), { mode: 'apply', environment: {}, tty: () => ({ stdin: true, stdout: true }), confirm: () => true, stdout: text => out.push(text), stderr: text => out.push(text) });
    process.stdout.write(JSON.stringify({ code, text: out.join('') }));
    return;
  }
  if (mode === 'short') {
    const out = [];
    const code = permissions.main(['--host', 'claude'], { stdout: text => out.push(text), stderr: text => out.push(text) });
    process.stdout.write(JSON.stringify({ code, text: out.join('') }));
    return;
  }
  const found = require(path.join(scripts, 'toolkit-permissions-cli.cjs')).permissionsWithReview(repo, { host: 'claude' });
  const six = require(path.join(scripts, 'toolkit-governance-journey.cjs')).permissionsLines(found, {});
  const summary = require(path.join(scripts, 'toolkit-governance-summary.cjs')).summaryRows({ repository: 'example-owner/governed', permissions: found });
  const row = summary.rows.find(cells => cells[0] === 'Toolkit permissions');
  process.stdout.write(JSON.stringify({ found: { checked: found.checked, wanted: found.wanted, missing: found.missing, stale: found.stale, repo: found.repo, update: found.update }, six, row: [row[0], row[2], row[3]] }));
})().catch(error => { process.stderr.write(String(error && error.stack || error)); process.exitCode = 1; });
`;

// merged: 'enabled' (origin's file turns governance on), 'absent' (origin has none: a turn-off
// merged), 'unread' (this computer never read origin) or 'corrupt' (what it saved cannot be read).
// working: the local checkout still holds an enabled programme file. origin: its remote.
function computer(t, { merged, working = false, origin = `https://github.com/${SLUG}.git` }) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tk-perm-merged-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  const repo = path.join(base, 'governed');
  fs.mkdirSync(path.join(home, '.ai-agent-toolkit', 'current'), { recursive: true });
  fs.writeFileSync(path.join(home, '.ai-agent-toolkit', 'current', 'state.json'), JSON.stringify({ repo_path: ROOT }));
  fs.mkdirSync(repo);
  git(repo, ['init', '-q']);
  git(repo, ['remote', 'add', 'origin', origin]);
  if (working) {
    fs.mkdirSync(path.join(repo, '.github'));
    fs.writeFileSync(path.join(repo, '.github', 'toolkit-programme.json'), JSON.stringify(ENABLED));
  }
  if (merged !== 'unread') {
    const identity = governance.readIdentity(repo);
    const text = merged === 'enabled' ? JSON.stringify(ENABLED) : null;
    bindingCache.writeCache(governance.userStateDirectory({ userHome: home, testOnly: true }), {
      schema: bindingCache.CACHE_SCHEMA, repository_id: identity.repository_id, remote: identity.remote.canonical, default_branch: 'main', commit: 'a'.repeat(40),
      fetched_at: new Date().toISOString(), status: text === null ? 'absent' : 'present', bytes_sha256: text === null ? null : crypto.createHash('sha256').update(text, 'utf8').digest('hex'), text, problem: null,
    });
    if (merged === 'corrupt') fs.writeFileSync(bindingCache.cacheFileFor(governance.userStateDirectory({ userHome: home, testOnly: true }), identity.repository_id), '{ not json');
  }
  const driver = path.join(base, 'driver.cjs');
  fs.writeFileSync(driver, DRIVER);
  // This computer only: its home, no Claude Code config folder or agent marker from the shell running the tests.
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  for (const name of Object.keys(env)) if (/^(CLAUDE|CODEX|ANTHROPIC)/.test(name)) delete env[name];
  const run = (mode, args = []) => {
    const result = spawnSync(process.execPath, [driver, SCRIPTS, repo, mode, JSON.stringify(args)], { cwd: repo, env, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout ? JSON.parse(result.stdout) : null;
  };
  run('computer');
  return { home, repo, run, local: path.join(repo, '.claude', 'settings.local.json') };
}

// The arguments after --apply in a printed command (its paths in double quotes, without spaces), as
// the CLI hands them to --apply.
const argsOf = command => {
  const words = command.split(' ');
  assert.equal(words[2], '--apply');
  return words.slice(3).map(word => word.replace(/^"|"$/g, ''));
};

test('step 6 right after the turn-on merged: the command names this repository and Done waits for its block', t => {
  const pc = computer(t, { merged: 'enabled' });
  assert.equal(fs.existsSync(path.join(pc.repo, '.github', 'toolkit-programme.json')), false, 'the local checkout has not pulled the merge');
  const before = pc.run('read');
  assert.ok(before.found.missing > 0, 'the repository block counts while its file does not exist');
  assert.deepEqual(before.found.repo, { missing: before.found.missing, stale: 0 }, 'every missing line is the repository\'s: the computer lines are current');
  assert.match(before.found.update, / --apply --host claude --repo-root "[^"]+\/governed"$/);
  assert.equal(before.six.done, false);
  assert.equal(before.six.lines[1], `Lets agents run Toolkit's own commands without asking each time: ${before.found.missing} lines for Claude Code in this repository; your own lines stay.`);
  assert.ok(before.six.lines.includes(before.found.update), 'step 6 shows the one command, with --repo-root');
  assert.equal(fs.existsSync(pc.local), false);
  // The summary's row reads the same answer.
  assert.deepEqual(before.row, ['Toolkit permissions', 'Disabled', `Waiting: ${before.found.missing} to add (Claude Code, this computer and this repository)`]);

  // The owner runs that command: it writes this repository's block, and step 6 now reads Done.
  const applied = pc.run('apply', argsOf(before.found.update));
  assert.equal(applied.code, 0, applied.text);
  const lines = JSON.parse(fs.readFileSync(pc.local, 'utf8')).permissions.allow;
  assert.ok(lines.includes('Bash(gh pr comment *)') && lines.includes('Bash(gh issue comment *)'), 'the repository block is written');
  const after = pc.run('read');
  assert.deepEqual([after.found.missing, after.found.stale], [0, 0]);
  assert.equal(after.six.done, true);
  assert.equal(after.six.lines[1], 'Done: already up to date for Claude Code on this computer and in this repository.');
  assert.deepEqual(after.row, ['Toolkit permissions', 'Enabled', 'Claude Code on this computer and in this repository']);
});

test('after a turn-off merged, a working-tree programme file left behind adds no repository block', t => {
  const pc = computer(t, { merged: 'absent', working: true });
  const read = pc.run('read');
  assert.deepEqual([read.found.missing, read.found.stale], [0, 0]);
  assert.doesNotMatch(read.found.update, /--repo-root/);
  assert.equal(read.six.done, true);
  // Named with --repo-root, it is reviewed as a repository Toolkit does not govern: no line is added.
  const applied = pc.run('apply', ['--host', 'claude', '--repo-root', pc.repo]);
  assert.equal(applied.code, 0, applied.text);
  assert.equal(fs.existsSync(pc.local), false, 'nothing written');
});

test('a working-tree programme file this computer never saw merged adds no repository block', t => {
  const pc = computer(t, { merged: 'unread', working: true });
  const read = pc.run('read');
  assert.deepEqual([read.found.missing, read.found.stale], [0, 0]);
  assert.doesNotMatch(read.found.update, /--repo-root/);
});

test('step 6 names each place that still has lines, and only those', () => {
  const journey = require('../scripts/toolkit-governance-journey.cjs');
  const said = facts => journey.permissionsLines({ checked: true, app: 'Claude Code', update: 'the command', ...facts }).lines[1];
  const rows = [
    [{ missing: 6, stale: 1, repo: { missing: 4, stale: 0 } }, "Lets agents run Toolkit's own commands without asking each time: 3 lines for Claude Code on this computer and 4 lines in this repository; your own lines stay."],
    [{ missing: 2, stale: 0, repo: { missing: 0, stale: 0 } }, "Lets agents run Toolkit's own commands without asking each time: 2 lines for Claude Code on this computer; your own lines stay."],
    [{ missing: 1, stale: 0, repo: { missing: 1, stale: 0 } }, "Lets agents run Toolkit's own commands without asking each time: 1 line for Claude Code in this repository; your own lines stay."],
    [{ missing: 2, stale: 0, repo: null }, "Lets agents run Toolkit's own commands on this computer without asking each time: 2 lines for Claude Code; your own lines stay."],
    [{ missing: 0, stale: 0, repo: { missing: 0, stale: 0 } }, 'Done: already up to date for Claude Code on this computer and in this repository.'],
    [{ missing: 0, stale: 0, repo: null }, 'Done: already up to date for Claude Code on this computer.'],
  ];
  for (const [facts, line] of rows) assert.equal(said(facts), line, JSON.stringify(facts));
});

test('toolkit permissions names an unread or unreadable saved copy as such, with the step that reads it', t => {
  const STOP = "Stopped: no repo block: this computer has not read this repository's programme file from its default branch yet, or could not read what it saved. Next: say toolkit governance in this repository, which reads it, then ask for toolkit permissions again.";
  for (const merged of ['unread', 'corrupt']) {
    const short = computer(t, { merged, working: true }).run('short');
    assert.equal(short.code, 1, merged);
    assert.ok(short.text.split('\n').includes(STOP), `${merged}: ${short.text}`);
    assert.doesNotMatch(short.text, /has no Toolkit programme file/, merged);
  }
  // Read and off: the off line, never the unread one.
  const off = computer(t, { merged: 'absent', working: true }).run('short');
  assert.match(off.text, /Stopped: no repo block: this repository's default branch has no Toolkit programme file with governance enabled, as this computer last read it\. Next: run toolkit permissions inside a repository with Toolkit governance on\./);
});

// Governance never reads a programme file from an origin that is not on github.com, so there is
// nothing to read: off, with the off line, never "not read yet" and its read step (which would loop).
test('an origin that is not on github.com reads as governance off, never as unread', t => {
  const pc = computer(t, { merged: 'unread', working: true, origin: 'https://git.example.test/example-owner/governed.git' });
  assert.equal(governance.mergedBindingRead(pc.repo, { userHome: pc.home, testOnly: true }).status, 'other-host');
  const short = pc.run('short');
  assert.equal(short.code, 1, short.text);
  assert.match(short.text, /Stopped: no repo block: this repository's default branch has no Toolkit programme file with governance enabled, as this computer last read it\. Next: run toolkit permissions inside a repository with Toolkit governance on\./);
  assert.doesNotMatch(short.text, /has not read|say toolkit governance/);
  assert.doesNotMatch(pc.run('read').found.update, /--repo-root/);
});
