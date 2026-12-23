'use strict';

// The clean-up pass's write (#1599 slice 10, the #1540 plan 5.7 and its slice S6). An agent writes a
// task page's hand-written text in the fixed shape from the page's own words; `shape` proves no word is
// invented or dropped before it writes, saves the page as it was first, keeps the blocks and reads the
// page back. What nobody has written yet is marked `Not written yet.` and listed for the owner.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
// The status a read of the board shows for one task (the board facts give a live-state gate a checkpoint now).
const { boardFactsOf } = require('./support/board-facts.cjs');
const bandOf = (parent, outcome, doc) => state.statusCell(outcome, doc, boardFactsOf(state, parent, new Map([[outcome.issue, doc]]), { now: '2026-12-01T00:00:00.000Z' }));
const cli = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme.cjs'));
const order = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-holder-order.cjs'));
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');

const controller = { session: 'controller-1', prefix: 'INT-TK421-' };
const temps = [];
const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shape-')); temps.push(dir); return dir; };
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });

// An older page: bold labels, a checkbox list, notes of its own.
const OLD = '**The problem:** pages differ, so nobody reads status from one.\n\n**The fix:** one shape.\n\n## Done when\n\n- [ ] Every page has the parts\n- [x] The filing command exists\n\n## Notes\n\nKeep these words.\n';
// The same words in the fixed shape; IF WE SKIP is not written yet.
const SHAPED = '# TASK\n\n## WHY\n\n### PROBLEM\n\npages differ, so nobody reads status from one.\n\n### FIX\n\none shape.\n\n### IF WE SKIP\n\nNot written yet.\n\n## DONE WHEN\n\n- Every page has the parts\n- [x] The filing command exists\n\nNearest child: Not written yet.\n\n## Notes\n\nKeep these words.\n';

function fixture({ open = true } = {}) {
  const repository = 'acme/app';
  const github = new FakeGitHub({ repository, store: 'acme/state-store' });
  const binding = state.validateBinding({
    schema: state.SCHEMA.bindingV2, repository, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${repository}/` }, required_checks: ['validate'],
  });
  const catalogue = [{ issue: 30, class: 'COMMITTED', parent: 421, order: 1 }];
  github.addIssue(421, { body: '## CURRENT\n' });
  github.addIssue(30, { parent: 421, body: OLD, state: open ? 'open' : 'closed' });
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => new Date(github.clock).toISOString(), toolkitVersion: '3.9.0' });
  store.write('parent', 421, state.claimDocument(state.newParent({ repository, parentIssue: 421, outcomes: catalogue }), controller, {}), { sha: null, previous: null });
  store.write('child', 30, { ...state.newChild({ repository, outcome: catalogue[0] }), lifecycle: 'ACTIVE' }, { sha: null, previous: null });
  const fx = { github, store };
  fx.page = () => github.issues.get(30).body;
  fx.deps = () => ({ transport: github, binding, originUrl: 'https://github.com/acme/app.git', repoRoot: tmp(), toolkitVersion: '3.9.0', lockFile: path.join(tmp(), 'pass.lock'),
    attentionDir: tmp(), environment: {}, now: () => new Date(github.clock).toISOString(), stdout: { write: text => { fx.output += text; } }, stderr: { write: () => {} } });
  fx.shape = (text, extra = []) => {
    const file = path.join(tmp(), 'page.md');
    fs.writeFileSync(file, text);
    fx.output = '';
    try { cli.main(['shape', '--issue', '30', '--file', file, ...extra, '--json'], fx.deps()); return { result: JSON.parse(fx.output.split(/\n(?=\{)/).at(-1)), error: null }; }
    catch (error) { return { result: null, error }; }
  };
  fx.write = text => fx.shape(text, ['--session', controller.session, '--controller']);
  fx.pass = () => new state.Reconciler({ store, reader: new state.ProgrammeGraphReader({ transport: github, repository }), mutator: new state.GitHubMutator({ transport: github, repository }),
    binding, writer: state.refreshWriter(store.read('parent', 421).doc), toolkitVersion: '3.9.0', refreshFacts: true, now: () => new Date(github.clock).toISOString() }).run({ apply: true });
  return fx;
}

test('red-first: an older page is brought to the fixed shape from its own words, saved first, with its blocks kept and the missing part listed', () => {
  const fx = fixture();
  fx.pass();
  const before = fx.page();
  const dry = fx.shape(SHAPED, ['--dry-run']);
  assert.equal(dry.error, null, dry.error?.message);
  assert.equal(dry.result.outcome, 'DRY_RUN');
  assert.equal(fx.page(), before, 'a dry run writes nothing');
  const done = fx.write(SHAPED);
  assert.equal(done.error, null, done.error?.message);
  assert.equal(done.result.outcome, 'DONE');
  assert.deepEqual(done.result.not_written, ['IF WE SKIP is not written yet', 'the Nearest child line is not written yet']);
  assert.ok(fx.github.calls.some(call => call.method === 'PUT' && call.path.includes(`page-copies/issue-30/${state.sha256(before)}`)), 'the page as it was is saved first');
  const page = fx.page();
  assert.match(page, /BEGIN NAV[\s\S]*# TASK\n\n## WHY\n\n### PROBLEM\n\npages differ[\s\S]*BEGIN STATE[\s\S]*BEGIN TRACE/, 'laid out in the fixed order with its blocks');
  assert.ok(page.includes('## Notes\n\nKeep these words.'), 'the notes are kept');
  // The unticked checkbox became a bullet, so the next pass updates the DONE WHEN count and redraws the
  // state block once; then the page settles.
  fx.pass();
  assert.deepEqual(fx.pass().effects.filter(effect => effect.target?.issue === 30).map(effect => effect.kind), [], 'the shaped page settles');
  assert.ok(fx.page().includes('### PROBLEM\n\npages differ'), 'and keeps its shape');
});

test('a word added or dropped is refused, naming it, and nothing is written', () => {
  const fx = fixture();
  const before = fx.page();
  const added = fx.write(SHAPED.replace('one shape.', 'one fixed shape.'));
  assert.equal(added.error?.code, 'SHAPE_REFUSED');
  assert.match(added.error.message, /words added: fixed/);
  const dropped = fx.write(SHAPED.replace('Keep these words.', 'Keep these.'));
  assert.match(dropped.error?.message || '', /words dropped: [^;]*words\./);
  const heading = fx.write(SHAPED.replace('## Notes\n\n', ''));
  assert.match(heading.error?.message || '', /words dropped: Notes/, 'a heading whose text only falls into the part above is words too');
  assert.equal(fx.page(), before);
});

// Automation's pages (16 Dec 2026): their own headings, whose text belongs in the fixed parts.
const OWN = '## Objective\n\nOne page shape.\n\n## Outcome\n\nNobody guesses the status.\n\n### Later\n\nKeep it so.\n\n## Scope\n\n- [ ] Every page\n- [x] The command\n\n## Risks\n\nNone known.\n\nNearest child: #1540, the page work.\n';
const PARTS = '# TASK\n\n## WHY\n\n### PROBLEM\n\nOne page shape.\n\n### FIX\n\nNobody guesses the status. Keep it so.\n\n### IF WE SKIP\n\nNot written yet.\n\n## DONE WHEN\n\n- Every page\n- [x] The command\n\nNearest child: #1540, the page work.\n\n# Risks\n\nNone known.\n';
function owned(body = OWN) { const fx = fixture(); fx.github.issues.get(30).body = body; fx.pass(); return fx; }
const refusal = result => [result.error?.code, result.error?.message || ''].join(' ');

test('red-first: a heading whose text moved into a fixed part goes, named in the result, and no word under it is lost', () => {
  const fx = owned();
  const dry = fx.shape(PARTS, ['--dry-run']);
  assert.equal(dry.error, null, dry.error?.message);
  const done = fx.write(PARTS);
  assert.equal(done.error, null, done.error?.message);
  assert.deepEqual([dry.result.headings_gone, done.result.headings_gone], [['Objective', 'Outcome', 'Later', 'Scope'], ['Objective', 'Outcome', 'Later', 'Scope']]);
  const page = fx.page();
  assert.doesNotMatch(page, /^#+ (?:Objective|Outcome|Later|Scope)/m);
  for (const line of ['One page shape.', 'Nobody guesses the status. Keep it so.', '- [x] The command', '# Risks\n\nNone known.']) assert.ok(page.includes(line), line);
  const short = owned(), before = short.page();
  assert.match(refusal(short.write(PARTS.replace('guesses the status', 'guesses status'))), /SHAPE_REFUSED.*words dropped: the\. Nothing/, 'a lost word is named, whatever headings go');
  assert.equal(short.page(), before);
});

test('red-first: an empty heading an earlier shape left behind goes', () => {
  const left = `${PARTS}\n## Outcome\n\n## Scope\n`;
  const fx = owned(left);
  assert.match(refusal(fx.write(left)), /still lacks: no text under the heading "Outcome"; no text under the heading "Scope"/);
  const done = fx.write(PARTS);
  assert.equal(done.error, null, done.error?.message);
  assert.deepEqual(done.result.headings_gone, ['Outcome', 'Scope']);
  assert.ok(fx.page().includes('# Risks\n\nNone known.'));
});

test('a heading that still says what its text is stays: its text in place, under another heading, or a sub-heading of its own kept', () => {
  const inDoneWhen = PARTS.replace('- Every page\n', '- Every page\n\n### Not on Windows\n\n');
  for (const [why, body, text, words] of [
    ['a heading inside a part, its rows left where they are', inDoneWhen, PARTS, 'Not on Windows'],
    ['text gone under someone else\'s heading', OWN, PARTS.replace(' Keep it so.', '').replace('None known.', 'None known.\n\nKeep it so.'), 'Outcome Later'],
    ['text under someone else\'s heading inside a part', OWN, PARTS.replace(' Keep it so.', '\n\n#### Rejected by Ann\n\nKeep it so.'), 'Outcome Later'],
    ['a sub-heading kept, with its text', OWN, PARTS.replace(' Keep it so.', '\n\n#### Later\n\nKeep it so.'), 'Outcome'],
    ['text above the parts, under no heading', OWN, `Keep it so.\n\n${PARTS.replace(' Keep it so.', '')}`, 'Outcome Later'],
  ]) {
    const fx = owned(body);
    const before = fx.page();
    const result = fx.write(text);
    assert.equal(result.error?.code, 'SHAPE_REFUSED', why);
    assert.match(result.error.message, new RegExp(`words dropped: ${words}\\. Nothing`), why);
    assert.equal(fx.page(), before, why);
  }
});

test('a part neither written nor marked `Not written yet.` is refused', () => {
  const fx = fixture();
  const result = fx.write(SHAPED.replace('### IF WE SKIP\n\nNot written yet.\n\n', ''));
  assert.equal(result.error?.code, 'SHAPE_REFUSED');
  assert.match(result.error.message, /still lacks: no IF WE SKIP part/);
});

test('only an open task page of this programme is shaped, and only by the parent holder', () => {
  const closed = fixture({ open: false });
  assert.match(closed.write(SHAPED).error?.message || '', /only an open task page is shaped/);
  const fx = fixture();
  assert.equal(fx.shape(SHAPED).error?.code, 'USAGE', 'a write without --controller is refused before it reads');
});

test('a holder order carries the shape write with the page text inline', () => {
  const fx = fixture();
  const make = ops => ({ schema: order.SCHEMA, order_id: 'order-shape', parent_issue: 421, holder_session: controller.session, epoch: fx.store.read('parent', 421).doc.fence.epoch,
    expires_at: new Date(fx.github.clock + 3600000).toISOString(), record: 'INT-TK421-1', ops });
  assert.throws(() => order.validateOrder({ ...make([{ command: 'shape', issue: 30, page: '' }]), expires_at: new Date(Date.now() + 3600000).toISOString() }), /page as text/);
  const file = path.join(tmp(), 'order.json');
  fs.writeFileSync(file, JSON.stringify(make([{ command: 'shape', issue: 30, page: SHAPED }])));
  fx.output = '';
  cli.main(['run-order', '--order', file, '--session', controller.session, '--json'], { ...fx.deps(), orderClock: () => fx.github.clock });
  assert.match(fx.page(), /### PROBLEM\n\npages differ/, fx.output);
});

test('R2-M4 red-first: a ticked row stays ticked: unticking it, or turning it into a bullet, is refused and nothing is written', () => {
  const fx = fixture();
  const before = fx.page();
  for (const shaped of [SHAPED.replace('- [x] The filing command exists', '- [ ] The filing command exists'), SHAPED.replace('- [x] The filing command exists', '- The filing command exists')]) {
    const result = fx.write(shaped);
    assert.equal(result.error?.code, 'SHAPE_REFUSED', shaped);
    assert.match(result.error.message, /ticked rows no longer ticked \(keep each as `- \[x\]`\): "The filing command exists"/);
  }
  assert.equal(fx.page(), before);
});

test('R2-M4: a planned task started by its ticks stays started after it is shaped', () => {
  const fx = fixture();
  const { doc, sha } = fx.store.read('child', 30);
  fx.store.write('child', 30, { ...doc, lifecycle: 'PLANNED' }, { sha, previous: doc });
  fx.pass();
  const status = () => bandOf(fx.store.read('parent', 421).doc, fx.store.read('parent', 421).doc.outcomes[0], fx.store.read('child', 30).doc);
  assert.equal(status(), 'NEXT UP', 'started by its ticked row, which no gate set back (#1808 row 211)');
  assert.equal(fx.write(SHAPED).error, null);
  fx.pass(); fx.pass();
  assert.equal(status(), 'WORKING · IN PROGRESS', 'a started task never goes back to QUEUED (INT-TK421-1421); the shaped page\'s one checkbox row is ticked');
});

test('round 3 red-first: a shape never ticks a row: ticking one that was not ticked is refused and nothing is written', () => {
  const fx = fixture();
  const before = fx.page();
  const ticked = fx.write(SHAPED.replace('- Every page has the parts', '- [x] Every page has the parts'));
  assert.equal(ticked.error?.code, 'SHAPE_REFUSED');
  assert.match(ticked.error.message, /rows ticked that were not \(a shape never ticks a row\): "Every page has the parts"/);
  assert.equal(fx.page(), before);
});

// PR 2177 G2 L6 (rows 196 and 200): a row's number is the id pull requests and verdicts name, so a shape never moves one to
// another row. Words alone cannot tell: swapping two numbers keeps every word. Red on 12d024d: the swap was written.
test('PR 2177 G2 L6: shape refuses a change that moves a row number to another row, and keeps numbers that stay put', () => {
  const numbered = OLD.replace('## Done when\n\n- [ ] Every page has the parts\n- [x] The filing command exists\n', '## Done when\n<!-- programme-rows last=3 -->\n\n- [ ] **1.** Every page has the parts\n- [x] **2.** The filing command exists\n- [ ] **3.** Each part has words\n');
  const kept = SHAPED.replace('## DONE WHEN\n\n- Every page has the parts\n- [x] The filing command exists\n', '## DONE WHEN\n<!-- programme-rows last=3 -->\n\n- [ ] **1.** Every page has the parts\n- [x] **2.** The filing command exists\n- [ ] **3.** Each part has words\n');
  for (const [name, text, refused] of [
    ['two open rows swap', kept.replace('**1.** Every page', '**3.** Every page').replace('**3.** Each part', '**1.** Each part'), /row numbers moved: 1, 3/],
    ['a number moves to the ticked row', kept.replace('**1.** Every page', '**2.** Every page').replace('**2.** The filing', '**1.** The filing'), /row numbers moved: 1, 2/],
    ['every number stays', kept, null],
  ]) {
    const fx = fixture();
    fx.github.issues.get(30).body = numbered;
    const run = fx.shape(text, ['--dry-run']);
    if (refused) { assert.equal(run.error?.code, 'SHAPE_REFUSED', name); assert.match(run.error.message, refused, name); assert.doesNotMatch(run.error.message, /words (added|dropped)/, name); }
    else assert.equal(run.error, null, `${name}: ${run.error?.message}`);
  }
});
