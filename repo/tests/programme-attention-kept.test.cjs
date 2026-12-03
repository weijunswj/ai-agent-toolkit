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

test('row 1, red-first: a disposal pruned off the list stays disposed, with its reason, when the same fact comes back', () => {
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
