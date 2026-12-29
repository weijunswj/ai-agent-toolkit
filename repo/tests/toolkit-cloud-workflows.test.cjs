'use strict';

// The cloud sweep copies a governed repository carries: the render from the Toolkit's own workflow
// files, the installer and its --check, and the Toolkit-root split in the sweep action.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { fetchedState } = require('./support/fetched-default-branch.cjs');
const { spawnSync } = require('node:child_process');

const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const workflows = require(path.join(ROOT, 'repo/scripts/toolkit-cloud-workflows.cjs'));
const action = require(path.join(ROOT, 'repo/scripts/toolkit-programme-sweep-action.cjs'));
const conformance = require(path.join(ROOT, 'repo/scripts/toolkit-governance-conformance.cjs'));
const { pinnedCopy } = require('./support/pinned-cloud-copy.cjs');
const { COPIED_FILES, COPIED_SOURCES, SWEEPS } = require('./support/default-cloud-workflows.cjs');
const COMMIT = workflows.toolkitHead(ROOT);
const REF = "\\$\\{\\{ vars\\.TOOLKIT_REF \\|\\| 'main' \\}\\}";
const OTHER = 'a'.repeat(40);
const source = file => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n');
const SWEEP = SWEEPS.find(row => row.id === 'programme-sweep');
const GATE = SWEEPS.find(row => row.id === 'programme-sweep-gate');

function git(cwd, args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function tempRepo(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-workflows-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  git(dir, ['init', '--quiet']);
  return dir;
}

function capture() {
  const chunks = [];
  return { write: text => { chunks.push(String(text)); return true; }, text: () => chunks.join('') };
}

// Undoes the render, so a copy can be compared with its source line for line.
function unrender(text, { ci = null } = {}) {
  const lines = text.split('\n');
  assert.match(lines[0], new RegExp(`^# AI-AGENT-TOOLKIT:cloud-workflows:RENDERED [a-z-]+ toolkit=${COMMIT} sha256=[0-9a-f]{12} layout=2$`));
  assert.match(lines[1], /^# A copy of the Toolkit's own workflow, rendered at the Toolkit commit above\. It runs Toolkit main, or the commit this repository's TOOLKIT_REF variable pins\./);
  let body = lines.slice(2).join('\n');
  body = body.replace(/\n      - name: Check out the Toolkit\n        uses: [^\n]+\n        with:\n          repository: [^\n]+\n          ref: \$\{\{ vars\.TOOLKIT_REF \|\| 'main' \}\}\n          path: \.toolkit\n          persist-credentials: false\n\n/, '\n');
  body = body.replace(/          repository: weijunswj\/ai-agent-toolkit\n          ref: \$\{\{ vars\.TOOLKIT_REF \|\| 'main' \}\}\n          path: \.toolkit\n/g, '          ref: TOOLKIT\n');
  body = body.replace(/node \.toolkit\/repo\/scripts\//g, 'node repo/scripts/');
  body = body.replace('- name: Check out the gate from the Toolkit', '- name: Check out the gate from main');
  if (ci) body = body.replace(`workflows: [${JSON.stringify(ci.name)}]`, 'workflows: [Validate]').replace(`CI_WORKFLOW: ${ci.file}`, 'CI_WORKFLOW: validate.yml');
  return body;
}

test('cloud workflows: the sweep copy is the Toolkit file plus a Toolkit checkout that follows main and .toolkit paths', () => {
  const text = workflows.render('programme-sweep', source(SWEEP.source), COMMIT);
  const original = source(SWEEP.source).replace(/          ref: \$\{\{ github\.sha \}\}\n          persist-credentials: false\n          sparse-checkout/, '          ref: TOOLKIT\n          persist-credentials: false\n          sparse-checkout');
  assert.equal(unrender(text), original, 'nothing else changes');
  assert.match(text, /- name: Check out this run's commit\n[^\n]+\n        with:\n          ref: \$\{\{ github\.sha \}\}\n          persist-credentials: false\n\n      - name: Check out the Toolkit\n/, 'the governed checkout stays and the Toolkit comes next');
  assert.doesNotMatch(text, /node repo\/scripts\//, 'every script runs from the Toolkit checkout');
  assert.equal((text.match(new RegExp(`repository: weijunswj\\/ai-agent-toolkit\\n {10}ref: ${REF}\\n`, 'g')) || []).length, 2, 'the sweep and the follow-up check out Toolkit main, or the TOOLKIT_REF pin');
  assert.doesNotMatch(text, new RegExp(`ref: ${COMMIT}`), 'no Toolkit checkout is pinned to the render commit');
  for (const uses of text.match(/^\s+uses: \S+/gm)) assert.match(uses, /@[0-9a-f]{40}$/, `${uses.trim()} is pinned by commit`);
  assert.equal((text.match(/secrets\./g) || []).length, (source(SWEEP.source).match(/secrets\./g) || []).length, 'no new secret use');
  const toolkitStep = text.slice(text.indexOf('- name: Check out the Toolkit'), text.indexOf('- name: Set up Node'));
  assert.doesNotMatch(toolkitStep, /secrets\.|token/, 'the Toolkit checkout uses no token');
  assert.doesNotMatch(text, /^\s+(pull_request|pull_request_target):/m, 'still never for pull requests');
});

test('cloud workflows: the gate copy checks the Toolkit out and follows the repository CI or drops the trigger', () => {
  const plain = workflows.render('programme-sweep-gate', source(GATE.source), COMMIT);
  assert.doesNotMatch(plain, /workflow_run:|CI_WORKFLOW/, 'without a CI workflow the trigger and its input go');
  assert.match(plain, /- name: Check out the gate from the Toolkit\n[^\n]+\n        with:\n          repository: weijunswj\/ai-agent-toolkit\n          ref: \$\{\{ vars\.TOOLKIT_REF \|\| 'main' \}\}\n          path: \.toolkit\n          persist-credentials: false\n          sparse-checkout: repo\/scripts\/toolkit-programme-sweep-gate\.cjs/);
  assert.match(plain, /run: node \.toolkit\/repo\/scripts\/toolkit-programme-sweep-gate\.cjs\n/);
  assert.doesNotMatch(plain, /ref: main/);
  const ci = { file: 'ci.yml', name: 'Build and test' };
  const followed = workflows.render('programme-sweep-gate', source(GATE.source), COMMIT, ci);
  assert.match(followed, /workflow_run:\n    workflows: \["Build and test"\]\n    types: \[completed\]/);
  assert.match(followed, /CI_WORKFLOW: ci\.yml/);
  assert.equal(unrender(followed, { ci }), source(GATE.source).replace(/          ref: main\n/, '          ref: TOOLKIT\n'));
  assert.equal(workflows.ciWorkflowName('name: "CI"\non: push\n'), 'CI');
  assert.equal(workflows.ciWorkflowName('on: push\n'), null);
});

test('cloud workflows: the copies carry no header line that only holds in the Toolkit', () => {
  const copies = [
    workflows.render('programme-sweep', source(SWEEP.source), COMMIT),
    workflows.render('programme-sweep-gate', source(GATE.source), COMMIT),
    workflows.render('programme-sweep-gate', source(GATE.source), COMMIT, { file: 'ci.yml', name: 'CI' }),
  ];
  const wrong = [/a Validate run finishes/, /only its own script from main/, /`programme\.cjs refresh` from the commit it checked out/, /when an issue or pull request changed or a CI run finished/];
  for (const text of copies) for (const phrase of wrong) assert.doesNotMatch(text, phrase);
  assert.match(copies[1], /where the gate follows one/);
  assert.match(copies[0], /a governed\n# repository's copy checks out Toolkit main, or the commit its TOOLKIT_REF variable pins/);
});

test('cloud workflows: a renamed or removed CI workflow leaves a faithful gate copy outdated, never edited', t => {
  const toolkit = toolkitHistory(t);
  for (const at of ['one', 'two']) {
    const repo = tempRepo(t);
    const ciFile = path.join(repo, '.github/workflows/ci.yml');
    const gateFile = path.join(repo, GATE.file);
    fs.mkdirSync(path.dirname(ciFile), { recursive: true });
    fs.writeFileSync(ciFile, 'name: CI\non: push\n');
    fs.writeFileSync(gateFile, workflows.render('programme-sweep-gate', source(GATE.source), toolkit[at], { file: 'ci.yml', name: 'CI' }));
    const state = () => workflows.plan({ repo, root: toolkit.dir, commit: toolkit.two }).rows.find(row => row.id === 'programme-sweep-gate').state;
    assert.equal(state(), 'current', `${at}: faithful, and the gate's layout is the same at both commits`);
    fs.writeFileSync(ciFile, 'name: Build\non: push\n');
    assert.equal(state(), 'outdated', `${at}: CI workflow renamed`);
    fs.rmSync(ciFile);
    assert.equal(state(), 'outdated', `${at}: CI workflow removed`);
    assert.deepEqual(conformance.cloudWorkflowFindings(fetchedState(repo), toolkit.dir, { cloudWorkflowsCommit: toolkit.two, toolkitRoot: toolkit.dir }).filter(entry => entry.severity === 'drift').map(entry => entry.message).filter(message => message.includes('gate')), [], `${at}: no drift`);
    // Broken CI lines are a hand edit, even with the hash recomputed.
    const text = fs.readFileSync(gateFile, 'utf8');
    const lines = text.split('\n');
    const body = lines.slice(1).join('\n').replace('    workflows: ["CI"]\n', '    workflows: [CI, Other]\n');
    const hash = require('node:crypto').createHash('sha256').update(body.replace(/^(\s+(?:- )?uses: [^@\s]+)@[^\n]*$/gm, '$1'), 'utf8').digest('hex').slice(0, 12);
    fs.writeFileSync(gateFile, `${lines[0].replace(/sha256=[0-9a-f]{12}/, `sha256=${hash}`)}\n${body}`);
    assert.equal(state(), 'edited', `${at}: broken CI lines`);
  }
});

// A throwaway Toolkit history: the real render file and workflow files at commit one, a workflow
// comment changed at commit two, and optionally the render file changed at commit three.
function toolkitHistory(t) {
  const dir = tempRepo(t);
  const put = (file, text) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); };
  const commit = message => { git(dir, ['add', '-A']); git(dir, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '--quiet', '-m', message]); return git(dir, ['rev-parse', 'HEAD']); };
  const RENDER = 'repo/scripts/toolkit-cloud-workflows-render.cjs';
  put(RENDER, source(RENDER));
  for (const name of [...SWEEPS.map(row => row.source), ...COPIED_SOURCES]) put(name, source(name));
  const one = commit('one');
  put(SWEEP.source, source(SWEEP.source).replace('# Toolkit Programme Sweep:', '# Toolkit Programme Sweep (two):'));
  const two = commit('two');
  put(RENDER, `${source(RENDER)}// changed\n`);
  const three = commit('three');
  return { dir, one, two, three };
}

// Red before: a Toolkit commit from before the templates moved has none under the templates folder, so
// the plan for a refresh that names it, and the copies proof that re-renders at it, stopped with "missing".
test('cloud workflows: a Toolkit commit from before the template move renders from where its templates sat', t => {
  const dir = tempRepo(t);
  const put = (file, text) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); };
  put('repo/scripts/toolkit-cloud-workflows-render.cjs', source('repo/scripts/toolkit-cloud-workflows-render.cjs'));
  for (const row of SWEEPS) put(row.file, source(row.source));
  for (const name of COPIED_SOURCES) put(name, source(name));
  git(dir, ['add', '-A']);
  git(dir, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '--quiet', '-m', 'before the move']);
  const before = git(dir, ['rev-parse', 'HEAD']);
  const repo = tempRepo(t);
  const result = workflows.plan({ repo, root: dir, commit: before });
  for (const row of SWEEPS) assert.equal(result.rows.find(entry => entry.id === row.id).expected, workflows.render(row.id, source(row.source), before), `${row.id} rendered from its old place`);
  workflows.apply(result);
  assert.deepEqual(workflows.plan({ repo, root: dir, commit: before }).rows.filter(row => row.kind === 'rendered').map(row => row.state), ['current', 'current']);
});

// G2 of the Toolkit's own copies (L2): a copy rendered before the templates moved is re-rendered at its
// own commit from the templates' old place, so a hand edit with its hash recomputed is still drift.
// Without that fallback the re-render gives nothing and the hash check alone reads it as outdated.
test('cloud workflows: a copy from before the template move, edited with a recomputed hash, is edited under a later Toolkit', t => {
  const dir = tempRepo(t);
  const put = (file, text) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); };
  const commit = message => { git(dir, ['add', '-A']); git(dir, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '--quiet', '-m', message]); return git(dir, ['rev-parse', 'HEAD']); };
  put('repo/scripts/toolkit-cloud-workflows-render.cjs', source('repo/scripts/toolkit-cloud-workflows-render.cjs'));
  for (const row of SWEEPS) put(row.file, source(row.source));
  for (const name of COPIED_SOURCES) put(name, source(name));
  const before = commit('before the move');
  for (const row of SWEEPS) { put(row.source, source(row.source)); fs.rmSync(path.join(dir, ...row.file.split('/'))); }
  const after = commit('the move');
  const forge = text => {
    const lines = text.split('\n');
    const body = lines.slice(1).join('\n').replace('      - name: Set up Node\n', '      - name: Extra\n        run: echo hi\n\n      - name: Set up Node\n');
    const hash = require('node:crypto').createHash('sha256').update(body.replace(/^(\s+(?:- )?uses: [^@\s]+)@[^\n]*$/gm, '$1'), 'utf8').digest('hex').slice(0, 12);
    return `${lines[0].replace(/sha256=[0-9a-f]{12}/, `sha256=${hash}`)}\n${body}`;
  };
  const repo = tempRepo(t);
  const sweepFile = path.join(repo, SWEEP.file);
  const state = () => workflows.plan({ repo, root: dir, commit: after }).rows.find(row => row.id === 'programme-sweep').state;
  fs.mkdirSync(path.dirname(sweepFile), { recursive: true });
  fs.writeFileSync(sweepFile, workflows.render('programme-sweep', source(SWEEP.source), before));
  assert.notEqual(state(), 'edited', 'a faithful copy from before the move');
  fs.writeFileSync(sweepFile, forge(workflows.render('programme-sweep', source(SWEEP.source), before)));
  assert.equal(state(), 'edited', 'the re-render at the copy\'s own commit, from the templates\' old place, shows the added step');
});

test('cloud workflows: an older copy is re-rendered at its own commit, so an edit with a recomputed hash is drift', t => {
  const toolkit = toolkitHistory(t);
  const repo = tempRepo(t);
  const sweepFile = path.join(repo, SWEEP.file);
  const state = () => workflows.plan({ repo, root: toolkit.dir, commit: toolkit.two }).rows.find(row => row.id === 'programme-sweep').state;
  const older = workflows.render('programme-sweep', source(SWEEP.source), toolkit.one);
  fs.mkdirSync(path.dirname(sweepFile), { recursive: true });
  fs.writeFileSync(sweepFile, older);
  assert.equal(state(), 'outdated', 'a faithful older copy is only a note');
  fs.writeFileSync(sweepFile, older.replace(/actions\/setup-node@[0-9a-f]{40} # v[\d.]+/, `actions/setup-node@${'b'.repeat(40)} # v99.0.0`));
  assert.equal(state(), 'outdated', 'a Dependabot pin bump is still only a note');
  // An added step with the hash recomputed: the hash check alone cannot see it.
  const forge = text => {
    const lines = text.split('\n');
    const body = lines.slice(1).join('\n').replace('      - name: Set up Node\n', '      - name: Extra\n        run: echo hi\n\n      - name: Set up Node\n');
    const hash = require('node:crypto').createHash('sha256').update(body.replace(/^(\s+(?:- )?uses: [^@\s]+)@[^\n]*$/gm, '$1'), 'utf8').digest('hex').slice(0, 12);
    return `${lines[0].replace(/sha256=[0-9a-f]{12}/, `sha256=${hash}`)}\n${body}`;
  };
  fs.writeFileSync(sweepFile, forge(older));
  assert.equal(state(), 'edited', 'the re-render at the copy\'s own commit shows the added step');
  fs.writeFileSync(sweepFile, forge(workflows.render('programme-sweep', source(SWEEP.source), toolkit.two)));
  assert.equal(state(), 'edited', 'the same at the current commit');
  // When the re-render cannot be trusted or made, the hash check is all there is.
  const fallback = commit => workflows.plan({ repo, root: toolkit.dir, commit }).rows.find(row => row.id === 'programme-sweep').state;
  fs.writeFileSync(sweepFile, forge(workflows.render('programme-sweep', source(SWEEP.source), toolkit.one)));
  assert.equal(fallback(toolkit.three), 'edited', 'checked against commit one, whose render file matches the running one');
  fs.writeFileSync(sweepFile, forge(workflows.render('programme-sweep', source(SWEEP.source), toolkit.three)));
  assert.equal(workflows.plan({ repo, root: toolkit.dir, commit: toolkit.two }).rows.find(row => row.id === 'programme-sweep').state, 'outdated', 'the render file changed at that commit, so it is not re-rendered');
  fs.writeFileSync(sweepFile, forge(workflows.render('programme-sweep', source(SWEEP.source), OTHER)));
  assert.equal(state(), 'outdated', 'a commit this checkout does not have is not re-rendered');
  assert.deepEqual(conformance.cloudWorkflowFindings(fetchedState(repo), toolkit.dir, { cloudWorkflowsCommit: toolkit.two, toolkitRoot: toolkit.dir }).map(entry => entry.id).includes('CLOUD_WORKFLOW_OUTDATED'), true);
  fs.writeFileSync(sweepFile, forge(older));
  assert.ok(conformance.cloudWorkflowFindings(fetchedState(repo), toolkit.dir, { cloudWorkflowsCommit: toolkit.two, toolkitRoot: toolkit.dir }).some(entry => entry.id === 'CLOUD_WORKFLOW_DRIFT' && entry.severity === 'drift'), 'conformance reports it as drift');
});

test('cloud workflows: a source that changed shape stops the render', () => {
  assert.throws(() => workflows.render('programme-sweep', source(SWEEP.source).replace("Check out this run's commit", 'Check out'), COMMIT), /changed shape/);
  assert.throws(() => workflows.render('programme-sweep-gate', source(GATE.source).replace('ref: main', 'ref: trunk'), COMMIT), /changed shape/);
  assert.throws(() => workflows.render('programme-sweep', source(SWEEP.source), 'abc'), /40-character/);
});

test('cloud workflows: install, check, refresh and the refusals', t => {
  const repo = tempRepo(t);
  const out = capture();
  const err = capture();
  const run = (argv, commit = COMMIT) => workflows.main(argv, { out, err, root: ROOT, commit });
  assert.equal(run(['--repo', repo, '--check']), 1, 'missing copies are drift');
  assert.equal(run(['--repo', repo]), 0);
  for (const name of [...SWEEPS.map(row => row.file), ...COPIED_FILES]) assert.ok(fs.existsSync(path.join(repo, name)), `${name} written`);
  assert.equal(run(['--repo', repo, '--check']), 0, 'current');
  const sweepFile = path.join(repo, SWEEP.file);
  fs.appendFileSync(sweepFile, '# local edit\n');
  assert.equal(workflows.plan({ repo, root: ROOT, commit: COMMIT }).rows.find(row => row.id === 'programme-sweep').state, 'edited');
  assert.equal(run(['--repo', repo]), 0, 'a refresh rewrites an edited copy');
  assert.equal(workflows.plan({ repo, root: ROOT, commit: COMMIT }).rows.every(row => row.state === 'current'), true);
  // Stale means the layout only: a copy another commit rendered with the same body is current, and a
  // copy from before layouts, pinned to one commit, is outdated.
  fs.writeFileSync(sweepFile, workflows.render('programme-sweep', source(SWEEP.source), OTHER));
  assert.equal(workflows.plan({ repo, root: ROOT, commit: COMMIT }).rows.find(row => row.id === 'programme-sweep').state, 'current');
  fs.writeFileSync(sweepFile, pinnedCopy(workflows.render('programme-sweep', source(SWEEP.source), COMMIT), COMMIT));
  assert.deepEqual(['state', 'pinned'].map(key => workflows.plan({ repo, root: ROOT, commit: COMMIT }).rows.find(row => row.id === 'programme-sweep')[key]), ['outdated', true]);
  // A Dependabot bump of an action pin reads as an older copy, not a hand edit.
  workflows.apply(workflows.plan({ repo, root: ROOT, commit: COMMIT }));
  const bumped = fs.readFileSync(sweepFile, 'utf8').replace(/actions\/setup-node@[0-9a-f]{40} # v[\d.]+/, `actions/setup-node@${'b'.repeat(40)} # v99.0.0`);
  fs.writeFileSync(sweepFile, bumped);
  assert.equal(workflows.plan({ repo, root: ROOT, commit: COMMIT }).rows.find(row => row.id === 'programme-sweep').state, 'outdated');
  // A pin moved to a branch is a hand edit, even though the hash leaves pins out.
  fs.writeFileSync(sweepFile, bumped.replace(/actions\/create-github-app-token@[0-9a-f]{40} # v[\d.]+/, 'actions/create-github-app-token@main'));
  assert.equal(workflows.plan({ repo, root: ROOT, commit: COMMIT }).rows.find(row => row.id === 'programme-sweep').state, 'edited');
  // A hand edit of the Toolkit checkout with a recomputed hash is still an edit: a copy with a layout
  // pinned to a commit by hand (the TOOLKIT_REF variable is the way to pin).
  const current = workflows.render('programme-sweep', source(SWEEP.source), COMMIT);
  const lines = current.split('\n');
  const forged = lines.slice(1).join('\n').replace("ref: ${{ vars.TOOLKIT_REF || 'main' }}\n          path: .toolkit\n          persist-credentials: false\n\n", `ref: ${OTHER}\n          path: .toolkit\n          persist-credentials: false\n\n`);
  assert.notEqual(forged, lines.slice(1).join('\n'));
  const crypto = require('node:crypto');
  const hash = crypto.createHash('sha256').update(forged.replace(/^(\s+(?:- )?uses: [^@\s]+)@[^\n]*$/gm, '$1'), 'utf8').digest('hex').slice(0, 12);
  fs.writeFileSync(sweepFile, `${lines[0].replace(/sha256=[0-9a-f]{12}/, `sha256=${hash}`)}\n${forged}`);
  assert.equal(workflows.plan({ repo, root: ROOT, commit: COMMIT }).rows.find(row => row.id === 'programme-sweep').state, 'edited');
  // The CI workflow named on install is kept by a later refresh without the option.
  fs.writeFileSync(path.join(repo, '.github/workflows/ci.yml'), 'name: CI\non: push\n');
  assert.equal(run(['--repo', repo, '--ci-workflow', 'ci.yml']), 0);
  assert.equal(run(['--repo', repo]), 0);
  assert.match(fs.readFileSync(path.join(repo, GATE.file), 'utf8'), /CI_WORKFLOW: ci\.yml/);
  assert.equal(run(['--repo', repo, '--check']), 0);
  // Once that CI workflow is gone, a refresh drops the CI trigger instead of failing.
  fs.rmSync(path.join(repo, '.github/workflows/ci.yml'));
  assert.equal(run(['--repo', repo]), 0);
  assert.doesNotMatch(fs.readFileSync(path.join(repo, GATE.file), 'utf8'), /CI_WORKFLOW|workflow_run:/);
  assert.equal(run(['--repo', repo, '--ci-workflow', 'missing.yml']), 2);
  assert.equal(run(['--repo', repo, '--ci-workflow', '../x.yml']), 2);
  // A same-named file that is not a Toolkit copy is never overwritten.
  fs.writeFileSync(sweepFile, 'name: Mine\non: push\n');
  assert.equal(run(['--repo', repo]), 2);
  assert.equal(fs.readFileSync(sweepFile, 'utf8'), 'name: Mine\non: push\n');
  assert.match(err.text(), /not a Toolkit copy/);
});

test('cloud workflows: a Toolkit checkout gets the copies like any repository, an unpublished commit is refused, and another default branch leaves out only the sweep', t => {
  // Red before: the plan refused a Toolkit source checkout and the governance check skipped it, so the
  // Toolkit's own repository never ran what every governed repository gets.
  const own = workflows.plan({ repo: ROOT, root: ROOT, commit: COMMIT });
  assert.deepEqual([...new Set(own.rows.map(row => row.id))], workflows.DEFAULT_CLOUD_WORKFLOWS.map(row => row.id), 'the Toolkit checkout is planned in full');
  // A Toolkit checkout missing its copies is drift, one line per file, as in any repository.
  const older = tempRepo(t);
  fs.mkdirSync(path.join(older, 'repo', 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(older, 'repo', 'scripts', 'toolkit-governance-conformance.cjs'), '');
  assert.equal(workflows.isToolkitCheckout(older), true, 'still recognised, for the source-clone lookup of the gate');
  assert.deepEqual(conformance.cloudWorkflowFindings(fetchedState(older), ROOT, { cloudWorkflowsCommit: COMMIT }).map(entry => `${entry.id}:${entry.severity}`), Array(SWEEPS.length + COPIED_FILES.length).fill('CLOUD_WORKFLOW_DRIFT:drift'));
  const repo = tempRepo(t);
  git(repo, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk']);
  const trunk = workflows.plan({ repo, root: ROOT, commit: COMMIT });
  assert.deepEqual([...new Set(trunk.rows.map(row => row.id))], ['personal-data-guard', 'dependency-auto-merge'], 'the guard and dependency auto-merge run on any default branch');
  assert.deepEqual(trunk.not_copied.map(row => row.id), ['programme-sweep', 'programme-sweep-gate']);
  for (const row of trunk.not_copied) assert.match(row.reason, /default branch is trunk; the cloud sweep runs only on a main branch/);
  workflows.apply(trunk);
  const notes = conformance.cloudWorkflowFindings(fetchedState(repo, {}, 'trunk'), ROOT, { cloudWorkflowsCommit: COMMIT });
  assert.deepEqual(notes.map(entry => `${entry.id}:${entry.severity}`), ['CLOUD_WORKFLOWS_UNCHECKED:info', 'CLOUD_WORKFLOWS_UNCHECKED:info'], 'noted, never drift');
  // The pinned commit must be on origin/main of the Toolkit checkout.
  const toolkit = tempRepo(t);
  git(toolkit, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '--quiet', '--allow-empty', '-m', 'one']);
  git(toolkit, ['remote', 'add', 'origin', 'https://github.com/someone-else/ai-agent-toolkit.git']);
  assert.throws(() => workflows.toolkitCommit(toolkit), /origin is not weijunswj\/ai-agent-toolkit/, 'a fork\'s commit is never pinned');
  git(toolkit, ['remote', 'set-url', 'origin', 'https://github.com/weijunswj/ai-agent-toolkit.git']);
  assert.throws(() => workflows.toolkitCommit(toolkit), /not on origin\/main/);
  git(toolkit, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
  assert.equal(workflows.toolkitCommit(toolkit), git(toolkit, ['rev-parse', 'HEAD']));
});

test('cloud workflows: governance check reports a missing or edited copy as drift and a pinned copy as a note', t => {
  const repo = tempRepo(t);
  const ids = () => conformance.cloudWorkflowFindings(fetchedState(repo), ROOT, { cloudWorkflowsCommit: COMMIT }).map(entry => `${entry.id}:${entry.severity}`);
  assert.deepEqual(ids(), Array(SWEEPS.length + COPIED_FILES.length).fill('CLOUD_WORKFLOW_DRIFT:drift'));
  workflows.apply(workflows.plan({ repo, root: ROOT, commit: COMMIT }));
  assert.deepEqual(ids(), []);
  fs.writeFileSync(path.join(repo, SWEEP.file), workflows.render('programme-sweep', source(SWEEP.source), OTHER));
  assert.deepEqual(ids(), [], 'another commit, same layout: current');
  fs.writeFileSync(path.join(repo, SWEEP.file), pinnedCopy(workflows.render('programme-sweep', source(SWEEP.source), OTHER), OTHER));
  assert.deepEqual(ids(), ['CLOUD_WORKFLOW_OUTDATED:info']);
  assert.match(conformance.cloudWorkflowFindings(fetchedState(repo), ROOT, { cloudWorkflowsCommit: COMMIT })[0].message, /pinned to one older Toolkit commit[^]*--refresh-pr/);
});

test('cloud workflows: the sweep action runs Toolkit code from its own checkout in the governed folder', () => {
  const seen = [];
  const spawn = (file, args, options) => { seen.push({ args, options }); return { status: 0, stdout: '{"results":[]}', stderr: '' }; };
  action.runRefresh({ root: '/work/governed', env: {}, spawn });
  action.runFooterSweep({ root: '/work/governed', env: {}, repository: 'o/r', token: 't', author: 'o', since: 'x', spawn });
  assert.equal(seen[0].args[0], path.join(action.TOOLKIT_ROOT, 'skills', 'github-program-reconciler', 'scripts', 'programme.cjs'));
  assert.equal(seen[1].args[0], path.join(action.TOOLKIT_ROOT, 'repo', 'scripts', 'toolkit-github-footer-sweep.cjs'));
  for (const call of seen) assert.equal(call.options.cwd, '/work/governed', 'the governed repository stays the working folder');
  assert.equal(action.TOOLKIT_ROOT, path.resolve(ROOT));
});

test('cloud workflows: the governance enable proposal carries the copies', () => {
  const text = fs.readFileSync(path.join(ROOT, 'repo/scripts/toolkit-governance-proposal.cjs'), 'utf8');
  assert.match(text, /require\('\.\/toolkit-cloud-workflows\.cjs'\)\.DEFAULT_FILES/);
  assert.deepEqual(SWEEPS.map(row => row.file), ['.github/workflows/toolkit-programme-sweep.yml', '.github/workflows/toolkit-programme-sweep-gate.yml']);
});

test('governance check names a governed repository the cloud sweep skips, with the fix, and never as drift', () => {
  let merged = null;
  const reach = () => conformance.cloudSweepReachFindings({ root: '/repo' }, { mergedBinding: root => { assert.equal(root, '/repo'); return merged; } });
  const ids = () => reach().map(entry => `${entry.id}:${entry.severity}`);
  assert.deepEqual(ids(), [], 'no merged binding, nothing to say');
  merged = { repository: 'acme/app', store: { repository: 'acme/evidence' } };
  assert.deepEqual(ids(), []);
  merged = { repository: 'acme/app', state: { branch: 'toolkit-state' } };
  assert.deepEqual(ids(), ['CLOUD_SWEEP_PUBLIC_STATE:info']);
  assert.match(reach()[0].message, /public branch[^]*toolkit store[^]*node "[^"]*programme\.cjs" refresh by hand/);
  merged = { repository: 'acme/app', store: { repository: 'someone/evidence' } };
  assert.deepEqual(ids(), ['CLOUD_SWEEP_FOREIGN_STORE:info']);
  assert.match(reach()[0].message, /someone\/evidence belongs to another owner/);
  // Toolkit no longer sweeps from a computer, so the sweep's own skip warnings never point to one.
  for (const status of ['public_state', 'foreign_store']) assert.doesNotMatch(action.skipWarning('acme/app', status), /computer/);
});

test('cloud workflows: a plugin copy with no git renders from the managed Toolkit checkout the bridge records', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-workflows-home-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const plugin = path.join(home, 'plugin-copy');
  fs.mkdirSync(plugin);
  const managed = path.join(home, 'managed');
  fs.mkdirSync(managed);
  git(managed, ['init', '--quiet']);
  git(managed, ['remote', 'add', 'origin', 'https://github.com/weijunswj/ai-agent-toolkit.git']);
  const other = path.join(home, 'other');
  fs.mkdirSync(other);
  git(other, ['init', '--quiet']);
  git(other, ['remote', 'add', 'origin', 'https://github.com/someone/fork.git']);
  fs.mkdirSync(path.join(home, '.ai-agent-toolkit', 'current'), { recursive: true });
  const state = file => fs.writeFileSync(path.join(home, '.ai-agent-toolkit', 'current', 'state.json'), JSON.stringify({ repo_path: file }));
  state(managed);
  assert.equal(workflows.sourceRoot({ home, self: plugin }), path.resolve(managed), 'the recorded managed checkout');
  assert.equal(workflows.sourceRoot({ home, self: ROOT }), ROOT, 'a Toolkit git checkout renders from itself');
  assert.equal(workflows.sourceRoot({ home }), ROOT, 'and that is the checkout the code runs from');
  state(other);
  assert.equal(workflows.sourceRoot({ home, self: plugin }), plugin, 'a checkout of another repository is never used');
  const fallback = path.join(home, '.ai-agent-toolkit', 'source', 'ai-agent-toolkit');
  fs.mkdirSync(fallback, { recursive: true });
  git(fallback, ['init', '--quiet']);
  git(fallback, ['remote', 'add', 'origin', 'git@github.com:weijunswj/ai-agent-toolkit.git']);
  assert.equal(workflows.sourceRoot({ home, self: plugin }), path.resolve(fallback), 'then the default managed place');
});

// Nothing a copy check or install shows depends on the merged binding any more (the shard copies that
// followed its ci_shards answer are retired), so only the refresh pull request and its landing read it
// again first.
test('cloud workflows: --check reads no binding; --refresh-pr reads the merged binding again first', t => {
  const repo = tempRepo(t);
  const refreshed = [];
  const out = capture(), err = capture();
  workflows.main(['--repo', repo, '--check'], { out, err, root: ROOT, commit: COMMIT, refresh: target => refreshed.push(target) });
  assert.deepEqual(refreshed, [], 'a check makes no binding read');
  workflows.main(['--repo', repo, '--refresh-pr'], { out, err, root: ROOT, commit: COMMIT, refresh: target => refreshed.push(target), governance: () => ({ state: 'DISABLED' }) });
  assert.deepEqual(refreshed, [path.resolve(repo)], 'refreshed once, for this repository');
});

test('cloud workflows: from a plugin copy the turn-on renders with the managed checkout\'s own installer, so render and pin always match', t => {
  const managed = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-workflows-managed-'));
  t.after(() => fs.rmSync(managed, { recursive: true, force: true }));
  fs.mkdirSync(path.join(managed, 'repo', 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(managed, 'repo', 'scripts', 'toolkit-cloud-workflows.cjs'), `'use strict';
class InstallError extends Error {}
module.exports = { InstallError, isToolkitCheckout: () => false, plan: () => ({ rows: [{ file: '.github/workflows/managed.yml', state: 'missing', expected: 'managed render\\n' }] }) };
`);
  const { cloudWorkflowFiles } = require(path.join(ROOT, 'repo/scripts/toolkit-governance-proposal.cjs'));
  const repo = tempRepo(t);
  assert.deepEqual(cloudWorkflowFiles(repo, { source: managed }), { files: { '.github/workflows/managed.yml': 'managed render\n' }, warning: null, notes: [], added: [] });
});
