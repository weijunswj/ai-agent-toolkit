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
    const open = rows.openLimits(pageWith(entry), { issue: 10, repository: REPO, comments });
    if (problem) assert.match(open[0]?.problem || '', problem, name);
    else assert.deepEqual(open, [], name);
  }
  // A SCOPE-CONFIRMED record is the owner's answer too.
  const scope = ownerRecord('INT-TK421-7', 'OWNER', 900, 'INT-TK421-7 SCOPE-CONFIRMED: the readers-first limits are approved');
  assert.deepEqual(rows.openLimits(pageWith(limit()), { issue: 10, repository: REPO, comments: [scope] }), []);
  // Comments not given: the entry's own text decides. Comments read but missing the record: it does not hold.
  assert.deepEqual(rows.openLimits(pageWith(limit()), { issue: 10, repository: REPO }), []);
  assert.match(rows.openLimits(pageWith(limit()), { issue: 10, repository: REPO, comments: [] })[0].problem, /was not found/);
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
  const accepts = text => rows.openLimits(pageWith(text), { issue: 10, repository: REPO, comments: [ownerRecord()] }).length === 0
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
    assert.equal(rows.openLimits(pageWith(text), { issue: 10, repository: REPO, comments: [ownerRecord()] }).length, 1, `${name}: counts as an open row`);
  }
  // A numbered item straight under an approved bullet is its own entry: it never takes that bullet's approval.
  const mixed = rows.openLimits(pageWith(limit(), `1. ${unapproved}`), { issue: 10, repository: REPO, comments: [ownerRecord()] });
  assert.equal(mixed.length, 1, 'the numbered item does not hold');
  assert.match(mixed[0].text, /^\*\*PR 22 G2 L5/);
  // A numbered entry that is approved holds, as a bullet does; the opening sentence stays no entry.
  assert.deepEqual(rows.openLimits(pageWith(`1. ${limit().slice(2)}`), { issue: 10, repository: REPO, comments: [ownerRecord()] }), []);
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
    assert.equal(rows.openLimits(pageWith(text), { issue: 10, repository: REPO, comments: [ownerRecord()] }).length, 1, `${name}: counts as an open row`);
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
  const fx = { github, store };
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
