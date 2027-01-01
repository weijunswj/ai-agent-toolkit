'use strict';

// One sandbox home with a managed checkout, for starts and updates that are cut off (cut-bridge-start.cjs) and the
// ones after them: the real scripts of that checkout, a remote in the temp folder, no real Codex and no GitHub.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { env, git, hook, installToolkit, readJson, recordCheckout, sharedManagedCheckout, tmpRoot, validations, writeJson } = require('./toolkit-auto-update-fixture.cjs');
const { cutAt } = require('./cut-bridge-start.cjs');

const PUT_BACK = /^Toolkit: Toolkit's update record was missing or damaged, as when a session start is cut off\. The last whole copy was put back, and this run goes on from it\.$/m;
const STUCK = /hook skipped|uninstalled Toolkit copy|skipped optional maintenance|FAIL:/;
// A choice of the owner that only the recorded hub holds; the default is 7.
const RETENTION = 21;

class CutOffSandbox {
  #sample;
  constructor(t, app) {
    this.app = app;
    this.root = tmpRoot(t);
    this.#sample = sharedManagedCheckout(t);
    this.managed = this.#sample.managed;
    this.origin = this.#sample.origin;
    this.upstream = this.#sample.upstream;
    installToolkit(this.root, this.managed);
    this.hub = recordCheckout(this.root, this.managed, this.origin, { update_report_retention_days: RETENTION });
    this.control = path.dirname(this.hub);
  }

  // The app's own session start, or the update by hand that the controller check names.
  start(extra = {}, { app = this.app, copy = this.managed } = {}) {
    const script = (name) => path.join(this.managed, 'repo', 'scripts', name);
    if (app === 'claude') return hook(this.root, this.hub, copy, { bridge: script('toolkit-local-bridge.cjs'), extra });
    const args = app === 'codex' ? [script('toolkit-codex-session-start.cjs'), '--hook', '--sync-enabled', '--write', '--sync-source', 'codex-plugin']
      : [script('toolkit-local-bridge.cjs'), '--repo-update-now', '--write'];
    return spawnSync(process.execPath, args, { cwd: this.root, input: '', encoding: 'utf8', timeout: 300000, env: env(this.root, extra) });
  }

  // A start that really ends at that write. It never gets to its last line.
  cut(point, options) {
    const ended = this.start(cutAt(point), options);
    assert.ok(ended.signal || ended.status, `${point}: the start was not ended: ${ended.stdout}${ended.stderr}`);
  }

  // The checkout is one release behind again.
  behind() { this.#sample.reset(); }

  get state() { return readJson(path.join(this.hub, 'state.json')); }

  updates(run, what, status = 'updated') {
    const said = `${what}: ${run.stdout}${run.stderr}`;
    assert.equal(run.status, 0, said);
    assert.doesNotMatch(run.stdout + run.stderr, STUCK, said);
    assert.equal(git(this.managed, ['rev-parse', 'HEAD']), this.upstream, said);
    assert.equal(this.state.last_repo_update_status, status, said);
    assert.equal(this.state.last_repo_update_to_commit, this.upstream, said);
    assert.equal(this.state.update_report_retention_days, RETENTION, `${what}: the recorded settings are kept`);
  }

  // Ended by the host in the middle of the checks: the next start finds the folder moved and unproven, checks it in
  // full and records it.
  cutInTheCheck() {
    const log = path.join(this.root, 'checks.log');
    this.behind();
    this.cut('check');
    assert.equal(git(this.managed, ['rev-parse', 'HEAD']), this.upstream, 'the folder had moved');
    assert.notEqual(this.state.last_repo_update_to_commit, this.upstream, 'and nothing said so');
    this.updates(this.start({ TOOLKIT_TEST_VALIDATION_LOG: log }), 'check', 'up-to-date');
    assert.equal(validations(log), 1, 'the checks ran again');
  }

  // Folders beside the hub that look like an old one of Toolkit's and are not: they are newer by their name.
  leaveOthersFolders() {
    const at = (name) => path.join(this.control, name);
    fs.mkdirSync(at('.current.backup-7-99999999999998'));
    fs.writeFileSync(path.join(at('.current.backup-7-99999999999998'), 'mine.txt'), 'mine\n');
    writeJson(path.join(at('.current.backup-7-99999999999999'), 'state.json'), { ...this.state, repo_path: this.root });
    writeJson(path.join(at('.current.backup-7-99999999999999'), 'manifest.json'), { checksum: 'x', hub_path: path.join(this.root, 'elsewhere', 'current') });
    const seen = () => ['.current.backup-7-99999999999998', '.current.backup-7-99999999999999'].flatMap((name) => fs.readdirSync(at(name)).sort()
      .map((file) => [name, file, fs.readFileSync(path.join(at(name), file), 'utf8')]));
    const before = seen();
    return { untouched: () => assert.deepEqual(seen(), before) };
  }
}

module.exports = { CutOffSandbox, PUT_BACK, RETENTION, STUCK };
