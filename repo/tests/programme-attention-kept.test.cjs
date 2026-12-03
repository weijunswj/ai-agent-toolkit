'use strict';

// Answers that outlive the attention list (#1296 S1). The parent keeps ATTENTION_KEEP entries; an
// answer the bound drops moves to private.attention_kept, and a finding raised again takes it back.
// Invariants from the plan: I1 pruning invariance (a seeded differential, bound against no bound), I2
// one answer per id, I3 no silent loss, I5 heal what an older copy re-creates, I6 older readers accept
// the key, I7 bounded. The 2 Dec READY_TO_CLOSE re-creations run end to end through the reconciler.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const ROOT = path.resolve(__dirname, '../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
const cli = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme.cjs'));
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');

const HOUR = 3600 * 1000;
const T0 = Date.parse('2026-12-02T00:55:00Z');
const at = ms => new Date(ms).toISOString();
const temps = [];
const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'attention-kept-')); temps.push(dir); return dir; };
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });

// The six READY_TO_CLOSE findings of 2 Dec 2026 and the nine CLOSED_WITHOUT_ACCEPTANCE of 18 Nov (#1296).
const DEC2 = [[1047, '04ff96b4b51a'], [1467, '34246f410b25'], [1546, '4c03204d2aa8'], [1223, 'b3194f8ce009'], [1539, 'b73212b11706'], [1474, 'cb80d75653ff']];
const NOV18 = [905, 941, 977, 1037, 834, 1015, 1051, 1232, 764];

// ---------------------------------------------------------------------------------------------
// Pure helpers: a parent document and its writes.

const entry = (code, issue, fields = {}) => {
  const source = state.FINDING_CODES[code].source;
  const head = fields.head ?? null;
  return { id: state.findingId(source, code, issue, head, fields.kind ?? null), source, code, issue, state: 'new', first_seen: at(T0), changed_at: at(T0), ...fields, head };
};
const parentDoc = (attention = [], priv = {}) => ({ ...state.newParent({ repository: 'example.test/app', parentIssue: 421 }), attention, private: { ...priv } });
const fold = (seen, complete = false, hold = []) => ({ source: 'reconcile', complete, seen, hold });
// One write through the doc-level writer: returns the written copy and the writer's result.
function write(doc, folds, now, frozen = []) {
  const copy = structuredClone(doc);
  const result = state.writeParentAttention(copy, state.attentionFolds(folds, now), { now, frozen });
  return { doc: copy, ...result };
}
const fillers = (count, fields, start = 5000) => Array.from({ length: count }, (_, i) => entry('ISSUE_MISSING', start + i, fields));
const find = (doc, id) => state.attentionEntries(doc).find(item => item.id === id) || null;

test('row 1 (the writer): a disposal pruned off the list stays disposed, with its reason, when the same fact comes back', () => {
  const finding = { code: 'CLOSED_WITHOUT_ACCEPTANCE', issue: 1004 };
  const id = 'de44a6505537';
  let doc = write(parentDoc(), [fold([finding])], at(T0)).doc;
  assert.equal(doc.attention[0].id, id, 'the 18 Nov id');
  doc = state.answerFinding(doc, { id, state: 'disposed', reason: 'close confirmed by the owner', now: at(T0 + 1000) });
  doc.attention.push(...fillers(200, { state: 'resolved', first_seen: at(T0 + HOUR), changed_at: at(T0 + HOUR) }));
  doc = write(doc, [fold([{ code: 'ISSUE_MISSING', issue: 9999 }])], at(T0 + 2 * HOUR)).doc;
  assert.equal(doc.attention.length, state.ATTENTION_KEEP);
  assert.equal(doc.attention.some(item => item.id === id), false, 'pruned off the list');
  assert.deepEqual(doc.private.attention_kept[id], { code: 'CLOSED_WITHOUT_ACCEPTANCE', issue: 1004, answer: 'disposed', at: at(T0 + 1000), note: 'close confirmed by the owner' });
  assert.equal(Object.hasOwn(doc.private.attention_notes, id), false, 'the reason moved with its answer (I2)');
  const again = write(doc, [fold([finding], true)], at(T0 + 3 * HOUR));
  assert.equal(find(again.doc, id).state, 'disposed', 'raised again: still disposed, not new');
  assert.equal(state.openFindings(again.doc.attention).some(item => item.id === id), false);
  assert.equal(again.doc.private.attention_kept[id].note, 'close confirmed by the owner');
  assert.deepEqual(state.validateParent(again.doc), []);
});

// ---------------------------------------------------------------------------------------------
// End to end: the reconciler on the in-memory GitHub, with merged green pull requests that raise
// READY_TO_CLOSE (task pages with DONE WHEN rows and no saved rows, as on 2 Dec).

const sha = n => n.toString(16).padStart(40, 'a');
const green = name => ({ kind: 'CheckRun', name, status: 'COMPLETED', conclusion: 'SUCCESS', required: false });
const PAGE = '# TASK\n\n## WHY\n\n### PROBLEM\n\nP.\n\n### FIX\n\nF.\n\n### IF WE SKIP\n\nS.\n\n## DONE WHEN\n\n- [ ] One\n\nNearest child: none, a new area.\n';
const controller = { session: 'controller-1', prefix: 'INT-TK421-' };

function world(numbers) {
  const repository = 'acme/app';
  const github = new FakeGitHub({ repository, store: 'acme/state-store' });
  github.clock = T0 - HOUR;
  const binding = state.validateBinding({
    schema: state.SCHEMA.bindingV2, repository, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${repository}/` }, required_checks: ['validate'],
  });
  const catalogue = numbers.map((issue, index) => ({ issue, class: 'COMMITTED', parent: 421, order: index + 1 }));
  github.addIssue(421, { body: '## CURRENT\n' });
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => new Date(github.clock).toISOString(), toolkitVersion: '3.9.0' });
  store.write('parent', 421, state.claimDocument(state.newParent({ repository, parentIssue: 421, outcomes: catalogue }), controller, {}), { sha: null, previous: null });
  for (const outcome of catalogue) {
    github.addIssue(outcome.issue, { parent: 421, body: PAGE });
    store.write('child', outcome.issue, { ...state.newChild({ repository, outcome }), lifecycle: 'ACTIVE', candidate: { ...state.newChild({ repository, outcome }).candidate, branch: `task-${outcome.issue}` } }, { sha: null, previous: null });
  }
  const w = { github, store };
  w.parent = () => store.read('parent', 421).doc;
  w.merge = (issue, pr = issue + 10000) => github.addPr(pr, { head: sha(pr), merged: true, mergedAt: new Date(github.clock).toISOString(), branch: `task-${issue}`, body: `Refs #${issue}\n\nRows: none`, contexts: [green('validate')] });
  w.pass = () => new state.Reconciler({ store, reader: new state.ProgrammeGraphReader({ transport: github, repository }), mutator: new state.GitHubMutator({ transport: github, repository }),
    binding, writer: state.refreshWriter(store.read('parent', 421).doc), toolkitVersion: '3.9.0', refreshFacts: true, now: () => new Date(github.clock).toISOString() }).run({ apply: true });
  w.deps = () => ({ transport: github, binding, originUrl: 'https://github.com/acme/app.git', repoRoot: tmp(), toolkitVersion: '3.9.0', lockFile: path.join(tmp(), 'pass.lock'),
    attentionDir: tmp(), environment: {}, now: () => new Date(github.clock).toISOString(), stdout: { write: text => { w.output += text; } }, stderr: { write: () => {} } });
  w.dispose = (id, reason) => { w.output = ''; cli.main(['dispose', '--finding', id, '--reason', reason, '--session', controller.session, '--controller', '--json'], w.deps()); return JSON.parse(w.output.split(/\n(?=\{)/).at(-1)); };
  // Entries put on the stored parent as another pass left them.
  w.add = entries => { const { doc, sha: blob } = store.read('parent', 421); store.write('parent', 421, { ...doc, attention: [...doc.attention, ...entries] }, { sha: blob, previous: doc }); };
  w.state = id => { const doc = w.parent(); return (doc.attention.find(item => item.id === id) || (doc.private.attention_kept || {})[id] && { state: doc.private.attention_kept[id].answer }) ?.state ?? null; };
  return w;
}

test('2 Dec, red-first: six disposed READY_TO_CLOSE findings survive the list trimming them and stay disposed when the next pass sees them again', () => {
  const late = [2001, 2002, 2003, 2004, 2005, 2006];
  const w = world([...DEC2.map(([issue]) => issue), ...late]);
  for (const [issue] of DEC2) w.merge(issue);
  w.pass();
  for (const [issue, id] of DEC2) assert.equal(w.parent().attention.find(item => item.id === id)?.state, 'new', `#${issue} raised as ${id}`);
  for (const [issue, id] of DEC2) assert.equal(w.dispose(id, `#${issue}: close confirmed, rows judged by hand`).state, 'disposed');
  // The 2 Dec list: 147 open findings (60 the next pass resolves), the six disposals, 47 newer closed entries.
  w.github.clock = T0 + 30 * 60 * 1000;
  const later = { first_seen: at(w.github.clock), changed_at: at(w.github.clock) };
  w.add([...fillers(60, {}, 5000), ...Array.from({ length: 87 }, (_, i) => entry('NEEDS_PLACEMENT', 6000 + i)), ...fillers(47, { state: 'resolved', ...later }, 7000)]);
  // Four hours later six more tasks land, so the list grows past its bound and drops its oldest closed entries.
  w.github.clock = T0 + 4 * HOUR;
  for (const issue of late) w.merge(issue);
  w.pass();
  assert.equal(w.parent().attention.length <= state.ATTENTION_KEEP, true);
  w.github.clock = T0 + 5 * HOUR;
  w.pass();
  for (const [issue, id] of DEC2) assert.equal(w.state(id), 'disposed', `#${issue}: its disposal holds, not raised again as new`);
  const doc = w.parent();
  assert.deepEqual(DEC2.filter(([, id]) => doc.attention.some(item => item.id === id)).length, 0, 'all six were trimmed off the list');
  for (const [issue, id] of DEC2) assert.equal(doc.private.attention_kept[id].note, `#${issue}: close confirmed, rows judged by hand`);
  assert.deepEqual(state.validateParent(doc), []);
});

// ---------------------------------------------------------------------------------------------
// I1: whether an entry was pruned never changes how its answer reads. The same seeded run of events goes
// to a document written through the writer (bound 200, kept answers) and to a list folded with no bound;
// after every step each finding reads the same (open state and due, or answered with the same note).

function seeded(seed) {
  let value = seed >>> 0;
  return () => { value = (value * 1664525 + 1013904223) >>> 0; return value / 2 ** 32; };
}
const STOPS = [{ cause: 'time_limit', phase: 'page', done: 1, total: 9, started_at: '2026-12-02T00:00:00Z' }, { cause: 'interrupted', phase: 'state', done: 2, total: 9, started_at: '2026-12-02T01:00:00Z' }];
const SIZE = state.bodySizeDiagnostics('x'.repeat(4500), 4000);
// A universe of findings: plain codes, a work-queue code, a one-time code, a stopped pass and a page size.
function universe() {
  const items = [];
  for (let issue = 100; issue < 260; issue++) items.push({ code: 'READY_TO_CLOSE', issue });
  for (let issue = 100; issue < 220; issue++) items.push({ code: 'CLOSED_WITHOUT_ACCEPTANCE', issue });
  for (let issue = 300; issue < 360; issue++) items.push({ code: 'TASK_IDLE', issue });
  for (let issue = 400; issue < 440; issue++) items.push({ code: 'CHILD_ADDED', issue });
  for (let issue = 500; issue < 540; issue++) items.push({ code: 'BODY_OVER_BUDGET', issue, diagnostics: SIZE });
  items.push({ code: 'PASS_STOPPED', issue: 421, diagnostics: STOPS[0] });
  return items.map(item => ({ ...item, id: state.findingId('reconcile', item.code, item.issue) }));
}
// How a finding reads to the controller: open with its due time and the step it promised (the attention
// command shows a note on an open finding only beside its due time), disposed with its reason, or neither.
function reading(entryOf, notes, id) {
  const item = entryOf(id);
  if (!item) return 'none';
  if (['new', 'acknowledged'].includes(item.state)) return `${item.state}${item.due ? ` due ${item.due} note ${notes(id)}` : ''}`;
  if (item.state === 'disposed') return `disposed note ${notes(id)}`;
  return item.due && Date.parse(item.due) + state.KEPT_ACK_HOURS * HOUR > item.now ? `resolved due ${item.due}` : 'none';
}

for (const seed of [42, 1296, 20261202]) test(`I1 pruning invariance, seed ${seed}: 500 events read the same with the bound at 200 as with no bound`, () => {
  const random = seeded(seed);
  const pick = list => list[Math.floor(random() * list.length)];
  const all = universe();
  let bounded = parentDoc();
  let free = parentDoc();
  let clock = T0;
  let prunedAnswers = 0;
  let reraised = 0;
  for (let step = 0; step < 500; step++) {
    clock += Math.floor(random() * 3 * HOUR);
    const now = at(clock);
    const roll = random();
    if (roll < 0.55) {
      // A pass: sees a random part of the universe; complete or not; holds a few.
      const seen = all.filter(() => random() < 0.2).map(item => item.code === 'PASS_STOPPED' ? { ...item, diagnostics: pick(STOPS) } : item);
      const complete = random() < 0.6;
      const hold = all.filter(() => random() < 0.05).map(item => item.id);
      const kept = new Set(Object.keys(bounded.private.attention_kept || {}));
      reraised += seen.filter(item => kept.has(item.id)).length;
      bounded = write(bounded, [fold(seen, complete, hold)], now).doc;
      prunedAnswers += Object.keys(bounded.private.attention_kept || {}).filter(id => !kept.has(id)).length;
      free.attention = state.foldList(free.attention, { ...fold(seen, complete, hold), now });
    } else if (roll < 0.85) {
      // The controller answers an open finding, as both documents would take it.
      const open = state.openFindings(free.attention);
      if (!open.length) continue;
      const target = pick(open);
      const answer = random() < 0.5 ? { state: 'acknowledged', next: `step ${step}`, due: at(clock + (1 + Math.floor(random() * 23)) * HOUR) } : { state: 'disposed', reason: `reason ${step}` };
      const run = doc => { try { return { doc: state.answerFinding(doc, { id: target.id, ...answer, now }) || doc }; } catch (error) { return { code: error.code }; } };
      const a = run(bounded);
      const b = run(free);
      assert.equal(a.code, b.code, `step ${step}: the same answer is refused alike`);
      if (a.doc) { bounded = a.doc; free = b.doc; }
    } else {
      // A verified redraw resolves open page-size findings and keeps their due time, as the pass does.
      const chosen = new Set(state.openFindings(free.attention).filter(item => item.code === 'BODY_OVER_BUDGET' && random() < 0.5).map(item => item.id));
      const settle = list => list.map(item => chosen.has(item.id) ? { ...item, state: 'resolved', changed_at: now } : item);
      bounded = structuredClone(bounded);
      state.writeParentAttention(bounded, settle, { now });
      free.attention = settle(free.attention);
    }
    // An answer prunes nothing; every write keeps the bound (open entries are never dropped).
    if (roll < 0.55 || roll >= 0.85) assert.ok(bounded.attention.length <= Math.max(state.ATTENTION_KEEP, state.openFindings(bounded.attention).length), `step ${step}: the list keeps its bound`);
    const notesOf = doc => id => doc.private.attention_notes?.[id] ?? doc.private.attention_kept?.[id]?.note ?? null;
    const lookup = list => { const byId = new Map(list.map(found => [found.id, found])); return id => byId.has(id) ? { ...byId.get(id), now: clock } : null; };
    const inBounded = lookup(state.attentionEntries(bounded));
    const inFree = lookup(free.attention);
    for (const item of all) {
      const a = reading(inBounded, notesOf(bounded), item.id);
      const b = reading(inFree, notesOf(free), item.id);
      assert.equal(a, b, `step ${step}: ${item.code} #${item.issue} reads the same`);
    }
  }
  assert.deepEqual(state.validateParent(bounded), []);
  assert.ok(prunedAnswers > 20 && reraised > 20, `the run moved answers to the kept store (${prunedAnswers}) and raised kept findings again (${reraised})`);
});

// ---------------------------------------------------------------------------------------------
// Controls and settle rules.

// Prunes the oldest closed entries of `doc` by adding `count` newer resolved fillers and one new finding.
function prune(doc, now, count = 200, start = 5000) {
  const crowded = structuredClone(doc);
  crowded.attention.push(...fillers(count, { state: 'resolved', first_seen: at(now - 1000), changed_at: at(now - 1000) }, start));
  return write(crowded, [fold([{ code: 'ISSUE_MISSING', issue: 9999 }])], at(now)).doc;
}
function disposedAndPruned(finding, reason = 'answered', now = T0) {
  let doc = write(parentDoc(), [fold([finding])], at(now)).doc;
  const id = doc.attention.at(-1).id;
  doc = state.answerFinding(doc, { id, state: 'disposed', reason, now: at(now + 1000) });
  doc = prune(doc, now + HOUR);
  assert.ok(doc.private.attention_kept[id] && !doc.attention.some(item => item.id === id), 'set-up: the disposal is kept off the list');
  return { doc, id };
}

test('row 2 control: a head-bound finding at a new head is a new finding; the disposed head stays disposed', () => {
  const { doc, id } = disposedAndPruned({ code: 'PR_HEAD_MOVED', issue: 30, head: 'a'.repeat(40) });
  const next = write(doc, [fold([{ code: 'PR_HEAD_MOVED', issue: 30, head: 'b'.repeat(40) }, { code: 'PR_HEAD_MOVED', issue: 30, head: 'a'.repeat(40) }])], at(T0 + 2 * HOUR)).doc;
  const moved = state.findingId('reconcile', 'PR_HEAD_MOVED', 30, 'b'.repeat(40));
  assert.equal(find(next, moved).state, 'new', 'the new head raises');
  assert.equal(find(next, id).state, 'disposed', 'the old head keeps its answer');
});

test('row 3 control: an acknowledged finding past its due comes back overdue with its promise, however full the list is', () => {
  let doc = write(parentDoc(), [fold([{ code: 'READY_TO_CLOSE', issue: 1047 }])], at(T0)).doc;
  const id = doc.attention[0].id;
  doc = state.answerFinding(doc, { id, state: 'acknowledged', next: 'close it after the owner OK', due: at(T0 + 2 * HOUR), now: at(T0) });
  doc = prune(doc, T0 + HOUR);
  doc = write(doc, [fold([{ code: 'READY_TO_CLOSE', issue: 1047 }])], at(T0 + 3 * HOUR)).doc;
  const listed = doc.attention.find(item => item.id === id);
  assert.equal(listed.state, 'new');
  assert.equal(listed.due, at(T0 + 2 * HOUR));
  assert.equal(state.ackOverdue(listed, T0 + 3 * HOUR), true, 'it lists as a missed promise');
  assert.equal(doc.private.attention_notes[id], 'close it after the owner OK');
});

test('work queue: a kept disposal clears once a complete pass neither sees nor holds it, so the next stall is new', () => {
  const finding = { code: 'TASK_IDLE', issue: 1296 };
  const { doc, id } = disposedAndPruned(finding, 'waits on the v4 run');
  const seen = write(doc, [fold([finding], true)], at(T0 + 2 * HOUR)).doc;
  assert.equal(find(seen, id).state, 'disposed', 'still seen: the disposal holds');
  const held = write(seen, [fold([], true, [id])], at(T0 + 3 * HOUR)).doc;
  assert.equal(find(held, id).state, 'disposed', 'held (its task not read): the disposal holds');
  const partial = write(held, [fold([], false)], at(T0 + 4 * HOUR)).doc;
  assert.equal(find(partial, id).state, 'disposed', 'an incomplete pass settles nothing');
  const cleared = write(partial, [fold([], true)], at(T0 + 5 * HOUR)).doc;
  assert.equal(find(cleared, id), null, 'the stall is over: the record clears');
  const again = write(cleared, [fold([finding], true)], at(T0 + 6 * HOUR)).doc;
  assert.equal(find(again, id).state, 'new', 'a later stall is new');
});

test('I5 heal: a disposal an older copy raised again (new, no note, first seen after it) takes the kept answer back; a one-time code stays new', () => {
  const finding = { code: 'READY_TO_CLOSE', issue: 1474 };
  const { doc, id } = disposedAndPruned(finding, 'close confirmed');
  const oneTime = disposedAndPruned({ code: 'CHILD_ADDED', issue: 1700 }, 'placed by hand');
  // An older copy folds the list alone (foldAttention) and keeps the private part as it is.
  const older = structuredClone(doc);
  older.attention = state.foldAttention(older.attention, { ...fold([finding]), now: at(T0 + 2 * HOUR) });
  older.private.attention_kept = { ...older.private.attention_kept, [oneTime.id]: oneTime.doc.private.attention_kept[oneTime.id] };
  older.attention = state.foldAttention(older.attention, { ...fold([{ code: 'CHILD_ADDED', issue: 1700 }]), now: at(T0 + 2 * HOUR) });
  assert.equal(older.attention.find(item => item.id === id).state, 'new', 'the older copy re-created it as new');
  assert.deepEqual(state.validateParent(older), [], 'a record and an entry may share an id until the next write');
  const healed = write(older, [fold([])], at(T0 + 3 * HOUR)).doc;
  assert.equal(healed.attention.some(item => item.id === id), false, 'one answer per id (I2)');
  assert.equal(find(healed, id).state, 'disposed');
  assert.equal(healed.private.attention_kept[id].note, 'close confirmed');
  assert.equal(find(healed, oneTime.id).state, 'new', 'a one-time code reported again is a fresh event, as in the list');
  assert.equal(Object.hasOwn(healed.private.attention_kept, oneTime.id), false, 'its record gave way to the entry');
  // An entry the controller answered since stands, and the record goes.
  const answered = state.answerFinding(older, { id, state: 'disposed', reason: 'answered again', now: at(T0 + 3 * HOUR) });
  const kept = write(answered, [fold([])], at(T0 + 4 * HOUR)).doc;
  assert.equal(kept.attention.find(item => item.id === id).state, 'disposed');
  assert.equal(kept.private.attention_notes[id], 'answered again');
  assert.equal(Object.hasOwn(kept.private.attention_kept || {}, id), false);
});

test('frozen and retired: a frozen task page and a retired code take their kept answers with them', () => {
  const { doc, id } = disposedAndPruned({ code: 'CLOSED_WITHOUT_ACCEPTANCE', issue: 905 }, 'close confirmed');
  // An evidence-store pull request's acknowledgement, kept after its finding resolved (its due runs).
  const storeId = state.findingId('reconcile', 'PR_UNOWNED', 905, null, 'store');
  const both = structuredClone(doc);
  both.private.attention_kept[storeId] = { code: 'PR_UNOWNED', issue: 905, kind: 'store', answer: 'acknowledged', at: at(T0 + HOUR), due: at(T0 + 5 * HOUR), note: 'lands with the next store merge' };
  const frozen = write(both, [fold([])], at(T0 + 2 * HOUR), [905]).doc;
  assert.equal(Object.hasOwn(frozen.private.attention_kept || {}, id), false, 'the frozen task\'s answer goes');
  assert.equal(frozen.private.attention_kept[storeId].answer, 'acknowledged', 'an evidence-store PR is never a task: its number is no frozen page');
  const retiredId = state.findingId('reconcile', 'BATCH_NEXT', 7);
  const old = structuredClone(doc);
  old.private.attention_kept[retiredId] = { code: 'BATCH_NEXT', issue: 7, answer: 'disposed', at: at(T0) };
  assert.deepEqual(state.validateParent(old), [], 'a retired code still reads');
  const retired = write(old, [fold([])], at(T0 + 2 * HOUR)).doc;
  assert.equal(Object.hasOwn(retired.private.attention_kept, retiredId), false, 'the next write drops it');
  assert.equal(Object.hasOwn(retired.private.attention_kept, id), true);
});

test('answers on a kept finding are refused with FINDING_UNKNOWN, naming that it is answered and kept', () => {
  const { doc, id } = disposedAndPruned({ code: 'CLOSED_WITHOUT_ACCEPTANCE', issue: 941 });
  for (const answer of [{ state: 'disposed', reason: 'x' }, { state: 'acknowledged', next: 'x' }]) {
    assert.throws(() => state.answerFinding(doc, { id, ...answer, now: at(T0 + 2 * HOUR) }), error => error.code === 'FINDING_UNKNOWN'
      && /already answered \(disposed\) and kept off the list; it shows again only if it reopens\./.test(error.message));
  }
  // What the refusal says: the same fact raised again keeps it answered and off the list.
  const again = write(doc, [fold([{ code: 'CLOSED_WITHOUT_ACCEPTANCE', issue: 941 }], true)], at(T0 + 2 * HOUR)).doc;
  assert.deepEqual([find(again, id).state, again.attention.some(item => item.id === id)], ['disposed', false]);
});

// ---------------------------------------------------------------------------------------------
// I7 bound and size, I3 named drops.

const NOTE = 'n'.repeat(state.ATTENTION_NOTE_LIMIT);
function keptMany(count, now) {
  const kept = {};
  for (let i = 0; i < count; i++) {
    const issue = 10000 + i;
    const acked = i % 10 === 0;
    kept[state.findingId('reconcile', acked ? 'BODY_OVER_BUDGET' : 'PR_HEAD_MOVED', issue, acked ? null : 'c'.repeat(40))] = acked
      ? { code: 'BODY_OVER_BUDGET', issue, answer: 'acknowledged', at: at(now - (count - i) * 60000), due: at(now + HOUR), note: NOTE }
      : { code: 'PR_HEAD_MOVED', issue, head: 'c'.repeat(40), answer: 'disposed', at: at(now - (count - i) * 60000), note: NOTE };
  }
  return kept;
}

test('row 4, I7: at most 400 kept answers; frozen ones go first, then the oldest acknowledgements, then the oldest disposals, counted', () => {
  const now = T0 + 100 * HOUR;
  const kept = keptMany(450, now);
  const frozenId = Object.keys(kept).find(id => kept[id].answer === 'disposed' && kept[id].issue === 10449);
  const result = write(parentDoc([], { attention_kept: kept }), [fold([])], at(now), [10449]);
  const left = result.doc.private.attention_kept;
  assert.equal(Object.keys(left).length, state.ATTENTION_KEPT_LIMIT);
  assert.equal(result.dropped, 49, 'the frozen one goes by its own rule; 49 more by the bound');
  assert.equal(Object.hasOwn(left, frozenId), false);
  assert.equal(Object.values(left).filter(record => record.answer === 'acknowledged').length, 0, 'the 45 acknowledgements went first');
  const disposals = Object.values(kept).filter(record => record.answer === 'disposed' && record.issue !== 10449).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  assert.deepEqual(Object.values(left).map(record => record.issue).sort(), disposals.slice(4).map(record => record.issue).sort(), 'then the four oldest disposals');
  assert.deepEqual(state.validateParent(result.doc), []);
  const over = parentDoc([], { attention_kept: { ...left, ...Object.fromEntries(Object.entries(kept).slice(0, 1)) } });
  assert.match(state.validateParent(over).join('\n'), /attention_kept must map at most 400/);
});

test('I7 size: 400 kept answers with full notes add under the 224 KB the 512 KB file limit leaves #421 (288,146 bytes on 3 Dec)', () => {
  const now = T0 + 100 * HOUR;
  const empty = parentDoc();
  const full = parentDoc([], { attention_kept: keptMany(400, now) });
  const added = Buffer.byteLength(state.canonicalText(full)) - Buffer.byteLength(state.canonicalText(empty));
  assert.ok(added < 512 * 1024 - 288146, `400 records add ${added} bytes`);
});

test('I3: the pass report names the kept answers the bound dropped', () => {
  const w = world([1047]);
  w.merge(1047);
  w.pass();
  const id = DEC2[0][1];
  w.dispose(id, 'close confirmed');
  const { doc, sha: blob } = w.store.read('parent', 421);
  const now = Date.parse('2026-12-02T03:00:00Z');
  w.store.write('parent', 421, { ...doc, attention: [...doc.attention, ...fillers(200, { state: 'resolved', first_seen: at(now), changed_at: at(now) }), entry('ISSUE_MISSING', 9999)],
    private: { ...doc.private, attention_kept: keptMany(400, now) } }, { sha: blob, previous: doc });
  w.github.clock = now + HOUR;
  const report = w.pass();
  assert.ok(report.kept_dropped >= 1, `kept_dropped: ${report.kept_dropped}`);
  assert.match(report.summary, /kept answer\(s\) dropped at the 400-record bound/);
  assert.equal(Object.keys(w.parent().private.attention_kept).length, state.ATTENTION_KEPT_LIMIT);
  assert.equal(w.state(id), 'disposed', 'the newest disposal is kept; the oldest acknowledgement went');
});

// ---------------------------------------------------------------------------------------------
// I6 readers first: the reader released before this change (main at 0a26066) accepts a parent written now.

test('I6: the previous release\'s validator and older writers keep a parent that carries attention_kept', () => {
  const dir = tmp();
  const archived = spawnSync('git', ['archive', '0a26066f06', '-o', path.join(dir, 'reader.tar'), 'skills/github-program-reconciler', 'repo/scripts'], { cwd: ROOT, encoding: 'utf8', windowsHide: true });
  assert.equal(archived.status, 0, archived.stderr);
  const extracted = spawnSync('tar', ['-xf', 'reader.tar'], { cwd: dir, encoding: 'utf8', windowsHide: true });
  assert.equal(extracted.status, 0, extracted.stderr);
  const old = require(path.join(dir, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
  assert.equal(typeof old.writeParentAttention, 'undefined', 'the archived reader predates the kept store');
  const { doc } = disposedAndPruned({ code: 'CLOSED_WITHOUT_ACCEPTANCE', issue: 977 }, 'close confirmed');
  assert.ok(Object.keys(doc.private.attention_kept).length);
  assert.deepEqual(old.validateParent(doc), [], 'the older reader accepts the new key');
  assert.doesNotThrow(() => old.assertValid('parent', doc));
  // An older copy's answer and fold keep the private part as it is.
  const answered = old.answerFinding(doc, { id: doc.attention.find(item => item.state === 'new').id, state: 'disposed', reason: 'older copy', now: at(T0 + 2 * HOUR) });
  assert.deepEqual(answered.private.attention_kept, doc.private.attention_kept);
});

// ---------------------------------------------------------------------------------------------
// Row 5: the #421 shape of 3 Dec (147 open, 20 disposed, 33 resolved) plus one more disposal of the nine
// 18 Nov and six 2 Dec findings, then 24 hourly passes that each still see every open finding and those
// fifteen facts and raise two new findings. The writer keeps every open finding open and raises none of
// the fifteen again; the list alone (an older copy) raises them again.

test('row 5: on the #421 shape, 24 passes keep every open finding open and raise none of the fifteen disposed findings again', () => {
  const open = [
    ...Array.from({ length: 67 }, (_, i) => entry('BODY_OVER_BUDGET', 3000 + i, { diagnostics: SIZE })),
    ...Array.from({ length: 18 }, (_, i) => entry('CHILD_ADDED', 3100 + i)),
    ...Array.from({ length: 55 }, (_, i) => entry('NEEDS_PLACEMENT', 3200 + i)),
    ...Array.from({ length: 7 }, (_, i) => entry('READY_TO_CLOSE', 3300 + i, { state: 'acknowledged', due: at(T0 + 200 * HOUR) })),
  ];
  const fifteen = [...NOV18.map(issue => ({ code: 'CLOSED_WITHOUT_ACCEPTANCE', issue })), ...DEC2.map(([issue]) => ({ code: 'READY_TO_CLOSE', issue }))];
  const closed = [
    ...fifteen.map(item => entry(item.code, item.issue, { state: 'disposed' })),
    ...Array.from({ length: 5 }, (_, i) => entry('ISSUE_MISSING', 3400 + i, { state: 'disposed' })),
    ...Array.from({ length: 33 }, (_, i) => entry('ISSUE_MISSING', 3500 + i, { state: 'resolved', changed_at: at(T0 + HOUR) })),
  ];
  const notes = Object.fromEntries([...open.filter(item => item.state === 'acknowledged'), ...closed.filter(item => item.state === 'disposed')].map(item => [item.id, `answer for #${item.issue}`]));
  const start = parentDoc([...open, ...closed], { attention_notes: notes });
  assert.deepEqual([state.openFindings(start.attention).length, closed.filter(item => item.state === 'disposed').length, 33], [147, 20, 33]);
  const reconcileOpen = open.filter(item => item.source === 'reconcile').map(item => ({ code: item.code, issue: item.issue, ...(item.diagnostics ? { diagnostics: item.diagnostics } : {}) }));
  const run = step => {
    let doc = structuredClone(start);
    for (let pass = 1; pass <= 24; pass++) {
      const now = at(T0 + (2 + pass) * HOUR);
      const added = [{ code: 'PR_WITHOUT_TASK', issue: 4000 + 2 * pass }, { code: 'PR_WITHOUT_TASK', issue: 4001 + 2 * pass }];
      doc = step(doc, [fold([...reconcileOpen, ...fifteen, ...added], true), { source: 'inventory', complete: true, seen: open.filter(item => item.source === 'inventory') }], now);
    }
    return doc;
  };
  const writer = run((doc, folds, now) => write(doc, folds, now).doc);
  // An older copy: the list alone, and a note goes when its entry drops off.
  const older = run((doc, folds, now) => {
    const next = structuredClone(doc);
    next.attention = folds.reduce((list, item) => state.foldAttention(list, { ...item, now }), next.attention);
    next.private.attention_notes = Object.fromEntries(Object.entries(next.private.attention_notes).filter(([id]) => next.attention.some(item => item.id === id)));
    return next;
  });
  const raised = doc => fifteen.map(item => state.findingId('reconcile', item.code, item.issue)).filter(id => ['new', 'acknowledged'].includes(find(doc, id)?.state));
  const stillOpen = doc => open.filter(item => ['new', 'acknowledged'].includes(find(doc, item.id)?.state)).length;
  assert.deepEqual({ open: stillOpen(writer), raised: raised(writer).length }, { open: 147, raised: 0 });
  assert.deepEqual({ open: stillOpen(older), raised: raised(older).length }, { open: 147, raised: 15 }, 'the list alone raises all fifteen again');
  for (const id of fifteen.map(item => state.findingId('reconcile', item.code, item.issue))) assert.match(find(writer, id) && (writer.private.attention_notes[id] ?? writer.private.attention_kept[id]?.note), /^answer for #/);
  assert.deepEqual(state.validateParent(writer), []);
});

// ---------------------------------------------------------------------------------------------
// Holds read the kept answers: a pass that cannot read what decides a work-queue finding holds it, kept or
// listed. Task #5's builder returned READY at its head on open PR #50 and no review is assigned (REVIEW_DUE).

function reviewWorld() {
  const START = Date.parse('2026-11-30T09:00:00Z');
  const HEAD = '5'.repeat(40);
  const repository = 'acme/app';
  const github = new FakeGitHub({ repository, store: 'acme/state-store' });
  github.clock = START;
  const binding = state.validateBinding({
    schema: state.SCHEMA.bindingV2, repository, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${repository}/` }, required_checks: ['validate'],
  });
  const catalogue = [{ issue: 5, class: 'COMMITTED', parent: 421, order: 1 }];
  const GREEN = [{ __typename: 'CheckRun', name: 'validate', status: 'COMPLETED', conclusion: 'SUCCESS', completedAt: at(START), checkSuite: { app: { databaseId: 15368 } }, isRequired: false }];
  github.addIssue(421, { body: '## CURRENT\n' });
  github.addIssue(5, { parent: 421 });
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => at(github.clock), toolkitVersion: '3.9.0' });
  store.write('parent', 421, state.claimDocument(state.newParent({ repository, parentIssue: 421, outcomes: catalogue }), controller, {}), { sha: null, previous: null });
  const doc = state.newChild({ repository, outcome: catalogue[0] });
  Object.assign(doc, {
    lifecycle: 'ACTIVE', pr: { ...doc.pr, number: 50, state: 'OPEN', head: HEAD },
    gate: { role: 'G1', state: 'RETIRED', session_id: null, assignment: { id: 'g1-5', role: 'G1' }, route: null,
      returns: [{ return_id: 'ret1', verdict: 'ACCEPT', consumed: true, epoch: 0, assignment: 'g1-5', at_head: HEAD }] },
    private: { ...doc.private, gate_sessions: [{ assignment: 'g1-5', role: 'G1', at: at(START - 5400000), host: 'claude-code', session: 'local_00000000-0000-4000-8000-000000000001', closed_at: null }] },
  });
  store.write('child', 5, doc, { sha: null, previous: null });
  github.addPr(50, { head: HEAD, contexts: GREEN, branch: 'toolkit/5-work', body: 'Change.\n\nRefs #5', files: ['src/a.js'], createdAt: at(START - HOUR) });
  github.mainContexts = GREEN;
  const w = { github, store, id: state.findingId('reconcile', 'REVIEW_DUE', 5, HEAD) };
  w.parent = () => store.read('parent', 421).doc;
  w.put = change => { const { doc: current, sha: blob } = store.read('parent', 421); store.write('parent', 421, change(structuredClone(current)), { sha: blob, previous: current }); };
  w.pass = () => new state.Reconciler({ store, reader: new state.ProgrammeGraphReader({ transport: github, repository }), mutator: new state.GitHubMutator({ transport: github, repository }),
    binding, writer: state.refreshWriter(w.parent()), toolkitVersion: '3.9.0', refreshFacts: true, now: () => at(github.clock) }).run({ apply: true });
  return w;
}

test('holds read kept answers: a disposed REVIEW_DUE off the list stays disposed through a pass that cannot read the open pull requests', () => {
  const w = reviewWorld();
  w.pass();
  assert.equal(w.parent().attention.find(item => item.id === w.id)?.state, 'new');
  w.put(doc => state.answerFinding(doc, { id: w.id, state: 'disposed', reason: 'the owner holds this review', now: at(w.github.clock + 1000) }));
  w.github.clock += HOUR;
  w.put(doc => ({ ...doc, attention: [...doc.attention, ...fillers(200, { state: 'resolved', first_seen: at(w.github.clock), changed_at: at(w.github.clock) }), entry('ISSUE_MISSING', 9999)] }));
  w.github.clock += HOUR;
  w.pass();
  assert.equal(w.parent().private.attention_kept?.[w.id]?.answer, 'disposed', 'set-up: the disposal is kept off the list');
  let blocked = true;
  w.github.intercept(call => blocked && call.method === 'GET' && /pulls\?state=open/.test(call.path) ? { status: 503, json: {} } : null);
  w.github.clock += HOUR;
  w.pass();
  assert.equal(w.parent().private.attention_kept?.[w.id]?.answer, 'disposed', 'the open list was not read: the kept disposal is held');
  blocked = false;
  w.github.clock += HOUR;
  w.pass();
  assert.equal(find(w.parent(), w.id)?.state, 'disposed', 'read again: still disposed, not new');
});
