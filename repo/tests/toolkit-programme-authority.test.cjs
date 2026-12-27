'use strict';

// Fence, authority and evidence-truth cases for the programme reconciler, including the closure
// cases from its first independent review: a takeover stops a running pass, an executor cannot
// record its own acceptance, head-bound evidence without a head reads stale, a body hold leaves the
// links alone, secret-shaped values are refused, and runtime validation matches the schemas.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const Ajv2020 = require('ajv/dist/2020');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { FakeGitHub, gatedChild } = require('./toolkit-programme-fake-github.cjs');

const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const controller = { session: 'controller-1', prefix: 'INT-TK421-' };
const successor = { session: 'controller-2', prefix: 'INT-TK421-' };
const builder = { session: 'builder-1', prefix: 'INT-TK421-' };
const green = name => ({ __typename: 'CheckRun', databaseId: 1, name, status: 'COMPLETED', conclusion: 'SUCCESS', isRequired: false, checkSuite: { app: { databaseId: 15368 }, workflowRun: { event: 'pull_request', file: { path: '.github/workflows/validate.yml' } } } });
const CATALOGUE = [
  { issue: 423, class: 'COMMITTED', parent: 421, order: 1 },
  { issue: 467, class: 'COMMITTED', parent: 421, order: 2 },
  { issue: 469, class: 'COMMITTED', parent: 467, order: 3 },
  { issue: 470, class: 'COMMITTED', parent: 467, order: 4 },
  { issue: 471, class: 'COMMITTED', parent: 467, order: 5 },
];

test('T10 the playbook governed record is the record a takeover reads', () => {
  const { binding } = setup();
  const playbook = fs.readFileSync(path.join(__dirname, '../docs/agent-playbooks/controller-takeover.md'), 'utf8');
  assert.ok(playbook.includes('**Record pack:**'), 'the named relay group still owns record and claim');
  const sample = playbook.match(/^EXAMPLE-001 TAKEOVER:.*$/m)?.[0];
  assert.ok(sample, 'the published example is the fixture, not a separately invented record');
  const body = sample.replace('EXAMPLE-001', `${binding.writer_prefix}001`);
  const { parseRecord } = require('../../skills/github-program-reconciler/scripts/programme-takeover.cjs');
  assert.deepEqual(parseRecord(body, binding.writer_prefix), { unused: false, id: `${binding.writer_prefix}001`, controller: 'example-controller', from: 1, to: 2 });
});

function setup({ initialiseParent = true } = {}) {
  const repository = 'acme/app';
  const github = new FakeGitHub({ repository, store: 'acme/state-store' });
  const binding = {
    schema: state.SCHEMA.binding, repository, parent_issue: 421, record_prefix: 'INT-TK421-', writer_prefix: 'INT-TK421-',
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${repository}/` }, required_checks: ['validate'],
  };
  github.addIssue(421, { body: '## CURRENT\n' });
  for (const outcome of CATALOGUE) github.addIssue(outcome.issue, { body: `Body of ${outcome.issue}` });
  let clock = 0;
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => `T${clock += 1}`, toolkitVersion: '3.9.1' });
  if (initialiseParent) store.write('parent', 421, state.claimDocument(state.newParent({ repository, parentIssue: 421, outcomes: CATALOGUE }), controller, {}), { sha: null, previous: null });
  const reconciler = (who = controller) => new state.Reconciler({
    store, reader: new state.ProgrammeGraphReader({ transport: github, repository }),
    mutator: new state.GitHubMutator({ transport: github, repository }), binding, writer: who, toolkitVersion: '3.9.1',
  });
  const parentDoc = () => store.read('parent', 421).doc;
  const assignG1 = () => store.mutate('child', 423, { writer: controller, parentDoc: parentDoc(), create: () => state.newChild({ repository, outcome: CATALOGUE[0] }), change: doc => state.assignGate(doc, { assignment: 'g1-a1', role: 'G1' }) });
  return { github, store, binding, reconciler, parentDoc, assignG1 };
}

test('a takeover during a pass stops the old writer before its next GitHub or state write', () => {
  const { github, store, reconciler } = setup();
  let takenAt = null;
  github.intercept(call => {
    if (takenAt === null && call.method === 'POST' && /\/sub_issues$/.test(call.path)) {
      store.mutate('parent', 421, { writer: successor, authorise: false, change: doc => state.claimDocument(doc, successor, { takeover: true }) });
      takenAt = github.calls.length;
    }
    return undefined;
  });
  assert.throws(() => reconciler(controller).run({ apply: true }), { code: 'STALE_WRITER' });
  const writesAfter = github.calls.slice(takenAt).filter(call => call.method !== 'GET' && call.path !== 'graphql');
  assert.deepEqual(writesAfter.map(call => `${call.method} ${call.path}`), [], 'the old writer made no GitHub or store write after the takeover');
  // The interrupted attach is left IN_FLIGHT and the successor settles it by readback, without replay.
  const inFlight = store.read('parent', 421).doc.pending_effects;
  assert.deepEqual(store.read('child', 423).doc.pending_effects, [], 'the parent owns the interrupted group');
  assert.deepEqual(inFlight.map(effect => [effect.target.issue, effect.state]), CATALOGUE.map(outcome => [outcome.issue, 'IN_FLIGHT']), 'the whole attach group stays recoverable');
  const attachesBefore = github.calls.filter(call => call.method === 'POST' && call.body?.sub_issue_id === github.issues.get(423).id).length;
  const recovered = reconciler(successor).run({ apply: true });
  assert.ok(recovered.recovered.some(entry => entry.outcome === 'DONE'));
  assert.equal(github.calls.filter(call => call.method === 'POST' && call.body?.sub_issue_id === github.issues.get(423).id).length, attachesBefore);
  assert.deepEqual(recovered.holds, []);
  assert.equal(reconciler(successor).run().summary, 'No changes');
});

test('an executor can neither record nor accept a return in the child document; the controller can', () => {
  const { github, store, parentDoc, assignG1 } = setup();
  assignG1();
  const commits = github.commits;
  assert.throws(() => store.mutate('child', 423, { writer: builder, parentDoc: parentDoc(), change: doc => state.recordReturn(doc, { returnId: 'r1', assignment: 'g1-a1' }) }), { code: 'STALE_WRITER' });
  store.mutate('child', 423, { writer: controller, parentDoc: parentDoc(), change: doc => state.recordReturn(doc, { returnId: 'r1', assignment: 'g1-a1' }) });
  assert.throws(() => store.mutate('child', 423, { writer: builder, parentDoc: parentDoc(), change: doc => state.consumeReturn(doc, { returnId: 'r1', verdict: 'REOPEN', writer: builder, parentDoc: parentDoc() }) }), { code: 'STALE_WRITER' });
  assert.equal(github.commits, commits + 1, 'only the controller\'s write reached the store');
  assert.equal(store.read('child', 423).doc.gate.state, 'SUBMITTED');
  store.mutate('child', 423, { writer: controller, parentDoc: parentDoc(), change: doc => state.consumeReturn(doc, { returnId: 'r1', verdict: 'REOPEN', writer: controller, parentDoc: parentDoc() }) });
  assert.equal(store.read('child', 423).doc.gate.state, 'ACTIVE');
});

test('P4 toolkit-setup and its hash are refused by every --session reader and every write; a refresh by hash still draws (P5)', () => {
  const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
  const { sessionHash } = require('../../skills/github-program-reconciler/scripts/programme-checkpoint.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'programme-setup-name-'));
  try {
    const patch = path.join(dir, 'patch.json');
    fs.writeFileSync(patch, JSON.stringify({ next_action: 'Run the sandbox drill' }));
    const depsFor = (github, binding) => ({ transport: github, binding, originUrl: 'https://github.com/acme/app.git', repoRoot: __dirname,
      toolkitVersion: '3.9.1', environment: {}, stdout: { write() { return true; } } });
    for (const name of ['toolkit-setup', sessionHash('toolkit-setup')]) {
      for (const argv of [
        ['update', '--issue', '423', '--patch', patch, '--controller'], ['assign', '--issue', '423', '--role', 'G1', '--assignment', 'g1-a1', '--controller'],
        ['update-parent', '--patch', patch, '--controller'], ['init-parent', '--catalogue', patch, '--apply', '--controller'],
        ['takeover', '--surface', 'test harness', '--next', 'read the map', '--apply', '--controller'],
        ['bind', '--issue', '423', '--assignment', 'g1-a1'], ['checkpoint'], ['show'], ['run-order', '--order', patch],
      ]) {
        const { github, store, binding } = setup();
        const before = store.read('parent', 421).doc;
        const calls = github.calls.length;
        assert.throws(() => cli.main([...argv, '--session', name], depsFor(github, binding)), { code: 'ROLE_REFUSED' }, `${argv[0]} as ${name}`);
        assert.equal(github.calls.length, calls, `${argv[0]} as ${name}: no GitHub call`);
        assert.deepEqual(store.read('parent', 421).doc, before, `${argv[0]} as ${name}: nothing written`);
      }
    }
    // A caller that builds its own context still meets the reserved name at the writer and the binder.
    const { github, store, binding } = setup();
    const before = store.read('parent', 421).doc;
    const context = cli.openContext({ command: 'update', session: 'toolkit-setup', 'repo-root': __dirname }, depsFor(github, binding));
    assert.throws(() => cli.commands.update({ command: 'update', issue: 423, patch: patch, session: 'toolkit-setup' }, context, depsFor(github, binding)), { code: 'ROLE_REFUSED' });
    assert.throws(() => cli.commands.bind({ command: 'bind', issue: 423, assignment: 'g1-a1', session: 'toolkit-setup' }, context, depsFor(github, binding)), { code: 'ROLE_REFUSED' });
    assert.deepEqual(store.read('parent', 421).doc, before, 'the direct writes wrote nothing');

    // P5: a refresh by the stored hash of the setup holder draws as it does for any holder, and never moves the fence.
    const drawn = setup({ initialiseParent: false });
    drawn.store.write('parent', 421, { ...state.newParent({ repository: 'acme/app', parentIssue: 421, outcomes: CATALOGUE }),
      fence: { epoch: 1, holder_prefix: 'INT-TK421-', holder_session: 'toolkit-setup' } }, { sha: null, previous: null });
    const output = [];
    cli.main(['refresh', '--json'], { ...depsFor(drawn.github, drawn.binding), stdout: { write: text => output.push(text) } });
    assert.deepEqual(drawn.store.read('parent', 421).doc.fence, { epoch: 1, holder_prefix: 'INT-TK421-', holder_session: 'toolkit-setup' }, 'refresh never moves the fence');
    assert.doesNotMatch(output.join(''), /PARENT_UNHELD/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('claim rejects missing, ambiguous and invalid targets before opening the store', () => {
  const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
  const { github, store, binding } = setup();
  const before = store.read('parent', 421).doc;
  const calls = github.calls.length;
  const writes = github.commits;
  for (const args of [
    ['--role', 'G1', '--takeover'],
    ['--issue', '0', '--role', 'G1', '--takeover'],
    ['--parent', '--role', 'G1'],
    ['--parent', '--issue', '423'],
    // The parent is never claimed: every form of the removed claim is refused as unknown usage.
    ['--parent'], ['--parent', '--takeover'], ['--parent', '--takeover', '--controller'], ['--parent', '--lane', '--issue', '423', '--controller'],
    ['--parent', '--takeover', '--takeover-' + 'record', '1', '--controller'], ['--issue', '423', '--lane', '--takeover-' + 'record', '1', '--controller'],
    ['--issue', '423', '--controller'], ['--takeover', '--controller'],
    ['--issue', '-1'], ['--issue', '1.5'], ['--issue', '9007199254740992'],
  ]) {
    assert.throws(() => cli.main(['claim', ...args, '--session', builder.session], {
      transport: github, binding, originUrl: 'https://github.com/acme/app.git', repoRoot: __dirname,
    }), { code: 'USAGE' }, args.join(' '));
    assert.equal(github.calls.length, calls, 'usage is checked before any transport or store access');
    assert.equal(github.commits, writes, 'no store writes');
  }
  assert.deepEqual(store.read('parent', 421).doc, before, 'the parent and its epoch are unchanged');
});

test('no source, skill, doc or test names the removed parent claim or its record flag', () => {
  const root = path.resolve(__dirname, '..', '..');
  // Built here, so this test is not its own finding. The changelog keeps its history.
  const removed = [new RegExp(['claim', '--parent'].join(' ')), new RegExp(['--takeover', 'record'].join('-')), new RegExp(['verify', 'TakeoverRecord'].join(''))];
  const named = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) { if (rel !== 'repo/docs/changelog.d' && entry.name !== 'node_modules') walk(rel); continue; }
      if (rel === 'repo/docs/CHANGELOG.md' || !/\.(?:cjs|mjs|js|json|md|yml|yaml|ps1|txt|toml)$/.test(entry.name)) continue;
      const text = fs.readFileSync(path.join(root, rel), 'utf8');
      for (const pattern of removed) if (pattern.test(text)) named.push(`${rel}: ${pattern}`);
    }
  };
  for (const dir of ['skills', 'repo', '.github', '.claude-plugin', '.codex-plugin']) walk(dir);
  for (const file of ['README.md', 'AGENTS.md']) for (const pattern of removed) if (pattern.test(fs.readFileSync(path.join(root, file), 'utf8'))) named.push(`${file}: ${pattern}`);
  assert.deepEqual(named, []);
});

test('an assignment the controller issues after planning survives applying a planned create_state', () => {
  const { store, reconciler, parentDoc } = setup();
  const pass = reconciler();
  const plan = pass.plan();
  const effect = plan.effects.find(entry => entry.kind === 'create_state' && entry.target.issue === 423);
  assert.ok(effect);
  const assigned = store.mutate('child', 423, {
    writer: controller, parentDoc: parentDoc(), create: () => state.newChild({ repository: 'acme/app', outcome: CATALOGUE[0] }),
    change: doc => state.assignGate(doc, { assignment: 'g0-a1', role: 'G0' }),
  }).doc;
  const applied = pass.apply(plan);
  assert.deepEqual(applied.holds, []);
  const after = store.read('child', 423).doc;
  for (const key of ['gate', 'lifecycle', 'fence', 'candidate', 'release', 'next_action', 'private']) {
    assert.deepEqual(after[key], assigned[key], `${key} survives apply`);
  }
  assert.deepEqual(after.pr, effect.doc.pr, 'observed PR fields are applied');
  assert.doesNotThrow(() => state.recordReturn(after, { returnId: 'g0-r1', assignment: 'g0-a1' }));
});

// Only the appointed controller writes. The matrix runs every CLI command, in every
// scenario, as every role, in text and JSON output:
// - any write without --controller is USAGE before any GitHub or store call;
// - a non-holder that adds --controller is refused by the fence and changes nothing, except the two
//   inherently self-declared steps (creating a missing parent, a deliberate parent takeover), which
//   only the text guards and which this matrix therefore leaves out;
// - no output tells a non-controller to use --controller, --takeover, --consume or init-parent, and
//   every sentence about --apply or init-parent is addressed to the controller;
// - the controller's writes succeed or fail only for state reasons.
test('only the appointed controller writes: every command x scenario x role', () => {
  const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'programme-split-'));
  const file = (name, value) => { const target = path.join(dir, `${name}.json`); fs.writeFileSync(target, JSON.stringify(value)); return target; };
  const catalogue = file('catalogue', { outcomes: CATALOGUE.map(({ order, ...outcome }) => outcome) });
  const patches = {
    ordinary: file('ordinary', { next_action: 'Continue the build' }),
    uat: file('uat', { uat: { state: 'PASSED', at_head: SHA_A } }),
    done: file('done', { lifecycle: 'DONE' }),
    parent: file('parent', { private: { note: 'Catalogue change' } }),
  };
  const writes = [
    ['reconcile', '--apply'], ['init-parent', '--catalogue', catalogue, '--apply'], ['update-parent', '--patch', patches.parent],
    ['claim', '--parent'], ['claim', '--issue', '423', '--lane'], ['takeover', '--surface', 'test harness', '--next', 'read the map', '--apply'],
    ['assign', '--issue', '423', '--role', 'G1', '--assignment', 'g1-new'], ['assign', '--issue', '423', '--role', 'G1', '--assignment', 'g1-new', '--supersede', '--reason', 'lost'],
    ['reopen', '--issue', '423', '--reason', 'correction', '--assignment', 'g1-fix'], ['reopen', '--issue', '423', '--reason', 'correction'],
    ['interrupt', '--issue', '423', '--reason', 'lost'], ['update', '--issue', '423', '--patch', patches.ordinary],
    ['update', '--issue', '423', '--patch', patches.uat], ['update', '--issue', '423', '--patch', patches.done],
    ['return', '--issue', '423', '--record', 'r9', '--assignment', 'g1-a1'], ['return', '--issue', '423', '--consume', 'r1', '--verdict', 'ACCEPT'],
    ['return', '--issue', '423', '--consume', 'r1', '--verdict', 'REOPEN'],
  ];
  const reads = [['reconcile'], ['reconcile', '--issue', '423'], ['show', '--parent'], ['show', '--issue', '423'], ['init-parent', '--catalogue', catalogue]];
  const scenarios = [
    { name: 'no parent', parent: false },
    { name: 'parent held by the controller' },
    { name: 'child held by the controller with a submitted return', child: true },
    { name: 'body hold present', child: true, hold: true },
    { name: 'settled', child: true, settled: true },
  ];
  const others = [builder, successor, { session: 'reviewer-g2', prefix: 'INT-TK421-' }, { session: 'helper-1', prefix: 'INT-TK421-' }];
  const inherent = args => (args[0] === 'init-parent' && args.includes('--apply')) || args[0] === 'takeover';
  // A controller-only option or command may appear only in a sentence addressed to the controller.
  const addressed = text => {
    for (const sentence of text.split(/\n|(?<=[.!?])\s+/)) {
      if (!/--apply|--controller|--takeover|--consume|--verdict|init-parent|update-parent|takeover --/.test(sentence)) continue;
      assert.match(sentence, /(?:^|: )"?(?:Controller:|The appointed controller|Only the appointed controller|The new controller)/, `not addressed to the controller: ${sentence}`);
    }
  };
  let cases = 0;
  try {
    for (const scenario of scenarios) {
      const prepare = () => {
        const fixture = setup({ initialiseParent: scenario.parent !== false });
        if (scenario.child) {
          const doc = gatedChild(state, state.newChild({ repository: 'acme/app', outcome: CATALOGUE[0] }), { role: 'G1', returnId: 'r1' });
          fixture.store.write('child', 423, doc, { sha: null, previous: null });
        }
        if (scenario.hold) fixture.github.issues.get(421).body = 'x'.repeat(59990);
        if (scenario.settled) fixture.reconciler().run({ apply: true });
        return fixture;
      };
      for (const json of [false, true]) {
        for (const role of [...others, controller]) {
          for (const args of [...writes, ...reads]) for (const flagged of role === controller ? [true] : [false, true]) {
            const isWrite = writes.includes(args);
            if (!isWrite && flagged && role !== controller) continue;
            if (role !== controller && flagged && inherent(args)) continue;
            const { github, store, binding } = prepare();
            const parentBefore = scenario.parent === false ? null : store.read('parent', 421).doc;
            const childBefore = scenario.child ? store.read('child', 423).doc : null;
            const calls = github.calls.length;
            const mutations = github.mutations();
            const commits = github.commits;
            let output = '';
            let error = null;
            const argv = [...args, '--session', role.session, ...(flagged && isWrite ? ['--controller'] : []), ...(json ? ['--json'] : [])];
            const deps = { transport: github, binding, originUrl: 'https://github.com/acme/app.git', repoRoot: __dirname,
              toolkitVersion: '3.9.1', environment: { TOOLKIT_PROGRAMME_SESSION: controller.session }, stdout: { write: text => { output += text; } } };
            try { cli.main(argv, deps); } catch (caught) { error = caught; output += `${caught.code}: ${caught.message}`; }
            const label = `${scenario.name} / ${role.session} / ${argv.join(' ')}`;
            cases += 1;
            if (role === controller) {
              if (error && !(args[0] === 'claim' && args[1] === '--parent')) assert.ok(!['STALE_WRITER', 'ROLE_REFUSED', 'CLAIM_HELD', 'USAGE', 'WRITER_UNKNOWN'].includes(error.code), `${label}: ${error.code}`);
              continue;
            }
            if (isWrite && !flagged) {
              assert.equal(error?.code, 'USAGE', label);
              assert.equal(github.calls.length, calls, `${label}: usage is checked before any GitHub call`);
            }
            if (isWrite) assert.ok(error, `${label}: a non-controller write succeeded`);
            assert.equal(github.mutations(), mutations, `${label}: GitHub changed`);
            assert.equal(github.commits, commits, `${label}: the store changed`);
            if (parentBefore) assert.deepEqual(store.read('parent', 421).doc, parentBefore, `${label}: parent changed`);
            if (childBefore) assert.deepEqual(store.read('child', 423).doc, childBefore, `${label}: child changed`);
            addressed(output);
          }
        }
      }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.ok(cases > 600, `${cases} cases`);
});

test('a stopped controller is told to stop and report, never to take the parent back', () => {
  const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
  const { github, store, binding, reconciler } = setup();
  github.intercept(call => {
    if (call.method === 'POST' && /\/sub_issues$/.test(call.path) && store.read('parent', 421).doc.fence.epoch === 1) {
      store.mutate('parent', 421, { writer: successor, authorise: false, change: doc => ({ ...state.claimDocument(doc, successor, { takeover: true }), private: { retired_holders: [controller.session] } }) });
    }
    return undefined;
  });
  const messages = [];
  try { reconciler(controller).run({ apply: true }); } catch (error) { messages.push(error.message); }
  const deps = { transport: github, binding, originUrl: 'https://github.com/acme/app.git', repoRoot: __dirname, toolkitVersion: '3.9.1', stdout: { write() {} } };
  for (const args of [['takeover', '--surface', 'test harness', '--next', 'read the map', '--apply'], ['reconcile', '--apply'], ['update-parent', '--patch', __filename]]) {
    try { cli.main([...args, '--session', controller.session, '--controller'], deps); } catch (error) { messages.push(error.message); }
  }
  assert.equal(messages.length, 4);
  for (const message of messages) {
    assert.match(message, /A controller stopped by a takeover stops and reports to the owner\./);
    assert.doesNotMatch(message, /--takeover|takeover --apply|takeover --session/);
  }
});

test('the controller can reopen an accepted gate for a correction, and acceptance follows the new return', () => {
  const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
  const { github, store, binding, reconciler } = setup();
  const run = args => {
    let output = '';
    cli.main([...args, '--session', controller.session, '--controller', '--json'], { transport: github, binding, originUrl: 'https://github.com/acme/app.git',
      repoRoot: __dirname, toolkitVersion: '3.9.1', stdout: { write: text => { output += text; } } });
    return JSON.parse(output);
  };
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'programme-reopen-'));
  try {
    const patch = (name, value) => { const file = path.join(dir, `${name}.json`); fs.writeFileSync(file, JSON.stringify(value)); return file; };
    github.addPr(540, { head: SHA_B, contexts: [green('validate')], branch: 'feature' });
    run(['assign', '--issue', '423', '--role', 'G1', '--assignment', 'g1-a1']);
    run(['update', '--issue', '423', '--patch', patch('branch', { candidate: { branch: 'feature' } })]);
    run(['return', '--issue', '423', '--record', 'g1-r1', '--assignment', 'g1-a1']);
    assert.throws(() => run(['return', '--issue', '423', '--consume', 'g1-r1', '--verdict', 'ACCEPT']), { code: 'EVIDENCE_STALE' }, 'no G2 verdict at the live head yet');
    run(['update', '--issue', '423', '--patch', patch('review', { review: { state: 'PASSED', verdicts: [{ reviewer: 'g2', head: SHA_B, verdict: 'PASSED' }] } })]);
    run(['return', '--issue', '423', '--consume', 'g1-r1', '--verdict', 'ACCEPT']);
    assert.equal(store.read('child', 423).doc.gate.state, 'RETIRED');
    assert.throws(() => run(['assign', '--issue', '423', '--role', 'G1', '--assignment', 'g1-a2']), { code: 'GATE_STATE' }, 'an accepted gate is reopened, not assigned again');
    assert.equal(run(['reopen', '--issue', '423', '--reason', 'G2 found a defect after acceptance', '--assignment', 'g1-a2']).outcome, 'WRITTEN');
    assert.deepEqual([store.read('child', 423).doc.gate.state, store.read('child', 423).doc.gate.assignment.id], ['ASSIGNED', 'g1-a2']);
    run(['return', '--issue', '423', '--record', 'g1-r2', '--assignment', 'g1-a2']);
    github.prs.get(540).merged = true;
    github.prs.get(540).state = 'MERGED';
    let report = reconciler().run();
    assert.deepEqual(report.close_list.map(entry => [entry.gate, entry.gate_accepted, entry.accepted]), [['G1', false, false]]);
    assert.ok(report.findings.some(finding => finding.code === 'CHILD_STATE_CONFLICT' && finding.issue === 423));
    run(['return', '--issue', '423', '--consume', 'g1-r2', '--verdict', 'ACCEPT']);
    report = reconciler().run();
    assert.deepEqual(report.close_list.map(entry => [entry.gate, entry.gate_accepted, entry.accepted]), [['G1', true, true]]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a G2 consume reads the newest trusted Toolkit-G2 verdict for its head from the task PR and records it in the same write', () => {
  const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
  const { github, store, binding } = setup();
  const run = args => {
    let output = '';
    cli.main([...args, '--session', controller.session, '--controller', '--json'], { transport: github, binding, originUrl: 'https://github.com/acme/app.git',
      repoRoot: __dirname, toolkitVersion: '3.9.1', now: () => '2026-11-23T05:00:00.000Z', stdout: { write: text => { output += text; } } });
    return JSON.parse(output);
  };
  const verdict = (word, head) => `Toolkit-G2: ${word} ${head} tier=RISKY\nRoute: host-verified opus-5.5/xhigh pin=owner-claude/REVIEWER`;
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'programme-g2-verdict-'));
  try {
    const patch = (name, value) => { const file = path.join(dir, `${name}.json`); fs.writeFileSync(file, JSON.stringify(value)); return file; };
    github.addPr(540, { head: SHA_B, contexts: [green('validate')], branch: 'feature' });
    run(['assign', '--issue', '423', '--role', 'G2', '--assignment', 'g2-a1']);
    run(['update', '--issue', '423', '--patch', patch('branch', { candidate: { branch: 'feature' } })]);
    run(['return', '--issue', '423', '--record', 'g2-r1', '--assignment', 'g2-a1', '--at-head', SHA_B]);
    const accept = () => run(['return', '--issue', '423', '--consume', 'g2-r1', '--verdict', 'ACCEPT']);
    assert.throws(accept, { code: 'EVIDENCE_MISSING' }, 'no verdict on the PR');
    github.addComment(540, { body: verdict('PASS', SHA_B), association: 'NONE' });
    assert.throws(accept, { code: 'EVIDENCE_MISSING' }, 'a PASS from an account that cannot write here is ignored');
    github.addComment(540, { body: verdict('PASS', SHA_A) });
    assert.throws(accept, { code: 'EVIDENCE_MISSING' }, 'a PASS at another head is not this return\'s verdict');
    github.addComment(540, { body: verdict('FAIL', SHA_B) });
    assert.throws(accept, { code: 'REVIEW_FAILED' }, 'a FAIL at the head only sends it back');
    assert.equal(store.read('child', 423).doc.gate.state, 'SUBMITTED', 'nothing written');
    assert.equal(run(['return', '--issue', '423', '--consume', 'g2-r1', '--verdict', 'REOPEN']).outcome, 'WRITTEN');
    assert.deepEqual(store.read('child', 423).doc.review, { state: 'NOT_PASSED', verdicts: [{ reviewer: 'g2-a1', head: SHA_B, verdict: 'NOT_PASSED' }] });
    run(['return', '--issue', '423', '--record', 'g2-r2', '--assignment', 'g2-a1', '--at-head', SHA_B]);
    github.addComment(540, { body: verdict('PASS', SHA_B) });
    assert.equal(run(['return', '--issue', '423', '--consume', 'g2-r2', '--verdict', 'ACCEPT']).outcome, 'WRITTEN');
    const doc = store.read('child', 423).doc;
    assert.deepEqual([doc.gate.state, doc.review], ['RETIRED', { state: 'PASSED', verdicts: [{ reviewer: 'g2-a1', head: SHA_B, verdict: 'PASSED' }] }]);
    assert.equal(doc.private.gate_history.at(-1).at, '2026-11-23T05:00:00.000Z', 'the consume is logged with its time');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// A task with two open PRs (#1808 S5): `return --consume` judges the PR the return reviewed, named by
// its at_head, never just the tracked PR. Shapes copied from the live cases: #886 (tracked PR 1863, G2
// PASS posted on PR 1864 at its head) and #1807 (tracked PR 1857 holds a FAIL, the G2 reviewed PR 1862).
test('a consume on a task with more than one PR reads the PR its return names by at_head (C1-C11)', async t => {
  const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
  const verdict = (word, head) => `Toolkit-G2: ${word} ${head} tier=RISKY\nRoute: host-verified opus-5.5/xhigh pin=owner-claude/REVIEWER`;
  const sha = prefix => prefix.padEnd(40, '0');
  const TRACKED = 1863, OTHER = 1864;
  const HEAD_TRACKED = sha('36f7309'), HEAD_OTHER = sha('4356f6b'), OLDER_OTHER = sha('1a2b3c4');
  // `live` sets a PR's state on GitHub (MERGED or CLOSED); `stored` sets the state the sweep last saw in `prs`.
  const fixture = ({ heads = { [TRACKED]: HEAD_TRACKED, [OTHER]: HEAD_OTHER }, others = [OTHER], live = {}, stored = {}, tracked = TRACKED } = {}) => {
    const { github, store, binding, parentDoc } = setup();
    const run = args => {
      let output = '';
      cli.main([...args, '--session', controller.session, '--controller', '--json'], { transport: github, binding, originUrl: 'https://github.com/acme/app.git',
        repoRoot: __dirname, toolkitVersion: '3.9.1', now: () => '2026-12-08T05:00:00.000Z', stdout: { write: text => { output += text; } } });
      return JSON.parse(output);
    };
    for (const [number, head] of Object.entries(heads)) {
      const gone = live[number] ? { state: live[number], merged: live[number] === 'MERGED' } : {};
      github.addPr(Number(number), { head, contexts: [green('validate')], branch: `feature-${number}`, ...gone });
    }
    // The sweep tracks one PR in `pr` and lists every PR the task has in `prs` (the tracked one too).
    const track = () => store.mutate('child', 423, { writer: controller, parentDoc: parentDoc(), change: doc => {
      doc.pr = tracked ? { ...doc.pr, number: tracked, state: 'OPEN', head: heads[tracked] } : { ...doc.pr, number: null, head: null };
      doc.prs = [...(tracked ? [tracked] : []), ...others].map(number => ({ number, state: stored[number] || 'OPEN', merge_sha: null }));
      return doc;
    } });
    return { github, store, run, track };
  };
  const g2 = (atHead, options = {}) => {
    const context = fixture(options);
    context.run(['assign', '--issue', '423', '--role', 'G2', '--assignment', 'g2-886-s1-r2']);
    context.track();
    context.run(['return', '--issue', '423', '--record', 'g2-886-s1-r2', '--assignment', 'g2-886-s1-r2', ...(atHead ? ['--at-head', atHead] : [])]);
    return context;
  };
  const consume = (context, verdictWord = 'ACCEPT') => context.run(['return', '--issue', '423', '--consume', 'g2-886-s1-r2', '--verdict', verdictWord]);
  const unchanged = (context, revision) => {
    const doc = context.store.read('child', 423).doc;
    assert.deepEqual([doc.revision, doc.gate.state], [revision, 'SUBMITTED'], 'nothing was written');
  };

  await t.test('C1 one open PR, its head, PASS: ACCEPT as today', () => {
    const context = g2(HEAD_TRACKED, { others: [] });
    context.github.addComment(TRACKED, { body: verdict('PASS', HEAD_TRACKED) });
    assert.equal(consume(context).outcome, 'WRITTEN');
    const doc = context.store.read('child', 423).doc;
    assert.deepEqual([doc.gate.state, doc.review], ['RETIRED', { state: 'PASSED', verdicts: [{ reviewer: 'g2-886-s1-r2', head: HEAD_TRACKED, verdict: 'PASSED' }] }]);
    assert.equal(Object.hasOwn(doc.private.gate_history.at(-1), 'pr'), false, 'a one-PR trail entry is as today');
  });

  await t.test('C2 (#886) PASS on the other PR at its head: ACCEPT, recorded at that head, trail names it', () => {
    const context = g2(HEAD_OTHER);
    context.github.addComment(OTHER, { body: verdict('PASS', HEAD_OTHER) });
    assert.equal(consume(context).outcome, 'WRITTEN');
    const doc = context.store.read('child', 423).doc;
    assert.deepEqual([doc.gate.state, doc.review], ['RETIRED', { state: 'PASSED', verdicts: [{ reviewer: 'g2-886-s1-r2', head: HEAD_OTHER, verdict: 'PASSED' }] }]);
    assert.equal(doc.private.gate_history.at(-1).pr, OTHER, 'the gate trail names the PR the verdict came from');
  });

  await t.test('C3 (#1807) the tracked PR holds a FAIL, the return reviewed the other PR: the verdict comes from the other PR', () => {
    const context = g2(HEAD_OTHER);
    context.github.addComment(TRACKED, { body: verdict('FAIL', HEAD_TRACKED) });
    context.github.addComment(OTHER, { body: verdict('FAIL', HEAD_OTHER) });
    const revision = context.store.read('child', 423).doc.revision;
    assert.throws(() => consume(context), error => error.code === 'REVIEW_FAILED' && error.message.includes(`PR #${OTHER}`) && !error.message.includes(`#${TRACKED}`));
    unchanged(context, revision);
    context.github.addComment(OTHER, { body: verdict('PASS', HEAD_OTHER) });
    assert.equal(consume(context).outcome, 'WRITTEN', 'the newer PASS on the reviewed PR is read, not the tracked PR\'s FAIL');
  });

  await t.test('C4 the reviewed PR moved on after its review: its verdict for the older head is found', () => {
    const context = g2(OLDER_OTHER);
    context.github.addComment(OTHER, { body: verdict('PASS', OLDER_OTHER) });
    assert.equal(consume(context).outcome, 'WRITTEN');
    const doc = context.store.read('child', 423).doc;
    assert.deepEqual(doc.review.verdicts, [{ reviewer: 'g2-886-s1-r2', head: OLDER_OTHER, verdict: 'PASSED' }]);
    assert.equal(doc.private.gate_history.at(-1).pr, OTHER);
  });

  await t.test('C5 a head on neither PR: EVIDENCE_MISSING naming both PRs checked', () => {
    const context = g2(sha('feedbee'));
    const revision = context.store.read('child', 423).doc.revision;
    assert.throws(() => consume(context), error => error.code === 'EVIDENCE_MISSING' && error.message.includes(`#${TRACKED}`) && error.message.includes(`#${OTHER}`));
    unchanged(context, revision);
  });

  await t.test('C6 a return with no head on a two-PR task: PR_AMBIGUOUS, nothing written', () => {
    const context = g2(null);
    context.github.addComment(OTHER, { body: verdict('PASS', HEAD_OTHER) });
    const revision = context.store.read('child', 423).doc.revision;
    assert.throws(() => consume(context), error => error.code === 'PR_AMBIGUOUS' && error.message.includes(`#${TRACKED}`) && error.message.includes(`#${OTHER}`) && /--at-head/.test(error.message));
    unchanged(context, revision);
    assert.throws(() => context.run(['return', '--issue', '423', '--consume', 'no-such-return', '--verdict', 'ACCEPT']), { code: 'RETURN_UNKNOWN' }, 'an unknown return is refused as before');
    assert.equal(consume(context, 'REOPEN').outcome, 'WRITTEN', 'a REOPEN still sends the gate back');
    const doc = context.store.read('child', 423).doc;
    assert.deepEqual([doc.gate.state, doc.review], ['ACTIVE', { state: null, verdicts: [] }], 'and records no verdict from a PR it could not pick');
    // The way the refusal names: a new return with its head, which then reads the right PR.
    context.run(['return', '--issue', '423', '--record', 'g2-886-s1-r2b', '--assignment', 'g2-886-s1-r2', '--at-head', HEAD_OTHER]);
    assert.equal(context.run(['return', '--issue', '423', '--consume', 'g2-886-s1-r2b', '--verdict', 'ACCEPT']).outcome, 'WRITTEN');
    assert.equal(context.store.read('child', 423).doc.private.gate_history.at(-1).pr, OTHER);
  });

  await t.test('C7 a G1 return at the other PR\'s head: G1 ACCEPT passes against that PR\'s live head', () => {
    const context = fixture();
    context.run(['assign', '--issue', '423', '--role', 'G1', '--assignment', 'g1-1807-s1']);
    context.track();
    context.run(['return', '--issue', '423', '--record', 'g1-1807-s1-r1', '--assignment', 'g1-1807-s1', '--at-head', HEAD_OTHER]);
    context.store.mutate('child', 423, { writer: controller, parentDoc: context.store.read('parent', 421).doc,
      change: doc => state.applyPatch('child', doc, { review: { state: 'PASSED', verdicts: [{ reviewer: 'g2', head: HEAD_OTHER, verdict: 'PASSED' }] } }, { writer: controller, parentDoc: context.store.read('parent', 421).doc }) });
    assert.equal(context.run(['return', '--issue', '423', '--consume', 'g1-1807-s1-r1', '--verdict', 'ACCEPT']).outcome, 'WRITTEN');
    assert.equal(context.store.read('child', 423).doc.gate.state, 'RETIRED');
  });

  await t.test('C8 both open PRs sit at the return\'s head: PR_AMBIGUOUS, nothing written', () => {
    const context = fixture({ heads: { [TRACKED]: HEAD_OTHER, [OTHER]: HEAD_OTHER } });
    context.run(['assign', '--issue', '423', '--role', 'G2', '--assignment', 'g2-886-s1-r2']);
    context.track();
    context.run(['return', '--issue', '423', '--record', 'g2-886-s1-r2', '--assignment', 'g2-886-s1-r2', '--at-head', HEAD_OTHER]);
    context.github.addComment(OTHER, { body: verdict('PASS', HEAD_OTHER) });
    const revision = context.store.read('child', 423).doc.revision;
    assert.throws(() => consume(context), error => error.code === 'PR_AMBIGUOUS' && error.message.includes(`#${TRACKED}`) && error.message.includes(`#${OTHER}`));
    unchanged(context, revision);
  });

  // (#1807) The reviewed PR merged on its PASS (a train acts on the verdict comment) before the consume.
  for (const [label, stored] of [['the sweep still lists it OPEN', {}], ['the sweep lists it MERGED', { [OTHER]: 'MERGED' }]]) {
    await t.test(`C9 the reviewed PR merged after its PASS, ${label}: ACCEPT, trail names it`, () => {
      const context = g2(HEAD_OTHER, { live: { [OTHER]: 'MERGED' }, stored });
      context.github.addComment(OTHER, { body: verdict('PASS', HEAD_OTHER) });
      assert.equal(consume(context).outcome, 'WRITTEN');
      const doc = context.store.read('child', 423).doc;
      assert.deepEqual([doc.gate.state, doc.review.verdicts], ['RETIRED', [{ reviewer: 'g2-886-s1-r2', head: HEAD_OTHER, verdict: 'PASSED' }]]);
      assert.equal(doc.private.gate_history.at(-1).pr, OTHER);
    });

    await t.test(`C9b the reviewed PR merged after a FAIL, ${label}: REVIEW_FAILED naming it`, () => {
      const context = g2(HEAD_OTHER, { live: { [OTHER]: 'MERGED' }, stored });
      context.github.addComment(OTHER, { body: verdict('FAIL', HEAD_OTHER) });
      const revision = context.store.read('child', 423).doc.revision;
      assert.throws(() => consume(context), error => error.code === 'REVIEW_FAILED' && error.message.includes(`PR #${OTHER}`) && !error.message.includes(`#${TRACKED}`));
      unchanged(context, revision);
    });
  }

  await t.test('C9c a PR closed without merging is not read for the return\'s head', () => {
    const context = g2(HEAD_OTHER, { live: { [OTHER]: 'CLOSED' }, stored: { [OTHER]: 'CLOSED' } });
    context.github.addComment(OTHER, { body: verdict('PASS', HEAD_OTHER) });
    const revision = context.store.read('child', 423).doc.revision;
    assert.throws(() => consume(context), error => error.code === 'EVIDENCE_MISSING' && error.message.includes(`PR #${TRACKED}`) && !error.message.includes(`#${OTHER}`));
    unchanged(context, revision);
  });

  await t.test('C10 no tracked PR, every listed PR merged, a return with no head: EVIDENCE_MISSING, not PR_AMBIGUOUS', () => {
    const context = g2(null, { tracked: null, others: [TRACKED, OTHER], live: { [TRACKED]: 'MERGED', [OTHER]: 'MERGED' } });
    const revision = context.store.read('child', 423).doc.revision;
    assert.throws(() => consume(context), error => error.code === 'EVIDENCE_MISSING' && !/open PR \(\)/.test(error.message));
    unchanged(context, revision);
  });

  await t.test('C11 a return recorded while the consume runs is refused, not judged by the stored head', () => {
    // The tracked PR moved on from the head its stored PASS is at, so only the live head is a fair check.
    const context = fixture({ heads: { [TRACKED]: HEAD_TRACKED }, others: [] });
    context.run(['assign', '--issue', '423', '--role', 'G1', '--assignment', 'g1-1807-s1']);
    context.track();
    const parentDoc = () => context.store.read('parent', 421).doc;
    context.store.mutate('child', 423, { writer: controller, parentDoc: parentDoc(), change: doc => state.applyPatch('child', { ...doc, pr: { ...doc.pr, head: OLDER_OTHER } },
      { review: { state: 'PASSED', verdicts: [{ reviewer: 'g2', head: OLDER_OTHER, verdict: 'PASSED' }] } }, { writer: controller, parentDoc: parentDoc() }) });
    // Another controller run records the return between this consume's first read and its write.
    let reads = 0, recorded = false;
    context.github.intercept(call => {
      if (recorded || call.method !== 'GET' || !/issue-423\.json/.test(call.path) || (reads += 1) < 2) return undefined;
      recorded = true;
      context.store.mutate('child', 423, { writer: controller, parentDoc: parentDoc(), change: doc => state.recordReturn(doc, { returnId: 'g1-1807-s1-r1', assignment: 'g1-1807-s1', atHead: OLDER_OTHER }) });
      return undefined;
    });
    assert.throws(() => context.run(['return', '--issue', '423', '--consume', 'g1-1807-s1-r1', '--verdict', 'ACCEPT']), { code: 'STATE_CONFLICT' });
    assert.equal(recorded, true, 'the return was recorded mid-consume');
    assert.equal(context.store.read('child', 423).doc.gate.state, 'SUBMITTED', 'nothing was written');
    assert.throws(() => context.run(['return', '--issue', '423', '--consume', 'g1-1807-s1-r1', '--verdict', 'ACCEPT']), { code: 'EVIDENCE_STALE' }, 'consumed again, it is judged by the live head');
  });
});

// A G2 return made on a merge train PR (#1808 S7). The train carries the task's PR but is never in the
// task's PR list, so the consume follows GitHub's commit-to-PR list from the return's head to the train
// and trusts it only on the live train PR: its head is the return's head, its member table lists one of
// the task's PRs, the train really carried that PR, and it holds a trusted verdict for the head. The
// shape is the live #1466 case: return g2-train-1872 at b4cde26 on train PR 1872, which carried PR 1852
// (members 1852, 1861 and 1867) and holds the owner's PASS.
test('a G2 return made on a merge train PR is consumed on the task whose PR the train carried (T1-T14)', async t => {
  const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
  const verdict = (word, head) => `Toolkit-G2: ${word} ${head} tier=RISKY\nRoute: host-verified opus-5.5/xhigh pin=owner-claude/REVIEWER`;
  const sha = prefix => prefix.padEnd(40, '0');
  const MEMBER = 1852, SIBLING = 1842, CLOSED_PR = 1847, OTHER_TASK = 1861, THIRD = 1867, TRAIN = 1872, OUTER = 1880, SECOND = 1890;
  const MEMBER_HEAD = sha('4aceeb6'), TRAIN_HEAD = sha('b4cde26'), OTHER_HEAD = sha('5bd1e01'), OUTER_HEAD = sha('0a0e5f1');
  const TRAIN_AT = '2026-12-07T10:00:00.000Z', CARRIED_AT = '2026-12-07T10:00:01.000Z', LATE_AT = '2026-12-07T11:00:00.000Z';
  const trainBody = rows => ['## Merge train', '', '| Member | Reviewed head | Tier | Bump | Review |', '|---|---|---|---|---|',
    ...rows.map(([pr, head]) => `| #${pr} | \`${head}\` | RISKY | patch | G2 |`), ''].join('\n');
  const MEMBERS = [[MEMBER, MEMBER_HEAD], [OTHER_TASK, OTHER_HEAD], [THIRD, sha('6c7d8e9')]];
  // `tracked` is the task's tracked PR; `prs` the task's PR list as the sweep stored it ([number, state]).
  const world = ({ tracked = MEMBER, prs = [[MEMBER, 'MERGED']] } = {}) => {
    const { github, store, binding, parentDoc } = setup();
    const run = args => {
      let output = '';
      cli.main([...args, '--session', controller.session, '--controller', '--json'], { transport: github, binding, originUrl: 'https://github.com/acme/app.git',
        repoRoot: __dirname, toolkitVersion: '3.9.1', now: () => '2026-12-08T05:00:00.000Z', stdout: { write: text => { output += text; } } });
      return JSON.parse(output);
    };
    const pr = (number, { head, state = 'MERGED', mergedAt = CARRIED_AT, body = '' }) => github.addPr(number, { head, body, contexts: [green('validate')], branch: `feature-${number}`,
      ...(state === 'MERGED' ? { state: 'MERGED', merged: true, mergedAt } : { state }) });
    const lookups = () => github.calls.filter(call => /\/commits\/[0-9a-f]{40}\/pulls\b/.test(call.path)).length;
    // Whether a train's comments, where its verdict is, were read.
    const trainRead = () => github.calls.some(call => call.path.includes(`/issues/${TRAIN}/comments`));
    const record = (role, atHead) => {
      const assignment = role === 'G2' ? 'g2-train-1872' : 'g1-1466-r1';
      run(['assign', '--issue', '423', '--role', role, '--assignment', assignment]);
      store.mutate('child', 423, { writer: controller, parentDoc: parentDoc(), change: doc => {
        doc.pr = { ...doc.pr, number: tracked, state: prs.find(([number]) => number === tracked)?.[1] || 'MERGED', head: github.prs.get(tracked)?.head || null };
        doc.prs = prs.map(([number, state]) => ({ number, state, merge_sha: null }));
        return doc;
      } });
      run(['return', '--issue', '423', '--record', assignment, '--assignment', assignment, ...(atHead ? ['--at-head', atHead] : [])]);
      return assignment;
    };
    const consume = (returnId = 'g2-train-1872', word = 'ACCEPT') => run(['return', '--issue', '423', '--consume', returnId, '--verdict', word]);
    const doc = () => store.read('child', 423).doc;
    const refused = (code, check = () => true) => {
      const revision = doc().revision;
      assert.throws(() => consume(), error => error.code === code && check(error.message), `refused ${code}`);
      assert.deepEqual([doc().revision, doc().gate.state], [revision, 'SUBMITTED'], 'nothing was written');
    };
    return { github, run, pr, lookups, trainRead, record, consume, doc, refused };
  };
  // The #1466 train: PR 1872 merged at b4cde26, its members merged a second after it, the owner's PASS on it.
  const merged1466 = (w, { memberAt = CARRIED_AT, memberState = 'MERGED', rows = MEMBERS, body = trainBody(rows), trainHead = TRAIN_HEAD, word = 'PASS', association = 'OWNER' } = {}) => {
    w.pr(MEMBER, { head: MEMBER_HEAD, state: memberState, mergedAt: memberAt });
    w.pr(OTHER_TASK, { head: OTHER_HEAD });
    w.pr(TRAIN, { head: trainHead, mergedAt: TRAIN_AT, body });
    w.github.commitPulls.set(TRAIN_HEAD, [TRAIN]);
    w.github.addComment(TRAIN, { body: verdict(word, TRAIN_HEAD), association });
  };
  const accepted = w => {
    const doc = w.doc();
    assert.deepEqual([doc.gate.state, doc.review], ['RETIRED', { state: 'PASSED', verdicts: [{ reviewer: 'g2-train-1872', head: TRAIN_HEAD, verdict: 'PASSED' }] }]);
    assert.equal(doc.private.gate_history.at(-1).pr, TRAIN, 'the gate trail names the train PR the verdict came from');
  };
  const namesTrain = message => message.includes(`#${TRAIN}`);

  for (const [label, shape] of [['a task with one PR', {}], ['the #1466 shape (more merged PRs and a closed one)', { prs: [[MEMBER, 'MERGED'], [SIBLING, 'MERGED'], [CLOSED_PR, 'CLOSED']] }]]) {
    await t.test(`T1 merged train at the return's head carried the task's PR, trusted PASS, ${label}: ACCEPT, trail names the train`, () => {
      const w = world(shape);
      if (shape.prs) { w.pr(SIBLING, { head: sha('7e8f9a0'), mergedAt: '2026-12-01T00:00:00.000Z' }); w.pr(CLOSED_PR, { head: sha('8f9a0b1'), state: 'CLOSED' }); }
      merged1466(w);
      w.record('G2', TRAIN_HEAD);
      assert.equal(w.consume().outcome, 'WRITTEN');
      accepted(w);
      assert.equal(w.lookups(), 1, 'one commit-to-PR read');
    });
  }

  await t.test('T2 the newest verdict on the train is a FAIL: REVIEW_FAILED naming the train; REOPEN records it', () => {
    const w = world();
    merged1466(w);
    w.github.addComment(TRAIN, { body: verdict('FAIL', TRAIN_HEAD) });
    w.record('G2', TRAIN_HEAD);
    w.refused('REVIEW_FAILED', message => message.includes(`PR #${TRAIN}`));
    assert.equal(w.consume('g2-train-1872', 'REOPEN').outcome, 'WRITTEN');
    assert.deepEqual(w.doc().review, { state: 'NOT_PASSED', verdicts: [{ reviewer: 'g2-train-1872', head: TRAIN_HEAD, verdict: 'NOT_PASSED' }] });
  });

  await t.test('T3 open train, its member open at the head its table names, trusted PASS: ACCEPT', () => {
    const w = world({ prs: [[MEMBER, 'OPEN']] });
    w.pr(MEMBER, { head: MEMBER_HEAD, state: 'OPEN' });
    w.pr(TRAIN, { head: TRAIN_HEAD, state: 'OPEN', body: trainBody(MEMBERS) });
    w.github.commitPulls.set(TRAIN_HEAD, [TRAIN]);
    w.github.addComment(TRAIN, { body: verdict('PASS', TRAIN_HEAD) });
    w.record('G2', TRAIN_HEAD);
    assert.equal(w.consume().outcome, 'WRITTEN');
    accepted(w);
  });

  for (const [label, member] of [['the member merged an hour after the train (ejected, merged later)', { memberAt: LATE_AT }],
    ['the member never merged', { memberState: 'OPEN' }]]) {
    await t.test(`T4 the train lists the task's PR but did not carry it, ${label}: EVIDENCE_MISSING naming the train`, () => {
      const w = world();
      merged1466(w, member);
      w.record('G2', TRAIN_HEAD);
      w.refused('EVIDENCE_MISSING', message => namesTrain(message) && message.includes(`#${MEMBER}`));
    });
  }

  await t.test('T4 an open train whose member moved off the head its table names: not counted', () => {
    const w = world({ prs: [[MEMBER, 'OPEN']] });
    w.pr(MEMBER, { head: sha('9a0b1c2'), state: 'OPEN' });
    w.pr(TRAIN, { head: TRAIN_HEAD, state: 'OPEN', body: trainBody(MEMBERS) });
    w.github.commitPulls.set(TRAIN_HEAD, [TRAIN]);
    w.github.addComment(TRAIN, { body: verdict('PASS', TRAIN_HEAD) });
    w.record('G2', TRAIN_HEAD);
    w.refused('EVIDENCE_MISSING', namesTrain);
  });

  // Train bodies as the merge train tool writes them (its own body()), so the rows it writes under
  // `### Ejected` for PRs that never boarded are read exactly as they appear on a live train.
  const mergeTrain = require('../scripts/toolkit-merge-train.cjs');
  const boarded = (pr, head) => ({ pr, head, g2: `https://github.com/acme/app/pull/${pr}#issuecomment-1`, tier: 'RISKY', uat: 'UAT: NOT_REQUIRED (internal)', links: ['Refs #423'] });
  const realBody = ({ members, ejected = [] }) => mergeTrain.body(mergeTrain.checkManifest({ repository: 'acme/app', members: members.map(([pr, head]) => boarded(pr, head)), ejected }));
  const openTrain = (w, body) => {
    w.pr(MEMBER, { head: MEMBER_HEAD, state: 'OPEN' });
    w.pr(OTHER_TASK, { head: OTHER_HEAD, state: 'OPEN' });
    w.pr(TRAIN, { head: TRAIN_HEAD, state: 'OPEN', body });
    w.github.commitPulls.set(TRAIN_HEAD, [TRAIN]);
    w.github.addComment(TRAIN, { body: verdict('PASS', TRAIN_HEAD) });
  };

  await t.test('T3 control with the train tool\'s own body: the task\'s PR boarded an open train: ACCEPT', () => {
    const w = world({ prs: [[MEMBER, 'OPEN']] });
    openTrain(w, realBody({ members: [[OTHER_TASK, OTHER_HEAD], [MEMBER, MEMBER_HEAD]] }));
    w.record('G2', TRAIN_HEAD);
    assert.equal(w.consume().outcome, 'WRITTEN');
    accepted(w);
  });

  await t.test('T4 the task\'s PR is in the open train\'s "### Ejected" table (never boarded, still open at that head): not counted', () => {
    const w = world({ prs: [[MEMBER, 'OPEN']] });
    const body = realBody({ members: [[OTHER_TASK, OTHER_HEAD]], ejected: [{ pr: MEMBER, head: MEMBER_HEAD, reason: 'conflicts with the train; land it on its own, or rejoin once find --pr says its resolution carries or is reviewed' }] });
    assert.match(body, new RegExp(`^### Ejected$[\\s\\S]*^\\| #${MEMBER} \\| \`${MEMBER_HEAD}\` \\|`, 'm'), 'the tool lists the PR under its Ejected table');
    openTrain(w, body);
    w.record('G2', TRAIN_HEAD);
    w.refused('EVIDENCE_MISSING', namesTrain);
  });

  await t.test('T4 the task\'s PR is in a merged train\'s "### Ejected" table and merged inside the window ("already on the train base"): not counted', () => {
    const w = world();
    merged1466(w, { body: realBody({ members: [[OTHER_TASK, OTHER_HEAD]], ejected: [{ pr: MEMBER, head: MEMBER_HEAD, reason: 'already on the train base' }] }) });
    w.record('G2', TRAIN_HEAD);
    w.refused('EVIDENCE_MISSING', namesTrain);
  });

  await t.test('T4 the task\'s PR boarded and was ejected again ("Ejected:" line, its boarding reverted): not counted', () => {
    const w = world({ prs: [[MEMBER, 'OPEN']] });
    const merge = sha('e1e1e1e'), revert = sha('f2f2f2f');
    const body = realBody({ members: [[OTHER_TASK, OTHER_HEAD]], ejected: [{ pr: MEMBER, head: MEMBER_HEAD, reason: 'failed CI on the train', merge, reverts: [{ commit: revert, of: merge }] }] });
    assert.match(body, new RegExp(`^Ejected: #${MEMBER} at`, 'm'));
    openTrain(w, body);
    w.record('G2', TRAIN_HEAD);
    w.refused('EVIDENCE_MISSING', namesTrain);
  });

  await t.test('T5 the commit lookup names a PR whose live head is another (an outer stacked train): not counted', () => {
    const w = world();
    merged1466(w);
    w.pr(OUTER, { head: OUTER_HEAD, mergedAt: TRAIN_AT, body: trainBody(MEMBERS) });
    w.github.addComment(OUTER, { body: verdict('PASS', TRAIN_HEAD) });
    w.github.commitPulls.set(TRAIN_HEAD, [OUTER]);
    w.record('G2', TRAIN_HEAD);
    w.refused('EVIDENCE_MISSING', message => message.includes(`#${OUTER}`));
  });

  await t.test('T6 the commit lookup names a PR with no train table: not counted', () => {
    const w = world();
    merged1466(w, { rows: [] });
    w.github.prs.get(TRAIN).body = 'An ordinary change.\n';
    w.record('G2', TRAIN_HEAD);
    w.refused('EVIDENCE_MISSING', namesTrain);
  });

  await t.test('T7 the train table lists no PR of this task: another task\'s review is never consumed here', () => {
    const w = world();
    merged1466(w, { rows: [[OTHER_TASK, OTHER_HEAD], [THIRD, sha('6c7d8e9')]] });
    w.record('G2', TRAIN_HEAD);
    w.refused('EVIDENCE_MISSING', namesTrain);
  });

  await t.test('T8 two trains qualify: PR_AMBIGUOUS, nothing written; a REOPEN still sends the gate back with no verdict', () => {
    const w = world();
    merged1466(w);
    w.pr(SECOND, { head: TRAIN_HEAD, mergedAt: TRAIN_AT, body: trainBody(MEMBERS) });
    w.github.addComment(SECOND, { body: verdict('PASS', TRAIN_HEAD) });
    w.github.commitPulls.set(TRAIN_HEAD, [TRAIN, SECOND]);
    w.record('G2', TRAIN_HEAD);
    w.refused('PR_AMBIGUOUS', message => namesTrain(message) && message.includes(`#${SECOND}`));
    assert.equal(w.consume('g2-train-1872', 'REOPEN').outcome, 'WRITTEN');
    assert.deepEqual([w.doc().gate.state, w.doc().review], ['ACTIVE', { state: null, verdicts: [] }]);
  });

  await t.test('T9 a PASS on the train from an account that cannot write here: not counted', () => {
    const w = world();
    merged1466(w, { association: 'NONE' });
    w.record('G2', TRAIN_HEAD);
    w.refused('EVIDENCE_MISSING', namesTrain);
  });

  await t.test('T10 a task PR matches the return\'s head: today\'s path, the commit lookup is never read', () => {
    const w = world({ prs: [[MEMBER, 'OPEN']] });
    w.pr(MEMBER, { head: MEMBER_HEAD, state: 'OPEN' });
    w.pr(TRAIN, { head: TRAIN_HEAD, state: 'OPEN', body: trainBody(MEMBERS) });
    w.github.addComment(TRAIN, { body: verdict('PASS', MEMBER_HEAD) });
    // GitHub names the train for the member's own head too; the consume must not ask.
    w.github.commitPulls.set(MEMBER_HEAD, [TRAIN]);
    w.record('G2', MEMBER_HEAD);
    w.refused('EVIDENCE_MISSING', message => message.includes(`#${MEMBER}`) && !namesTrain(message));
    w.github.addComment(MEMBER, { body: verdict('PASS', MEMBER_HEAD) });
    assert.equal(w.consume().outcome, 'WRITTEN');
    assert.equal(w.lookups(), 0, 'no commit-to-PR read');
  });

  await t.test('T10 a merged task PR holds the verdict for the head: accepted from it, no train\'s verdict is read', () => {
    const w = world({ prs: [[MEMBER, 'MERGED'], [SIBLING, 'MERGED']] });
    merged1466(w);
    w.pr(SIBLING, { head: sha('7e8f9a0'), mergedAt: '2026-12-01T00:00:00.000Z' });
    w.github.addComment(SIBLING, { body: verdict('PASS', TRAIN_HEAD) });
    w.record('G2', TRAIN_HEAD);
    assert.equal(w.consume().outcome, 'WRITTEN');
    assert.equal(w.doc().private.gate_history.at(-1).pr, SIBLING);
    assert.deepEqual([w.lookups(), w.trainRead()], [1, false], 'one read says which pull request the head is on');
  });

  await t.test('T11 the commit lookup fails: GH_FAILED, nothing written, no fallback', () => {
    const w = world();
    merged1466(w);
    w.github.intercept(call => (/\/commits\/[0-9a-f]{40}\/pulls\b/.test(call.path) ? { status: 502, json: { message: 'Bad Gateway' } } : undefined));
    w.record('G2', TRAIN_HEAD);
    w.refused('GH_FAILED', message => message.includes('502'));
  });

  // GitHub answers a commit it does not hold with 422 "No commit found for SHA": no PR holds that head.
  const unknownCommit = sha => ({ status: 422, json: { message: `No commit found for SHA: ${sha}`, status: '422' } });
  await t.test('T11 the return\'s head is a commit GitHub does not hold: ACCEPT refuses EVIDENCE_MISSING; REOPEN sends the gate back with no verdict', () => {
    const w = world();
    merged1466(w);
    const gone = sha('d0d0d0d');
    w.github.intercept(call => (call.path.includes(`/commits/${gone}/pulls`) ? unknownCommit(gone) : undefined));
    w.record('G2', gone);
    w.refused('EVIDENCE_MISSING', message => message.includes(`#${MEMBER}`) && !namesTrain(message));
    assert.equal(w.consume('g2-train-1872', 'REOPEN').outcome, 'WRITTEN');
    assert.deepEqual([w.doc().gate.state, w.doc().review], ['ACTIVE', { state: null, verdicts: [] }]);
  });

  await t.test('T11 any other 422 from the commit lookup still refuses GH_FAILED, nothing written', () => {
    const w = world();
    merged1466(w);
    w.github.intercept(call => (/\/commits\/[0-9a-f]{40}\/pulls\b/.test(call.path) ? { status: 422, json: { message: 'Validation Failed' } } : undefined));
    w.record('G2', TRAIN_HEAD);
    w.refused('GH_FAILED', message => message.includes('422'));
  });

  await t.test('T15 a task with no PR at all: a train whose members are not its own is not counted', () => {
    const w = world({ tracked: null, prs: [] });
    merged1466(w);
    w.record('G2', TRAIN_HEAD);
    w.refused('EVIDENCE_MISSING');
    assert.deepEqual([w.lookups(), w.trainRead()], [1, false]);
  });

  await t.test('T16 the commit lookup also names a task PR already checked: it is not read again as a train, and the refusal names each PR once', () => {
    const w = world({ prs: [[MEMBER, 'MERGED'], [SIBLING, 'MERGED']] });
    w.pr(SIBLING, { head: sha('7e8f9a0'), mergedAt: '2026-12-01T00:00:00.000Z' });
    merged1466(w, { association: 'NONE' });
    w.github.commitPulls.set(TRAIN_HEAD, [MEMBER, TRAIN]);
    w.record('G2', TRAIN_HEAD);
    w.refused('EVIDENCE_MISSING', message => message.split(`#${MEMBER}`).length === 2 && namesTrain(message));
  });

  await t.test('T12 a G1 return at the train head never takes the train path', () => {
    const w = world();
    merged1466(w);
    const id = w.record('G1', TRAIN_HEAD);
    const revision = w.doc().revision;
    assert.throws(() => w.consume(id), { code: 'EVIDENCE_STALE' });
    assert.equal(w.doc().revision, revision, 'nothing was written');
    assert.equal(w.trainRead(), false);
  });

  await t.test('T13 the member the train carried is stored CLOSED on the task: not counted', () => {
    const w = world({ tracked: SIBLING, prs: [[SIBLING, 'MERGED'], [MEMBER, 'CLOSED']] });
    w.pr(SIBLING, { head: sha('7e8f9a0'), mergedAt: '2026-12-01T00:00:00.000Z' });
    merged1466(w);
    w.record('G2', TRAIN_HEAD);
    w.refused('EVIDENCE_MISSING', namesTrain);
  });

  await t.test('T14 a return with no head never takes the train path', () => {
    const w = world();
    merged1466(w);
    w.record('G2', null);
    w.refused('EVIDENCE_MISSING', message => !namesTrain(message));
    assert.equal(w.lookups(), 0);
  });
});

test('the commit-to-PR reader asks only for a full SHA, keeps only PR numbers and fails loudly on a bad answer', () => {
  const answers = [];
  const calls = [];
  const reader = new state.ProgrammeGraphReader({ repository: 'acme/app', transport: { request: (method, apiPath) => { calls.push(`${method} ${apiPath}`); return answers.shift(); } } });
  for (const sha of ['b4cde26', `${'a'.repeat(39)}G`, `${'a'.repeat(40)}/../../issues`, 'A'.repeat(40), null]) {
    assert.throws(() => reader.commitPullRequests(sha), { code: 'GH_FAILED' }, String(sha));
  }
  assert.deepEqual(calls, [], 'nothing is asked for a head that is not a full lowercase SHA');
  answers.push({ status: 200, json: [{ number: 1872 }, { number: 1872 }, { number: '1880' }, { number: -1 }, { number: 1.5 }, null, { number: 1890 }] });
  assert.deepEqual(reader.commitPullRequests('b'.repeat(40)), [1872, 1890]);
  assert.deepEqual(calls, [`GET repos/acme/app/commits/${'b'.repeat(40)}/pulls?per_page=100`]);
  // A commit GitHub does not hold has no pull requests; any other 422 is a failure.
  answers.push({ status: 422, json: { message: `No commit found for SHA: ${'b'.repeat(40)}` } });
  assert.deepEqual(reader.commitPullRequests('b'.repeat(40)), []);
  for (const answer of [{ status: 404, json: { message: 'Not Found' } }, { status: 200, json: { number: 1872 } }, { status: 422, json: { message: 'Validation Failed' } },
    { status: 422, json: { message: `No commit found for SHA: ${'c'.repeat(40)}` } }, { status: 422, json: null }]) {
    answers.push(answer);
    assert.throws(() => reader.commitPullRequests('b'.repeat(40)), { code: 'GH_FAILED' });
  }
});

test('the close list shows evidence at an older head as STALE_HEAD', () => {
  const { github, store, reconciler, parentDoc } = setup();
  store.mutate('child', 423, { writer: controller, parentDoc: parentDoc(), create: () => state.newChild({ repository: 'acme/app', outcome: CATALOGUE[0] }), authorise: true,
    change: doc => {
      const next = gatedChild(state, doc, { role: 'G1', returnId: 'r1', verdict: 'ACCEPT', writer: controller, parentDoc: parentDoc(), head: SHA_A });
      return state.applyPatch('child', next, { candidate: { branch: 'feature' }, uat: { state: 'PASSED', at_head: SHA_A }, private: { agent_uat: { state: 'PASSED', at_head: SHA_A, evidence: 'evidence/agent-uat/REPORT.md' } },
        review: { state: 'PASSED', verdicts: [{ reviewer: 'g2', head: SHA_A, verdict: 'PASSED' }] } }, { writer: controller, parentDoc: parentDoc() });
    } });
  github.addPr(540, { head: SHA_B, merged: true, state: 'MERGED', contexts: [green('validate')], branch: 'feature' });
  const stale = reconciler().run().close_list[0];
  assert.match(stale.uat, /^PASSED \(STALE_HEAD, was aaaaaaa\)$/);
  assert.match(stale.review, /^PASSED \(STALE_HEAD\)$/);
  assert.equal(stale.closable, false, 'UAT or review at an older head keeps the child open');
  github.prs.get(540).head = SHA_A;
  github.prs.get(540).rollupOid = SHA_A;
  const current = reconciler().run().close_list[0];
  assert.deepEqual([current.uat, current.review], ['PASSED', 'PASSED']);
  assert.equal(current.closable, true);
});

test('sessions come from --session only, every --issue is 1 or more, and a dry run after an interrupted pass asks the controller to apply', () => {
  const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
  const { github, store, binding, reconciler } = setup();
  const deps = { transport: github, binding, originUrl: 'https://github.com/acme/app.git', repoRoot: __dirname, toolkitVersion: '3.9.1',
    environment: { TOOLKIT_PROGRAMME_SESSION: controller.session }, stdout: { write() {} } };
  assert.throws(() => cli.main(['reconcile', '--apply', '--controller'], deps), { code: 'WRITER_UNKNOWN' }, 'an inherited session never writes');
  assert.throws(() => cli.parseArgs(['reconcile', '--apply', '--controller', '--session', '']), { code: 'USAGE' });
  assert.throws(() => cli.parseArgs(['reconcile', '--apply', '--controller', '--session', '  ']), { code: 'USAGE' }, 'a whitespace-only session is refused');
  assert.throws(() => cli.parseArgs(['bind', '--issue', '423', '--assignment', 'a', '--session', ' \t']), { code: 'USAGE' });
  for (const argv of [['show', '--issue', '0'], ['reconcile', '--issue', '0'], ['reconcile', '--issue', '-1'], ['show', '--issue', '1.5']]) {
    assert.throws(() => cli.parseArgs(argv), { code: 'USAGE' }, argv.join(' '));
  }
  // An effect that landed before its intent was cleared: the next dry run asks the controller to apply.
  reconciler().run({ apply: true });
  store.mutate('child', 423, { writer: controller, parentDoc: store.read('parent', 421).doc, change: doc => {
    doc.pending_effects.push({ intent_id: 'landed', kind: 'attach', target: { issue: 423, parent: 421 }, state: 'IN_FLIGHT' });
    return doc;
  } });
  const dry = reconciler().run();
  assert.deepEqual(dry.recovered.map(entry => entry.outcome), ['DONE']);
  assert.match(dry.next_action, /^Controller: run reconcile --apply --controller to clear 1 settled intent\(s\)$/);
  assert.equal(store.read('child', 423).doc.pending_effects.length, 1);
});

test('binding documentation scopes opt-in to the reconciler while governed issue records remain', () => {
  const read = file => fs.readFileSync(path.resolve(__dirname, '..', '..', file), 'utf8');
  const rules = read('repo/contracts/agent-rules/global-rules.md');
  if (!rules.includes('.github/toolkit-programme.json')) {
    for (const file of ['README.md', 'skills/github-program-reconciler/SKILL.md']) {
      const text = read(file);
      assert.doesNotMatch(text, /(?:issue tracking|records|comments)[^.\n]*(?:off by default|opt-in)/i, file);
      assert.doesNotMatch(text, /Toolkit writes no issues, comments or records|without the binding it does nothing/i, file);
      assert.match(text, /Toolkit-governed rules and their issue records apply where that file, merged on the default branch, turns governance on \(ENABLED\)/, file);
      assert.match(text, /where it is not ENABLED get no governed issue writes/i, file);
      assert.match(text, /programme state commands refuse without it/i, file);
      assert.match(text, /closing-comment.*(?:any GitHub repository|governance is off)/, file);
    }
  }
});

test('governed issue writes follow the ENABLED programme file, never a governed block, in every reconciler summary', () => {
  // Turn-on no longer writes a governed block, so a summary that keyed governed issue writes on the
  // block would tell agents to skip them in every repository turned on since.
  const read = file => fs.readFileSync(path.resolve(__dirname, '..', '..', file), 'utf8');
  const files = ['skills/github-program-reconciler/SKILL.md', 'skills/github-program-reconciler/README.md', 'README.md',
    'repo/contracts/agent-rules/toolkit-skill-routing.md', 'repo/docs/FOR_AI_AGENTS.md', 'repo/docs/SKILL-SAFETY-MATRIX.md'];
  for (const file of files) {
    const text = read(file);
    assert.doesNotMatch(text, /without (?:that|the|the `TOOLKIT-GOVERNED-RULES`|the governed) block get no governed issue writes/i, file);
    const lines = text.split('\n').filter(line => line.includes('no governed issue writes'));
    assert.ok(lines.length, `${file} must say where governed issue writes stop`);
    for (const line of lines) assert.match(line, /where it is not ENABLED get no governed issue writes/, file);
  }
});

test('an executor cannot record its own UAT, review or completion', () => {
  const { store, parentDoc, assignG1 } = setup();
  assignG1();
  const patch = { lifecycle: 'DONE', uat: { state: 'PASSED', at_head: SHA_A }, review: { state: 'PASSED', verdicts: [{ reviewer: 'self', head: SHA_A, verdict: 'PASSED' }] } };
  assert.throws(() => store.mutate('child', 423, { writer: builder, parentDoc: parentDoc(), change: doc => state.applyPatch('child', doc, patch, { writer: builder, parentDoc: parentDoc() }) }), { code: 'STALE_WRITER' });
  // Even a document it somehow held would refuse the acceptance records.
  const held = state.claimDocument(store.read('child', 423).doc, builder, { takeover: true });
  assert.throws(() => state.applyPatch('child', held, patch, { writer: builder, parentDoc: parentDoc() }), { code: 'ROLE_REFUSED' });
  const doc = store.read('child', 423).doc;
  assert.deepEqual([doc.lifecycle, doc.uat.state, doc.review.state], ['ACTIVE', null, null]);
});

test('UAT or review evidence without its head is refused on write and rendered stale', () => {
  const { github, store, reconciler, parentDoc } = setup();
  const write = patch => store.mutate('child', 423, { writer: controller, parentDoc: parentDoc(), change: doc => state.applyPatch('child', doc, patch, { writer: controller, parentDoc: parentDoc() }) });
  github.addPr(540, { head: SHA_A, contexts: [green('validate')], branch: 'feature' });
  reconciler().run({ apply: true });
  assert.throws(() => write({ uat: { state: 'PASSED' } }), { code: 'STATE_INVALID' });
  assert.throws(() => write({ uat: { state: 'UAT_RETAINED', at_head: null } }), { code: 'STATE_INVALID' });
  assert.throws(() => write({ review: { state: 'PASSED', verdicts: [] } }), { code: 'STATE_INVALID' });
  assert.throws(() => write({ review: { state: 'NOT_PASSED' } }), { code: 'STATE_INVALID' });
  write({ candidate: { branch: 'feature', head: SHA_A }, uat: { state: 'PASSED', at_head: SHA_A }, private: { agent_uat: { state: 'PASSED', at_head: SHA_A, evidence: 'evidence/agent-uat/REPORT.md' } }, review: { state: 'PASSED', verdicts: [{ reviewer: 'g2', head: SHA_A, verdict: 'PASSED' }] } });
  reconciler().run({ apply: true });
  assert.match(state.findStateBlock(github.issues.get(423).body).block.body, new RegExp(` · UAT: PASSED at ${SHA_A.slice(0, 7)} -->`), 'a settled UAT names its commit');
  github.prs.get(540).head = SHA_B;
  github.prs.get(540).rollupOid = SHA_B;
  reconciler().run({ apply: true });
  assert.match(state.findStateBlock(github.issues.get(423).body).block.body, / · UAT: PASSED \(STALE_HEAD, was aaaaaaa\) -->/);

  // Rendering stays safe even for a document that bypassed validation.
  const doc = { ...store.read('child', 423).doc, uat: { state: 'PASSED', at_head: null }, review: { state: 'PASSED', verdicts: [] } };
  const body = state.renderChildBlockBody(doc, CATALOGUE[0]);
  assert.match(body, / · UAT: PASSED \(STALE_HEAD, head not recorded\) -->/);
  // A pending UAT is owed at any head; review verdicts are in the handover file, not on the page.
  const mixed = { ...doc, uat: { state: 'PENDING', at_head: null }, review: { state: 'PASSED', verdicts: [{ reviewer: 'a', head: SHA_A, verdict: 'NOT_PASSED' }, { reviewer: 'a', head: SHA_B, verdict: 'PASSED' }] } };
  assert.match(state.renderChildBlockBody(mixed, CATALOGUE[0]), / · UAT: PENDING -->/);
});

test('a body hold skips only that issue\'s body, not its native link', () => {
  const { github, reconciler } = setup();
  github.issues.get(469).body = 'x'.repeat(59990);
  const report = reconciler().run({ apply: true });
  assert.ok(report.holds.some(hold => hold.code === 'BODY_TOO_LARGE' && hold.target === '#469'));
  assert.equal(github.issues.get(469).parent, 467);
  assert.equal(report.results.find(entry => entry.kind === 'attach' && entry.target.issue === 469).outcome, 'DONE');
});

test('secret-shaped values are refused anywhere in a state document or binding, without echoing them', () => {
  const { github, store, reconciler, parentDoc } = setup();
  reconciler().run({ apply: true });
  const commits = github.commits;
  const values = [
    `ghp_${'A1b2C3d4E5'.repeat(4)}`, `github_pat_${'x1'.repeat(15)}`, `sk-ant-${'k'.repeat(30)}`, `AKIA${'A'.repeat(16)}`,
    `xoxb-${'1'.repeat(12)}`, `AIza${'B'.repeat(35)}`, `eyJ${'a'.repeat(12)}.eyJ${'b'.repeat(12)}.${'c'.repeat(12)}`, `Bearer ${'t'.repeat(30)}`,
  ];
  for (const value of values) {
    for (const patch of [{ next_action: `Retry with ${value}` }, { private: { note: value } }, { blockers: [value] }]) {
      let error = null;
      try { store.mutate('child', 423, { writer: controller, parentDoc: parentDoc(), change: doc => state.applyPatch('child', doc, patch, { writer: controller, parentDoc: parentDoc() }) }); }
      catch (caught) { error = caught; }
      assert.equal(error?.code, 'STATE_INVALID', `${JSON.stringify(patch).slice(0, 40)} was accepted`);
      assert.equal(error.message.includes(value) || JSON.stringify(error.details).includes(value), false, 'the error repeats the value');
    }
  }
  assert.equal(github.commits, commits, 'nothing reached the store');
  assert.equal(github.issues.get(423).body.includes('ghp_'), false);
  const key = '-----BEGIN ' + 'PRIVATE KEY-----';
  assert.throws(() => state.assertValid('child', { ...store.read('child', 423).doc, private: { pem: key } }), { code: 'STATE_INVALID' });
  const binding = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', '..', '.github', 'toolkit-programme.json'), 'utf8'));
  assert.throws(() => state.validateBinding({ ...binding, required_checks: [values[0]] }), /looks like a GitHub token/);
  assert.doesNotThrow(() => state.assertValid('child', store.read('child', 423).doc), 'ordinary documents pass');
});

test('runtime validation matches the schemas on unknown and missing nested fields', () => {
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  const schema = name => JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'contracts', 'programme-state', name), 'utf8'));
  const validateChild = ajv.compile(schema('child-state-v2.schema.json'));
  const validateParent = ajv.compile(schema('parent-state-v1.schema.json'));
  const base = () => state.newChild({ repository: 'acme/app', outcome: CATALOGUE[0] });
  const mutations = [
    doc => { doc.uat = { state: 'PENDING', at_head: null, token_note: 'x' }; },
    doc => { delete doc.uat.at_head; },
    doc => { doc.extra = 1; },
    doc => { delete doc.release; },
    doc => { doc.gate.route = { model: 'm', effort: 'e', read_back: true, note: 'x' }; },
    doc => { doc.gate.returns.push({ return_id: 'r', verdict: null, consumed: false, epoch: 0, by: 'x' }); },
    doc => { doc.pr.checks.extra = true; },
    doc => { doc.candidate.extra = null; },
    doc => { doc.fence.extra = 1; },
    doc => { doc.review = { state: 'IN_REVIEW', verdicts: [{ reviewer: 'r', head: SHA_A, verdict: 'PASSED', note: 'x' }] }; },
    doc => { doc.pending_effects.push({ intent_id: 'i', kind: 'attach', target: {}, state: 'IN_FLIGHT', extra: 1 }); },
  ];
  for (const [index, mutate] of mutations.entries()) {
    const doc = base();
    mutate(doc);
    assert.equal(validateChild(doc), false, `schema accepts mutation ${index}`);
    assert.notDeepEqual(state.validateChild(doc), [], `runtime accepts mutation ${index}`);
  }
  const parent = state.newParent({ repository: 'acme/app', parentIssue: 421, outcomes: [{ ...CATALOGUE[0], note: 'x' }] });
  assert.equal(validateParent(parent), false);
  assert.notDeepEqual(state.validateParent(parent), []);
  const missingParentKey = state.newParent({ repository: 'acme/app', parentIssue: 421, outcomes: [{ issue: 423, class: 'COMMITTED', order: 1 }] });
  assert.equal(validateParent(missingParentKey), false);
  assert.notDeepEqual(state.validateParent(missingParentKey), []);
});

test('without the opt-in binding the command line refuses before any GitHub call', () => {
  const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
  const github = new FakeGitHub();
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'programme-unbound-'));
  try {
    for (const argv of [['reconcile'], ['reconcile', '--apply', '--controller', '--session', 's'], ['show'],
      ['assign', '--issue', '1', '--role', 'G1', '--assignment', 'a', '--controller', '--session', 's'], ['bind', '--issue', '1', '--assignment', 'a', '--session', 's']]) {
      assert.throws(() => cli.main(argv, { transport: github, repoRoot: dir, originUrl: 'https://github.com/acme/app.git', stdout: { write() {} } }), { code: 'BINDING_MISSING' });
    }
    assert.equal(github.calls.length, 0, 'no GitHub call is made in a repository that has not opted in');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('every custody surface says only the appointed controller writes', () => {
  const read = file => fs.readFileSync(path.resolve(__dirname, '..', '..', file), 'utf8');
  const skill = read('skills/github-program-reconciler/SKILL.md');
  const surfaces = {
    description: skill.split('description: ')[1].split('\n')[0],
    when: skill.split('## When to run')[1].split('## What ships')[0],
    who: skill.split('**Who records what.**')[1].split('**Gates.**')[0],
    prompt: read('skills/github-program-reconciler/agents/openai.yaml').split('default_prompt: ')[1].split('\n')[0],
    readme: read('skills/github-program-reconciler/README.md'),
    changelog: read('repo/docs/CHANGELOG.md').split('## 3.10.0')[1].split('## 3.9.0')[0],
    history: read('repo/docs/CHANGELOG.md').split('## 3.9.0')[1].split('## 3.8.0')[0],
    trigger: JSON.parse(read('repo/docs/skill-creation-center-baseline.json')).skill_creation_review['github-program-reconciler'].trigger,
  };
  for (const [name, text] of Object.entries(surfaces)) {
    assert.match(text, /only the appointed controller writes programme state/i, name);
    assert.doesNotMatch(text, /gate successor|takes the child|child holder may|submit returns;/i, `${name} still describes executor custody`);
  }
  assert.match(surfaces.who, /A controller stopped by a takeover stops and reports to the owner/);
  assert.match(surfaces.who, /verifies that the previous writer stopped, posts its takeover record/);
  assert.match(surfaces.who, /`takeover --session <new name>/);
  // Executors write only their own journal; no surface says they never write at all.
  for (const name of ['description', 'who', 'prompt', 'readme', 'trigger']) {
    assert.match(surfaces[name], /writes only its own checkpoint journal/, name);
    assert.doesNotMatch(surfaces[name], /Executors \(G0, G1, G2\)[^.]*never write/, name);
  }
  assert.doesNotMatch(skill, /TOOLKIT_PROGRAMME_SESSION/);
});

test('user-facing reconciler text names no release numbers or roadmap', () => {
  const read = file => fs.readFileSync(path.resolve(__dirname, '..', '..', file), 'utf8');
  // Release numbers (bare or "in/since x.y"), "this version" and roadmap labels. Managed-block markers
  // (toolkit=x.y.z) and the reconciler's own version output are not prose.
  const forbidden = [/\bv?\d+\.\d+\.\d+\b/, /\b(?:in|since|from|until) (?:version )?v?\d+\.\d+\b/i, /\bthis version\b/i, /\bR\d+[a-z]?(?:-\d+)?\b/, /\bcustody release\b/i, /\b(?:next|later|upcoming|future) release\b/i];
  const prose = text => text.replace(/toolkit=\d+\.\d+\.\d+/g, '').replace(/toolkitVersion[^\n]*/g, '');
  const whole = ['skills/github-program-reconciler/SKILL.md', 'skills/github-program-reconciler/README.md',
    'skills/github-program-reconciler/agents/openai.yaml', 'repo/contracts/programme-state/binding-v1.schema.json',
    'repo/contracts/programme-state/child-state-v1.schema.json', 'repo/contracts/programme-state/journal-v1.schema.json',
    'repo/contracts/programme-state/host-contract-v1.json', 'repo/docs/HOST-CONTRACT.md'];
  const texts = whole.map(file => [file, read(file)]);
  // Shared files: only the reconciler's own row or paragraph is this skill's text.
  const row = (file, marker) => {
    const line = read(file).split('\n').find(text => text.includes(marker));
    assert.ok(line, `${file} must mention ${marker}`);
    return [file, line];
  };
  texts.push(row('README.md', 'github-program-reconciler'), row('repo/docs/SKILL-SAFETY-MATRIX.md', 'github-program-reconciler'),
    row('repo/docs/FOR_AI_AGENTS.md', 'github-program-reconciler'), row('repo/contracts/agent-rules/toolkit-skill-routing.md', 'github-program-reconciler'));
  texts.push(['skill-creation-center-baseline.json trigger', JSON.parse(read('repo/docs/skill-creation-center-baseline.json')).skill_creation_review['github-program-reconciler'].trigger]);
  // Messages the command line prints: the quoted strings in its scripts.
  for (const file of ['skills/github-program-reconciler/scripts/programme.cjs', 'skills/github-program-reconciler/scripts/programme-state.cjs',
    'skills/github-program-reconciler/scripts/programme-checkpoint.cjs', 'repo/scripts/toolkit-programme-checkpoint-hook.cjs']) {
    const strings = [...read(file).matchAll(/'((?:[^'\\\n]|\\.){12,})'|`((?:[^`\\]|\\.){12,})`/g)].map(match => match[1] || match[2]);
    texts.push([`${file} messages`, strings.join('\n')]);
  }
  for (const [file, text] of texts) {
    for (const pattern of forbidden) {
      const found = prose(text).match(pattern);
      assert.equal(found, null, `${file} has release or roadmap wording: "${found?.[0]}" in "${found ? found.input.slice(Math.max(0, found.index - 40), found.index + 40).replace(/\s+/g, ' ') : ''}"`);
    }
  }
});

test('red-first (#1467): a writing command given --dry-run refuses it before anything runs, never writes past it', () => {
  const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
  const who = ['--controller', '--session', 'fixture-session'];
  // Each command below writes and has no dry run of its own: a --dry-run on it once parsed and the
  // write went ahead (update printed WRITTEN on 4 Dec).
  const writes = [
    ['update', '--issue', '7', '--patch', 'patch.json'],
    ['update-parent', '--patch', 'patch.json'],
    ['assign', '--issue', '7', '--role', 'G1', '--assignment', 'a-1'],
    ['reopen', '--issue', '7', '--reason', 'r'],
    ['interrupt', '--issue', '7', '--reason', 'r'],
    ['return', '--issue', '7', '--consume', 'c-1', '--verdict', 'ACCEPT'],
    ['ack', '--finding', '0123456789ab', '--next', 'n'],
    ['dispose', '--finding', '0123456789ab', '--reason', 'r'],
    ['mark-archive', '--issue', '7'],
    ['gate-session', '--issue', '7', '--assignment', 'a-1', '--seen'],
    ['reconcile', '--apply'],
    ['init-parent', '--apply', '--catalogue', 'c.json'],
    ['done-when-rows', '--issue', '7', '--apply'],
    ['claim', '--issue', '7', '--lane'],
    ['takeover', '--surface', 's', '--next', 'n', '--apply'],
  ].map(argv => [...argv, ...who]);
  // The executor's own writes (its journal) and refresh write too.
  writes.push(['bind', '--issue', '7', '--assignment', 'a-1', '--session', 'fixture-session'], ['checkpoint', '--session', 'fixture-session'], ['refresh']);
  for (const argv of writes) {
    assert.doesNotThrow(() => cli.parseArgs(argv), `${argv[0]} parses without --dry-run`);
    assert.throws(() => cli.parseArgs([...argv, '--dry-run']), error => error.code === 'USAGE' && /--dry-run/.test(error.message), `${argv[0]} refuses --dry-run`);
  }
  // The commands that preview with --dry-run keep it.
  for (const argv of [
    ['shape', '--issue', '7', '--file', 'f.md', ...who],
    ['rows', '--issue', '7', '--file', 'f.md', '--record', '1', ...who],
    ['file', '--title', 't', '--file', 'f.md'],
    ['run-order', '--order', 'o.json', '--session', 'fixture-session'],
    ['migrate-state'],
    ['closing-comment', '--pr', '1', '--body-file', 'b.md'],
  ]) assert.doesNotThrow(() => cli.parseArgs([...argv, '--dry-run']), `${argv[0]} keeps --dry-run`);
});
