'use strict';

// Accepted known limits on a task page (#1467 row 16, INT-TK421-1583 and -1585): the owner-parked review
// findings live in an `## ACCEPTED KNOWN LIMITS` section after DONE WHEN. An approved entry does not block
// closing its task and is never a DONE WHEN row; an entry with no owner record, or a record that is not the
// owner's, counts as an open row everywhere the sweep decides a close (READY_TO_CLOSE, OWNER_OK_CLOSE,
// CLOSED_ROWS_UNTICKED, the Progress count). The landing read (review-cap.cjs) treats a parked finding as
// handled, as it does a row. Rows follow the G0 plan's matrix M4 (store 3676885,
// evidence/g0-1467-roundcap-limits/PLAN.md) and M1 rows 8 and 9.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..', '..');
const SCRIPTS = path.join(ROOT, 'skills/github-program-reconciler/scripts');
const rows = require(path.join(SCRIPTS, 'programme-child-rows.cjs'));
const layout = require(path.join(SCRIPTS, 'programme-page-layout.cjs'));
const state = require(path.join(SCRIPTS, 'programme-state.cjs'));
const reviewCap = require(path.join(SCRIPTS, 'review-cap.cjs'));
const g2 = require(path.join(SCRIPTS, 'g2-verdict.cjs'));
const hostile = require('./support/hostile-inputs.cjs');
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');

const REPO = 'acme/app';
const HEAD = 'c'.repeat(40);
const controller = { session: 'controller-1', prefix: 'INT-TK421-' };
const temps = [];
const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'known-limits-')); temps.push(dir); return dir; };
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });

const link = (issue, comment) => `https://github.com/${REPO}/issues/${issue}#issuecomment-${comment}`;
const limit = ({ issue = 10, comment = 900, id = 'INT-TK421-7', tag = '**PR 22 G2 L4 (rare, no tested fix):** ', doc = ' Doc: repo/docs/FEATURE.md#known-limits' } = {}) =>
  `- ${tag}a rare shape no repository code has. Approved: ${id} (${link(issue, comment)}).${doc}`;
const DONE = '## DONE WHEN\n\n- [x] the first row\n- [x] the second row\n';
const pageWith = (...entries) => `# TASK\n\n${DONE}\n## ACCEPTED KNOWN LIMITS\n\nParked by the owner.\n\n${entries.join('\n')}\n`;
const ownerRecord = (id = 'INT-TK421-7', association = 'OWNER', comment = 900, first = `${id} OWNER-DECISION: park the rare shape as an accepted known limit`) =>
  ({ id: comment, author_association: association, body: `${first}\n---\n- Owner: "park it".` });

test('M4 rows 8 and 9: a limits section is no DONE WHEN row: no row id, never counted or ticked, a checkbox in it included', () => {
  const page = pageWith(limit(), `- [ ] ${limit({ comment: 901 }).slice(2)}`, `- [x] ${limit({ comment: 902 }).slice(2)}`);
  assert.deepEqual(rows.rowTicks(page).done_when, { ticked: 2, total: 2 }, 'only the two DONE WHEN rows count');
  assert.equal(rows.uncheckedRows(page), 0);
  assert.deepEqual(rows.doneWhenChecks(page).map(row => row.text), ['the first row', 'the second row'], 'no row id for a limit');
  const entries = rows.knownLimits(page);
  assert.equal(entries.length, 3);
  assert.deepEqual(entries[0].tag, { pr: 22, ids: ['L4'] });
  assert.deepEqual(entries[0].record, { id: 'INT-TK421-7', repository: REPO, issue: 10, comment: 900 });
  assert.deepEqual(entries[0].doc, { path: 'repo/docs/FEATURE.md', anchor: 'known-limits' });
  assert.equal(entries.every(entry => entry.problem === null), true);
});

test('M4 rows 3 and 4: an entry holds only with one owner record on this task and one doc line', () => {
  const comments = [ownerRecord(), ownerRecord('INT-TK421-8', 'COLLABORATOR', 903), ownerRecord('INT-TK421-9', 'OWNER', 904, 'INT-TK421-9 GATE-RECORD: not an owner answer')];
  const cases = [
    ['valid', limit(), null],
    ['no record', '- **PR 22 G2 L4 (rare):** a shape. Doc: repo/docs/FEATURE.md#known-limits', /names no owner record/],
    ['a bare record id, no link', '- A shape. Approved: INT-TK421-7. Doc: repo/docs/FEATURE.md#known-limits', /names no owner record/],
    ['two records', `${limit()} Approved: INT-TK421-7 (${link(10, 900)})`, /more than one owner record/],
    ['no doc line', limit({ doc: '' }), /names no doc line/],
    ['a doc path that climbs out', limit({ doc: ' Doc: repo/../../etc/FEATURE.md#known-limits' }), /names no doc line/],
    ['an absolute doc path', limit({ doc: ' Doc: /etc/FEATURE.md#known-limits' }), /names no doc line/],
    ['a doc line with no anchor', limit({ doc: ' Doc: repo/docs/FEATURE.md' }), /names no doc line/],
    ['a record on another task', limit({ issue: 11 }), /another issue/],
    ['a record not among the comments', limit({ comment: 999 }), /was not found/],
    ['a record posted by a collaborator', limit({ id: 'INT-TK421-8', comment: 903 }), /not posted by the owner/],
    ['a comment that is not an owner record', limit({ id: 'INT-TK421-9', comment: 904 }), /not the owner record/],
    ['a link to another record\'s comment', limit({ id: 'INT-TK421-77', comment: 900 }), /not the owner record INT-TK421-77/],
  ];
  for (const [name, entry, problem] of cases) {
    const open = rows.openLimits(pageWith(entry), { issue: 10, repository: REPO, prefix: 'INT-TK421-', comments });
    if (problem) assert.match(open[0]?.problem || '', problem, name);
    else assert.deepEqual(open, [], name);
  }
  // A SCOPE-CONFIRMED record is the owner's answer too.
  const scope = ownerRecord('INT-TK421-7', 'OWNER', 900, 'INT-TK421-7 SCOPE-CONFIRMED: the readers-first limits are approved');
  assert.deepEqual(rows.openLimits(pageWith(limit()), { issue: 10, repository: REPO, prefix: 'INT-TK421-', comments: [scope] }), []);
  // Comments not given: the entry's own text decides. Comments read but missing the record: it does not hold.
  assert.deepEqual(rows.openLimits(pageWith(limit()), { issue: 10, repository: REPO, prefix: 'INT-TK421-' }), []);
  assert.match(rows.openLimits(pageWith(limit()), { issue: 10, repository: REPO, prefix: 'INT-TK421-', comments: [] })[0].problem, /was not found/);
});

test('the limits reader: only a # or ## section, not in code or comments, nested items stay in their entry', () => {
  const nested = pageWith(`${limit()}\n  - a nested note under the entry`);
  assert.equal(rows.knownLimits(nested).length, 1, 'a nested item is part of its entry');
  assert.equal(rows.knownLimits(`${DONE}\n### ACCEPTED KNOWN LIMITS\n\n${limit()}\n`).length, 0, 'a ### heading opens no section');
  assert.equal(rows.knownLimits(`${DONE}\n\`\`\`\n## ACCEPTED KNOWN LIMITS\n${limit()}\n\`\`\`\n`).length, 0, 'not inside fenced code');
  assert.equal(rows.knownLimits(`${DONE}\n<!--\n## ACCEPTED KNOWN LIMITS\n${limit()}\n-->\n`).length, 0, 'not inside a comment');
  assert.equal(rows.knownLimits(`${pageWith(limit())}\n## Notes\n\n- not a limit\n`).length, 1, 'the next heading ends the section');
  assert.equal(rows.knownLimits(pageWith(limit()).replace(/\n/g, '\r\n')).length, 1, 'CRLF pages read alike');
  assert.match(rows.limitsNote(rows.openLimits(pageWith('- no record'))), /^; 1 accepted known limit not holding \(line \d+: it names no owner record/);
});

test('the limits reader refuses hostile record and doc text (hostile-inputs)', () => {
  const accepts = text => rows.openLimits(pageWith(text), { issue: 10, repository: REPO, prefix: 'INT-TK421-', comments: [ownerRecord()] }).length === 0
    && rows.knownLimits(pageWith(text)).length === 1;
  assert.equal(accepts(limit()), true);
  const inId = hostile.cases(['line-breaks', 'invisible'], ['text']).map(shape => ({ id: `id-${shape.id}`, text: limit({ id: `INT-TK421${shape.text}-7` }) }));
  const inDoc = hostile.cases(['line-breaks', 'invisible'], ['text']).map(shape => ({ id: `doc-${shape.id}`, text: limit({ doc: ` Doc: repo/docs/FEA${shape.text}TURE.md#known-limits` }) }));
  const cp = point => String.fromCodePoint(point);
  hostile.expectDefaultDeny(assert, accepts, [...inId, ...inDoc,
    { id: 'nbsp-after-approved', text: limit().replace('Approved: ', `Approved:${cp(0xa0)}`) },
    { id: 'fullwidth-colon', text: limit().replace('Approved:', `Approved${cp(0xff1a)}`) },
    { id: 'lookalike-host', text: limit().replace('github.com', `githu${cp(0x0431)}.com`) },
    { id: 'http-link', text: limit().replace('https://', 'http://') },
    { id: 'link-to-a-pull-request', text: limit().replace('/issues/10#', '/pull/10#') },
    { id: 'record-in-code-span', text: limit().replace('Approved: INT-TK421-7', '`Approved: INT-TK421-7`').replace(/\(https[^)]*\)/, '') },
  ]);
});

// PR 1941 G2 M1, L2 and L3: every way a page can write an entry is read, so an unapproved limit always
// holds the close, and only text the page shows can make an entry hold.
test('PR 1941 G2 M1: a numbered item or a finding-shaped paragraph is an entry; an unapproved one does not hold', () => {
  const unapproved = '**PR 22 G2 L5 (rare):** a second shape, no owner answer yet.';
  for (const [name, text] of [['numbered', `1. ${unapproved}`], ['numbered with a paren', `1) ${unapproved}`], ['a paragraph', unapproved],
    ['a paragraph with only a doc line', 'A shape. Doc: repo/docs/FEATURE.md#known-limits'], ['a paragraph with only a record', `A shape. Approved: INT-TK421-7 (${link(10, 900)}).`]]) {
    const entries = rows.knownLimits(pageWith(text));
    assert.equal(entries.length, 1, `${name}: read as an entry`);
    assert.notEqual(entries[0].problem, null, `${name}: does not hold`);
    assert.equal(rows.openLimits(pageWith(text), { issue: 10, repository: REPO, prefix: 'INT-TK421-', comments: [ownerRecord()] }).length, 1, `${name}: counts as an open row`);
  }
  // A numbered item straight under an approved bullet is its own entry: it never takes that bullet's approval.
  const mixed = rows.openLimits(pageWith(limit(), `1. ${unapproved}`), { issue: 10, repository: REPO, prefix: 'INT-TK421-', comments: [ownerRecord()] });
  assert.equal(mixed.length, 1, 'the numbered item does not hold');
  assert.match(mixed[0].text, /^\*\*PR 22 G2 L5/);
  // A numbered entry that is approved holds, as a bullet does; the opening sentence stays no entry.
  assert.deepEqual(rows.openLimits(pageWith(`1. ${limit().slice(2)}`), { issue: 10, repository: REPO, prefix: 'INT-TK421-', comments: [ownerRecord()] }), []);
  assert.equal(rows.knownLimits(pageWith(limit())).length, 1, 'the opening sentence is no entry');
});

test('PR 1941 G2 L2: two dots later in the entry do not hide its doc line; a doc path that climbs out still does not hold', () => {
  for (const after of ['. Seen once in a long run...', '. See [the sketch](../sketch.md).', '. Since 3.275.0..3.276.0.']) {
    const [entry] = rows.knownLimits(pageWith(`${limit()}${after}`));
    assert.equal(entry.problem, null, `doc line followed by "${after}"`);
    assert.deepEqual(entry.doc, { path: 'repo/docs/FEATURE.md', anchor: 'known-limits' });
  }
  for (const doc of [' Doc: repo/../../etc/FEATURE.md#known-limits', ' Doc: ../FEATURE.md#known-limits', ' Doc: `repo/..`/FEATURE.md#known-limits', ' Doc: repo/docs/..FEATURE.md#known-limits']) {
    assert.match(rows.knownLimits(pageWith(limit({ doc })))[0].problem || '', /names no doc line/, doc);
  }
});

test('PR 1941 G2 L3: an approval inside an inline HTML comment never makes an entry hold', () => {
  const hidden = `- **PR 22 G2 L4 (rare):** not approved yet <!-- Approved: INT-TK421-7 (${link(10, 900)}). Doc: repo/docs/FEATURE.md#known-limits -->`;
  const split = `- **PR 22 G2 L4 (rare):** not approved yet <!--\n  Approved: INT-TK421-7 (${link(10, 900)}). Doc: repo/docs/FEATURE.md#known-limits\n  -->`;
  for (const [name, text] of [['one line', hidden], ['over several lines', split], ['a comment after a good entry', `${limit()} <!-- reviewed -->`]]) {
    const [entry] = rows.knownLimits(pageWith(text));
    assert.match(entry.problem || '', /HTML comment/, name);
    assert.equal(rows.openLimits(pageWith(text), { issue: 10, repository: REPO, prefix: 'INT-TK421-', comments: [ownerRecord()] }).length, 1, `${name}: counts as an open row`);
  }
});

// A programme with tasks under #421, as the stale-net tests build it.
function fixture(tasks, { minToolkit = null } = {}) {
  const github = new FakeGitHub({ repository: REPO, store: 'acme/state-store' });
  const catalogue = tasks.map((task, i) => ({ issue: task.issue, class: 'COMMITTED', parent: 421, order: i + 1 }));
  const binding = state.validateBinding({
    schema: state.SCHEMA.bindingV2, repository: REPO, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${REPO}/` }, required_checks: ['validate'],
    ...(minToolkit ? { min_toolkit: minToolkit } : {}),
  });
  github.addIssue(421, { body: '## CURRENT\n' });
  for (const task of tasks) github.addIssue(task.issue, { parent: 421, body: task.body || '', state: task.state || 'open' });
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => new Date(github.clock).toISOString(), toolkitVersion: '3.9.0' });
  store.write('parent', 421, state.claimDocument(state.newParent({ repository: REPO, parentIssue: 421, outcomes: catalogue }), controller, {}), { sha: null, previous: null });
  tasks.forEach((task, i) => {
    const doc = state.newChild({ repository: REPO, outcome: catalogue[i] });
    store.write('child', task.issue, task.doc ? task.doc(doc) : doc, { sha: null, previous: null });
  });
  const fx = { github, store, binding };
  fx.parent = () => store.read('parent', 421).doc;
  fx.pass = () => new state.Reconciler({ store, reader: new state.ProgrammeGraphReader({ transport: github, repository: REPO }), mutator: new state.GitHubMutator({ transport: github, repository: REPO }),
    binding, writer: state.refreshWriter(fx.parent()), toolkitVersion: '3.9.0', refreshFacts: true, now: () => new Date(github.clock).toISOString() }).run({ apply: true });
  fx.open = (code, issue) => (fx.parent().attention || []).find(entry => entry.code === code && entry.issue === issue && ['new', 'acknowledged'].includes(entry.state)) || null;
  // The owner's record comment on a task, and a limit entry linking it.
  fx.record = (issue, { id = 'INT-TK421-7', association = 'OWNER' } = {}) => {
    const comment = fx.github.addComment(issue, { body: `${id} OWNER-DECISION: park the rare shape as an accepted known limit`, association });
    return limit({ issue, comment, id });
  };
  return fx;
}

// A merged task whose agent UAT passed at HEAD, with no gate open: OWNER_OK_CLOSE once every row holds.
const ownerOkDoc = doc => Object.assign(doc, {
  lifecycle: 'WAITING_OWNER', uat: { state: 'PENDING', at_head: HEAD },
  private: { ...doc.private, agent_uat: { state: 'PASSED', at_head: HEAD, evidence: 'evidence/uat/REPORT.md' } },
});

test('M4 rows 1 to 4 through the sweep: OWNER_OK_CLOSE with only approved limits open; none with a limit that has no owner record', () => {
  const fx = fixture([10, 11, 12, 13].map(issue => ({ issue, doc: ownerOkDoc })));
  const pages = {
    10: pageWith(fx.record(10)),                                    // M4 row 1: approved: closes
    11: `# TASK\n\n## DONE WHEN\n\n- [x] the first row\n- [ ] the second row\n\n## ACCEPTED KNOWN LIMITS\n\n${fx.record(11)}\n`, // row 2: an open row still blocks
    12: pageWith('- **PR 22 G2 L4 (rare):** a shape. Doc: repo/docs/FEATURE.md#known-limits'), // row 3: no record
    13: pageWith(fx.record(13, { association: 'CONTRIBUTOR' })),     // row 4: not the owner's
  };
  for (const [issue, body] of Object.entries(pages)) fx.github.issues.get(Number(issue)).body = body;
  for (const [n, pr] of [[10, 22], [11, 23], [12, 24], [13, 25]]) {
    fx.github.addPr(pr, { head: HEAD, merged: true, state: 'MERGED', body: `Refs #${n}` });
    fx.store.mutate('child', n, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, pr: { ...doc.pr, number: pr } }) });
  }
  fx.pass();
  assert.ok(fx.open('OWNER_OK_CLOSE', 10), 'only approved limits are open: the owner can close it');
  for (const n of [11, 12, 13]) assert.equal(fx.open('OWNER_OK_CLOSE', n), null, `#${n} is not ready to close`);
  // The Progress count counts a limit that does not hold as one more open row.
  assert.deepEqual(fx.store.read('child', 10).doc.private.done_when, { ticked: 2, total: 2 });
  assert.deepEqual(fx.store.read('child', 12).doc.private.done_when, { ticked: 2, total: 3 });
});

test('M4 rows 3 and 4 on a closed task: CLOSED_ROWS_UNTICKED names a limit that does not hold; an approved one raises nothing', () => {
  const fx = fixture([{ issue: 70 }, { issue: 71 }, { issue: 72 }]);
  fx.github.issues.get(70).body = pageWith(fx.record(70));
  fx.github.issues.get(71).body = pageWith('- **PR 22 G2 L4 (rare):** a shape. Doc: repo/docs/FEATURE.md#known-limits');
  fx.github.issues.get(72).body = pageWith(fx.record(72, { association: 'NONE' }));
  for (const n of [70, 71, 72]) Object.assign(fx.github.issues.get(n), { state: 'closed', state_reason: 'completed', closed_at: new Date(fx.github.clock).toISOString() });
  fx.github.tick();
  const report = fx.pass();
  assert.equal(fx.open('CLOSED_ROWS_UNTICKED', 70), null, 'approved limits do not hold a closed task');
  for (const n of [71, 72]) assert.ok(fx.open('CLOSED_ROWS_UNTICKED', n), `#${n} raises`);
  const detail = report.findings.find(entry => entry.code === 'CLOSED_ROWS_UNTICKED' && entry.issue === 71).detail;
  assert.match(detail, /^closed as completed with 0 of 2 DONE WHEN or ROWS checkbox row\(s\) unticked; 1 accepted known limit not holding \(line \d+: it names no owner record/);
});

// With the sweep's reopen on (INT-TK421-1673): a closed task whose only problem is a limit that does not
// hold is named in CLOSED_ROWS_UNTICKED but stays closed (a limit is no row to work); one with an
// unticked row beside it reopens and its finding names the limit too.
test('reopen: a limit that does not hold is named on a closed task but reopens nothing; an unticked row still reopens it', () => {
  const minToolkit = require(path.join(SCRIPTS, 'programme-readers.cjs')).CHILD_REOPEN_READERS_SINCE;
  const done = doc => Object.assign(doc, { lifecycle: 'DONE', closed_by_sweep: true });
  const fx = fixture([{ issue: 74, doc: done }, { issue: 75, doc: done }], { minToolkit });
  const unapproved = '- **PR 22 G2 L4 (rare):** a shape. Doc: repo/docs/FEATURE.md#known-limits';
  fx.github.issues.get(74).body = pageWith(unapproved);
  fx.github.issues.get(75).body = pageWith(unapproved).replace('- [x] the second row', '- [ ] the second row');
  for (const n of [74, 75]) Object.assign(fx.github.issues.get(n), { state: 'closed', state_reason: 'completed', closed_at: new Date(fx.github.clock).toISOString() });
  fx.github.tick();
  const report = fx.pass();
  const detail = n => report.findings.find(entry => entry.code === 'CLOSED_ROWS_UNTICKED' && entry.issue === n)?.detail || '';
  assert.match(detail(74), /0 of 2 .*; 1 accepted known limit not holding/);
  assert.equal(fx.github.issues.get(74).state, 'closed', 'a limit alone reopens nothing');
  assert.match(detail(75), /1 of 2 .*; 1 accepted known limit not holding/);
  assert.equal(fx.github.issues.get(75).state, 'open', 'the unticked row reopens it');
});

// M1 rows 8 and 9 (landing): a round-2 PASS whose finding the owner parked lands; the entry counts as a row,
// never as a ticked one, whatever its approval (a limit that does not hold blocks the close instead).
test('M1 rows 8 and 9: a parked finding is handled for landing as a row is', () => {
  const comment = (body, minute) => ({ body, author_association: 'OWNER', created_at: new Date(Date.parse('2026-12-06T09:00:00Z') + minute * 60000).toISOString() });
  const head = 'd'.repeat(40);
  const stamp = 'Route: UNVERIFIED'; // landing reads the counts, not the stamp
  const round1 = comment(`Toolkit-G2: FAIL ${'e'.repeat(40)} tier=RISKY\n${stamp}\nLows: 0\nMediums: 1\nFinding: M1 kind=real family=landing-shape\n\nRound 1.`, 1);
  const round2 = comment(`Toolkit-G2: PASS ${head} tier=RISKY\n${stamp}\nLows: 1\nMediums: 0\nFinding: L4 kind=rare-untested family=landing-shape then=row\n\nRound 2.`, 2);
  const review = page => reviewCap.landingReview({ comments: [round1, round2], verdict: { line: round2.body.split('\n')[0], header: round2.body.split('\n').slice(1, 5) }, number: 22, body: 'Refs #10', issueBody: () => page });
  assert.equal(review(`${DONE}\n`).state, 'rows', 'no row and no limit: the controller rows it');
  assert.equal(review(pageWith(limit())).state, 'ready', 'parked as an accepted known limit: handled');
  assert.equal(review(pageWith('- **PR 22 G2 L4 (rare):** a shape, no approval yet.')).state, 'ready', 'a limit that does not hold still lands, and blocks the close instead');
  assert.equal(review(pageWith(limit({ tag: '**PR 23 G2 L4 (rare):** ' }))).state, 'rows', 'another pull request\'s tag is no row');
  assert.deepEqual([...reviewCap.rowTags(pageWith(limit()), 22)], [['L4', false]], 'never ticked');
});

test('layout: ACCEPTED KNOWN LIMITS is its own part right after DONE WHEN, never part of the DONE WHEN text', () => {
  const page = `# TASK\n\n## WHY\n\n### PROBLEM\n\nP.\n\n### FIX\n\nF.\n\n### IF WE SKIP\n\nS.\n\n${DONE}\n## ACCEPTED KNOWN LIMITS\n\n${limit()}\n`;
  const split = layout.splitPage(page);
  assert.equal(split.specs.get('DONE WHEN').text.includes('ACCEPTED KNOWN LIMITS'), false, 'the DONE WHEN list stays the rows alone');
  assert.match(split.specs.get('ACCEPTED KNOWN LIMITS')?.text || '', /Approved: INT-TK421-7/);
  assert.equal(layout.buildPage(split, [], null), page, 'laid out in place');
  // Written below the other notes, it moves up to right after DONE WHEN, every word kept.
  const below = `# TASK\n\n${DONE}\n# Notes\n\nSomeone's notes.\n\n## ACCEPTED KNOWN LIMITS\n\n${limit()}\n`;
  const built = layout.buildPage(layout.splitPage(below), [], null);
  assert.ok(built.indexOf('## ACCEPTED KNOWN LIMITS') < built.indexOf('# Notes'), 'moved to its place');
  assert.equal(rows.knownLimits(built).length, 1);
});

test('PR 1941 G2 M1 through the sweep: an unapproved limit written as a numbered item or a paragraph holds OWNER_OK_CLOSE', () => {
  const unapproved = '**PR 22 G2 L5 (rare):** a second shape, no owner answer yet.';
  const fx = fixture([30, 31, 32, 33].map(issue => ({ issue, doc: ownerOkDoc })));
  const pages = {
    30: pageWith(`1. ${unapproved}`),
    31: pageWith(`1) ${unapproved}`),
    32: pageWith(unapproved),
    33: pageWith(fx.record(33), `1. ${unapproved}`),
  };
  for (const [issue, body] of Object.entries(pages)) fx.github.issues.get(Number(issue)).body = body;
  for (const [n, pr] of [[30, 40], [31, 41], [32, 42], [33, 43]]) {
    fx.github.addPr(pr, { head: HEAD, merged: true, state: 'MERGED', body: `Refs #${n}` });
    fx.store.mutate('child', n, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, pr: { ...doc.pr, number: pr } }) });
  }
  fx.pass();
  for (const n of [30, 31, 32, 33]) assert.equal(fx.open('OWNER_OK_CLOSE', n), null, `#${n} is not ready to close`);
  assert.deepEqual(fx.store.read('child', 33).doc.private.done_when, { ticked: 2, total: 3 }, 'the numbered limit is one more open row');
});

// PR 1941 G2 L5 (#1467): a paragraph entry has no nested list, and a line that opens with a finding tag
// starts its own entry, so an unapproved finding never takes the approval of the entry above it. Red on
// 2f3576b: the tagged line and the 1 to 3 space bullet joined the approved entry above them.
test('PR 1941 G2 L5: a line or item that opens with a finding tag is its own entry; a paragraph entry has no nested list', () => {
  const approved = limit().slice(2);
  const unapproved = '**PR 22 G2 L5 (rare):** a second shape, no owner answer yet.';
  const comments = [ownerRecord()];
  const cases = [
    ['a tagged line straight under an approved paragraph', `${approved}\n${unapproved}`],
    ['a tagged line straight under an approved bullet', `${limit()}\n  ${unapproved}`],
    ['a tagged bullet nested under an approved bullet', `${limit()}\n  - ${unapproved}`],
    ...[1, 2, 3].map(n => [`a bullet indented ${n} space(s) after an approved paragraph`, `${approved}\n${' '.repeat(n)}- ${unapproved}`]),
  ];
  for (const [name, text] of cases) {
    assert.equal(rows.knownLimits(pageWith(text)).length, 2, `${name}: two entries`);
    const open = rows.openLimits(pageWith(text), { issue: 10, repository: REPO, prefix: 'INT-TK421-', comments });
    assert.equal(open.length, 1, `${name}: the unapproved one holds the close`);
    assert.match(open[0].text, /^\*\*PR 22 G2 L5/, name);
  }
  // Controls: an approved bullet keeps an untagged nested note and its wrapped lines, and still holds.
  const wrapped = `- **PR 22 G2 L4 (rare, no tested fix):** a rare shape no repository code has.\n  Approved: INT-TK421-7 (${link(10, 900)}).\n  Doc: repo/docs/FEATURE.md#known-limits\n  - a note under it`;
  assert.equal(rows.knownLimits(pageWith(wrapped)).length, 1, 'wrapped lines and an untagged note stay in their entry');
  assert.deepEqual(rows.openLimits(pageWith(wrapped), { issue: 10, repository: REPO, prefix: 'INT-TK421-', comments }), []);
});

// PR 1941 G2 L6 (#1467): GitHub shows the text after a comment's `-->` on the same line, so both readers
// read it. Red on 2f3576b: the limits reader and the DONE WHEN rows reader skipped the whole line.
test('PR 1941 G2 L6: text after a comment on the same line is an entry that never holds', () => {
  const text = '<!-- note --> **PR 5 G2 L1 (rare):** not approved';
  const entries = rows.knownLimits(pageWith(text));
  assert.equal(entries.length, 1, 'read as an entry');
  assert.match(entries[0].problem || '', /HTML comment/);
  assert.equal(rows.openLimits(pageWith(limit(), text), { issue: 10, repository: REPO, prefix: 'INT-TK421-', comments: [ownerRecord()] }).length, 1, 'it holds the close');
  // A comment line with nothing after it is still no entry, and a comment that runs on stays hidden.
  assert.equal(rows.knownLimits(pageWith(limit(), '<!-- reviewed 9 Dec -->')).length, 1);
  assert.equal(rows.knownLimits(pageWith(limit(), '<!-- a note\n**PR 5 G2 L1:** inside the comment\n-->')).length, 1);
});

test('PR 1941 G2 L6: a checkbox row shown after a comment on the same line counts as an unticked row', () => {
  const page = '# TASK\n\n## DONE WHEN\n\n- [x] the first row\n<!-- moved --> - [ ] a row behind a comment\n<!-- x --> - [x] a tick behind a comment\n<!-- only a note -->\n';
  assert.deepEqual(rows.rowTicks(page).done_when, { ticked: 1, total: 3 }, 'a box behind a comment never counts as ticked');
  assert.deepEqual([rows.rowTicks(page).ticked, rows.rowTicks(page).unticked], [1, 2]);
  assert.equal(rows.uncheckedRows(page), 2);
  assert.deepEqual(rows.doneWhenChecks(page).map(row => row.ticked), [true, false, false]);
  // The backfill never rewrites a line that starts with a comment.
  const plain = '# TASK\n\n## DONE WHEN\n\n- a plain row\n<!-- x --> - a plain row behind a comment\n';
  const backfill = rows.doneWhenRows(plain);
  assert.deepEqual(backfill.plain.map(row => row.from), ['- a plain row']);
  assert.match(backfill.body, /^<!-- x --> - a plain row behind a comment$/m);
});

// PR 1941 G2 L1 (#1467): a limit that does not hold is named in a finding of its own, LIMIT_NOT_HOLDING,
// on an open task whose comments the pass read, so a task it holds is never held silently. Red on
// 2f3576b: no finding named it; READY_TO_CLOSE and OWNER_OK_CLOSE were just not raised.
test('PR 1941 G2 L1: LIMIT_NOT_HOLDING names each limit that does not hold on an open task, and resolves once it holds', () => {
  const since = require(path.join(SCRIPTS, 'programme-readers.cjs')).NEW_READERS_SINCE;
  const fx = fixture([80, 81, 82].map(issue => ({ issue, doc: ownerOkDoc })), { minToolkit: since });
  const comment = fx.github.addComment(80, { body: 'INT-TK421-103 OWNER-DECISION: park the rare shape as an accepted known limit', association: 'OWNER' });
  const mistyped = limit({ issue: 80, comment, id: 'INT-TK421-130' });
  fx.github.issues.get(80).body = pageWith(mistyped);
  fx.github.issues.get(81).body = pageWith(fx.record(81));
  fx.github.issues.get(82).body = pageWith('- **PR 22 G2 L4 (rare):** a shape. Doc: repo/docs/FEATURE.md#known-limits', fx.record(82));
  for (const [n, pr] of [[80, 50], [81, 51], [82, 52]]) {
    fx.github.addPr(pr, { head: HEAD, merged: true, state: 'MERGED', body: `Refs #${n}` });
    fx.store.mutate('child', n, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, pr: { ...doc.pr, number: pr } }) });
  }
  const report = fx.pass();
  const detail = n => report.findings.find(entry => entry.code === 'LIMIT_NOT_HOLDING' && entry.issue === n)?.detail || '';
  assert.match(detail(80), /^1 accepted known limit not holding: line \d+: the comment it links is not the owner record INT-TK421-130/);
  assert.match(detail(82), /^1 accepted known limit not holding: line \d+: it names no owner record/);
  assert.ok(fx.open('LIMIT_NOT_HOLDING', 80) && fx.open('LIMIT_NOT_HOLDING', 82), 'recorded');
  assert.equal(fx.open('LIMIT_NOT_HOLDING', 81), null, 'an approved limit raises nothing');
  assert.equal(fx.open('OWNER_OK_CLOSE', 80), null, 'still not ready to close');
  assert.ok(state.NET_CODES.has('LIMIT_NOT_HOLDING'), 'in the stale-work net');
  fx.github.issues.get(80).body = pageWith(limit({ issue: 80, comment, id: 'INT-TK421-103' }));
  fx.github.tick();
  fx.pass();
  assert.equal(fx.open('LIMIT_NOT_HOLDING', 80), null, 'resolved once the record ID is right');
  assert.ok(fx.open('OWNER_OK_CLOSE', 80), 'and the task reads ready for the owner\'s OK');
  // Readers first: with no min_toolkit that reads the code, the sweep writes no such finding.
  const old = fixture([{ issue: 83, doc: ownerOkDoc }]);
  old.github.issues.get(83).body = pageWith('- **PR 22 G2 L4 (rare):** a shape. Doc: repo/docs/FEATURE.md#known-limits');
  assert.equal(old.pass().findings.some(entry => entry.code === 'LIMIT_NOT_HOLDING'), false);
});

test('PR 1941 G2 L1: status names the limits that do not hold beside the row count', () => {
  const fx = fixture([{ issue: 84 }]);
  const comment = fx.github.addComment(84, { body: 'INT-TK421-103 OWNER-DECISION: park the rare shape as an accepted known limit', association: 'OWNER' });
  fx.github.issues.get(84).body = pageWith(limit({ issue: 84, comment, id: 'INT-TK421-130' }));
  fx.pass();
  const status = require(path.join(SCRIPTS, 'programme-status.cjs'));
  const reader = new status.TaskStatusReader({ state, store: fx.store, reader: new state.ProgrammeGraphReader({ transport: fx.github, repository: REPO }),
    history: require(path.join(SCRIPTS, 'decision-history.cjs')), rows, isBot: require(path.join(SCRIPTS, 'decision-trace-audit.cjs')).isBot,
    binding: { ...fx.binding, parent_issue: 421, record_prefix: 'INT-TK421-' }, now: () => new Date(fx.github.clock).toISOString() });
  const result = reader.read({ issues: [84] });
  assert.match(status.formatStatus(result), /^- Rows: 2\/2 ticked; 1 accepted known limit not holding \(line \d+: the comment it links is not the owner record INT-TK421-130/m);
  fx.github.issues.get(84).body = pageWith(limit({ issue: 84, comment, id: 'INT-TK421-103' }));
  assert.match(status.formatStatus(reader.read({ issues: [84] })), /^- Rows: 2\/2 ticked$/m, 'nothing added once it holds');
});

// PR 1959 G2 L1 (#1467): a multi-line comment ends on the line holding `-->`, and GitHub shows the text
// after it on that line, so both readers read it, as they read the text after a one-line comment (L6).
// Red on c2747e2: the limits reader and the DONE WHEN rows reader skipped the whole closing line.
test('PR 1959 G2 L1: the text after a multi-line comment\'s closing --> is an entry that never holds', () => {
  const page = pageWith(limit(), '<!-- a note', '--> **PR 5 G2 L1** not approved');
  const entries = rows.knownLimits(page);
  assert.equal(entries.length, 2, 'the closing line is read as an entry');
  assert.match(entries[1].problem || '', /HTML comment/);
  assert.equal(rows.openLimits(page, { issue: 10, repository: REPO, prefix: 'INT-TK421-', comments: [ownerRecord()] }).length, 1, 'it holds the close');
  // A full approval after the closing --> still never holds: hidden or half-hidden text never makes it hold.
  const approved = rows.knownLimits(pageWith('<!-- a note', `--> ${limit()}`));
  assert.equal(approved.length, 1);
  assert.match(approved[0].problem || '', /HTML comment/);
  // A closing line with nothing after it is no entry, and a comment the line opens again stays hidden.
  assert.equal(rows.knownLimits(pageWith(limit(), '<!-- a note', '-->')).length, 1);
  assert.equal(rows.knownLimits(pageWith(limit(), '<!-- a', 'b -->   ')).length, 1);
});

test('PR 1959 G2 L1: a checkbox row after a multi-line comment\'s closing --> counts as an unticked row', () => {
  const page = '# TASK\n\n## DONE WHEN\n\n- [x] one\n<!-- a note\n--> - [ ] two\n<!-- b\n--> - [x] three\n<!-- c\nstill hidden: - [ ] no\n-->\n';
  assert.deepEqual(rows.rowTicks(page).done_when, { ticked: 1, total: 3 }, 'a box after --> never counts as ticked');
  assert.deepEqual([rows.rowTicks(page).ticked, rows.rowTicks(page).unticked], [1, 2]);
  assert.equal(rows.uncheckedRows(page), 2);
  assert.deepEqual(rows.doneWhenChecks(page).map(row => [row.ticked, row.text]), [[true, 'one'], [false, 'two'], [false, 'three']]);
  // The backfill never rewrites a closing line.
  const plain = rows.doneWhenRows('# TASK\n\n## DONE WHEN\n\n- a plain row\n<!-- x\n--> - a plain row after a comment\n');
  assert.deepEqual(plain.plain.map(row => row.from), ['- a plain row']);
  assert.match(plain.body, /^--> - a plain row after a comment$/m);
});

// `<!-->` and `<!--->` are whole comments (the HTML parser closes them at once, and Markdown ends the
// comment block on a line holding `-->`), so the lines after them show on the page. Red on c2747e2: both
// readers read them as a comment left open and skipped every line up to the next `-->`.
test('PR 1959 G2 L1 (same family): an empty comment <!--> or <!---> hides nothing after it', () => {
  for (const empty of ['<!-->', '<!--->']) {
    const page = `# TASK\n\n## DONE WHEN\n\n- [x] one\n${empty}\n- [ ] two\n`;
    assert.deepEqual(rows.rowTicks(page).done_when, { ticked: 1, total: 2 }, `${empty}: the row after it counts`);
    assert.equal(rows.knownLimits(pageWith(empty, '- **PR 5 G2 L1 (rare):** not approved')).length, 1, `${empty}: the entry after it is read`);
    assert.equal(rows.knownLimits(pageWith(`${empty} **PR 5 G2 L1** shown`)).length, 1, `${empty}: text after it on its line is read`);
  }
});

// PR 1959 G2 L2 (#1467): the Progress count and the board's close step use the same record check as
// LIMIT_NOT_HOLDING and READY_TO_CLOSE, so a mistyped record ID never reads n/n or `Controller: close it`.
// Red on c2747e2: Progress counted only the entry's own text, so it read 2/2 and the board said close it.
test('PR 1959 G2 L2: a limit whose record does not hold counts in Progress and keeps the close step off the board', () => {
  const fx = fixture([86, 87].map(issue => ({ issue })));
  const comment = fx.github.addComment(86, { body: 'INT-TK421-103 OWNER-DECISION: park the rare shape as an accepted known limit', association: 'OWNER' });
  fx.github.issues.get(86).body = pageWith(limit({ issue: 86, comment, id: 'INT-TK421-130' }));
  fx.github.issues.get(87).body = pageWith(fx.record(87));
  for (const [n, pr] of [[86, 60], [87, 61]]) {
    fx.github.addPr(pr, { head: HEAD, merged: true, state: 'MERGED', body: `Refs #${n}\n\nUAT: NOT_REQUIRED (no behaviour change)` });
    fx.store.mutate('child', n, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, pr: { ...doc.pr, number: pr, state: 'MERGED' } }) });
  }
  fx.pass();
  assert.deepEqual(fx.store.read('child', 86).doc.private.done_when, { ticked: 2, total: 3 }, 'the mistyped record is one more open row');
  assert.deepEqual(fx.store.read('child', 87).doc.private.done_when, { ticked: 2, total: 2 });
  const cell = n => fx.github.issues.get(421).body.split('\n').find(line => line.includes(`#${n}|`)) || '';
  assert.doesNotMatch(cell(86), /Controller: close it/);
  assert.match(cell(87), /Controller: close it/);
  // Once the record ID is right, the count and the board agree with it.
  fx.github.issues.get(86).body = pageWith(limit({ issue: 86, comment, id: 'INT-TK421-103' }));
  fx.github.tick();
  fx.pass();
  assert.deepEqual(fx.store.read('child', 86).doc.private.done_when, { ticked: 2, total: 2 });
  assert.match(cell(86), /Controller: close it/);
});

// PR 1959 G2 L1 (#1467): an entry holding a comment's start or end never holds, wherever the comment
// began. Red on the first fix: a byte order mark before `<!--` (or any paragraph text before it) makes
// the comment inline, so the approval after its `-->` on the next line was read as holding.
test('PR 1959 G2 L1: an approval after a comment\'s closing --> never holds, whatever breaks or marks surround it (hostile-inputs)', () => {
  // The fragment's last entry is the approval after the comment; it must never be read as holding.
  const accepts = fragment => {
    const entries = rows.knownLimits(pageWith(fragment));
    return entries.length > 0 && !entries[entries.length - 1].problem;
  };
  const cp = point => String.fromCodePoint(point);
  const closing = `<!-- a note\n--> ${limit()}`;
  // Every line-break shape, a byte order mark and tab indents (hostile-inputs variants).
  const shapes = hostile.variants(closing).map(shape => ({ id: `breaks-${shape.id}`, text: shape.text }));
  hostile.expectDefaultDeny(assert, accepts, [...shapes,
    { id: 'plain', text: closing },
    { id: 'comment-opened-in-a-paragraph', text: `Parked by the owner <!-- a note\n--> ${limit()}` },
    { id: 'second-comment-closed', text: `<!-- a note\n--> <!-- b --> ${limit()}` },
    { id: 'indented', text: `<!-- a note\n   --> ${limit()}` },
    { id: 'hyphen-lookalike', text: `<!-- a note\n${cp(0x2010)}${cp(0x2010)}> ${limit()}` },
    { id: 'minus-lookalike', text: `<!-- a note\n${cp(0x2212)}${cp(0x2212)}> ${limit()}` },
  ]);
});

// PR 1975 G2 L1 and L2 (#1467): both readers take GitHub's comment shapes from one scanner. A comment
// opened mid-line (after a list item's text, a paragraph or a byte order mark) is inline and hides up to its
// `-->` on a later line of the same paragraph, and the text after that `-->` shows; a comment opened again
// after a `-->` hides the lines after it. Each page is a GitHub render probe of the PR 1975 review (gfm, read
// only); `want` is what the render shows, a box after a comment being text, so an unticked row. Red on 4d4f3f9:
// the rows reader missed the box after an inline comment's `-->` (L1) and counted rows a reopened comment
// hides (L2).
const BOM = String.fromCodePoint(0xfeff);
const RENDERS = [
  { id: 'R-closing-unticked', lines: ['- [x] one', '<!-- a', '--> - [ ] two'], want: { ticked: 1, total: 2 } },
  { id: 'R-empty-short', lines: ['- [x] one', '<!-->', '- [ ] two'], want: { ticked: 1, total: 2 } },
  { id: 'R-empty-dash', lines: ['- [x] one', '<!--->', '- [ ] two'], want: { ticked: 1, total: 2 } },
  { id: 'R-bom-comment', lines: ['- [x] one', `${BOM}<!-- a`, '--> - [ ] two'], want: { ticked: 1, total: 2 } },
  { id: 'R-item-comment', lines: ['- [x] one', '- [x] done <!-- a', '--> - [ ] two'], want: { ticked: 2, total: 3 } },
  { id: 'R-paragraph-comment', lines: ['- [x] one', 'Note <!-- a', '--> - [ ] two'], want: { ticked: 1, total: 2 } },
  { id: 'R-closing-reopens', lines: ['- [x] one', '<!-- a', '--> - [ ] two <!-- b', '- [ ] hidden?', '-->'], want: { ticked: 1, total: 3 }, unended: true },
  // The `-->` on the last line is the list item's text, so GitHub hides the rest of the page for good: one row more
  // than it shows counts as open, so nothing hidden there reads as done.
  { id: 'R-two-comments-second-open', lines: ['- [x] one', '<!-- a --> <!-- b', '- [ ] hidden?', '-->'], want: { ticked: 1, total: 2 }, unended: true },
];
const rendered = lines => `# TASK\n\n## DONE WHEN\n\n${lines.join('\n')}\n`;

test('PR 1975 G2 L1 and L2: the rows reader counts what GitHub\'s render of each comment shape shows', () => {
  for (const { id, lines, want, unended } of RENDERS) {
    for (const [shape, page] of [['lf', rendered(lines)], ['crlf', rendered(lines).replace(/\n/g, '\r\n')]]) {
      const ticks = rows.rowTicks(page);
      assert.deepEqual(ticks.done_when, want, `${id} (${shape})`);
      assert.deepEqual([ticks.ticked, ticks.unticked], [want.ticked, want.total - want.ticked], `${id} (${shape}): ticked and unticked`);
      assert.equal(rows.doneWhenChecks(page).length, want.total - (unended ? 1 : 0), `${id} (${shape}): the rows the checks list`);
    }
    assert.equal(rows.uncheckedRows(rendered(lines)), want.total - want.ticked, `${id}: uncheckedRows`);
  }
  // L1: the box shown after an inline comment's `-->` is text inside the item, never a ticked box.
  assert.deepEqual(rows.doneWhenChecks(rendered(['- [x] done <!-- a', '--> - [ ] two'])).map(row => [row.ticked, row.text]), [[true, 'done <!-- a'], [false, 'two']]);
  assert.equal(rows.uncheckedRows(rendered(['- [x] done <!-- a', '--> - [ ] two'])), 1);
  // A block between the inline `<!--` and a later `-->` ends the paragraph, so that `<!--` hid nothing and the
  // later `-->` is plain text: a real row in between counts once, a heading moves the section.
  assert.deepEqual(rows.rowTicks(rendered(['- [x] done <!-- a', '- [x] real', '--> - [ ] text'])).done_when, { ticked: 2, total: 2 });
  assert.deepEqual(rows.rowTicks(rendered(['- [x] done <!-- a', '', '--> - [ ] text'])).done_when, { ticked: 1, total: 1 });
  assert.deepEqual(rows.rowTicks(rendered(['- [x] done <!-- a', '- a plain item --> - [ ] text'])).done_when, { ticked: 1, total: 1 });
  assert.deepEqual(rows.rowTicks(rendered(['- [x] done <!-- a', '> a quote --> - [ ] text'])).done_when, { ticked: 1, total: 1 });
  // A comment closed on its own line hides nothing after it; an inline comment never hides a later line.
  assert.deepEqual(rows.rowTicks(rendered(['- [x] done <!-- a --> b', '- [ ] two'])).done_when, { ticked: 1, total: 2 });
  // L2 on an opening line: a reopened comment hides the rows up to the next line holding `-->`, then the rest reads.
  assert.deepEqual(rows.rowTicks(rendered(['- [x] one', '<!-- a --> <!-- b', '- [ ] hidden', '-->', '- [ ] after'])).done_when, { ticked: 1, total: 2 });
  // The backfill never converts a line a reopened comment hides, nor the text after an inline comment's `-->`.
  const hiding = '# TASK\n\n## DONE WHEN\n\n- a plain row\n<!-- a --> <!-- b\n- hidden plain\n';
  assert.deepEqual(rows.doneWhenRows(`${hiding}\n<!-- c -->\n`).plain.map(row => row.from), ['- a plain row']);
  // A `-->` in the hidden item's own text ends nothing: the rest of the page is hidden, so the page is left as it is.
  assert.deepEqual(rows.doneWhenRows(`${hiding}-->\n`).plain, []);
});

test('PR 1975 G2 L1 and L2: the limits reader reads the same comment shapes as the rows reader', () => {
  const open = page => rows.openLimits(page, { issue: 10, repository: REPO, prefix: 'INT-TK421-', comments: [ownerRecord()] });
  // An approval the page hides (a reopened comment) never holds, nor one shown after a `-->` (the render shows
  // only ` x`; the reader reads two entries that never hold, which only over-counts).
  const reopened = pageWith('<!-- a', '--> x <!-- b', `--> ${limit()}`);
  assert.ok(open(reopened).length >= 1 && rows.knownLimits(reopened).every(entry => entry.problem), 'nothing there holds');
  // A reopened comment hides an entry, as it hides a row; the entry after its closing line reads again.
  assert.equal(rows.knownLimits(pageWith(limit(), '<!-- a --> <!-- b', '- **PR 5 G2 L2** hidden', '-->', '- **PR 5 G2 L3** shown')).length, 2);
  // An entry whose text opens an inline comment never holds, wherever the comment closes.
  for (const lead of ['- **PR 5 G2 L1 (rare):** a shape <!-- a', `${BOM}<!-- a`, 'Parked <!-- a']) {
    assert.ok(open(pageWith(limit(), lead, `--> ${limit({ id: 'INT-TK421-8' })}`)).length >= 1, lead);
  }
});

// PR 1987 G2 M1 (#1467): after a block's last line leaves a comment open, GitHub goes on reading Markdown,
// hidden only up to the next `-->` it writes as HTML. A fence there is hidden whole (the `-->` inside it is
// text), and a `<!--` in code after the hiding ends opens nothing. Each page is a GitHub render probe (gfm,
// read only); `want` is what the render shows. Red on c82e861: the reader read the fence's closing line as an
// opening one, or reopened on the code span's `<!--`, and skipped the unticked row and the unapproved limit the
// page shows; and it read an approved entry a fence after the reopen hides as parking its finding.
const FENCE = '`'.repeat(3);
const REOPEN_RENDERS = [
  { id: 'R-reopen-inline-code', lines: ['- [x] one', '<!-- a --> <!-- b', 'Note <!-- c --> uses `<!--` in code.', '', '- [ ] visible'], want: { ticked: 1, total: 2 } },
  { id: 'R-reopen-fence', lines: ['- [x] one', '<!-- a --> <!-- b', FENCE, '-->', FENCE, 'Note <!-- c --> shown.', '', '- [ ] visible'], want: { ticked: 1, total: 2 } },
  { id: 'R-closing-reopens-inline-code', lines: ['- [x] one', '<!-- a', '--> x <!-- b', 'Note <!-- c --> uses `<!--` in code.', '', '- [ ] visible'], want: { ticked: 1, total: 2 } },
  { id: 'R-reopen-fence-then-block', lines: ['- [x] one', '<!-- a --> <!-- b', FENCE, '-->', FENCE, '- [ ] hidden', '<!-- c -->', '- [ ] after'], want: { ticked: 1, total: 2 } },
];

test('PR 1987 G2 M1: after a reopened comment the rows reader counts what GitHub\'s render shows', () => {
  for (const { id, lines, want } of REOPEN_RENDERS) {
    for (const [shape, page] of [['lf', rendered(lines)], ['crlf', rendered(lines).replace(/\n/g, '\r\n')]]) {
      const ticks = rows.rowTicks(page);
      assert.deepEqual(ticks.done_when, want, `${id} (${shape})`);
      assert.deepEqual([ticks.ticked, ticks.unticked], [want.ticked, want.total - want.ticked], `${id} (${shape}): ticked and unticked`);
      assert.equal(rows.doneWhenChecks(page).length, want.total, `${id} (${shape}): the rows the checks list`);
    }
    assert.ok(rows.uncheckedRows(rendered(lines)) >= want.total - want.ticked, `${id}: uncheckedRows`);
  }
});

test('PR 1987 G2 M1: after a reopened comment the limits reader holds what GitHub\'s render shows, and nothing it hides', () => {
  const open = page => rows.openLimits(page, { issue: 10, repository: REPO, prefix: 'INT-TK421-', comments: [ownerRecord()] });
  const unapproved = '- **PR 22 G2 L5 (rare):** not approved by anyone.';
  // The render shows the unapproved L5 after the hiding ends, so it stays open and holds the close.
  for (const [id, lines] of [
    ['L-reopen-inline-code', ['<!-- a --> <!-- b', 'Note <!-- c --> uses `<!--` in code.', '', unapproved]],
    ['L-reopen-fence', ['<!-- a --> <!-- b', FENCE, '-->', FENCE, 'Note <!-- c --> shown.', '', unapproved]],
  ]) {
    const page = pageWith(limit(), ...lines);
    assert.deepEqual(open(page).map(entry => entry.tag?.ids), [['L5']], id);
    assert.equal(open(page.replace(/\n/g, '\r\n')).length, 1, `${id} (crlf)`);
  }
  // The render hides an approved L6 behind a fence after the reopen, open or closed, so it never parks its finding.
  const hidden = limit({ tag: '**PR 22 G2 L6 (rare):** ' }).slice(2);
  for (const [id, lines] of [
    ['L-reopen-open-fence-hides', ['<!-- a --> <!-- b', FENCE, '-->', `  ${hidden}`, FENCE, '<!-- c -->']],
    ['L-reopen-closed-fence-hides', ['<!-- a --> <!-- b', FENCE, '-->', FENCE, hidden, '<!-- c -->']],
  ]) {
    const page = pageWith(...lines);
    assert.deepEqual(rows.knownLimits(page), [], id);
    assert.equal(reviewCap.rowTags(page, 22).has('L6'), false, `${id}: review-cap rowTags`);
    // With no comment after it the hiding never ends: nothing hidden holds, and one entry says the page cannot be read.
    const unended = pageWith(...lines.slice(0, -1));
    assert.deepEqual(rows.knownLimits(unended).map(entry => [entry.tag, /cannot be read for certain/.test(entry.problem)]), [[null, true]], `${id}: never ended`);
    assert.equal(reviewCap.rowTags(unended, 22).has('L6'), false, `${id}: never ended`);
  }
});

// PR 1975 G2 L3 (#1467): an entry holding `-->` or `<!--` in a code span or as an arrow never holds, and the
// reason names the marks it holds, not a comment the page does not have. Red on 4d4f3f9: the reason was "it
// holds an HTML comment" for an arrow.
test('PR 1975 G2 L3: an entry holding a comment mark names the mark, even in code or as an arrow', () => {
  const problem = text => rows.knownLimits(pageWith(text))[0].problem || '';
  const arrow = problem(limit({ tag: '**PR 22 G2 L4 (rare):** state A --> state B. ' }));
  assert.match(arrow, /^it holds `-->` \(an HTML comment's end to the page, even in code or as an arrow\): /);
  assert.doesNotMatch(arrow, /holds an HTML comment:/);
  assert.match(problem(limit({ tag: '**PR 22 G2 L4 (rare):** the `<!--` shape. ' })), /^it holds `<!--` \(an HTML comment's start to the page, even in code\): /);
  assert.match(problem(limit({ tag: '**PR 22 G2 L4 (rare):** `<!-- x -->` in code. ' })), /^it holds `<!--` and `-->` \(/);
  assert.match(problem(limit({ tag: '**PR 22 G2 L4 (rare):** an arrow. ' })), /^$/, 'without a mark it holds');
});
