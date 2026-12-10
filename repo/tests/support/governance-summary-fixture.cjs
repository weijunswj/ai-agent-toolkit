'use strict';

// The governance summary tests' fixture: a governed repository with its programme file merged and this
// session's epoch started (fixture), the quiet host readers (QUIET), and one CLI run (run).

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { makeGoverned, recordMerged } = require('../toolkit-governed-fixture-support.cjs');

const scripts = path.join(__dirname, '..', '..', 'scripts');
const { ToolkitGovernanceCli } = require(path.join(scripts, 'toolkit-governance.cjs'));
const governance = require(path.join(scripts, 'toolkit-governance-state.cjs'));
const gate = require(path.join(scripts, 'toolkit-governance-gate.cjs'));
const governanceApp = require(path.join(scripts, 'toolkit-governance-app.cjs'));
const SESSION = 'session-card-1';
const SLUG = 'toolkit-test-fixture/card';

const RUNNING = require(path.join(scripts, 'toolkit-version.cjs')).readToolkitVersion();
// The release an update raises min_toolkit to: the newest release this copy's CHANGELOG says older copies
// must update to (toolkit-readers-first.cjs neededRelease), at or below RUNNING.
const NEEDED = require(path.join(scripts, 'toolkit-readers-first.cjs')).neededRelease(RUNNING);
// `minToolkit` defaults to none for the full summary (an older programme file) and to the running
// release where every part is in place; `commitFiles` makes the merged commit a real one holding them.
function fixture(t, { quiet = false, taskPrs = null, dependencyUpdates = null, minToolkit = quiet ? RUNNING : null, requiredChecks = ['validate'], commitFiles = null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-governance-summary-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  const repo = makeGoverned(path.join(root, 'card'), 'card', { home });
  const registryPath = path.join(home, '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json');
  const text = `${JSON.stringify({
    schema: 'toolkit.programme-binding.v2', repository: SLUG, governance: 'enabled',
    parents: [{ issue: 1, record_prefix: 'INT-FX', writer_prefix: 'FX' }],
    store: { kind: 'github', repository: 'toolkit-test-fixture/store', branch: 'main', path: 'state/' },
    required_checks: requiredChecks,
    ...(taskPrs ? { task_prs: taskPrs } : {}),
    ...(dependencyUpdates ? { dependency_updates: dependencyUpdates } : {}),
    ...(minToolkit ? { min_toolkit: minToolkit } : {}),
  }, null, 2)}\n`;
  fs.writeFileSync(path.join(repo, '.github', 'toolkit-programme.json'), text);
  let commit;
  if (commitFiles) {
    const git = args => require('node:child_process').execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', windowsHide: true }).trim();
    git(['init', '--quiet']);
    for (const [file, body] of Object.entries(commitFiles)) {
      fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
      fs.writeFileSync(path.join(repo, file), body);
    }
    git(['add', '--', ...Object.keys(commitFiles), '.github/toolkit-programme.json']);
    git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'merged']);
    commit = git(['rev-parse', 'HEAD']);
  }
  recordMerged(repo, { registryPath, text, ...(commit ? { commit } : {}) });
  const registryOptions = { registryPath, testOnly: true };
  new gate.SessionEpochs({ registryOptions }).start(SESSION, 'startup', governance.governanceState(repo, registryOptions).repository_id);
  if (!quiet) return { repo, registryOptions };
  // Nothing left to do: no instruction copies, permissions current, the App set up.
  const copy = fs.readFileSync(path.join(repo, 'AGENTS.md'), 'utf8');
  fs.rmSync(path.join(repo, 'AGENTS.md'));
  return { repo, registryOptions, cli: QUIET, copy };
}
const appFound = args => {
  const kind = /\/actions\/(variables|secrets)\?/.exec(args[0])[1];
  return { ok: true, value: { total_count: 1, [kind]: [{ name: kind === 'variables' ? governanceApp.APP.variable : governanceApp.APP.secret }] } };
};
const QUIET = Object.freeze({ permissionsChecker: () => ({ checked: true, host: 'claude', missing: 0, stale: 0 }), appReader: appFound });
const NO_APP = args => ({ ok: true, value: { total_count: 0, [/\/actions\/(variables|secrets)\?/.exec(args[0])[1]]: [] } });

async function run(ctx, argv, { interactive = false, answers = [] } = {}) {
  let out = ''; let err = '';
  const cli = new ToolkitGovernanceCli({
    stdout: { write: text => { out += text; return true; } }, stderr: { write: text => { err += text; return true; } },
    cwd: ctx.repo, interactive, registryOptions: ctx.registryOptions, ask: async () => answers.shift() ?? '',
    refresh: () => ({ refreshed: true }), hookReader: () => null, queueReader: () => null,
    permissionsChecker: () => ({ checked: true, host: 'claude', missing: 2, stale: 1, other: 12, review: 'Your lines:\n- `node "C:/own/thing.cjs" --go`', update: 'node fixture-apply.cjs --apply', remove: 'node fixture-apply.cjs --remove' }),
    environment: { TOOLKIT_HOST_SESSION: SESSION }, ...(ctx.cli || {}),
  });
  const code = await cli.main(argv);
  return { code, out, err };
}

module.exports = { SESSION, SLUG, RUNNING, NEEDED, fixture, QUIET, NO_APP, run };
