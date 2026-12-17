'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const Ajv2020 = require('ajv/dist/2020');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const managedBlock = require('../scripts/toolkit-managed-block.cjs');
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const schema = name => JSON.parse(fs.readFileSync(path.join(ROOT, 'repo', 'contracts', 'programme-state', name), 'utf8'));
const writer = { session: 'session-one', prefix: 'INT-TK421-' };
const other = { session: 'session-two', prefix: 'INT-TK421-' };
const controller = { session: 'controller-1', prefix: 'INT-TK421-' };
const heldParent = () => state.claimDocument(state.newParent({ repository: 'acme/app', parentIssue: 421, outcomes: [{ issue: 423, class: 'COMMITTED', parent: 421, order: 1, lane: 'integration' }] }), controller, {});
const outcome = { issue: 423, class: 'COMMITTED', parent: 421, order: 1, lane: 'integration' };

function child(overrides = {}) {
  return { ...state.newChild({ repository: 'acme/app', outcome }), ...overrides };
}

test('the JSON schemas and the runtime validator agree on valid and invalid documents', () => {
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  const validateChild = ajv.compile(schema('child-state-v2.schema.json'));
  const validateParent = ajv.compile(schema('parent-state-v1.schema.json'));
  const validateBindingV1 = ajv.compile(schema('binding-v1.schema.json'));
  const validateBinding = ajv.compile(schema('binding-v2.schema.json'));

  const good = child({ candidate: { branch: 'feature', head: SHA_A, tree: SHA_B, base: SHA_B } });
  assert.equal(validateChild(good), true, JSON.stringify(validateChild.errors));
  assert.deepEqual(state.validateChild(good), []);
  const parent = state.newParent({ repository: 'acme/app', parentIssue: 421, outcomes: [outcome], releasePlan: { record: 'INT-TK421-058', comment_id: 5 } });
  assert.equal(validateParent(parent), true, JSON.stringify(validateParent.errors));
  assert.deepEqual(state.validateParent(parent), []);
  for (const directory of [false, true]) {
    const pending_effects = [{ intent_id: 'index-intent', kind: 'post_index_comment', state: 'UNKNOWN',
      target: { issue: 421, tag: null, after: '10', ...(directory ? { directory: true } : {}), parts: [SHA_A + 'a'.repeat(24)] } }];
    assert.equal(validateParent({ ...parent, pending_effects }), true, JSON.stringify(validateParent.errors));
    assert.deepEqual(state.validateParent({ ...parent, pending_effects }), []);
    assert.equal(validateChild({ ...good, pending_effects }), true, JSON.stringify(validateChild.errors));
    assert.deepEqual(state.validateChild({ ...good, pending_effects }), []);
  }
  const backfilled = child({ lifecycle: 'DONE', pr: { number: 800, state: 'MERGED', head: SHA_A,
    checks: { state: 'UNKNOWN', required_total: 0, required_passed: 0, at_head: SHA_A } } });
  assert.equal(validateChild(backfilled), true, JSON.stringify(validateChild.errors));
  assert.deepEqual(state.validateChild(backfilled), [], 'merged observations remain valid');
  const missing = { ...parent, attention: state.foldAttention([], { source: 'reconcile', complete: true,
    seen: ['COMPLETED_PR_MISSING', 'PR_DISCOVERY_INCOMPLETE'].map(code => ({ code, issue: 423 })), now: '2026-11-01T00:00:00Z' }) };
  assert.equal(validateParent(missing), true, JSON.stringify(validateParent.errors));
  assert.deepEqual(state.validateParent(missing), []);
  const binding = JSON.parse(fs.readFileSync(path.join(ROOT, '.github', 'toolkit-programme.json'), 'utf8'));
  assert.equal(validateBinding(binding), true, JSON.stringify(validateBinding.errors));
  const normalized = state.validateBinding(binding);
  assert.deepEqual([normalized.parent_issue, normalized.record_prefix, normalized.writer_prefix], [binding.parents[0].issue, binding.parents[0].record_prefix, binding.parents[0].writer_prefix]);
  // Version 1 is still read, as enabled with one parent.
  // parent_lifecycle, detach_finished_children, task_prs, min_toolkit and dependency_updates.hold are version 2 fields.
  const { governance: _governance, parents: _parents, parent_lifecycle: _lifecycle, detach_finished_children: _detach, task_prs: _taskPrs, min_toolkit: _minToolkit, ...rest } = binding;
  const { hold: _hold, ...v1Updates } = rest.dependency_updates;
  const v1 = { ...rest, dependency_updates: v1Updates, schema: state.SCHEMA.binding, parent_issue: 421, record_prefix: 'INT-TK421-', writer_prefix: 'INT-TK421-' };
  assert.equal(validateBindingV1(v1), true, JSON.stringify(validateBindingV1.errors));
  assert.equal(state.validateBinding(v1), v1);
  const disabled = { schema: state.SCHEMA.bindingV2, repository: 'acme/app', governance: 'disabled' };
  assert.equal(validateBinding(disabled), true);
  assert.equal(state.bindingEnabled(state.validateBinding(disabled)), false);
  for (const doc of [{ ...disabled, governance: 'enabled' }, { ...binding, parents: [] }, { ...binding, parents: [{ issue: 1, record_prefix: 'X', children: [2] }] }]) {
    assert.equal(validateBinding(doc), false, JSON.stringify(doc).slice(0, 80));
    assert.throws(() => state.validateBinding(doc), /is invalid/);
  }
  for (const parent_lifecycle of [{}, { reopen_incomplete: true }, { reopen_incomplete: 'yes', complete_when_children_closed: true }, { reopen_incomplete: true, complete_when_children_closed: true, all_repositories: true }]) {
    assert.equal(validateBinding({ ...binding, parent_lifecycle }), false);
    assert.throws(() => state.validateBinding({ ...binding, parent_lifecycle }), /invalid/);
  }
  // ci_shards (the retired parallel CI shards offer's answer) is still read and accepted, so a binding
  // an older Toolkit wrote stays valid, but it is retired: every binding writer leaves it out.
  assert.ok(state.RETIRED_BINDING_KEYS.includes('ci_shards'));
  const current = state.withoutRetiredKeys(binding);
  for (const ci_shards of [{ answer: 'yes' }, { answer: 'not-now', offered_at: '2026-11-14T18:00:00Z' }, { answer: 'never' }]) {
    assert.equal(validateBinding({ ...current, ci_shards }), true, JSON.stringify(ci_shards));
    assert.deepEqual(state.validateBinding({ ...current, ci_shards }).ci_shards, ci_shards);
    assert.deepEqual(state.withoutRetiredKeys({ ...current, ci_shards }), current, `${JSON.stringify(ci_shards)}: a writer drops it`);
    const text = `${JSON.stringify({ ...current, ci_shards }, null, 2)}\n`;
    assert.equal(state.withoutRetiredKeysText(text), `${JSON.stringify(current, null, 2)}\n`, 'in the file\'s own layout, only its lines go');
  }
  for (const ci_shards of [{}, { answer: 'maybe' }, { answer: 'yes', shards: 4 }, { answer: 'yes', offered_at: 'yesterday' }, 'yes']) {
    assert.equal(validateBinding({ ...binding, ci_shards }), false, JSON.stringify(ci_shards));
    assert.throws(() => state.validateBinding({ ...binding, ci_shards }), /ci_shards/);
  }
  assert.throws(() => state.validateBinding({ ...v1, ci_shards: { answer: 'yes' } }), /invalid/, 'a version 1 binding carries no ci_shards');
  // The tidy-up keys retired when finished-task tidy-up came with governance: a binding that still
  // carries them reads as valid, and every binding writer drops them, in the file's own layout.
  for (const key of ['parent_lifecycle', 'detach_finished_children']) assert.ok(state.RETIRED_BINDING_KEYS.includes(key), key);
  const carried = { ...current, parent_lifecycle: { reopen_incomplete: false, complete_when_children_closed: true }, detach_finished_children: false };
  assert.equal(validateBinding(carried), true, JSON.stringify(validateBinding.errors));
  assert.equal(state.validateBinding(carried).parent_issue, 421);
  assert.deepEqual(state.withoutRetiredKeys(carried), current, 'a writer drops the old tidy-up keys');
  assert.equal(state.withoutRetiredKeysText(`${JSON.stringify(carried, null, 2)}\n`), `${JSON.stringify(current, null, 2)}\n`, 'only their lines go');
  // The old computer tasks' folder key is gone from the reader: every binding writer dropped it first,
  // so a version 2 binding that still carries it is invalid and names the key, in the schema too.
  assert.equal(state.RETIRED_BINDING_KEYS.includes('schedule_folder'), false);
  assert.equal(validateBinding({ ...current, schedule_folder: 'TOOLKIT' }), false);
  assert.throws(() => state.validateBinding({ ...current, schedule_folder: 'TOOLKIT' }), error => error.code === 'BINDING_INVALID'
    && /toolkit-programme\.json is invalid: schedule_folder is not a version 2 binding key$/.test(error.message)
    && JSON.stringify(error.details.errors) === JSON.stringify(['schedule_folder is not a version 2 binding key']));
  // A version 1 binding has no key list and ignores a key it does not know (as with state), so its
  // reader no longer checks the value either; the version 1 schema never allowed the key.
  assert.deepEqual(state.validateBinding({ ...v1, schedule_folder: 'lower' }), { ...v1, schedule_folder: 'lower' });
  assert.equal(validateBindingV1({ ...v1, schedule_folder: 'TOOLKIT' }), false);
  for (const kind of ['set_parent_state', 'post_parent_repair']) {
    const doc = { ...parent, pending_effects: [{ intent_id: 'lifecycle-intent', kind, target: { issue: 421 }, state: 'UNKNOWN' }] };
    assert.equal(validateParent(doc), true);
    assert.deepEqual(state.validateParent(doc), []);
  }

  const bad = [
    child({ candidate: { branch: 'x', head: 'abc1234', tree: null, base: null } }),
    child({ lifecycle: 'FINISHED' }),
    child({ next_action: '' }),
    child({ pr: { number: 7, state: 'OPEN', head: SHA_A, checks: { state: 'GREEN', required_total: 0, required_passed: 0, at_head: SHA_A } } }),
    child({ gate: { role: 'G3', state: null, session_id: null, route: null, returns: [] } }),
    child({ review: { state: 'PASSED', verdicts: [{ reviewer: 'r', head: 'short', verdict: 'PASSED' }] } }),
  ];
  for (const doc of bad) {
    assert.equal(validateChild(doc), false, `schema accepts ${JSON.stringify(doc).slice(0, 80)}`);
    assert.notDeepEqual(state.validateChild(doc), [], 'runtime accepts a document the schema refuses');
  }
  const looped = state.newParent({ repository: 'acme/app', parentIssue: 1, outcomes: [{ issue: 2, class: 'COMMITTED', parent: 3, order: 0 }, { issue: 3, class: 'COMMITTED', parent: 2, order: 0 }] });
  assert.match(state.validateParent(looped).join('\n'), /loop/);
  const stranger = state.newParent({ repository: 'acme/app', parentIssue: 1, outcomes: [{ issue: 2, class: 'COMMITTED', parent: 99, order: 0 }] });
  assert.match(state.validateParent(stranger).join('\n'), /not the programme parent/);
  assert.throws(() => state.validateBinding({ ...binding, store: { ...binding.store, repository: binding.repository } }), /separate repository/);
  assert.throws(() => state.validateBinding({ ...binding, store: { ...binding.store, path: '../escape/' } }), /store.path/);
  assert.throws(() => state.validateBinding({ ...binding, store: { ...binding.store, kind: 'onedrive' } }), /store.kind "onedrive" is not supported/);
  assert.equal(validateBinding({ ...binding, store: { ...binding.store, kind: 'onedrive' } }), false);
});

// The held-package list (dependency_updates.hold): packages whose Dependabot updates never auto-merge,
// so a governed repository holds a vetted package without ignoring its updates. The schema and the
// reader agree on every shape. Red on the base: both refuse the key (additionalProperties false).
test('the held-package list reads only as a list of plain package names, in a version 2 binding', () => {
  const validateBinding = new Ajv2020({ strict: false, allErrors: true }).compile(schema('binding-v2.schema.json'));
  const base = state.withoutRetiredKeys(JSON.parse(fs.readFileSync(path.join(ROOT, '.github', 'toolkit-programme.json'), 'utf8')));
  const withHold = hold => ({ ...base, dependency_updates: { ...base.dependency_updates, hold } });
  for (const hold of [[], ['acorn'], ['acorn', '@types/node', 'github.com/org/module', 'org.example:artifact', 'actions/checkout', 'Newtonsoft.Json'], ['a'.repeat(214)]]) {
    assert.equal(validateBinding(withHold(hold)), true, `${JSON.stringify(hold)}: ${JSON.stringify(validateBinding.errors)}`);
    assert.deepEqual(state.validateBinding(withHold(hold)).dependency_updates.hold, hold);
  }
  for (const hold of ['acorn', { acorn: true }, 1, null, true, [1], [''], ['ac orn'], ['acorn;id'], ['$(id)'], ['`id`'], ['a|b'], ['-acorn'], ['a'.repeat(215)], ['acorn', 'acorn'], ['acorn\nid'], ['acorn\n'], ['acсorn']]) {
    assert.equal(validateBinding(withHold(hold)), false, JSON.stringify(hold));
    assert.throws(() => state.validateBinding(withHold(hold)), /dependency_updates\.hold must be a list of package names, each listed once, in a version 2 binding/, JSON.stringify(hold));
  }
  const v1 = { schema: state.SCHEMA.binding, repository: 'acme/app', parent_issue: 421, record_prefix: 'INT-TK421-', writer_prefix: 'INT-TK421-', dependency_updates: { auto_merge: 'off', hold: ['acorn'] } };
  assert.throws(() => state.validateBinding(v1), error => error.details.errors.includes('dependency_updates.hold must be a list of package names, each listed once, in a version 2 binding'), 'a version 1 binding carries no held-package list');
});

// #1808 S6 (readers first): a FREEZE_HELD finding may carry its reasons as fixed kinds, with the open PR
// numbers for `open_prs`, and nothing else; the runtime validator and the parent schema agree. Red on
// main 7adbb22: both refuse any FREEZE_HELD diagnostics.
test('red-first S6-5: FREEZE_HELD diagnostics are fixed reason kinds and PR numbers only, in the validator and the schema', () => {
  const validateParent = new Ajv2020({ strict: false, allErrors: true }).compile(schema('parent-state-v1.schema.json'));
  const base = state.newParent({ repository: 'acme/app', parentIssue: 421, outcomes: [outcome] });
  const held = diagnostics => ({ ...base, attention: [{ id: state.findingId('reconcile', 'FREEZE_HELD', 423, null), source: 'reconcile', code: 'FREEZE_HELD', issue: 423, head: null, state: 'new',
    first_seen: '2026-12-08T00:00:00Z', changed_at: '2026-12-08T00:00:00Z', ...(diagnostics === undefined ? {} : { diagnostics }) }] });
  const good = [undefined, { reasons: ['open_prs', 'live_gate'], prs: [7] }, { reasons: ['secret_shaped'] }, { reasons: ['owed_uat', 'under_parent', 'no_plan'] }, { reasons: ['lifecycle', 'open_prs'], prs: [7, 1685] }];
  for (const diagnostics of good) {
    assert.deepEqual(state.validateParent(held(diagnostics)), [], JSON.stringify(diagnostics));
    assert.equal(validateParent(held(diagnostics)), true, `${JSON.stringify(diagnostics)}: ${JSON.stringify(validateParent.errors)}`);
  }
  const bad = {
    'an unknown reason': { reasons: ['because'] },
    'free text': { reasons: ['a gate is still live on it'] },
    'an own-finding kind': { reasons: ['young'] },
    'no reasons': { reasons: [] },
    'a repeated reason': { reasons: ['live_gate', 'live_gate'] },
    'reasons not a list': { reasons: 'live_gate' },
    'a stored sentence': { reasons: ['live_gate'], detail: 'a gate is still live on it' },
    'a PR number as text': { reasons: ['open_prs'], prs: ['7'] },
    'a fractional PR number': { reasons: ['open_prs'], prs: [7.5] },
    'a zero PR number': { reasons: ['open_prs'], prs: [0] },
    'open_prs without its PRs': { reasons: ['open_prs'] },
    'PRs without open_prs': { reasons: ['live_gate'], prs: [7] },
    'a repeated PR': { reasons: ['open_prs'], prs: [7, 7] },
    'too many PRs': { reasons: ['open_prs'], prs: Array.from({ length: 21 }, (_, i) => i + 1) },
  };
  for (const [name, diagnostics] of Object.entries(bad)) {
    assert.notDeepEqual(state.validateParent(held(diagnostics)), [], `the validator refuses ${name}`);
    assert.equal(validateParent(held(diagnostics)), false, `the schema refuses ${name}`);
  }
  // One list of reasons: the schema states the module's.
  const freeze = require('../../skills/github-program-reconciler/scripts/programme-freeze.cjs');
  const stated = schema('parent-state-v1.schema.json').$defs.freezeHeldDiagnostics.properties;
  assert.deepEqual(stated.reasons.items.enum, [...freeze.HELD_REASONS]);
  assert.equal(stated.prs.maxItems, freeze.HELD_PRS_LIMIT);
  // Every stored reason reads as words.
  for (const kind of freeze.HELD_REASONS) assert.match(freeze.heldText({ reasons: [kind], prs: [7] }), /^held because \S.*; clear that and the next pass freezes it$/, kind);
});

test('the content digest ignores the revision, timestamps and pending effects', () => {
  const doc = child();
  const moved = { ...doc, revision: 9, volatile: { written_at: 'later' }, pending_effects: [{ intent_id: 'x', kind: 'attach', target: { issue: 1 }, state: 'IN_FLIGHT' }] };
  assert.equal(state.contentDigest(doc), state.contentDigest(moved));
  assert.equal(state.sameState(doc, { ...doc, volatile: { written_at: 'now' } }), true);
  assert.equal(state.sameState(doc, moved), false, 'a pending effect is still a change to write');
  assert.equal(state.canonicalText({ b: 1, a: { d: 2, c: 3 } }), '{\n  "a": {\n    "c": 3,\n    "d": 2\n  },\n  "b": 1\n}\n');
});

test('reopen, resubmit and accept work under one assignment; return IDs are idempotent and conflicts refused (LIFE-1)', () => {
  let doc = state.assignGate(child(), { assignment: 'g1-a1', role: 'G1' });
  assert.deepEqual([doc.gate.state, doc.gate.assignment, doc.lifecycle], ['ASSIGNED', { id: 'g1-a1', role: 'G1' }, 'ACTIVE']);
  assert.equal(state.assignGate(doc, { assignment: 'g1-a1', role: 'G1' }), null, 'issuing the same assignment again is a no-op');
  assert.throws(() => state.assignGate(doc, { assignment: 'g1-a2', role: 'G1' }), { code: 'ASSIGNMENT_LIVE' });
  assert.throws(() => state.recordReturn(doc, { returnId: 'r1', assignment: 'g1-old' }), { code: 'STALE_ASSIGNMENT' });
  doc = state.recordReturn(doc, { returnId: 'r1', assignment: 'g1-a1', atHead: SHA_A });
  assert.equal(doc.gate.state, 'SUBMITTED');
  assert.deepEqual(doc.gate.returns[0], { return_id: 'r1', verdict: null, consumed: false, epoch: 0, assignment: 'g1-a1', at_head: SHA_A, mode: 'toolkit_assisted' });
  assert.equal(state.recordReturn(doc, { returnId: 'r1', assignment: 'g1-a1' }), null, 'recording the same return again is a no-op');
  const decide = { writer: controller, parentDoc: heldParent() };
  assert.throws(() => state.consumeReturn(doc, { returnId: 'r1', verdict: 'ACCEPT', writer, parentDoc: decide.parentDoc }), { code: 'ROLE_REFUSED' }, 'only the parent holder consumes a return');
  assert.throws(() => state.consumeReturn(doc, { returnId: 'r1', verdict: 'ACCEPT' }), { code: 'ROLE_REFUSED' });
  doc = state.consumeReturn(doc, { returnId: 'r1', verdict: 'REOPEN', ...decide });
  assert.equal(doc.gate.state, 'ACTIVE');
  assert.equal(doc.gate.assignment.id, 'g1-a1', 'REOPEN keeps the assignment');
  assert.throws(() => state.recordReturn(doc, { returnId: 'r1', assignment: 'g1-a1' }), { code: 'RETURN_CONFLICT' });
  doc = state.recordReturn(doc, { returnId: 'r2', assignment: 'g1-a1' });
  assert.throws(() => state.consumeReturn(doc, { returnId: 'r2', verdict: 'ACCEPT', ...decide, liveHead: SHA_B }), { code: 'EVIDENCE_STALE' }, 'G1 needs G2 PASSED at the live head');
  doc = state.applyPatch('child', doc, { review: { state: 'PASSED', verdicts: [{ reviewer: 'g2', head: SHA_B, verdict: 'PASSED' }] } }, decide);
  doc = state.consumeReturn(doc, { returnId: 'r2', verdict: 'ACCEPT', ...decide, liveHead: SHA_B });
  assert.equal(doc.gate.state, 'RETIRED');
  assert.equal(state.consumeReturn(doc, { returnId: 'r2', verdict: 'ACCEPT', ...decide }), null, 'consuming the same return twice is idempotent');
  assert.throws(() => state.consumeReturn(doc, { returnId: 'r2', verdict: 'REOPEN', ...decide }), { code: 'RETURN_CONFLICT' });
  assert.throws(() => state.consumeReturn(doc, { returnId: 'r9', verdict: 'ACCEPT', ...decide }), { code: 'RETURN_UNKNOWN' });
  assert.deepEqual(state.validateChild(doc), []);

  // A return recorded before a takeover of the child's fence is stale.
  let fenced = state.recordReturn(state.assignGate(child(), { assignment: 'g1-b', role: 'G1' }), { returnId: 'old', assignment: 'g1-b' });
  fenced = state.claimDocument(fenced, other, {});
  assert.equal(fenced.fence.epoch, 1);
  assert.throws(() => state.consumeReturn(fenced, { returnId: 'old', verdict: 'ACCEPT', ...decide }), { code: 'STALE_RETURN' });
});

// Gate path ends (matrix B of the gate-records plan): every consume is logged with its time, a return
// waiting on the owner takes the owner's answer once, and a G2 needs its verdict and closes older returns.
const PASS_A = { verdict: 'PASS', head: SHA_A, link: 'https://github.com/acme/app/pull/540#issuecomment-1' };
const FAIL_A = { verdict: 'FAIL', head: SHA_A, link: 'https://github.com/acme/app/pull/540#issuecomment-2' };

test('a return consumed WAITING_OWNER takes the owner\'s answer once, as ACCEPT or REOPEN, on the newest return at the same epoch', () => {
  const decide = { writer: controller, parentDoc: heldParent() };
  const waiting = (role = 'G0') => state.consumeReturn(state.recordReturn(state.assignGate(child(), { assignment: 'a1', role }), { returnId: 'r1', assignment: 'a1' }),
    { returnId: 'r1', verdict: 'WAITING_OWNER', ...decide, now: '2026-11-23T01:00:00.000Z' });
  const doc = waiting();
  assert.equal(doc.gate.state, 'WAITING_OWNER');
  assert.equal(state.consumeReturn(doc, { returnId: 'r1', verdict: 'WAITING_OWNER', ...decide }), null, 'the same verdict again is a no-op');
  assert.throws(() => state.consumeReturn(doc, { returnId: 'r1', verdict: 'ACCEPT', ...decide }), { code: 'USAGE' }, 'the owner\'s answer needs --reason');
  const accepted = state.consumeReturn(doc, { returnId: 'r1', verdict: 'ACCEPT', reason: 'the owner picked option a', ...decide, now: '2026-11-23T02:00:00.000Z' });
  assert.deepEqual([accepted.gate.state, accepted.gate.returns[0].consumed, accepted.gate.returns[0].verdict], ['RETIRED', true, 'ACCEPT']);
  assert.deepEqual(accepted.private.gate_history, [
    { assignment: 'a1', role: 'G0', ended: 'CONSUMED', return_id: 'r1', verdict: 'WAITING_OWNER', at: '2026-11-23T01:00:00.000Z' },
    { assignment: 'a1', role: 'G0', ended: 'OWNER_ANSWERED', return_id: 'r1', verdict: 'ACCEPT', reason: 'the owner picked option a', at: '2026-11-23T02:00:00.000Z' }]);
  assert.deepEqual(state.validateChild(accepted), []);
  assert.throws(() => state.consumeReturn(accepted, { returnId: 'r1', verdict: 'REOPEN', reason: 'x', ...decide }), { code: 'RETURN_CONFLICT' }, 'an answered return is final');
  const sentBack = state.consumeReturn(waiting(), { returnId: 'r1', verdict: 'REOPEN', reason: 'the owner wants another option', ...decide });
  assert.deepEqual([sentBack.gate.state, sentBack.gate.returns[0].verdict, sentBack.private.gate_history.at(-1).ended], ['ACTIVE', 'REOPEN', 'OWNER_ANSWERED']);
  assert.throws(() => state.consumeReturn(state.claimDocument(waiting(), other, {}), { returnId: 'r1', verdict: 'ACCEPT', reason: 'x', ...decide }), { code: 'STALE_RETURN' }, 'epoch moved');
  assert.throws(() => state.consumeReturn(state.reopenGate(waiting(), { reason: 'continued by hand' }), { returnId: 'r1', verdict: 'ACCEPT', reason: 'x', ...decide }), { code: 'GATE_STATE' }, 'the gate no longer waits');
  assert.throws(() => state.consumeReturn(waiting('G1'), { returnId: 'r1', verdict: 'ACCEPT', reason: 'x', ...decide, liveHead: SHA_A }), { code: 'EVIDENCE_STALE' }, 'a G1 answer still needs a G2 PASS at the live head');
  assert.throws(() => state.consumeReturn(waiting('G2'), { returnId: 'r1', verdict: 'ACCEPT', reason: 'x', ...decide, review: null }), { code: 'EVIDENCE_MISSING' }, 'a G2 answer still needs its verdict');
  // A first ACCEPT is logged with its time too: the acceptance time a later check reads.
  const first = state.consumeReturn(state.recordReturn(state.assignGate(child(), { assignment: 'a2', role: 'G0' }), { returnId: 'r2', assignment: 'a2' }),
    { returnId: 'r2', verdict: 'ACCEPT', ...decide, now: '2026-11-23T03:00:00.000Z' });
  assert.deepEqual(first.private.gate_history, [{ assignment: 'a2', role: 'G0', ended: 'CONSUMED', return_id: 'r2', verdict: 'ACCEPT', at: '2026-11-23T03:00:00.000Z' }]);
});

test('a G2 return is accepted only with a trusted PASS at its head, recorded in review; a FAIL there only sends it back', () => {
  const decide = { writer: controller, parentDoc: heldParent() };
  const submitted = () => state.recordReturn(state.assignGate(child(), { assignment: 'g2-a1', role: 'G2' }), { returnId: 'g2-r1', assignment: 'g2-a1', atHead: SHA_A });
  for (const [label, review] of [['no verdict', null], ['no verdict read', undefined], ['a PASS at an older head', { ...PASS_A, head: SHA_B }]]) {
    assert.throws(() => state.consumeReturn(submitted(), { returnId: 'g2-r1', verdict: 'ACCEPT', ...decide, review }), { code: 'EVIDENCE_MISSING' }, label);
  }
  assert.throws(() => state.consumeReturn(submitted(), { returnId: 'g2-r1', verdict: 'ACCEPT', ...decide, review: FAIL_A }), { code: 'REVIEW_FAILED' });
  const failed = state.consumeReturn(submitted(), { returnId: 'g2-r1', verdict: 'REOPEN', ...decide, review: FAIL_A });
  assert.deepEqual([failed.gate.state, failed.review], ['ACTIVE', { state: 'NOT_PASSED', verdicts: [{ reviewer: 'g2-a1', head: SHA_A, verdict: 'NOT_PASSED' }] }]);
  const plain = state.consumeReturn(submitted(), { returnId: 'g2-r1', verdict: 'REOPEN', ...decide, review: null });
  assert.deepEqual([plain.gate.state, plain.review.verdicts], ['ACTIVE', []], 'a send-back with no verdict records none');
  const passed = state.consumeReturn(submitted(), { returnId: 'g2-r1', verdict: 'ACCEPT', ...decide, review: PASS_A });
  assert.deepEqual([passed.gate.state, passed.review], ['RETIRED', { state: 'PASSED', verdicts: [{ reviewer: 'g2-a1', head: SHA_A, verdict: 'PASSED' }] }]);
  assert.deepEqual(state.validateChild(passed), []);
  // A PASS after a FAIL at the same head replaces it, as the newest verdict decides on the PR.
  const recheck = state.recordReturn(failed, { returnId: 'g2-r2', assignment: 'g2-a1', atHead: SHA_A });
  assert.deepEqual(state.consumeReturn(recheck, { returnId: 'g2-r2', verdict: 'ACCEPT', ...decide, review: PASS_A }).review.verdicts, [{ reviewer: 'g2-a1', head: SHA_A, verdict: 'PASSED' }]);
  assert.equal(state.consumeReturn(submitted(), { returnId: 'g2-r1', verdict: 'WAITING_OWNER', ...decide }).gate.state, 'WAITING_OWNER', 'a question needs no verdict');
});

test('a G2 ACCEPT closes every older builder return: a G1 return at the passed head as ACCEPT, any other as REOPEN', () => {
  const decide = { writer: controller, parentDoc: heldParent() };
  const reviewed = g1Head => {
    let doc = state.recordReturn(state.assignGate(child(), { assignment: 'g1-a1', role: 'G1' }), { returnId: 'g1-r1', assignment: 'g1-a1', atHead: g1Head });
    doc = state.assignGate(doc, { assignment: 'g2-a1', role: 'G2', supersede: true, reason: 'G2 follows G1' });
    return state.recordReturn(doc, { returnId: 'g2-r1', assignment: 'g2-a1', atHead: SHA_A });
  };
  assert.throws(() => state.consumeReturn(reviewed(SHA_A), { returnId: 'g1-r1', verdict: 'ACCEPT', ...decide }), { code: 'STALE_ASSIGNMENT' }, 'a superseded return is not consumed by itself (unchanged)');
  const accepted = state.consumeReturn(reviewed(SHA_A), { returnId: 'g2-r1', verdict: 'ACCEPT', ...decide, review: PASS_A, now: '2026-11-23T04:00:00.000Z' });
  assert.deepEqual(accepted.gate.returns.map(entry => [entry.return_id, entry.consumed, entry.verdict]), [['g1-r1', true, 'ACCEPT'], ['g2-r1', true, 'ACCEPT']]);
  assert.deepEqual(accepted.private.gate_history.filter(entry => entry.ended === 'CLOSED_BY_G2'),
    [{ assignment: 'g1-a1', role: 'G1', ended: 'CLOSED_BY_G2', return_id: 'g1-r1', verdict: 'ACCEPT', at: '2026-11-23T04:00:00.000Z' }]);
  assert.deepEqual(state.validateChild(accepted), []);
  const other = state.consumeReturn(reviewed(SHA_B), { returnId: 'g2-r1', verdict: 'ACCEPT', ...decide, review: PASS_A });
  assert.deepEqual(other.gate.returns.map(entry => [entry.return_id, entry.consumed, entry.verdict]), [['g1-r1', true, 'REOPEN'], ['g2-r1', true, 'ACCEPT']], 'a G1 return at another head is sent back');
  const sentBack = state.consumeReturn(reviewed(SHA_A), { returnId: 'g2-r1', verdict: 'REOPEN', ...decide, review: null });
  assert.equal(sentBack.gate.returns[0].consumed, false, 'only an ACCEPT closes older returns');
});

test('red-first: a blocker starting `Queued in NOW:` is an ordinary blocker: a gate start, a consume REOPEN and a reopen keep every blocker', () => {
  const OLD_WAIT = 'Queued in NOW: one child at a time; starts when the gate lane frees (INT-TK421-1069)';
  const ALL = [OLD_WAIT, 'Queued 1 - after Alpha2', 'waits for PR 1098'];
  const decide = { writer: controller, parentDoc: heldParent() };
  const started = state.assignGate(child({ blockers: ALL }), { assignment: 'g1-a1', role: 'G1' });
  assert.deepEqual(started.blockers, ALL, 'assign keeps every blocker');
  let doc = state.recordReturn(started, { returnId: 'r1', assignment: 'g1-a1' });
  assert.deepEqual(state.consumeReturn(doc, { returnId: 'r1', verdict: 'REOPEN', ...decide }).blockers, ALL, 'a consume REOPEN too');
  doc = state.consumeReturn(state.recordReturn(state.assignGate(child(), { assignment: 'g0-a1', role: 'G0' }), { returnId: 'g0-r1', assignment: 'g0-a1' }), { returnId: 'g0-r1', verdict: 'ACCEPT', ...decide });
  doc.blockers = ALL;
  assert.deepEqual(state.reopenGate(doc, { reason: 'a second G0', assignment: 'g0-a2' }).blockers, ALL, 'and reopen');
  assert.equal(state.isLaneWait, undefined, 'no lane-wait reader is left');
});

test('after a G1 fix round a G2 recheck is a supersede, not a reopen: the reopen is refused', () => {
  const decide = { writer: controller, parentDoc: heldParent() };
  let doc = state.recordReturn(state.assignGate(child(), { assignment: 'g2-a1', role: 'G2' }), { returnId: 'g2-r1', assignment: 'g2-a1', atHead: SHA_A });
  doc = state.consumeReturn(doc, { returnId: 'g2-r1', verdict: 'ACCEPT', ...decide, review: PASS_A });
  doc = state.recordReturn(state.assignGate(doc, { assignment: 'g1-fix', role: 'G1' }), { returnId: 'g1-fix.r1', assignment: 'g1-fix', atHead: SHA_B });
  assert.throws(() => state.reopenGate(doc, { reason: 'G2 recheck', assignment: 'g2-a2' }), { code: 'GATE_STATE' }, 'reopen --assignment works only on an accepted gate, and the G1 fix round is live');
  const recheck = state.assignGate(doc, { assignment: 'g2-a2', role: 'G2', supersede: true, reason: 'G2 recheck follows the G1 fix round' });
  assert.deepEqual([recheck.gate.role, recheck.gate.state, recheck.gate.assignment.id], ['G2', 'ASSIGNED', 'g2-a2']);
  const skill = fs.readFileSync(path.join(ROOT, 'skills', 'github-program-reconciler', 'SKILL.md'), 'utf8').split('\n').find(line => line.startsWith('**Gates.**'));
  assert.ok(skill.includes('(a second G0, a delta G2 or a G2 recheck with no G1 round between)'), 'the reconciler Gates line carries the qualifier');
});

test('claims and takeovers move the fence; stale writers are refused', () => {
  const claimed = state.claimDocument(child(), writer, {});
  assert.deepEqual(claimed.fence, { epoch: 1, holder_prefix: 'INT-TK421-', holder_session: 'session-one' });
  assert.equal(state.claimDocument(claimed, writer, {}), null, 'claiming again is a no-op');
  assert.throws(() => state.claimDocument(claimed, other, {}), { code: 'CLAIM_HELD' });
  const taken = state.claimDocument(claimed, other, { takeover: true });
  assert.equal(taken.fence.epoch, 2);
  assert.throws(() => state.authoriseWrite('child', taken, null, writer), { code: 'STALE_WRITER' });
  assert.doesNotThrow(() => state.authoriseWrite('child', taken, null, other));
  const parent = state.claimDocument(state.newParent({ repository: 'acme/app', parentIssue: 421 }), writer, {});
  assert.doesNotThrow(() => state.authoriseWrite('child', taken, parent, writer), 'the parent holder may write a child');
  assert.throws(() => state.authoriseWrite('parent', parent, null, other), { code: 'STALE_WRITER' });
  assert.throws(() => state.authoriseWrite('parent', parent, null, null), { code: 'WRITER_UNKNOWN' });
});

// A holder order refused with "candidate is missing head, tree, base": its patch sent those fields as
// null, and a merge patch's null deletes a field. A field every candidate must carry takes null as its
// value instead, and a refusal names the task whose document it is.
test('a null in a patch sets a field the shape requires to null instead of deleting it', () => {
  const doc = state.claimDocument(child(), writer, {});
  const parentDoc = heldParent();
  const tracked = state.applyPatch('child', doc, { candidate: { branch: 'b', head: SHA_A, tree: SHA_A, base: SHA_A } }, { writer, parentDoc });
  const next = state.applyPatch('child', tracked, { candidate: { branch: 'other', head: null, tree: null, base: null } }, { writer, parentDoc });
  assert.deepEqual(next.candidate, { branch: 'other', head: null, tree: null, base: null });
  assert.doesNotThrow(() => state.assertValid('child', next));
  const cleared = state.applyPatch('child', tracked, { uat: { state: null } }, { writer: controller, parentDoc });
  assert.deepEqual(cleared.uat, { state: null, at_head: null });
  const kept = state.applyPatch('child', { ...doc, private: { note: 'x', keep_open: { reason: 'r' } } }, { private: { keep_open: null } }, { writer, parentDoc });
  assert.deepEqual(kept.private, { note: 'x' }, 'an optional field still goes on null');
});

test('a state refusal names the task whose document is invalid', () => {
  const doc = state.claimDocument(child(), writer, {});
  const broken = { ...doc, candidate: { branch: 'b' } };
  assert.throws(() => state.assertValid('child', broken), error => error.code === 'STATE_INVALID'
    && error.message.includes(`#${doc.issue}`) && /candidate is missing head, tree, base/.test(error.message));
});

test('patches touch only the holder fields, and only the controller records acceptance', () => {
  const doc = state.claimDocument(child(), writer, {});
  const parentDoc = heldParent();
  const own = state.applyPatch('child', doc, { next_action: 'Run G2', blockers: ['owner UAT'], candidate: { branch: 'b', head: SHA_A }, lifecycle: 'WAITING_OWNER' }, { writer, parentDoc });
  assert.equal(own.next_action, 'Run G2');
  // An executor cannot record its own UAT, review or a terminal lifecycle (G2 probe P13).
  for (const patch of [{ uat: { state: 'PASSED', at_head: SHA_A } }, { review: { state: 'PASSED', verdicts: [{ reviewer: 'self', head: SHA_A, verdict: 'PASSED' }] } }, { lifecycle: 'DONE' }, { lifecycle: 'RETIRED' }]) {
    assert.throws(() => state.applyPatch('child', doc, patch, { writer, parentDoc }), { code: 'ROLE_REFUSED' }, JSON.stringify(patch));
    assert.throws(() => state.applyPatch('child', doc, patch), { code: 'ROLE_REFUSED' }, 'no writer means no controller');
  }
  assert.throws(() => state.applyPatch('child', { ...doc, lifecycle: 'DONE' }, { lifecycle: 'ACTIVE' }, { writer, parentDoc }), { code: 'ROLE_REFUSED' }, 'nor reopen a finished outcome');
  // Agent UAT first: the controller's owner PASS needs the agent's result at that head.
  assert.throws(() => state.applyPatch('child', doc, { uat: { state: 'PASSED', at_head: SHA_A } }, { writer: controller, parentDoc }), { code: 'UAT_AGENT_FIRST' });
  const next = state.applyPatch('child', doc, { uat: { state: 'PASSED', at_head: SHA_A }, lifecycle: 'DONE',
    private: { agent_uat: { state: 'PASSED', at_head: SHA_A, evidence: 'evidence/agent-uat/REPORT.md' } } }, { writer: controller, parentDoc });
  assert.deepEqual(next.uat, { state: 'PASSED', at_head: SHA_A });
  assert.equal(next.lifecycle, 'DONE');
  assert.throws(() => state.applyPatch('child', doc, { pr: { number: 1 } }), { code: 'PATCH_REFUSED' });
  assert.throws(() => state.applyPatch('child', doc, { fence: { epoch: 9 } }), { code: 'PATCH_REFUSED' });
  assert.throws(() => state.applyPatch('parent', state.newParent({ repository: 'acme/app', parentIssue: 1 }), { parent_issue: 2 }), { code: 'PATCH_REFUSED' });
});

// A check run as the readers give it (required-checks.cjs): its id, the app that set it and, for GitHub
// Actions, the workflow file and event that made it.
// The default branch's workflows as the programme reads them: validate's own file is validate.yml.
const checkFacts = require('./support/check-facts.cjs');
const WORKFLOWS = require('../scripts/toolkit-governance-protection.cjs').workflowsFromTree(checkFacts.workflowTree(checkFacts.WORKFLOWS));
const checkRun = (name, conclusion, extra = {}) => ({ kind: 'CheckRun', name, status: 'COMPLETED', conclusion, required: false, id: 1, app: 15368, workflow: '.github/workflows/validate.yml', event: 'pull_request', ...extra });

test('checks are GREEN only when every required check passed at the exact head', () => {
  const run = checkRun;
  const evaluate = (contexts, extra = {}) => state.evaluateChecks({ head: SHA_A, rollupOid: SHA_A, contexts, configured: ['validate'], workflows: WORKFLOWS, ...extra });
  assert.equal(evaluate([run('validate', 'SUCCESS')]).state, 'GREEN');
  assert.equal(evaluate([run('validate', 'SUCCESS'), run('codeql', 'FAILURE', { required: true })]).state, 'RED', 'GitHub-required checks count too');
  assert.equal(evaluate([run('validate', 'FAILURE')]).state, 'RED');
  assert.equal(evaluate([run('validate', null, { status: 'IN_PROGRESS' })]).state, 'PENDING');
  const missing = evaluate([run('other', 'SUCCESS')]);
  assert.equal(missing.state, 'PENDING');
  assert.deepEqual(missing.missing, ['validate']);
  assert.equal(evaluate([run('validate', 'SKIPPED')]).state, 'RED', 'a skipped required job never passes');
  assert.equal(evaluate([run('validate', 'NEUTRAL')]).state, 'RED', 'a neutral required job never passes');
  assert.equal(evaluate([run('validate', 'SUCCESS')], { rollupOid: SHA_B }).state, 'UNKNOWN', 'checks on another commit never count');
  assert.equal(evaluate([run('validate', 'SUCCESS')], { complete: false }).state, 'UNKNOWN', 'a truncated list never counts');
  const none = state.evaluateChecks({ head: SHA_A, rollupOid: SHA_A, contexts: [run('validate', 'SUCCESS')], configured: [] });
  assert.equal(none.state, 'UNKNOWN', 'checks that are not required never make GREEN');
  assert.equal(none.reason, 'NO_REQUIRED_CHECKS');
  assert.equal(state.evaluateChecks({ head: null, rollupOid: null, contexts: [], configured: ['validate'] }).state, 'UNKNOWN');
  const status = { kind: 'StatusContext', name: 'validate', state: 'PENDING', required: true };
  assert.equal(evaluate([status]).state, 'PENDING');
  const green = evaluate([run('validate', 'SUCCESS')]);
  assert.deepEqual([green.required_total, green.required_passed, green.at_head], [1, 1, SHA_A]);
});

// A required check's runs, oldest first in each row: per producer (app, workflow file, event) the
// newest run (highest id) decides, every producer must pass, only GitHub Actions passes, and a status
// or another app can only fail or hold the check (the full closure matrix is required-checks.test.cjs).
test('the newest run of each producer decides a required check, and every producer must pass', () => {
  const run = (conclusion, id, extra = {}) => checkRun('validate', conclusion, { id, ...extra });
  const going = id => run(null, id, { status: 'IN_PROGRESS' });
  const evaluate = contexts => state.evaluateChecks({ head: SHA_A, rollupOid: SHA_A, contexts, configured: ['validate'], workflows: WORKFLOWS }).state;
  const rows = [
    ['failure, then success', [run('FAILURE', 1), run('SUCCESS', 2)], 'GREEN'],
    ['success, then failure', [run('SUCCESS', 1), run('FAILURE', 2)], 'RED'],
    ['success, then in progress', [run('SUCCESS', 1), going(2)], 'PENDING'],
    ['failure, then in progress', [run('FAILURE', 1), going(2)], 'PENDING'],
    ['success, then cancelled', [run('SUCCESS', 1), run('CANCELLED', 2)], 'RED'],
    ['cancelled, then success', [run('CANCELLED', 1), run('SUCCESS', 2)], 'GREEN'],
    ['cancelled only', [run('CANCELLED', 1)], 'RED'],
    ['cancelled, then failure', [run('CANCELLED', 1), run('FAILURE', 2)], 'RED'],
    ['failure, then skipped', [run('FAILURE', 1), run('SKIPPED', 2)], 'RED'],
    ['listed newest first', [run('SUCCESS', 2), run('FAILURE', 1)], 'GREEN'],
    ['a run with no id', [run('FAILURE', 1), run('SUCCESS', null)], 'RED'],
    ['a passing run with no id', [run('SUCCESS', null)], 'UNKNOWN'],
    ['a run with no app', [run('SUCCESS', 1), run('SUCCESS', 2, { app: null })], 'UNKNOWN'],
    ['an Actions run with no workflow file', [run('SUCCESS', 1, { workflow: null })], 'UNKNOWN'],
    ['an Actions run with no event', [run('SUCCESS', 1, { event: null })], 'UNKNOWN'],
    ['another workflow file\'s older run failed', [run('FAILURE', 1, { workflow: '.github/workflows/other.yml' }), run('SUCCESS', 2)], 'RED'],
    ['the push run passed, the pull request run failed', [run('FAILURE', 1), run('SUCCESS', 2, { event: 'push' })], 'RED'],
    ['both events passed on their newest runs', [run('FAILURE', 1), run('SUCCESS', 2), run('SUCCESS', 3, { event: 'push' })], 'GREEN'],
    ['another app\'s older failure beside an Actions pass', [run('FAILURE', 1, { app: 99, workflow: null, event: null }), run('SUCCESS', 2)], 'RED'],
    ['another app passed on its newest run, Actions passed', [run('FAILURE', 1, { app: 99, workflow: null, event: null }), run('SUCCESS', 2, { app: 99, workflow: null, event: null }), run('SUCCESS', 3)], 'GREEN'],
    ['another app alone passed', [run('SUCCESS', 1, { app: 99, workflow: null, event: null })], 'PENDING'],
    ['a status failure beside a passing run', [{ kind: 'StatusContext', name: 'validate', state: 'FAILURE', required: true }, run('SUCCESS', 2)], 'RED'],
    ['a status success beside a newer failing run', [{ kind: 'StatusContext', name: 'validate', state: 'SUCCESS', required: true }, run('SUCCESS', 1), run('FAILURE', 2)], 'RED'],
    ['a status success alone', [{ kind: 'StatusContext', name: 'validate', state: 'SUCCESS', required: true }], 'PENDING'],
    ['a status error beside a passing run', [{ kind: 'StatusContext', name: 'validate', state: 'ERROR', required: true }, run('SUCCESS', 1)], 'RED'],
  ];
  for (const [name, contexts, expected] of rows) assert.equal(evaluate(contexts), expected, name);
  const two = state.evaluateChecks({ head: SHA_A, rollupOid: SHA_A, configured: ['validate', 'lint'], workflows: WORKFLOWS,
    contexts: [run('FAILURE', 1), run('SUCCESS', 2), checkRun('lint', 'SUCCESS', { id: 3 }), checkRun('lint', 'FAILURE', { id: 4 })] });
  assert.deepEqual([two.state, two.failing, two.required_passed], ['RED', ['lint'], 1], 'two checks: one passed by its newest run, one failed by its newest run');
});

// Every way the sweep reads a pull request's checks carries what the producer rule needs, so a later
// edit cannot drop it silently: each run's id, the app that set it, and its workflow file and event.
test('both GraphQL check reads and the REST fallback carry each run\'s id, app, workflow file and event', () => {
  const node = { __typename: 'CheckRun', databaseId: 145767419360, name: 'validate', status: 'COMPLETED', conclusion: 'SUCCESS', isRequired: true,
    checkSuite: { app: { databaseId: 15368 }, workflowRun: { event: 'pull_request', file: { path: '.github/workflows/validate.yml' } } } };
  const expected = { kind: 'CheckRun', name: 'validate', status: 'COMPLETED', conclusion: 'SUCCESS', required: true, id: 145767419360, app: 15368, workflow: '.github/workflows/validate.yml', event: 'pull_request' };
  const pr = { number: 7, title: 't', body: '', state: 'OPEN', isDraft: false, merged: false, mergedAt: null, mergeCommit: null, headRefOid: SHA_A, baseRefName: 'main', mergeable: 'MERGEABLE',
    commits: { nodes: [{ commit: { oid: SHA_A, statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes: [node] } } } }] } };
  const queries = [];
  const fields = /\.\.\. on CheckRun \{[^}]*\bdatabaseId\b[^}]*\bcheckSuite\s*\{\s*app\s*\{\s*databaseId\s*\}\s*workflowRun\s*\{\s*event\s+file\s*\{\s*path\s*\}\s*workflow\s*\{\s*resourcePath\s*\}\s*\}\s*\}/;
  const single = new state.ProgrammeGraphReader({ repository: 'example.test/app', transport: { graphql: query => { queries.push(query); return { repository: { defaultBranchRef: { name: 'main' }, pullRequest: pr } }; } } });
  assert.deepEqual(single.pullRequest(7).contexts, [expected]);
  const batched = new state.ProgrammeGraphReader({ repository: 'example.test/app', transport: { request: (method, apiPath, body) => { queries.push(body.query); return { status: 200, json: { data: { repository: { defaultBranchRef: { name: 'main' }, p7: pr } } } }; } } });
  assert.deepEqual(batched.pullRequests([7]).get(7).contexts, [expected]);
  assert.equal(queries.length, 2);
  for (const query of queries) assert.match(query, fields);
  const rest = { 'pulls/7': { number: 7, title: 't', body: '', state: 'open', draft: false, merged: false, head: { sha: SHA_A }, base: { ref: 'main', repo: { default_branch: 'main' } }, mergeable: true },
    [`commits/${SHA_A}/check-runs?per_page=100`]: { total_count: 1, check_runs: [{ id: 145767419360, name: 'validate', status: 'completed', conclusion: 'success', app: { id: 15368, slug: 'github-actions' }, check_suite: { id: 128577242264 } }] },
    [`actions/runs?head_sha=${SHA_A}&per_page=100`]: { total_count: 1, workflow_runs: [{ id: 47550049934, check_suite_id: 128577242264, event: 'pull_request', path: '.github/workflows/validate.yml' }] },
    [`commits/${SHA_A}/status`]: { total_count: 0, statuses: [] } };
  const fallback = new state.ProgrammeGraphReader({ repository: 'example.test/app', transport: { request: (method, apiPath) => ({ status: 200, json: rest[apiPath.replace('repos/example.test/app/', '')] }) } });
  const facts = fallback.restPullRequest(7);
  assert.deepEqual(facts.contexts, [{ ...expected, required: false }], 'REST\'s lower-case states read as GraphQL spells them, joined to their workflow run');
  assert.equal(state.evaluateChecks({ head: facts.head, rollupOid: facts.rollupOid, contexts: facts.contexts, configured: ['validate'], workflows: WORKFLOWS }).state, 'GREEN', 'so a passing run read over REST can read GREEN');
});

// The PR reads carry no commit time: nothing reads it since the lane-wait detector went.
test('both GraphQL PR reads ask for no commit time, and the PR they return carries none', () => {
  const at = '2026-11-19T04:00:00Z';
  const pr = oid => ({ number: 7, title: 't', body: '', state: 'OPEN', isDraft: false, merged: false, mergedAt: null, mergeCommit: null, headRefOid: SHA_A, baseRefName: 'main', mergeable: 'MERGEABLE',
    commits: { nodes: [{ commit: { oid, committedDate: at, statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes: [] } } } }] } });
  const queries = [];
  const single = oid => new state.ProgrammeGraphReader({ repository: 'example.test/app', transport: { graphql: query => { queries.push(query); return { repository: { defaultBranchRef: { name: 'main' }, pullRequest: pr(oid) } }; } } });
  const batched = oid => new state.ProgrammeGraphReader({ repository: 'example.test/app', transport: { request: (method, apiPath, body) => { queries.push(body.query); return { status: 200, json: { data: { repository: { defaultBranchRef: { name: 'main' }, p7: pr(oid) } } } }; } } });
  assert.equal('head_committed_at' in single(SHA_A).pullRequest(7), false);
  assert.equal('head_committed_at' in batched(SHA_A).pullRequests([7]).get(7), false);
  for (const query of queries) assert.doesNotMatch(query, /committedDate/);
  const rest = { 'pulls/7': { number: 7, title: 't', body: '', state: 'open', draft: false, merged: false, head: { sha: SHA_A }, base: { ref: 'main', repo: { default_branch: 'main' } }, mergeable: true },
    [`commits/${SHA_A}/check-runs?per_page=100`]: { total_count: 0, check_runs: [] }, [`actions/runs?head_sha=${SHA_A}&per_page=100`]: { total_count: 0, workflow_runs: [] },
    [`commits/${SHA_A}/status`]: { total_count: 0, statuses: [] } };
  const fallback = new state.ProgrammeGraphReader({ repository: 'example.test/app', transport: { request: (method, apiPath) => ({ status: 200, json: rest[apiPath.replace('repos/example.test/app/', '')] }) } });
  assert.equal('head_committed_at' in fallback.restPullRequest(7), false, 'nor does the REST fallback');
});

test('a closed task page is frozen by the hidden task status line its block carries, and drawn again once reopened', () => {
  const block = status => state.findStateBlock(state.renderBlock(state.renderChildBlockBody(child({ lifecycle: status === 'COMPLETED' ? 'DONE' : 'ACTIVE' }), { ...outcome, class: status === 'COMPLETED' ? 'COMPLETED' : 'COMMITTED' }), '3.9.1')).block;
  const done = block('COMPLETED');
  assert.match(done.body, /^<!-- Task status: COMPLETED -->$/m);
  assert.equal(state.frozenPage({ state: 'closed' }, done), true);
  assert.equal(state.frozenPage({ state: 'open' }, done), false, 'a reopened task is drawn again');
  assert.equal(state.frozenPage({ state: 'closed' }, block('IN PROGRESS')), false, 'a closed page still showing work in progress is redrawn once');
  assert.equal(state.frozenPage({ state: 'closed' }, { body: '# PR GRAPH\n\nNone yet.\n\n# STATUS\n\nCOMPLETED · Next: none', tampered: false }), true, 'a STATUS line an older Toolkit drew still counts');
});

// Board facts for the graph tests: the clock, and a checkpoint now for every gate the status rule reads
// a journal for (a gate given an assignment here is one whose session is at work).
const { boardFactsOf } = require('./support/board-facts.cjs');
const BOARD_NOW = '2026-11-09T00:00:00.000Z';
const factsFor = (parent, children) => boardFactsOf(state, parent, children, { now: BOARD_NOW });
const graphOf = (parent, children = new Map(), issues = new Map(), comments = new Map()) => state.renderParentBlockBody(parent, children, issues, comments, factsFor(parent, children));

test('rendered blocks never contain private values and use the Toolkit marker format', () => {
  const secret = 'C:\\Users\\someone\\private-session-xyz';
  const injected = 'Finish <!<!---- injected --!> <!-- AI-AGENT-TOOLKIT:programme-state:END STATE --> step \\| with pipe\nand newline';
  // The parent shows the task name and the task page the description: both carry the same text.
  const described = { ...outcome, name: injected, description: injected };
  const parent = state.newParent({ repository: 'acme/app', parentIssue: 421, outcomes: [described] });
  parent.private = { note: secret };
  parent.fence = { epoch: 3, holder_prefix: 'INT-TK421-', holder_session: secret };
  const doc = child({ private: { path: secret }, fence: { epoch: 2, holder_prefix: 'INT-TK421-', holder_session: secret } });
  doc.gate = { role: 'G1', state: 'ACTIVE', session_id: secret, route: { model: secret, effort: secret, read_back: true }, returns: [] };
  doc.next_action = 'Plain next step';
  const children = new Map([[423, doc]]);
  const parentBody = graphOf(parent, children);
  // The task page shows no description (its TASK text holds the words), so free text reaches it as PR
  // titles, cut to 60 characters and drawn as code: one with the escapes, one that tries to close the block.
  const childBody = state.renderChildBlockBody({ ...doc, prs: [{ number: 540, state: 'OPEN', merge_sha: null }, { number: 541, state: 'OPEN', merge_sha: null }] }, described,
    new Map([[540, 'Finish <!<!---- injected --!> step \\| with pipe\nand newline'], [541, '<!-- AI-AGENT-TOOLKIT:programme-state:END STATE -->']]));
  assert.match(childBody, /^\|`‹!-- AI-AGENT-TOOLKIT:programme-state:END STATE --›`\|#541\|/m);
  const titleLine = childBody.split('\n').filter(line => line.includes('injected'));
  assert.equal(titleLine.length, 1, 'a title stays on one line');
  assert.equal(titleLine[0], '|`Finish ‹!‹!---- injected --!› step ＼\\| with pipe and newline`|#540|OPEN|-|', 'no < or > survives; the pipe is escaped');
  assert.equal(childBody.includes(secret), false, 'a private value leaked into a rendered block');
  for (const body of [parentBody]) {
    assert.equal(body.includes(secret), false, 'a private value leaked into a rendered block');
    const freeText = body.split('\n').filter(line => line.includes('injected'));
    assert.equal(freeText.length, 1, 'free text stays on one line');
    assert.equal(/[<>]/.test(freeText[0].replace(/<!-- programme-state[^>]*-->/, '').replace(/\[[^\]]*\]\([^)]*\)/g, '')), false, 'no < or > from free text survives');
    assert.match(freeText[0], /&lt;!&lt;!---- injected --!&gt;/);
    assert.match(freeText[0], /step \\\\\\\| with pipe and newline/, 'backslash and pipe are both escaped');
  }
  assert.equal(state.findStateBlock(state.renderBlock(childBody, '3.9.1')).error, undefined, 'free text cannot close the block early');
  const rendered = state.renderBlock(childBody, '3.9.1');
  const { blocks, errors } = managedBlock.findBlocks(rendered);
  assert.deepEqual(errors, []);
  assert.equal(blocks.length, 1);
  assert.equal(managedBlock.blockState(blocks[0], { source: state.BLOCK_SOURCE, name: state.BLOCK_NAME, version: '3.9.1', body: childBody }), 'current');
});

test('the Programme Graph has six columns, works out the NOW bands and QUEUED (optional tasks last), sorts each by order then child number, then COMPLETED by completion, then RETIRED, and flattens nesting', () => {
  const outcomes = [
    { issue: 8, class: 'COMMITTED', parent: 7, order: 9, name: 'Shared host contract', description: 'One contract for both hosts' },
    { issue: 9, class: 'RETIRED', parent: 7, order: 0, description: 'Old predecessor' },
    { issue: 10, class: 'COMMITTED', parent: 7, order: 0 },
    { issue: 11, class: 'COMMITTED', parent: 7, order: 0 },
    { issue: 12, class: 'COMPLETED', parent: 7, order: 0 },
    { issue: 13, class: 'OPTIONAL', parent: 7, order: 0 },
    { issue: 15, class: 'COMMITTED', parent: 7, order: 1 },
    { issue: 14, class: 'COMMITTED', parent: 7, order: 1 },
    { issue: 16, class: 'COMMITTED', parent: 8, order: 0 },
    { issue: 17, class: 'COMMITTED', parent: 8, order: 99 },
    { issue: 18, class: 'OPTIONAL', parent: null, order: 0 },
    { issue: 19, class: 'OPTIONAL', parent: 7, order: 0 },
    { issue: 21, class: 'COMMITTED', parent: null, order: 0 },
  ];
  const parent = state.newParent({ repository: 'acme/app', parentIssue: 7, outcomes });
  const doc = (issue, changes = {}) => ({ ...state.newChild({ repository: 'acme/app', outcome: outcomes.find(entry => entry.issue === issue) }), ...changes });
  const pr = (number, prState) => ({ number, state: prState, head: null, checks: { state: 'UNKNOWN', required_total: 0, required_passed: 0, at_head: null } });
  const children = new Map([
    [8, doc(8, { lifecycle: 'ACTIVE', release: 'Lane B', gate: { role: 'G1', state: 'ACTIVE', session_id: null, route: null, returns: [], assignment: { id: 'g1-8', role: 'G1' } }, pr: pr(549, 'DRAFT') })],
    [9, doc(9, { completed_at: '2026-10-01T00:00:00Z', pr: pr(553, 'MERGED') })],
    [10, doc(10, { release: 'Lane B' })],
    [11, doc(11, { pr: pr(550, 'OPEN'), blockers: ['task #8: the shared contract lands first'] })],
    [12, doc(12)],
    [14, doc(14, { pr: pr(551, 'CLOSED') })],
    [16, doc(16, { lifecycle: 'DONE', completed_at: '2026-10-20T00:00:00Z', pr: pr(552, 'MERGED') })],
    [17, doc(17, { lifecycle: 'WAITING_OWNER', release: 'Lane C' })],
    [19, doc(19, { release: 'Lane C' })],
  ]);
  const issues = new Map([
    [12, { title: 'X3 — External Operation Authority', closed_at: '2026-10-05T00:00:00Z' }],
    [14, { title: 'Toolkit 3.11.0: per-repository governance states' }],
    [15, { title: 'W2-A — Toolkit temporary-resource hygiene' }],
  ]);
  const body = graphOf(parent, children, issues);
  const lines = body.split('\n');
  assert.equal(lines[1], '# PROGRAMME GRAPH');
  assert.ok(lines.includes('| Task | Child # | Status | Waiting on | Last Updated (SGT) | Queue # |'));
  assert.equal(/CORE|HARDENING/.test(body), false, 'the old classes never show');
  // Cells: Task (the name), Child # (`#n`), Status (a band in flight, QUEUED, COMPLETED or RETIRED), Waiting on, Last Updated, Queue #.
  const rows = lines.filter(line => /^\|[^|]*\|#\d+\|/.test(line)).map(line => line.slice(1, -1).split('|'));
  const issueOf = row => /^#(\d+)$/.exec(row[1])[1];
  assert.deepEqual(rows.map(row => Number(issueOf(row))), [8, 11, 17, 10, 21, 14, 15, 13, 18, 19, 12, 16, 9], 'WORKING · IN PROGRESS, then BLOCKED by order, then one QUEUED band of tasks not started, with optional tasks last, each by order and child number; finished oldest first');
  assert.equal(/\bNEXT\b/.test(body), false, 'there is no Next group');
  assert.equal(/OPTIONAL|LATER|WORKING · QUEUED/.test(body), false, 'one QUEUED band: optional and blocked tasks show as QUEUED');
  const statusOf = Object.fromEntries(rows.map(row => [`#${issueOf(row)}`, row[2]]));
  for (const [issue, expected, why] of [
    ['#11', 'BLOCKED', 'an open PR, held by a readable blocker: started, so never QUEUED'],
    ['#8', 'WORKING · IN PROGRESS', 'a gate at work wins over a release'],
    ['#10', 'QUEUED', 'a planned release does not change the group'],
    ['#17', 'BLOCKED', 'waiting on the owner\'s decision, nobody at work'],
    ['#19', 'QUEUED', 'an optional task with a release shows as QUEUED'],
    ['#21', 'QUEUED', 'committed, no release'],
    ['#14', 'QUEUED', 'a closed PR is not current work'],
    ['#13', 'QUEUED', 'optional, no release'],
    ['#12', 'COMPLETED', 'a finished row says so'],
    ['#9', 'RETIRED', 'a retired row says so'],
  ]) assert.equal(statusOf[issue], expected, `${issue}: ${why}`);
  assert.deepEqual(rows[0], ['Shared host contract', '#8', 'WORKING · IN PROGRESS', 'G1', '-', '1'], 'the name, then the child number and the gate a task in progress waits on, ranked first in the queue (row 56); PRs and description are on the task page');
  assert.equal(body.includes('One contract for both hosts'), false);
  assert.equal(/#549|#552|#553/.test(body), false, 'the parent names no PRs; each task page lists them');
  assert.equal(rows[5][0], 'per-repository governance states', 'a release prefix is not part of the name');
  assert.equal(rows[6][0], 'Toolkit temporary-resource hygiene', 'a code prefix is not part of the name');
  assert.deepEqual(rows[12], ['#9', '#9', 'RETIRED', '-', '2026-10-01 08:00', '-'], 'retired is its own group below COMPLETED');
  assert.equal(children.get(9).pr.number, 553, 'rendering preserves historical state');
  assert.deepEqual(rows[11].slice(1), ['#16', 'COMPLETED', '-', '2026-10-20 08:00', '-'], 'a finished nested child goes down to COMPLETED');
  assert.deepEqual(rows[1].slice(1), ['#11', 'BLOCKED', 'Blocked: task #8: the shared contract lands first', '-', '-'], 'a started task with a readable blocker and nobody at work is BLOCKED, after every task in flight');
  assert.deepEqual(rows[2].slice(1), ['#17', 'BLOCKED', 'Owner: decision', '-', '-']);
  assert.deepEqual(rows.slice(3, 10).map(row => row[5]), ['2', '3', '4', '5', '6', '7', '8'], 'the queued tasks in pick order, after the task at work');
  assert.equal(rows[10][0], 'External Operation Authority');
  assert.equal(body.includes('Roadmap') || body.includes('<details>'), false, 'one table, nothing else');
});

test('the Programme Graph sorts by status band (WORKING · IN PROGRESS, WORKING · LANE HELD, BLOCKED, QUEUED, COMPLETED, RETIRED), each in queue order; tasks marked last and optional tasks close the queue', () => {
  const outcomes = [
    { issue: 2, class: 'COMMITTED', parent: 7, order: 0 },
    { issue: 3, class: 'COMMITTED', parent: 7, order: 1 },
    { issue: 4, class: 'COMMITTED', parent: 7, order: 0, last: true },
    { issue: 5, class: 'COMMITTED', parent: 7, order: 0, last: true },
    { issue: 6, class: 'COMMITTED', parent: 7, order: 2 },
    { issue: 8, class: 'OPTIONAL', parent: 7, order: 0 },
    { issue: 9, class: 'COMMITTED', parent: 7, order: 0, last: true },
    { issue: 10, class: 'OPTIONAL', parent: 7, order: 0, last: true },
    { issue: 11, class: 'COMPLETED', parent: 7, order: 0 },
    { issue: 12, class: 'RETIRED', parent: 7, order: 0 },
  ];
  const parent = state.newParent({ repository: 'acme/app', parentIssue: 7, outcomes });
  const doc = (issue, changes) => ({ ...state.newChild({ repository: 'acme/app', outcome: outcomes.find(entry => entry.issue === issue) }), lifecycle: 'ACTIVE', ...changes });
  const children = new Map([
    [2, doc(2, { blockers: ['waits for #3'] })],
    [3, state.assignGate(doc(3), { assignment: 'g1-3', role: 'G1' })],
    [4, state.assignGate(doc(4), { assignment: 'g1-4', role: 'G1' })],
    [5, doc(5, { blockers: ['task #4: its gate lands first'] })],
  ]);
  const rows = graphOf(parent, children).split('\n').filter(line => /^\|[^|]*\|#\d+\|/.test(line)).map(line => line.slice(1, -1).split('|'));
  const table = rows.map(row => `${row[1]} ${row[2]}`);
  assert.deepEqual(table, [
    '#3 WORKING · IN PROGRESS',
    '#4 WORKING · IN PROGRESS',
    '#2 WORKING · LANE HELD',
    '#5 BLOCKED',
    '#6 QUEUED',
    '#8 QUEUED',
    '#9 QUEUED',
    '#10 QUEUED',
    '#11 COMPLETED',
    '#12 RETIRED',
  ], 'tasks in flight lead, then started tasks nobody is on (a note only: PAUSED; a readable blocker: BLOCKED), each band in the queue work order, where a task marked last comes after the others (row 56); the queue puts tasks marked last and optional tasks last, by order');
  const bands = ['WORKING · IN PROGRESS', 'WORKING · LANE HELD', 'BLOCKED', 'QUEUED', 'COMPLETED', 'RETIRED'];
  const ranks = rows.map(row => bands.indexOf(row[2]));
  assert.ok(ranks.every((rank, at) => rank >= 0 && (at === 0 || rank >= ranks[at - 1])), `the Status column never steps back a band: ${table.join(', ')}`);
});

test('the Programme Graph renders deterministic Singapore update times from task state and comments', () => {
  const cases = [
    { class: 'COMPLETED', completed_at: '2026-11-01T06:38:59Z', closed_at: '2026-11-02T00:00:00Z', expected: '2026-11-01 14:38' },
    { class: 'COMPLETED', closed_at: '2026-10-31T16:30:00Z', expected: '2026-11-01 00:30' },
    { class: 'RETIRED', completed_at: '2026-10-31T16:30:00Z', expected: '2026-11-01 00:30' },
    { lifecycle: 'DONE', expected: '-' },
    { lifecycle: 'RETIRED', expected: '-' },
    { lifecycle: 'ACTIVE', written_at: '2026-11-01T06:38:59Z', expected: '2026-11-01 14:38' },
    { lifecycle: 'ACTIVE', written_at: '2026-11-01T06:38:59Z', comments: [
      { author_association: 'OWNER', body: 'New update', created_at: '2026-11-01T07:01:00Z' },
      { author_association: 'OWNER', body: 'Older update', created_at: '2026-11-01T06:00:00Z' },
    ], expected: '2026-11-01 15:01' },
    { lifecycle: 'ACTIVE', written_at: '2026-10-31T16:30:00Z', comments: [
      { author_association: 'OWNER', body: 'Topic\n<!-- programme-trace intent=own-index -->', created_at: '2026-11-02T00:00:00Z' },
      { author_association: 'OWNER', body: 'Older update', created_at: '2026-10-31T15:00:00Z' },
    ], expected: '2026-11-01 00:30' },
    { lifecycle: 'ACTIVE', comments: [{ author_association: 'OWNER', body: 'First update', created_at: '2026-10-31T16:30:00Z' }], expected: '2026-11-01 00:30' },
    { lifecycle: 'ACTIVE', expected: '-' },
    { class: 'COMMITTED', written_at: '2026-11-01T06:38:59Z', comments: [{ author_association: 'OWNER', body: 'Queued', created_at: '2026-11-02T00:00:00Z' }], expected: '-' },
    { class: 'OPTIONAL', written_at: '2026-11-01T06:38:59Z', comments: [{ author_association: 'OWNER', body: 'Optional', created_at: '2026-11-02T00:00:00Z' }], expected: '-' },
  ];
  const outcomes = cases.map((entry, index) => ({ issue: index + 10, class: entry.class || 'COMMITTED', parent: 7, order: index }));
  const parent = state.newParent({ repository: 'acme/app', parentIssue: 7, outcomes });
  const children = new Map(outcomes.map((outcome, index) => {
    const entry = cases[index];
    return [outcome.issue, { ...state.newChild({ repository: 'acme/app', outcome }),
      ...(entry.lifecycle ? { lifecycle: entry.lifecycle } : {}), ...(entry.completed_at ? { completed_at: entry.completed_at } : {}),
      ...(entry.written_at ? { volatile: { written_at: entry.written_at } } : {}) }];
  }));
  const issues = new Map(outcomes.map((outcome, index) => [outcome.issue, { closed_at: cases[index].closed_at }]));
  const comments = new Map(outcomes.map((outcome, index) => [outcome.issue, cases[index].comments || []]));
  const render = () => state.renderBlock(graphOf(parent, children, issues, comments), '3.9.1');
  const body = render();
  assert.equal(render(), body, 'the same input renders the same block twice');
  for (const [index, outcome] of outcomes.entries()) {
    const row = body.split('\n').find(line => line.split('|')[2] === `#${outcome.issue}`);
    assert.equal(row.split('|')[5], cases[index].expected, `task #${outcome.issue}`);
  }
});

test('a priority tie is named only among queued rows of one group', () => {
  const outcomes = [
    { issue: 2, class: 'COMMITTED', parent: 7, order: 1 },
    { issue: 3, class: 'COMMITTED', parent: 7, order: 1 },
    { issue: 4, class: 'COMMITTED', parent: 7, order: 1 },
    { issue: 5, class: 'OPTIONAL', parent: 7, order: 1 },
    { issue: 6, class: 'COMPLETED', parent: 7, order: 1 },
    { issue: 8, class: 'COMMITTED', parent: 7, order: 2 },
    { issue: 10, class: 'COMMITTED', parent: 7, order: 1 },
  ];
  const parent = state.newParent({ repository: 'acme/app', parentIssue: 7, outcomes });
  const pr = { number: 9, state: 'OPEN', head: null, checks: { state: 'UNKNOWN', required_total: 0, required_passed: 0, at_head: null } };
  const children = new Map([
    [4, { ...state.newChild({ repository: 'acme/app', outcome: outcomes[2] }), pr }],
    [10, { ...state.newChild({ repository: 'acme/app', outcome: outcomes[6] }), lifecycle: 'ACTIVE' }],
  ]);
  assert.deepEqual(state.orderTies(parent, children).map(tie => tie.map(outcome => outcome.issue)), [[2, 3]], 'two NOW rows sharing an order, optional and finished rows do not tie');
  assert.deepEqual(state.orderTies(parent, new Map()).map(tie => tie.map(outcome => outcome.issue)), [[2, 3, 4, 10]]);
});

test('a queued outcome marked last sorts in the last step with optional ones, after every other queued outcome, even ones added after it', () => {
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  const validateParent = ajv.compile(schema('parent-state-v1.schema.json'));
  const outcomes = [
    { issue: 2, class: 'COMMITTED', parent: 7, order: 1 },
    { issue: 3, class: 'COMMITTED', parent: 7, order: 2, last: true },
    { issue: 4, class: 'OPTIONAL', parent: 7, order: 3 },
    { issue: 5, class: 'COMMITTED', parent: 7, order: 4 },
    { issue: 6, class: 'COMPLETED', parent: 7, order: 5 },
    { issue: 8, class: 'OPTIONAL', parent: 7, order: 0, last: true },
  ];
  const parent = state.newParent({ repository: 'acme/app', parentIssue: 7, outcomes });
  assert.deepEqual(state.validateParent(parent), []);
  assert.equal(validateParent(parent), true, JSON.stringify(validateParent.errors));
  const rows = body => body.split('\n').filter(line => /^\|#\d+\|/.test(line)).map(line => Number(line.split('|')[1].slice(1)));
  const current = body => state.renderCurrentBlockBody(body, new Map(), new Map(), BOARD_NOW, null, factsFor(body, new Map()));
  const body = graphOf(parent);
  assert.deepEqual(rows(body), [2, 5, 8, 3, 4, 6], 'other work first, then tasks marked last and optional tasks together by order, then finished rows');
  assert.match(body, /Order: WORKING · IN PROGRESS, WORKING · AWAITING SIGN-OFF, WORKING · LANE HELD, WORKING · PAUSED, BLOCKED \(each in queue order: by Queue #, else in work order\), then QUEUED \(tasks not started\) in work order \(priority, then quick wins, then other work, then tasks marked last; a task follows the tasks it waits for, and one waiting on another keeps its place\), then the latest 10 COMPLETED/);
  assert.equal(rows(body)[0], 2, 'the top unpinned task leads, so it starts next');
  assert.doesNotMatch(current(parent), /Start next/, 'CURRENT leaves what starts next to the graph');
  // A task added later takes the next order and still lands before the pinned one.
  const added = state.newParent({ repository: 'acme/app', parentIssue: 7, outcomes: [...outcomes, { issue: 9, class: 'COMMITTED', parent: 7, order: 6 }] });
  assert.deepEqual(rows(graphOf(added)), [2, 5, 9, 8, 3, 4, 6]);
  // Only the pinned task left: it leads. A finished pinned task sorts as finished.
  const alone = state.newParent({ repository: 'acme/app', parentIssue: 7, outcomes: outcomes.filter(entry => [3, 6].includes(entry.issue)) });
  assert.deepEqual(rows(graphOf(alone)), [3, 6]);
  const done = state.newParent({ repository: 'acme/app', parentIssue: 7, outcomes: [{ issue: 3, class: 'COMPLETED', parent: 7, order: 2, last: true }, { issue: 2, class: 'COMMITTED', parent: 7, order: 9 }] });
  const doneBody = graphOf(done);
  assert.deepEqual(rows(doneBody), [2, 3]);
  assert.match(doneBody, /then QUEUED \(tasks not started\) in work order \(priority, then quick wins, then other work, then tasks marked last; a task follows the tasks it waits for, and one waiting on another keeps its place\), then the latest 10 COMPLETED/);
  // Rows marked last tie only with each other.
  const ties = state.newParent({ repository: 'acme/app', parentIssue: 7, outcomes: [
    { issue: 2, class: 'COMMITTED', parent: 7, order: 1 },
    { issue: 3, class: 'COMMITTED', parent: 7, order: 1, last: true },
    { issue: 4, class: 'COMMITTED', parent: 7, order: 2, last: true },
    { issue: 5, class: 'COMMITTED', parent: 7, order: 2, last: true },
  ] });
  assert.deepEqual(state.orderTies(ties, new Map()).map(tie => tie.map(entry => entry.issue)), [[4, 5]]);
  // Only true pins; anything else is refused by both validators.
  for (const value of [false, 'yes', 1]) {
    const bad = state.newParent({ repository: 'acme/app', parentIssue: 7, outcomes: [{ issue: 2, class: 'COMMITTED', parent: 7, order: 1, last: value }] });
    assert.match(state.validateParent(bad).join('\n'), /outcomes\[0\]\.last must be true or left out/);
    assert.equal(validateParent(bad), false);
  }
});

test('older class names are read as COMMITTED and anything else is refused', () => {
  for (const cls of ['CORE', 'HARDENING', 'LATER']) {
    const parent = state.newParent({ repository: 'acme/app', parentIssue: 7, outcomes: [{ issue: 8, class: cls, parent: 7, order: 0 }] });
    assert.deepEqual(state.validateParent(parent), [], `${cls} still reads`);
    const body = graphOf(parent);
    assert.match(body, /^\|#8\|#8\|QUEUED\|-\|-\|1\|$/m, `${cls} shows as QUEUED with no release`);
  }
  const bad = state.newParent({ repository: 'acme/app', parentIssue: 7, outcomes: [{ issue: 8, class: 'NOW', parent: 7, order: 0 }] });
  assert.match(state.validateParent(bad).join('\n'), /class must be one of COMMITTED, OPTIONAL, COMPLETED, RETIRED/, 'the bucket is never stored');
});

test('the generated CURRENT summary is slim: work a session is at on, with its PR and what follows the gate, then one attention line with the holds', () => {
  const outcomes = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(issue => ({ issue, class: 'COMMITTED', parent: 7, order: issue, name: `Task ${issue}` }));
  outcomes.push({ issue: 11, class: 'COMPLETED', parent: 7, order: 0, name: 'Done task' });
  const parent = state.newParent({ repository: 'acme/app', parentIssue: 7, outcomes });
  const doc = (issue, changes = {}) => ({ ...state.newChild({ repository: 'acme/app', outcome: outcomes.find(entry => entry.issue === issue) }), ...changes });
  const pr = number => ({ number, state: 'OPEN', head: null, checks: { state: 'UNKNOWN', required_total: 0, required_passed: 0, at_head: null } });
  const gate = (role, id) => ({ role, state: 'ACTIVE', session_id: null, route: null, returns: [], assignment: { id, role } });
  const children = new Map([
    [1, doc(1, { lifecycle: 'ACTIVE', gate: gate('G1', 'g1-1'), pr: pr(541), next_action: 'Finish the sweep' })],
    [2, doc(2, { lifecycle: 'ACTIVE', gate: gate('G1', 'g1-2'), pr: pr(543), uat: { state: 'PENDING', at_head: null } })],
    [3, doc(3, { lifecycle: 'WAITING_OWNER' })],
    [4, doc(4, { lifecycle: 'HOLD', gate: gate('G2', 'g2-4'), blockers: ['needs the key'] })],
    [5, doc(5, { lifecycle: 'ACTIVE', blockers: ['waits for #4'] })],
    [11, doc(11, { lifecycle: 'DONE', blockers: ['an old blocker'] })],
  ]);
  const body = state.renderCurrentBlockBody(parent, children, new Map(), BOARD_NOW, null, factsFor(parent, children));
  assert.equal(body, [
    '# CURRENT',
    '<!-- programme-current -->',
    '_Generated from the programme state (revision 0). PROGRAMME GRAPH and AGENT CONTEXT follow._',
    '',
    '**In progress**',
    '- #1 Task 1 · PR #541 · G1',
    '- #2 Task 2 · PR #543 · G1, then Agent: UAT on PR #543', // the G1 at work is the current step; the owed UAT comes after it, the agent's first
    '- #4 Task 4 · G2, then Blocked: needs the key', // a blocker is not an owner step; the gate at work keeps the task in flight
    '',
    '**Attention: clear** · Holds: 2 · Full list: `programme.cjs attention`',
  ].join('\n'), 'a decision owed by the owner (#3) and a task with only a note (#5) are holds; queued work and next actions show in the graph and on the task pages; a finished task is never a hold');
  const empty = state.newParent({ repository: 'acme/app', parentIssue: 7, outcomes: [] });
  const idle = state.renderCurrentBlockBody(empty, new Map(), new Map(), BOARD_NOW, null, factsFor(empty, new Map()));
  assert.match(idle, /\*\*In progress\*\*\n- None\.\n\n\*\*Attention: clear\*\* · Holds: 0 · /);
  assert.doesNotMatch(body + idle, /Start next|next: /);
});

test('a finished outcome takes the issue close time once, and the controller may set it', () => {
  const outcomeDone = { issue: 459, class: 'COMPLETED', parent: 421, order: 1 };
  const parentDoc = state.claimDocument(state.newParent({ repository: 'acme/app', parentIssue: 421, outcomes: [outcomeDone] }), controller, {});
  const done = state.applyPatch('child', { ...state.newChild({ repository: 'acme/app', outcome: outcomeDone }), fence: parentDoc.fence }, { lifecycle: 'DONE', completed_at: '2026-10-23T10:00:00Z' }, { writer: controller, parentDoc });
  assert.equal(done.completed_at, '2026-10-23T10:00:00Z');
  assert.throws(() => state.assertValid('child', state.applyPatch('child', done, { completed_at: 'yesterday' }, { writer: controller, parentDoc })), /completed_at/);
});

test('a state block is replaced without touching the bytes around it', () => {
  const before = '# Title line\r\n\r\n';
  const after = '\r\n\r\n## Notes\r\nkept as is\r\n';
  const original = `${before}${state.renderBlock('old body', '3.8.0').split('\n').join('\r\n')}${after}`;
  const { body } = state.upsertStateBlock(original, state.renderBlock('new body', '3.9.1'));
  const found = state.findStateBlock(body).block;
  assert.equal(body.slice(0, found.start), before);
  assert.equal(body.slice(found.end), after);
  assert.equal(found.body, 'new body');
  assert.equal(found.tampered, false);
  const inserted = state.upsertStateBlock('Hand text', state.renderBlock('x', '3.9.1')).body;
  assert.ok(inserted.endsWith('\n\nHand text'));
  const lowered = state.upsertStateBlock(`Hand text\n\n${state.renderBlock('x', '3.9.1')}\n`, state.renderBlock('x', '3.9.1'));
  assert.equal(lowered.moved, true, 'with no title, a block below hand-written text moves to the top');
  assert.equal(lowered.body, `${inserted}\n`);
  const twice = `${state.renderBlock('a', '3.9.1')}\n${state.renderBlock('b', '3.9.1')}`;
  assert.match(state.findStateBlock(twice).error, /duplicate/);
  assert.throws(() => state.upsertStateBlock(twice, state.renderBlock('c', '3.9.1')), { code: 'MANAGED_BLOCK_BROKEN' });
  const edited = state.renderBlock('original', '3.9.1').replace('\noriginal\n', '\nedited\n');
  assert.equal(state.findStateBlock(edited).block.tampered, true);
});

test('the block goes right after the CURRENT summary, else in place of the named section, after the status section, or under the title above its note, and moves to its place', () => {
  const block = state.renderBlock('graph', '3.9.1');
  const page = '# Programme\n\nIntro.\n\n## CURRENT\n\nLive now.\n\n## Delivery model\n\nText.\n\n## Programme index\n\n| old | table |\n\n## Parent completion\n\nDone when.\n';
  const placement = { after_section: 'CURRENT', replace_section: 'Programme index' };
  const replaced = state.upsertStateBlock(page, block, placement).body;
  assert.equal(replaced, `# Programme\n\nIntro.\n\n## CURRENT\n\nLive now.\n\n## Delivery model\n\nText.\n\n${block}\n\n## Parent completion\n\nDone when.\n`);
  assert.ok(state.upsertStateBlock(replaced, block, placement).body.includes(`Live now.\n\n${block}\n\n## Delivery model`), 'once the section is gone the block moves to its place under the status section');

  const noIndex = page.replace('## Programme index\n\n| old | table |\n\n', '');
  const afterCurrent = state.upsertStateBlock(noIndex, block, placement).body;
  assert.ok(afterCurrent.includes(`Live now.\n\n${block}\n\n## Delivery model`));

  const topped = `${block}\n\n${noIndex}`;
  const moved = state.upsertStateBlock(topped, block, placement);
  assert.equal(moved.moved, true, 'a block above its place moves down');
  assert.equal(moved.body, afterCurrent);
  assert.equal(state.upsertStateBlock(moved.body, block, placement).moved, false, 'and stays there');

  const lower = noIndex.replace('Done when.\n', `Done when.\n\n${block}\n`);
  const raised = state.upsertStateBlock(lower, block, placement);
  assert.equal(raised.moved, true, 'a block placed lower by hand moves up to its place');
  assert.equal(raised.body, afterCurrent);

  // On the parent the graph sits right under the generated CURRENT summary, ahead of hand-written notes,
  // and a hand-kept index it replaces is removed in the same pass.
  const current = state.renderBlock('summary', '3.9.1', 'CURRENT');
  const withSummary = `# Programme\n\n## CURRENT\n\n${current}\n\nLive now.\n\n## Programme index\n\n| old | table |\n\n## Parent completion\n\nDone when.\n`;
  const parentPlacement = { ...placement, after_block: 'CURRENT' };
  const graphed = state.upsertStateBlock(withSummary, block, parentPlacement).body;
  assert.equal(graphed, `# Programme\n\n## CURRENT\n\n${current}\n\n${block}\n\nLive now.\n\n## Parent completion\n\nDone when.\n`);
  assert.equal(state.upsertStateBlock(graphed, block, parentPlacement).moved, false, 'and settles');
  const notesFirst = `# Programme\n\n## CURRENT\n\n${current}\n\nLive now.\n\n${block}\n\n## Parent completion\n\nDone when.\n`;
  assert.equal(state.upsertStateBlock(notesFirst, block, parentPlacement).body, graphed, 'hand-written notes move below the graph, unchanged');

  const child = '# Child title\n\n<!-- INT-X:CURRENT-DIRECTION:BEGIN -->\n> Direction note.\n<!-- INT-X:CURRENT-DIRECTION:END -->\n\nParent: #421\n\n## Status\n\nText.\n';
  const childPlaced = child.replace('# Child title\n\n', `# Child title\n\n${block}\n\n`);
  assert.equal(state.upsertStateBlock(`${block}\n\n${child}`, block).body, childPlaced, 'a task page puts its status right under the title, above the direction note');
  const belowNote = child.replace('END -->\n\n', `END -->\n\n${block}\n\n`);
  assert.equal(state.upsertStateBlock(belowNote, block).body, childPlaced, 'a status block below the note moves up');
  assert.equal(state.upsertStateBlock('No title here.\n', block).body, `${block}\n\nNo title here.\n`);
  const fenced = '```\n# not a title\n```\n# Real title\nBody.\n';
  assert.ok(state.upsertStateBlock(fenced, block).body.includes(`# Real title\n\n${block}\n\nBody.`));
});

test('order moves reach the catalogue order and leave other sub-issues alone', () => {
  const apply = (current, moves) => {
    const list = [...current];
    for (const move of moves) {
      list.splice(list.indexOf(move.issue), 1);
      if (move.before !== undefined) list.splice(list.indexOf(move.before), 0, move.issue);
      else list.splice(list.indexOf(move.after) + 1, 0, move.issue);
    }
    return list;
  };
  const current = [5, 99, 3, 4, 1, 2];
  const desired = [1, 2, 3, 4, 5];
  const moves = state.orderMoves(current, desired);
  assert.deepEqual(apply(current, moves).filter(n => n !== 99), desired);
  assert.deepEqual(state.orderMoves([1, 2, 3], [1, 2, 3]), []);
  assert.deepEqual(state.orderMoves([2, 3], [1, 2, 3]), [], 'absent members do not misalign the rest');
  // A first attach appends in catalogue order, so only the few existing members move.
  assert.equal(state.orderMoves([30, 10, 99, 1, 2, 3, 4, 5, 6], [1, 2, 3, 10, 4, 5, 6, 30]).length, 2);
  let seed = 7;
  const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let round = 0; round < 200; round += 1) {
    const members = Array.from({ length: 1 + Math.floor(random() * 12) }, (_, index) => index + 1);
    const shuffled = [...members, 100, 101].sort(() => random() - 0.5);
    const result = apply(shuffled, state.orderMoves(shuffled, members));
    assert.deepEqual(result.filter(n => n < 100), members, `round ${round}: ${shuffled.join(',')}`);
    assert.deepEqual(result.filter(n => n >= 100), shuffled.filter(n => n >= 100));
  }
});

test('gh output with headers and redirects parses to the last status and its body', () => {
  const raw = 'HTTP/2.0 301 Moved\r\nLocation: x\r\n\r\nHTTP/2.0 200 OK\r\nContent-Type: application/json\r\n\r\n{"a":1}';
  assert.deepEqual(state.GitHubTransport.parse(raw), { status: 200, json: { a: 1 } });
  assert.deepEqual(state.GitHubTransport.parse('HTTP/2.0 404 Not Found\n\n{"message":"Not Found"}'), { status: 404, json: { message: 'Not Found' } });
  assert.throws(() => state.GitHubTransport.parse('', 'boom'), { code: 'GH_FAILED' });
  const calls = [];
  const transport = new state.GitHubTransport({ ghPath: 'C:\\Program Files\\GitHub CLI\\gh.exe', run: (file, args, options) => { calls.push({ file, args, options }); return { status: 0, stdout: 'HTTP/2.0 201 Created\n\n{}' }; } });
  assert.equal(transport.request('POST', 'repos/a/b/issues/1/sub_issues', { sub_issue_id: 5 }).status, 201);
  assert.equal(calls[0].file, 'C:\\Program Files\\GitHub CLI\\gh.exe', 'gh runs by full path');
  assert.equal(calls[0].options.input, '{"sub_issue_id":5}');
  assert.ok(calls[0].args.includes('--input'));
});

test('gh and git resolve to a full .exe path, never from the working folder or a relative PATH entry', () => {
  const existing = new Set(['C:\\work\\gh.exe', 'C:\\work\\gh.cmd', 'C:\\tools\\gh.cmd', 'C:\\Program Files\\GitHub CLI\\gh.exe']);
  const options = { platform: 'win32', cwd: 'C:\\work', exists: file => existing.has(file), environment: { PATH: 'C:\\work;.\\bin;C:\\tools;"C:\\Program Files\\GitHub CLI"' } };
  assert.equal(state.resolveExecutable('gh', options), 'C:\\Program Files\\GitHub CLI\\gh.exe');
  assert.throws(() => state.resolveExecutable('gh', { ...options, environment: { PATH: 'C:\\work;C:\\tools' } }), { code: 'EXECUTABLE_NOT_FOUND' });
});

test('the state store skips the push check only for the cloud sweep, whatever an installation read shows', () => {
  const where = { repository: 'acme/state-store', branch: 'main', path: 'state/acme/app/' };
  // An App installation token's repository read may omit `permissions` or report every value false.
  const installationRead = permissions => {
    const github = new FakeGitHub();
    const request = github.request.bind(github);
    github.request = (method, endpoint, ...rest) => {
      const response = request(method, endpoint, ...rest);
      if (method === 'GET' && endpoint === `repos/${where.repository}` && response.status === 200) {
        const json = { ...response.json };
        if (permissions === undefined) delete json.permissions; else json.permissions = permissions;
        return { ...response, json };
      }
      return response;
    };
    return github;
  };
  const rows = [
    // [repository read permissions, installationWrite, accepted]
    [undefined, true, true],
    [{ admin: false, maintain: false, push: false, triage: false, pull: false }, true, true],
    [null, true, true],
    [undefined, false, false],
    [{ push: false }, false, false],
    [{ push: true }, false, true],
  ];
  for (const [permissions, installationWrite, accepted] of rows) {
    const store = new state.StateStore({ transport: installationRead(permissions), store: where, installationWrite });
    if (accepted) assert.equal(store.verify(), true, JSON.stringify({ permissions, installationWrite }));
    else assert.throws(() => store.verify(), { code: 'STATE_STORE_UNVERIFIED' }, JSON.stringify({ permissions, installationWrite }));
  }
  // The private and branch checks still apply to the cloud sweep.
  const publicStore = new FakeGitHub({ storePrivate: false });
  assert.throws(() => new state.StateStore({ transport: publicStore, store: where, installationWrite: true }).verify(), { code: 'STATE_STORE_UNVERIFIED' });
  assert.throws(() => new state.StateStore({ transport: new FakeGitHub(), store: { ...where, branch: 'missing' }, installationWrite: true }).verify(), { code: 'STATE_STORE_UNVERIFIED' });
  // openStore passes the flag through, and a computer pass never gets it.
  const binding = { repository: 'acme/app', store: { kind: 'github', ...where } };
  assert.equal(state.openStore({ transport: installationRead(undefined), binding, installationWrite: true }).verify(), true);
  assert.throws(() => state.openStore({ transport: installationRead(undefined), binding }).verify(), { code: 'STATE_STORE_UNVERIFIED' });
  // A non-boolean flag grants nothing.
  assert.throws(() => new state.StateStore({ transport: installationRead(undefined), store: where, installationWrite: 'yes' }).verify(), { code: 'STATE_STORE_UNVERIFIED' });
});

test('the state store refuses a public or read-only store and never writes unchanged state', () => {
  for (const options of [{ storePrivate: false }, { storeWritable: false }]) {
    const github = new FakeGitHub(options);
    const store = new state.StateStore({ transport: github, store: { repository: 'acme/state-store', branch: 'main', path: 'state/acme/app/' } });
    assert.throws(() => store.verify(), { code: 'STATE_STORE_UNVERIFIED' });
  }
  const github = new FakeGitHub();
  const store = new state.StateStore({ transport: github, store: { repository: 'acme/state-store', branch: 'main', path: 'state/acme/app/' }, now: () => 'T' });
  assert.equal(store.verify(), true);
  const created = store.write('child', 423, child(), { sha: null, previous: null });
  assert.equal(created.outcome, 'WRITTEN');
  assert.equal(created.doc.revision, 1);
  const commits = github.commits;
  const again = store.write('child', 423, { ...created.doc, volatile: { written_at: 'other' } }, { sha: created.sha, previous: created.doc });
  assert.equal(again.outcome, 'NOOP');
  assert.equal(github.commits, commits, 'identical state makes no commit (GitHub would make an empty one)');
  const intent = { ...created.doc, pending_effects: [{ intent_id: 'i', kind: 'attach', target: { issue: 423, parent: 421 }, state: 'IN_FLIGHT' }] };
  const withIntent = store.write('child', 423, intent, { sha: created.sha, previous: created.doc });
  assert.equal(withIntent.doc.revision, 1, 'an intent write does not change the revision');
  const changed = store.write('child', 423, { ...withIntent.doc, next_action: 'Next' }, { sha: withIntent.sha, previous: withIntent.doc });
  assert.equal(changed.doc.revision, 2);
  assert.throws(() => store.write('child', 423, { ...changed.doc, next_action: 'Stale' }, { sha: created.sha, previous: changed.doc }), { code: 'STATE_CONFLICT' });
  assert.throws(() => store.write('child', 423, child({ next_action: 'Racing create' }), { sha: null, previous: null }), { code: 'STATE_CONFLICT' });
});

test('a branch read that lags behind a write neither fails the read-back nor the next compare-and-swap', () => {
  const github = new FakeGitHub();
  const store = new state.StateStore({ transport: github, store: { repository: 'acme/state-store', branch: 'main', path: 'state/acme/app/' } });
  const parent = state.claimDocument(state.newParent({ repository: 'acme/app', parentIssue: 421, outcomes: [outcome] }), writer, {});
  github.branchLag = true;
  const created = store.write('child', 423, child(), { sha: null, previous: null });
  assert.equal(created.outcome, 'WRITTEN', 'the read-back reads the new commit, not the lagging branch');
  assert.equal(github.calls.at(-1).path.endsWith('?ref=c1'), true);
  const first = store.mutate('child', 423, { writer, parentDoc: parent, change: doc => { doc.next_action = 'First'; return doc; } });
  assert.equal(first.outcome, 'WRITTEN', 'a branch read showing nothing yet returns the version this process created');
  const second = store.mutate('child', 423, { writer, parentDoc: parent, change: doc => { doc.next_action = 'Second'; return doc; } });
  assert.equal(second.outcome, 'WRITTEN', 'a branch read showing the replaced version returns the written one, so its sha is current');
  assert.equal(second.doc.next_action, 'Second');
  github.branchLag = false;
  assert.equal(github.readFile(store.docPath('child', 423)).next_action, 'Second');
  assert.equal(store.read('child', 423).doc.next_action, 'Second');

  // Another writer's version is never replaced by this process's own copy.
  const filePath = store.docPath('child', 423);
  const theirs = github.readFile(filePath);
  theirs.blockers = ['theirs'];
  github.putFile(filePath, theirs);
  assert.deepEqual(store.read('child', 423).doc.blockers, ['theirs']);
});

test('a compare-and-swap conflict re-applies disjoint changes and holds overlapping ones or takeovers', () => {
  const github = new FakeGitHub();
  const store = new state.StateStore({ transport: github, store: { repository: 'acme/state-store', branch: 'main', path: 'state/acme/app/' } });
  const filePath = store.docPath('child', 423);
  const parent = state.claimDocument(state.newParent({ repository: 'acme/app', parentIssue: 421, outcomes: [outcome] }), writer, {});
  store.write('child', 423, child(), { sha: null, previous: null });
  const sneak = change => {
    let done = false;
    github.intercept(call => {
      if (done || call.method !== 'PUT') return undefined;
      done = true;
      const doc = github.readFile(filePath);
      change(doc);
      github.putFile(filePath, doc);
      return undefined;
    });
  };
  sneak(doc => { doc.next_action = 'Changed by someone else'; });
  const merged = store.mutate('child', 423, { writer, parentDoc: parent, change: doc => { doc.blockers = ['owner UAT']; return doc; } });
  assert.equal(merged.outcome, 'WRITTEN');
  assert.equal(merged.doc.next_action, 'Changed by someone else');
  assert.deepEqual(merged.doc.blockers, ['owner UAT']);

  github.hooks = [];
  sneak(doc => { doc.blockers = ['theirs']; });
  assert.throws(() => store.mutate('child', 423, { writer, parentDoc: parent, change: doc => { doc.blockers = ['mine']; return doc; } }), { code: 'STATE_CONFLICT' });

  github.hooks = [];
  sneak(doc => { doc.fence = { epoch: doc.fence.epoch + 1, holder_prefix: 'CDX-TK469-', holder_session: 'codex' }; });
  assert.throws(() => store.mutate('child', 423, { writer, parentDoc: parent, change: doc => { doc.next_action = 'Late'; return doc; } }), { code: 'STALE_WRITER' });
});

test('repository identity comes from origin and GitHub; the binding cannot override it', () => {
  const github = new FakeGitHub();
  const binding = { repository: 'acme/app' };
  assert.equal(state.bindRepository({ transport: github, originUrl: 'https://github.com/acme/app.git', binding }), 'acme/app');
  assert.equal(state.originSlug('git@github.com:acme/app.git'), 'acme/app');
  assert.throws(() => state.bindRepository({ transport: github, originUrl: 'https://github.com/acme/app.git', binding: { repository: 'acme/other' } }), { code: 'REPO_IDENTITY_MISMATCH' });
  assert.throws(() => state.bindRepository({ transport: github, originUrl: 'https://gitlab.com/acme/app.git', binding }), { code: 'REPO_IDENTITY_MISMATCH' });
  // One github.com test, shared with the governance state: aliases and ssh.github.com count, Enterprise servers do not.
  for (const [url, slug] of [
    ['https://github.com/acme/app.git', 'acme/app'], ['git@github.com:acme/app.git', 'acme/app'], ['git@github-work:acme/app.git', 'acme/app'],
    ['ssh://git@ssh.github.com:443/acme/app.git', 'acme/app'], ['https://token@github.com/acme/app', 'acme/app'],
    ['https://github.example-corp.invalid/acme/app.git', null], ['git@github.example-corp.invalid:acme/app.git', null], ['https://gitlab.com/acme/app.git', null],
  ]) assert.equal(state.originSlug(url), slug, url);
});

test('a moved block trims only blank lines, keeping a line break and an indent at the join', () => {
  const page = `# Title\n\nline with a break  \n\n${state.renderBlock('x', '3.9.1')}\n\n    indented code\n`;
  const { body, moved } = state.upsertStateBlock(page, state.renderBlock('x', '3.9.1'));
  assert.equal(moved, true);
  assert.equal(body, `# Title\n\n${state.renderBlock('x', '3.9.1')}\n\nline with a break  \n\n    indented code\n`);
});

test('a replaced last section ends at the next managed block, keeping the trace and the text after it', () => {
  const trace = state.renderBlock('trace', '3.9.1', state.TRACE_BLOCK_NAME);
  const page = `# Title\n\n## Programme index\nold list\n\n${trace}\n\n[i1]: https://example.com/\n`;
  const { body } = state.upsertStateBlock(page, state.renderBlock('graph', '3.9.1'), { replace_section: 'Programme index' });
  assert.equal(body, `# Title\n\n${state.renderBlock('graph', '3.9.1')}\n\n${trace}\n\n[i1]: https://example.com/\n`);
});

// The old lane-wait stamp (private.lane_wait) is no longer written; a stored one reads and the
// controller's one clean-up order removes it with a private patch.
test('a child write never stamps a lane wait, a stored stamp still reads, and a private patch removes it', () => {
  const OLD_WAIT = 'Queued in NOW: one child at a time; starts when the gate lane frees (INT-TK421-1069)';
  const at = '2026-11-19T03:00:00.000Z';
  const base = state.claimDocument(child(), writer, {});
  const written = state.stampChild({ ...base, blockers: [] }, { ...base, blockers: [OLD_WAIT], pr: { ...base.pr, number: 900, state: 'OPEN', head: SHA_A } }, at);
  assert.equal('lane_wait' in written.private, false, 'no stamp is written');
  const stored = { ...base, blockers: [OLD_WAIT], private: { ...base.private, lane_wait: { at, head: SHA_A } } };
  assert.deepEqual(state.validateChild(stored), [], 'an older stamp still reads');
  const cleared = state.applyPatch('child', stored, { blockers: [], private: { lane_wait: null } }, { writer, parentDoc: heldParent() });
  assert.equal('lane_wait' in cleared.private, false);
  assert.deepEqual(cleared.blockers, []);
  assert.deepEqual(state.validateChild(cleared), []);
});

// A secret pasted in as a key is never repeated by a problem or refusal that lists keys: the binding's
// unknown-key problem (which setup and governance status print), a state document's unknown field, a
// rows document's unknown field, a patch's refused field and a holder order's unknown field each name
// it only as a secret-shaped key. The samples are built here so no secret-shaped text sits in the file.
const SECRET_KEY_SAMPLES = Object.freeze({
  'GitHub token': ['gh', 'p_', 'A'.repeat(36)].join(''),
  'API key': ['sk', '-', 'a'.repeat(24)].join(''),
  'AWS access key': ['AK', 'IA', 'A'.repeat(16)].join(''),
  'Slack token': ['xo', 'xb-', '1'.repeat(12)].join(''),
  'Google API key': ['AI', 'za', 'a'.repeat(35)].join(''),
  'private key': ['-----BEGIN ', 'RSA PRIVATE', ' KEY-----'].join(''),
  'JSON web token': ['ey', 'J', 'a'.repeat(12), '.ey', 'J', 'a'.repeat(12), '.', 'a'.repeat(12)].join(''),
  'bearer token': ['Bea', 'rer ', 'a'.repeat(24)].join(''),
});

test('a secret-shaped key is named only as such wherever a problem or refusal lists keys', () => {
  const holderOrder = require('../../skills/github-program-reconciler/scripts/programme-holder-order.cjs');
  const rows = require('../../skills/github-program-reconciler/scripts/programme-rows.cjs');
  assert.deepEqual(Object.keys(SECRET_KEY_SAMPLES).sort(), state.SECRET_SHAPES.map(([name]) => name).sort(), 'one sample for every secret shape');
  const disabled = { schema: state.SCHEMA.bindingV2, repository: 'acme/app', governance: 'disabled' };
  assert.equal(state.validateBinding(disabled), disabled);
  for (const [name, key] of Object.entries(SECRET_KEY_SAMPLES)) {
    const shape = state.SECRET_SHAPES.find(([label]) => label === name)[1];
    assert.match(key, shape, `${name}: the sample has the shape`);
    const leaks = text => String(text).includes(key) || shape.test(String(text));
    let caught = null;
    assert.throws(() => state.validateBinding({ ...disabled, [key]: 'x' }), error => { caught = error; return error.code === 'BINDING_INVALID'; }, name);
    assert.deepEqual(caught.details.errors, ['a secret-shaped key is not a version 2 binding key', `binding key looks like a ${name}; state documents and bindings never hold secrets`], name);
    assert.equal(leaks(caught.message), false, name);
    assert.throws(() => state.validateBinding({ ...disabled, alpha: 1, [key]: 'x' }), error => error.details.errors[0] === 'alpha, a secret-shaped key are not a version 2 binding key', `${name}: other keys are still named`);
    const fieldProblems = state.validateChild({ ...child(), [key]: 1 });
    assert.ok(fieldProblems.includes('document has unknown field(s): a secret-shaped key'), `${name}: ${fieldProblems.join('; ')}`);
    assert.equal(fieldProblems.some(leaks), false, name);
    const rowProblems = rows.rowsProblems({ record: '5', set_at: '2026-12-01T00:00:00Z', taken: null, items: [{ id: 1, slice: 'S1', text: 'a', [key]: true }] }, { secret: text => state.SECRET_SHAPES.some(([, pattern]) => pattern.test(text)) });
    assert.deepEqual(rowProblems, ['row 1 has fields it does not know: a secret-shaped key'], name);
    // A top-level key of the rows document, read by the reader and through a stored child's private.rows.
    const rowsDoc = { record: '5', set_at: '2026-12-01T00:00:00Z', taken: null, items: [{ id: 1, slice: 'S1', text: 'a' }], [key]: true };
    assert.deepEqual(rows.rowsProblems(rowsDoc, { secret: text => state.SECRET_SHAPES.some(([, pattern]) => pattern.test(text)) }), ['has fields it does not know: a secret-shaped key'], name);
    const stored = state.validateChild({ ...child(), private: { ...child().private, rows: rowsDoc } });
    assert.ok(stored.includes('private.rows has fields it does not know: a secret-shaped key'), `${name}: ${stored.join('; ')}`);
    assert.equal(stored.some(leaks), false, name);
    for (const patch of [{ [key]: 1 }, { outcome: { issue: 423, [key]: 1 } }]) {
      assert.throws(() => state.applyPatch('parent', heldParent(), patch), error => error.code === 'PATCH_REFUSED' && error.message.includes('a secret-shaped key') && !leaks(error.message), name);
    }
    const order = ops => ({ schema: holderOrder.SCHEMA, order_id: 'order-1', parent_issue: 421, holder_session: controller.session, epoch: 1, expires_at: new Date(Date.now() + 3600000).toISOString(), record: 'INT-TK421-1', ops });
    assert.throws(() => holderOrder.validateOrder({ ...order([]), [key]: 1 }), error => /unknown field a secret-shaped key/.test(error.message) && !leaks(error.message), name);
    assert.throws(() => holderOrder.validateOrder(order([{ command: 'ack', [key]: 1 }])), error => /has unknown field a secret-shaped key/.test(error.message) && !leaks(error.message), name);
  }
});
