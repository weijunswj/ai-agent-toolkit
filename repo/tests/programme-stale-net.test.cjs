'use strict';

// The stale-work net (one lifecycle for every check of work left undone): its row properties (net,
// ack cap, no dispose), the 4-hour callout, the stale-check rows the sweep now raises as findings
// (OWNER_OK_CLOSE, PAGE_SHAPE, POLISH_CAP, ROWS_UNTICKED, CLOSED_ROWS_UNTICKED), and the two
// noise trims (the 5 per cent page-budget margin, a completed close with its closing story). Rows follow the #1225 G0 plan's
// matrices 5.3 (callout) and 5.4 (stale rows).

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');

const HEAD = 'c'.repeat(40);
const HOUR = 3600 * 1000;
const controller = { session: 'controller-1', prefix: 'INT-TK421-' };
const temps = [];
const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stale-net-')); temps.push(dir); return dir; };
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const ticked = '## DONE WHEN\n- [x] the first row\n- [x] the second row\n';
const unticked = '## DONE WHEN\n- [ ] the first row\n- [ ] the second row\n';

// A programme with the given tasks under #421. Each task: { issue, title?, body?, state?, createdAt?, doc? }
// where `doc` changes the task's state document after it is made.
function fixture(tasks, { minToolkit = null } = {}) {
  const repository = 'acme/app';
  const github = new FakeGitHub({ repository, store: 'acme/state-store' });
  const catalogue = tasks.map((task, i) => ({ issue: task.issue, class: 'COMMITTED', parent: 421, order: i + 1 }));
  const binding = state.validateBinding({
    schema: state.SCHEMA.bindingV2, repository, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${repository}/` }, required_checks: ['validate'],
    ...(minToolkit ? { min_toolkit: minToolkit } : {}),
  });
  github.addIssue(421, { body: '## CURRENT\n' });
  for (const task of tasks) github.addIssue(task.issue, { parent: 421, title: task.title, body: task.body || '', state: task.state || 'open', createdAt: task.createdAt || null });
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => new Date(github.clock).toISOString(), toolkitVersion: '3.9.0' });
  store.write('parent', 421, state.claimDocument(state.newParent({ repository, parentIssue: 421, outcomes: catalogue }), controller, {}), { sha: null, previous: null });
  tasks.forEach((task, i) => {
    const doc = state.newChild({ repository, outcome: catalogue[i] });
    store.write('child', task.issue, task.doc ? task.doc(doc) : doc, { sha: null, previous: null });
  });
  const fx = { github, store, binding };
  fx.parent = () => store.read('parent', 421).doc;
  fx.deps = () => ({ transport: github, binding, originUrl: 'https://github.com/acme/app.git', repoRoot: tmp(), toolkitVersion: '3.9.0', lockFile: path.join(tmp(), 'pass.lock'),
    attentionDir: tmp(), environment: {}, now: () => new Date(github.clock).toISOString(), stdout: { write: text => { fx.output += text; } }, stderr: { write: () => {} } });
  fx.run = (argv, { json = true, writer = true } = {}) => {
    fx.output = '';
    try {
      cli.main([...argv, ...(writer ? ['--session', controller.session, '--controller'] : []), ...(json ? ['--json'] : [])], fx.deps());
      return { result: json ? JSON.parse(fx.output.split(/\n(?=\{)/).at(-1)) : fx.output, error: null };
    } catch (error) { return { result: null, error }; }
  };
  // A full pass with GitHub facts read, as a holder's refresh runs it.
  fx.pass = () => new state.Reconciler({ store, reader: new state.ProgrammeGraphReader({ transport: github, repository }), mutator: new state.GitHubMutator({ transport: github, repository }),
    binding, writer: state.refreshWriter(fx.parent()), toolkitVersion: '3.9.0', refreshFacts: true, now: () => new Date(github.clock).toISOString() }).run({ apply: true });
  fx.open = (code, issue) => (fx.parent().attention || []).find(entry => entry.code === code && entry.issue === issue && ['new', 'acknowledged'].includes(entry.state)) || null;
  fx.codes = issue => (fx.parent().attention || []).filter(entry => entry.issue === issue && ['new', 'acknowledged'].includes(entry.state)).map(entry => entry.code).sort();
  return fx;
}

// A task whose PR #22 merged at HEAD, a UAT owed there, the agent's UAT recorded; no gate on it.
const ownerOkDoc = ({ agent = 'PASSED', gate = null } = {}) => doc => Object.assign(doc, {
  lifecycle: 'WAITING_OWNER', pr: { ...doc.pr, number: 22 }, uat: { state: 'PENDING', at_head: HEAD },
  private: { ...doc.private, agent_uat: { state: agent, at_head: HEAD, evidence: 'evidence/uat/REPORT.md' } },
  ...(gate ? { gate: { ...doc.gate, ...gate } } : {}),
});

test('N-1: row properties: the net, the default 24-hour ack cap, and no dispose for POLISH_CAP and OWNER_OK_CLOSE', () => {
  for (const code of ['OWNER_OK_CLOSE', 'PAGE_SHAPE', 'POLISH_CAP', 'ROWS_UNTICKED', 'READY_TO_CLOSE', 'CLOSED_PARENT_OPEN_CHILD', 'TASK_IDLE', 'TASK_MERGED_OPEN']) {
    assert.ok(state.NET_CODES.has(code), `${code} is in the net`);
  }
  for (const code of state.WORK_QUEUE_CODES) assert.ok(state.NET_CODES.has(code), `work-queue code ${code} is in the net`);
  // #1467 S4: every code is in the net; a page-size finding joins as a catch-all member (24 hours).
  assert.equal(state.NET_CODES.has('BODY_OVER_BUDGET'), true);
  assert.equal(state.FINDING_CODES.BODY_OVER_BUDGET.catch_all, true);
  const now = '2026-11-23T10:00:00.000Z';
  const entry = (code, issue) => ({ id: state.findingId('reconcile', code, issue, code === 'OWNER_OK_CLOSE' ? HEAD : null), source: 'reconcile', code, issue,
    head: code === 'OWNER_OK_CLOSE' ? HEAD : null, state: 'new', first_seen: now, changed_at: now });
  const doc = { attention: [entry('POLISH_CAP', 5), entry('OWNER_OK_CLOSE', 6), entry('PAGE_SHAPE', 7), entry('READY_TO_CLOSE', 8)], private: {} };
  for (const id of [doc.attention[0].id, doc.attention[1].id]) {
    assert.throws(() => state.answerFinding(doc, { id, state: 'disposed', reason: 'not needed', now }), error => {
      assert.equal(error.code, 'FINDING_NO_DISPOSE');
      assert.match(error.message, /never disposed/);
      assert.match(error.message, new RegExp(`ack --finding ${id} --next <step> with a due time at most 24 hours ahead`), 'names the ack route and its cap');
      assert.match(error.message, /It clears once the work is done \(Controller: /, 'names the clearing route');
      return true;
    });
  }
  const over = new Date(Date.parse(now) + 25 * HOUR).toISOString();
  assert.throws(() => state.answerFinding(doc, { id: doc.attention[0].id, state: 'acknowledged', next: 'ship it', due: over, now }), /at most 24 hours ahead for POLISH_CAP; a longer wait is a tracked task\./);
  const atCap = state.answerFinding(doc, { id: doc.attention[0].id, state: 'acknowledged', next: 'ship it', due: new Date(Date.parse(now) + 24 * HOUR).toISOString(), now });
  assert.equal(atCap.attention[0].state, 'acknowledged', 'an ack at the cap is taken');
  // A code without no_dispose keeps the reasoned dispose; a ready close takes only the owner's own record (#1808 row 148).
  const [shape, ready] = [doc.attention[2].id, doc.attention[3].id];
  assert.equal(state.answerFinding(doc, { id: shape, state: 'disposed', reason: 'a new area', now }).attention.find(item => item.id === shape).state, 'disposed');
  assert.throws(() => state.answerFinding(doc, { id: ready, state: 'disposed', reason: 'a new area', now }), { code: 'FINDING_REASON_UNCHECKED' });
});

// #1467 row "An acknowledgement cannot hide a finding for days": #1390's READY_TO_CLOSE sat from 30 Nov to
// 3 Dec behind acks with due times days ahead, waiting on an owner UAT nobody asked for. An ack's due is
// at most 24 hours out, an ack stored with a later due counts as answered for 24 hours only, and an ack
// whose next step is the owner's says so in its note. Red on S4 a2a541a: a 3-day due was taken.
test('N-ack: an ack is due at most 24 hours out, a stored longer one counts for 24 hours, and --owner marks the owner\'s step', () => {
  const now = '2026-11-23T10:00:00.000Z';
  const at = hours => new Date(Date.parse(now) + hours * HOUR).toISOString();
  const entry = (code, issue, kind) => ({ id: state.findingId('reconcile', code, issue, null, kind), source: 'reconcile', code, issue, head: null, state: 'new', first_seen: now, changed_at: now, ...(kind ? { kind } : {}) });
  const doc = { attention: [entry('READY_TO_CLOSE', 8), entry('CLOSE_DUE', 9, 'g1-9-one')], private: {} };
  for (const [index, code] of [[0, 'READY_TO_CLOSE'], [1, 'CLOSE_DUE']]) {
    assert.throws(() => state.answerFinding(doc, { id: doc.attention[index].id, state: 'acknowledged', next: 'wait for the owner', owner: true, due: at(72), now }), new RegExp(`at most 24 hours ahead for ${code}`), code);
    assert.equal(state.answerFinding(doc, { id: doc.attention[index].id, state: 'acknowledged', next: 'wait for the owner', owner: true, due: at(24), now }).attention[index].due, at(24), code);
  }
  // An ack stored with a 3-day due (before this rule) is overdue, so new again, a day after it was made.
  const stored = { ...doc.attention[0], state: 'acknowledged', due: at(72) };
  assert.equal(state.ackOverdue(stored, Date.parse(at(23))), false);
  assert.equal(state.ackOverdue(stored, Date.parse(at(24))), true);
  assert.equal(state.netCallout([stored], at(25)).entries[0]?.state, 'overdue');
  // --owner: the note says the step is the owner's.
  const owned = state.answerFinding(doc, { id: doc.attention[0].id, state: 'acknowledged', next: 'the owner runs the UAT on the installed build', owner: true, now });
  assert.equal(owned.private.attention_notes[doc.attention[0].id], 'Owner: the owner runs the UAT on the installed build');
  assert.equal(state.ownerNext(owned.private.attention_notes[doc.attention[0].id]), 'the owner runs the UAT on the installed build');
  assert.equal(state.ownerNext('rerun CI'), null);
});

// G2 L1 on PR 1731, round 4: the owner-step text tells the controller to ack again with its own step when the
// owner's step still waits on something else. Before this, a second ack before the due time was a no-op, so the
// owner's step stayed stored. Now it replaces the step and the owner mark and keeps the due time.
test('red-first (G2 L1 on PR 1731, round 4): a second ack before the due time replaces the next step and keeps the due time', () => {
  const now = '2026-11-23T10:00:00.000Z';
  const at = hours => new Date(Date.parse(now) + hours * HOUR).toISOString();
  const id = state.findingId('reconcile', 'CHECKS_RED', 8, null, undefined);
  const doc = { attention: [{ id, source: 'reconcile', code: 'CHECKS_RED', issue: 8, head: null, state: 'new', first_seen: now, changed_at: now }], private: {} };
  const owned = state.answerFinding(doc, { id, state: 'acknowledged', next: 'the owner runs the UAT on the installed build', owner: true, due: at(20), now });
  const later = at(2);
  const own = state.answerFinding(owned, { id, state: 'acknowledged', next: 'wait for the release, then ask the owner', now: later });
  assert.ok(own, 'the second ack changes the finding');
  assert.equal(own.private.attention_notes[id], 'wait for the release, then ask the owner');
  assert.equal(state.ownerNext(own.private.attention_notes[id]), null, 'the owner mark is gone');
  assert.equal(own.attention[0].state, 'acknowledged');
  assert.equal(own.attention[0].due, at(20), 'the due time is kept');
  assert.equal(own.attention[0].changed_at, later);
  // The same step again changes nothing; a later due time is refused, so the promise is never lengthened,
  // and an earlier one is kept.
  assert.equal(state.answerFinding(own, { id, state: 'acknowledged', next: 'wait for the release, then ask the owner', now: at(3) }), null);
  assert.equal(state.answerFinding(own, { id, state: 'acknowledged', next: 'wait for the release, then ask the owner', due: at(22), now: at(3) }), null);
  assert.throws(() => state.answerFinding(own, { id, state: 'acknowledged', next: 'another step', due: at(24), now: at(3) }), /keeps that due time or an earlier one, never a later one/);
  assert.equal(state.answerFinding(own, { id, state: 'acknowledged', next: 'wait for the release, then ask the owner', due: at(10), now: at(3) }).attention[0].due, at(10));
  // Past its due time it is answered like a new one again, with a new due time.
  assert.equal(state.answerFinding(own, { id, state: 'acknowledged', next: 'another step', now: at(21) }).attention[0].due, at(45));
});

// G2 L1 on PR 1731, round 5: a restate stamps changed_at, and an ack stored before the 24-hour cap (due up
// to 72 hours out) counts until the earlier of its due and changed_at + 24 hours. Keeping the stored due
// let each restate move that time later (due t0+24h became t0+34h, then t0+57h). A restate stores the time
// it keeps, so restating never lengthens the promise.
test('red-first (G2 L1 on PR 1731, round 5): restating an ack stored with a 72-hour due never moves its due time later', () => {
  const t0 = '2026-11-23T10:00:00.000Z';
  const at = hours => new Date(Date.parse(t0) + hours * HOUR).toISOString();
  const id = state.findingId('reconcile', 'CHECKS_RED', 8, null, undefined);
  const doc = { attention: [{ id, source: 'reconcile', code: 'CHECKS_RED', issue: 8, head: null, state: 'acknowledged', first_seen: t0, changed_at: t0, due: at(72) }],
    private: { attention_notes: { [id]: 'wait for the owner' } } };
  const effective = entry => state.ackOverdue(entry, Date.parse(at(24)) - 1) ? 'early' : state.ackOverdue(entry, Date.parse(at(24))) ? at(24) : 'later';
  assert.equal(effective(doc.attention[0]), at(24), 'stored with a 72-hour due, it counts for 24 hours');
  const first = state.answerFinding(doc, { id, state: 'acknowledged', next: 'ask the owner after the release', now: at(10) });
  assert.equal(first.attention[0].due, at(24), 'the restate stores the due time it keeps');
  assert.equal(effective(first.attention[0]), at(24), 'still due at t0+24h, not t0+34h');
  const second = state.answerFinding(first, { id, state: 'acknowledged', next: 'chase the release', now: at(20) });
  assert.equal(effective(second.attention[0]), at(24), 'a second restate keeps it too');
});

test('N-9: netCallout: new under 4 h no, new at 4 h yes, acknowledged ahead no, past due yes (at once), catch-all under 24 h no', () => {
  const now = Date.parse('2026-11-23T12:00:00.000Z');
  const at = ms => new Date(ms).toISOString();
  const mk = (code, issue, fields) => ({ id: state.findingId('reconcile', code, issue, null), source: 'reconcile', code, issue, head: null, first_seen: at(now - 50 * HOUR), ...fields });
  const findings = [
    mk('POLISH_CAP', 1, { state: 'new', changed_at: at(now - 4 * HOUR + 60000) }),            // H2: 3 h 59 m
    mk('PAGE_SHAPE', 2, { state: 'new', changed_at: at(now - 4 * HOUR) }),              // H3: 4 h
    mk('ROWS_UNTICKED', 3, { state: 'acknowledged', changed_at: at(now - 10 * HOUR), due: at(now + HOUR) }),  // H4
    mk('READY_TO_CLOSE', 4, { state: 'acknowledged', changed_at: at(now - 20 * HOUR), due: at(now - 2 * HOUR) }), // H5
    mk('READY_TO_CLOSE', 5, { state: 'new', changed_at: at(now - 60000), due: at(now - HOUR) }),  // past due, stored new again by a pass
    mk('BODY_TOO_LARGE', 6, { state: 'new', changed_at: at(now - 23 * HOUR) }),                // H7: a catch-all member under 24 h (#1467 S4)
    mk('TASK_IDLE', 7, { state: 'resolved', changed_at: at(now - 30 * HOUR) }),                // closed: never
  ];
  const callout = state.netCallout(findings, at(now));
  assert.deepEqual(callout.entries.map(entry => [entry.ref, entry.code, entry.state, entry.hours]),
    [['#2', 'PAGE_SHAPE', 'new', 4], ['#4', 'READY_TO_CLOSE', 'overdue', 2], ['#5', 'READY_TO_CLOSE', 'overdue', 1]], 'oldest first');
  assert.equal(callout.count, 3);
  // H8: seven over 4 h: three oldest named, the count says the rest.
  const seven = [1, 2, 3, 4, 5, 6, 7].map(n => mk('TASK_IDLE', n, { state: 'new', changed_at: at(now - (4 + n) * HOUR) }));
  const many = state.netCallout(seven, now);
  assert.equal(many.count, 7);
  assert.deepEqual(many.oldest.map(entry => entry.ref), ['#7', '#6', '#5']);
  assert.deepEqual(state.netCallout(undefined, now), { count: 0, entries: [], oldest: [] }, 'no list, no callout');
});

test('N-10: attention prints the "Unanswered past their callout time" block and --json adds callout', () => {
  const fx = fixture([1, 2, 3, 4, 5].map(issue => ({ issue, createdAt: null })));
  const parent = fx.parent();
  const old = new Date(fx.github.clock - 6 * HOUR).toISOString();
  const attention = [1, 2, 3, 4, 5].map(issue => ({ id: state.findingId('reconcile', 'PAGE_SHAPE', issue, null), source: 'reconcile', code: 'PAGE_SHAPE', issue, head: null, state: 'new', first_seen: old, changed_at: old }));
  fx.store.mutate('parent', 421, { writer: controller, change: doc => ({ ...doc, attention }) });
  assert.ok(parent);
  const json = fx.run(['attention'], { writer: false });
  assert.equal(json.error, null, json.error?.message);
  assert.equal(json.result.callout.count, 5);
  assert.deepEqual(json.result.callout.entries.map(entry => entry.ref).sort(), ['#1', '#2', '#3', '#4', '#5'], 'same age: all five, tie broken by id');
  const text = fx.run(['attention'], { json: false, writer: false });
  assert.equal(text.error, null, text.error?.message);
  assert.match(text.result, /\nUnanswered past their callout time \(5\): answer each this turn\n- [0-9a-f]{12} PAGE_SHAPE #[1-5]: new for 6 h\n/);
});

test('N-2, N-3: OWNER_OK_CLOSE only for a merged task whose agent UAT passed with no gate open and every row ticked', () => {
  const fx = fixture([
    { issue: 10, body: ticked, doc: ownerOkDoc() },                                                   // R2
    { issue: 11, body: ticked, doc: ownerOkDoc({ gate: { role: 'G1', state: 'SUBMITTED', assignment: { id: 'g1-a', role: 'G1' } } }) }, // R3: gate open
    { issue: 12, body: unticked, doc: ownerOkDoc() },                                                 // an unchecked row: judged, not owner OK
    { issue: 13, body: '', doc: ownerOkDoc() },                                                       // no DONE WHEN heading
    { issue: 14, body: ticked, doc: ownerOkDoc({ agent: 'OWNER_ONLY' }) },                            // the owner must still test
  ]);
  for (const [n, pr] of [[10, 22], [11, 23], [12, 24], [13, 25], [14, 26]]) {
    fx.github.addPr(pr, { head: HEAD, merged: true, state: 'MERGED', body: `Refs #${n}` });
    fx.store.mutate('child', n, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, pr: { ...doc.pr, number: pr } }) });
  }
  fx.pass();
  const found = fx.open('OWNER_OK_CLOSE', 10);
  assert.ok(found, 'R2 raises OWNER_OK_CLOSE');
  assert.equal(found.head, HEAD, 'bound to the head the UAT ran at');
  for (const n of [11, 12, 13, 14]) assert.equal(fx.open('OWNER_OK_CLOSE', n), null, `#${n} raises none`);
  // Clears once the task closes.
  fx.github.issues.get(10).state = 'closed'; fx.github.issues.get(10).state_reason = 'completed'; fx.github.tick();
  fx.pass();
  assert.equal(fx.open('OWNER_OK_CLOSE', 10), null, 'resolved once the task is closed');
});

test('N-4: PAGE_SHAPE for a task opened before the shape check shipped: only one opened in the last 7 days with no Nearest child: line', () => {
  const fx0 = new FakeGitHub({ repository: 'acme/app' });
  const day = 24 * HOUR;
  const recent = new Date(fx0.clock - 2 * day).toISOString();
  const fx = fixture([
    { issue: 30, createdAt: recent },                                                     // R4
    { issue: 31, createdAt: new Date(fx0.clock - 8 * day).toISOString() },               // R5: older
    { issue: 32, createdAt: recent, body: 'Nearest child: #30, which covers the engine only.\n' },
    { issue: 33, createdAt: recent, state: 'closed' },
  ]);
  fx.pass();
  assert.ok(fx.open('PAGE_SHAPE', 30), 'R4 raises');
  for (const n of [31, 32, 33]) assert.equal(fx.open('PAGE_SHAPE', n), null, `#${n} raises none`);
  // A dispose with the reason holds; adding the line resolves it.
  fx.github.issues.get(30).body = 'Nearest child: #31, a different area.\n'; fx.github.tick();
  fx.pass();
  assert.equal(fx.open('PAGE_SHAPE', 30), null, 'resolved once the line is added');
});

test('N-6: POLISH_CAP: full at 8 rows, over cap above 8 or with two polish tasks open; dispose refused', () => {
  const rows = n => `## ROWS\n${Array.from({ length: n }, (_, i) => `- [ ] row ${i + 1}`).join('\n')}\n`;
  const one = fixture([{ issue: 40, title: 'Polish 9', body: rows(8) }, { issue: 41, title: 'Other task', body: rows(9) }]);
  one.pass();
  assert.ok(one.open('POLISH_CAP', 40), 'R7: full at 8 rows');
  assert.equal(one.open('POLISH_CAP', 41), null, 'a task not titled Polish is not counted');
  const id = one.open('POLISH_CAP', 40).id;
  const disposed = one.run(['dispose', '--finding', id, '--reason', 'later']);
  assert.equal(disposed.error?.code, 'FINDING_NO_DISPOSE');
  one.github.issues.get(40).body = rows(7); one.github.tick();
  one.pass();
  assert.equal(one.open('POLISH_CAP', 40), null, 'resolved under the cap');
  const two = fixture([{ issue: 42, title: 'Polish 10', body: rows(9) }, { issue: 43, title: 'Polish 11', body: rows(1) }]);
  two.pass();
  assert.ok(two.open('POLISH_CAP', 42), 'R8: over cap');
  assert.ok(two.open('POLISH_CAP', 43), 'R8: two open polish tasks flag each');
});

test('N-12: ROWS_UNTICKED no longer counts checkbox ticks: a PR merged before the rows line was asked for raises nothing, ticked or not', () => {
  const merged = doc => Object.assign(doc, { lifecycle: 'ACTIVE', pr: { ...doc.pr, number: 50 } });
  const fx = fixture([
    { issue: 51, body: unticked, doc: merged },
    { issue: 52, body: '## DONE WHEN\n- [x] done\n- [ ] still open\n', doc: doc => Object.assign(doc, { lifecycle: 'ACTIVE', pr: { ...doc.pr, number: 53 } }) },
    { issue: 54, body: '## DONE WHEN\nNo checkbox rows here.\n', doc: doc => Object.assign(doc, { lifecycle: 'ACTIVE', pr: { ...doc.pr, number: 55 } }) },
    { issue: 56, body: unticked },
  ]);
  for (const [pr, n] of [[50, 51], [53, 52], [55, 54]]) fx.github.addPr(pr, { head: HEAD, merged: true, state: 'MERGED', body: `Refs #${n}` });
  fx.pass();
  for (const n of [51, 52, 54, 56]) assert.equal(fx.open('ROWS_UNTICKED', n), null, `#${n} raises none: its PR merged before the rows line was asked for`);
});

// A task closed as completed (by a `Closes` merge, by hand or by the controller) while a row stayed
// unticked showed COMPLETED on the board with Progress 0/4: ROWS_UNTICKED reads open tasks only, and no
// close path checks the rows. The sweep reads every task page, however it closed, so it raises the gap.
test('N-13: CLOSED_ROWS_UNTICKED for a task closed as completed with a DONE WHEN or ROWS row unticked; ticking resolves it', () => {
  const done = doc => Object.assign(doc, { lifecycle: 'DONE', closed_by_sweep: true });
  const fx = fixture([
    { issue: 70, state: 'closed', body: unticked, doc: done },                                                    // nothing ticked
    { issue: 71, state: 'closed', body: `### ROWS\n- [x] P1 fixed\n- [ ] P2 left\n${ticked}`, doc: done },       // one ROWS row left
    { issue: 72, state: 'closed', body: `### ROWS\n- [x] P1 fixed\n- [x] P2 moved to #75\n${ticked}`, doc: done }, // moved rows are ticked with where they went
    { issue: 73, state: 'closed', body: unticked, doc: doc => Object.assign(doc, { lifecycle: 'RETIRED', closed_by_sweep: true }) }, // not planned
    { issue: 74, body: unticked },                                                                                 // open: the open-task codes cover it
  ]);
  for (const n of [70, 71, 72]) fx.github.issues.get(n).state_reason = 'completed';
  fx.github.issues.get(73).state_reason = 'not_planned';
  const report = fx.pass();
  const found = fx.open('CLOSED_ROWS_UNTICKED', 70);
  assert.ok(found, 'a completed close with no row ticked raises');
  assert.ok(fx.open('CLOSED_ROWS_UNTICKED', 71), 'one row left is enough');
  const detail = n => report.findings.find(entry => entry.code === 'CLOSED_ROWS_UNTICKED' && entry.issue === n)?.detail;
  assert.equal(detail(70), 'closed as completed with 2 of 2 DONE WHEN or ROWS checkbox row(s) unticked');
  assert.equal(detail(71), 'closed as completed with 1 of 4 DONE WHEN or ROWS checkbox row(s) unticked');
  for (const n of [72, 73, 74]) assert.equal(fx.open('CLOSED_ROWS_UNTICKED', n), null, `#${n} raises none`);
  assert.ok(state.NET_CODES.has('CLOSED_ROWS_UNTICKED'), 'in the stale-work net');
  assert.equal(fx.run(['dispose', '--finding', found.id, '--reason', 'old task']).error?.code, 'FINDING_NO_DISPOSE', 'never disposed: tick, move or reopen');
  fx.github.issues.get(70).body = ticked; fx.github.tick();
  fx.pass();
  assert.equal(fx.open('CLOSED_ROWS_UNTICKED', 70), null, 'resolved once every row is ticked');
  assert.ok(fx.open('CLOSED_ROWS_UNTICKED', 71), 'the other task stays raised');
  // A binding below the readers gate (no min_toolkit here) reopens nothing: older copies could not read
  // the reopen's intent on the parent.
  assert.equal(fx.github.issues.get(71).state, 'closed', 'below the readers gate the task stays closed');
});

// INT-TK421-1673: #1585 closed on PR 1915's `Closes` with a DONE WHEN row unticked, and only a finding
// said so. Once the binding's min_toolkit reaches the readers gate, the sweep reopens a task closed as
// completed with unticked rows, with one comment naming them (a task with rows set names its rows left);
// a task closed as not planned, one with every row ticked, and the comment of a reopen already made are
// left alone; a second close as completed reopens it again with one new comment. At most
// CHILD_REOPEN_PER_PASS tasks reopen in a pass. Red on cac1ca1: every task stayed closed.
test('N-14: the sweep reopens a task closed as completed with unticked rows, with one comment naming them', () => {
  const done = doc => Object.assign(doc, { lifecycle: 'DONE', closed_by_sweep: true });
  const page = '## DONE WHEN\n- [x] the first row\n- [ ] the second row @someone\n- [ ] the third row\n### ROWS\n- [ ] P1 a polish row\n';
  const withRows = doc => Object.assign(done(doc), { private: { ...doc.private, rows: { record: '9001', set_at: '2026-12-01T00:00:00.000Z', taken: null,
    items: [{ id: 1, slice: 'S1', text: 'the first row' }, { id: 2, slice: 'S2', text: 'the second row' }] } } });
  const fx = fixture([
    { issue: 80, state: 'closed', body: page, doc: done },
    { issue: 81, state: 'closed', body: unticked, doc: doc => Object.assign(doc, { lifecycle: 'RETIRED', closed_by_sweep: true }) },
    { issue: 82, state: 'closed', body: ticked, doc: done },
    { issue: 83, state: 'closed', body: '', doc: withRows },
  ], { minToolkit: require('../../skills/github-program-reconciler/scripts/programme-readers.cjs').CHILD_REOPEN_READERS_SINCE });
  for (const n of [80, 82, 83]) fx.github.issues.get(n).state_reason = 'completed';
  fx.github.issues.get(81).state_reason = 'not_planned';
  const closedAt = fx.github.issues.get(80).closed_at;
  fx.pass();
  const reopens = n => fx.github.commentsOf(n).filter(comment => comment.body.startsWith('<!-- toolkit-child-reopen:'));
  assert.equal(fx.github.issues.get(80).state, 'open', 'reopened');
  assert.equal(fx.github.issues.get(83).state, 'open', 'a task with rows set is reopened too');
  for (const n of [81, 82]) assert.equal(fx.github.issues.get(n).state, 'closed', `#${n} stays closed`);
  assert.equal(reopens(80).length, 1);
  // The polish row under ROWS is not listed: it has no id a Rows line can settle, so it reopens nothing (N-15).
  assert.equal(reopens(80)[0].body, [`<!-- toolkit-child-reopen:80:${closedAt} -->`,
    'Reopened by the programme sweep: this task closed as completed with rows still unticked.', '',
    '- DONE WHEN row 2: the second row (at)someone', '- DONE WHEN row 3: the third row', '',
    'Tick each row its merged pull requests delivered, or tick a row that moved with where it went (moved to #n); close the task as not planned only if the rest is dropped. Until every row is done, pull requests for it say `Refs #80`, not `Closes`.'].join('\n'));
  // A task with rows set lists its rows left as the pass works them out from GitHub (none delivered here).
  assert.match(reopens(83)[0].body, /\n- Row 1 \(S1\): the first row\n- Row 2 \(S2\): the second row\n\nSettle each row with a Rows line/);
  // The next pass leaves the open task alone: no second comment.
  fx.pass();
  assert.equal(reopens(80).length, 1, 'one comment per close');
  // Closed as completed again with the rows still open: reopened again, with one new comment.
  Object.assign(fx.github.issues.get(80), { state: 'closed', state_reason: 'completed', closed_at: fx.github.tick() });
  fx.github.tick();
  fx.pass();
  assert.equal(fx.github.issues.get(80).state, 'open');
  assert.equal(reopens(80).length, 2);
  // A pass stopped after its notice and before the reopen: the next one reopens with no second notice.
  const again = fx.github.tick();
  Object.assign(fx.github.issues.get(80), { state: 'closed', state_reason: 'completed', closed_at: again });
  fx.github.addComment(80, { body: `<!-- toolkit-child-reopen:80:${again} -->\nReopened by the programme sweep: (notice posted before a stop)` });
  fx.pass();
  assert.equal(fx.github.issues.get(80).state, 'open');
  assert.equal(reopens(80).length, 3, 'the notice already posted for this close is not posted again');
});

test('N-14b: at most CHILD_REOPEN_PER_PASS tasks reopen in one pass; the rest reopen in the next', () => {
  const done = doc => Object.assign(doc, { lifecycle: 'DONE', closed_by_sweep: true });
  const issues = Array.from({ length: state.CHILD_REOPEN_PER_PASS + 1 }, (_, i) => 90 + i);
  const fx = fixture(issues.map(issue => ({ issue, state: 'closed', body: unticked, doc: done })), { minToolkit: require('../../skills/github-program-reconciler/scripts/programme-readers.cjs').CHILD_REOPEN_READERS_SINCE });
  for (const n of issues) fx.github.issues.get(n).state_reason = 'completed';
  fx.pass();
  assert.equal(issues.filter(n => fx.github.issues.get(n).state === 'open').length, state.CHILD_REOPEN_PER_PASS);
  fx.pass();
  assert.equal(issues.filter(n => fx.github.issues.get(n).state === 'open').length, issues.length);
});

// PR 2177 G2 L4: on a numbered page an unticked row added by hand has no number, and the public reopen comment
// said "DONE WHEN row null" for it. Red on ae5e126 with the notice's old line: the comment named row null.
test('PR 2177 G2 L4: the reopen comment names a row with no number in words, never as row null', () => {
  const done = doc => Object.assign(doc, { lifecycle: 'DONE', closed_by_sweep: true });
  const page = '## DONE WHEN\n<!-- programme-rows last=2 -->\n\n- [x] **1.** the first row\n- [ ] **2.** the second row\n- [ ] a row added by hand\n';
  const fx = fixture([{ issue: 94, state: 'closed', body: page, doc: done }], { minToolkit: require('../../skills/github-program-reconciler/scripts/programme-readers.cjs').CHILD_REOPEN_READERS_SINCE });
  fx.github.issues.get(94).state_reason = 'completed';
  fx.pass();
  const [notice] = fx.github.commentsOf(94).filter(comment => comment.body.startsWith('<!-- toolkit-child-reopen:'));
  assert.equal(fx.github.issues.get(94).state, 'open');
  assert.doesNotMatch(notice.body, /null/);
  assert.match(notice.body, /\n- DONE WHEN row 2: the second row\n- DONE WHEN row with no number of its own: a row added by hand\n/);
});

// PR 1935 G2 M1: the closing check and the reopen read the same rows. A task's last slice says `Closes #n`
// with `Rows: k`; the closing check lets it through, GitHub closes the task on the merge with row k still
// unticked (rows on a task without rows set are ticked by hand after the merge), and the sweep must not
// reopen it: a row a merged PR's Rows line settles whole is settled for the reopen too. A row a merged PR
// settled only `(part)`, or took back `(undo)`, still reopens the task. Checkbox rows under a ROWS heading
// (polish rows) are outside both: the closing check does not count them and they reopen nothing (the
// CLOSED_ROWS_UNTICKED finding still names them). Red on dcca663: #84 reopened.
test('N-15: a task closed by its last-row PR stays closed; the closing check agrees with the reopen', () => {
  const { IssueClosureGuard } = require('../../skills/github-program-reconciler/scripts/issue-closure.cjs');
  const { closureRows } = require('../../skills/github-program-reconciler/scripts/programme-rows.cjs');
  const done = doc => Object.assign(doc, { lifecycle: 'DONE', closed_by_sweep: true });
  const page = '## WHY\n\nText.\n\n## DONE WHEN\n- [x] the first row\n- [ ] the second row\n';
  const polish = '## DONE WHEN\n- [x] the first row\n- [x] the second row\n### ROWS\n- [ ] P1 a polish row\n';
  const fx = fixture([
    { issue: 84, body: page, doc: done }, { issue: 85, body: page, doc: done }, { issue: 86, body: page, doc: done }, { issue: 87, body: polish, doc: done }, { issue: 88, body: page, doc: done },
  ], { minToolkit: require('../../skills/github-program-reconciler/scripts/programme-readers.cjs').CHILD_REOPEN_READERS_SINCE });
  const lastSlice = number => `The last slice.\n\nUAT: NOT_REQUIRED (internal)\n\nBump: patch\n\nRows: 2\n\nCloses #${number}\n`;
  // The closing check on each PR's own texts, while the task is still open, as the hooks and the CI job run it.
  const check = (number, body) => new IssueClosureGuard({ repository: 'acme/app', rows: closureRows, transport: fx.github }).checkTexts(['Slice', body], undefined, { sources: ['title', 'body'] });
  assert.equal(check(84, lastSlice(84)).status, 'allowed', 'the last-row PR passes the closing check');
  assert.equal(check(85, lastSlice(85).replace('Rows: 2', 'Rows: 2 (part)')).status, 'refused', 'a part of the last row does not');
  assert.equal(check(87, 'Polish.\n\nRows: none\n\nCloses #87\n').status, 'allowed', 'rows under a ROWS heading are outside the closing check');
  // Each merges and GitHub closes its task as completed with row 2 (or the polish row) still unticked.
  fx.github.addPr(500, { head: 'a'.repeat(40), merged: true, state: 'MERGED', body: lastSlice(84) });
  fx.github.addPr(501, { head: 'b'.repeat(40), merged: true, state: 'MERGED', body: lastSlice(85).replace('Rows: 2', 'Rows: 2 (part)').replace('Closes', 'Refs') });
  fx.github.addPr(502, { head: 'c'.repeat(40), merged: true, state: 'MERGED', body: lastSlice(86).replace('Closes', 'Refs') });
  fx.github.addPr(503, { head: 'd'.repeat(40), merged: true, state: 'MERGED', body: `Undo.\n\nRows: 2 (undo)\n\nRefs #86\n` });
  fx.github.addPr(504, { head: 'e'.repeat(40), merged: true, state: 'MERGED', body: 'Polish.\n\nRows: none\n\nCloses #87\n' });
  // #88: its PR's body names row 1, the row's place before a row was added above it; a record comment
  // naming the PR gives its rows as the page numbers them now, and the reopen reads the record.
  fx.github.addPr(505, { head: 'f'.repeat(40), merged: true, state: 'MERGED', body: lastSlice(88).replace('Rows: 2', 'Rows: 1') });
  fx.github.addComment(88, { body: 'Task 88 rows\n---\nINT-TK421-9: PR #505 built the row now at 2; a row was added above it.\n\nRows: 2' });
  for (const [issue, prs] of [[84, [500]], [85, [501]], [86, [502, 503]], [87, [504]], [88, [505]]]) {
    fx.github.issuePrLinks.set(issue, { timeline: prs });
    Object.assign(fx.github.issues.get(issue), { state: 'closed', state_reason: 'completed', closed_at: fx.github.tick() });
  }
  fx.github.tick();
  fx.pass();
  const reopens = n => fx.github.commentsOf(n).filter(comment => comment.body.startsWith('<!-- toolkit-child-reopen:'));
  assert.equal(fx.github.issues.get(84).state, 'closed', 'the task its last-row PR finished stays closed');
  assert.equal(reopens(84).length, 0);
  assert.ok(fx.open('CLOSED_ROWS_UNTICKED', 84), 'the finding still asks for the row to be ticked');
  assert.equal(fx.github.issues.get(85).state, 'open', 'a row settled only in part reopens the task');
  assert.match(reopens(85)[0].body, /\n- DONE WHEN row 2: the second row\n/);
  assert.equal(fx.github.issues.get(86).state, 'open', 'a row a later merged PR took back reopens the task');
  assert.equal(fx.github.issues.get(87).state, 'closed', 'polish rows under a ROWS heading reopen nothing');
  assert.equal(reopens(87).length, 0);
  assert.ok(fx.open('CLOSED_ROWS_UNTICKED', 87), 'the finding still names the polish row');
  assert.equal(fx.github.issues.get(88).state, 'closed', 'a record naming the PR settles the row its body numbered before the move');
  assert.equal(reopens(88).length, 0);
});

// PR 1935 G2 L7 (probes R10, R11): the reopen read the records only when the PR bodies alone left a row
// open, so a newer record naming a merged PR was skipped exactly when it changes the answer. Records are
// now read whenever a merged PR names the task. Red on 2f3576b: #90 and #92 stayed closed with no notice.
test('PR 1935 G2 L7: a newer record naming a merged PR counts even when the PR bodies alone settle every open row', () => {
  const done = doc => Object.assign(doc, { lifecycle: 'DONE', closed_by_sweep: true });
  const fx = fixture([
    // R10: row 2 was added above the row PR 519 built (now row 3, ticked); its body still says Rows: 2.
    { issue: 90, body: '## DONE WHEN\n- [x] the first row\n- [ ] the added row\n- [x] the row PR 519 built\n', doc: done },
    // Control (R10b): the same record when the bodies leave a row open.
    { issue: 91, body: '## DONE WHEN\n- [x] the first row\n- [ ] the added row\n- [ ] the row PR 520 built\n', doc: done },
    // R11: a newer record cuts PR 521's claim to a part of row 2.
    { issue: 92, body: '## WHY\n\nText.\n\n## DONE WHEN\n- [x] the first row\n- [ ] the second row\n', doc: done },
    // Control: no record; the last-row PR's body settles row 2.
    { issue: 93, body: '## WHY\n\nText.\n\n## DONE WHEN\n- [x] the first row\n- [ ] the second row\n', doc: done },
  ], { minToolkit: require('../../skills/github-program-reconciler/scripts/programme-readers.cjs').CHILD_REOPEN_READERS_SINCE });
  fx.github.addPr(519, { head: '6'.repeat(40), merged: true, state: 'MERGED', body: 'Slice.\n\nRows: 2\n\nRefs #90\n' });
  fx.github.addComment(90, { body: 'Task 90 rows\n---\nINT-TK421-9: PR #519 built the row now at 3; a row was added above it.\n\nRows: 3' });
  fx.github.addPr(520, { head: '7'.repeat(40), merged: true, state: 'MERGED', body: 'Slice.\n\nRows: 2\n\nRefs #91\n' });
  fx.github.addComment(91, { body: 'Task 91 rows\n---\nINT-TK421-9: PR #520 built the row now at 3; a row was added above it.\n\nRows: 3' });
  fx.github.addPr(521, { head: '8'.repeat(40), merged: true, state: 'MERGED', body: 'Last.\n\nRows: 2\n\nCloses #92\n' });
  fx.github.addComment(92, { body: 'Task 92 rows\n---\nINT-TK421-9: PR #521 did not deliver row 2 after all.\n\nRows: 2 (part)' });
  fx.github.addPr(522, { head: '9'.repeat(40), merged: true, state: 'MERGED', body: 'Last.\n\nRows: 2\n\nCloses #93\n' });
  for (const [issue, prs] of [[90, [519]], [91, [520]], [92, [521]], [93, [522]]]) {
    fx.github.issuePrLinks.set(issue, { timeline: prs });
    Object.assign(fx.github.issues.get(issue), { state: 'closed', state_reason: 'completed', closed_at: fx.github.tick() });
  }
  fx.github.tick();
  fx.pass();
  const reopens = n => fx.github.commentsOf(n).filter(comment => comment.body.startsWith('<!-- toolkit-child-reopen:'));
  for (const issue of [90, 91]) {
    assert.equal(fx.github.issues.get(issue).state, 'open', `#${issue}: the record moves the PR's row to 3, so the added row 2 is left`);
    assert.equal(reopens(issue).length, 1);
    assert.match(reopens(issue)[0].body, /\n- DONE WHEN row 2: the added row\n/);
    assert.doesNotMatch(reopens(issue)[0].body, /row 3/, `#${issue}: the PR settled row 3`);
  }
  assert.equal(fx.github.issues.get(92).state, 'open', 'a newer record cutting the claim to a part leaves row 2 open');
  assert.match(reopens(92)[0].body, /\n- DONE WHEN row 2: the second row\n/);
  assert.equal(fx.github.issues.get(93).state, 'closed', 'with no record, the last-row PR body settles the row');
  assert.equal(reopens(93).length, 0);
  assert.ok(fx.open('CLOSED_ROWS_UNTICKED', 93), 'the finding still asks for the row to be ticked');
});

test('N-7: BODY_OVER_BUDGET only at 5 per cent over the budget', () => {
  assert.equal(state.pageBudgetFinding(7, 'x'.repeat(4199), state.PAGE_BUDGETS.child), null, 'R9: 4,199 raises nothing');
  const r10 = state.pageBudgetFinding(7, 'x'.repeat(4200), state.PAGE_BUDGETS.child);
  assert.equal(r10.code, 'BODY_OVER_BUDGET', 'R10: 4,200 raises');
  assert.equal(r10.diagnostics.threshold, 4000, 'the reduction still aims under the budget itself');
  assert.equal(r10.diagnostics.required_reduction, 201);
  assert.equal(state.pageBudgetFinding(1, 'x'.repeat(10499), state.PAGE_BUDGETS.parent), null);
  assert.ok(state.pageBudgetFinding(1, 'x'.repeat(10500), state.PAGE_BUDGETS.parent));
  assert.equal(state.pageBudgetFinding(2, 'x'.repeat(3149), state.PAGE_BUDGETS.pr), null);
  assert.ok(state.pageBudgetFinding(2, 'x'.repeat(3150), state.PAGE_BUDGETS.pr));
  assert.equal(state.pageBudgetFinding(3, 'x'.repeat(4001), state.PAGE_BUDGETS.child), null, 'a page a few characters over raises nothing (today 4,001 raised)');
});

test('N-8: CLOSED_WITHOUT_ACCEPTANCE is not raised for a completed close with its closing story after the close', () => {
  const done = doc => Object.assign(doc, { lifecycle: 'DONE', closed_by_sweep: true });
  const fx = fixture([{ issue: 60, state: 'closed', doc: done }, { issue: 61, state: 'closed', doc: done }, { issue: 62, state: 'closed', doc: done }]);
  for (const n of [60, 61, 62]) fx.github.issues.get(n).state_reason = 'completed';
  fx.github.addComment(60, { body: 'What shipped and why.\n\n<!-- toolkit-closing kind=story -->' });           // R11
  fx.github.addComment(62, { body: 'An early story.\n\n<!-- toolkit-closing kind=story -->', createdAt: '2026-01-01T00:00:00Z' }); // before the close
  fx.pass();
  assert.equal(fx.open('CLOSED_WITHOUT_ACCEPTANCE', 60), null, 'R11: the story after the close settles it');
  assert.ok(fx.open('CLOSED_WITHOUT_ACCEPTANCE', 61), 'R12: no story, raised as today');
  assert.ok(fx.open('CLOSED_WITHOUT_ACCEPTANCE', 62), 'a story from before the close does not count');
});

test('N-11: validateAttention accepts the new codes and still refuses kind on other codes', () => {
  const now = '2026-11-23T10:00:00.000Z';
  const parent = state.newParent({ repository: 'acme/app', parentIssue: 421, outcomes: [{ issue: 5, class: 'COMMITTED', parent: 421, order: 1 }] });
  const entry = (code, extra = {}) => ({ id: state.findingId('reconcile', code, 5, extra.head || null, extra.kind || null), source: 'reconcile', code, issue: 5, head: null, state: 'new', first_seen: now, changed_at: now, ...extra });
  for (const code of ['PAGE_SHAPE', 'POLISH_CAP', 'ROWS_UNTICKED', 'CLOSED_ROWS_UNTICKED']) assert.doesNotThrow(() => state.assertValid('parent', { ...parent, attention: [entry(code)] }), code);
  assert.doesNotThrow(() => state.assertValid('parent', { ...parent, attention: [entry('OWNER_OK_CLOSE', { head: HEAD })] }), 'OWNER_OK_CLOSE is head-bound');
  assert.throws(() => state.assertValid('parent', { ...parent, attention: [entry('POLISH_CAP', { kind: 'issue' })] }), /kind belongs to a closing finding/);
});

// #1467 row 26 (seen 4 Dec 2026: 87 of 134 due findings were about closed tasks or merged PRs and each
// needed a hand dispose). A finding about finished work clears by itself on the next pass.
test('red-first (#1467): findings about a closed task or a merged or closed PR clear by themselves', () => {
  const SIZE = state.bodySizeDiagnostics('x'.repeat(4500), 4000);
  const fx = fixture([{ issue: 30 }, { issue: 31, state: 'closed' }]);
  fx.github.issues.get(31).state_reason = 'completed';
  fx.github.addPr(900, { head: HEAD, merged: true, state: 'MERGED', body: 'Refs #30' });
  fx.github.addPr(901, { head: 'd'.repeat(40), state: 'CLOSED', body: 'Refs #30' });
  fx.github.addPr(902, { head: 'e'.repeat(40), state: 'OPEN', body: 'Refs #30' });
  const now = new Date(fx.github.clock).toISOString();
  const seed = (code, issue, extra = {}) => ({ id: state.findingId('reconcile', code, issue), source: 'reconcile', code, issue, head: null, state: 'new', first_seen: now, changed_at: now, ...extra });
  fx.store.mutate('parent', 421, { writer: controller, change: doc => ({ ...doc, attention: [
    seed('CHILD_ADDED', 31), seed('STALE_ASSIGNMENT', 31), seed('JOURNAL_ERROR', 31), seed('BODY_OVER_BUDGET', 31, { diagnostics: SIZE }),
    seed('BODY_OVER_BUDGET', 900, { diagnostics: SIZE }), seed('BODY_OVER_BUDGET', 901, { diagnostics: SIZE }),
    // Unfinished work keeps its findings.
    seed('CHILD_ADDED', 30), seed('STALE_ASSIGNMENT', 30),
  ] }) });
  // A closed task still holding a live gate: its journal error would otherwise wait on the gate.
  fx.store.mutate('child', 31, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, lifecycle: 'DONE', gate: { ...doc.gate, role: 'G1', state: 'ASSIGNED', assignment: { id: 'g1-31', role: 'G1' } } }) });
  // A pass that is not complete (a single-task pass of the open task, as most sweeps are not complete
  // either) clears them: the merged and closed PRs' pages are read for it.
  const ran = fx.run(['reconcile', '--issue', '30', '--apply']);
  assert.equal(ran.error, null, ran.error?.message);
  const finished = ['CHILD_ADDED', 'STALE_ASSIGNMENT', 'JOURNAL_ERROR', 'BODY_OVER_BUDGET'];
  const left = issue => fx.codes(issue).filter(code => finished.includes(code));
  assert.deepEqual([left(31), left(900), left(901)], [[], [], []], 'the closed task, the merged PR and the closed PR keep none of them');
  assert.deepEqual(left(30), ['CHILD_ADDED', 'STALE_ASSIGNMENT'], 'the open task keeps its findings');
  // A closed task's page over its budget is not raised again by a full pass.
  fx.github.issues.get(31).body = 'x'.repeat(4500); fx.github.tick();
  fx.pass();
  assert.deepEqual(left(31), [], 'a closed task page over its budget is not raised');
});

// #1467 row 27 (seen 4 Dec 2026 on ten open tasks, raised for up to 16 days): a task's PR merged while
// DONE WHEN rows are still open is one slice of more to come, not a state conflict.
test('red-first (#1467): a merged slice of an open task with rows still open is no CHILD_STATE_CONFLICT', () => {
  const fx = fixture([
    { issue: 40, body: '## DONE WHEN\n- [x] the first row\n- [ ] the second row\n' }, // rows still open: no conflict
    { issue: 41, body: ticked },                                                        // every row done: conflict stays
    { issue: 42, body: unticked, doc: doc => Object.assign(doc, { lifecycle: 'DONE' }) }, // document versus issue: stays
  ]);
  for (const [n, pr] of [[40, 50], [41, 51]]) {
    fx.github.addPr(pr, { head: HEAD, merged: true, state: 'MERGED', body: `Refs #${n}` });
    fx.store.mutate('child', n, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, lifecycle: 'ACTIVE', pr: { ...doc.pr, number: pr } }) });
  }
  fx.pass();
  assert.equal(fx.open('CHILD_STATE_CONFLICT', 40), null, 'a merged slice with rows still open raises none');
  assert.ok(fx.open('CHILD_STATE_CONFLICT', 41), 'a merged PR with every row done and no accepted completion stays');
  assert.ok(fx.open('CHILD_STATE_CONFLICT', 42), 'a DONE document on an open issue stays');
  // Once the last row is ticked with no accepted completion, the conflict is raised.
  fx.github.issues.get(40).body = ticked; fx.github.tick();
  fx.pass();
  assert.ok(fx.open('CHILD_STATE_CONFLICT', 40), 'raised once every row is done');
});
