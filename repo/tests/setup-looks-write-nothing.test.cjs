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

// Notes each file a run, or a Node.js program it starts, makes, changes or takes away, one in the temp folder too.
const NOTES_WRITES = (log) => `const fs = require('node:fs');
const { appendFileSync, openSync } = fs;
const note = (name, file) => appendFileSync(${JSON.stringify(log)}, name + ' ' + file + '\\n');
for (const name of ['writeFileSync', 'appendFileSync', 'mkdirSync', 'mkdtempSync', 'renameSync', 'unlinkSync', 'rmSync', 'rmdirSync', 'copyFileSync', 'chmodSync', 'utimesSync']) {
  const run = fs[name];
  fs[name] = function noted(...given) { note(name, given[0]); return run.apply(this, given); };
}
fs.openSync = function noted(file, flags, ...more) { if (flags !== undefined && flags !== 'r') note('openSync', file); return openSync.call(this, file, flags, ...more); };`;
const everything = (folder) => fs.readdirSync(folder, { recursive: true, withFileTypes: true })
  .map((entry) => { const file = path.join(entry.parentPath, entry.name); return entry.isDirectory() ? file : `${file} ${fs.readFileSync(file).toString('base64')}`; }).sort();

// Break list: what only looks writes nothing at all. main: whether it made files in the temp folder, or left one.
const LOOKS = [
  ['a plan', 'setup-toolkit.cjs', ['--plan', 'CHECKOUT'], 0, 'temp files'],
  ['a plan as data', 'setup-toolkit.cjs', ['--plan', '--json', 'CHECKOUT'], 0, 'temp files'],
  ['a plan for the other app', 'setup-toolkit.cjs', ['--plan', '--host', 'claude-code', 'CHECKOUT'], 0, 'temp files'],
  ['a plan of the usual checkout', 'setup-toolkit.cjs', ['--plan'], 0, 'temp files'],
  ['one question explained', 'setup-toolkit.cjs', ['--explain', '1.1', 'CHECKOUT'], 0, 'temp files'],
  ['the settings', 'setup-toolkit.cjs', ['--show-settings', 'CHECKOUT'], 0, 'temp files'],
  ['setup with no option', 'setup-toolkit.cjs', ['CHECKOUT'], 0, 'temp files'],
  ['setup that waits for answers', 'setup-toolkit.cjs', ['--execute', '--host', 'codex', 'CHECKOUT'], 23, 'temp files'],
  ['a check of the Claude Code plugin', 'setup-toolkit.cjs', ['--verify-claude-plugin', '--host', 'claude-code', '--claude-cli', 'NONE', 'CHECKOUT'], 1, 'right'],
  ["setup's word on what it speaks", 'setup-toolkit.cjs', ['--managed-question-bank-protocol-probe'], 0, 'right'],
  ['an audit', 'toolkit-local-bridge.cjs', ['--audit'], 0, 'right'],
  ['the updater with no --write', 'toolkit-local-bridge.cjs', [], 0, 'right'],
  ['a staging look with no --write', 'toolkit-local-bridge.cjs', ['--reconcile-staging', '00000000-0000-4000-8000-000000000000'], 0, 'right'],
  ['a refused option', 'toolkit-local-bridge.cjs', ['--no-such-option'], 1, 'right'],
];
test('a run that only looks writes nothing, in the temp folder neither', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-looks-'));
  t.after(() => removeTempFolder(root, { timeoutMs: 60000 }));
  const home = path.join(root, 'home');
  fs.mkdirSync(home);
  const env = { ...process.env, ...noHostMarkers(), ...isolatedHomeEnv(home) };
  const { setupRepo } = createGitBackedRealSetupRepo(home);
  // Git would keep a newer index for a file that only looks changed.
  const file = path.join(setupRepo, 'repo', 'scripts', 'toolkit-version.cjs');
  fs.utimesSync(file, new Date(), new Date(Date.now() - 86400000));
  const hub = path.join(home, '.ai-agent-toolkit', 'current');
  fs.mkdirSync(hub, { recursive: true });
  fs.writeFileSync(path.join(hub, 'state.json'), JSON.stringify({ schema_version: 1, architecture_version: 2, auto_sync_enabled: true, repo_auto_update_enabled: true, repo_path: setupRepo }));
  const log = path.join(root, 'writes');
  const notes = path.join(root, 'notes.cjs');
  fs.writeFileSync(notes, NOTES_WRITES(log));
  env.NODE_OPTIONS = `--require "${notes.replaceAll('\\', '/')}"`;
  const before = everything(home);
  for (const [name, script, args, status] of LOOKS) {
    await t.test(name, () => {
      fs.writeFileSync(log, '');
      const given = args.flatMap((arg) => (arg === 'CHECKOUT' ? ['--repo-root', setupRepo] : arg === 'NONE' ? [path.join(root, 'none.cmd')] : [arg]));
      const run = spawnSync(process.execPath, [path.join(REPO, 'repo', 'scripts', script), ...given], { cwd: REPO, env, encoding: 'utf8', windowsHide: true });
      assert.equal(run.status, status, `${run.stdout}\n${run.stderr}`);
      assert.equal(fs.readFileSync(log, 'utf8'), '');
      assert.deepEqual(everything(home), before);
    });
  }
});
