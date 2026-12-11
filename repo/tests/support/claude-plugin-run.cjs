'use strict';

// Shared by the Claude plugin helper tests: a private temp folder, JSON writes, the expected version,
// and a helper run with HOME, USERPROFILE and CLAUDE_CONFIG_DIR beside the fake CLI.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const repoRoot = path.resolve(__dirname, '..', '..', '..');
const setup = require('../../scripts/setup-claude-toolkit-plugin.cjs');

function tmpRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'claude-toolkit-plugin-'));
}

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function expectedVersion() {
  return setup.readExpectedToolkitVersion(repoRoot);
}

function installedList(options = {}) {
  const version = options.version || expectedVersion();
  return {
    installed: [
      {
        name: setup.TOOLKIT_PLUGIN_NAME,
        marketplace: setup.TOOLKIT_MARKETPLACE_NAME,
        version,
        enabled: options.enabled !== false,
        source: { path: options.sourcePath || repoRoot },
        installPath: options.installPath || repoRoot
      }
    ]
  };
}

function runSetup(mode, fakeClaudePath, extraArgs = [], options = {}) {
  // Short fixture-specific mutation deadlines and fast polling keep the
  // verification-driven install/update loops from waiting real minutes.
  const env = {
    CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_DEADLINE_MS: '8000',
    CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_POLL_MS: '50',
    ...(options.env || process.env),
    HOME: path.dirname(path.resolve(fakeClaudePath)),
    USERPROFILE: path.dirname(path.resolve(fakeClaudePath)),
    CLAUDE_CONFIG_DIR: path.join(path.dirname(path.resolve(fakeClaudePath)), '.claude'),
  };
  const args = [
    path.join(repoRoot, 'repo', 'scripts', 'setup-claude-toolkit-plugin.cjs'),
    mode,
    '--json',
    '--repo-root',
    repoRoot,
  ];
  if (options.explicit !== false) args.push('--claude-cli', fakeClaudePath);
  args.push(...extraArgs);
  return spawnSync(process.execPath, args, {
    cwd: options.cwd || repoRoot,
    encoding: 'utf8',
    timeout: 30000,
    windowsHide: true,
    env
  });
}

module.exports = { repoRoot, setup, tmpRoot, writeJson, expectedVersion, installedList, runSetup };
