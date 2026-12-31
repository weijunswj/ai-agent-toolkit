'use strict';

// Whole `setup toolkit` runs for Codex: the real setup of this checkout, handed to a managed copy of it, with the real
// Codex plugin helper. Only Codex itself is the stand-in (fake-codex-cli.cjs), in throwaway homes. The runs of one
// FullCodexSetup share the managed copy, so they go one after another.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { isolatedHomeEnv, repoRoot, run, runTestGit, tmpRoot } = require('../toolkit-setup-test-support.cjs');
const fake = require('./fake-codex-cli.cjs');
const { setupJournalPath } = require('../../scripts/setup-codex-toolkit-plugin.cjs');
const { quietGit } = require('./quiet-git.cjs');

const AUTHOR = ['-c', 'user.name=Setup Test', '-c', 'user.email=setup-test@example.invalid', '-c', 'commit.gpgsign=false'];

class FullCodexSetup {
  #origin; #count = 0;

  constructor() {
    this.home = path.join(tmpRoot(), 'Private Person');
    this.managed = path.join(this.home, '.ai-agent-toolkit', 'source', 'ai-agent-toolkit');
    this.#origin = path.join(this.home, 'origin.git');
    fs.mkdirSync(path.dirname(this.managed), { recursive: true });
    runTestGit(this.home, ['init', '-q', '--bare', '-b', 'main', this.#origin]);
    quietGit(this.#origin);
    // The files of this checkout as they are now, also those not committed yet.
    const work = ['-c', 'core.bare=false', '-c', 'core.longpaths=true', '-c', 'core.safecrlf=false', `--git-dir=${this.#origin}`, `--work-tree=${repoRoot}`];
    runTestGit(repoRoot, [...work, 'add', '-A']);
    runTestGit(repoRoot, [...work, ...AUTHOR, 'commit', '-q', '-m', 'this checkout']);
    runTestGit(this.home, ['-c', 'core.longpaths=true', '-c', 'core.autocrlf=false', 'clone', '-q', '--branch', 'main', this.#origin, this.managed]);
    quietGit(this.managed);
    runTestGit(this.managed, ['config', 'core.longpaths', 'true']);
    runTestGit(this.managed, ['config', 'core.autocrlf', 'false']);
  }

  // Setup stopped at the Codex step with these words, in the hand-off's own frame, and with none of `hidden`.
  assertRefused(result, words, hidden = []) {
    const shown = fake.describeRun(result);
    assert.equal(result.status, 1, shown);
    assert.match(result.stderr, /^FAIL: A setup step failed after the questions\. Setup may already have made changes\.\r?\nLast step started: node repo\/scripts\/setup-codex-toolkit-plugin\.cjs --write --json\r?\nReason: /m, shown);
    for (const text of words) assert.ok(result.stderr.includes(text), `missing: ${text}\n${shown}`);
    assert.doesNotMatch(result.stderr, /Read: |reason_code/, shown);
    this.assertPrivate(result, hidden);
  }

  assertPrivate(result, hidden = []) {
    for (const text of ['Private Person', ...hidden]) assert.ok(!result.stderr.includes(text), `shown: ${text}\n${fake.describeRun(result)}`);
    for (const text of hidden) assert.ok(!result.stdout.includes(text), `shown on the output: ${text}`);
  }

  // A Codex home of its own with Toolkit `version` in it, bound to `bound` ('' for no marketplace).
  // Without `plugins` the stand-in is a Codex too old to know plugin commands, and there is no other one to find.
  codex({ version = '1.0.0', bound = this.managed, installed = true, plugins: knowsPlugins = true, behaviour, others } = {}) {
    this.#count += 1;
    const codexHome = path.join(this.home, `codex ${this.#count}`);
    const env = { ...isolatedHomeEnv(this.home), ...fake.NO_REAL_CODEX, CODEX_HOME: codexHome, CODEX_TOOLKIT_CODEX_PLUGIN_ADD_DEADLINE_MS: '120000', CODEX_TOOLKIT_CODEX_PLUGIN_ADD_POLL_MS: '50' };
    fs.mkdirSync(codexHome, { recursive: true });
    if (installed) fake.writeInstalledCache(codexHome, { version });
    const plugins = fake.writeFakeCodex(codexHome, { initialInstalled: installed, initialMarketplaceRoot: bound, installedVersion: version, behaviour, others });
    // One program for both parts setup asks of Codex: its app-server and its plugin commands.
    const cli = path.join(codexHome, 'stand-in-codex.cjs');
    fs.writeFileSync(cli, `'use strict';\n${knowsPlugins ? '' : "if (process.argv[2] === 'plugin') { process.stderr.write('unknown command plugin\\n'); process.exit(2); }\n"}require(process.argv[2] === 'app-server' ? ${JSON.stringify(env.CODEX_TOOLKIT_CODEX_CLI)} : ${JSON.stringify(plugins)});\n`);
    env.CODEX_TOOLKIT_CODEX_CLI = cli;
    const own = { ...process.env, ...env };
    return {
      codexHome,
      journalPath: setupJournalPath(codexHome),
      journal: () => JSON.parse(fs.readFileSync(setupJournalPath(codexHome), 'utf8')),
      cacheRoot: (of) => path.join(codexHome, 'plugins', 'cache', 'ai-agent-toolkit-local', 'ai-agent-toolkit', of),
      changes: () => fake.readFakeState(codexHome).calls,
      // The real helper, ended right after its step `count` as a closed app would.
      cutHelperAfter: (count, extraArgs = []) => {
        const cut = spawnSync(process.execPath, ['--require', path.join(__dirname, 'codex-cut-after.cjs'), path.join(this.managed, 'repo', 'scripts', 'setup-codex-toolkit-plugin.cjs'),
          '--write', '--json', '--repo-root', this.managed, '--codex-cli', cli, ...extraArgs],
        { cwd: this.managed, env: { ...own, CODEX_TEST_CUT_AFTER: String(count) }, encoding: 'utf8', timeout: 180000, windowsHide: true });
        assert.equal(cut.status, 70, fake.describeRun(cut));
      },
      setup: () => run(['--execute', '--profile', 'auto-main', '--host', 'codex', '--repo-remote', this.#origin, '--codex-cli', cli, '--yes-recommended'], { env, timeout: 300000 }),
      // One command as setup printed it. `codex` is the stand-in, and `$HOME` is what a shell makes of it.
      runPrinted: (command) => {
        const [program, ...args] = [...command.matchAll(/"([^"]*)"|(\S+)/g)].map(([, quoted, plain]) => (quoted ?? plain).replace('$HOME', () => this.home));
        if (program === 'mv') return fs.renameSync(args[0], args[1]);
        assert.ok(['node', 'codex'].includes(program), command);
        const result = spawnSync(process.execPath, program === 'codex' ? [cli, ...args] : args, { cwd: this.home, env: own, encoding: 'utf8', timeout: 180000, windowsHide: true });
        assert.equal(result.status, 0, `${command}\n${fake.describeRun(result)}`);
        return undefined;
      },
    };
  }
}

module.exports = { FullCodexSetup };
