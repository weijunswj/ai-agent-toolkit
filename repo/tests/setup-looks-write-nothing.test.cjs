'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// A setup or updater run that only looks (a plan, an explained question, an audit, a wait for answers) writes nothing:
// no setting, no git index, and no file in the temp folder either, not even one it takes away again.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createGitBackedRealSetupRepo, isolatedHomeEnv, noHostMarkers } = require('./toolkit-setup-test-support.cjs');
const { removeTempFolder } = require('./support/remove-temp-folder.cjs');

const REPO = path.resolve(__dirname, '..', '..');
const RUN_TO_END = require.resolve('../scripts/toolkit-run-to-end.cjs');

// Notes each Node.js program that starts, and each file or folder one makes, changes or takes away, one in the temp
// folder too. The log is opened before anything is replaced, and written with no function that is: a watcher that
// noted itself would break the run's own write, and the run would go on without a file and without a note.
const WATCHER = (log) => `const fs = require('node:fs');
const { writeSync } = fs;
const log = fs.openSync(${JSON.stringify(log)}, 'a');
const note = (text) => writeSync(log, text + '\\n');
note('runs ' + require('node:path').basename(process.argv[1] || '-e'));
const only = (flags) => flags === undefined || flags === null || typeof flags === 'function' || flags === 'r' || (typeof flags === 'number' && (flags & 3) === 0 && !(flags & fs.constants.O_CREAT));
const watch = (owner, name, looks = () => false) => {
  const run = owner[name];
  if (typeof run !== 'function') return;
  owner[name] = function watched(...given) { if (!looks(given)) note('writes ' + name + ' ' + given[0]); return run.apply(this, given); };
};
for (const name of ['writeFile', 'appendFile', 'mkdir', 'mkdtemp', 'rename', 'unlink', 'rm', 'rmdir', 'copyFile', 'cp', 'link', 'symlink', 'truncate', 'chmod', 'utimes']) {
  for (const [owner, own] of [[fs, name], [fs, name + 'Sync'], [fs.promises, name]]) watch(owner, own);
}
for (const [owner, name] of [[fs, 'open'], [fs, 'openSync'], [fs.promises, 'open']]) watch(owner, name, (given) => only(given[1]));`;
const everything = (folder) => fs.readdirSync(folder, { recursive: true, withFileTypes: true })
  .map((entry) => { const file = path.join(entry.parentPath, entry.name); return entry.isDirectory() ? file : `${file} ${fs.readFileSync(file).toString('base64')}`; }).sort();

function world(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-looks-'));
  t.after(() => removeTempFolder(root, { timeoutMs: 60000 }));
  const home = path.join(root, 'home');
  fs.mkdirSync(home);
  const log = path.join(root, 'log');
  const watcher = path.join(root, 'watcher.cjs');
  fs.writeFileSync(watcher, WATCHER(log));
  const env = { ...process.env, ...noHostMarkers(), ...isolatedHomeEnv(home), NODE_OPTIONS: `--require "${watcher.replaceAll('\\', '/')}"` };
  // A run under the watcher: { status, said, runs, writes }.
  const run = (args, cwd = REPO, more = {}) => {
    fs.writeFileSync(log, '');
    const { status, stdout, stderr } = spawnSync(process.execPath, args, { cwd, env: { ...env, ...more }, encoding: 'utf8', windowsHide: true });
    const noted = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean);
    const of = (kind) => noted.filter((line) => line.startsWith(`${kind} `)).map((line) => line.slice(kind.length + 1));
    return { status, said: `${stdout}\n${stderr}`, runs: of('runs'), writes: of('writes') };
  };
  return { root, home, run };
}

// What the watcher must see, or the table below proves nothing: each makes a temp file and takes it away again.
const AT = "const fs = require('node:fs'), path = require('node:path'); const at = path.join(require('node:os').tmpdir(), 'seen');";
const START = (more = '') => `require(${JSON.stringify(RUN_TO_END)}).runToEnd(process.execPath, ['-e', '1']${more})`;
const SEEN = [
  ['a start that keeps its output in files', `${START()};`, /^mkdtempSync .*toolkit-output-/m],
  ['one whose errors are caught', `try { ${START()}; } catch {}`, /^mkdtempSync .*toolkit-output-/m],
  ['one inside another program', `require('node:child_process').spawnSync(process.execPath, ['-e', ${JSON.stringify(`${START()};`)}]);`, /^mkdtempSync .*toolkit-output-/m],
  ['a file written at once', `${AT} fs.writeFileSync(at, 'x'); fs.unlinkSync(at);`, /^writeFileSync .*seen\nunlinkSync .*seen$/m],
  ['a file written by the way', `${AT} fs.writeFile(at, 'x', () => fs.unlink(at, () => {}));`, /^writeFile .*seen$/m],
  ['a file written with a promise', `${AT} fs.promises.writeFile(at, 'x').then(() => fs.promises.rm(at));`, /^writeFile .*seen\n(.*\n)*rm .*seen$/m],
  ['a file written as a stream', `${AT} fs.createWriteStream(at).end('x', () => fs.unlinkSync(at));`, /^open .*seen$/m],
];
test('the watcher sees a file that is made and taken away again, and no reading', async (t) => {
  const { run } = world(t);
  for (const [name, code, seen] of SEEN) {
    await t.test(name, () => { const ran = run(['-e', code]); assert.equal(ran.status, 0, ran.said); assert.match(ran.writes.join('\n'), seen); });
  }
  await t.test('reading, and a start that writes nothing', () => {
    const ran = run(['-e', `const fs = require('node:fs'); fs.readFileSync(process.execPath); fs.closeSync(fs.openSync(process.execPath)); fs.closeSync(fs.openSync(process.execPath, 'r')); fs.readdirSync('.'); ${START(', { readOnly: true }')};`]);
    assert.deepEqual([ran.status, ran.writes, ran.runs], [0, [], ['-e', '-e']], ran.said);
  });
});

// Break list: what only looks writes nothing at all. From: this copy of Toolkit with a checkout named, the managed
// copy itself, or another copy, which hands on to the managed one. main: whether it wrote temp files (T) or a newer
// git index (I), or was right.
const SETUP = 'setup-toolkit.cjs';
const SYNC = 'toolkit-local-bridge.cjs';
const WAIT = ['--execute', '--host', 'codex'];
const LOOKS = [
  ['a plan', 'named', SETUP, ['--plan'], 0, 'T I'],
  ['a plan as data', 'named', SETUP, ['--plan', '--json'], 0, 'T I'],
  ['a plan for the other app', 'named', SETUP, ['--plan', '--host', 'claude-code'], 0, 'T I'],
  ['a plan handed on', 'other', SETUP, ['--plan'], 0, 'T I'],
  ['a plan in the managed copy', 'managed', SETUP, ['--plan'], 0, 'T I'],
  ['one question explained', 'named', SETUP, ['--explain', '1.1'], 0, 'T I'],
  ['one question explained, handed on', 'other', SETUP, ['--explain', '1.1'], 0, 'T I'],
  ['the settings', 'named', SETUP, ['--show-settings'], 0, 'T I'],
  ['the settings, handed on', 'other', SETUP, ['--show-settings'], 0, 'T I'],
  ['setup with no option', 'named', SETUP, [], 0, 'T I'],
  ['setup with no option, handed on', 'other', SETUP, [], 0, 'T I'],
  ['setup that waits for answers', 'named', SETUP, WAIT, 23, 'T I'],
  ['setup that waits for answers, handed on', 'other', SETUP, WAIT, 23, 'T I'],
  ['setup for the other app that waits, handed on', 'other', SETUP, ['--execute', '--host', 'claude-code'], 23, 'T I'],
  ['setup in the managed copy on another branch, that waits', 'managed', SETUP, [...WAIT, '--repo-branch', 'side'], 23, 'T I'],
  ['a check of the Claude Code plugin', 'named', SETUP, ['--verify-claude-plugin', '--host', 'claude-code', '--claude-cli', 'NONE'], 1, 'right'],
  ["setup's word on what it speaks", 'other', SETUP, ['--managed-question-bank-protocol-probe'], 0, 'right'],
  ['its help', 'other', SETUP, ['--help'], 0, 'right'],
  ['an audit', 'updater', SYNC, ['--audit'], 0, 'right'],
  ['an audit with the Toolkit folder inside a checkout', 'updater', SYNC, ['--audit', '--hub', 'INNER'], 0, 'right'],
  ['the updater with no --write', 'updater', SYNC, [], 0, 'right'],
  ['a staging look with no --write', 'updater', SYNC, ['--reconcile-staging', '00000000-0000-4000-8000-000000000000'], 0, 'right'],
  ['a refused option', 'updater', SYNC, ['--no-such-option'], 1, 'right'],
];
test('a run that only looks writes nothing, in the temp folder neither', async (t) => {
  const { root, home, run } = world(t);
  const git = (cwd, ...args) => { const ran = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }); assert.equal(ran.status, 0, ran.stderr); };
  const { setupRepo } = createGitBackedRealSetupRepo(home);
  const managed = path.join(home, '.ai-agent-toolkit', 'source', 'ai-agent-toolkit');
  const other = path.join(home, 'other');
  for (const copy of [managed, other]) git(home, 'clone', '-q', '-b', 'main', path.join(home, 'origin.git'), copy);
  // Git would keep a newer index for a file that only looks changed: a new time for each row.
  let day = 0;
  const looksChanged = () => { day += 1; for (const copy of [setupRepo, managed, other]) fs.utimesSync(path.join(copy, 'repo', 'scripts', 'toolkit-version.cjs'), new Date(), new Date(Date.now() - day * 86400000)); };
  const hub = (name, repo) => {
    const at = path.join(home, '.ai-agent-toolkit', name);
    fs.mkdirSync(at, { recursive: true });
    fs.writeFileSync(path.join(at, 'state.json'), JSON.stringify({ schema_version: 1, architecture_version: 2, auto_sync_enabled: true, repo_auto_update_enabled: true, repo_path: repo }));
    return at;
  };
  hub('current', managed);
  const inner = path.join(setupRepo, 'inner');
  fs.mkdirSync(path.join(inner, 'skills'), { recursive: true });
  const words = { INNER: hub('inner', inner), NONE: path.join(root, 'none.cmd') };
  const copies = { named: REPO, updater: REPO, managed, other };
  // The copies hold a stand-in for the updater: its audit names the managed copy as the one that is kept up to date.
  const more = { SETUP_FAKE_AUDIT_JSON: JSON.stringify({ repo_auto_update: { enabled: true, repo_path: managed } }) };
  for (const [name, from, script, args, status] of LOOKS) {
    await t.test(name, () => {
      looksChanged();
      const before = everything(home);
      const given = [...args.map((arg) => words[arg] || arg), ...(from === 'named' ? ['--repo-root', setupRepo] : [])];
      const ran = run([path.join(copies[from], 'repo', 'scripts', script), ...given], copies[from], more);
      assert.equal(ran.status, status, ran.said);
      assert.equal(ran.runs[0], script, 'the watcher was there');
      assert.deepEqual(ran.writes, []);
      const after = everything(home);
      assert.deepEqual(after.filter((entry) => !before.includes(entry)).map((entry) => entry.split(' ')[0]), [], 'files that are new or changed');
      assert.equal(after.length, before.length);
    });
  }
});
