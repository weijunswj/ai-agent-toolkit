'use strict';

// Freeze at close (#1599 slice 9, the #1540 plan 5.6, matrix F1 to F3, F6, F18 and L11). A day after a
// task closes, once nothing can still need its page open and every Toolkit that may run here reads
// frozen pages (min_toolkit in the binding), the sweep writes the page whole: hand-written text byte for
// byte, PATH and the rows table as plain text, then RECORD and the mark. The present page is saved first.
// A block with no finding of its own raises FREEZE_HELD a day after the close.
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
const freeze = () => require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-freeze.cjs'));
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');

const controller = { session: 'controller-1', prefix: 'INT-TK421-' };
const HOUR = 3600000;
const PAGE = '# TASK\n\n## WHY\n\n### PROBLEM\n\nPages drift.\n\n### FIX\n\nFreeze them.\n\n### IF WE SKIP\n\nNothing holds.\n\n## DONE WHEN\n\n- [x] Freeze at close\n\nNearest child: none, a new area.\n\n## Notes\n\nHand notes kept byte for byte.\n';
const STORY = '<!-- toolkit-closing kind=story -->';

// `sibling` adds an open task #32, so the parent stays open after #30 closes.
function fixture({ sibling = false, minToolkit = '3.9.0', readers = '3.9.0', story = `${STORY}\nPlan in short: one frozen page per closed task.\n\nIt shipped.` } = {}) {
  const repository = 'acme/app';
  const github = new FakeGitHub({ repository, store: 'acme/state-store' });
  const binding = state.validateBinding({
    schema: state.SCHEMA.bindingV2, repository, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }], ...(minToolkit ? { min_toolkit: minToolkit } : {}),
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${repository}/` }, required_checks: ['validate'],
  });
  const catalogue = [{ issue: 30, class: 'COMMITTED', parent: 421, order: 1 }, ...(sibling ? [{ issue: 32, class: 'COMMITTED', parent: 421, order: 2 }] : [])];
  github.addIssue(421, { body: '## CURRENT\n' });
  for (const outcome of catalogue) github.addIssue(outcome.issue, { parent: 421, body: PAGE });
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => new Date(github.clock).toISOString(), toolkitVersion: '3.9.0' });
  store.write('parent', 421, state.claimDocument(state.newParent({ repository, parentIssue: 421, outcomes: catalogue }), controller, {}), { sha: null, previous: null });
  for (const outcome of catalogue) store.write('child', outcome.issue, { ...state.newChild({ repository, outcome }), lifecycle: 'ACTIVE' }, { sha: null, previous: null });
  const fx = { github, store, binding };
  fx.page = () => github.issues.get(30).body;
  fx.child = () => store.read('child', 30).doc;
  fx.reconciler = (pass = null) => new state.Reconciler({ store, reader: new state.ProgrammeGraphReader({ transport: github, repository }), mutator: new state.GitHubMutator({ transport: github, repository }),
    binding: fx.binding, writer: state.refreshWriter(store.read('parent', 421).doc), toolkitVersion: '3.9.0', refreshFacts: true, now: () => new Date(github.clock).toISOString(), frozenReadersSince: readers, pass });
  fx.pass = (pass = null) => fx.reconciler(pass).run({ apply: true });
  // Closed as completed with its story; its lifecycle is DONE.
  fx.close = number => {
    Object.assign(github.issues.get(number), { state: 'closed', state_reason: 'completed', closed_at: new Date(github.clock).toISOString() });
    const { doc, sha } = store.read('child', number);
    store.write('child', number, { ...doc, lifecycle: 'DONE', completed_at: new Date(github.clock).toISOString() }, { sha, previous: doc });
    if (story) github.addComment(number, { body: story });
  };
  // Drawn while open, then #30 closes.
  fx.pass();
  fx.drawn = fx.page();
  fx.close(30);
  fx.later = hours => { github.clock += hours * HOUR; };
  fx.parentOf = number => github.issues.get(number).parent || null;
  fx.frozen = number => Boolean(freeze().markOf(github.issues.get(number).body));
  return fx;
}

test('red-first F1, F2: under a day nothing is frozen; a day after the close the page is frozen whole, saved first, with RECORD and the mark', () => {
  const fx = fixture();
  fx.pass();
  assert.equal(freeze().markOf(fx.page()), null, 'under 24 hours it waits');
  fx.later(25);
  // With governance on, the finished task is unlinked from its parent first: a planned unlink holds the freeze.
  fx.pass();
  const before = fx.page();
  fx.pass();
  const page = fx.page();
  const mark = freeze().markOf(page);
  assert.ok(mark && mark.intact && mark.task === 30, 'the mark is on the last line, over the text it was written with');
  assert.ok(fx.github.calls.some(call => call.method === 'PUT' && call.path.includes(`page-copies/issue-30/${state.sha256(before)}`)), 'the page as it was is saved first');
  assert.match(page, /^# PATH\n\n#421 > #30\n/, 'PATH as plain text at the top');
  assert.doesNotMatch(page, /AI-AGENT-TOOLKIT/, 'no generated block is left');
  for (const kept of ['Pages drift.', 'Freeze them.', '- [x] Freeze at close', 'Nearest child: none, a new area.', '## Notes\n\nHand notes kept byte for byte.']) assert.ok(page.includes(kept), kept);
  assert.match(page, /^# RECORD$[\s\S]*^## PLAN IN SHORT\n\none frozen page per closed task\.$[\s\S]*^## CLOSING STORY\n\n> Plan in short: one frozen page per closed task\.\n>\n> It shipped\.$/m);
  fx.pass();
  assert.equal(fx.child().private.frozen?.sha, mark.sha, 'the next pass records the mark in the state');
  const calls = fx.github.calls.filter(call => call.method === 'PATCH' && /issues\/30$/.test(call.path)).length;
  fx.pass();
  assert.equal(fx.github.calls.filter(call => call.method === 'PATCH' && /issues\/30$/.test(call.path)).length, calls, 'never written again while closed');
});

test('red-first: an edit that lands at the moment a page is frozen stays on it, and the next pass freezes the page with it', () => {
  const fx = fixture();
  fx.pass();
  fx.later(25);
  fx.pass();
  let met = 0;
  fx.github.intercept(call => {
    if (met || call.method !== 'PATCH' || !/issues\/30$/.test(call.path)) return;
    met += 1;
    fx.github.issues.get(30).body += '\nA note a person added at that moment.\n';
  });
  const held = fx.pass();
  assert.equal(met, 1);
  assert.match(fx.page(), /A note a person added at that moment\./);
  assert.ok(held.holds.some(hold => hold.code === 'BODY_MOVED'), JSON.stringify(held.holds));
  assert.equal(fx.frozen(30), false);
  fx.pass();
  assert.equal(fx.frozen(30), true);
  assert.match(fx.page(), /A note a person added at that moment\./);
});

test('nothing is frozen until every Toolkit that may run here reads frozen pages, and that block raises nothing', () => {
  for (const setting of [{ minToolkit: null }, { readers: null }, { minToolkit: '3.8.0' }]) {
    const fx = fixture(setting);
    fx.later(25);
    const report = fx.pass();
    assert.equal(freeze().markOf(fx.page()), null, JSON.stringify(setting));
    assert.equal(report.findings.some(entry => entry.code === 'FREEZE_HELD'), false, JSON.stringify(setting));
  }
  assert.equal(freeze().FROZEN_READERS_SINCE, '3.219.0', 'the first release that reads frozen pages (slice 8)');
});

test('F3: a day after the close, a block with no finding of its own raises FREEZE_HELD naming it; a story without its plan in short is one', () => {
  const fx = fixture({ story: `${STORY}\nIt shipped, with no short plan.` });
  fx.later(25);
  const held = fx.pass().findings.find(entry => entry.code === 'FREEZE_HELD' && entry.issue === 30);
  assert.ok(held);
  assert.equal(held.fact_at, fx.github.issues.get(30).closed_at, 'a new close brings back an answer to it');
  assert.match(held.detail, /no `Plan in short:` paragraph/);
  assert.equal(freeze().markOf(fx.page()), null);
});

test('F3: with no closing story at all the closing-comment finding speaks, not FREEZE_HELD', () => {
  const fx = fixture({ story: null });
  fx.later(25);
  const report = fx.pass();
  assert.equal(report.findings.some(entry => entry.code === 'FREEZE_HELD'), false);
  assert.equal(freeze().markOf(fx.page()), null);
});

test('F6, F18: a page reopened after its freeze is thawed with the same hand-written words it had', () => {
  const fx = fixture();
  fx.later(25);
  // The first pass after the close still writes the closed facts to the state (a pending effect on the
  // task) and completes the parent, the next unlinks the finished task, and the freeze comes after both.
  fx.pass();
  fx.pass();
  fx.pass();
  assert.ok(freeze().markOf(fx.page()));
  Object.assign(fx.github.issues.get(30), { state: 'open', state_reason: null });
  const { doc, sha } = fx.store.read('child', 30);
  fx.store.write('child', 30, { ...doc, lifecycle: 'ACTIVE' }, { sha, previous: doc });
  fx.pass();
  const hand = body => require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-page-layout.cjs')).withoutBlocks(body);
  assert.equal(hand(fx.page()), hand(fx.drawn), 'the hand-written text is as it was before the freeze');
});

test('L11: a page that would be 65,000 characters or more is held, nothing cut', () => {
  const big = freeze().renderFrozen({ task: 30, chain: [421, 30], page: `# TASK\n\n${'x'.repeat(65000)}\n`, record: {} });
  assert.match(big.refused, /at or over 65000/);
  assert.ok(freeze().renderFrozen({ task: 30, chain: [421, 30], page: '# TASK\n\nSmall.\n', record: {} }).body);
});

test('R2-L8: a later story from an account that cannot write here is not the closing story quoted in the frozen page', () => {
  const fx = fixture();
  fx.github.addComment(30, { body: `${STORY}\nPlan in short: something else.\n\nA story from outside.`, association: 'NONE' });
  fx.later(25);
  fx.pass(); // the new comment redraws a block first; the freeze waits for that pass
  fx.pass(); // and for the finished task's unlink
  fx.pass();
  const page = fx.page();
  assert.ok(freeze().markOf(page), 'frozen from the writer\'s story');
  assert.match(page, /^## PLAN IN SHORT\n\none frozen page per closed task\.$/m);
  assert.doesNotMatch(page, /A story from outside|something else/);
});

// A frozen task is never planned again, so one frozen while still under its parent would stay there for
// good, holding one of GitHub's 100 sub-issue places. With governance on it is unlinked first.
const UNLINK = /issues\/421\/sub_issue$/;
const BAD_GATEWAY = { status: 502, json: { message: 'Bad gateway' } };

test('B3: an unlink that fails twice holds the freeze until it lands; the task is never frozen under its parent', () => {
  const fx = fixture({ sibling: true });
  fx.later(25);
  let pass = 0;
  fx.github.intercept(call => ((pass === 1 || pass === 2) && call.method === 'DELETE' && UNLINK.test(call.path) ? BAD_GATEWAY : undefined));
  for (pass = 1; pass <= 6; pass += 1) {
    fx.pass();
    assert.ok(!(fx.frozen(30) && fx.parentOf(30) === 421), `pass ${pass}: #30 frozen while still under #421`);
  }
  assert.equal(fx.parentOf(30), null, 'unlinked once GitHub answers');
  assert.ok(fx.frozen(30), 'then frozen');
});

test('E: a pass that runs out of time after its first write leaves the unlink to the next pass, never a freeze under the parent', () => {
  const fx = fixture({ sibling: true });
  fx.later(25);
  let pass = 0, elapsed = 0;
  fx.github.intercept(call => {
    if (pass === 1 && call.method === 'DELETE' && UNLINK.test(call.path)) return BAD_GATEWAY;
    // Pass 2 reaches its time limit right after its first write to the repository.
    if (pass === 2 && call.method !== 'GET' && call.path.startsWith('repos/acme/app/')) elapsed = 3600000;
    return undefined;
  });
  for (pass = 1; pass <= 6; pass += 1) {
    elapsed = 0;
    const start = Date.now();
    fx.pass(new state.RefreshBudget({ nowMs: () => start + elapsed }));
    assert.ok(!(fx.frozen(30) && fx.parentOf(30) === 421), `pass ${pass}: #30 frozen while still under #421`);
  }
  assert.equal(fx.parentOf(30), null);
  assert.ok(fx.frozen(30));
});

// G2 round 2 L2 (probe G): a finished task with open work under it (a native sub-issue still open) is not
// unlinked yet, and the freeze did not wait for that, so it froze under its parent and, never planned
// again once frozen, kept its sub-issue place for good. With tidy-up on, a task still under its parent
// now freezes only after its unlink, whatever holds the unlink. Red on dc391f7: frozen under #421 at pass 2.
test('G: a finished task with an open sub-issue is not frozen under its parent; once that work closes it is unlinked, then frozen', () => {
  const fx = fixture({ sibling: true });
  fx.github.addIssue(33, { parent: 30, body: 'A follow-up filed under the task.' });
  fx.later(25);
  let report;
  for (let pass = 1; pass <= 4; pass += 1) {
    report = fx.pass();
    assert.ok(!fx.frozen(30), `pass ${pass}: #30 frozen while still under #421`);
    assert.equal(fx.parentOf(30), 421, `pass ${pass}: open work under #30 keeps it under #421`);
  }
  // A day past the close with no unlink planned: the hold is named, not silent.
  const held = report.findings.find(row => row.code === 'FREEZE_HELD' && row.issue === 30);
  assert.match(held?.detail || '', /still a sub-issue of its parent, which it leaves before it freezes/);
  Object.assign(fx.github.issues.get(33), { state: 'closed', state_reason: 'completed', closed_at: new Date(fx.github.clock).toISOString() });
  for (let pass = 5; pass <= 9; pass += 1) {
    report = fx.pass();
    assert.ok(!(fx.frozen(30) && fx.parentOf(30) === 421), `pass ${pass}: #30 frozen while still under #421`);
    if (report.effects.some(effect => effect.kind === 'detach' && effect.target.issue === 30)) {
      assert.equal(report.findings.some(row => row.code === 'FREEZE_HELD' && row.issue === 30 && /sub-issue of its parent/.test(row.detail)), false, 'no FREEZE_HELD for the pass that unlinks it');
    }
  }
  assert.equal(fx.parentOf(30), null, 'unlinked once the work under it closed');
  assert.ok(fx.frozen(30), 'then frozen');
});

// #1808 S6: FREEZE_HELD stores why the page is held as fixed reason kinds (and the open PR numbers),
// never free text, once every Toolkit that may run here reads them (FREEZE_REASONS_READERS_SINCE);
// `attention` and the handover file say it in words. Red on main 7adbb22: no diagnostics are stored, and
// `attention` gives only the fixed next action.
const fs = require('node:fs');
const os = require('node:os');
const cli = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme.cjs'));
const readersGate = () => require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-readers.cjs')).FREEZE_REASONS_READERS_SINCE;
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });

// #30 closed as not planned (RETIRED) with its G2 gate still live and open PR #7 naming it.
function heldFixture(options = {}) {
  const fx = fixture({ minToolkit: readersGate(), ...options });
  Object.assign(fx.github.issues.get(30), { state_reason: 'not_planned' });
  const { doc, sha } = fx.store.read('child', 30);
  fx.store.write('child', 30, { ...doc, lifecycle: 'RETIRED', completed_at: null, gate: { role: 'G2', state: 'ACTIVE', session_id: null, route: null, returns: [] } }, { sha, previous: doc });
  fx.github.addPr(7, { head: 'a'.repeat(40), body: 'Refs #30' });
  fx.held = () => fx.store.read('parent', 421).doc.attention.find(entry => entry.code === 'FREEZE_HELD' && entry.issue === 30) || null;
  // The programme command as a controller runs it, plain text or --json: { code, output }.
  fx.cli = argv => {
    let output = '';
    const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'freeze-held-')); temps.push(dir); return dir; };
    const binding = state.validateBinding({ schema: state.SCHEMA.bindingV2, repository: 'acme/app', governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
      min_toolkit: options.minToolkit === undefined ? readersGate() : options.minToolkit, store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: 'state/acme/app/' }, required_checks: ['validate'] });
    const code = cli.main(argv, { transport: fx.github, binding, originUrl: 'https://github.com/acme/app.git', repoRoot: tmp(), toolkitVersion: '3.9.0', lockFile: path.join(tmp(), 'pass.lock'),
      attentionDir: tmp(), environment: {}, localAppData: tmp(), now: () => new Date(fx.github.clock).toISOString(), stdout: { write: text => { output += text; } }, stderr: { write: () => {} } });
    return { code, output };
  };
  fx.attention = () => JSON.parse(fx.cli(['attention', '--json']).output.split(/\n(?=\{)/).at(-1)).findings.find(entry => entry.code === 'FREEZE_HELD' && entry.issue === 30);
  return fx;
}

test('red-first S6-1: FREEZE_HELD stores its reasons as fixed kinds with the open PRs, and attention says them in words', () => {
  const fx = heldFixture();
  fx.later(25);
  for (let n = 0; n < 4; n += 1) fx.pass();
  assert.equal(fx.frozen(30), false);
  const held = fx.held();
  assert.ok(held && ['new', 'acknowledged'].includes(held.state), 'FREEZE_HELD is open');
  assert.deepEqual(held.diagnostics, { reasons: ['open_prs', 'live_gate', 'under_parent'], prs: [7] });
  assert.deepEqual(state.validateParent(fx.store.read('parent', 421).doc), []);
  const text = state.findingText(held);
  assert.match(text, /^FREEZE_HELD #30: held because open PR #7 still names or tracks it; a gate is still live on it; it is still a sub-issue of its parent, which it leaves before it freezes \(open work under it waits first\); clear that and the next pass freezes it$/);
  const listed = fx.attention();
  assert.deepEqual(listed.diagnostics, held.diagnostics);
  assert.match(listed.next_action, /held because open PR #7 still names or tracks it; a gate is still live on it; it is still a sub-issue/);
});

// G2 round 1 M2: the plain-text attention list and refresh report printed any diagnostics without a
// cause or reason as body-size data, so a FREEZE_HELD with reasons failed the whole list ("Cannot read
// properties of undefined (reading 'map')"). Red on f090668: attention prints only that failure and
// exits 1; refresh throws.
test('red-first S6-6: plain attention and refresh still list every finding once a FREEZE_HELD holds reasons', () => {
  const fx = heldFixture();
  fx.later(25);
  for (let n = 0; n < 4; n += 1) fx.pass();
  assert.deepEqual(fx.held()?.diagnostics?.reasons, ['open_prs', 'live_gate', 'under_parent']);
  const attention = fx.cli(['attention']);
  assert.equal(attention.code, 0, attention.output);
  assert.doesNotMatch(attention.output, /Cannot read properties|FAIL/);
  const line = attention.output.split('\n').find(text => / FREEZE_HELD #30/.test(text));
  assert.match(line || '', /: held because open PR #7 still names or tracks it; a gate is still live on it; it is still a sub-issue/, attention.output);
  assert.doesNotMatch(attention.output, /UTF-16 units/, 'reasons are never read as body-size data');
  const refresh = fx.cli(['refresh']);
  assert.doesNotMatch(refresh.output, /Cannot read properties/);
  assert.match(refresh.output, /FREEZE_HELD #30/, refresh.output);
  assert.doesNotMatch(refresh.output, /UTF-16 units/);
});

// G2 round 1 L2: reasons stored while min_toolkit reached the gate stayed on the open finding after
// min_toolkit went back below it, so copies below the gate still refused the document. Red on fa2736a:
// the pass without reasons kept the stored ones.
test('red-first S6-7: once min_toolkit goes back below the gate, the next pass takes the stored reasons away', () => {
  const fx = heldFixture();
  fx.later(25);
  for (let n = 0; n < 4; n += 1) fx.pass();
  const before = fx.held();
  assert.ok(before?.diagnostics, 'reasons stored while every copy reads them');
  fx.binding = { ...fx.binding, min_toolkit: '3.9.0' };
  fx.later(1);
  fx.pass();
  const after = fx.held();
  assert.equal(after.id, before.id);
  assert.equal(after.diagnostics, undefined, 'older copies would refuse a FREEZE_HELD with diagnostics');
  assert.deepEqual(state.validateParent(fx.store.read('parent', 421).doc), []);
});

test('red-first S6-8: a FREEZE_HELD that resolved with its reasons loses them once min_toolkit goes back below the gate', () => {
  const secret = `ghp_${'A1b2C3d4'.repeat(5)}`;
  const fx = fixture({ minToolkit: readersGate() });
  const clean = fx.github.issues.get(30).body;
  // A secret-shaped value holds the freeze, with its reason stored.
  fx.github.issues.get(30).body = `${clean}\nA pasted token ${secret}\n`;
  fx.later(25);
  for (let n = 0; n < 4; n += 1) fx.pass();
  const held = () => fx.store.read('parent', 421).doc.attention.find(entry => entry.code === 'FREEZE_HELD' && entry.issue === 30);
  assert.deepEqual(held()?.diagnostics, { reasons: ['secret_shaped'] });
  // The value goes, the page freezes and the finding resolves, still holding its reasons.
  fx.github.issues.get(30).body = clean;
  fx.later(1);
  for (let n = 0; n < 3; n += 1) fx.pass();
  assert.equal(fx.frozen(30), true);
  assert.equal(held().state, 'resolved');
  assert.deepEqual(held().diagnostics, { reasons: ['secret_shaped'] }, 'a resolved finding keeps what it was raised for while every copy reads it');
  // Below the gate, older copies refuse a FREEZE_HELD with diagnostics in any state.
  fx.binding = { ...fx.binding, min_toolkit: '3.9.0' };
  fx.later(1);
  for (let n = 0; n < 2; n += 1) fx.pass();
  assert.equal(held().state, 'resolved');
  assert.equal(held().diagnostics, undefined, 'older copies would refuse the parent document');
  assert.deepEqual(state.validateParent(fx.store.read('parent', 421).doc), []);
});

test('S6-2: while the binding\'s min_toolkit is below the release that reads them, no reasons are stored and the document reads as before', () => {
  const fx = heldFixture({ minToolkit: '3.9.0' });
  fx.later(25);
  for (let n = 0; n < 4; n += 1) fx.pass();
  const held = fx.held();
  assert.ok(held, 'FREEZE_HELD is still raised');
  assert.equal(held.diagnostics, undefined, 'older copies would refuse a FREEZE_HELD with diagnostics');
  assert.deepEqual(state.validateParent(fx.store.read('parent', 421).doc), []);
  assert.match(state.findingText(held), /for the reason the finding names/, 'the fixed next action stays as the fallback');
  assert.match(fx.attention().next_action, /for the reason the finding names/);
});

test('red-first S6-3: a page the freeze refuses stores the refusal\'s fixed code, never page text', () => {
  const secret = `ghp_${'A1b2C3d4'.repeat(5)}`;
  assert.equal(freeze().renderFrozen({ task: 30, chain: [421, 30], page: `# TASK\n\n${secret}\n`, record: {}, secret: () => true }).reason, 'secret_shaped');
  assert.equal(freeze().renderFrozen({ task: 30, chain: [421, 30], page: `# TASK\n\n${'x'.repeat(65000)}\n`, record: {} }).reason, 'too_long');
  assert.equal(freeze().renderFrozen({ task: 30, chain: [421, 30], page: '# TASK\n\nArchived notes: [page copy](https://example.test/copy)\n', record: {} }).reason, 'notes_in_copy');
  // A secret-shaped value lands on the closed page; the freeze refuses it.
  const fy = fixture({ minToolkit: readersGate() });
  fy.github.issues.get(30).body = `${fy.github.issues.get(30).body}\nA pasted token ${secret}\n`;
  fy.later(25);
  for (let n = 0; n < 4; n += 1) fy.pass();
  assert.equal(fy.frozen(30), false);
  const held = fy.store.read('parent', 421).doc.attention.find(entry => entry.code === 'FREEZE_HELD' && entry.issue === 30);
  assert.deepEqual(held?.diagnostics, { reasons: ['secret_shaped'] });
  assert.equal(JSON.stringify(fy.store.read('parent', 421).doc).includes(secret), false, 'no page text is stored');
  assert.match(state.findingText(held), /held because the page holds a secret-shaped value/);
});

test('red-first S6-4: when the reasons change between passes the open finding\'s reasons update and its id stays', () => {
  const fx = heldFixture();
  fx.later(25);
  for (let n = 0; n < 4; n += 1) fx.pass();
  const before = fx.held();
  assert.deepEqual(before?.diagnostics?.reasons, ['open_prs', 'live_gate', 'under_parent']);
  const { doc, sha } = fx.store.read('child', 30);
  fx.store.write('child', 30, { ...doc, gate: { ...doc.gate, state: 'RETIRED' } }, { sha, previous: doc });
  fx.later(1);
  fx.pass();
  const after = fx.held();
  assert.equal(after.id, before.id);
  assert.ok(['new', 'acknowledged'].includes(after.state));
  assert.deepEqual(after.diagnostics, { reasons: ['open_prs', 'under_parent'], prs: [7] }, 'the closed gate leaves the reasons; the open PR still holds the unlink');
});

test('F: a pass that cannot read the parent tree unlinks nothing, so the last task stays until the parent completes', () => {
  const fx = fixture({ sibling: true });
  fx.later(25);
  for (let n = 0; n < 3; n += 1) fx.pass();
  assert.equal(fx.parentOf(30), null, 'the first finished task is unlinked while #32 is open');
  fx.close(32);
  fx.later(1);
  const read = state.ProgrammeGraphReader.prototype.nativeChildState;
  state.ProgrammeGraphReader.prototype.nativeChildState = () => { throw new Error('tree read failed'); };
  let report;
  try { report = fx.pass(); } finally { state.ProgrammeGraphReader.prototype.nativeChildState = read; }
  assert.ok(report.holds.some(hold => hold.code === 'PARENT_LIFECYCLE_UNKNOWN'));
  assert.equal(report.effects.some(effect => effect.kind === 'detach'), false, 'no unlink in a pass that could not read the tree');
  assert.equal(fx.parentOf(32), 421, 'the last task stays under the parent');
  fx.pass();
  assert.equal(fx.github.issues.get(421).state, 'closed', 'the parent completes on the next pass');
});
