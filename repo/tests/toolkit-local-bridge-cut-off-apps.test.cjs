'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// The other ways Toolkit updates itself after a start that was cut off while it replaced the hub folder: a Codex
// session start, an update by hand and the Claude app's own copy; and a computer with no whole hub folder left.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { CutOffSandbox, PUT_BACK, RETENTION, STUCK } = require('./support/cut-off-sandbox.cjs');
const { accountCopy, env, git, hook, readJson, repoRoot, writeJson } = require('./support/toolkit-auto-update-fixture.cjs');
const { spawnSync } = require('node:child_process');

const DEFAULT_REMOTE = 'https://github.com/weijunswj/ai-agent-toolkit';

// Codex said nothing at all and never updated again. By hand, the update said "sync complete", updated nothing and
// wrote a new record without the checkout and the settings.
for (const app of ['codex', 'hand']) {
  test(`after a cut-off start, ${app === 'codex' ? 'a Codex session start' : 'an update by hand'} puts the hub folder back and updates`, (t) => {
    const box = new CutOffSandbox(t, app);
    if (app === 'codex') box.cutInTheCheck();
    else box.start();
    const others = box.leaveOthersFolders();
    for (const cut of app === 'codex' ? ['hub-aside', 'hub-copy'] : ['hub-aside']) {
      box.behind();
      box.cut(cut);
      box.behind();
      const next = box.start();
      assert.match(next.stdout, PUT_BACK, `${cut}: ${next.stdout}${next.stderr}`);
      box.updates(next, cut);
    }
    others.untouched();
  });
}

test('the Claude app\'s copy puts the hub folder back before it hands the start to the checkout; a test copy touches nothing', (t) => {
  const box = new CutOffSandbox(t, 'claude');
  box.start();
  box.behind();
  box.cut('hub-aside');
  box.behind();
  const beside = () => fs.readdirSync(box.control).sort();
  const before = beside();
  const candidate = hook(box.root, box.hub, repoRoot);
  assert.match(candidate.stdout, /uninstalled Toolkit copy/);
  assert.deepEqual(beside(), before, 'a test copy leaves the hub as it is');
  // Another start holds the update lock: it is at work there now.
  const lock = path.join(box.control, 'update.lock');
  const left = fs.readFileSync(lock);
  writeJson(lock, { created_at: new Date().toISOString(), pid: process.pid, token: 'other-start' });
  assert.match(box.start().stdout, /^Toolkit local bridge: .*(?:held by|exists at).*; skipping sync\.$/m);
  assert.equal(fs.existsSync(box.hub), false);
  fs.writeFileSync(lock, left);
  const next = hook(box.root, box.hub, accountCopy(box.root));
  assert.match(next.stdout, PUT_BACK);
  box.updates(next, 'the app\'s copy');
});

// The Toolkit folder in the place setup gives it. Its first address is the sandbox's own remote, the one git reads.
function standardCheckout(box) {
  const checkout = path.join(box.control, 'source', 'ai-agent-toolkit');
  git(box.root, ['clone', '-q', '-c', 'core.longpaths=true', box.origin, checkout]);
  git(checkout, ['reset', '-q', '--hard', 'HEAD~1']);
  git(checkout, ['remote', 'set-url', '--add', 'origin', DEFAULT_REMOTE]);
  return checkout;
}

test('with no whole hub folder left, a start says so, makes a new record for the Toolkit folder and updates it', (t) => {
  const box = new CutOffSandbox(t, 'claude');
  box.start();
  box.behind();
  const checkout = standardCheckout(box);
  const half = (file) => fs.writeFileSync(file, fs.readFileSync(file, 'utf8').slice(0, 200));
  const start = (extra) => spawnSync(process.execPath, [path.join(checkout, 'repo', 'scripts', 'toolkit-codex-session-start.cjs'), '--hook', '--sync-enabled', '--write', '--sync-source', 'codex-plugin'],
    { cwd: box.root, input: '', encoding: 'utf8', timeout: 300000, env: env(box.root, extra) });
  box.cut('hub-aside');
  const [aside] = fs.readdirSync(box.control).filter((name) => name.startsWith('.current.backup-'));
  half(path.join(box.control, aside, 'state.json'));
  const kept = fs.readFileSync(path.join(box.control, aside, 'state.json'), 'utf8');

  const next = start();
  assert.match(next.stdout, /^Toolkit: Toolkit's update record was missing or damaged, and no whole copy of it was left\. A new one was made for the Toolkit folder .+\/source\/ai-agent-toolkit, and this run goes on from it\. Your Toolkit settings are back at their defaults: say `setup toolkit` to choose them again\.$/m);
  assert.doesNotMatch(next.stdout + next.stderr, STUCK);
  assert.equal(git(checkout, ['rev-parse', 'HEAD']), box.upstream, next.stdout);
  assert.equal(path.resolve(box.state.repo_path), path.resolve(checkout));
  assert.notEqual(box.state.update_report_retention_days, RETENTION);
  assert.equal(fs.readFileSync(path.join(box.control, aside, 'state.json'), 'utf8'), kept, 'the damaged one is kept');

  // A damaged hub folder and no Toolkit folder to update: it says that, and leaves the folder as it is.
  half(path.join(box.hub, 'state.json'));
  fs.renameSync(path.join(box.control, 'source'), path.join(box.root, 'moved-away'));
  const none = box.start();
  assert.equal(none.status, 0);
  assert.match(none.stdout, /^Toolkit local bridge hook skipped: Toolkit's update record is damaged, no whole copy of it is left, and no Toolkit folder is in its usual place, so nothing is updated\. Say `setup toolkit`/m);
  assert.throws(() => readJson(path.join(box.hub, 'state.json')));
  // Setup names the folder, so it can write a new record.
  const setup = spawnSync(process.execPath, [path.join(box.managed, 'repo', 'scripts', 'toolkit-local-bridge.cjs'), '--repo-path', box.managed, '--repo-remote', box.origin, '--enable-auto-sync', '--write'],
    { cwd: box.root, encoding: 'utf8', timeout: 300000, env: env(box.root) });
  assert.equal(setup.status, 0, setup.stderr);
  assert.equal(path.resolve(box.state.repo_path), path.resolve(box.managed));
});

// Right: the new record is made and named, and nothing says that Toolkit updated or will. (main: a JSON error.)
test('break list: a new record was made, and the update after it does not happen', async (t) => {
  const box = new CutOffSandbox(t, 'hand');
  const checkout = standardCheckout(box);
  const old = git(checkout, ['rev-parse', 'HEAD']);
  const clean = fs.readFileSync(path.join(checkout, '.git', 'config'));
  for (const [input, prepare] of [
    ['the folder has changed files', () => fs.appendFileSync(path.join(checkout, 'skills', 'fixture-skill', 'SKILL.md'), 'mine\n')],
    ['the folder has a commit of its own', () => git(checkout, ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'mine'])],
    ['its remote cannot be reached', () => git(checkout, ['config', '--replace-all', 'remote.origin.url', path.join(box.root, 'gone.git'), 'origin\\.git$'])],
    ['it has no remote', () => git(checkout, ['remote', 'remove', 'origin'])],
  ]) {
    await t.test(input, () => {
      fs.writeFileSync(path.join(checkout, '.git', 'config'), clean);
      git(checkout, ['reset', '-q', '--hard', old]);
      fs.writeFileSync(path.join(box.hub, 'state.json'), '{"half');
      prepare();
      const at = git(checkout, ['rev-parse', 'HEAD']);
      const script = path.join(box.managed, 'repo', 'scripts', 'toolkit-local-bridge.cjs');
      const run = spawnSync(process.execPath, [script, '--repo-update-now', '--write'], { cwd: box.root, encoding: 'utf8', timeout: 300000, env: env(box.root) });
      const said = run.stdout + run.stderr;
      assert.equal(run.status, 1, said);
      assert.match(said, /A new one was made for the Toolkit folder .+, and this run goes on from it\. /);
      assert.match(said, /^FAIL: .+/m);
      assert.doesNotMatch(said, /updates go on|sync complete|already up to date|update notice/);
      assert.equal(git(checkout, ['rev-parse', 'HEAD']), at);
    });
  }
});
