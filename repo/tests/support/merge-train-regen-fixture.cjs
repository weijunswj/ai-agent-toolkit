'use strict';

// Scratch repositories for the merge-train rebuild tests: the merge-train fixture plus the real Toolkit
// files a train rebuilds (README's Source-of-Truth Contract block, the published-surface baseline,
// playbook-history.json) and the real generators, copied from this checkout, so each conflict is the
// shape the 8 December trains met.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const train = require('../../scripts/toolkit-merge-train.cjs');
const { FIXED, fixture, notesFile } = require('./merge-train-fixture.cjs');

const REAL = path.join(__dirname, '..', '..', '..');
const CONTRACT = 'repo/contracts/source-of-truth-contract.md';
const VERSION_FILE = 'repo/contracts/toolkit-local-bridge/version.json';
const HISTORY = 'repo/contracts/agent-rules/playbook-history.json';
const BASELINE = 'repo/docs/published-surface-audit-baseline.json';
// What the published-surface audit reads to write its baseline (its own checks pass on these).
const AUDIT_FILES = Object.freeze([
  'repo/scripts/audit-published-surfaces.cjs', 'repo/contracts/topology-scope-policy.json',
  'skills/skill-product-review/SKILL.md', 'skills/skill-product-review/README.md', 'skills/skill-product-review/references/README.md',
  'repo/docs/RETIRED-SOURCE-PROVENANCE.md', 'repo/docs/audits/2026-07-15-native-codex-uat-remediation-audit.md',
  'repo/contracts/toolkit-local-bridge/codex-plugin/plugin.json', 'repo/contracts/toolkit-local-bridge/claude-plugin/plugin.json',
  '.codex-plugin/plugin.json', '.codex-plugin/hooks/hooks.json', '.codex-plugin/assets/composer-icon.png', '.codex-plugin/assets/logo.png',
  '.claude-plugin/plugin.json', '.claude-plugin/hooks/hooks.json', '.claude-plugin/marketplace.json',
]);
// The toy bump: the next version in version.json, then the README block re-stamped, as the real bump does.
const BUMP = [
  "'use strict';",
  "const fs = require('node:fs');",
  "const { spawnSync } = require('node:child_process');",
  `const file = '${VERSION_FILE}';`,
  "const value = JSON.parse(fs.readFileSync(file, 'utf8'));",
  "const [major, minor, patch] = value.version.split('.').map(Number);",
  "const level = process.argv[2];",
  "value.version = level === 'major' ? `${major + 1}.0.0` : level === 'minor' ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`;",
  "fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\\n`);",
  "const notes = 'repo/docs/changelog.d';",
  "if (fs.existsSync(notes)) for (const name of fs.readdirSync(notes)) fs.rmSync(`${notes}/${name}`);",
  "const synced = spawnSync(process.execPath, ['repo/scripts/sync-repo-doc-contract.cjs', '--write', '--workspace', process.cwd()], { stdio: 'inherit' });",
  'process.exit(synced.status);',
  '',
].join('\n');
const REASON = 'conflicts with the train; land it on its own, or rejoin once find --pr says its resolution carries or is reviewed';

// Text files are copied with LF line endings, as Git stores them (a Windows checkout may hold CRLF).
function copyReal(f, rels) {
  for (const rel of rels) {
    fs.mkdirSync(path.dirname(path.join(f.repo, rel)), { recursive: true });
    if (rel.endsWith('.png')) fs.copyFileSync(path.join(REAL, rel), path.join(f.repo, rel));
    else fs.writeFileSync(path.join(f.repo, rel), fs.readFileSync(path.join(REAL, rel), 'utf8').replace(/\r\n/g, '\n'));
  }
}

function regenFixture(t, { audit = false } = {}) {
  const f = fixture(t);
  const node = (...args) => {
    const result = spawnSync(process.execPath, args, { cwd: f.repo, encoding: 'utf8' });
    if (result.status !== 0) throw new Error(`node ${args.join(' ')}: ${result.stderr}${result.stdout}`);
  };
  // Read as Git stores it: with core.autocrlf on (Git for Windows' default) a checkout holds CRLF.
  const read = rel => fs.readFileSync(path.join(f.repo, rel), 'utf8').replace(/\r\n/g, '\n');
  const sync = () => node('repo/scripts/sync-repo-doc-contract.cjs', '--write', '--workspace', f.repo);
  const rebaseline = () => node('repo/scripts/audit-published-surfaces.cjs', '--write-baseline', '--workspace', f.repo);
  const commit = message => { f.git('add', '--all'); f.git('commit', '--quiet', '-m', message); return f.git('rev-parse', 'HEAD'); };
  copyReal(f, ['repo/scripts/sync-repo-doc-contract.cjs', 'repo/scripts/toolkit-managed-block.cjs', CONTRACT, HISTORY, ...(audit ? AUDIT_FILES : [])]);
  // The audit checks the plugin manifests against version.json, so with them the real one is copied too.
  if (audit) copyReal(f, [VERSION_FILE]);
  else f.write(VERSION_FILE, `${JSON.stringify({ version_policy: 'semver', version: '3.262.0' }, null, 2)}\n`);
  f.write('scripts/toolkit-bump.cjs', BUMP);
  f.write('README.md', [
    '# Demo', '', 'Hand-written text.', '', '## Appendix: Source-of-Truth Contract', '',
    `<!-- AI-AGENT-TOOLKIT:${CONTRACT}:BEGIN SOURCE-OF-TRUTH-CONTRACT v2 toolkit=3.262.0 sha256=000000000000 -->`,
    `<!-- AI-AGENT-TOOLKIT:${CONTRACT}:END SOURCE-OF-TRUTH-CONTRACT -->`, '',
  ].join('\n'));
  sync();
  if (audit) rebaseline();
  const base = commit('Toolkit files');
  // A member branch made from `start` (default: the base above), with its changelog fragment: `change`
  // edits files, then commits.
  const branch = (name, change, start = base) => {
    f.git('switch', '--quiet', '-c', name, start);
    change();
    f.write(notesFile(name), FIXED);
    const head = commit(`work on ${name}`);
    f.git('switch', '--quiet', 'main');
    return head;
  };
  // Main moves on: `change` edits files on main and commits.
  const onMain = (message, change) => { change(); return commit(message); };
  const bumpMain = () => onMain('Bump Toolkit to the next patch', () => node('scripts/toolkit-bump.cjs', 'patch'));
  // Edits the contract's bullet `index` (0-based) and re-runs the README sync, as a member PR does.
  const editContract = (index, note) => {
    let seen = -1;
    f.write(CONTRACT, read(CONTRACT).split('\n').map(line => (line.startsWith('- ') && ++seen === index ? `${line} ${note}` : line)).join('\n'));
    sync();
  };
  const appendHistory = (name, hash) => {
    const value = JSON.parse(read(HISTORY));
    value.playbooks[name].push(hash);
    f.write(HISTORY, `${JSON.stringify(value, null, 2)}\n`);
  };
  const manifest = (members, extra = {}) => f.manifestFile({ members, bump_command: 'node scripts/toolkit-bump.cjs {level}', ...extra });
  const build = (members, extra = {}) => {
    const out = path.join(f.root, 'boarded.json');
    const result = train.run(['build', '--manifest', manifest(members, extra), '--branch', 'toolkit-train/one', '--main', 'main', '--live', f.noTrains, '--out', out], f.repo, f.opts);
    return { result, out, boarded: JSON.parse(fs.readFileSync(out, 'utf8')) };
  };
  const verify = (out, head = 'toolkit-train/one') => train.run(['verify', '--manifest', out, '--head', head, '--main', 'main'], f.repo, f.opts);
  return { ...f, base, read, sync, rebaseline, branch, onMain, bumpMain, editContract, appendHistory, build, verify };
}

module.exports = { regenFixture, CONTRACT, HISTORY, BASELINE, VERSION_FILE, REASON };
