'use strict';

// A Dependabot update of a GitHub action reaches the template a workflow is made from as well as the
// workflow. Each case plays an update in a scratch repository, in the folders .github/dependabot.yml
// really lists, and reads the result with the readers CI uses. Those readers stay strict: a workflow and
// its template that name different commits are still a difference.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');

const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const workflows = require(path.join(ROOT, 'repo/scripts/toolkit-cloud-workflows.cjs'));
const refresh = require(path.join(ROOT, 'repo/scripts/toolkit-cloud-workflows-refresh.cjs'));
const security = require(path.join(ROOT, 'repo/scripts/toolkit-governance-security.cjs'));
const testsWorkflow = require(path.join(ROOT, 'repo/scripts/toolkit-tests-workflow.cjs'));

const SWEEP = '.github/workflows/toolkit-programme-sweep.yml';
const SWEEP_TEMPLATE = 'skills/github-program-reconciler/templates/toolkit-programme-sweep.yml';
const PIN = /(uses: )([\w.-]+\/[\w./-]+)@([0-9a-f]{40}(?: # v[\d.]+)?)/g;
const NEXT = `${'ab'.repeat(20)} # v99.0.0`;
const lf = text => text.replace(/\r\n/g, '\n');

function git(cwd, args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

const read = file => lf(fs.readFileSync(path.join(ROOT, file), 'utf8'));
const pinsOf = text => [...text.matchAll(PIN)].map(([, , action, commit]) => ({ action, commit }));
const YAML = git(ROOT, ['ls-files', '-z', '--', '*.yml', '*.yaml']).split('\0').filter(Boolean);
const PINNED = YAML.filter(file => pinsOf(read(file)).length);

const bump = action => text => text.replace(PIN, (whole, uses, name) => (name === action ? `${uses}${name}@${NEXT}` : whole));

// The folders Dependabot reads for GitHub Actions: "/" stands for .github/workflows, any other folder
// for the YAML files directly in it.
const FOLDERS = security.readDependabotConfig(ROOT).get('github-actions').map(folder => (folder === '/' ? '.github/workflows' : folder.slice(1)));
const covered = file => FOLDERS.includes(path.posix.dirname(file));
const IGNORED = [...read('.github/dependabot.yml').matchAll(/^ +- dependency-name: "([^"]+)"/gm)].map(([, name]) => name);

// One scratch Toolkit with only what the copy readers read: the .github folder, the pinned files and the
// sources of the copied files. Each case commits its own pinned files on top.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'action-pins-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const put = (file, text) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); };
test.before(() => {
  for (const file of git(ROOT, ['ls-files', '-z', '--', '.github', 'skills/secure-ci-cd/scripts', 'repo/scripts/toolkit-cloud-workflows-render.cjs']).split('\0').filter(Boolean)) put(file, read(file));
  git(dir, ['init', '--quiet', '-b', 'main']);
  for (const [key, value] of [['core.autocrlf', 'false'], ['user.name', 'Example'], ['user.email', 't@example.invalid'], ['commit.gpgsign', 'false']]) git(dir, ['config', key, value]);
});

// The scratch Toolkit after an update: `change(file, text)` gives each pinned file's new text.
function updated(change) {
  for (const file of PINNED) put(file, change(file, read(file)));
  git(dir, ['add', '--all']);
  git(dir, ['commit', '--quiet', '--allow-empty', '-m', 'update']);
  return git(dir, ['rev-parse', 'HEAD']).trim();
}

// Every copy a refresh would change, plus the test workflow's drift, as the layout test and CI read them.
function differences(commit) {
  const { rows, unmanaged } = refresh.pending({ target: dir, root: dir, commit, workflows });
  assert.equal(unmanaged, null);
  return [...rows.map(row => row.file), ...testsWorkflow.checkoutErrors(dir)];
}

test('every file that pins an action by commit sits in a folder Dependabot updates, and every listed folder has one', () => {
  assert.deepEqual(PINNED.filter(file => !covered(file)), [], 'add the folder to directories in .github/dependabot.yml');
  assert.deepEqual(FOLDERS.filter(folder => !PINNED.some(file => path.posix.dirname(file) === folder)), []);
  // An ignored action gets no update at all, so each one here is a choice.
  assert.deepEqual(IGNORED, ['dependabot/fetch-metadata']);
  // Outside a group an update comes as one pull request per folder, so each kind of update has one.
  const actions = read('.github/dependabot.yml').split('  - package-ecosystem: ')[1];
  assert.match(actions, /^"github-actions"/);
  for (const group of [/^ {6}[\w-]+:\n {8}update-types: \["patch", "minor"\]$/m, /^ {6}[\w-]+:\n {8}group-by: "dependency-name"\n {8}update-types: \["major"\]$/m, /^ {6}[\w-]+:\n {8}applies-to: security-updates\n {8}patterns: \["\*"\]$/m]) assert.match(actions, group);
});

// Actions that two pinned files name at different commits, each with its files. `change` as in updated().
function split(change = (file, text) => text) {
  const commits = new Map();
  for (const file of PINNED) for (const { action, commit } of pinsOf(change(file, read(file)))) commits.set(action, (commits.get(action) || new Set()).add(commit));
  return [...commits].filter(([, named]) => named.size > 1).map(([action]) => action);
}

test('an action has one commit and version in every workflow, template and setup action', () => {
  assert.deepEqual(split(), []);
  // Each of these is one file moved by hand; the copy readers alone do not compare all of them.
  for (const [file, action] of [
    ['.github/workflows/toolkit-shard-timings.yml', 'actions/create-github-app-token'],
    ['.github/workflows/toolkit-tests.yml', 'actions/setup-node'],
    ['.github/actions/toolkit-test-setup/action.yml', 'actions/setup-python'],
    ['skills/secure-ci-cd/templates/github-actions/dependency-auto-merge.yml', 'dependabot/fetch-metadata'],
  ]) assert.deepEqual(split((at, text) => (at === file ? bump(action)(text) : text)), [action], file);
});

const TEMPLATE_ACTIONS = [...new Set(PINNED.filter(file => !file.startsWith('.github/')).flatMap(file => pinsOf(read(file)).map(pin => pin.action)))].sort();

test('an update of any action a template pins leaves no copy different, with no change by hand', async t => {
  assert.ok(TEMPLATE_ACTIONS.includes('actions/create-github-app-token') && TEMPLATE_ACTIONS.includes('actions/checkout'), 'the templates pin these');
  for (const action of TEMPLATE_ACTIONS.filter(name => !IGNORED.includes(name))) {
    await t.test(action, () => {
      const commit = updated((file, text) => (covered(file) ? bump(action)(text) : text));
      assert.deepEqual(differences(commit), []);
      // A governed repository's own copies render from the updated templates too, at the new commit.
      const template = fs.readFileSync(path.join(dir, testsWorkflow.TEMPLATE_REL), 'utf8');
      const rendered = testsWorkflow.render(template, JSON.parse(read('.github/toolkit-tests.json')), { commit, pinned: true });
      assert.deepEqual(pinsOf(rendered).filter(pin => pin.action === action && pin.commit !== NEXT), []);
    });
  }
});

test('a workflow and a template that name different commits are still a difference, whichever side moved', async t => {
  const token = 'actions/create-github-app-token', only = file => (at, text) => (at === file ? bump(token)(text) : text);
  for (const [name, change] of [
    ['only the workflow', only(SWEEP)],
    ['only the template', only(SWEEP_TEMPLATE)],
    ['only the template\'s checkouts', (at, text) => (at === SWEEP_TEMPLATE ? bump('actions/checkout')(text) : text)],
    ['both on a tag', (at, text) => ([SWEEP, SWEEP_TEMPLATE].includes(at) ? text.replace(/(create-github-app-token@)[^\n]+/g, '$1v3') : text)],
    ['both on a short commit', (at, text) => ([SWEEP, SWEEP_TEMPLATE].includes(at) ? text.replace(/(create-github-app-token@)[^\n]+/g, '$1acaece7 # v3.5.0') : text)],
    ['the same commit under another version', (at, text) => (at === SWEEP ? text.replace(/(create-github-app-token@[0-9a-f]{40}) # v3\.5\.0/g, '$1 # v3.4.0') : text)],
    ['one of the workflow\'s two token steps', (at, text) => (at === SWEEP ? text.replace(PIN, (whole, uses, action, _, offset) => (action === token && offset === text.indexOf(whole) ? `${uses}${action}@${NEXT}` : whole)) : text)],
  ]) {
    await t.test(name, () => assert.deepEqual(differences(updated(change)), [SWEEP]));
  }
});

test('a template whose checkouts name two commits, a tag, a short commit or no version is never rendered', () => {
  const template = read(SWEEP_TEMPLATE), config = JSON.parse(read('.github/toolkit-tests.json')), tests = read(testsWorkflow.TEMPLATE_REL);
  const pin = /actions\/checkout@[0-9a-f]{40} # v[\d.]+/, commit = 'c'.repeat(40);
  const render = require(path.join(ROOT, 'repo/scripts/toolkit-cloud-workflows-render.cjs')).render;
  render('programme-sweep', template, commit);
  for (const [name, change] of [
    ['two commits', text => text.replace(pin, `actions/checkout@${NEXT}`)],
    ['a tag', text => text.replace(new RegExp(pin, 'g'), 'actions/checkout@v7')],
    ['a branch', text => text.replace(new RegExp(pin, 'g'), 'actions/checkout@main # v7.0.1')],
    ['a short commit', text => text.replace(new RegExp(pin, 'g'), 'actions/checkout@3d3c42e # v7.0.1')],
    ['no version', text => text.replace(new RegExp(pin, 'g'), `actions/checkout@${'a'.repeat(40)}`)],
    ['a second checkout, quoted, at another commit', text => `${text}      - uses: "actions/checkout@${'a'.repeat(40)}"\n`],
    ['a second checkout, inline, at another commit', text => `${text}      - { uses: actions/checkout@${'a'.repeat(40)} }\n`],
    ['a second checkout in other letter case', text => `${text}      - uses: Actions/Checkout@${'a'.repeat(40)} # v7.0.1\n`],
    ['no checkout', text => text.replace(new RegExp(pin, 'g'), `example/other@${NEXT}`)],
  ]) {
    assert.throws(() => render('programme-sweep', change(template), commit), /changed shape/, name);
    assert.throws(() => testsWorkflow.render(change(tests), config, { commit, pinned: true }), /changed shape/, name);
  }
});
