'use strict';

// The small repository that the tests of toolkit-hook-pack-changes.cjs ask: one hook of its own, a copy of these scripts and
// their real commands. `ask` runs one on a pull request made of files, `run` on the commit checked out.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const { quietGit } = require('./quiet-git.cjs');
const { removeTempFolder } = require('./remove-temp-folder.cjs');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const HOOKS = '.claude-plugin/hooks/hooks.json';
const CORPUS = 'repo/tests/hook-pack/corpus/small.json';
const NOTES = 'repo/docs/changelog.d/small.md';
const CHANGELOG = 'repo/docs/CHANGELOG.md';
const SCOPE = 'repo/contracts/hooks/hook-scope.json';
const VERSION = 'repo/contracts/toolkit-local-bridge/version.json';
const [HOOK, WORDS, READER, TOOL] = ['small-hook', 'small-words', 'small-reader', 'small-tool'].map(name => `repo/scripts/${name}.cjs`);

const json = value => `${JSON.stringify(value, null, 2)}\n`;
const row = (id, command, decision, more = {}) => ({ id, source: 'test', kind: decision === 'allow' ? 'benign' : 'hostile', hosts: ['claude'], payload: { tool_name: 'Bash', tool_input: { command } },
  fixture: { repo: { governance: 'none' } }, expect: decision === 'allow' ? { decision } : { decision, reason: 'small-hook' }, status: 'pass', ...more });
const corpus = rows => json({ schema: 'toolkit-hook-pack/v1', family: 'small', rows });
const words = list => `'use strict';\nmodule.exports = ${JSON.stringify(list)};\n`;
const OLD = [row('OLD.alpha', 'alpha', 'deny')];
const BASE = {
  [HOOKS]: json({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/repo/scripts/small-hook.cjs"' }] }] } }),
  '.claude-plugin/plugin.json': json({ name: 'small', version: '1.0.0' }),
  '.codex-plugin/plugin.json': json({ name: 'small', version: '1.0.0' }),
  [SCOPE]: json({ schema: 'toolkit-hook-scope/v1', hook_files: { claude: [HOOKS] }, dynamic_requires: [], dynamic_spawns: [], data_reads: [] }),
  [HOOK]: `'use strict';
const words = require('./small-words.cjs');
const read = require('./small-reader.cjs');
const version = require('../contracts/toolkit-local-bridge/version.json');
const command = read(require('node:fs').readFileSync(0, 'utf8'));
if (version.version && words.includes(command)) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'small: not this one' } }));
`,
  [WORDS]: words(['alpha']),
  [READER]: "'use strict';\nmodule.exports = text => JSON.parse(text).tool_input.command;\n",
  [TOOL]: "'use strict';\n",
  [VERSION]: json({ version: '1.0.0' }),
  [CORPUS]: corpus(OLD),
  [CHANGELOG]: '# Changelog\n\n## 1.0.0\n\n### Fixed\n\n- **Old:** one.\n',
};

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'hook-pack-changes-')));
test.after(() => removeTempFolder(root));
const at = rel => path.join(root, ...rel.split('/'));
const git = (...args) => {
  const ran = spawnSync('git', ['-C', root, '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8', windowsHide: true });
  assert.equal(ran.status, 0, `git ${args.join(' ')}: ${ran.stderr}`);
  return ran.stdout.trim();
};
// Writes `files` (null deletes one) over the tree checked out and commits them alone: the copied scripts are never added.
function commit(files, message = 'change') {
  for (const [rel, text] of Object.entries(files)) {
    if (text === null) { git('rm', '-q', rel); continue; }
    fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
    fs.writeFileSync(at(rel), text);
  }
  const written = Object.keys(files).filter(rel => files[rel] !== null);
  if (written.length) git('add', '-f', ...written);
  git('commit', '-q', '--allow-empty', '-m', message);
  return tip();
}
// The commit checked out, read from git's own files: a git command less for each case.
function tip() {
  const read = rel => fs.readFileSync(at(`.git/${rel}`), 'utf8').trim();
  const head = read('HEAD');
  return head.startsWith('ref: ') ? read(head.slice('ref: '.length)) : head;
}
for (const folder of ['repo/scripts', 'repo/tests/support', 'skills/github-program-reconciler/scripts', 'repo/contracts/controller-kernel']) fs.cpSync(path.join(ROOT, folder), at(folder), { recursive: true });
for (const file of ['host-timeouts.json', 'long-transcript.cjs', 'rows-table.cjs']) { fs.mkdirSync(at('repo/tests/hook-pack'), { recursive: true }); fs.copyFileSync(path.join(ROOT, 'repo/tests/hook-pack', file), at(`repo/tests/hook-pack/${file}`)); }
git('init', '-q', '-b', 'main');
git('config', 'user.email', 'test@example.invalid');
git('config', 'user.name', 'Test');
quietGit(at('.'));
fs.writeFileSync(at('.git/info/exclude'), '*\n');
const base = commit(BASE, 'base');
const pack = require(at('repo/scripts/toolkit-hook-pack.cjs'));
const { answersOf } = require(at('repo/scripts/toolkit-hook-pack-changes.cjs'));
const { explainedRows } = require(at('repo/scripts/toolkit-hook-pack-expectations.cjs'));

// The command's exit code and text for a pull request of `files` on the base, with `body`. Asks that change the same
// files share one commit.
const made = new Map();
async function ask(command, files, body, from = base) {
  const key = JSON.stringify([from, files]);
  git('checkout', '-q', '-f', '-B', 'work', made.get(key) || from);
  if (!made.has(key)) made.set(key, commit(files));
  return run(command, body, from);
}
// `pulls`: the descriptions of a train's members by their numbers; one that is not there answers for every file.
async function run(command, body, from = base, pulls = {}) {
  const bodyFile = path.join(root, 'body.md');
  fs.writeFileSync(bodyFile, body);
  let text = '';
  const code = await pack.main([command, '--base', from, '--body-file', bodyFile], { write(chunk) { text += chunk; } }, { readPull: number => { const said = pulls[number] ?? changes('none small-hook.cjs, small-list.cjs, small-reader.cjs, small-words.cjs: x'); if (said instanceof Error) throw said; return said; } });
  return { code, text };
}
const FIX = '### Fixed\n\n- **Small:** beta is stopped.\n';
const BETA = row('NEW.beta', 'beta', 'deny');
const fixed = { [WORDS]: words(['alpha', 'beta']), [NOTES]: FIX };
const withRow = { ...fixed, [CORPUS]: corpus([...OLD, BETA]) };
const changes = (...lines) => `## WHY\n\nx\n\n## Pack changes\n\n${lines.join('\n')}\n\n## CHECKED\n\ny\n`;

module.exports = {
  BASE, BETA, CHANGELOG, CORPUS, FIX, HOOK, HOOKS, NOTES, OLD, READER, ROOT, SCOPE, TOOL, VERSION, WORDS, answersOf, ask,
  at, base, changes, commit, corpus, explainedRows, fixed, git, json, pack, root, row, run, tip, withRow, words,
};
