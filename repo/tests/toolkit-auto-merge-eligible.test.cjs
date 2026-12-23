'use strict';

// Task auto-merge scope: the merge-authority list that waits for the owner's typed merge, and the
// CLI the controller and the merge hold run.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const eligible = require('../scripts/toolkit-auto-merge-eligible.cjs');
const hostile = require('./support/hostile-inputs.cjs');

// Characters outside printable ASCII are built from their code points, so this file holds none.
const cp = (...points) => String.fromCodePoint(...points);

test('merge-authority paths and a major bump wait for the owner; everything else is eligible', () => {
  const verdict = (files, toolkit = true, versions = {}) => eligible.eligibility({ files, toolkit, versions });
  assert.deepEqual(verdict(['repo/scripts/run-tests.cjs', 'repo/docs/README.md', 'skills/frontend-art-direction/SKILL.md', 'repo/tests/x.test.cjs']), { eligible: true, reasons: [] });
  const authority = [
    '.github/toolkit-programme.json', '.github/ai-agent-toolkit-programme.json', '.github/workflows/validate.yml',
    'repo/contracts/agent-rules/global-rules.md', 'repo/contracts/agent-rules/gate-rules.md', 'repo/CONTROLLER.md',
    'repo/controller/roles-and-routes.md', 'repo/controller/gates.md', 'repo/controller/evidence-and-finish.md',
    'repo/contracts/programme-state/binding-v2.schema.json', 'skills/github-program-reconciler/scripts/programme-state.cjs',
    'repo/scripts/toolkit-merge-hold.cjs', 'repo/scripts/toolkit-shell-call.cjs', 'repo/scripts/toolkit-governance-gate.cjs',
    'repo/scripts/toolkit-governance-state.cjs', 'repo/scripts/toolkit-auto-merge-eligible.cjs', 'repo/scripts/toolkit-merge-train.cjs', 'repo/scripts/toolkit-merge-train-finder.cjs', 'repo/scripts/toolkit-merge-train-regen.cjs', 'repo/scripts/toolkit-merge-train-steps.cjs', 'skills/github-program-reconciler/scripts/own-account.cjs',
    'repo/scripts/toolkit-rebump-prs.cjs', 'repo/scripts/toolkit-rebump-report.cjs', 'repo/scripts/toolkit-rebump-action.sh',
    'repo/scripts/setup-toolkit-core.cjs',
    'repo/scripts/setup-core-codex.cjs', 'repo/scripts/setup-core-claude.cjs',
    'repo/scripts/toolkit-repository-identity.cjs', 'repo/scripts/toolkit-user-state.cjs', 'repo/scripts/toolkit-governance-proposal.cjs', 'repo/contracts/agent-rules/toolkit-governed-rules.md',
    'repo/docs/agent-playbooks/safety-gates.md',
    'skills/toolkit-playbooks/safety-gates.md',
    'repo/scripts/toolkit-permissions.cjs', 'repo/scripts/toolkit-permissions-apply.cjs', 'repo/scripts/toolkit-cleanup.cjs', 'repo/scripts/toolkit-store.cjs',
    // The permission review (what each line is, what a pick removes) and the CLI that runs review, apply and remove.
    'repo/scripts/toolkit-permissions-review.cjs', 'repo/scripts/toolkit-permissions-cli.cjs',
    'repo/scripts/toolkit-remove.cjs', 'repo/scripts/toolkit-remove-parts.cjs', 'repo/scripts/toolkit-commands.cjs',
    'repo/tests/toolkit-permissions.test.cjs',
    // The hook scope file names the hook entries and their declared loads; the graph reader walks them.
    'repo/contracts/hooks/hook-scope.json', 'repo/scripts/toolkit-hook-graph.cjs',
  ];
  for (const file of authority) {
    const result = verdict(['repo/docs/README.md', file]);
    assert.equal(result.eligible, false, file);
    assert.deepEqual(result.reasons.map(entry => entry.path), [file], file);
  }
  // Both hook manifests/entrypoints, setup and governance require typed merge too.
  const protectedPaths = [
    'repo/scripts/toolkit-issue-closure.cjs', 'repo/scripts/toolkit-closing-read.cjs', 'skills/github-program-reconciler/scripts/issue-closure.cjs',
    'hooks/hooks.json', '.claude-plugin/hooks/hooks.json', '.codex-plugin/hooks/hooks.json',
    'repo/contracts/toolkit-local-bridge/claude-plugin/hooks/hooks.json', 'repo/contracts/toolkit-local-bridge/codex-plugin/hooks/hooks.json',
    'repo/scripts/toolkit-governance-hook.cjs', 'repo/scripts/toolkit-codex-helper-hook.cjs', 'repo/scripts/toolkit-codex-helper-hook.ps1',
    'repo/scripts/toolkit-claude-agent-hook.cjs', 'repo/scripts/toolkit-claude-attribution-hook.cjs',
    'repo/scripts/toolkit-local-bridge.cjs', 'repo/scripts/toolkit-codex-session-start.cjs', 'repo/scripts/toolkit-codex-session-start.ps1',
    'repo/scripts/setup-codex-toolkit-plugin.cjs', 'repo/scripts/setup-claude-toolkit-plugin.cjs',
    'repo/scripts/toolkit-governance-conformance.cjs', 'repo/scripts/toolkit-governance.cjs',
    'repo/scripts/toolkit-governance-binding.cjs', 'repo/scripts/toolkit-governance-answer.cjs',
  ];
  for (const file of protectedPaths) assert.equal(verdict([file]).eligible, false, file);
  for (const file of ['AGENTS.md', 'sub/CLAUDE.md', '.github/copilot-instructions.md', '.agents/rules/00-bootstrap.md',
    'skills/repository-agent-rules/SKILL.md', 'repo/contracts/agent-rules/README.md']) assert.equal(verdict([file]).eligible, true, file);
  assert.equal(verdict(['repo/CONTROLLER.md'], false).eligible, true, 'the Toolkit list applies only to the Toolkit repository');
  assert.equal(verdict(['.github/workflows/ci.yml'], false).eligible, false, 'the general list applies everywhere');
  assert.match(verdict([], true, { 'repo/contracts/toolkit-local-bridge/version.json': { before: '3.20.0', after: '4.0.0' } }).reasons[0].why, /major version bump/);
  assert.equal(verdict([], true, { 'repo/contracts/toolkit-local-bridge/version.json': { before: '3.20.0', after: '3.21.0' } }).eligible, true);
  // What the release bump at merge time touches is eligible: plugin metadata, the changelog.
  assert.equal(verdict(['.claude-plugin/plugin.json', '.codex-plugin/plugin.json', 'repo/docs/CHANGELOG.md']).eligible, true);
  assert.equal(eligible.eligibility({ files: ['repo/CONTROLLER.md'], toolkit: true, stampOnly: ['repo/CONTROLLER.md'] }).eligible, true, 'a stamp-only change');
  // The Projects controller skill counts only when its Approvals section changed.
  const skill = 'repo/contracts/claude-projects/web-controller-projects/SKILL.md';
  assert.equal(eligible.eligibility({ files: [skill], toolkit: true }).eligible, true, 'another section');
  assert.deepEqual(eligible.eligibility({ files: [skill], toolkit: true, sectionChanged: [skill] }).reasons, [{ path: skill, why: 'the Projects controller skill\'s Approvals section' }]);
  const marker = version => `<!-- AI-AGENT-TOOLKIT:x:BEGIN Y v2 toolkit=${version} sha256=59b80466f009 -->\nbody\nVersion: 2026-10-30.2\n`;
  assert.equal(eligible.withoutStamps(marker('3.19.19')), eligible.withoutStamps(marker('3.20.0').replace('30.2', '31.1')));
  assert.notEqual(eligible.withoutStamps(marker('3.19.19')), eligible.withoutStamps(marker('3.19.19').replace('body', 'changed body')));
  assert.equal(eligible.withoutStamps('{\n  "version": "3.21.0",\n}'), eligible.withoutStamps('{\n  "version": "3.22.0",\n}'));
  assert.equal(eligible.withoutStamps("const BRIDGE_VERSION = '3.21.0';\n"), eligible.withoutStamps("const BRIDGE_VERSION = '3.22.0';\n"));
  assert.notEqual(eligible.withoutStamps("const BRIDGE_VERSION = '3.21.0';\nhook();\n"), eligible.withoutStamps("const BRIDGE_VERSION = '3.22.0';\nother();\n"));
});

test('the source-watch notice report never merges on the standing answer', () => {
  // The path the notifier writes, read from the notifier itself so a move cannot leave the list behind.
  const { report } = require('../scripts/check-project-source-updates.cjs').parseArgs([]);
  const result = eligible.eligibility({ files: [report], toolkit: true });
  assert.equal(result.eligible, false, report);
  assert.match(result.reasons[0].why, /source-watch notice report/);
});

test('a controller takeover playbook-only change waits for typed merge as controller rules', () => {
  const file = 'repo/docs/agent-playbooks/controller-takeover.md';
  for (const sectionChanged of [[], [file]]) {
    assert.deepEqual(eligible.eligibility({ files: [file], toolkit: true, sectionChanged }), {
      eligible: false, reasons: [{ path: file, why: 'the controller rules' }],
    });
  }
  assert.deepEqual(eligible.eligibility({ files: ['repo/docs/agent-playbooks/INDEX.md'], toolkit: true }), {
    eligible: true, reasons: [],
  });
});

test('every script run by a host hook manifest, including Windows launchers, waits for typed merge', () => {
  const root = path.join(__dirname, '..', '..');
  const { renderInstalledWindowsHooks } = require('../scripts/setup-codex-toolkit-plugin.cjs');
  const manifests = [
    'repo/contracts/toolkit-local-bridge/claude-plugin/hooks/hooks.json',
    'repo/contracts/toolkit-local-bridge/codex-plugin/hooks/hooks.json',
    ...['hooks/hooks.json', '.claude-plugin/hooks/hooks.json', '.codex-plugin/hooks/hooks.json']
      .filter(file => fs.existsSync(path.join(root, file))),
  ];
  for (const manifest of manifests) {
    const scripts = new Set();
    function visit(value) {
      if (!value || typeof value !== 'object') return;
      for (const [key, entry] of Object.entries(value)) {
        if ((key === 'command' || key === 'commandWindows') && typeof entry === 'string') {
          const matches = [...entry.replace(/\\/g, '/').matchAll(/\$\{(?:CLAUDE_PLUGIN_ROOT|PLUGIN_ROOT)\}\/([A-Za-z0-9_./-]+)/g)];
          assert.ok(matches.length > 0, `${manifest}: ${key} must name a plugin script to check`);
          for (const match of matches) scripts.add(match[1]);
        } else visit(entry);
      }
    }
    const hooks = JSON.parse(fs.readFileSync(path.join(root, manifest), 'utf8'));
    // Check the actual commandWindows entries that setup adds to the installed Codex copy too.
    visit(manifest.includes('codex-plugin/') ? renderInstalledWindowsHooks(hooks, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe') : hooks);
    assert.ok(scripts.size > 0, `${manifest}: hook scripts must be checked`);
    for (const file of scripts) {
      for (const toolkit of [false, true]) {
        assert.equal(eligible.eligibility({ files: [file], toolkit }).eligible, false, `${manifest}: ${file} must require typed merge (toolkit=${toolkit})`);
      }
    }
  }
});

test('a section runs from its heading to the next heading of the same or a higher level', () => {
  const text = '# Skill\n\n## Approvals\n- ask first\n### Detail\n- more\n## Live systems\n- other\n';
  assert.equal(eligible.sectionOf(text, '## Approvals'), '## Approvals\n- ask first\n### Detail\n- more');
  assert.equal(eligible.sectionOf(text.replace(/\n/g, '\r\n'), '## Approvals'), '## Approvals\n- ask first\n### Detail\n- more', 'CRLF reads the same');
  assert.equal(eligible.sectionOf('## Approvals\nlast\n', '## Approvals'), '## Approvals\nlast\n');
  assert.equal(eligible.sectionOf(text, '## Missing'), null);
});

test('nothing in the repository still uses the old label, its workflow or its status', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'toolkit-auto-merge-eligible.cjs'), 'utf8');
  // Node's own modules and the one reader of what GitHub draws of a page, which every reader of rows and UAT lines
  // shares, plus reads inside a try: the readiness hold read by the full check only, the
  // release and read limit a min_toolkit raise is checked against (the managed checkout's release
  // found through the user-state module), and the hook load graph. A copy without those modules still
  // runs; it holds nothing for readiness, a raise keeps the card, without the user-state module the
  // ceiling is this copy's own release, and without the graph reader a Toolkit pull request waits.
  assert.deepEqual([...source.matchAll(/\brequire\s*\(([^)]*)\)/g)].map(match => match[1].trim()), ["'node:fs'", "'node:path'", "'node:child_process'", "'../../skills/github-program-reconciler/scripts/github-page.cjs'", "'./toolkit-version.cjs'", "'./toolkit-governance-binding.cjs'", "'./toolkit-user-state.cjs'", "'./toolkit-hook-graph.cjs'", "'./toolkit-governance-ready.cjs'"], 'it needs nothing but Node\'s own modules, the page reader and the optional reads');
  assert.match(source, /try \{ graphs = require\('\.\/toolkit-hook-graph\.cjs'\); \} catch \{ return \{ eligible: false, reasons: \[\{ path: HOOK_GRAPH, why: 'the hook load graph reader could not load' \}\] \}; \}/, 'a missing graph reader makes the pull request wait');
  assert.match(source, /try \{ managed = version\.readToolkitVersion\(require\('\.\/toolkit-user-state\.cjs'\)\.managedToolkitFile\(.*\); \} catch \{ managed = null; \}/, 'the managed checkout read is optional');
  assert.match(source, /try \{ ready = require\('\.\/toolkit-governance-ready\.cjs'\); \} catch \{ return null; \}/, 'the readiness read is optional');
  assert.match(source, /try \{ version = require\('\.\/toolkit-version\.cjs'\); limit = require\('\.\/toolkit-governance-binding\.cjs'\)\.BINDING_READ_LIMIT; \} catch \{ return null; \}/, 'the raise reads are optional and fail to the card');
  assert.equal(fs.existsSync(path.join(__dirname, '..', '..', '.github', 'workflows', 'auto-merge-eligible.yml')), false, 'the label workflow is gone');
  const old = 'toolkit-owner-merge';
  for (const file of ['repo/scripts/toolkit-auto-merge-eligible.cjs', 'repo/scripts/toolkit-merge-hold.cjs', 'repo/scripts/toolkit-governance-state.cjs',
    'repo/scripts/toolkit-governance-conformance.cjs', 'repo/contracts/agent-rules/gate-rules.md', 'repo/contracts/claude-projects/web-controller-projects/SKILL.md',
    'repo/docs/TOOLKIT-LOCAL-BRIDGE.md', 'repo/ARCHITECTURE.md']) {
    assert.equal(fs.readFileSync(path.join(__dirname, '..', '..', file), 'utf8').includes(old), false, file);
  }
});

test('the CLI reads the diff with git: exit 0 eligible, 1 waits for the owner, 2 unreadable', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-eligible-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const run = args => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  const commit = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
    assert.equal(run(['add', '-A']).status, 0);
    assert.equal(run(['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', file]).status, 0);
    return run(['rev-parse', 'HEAD']).stdout.trim();
  };
  assert.equal(run(['init', '-q', '-b', 'main']).status, 0);
  const base = commit('repo/contracts/agent-rules/global-rules.md', 'rules\n');
  const docs = commit('repo/docs/a.md', 'a\n');
  const hook = commit('hooks/hooks.json', '{}\n');
  const workflow = commit('.github/workflows/ci.yml', 'name: ci\n');
  const bump = commit('repo/contracts/toolkit-local-bridge/version.json', '{"version":"4.0.0"}\n');
  const out = [];
  const io = { cwd: root, stdout: { write: text => out.push(text) }, stderr: { write: text => out.push(text) } };
  assert.equal(eligible.main(['--scope-only', '--base', base, '--head', docs], io), 0);
  assert.match(out.at(-1), /^Scope only: nothing here changes the merge rules\. The UAT verdict was not read, so this grants no merge readiness/);
  assert.equal(eligible.main(['--scope-only', '--base', docs, '--head', hook], io), 1, 'a hook waits for typed merge');
  assert.equal(eligible.main(['--scope-only', '--base', hook, '--head', workflow, '--json'], io), 1);
  assert.deepEqual(JSON.parse(out.at(-1)).reasons, [{ path: '.github/workflows/ci.yml', why: 'a CI workflow' }]);
  assert.equal(eligible.main(['--scope-only', '--base', hook, '--head', workflow], io), 1);
  assert.match(out.at(-1), /^Waits for the owner's typed merge[\s\S]*\.github\/workflows\/ci\.yml: a CI workflow/);
  assert.equal(eligible.main(['--scope-only', '--base', workflow, '--head', bump], io), 0, 'a first version file is no major bump');
  const stamped = commit('repo/CONTROLLER.md', '<!-- AI-AGENT-TOOLKIT:x:BEGIN Y v2 toolkit=3.19.19 sha256=59b80466f009 -->\nrules\n');
  const restamped = commit('repo/CONTROLLER.md', '<!-- AI-AGENT-TOOLKIT:x:BEGIN Y v2 toolkit=3.20.0 sha256=59b80466f009 -->\nrules\n');
  assert.equal(eligible.main(['--scope-only', '--base', stamped, '--head', restamped], io), 0, 'the release bump\'s marker change is eligible');
  const reworded = commit('repo/CONTROLLER.md', '<!-- AI-AGENT-TOOLKIT:x:BEGIN Y v2 toolkit=3.20.0 sha256=59b80466f009 -->\nlooser rules\n');
  assert.equal(eligible.main(['--scope-only', '--base', restamped, '--head', reworded], io), 1, 'a rules change is not');
  assert.equal(eligible.main(['--scope-only', '--base', bump, '--head', stamped], io), 1, 'a new rules file is not stamp-only');
  let previous = reworded;
  for (const file of ['repo/scripts/toolkit-local-bridge.cjs', 'repo/scripts/toolkit-codex-session-start.cjs', 'repo/scripts/toolkit-codex-session-start.ps1']) {
    const head = commit(file, 'hook entrypoint\n');
    assert.equal(eligible.main(['--scope-only', '--base', previous, '--head', head, '--json'], io), 1, `${file} waits for typed merge`);
    assert.deepEqual(JSON.parse(out.at(-1)).reasons, [{ path: file, why: 'a host hook entrypoint' }]);
    previous = head;
  }
  // The Projects controller skill: only its Approvals section counts.
  const skill = 'repo/contracts/claude-projects/web-controller-projects/SKILL.md';
  const skillText = approvals => `# Skill\nVersion: 2026-10-30.2\n\n## Threads\n- threads\n\n## Approvals\n- ${approvals}\n\n## Live systems\n- live\n`;
  const skillBase = commit(skill, skillText('ask first'));
  const otherSection = commit(skill, skillText('ask first').replace('- threads', '- threads, reworded').replace('30.2', '31.1'));
  assert.equal(eligible.main(['--scope-only', '--base', skillBase, '--head', otherSection], io), 0, 'another section of the skill');
  const approvals = commit(skill, skillText('merge whenever'));
  assert.equal(eligible.main(['--scope-only', '--base', otherSection, '--head', approvals, '--json'], io), 1, 'its Approvals section');
  assert.deepEqual(JSON.parse(out.at(-1)).reasons, [{ path: skill, why: 'the Projects controller skill\'s Approvals section' }]);
  const headingGone = commit(skill, skillText('merge whenever').replace('## Approvals', '## Approval'));
  assert.equal(eligible.main(['--scope-only', '--base', approvals, '--head', headingGone], io), 1, 'renaming the heading away counts');
  assert.equal(run(['rm', '-q', 'repo/contracts/agent-rules/global-rules.md']).status, 0);
  assert.equal(run(['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'drop']).status, 0);
  const dropped = run(['rev-parse', 'HEAD']).stdout.trim();
  assert.equal(eligible.main(['--scope-only', '--base', headingGone, '--head', dropped, '--json'], io), 1, 'deleting the marker still gets the Toolkit list');
  assert.deepEqual(JSON.parse(out.at(-1)).reasons, [{ path: 'repo/contracts/agent-rules/global-rules.md', why: 'the agent rules on merging' }]);
  assert.equal(eligible.main(['--scope-only', '--base', 'nope', '--head', hook], io), 2);
  assert.equal(eligible.main(['--scope-only', '--base', 'f'.repeat(40), '--head', hook], io), 2);
  assert.equal(eligible.main(['--scope-only', '--head', hook], io), 2);
  assert.equal(eligible.main(['--base', base, '--head', docs], io), 2, 'neither a body nor --scope-only: no readiness claim');
  assert.match(out.at(-1), /--body-file/);
  // The merge hold reads the base from this folder's copy of the remote's default branch.
  assert.equal(run(['update-ref', 'refs/remotes/origin/main', docs]).status, 0);
  assert.equal(eligible.commitOf(root, 'refs/remotes/origin/main'), docs);
  assert.equal(eligible.commitOf(root, 'refs/remotes/origin/missing'), null);
  assert.equal(eligible.commitOf(root, '--all'), null, 'an option is never a ref');
  assert.equal(eligible.commitOf(root, 'HEAD; rm -rf /'), null);
});

// ---------------------------------------------------------------------------------------------
// The hook load graph (G0 plan for #1807, S1 invariant model): a pull request that changes any file a
// host hook entry loads (statically, by a declared dynamic load, through the bridge, or as a node
// child process) at either end waits for the owner, like the entry itself; a graph that cannot be
// followed waits too (naming why, in place of the chains it could not find); a stamp-only change
// and a file no hook reaches stay eligible.

// A git repository a test writes commits into.
function gitRepo(t, name) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `toolkit-eligible-${name}-`));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const run = args => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
    return result.stdout.trim();
  };
  run(['init', '-q', '-b', 'main']);
  return {
    root,
    // Writes `files` (null deletes one) and commits; returns the commit id.
    commit(files, message = 'change') {
      for (const [rel, text] of Object.entries(files)) {
        const target = path.join(root, ...rel.split('/'));
        if (text === null) { fs.rmSync(target, { force: true }); continue; }
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, text);
      }
      run(['add', '-A']);
      run(['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', message]);
      return run(['rev-parse', 'HEAD']);
    },
    reset(commit) { run(['reset', '-q', '--hard', commit]); },
  };
}

const HOOK_SCOPE = 'repo/contracts/hooks/hook-scope.json';
const scopeFile = (extra = {}) => `${JSON.stringify({
  schema: 'toolkit-hook-scope/v1',
  hook_files: { claude: ['.claude-plugin/hooks/hooks.json'] },
  dynamic_requires: [{ file: 'repo/scripts/dyn.cjs', count: 1, loads: ['repo/scripts/dyn-target.cjs'], reason: 'Loads the module it is given.' }],
  dynamic_spawns: [],
  ...extra,
}, null, 2)}\n`;
// A small Toolkit repository: hook -> a -> b, a requires data.json and starts node child processes
// (child.cjs through spawnSync, helper-child.cjs through its own launch helper, node-child.cjs as
// 'node', worker.cjs as a worker thread), hook -> dyn, which loads dyn-target through a declared
// dynamic require. c.cjs and unrelated.cjs are reached by nothing.
const GRAPH_FILES = Object.freeze({
  'repo/contracts/agent-rules/global-rules.md': 'rules\n',
  [HOOK_SCOPE]: scopeFile(),
  '.claude-plugin/hooks/hooks.json': `${JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/repo/scripts/toolkit-x-hook.cjs"' }] }] } })}\n`,
  'repo/scripts/toolkit-x-hook.cjs': "'use strict';\nrequire('./a.cjs');\nrequire('./dyn.cjs');\n",
  'repo/scripts/a.cjs': [
    "'use strict';",
    "const path = require('node:path');",
    "const { spawnSync } = require('node:child_process');",
    "const { Worker } = require('node:worker_threads');",
    "require('./b.cjs');",
    "require('../contracts/data.json');",
    "const CHILD = path.join(__dirname, 'child.cjs');",
    "const run = (program, args) => spawnSync(program, args, { windowsHide: true });",
    'module.exports = () => [',
    "  spawnSync(process.execPath, [CHILD, '--check'], { windowsHide: true }),",
    "  run(process.execPath, ['--no-warnings', path.join(__dirname, 'helper-child.cjs')]),",
    "  run('node', [path.join(__dirname, 'node-child.cjs')]),",
    "  new Worker(path.join(__dirname, 'worker.cjs')),",
    '];',
    '',
  ].join('\n'),
  'repo/scripts/helper-child.cjs': "'use strict';\n",
  'repo/scripts/node-child.cjs': "'use strict';\n",
  'repo/scripts/worker.cjs': "'use strict';\n",
  'repo/scripts/b.cjs': "'use strict';\nconst BRIDGE_VERSION = '1.0.0';\nmodule.exports = { BRIDGE_VERSION };\n",
  'repo/scripts/dyn.cjs': "'use strict';\nmodule.exports = file => require(file);\n",
  'repo/scripts/dyn-target.cjs': "'use strict';\n",
  'repo/scripts/child.cjs': "'use strict';\nconsole.log('child');\n",
  'repo/contracts/data.json': '{ "rule": 1 }\n',
  'repo/scripts/c.cjs': "'use strict';\nmodule.exports = 1;\n",
  'repo/scripts/unrelated.cjs': "'use strict';\n",
});
const edit = (rel, change) => change(GRAPH_FILES[rel]);
const graphWhy = /^a module a host hook loads or starts \((.+)\)$/;

// [row, the head's changes, expected { eligible, reasons: [[path, why pattern]] }]
const GRAPH_ROWS = [
  ['a module two requires deep (hook -> a -> b)', { 'repo/scripts/b.cjs': edit('repo/scripts/b.cjs', text => `${text}module.exports.loose = true;\n`) },
    { eligible: false, reasons: [['repo/scripts/b.cjs', /^a module a host hook loads or starts \(toolkit-x-hook\.cjs -> a\.cjs -> b\.cjs\)$/]] }],
  ['a module first required at the head, and the require that adds it', { 'repo/scripts/a.cjs': edit('repo/scripts/a.cjs', text => text.replace("require('./b.cjs');", "require('./b.cjs');\nrequire('./c.cjs');")), 'repo/scripts/c.cjs': "'use strict';\nmodule.exports = 2;\n" },
    { eligible: false, reasons: [['repo/scripts/a.cjs', graphWhy], ['repo/scripts/c.cjs', /a\.cjs -> c\.cjs\)$/]] }],
  ['a module whose require the head removes (reached at the base only)', { 'repo/scripts/a.cjs': edit('repo/scripts/a.cjs', text => text.replace("require('./b.cjs');\n", '')), 'repo/scripts/b.cjs': "'use strict';\nmodule.exports = { loose: true };\n" },
    { eligible: false, reasons: [['repo/scripts/a.cjs', graphWhy], ['repo/scripts/b.cjs', /a\.cjs -> b\.cjs\)$/]] }],
  ['a JSON data file a reached module requires', { 'repo/contracts/data.json': '{ "rule": 0 }\n' },
    { eligible: false, reasons: [['repo/contracts/data.json', /a\.cjs -> data\.json\)$/]] }],
  ['a file a declared dynamic require loads', { 'repo/scripts/dyn-target.cjs': "'use strict';\nmodule.exports = 'loose';\n" },
    { eligible: false, reasons: [['repo/scripts/dyn-target.cjs', /dyn\.cjs -> dyn-target\.cjs\)$/]] }],
  ['a script a reached module starts as a node child process', { 'repo/scripts/child.cjs': "'use strict';\nconsole.log('loose');\n" },
    { eligible: false, reasons: [['repo/scripts/child.cjs', /toolkit-x-hook\.cjs -> a\.cjs -> child\.cjs\)$/]] }],
  ['a script a reached module starts through its own launch helper', { 'repo/scripts/helper-child.cjs': "'use strict';\nconsole.log('loose');\n" },
    { eligible: false, reasons: [['repo/scripts/helper-child.cjs', /a\.cjs -> helper-child\.cjs\)$/]] }],
  ['a script a reached module starts as node by name', { 'repo/scripts/node-child.cjs': "'use strict';\nconsole.log('loose');\n" },
    { eligible: false, reasons: [['repo/scripts/node-child.cjs', /a\.cjs -> node-child\.cjs\)$/]] }],
  ['a script a reached module starts as a worker thread', { 'repo/scripts/worker.cjs': "'use strict';\nconsole.log('loose');\n" },
    { eligible: false, reasons: [['repo/scripts/worker.cjs', /a\.cjs -> worker\.cjs\)$/]] }],
  ['process.execPath held in an undeclared launch spec', { 'repo/scripts/b.cjs': edit('repo/scripts/b.cjs', text => `${text}module.exports.launch = { command: process.execPath };\n`) },
    { eligible: false, reasons: [['repo/scripts/b.cjs', /^the hook load graph could not be followed: repo\/scripts\/b\.cjs: process\.execPath held as a value .*dynamic_spawns does not declare it$/]] }],
  ['an undeclared shell command line that starts node', { 'repo/scripts/b.cjs': edit('repo/scripts/b.cjs', text => `${text}module.exports.run = () => require('node:child_process').execSync('node tool.cjs');\n`) },
    { eligible: false, reasons: [['repo/scripts/b.cjs', /^the hook load graph could not be followed: .*execSync\('node tool\.cjs.*shell command line.*dynamic_spawns does not declare it$/]] }],
  ['a reached module that only reads the folder node runs from (no launch)', { 'repo/scripts/b.cjs': edit('repo/scripts/b.cjs', text => `${text}module.exports.home = require('node:path').dirname(process.execPath);\n`) },
    { eligible: false, reasons: [['repo/scripts/b.cjs', /^a module a host hook loads or starts \(toolkit-x-hook\.cjs -> a\.cjs -> b\.cjs\)$/]] }],
  ['an undeclared require the walker cannot follow, added at the head', { 'repo/scripts/b.cjs': edit('repo/scripts/b.cjs', text => `${text}const name = process.argv[2];\nrequire(name);\n`) },
    { eligible: false, reasons: [['repo/scripts/b.cjs', /^the hook load graph could not be followed: repo\/scripts\/b\.cjs: require\(name\).* dynamic_requires does not declare it$/]] }],
  ['an undeclared node child process the walker cannot follow', { 'repo/scripts/b.cjs': edit('repo/scripts/b.cjs', text => `${text}const script = process.argv[2];\nrequire('node:child_process').spawnSync(process.execPath, [script]);\n`) },
    { eligible: false, reasons: [['repo/scripts/b.cjs', /^the hook load graph could not be followed: .*names no script the check can follow.*dynamic_spawns/]] }],
  ['the hook scope file deleted', { [HOOK_SCOPE]: null },
    { eligible: false, reasons: [[HOOK_SCOPE, /^the hook scope file/], [HOOK_SCOPE, /^the hook load graph could not be followed: .* is missing at one end/]] }],
  ['the hook scope file made unreadable', { [HOOK_SCOPE]: '{ not json\n' },
    { eligible: false, reasons: [[HOOK_SCOPE, /^the hook scope file/], [HOOK_SCOPE, /^the hook load graph could not be followed: .* is not readable JSON$/]] }],
  ['a reached module missing at the head', { 'repo/scripts/dyn-target.cjs': null },
    { eligible: false, reasons: [['repo/scripts/dyn-target.cjs', /could not be followed: .*dyn-target\.cjs.* is missing$/]] }],
  ['a stamp-only change in a reached module', { 'repo/scripts/b.cjs': edit('repo/scripts/b.cjs', text => text.replace("'1.0.0'", "'1.0.1'")) },
    { eligible: true, reasons: [] }],
  ['a reached module nested too deep to check', { 'repo/scripts/b.cjs': `'use strict';\nmodule.exports = ${'{ a: '.repeat(50000)}{ execArgv: x }${' }'.repeat(50000)};\n` },
    { eligible: false, reasons: [['repo/scripts/b.cjs', /^the hook load graph could not be followed: repo\/scripts\/b\.cjs is nested too deep to check$/]] }],
  ['a file no hook reaches', { 'repo/scripts/unrelated.cjs': "'use strict';\nmodule.exports = 'changed';\n", 'repo/docs/x.md': 'docs\n' },
    { eligible: true, reasons: [] }],
];

test('the hook load graph: every row of the S1 closure matrix', async t => {
  const repo = gitRepo(t, 'graph');
  const base = repo.commit(GRAPH_FILES, 'base');
  for (const [row, change, expected] of GRAPH_ROWS) {
    await t.test(row, () => {
      repo.reset(base);
      const head = repo.commit(change, row);
      const verdict = eligible.eligibilityOf(repo.root, base, head);
      assert.equal(verdict.eligible, expected.eligible, JSON.stringify(verdict.reasons));
      assert.equal(verdict.reasons.length, expected.reasons.length, JSON.stringify(verdict.reasons));
      expected.reasons.forEach(([file, why], index) => {
        assert.equal(verdict.reasons[index].path, file, `reason ${index}`);
        assert.match(verdict.reasons[index].why, why, `reason ${index}`);
      });
    });
  }
});

// Launch and load forms past the plain ones (second review of the hook load graph): a module the
// hook reaches (forms.cjs) loads or starts a target in one of them; the pull request changes only that
// target, so it waits for the owner, or the walk cannot follow the form and the scope waits closed.
const FORMS_HOOK = "'use strict';\nrequire('./a.cjs');\nrequire('./dyn.cjs');\nrequire('./forms.cjs');\n";
const FORMS = "'use strict';\nconst path = require('node:path');\nconst cp = require('node:child_process');\n";
const SPAWN_SITE = 'spawnSync(process.execPath, [other]) names no script the check can follow';
const FORM_ROWS = [
  ['a module loaded with import()', { 'repo/scripts/forms.cjs': `${FORMS}module.exports = () => import('./target.cjs');\n` },
    /^a module a host hook loads or starts \(toolkit-x-hook\.cjs -> forms\.cjs -> target\.cjs\)$/],
  ['a module loaded with module.require()', { 'repo/scripts/forms.cjs': `${FORMS}module.exports = () => module.require('./target.cjs');\n` },
    /forms\.cjs -> target\.cjs\)$/],
  ['the second script of one launch list', { 'repo/scripts/forms.cjs': `${FORMS}module.exports = () => cp.spawnSync(process.execPath, ['-r', path.join(__dirname, 'a.cjs'), path.join(__dirname, 'target.cjs')]);\n` },
    /forms\.cjs -> target\.cjs\)$/],
  ['a script started through an aliased fork', { 'repo/scripts/forms.cjs': `${FORMS}const { fork: start } = require('node:child_process');\nmodule.exports = () => start(path.join(__dirname, 'target.cjs'));\n` },
    /forms\.cjs -> target\.cjs\)$/],
  ['a script started with node named by a const', { 'repo/scripts/forms.cjs': `${FORMS}const NODE = 'node';\nmodule.exports = () => cp.spawnSync(NODE, [path.join(__dirname, 'target.cjs')]);\n` },
    /forms\.cjs -> target\.cjs\)$/],
  ['a launch through a parameter that shadows a file const', { 'repo/scripts/forms.cjs': `${FORMS}const script = path.join(__dirname, 'a.cjs');\nfunction runNode(script) { return cp.spawnSync(process.execPath, [script]); }\nmodule.exports = () => runNode(path.join(__dirname, 'target.cjs'));\n` },
    /^the hook load graph could not be followed: repo\/scripts\/forms\.cjs: spawnSync\(process\.execPath, \[script\]\) names no script/],
  ['a class that extends a required module', { 'repo/scripts/forms.cjs': `${FORMS}module.exports = class Tool extends require('./target.cjs') {};\n` },
    /forms\.cjs -> target\.cjs\)$/],
  ["a script started with require('node:process').execPath", { 'repo/scripts/forms.cjs': `${FORMS}module.exports = () => cp.spawnSync(require('node:process').execPath, [path.join(__dirname, 'target.cjs')]);\n` },
    /forms\.cjs -> target\.cjs\)$/],
  ['a launch through a parameter of a method named by a string', { 'repo/scripts/forms.cjs': `${FORMS}const script = path.join(__dirname, 'a.cjs');\nmodule.exports = { 'run'(script) { return cp.spawnSync(process.execPath, [script]); } };\n` },
    /^the hook load graph could not be followed: repo\/scripts\/forms\.cjs: spawnSync\(process\.execPath, \[script\]\) names no script/],
  ['a declared launch site swapped for another (same count)', {
    'repo/scripts/forms.cjs': `${FORMS}module.exports = other => cp.spawnSync(process.execPath, [other]);\n`,
    [HOOK_SCOPE]: scopeFile({ dynamic_spawns: [{ file: 'repo/scripts/forms.cjs', count: 1, sites: ['spawnSync(process.execPath, [script]) names no script the check can follow'], loads: [], reason: 'Starts the script it is given.' }] }),
  }, /^the hook load graph could not be followed: repo\/scripts\/forms\.cjs: .*declares spawnSync\(process\.execPath, \[script\]\).*but the check finds spawnSync\(process\.execPath, \[other\]\)/],
];

test('the hook load graph follows or fails closed on every launch and load form, so a target-only change waits', async t => {
  const repo = gitRepo(t, 'forms');
  for (const [row, files, why] of FORM_ROWS) {
    await t.test(row, () => {
      const base = repo.commit({ ...GRAPH_FILES, 'repo/scripts/toolkit-x-hook.cjs': FORMS_HOOK, 'repo/scripts/target.cjs': "'use strict';\n", ...files }, `base: ${row}`);
      const head = repo.commit({ 'repo/scripts/target.cjs': "'use strict';\nmodule.exports = 'loose';\n" }, row);
      const verdict = eligible.eligibilityOf(repo.root, base, head);
      assert.equal(verdict.eligible, false, JSON.stringify(verdict.reasons));
      assert.equal(verdict.reasons.length, 1, JSON.stringify(verdict.reasons));
      assert.match(verdict.reasons[0].why, why);
    });
  }
  // Controls: a declaration that names its site, and one from an older merge base that gives only
  // the count (a commit from before sites), both let a change to a file no hook reaches through.
  for (const [row, declaration] of [['sites that match', { sites: [SPAWN_SITE] }], ['an older count-only declaration', {}]]) {
    await t.test(`a declared launch with ${row}`, () => {
      const scope = scopeFile({ dynamic_spawns: [{ file: 'repo/scripts/forms.cjs', count: 1, ...declaration, loads: [], reason: 'Starts the script it is given.' }] });
      const base = repo.commit({ ...GRAPH_FILES, [HOOK_SCOPE]: scope, 'repo/scripts/toolkit-x-hook.cjs': FORMS_HOOK, 'repo/scripts/forms.cjs': `${FORMS}module.exports = other => cp.spawnSync(process.execPath, [other]);\n` }, `base: ${row}`);
      const head = repo.commit({ 'repo/scripts/unrelated.cjs': "'use strict';\nmodule.exports = 'changed';\n" }, row);
      assert.deepEqual(eligible.eligibilityOf(repo.root, base, head), { eligible: true, reasons: [] });
    });
  }
});

// A pull request behind its base branch changes only a module the base tip has since started loading
// from a hook: the graph is walked at the base tip too, so it waits; a docs change on the same behind
// branch stays eligible.
test('the hook load graph is walked at the base tip too, so a pull request behind its base still waits', t => {
  const repo = gitRepo(t, 'behind');
  const start = repo.commit(GRAPH_FILES, 'base');
  const tip = repo.commit({ 'repo/scripts/a.cjs': edit('repo/scripts/a.cjs', text => text.replace("require('./b.cjs');", "require('./b.cjs');\nrequire('./c.cjs');")) }, 'the base starts loading c');
  repo.reset(start);
  const head = repo.commit({ 'repo/scripts/c.cjs': "'use strict';\nmodule.exports = 2;\n" }, 'behind');
  const verdict = eligible.eligibilityOf(repo.root, tip, head);
  assert.equal(verdict.eligible, false, JSON.stringify(verdict.reasons));
  assert.equal(verdict.reasons.length, 1, JSON.stringify(verdict.reasons));
  assert.equal(verdict.reasons[0].path, 'repo/scripts/c.cjs');
  assert.match(verdict.reasons[0].why, /^a module a host hook loads or starts \(toolkit-x-hook\.cjs -> a\.cjs -> c\.cjs\)$/);
  repo.reset(start);
  const docs = repo.commit({ 'repo/docs/x.md': 'docs\n' }, 'docs');
  assert.deepEqual(eligible.eligibilityOf(repo.root, tip, docs), { eligible: true, reasons: [] });
});

test('the hook load graph fails closed when its walk runs out of time, and the merge hold\'s scope passes its deadline on', t => {
  const repo = gitRepo(t, 'deadline');
  const base = repo.commit(GRAPH_FILES, 'base');
  const head = repo.commit({ 'repo/docs/x.md': 'docs\n' }, 'docs');
  assert.deepEqual(eligible.eligibilityOf(repo.root, base, head), { eligible: true, reasons: [] }, 'in time, a docs change is eligible');
  // The deadline is on the merge hold's clock (performance.now()); a minute left is in time.
  assert.deepEqual(eligible.eligibilityOf(repo.root, base, head, { deadline: globalThis.performance.now() + 60000 }), { eligible: true, reasons: [] }, 'a deadline on the merge hold\'s clock');
  const late = eligible.eligibilityOf(repo.root, base, head, { deadline: globalThis.performance.now() - 1 });
  assert.equal(late.eligible, false);
  assert.deepEqual(late.reasons, [{ path: HOOK_SCOPE, why: 'the hook load graph could not be followed: it ran out of time' }]);
  // The merge hold's standing route reads the scope through scopeWithProof with the hook call's deadline.
  const proved = require('../scripts/toolkit-copies-proof.cjs').scopeWithProof(repo.root, base, head, { deadline: globalThis.performance.now() - 1 });
  assert.equal(proved.eligible, false, 'past the deadline the standing route waits for the owner');
  assert.match(proved.reasons[0].why, /ran out of time/);
});

// A data file a module a hook reaches reads with a file read (declared in the scope file's data_reads)
// steers that hook like a module does, so a change to it waits for the owner; an item marked ordinary
// (release notes and the like) stays eligible.
test('a data file declared in data_reads waits for the owner, unless it is ordinary', t => {
  const repo = gitRepo(t, 'data-reads');
  const reader = "'use strict';\nconst fs = require('node:fs');\nconst path = require('node:path');\nmodule.exports = () => [fs.readFileSync(path.join(__dirname, '..', 'contracts', 'steer.json')), fs.readFileSync(path.join(__dirname, '..', 'docs', 'CHANGELOG.md'))];\n";
  const reads = [
    { file: 'repo/contracts/steer.json', readers: ['repo/scripts/b.cjs'], reason: 'Steers the hook.' },
    { file: 'repo/docs/CHANGELOG.md', readers: ['repo/scripts/b.cjs'], ordinary: true, reason: 'Release notes the hook only shows.' },
  ];
  const base = repo.commit({ ...GRAPH_FILES, [HOOK_SCOPE]: scopeFile({ data_reads: reads }), 'repo/scripts/b.cjs': reader, 'repo/contracts/steer.json': '{ "route": 1 }\n', 'repo/docs/CHANGELOG.md': '# Changelog\n' }, 'base');
  const steer = repo.commit({ 'repo/contracts/steer.json': '{ "route": 2 }\n' }, 'steer');
  assert.deepEqual(eligible.eligibilityOf(repo.root, base, steer), { eligible: false, reasons: [{ path: 'repo/contracts/steer.json', why: 'a data file a host hook module reads (toolkit-x-hook.cjs -> a.cjs -> b.cjs -> steer.json)' }] });
  repo.reset(base);
  const notes = repo.commit({ 'repo/docs/CHANGELOG.md': '# Changelog\n\n- more\n' }, 'notes');
  assert.deepEqual(eligible.eligibilityOf(repo.root, base, notes), { eligible: true, reasons: [] }, 'an ordinary data file stays eligible');
  // Dropping the item in the same pull request still waits: the merge base lists it.
  repo.reset(base);
  const dropped = repo.commit({ [HOOK_SCOPE]: scopeFile({ data_reads: [reads[1]] }), 'repo/contracts/steer.json': '{ "route": 3 }\n' }, 'drop');
  assert.ok(eligible.eligibilityOf(repo.root, base, dropped).reasons.some(reason => reason.path === 'repo/contracts/steer.json' && /a data file a host hook module reads/.test(reason.why)));
  // A list the walk cannot read fails closed.
  repo.reset(base);
  const unreadable = repo.commit({ [HOOK_SCOPE]: scopeFile({ data_reads: [{ readers: ['repo/scripts/b.cjs'] }] }) }, 'unreadable');
  assert.ok(eligible.eligibilityOf(repo.root, base, unreadable).reasons.some(reason => /^the hook load graph could not be followed: .*data_reads/.test(reason.why)));
});

// The merge hold reads the scope inside a hook call, where each git process costs most of the time on
// a busy Windows computer (PR 1871's review: the merge rows that walk the hook graph failed under load):
// one merge base, one tree listing per end and one batch read of every text it compares.
test('the scope read starts at most five git processes, however many files it compares', t => {
  const repo = gitRepo(t, 'processes');
  const start = repo.commit({ ...GRAPH_FILES, 'repo/contracts/toolkit-local-bridge/version.json': '{ "version": "3.0.0" }\n', 'repo/CONTROLLER.md': 'rules\n' }, 'base');
  const tip = repo.commit({ 'repo/docs/y.md': 'tip\n' }, 'the base moves on');
  repo.reset(start);
  const head = repo.commit({
    'repo/scripts/b.cjs': edit('repo/scripts/b.cjs', text => `${text}module.exports.loose = true;\n`),
    'repo/contracts/toolkit-local-bridge/version.json': '{ "version": "4.0.0" }\n',
    'repo/CONTROLLER.md': 'looser rules\n',
    'repo/docs/x.md': 'docs\n',
  }, 'head');
  const { verdict, started } = countedScope(repo.root, tip, head);
  assert.deepEqual(verdict.reasons.map(reason => reason.path), ['repo/CONTROLLER.md', 'repo/scripts/b.cjs', 'repo/contracts/toolkit-local-bridge/version.json']);
  assert.ok(started.length <= 5, `${started.length} git processes: ${started.join(', ')}`);
});

// The scope verdict from base to head, read by freshly loaded modules through a passthrough
// spawnSync that records each git process's subcommand.
function countedScope(cwd, base, head) {
  const childProcess = require('node:child_process');
  const original = childProcess.spawnSync;
  const modules = ['../scripts/toolkit-auto-merge-eligible.cjs', '../scripts/toolkit-hook-graph.cjs'].map(rel => require.resolve(rel));
  const started = [];
  childProcess.spawnSync = function counted(command, args, ...rest) {
    if (command === 'git') started.push(args[0]);
    return original.call(this, command, args, ...rest);
  };
  for (const id of modules) delete require.cache[id];
  try { return { verdict: require('../scripts/toolkit-auto-merge-eligible.cjs').eligibilityOf(cwd, base, head), started }; }
  finally {
    childProcess.spawnSync = original;
    for (const id of modules) delete require.cache[id];
  }
}

test('a repository with no hook scope file keeps the fixed lists only', t => {
  // A governed repository (no Toolkit marker) and a Toolkit history from before the scope file: an
  // ordinary script change is eligible, a hook entry still waits.
  for (const marker of [false, true]) {
    const repo = gitRepo(t, `noscope-${marker}`);
    const files = { 'scripts/lib.cjs': "'use strict';\n", 'repo/scripts/toolkit-x-hook.cjs': "'use strict';\nrequire('./a.cjs');\n", 'repo/scripts/a.cjs': "'use strict';\n" };
    const base = repo.commit(marker ? { ...files, 'repo/contracts/agent-rules/global-rules.md': 'rules\n' } : files, 'base');
    const head = repo.commit({ 'scripts/lib.cjs': "'use strict';\nmodule.exports = 1;\n", 'repo/scripts/a.cjs': "'use strict';\nmodule.exports = 1;\n" });
    assert.deepEqual(eligible.eligibilityOf(repo.root, base, head), { eligible: true, reasons: [] }, `marker ${marker}`);
    const hook = repo.commit({ 'repo/scripts/toolkit-x-hook.cjs': "'use strict';\n" });
    assert.deepEqual(eligible.eligibilityOf(repo.root, head, hook).reasons, [{ path: 'repo/scripts/toolkit-x-hook.cjs', why: 'a host hook entrypoint' }]);
  }
});

// A Toolkit repository holding the real hook files, the real scope file and every file the real hooks
// load or start (as the scope check walks them on this checkout).
function realGraphRepo(t) {
  const root = path.join(__dirname, '..', '..');
  const { TreeReader, ownerReach } = require('../scripts/toolkit-hook-graph.cjs');
  const scope = JSON.parse(fs.readFileSync(path.join(root, ...HOOK_SCOPE.split('/')), 'utf8'));
  const files = new Set(['repo/contracts/agent-rules/global-rules.md', HOOK_SCOPE, ...Object.values(scope.hook_files).flat(), ...ownerReach(new TreeReader(root)).reached.keys()]);
  const repo = gitRepo(t, 'real');
  const base = repo.commit(Object.fromEntries([...files].map(rel => [rel, fs.readFileSync(path.join(root, ...rel.split('/')))])), 'base');
  return { repo, base, read: rel => fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8') };
}

test('on the real hooks, a hook-only module change and a spawned-script change each need the owner', t => {
  const { repo, base, read } = realGraphRepo(t);
  const rows = [
    // Loaded by the hooks (the governance hook and the gate launch hook); on no fixed list.
    ['repo/scripts/toolkit-gate-route.cjs', /^a module a host hook loads or starts \([a-z-]+\.cjs -> (?:[a-z-]+\.cjs -> )*toolkit-gate-route\.cjs\)$/],
    // Started as a node child process by the programme refresh trigger the checkpoint hook loads.
    ['skills/github-program-reconciler/scripts/programme.cjs', /^a module a host hook loads or starts \(.*-hook\.cjs -> .*programme-refresh-trigger\.cjs -> programme\.cjs\)$/],
    // Started by the updater's own launch helper at session start, and a module only it loads.
    ['repo/scripts/toolkit-install-health.cjs', /^a module a host hook loads or starts \(.*toolkit-local-bridge\.cjs -> toolkit-install-health\.cjs\)$/],
    ['repo/scripts/toolkit-env-store.cjs', /^a module a host hook loads or starts \(.*toolkit-install-health\.cjs -> .*toolkit-env-store\.cjs\)$/],
    // Started by the updater's validation after an update.
    ['repo/scripts/validate-toolkit.cjs', /^a module a host hook loads or starts \(.*toolkit-local-bridge\.cjs -> validate-toolkit\.cjs\)$/],
  ];
  for (const [file, why] of rows) {
    const head = repo.commit({ [file]: `${read(file)}\n// a change\n` }, file);
    const verdict = eligible.eligibilityOf(repo.root, base, head);
    assert.equal(verdict.eligible, false, file);
    assert.equal(verdict.reasons.length, 1, JSON.stringify(verdict.reasons));
    assert.equal(verdict.reasons[0].path, file);
    assert.match(verdict.reasons[0].why, why);
    repo.reset(base);
  }
});

// The real hooks reach test helpers and a declared test under repo/tests/, so the one batch read
// takes them too: no level of the walk starts a git process of its own (G2 on PR 2042 counted 7 and 8).
test('on the real hooks, the scope read starts at most five git processes, also behind its base', t => {
  const { repo, base, read } = realGraphRepo(t);
  const tip = repo.commit({ 'repo/docs/y.md': 'tip\n' }, 'the base moves on');
  repo.reset(base);
  const file = 'repo/scripts/toolkit-gate-route.cjs';
  const head = repo.commit({ [file]: `${read(file)}\n// a change\n` }, file);
  for (const [label, from, ends] of [['two ends', base, 4], ['behind its base', tip, 5]]) {
    const { verdict, started } = countedScope(repo.root, from, head);
    assert.deepEqual(verdict.reasons.map(reason => reason.path), [file], label);
    assert.ok(started.length <= ends, `${label}: ${started.length} git processes: ${started.join(', ')}`);
  }
});

// Hostile shapes that, put straight before a good UAT line, leave the line as written: each ends
// with a line break of its own (a lone CR is one, as GitHub reads it), or is the one leading byte order
// mark the reader drops. (The
// bad-bytes case is its text as a UTF-8 read shows it; the CLI rows below refuse its bytes.)
const PREFIX_LEAVES_THE_LINE = ['tag-directive', 'indented-later-document', 'second-document', 'document-end-marker', 'bom-at-start', 'bom-before-tag-directive', 'bad-utf8-bytes', 'long-line', 'space-run', 'space-run-before-comment', 'many-short-lines', 'cr-in-text', 'bom-in-text'];

// The UAT verdict: one hand-written line in the pull request body. One row per closure-matrix row.
const UAT_ROWS = [
  // [name, body, state, problem pattern]
  ['absent', 'Fixes the thing.\n', 'absent', null],
  ['empty body', '', 'absent', /empty/],
  ['blank body', ' \n\n', 'absent', /empty/],
  ['not required', 'Intro\n\nUAT: NOT_REQUIRED (internal check only)\n', 'NOT_REQUIRED', null],
  ['owner test needed', 'UAT: OWNER_TEST_NEEDED (open the report and check the totals)', 'OWNER_TEST_NEEDED', null],
  ['passed', 'UAT: PASSED (owner OK, 11 Nov 2026, https://example.com/thread/1)', 'PASSED', null],
  ['CRLF and trailing spaces', 'Intro\r\nUAT: NOT_REQUIRED (docs only)  \r\nMore\r\n', 'NOT_REQUIRED', null],
  ['reason holding brackets', 'UAT: NOT_REQUIRED (covered by test (a) and test (b))', 'NOT_REQUIRED', null],
  ['no reason', 'UAT: NOT_REQUIRED', 'invalid', /reason/],
  ['empty reason', 'UAT: NOT_REQUIRED ()', 'invalid', /reason/],
  ['blank reason', 'UAT: NOT_REQUIRED (   )', 'invalid', /reason/],
  ['passed with no evidence', 'UAT: PASSED', 'invalid', /reason/],
  ['two lines, same', 'UAT: NOT_REQUIRED (a)\nUAT: NOT_REQUIRED (a)', 'invalid', /more than one/],
  ['two lines, different', 'UAT: NOT_REQUIRED (a)\n\nUAT: OWNER_TEST_NEEDED (b)', 'invalid', /more than one/],
  ['unknown word', 'UAT: SKIP (no need)', 'invalid', /NOT_REQUIRED, OWNER_TEST_NEEDED or PASSED/],
  ['a dash', 'UAT: -', 'invalid', /NOT_REQUIRED, OWNER_TEST_NEEDED or PASSED/],
  ['lower case label', 'uat: NOT_REQUIRED (a)', 'invalid', /start of a line/],
  ['lower case value', 'UAT: not_required (a)', 'invalid', /NOT_REQUIRED, OWNER_TEST_NEEDED or PASSED/],
  ['bulleted', '- UAT: NOT_REQUIRED (a)', 'invalid', /start of a line/],
  ['bold', '**UAT:** NOT_REQUIRED (a)', 'invalid', /start of a line/],
  ['indented', '  UAT: NOT_REQUIRED (a)', 'invalid', /start of a line/],
  ['text after the reason', 'UAT: NOT_REQUIRED (a) and more', 'invalid', /reason/],
  ['a control character in the reason', 'UAT: NOT_REQUIRED (a\u001b[2Kb)', 'invalid', /invisible/],
  ['a tab in the reason', 'UAT: NOT_REQUIRED (a\tb)', 'invalid', /a tab/],
  ['one good line and one near miss', 'UAT: NOT_REQUIRED (a)\n- UAT: PASSED (b)', 'invalid', /more than one/],
  ['only in a code fence', '```\nUAT: NOT_REQUIRED (a)\n```\n', 'absent', null],
  ['only in a tilde fence', '~~~text\nUAT: NOT_REQUIRED (a)\n~~~\n', 'absent', null],
  ['only in an unclosed fence', 'Intro\n```\nUAT: NOT_REQUIRED (a)\n', 'absent', null],
  ['only in a quote', '> UAT: NOT_REQUIRED (a)\n', 'absent', null],
  ['only in an HTML comment', '<!--\nUAT: NOT_REQUIRED (a)\n-->\n', 'absent', null],
  ['only in an unclosed HTML comment', 'Intro\n<!--\nUAT: NOT_REQUIRED (a)\n', 'absent', null],
  // A marker block is read like any other text, so a visible line can never hide in a made-up one.
  ['in a Toolkit marker block', '<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN STATE v2 toolkit=3.60.0 sha256=9557d29730c2 -->\n**Status**\n\nUAT: NOT_REQUIRED (a)\n- UAT: -; review: -\n<!-- AI-AGENT-TOOLKIT:programme-state:END STATE -->\nBody\n', 'NOT_REQUIRED', null],
  ['in an unclosed Toolkit marker block', 'Body\n<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN STATE v2 toolkit=3.60.0 sha256=9557d29730c2 -->\nUAT: NOT_REQUIRED (a)\n', 'NOT_REQUIRED', null],
  ['a made-up marker block around a second line', '<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN STATE v2 toolkit=3.60.0 sha256=9557d29730c2 -->\nUAT: OWNER_TEST_NEEDED (b)\n<!-- AI-AGENT-TOOLKIT:programme-state:END STATE -->\nUAT: NOT_REQUIRED (a)\n', 'invalid', /more than one/],
  ['only the generated status line in a marker block', '<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN STATE v2 toolkit=3.60.0 sha256=9557d29730c2 -->\n- UAT: NOT_REQUIRED; review: PASS\n<!-- AI-AGENT-TOOLKIT:programme-state:END STATE -->\n', 'absent', null],
  ['a generated status line outside a marker block', '- UAT: PASSED; review: PASS\n', 'invalid', /start of a line/],
  ['a marker block then the real line', '<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN STATE v2 toolkit=3.60.0 sha256=9557d29730c2 -->\n- UAT: PASSED; review: PASS\n<!-- AI-AGENT-TOOLKIT:programme-state:END STATE -->\n\nUAT: OWNER_TEST_NEEDED (try the export)\n', 'OWNER_TEST_NEEDED', null],
  ['a fence then the real line', '```\nUAT: PASSED (x)\n```\nUAT: NOT_REQUIRED (docs)\n', 'NOT_REQUIRED', null],
  ['prose that mentions UAT', 'The UAT: line is described in the playbook. Owner UAT is not needed.\n', 'absent', null],
  ['not a string', null, 'absent', null],
  // Dressed lines count as a line, so they are refused and never skipped.
  ['a heading', '## UAT: NOT_REQUIRED (a)', 'invalid', /start of a line/],
  ['a heading beside the real line', '## UAT: OWNER_TEST_NEEDED (b)\n\nUAT: NOT_REQUIRED (a)', 'invalid', /more than one/],
  ['a numbered item', '1. UAT: NOT_REQUIRED (a)', 'invalid', /start of a line/],
  ['italic', '*UAT*: NOT_REQUIRED (a)', 'invalid', /start of a line/],
  ['a bullet in a bullet', '- - UAT: NOT_REQUIRED (a)', 'invalid', /start of a line/],
  ['an example in inline code', 'One of:\n  - `UAT: NOT_REQUIRED (reason)`\n', 'absent', null],
  // Line ends: GitHub ends a line at LF, CRLF and a lone CR.
  ['lone CR line ends', 'Intro\rUAT: NOT_REQUIRED (a)\rMore\r', 'NOT_REQUIRED', null],
  ['a second line after a lone CR', 'UAT: OWNER_TEST_NEEDED (b)\rUAT: NOT_REQUIRED (a)', 'invalid', /more than one/],
  ...[['NEL', 0x85], ['LS', 0x2028], ['PS', 0x2029], ['a vertical tab', 0x0b], ['a form feed', 0x0c]].flatMap(([name, point]) => [
    [`a second line after ${name}`, `UAT: OWNER_TEST_NEEDED (b)${cp(point)}UAT: NOT_REQUIRED (a)`, 'invalid', /more than one/],
    [`a line after ${name}`, `Intro${cp(point)}UAT: NOT_REQUIRED (a)`, 'invalid', /invisible/],
    [`${name} inside the reason`, `UAT: NOT_REQUIRED (a${cp(point)}b)`, 'invalid', /invisible/],
  ]),
  // A byte order mark: one at the very start is dropped, as GitHub and editors do.
  ['a byte order mark, then the line', `${cp(0xfeff)}UAT: NOT_REQUIRED (a)\r\n`, 'NOT_REQUIRED', null],
  ['a byte order mark, an owner test, then a second line', `${cp(0xfeff)}UAT: OWNER_TEST_NEEDED (b)\r\n\r\nUAT: NOT_REQUIRED (a)\r\n`, 'invalid', /more than one/],
  ['a byte order mark alone', cp(0xfeff), 'absent', /empty/],
  ['two byte order marks', `${cp(0xfeff, 0xfeff)}UAT: NOT_REQUIRED (a)`, 'invalid', /invisible/],
  ['a byte order mark on a later line', `Intro\n${cp(0xfeff)}UAT: NOT_REQUIRED (a)`, 'invalid', /invisible/],
  // Invisible characters, other spaces and look-alike letters in or before the word.
  ...[['a zero-width space', 0x200b], ['a zero-width joiner', 0x200d], ['a word joiner', 0x2060], ['a soft hyphen', 0xad], ['a right-to-left mark', 0x200f], ['a right-to-left override', 0x202e], ['a no-break space', 0xa0], ['an em space', 0x2003], ['an ideographic space', 0x3000], ['a tab', 0x09], ['a NUL', 0x00], ['a combining accent', 0x301]].flatMap(([name, point]) => [
    [`${name} before the word`, `${cp(point)}UAT: NOT_REQUIRED (a)`, 'invalid', /invisible|start of a line/],
    [`${name} before a second line`, `${cp(point)}UAT: OWNER_TEST_NEEDED (b)\nUAT: NOT_REQUIRED (a)`, 'invalid', /more than one/],
    [`${name} inside the word`, `UA${cp(point)}T: OWNER_TEST_NEEDED (b)\nUAT: NOT_REQUIRED (a)`, 'invalid', /more than one/],
    [`${name} before the colon`, `UAT${cp(point)}: OWNER_TEST_NEEDED (b)\nUAT: NOT_REQUIRED (a)`, 'invalid', /more than one/],
  ]),
  ['a no-break space after the colon', `UAT:${cp(0xa0)}NOT_REQUIRED (a)`, 'invalid', /invisible/],
  ['a Cyrillic A in the word', `U${cp(0x410)}T: OWNER_TEST_NEEDED (b)\nUAT: NOT_REQUIRED (a)`, 'invalid', /more than one/],
  ['a Greek tau in the word', `UA${cp(0x3a4)}: OWNER_TEST_NEEDED (b)\nUAT: NOT_REQUIRED (a)`, 'invalid', /more than one/],
  ['an Armenian U in the word', `${cp(0x54d)}AT: OWNER_TEST_NEEDED (b)\nUAT: NOT_REQUIRED (a)`, 'invalid', /more than one/],
  ['full-width letters and colon', `${cp(0xff35, 0xff21, 0xff34, 0xff1a)} OWNER_TEST_NEEDED (b)\nUAT: NOT_REQUIRED (a)`, 'invalid', /more than one/],
  ['a full-width colon', `UAT${cp(0xff1a)} OWNER_TEST_NEEDED (b)\nUAT: NOT_REQUIRED (a)`, 'invalid', /more than one/],
  // Fences as GitHub reads them.
  ['a backtick in the fence info is no fence', '``` a`b\nUAT: OWNER_TEST_NEEDED (b)\n', 'OWNER_TEST_NEEDED', null],
  ['a shorter run does not close a fence', '````\nUAT: NOT_REQUIRED (a)\n```\nUAT: NOT_REQUIRED (b)\n', 'absent', null],
  ['a tilde run does not close a backtick fence', '```\nUAT: NOT_REQUIRED (a)\n~~~\nUAT: NOT_REQUIRED (b)\n', 'absent', null],
  ['a fence line with text after the run does not close', '```\nUAT: NOT_REQUIRED (a)\n``` x\nUAT: NOT_REQUIRED (b)\n', 'absent', null],
  ['a fence indented four spaces is no fence', '    ```\nUAT: OWNER_TEST_NEEDED (b)\n', 'OWNER_TEST_NEEDED', null],
  // HTML comments: hidden only when the comment starts a line.
  ['a comment that starts mid-line', 'Text <!--\nUAT: NOT_REQUIRED (a)\n-->\n', 'invalid', /HTML comment/],
  ['a comment that starts mid-line, beside a second line', 'Text <!--\nUAT: OWNER_TEST_NEEDED (b)\n-->\nUAT: NOT_REQUIRED (a)\n', 'invalid', /more than one/],
  ['a comment in indented code', '    <!--\nUAT: NOT_REQUIRED (a)\n-->\n', 'invalid', /HTML comment/],
  ['a comment in a bullet', '- <!--\nUAT: NOT_REQUIRED (a)\n-->\n', 'invalid', /HTML comment/],
  ['a closed mid-line comment, then the line', 'Text <!-- note --> more\nUAT: NOT_REQUIRED (a)\n', 'NOT_REQUIRED', null],
  ['a line after a comment on the same line', '<!-- note -->UAT: NOT_REQUIRED (a)\n', 'invalid', /HTML comment/],
  ['a second line after a comment on the same line', '<!-- note -->UAT: OWNER_TEST_NEEDED (b)\nUAT: NOT_REQUIRED (a)\n', 'invalid', /more than one/],
  ['a second line after the end of a comment', '<!--\nnote\n-->UAT: OWNER_TEST_NEEDED (b)\nUAT: NOT_REQUIRED (a)\n', 'invalid', /more than one/],
  ['a comment reopened after its end', '<!--\n--> <!--\nUAT: NOT_REQUIRED (a)\n-->\n', 'invalid', /HTML comment/],
  ['a comment, then the real line', '<!-- note -->\nUAT: NOT_REQUIRED (a)\n', 'NOT_REQUIRED', null],
];

test('the UAT verdict is exactly one hand-written line; anything else is absent or invalid, never assumed', () => {
  for (const [name, body, state, problem] of UAT_ROWS) {
    const verdict = eligible.uatVerdict(body);
    assert.equal(verdict.state, state, name);
    assert.equal(verdict.ready, state === 'NOT_REQUIRED' || state === 'PASSED', name);
    assert.equal(verdict.mergeable, ['NOT_REQUIRED', 'PASSED', 'OWNER_TEST_NEEDED'].includes(state), name);
    if (problem) assert.match(verdict.problem, problem, name); else assert.equal(verdict.problem, null, name);
  }
  assert.equal(eligible.uatVerdict('UAT: OWNER_TEST_NEEDED (try the export)').detail, 'try the export');
  assert.equal(eligible.uatVerdict(`UAT: NOT_REQUIRED (${'x'.repeat(501)})`).state, 'invalid', 'an over-long reason');
});

test('the UAT reader refuses the shared hostile-input set, with every exception named', () => {
  const ready = text => eligible.uatVerdict(text).ready;
  // A body that must wait (an owner test and a second line), rewritten with every line-break
  // shape, a byte order mark and tab indents: none may read as ready.
  hostile.expectDefaultDeny(assert, ready, hostile.variants('Intro\nUAT: OWNER_TEST_NEEDED (b)\n\nUAT: NOT_REQUIRED (a)\n'));
  hostile.expectDefaultDeny(assert, ready, hostile.variants('Intro\n  UAT: OWNER_TEST_NEEDED (b)\n\nUAT: NOT_REQUIRED (a)\n'));
  // A good body under the same rewrites. The exceptions are the shapes GitHub itself reads as the
  // same body: CRLF and lone CR line ends, one leading byte order mark, and no indent to change.
  hostile.expectDefaultDeny(assert, ready, hostile.variants('Intro\nUAT: NOT_REQUIRED (a)\nMore\n'), { allow: ['crlf', 'cr', 'bom', 'tabs'] });
  // The same with the line first: a leading byte order mark is still the only one dropped.
  hostile.expectDefaultDeny(assert, ready, hostile.variants('UAT: NOT_REQUIRED (a)\nMore\n'), { allow: ['crlf', 'cr', 'bom', 'tabs'] });
  // Every shape in the set as the text between an owner-test line and a second line, glued on
  // and on lines of its own: whatever it is, it never hides the first line. No exceptions.
  assert.ok(hostile.shapes.length > 100);
  hostile.expectDefaultDeny(assert, ready, hostile.shapes.map(shape => ({ id: `glued:${shape.id}`, text: `UAT: OWNER_TEST_NEEDED (b)${shape.text}UAT: NOT_REQUIRED (a)` })));
  hostile.expectDefaultDeny(assert, ready, hostile.shapes.map(shape => ({ id: `between:${shape.id}`, text: `UAT: OWNER_TEST_NEEDED (b)\n${shape.text}\nUAT: NOT_REQUIRED (a)` })));
  // And straight before a good line: only the named shapes leave it readable.
  const prefixed = hostile.shapes.map(shape => ({ id: `prefix:${shape.id}`, text: `${shape.text}UAT: NOT_REQUIRED (a)` }));
  for (const id of PREFIX_LEAVES_THE_LINE) {
    const { text } = hostile.shapes.find(shape => shape.id === id);
    assert.ok(/[\n\r]$/.test(text) || text === cp(0xfeff), `${id} ends its own line or is one byte order mark`);
  }
  hostile.expectDefaultDeny(assert, ready, prefixed, { allow: PREFIX_LEAVES_THE_LINE.map(id => `prefix:${id}`) });
  // Merging on an owner test after the merge widens nothing else: a line that is not a verdict,
  // followed by any shape and a good line, never reads as mergeable.
  const mergeable = text => eligible.uatVerdict(text).mergeable;
  hostile.expectDefaultDeny(assert, mergeable, hostile.variants('Intro\nUAT: SKIP (b)\n\nUAT: NOT_REQUIRED (a)\n'));
  hostile.expectDefaultDeny(assert, mergeable, hostile.shapes.map(shape => ({ id: `glued:${shape.id}`, text: `UAT: SKIP (b)${shape.text}UAT: NOT_REQUIRED (a)` })));
  hostile.expectDefaultDeny(assert, mergeable, hostile.shapes.map(shape => ({ id: `between:${shape.id}`, text: `UAT: SKIP (b)\n${shape.text}\nUAT: OWNER_TEST_NEEDED (a)` })));
  // Large inputs stay linear.
  const builders = {
    'many comment starts': size => `${'<!-- a --> '.repeat(Math.ceil(size / 11))}\nUAT: NOT_REQUIRED (a)`,
    'many dressed lines': size => '- UAT: x\n'.repeat(Math.ceil(size / 9)),
    'a long run of spaces': size => `${' '.repeat(size)}UAT: NOT_REQUIRED (a)`,
    'a long run of bullets': size => `${'- '.repeat(Math.ceil(size / 2))}x`,
    'a long marker-like line': size => `<!-- AI-AGENT-TOOLKIT:${':'.repeat(size)}`,
    'many other breaks': size => cp(0x2028).repeat(size),
    'a long reason': size => `UAT: NOT_REQUIRED (${'('.repeat(size)}`,
    ...Object.fromEntries(hostile.cases(['large-input']).map(shape => [shape.id, shape.build])),
  };
  for (const [name, build] of Object.entries(builders)) {
    const timed = hostile.timing(text => eligible.uatVerdict(text), build, { startSize: 4096, maxSize: 262144, minMs: 5 });
    assert.ok(timed.ok, `${name}: ${timed.message}`);
  }
});

test('the CLI with a pull request body: every waiting reason is named together, and only a ready verdict on an eligible scope exits 0', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-eligible-uat-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const run = args => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  const commit = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
    assert.equal(run(['add', '-A']).status, 0);
    assert.equal(run(['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', file]).status, 0);
    return run(['rev-parse', 'HEAD']).stdout.trim();
  };
  // A consumer repository: no Toolkit layout, only the general list applies.
  assert.equal(run(['init', '-q', '-b', 'main']).status, 0);
  const base = commit('README.md', 'a\n');
  const docs = commit('docs/a.md', 'a\n');
  const workflow = commit('.github/workflows/ci.yml', 'name: ci\n');
  const out = [];
  const io = { cwd: root, stdout: { write: text => out.push(text) }, stderr: { write: text => out.push(text) } };
  const bodies = path.join(root, '.bodies');
  fs.mkdirSync(bodies);
  let count = 0;
  const check = (scope, body, extra = []) => {
    const file = path.join(bodies, `body-${count += 1}.md`);
    fs.writeFileSync(file, body);
    out.length = 0;
    const [from, to] = scope === 'eligible' ? [base, docs] : [docs, workflow];
    return eligible.main(['--base', from, '--head', to, '--body-file', file, ...extra], io);
  };
  const said = () => out.join('');
  // [scope, body, exit, expected text patterns, forbidden text patterns]
  const rows = [
    ['eligible', 'Body\n', 1, [/^Missing UAT verdict/m, /not a question for the owner/], [/typed merge/, /Auto-merge: yes/]],
    ['protected', 'Body\n', 1, [/^Missing UAT verdict/m, /^Waits for the owner's typed merge/m, /ci\.yml: a CI workflow/], [/Auto-merge: yes/]],
    ['eligible', 'UAT: NOT_REQUIRED (docs only)\n', 0, [/^Auto-merge: yes/, /NOT_REQUIRED \(docs only\)/], [/Missing/, /typed merge/]],
    ['protected', 'UAT: NOT_REQUIRED (docs only)\n', 1, [/^Waits for the owner's typed merge/m], [/Missing/, /UAT verdict invalid/, /Owner test after the merge/, /Auto-merge: yes/]],
    ['eligible', 'UAT: NOT_REQUIRED\n', 1, [/^UAT verdict invalid/m, /reason/], [/Auto-merge: yes/, /typed merge/]],
    ['eligible', 'UAT: OWNER_TEST_NEEDED (open the report)\n', 0, [/^Auto-merge: yes/, /OWNER_TEST_NEEDED \(open the report\)/, /Owner test after the merge: open the report/, /records UAT PENDING on every linked issue, kept on Refs and open until their OK/], [/typed merge/, /Missing/]],
    ['protected', 'UAT: OWNER_TEST_NEEDED (open the report)\n', 1, [/^Waits for the owner's typed merge/m, /^Owner test after the merge: open the report/m], [/Auto-merge: yes/]],
    ['eligible', 'UAT: PASSED (owner OK, https://example.com/t/1)\n', 0, [/^Auto-merge: yes/, /PASSED/], []],
    ['eligible', 'UAT: PASSED\n', 1, [/^UAT verdict invalid/m], [/Auto-merge: yes/]],
    ['eligible', 'UAT: NOT_REQUIRED (a)\nUAT: PASSED (b)\n', 1, [/^UAT verdict invalid/m, /more than one/], [/Auto-merge: yes/]],
    ['eligible', 'UAT: SKIP (a)\n', 1, [/^UAT verdict invalid/m], [/Auto-merge: yes/]],
    ['eligible', '```\nUAT: NOT_REQUIRED (a)\n```\n', 1, [/^Missing UAT verdict/m], [/Auto-merge: yes/]],
    ['eligible', '<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN STATE v2 toolkit=3.60.0 sha256=9557d29730c2 -->\n- UAT: NOT_REQUIRED; review: PASS\n<!-- AI-AGENT-TOOLKIT:programme-state:END STATE -->\n', 1, [/^Missing UAT verdict/m], [/Auto-merge: yes/]],
    ['eligible', 'uat: NOT_REQUIRED (a)\n', 1, [/^UAT verdict invalid/m], [/Auto-merge: yes/]],
    ['eligible', 'Intro\r\nUAT: NOT_REQUIRED (a)  \r\n', 0, [/^Auto-merge: yes/], []],
  ];
  for (const [scope, body, exit, wanted, unwanted] of rows) {
    const name = `${scope}: ${JSON.stringify(body)}`;
    assert.equal(check(scope, body), exit, name);
    for (const pattern of wanted) assert.match(said(), pattern, name);
    for (const pattern of unwanted) assert.doesNotMatch(said(), pattern, name);
  }
  // --json carries both halves.
  assert.equal(check('protected', 'Body\n', ['--json']), 1);
  const report = JSON.parse(said());
  assert.equal(report.ready, false);
  assert.equal(report.eligible, false);
  assert.equal(report.uat.state, 'absent');
  assert.deepEqual(report.reasons, [{ path: '.github/workflows/ci.yml', why: 'a CI workflow' }]);
  assert.equal(check('eligible', 'UAT: NOT_REQUIRED (a)\n', ['--json']), 0);
  assert.deepEqual(JSON.parse(said()), { eligible: true, reasons: [], uat: { state: 'NOT_REQUIRED', detail: 'a', problem: null, ready: true, mergeable: true }, ready: true });
  assert.equal(check('eligible', 'UAT: OWNER_TEST_NEEDED (b)\n', ['--json']), 0);
  assert.deepEqual(JSON.parse(said()), { eligible: true, reasons: [], uat: { state: 'OWNER_TEST_NEEDED', detail: 'b', problem: null, ready: false, mergeable: true }, ready: true });
  // The body from standard input.
  out.length = 0;
  assert.equal(eligible.main(['--base', base, '--head', docs, '--body-file', '-'], { ...io, stdin: 'UAT: NOT_REQUIRED (a)\n' }), 0);
  out.length = 0;
  assert.equal(eligible.main(['--base', base, '--head', docs, '--body-file', '-'], { ...io, stdin: '' }), 1, 'an empty body has no verdict');
  // Unreadable inputs make no readiness claim.
  out.length = 0;
  assert.equal(eligible.main(['--base', base, '--head', docs, '--body-file', path.join(bodies, 'missing.md')], io), 2);
  assert.match(said(), /could not be read/);
  fs.writeFileSync(path.join(bodies, 'big.md'), `UAT: NOT_REQUIRED (a)\n${'x'.repeat(512 * 1024)}`);
  out.length = 0;
  assert.equal(eligible.main(['--base', base, '--head', docs, '--body-file', path.join(bodies, 'big.md')], io), 2, 'an over-long body');
  out.length = 0;
  assert.equal(eligible.main(['--base', base, '--head', docs, '--body-file'], io), 2, 'a flag with no value');
  // An empty body says so.
  assert.equal(check('eligible', ''), 1);
  assert.match(said(), /^Missing UAT verdict: the pull request body is empty/);
  // Bodies as Windows saves them, byte for byte. Windows PowerShell 5.1 writes `> file` and
  // Out-File as UTF-16 little-endian with a byte order mark and CRLF; Set-Content -Encoding UTF8
  // and Notepad write UTF-8 with a byte order mark. A saved body is read or refused (exit 2),
  // and is never reported as a missing line or read past its first line.
  const utf16 = (text, big = false) => {
    const bytes = Buffer.from(text, 'utf16le');
    if (big) bytes.swap16();
    return Buffer.concat([Buffer.from(big ? [0xfe, 0xff] : [0xff, 0xfe]), bytes]);
  };
  const utf8Bom = text => Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, 'utf8')]);
  const good = 'UAT: NOT_REQUIRED (docs only)\r\n';
  const two = 'UAT: OWNER_TEST_NEEDED (open the report)\r\n\r\nUAT: NOT_REQUIRED (docs only)\r\n';
  const byteRows = [
    // [name, bytes, exit, expected text patterns]
    ['UTF-16 with a mark, as PowerShell 5.1 redirection saves it', utf16(good), 0, [/^Auto-merge: yes/, /NOT_REQUIRED \(docs only\)/]],
    ['UTF-16 with a mark, text before the line', utf16(`Intro\r\n\r\n${good}`), 0, [/^Auto-merge: yes/]],
    ['UTF-16 with a mark, an owner test', utf16('UAT: OWNER_TEST_NEEDED (open the report)\r\n'), 0, [/^Auto-merge: yes/, /Owner test after the merge: open the report/]],
    ['UTF-16 with a mark, an owner test then a second line', utf16(two), 1, [/^UAT verdict invalid/m, /more than one/]],
    ['UTF-16 with a mark, no line', utf16('Body\r\n'), 1, [/^Missing UAT verdict/m]],
    ['UTF-16 big-endian with a mark', utf16(good, true), 0, [/^Auto-merge: yes/]],
    ['UTF-8 with a mark, the line first', utf8Bom(good), 0, [/^Auto-merge: yes/]],
    ['UTF-8 with a mark, an owner test first then a second line', utf8Bom(two), 1, [/^UAT verdict invalid/m, /more than one/]],
    ['UTF-8 with a mark, an owner test first', utf8Bom('UAT: OWNER_TEST_NEEDED (open the report)\r\nMore\r\n'), 0, [/^Auto-merge: yes/, /Owner test after the merge: open the report/]],
    ['UTF-8 with two marks', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), utf8Bom(good)]), 1, [/^UAT verdict invalid/m, /invisible/]],
    ['UTF-16 with no mark', Buffer.from(good, 'utf16le'), 2, [/could not be read as text/, /UTF-8/]],
    ['UTF-16 with a mark and an odd byte count', Buffer.concat([utf16(good), Buffer.from([0x0a])]), 2, [/could not be read as text/]],
    ['UTF-16 with half a character pair', Buffer.concat([utf16(good), Buffer.from([0x00, 0xd8])]), 2, [/could not be read as text/]],
    ['UTF-16 holding a NUL', utf16(`${good}${cp(0)}`), 2, [/could not be read as text/]],
    ['UTF-32 with a mark', Buffer.concat([Buffer.from([0xff, 0xfe, 0x00, 0x00]), ...[...good].map(char => Buffer.from([char.charCodeAt(0), 0, 0, 0]))]), 2, [/could not be read as text/]],
    ['UTF-32 big-endian with a mark', Buffer.concat([Buffer.from([0x00, 0x00, 0xfe, 0xff]), ...[...good].map(char => Buffer.from([0, 0, 0, char.charCodeAt(0)]))]), 2, [/could not be read as text/]],
    ['bytes that are not UTF-8', Buffer.concat([Buffer.from(good), Buffer.from([0xc3, 0x28])]), 2, [/could not be read as text/]],
    ['Windows-1252 bytes', Buffer.concat([Buffer.from('Caf'), Buffer.from([0xe9, 0x0d, 0x0a]), Buffer.from(good)]), 2, [/could not be read as text/]],
    ['UTF-8 holding a NUL', Buffer.concat([Buffer.from(good), Buffer.from([0x00])]), 2, [/could not be read as text/]],
    ['an empty file', Buffer.alloc(0), 1, [/^Missing UAT verdict: the pull request body is empty/]],
    ['only a UTF-16 mark', Buffer.from([0xff, 0xfe]), 1, [/^Missing UAT verdict: the pull request body is empty/]],
  ];
  for (const [name, bytes, exit, wanted] of byteRows) {
    assert.equal(check('eligible', bytes), exit, name);
    for (const pattern of wanted) assert.match(said(), pattern, name);
    if (exit !== 0) assert.doesNotMatch(said(), /Auto-merge: yes/, name);
    if (exit === 2) assert.doesNotMatch(said(), /Missing UAT verdict/, name);
    // The same bytes through standard input.
    out.length = 0;
    assert.equal(eligible.main(['--base', base, '--head', docs, '--body-file', '-'], { ...io, stdin: bytes }), exit, `${name} (standard input)`);
  }
  // The shared set's byte-level cases, before a good line: never a yes.
  const byteCases = hostile.shapes.filter(shape => shape.bytes);
  assert.ok(byteCases.length >= 3);
  for (const shape of byteCases) {
    assert.notEqual(check('eligible', Buffer.concat([shape.bytes, Buffer.from(good)])), 0, shape.id);
    assert.doesNotMatch(said(), /Auto-merge: yes/, shape.id);
  }
  // A real pipe into the script, as the Windows instructions say to run it.
  const script = path.join(__dirname, '..', 'scripts', 'toolkit-auto-merge-eligible.cjs');
  const piped = input => spawnSync(process.execPath, [script, '--base', base, '--head', docs, '--body-file', '-'], { cwd: root, input, encoding: 'utf8' });
  assert.equal(piped(Buffer.from(good)).status, 0);
  assert.match(piped(utf16(good)).stdout, /^Auto-merge: yes/);
  assert.equal(piped(utf16(two)).status, 1);
  assert.equal(piped(Buffer.from(good, 'utf16le')).status, 2);
  assert.equal(piped(Buffer.alloc(0)).status, 1);
  // --json: "ready" is the answer; the usage text says so.
  out.length = 0;
  assert.equal(eligible.main(['--base', base, '--head', docs], io), 2, 'no mode named');
  assert.match(said(), /"ready" is the answer/);
  out.length = 0;
  assert.equal(eligible.main(['--base', base, '--head', docs, '--body-file', path.join(bodies, 'body-1.md'), '--scope-only'], io), 2, 'both modes at once');
  out.length = 0;
  assert.equal(eligible.main(['--base', 'nope', '--head', docs, '--body-file', path.join(bodies, 'body-3.md')], io), 2, 'unreadable commits');
});

// INT-TK421-1319: with the switch On, a pull request this check accepts lands with no card or question,
// scripted carries of a RISKY change included, and the owner is told after it lands. The rule has one
// home, the gate rules; the other pages point at it and none keeps the old order or the old card.
test('the rules say an eligible pull request lands with no card, with one notice after, and the floor stays', () => {
  const page = rel => fs.readFileSync(path.join(__dirname, '..', '..', ...rel.split('/')), 'utf8').replace(/\r\n/g, '\n');
  const gate = page('repo/contracts/agent-rules/gate-rules.md');
  const on = gate.split('\n').find(line => line.startsWith('- With On, the controller')) || '';
  assert.match(on, /G2 PASS \(or required delta G2, or scripted carry\) is recorded, every required check is green, no other merge is running \(`find`\), no FAIL, disputed verdict or overdue promise is open/);
  assert.match(on, /It runs `gh pr merge N --merge --match-head-commit <full SHA>` with no card or question at any tier outside a train \(the merge hold checks scope first\), then posts one short notice: what landed, its effect, how to undo it\./);
  assert.match(gate, /Those wait for the owner's merge OK \(a proved refresh lands by `--land-refresh`\); no label grants anything\./, 'what the check refuses still waits for the owner');
  assert.match(gate, /RISKY ones keep the card in a train, else follow Task auto-merge\./);
  assert.match(page('repo/docs/agent-playbooks/pr-review-and-ci.md'), /- \*\*Task auto-merge:\*\* with the switch On and an eligible pull request, the merge needs no approval, card or question; one short notice follows it \(gate rules, task auto-merge\)\. Run the check before telling the owner a card will open\./);
  assert.match(page('repo/contracts/claude-projects/web-controller-projects/SKILL.md'), /exit 0 merges with no card, the notice after; scope exit 1 asks by merge card/);
  assert.match(page('repo/contracts/agent-rules/global-rules.md'), /Never merge without the owner's OK on a summary of the merge's external effects; a task auto-merge yes counts/);
  for (const rel of ['repo/contracts/agent-rules/gate-rules.md', 'repo/CONTROLLER.md', 'repo/controller/roles-and-routes.md', 'repo/docs/agent-playbooks/pr-review-and-ci.md', 'repo/docs/changelog.d/README.md', 'repo/contracts/claude-projects/web-controller-projects/SKILL.md', 'repo/scripts/toolkit-merge-train.cjs', 'repo/scripts/refresh-shard-timings.cjs']) {
    assert.doesNotMatch(page(rel), /posts the effects summary as a notice, then runs|RISKY ones keep the merge card\. |merges after the (?:effects )?notice|post the effects notice, then|RISKY, so the owner\\?'s merge card stays|Before (?:each|every) merge\W/, rel);
  }
});

// Owner pick A (row 29): Toolkit releases several times a day, so a programme file pull request whose
// only change is min_toolkit moving up lands under task auto-merge, with one notice after and no merge
// card. The scope check reads the diff: min_toolkit moved up (both ends a plain release number) and the
// rest of the file reads the same. Any other change to the programme file keeps the card. Red on main:
// every programme file change waited.
test('a programme file change that only raises min_toolkit is eligible; any other change to it waits', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-eligible-raise-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const run = args => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  const FILE = '.github/toolkit-programme.json';
  const commitOn = (from, files) => {
    if (from) assert.equal(run(['checkout', '-q', '--detach', from]).status, 0);
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      if (text === null) fs.rmSync(path.join(root, file));
      else fs.writeFileSync(path.join(root, file), text);
    }
    assert.equal(run(['add', '-A']).status, 0);
    assert.equal(run(['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'change']).status, 0);
    return run(['rev-parse', 'HEAD']).stdout.trim();
  };
  const binding = (changes = {}) => {
    const value = { schema: 'toolkit.programme-binding.v2', repository: 'acme/app', governance: 'enabled', min_toolkit: '3.237.0', required_checks: ['validate'],
      task_prs: { auto_merge: 'after-gates', merge_train: 'off' }, ...changes };
    for (const [key, entry] of Object.entries(changes)) if (entry === undefined) delete value[key];
    return `${JSON.stringify(value, null, 2)}\n`;
  };
  assert.equal(run(['init', '-q', '-b', 'main']).status, 0);
  const base = commitOn(null, { 'README.md': 'a\n', [FILE]: binding() });
  const scope = files => eligible.eligibilityOf(root, base, commitOn(base, files));
  const WAITS = [{ path: FILE, why: 'the programme binding' }];

  // A raise, a patch raise read as numbers (3.237.10 is above 3.237.9) and the older file name.
  assert.deepEqual(scope({ [FILE]: binding({ min_toolkit: '3.239.0' }) }), { eligible: true, reasons: [], min_toolkit_raised: [{ path: FILE, from: '3.237.0', to: '3.239.0' }] });
  const patch = commitOn(base, { [FILE]: binding({ min_toolkit: '3.237.9' }) });
  assert.equal(eligible.eligibilityOf(root, patch, commitOn(patch, { [FILE]: binding({ min_toolkit: '3.237.10' }) })).eligible, true, 'versions compare as numbers');
  const OLD = '.github/ai-agent-toolkit-programme.json';
  const old = commitOn(base, { [OLD]: binding() });
  assert.equal(eligible.eligibilityOf(root, old, commitOn(old, { [OLD]: binding({ min_toolkit: '3.238.0' }) })).eligible, true, 'the older file name too');
  // The file is compared as JSON, as every reader reads it: the update may rewrite its layout (one line
  // for required_checks, or the whole file when an edit in place does not read back), so a new layout or
  // member order beside the raise still reads as the same rest of the file.
  assert.equal(scope({ [FILE]: binding({ min_toolkit: '3.238.0' }).replace(/\n {2}/g, '\n    ') }).eligible, true, 'another layout');
  assert.equal(scope({ [FILE]: (({ min_toolkit: _, ...rest }) => `${JSON.stringify({ ...rest, min_toolkit: '3.238.0' })}\n`)(JSON.parse(binding())) }).eligible, true, 'another member order');

  // Everything else to the programme file keeps the card.
  const waits = {
    'a lower min_toolkit': binding({ min_toolkit: '3.236.0' }),
    'the same min_toolkit with another member changed': binding({ required_checks: [] }),
    'a raise beside a task auto-merge change': binding({ min_toolkit: '3.239.0', task_prs: { auto_merge: 'off', merge_train: 'off' } }),
    'a raise beside a new member': binding({ min_toolkit: '3.239.0', dependency_updates: { auto_merge: 'patch-minor' } }),
    'a raise beside a removed member': binding({ min_toolkit: '3.239.0', required_checks: undefined }),
    'min_toolkit removed': binding({ min_toolkit: undefined }),
    'min_toolkit that is not a plain release number': binding({ min_toolkit: '3.239.0-rc.1' }),
    'a file that is not JSON': `${binding({ min_toolkit: '3.239.0' })}}`,
    'a raise beside a nested change': binding({ min_toolkit: '3.239.0', task_prs: { auto_merge: 'after-gates', merge_train: 'on' } }),
  };
  for (const [why, text] of Object.entries(waits)) assert.deepEqual(scope({ [FILE]: text }), { eligible: false, reasons: WAITS }, why);
  assert.deepEqual(scope({ [FILE]: null }), { eligible: false, reasons: WAITS }, 'the file deleted');
  const none = commitOn(base, { [FILE]: binding({ min_toolkit: undefined }) });
  assert.deepEqual(eligible.eligibilityOf(root, none, commitOn(none, { [FILE]: binding() })), { eligible: false, reasons: WAITS }, 'a min_toolkit first set, not moved up');
  // A raise lands with no card only alone: beside any other file, a merge-rule path or an ordinary
  // one, the programme file waits too.
  assert.deepEqual(scope({ [FILE]: binding({ min_toolkit: '3.239.0' }), '.github/workflows/ci.yml': 'name: ci\n' }),
    { eligible: false, reasons: [...WAITS, { path: '.github/workflows/ci.yml', why: 'a CI workflow' }] });
  assert.deepEqual(scope({ [FILE]: binding({ min_toolkit: '3.239.0' }), 'README.md': 'b\n' }), { eligible: false, reasons: WAITS }, 'a raise beside an ordinary file');

  // G2 findings on the first head: the raise read through the parse alone.
  const raise = binding({ min_toolkit: '3.239.0' });
  const twice = (text, member) => text.replace(/\n}\n$/, `,\n  ${member}\n}\n`);
  const nestedTwice = raise.replace('"merge_train": "off"', '"merge_train": "off", "auto_merge": "after-gates"');
  const g2 = {
    // A repeated member carries an older value the parse hides; git merges its text over a later change.
    'a raise that repeats a member': twice(raise, '"required_checks": ["validate"]'),
    'a raise that repeats a nested member': nestedTwice,
    'a raise that repeats a member under an escaped name': twice(raise, '"gover\\u006eance": "enabled"'),
    // Every reader refuses a binding asking for more than its own release, or one over its size limit.
    'a raise above the running Toolkit': binding({ min_toolkit: '999.0.0' }),
    'a raise over the read limit': raise.replace(/\n}\n$/, `${' '.repeat(64 * 1024)}\n}\n`),
  };
  for (const [why, text] of Object.entries(g2)) assert.deepEqual(scope({ [FILE]: text }), { eligible: false, reasons: WAITS }, why);
  assert.deepEqual(eligible.minToolkitRaise(binding(), raise, { running: '3.239.0' }), { from: '3.237.0', to: '3.239.0' }, 'up to the running release');
  assert.equal(eligible.minToolkitRaise(binding(), raise, { running: '3.238.9' }), null, 'one past it');
  assert.notEqual(eligible.minToolkitRaise(binding({ note: 'say \\"a\\": 1, "b"' }), binding({ note: 'say \\"a\\": 1, "b"', min_toolkit: '3.239.0' }), { running: '3.239.0' }), null, 'member-like text inside a string is no member');

  // The CLI says so: a ready raise names the one notice after the merge.
  const out = [];
  const io = { cwd: root, stdout: { write: text => out.push(text) }, stderr: { write: text => out.push(text) } };
  const raised = commitOn(base, { [FILE]: binding({ min_toolkit: '3.239.0' }) });
  assert.equal(eligible.main(['--scope-only', '--base', base, '--head', raised], io), 0);
  assert.equal(eligible.main(['--body-file', '-', '--base', base, '--head', raised], { ...io, stdin: 'Change.\n\nUAT: NOT_REQUIRED (only min_toolkit moves up)\n' }), 0);
  assert.match(out.at(-1), /^Auto-merge: yes\. .* After the merge, tell the owner once that the programme file's min_toolkit moved from 3\.237\.0 to 3\.239\.0\.\n$/);
});

// Row 29, PR 1774 (4 December 2026): the programme file update raising min_toolkit 3.244.0 to 3.245.0
// was refused as a merge-rules change at 1e866be, behind main, from a chat whose Toolkit hooks ran the
// copy the Claude app synced from the account, which trailed the release the updater had raised to.
// The scope reads the diff from the merge base, so a pull request behind main is judged on its own
// change (the first rows pin that). The refusal came from the release ceiling: it was this copy's own
// release, so a copy older than the managed checkout refused every raise the updater made from that
// checkout. The ceiling is now the newest of this copy's release and the managed checkout's (the
// checkout the bridge keeps current, recorded in ~/.ai-agent-toolkit/current/state.json). A raise
// past both still waits. Red on main: the managed checkout's release was never read.
test('a min_toolkit-only pull request behind main lands, up to the managed checkout\'s release', (t) => {
  const version = require('../scripts/toolkit-version.cjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-eligible-behind-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const run = args => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  const FILE = '.github/toolkit-programme.json';
  const WAITS = [{ path: FILE, why: 'the programme binding' }];
  const commitOn = (from, files) => {
    if (from) assert.equal(run(['checkout', '-q', '--detach', from]).status, 0);
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), text);
    }
    assert.equal(run(['add', '-A']).status, 0);
    assert.equal(run(['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'change']).status, 0);
    return run(['rev-parse', 'HEAD']).stdout.trim();
  };
  // PR 1774's own programme file, as it was on main then.
  const binding = min => `${JSON.stringify({ schema: 'toolkit.programme-binding.v2', repository: 'acme/app', governance: 'enabled', min_toolkit: min,
    parents: [{ issue: 421, record_prefix: 'INT-TK421-', writer_prefix: 'INT-TK421-' }], required_checks: ['validate'], task_prs: { auto_merge: 'after-gates', merge_train: 'off' } }, null, 2)}\n`;
  const [major, minor] = version.TOOLKIT_VERSION.split('.');
  const own = version.TOOLKIT_VERSION;
  const next = `${major}.${Number(minor) + 1}.0`;
  const after = `${major}.${Number(minor) + 2}.0`;
  assert.equal(run(['init', '-q', '-b', 'main']).status, 0);
  const fork = commitOn(null, { 'README.md': 'a\n', [FILE]: binding('3.0.0') });
  // The update's two commits (the first raise, then the raise again), with main moving on beside them:
  // a release train's version files and an ordinary file.
  const first = commitOn(fork, { [FILE]: binding('3.0.1') });
  const raisedOwn = commitOn(first, { [FILE]: binding(own) });
  const main = commitOn(fork, { 'README.md': 'b\n', 'repo/contracts/toolkit-local-bridge/version.json': `{ "version": "${own}" }\n` });

  // A fake home with no managed checkout: the ceiling is this copy's release.
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-eligible-home-'));
  t.after(() => fs.rmSync(empty, { recursive: true, force: true }));
  const scope = (base, head, userHome = empty) => eligible.eligibilityOf(root, base, head, { userHome });
  assert.deepEqual(scope(main, raisedOwn), { eligible: true, reasons: [], min_toolkit_raised: [{ path: FILE, from: '3.0.0', to: own }] }, 'behind main, the raise is judged from the merge base');
  assert.deepEqual(scope(fork, raisedOwn), scope(main, raisedOwn), 'behind main or not, the same verdict');
  const raisedNext = commitOn(raisedOwn, { [FILE]: binding(next) });
  assert.deepEqual(scope(main, raisedNext), { eligible: false, reasons: WAITS }, 'past this copy\'s release, with no managed checkout');

  // A managed checkout one release ahead of this copy, as the bridge records it.
  const managed = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-eligible-managed-'));
  t.after(() => fs.rmSync(managed, { recursive: true, force: true }));
  fs.mkdirSync(path.join(managed, 'repo', 'contracts', 'toolkit-local-bridge'), { recursive: true });
  fs.writeFileSync(path.join(managed, 'repo', 'contracts', 'toolkit-local-bridge', 'version.json'), `{ "version": "${next}" }\n`);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-eligible-home-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.mkdirSync(path.join(home, '.ai-agent-toolkit', 'current'), { recursive: true });
  const record = repoPath => fs.writeFileSync(path.join(home, '.ai-agent-toolkit', 'current', 'state.json'), JSON.stringify({ repo_path: repoPath }));
  record(managed.replace(/\\/g, '/'));
  assert.deepEqual(scope(main, raisedNext, home), { eligible: true, reasons: [], min_toolkit_raised: [{ path: FILE, from: '3.0.0', to: next }] }, 'up to the managed checkout\'s release');
  assert.deepEqual(eligible.minToolkitRaise(binding(own), binding(next), { userHome: home }), { from: own, to: next });
  const raisedAfter = commitOn(raisedNext, { [FILE]: binding(after) });
  assert.deepEqual(scope(main, raisedAfter, home), { eligible: false, reasons: WAITS }, 'past both releases');
  // An older managed checkout never lowers the ceiling, and a record that is not a safe path is no
  // managed checkout.
  fs.writeFileSync(path.join(managed, 'repo', 'contracts', 'toolkit-local-bridge', 'version.json'), '{ "version": "1.0.0" }\n');
  assert.equal(scope(main, raisedOwn, home).eligible, true, 'an older managed checkout');
  assert.equal(scope(main, raisedNext, home).eligible, false, 'an older managed checkout');
  fs.writeFileSync(path.join(managed, 'repo', 'contracts', 'toolkit-local-bridge', 'version.json'), `{ "version": "${next}" }\n`);
  record(`${managed.replace(/\\/g, '/')}/../${path.basename(managed)}`);
  assert.equal(scope(main, raisedNext, home).eligible, false, 'a recorded path with .. is not read');
  // `running` names the whole ceiling, as before.
  record(managed.replace(/\\/g, '/'));
  assert.equal(eligible.minToolkitRaise(binding(own), binding(next), { running: own, userHome: home }), null);
});

// Held packages (`dependency_updates.hold` in the programme binding): an update of one waits for the
// owner's merge, as PR 2226 (acorn 8.19.0 to 8.19.2) should have on 21 December 2026; an update of
// any other package stays eligible.
const BINDING = '.github/toolkit-programme.json';
const held = (hold, extra = {}) => `${JSON.stringify({ schema: 'toolkit.programme-binding.v2', repository: 'owner/a', governance: 'enabled', dependency_updates: { auto_merge: 'patch-minor', ...(hold === undefined ? {} : { hold }) }, ...extra }, null, 2)}\n`;
const manifest = ({ acorn = '8.19.0', walk = '8.3.4', pico = '4.0.2' } = {}) => `${JSON.stringify({ name: 'fixture', version: '1.0.0', devDependencies: { acorn, 'acorn-walk': walk, picomatch: pico } }, null, 2)}\n`;
// An npm lock file as npm writes it; `resolved: false` leaves out the download lines, so the package
// name stands only on the entry's key line.
function lock({ acorn = '8.19.0', walk = '8.3.4', pico = '4.0.2' } = {}, { resolved = true } = {}) {
  const entry = (name, version, more = {}) => ({ version, ...(resolved ? { resolved: `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz` } : {}), integrity: `sha512-${name}${version}`, dev: true, ...more });
  return `${JSON.stringify({
    name: 'fixture', version: '1.0.0', lockfileVersion: 3, requires: true,
    packages: {
      '': { name: 'fixture', version: '1.0.0', devDependencies: { acorn, 'acorn-walk': walk, picomatch: pico } },
      'node_modules/acorn': entry('acorn', acorn, { bin: { acorn: 'bin/acorn' }, engines: { node: '>=0.4.0' } }),
      'node_modules/acorn-walk': entry('acorn-walk', walk, { dependencies: { acorn: '^8.11.0' }, engines: { node: '>=0.4.0' } }),
      'node_modules/picomatch': entry('picomatch', pico, { engines: { node: '>=12' } }),
    },
  }, null, 2)}\n`;
}
const npm = (versions, options) => ({ 'package.json': manifest(versions), 'package-lock.json': lock(versions, options) });
const heldReason = (path, names) => ({ path, why: `an update of ${names}, a package the programme binding holds for the owner's merge (dependency_updates.hold)`, held: true });

test('an update of a package the programme binding holds waits for the owner; any other update stays eligible', t => {
  const repo = gitRepo(t, 'held');
  const base = repo.commit({ [BINDING]: held(['acorn']), 'README.md': 'fixture\n', ...npm() }, 'base');
  const scope = (files, from = base, options) => { repo.reset(from); const head = repo.commit(typeof files === 'function' ? files(options) : files, 'head'); return eligible.eligibilityOf(repo.root, from, head); };
  // PR 2226's shape: the manifest and the lock file move acorn, beside a test change.
  assert.deepEqual(scope({ ...npm({ acorn: '8.19.2' }), 'tests/pin.test.cjs': "'8.19.2'\n" }), { eligible: false, reasons: [heldReason('package-lock.json', 'acorn'), heldReason('package.json', 'acorn')] });
  // A lock file with no download lines names acorn only on its entry's key line, above the changed version.
  assert.deepEqual(scope({ 'package-lock.json': lock({ acorn: '8.19.2' }, { resolved: false }) }), { eligible: false, reasons: [heldReason('package-lock.json', 'acorn')] });
  repo.reset(base);
  const plain = repo.commit({ 'package-lock.json': lock({}, { resolved: false }) }, 'no download lines');
  assert.deepEqual(scope({ 'package-lock.json': lock({ acorn: '8.19.2' }, { resolved: false }) }, plain), { eligible: false, reasons: [heldReason('package-lock.json', 'acorn')] }, 'from a base with no download lines too');
  // Other packages, acorn-walk (whose entry lists acorn as a dependency) included, stay eligible.
  assert.deepEqual(scope(npm({ pico: '4.0.3' })), { eligible: true, reasons: [] }, 'picomatch');
  assert.deepEqual(scope(npm({ walk: '8.3.5' })), { eligible: true, reasons: [] }, 'acorn-walk is not acorn');
  assert.deepEqual(scope({ 'README.md': 'acorn is held\n' }), { eligible: true, reasons: [] }, 'a file that is no dependency file');
  // Names match in any letter case, as the dependency auto-merge workflow matches them.
  repo.reset(base);
  const upper = repo.commit({ [BINDING]: held(['Acorn']) }, 'held as Acorn');
  assert.equal(scope(npm({ acorn: '8.19.2' }), upper).eligible, false, 'Acorn holds acorn');
  // No hold list, or an empty one, holds nothing.
  for (const hold of [undefined, []]) {
    repo.reset(base);
    const free = repo.commit({ [BINDING]: held(hold) }, 'no hold');
    assert.deepEqual(scope(npm({ acorn: '8.19.2' }), free), { eligible: true, reasons: [] }, JSON.stringify(hold));
  }
});

test('the held-package name pattern is the binding reader\'s own', () => {
  const { HELD_PACKAGE } = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
  assert.equal(eligible.HELD_NAME.source, HELD_PACKAGE.source);
  assert.equal(eligible.HELD_NAME.flags, HELD_PACKAGE.flags);
});

test('a hold the base branch added after the pull request started still counts, and an unreadable hold list holds every dependency file', t => {
  const repo = gitRepo(t, 'held-tip');
  const start = repo.commit({ [BINDING]: held(undefined), 'README.md': 'fixture\n', ...npm() }, 'base');
  const head = repo.commit(npm({ acorn: '8.19.2' }), 'bump acorn');
  repo.reset(start);
  const tip = repo.commit({ [BINDING]: held(['acorn']) }, 'hold acorn');
  assert.deepEqual(eligible.eligibilityOf(repo.root, tip, head).reasons.filter(reason => reason.held), [heldReason('package-lock.json', 'acorn'), heldReason('package.json', 'acorn')]);
  for (const [label, text] of [['not a list', held('acorn')], ['a name the schema refuses', held(['acorn walk'])], ['not JSON', '{ "dependency_updates": \n']]) {
    repo.reset(start);
    const broken = repo.commit({ [BINDING]: text }, label);
    const other = repo.commit(npm({ pico: '4.0.3' }), 'bump picomatch');
    const why = 'a dependency file, while the programme binding\'s held-package list (dependency_updates.hold) does not read, so every dependency update waits for the owner\'s merge';
    assert.deepEqual(eligible.eligibilityOf(repo.root, broken, other), { eligible: false, reasons: ['package-lock.json', 'package.json'].map(path => ({ path, why, held: true })) }, label);
    const docs = repo.commit({ 'README.md': 'docs\n' }, 'docs');
    assert.deepEqual(eligible.eligibilityOf(repo.root, other, docs), { eligible: true, reasons: [] }, `${label}: a change to no dependency file`);
  }
});

test('held packages are read in other lock files too: a Cargo block names its package above the changed version', t => {
  const repo = gitRepo(t, 'held-cargo');
  const cargo = (serde, log) => `version = 3\n\n[[package]]\nname = "log"\nversion = "${log}"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\nchecksum = "log${log}"\n\n[[package]]\nname = "serde"\nversion = "${serde}"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\nchecksum = "serde${serde}"\ndependencies = [\n "log",\n]\n`;
  const base = repo.commit({ [BINDING]: held(['serde']), 'Cargo.lock': cargo('1.0.1', '0.4.1') }, 'base');
  const bump = repo.commit({ 'Cargo.lock': cargo('1.0.2', '0.4.1') }, 'bump serde');
  assert.deepEqual(eligible.eligibilityOf(repo.root, base, bump), { eligible: false, reasons: [heldReason('Cargo.lock', 'serde')] });
  repo.reset(base);
  const other = repo.commit({ 'Cargo.lock': cargo('1.0.1', '0.4.2') }, 'bump log');
  assert.deepEqual(eligible.eligibilityOf(repo.root, base, other), { eligible: true, reasons: [] }, 'log is not held');
});

// #1807 row 102 (PR 2250 G2 L1). Red before: a held typing-extensions spelt typing_extensions in requirements.txt
// merged on the standing answer. Python reads a name with each run of -, _ and . as one -, in any letter case.
test('a held Python package is read in its normalised form, however the file or the hold spells it', t => {
  const files = (spelt, version, other = '0.9.0') => ({ 'requirements.txt': `${spelt}==${version}\ntyping-inspect==${other}\n`, 'pyproject.toml': `[project]\nname = "fixture"\ndependencies = [\n  "${spelt}>=${version}",\n]\n` });
  // The pull request's own shape, through git.
  const repo = gitRepo(t, 'held-python');
  const base = repo.commit({ [BINDING]: held(['typing-extensions']), ...files('typing_extensions', '4.7.0') }, 'base');
  const bump = repo.commit(files('typing_extensions', '4.8.0'), 'bump typing_extensions');
  assert.deepEqual(eligible.eligibilityOf(repo.root, base, bump), { eligible: false, reasons: [heldReason('pyproject.toml', 'typing-extensions'), heldReason('requirements.txt', 'typing-extensions')] });
  repo.reset(base);
  const other = repo.commit(files('typing_extensions', '4.7.0', '0.9.1'), 'bump typing-inspect');
  assert.deepEqual(eligible.eligibilityOf(repo.root, base, other), { eligible: true, reasons: [] }, 'typing-inspect is not it');
  // Every other spelling, on both sides, read by the same check on the same two texts.
  const read = (hold, before, after, file) => eligible.heldUpdates([file], { lists: [held([hold])], ends: () => [before[file], after[file]], changedLines: () => [[0], [0]] });
  for (const [hold, spelt] of [['typing-extensions', 'Typing.Extensions'], ['typing_extensions', 'typing-extensions'], ['Typing.Extensions', 'typing__extensions'], ['zope.interface', 'Zope_Interface']]) {
    assert.deepEqual(read(hold, files(spelt, '4.7.0'), files(spelt, '4.8.0'), 'requirements.txt'), [heldReason('requirements.txt', hold.toLowerCase())], `${hold} held, ${spelt} written`);
    assert.deepEqual(read(hold, files(`${spelt}-x`, '4.7.0'), files(`${spelt}-x`, '4.8.0'), 'requirements.txt'), [], `${hold} held, ${spelt}-x is another package`);
  }
  // An npm name keeps its own spelling: acorn_walk is not acorn-walk there.
  const npmFiles = name => ({ 'package.json': `{\n  "${name}": "8.3.5"\n}\n` });
  assert.deepEqual(eligible.heldUpdates(['package.json'], { lists: [held(['acorn-walk'])], ends: () => [npmFiles('acorn_walk')['package.json'], npmFiles('acorn_walk')['package.json'].replace('8.3.5', '8.3.6')], changedLines: () => [[1], [1]] }), []);
});

// #1807 row 103 (PR 2250 G2 L2). Red before: a name written with string escapes ("\u0061corn") was not read as acorn.
test('a held package name written with string escapes is read as the name it stands for', t => {
  const repo = gitRepo(t, 'held-escaped');
  const escaped = (acorn, walk = '8.3.4') => `{\n  "name": "fixture",\n  "devDependencies": {\n    "\\u0061corn": "${acorn}",\n    "\\u0061corn-walk": "${walk}",\n    "\\x61corn\\/x": "1.0.0"\n  }\n}\n`;
  const base = repo.commit({ [BINDING]: held(['acorn']), 'package.json': escaped('8.19.0') }, 'base');
  const bump = repo.commit({ 'package.json': escaped('8.19.2') }, 'bump acorn');
  assert.deepEqual(eligible.eligibilityOf(repo.root, base, bump), { eligible: false, reasons: [heldReason('package.json', 'acorn')] });
  repo.reset(base);
  const walk = repo.commit({ 'package.json': escaped('8.19.0', '8.3.5') }, 'bump acorn-walk');
  assert.deepEqual(eligible.eligibilityOf(repo.root, base, walk), { eligible: true, reasons: [] }, 'acorn-walk is not acorn');
  // In a lock file the key line names the entry above a changed version, escaped as well.
  repo.reset(base);
  const lockEscaped = version => lock({ acorn: version }, { resolved: false }).replace('"node_modules/acorn"', '"node_modules/\\u0061\\u0063orn"');
  const start = repo.commit({ 'package-lock.json': lockEscaped('8.19.0') }, 'escaped lock');
  const locked = repo.commit({ 'package-lock.json': lockEscaped('8.19.2') }, 'bump escaped lock');
  assert.deepEqual(eligible.eligibilityOf(repo.root, start, locked), { eligible: false, reasons: [heldReason('package-lock.json', 'acorn')] });
  // A backslash before a letter stays as written, so a Windows path that names the package still does.
  const docker = version => `FROM node:22\nCOPY .\\acorn-${version} C:\\app\\acorn\n`;
  assert.deepEqual(eligible.heldUpdates(['Dockerfile'], { lists: [held(['acorn'])], ends: () => [docker('1'), docker('2')], changedLines: () => [[1], [1]] }), [heldReason('Dockerfile', 'acorn')]);
});

test('the CLI says a held package update waits, naming the package', t => {
  const repo = gitRepo(t, 'held-cli');
  const base = repo.commit({ [BINDING]: held(['acorn']), ...npm() }, 'base');
  const head = repo.commit(npm({ acorn: '8.19.2' }), 'bump acorn');
  let out = '';
  const code = eligible.main(['--base', base, '--head', head, '--scope-only'], { cwd: repo.root, stdout: { write: text => { out += text; } }, stderr: { write: () => {} } });
  assert.equal(code, 1);
  assert.match(out, /^Waits for the owner's typed merge: this pull request updates a package the programme binding holds\.\n- package-lock\.json: an update of acorn, /);
});
