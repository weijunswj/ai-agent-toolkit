'use strict';

// The sweep's visibility read: one GET of the repository a full pass, recorded in the parent's private
// part; a change is raised as VISIBILITY_CHANGED for the controller and held open until answered. The
// sweep never writes a repository setting. Each row is one invariant, against the in-memory GitHub.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
const { NEW_READERS_SINCE } = require('../../skills/github-program-reconciler/scripts/programme-readers.cjs');
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');
const { placed } = require('./support/queue-numbers.cjs');

const REPOSITORY = 'acme/app';
const controller = { session: 'controller-1', prefix: 'INT-TK421-' };
const temps = [];
const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'programme-visibility-')); temps.push(dir); return dir; };
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });

// A governed repository with one task, its readers ready for new finding codes unless `readers` is
// an older release.
function fixture({ readers = NEW_READERS_SINCE, recorded = null } = {}) {
  const github = new FakeGitHub({ repository: REPOSITORY, store: 'acme/state-store' });
  const binding = state.validateBinding({
    schema: state.SCHEMA.bindingV2, repository: REPOSITORY, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${REPOSITORY}/` }, required_checks: ['validate'], min_toolkit: readers,
  });
  github.addIssue(421, { body: '## CURRENT\n' });
  github.addIssue(423, { body: 'Body of 423\n\n## DONE WHEN\n\n- [ ] The task is done.\n', parent: 421 });
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => new Date(github.clock).toISOString(), toolkitVersion: '3.9.0' });
  const parent = placed(state.claimDocument(state.newParent({ repository: REPOSITORY, parentIssue: 421, outcomes: [{ issue: 423, class: 'COMMITTED', parent: 421, order: 1 }] }), controller, {}));
  if (recorded) parent.private = { ...parent.private, visibility: { value: recorded, at: '2026-12-01T00:00:00.000Z' } };
  store.write('parent', 421, parent, { sha: null, previous: null });
  let output = '';
  const deps = () => ({ transport: github, binding, originUrl: 'https://github.com/acme/app.git', repoRoot: tmp(), toolkitVersion: '3.9.0', lockFile: path.join(tmp(), 'pass.lock'),
    attentionDir: tmp(), environment: {}, now: () => new Date(github.clock).toISOString(), stdout: { write: text => { output += text; } }, stderr: { write: () => {} } });
  const ctrl = argv => {
    output = '';
    const code = cli.main([...argv, '--session', controller.session, '--controller', '--json'], deps());
    return { code, result: JSON.parse(output.split(/\n(?=\{)/).at(-1)) };
  };
  const fx = {
    github, store,
    parentDoc: () => store.read('parent', 421).doc,
    setVisibility: value => { Object.assign(github.repos.get(REPOSITORY), { private: value !== 'public', visibility: value }); },
    reconcile: (extra = []) => ctrl(['reconcile', '--apply', ...extra]).result,
    ctrl,
    // The command's own identity check reads the repository first (bindRepository); the pass's own
    // reads come after it.
    passReads: () => Math.max(0, github.calls.filter(call => call.method === 'GET' && call.path === `repos/${REPOSITORY}`).length - 1),
    open: code => (fx.parentDoc().attention || []).filter(entry => entry.code === code && ['new', 'acknowledged'].includes(entry.state)),
  };
  return fx;
}

// Requests that would change a repository setting, a ruleset, protection or a security setting.
const SETTINGS_PATH = /^repos\/acme\/app(?:$|\/(?:rulesets|branches\/[^/]+\/protection|vulnerability-alerts|automated-security-fixes|code-scanning|private-vulnerability-reporting|actions\/permissions))/;
const settingsWrites = github => github.calls.filter(call => call.method !== 'GET' && SETTINGS_PATH.test(call.path));

const ROWS = [
  { name: 'nothing recorded: the first read is recorded, with no finding', recorded: null, now: 'public', expect: { record: 'public', findings: 0 } },
  { name: 'recorded private, read public: one VISIBILITY_CHANGED and the record updated', recorded: 'private', now: 'public', expect: { record: 'public', findings: 1, detail: /now public on GitHub \(it was private\)/ } },
  { name: 'recorded public, read private: one VISIBILITY_CHANGED and the record updated', recorded: 'public', now: 'private', expect: { record: 'private', findings: 1, detail: /now private on GitHub \(it was public\)/ } },
  { name: 'recorded internal, read public: one VISIBILITY_CHANGED', recorded: 'internal', now: 'public', expect: { record: 'public', findings: 1, detail: /now public on GitHub \(it was internal\)/ } },
  { name: 'unchanged: nothing recorded again and no finding', recorded: 'private', now: 'private', expect: { record: 'private', findings: 0, untouched: true } },
  { name: 'a read that fails keeps the record and raises nothing', recorded: 'private', now: 'public', fail: true, expect: { record: 'private', findings: 0, untouched: true } },
  { name: 'a change while older readers may run waits: neither recorded nor raised', recorded: 'private', now: 'public', readers: '3.9.0', expect: { record: 'private', findings: 0, untouched: true } },
];

for (const row of ROWS) {
  test(row.name, () => {
    const fx = fixture({ recorded: row.recorded, readers: row.readers });
    fx.setVisibility(row.now);
    let reads = 0;
    if (row.fail) fx.github.hooks.push(call => (call.method === 'GET' && call.path === `repos/${REPOSITORY}` && (reads += 1) > 1 ? { status: 502, json: { message: 'Bad Gateway' } } : null));
    const before = fx.parentDoc().private.visibility || null;
    const report = fx.reconcile();
    assert.equal(fx.passReads(), 1, 'one read of the repository a full pass');
    assert.equal(fx.parentDoc().private.visibility?.value ?? null, row.expect.record);
    if (row.expect.untouched) assert.deepEqual(fx.parentDoc().private.visibility || null, before);
    const raised = report.findings.filter(entry => entry.code === 'VISIBILITY_CHANGED');
    assert.equal(raised.length, row.expect.findings);
    if (row.expect.detail) assert.match(raised[0].detail, row.expect.detail);
    assert.equal(fx.open('VISIBILITY_CHANGED').length, row.expect.findings);
    assert.deepEqual(settingsWrites(fx.github), [], 'the sweep writes no repository setting');
  });
}

test('the finding stays open on later passes until the controller acknowledges it, then resolves', () => {
  const fx = fixture({ recorded: 'private' });
  fx.setVisibility('public');
  fx.reconcile();
  const [finding] = fx.open('VISIBILITY_CHANGED');
  assert.equal(finding.state, 'new');
  assert.match(state.FINDING_CODES.VISIBILITY_CHANGED.next_action, /toolkit-governance\.cjs visibility/);
  assert.equal(state.FINDING_CODES.VISIBILITY_CHANGED.callout_now, true);
  const again = fx.reconcile();
  assert.equal(again.findings.some(entry => entry.code === 'VISIBILITY_CHANGED'), false, 'reported once');
  assert.equal(fx.open('VISIBILITY_CHANGED')[0]?.state, 'new', 'held open while nobody answered');
  assert.equal(fx.ctrl(['ack', '--finding', finding.id, '--next', 'Ran toolkit governance visibility: changed and read back.']).code, 0);
  assert.equal(fx.open('VISIBILITY_CHANGED')[0]?.state, 'acknowledged');
  fx.reconcile();
  assert.deepEqual(fx.open('VISIBILITY_CHANGED'), [], 'answered and no longer seen: resolved');
  // A later change back raises it again.
  fx.setVisibility('private');
  fx.reconcile();
  assert.equal(fx.open('VISIBILITY_CHANGED')[0]?.state, 'new');
  assert.equal(fx.parentDoc().private.visibility.value, 'private');
  assert.deepEqual(settingsWrites(fx.github), []);
});

// The record and its finding are one parent write: a pass that stops right after recording the change
// (its budget ends before the attention write) still leaves the finding open, so no later pass, which
// sees the record already current, can miss it.
test('a pass that stops right after the record still leaves the finding open with it', () => {
  const fx = fixture({ recorded: 'private' });
  fx.setVisibility('public');
  // The budget's own stop() answers as it does once fewer than three minutes remain, at the one check
  // after the record (the state phase's first effect done, the next effect's page reserve check).
  const original = state.RefreshBudget.prototype.stop;
  let stopped = 0;
  state.RefreshBudget.prototype.stop = function stop(reserve) {
    if (!stopped && this.phase === 'state' && this.done === 1 && reserve === 3 * 60 * 1000 && !this.stopped) {
      this.stopped = this.snapshot('time_limit');
      stopped += 1;
    }
    return original.call(this, reserve);
  };
  let first;
  try { first = fx.reconcile(); } finally { state.RefreshBudget.prototype.stop = original; }
  assert.equal(stopped, 1, 'the budget ended right after the record');
  const outcome = kind => (first.results || []).filter(entry => entry.kind === kind).map(entry => entry.outcome);
  assert.deepEqual(outcome('record_visibility'), ['DONE']);
  assert.deepEqual(outcome('update_attention'), [], 'the attention write never ran');
  assert.equal(fx.parentDoc().private.visibility.value, 'public');
  assert.equal(fx.open('VISIBILITY_CHANGED').length, 1, 'the finding was written with the record');
  fx.reconcile();
  assert.equal(fx.open('VISIBILITY_CHANGED').length, 1, 'and stays open on the next pass');
});

test('a task-scoped pass reads no visibility and records nothing', () => {
  const fx = fixture({ recorded: 'private' });
  fx.setVisibility('public');
  const report = fx.reconcile(['--issue', '423']);
  assert.equal(fx.passReads(), 0);
  assert.equal(report.findings.some(entry => entry.code === 'VISIBILITY_CHANGED'), false);
  assert.equal(fx.parentDoc().private.visibility.value, 'private');
});

test('a dry run plans the record and the finding but writes nothing', () => {
  const fx = fixture({ recorded: 'private' });
  fx.setVisibility('public');
  const revision = fx.parentDoc().revision;
  const { result } = fx.ctrl(['reconcile']);
  assert.ok(result.effects.some(effect => effect.kind === 'record_visibility'));
  assert.ok(result.findings.some(entry => entry.code === 'VISIBILITY_CHANGED'));
  assert.equal(fx.parentDoc().revision, revision);
  assert.equal(fx.parentDoc().private.visibility.value, 'private');
});
