'use strict';

// Dependency and security settings (toolkit-governance-security.cjs) and the Dependabot auto-merge
// workflow, tested against this invariant model and closure matrix.
//
// Actors: the owner (answers in their own chat or terminal, merges pull requests); an agent (runs
// the governance check and `security`, and can edit any working tree); Dependabot (opens and
// updates its pull requests); anyone else with write access (can push to a Dependabot branch); the
// auto-merge workflow (the built-in token only).
//
//   I1 Free settings (S1, S2; S4-S6 on a public repository) are turned on by `security` and
//      `migrate` in an ENABLED repository with a binding, with no question: the owner's governance
//      yes covers them.
//   I2 Nothing that needs billing is ever asked about, written or reported as drift: on a private
//      or internal repository S4 and S5 are not applicable, and GitHub Secret Protection and Code
//      Security are never written. A binding's deprecated paid_security key, merged or in the
//      working tree, "off" or "on", is accepted and ignored; any other value is invalid (SE-13).
//   I3 "Allow auto-merge" and the workflow file follow only the merged binding's patch-minor, and
//      the setting needs conformant default-branch protection with at least one required check.
//   I4 Nothing is written when GitHub cannot be read; a read-back that fails, as a whole or for any
//      one written setting, is unverified (exit 2), never "applied" or "read back"; every change keeps
//      what GitHub showed before.
//   I5 A write GitHub refuses as not on the plan or against an organisation policy is left alone
//      and is not a failure; any other refusal fails.
//   I6 Default setup is never turned on over an advanced CodeQL workflow (a triggered workflow with
//      real codeql-action init and analyze steps, on the default branch; unreadable workflows rule
//      nothing out), and a dependabot config
//      (.yml or .yaml) or workflow Toolkit did not write is never replaced. Protection counts for
//      auto-merge only when it was checked against the merged binding's required checks.
//   I7 The workflow turns auto-merge on only for a pull request Dependabot opened, last pushed and
//      started this run for (a re-run by anyone else never does), that targets the default branch,
//      whose every commit is Dependabot's and signed, when the binding there says patch-minor and a
//      ruleset there requires a check, for a patch or minor update that is not from 0.x (0.0.x:
//      none), with no maintainer change, and for GitHub Actions only with github_actions
//      "auto-merge" (the default is "owner"); it pins auto-merge to the head commit it checked.
//      Anything else turns auto-merge off if it was on and leaves one comment. A push or re-run by
//      anyone else, or a base branch change, turns it off and tells the owner; the turn-off is never a
//      cancellable waiting run, and when it cannot confirm auto-merge is off the job fails and says
//      nothing.
//
// Closure matrix: MATRIX (verdict: visibility x merged binding x working tree x GitHub read x admin
// x plan x protection x files), APPLY (writes x read-back per setting x refusals), CONDITIONS (which
// job runs: event x actor x re-run), WORKFLOW and DISARM (the workflow's runtime branches, run in
// bash), plus SE-01, SE-02 and SE-07 to SE-10, SE-13 for files, reader, writer, template and binding
// schema. A path not in these tables is a gap in the model.

const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.join(__dirname, '..', '..');
const security = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-governance-security.cjs'));
const programmeState = require(path.join(ROOT, 'skills', 'github-program-reconciler', 'scripts', 'programme-state.cjs'));
const hostile = require('./support/hostile-inputs.cjs');

function repo(t, files = {}, remote = 'https://github.com/example-owner/example-repo.git') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-security-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  childProcess.execFileSync('git', ['init', '--quiet', root], { windowsHide: true });
  if (remote) childProcess.execFileSync('git', ['-C', root, 'remote', 'add', 'origin', remote], { windowsHide: true });
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  return root;
}

// `paid` writes the deprecated paid_security key: "off" or "on" is accepted and ignored.
function binding(policy, paid = null) {
  return JSON.stringify({
    schema: 'toolkit.programme-binding.v1', repository: 'example-owner/example-repo', parent_issue: 1,
    record_prefix: 'INT-EX-', writer_prefix: 'INT-EX-',
    store: { kind: 'github', repository: 'example-owner/example-store', branch: 'main', path: 'state/' },
    required_checks: ['validate'],
    ...(policy ? { dependency_updates: policy } : {}),
    ...(paid ? { paid_security: paid } : {}),
  });
}

const merged = (policy, paid) => ({ status: 'ok', text: binding(policy, paid) });
const ON = Object.freeze({
  ok: true, visibility: 'public', allow_auto_merge: true, delete_branch_on_merge: 'enabled', alerts: 'enabled', security_updates: 'enabled',
  secret_scanning: 'enabled', push_protection: 'enabled', code_scanning: 'enabled', private_reporting: 'enabled',
  binding: merged(), advanced_codeql: null,
});
const reader = (overrides = {}) => () => ({ ...ON, ...overrides });
// Protection that is on, checked against the required checks the fixture programme file names (binding()).
const CONFORMANT = Object.freeze({ status: 'conformant', reason: null, required_checks: ['validate'] });
const PRIVATE = Object.freeze({ visibility: 'private', private_reporting: 'not-on-plan' });
const PAID_OFF = Object.freeze({ secret_scanning: 'disabled', push_protection: 'disabled', code_scanning: 'disabled' });
const NO_PLAN = Object.freeze({ secret_scanning: 'not-on-plan', push_protection: 'not-on-plan', code_scanning: 'not-on-plan' });
const PATCH_MINOR = Object.freeze({ auto_merge: 'patch-minor' });
const CODEQL_WORKFLOW = 'on:\n  push:\n    branches: [main]\njobs:\n  analyze:\n    steps:\n      - uses: "github/codeql-action/init@abc"\n      - uses: "github/codeql-action/analyze@abc"\n';
const COVERED = 'updates:\n  - package-ecosystem: "npm"\n    directory: "/"\n';

test('SE-01: ecosystems are found at the root and one folder down, and the written config covers them', (t) => {
  const root = repo(t, {
    'package.json': '{}', 'web/package.json': '{}', 'requirements.txt': '', 'Dockerfile': 'FROM scratch\n',
    '.github/workflows/ci.yml': 'on: push\n', 'node_modules/x/package.json': '{}', '.hidden/go.mod': '',
  });
  const detected = security.detectEcosystems(root);
  assert.deepEqual([...detected], [['docker', ['/']], ['github-actions', ['/']], ['npm', ['/', '/web']], ['pip', ['/']]]);
  assert.equal(security.readDependabotConfig(root), null);
  fs.writeFileSync(path.join(root, '.github', 'dependabot.yml'), security.renderDependabotConfig(detected));
  assert.deepEqual(security.uncoveredEcosystems(detected, security.readDependabotConfig(root)), []);
  const text = fs.readFileSync(path.join(root, '.github', 'dependabot.yml'), 'utf8');
  assert.match(text, /package-ecosystem: "github-actions"\n {4}directory: "\/"\n[\s\S]*?default-days: 7/);
  assert.match(text, /update-types: \["patch", "minor"\]/);
  assert.match(text, /package-ecosystem: "github-actions"[^]*?ignore:\n {6}- dependency-name: "dependabot\/fetch-metadata"/, 'the template pin moves with Toolkit, not Dependabot');
  assert.equal(text.match(/ignore:/g).length, 1, 'only the GitHub Actions entry ignores anything');
  assert.doesNotMatch(text, /major/);
});

test('SE-02: a hand-written dependabot.yml or .yaml is read in block and inline styles, and gaps are named', (t) => {
  const root = repo(t, {
    'package.json': '{}', 'requirements.txt': '', 'web/package.json': '{}',
    '.github/dependabot.yml': [
      'version: 2', 'updates:',
      '  - package-ecosystem: "npm"  # front end', '    directories:', '      - "/"', '    schedule:', '      interval: "daily"',
      "  - package-ecosystem: 'pip'", '    directories: ["/"]', '',
    ].join('\n'),
  });
  const missing = security.uncoveredEcosystems(security.detectEcosystems(root), security.readDependabotConfig(root));
  assert.deepEqual(missing, [{ ecosystem: 'npm', directory: '/web' }]);
  fs.writeFileSync(path.join(root, '.github', 'dependabot.yml'), 'version: 2\nupdates:\n  - package-ecosystem: npm\n    directory: "/**"\n  - package-ecosystem: pip\n    directory: /\n');
  assert.deepEqual(security.uncoveredEcosystems(security.detectEcosystems(root), security.readDependabotConfig(root)), []);
  fs.renameSync(path.join(root, '.github', 'dependabot.yml'), path.join(root, '.github', 'dependabot.yaml'));
  assert.equal(security.dependabotFile(root), '.github/dependabot.yaml');
  assert.deepEqual(security.uncoveredEcosystems(security.detectEcosystems(root), security.readDependabotConfig(root)), []);
});

// The verdict matrix. Each row: the repository files, what GitHub reads (overrides of ON, or a
// function), the default-branch protection, and what the verdict must say. `checks` lists only the
// statuses the row is about; `fixes` and `files` only the keys it is about.
const MATRIX = [
  { id: 'M01 public, everything on, binding merged', files: { 'package.json': '{}', '.github/dependabot.yml': COVERED }, protection: CONFORMANT,
    expect: { status: 'conformant', policy_source: 'default-branch', fixes: { alerts: false, secret_scanning: false, code_scanning: false, private_reporting: false, allow_auto_merge: false } } },
  { id: 'M02b merged head branches are kept: S8 drift, and the free setting is planned on', read: { delete_branch_on_merge: 'disabled' },
    expect: { status: 'drift', checks: { S8: 'drift' }, details: { S8: ['Automatically delete head branches is off'] }, fixes: { delete_branch_on_merge: true } } },
  { id: 'M02 public, free settings off (I1)', read: { alerts: 'disabled', push_protection: 'disabled', code_scanning: 'disabled', private_reporting: 'disabled', allow_auto_merge: false },
    expect: { status: 'drift', checks: { S1: 'drift', S2: 'ok', S4: 'drift', S5: 'drift', S6: 'drift', S7: 'ok' }, details: { S4: ['Push protection is off'] },
      fixes: { alerts: true, security_updates: false, secret_scanning: true, code_scanning: true, private_reporting: true, allow_auto_merge: false } } },
  { id: 'M03 public, the working tree asks for auto-merge, the default branch does not (I3)', working: binding(PATCH_MINOR, 'on'), read: { allow_auto_merge: false }, protection: CONFORMANT,
    expect: { checks: { S7: 'ok' }, fixes: { allow_auto_merge: false }, files: { workflow: false }, pending: { auto_merge: 'patch-minor', github_actions: 'owner' } } },
  { id: 'M04 private, the working tree says paid_security on: nothing is pending and nothing paid (I2)', working: binding(null, 'on'), read: { ...PRIVATE, ...PAID_OFF },
    expect: { status: 'conformant', checks: { S4: 'not-applicable', S5: 'not-applicable', S6: 'not-applicable' }, fixes: { secret_scanning: false, code_scanning: false } } },
  { id: 'M05 private, the binding on the default branch is unreadable (I2, I3)', read: { ...PRIVATE, ...PAID_OFF, binding: { status: 'unreadable' } }, protection: CONFORMANT,
    expect: { status: 'unverified', policy_source: 'unreadable', checks: { S7: 'unverified', S4: 'not-applicable' }, fixes: { secret_scanning: false, code_scanning: false, allow_auto_merge: false } } },
  { id: 'M06 private, the binding is not merged yet: nothing is asked', read: { ...PRIVATE, binding: { status: 'missing' } },
    expect: { status: 'conformant', policy_source: 'not-merged', checks: { S4: 'not-applicable', S5: 'not-applicable' }, details: { S4: [/not applicable \(private repository\): GitHub offers it free only on public repositories/] } } },
  { id: 'M07 private, the merged binding is invalid', read: { ...PRIVATE, binding: { status: 'ok', text: '{"schema":"x"}' } },
    expect: { status: 'unverified', policy_source: 'invalid', checks: { S7: 'unverified', S4: 'not-applicable' } } },
  { id: 'M08 private, no paid_security key, the settings are off (I2)', read: { ...PRIVATE, ...PAID_OFF },
    expect: { status: 'conformant', checks: { S4: 'not-applicable', S5: 'not-applicable' }, details: { S4: [/not applicable \(private repository\): GitHub offers it free only on public repositories/], S5: [/not applicable \(private repository\): GitHub offers it free only on public repositories/] }, fixes: { secret_scanning: false, code_scanning: false } } },
  { id: 'M09 private, paid_security off, the settings are off', read: { ...PRIVATE, ...PAID_OFF, binding: merged(null, 'off') },
    expect: { status: 'conformant', checks: { S4: 'not-applicable', S5: 'not-applicable' }, fixes: { secret_scanning: false, code_scanning: false, private_reporting: false } } },
  { id: 'M10 private, a deprecated paid_security on changes nothing (I2)', read: { ...PRIVATE, ...PAID_OFF, binding: merged(null, 'on') },
    expect: { status: 'conformant', policy_source: 'default-branch', checks: { S4: 'not-applicable', S5: 'not-applicable' }, fixes: { secret_scanning: false, code_scanning: false } } },
  { id: 'M11 private, the settings already on: still not applicable, never drift', read: { ...PRIVATE, binding: merged(null, 'on') },
    expect: { status: 'conformant', checks: { S4: 'not-applicable', S5: 'not-applicable' }, fixes: { secret_scanning: false, code_scanning: false } } },
  { id: 'M12 private, the plan does not offer them', read: { ...PRIVATE, ...NO_PLAN, binding: merged(null, 'on') },
    expect: { status: 'conformant', checks: { S4: 'not-applicable', S5: 'not-applicable' }, fixes: { secret_scanning: false, code_scanning: false } } },
  { id: 'M13 internal is treated like private', read: { visibility: 'internal', private_reporting: 'not-on-plan', ...PAID_OFF },
    expect: { status: 'conformant', checks: { S4: 'not-applicable', S5: 'not-applicable', S6: 'not-applicable' }, details: { S4: [/not applicable \(internal repository\)/] }, fixes: { secret_scanning: false, code_scanning: false } } },
  { id: 'M14 an advanced CodeQL workflow on the default branch is never replaced by default setup (I6)', read: { code_scanning: 'disabled', advanced_codeql: 'codeql.yml' },
    expect: { checks: { S5: 'ok' }, details: { S5: [/codeql\.yml \(advanced setup\)/] }, fixes: { code_scanning: false } } },
  { id: 'M14b a CodeQL workflow only in the working tree does not count', files: { '.github/workflows/codeql.yml': 'jobs:\n  a:\n    steps:\n      - uses: github/codeql-action/init@v3\n' }, read: { code_scanning: 'disabled' },
    expect: { checks: { S5: 'drift' }, fixes: { code_scanning: true } } },
  { id: 'M14c the default branch\'s workflows are unreadable: default setup stays off', read: { code_scanning: 'disabled', advanced_codeql: 'unreadable' },
    expect: { status: 'unverified', checks: { S5: 'unverified' }, fixes: { code_scanning: false } } },
  { id: 'M14d a workflow whose CodeQL steps cannot be placed: default setup stays off (I6)', read: { code_scanning: 'disabled', advanced_codeql: 'unreadable', codeql_unplaced: 'odd.yml' },
    expect: { status: 'unverified', checks: { S5: 'unverified' }, details: { S5: [/odd\.yml names CodeQL steps Toolkit could not place or rule out/] }, fixes: { code_scanning: false } } },
  { id: 'M14e GitHub has recent CodeQL results that default setup did not make: default setup stays off (I6)', read: { code_scanning: 'disabled', advanced_codeql: 'unreadable', codeql_uploads: '.github/workflows/ci.yml:scan' },
    expect: { status: 'unverified', checks: { S5: 'unverified' }, details: { S5: [/CodeQL results on the default branch from \.github\/workflows\/ci\.yml:scan in the last 90 days, not from default setup/] }, fixes: { code_scanning: false } } },
  { id: 'M14h more CodeQL workflows than Toolkit can place: default setup stays off and a person checks them', read: { code_scanning: 'disabled', advanced_codeql: 'unreadable', codeql_limit: 'the default branch has 51 workflow files, more than the 50 Toolkit reads' },
    expect: { status: 'unverified', checks: { S5: 'unverified' }, details: { S5: [/51 workflow files, more than the 50 Toolkit reads, so an advanced CodeQL setup cannot be ruled out; default setup stays off, so check the workflows by hand/] }, fixes: { code_scanning: false } } },
  { id: 'M14f private, CodeQL readable and off: default setup is never written (I2)', read: { ...PRIVATE, code_scanning: 'disabled', binding: merged(null, 'on') },
    expect: { status: 'conformant', checks: { S5: 'not-applicable' }, fixes: { code_scanning: false } } },
  { id: 'M14g private, CodeQL workflows unreadable: still not applicable, never unverified', read: { ...PRIVATE, code_scanning: 'disabled', advanced_codeql: 'unreadable' },
    expect: { status: 'conformant', checks: { S5: 'not-applicable' }, fixes: { code_scanning: false } } },
  { id: 'M15 a dependabot.yaml counts (I6)', files: { 'package.json': '{}', '.github/dependabot.yaml': COVERED },
    expect: { checks: { S3: 'ok' }, files: { dependabot: false } } },
  { id: 'M16 merged patch-minor, nothing in place yet (I3)', read: { allow_auto_merge: false, binding: merged(PATCH_MINOR) }, protection: CONFORMANT,
    expect: { checks: { S7: 'drift' }, details: { S7: [`${security.WORKFLOW_REL} is missing`, 'the repository does not allow auto-merge'] }, fixes: { allow_auto_merge: true }, files: { workflow: true } } },
  { id: 'M17 merged patch-minor, protection unverified', read: { allow_auto_merge: false, binding: merged(PATCH_MINOR) }, protection: { status: 'unverified', reason: null }, workflow: true,
    expect: { checks: { S7: 'drift' }, fixes: { allow_auto_merge: false } } },
  { id: 'M18 merged patch-minor, protection unverified, setting already on', read: { binding: merged(PATCH_MINOR) }, protection: { status: 'unverified', reason: null }, workflow: true,
    expect: { checks: { S7: 'unverified' }, fixes: { allow_auto_merge: false } } },
  { id: 'M19 merged patch-minor, the binding names no required checks', read: { allow_auto_merge: false, binding: merged(PATCH_MINOR) }, protection: { status: 'unverified', reason: 'binding-has-no-required-checks' }, workflow: true,
    expect: { checks: { S7: 'drift' }, details: { S7: ['the repository does not allow auto-merge', 'the binding names no required checks, so auto-merge could merge untested code'] }, fixes: { allow_auto_merge: false } } },
  { id: 'M20 merged patch-minor, protection drift', read: { binding: merged(PATCH_MINOR) }, protection: { status: 'drift', reason: null }, workflow: true,
    expect: { checks: { S7: 'drift' } } },
  // PR 1889 G2 round 2 L5: GitHub Free does not enforce protection on a private repository, so auto-merge
  // is not on the plan there, never drift (red before: drift with both protection lines).
  { id: 'M20b private on GitHub Free, merged patch-minor: auto-merge not on the plan', read: { ...PRIVATE, allow_auto_merge: false, binding: merged(PATCH_MINOR) }, protection: { status: 'not-enforceable', reason: 'plan-has-no-protection' }, workflow: true,
    expect: { checks: { S7: 'not-on-plan' }, details: { S7: [security.AUTO_MERGE_NOT_ON_PLAN] }, fixes: { allow_auto_merge: false } } },
  { id: 'M20c the same with the workflow missing: only the workflow line is drift', read: { ...PRIVATE, allow_auto_merge: false, binding: merged(PATCH_MINOR) }, protection: { status: 'not-enforceable', reason: 'plan-has-no-protection' },
    expect: { checks: { S7: 'drift' }, details: { S7: [`${security.WORKFLOW_REL} is missing`] }, files: { workflow: true } } },
  { id: 'M21 merged patch-minor, everything in place', read: { binding: merged(PATCH_MINOR) }, protection: CONFORMANT, workflow: true,
    expect: { checks: { S7: 'ok' }, fixes: { allow_auto_merge: false }, files: { workflow: false } } },
  { id: 'M22 merged binding: GitHub Actions default to the owner', read: { binding: merged(PATCH_MINOR) },
    expect: { policy: { auto_merge: 'patch-minor', github_actions: 'owner' } } },
  { id: 'M23 offline checks only the files', files: { 'package.json': '{}' }, offline: true,
    expect: { status: 'drift', policy_source: 'offline', checks: { S1: 'not-checked', S3: 'drift', S7: 'not-checked' }, fixes: null, files: { dependabot: true, workflow: false }, readerCalled: false } },
  { id: 'M24 GitHub unreadable (I4)', read: () => ({ ok: false, reason: 'gh-unavailable' }), protection: CONFORMANT,
    expect: { status: 'unverified', policy_source: 'unreadable', checks: { S1: 'unverified', S7: 'unverified' }, fixes: null } },
  { id: 'M25 private, free settings off: on by default (I1)', read: { ...PRIVATE, alerts: 'disabled', security_updates: 'disabled', binding: merged(null, 'off') },
    expect: { status: 'drift', checks: { S1: 'drift', S2: 'drift' }, fixes: { alerts: true, security_updates: true, secret_scanning: false } } },
  { id: 'M26 internal, free settings off: on by default (I1)', read: { visibility: 'internal', private_reporting: 'not-on-plan', alerts: 'disabled', binding: merged(null, 'off') },
    expect: { checks: { S1: 'drift' }, fixes: { alerts: true, private_reporting: false } } },
  { id: 'M27 private, no paid_security key, a plan without the paid features', read: { ...PRIVATE, ...NO_PLAN },
    expect: { status: 'conformant', checks: { S4: 'not-applicable', S5: 'not-applicable' }, fixes: { secret_scanning: false, code_scanning: false } } },
  { id: 'M28 private, paid_security off, a plan without the paid features', read: { ...PRIVATE, ...NO_PLAN, binding: merged(null, 'off') },
    expect: { status: 'conformant', checks: { S4: 'not-applicable', S5: 'not-applicable' } } },
  { id: 'M29 internal, a deprecated paid_security on changes nothing (I2)', read: { visibility: 'internal', private_reporting: 'not-on-plan', ...PAID_OFF, binding: merged(null, 'on') },
    expect: { status: 'conformant', checks: { S4: 'not-applicable', S5: 'not-applicable' }, fixes: { secret_scanning: false, code_scanning: false } } },
  { id: 'M30 public, the merged binding is unreadable', read: { binding: { status: 'unreadable' } }, protection: CONFORMANT,
    expect: { status: 'unverified', checks: { S7: 'unverified' }, fixes: { allow_auto_merge: false } } },
  { id: 'M31 public, the merged binding is invalid', read: { binding: { status: 'ok', text: 'not json' } },
    expect: { status: 'unverified', policy_source: 'invalid', checks: { S7: 'unverified' } } },
  { id: 'M32 public, the binding is not merged yet', read: { binding: { status: 'missing' } },
    expect: { status: 'conformant', policy_source: 'not-merged', checks: { S7: 'ok' } } },
  { id: 'M32b public, a deprecated paid_security on validates and changes nothing', read: { binding: merged(null, 'on') },
    expect: { status: 'conformant', policy_source: 'default-branch', policy: { auto_merge: 'off', github_actions: 'owner' }, fixes: { secret_scanning: false, code_scanning: false } } },
  { id: 'M32c public, paid_security on, the settings off: only the free settings are planned', read: { ...PAID_OFF, binding: merged(null, 'on') },
    expect: { status: 'drift', checks: { S4: 'drift', S5: 'drift' }, fixes: { secret_scanning: true, code_scanning: true } } },
  { id: 'M33 no admin rights: hidden settings are unverified, never off, and nothing is written', read: { alerts: 'unreadable', secret_scanning: 'unreadable', push_protection: 'unreadable', code_scanning: 'unreadable', allow_auto_merge: 'unreadable', binding: merged(PATCH_MINOR) }, protection: CONFORMANT, workflow: true,
    expect: { checks: { S1: 'unverified', S4: 'unverified', S5: 'unverified', S7: 'unverified' }, fixes: { alerts: false, secret_scanning: false, code_scanning: false, allow_auto_merge: false } } },
  { id: 'M34 the working tree does not hold the merged required checks yet: protection checked against the merged ones counts', working: JSON.stringify({ ...JSON.parse(binding(PATCH_MINOR)), required_checks: ['something-else'] }), read: { allow_auto_merge: false, binding: merged(PATCH_MINOR) }, protection: CONFORMANT, workflow: true,
    expect: { checks: { S7: 'drift' }, fixes: { allow_auto_merge: true } } },
  { id: 'M35 protection checked against other required checks than GitHub\'s programme file names does not count', read: { allow_auto_merge: false, binding: merged(PATCH_MINOR) }, protection: { ...CONFORMANT, required_checks: ['something-else'] }, workflow: true,
    expect: { checks: { S7: 'drift' }, fixes: { allow_auto_merge: false } } },
  { id: 'M36 the same, with the setting already on', read: { binding: merged(PATCH_MINOR) }, protection: { ...CONFORMANT, required_checks: ['something-else'] }, workflow: true,
    expect: { checks: { S7: 'unverified' }, details: { S7: [security.CHECKS_CHANGED] } } },
];

// The working-tree binding a row runs with: the row's own, none (null), or else the merged one, as
// in a checkout of the default branch.
function workingBinding(row) {
  if (row.working !== undefined) return row.working;
  const read = typeof row.read === 'object' && row.read ? row.read : {};
  const committed = read.binding || ON.binding;
  return committed.status === 'ok' && committed.text.startsWith('{"schema":"toolkit') ? committed.text : binding();
}

test('SE-03 (MATRIX): the verdict for every row of the closure matrix', async (t) => {
  for (const row of MATRIX) {
    await t.test(row.id, (st) => {
      const working = workingBinding(row);
      const files = { ...(row.files || {}), ...(working ? { '.github/toolkit-programme.json': working } : {}) };
      const root = repo(st, files);
      if (row.workflow) security.writeSecurityFiles(root, { workflow: true });
      let called = false;
      const read = typeof row.read === 'function' ? row.read : reader(row.read || {});
      const result = security.dependencySecurity(root, { offline: Boolean(row.offline), reader: (slug) => { called = true; return read(slug); }, protectionResult: row.protection || null });
      const want = row.expect;
      if (want.status) assert.equal(result.status, want.status, JSON.stringify(result.checks));
      if (want.policy_source) assert.equal(result.policy_source, want.policy_source);
      if (want.policy) assert.deepEqual(result.policy, want.policy);
      for (const [id, status] of Object.entries(want.checks || {})) assert.equal(result.checks[id].status, status, `${id}: ${result.checks[id].details.join('; ')}`);
      for (const [id, details] of Object.entries(want.details || {})) {
        assert.equal(result.checks[id].details.length, details.length, `${id}: ${result.checks[id].details.join('; ')}`);
        details.forEach((detail, index) => (detail instanceof RegExp ? assert.match(result.checks[id].details[index], detail) : assert.equal(result.checks[id].details[index], detail)));
      }
      if (want.fixes === null) assert.equal(result.fixes, null);
      else for (const [key, value] of Object.entries(want.fixes || {})) assert.equal(result.fixes[key], value, `fixes.${key}`);
      for (const [key, value] of Object.entries(want.files || {})) assert.equal(result.files[key], value, `files.${key}`);
      if (want.pending) for (const [key, value] of Object.entries(want.pending)) assert.equal(result.pending_policy[key], value, `pending.${key}`);
      else assert.equal(result.pending_policy, null);
      if (want.readerCalled === false) assert.equal(called, false);
      // I2 on every row: no paid-features check or fix exists, and a private or internal repository
      // never plans secret scanning or CodeQL.
      assert.deepEqual(Object.keys(result.checks).sort(), ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8'], 'no paid-features check');
      assert.doesNotMatch(JSON.stringify(result.checks), /buy|paid|billed|billing|Secret Protection|Code Security/i, 'no paid wording in any check');
      if (result.fixes) assert.ok(!('code_security' in result.fixes) && !('paid' in result.fixes), 'no paid fix');
      if (result.visibility && result.visibility !== 'public') {
        for (const id of ['S4', 'S5']) assert.equal(result.checks[id].status, 'not-applicable', id);
        assert.equal(result.fixes.secret_scanning || result.fixes.code_scanning, false);
      }
    });
  }
});

// INT-TK421-1738 point 9: the Dependabot file and the auto-merge workflow are read at the merged commit,
// so a checkout that does not hold the merge yet is never drift. Red on 8901718: both read as missing.
test('red-first: the files are read at the merged commit, not from a checkout that is behind it', (t) => {
  const root = repo(t, { 'app/package.json': '{}', '.github/dependabot.yml': 'version: 2\nupdates:\n  - package-ecosystem: npm\n    directory: /app\n  - package-ecosystem: github-actions\n    directory: /\n' });
  security.writeSecurityFiles(root, { workflow: true });
  const git = args => require('node:child_process').execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true }).trim();
  git(['init', '--quiet']);
  git(['-c', 'core.autocrlf=false', 'add', '--all']);
  git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'merged']);
  const commit = git(['rev-parse', 'HEAD']);
  for (const file of [security.WORKFLOW_REL, '.github/dependabot.yml']) fs.rmSync(path.join(root, ...file.split('/')));
  const read = reader({ binding: merged(PATCH_MINOR) });
  const here = security.dependencySecurity(root, { reader: read, protectionResult: CONFORMANT, commit });
  assert.deepEqual([here.checks.S3.status, here.checks.S7.status, here.files], ['ok', 'ok', { dependabot: false, workflow: false }], JSON.stringify(here.checks));
  // Control: files the merged commit does not hold are still missing, whatever the checkout has.
  git(['rm', '--quiet', '--cached', security.WORKFLOW_REL]);
  git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'without the workflow']);
  security.writeSecurityFiles(root, { workflow: true });
  assert.equal(security.dependencySecurity(root, { reader: read, protectionResult: CONFORMANT, commit: git(['rev-parse', 'HEAD']) }).files.workflow, true);
});

test('SE-04: a repository on another host is not-applicable', (t) => {
  assert.equal(security.dependencySecurity(repo(t, {}, 'https://gitlab.com/a/b.git')).status, 'not-applicable');
});

// The apply matrix: what `applySecurity` and `describeOutcome` do with each write and read-back.
const ALERTS_OFF = Object.freeze({ alerts: 'disabled' });
const ok = setting => ({ setting, ok: true, reason: null });
const refused = (setting, reason) => ({ setting, ok: false, reason });
const APPLY = [
  { id: 'A01 GitHub unreadable: nothing is written (I4)', before: () => ({ ok: false, reason: 'gh-unavailable' }),
    expect: { result: 'unverified', writes: 0, lines: [/nothing changed: GitHub could not be read/, /could not check S1/], never: [/read back\./, /already on/] } },
  { id: 'A02 written and read back', before: reader(ALERTS_OFF), writer: () => [ok('alerts')], after: reader(),
    expect: { result: 'applied', writes: 1, prior: 'disabled', lines: [/Dependabot alerts turned on\./, /read back\./] } },
  { id: 'A03 written, the read-back fails (I4)', before: reader(ALERTS_OFF), writer: () => [ok('alerts')], after: () => ({ ok: false, reason: 'gh-unavailable' }),
    expect: { result: 'unverified', writes: 1, lines: [/could not read back: Dependabot alerts/], never: [/: read back\./] } },
  { id: 'A04 written, the read-back throws (I4)', before: reader(ALERTS_OFF), writer: () => [ok('alerts')], after: () => { throw new Error('boom'); },
    expect: { result: 'unverified', writes: 1, never: [/: read back\./] } },
  { id: 'A05 written, but still off', before: reader(ALERTS_OFF), writer: () => [ok('alerts')], after: reader(ALERTS_OFF),
    expect: { result: 'failed', writes: 1, lines: [/reading back still shows off: Dependabot alerts/] } },
  { id: 'A06 refused as not on the plan: left alone (I5)', before: reader({ code_scanning: 'disabled' }), writer: () => [refused('code_scanning', 'not-on-plan')], after: reader({ code_scanning: 'disabled' }),
    expect: { result: 'applied', writes: 1, unavailable: ['code_scanning'], lines: [/CodeQL code scanning left alone: GitHub does not allow it here \(not on this plan\)/] } },
  { id: 'A07 refused by an organisation policy: left alone (I5)', before: reader({ private_reporting: 'disabled' }), writer: () => [refused('private_reporting', 'refused-by-policy')], after: reader({ private_reporting: 'disabled' }),
    expect: { result: 'applied', writes: 1, unavailable: ['private_reporting'], lines: [/an organisation or enterprise policy/] } },
  { id: 'A08 refused for another reason: failed (I5)', before: reader({ private_reporting: 'disabled' }), writer: () => [refused('private_reporting', 'forbidden')], after: reader({ private_reporting: 'disabled' }),
    expect: { result: 'failed', writes: 1, lines: [/not turned on \(forbidden\)/] } },
  { id: 'A09 nothing to do', before: reader(), writer: () => [], after: reader(),
    expect: { result: 'nothing', writes: 0, never: [/turned on/] } },
  { id: 'A10 written, but that setting alone reads back unreadable (I4)', before: reader(ALERTS_OFF), writer: () => [ok('alerts')], after: reader({ alerts: 'unreadable' }),
    expect: { result: 'unverified', writes: 1, unconfirmed: ['alerts'], lines: [/could not read back: Dependabot alerts/], never: [/: read back\./] } },
  { id: 'A11 secret scanning on, push protection unreadable on read-back (I4)', before: reader({ secret_scanning: 'disabled', push_protection: 'disabled' }), writer: () => [ok('secret_scanning')], after: reader({ push_protection: 'unreadable' }),
    expect: { result: 'unverified', writes: 1, unconfirmed: ['secret_scanning'] } },
  { id: 'A12 private patch-minor: allow auto-merge refused by the plan is left alone (I5)', binding: binding(PATCH_MINOR, 'off'),
    before: reader({ ...PRIVATE, allow_auto_merge: false, binding: merged(PATCH_MINOR, 'off') }), writer: () => [refused('allow_auto_merge', 'not-on-plan')], after: reader({ ...PRIVATE, allow_auto_merge: false, binding: merged(PATCH_MINOR, 'off') }),
    expect: { result: 'applied', writes: 1, unavailable: ['allow_auto_merge'], lines: [/allow auto-merge left alone/] } },
  { id: 'A13 allow auto-merge written and read back', binding: binding(PATCH_MINOR),
    before: reader({ allow_auto_merge: false, binding: merged(PATCH_MINOR) }), writer: () => [ok('allow_auto_merge')], after: reader({ binding: merged(PATCH_MINOR) }),
    expect: { result: 'applied', writes: 1, lines: [/allow auto-merge turned on\./, /read back\./] } },
  { id: 'A14 the working tree asks for auto-merge the default branch does not have: said, auto-merge not written', working: binding(PATCH_MINOR),
    before: reader(ALERTS_OFF), writer: () => [ok('alerts')], after: reader(),
    expect: { result: 'applied', writes: 1, plan: { allow_auto_merge: false }, lines: [/the working-tree binding asks for \{"auto_merge":"patch-minor","github_actions":"owner"\}; it counts only once merged into the default branch\./] } },
  { id: 'A17 a written setting with no read-back is never "read back" (I4)', before: reader(ALERTS_OFF), writer: () => [ok('alerts'), ok('something_new')], after: reader(),
    expect: { result: 'unverified', writes: 1, unconfirmed: ['something_new'], never: [/: read back\./] } },
];

test('SE-05 (APPLY): every write and read-back outcome, and what is said about it', async (t) => {
  for (const row of APPLY) {
    await t.test(row.id, (st) => {
      const root = repo(st, { 'package.json': '{}', '.github/dependabot.yml': COVERED, '.github/toolkit-programme.json': row.working || row.binding || binding() });
      security.writeSecurityFiles(root, { workflow: true });
      fs.writeFileSync(path.join(root, '.github', 'dependabot.yml'), security.renderDependabotConfig(security.detectEcosystems(root)));
      const before = security.dependencySecurity(root, { reader: row.before, protectionResult: CONFORMANT });
      let writes = 0;
      const outcome = security.applySecurity(root, before, {
        writer: (...args) => { writes += 1; return row.writer(...args); },
        fileWriter: () => [],
        reread: () => security.dependencySecurity(root, { reader: row.after || row.before, protectionResult: CONFORMANT }),
      });
      const want = row.expect;
      assert.equal(outcome.result, want.result);
      assert.equal(writes, want.writes);
      if (want.prior) assert.equal(outcome.prior.alerts, want.prior);
      if (want.unavailable) assert.deepEqual(outcome.unavailable, want.unavailable);
      if (want.unconfirmed) assert.deepEqual(outcome.unconfirmed, want.unconfirmed);
      for (const [key, value] of Object.entries(want.plan || {})) assert.equal(before.fixes[key], value, `fixes.${key}`);
      const text = security.describeOutcome(before.slug, root, before, outcome).join('\n');
      for (const line of want.lines || []) assert.match(text, line);
      for (const line of want.never || []) assert.doesNotMatch(text, line);
    });
  }
});

test('SE-06: the policy comes from the committed binding through the state module, never from the working tree', (t) => {
  const identity = { valid: true, remote: { host: 'github.com', path: '/example-owner/example-repo.git' } };
  const root = repo(t, { '.github/toolkit-programme.json': binding(PATCH_MINOR, 'on') });
  const own = security.committedPolicy({ ok: true, binding: merged() }, identity);
  assert.equal(own.source, 'default-branch');
  assert.deepEqual(own.policy, { auto_merge: 'off', github_actions: 'owner' });
  for (const read of [null, { ok: false }, { ok: true }, { ok: true, binding: { status: 'unreadable' } }]) {
    assert.deepEqual(security.committedPolicy(read, identity).policy, { auto_merge: 'off', github_actions: 'owner' });
  }
  const other = JSON.stringify({ ...JSON.parse(binding(PATCH_MINOR, 'on')), repository: 'someone/else' });
  assert.equal(security.committedPolicy({ ok: true, binding: { status: 'ok', text: other } }, identity).source, 'invalid', 'a binding for another repository is not an answer');
  for (const paid of ['on', 'off']) assert.deepEqual(security.committedPolicy({ ok: true, binding: merged(null, paid) }, identity), { policy: { auto_merge: 'off', github_actions: 'owner' }, required_checks: ['validate'], source: 'default-branch' }, `paid_security "${paid}" still validates and changes nothing`);
  const text = fs.readFileSync(path.join(ROOT, 'repo', 'scripts', 'toolkit-governance-security.cjs'), 'utf8');
  assert.doesNotMatch(text, /readFileSync\([^)]*programme|toolkit-programme\.json['"]/, 'the module never reads the working-tree binding itself');
  assert.ok(root);
});

test('SE-07: the file writer never replaces a file Toolkit did not write (I6)', (t) => {
  const root = repo(t, { 'package.json': '{}', '.github/dependabot.yml': 'mine\n', [security.WORKFLOW_REL]: 'name: mine\n' });
  assert.deepEqual(security.writeSecurityFiles(root, { dependabot: true, workflow: true }), []);
  assert.equal(fs.readFileSync(path.join(root, '.github', 'dependabot.yml'), 'utf8'), 'mine\n');
  assert.equal(security.workflowState(root), 'foreign');
  fs.writeFileSync(path.join(root, ...security.WORKFLOW_REL.split('/')), '# Toolkit dependency auto-merge v0\nold\n');
  assert.equal(security.workflowState(root), 'outdated');
  assert.deepEqual(security.writeSecurityFiles(root, { workflow: true }), [{ file: security.WORKFLOW_REL, result: 'written' }]);
  assert.equal(security.workflowState(root), 'current');
  const yaml = repo(t, { 'package.json': '{}', '.github/dependabot.yaml': 'mine\n' });
  assert.deepEqual(security.writeSecurityFiles(yaml, { dependabot: true }), [], 'a dependabot.yaml is never doubled');
  assert.equal(fs.existsSync(path.join(yaml, '.github', 'dependabot.yml')), false);
});

function fakeGh(responses, log) {
  return (command, args) => {
    log.push(args.slice(1));
    // Unless a test says otherwise, GitHub has no CodeQL analyses (its answer is a 404).
    const response = responses[args[1]] !== undefined || !/\/code-scanning\/analyses\?/.test(args[1]) ? responses[args[1]] : 'gh: no analysis found (HTTP 404)';
    if (typeof response === 'string') return { status: 1, stdout: '', stderr: response };
    return { status: 0, stdout: response === undefined ? '' : JSON.stringify(response), stderr: '' };
  };
}

test('SE-08: the reader only reads, hides nothing it could not see, and reads the binding from the default branch', () => {
  const calls = [];
  const content = Buffer.from(binding(PATCH_MINOR)).toString('base64');
  const read = security.ghSecurityReader('o/r', { spawn: fakeGh({
    'repos/o/r': { private: false, visibility: 'public', default_branch: 'main', permissions: { admin: true }, allow_auto_merge: false, security_and_analysis: { secret_scanning: { status: 'enabled' }, secret_scanning_push_protection: { status: 'disabled' } } },
    'repos/o/r/vulnerability-alerts': 'gh: Not Found (HTTP 404)',
    'repos/o/r/automated-security-fixes': { enabled: true, paused: false },
    'repos/o/r/code-scanning/default-setup': { state: 'not-configured' },
    'repos/o/r/private-vulnerability-reporting': { enabled: false },
    'repos/o/r/contents/.github/toolkit-programme.json?ref=main': { encoding: 'base64', content },
    'repos/o/r/contents/.github/workflows?ref=main': [{ type: 'file', name: 'scan.yml' }, { type: 'file', name: 'notes.txt' }],
    'repos/o/r/contents/.github/workflows/scan.yml?ref=main': { encoding: 'base64', content: Buffer.from('steps:\n  - uses: github/codeql-action/upload-sarif@v3\n').toString('base64') },
  }, calls) });
  assert.deepEqual(read, {
    ok: true, visibility: 'public', allow_auto_merge: false, delete_branch_on_merge: 'unreadable', alerts: 'disabled', security_updates: 'enabled', secret_scanning: 'enabled',
    push_protection: 'disabled', code_scanning: 'disabled', private_reporting: 'disabled', binding: { status: 'ok', text: binding(PATCH_MINOR) },
    advanced_codeql: null,
  }, 'an upload-sarif step for another scanner is not an advanced CodeQL setup');
  assert.ok(calls.every(args => !args.includes('-X')), 'reads are GETs');
  // Without admin rights GitHub hides the settings: a 404 is unreadable, not off.
  const guest = security.ghSecurityReader('o/p', { spawn: fakeGh({
    'repos/o/p': { private: true, default_branch: 'main', permissions: { admin: false } },
    'repos/o/p/vulnerability-alerts': 'gh: Not Found (HTTP 404)',
    'repos/o/p/automated-security-fixes': 'gh: Not Found (HTTP 404)',
    'repos/o/p/code-scanning/default-setup': 'gh: Not Found (HTTP 404)',
    'repos/o/p/contents/.github/toolkit-programme.json?ref=main': 'gh: Not Found (HTTP 404)',
  }, []) });
  assert.deepEqual([guest.alerts, guest.secret_scanning, guest.code_scanning, guest.binding.status], ['unreadable', 'unreadable', 'unreadable', 'missing']);
  // An admin on a plan without the paid features: not on this plan.
  const admin = security.ghSecurityReader('o/p', { spawn: fakeGh({
    'repos/o/p': { private: true, default_branch: 'main', permissions: { admin: true }, security_and_analysis: null },
    'repos/o/p/code-scanning/default-setup': 'gh: Advanced Security must be enabled for this repository (HTTP 403)',
  }, []) });
  assert.deepEqual([admin.alerts, admin.secret_scanning, admin.code_scanning, admin.private_reporting, admin.binding.status], ['enabled', 'not-on-plan', 'not-on-plan', 'not-on-plan', 'unreadable']);
  // An advanced setup is found on the default branch; workflows that cannot be read rule nothing out.
  const repoRead = { private: false, default_branch: 'main', permissions: { admin: true }, allow_auto_merge: true };
  const codeql = (name, workflow = CODEQL_WORKFLOW) => security.ghSecurityReader('o/c', { spawn: fakeGh({
    'repos/o/c': repoRead, 'repos/o/c/code-scanning/default-setup': { state: 'not-configured' },
    'repos/o/c/contents/.github/workflows?ref=main': [{ type: 'file', name }],
    'repos/o/c/contents/.github/workflows/codeql.yml?ref=main': { encoding: 'base64', content: Buffer.from(workflow).toString('base64') },
  }, []) }).advanced_codeql;
  assert.equal(codeql('codeql.yml'), 'codeql.yml');
  assert.equal(codeql('gone.yml'), 'unreadable');
  assert.equal(codeql('codeql.yml', CODEQL_WORKFLOW.replace('    steps:', '    if: false\n    steps:')), 'unreadable', 'a switched-off CodeQL job is never ruled out, only checked by hand');
  const odd = security.ghSecurityReader('o/c', { spawn: fakeGh({
    'repos/o/c': repoRead, 'repos/o/c/code-scanning/default-setup': { state: 'not-configured' },
    'repos/o/c/contents/.github/workflows?ref=main': [{ type: 'file', name: 'odd.yml' }],
    'repos/o/c/contents/.github/workflows/odd.yml?ref=main': { encoding: 'base64', content: Buffer.from('on: push\nsteps:\n  - uses: github/codeql-action/init@v3\n  - uses: github/codeql-action/analyze@v3\n').toString('base64') },
  }, []) });
  assert.deepEqual([odd.advanced_codeql, odd.codeql_unplaced], ['unreadable', 'odd.yml'], 'CodeQL steps the reader cannot place are never ruled out (I6)');
  // GitHub's record of CodeQL analyses on the default branch catches CodeQL run from outside a
  // workflow file. Only recent analyses that default setup did not make count.
  const NOW = Date.parse('2026-10-25T00:00:00Z');
  const analysesPath = 'repos/o/c/code-scanning/analyses?tool_name=CodeQL&ref=refs%2Fheads%2Fmain&per_page=100';
  const viaUploads = (answer, files = {}) => security.ghSecurityReader('o/c', { now: () => NOW, spawn: fakeGh({
    'repos/o/c': repoRead, 'repos/o/c/code-scanning/default-setup': { state: 'not-configured' },
    'repos/o/c/contents/.github/workflows?ref=main': Object.keys(files).map(name => ({ type: 'file', name })),
    ...Object.fromEntries(Object.entries(files).map(([name, text]) => [`repos/o/c/contents/.github/workflows/${name}?ref=main`, typeof text === 'string' && text.startsWith('gh:') ? text : { encoding: 'base64', content: Buffer.from(text).toString('base64') }])),
    [analysesPath]: answer,
  }, []) });
  const composite = { 'ci.yml': 'on: push\njobs:\n  scan:\n    steps:\n      - uses: ./.github/actions/scan\n' };
  const uploaded = viaUploads([{ analysis_key: '.github/workflows/ci.yml:scan', created_at: '2026-10-20T00:00:00Z' }], composite);
  assert.deepEqual([uploaded.advanced_codeql, uploaded.codeql_uploads, uploaded.codeql_unplaced], ['unreadable', '.github/workflows/ci.yml:scan', undefined], 'a composite action that uploaded is an advanced setup');
  assert.equal(viaUploads([{ analysis_key: 'dynamic/github-code-scanning/codeql:analyze', created_at: '2026-10-20T00:00:00Z' }], composite).advanced_codeql, null, 'default setup\'s own earlier results do not count');
  assert.equal(viaUploads([{ analysis_key: '.github/workflows/old.yml:scan', created_at: '2026-01-01T00:00:00Z' }], composite).advanced_codeql, null, 'results older than 90 days do not count');
  assert.equal(viaUploads('gh: no analysis found (HTTP 404)', composite).advanced_codeql, null);
  const refused = viaUploads('gh: Resource not accessible by integration (HTTP 403)', composite);
  assert.deepEqual([refused.advanced_codeql, refused.codeql_uploads, refused.codeql_unplaced], ['unreadable', undefined, undefined], 'unreadable analyses rule nothing out');
  const mixed = viaUploads('gh: no analysis found (HTTP 404)', { 'a.yml': 'on: push\nsteps:\n  - uses: github/codeql-action/init@v3\n', 'b.yml': 'gh: Not Found (HTTP 500)' });
  assert.deepEqual([mixed.advanced_codeql, mixed.codeql_unplaced], ['unreadable', undefined], 'S5 names one unplaced file only when nothing else was unreadable');
  const twoUnplaced = viaUploads('gh: no analysis found (HTTP 404)', { 'a.yml': 'on: push\nsteps:\n  - uses: github/codeql-action/init@v3\n', 'b.yml': 'on: push\nsteps:\n  - uses: github/codeql-action/analyze@v3\n' });
  assert.deepEqual([twoUnplaced.advanced_codeql, twoUnplaced.codeql_unplaced], ['unreadable', undefined], 'two unplaced files are not reported as one');
  // Where GitHub answered but Toolkit's own read stops, the limit is named, so a person checks it.
  assert.equal(twoUnplaced.codeql_limit, '.github/workflows/a.yml and .github/workflows/b.yml both name CodeQL steps Toolkit could not place or rule out');
  const many = viaUploads('gh: no analysis found (HTTP 404)', Object.fromEntries(Array.from({ length: 51 }, (_, index) => [`w${String(index).padStart(2, '0')}.yml`, 'on: push\njobs:\n  a:\n    steps:\n      - run: echo\n'])));
  assert.deepEqual([many.advanced_codeql, many.codeql_limit], ['unreadable', 'the default branch has 51 workflow files, more than the 50 Toolkit reads']);
  assert.equal(mixed.codeql_limit, undefined, 'a file GitHub did not serve is not a limit: it is read again');
  for (const entry of [{ created_at: '2026-10-20T00:00:00Z' }, { analysis_key: null }, { analysis_key: 7 }, null, 'x']) {
    assert.equal(viaUploads([entry], composite).advanced_codeql, 'unreadable', `an analysis entry without a key rules nothing out: ${JSON.stringify(entry)}`);
  }
  const page = count => Array.from({ length: count }, () => ({ analysis_key: 'dynamic/github-code-scanning/codeql:analyze', created_at: '2026-10-20T00:00:00Z' }));
  assert.equal(viaUploads(page(100), composite).advanced_codeql, 'unreadable', 'a full page of recent analyses may hide an older one');
  assert.equal(viaUploads(page(99), composite).advanced_codeql, null);
  assert.equal(viaUploads('gh: Not Found (HTTP 404)', composite).advanced_codeql, 'unreadable', 'a 404 that is not "no analysis found" rules nothing out');
  // A private repository where GitHub refuses code scanning as not enabled: not on this plan, and
  // nothing about CodeQL is read.
  const privateRead = { private: true, visibility: 'private', default_branch: 'main', permissions: { admin: true }, allow_auto_merge: true, security_and_analysis: {} };
  const notEnabled = 'gh: Code scanning is not enabled for this repository. Please enable code scanning in the repository settings. (HTTP 403)';
  const privateCalls = [];
  const refusedPrivate = security.ghSecurityReader('o/p', { spawn: fakeGh({
    'repos/o/p': privateRead, 'repos/o/p/code-scanning/default-setup': notEnabled,
  }, privateCalls) });
  assert.deepEqual([refusedPrivate.code_scanning, refusedPrivate.advanced_codeql, 'code_security' in refusedPrivate], ['not-on-plan', null, false]);
  assert.ok(!privateCalls.some(args => args.some(arg => /workflows|analyses/.test(arg))), 'nothing about CodeQL is read when GitHub refuses it');
  assert.equal(codeql('codeql.yml', CODEQL_WORKFLOW.replace(/^on:\n {2}push:\n {4}branches: \[main\]/, 'on: workflow_call')), 'codeql.yml', 'a reusable CodeQL workflow is an advanced setup');
  const steps = 'jobs:\n  analyze:\n    steps:\n      - uses: github/codeql-action/init@v3\n      - uses: github/codeql-action/analyze@v3\n';
  const indentless = 'on:\n  push:\njobs:\n  analyze:\n    runs-on: ubuntu-latest\n    steps:\n    - name: Initialise\n      uses: github/codeql-action/init@v3\n    - uses: github/codeql-action/analyze@v3\n';
  const job = extra => `on: push\njobs:\n  analyze:\n${extra}    steps:\n      - uses: github/codeql-action/init@v3\n      - uses: github/codeql-action/analyze@v3\n`;
  for (const [text, runs, why] of [
    [CODEQL_WORKFLOW, true, 'init and analyze on push'],
    [`'on':\n  schedule:\n    - cron: '0 0 * * 1'\n${steps}`, true, 'quoted on, schedule only'],
    [`on: [push, pull_request]\r\n${steps.replace(/\n/g, '\r\n')}`, true, 'flow-style trigger, CRLF'],
    [`on: {push: {branches: [main]}}\n${steps}`, true, 'flow-style trigger map'],
    [`on: workflow_call\n${steps}`, true, 'a reusable workflow runs when it is called'],
    [`\uFEFFon: push\n${steps}`, true, 'a byte order mark'],
    [indentless, true, "GitHub's starter style, steps at the job's key indent"],
    ['on: push\njobs:\n  a:\n    steps: [{uses: github/codeql-action/init@v3}, {uses: github/codeql-action/analyze@v3}]\n', true, 'flow-style steps'],
    ['on: push\njobs:\n  a:\n    steps:\n      - uses: github/codeql-action/init@v3\n', 'unsure', 'init only'],
    ['on: push\njobs:\n  a:\n    steps:\n      - uses: github/codeql-action/analyze@v3\n', 'unsure', 'analyze only'],
    ['on: push\njobs:\n  a:\n    steps:\n      - uses: github/codeql-action/init@v3\n  b:\n    steps:\n      - uses: github/codeql-action/analyze@v3\n', 'unsure', 'init and analyze in different jobs'],
    [steps, 'unsure', 'no on: key found, so nothing is ruled out'],
    [`on:\n  workflow_dispatch:\n${steps}`, 'unsure', 'manual trigger only'],
    [`on:\n  workflow_dispatch:\n  # push:\n${steps}`, 'unsure', 'a commented-out trigger'],
    [`on: workflow_dispatch\n# push\n${steps}`, 'unsure', 'a column-0 comment naming push'],
    [`on: workflow_dispatch # was push\n${steps}`, 'unsure', 'a trailing comment naming push'],
    [`on:\n  workflow_dispatch:\n    inputs:\n      schedule:\n        type: string\n${steps}`, 'unsure', 'a dispatch input named schedule'],
    [`on:\n  workflow_run:\n    workflows: ["push checks"]\n${steps}`, 'unsure', 'an event name inside a value'],
    [job('    if: false\n'), 'unsure', 'a job switched off with if: false'],
    [job('    if: ${{ false }}\n'), 'unsure', 'a job switched off with if: ${{ false }}'],
    ['on: push\njobs:\n  a:\n    steps:\n      - uses: github/codeql-action/init@v3\n        if: false\n      - uses: github/codeql-action/analyze@v3\n', 'unsure', 'a step switched off with if: false'],
    ['on: push\njobs:\n  a:\n    steps:\n      # - uses: github/codeql-action/init@v3\n      # - uses: github/codeql-action/analyze@v3\n      - uses: github/codeql-action/upload-sarif@v3\n', 'unsure', 'commented-out steps'],
    ['on: push\njobs:\n  a:\n    steps:\n      - run: echo "uses: github/codeql-action/init@v3 uses: github/codeql-action/analyze@v3"\n', 'unsure', 'step text inside a run step cannot be placed, so it is never ruled out'],
    ['on: push\njobs:\n  a:\n    steps:\n      - run: |\n          - uses: github/codeql-action/init@v3\n          - uses: github/codeql-action/analyze@v3\n', 'unsure', 'step lines inside a run script cannot be placed either'],
    ['on: push\njobs:\n  a:\n    steps:\n      - run: |2-\n          - uses: github/codeql-action/init@v3\n          - uses: github/codeql-action/analyze@v3\n', 'unsure', 'a |2- script header'],
    ['on: push\njobs:\n  a:\n    steps:\n      - name: >-\n          Initialise\n          CodeQL\n        uses: github/codeql-action/init@v3\n      - uses: github/codeql-action/analyze@v3\n', true, 'a folded name on the step\'s - line'],
    [`  on: push\n  jobs:\n    analyze:\n      steps:\n        - uses: github/codeql-action/init@v3\n        - uses: github/codeql-action/analyze@v3\n`, true, 'an indented document'],
    [`---\n  on: push\n  jobs:\n    analyze:\n      steps:\n        - uses: github/codeql-action/init@v3\n        - uses: github/codeql-action/analyze@v3\n`, true, 'an indented document after ---'],
    [`on: [\n  push,\n  pull_request\n]\n${steps}`, true, 'a flow trigger list over several lines'],
    [`on: {\n  workflow_dispatch: {}\n}\n${steps}`, 'unsure', 'a several-line flow trigger with dispatch only'],
    [`on:\n${steps}`, 'unsure', 'an empty on: cannot be placed'],
    ['on: push\nsteps:\n  - uses: github/codeql-action/init@v3\n  - uses: github/codeql-action/analyze@v3\n', 'unsure', 'steps outside any job'],
    ['on: push\njobs:\n  a:\n    steps:\n      - uses: github/codeql-action/upload-sarif@v3\n', false, 'upload-sarif for another scanner'],
    ['on: push\njobs:\n  a:\n    steps:\n      - uses: GitHub/CodeQL-Action/init@v3\n      - uses: GitHub/CodeQL-Action/analyze@v3\n', true, 'any capitalisation'],
    [`on: push\njobs:\n  a:\n    steps:\n      - "uses": github/codeql-action/init@v3\n      - uses : github/codeql-action/analyze@v3\n`, true, 'a quoted key and a space before the colon'],
    ['on: push\njobs:\n  a:\n    steps:\n      - uses: >-\n          github/codeql-action/init@v3\n      - uses: github/codeql-action/analyze@v3\n', 'unsure', 'a folded uses value'],
    ['on: push\njobs:\n  a:\n    steps:\n      - uses: github/codeql-action/autobuild@v3\n', 'unsure', 'other CodeQL steps placed with no init or analyze'],
    ['on: push\njobs:\n  a:\n    steps: [{name: Initialise, uses: github/codeql-action/init@v3}, {uses: github/codeql-action/analyze@v3}]\n', true, 'flow-style steps with names'],
    [`on: >-\n  push\n${steps}`, 'unsure', 'a folded trigger'],
    [`on: &t push\n${steps}`, 'unsure', 'an anchored trigger'],
    [`on: !!str push\n${steps}`, 'unsure', 'a tagged trigger'],
    [`on:\n  release:\n    types: [published]\n${steps}`, 'unsure', 'a trigger outside both lists is never ruled out'],
    [`on: { workflow_dispatch: {}\n  , push: {} }\n${steps}`, true, 'a comma-first flow map'],
    [`on: repository_dispatch\n${steps}`, 'unsure', 'repository_dispatch only'],
    ['on: push\njobs:\n  off:\n    if: false\n    steps:\n      - &init\n        uses: github/codeql-action/init@v3\n      - &analyze\n        uses: github/codeql-action/analyze@v3\n  live:\n    steps:\n      - *init\n      - *analyze\n', 'unsure', 'a live job that reuses steps through aliases'],
    ['on: push\njobs:\n  off:\n    if: false\n    steps:\n      - uses: github/codeql-action/init@v3\n      - uses: github/codeql-action/analyze@v3\n  other:\n    steps:\n      - run: |\n          uses: github/codeql-action/init@v3\n', 'unsure', 'one ruled-out copy never hides a step the reader could not place'],
    ['on: push\njobs:\n  a:\n    steps:\n      - uses: ./.github/actions/codeql\n', 'unsure', 'a composite action named after CodeQL is never ruled out'],
    // Every "no" rests only on what was read (N10, N11).
    [`name: &ev push\non:\n  - workflow_dispatch\n  - *ev\n${steps}`, 'unsure', 'a trigger given by an alias'],
    [`on:\n  workflow_dispatch:\n  ? push\n${steps}`, 'unsure', 'a complex-key trigger'],
    [`on:\n  workflow_dispatch:\n  &p push:\n${steps}`, 'unsure', 'an anchored trigger key'],
    [`on:\n  workflow_dispatch:\n  !!str push:\n${steps}`, 'unsure', 'a tagged trigger key'],
    [`on:\n  workflow_dispatch:\n  <<: *t\n${steps}`, 'unsure', 'a merge key in the triggers'],
    [`on: {workflow_dispatch: {}, push}\n${steps}`, 'unsure', 'a flow-map trigger with no value'],
    [`on: {workflow_dispatch: {}, &p push: {}}\n${steps}`, 'unsure', 'an anchored flow-map trigger'],
    [`on: {workflow_dispatch: {inputs: {a: {type: string}}}}\n${steps}`, 'unsure', 'a nested flow map with dispatch only'],
    ['on: workflow_dispatch\njobs:\n  a:\n    steps:\n      - uses: github/codeql-action/init@v3\n      - uses: github/codeql-action/analyze@v3\n', 'unsure', 'dispatch only, inline'],
    ['on: push\njobs:\n  a:\n    steps:\n      - run: echo\n        if: false\n      -\n        uses: github/codeql-action/init@v3\n      - # analyse\n        uses: github/codeql-action/analyze@v3\n', true, 'bare and comment-only step lines start their own steps'],
    ['on: push\njobs:\n  a:\n    steps:\n      - uses: github/codeql-action/init@v3\n        with:\n          if: false\n      - uses: github/codeql-action/analyze@v3\n        env:\n          if: false\n', true, 'an if: false under with or env does not switch a step off'],
    ['on: push\njobs:\n  a:\n    steps: [{uses: github/codeql-action/init@v3, with: {if: false}}, {uses: github/codeql-action/analyze@v3}]\n', true, 'an if: false nested in a flow step does not switch it off'],
    ['on: push\njobs:\n  a:\n    steps: [{if: false, uses: github/codeql-action/init@v3}, {uses: github/codeql-action/analyze@v3}]\n', 'unsure', 'a flow step switched off with if: false'],
    ['on: push\njobs:\n  a:\n    steps: [{if: "${{ false }}", uses: github/codeql-action/init@v3}, {uses: github/codeql-action/analyze@v3}]\n', true, 'a quoted switch-off is not read, which only keeps default setup off'],
    ['on: push\njobs:\n  a:\n    steps:\n      - uses: github/codeql-action/init@v3\n        with:\n          config: |\n            uses: github/codeql-action/analyze@v3\n      - uses: github/codeql-action/analyze@v3\n        if: false\n', 'unsure', 'a mention inside a with: script is never ruled out'],
    ['on: push\njobs:\n  a:\n    steps:\n      - uses: "github/codeql-action\\/init@v3"\n      - uses: "github/codeql\\x2Daction/analyze@v3"\n', 'unsure', 'escapes in a quoted uses value (O1)'],
    // A "no" rests only on a search of every byte, raw and decoded (N18).
    ['on: push\njobs:\n  a:\n    steps:\n      - uses:\n          "github/codeql\\x2Daction/init@v3"\n      - uses: github/codeql-action/analyze@v3\n', 'unsure', 'an escaped uses value on the next line'],
    ['on: push\njobs:\n  a:\n    steps:\n      - uses: "github/code\\x71l-action/init@v3"\n', 'unsure', 'an escape that spells codeql itself'],
    ['on: push\njobs:\n  a:\n    steps:\n      - uses: "github/code\\\n          ql-action/init@v3"\n', 'unsure', 'an escaped line break inside codeql'],
    ['on: push\njobs:\n  a:\n    steps:\n      - uses: "github/\\u0063odeql-action/init@v3"\n      - uses: "github/\\U00000063odeql-action/analyze@v3"\n', 'unsure', '\\u and \\U escapes'],
    ['on: {workflow_dispatch: {inputs: {a: {description: "{"}}}, push: {paths-ignore: ["}"]}}\njobs:\n  a:\n    steps:\n      - uses: github/codeql-action/init@v3\n      - uses: github/codeql-action/analyze@v3\n', 'unsure', 'quoted braces in a flow trigger never give no'],
    ['on: push\njobs:\n  a:\n    steps: [{name: "x}, {if: false, a: y", uses: github/codeql-action/init@v3}, {uses: github/codeql-action/analyze@v3}]\n', 'unsure', 'a quoted }, { in a flow step never gives no'],
    ['on: push\n# CodeQL runs elsewhere\njobs:\n  a:\n    steps:\n      - run: echo hi\n', 'unsure', 'a comment naming CodeQL is checked by hand'],
    ['on: push\njobs:\n  a:\n    steps:\n      - run: echo hi\n', false, 'no CodeQL anywhere'],
    ['%TAG ! tag:yaml.org,2002:\n---\non: push\njobs:\n  a:\n    steps:\n      - run: echo hi\n', 'unsure', 'a %TAG directive'],
    ['on: push\njobs:\n  a:\n    steps:\n      - uses: !!binary Z2l0aHViL2NvZGVxbC1hY3Rpb24vaW5pdEB2Mw==\n', 'unsure', 'a binary uses value'],
    ['on: push\u0000\njobs: {}\n', 'unsure', 'a NUL byte'],
    ['on: push\njobs:\n  a:\n    steps:\n      - uses: "github/code\\\r        ql-action/init@v3"\n', 'unsure', 'an escaped lone CR line break inside codeql (N24)'],
    ['on: push\njobs:\n  a:\n    steps:\n      - uses: "github/code\\\u2028        ql-action/init@v3"\n', 'unsure', 'an escaped LS line break inside codeql (N24)'],
    ['on: push\njobs:\n  a:\n    steps:\n      - uses: "github/code\\\u0085        ql-action/init@v3"\n', 'unsure', 'an escaped NEL line break inside codeql (N24)'],
    ['on: push\njobs:\n  a:\n    steps:\n      - uses: "github/code\\\u2029        ql-action/init@v3"\n', 'unsure', 'an escaped PS line break inside codeql (N24)'],
    ['on: push\r\njobs:\r\n  a:\r\n    steps:\r\n      - uses: github/codeql-action/upload-sarif@v3\r\n', false, 'upload-sarif only, CRLF'],
    ['\uFEFF%TAG !e! tag:yaml.org,2002:\n---\non: push\njobs:\n  a:\n    steps:\n      - uses: !e!binary Z2l0aHViL2NvZGVxbC1hY3Rpb24vaW5pdEB2Mw==\n', 'unsure', 'a %TAG directive after a BOM (N25)'],
    ['on: push\njobs:\n  a:\n    steps:\n      - uses: !<tag:yaml.org,2002:%62inary> Z2l0aHViL2NvZGVxbC1hY3Rpb24vaW5pdEB2Mw==\n', 'unsure', 'a verbatim escaped tag (N25)'],
    ['on: push\njobs:\n  a:\n    steps:\n      - uses: !!%62inary Z2l0aHViL2NvZGVxbC1hY3Rpb24vaW5pdEB2Mw==\n', 'unsure', 'an escaped shorthand tag (N25)'],
    ['on: push\njobs:\n  a:\n    steps:\n      - uses: example/github/codeql-action/upload-sarif@v1\n', 'unsure', 'another action whose path ends like upload-sarif (N26)'],
    ['on: push\njobs:\n  a:\n    steps:\n      - uses: xgithub/codeql-action/upload-sarif@v3\n', 'unsure', 'another owner named like github (N26)'],
    ['on: push\njobs:\n  a:\n    steps:\n      - run: echo hi!!\n      - uses: !!str github/codeql-action/upload-sarif@v3\n', false, 'a !!str upload-sarif step and !! in a script'],
    ['on: push\njobs:\n  a:\n    steps:\n      - uses: "github/codeql-action/upload-sarif@v3"\n      - uses: "github/codeql-action/upload-sarif\\x40v3"\n', 'unsure', 'an escape near upload-sarif is never trusted blind'],
  ]) assert.equal(security.runsCodeql(text), runs, why);
  // A default ref GitHub cannot resolve is unreadable, never "not merged".
  const noRef = security.ghSecurityReader('o/r', { spawn: fakeGh({
    'repos/o/r': repoRead, 'repos/o/r/code-scanning/default-setup': { state: 'configured' },
    'repos/o/r/contents/.github/toolkit-programme.json?ref=main': 'gh: No commit found for the ref main (HTTP 404)',
  }, []) });
  assert.equal(noRef.binding.status, 'unreadable');
  // No visibility: nothing is guessed.
  assert.deepEqual(security.ghSecurityReader('o/x', { spawn: fakeGh({ 'repos/o/x': { default_branch: 'main' } }, []) }), { ok: false, reason: 'visibility-unreadable' });
});

test('SE-09: the writer calls only the endpoints for the fixes it is given, and names refusals', () => {
  const writes = [];
  const writer = (command, args, options) => { writes.push({ args: args.slice(1), input: options.input }); return { status: 0, stdout: '', stderr: '' }; };
  const results = security.ghSecurityWriter('o/r', { alerts: true, security_updates: false, secret_scanning: true, code_scanning: false, private_reporting: true, allow_auto_merge: false }, { spawn: writer });
  assert.deepEqual(results.map(entry => [entry.setting, entry.ok]), [['alerts', true], ['secret_scanning', true], ['private_reporting', true]]);
  assert.deepEqual(writes.map(entry => entry.args.slice(0, 2)), [['-X', 'PUT'], ['-X', 'PATCH'], ['-X', 'PUT']]);
  assert.deepEqual(JSON.parse(writes[1].input), { security_and_analysis: { secret_scanning: { status: 'enabled' }, secret_scanning_push_protection: { status: 'enabled' } } });
  writes.length = 0;
  security.ghSecurityWriter('o/p', { secret_scanning: true, code_security: true, paid: true }, { spawn: writer });
  assert.deepEqual(writes.map(entry => JSON.parse(entry.input)), [
    { security_and_analysis: { secret_scanning: { status: 'enabled' }, secret_scanning_push_protection: { status: 'enabled' } } },
  ], 'old paid plan keys are ignored: never Secret Protection or Code Security');
  writes.length = 0;
  security.ghSecurityWriter('o/p', { code_scanning: true }, { spawn: writer });
  assert.deepEqual(writes.map(entry => [entry.args[2], JSON.parse(entry.input)]), [['repos/o/p/code-scanning/default-setup', { state: 'configured' }]], 'CodeQL default setup is turned on, never off');
  writes.length = 0;
  const answer = stderr => security.ghSecurityWriter('o/r', { alerts: true }, { spawn: () => ({ status: 1, stdout: '', stderr }) })[0].reason;
  assert.equal(answer('gh: Secret Protection is not available on this plan (HTTP 403)'), 'not-on-plan');
  assert.equal(answer('gh: This setting is disabled by your organization (HTTP 422)'), 'refused-by-policy');
  assert.equal(answer('gh: Must have admin rights to Repository. (HTTP 403)'), 'forbidden');
  assert.equal(answer('gh: Resource protected by organization SAML enforcement (HTTP 403)'), 'forbidden', 'SAML is not a policy refusal');
  assert.equal(answer('gh: API rate limit exceeded for the explanation of the plan (HTTP 403)'), 'forbidden', 'a rate limit is not a plan refusal');
  assert.equal(answer('gh: Validation Failed (HTTP 422)'), 'gh-request-failed');
});

test('SE-09b: no run ever writes GitHub Secret Protection or Code Security (I2)', async (t) => {
  for (const visibility of ['public', 'private', 'internal']) {
    for (const paid of [null, 'off', 'on']) {
      await t.test(`${visibility}, paid_security ${paid}`, (st) => {
        const root = repo(st, { '.github/toolkit-programme.json': binding(null, paid) });
        const before = security.dependencySecurity(root, { reader: reader({
          ...(visibility === 'public' ? {} : { visibility, private_reporting: 'not-on-plan' }),
          alerts: 'disabled', security_updates: 'disabled', ...PAID_OFF, binding: merged(null, paid),
        }) });
        const sent = [];
        const spawn = (command, args, options) => { sent.push({ args, input: options.input || '' }); return { status: 0, stdout: '', stderr: '' }; };
        security.applySecurity(root, before, { writer: (slug, plan) => security.ghSecurityWriter(slug, plan, { spawn }), fileWriter: () => [], reread: () => before });
        assert.ok(sent.length >= 2, 'the free Dependabot settings are still written');
        for (const call of sent) assert.doesNotMatch(call.input, /secret_protection|code_security/, JSON.stringify(call));
        const settingsWrites = sent.filter(call => call.input.includes('security_and_analysis') || call.args.some(arg => /code-scanning/.test(arg)));
        assert.equal(settingsWrites.length, visibility === 'public' ? 2 : 0, 'secret scanning and CodeQL only on a public repository');
      });
    }
  }
});

const TEMPLATE = fs.readFileSync(path.join(ROOT, ...security.WORKFLOW_TEMPLATE_REL.split('/')), 'utf8').replace(/\r\n/g, '\n');

test('SE-10: the auto-merge workflow stays guarded, and this repository carries the current copy', () => {
  assert.ok(TEMPLATE.startsWith('# Toolkit dependency auto-merge v6.'));
  assert.match(TEMPLATE, /^on:\n {2}pull_request:\n {4}types: \[opened, reopened, synchronize, edited\]\n/m, 'never pull_request_target');
  assert.doesNotMatch(TEMPLATE, /pull_request_target|actions\/checkout|secrets\./, 'no PR code checkout and no secrets');
  assert.doesNotMatch(TEMPLATE.split('\njobs:\n')[0], /^permissions:/m, 'no workflow-wide permissions');
  const jobs = jobBlocks(TEMPLATE);
  for (const [name, text] of Object.entries(jobs)) assert.match(text, /^ {4}permissions:\n/m, `${name} sets its own permissions`);
  assert.match(jobs['auto-merge'], /^ {4}permissions:\n {6}contents: write\n {6}pull-requests: write\n/m);
  assert.match(jobs.disarm, /^ {4}permissions:\n {6}contents: write\n {6}pull-requests: write\n {4}steps:/m, 'the turn-off job has the rights GitHub documents for auto-merge, no more');
  assert.match(jobs['auto-merge'], /^ {4}concurrency:\n/m);
  assert.doesNotMatch(jobs.disarm, /concurrency/, 'a turn-off run is never a waiting run a newer one cancels (I7)');
  assert.doesNotMatch(TEMPLATE.split('\njobs:\n')[0], /concurrency/, 'no workflow-wide concurrency');
  for (const uses of TEMPLATE.match(/uses: \S+/g)) assert.match(uses, /@[0-9a-f]{40}$/, `${uses} is pinned to a full SHA`);
  assert.match(TEMPLATE, /contents\/\.github\/toolkit-programme\.json\?ref=\$DEFAULT_BRANCH/, 'the policy is read from the default branch');
  assert.match(TEMPLATE, /github_actions \/\/ "owner"/, 'GitHub Actions updates default to the owner');
  assert.deepEqual([...new Set(TEMPLATE.match(/gh pr merge [^\n]*/g))].sort(), ['gh pr merge --auto --merge --match-head-commit "$HEAD_SHA" "$PR_URL"', 'gh pr merge --disable-auto "$PR_URL"'], 'merge commits only, through auto-merge, pinned to the checked head');
  assert.equal(security.workflowState(ROOT), 'current');
  const own = security.dependencySecurity(ROOT, { offline: true });
  assert.equal(own.checks.S3.status, 'ok', 'this repository covers its own ecosystems');
  // Two repository-only additions. The GitHub Actions entry also reads the folders of Toolkit's own
  // templates, with a group for majors and one for security fixes (action-pin-updates.test.cjs checks
  // them); a governed repository has no templates. And the npm group leaves out acorn, the readers-first check's parser,
  // which the programme binding holds, and a security-update group of acorn alone follows it, so an
  // acorn update or security fix is a pull request of its own (toolkit-readers-first.test.cjs checks
  // the hold, the exclusion and the group). Everything else is exactly the config Toolkit writes.
  const ownConfig = fs.readFileSync(path.join(ROOT, '.github', 'dependabot.yml'), 'utf8').replace(/\r\n/g, '\n');
  const acornHold = /\n {8}# acorn \(the readers-first check's parser\)[^\n]*\n(?: {8}#[^\n]*\n)* {8}exclude-patterns: \["acorn"\]\n(?: {6}#[^\n]*\n)* {6}npm-held-acorn-security:\n {8}applies-to: security-updates\n {8}patterns: \["acorn"\]\n/g;
  assert.equal((ownConfig.match(acornHold) || []).length, 1, 'the acorn hold, once, at the end of the npm entry');
  const templateFolders = /\n(?: {4}#[^\n]*\n)* {4}directories:\n {6}- "\/"\n(?: {6}- "\/[\w./-]+"\n)+/g;
  const templateGroups = /\n(?: {6}#[^\n]*\n)* {6}github-actions-major:\n {8}group-by: "dependency-name"\n {8}update-types: \["major"\]\n {6}github-actions-security:\n {8}applies-to: security-updates\n {8}patterns: \["\*"\]\n/g;
  for (const addition of [templateFolders, templateGroups]) assert.equal((ownConfig.match(addition) || []).length, 1, 'the template folders and their groups, once each');
  assert.equal(ownConfig.replace(acornHold, '\n').replace(templateFolders, '\n    directory: "/"\n').replace(templateGroups, '\n'), security.renderDependabotConfig(security.detectEcosystems(ROOT)), 'this repository carries the config Toolkit writes, the acorn hold and the template folders aside');
});

// Each job's text, by name.
function jobBlocks(text) {
  const jobs = {};
  const body = text.split('\njobs:\n')[1];
  let name = null;
  for (const line of body.split('\n')) {
    const start = /^ {2}([\w-]+):$/.exec(line);
    if (start) { name = start[1]; jobs[name] = ''; continue; }
    if (name) jobs[name] += `${line}\n`;
  }
  return jobs;
}

// The shell of each `run: |` block in the workflow, by job.
function runBlocks(text) {
  const blocks = {};
  let job = null;
  const lines = text.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const name = /^ {2}([\w-]+):$/.exec(lines[index]);
    if (name) job = name[1];
    const run = /^( *)run: \|$/.exec(lines[index]);
    if (!run) continue;
    const indent = run[1].length + 2;
    const body = [];
    while (index + 1 < lines.length && (lines[index + 1].trim() === '' || lines[index + 1].startsWith(' '.repeat(indent)))) body.push(lines[(index += 1)].slice(indent));
    blocks[job] = body.join('\n');
  }
  return blocks;
}

// Evaluates a job's `if:` for one event the way GitHub does for these operators (==, !=, &&, ||,
// parentheses, strings, and an object being truthy). Anything else in the expression throws.
function evaluateIf(expression, context) {
  const lookup = name => name.split('.').slice(1).reduce((value, key) => (value == null ? undefined : value[key]), context);
  const code = expression
    .replace(/github(?:\.[\w]+)+/g, name => JSON.stringify(lookup(name) === undefined ? null : lookup(name)))
    .replace(/==/g, '===').replace(/!=(?!=)/g, '!==');
  if (/[^\s()'"&|!=\w\[\]{}:,.-]/.test(code.replace(/'[^']*'|"[^"]*"/g, ''))) throw new Error(`unexpected expression: ${expression}`);
  // eslint-disable-next-line no-new-func
  return Boolean(Function(`"use strict"; return (${code});`)());
}

const DEPENDABOT = 'dependabot[bot]';
const PERSON = 'someone';
const event = (action, actor, triggering = actor, extra = {}) => ({ actor, triggering_actor: triggering, event: { action, pull_request: { user: { login: extra.author || DEPENDABOT } }, ...(extra.changes ? { changes: extra.changes } : {}) } });
// Which job runs for each event x actor x first run or re-run (I7).
const CONDITIONS = [
  { id: 'C01 Dependabot opens it', context: event('opened', DEPENDABOT), runs: ['auto-merge'] },
  { id: 'C02 Dependabot pushes (a rebase)', context: event('synchronize', DEPENDABOT), runs: ['auto-merge'] },
  { id: 'C03 Dependabot reopens it', context: event('reopened', DEPENDABOT), runs: ['auto-merge'] },
  { id: 'C04 someone else pushes to it', context: event('synchronize', PERSON), runs: ['disarm'] },
  { id: 'C05 someone else reopens it', context: event('reopened', PERSON), runs: ['disarm'] },
  { id: 'C06 someone re-runs a run Dependabot started', context: event('synchronize', DEPENDABOT, PERSON), runs: ['disarm'] },
  { id: 'C07 someone re-runs the opening run', context: event('opened', DEPENDABOT, PERSON), runs: ['disarm'] },
  { id: 'C08 a title edit', context: event('edited', PERSON, PERSON, { changes: { title: { from: 'x' } } }), runs: [] },
  { id: 'C09 a base branch edit', context: event('edited', PERSON, PERSON, { changes: { base: { ref: { from: 'main' } } } }), runs: ['disarm'] },
  { id: 'C10 a pull request someone else opened', context: event('opened', PERSON, PERSON, { author: PERSON }), runs: [] },
  { id: 'C11 Dependabot pushes to someone else\'s pull request', context: event('synchronize', DEPENDABOT, DEPENDABOT, { author: PERSON }), runs: [] },
];

test('SE-11 (CONDITIONS): which job runs, by event, actor and re-run, evaluated', async (t) => {
  const jobs = jobBlocks(TEMPLATE);
  const conditions = Object.fromEntries(Object.entries(jobs).map(([name, text]) => [name, /^ {4}if: (.+)$/m.exec(text)[1]]));
  assert.deepEqual(Object.keys(conditions).sort(), ['auto-merge', 'disarm']);
  for (const row of CONDITIONS) {
    await t.test(row.id, () => {
      const runs = Object.keys(conditions).filter(name => evaluateIf(conditions[name], row.context)).sort();
      assert.deepEqual(runs, row.runs);
    });
  }
});

const HAS_SHELL = process.platform !== 'win32' && ['bash', 'jq', 'base64'].every(tool => childProcess.spawnSync('sh', ['-c', `command -v ${tool}`]).status === 0);

// Runs one job's shell with a fake `gh` that answers from the row, keeps the auto-merge state in a
// file, and logs every call.
function runJob(t, job, env) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-auto-merge-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const log = path.join(folder, 'gh.log');
  const state = path.join(folder, 'armed');
  fs.writeFileSync(state, env.FAKE_ARMED || 'false');
  fs.writeFileSync(path.join(folder, 'gh'), [
    '#!/usr/bin/env bash',
    'echo "$*" >> "$GH_LOG"',
    'if [ "$1" = api ]; then',
    '  case "$2" in',
    '    */contents/*) if [ -n "${FAKE_BINDING_FAIL:-}" ]; then exit 1; fi; printf "%s" "$FAKE_BINDING" | base64; exit 0 ;;',
    '    */rules/branches/*) if [ -n "${FAKE_RULES_FAIL:-}" ]; then exit 1; fi; echo "$FAKE_REQUIRED"; exit 0 ;;',
    // The files read asks for every page, so its address is not the second word.
    '    --paginate) if [ -n "${FAKE_FILES_FAIL:-}" ]; then exit 1; fi; printf "%s\\n" "${FAKE_FILES:-}"; exit 0 ;;',
    '    */pulls/*/commits*) if [ -n "${FAKE_COMMITS_FAIL:-}" ]; then exit 1; fi; echo "$FAKE_FOREIGN"; exit 0 ;;',
    '  esac',
    'fi',
    'if [ "$1 $2" = "pr view" ]; then',
    '  case "$*" in',
    '    *autoMergeRequest*) if [ -n "${FAKE_VIEW_FAIL:-}" ]; then exit 1; fi; cat "$FAKE_STATE" ;;',
    '    *headRefOid*) echo "$FAKE_HEAD" ;;',
    '    *comments*) echo "$FAKE_COMMENTS" ;;',
    '  esac',
    '  exit 0',
    'fi',
    'if [ "$1 $2" = "pr merge" ]; then',
    '  case "$*" in',
    '    *--disable-auto*) if [ -z "${FAKE_STUCK:-}" ]; then echo false > "$FAKE_STATE"; fi ;;',
    '    *--auto*) echo true > "$FAKE_STATE" ;;',
    '  esac',
    'fi',
    'exit 0',
    '',
  ].join('\n'), { mode: 0o755 });
  const result = childProcess.spawnSync('bash', ['-c', runBlocks(TEMPLATE)[job]], {
    encoding: 'utf8', env: { ...process.env, PATH: `${folder}${path.delimiter}${process.env.PATH}`, GH_LOG: log, FAKE_STATE: state, ...env },
  });
  const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
  return {
    calls, code: result.status, stdout: result.stdout, armedAfter: fs.readFileSync(state, 'utf8').trim() === 'true',
    armed: /pr merge --auto --merge --match-head-commit abc123 /.test(calls), disarmed: /pr merge --disable-auto/.test(calls), commented: /pr comment/.test(calls),
  };
}

const patch = (prevVersion = '1.2.3', updateType = 'version-update:semver-patch') => JSON.stringify([{ dependencyName: 'x', prevVersion, newVersion: '', updateType }]);
const BASE_ENV = Object.freeze({
  REPOSITORY: 'o/r', BASE: 'main', DEFAULT_BRANCH: 'main', PR_URL: 'https://github.com/o/r/pull/1', PR_NUMBER: '1', HEAD_SHA: 'abc123',
  UPDATE_TYPE: 'version-update:semver-patch', ECOSYSTEM: 'npm_and_yarn', MAINTAINER_CHANGES: 'false', UPDATED_DEPENDENCIES: patch(),
  FAKE_BINDING: binding(PATCH_MINOR), FAKE_REQUIRED: '1', FAKE_ARMED: 'false', FAKE_COMMENTS: '0', FAKE_FOREIGN: '0', FAKE_HEAD: 'abc123',
});
const WORKFLOW = [
  { id: 'W01 patch, everything allowed: auto-merge on, pinned to the head', env: {}, expect: { armed: true, commented: false } },
  { id: 'W02 minor from 1.x: auto-merge on', env: { UPDATE_TYPE: 'version-update:semver-minor', UPDATED_DEPENDENCIES: patch('1.2.3', 'version-update:semver-minor') }, expect: { armed: true } },
  { id: 'W03 binding off on the default branch, armed before: turned off and flagged for the owner', env: { FAKE_BINDING: binding(), FAKE_ARMED: 'true' }, expect: { armed: false, disarmed: true, commented: true, armedAfter: false } },
  { id: 'W04 binding unreadable: flagged for the owner, never armed', env: { FAKE_BINDING_FAIL: '1' }, expect: { armed: false, commented: true } },
  { id: 'W05 rules unreadable: no auto-merge, flagged for the owner', env: { FAKE_RULES_FAIL: '1' }, expect: { armed: false, commented: true } },
  { id: 'W06 no required check: no auto-merge, flagged for the owner', env: { FAKE_REQUIRED: '0' }, expect: { armed: false, commented: true } },
  { id: 'W07 major: flagged', env: { UPDATE_TYPE: 'version-update:semver-major' }, expect: { armed: false, commented: true } },
  { id: 'W08 unknown update type: flagged', env: { UPDATE_TYPE: '' }, expect: { armed: false, commented: true } },
  { id: 'W09 maintainers changed: flagged', env: { MAINTAINER_CHANGES: 'true' }, expect: { armed: false, commented: true } },
  { id: 'W10 GitHub Actions, default owner: flagged', env: { ECOSYSTEM: 'github_actions' }, expect: { armed: false, commented: true } },
  { id: 'W11 GitHub Actions, binding says auto-merge: allowed', env: { ECOSYSTEM: 'github_actions', FAKE_BINDING: binding({ auto_merge: 'patch-minor', github_actions: 'auto-merge' }) }, expect: { armed: true } },
  { id: 'W12 minor from 0.x: flagged', env: { UPDATE_TYPE: 'version-update:semver-minor', UPDATED_DEPENDENCIES: patch('0.4.1', 'version-update:semver-minor') }, expect: { armed: false, commented: true } },
  { id: 'W13 patch from 0.0.x: flagged', env: { UPDATED_DEPENDENCIES: patch('0.0.3') }, expect: { armed: false, commented: true } },
  { id: 'W14 patch from 0.x: allowed', env: { UPDATED_DEPENDENCIES: patch('0.4.1') }, expect: { armed: true } },
  { id: 'W15 update details unreadable: flagged', env: { UPDATED_DEPENDENCIES: 'not json' }, expect: { armed: false, commented: true } },
  { id: 'W16 flagged while armed: turned off too', env: { UPDATE_TYPE: 'version-update:semver-major', FAKE_ARMED: 'true' }, expect: { armed: false, disarmed: true, commented: true, armedAfter: false } },
  { id: 'W17 flagged again: one comment only', env: { UPDATE_TYPE: 'version-update:semver-major', FAKE_COMMENTS: '1' }, expect: { armed: false, commented: false } },
  { id: 'W18 a commit that is not Dependabot\'s: flagged', env: { FAKE_FOREIGN: '1' }, expect: { armed: false, commented: true } },
  { id: 'W19 commits unreadable: flagged', env: { FAKE_COMMITS_FAIL: '1' }, expect: { armed: false, commented: true } },
  { id: 'W20 the head moved while it ran (a newer push, or a re-run of an older run): flagged', env: { FAKE_HEAD: 'def456' }, expect: { armed: false, commented: true } },
  { id: 'W21 the base is not the default branch: flagged, and the binding is never read there', env: { BASE: 'develop' }, expect: { armed: false, commented: true, never: /contents\/.*ref=develop/ } },
  { id: 'W22 the auto-merge state cannot be read when turning it off: the job fails', env: { FAKE_BINDING: binding(), FAKE_VIEW_FAIL: '1' }, expect: { code: 1, commented: false } },
];
const DISARM = [
  { id: 'D01 a push by someone else while armed: off, owner told', env: { ACTION: 'synchronize', FAKE_ARMED: 'true' }, expect: { disarmed: true, commented: true, armedAfter: false, said: /someone other than Dependabot/ } },
  { id: 'D02 a push by someone else, not armed: owner told', env: { ACTION: 'synchronize' }, expect: { disarmed: false, commented: true } },
  { id: 'D03 the base branch changed', env: { ACTION: 'edited', FAKE_ARMED: 'true' }, expect: { disarmed: true, commented: true, said: /base branch changed/ } },
  { id: 'D04 told once only', env: { ACTION: 'synchronize', FAKE_COMMENTS: '1' }, expect: { commented: false } },
  { id: 'D05 gh cannot read the state: the job fails and says nothing (I7)', env: { ACTION: 'synchronize', FAKE_VIEW_FAIL: '1' }, expect: { code: 1, commented: false } },
  { id: 'D06 auto-merge will not turn off: the job fails and says nothing (I7)', env: { ACTION: 'synchronize', FAKE_ARMED: 'true', FAKE_STUCK: '1' }, expect: { code: 1, commented: false, armedAfter: true } },
];

test('SE-12 (WORKFLOW, DISARM): the workflow\'s runtime branches, run with a fake gh', { skip: HAS_SHELL ? false : 'needs bash, jq and base64 (not on Windows)' }, async (t) => {
  for (const [job, rows] of [['auto-merge', WORKFLOW], ['disarm', DISARM]]) {
    for (const row of rows) {
      await t.test(row.id, (st) => {
        const result = runJob(st, job, { ...BASE_ENV, ...row.env });
        assert.equal(result.code, row.expect.code === undefined ? 0 : row.expect.code, `${result.stdout}\n${result.calls}`);
        for (const key of ['armed', 'disarmed', 'commented', 'armedAfter']) if (key in row.expect) assert.equal(result[key], row.expect[key], `${key}\n${result.calls}`);
        if (row.expect.said) assert.match(result.stdout, row.expect.said);
        if (row.expect.never) assert.doesNotMatch(result.calls, row.expect.never);
        if (row.expect.code) assert.doesNotMatch(result.stdout, /Auto-merge stays off|Flagged for the owner/, 'nothing claimed after a failure');
        assert.doesNotMatch(result.calls, /pr merge (?!--auto --merge --match-head-commit abc123 |--disable-auto)/, 'no other merge');
      });
    }
  }
});

// The held-package list (dependency_updates.hold, owner decision INT-TK421-1620): a package named there
// never auto-merges, whatever the policy, so a vetted package waits for its vet and the owner's merge
// without its Dependabot pull requests being ignored. Only no list, an empty one or a list of plain
// names reads; anything else holds every update. Red on the base: W01-like updates of a held package
// are armed under patch-minor, and an unreadable list is never read at all.
const updates = (...names) => JSON.stringify(names.map(dependencyName => ({ dependencyName, prevVersion: '1.2.3', newVersion: '', updateType: 'version-update:semver-patch' })));
const holding = (hold, policy = PATCH_MINOR) => binding({ ...policy, hold });
const HELD_SAID = name => new RegExp(`^Flagged for the owner: ${name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')} is held in the programme binding: it needs its vet and the owner's merge$`, 'm');
const UNREADABLE_SAID = /^Flagged for the owner: the held-package list in the programme binding could not be read$/m;
const HOLD = [
  { id: 'H01 a held package: flagged, never armed', env: { FAKE_BINDING: holding(['acorn']), UPDATED_DEPENDENCIES: updates('acorn') }, expect: { armed: false, commented: true, said: HELD_SAID('acorn') } },
  { id: 'H02 a held package armed before: turned off', env: { FAKE_BINDING: holding(['acorn']), UPDATED_DEPENDENCIES: updates('acorn'), FAKE_ARMED: 'true' }, expect: { armed: false, disarmed: true, commented: true, armedAfter: false } },
  { id: 'H03 held with the policy off: named as held', env: { FAKE_BINDING: holding(['acorn'], { auto_merge: 'off' }), UPDATED_DEPENDENCIES: updates('acorn') }, expect: { armed: false, commented: true, said: HELD_SAID('acorn') } },
  { id: 'H04 held in another letter case, inside a grouped update', env: { FAKE_BINDING: holding(['Acorn']), UPDATED_DEPENDENCIES: updates('left-pad', 'acorn') }, expect: { armed: false, commented: true, said: HELD_SAID('acorn') } },
  { id: 'H05 a scoped name held', env: { FAKE_BINDING: holding(['@types/node']), UPDATED_DEPENDENCIES: updates('@types/node') }, expect: { armed: false, commented: true, said: HELD_SAID('@types/node') } },
  { id: 'H06 another package held: auto-merge on', env: { FAKE_BINDING: holding(['acorn']), UPDATED_DEPENDENCIES: updates('x') }, expect: { armed: true, commented: false } },
  { id: 'H07 an empty list: auto-merge on', env: { FAKE_BINDING: holding([]), UPDATED_DEPENDENCIES: updates('acorn') }, expect: { armed: true, commented: false } },
  { id: 'H08 the longest name reads', env: { FAKE_BINDING: holding(['a'.repeat(214)]), UPDATED_DEPENDENCIES: updates('x') }, expect: { armed: true } },
  { id: 'H09 a list, but the updated packages cannot be read: flagged', env: { FAKE_BINDING: holding(['acorn']), UPDATED_DEPENDENCIES: 'not json' }, expect: { armed: false, commented: true, said: /could not be read, so the held-package list could not be checked/ } },
  { id: 'H10 a list, but an update has no name: flagged', env: { FAKE_BINDING: holding(['acorn']), UPDATED_DEPENDENCIES: JSON.stringify([{ prevVersion: '1.2.3' }]) }, expect: { armed: false, commented: true, said: /could not be checked/ } },
  { id: 'H11 no dependency_updates at all: the policy-off flag, not the list', env: { FAKE_BINDING: binding() }, expect: { armed: false, commented: true, said: /auto-merge is off in the programme binding/ } },
];
// The always-ask list (task_prs.ask_owner, owner-ask.cjs): GitHub merges a Dependabot update by itself, so this is the one
// place that can hold one that changes a listed file. The list's own matcher says which files each pattern covers, and
// the shell must agree with it on every pair. Red on the base: each of these was armed.
const { AskList } = require('../../skills/github-program-reconciler/scripts/owner-ask.cjs');
const listing = (value, extra = {}) => JSON.stringify({ ...JSON.parse(binding(PATCH_MINOR)), task_prs: { auto_merge: 'after-gates', ask_owner: value }, ...extra });
const entry = (...paths) => [{ words: 'What it costs', paths }];
const LISTED = /^Flagged for the owner: it changes a file under "What it costs" on the always-ask list$/m;
const LIST_UNREAD = /^Flagged for the owner: the always-ask list in the programme binding could not be read$/m;
const FILES_UNREAD = /could not be read in full, so the always-ask list could not be checked/;
const changed = (...names) => names.map(name => JSON.stringify([name].flat())).join('\n');
const PATTERNS = ['package.json', 'package*.json', 'apps/**', 'apps/**/package.json', '**/lock.yaml', 'apps/*/package.json', 'a?c.txt', 'x/***/y', 'a+b (1).txt', 'apps/[web]/package.json', '$price|^cost.txt', 'x/**y', '***'];
const PATHS = ['package.json', 'apps/web/package.json', 'apps/web/deep/package.json', 'Apps/Web/PACKAGE.json', 'package-lock.json', 'lock.yaml', 'a/b/lock.yaml', 'abc.txt', 'a/abc.txt', 'a/c.txt', 'x/y', 'x/q/y', 'x/q/z/y', 'x/ay', 'a+b (1).txt', 'aab (1).txt',
  'apps/[web]/package.json', 'apps/w/package.json', '$price|^cost.txt', 'price', 'package.json.', 'apps /web/package.json', 'package.json.bak', 'line\nbreak/package.json', 'xpackage.json'];
const ASKED = [
  { id: 'A01 no list: the files are never read', env: { FAKE_FILES: changed('package.json') }, expect: { armed: true, commented: false, never: /pulls\/1\/files/ } },
  { id: 'A02 a listed file: flagged, and turned off where it was on', env: { FAKE_BINDING: listing(entry('package.json')), FAKE_FILES: changed('README.md', 'package.json'), FAKE_ARMED: 'true' }, expect: { armed: false, commented: true, armedAfter: false, said: LISTED } },
  { id: 'A03 a file on no entry: auto-merge on', env: { FAKE_BINDING: listing(entry('src/**')), FAKE_FILES: changed('package.json') }, expect: { armed: true, commented: false } },
  { id: 'A04 a listed file renamed away', env: { FAKE_BINDING: listing(entry('prices/**')), FAKE_FILES: changed(['other/a.json', 'prices/a.json']) }, expect: { armed: false, said: LISTED } },
  { id: 'A05 the files cannot be read', env: { FAKE_BINDING: listing(entry('src/**')), FAKE_FILES_FAIL: '1' }, expect: { armed: false, commented: true, said: FILES_UNREAD } },
  { id: 'A06 no file listed', env: { FAKE_BINDING: listing(entry('src/**')), FAKE_FILES: '' }, expect: { armed: false, said: FILES_UNREAD } },
  { id: 'A07 as many files as GitHub lists at most', env: { FAKE_BINDING: listing(entry('src/**')), FAKE_FILES: changed(...Array.from({ length: 3000 }, (_, at) => `f${at}`)) }, expect: { armed: false, said: FILES_UNREAD } },
  ...[['empty', []], ['a string', 'package.json'], ['null', null], ['an entry with no paths', [{ words: 'X' }]], ['an entry with an empty path', entry('')], ['an entry that is no object', ['package.json']]]
    .map(([label, value]) => ({ id: `A-unreadable ${label}`, env: { FAKE_BINDING: listing(value), FAKE_FILES: changed('README.md') }, expect: { armed: false, commented: true, said: LIST_UNREAD } })),
  { id: 'A-unreadable at the top of the file', env: { FAKE_BINDING: JSON.stringify({ ...JSON.parse(binding(PATCH_MINOR)), ask_owner: entry('src/**') }), FAKE_FILES: changed('README.md') }, expect: { armed: false, said: LIST_UNREAD } },
  { id: 'A-unreadable spelt another way', env: { FAKE_BINDING: JSON.stringify({ ...JSON.parse(binding(PATCH_MINOR)), task_prs: { askOwner: entry('src/**') } }), FAKE_FILES: changed('README.md') }, expect: { armed: false, said: LIST_UNREAD } },
  { id: 'A-unreadable given twice', env: { FAKE_BINDING: listing(entry('src/**')).replace(/\}$/, ',"task_prs":{}}'), FAKE_FILES: changed('README.md') }, expect: { armed: false, said: LIST_UNREAD } },
];
test('SE-12c (ASKED): an update that changes a file on the always-ask list never auto-merges', { skip: HAS_SHELL ? false : 'needs bash, jq and base64 (not on Windows)' }, async (t) => {
  for (const row of ASKED) {
    await t.test(row.id, (st) => {
      const result = runJob(st, 'auto-merge', { ...BASE_ENV, ...row.env });
      assert.equal(result.code, 0, `${result.stdout}\n${result.calls}`);
      for (const key of ['armed', 'commented', 'armedAfter']) if (key in row.expect) assert.equal(result[key], row.expect[key], `${key}\n${result.stdout}\n${result.calls}`);
      if (row.expect.said) assert.match(result.stdout, row.expect.said);
      if (row.expect.never) assert.doesNotMatch(result.calls, row.expect.never);
    });
  }
  for (const pattern of PATTERNS) {
    await t.test(`the pattern ${pattern} covers what the list says it covers`, (st) => {
      const list = AskList.of(entry(pattern));
      assert.equal(list.rule, 'list', `${pattern}: ${list.problem}`);
      const wrong = PATHS.filter(file => runJob(st, 'auto-merge', { ...BASE_ENV, FAKE_BINDING: listing(entry(pattern)), FAKE_FILES: changed(file) }).armed !== (list.covering(file).length === 0));
      assert.deepEqual(wrong, []);
    });
  }
});

// Hostile hold values: the wrong types, empty or overlong names, shell characters and spaces, and the
// shared invisible-character and continued-line shapes (repo/tests/support/hostile-inputs.cjs).
const UNREADABLE_HOLDS = [
  ['an object', { acorn: true }], ['a string', 'acorn'], ['a number', 1], ['null', null], ['false', false], ['a number in the list', [1]],
  ['an empty name', ['']], ['a space', ['ac orn']], ['a command', ['acorn;id']], ['a substitution', ['$(id)']], ['backticks', ['`id`']],
  ['a pipe', ['a|b']], ['a leading dash', ['-acorn']], ['too long', ['a'.repeat(215)]],
  // jq's regex $ also matches before a final newline, so the reader must anchor at the very end.
  ['a trailing newline', ['acorn\n']],
  ...hostile.cases(['invisible'], ['text']).map(shape => [shape.id, [`acorn${shape.text}`]]),
  ...hostile.cases(['continued-lines'], ['shell']).map(shape => [shape.id, [shape.text]]),
].map(([label, hold]) => ({ id: `H-unreadable ${label}`, env: { FAKE_BINDING: holding(hold), UPDATED_DEPENDENCIES: updates('acorn') }, expect: { armed: false, commented: true, said: UNREADABLE_SAID } }));

test('SE-12b (HOLD): a held package never auto-merges, and an unreadable list holds every update', { skip: HAS_SHELL ? false : 'needs bash, jq and base64 (not on Windows)' }, async (t) => {
  for (const row of [...HOLD, ...UNREADABLE_HOLDS]) {
    await t.test(row.id, (st) => {
      const result = runJob(st, 'auto-merge', { ...BASE_ENV, ...row.env });
      assert.equal(result.code, 0, `${result.stdout}\n${result.calls}`);
      for (const key of ['armed', 'disarmed', 'commented', 'armedAfter']) if (key in row.expect) assert.equal(result[key], row.expect[key], `${key}\n${result.stdout}\n${result.calls}`);
      if (row.expect.said) assert.match(result.stdout, row.expect.said);
    });
  }
});

test('SE-13: the binding accepts only the known dependency update values', () => {
  const base = JSON.parse(binding());
  programmeState.validateBinding({ ...base, dependency_updates: { auto_merge: 'patch-minor', github_actions: 'owner' } });
  programmeState.validateBinding({ ...base, dependency_updates: {} });
  // paid_security is deprecated: off or on is accepted and ignored; any other value is invalid.
  programmeState.validateBinding({ ...base, paid_security: 'off' });
  programmeState.validateBinding({ ...base, paid_security: 'on' });
  assert.throws(() => programmeState.validateBinding({ ...base, paid_security: 'yes' }), /paid_security must be off or on/);
  for (const bad of [{ auto_merge: 'all' }, { github_actions: 'yes' }, { auto_merge: 'off', extra: true }, 'patch-minor']) {
    assert.throws(() => programmeState.validateBinding({ ...base, dependency_updates: bad }), /dependency_updates/);
  }
  for (const file of ['.github/toolkit-programme.json', 'skills/repository-agent-rules/repo-local/toolkit-programme.template.json']) {
    assert.equal(JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8')).dependency_updates.github_actions, 'owner', `${file}: GitHub Actions updates stay with the owner`);
  }
});

// G2 round 1, M2 (owner decision INT-TK421-1399): a file in the repository Toolkit did not write (a
// Dependabot file missing an ecosystem, a workflow at Toolkit's auto-merge path that is not Toolkit's)
// is the controller's to change in a pull request, never a by-hand note for the owner.
test('a repository file Toolkit did not write is the controller\'s finding, never a by-hand note', (t) => {
  const own = 'version: 2\nupdates:\n  - package-ecosystem: "github-actions"\n    directory: "/"\n';
  const root = repo(t, { 'package.json': '{}', '.github/dependabot.yml': own, [security.WORKFLOW_REL]: 'name: mine\n' });
  const result = security.dependencySecurity(root, { reader: reader({ binding: merged(PATCH_MINOR) }), protectionResult: CONFORMANT });
  const byHand = security.byHandNotes(result);
  assert.ok(!byHand.some(note => /dependabot\.yml has no "npm" entry|is not Toolkit's file/.test(note)), `no repository file in the by-hand notes: ${byHand.join('; ')}`);
  assert.deepEqual(security.repositoryFileFindings(result).map(finding => [finding.kind, finding.file, finding.detail]), [
    ['dependabot-ecosystem', '.github/dependabot.yml', '.github/dependabot.yml has no "npm" entry for /'],
    ['auto-merge-workflow', security.WORKFLOW_REL, `${security.WORKFLOW_REL} is not Toolkit's file`],
  ]);
});
