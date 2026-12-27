'use strict';

// The review round cap in code (#1467 S2, gate rules' Round cap; owner, INT-TK421-1590, -1602): one
// reader (review-cap.cjs) decides when a G2 verdict lets its pull request land, for the merge train
// finder (`find`) and the sweep's boarding read (LAND_DUE, TRAIN_BOARD_DUE) alike. Red on main (478693b):
// a round-2 PASS whose findings are rows was refused as a fix owed (four PRs landed alone on 6 Dec 2026),
// a PASS with no count lines read as clean (PR 1817's shape), a carried PASS skipped its counts, and the
// sweep called an owner-test pull request with no Agent UAT line ready.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const train = require(path.join(ROOT, 'repo/scripts/toolkit-merge-train.cjs'));
const finder = require(path.join(ROOT, 'repo/scripts/toolkit-merge-train-finder.cjs'));
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
const { fixture: trainFixture } = require('./support/merge-train-fixture.cjs');
const checkFacts = require('./support/check-facts.cjs');
const { asked } = require('./support/writer-permissions.cjs');
const hostile = require('./support/hostile-inputs.cjs');
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');

const g2 = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/g2-verdict.cjs'));
const reviewCap = () => require(path.join(ROOT, 'skills/github-program-reconciler/scripts/review-cap.cjs'));

const G2_STAMP = 'Route: host-verified opus-5.6/xhigh pin=owner-claude/opus';
const G1_STAMP = 'Route: host-verified opus-5.6/high pin=owner-claude/BUILDER';
// A 40-hex head for pull request n: k 0 is its current head, 1 to 9 older ones.
const hx = (n, k = 0) => `${k.toString(16)}${n.toString(16).padStart(3, '0')}`.repeat(10);
const START = Date.parse('2026-12-06T09:00:00Z');
const iso = ms => new Date(ms).toISOString();

// A verdict comment: `counts` [lows, mediums] or null for no count lines; `findings` its Finding lines.
function verdictBody({ n, k = 0, result = 'PASS', counts = [0, 0], findings = [], carry = null }) {
  const lines = [`Toolkit-G2: ${result} ${hx(n, k)} tier=NORMAL`, G2_STAMP];
  if (counts) lines.push(`Lows: ${counts[0]}`, `Mediums: ${counts[1]}`);
  lines.push(...findings);
  if (carry) lines.push(`Carry: body-only uat=${carry}`);
  return `${lines.join('\n')}\n\nReview report.\n---\nReport: evidence/g2.md`;
}
const F = (id, kind = 'real', extra = '') => `Finding: ${id} kind=${kind} family=landing-shape${extra}`;
// An accepted Low's line, and the count line above it (#1467, INT-TK421-1807).
const A = (id, { kind = 'rare-untested', file = 'src/clock.cjs', not = ' not=guard,data,secret,people', why = ' why=needs a clock that runs backwards' } = {}) => `Accepted: ${id} kind=${kind} family=landing-shape file=${file}${not}${why}`;
const accepts = (...lines) => [`Accepted Lows: ${lines.length}`, ...lines];
const row = (pr, ids, tick = ' ') => `- [${tick}] **PR ${pr} G2 ${ids} (real, no tested fix):** found in review. Fix later.`;
const page = rows => `# TASK\n\n## WHY\n\nWhy.\n\n## DONE WHEN\n\n- [ ] A row of the task.\n${rows.join('\n')}\n\n## PLAN\n\nPlan.\n`;
const HOSTILE_PAGE = pr => [
  '# TASK', '', '## WHY', '', `- [ ] **PR ${pr} G2 L5 (real):** outside DONE WHEN`, '', '## DONE WHEN', '',
  `- [ ] **PR 999 G2 L5 (real):** another pull request`,
  `> - [ ] **PR ${pr} G2 L5 (real):** quoted`, '',
  '```', `- [ ] **PR ${pr} G2 L5 (real):** fenced`, '```', '',
  `<!-- - [ ] **PR ${pr} G2 L5 (real):** commented -->`, '',
  '- [ ] A parent row', `  - [ ] **PR ${pr} G2 L5 (real):** nested`,
  `- [ ] PR ${pr} G2 L5: not the tag`, `- [ ] **PR ${pr} G2 L5x (real):** not an id`, '',
].join('\n');

const OVER = '- **Over the size limit:** the finder and its index only work together';
const CONFIRMED = 'Over the size limit: confirmed';
const UNCONFIRMED = /cannot land: no reviewer confirmed its reason for going over the size limit: the verdict lacks the line `Over the size limit: confirmed`, which Toolkit \d+\.\d+\.\d+ or later can write; once the reason holds, the reviewer posts the verdict again with it$/;
// The census contract on the default branch, of a repository that sets a limit.
const LIMIT = JSON.stringify({ growth: { max_added_lines: 300 } });

// M1: the landing table (G0 plan, closure matrix M1), one pull request per row (number 100 + row).
// comments: verdicts oldest first, each { k (older head 1-9, 0 the head), result, counts, findings, who,
// carry }; tasks: the named tasks' pages; find / board: 'ready' or what the skip or verdict state says.
const ROWS = [
  { row: 1, comments: [{}], find: 'ready', board: 'ready' },
  { row: 2, comments: [{ counts: [2, 0], findings: [F('L1'), F('L2')] }], find: /lists 2 Lows: a fix is owed before it lands/, board: 'fix' },
  { row: 3, comments: [{ counts: null }], find: /cannot land: it has no `Lows:` and `Mediums:` lines/, board: 'invalid' },
  { row: 4, comments: [{ k: 1 }, {}], find: 'ready', board: 'ready' },
  { row: 5, comments: [{ k: 1 }, { counts: [2, 1], findings: [F('L1'), F('L2'), F('M1')] }], tasks: n => ({ 1: page([row(n, 'L1 and L2'), row(n, 'M1', 'x')]) }), find: 'ready', board: 'ready' },
  { row: 6, comments: [{ k: 1 }, { counts: [2, 0], findings: [F('L1'), F('L2')] }], tasks: n => ({ 1: page([row(n, 'L1')]) }), find: /round-2 PASS lists L2 with no row on #\d+: the controller adds/, board: 'rows', unrowed: ['L2'] },
  { row: 7, comments: [{ k: 1 }, { counts: [1, 0], findings: [F('L1', 'rare-untested')] }], tasks: n => ({ 1: page([row(n, 'L1')]) }), find: 'ready', board: 'ready' },
  { row: 8, comments: [{ k: 1 }, { counts: [2, 0], findings: [F('L1')] }], tasks: n => ({ 1: page([row(n, 'L1')]) }), find: /cannot land: its counts \(Lows 2, Mediums 0\) and its Finding lines \(1 L, 0 M\) differ/, board: 'invalid' },
  { row: 9, comments: [{ k: 1 }, { counts: [3, 0] }], find: /cannot land: a round-2 verdict with findings needs one `Finding:/, board: 'invalid' },
  { row: 10, comments: [{ k: 1 }, { result: 'FAIL' }], find: /its newest verdict for \w+ is FAIL/, board: 'fail' },
  { row: 11, comments: [{ k: 1 }, { result: 'FAIL', carry: 'NOT_REQUIRED' }], find: 'ready', board: 'fail' },
  { row: 12, comments: [1, 2, 3, 4, 5, 6, 7, 8].map(k => ({ k: 10 - k })).concat([{ counts: [0, 1], findings: [F('M1')] }]), tasks: n => ({ 1: page([row(n, 'M1')]) }), find: 'ready', board: 'ready', round: 9 },
  { row: 13, moved: true, comments: [{ k: 1, counts: [2, 0], findings: [F('L1'), F('L2')] }], find: /its PASS for \w+ lists 2 Lows: a fix is owed before it lands/, board: null },
  { row: 14, moved: true, comments: [{ k: 2 }, { k: 1, counts: [1, 0], findings: [F('L1')] }], tasks: n => ({ 1: page([row(n, 'L1')]) }), find: 'ready', board: null },
  { row: 15, comments: [{ k: 1, who: 'CONTRIBUTOR' }, { counts: [1, 0], findings: [F('L1')] }], find: /lists 1 Low: a fix is owed before it lands/, board: 'fix', round: 1 },
  { row: 16, comments: [{ k: 1 }, { counts: [1, 0], findings: [F('L1', 'rare-tested')] }], tasks: n => ({ 1: page([row(n, 'L1')]) }), find: /cannot land: Finding L1 is rare-tested with no `fix=`/, board: 'invalid' },
  { row: 17, comments: [{ k: 1 }, { counts: [1, 0], findings: [F('L1')] }], tasks: () => ({ 1: null }), find: /lists findings and the page of #\d+ could not be read/, board: 'unread' },
  { row: 18, noTask: true, comments: [{ k: 1 }, { counts: [1, 0], findings: [F('L1')] }], find: /cannot land: it names no task/, board: 'invalid' },
  { row: 19, comments: [{ k: 1, counts: [1, 0], findings: [F('L3')] }, { counts: [1, 0], findings: [F('L3')] }], tasks: n => ({ 1: page([row(n, 'L3')]) }), find: /cannot land: L3 was already used by an earlier verdict/, board: 'invalid' },
  { row: 20, comments: [{ k: 1 }, { counts: [1, 0], findings: [F('L5')] }], tasks: n => ({ 1: HOSTILE_PAGE(n) }), find: /round-2 PASS lists L5 with no row/, board: 'rows', unrowed: ['L5'] },
  { row: 21, comments: [{ counts: [1, 0], findings: [F('L1')] }, { counts: [1, 0], findings: [F('L1')] }], find: /lists 1 Low: a fix is owed before it lands/, board: 'fix', round: 1 },
  { row: 22, ownerTest: true, comments: [{}], find: /an owner-test pull request needs its own Agent UAT: PASSED/, board: 'ready', boardReady: false },
  { row: 23, comments: [{ k: 1 }, { counts: [1, 0], findings: [F('L1')] }], tasks: n => ({ 1: page([row(n + 1, 'L1')]), 2: page([row(n, 'L1')]) }), find: 'ready', board: 'ready' },
  // M3, Lows as rows (#1030 S3, INT-TK421-1643, -1644 pick 2A): a round-1 Low marked then=row lands once
  // it is a row, then=text once its row is ticked (the controller fixed the body or wording), and then=fix,
  // an unmarked Low (a verdict written before the mark) or any Medium still owes the builder's fix. Rows
  // 24, 25, 27, 28, 33 and 35 read `fix` on main.
  { row: 24, comments: [{ counts: [1, 0], findings: [F('L1', 'real', ' then=row')] }], tasks: () => ({ 1: page([]) }), find: /round-1 PASS lists L1 with no row on #\d+: the controller adds a `\*\*PR \d+ G2 <id> \(\.\.\.\)\*\*` DONE WHEN row for each \(Lows as rows: no fix round\)/, board: 'rows', unrowed: ['L1'] },
  { row: 25, comments: [{ counts: [2, 0], findings: [F('L1', 'real', ' then=row'), F('L2', 'rare-untested', ' then=row')] }], tasks: n => ({ 1: page([row(n, 'L1'), row(n, 'L2', 'x')]) }), find: 'ready', board: 'ready', round: 1 },
  { row: 26, comments: [{ counts: [2, 0], findings: [F('L1', 'real', ' then=row'), F('L2', 'real', ' then=fix')] }], tasks: n => ({ 1: page([row(n, 'L1')]) }), find: /lists 2 Lows: a fix is owed before it lands \(L2\)/, board: 'fix' },
  { row: 27, comments: [{ counts: [1, 0], findings: [F('L1', 'real', ' then=text')] }], tasks: n => ({ 1: page([row(n, 'L1')]) }), find: /round-1 PASS lists L1 with its row not ticked on #\d+: the controller fixes the pull request body or wording and ticks the row/, board: 'rows', unrowed: ['L1'], unticked: ['L1'] },
  { row: 28, comments: [{ counts: [1, 0], findings: [F('L1', 'real', ' then=text')] }], tasks: n => ({ 1: page([row(n, 'L1', 'x')]) }), find: 'ready', board: 'ready' },
  { row: 29, comments: [{ counts: [1, 1], findings: [F('L1', 'real', ' then=row'), F('M1')] }], tasks: n => ({ 1: page([row(n, 'L1 and M1')]) }), find: /lists 1 Low and 1 open Medium: a fix is owed before it lands \(M1\)/, board: 'fix' },
  { row: 30, comments: [{ counts: [2, 0], findings: [F('L1', 'real', ' then=row'), F('L2')] }], tasks: n => ({ 1: page([row(n, 'L1 and L2')]) }), find: /lists 2 Lows: a fix is owed before it lands \(L2\)/, board: 'fix' },
  { row: 31, comments: [{ k: 1 }, { counts: [1, 0], findings: [F('L1', 'real', ' then=fix')] }], tasks: n => ({ 1: page([row(n, 'L1')]) }), find: 'ready', board: 'ready', round: 2 },
  { row: 32, comments: [{ k: 1 }, { counts: [1, 0], findings: [F('L1', 'real', ' then=text')] }], tasks: n => ({ 1: page([row(n, 'L1')]) }), find: /round-2 PASS lists L1 with its row not ticked/, board: 'rows', unrowed: ['L1'], unticked: ['L1'] },
  { row: 33, comments: [{ counts: [1, 0], findings: [F('L1', 'real', ' then=row')] }], tasks: () => ({ 1: null }), find: /round-1 PASS lists findings and the page of #\d+ could not be read/, board: 'rows', boardSkip: true },
  { row: 34, noTask: true, comments: [{ counts: [1, 0], findings: [F('L1', 'real', ' then=row')] }], find: /cannot land: it names no task/, board: 'invalid' },
  { row: 35, comments: [{ counts: [2, 0], findings: [F('L1', 'real', ' then=row'), F('L2', 'real', ' then=text')] }], tasks: n => ({ 1: page([row(n, 'L1, L2', 'x')]) }), find: 'ready', board: 'ready' },
  { row: 36, comments: [{ counts: [0, 1], findings: [F('M1', 'real', ' then=row')] }], tasks: n => ({ 1: page([row(n, 'M1')]) }), find: /cannot land: Finding M1 is a Medium, so it takes no `then=`/, board: 'invalid' },
  // A fix round answers only the fix it owed: a round-1 verdict's then=row and then=text Lows still need
  // their rows (text ones ticked) whichever later round lands the pull request. Rows 37, 39 and 40 read
  // ready on the first build of S3; then=fix Lows and Mediums of an earlier round are fixed, not carried.
  ...[[37, [], /round-2 PASS lists L1, L2 with no row on #\d+ \(L1, L2 from an earlier round's verdict\): the controller adds a `\*\*PR \d+ G2 <id> \(\.\.\.\)\*\*` DONE WHEN row for each/, 'rows', ['L1', 'L2'], []],
    [38, [['L1'], ['L2', 'x']], 'ready', 'ready'],
    [39, [['L1'], ['L2']], /round-2 PASS lists L2 with its row not ticked on #\d+ \(L2 from an earlier round's verdict\): the controller fixes the pull request body or wording and ticks the row of L2/, 'rows', ['L2'], ['L2']],
  ].map(([n, rows, find, board, unrowed, unticked]) => ({ row: n, round: 2, comments: [{ k: 1, result: 'FAIL', counts: [3, 1], findings: [F('L1', 'real', ' then=row'), F('L2', 'real', ' then=text'), F('L3', 'real', ' then=fix'), F('M1')] }, {}],
    tasks: pr => ({ 1: page(rows.map(([ids, tick]) => row(pr, ids, tick))) }), find, board, unrowed, unticked })),
  { row: 40, comments: [{ k: 1, result: 'FAIL', counts: [2, 0], findings: [F('L1', 'real', ' then=row'), F('L2', 'real', ' then=fix')] }, { counts: [1, 0], findings: [F('L4', 'real', ' then=row')] }], tasks: n => ({ 1: page([row(n, 'L4')]) }), find: /round-2 PASS lists L1 with no row on #\d+ \(L1 from an earlier round's verdict\)/, board: 'rows', unrowed: ['L1'], round: 2 },
  { row: 41, comments: [{ k: 1, result: 'FAIL', counts: [1, 1], findings: [F('L1', 'real', ' then=fix'), F('M1')] }, {}], find: 'ready', board: 'ready', round: 2 },
  // PR 1823 G2 L2: a number Refs names that is a pull request has no task page, so its body's row tags count
  // for neither reader. Red on 3d869fd: find read that pull request's body as a task page through the REST
  // issues endpoint and landed the PR, while the sweep read it as an empty page.
  { row: 42, pullTask: 2, comments: [{ k: 1 }, { counts: [1, 0], findings: [F('L1')] }], tasks: n => ({ 1: page([]), 2: page([row(n, 'L1')]) }), find: /round-2 PASS lists L1 with no row on #542 or #642/, board: 'rows', unrowed: ['L1'] },
  // An accepted Low (#1467, INT-TK421-1807) needs no row and holds nothing, in any round, beside findings that do.
  { row: 43, comments: [{ findings: accepts(A('L1')) }], find: 'ready', board: 'ready' },
  { row: 44, comments: [{ counts: [1, 0], findings: [F('L1', 'rare-untested', ' then=row'), 'Proof: L1 input the stored report, section L1', ...accepts(A('L2'))] }], tasks: () => ({ 1: page([]) }), find: /round-1 PASS lists L1 with no row on #\d+:/, board: 'rows', unrowed: ['L1'] },
  { row: 45, comments: [{ k: 1, counts: [1, 0], findings: [F('L1', 'real', ' then=fix')] }, { findings: accepts(A('L2'), A('L3')) }], find: 'ready', board: 'ready', round: 2 },
  { row: 46, comments: [{ counts: [1, 0], findings: [F('L1', 'real', ' then=fix'), ...accepts(A('L2'))] }], find: /lists 1 Low: a fix is owed before it lands \(L1\)/, board: 'fix' },
  // Never a way past work: a Medium, one that happens, one with a tested fix, one with no reason or no statement
  // that it is no guard, work or data, secret or people finding, a count that hides one, and one an earlier round said to fix.
  ...[[47, accepts(A('M1'))], [48, accepts(A('L1', { kind: 'real' }))], [49, accepts(A('L1', { kind: 'rare-tested' }))], [50, accepts(A('L1', { why: '' }))],
    [51, accepts(A('L1', { why: ' why=rare' }))], [52, accepts(A('L1', { not: '' }))], [53, accepts(A('L1', { not: ' not=guard,data' }))],
    [59, accepts(A('L1', { not: ' not=guard,data,secret' }))]]
    .map(([n, findings]) => ({ row: n, comments: [{ findings }], find: /cannot land: an Accepted line does not read/, board: 'invalid' })),
  { row: 54, comments: [{ findings: [A('L1')] }], find: /cannot land: its `Accepted Lows:` count \(none\) and its Accepted lines \(1\) differ/, board: 'invalid' },
  { row: 55, comments: [{ k: 1, counts: [1, 0], findings: [F('L1', 'rare-untested', ' then=fix')] }, { findings: accepts(A('L1')) }], find: /cannot land: L1 was listed as a Finding by another verdict on this pull request, so what it owes stands/, board: 'invalid', round: 2 },
  { row: 56, comments: [{ k: 1, counts: [1, 0], findings: [F('L1', 'rare-untested', ' then=row')] }, { findings: accepts(A('L2')) }], tasks: () => ({ 1: page([]) }), find: /round-2 PASS lists L1 with no row on #\d+ \(L1 from an earlier round's verdict\)/, board: 'rows', unrowed: ['L1'] },
  // A verdict posted before the rule keeps its meaning: a rare-untested Low with no proof still needs its row, and an
  // unmarked one is still a fix owed.
  { row: 57, comments: [{ counts: [1, 0], findings: [F('L1', 'rare-untested', ' then=row')] }], tasks: () => ({ 1: page([]) }), find: /round-1 PASS lists L1 with no row on #\d+:/, board: 'rows', unrowed: ['L1'] },
  { row: 58, comments: [{ counts: [1, 0], findings: [F('L1', 'rare-untested')] }], find: /a fix is owed before it lands \(L1\)/, board: 'fix' },
  // More code than one pull request may add lands on a reason its reviewer confirmed (#2068 row 54), where the
  // repository sets a limit. Rows 60, 63, 64 and
  // 65 read ready on main (7f8ce5d849). One that only names what it builds on lands as it did, so a review from before counts.
  { row: 60, says: [OVER], comments: [{}], find: UNCONFIRMED, board: 'invalid' },
  { row: 61, says: [OVER], comments: [{ findings: [CONFIRMED] }], find: 'ready', board: 'ready' },
  { row: 62, says: ['- **Built on:** the shared page reader'], comments: [{}], find: 'ready', board: 'ready' },
  { row: 63, says: [OVER], comments: [{ k: 1, findings: [CONFIRMED] }, {}], find: UNCONFIRMED, board: 'invalid', round: 2 },
  { row: 64, says: [OVER], comments: [{ k: 1 }, { counts: [1, 0], findings: [F('L1')] }], tasks: n => ({ 1: page([row(n, 'L1')]) }), find: UNCONFIRMED, board: 'invalid' },
  { row: 65, says: [OVER], comments: [{ findings: ['', CONFIRMED] }], find: UNCONFIRMED, board: 'invalid' },
  { row: 66, says: [OVER], comments: [{ counts: [1, 0], findings: [F('L1')] }], find: /lists 1 Low: a fix is owed before it lands/, board: 'fix' },
  { row: 67, says: ['<!--', OVER, '-->'], comments: [{}], find: 'ready', board: 'ready' },
];

const prOf = spec => 100 + spec.row;
// Task numbers: 500 + row for the first named task, 600 + row for the second.
const taskOf = (spec, index) => (index === 1 ? 500 : 600) + spec.row;
function bodyOf(spec) {
  const n = prOf(spec);
  const tasks = spec.noTask ? [] : Object.keys(spec.tasks ? spec.tasks(n) : { 1: '' }).map(index => taskOf(spec, Number(index)));
  const uat = spec.ownerTest ? 'UAT: OWNER_TEST_NEEDED (try it)' : 'UAT: NOT_REQUIRED (internal)';
  return [`Change ${n}.`, '', ...(spec.says ? [...spec.says, ''] : []), G1_STAMP, 'Bump: patch', uat, '', ...tasks.map(task => `Refs #${task}`)].join('\n');
}
// Whether a named number is a pull request on GitHub (`pullTask`: its index), not a task.
const isPull = (spec, task) => Boolean(spec.pullTask) && task === taskOf(spec, spec.pullTask);
const pagesOf = spec => (spec.tasks ? Object.entries(spec.tasks(prOf(spec))).map(([index, text]) => [taskOf(spec, Number(index)), text]) : (spec.noTask ? [] : [[taskOf(spec, 1), page([])]]));

// The table through `find --live`: one run judges every row (a pull request is ready when it is not skipped).
function runFind(t, contract = LIMIT) {
  const f = trainFixture(t);
  t.mock.method(finder.LiveFacts.prototype, 'carries', () => true);
  const pulls = [];
  const comments = {};
  const heads = [];
  const issues = {};
  let minute = 0;
  for (const spec of ROWS) {
    const n = prOf(spec);
    const head = spec.moved ? hx(n, 9) : hx(n);
    pulls.push({ number: n, draft: false, user: { login: 'example-builder' }, base: { ref: 'main' }, head: { sha: head }, body: bodyOf(spec), title: `Change ${n}` });
    comments[n] = spec.comments.map(entry => ({ body: verdictBody({ n, ...entry }), user: { login: 'example-builder' }, author_association: entry.who || 'OWNER', created_at: iso(START + (minute += 1) * 60000), html_url: `https://example.test/c/${n}-${minute}` }));
    heads.push([head, [{ id: 1, name: 'validate', status: 'completed', conclusion: 'success' }]]);
    // Each named number as GitHub's REST issues endpoint answers it: a pull request carries `pull_request`.
    for (const [task, text] of pagesOf(spec)) if (typeof text === 'string') issues[task] = { number: task, body: text, ...(isPull(spec, task) ? { pull_request: { url: `https://example.test/pulls/${task}` } } : {}) };
  }
  const live = path.join(f.root, 'facts.json');
  fs.writeFileSync(live, JSON.stringify({ default_branch: 'main', viewer: 'example-builder', permissions: { 'example-builder': 'read' }, pulls, comments, ...checkFacts.liveAll(heads), files: Object.fromEntries(pulls.map(pull => [pull.number, ['b.txt']])), issues, contents: { 'main:repo/contracts/census-ratchets.json': contract } }));
  const result = train.run(['find', '--out', path.join(f.root, 'found.json'), '--live', live, '--pr', pulls.map(pull => pull.number).join(',')], f.repo, f.opts);
  const skips = new Map(result.skipped.map(line => [Number(/^#(\d+): /.exec(line)[1]), line.replace(/^#\d+: /, '')]));
  return { result, skips };
}

// The table through the sweep's live landing read (programme-state.cjs landingDue: boardingFacts, then
// boardingOf) against the fake GitHub. `refuseTasks` makes the task-page read fail.
function runBoard({ refuseTasks = false, contract = LIMIT } = {}) {
  const repository = 'acme/app';
  const github = new FakeGitHub({ repository, store: 'acme/state-store' });
  github.clock = START;
  github.boardingTasksRefused = refuseTasks;
  github.sizeLimitText = contract;
  const binding = state.validateBinding({ schema: state.SCHEMA.bindingV2, repository, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${repository}/` }, required_checks: ['validate'] });
  const green = [{ __typename: 'CheckRun', name: 'validate', status: 'COMPLETED', conclusion: 'SUCCESS', completedAt: iso(START), databaseId: 1, checkSuite: { app: { databaseId: 15368 }, workflowRun: { event: 'pull_request', file: { path: '.github/workflows/validate.yml' } } }, isRequired: false }];
  github.mainContexts = green;
  for (const spec of ROWS) {
    const n = prOf(spec);
    github.addPr(n, { head: spec.moved ? hx(n, 9) : hx(n), contexts: green, body: bodyOf(spec), createdAt: iso(START - 3600000) });
    for (const entry of spec.comments) github.addComment(n, { body: verdictBody({ n, ...entry }), association: entry.who || 'OWNER' });
    for (const [task, text] of pagesOf(spec)) {
      if (typeof text !== 'string') continue;
      if (isPull(spec, task)) github.addPr(task, { head: hx(task), body: text, merged: true, mergedAt: iso(START - 7200000) });
      else github.addIssue(task, { body: text });
    }
  }
  const due = state.landingDue({ reader: new state.ProgrammeGraphReader({ transport: github, repository }), binding, now: iso(START + 3600000) });
  return { due, verdict: n => (due.verdicts || []).find(entry => entry.number === n) || null, ready: new Set(due.ready.map(entry => entry.number)) };
}

test('M1 landing table through find --live: ready, fix, rows and invalid by the round cap', t => {
  const { skips } = runFind(t);
  const wrong = [];
  for (const spec of ROWS) {
    const skip = skips.get(prOf(spec));
    if (spec.find === 'ready' ? skip !== undefined : !(skip && spec.find.test(skip))) wrong.push(`row ${spec.row} (#${prOf(spec)}): expected ${spec.find}, got ${skip === undefined ? 'ready' : skip}`);
  }
  assert.deepEqual(wrong, []);
});

test('M1 landing table through the sweep\'s boarding read: the same answer as find, with the Agent UAT rule', () => {
  const { verdict, ready } = runBoard();
  const wrong = [];
  for (const spec of ROWS) {
    const n = prOf(spec);
    const entry = verdict(n);
    const isReady = ready.has(n);
    const wantReady = spec.board === 'ready' && spec.boardReady !== false;
    if (isReady !== wantReady) wrong.push(`row ${spec.row} (#${n}): ready ${isReady}, expected ${wantReady}`);
    if (spec.board === null) { if (entry) wrong.push(`row ${spec.row}: a verdict at a moved head`); continue; }
    if (spec.row === 17 || spec.boardSkip) continue; // the page read here succeeds; the refused read is its own test
    if (entry?.state !== spec.board) wrong.push(`row ${spec.row} (#${n}): state ${entry?.state}, expected ${spec.board}`);
    if (spec.unrowed && JSON.stringify(entry?.unrowed) !== JSON.stringify(spec.unrowed)) wrong.push(`row ${spec.row}: unrowed ${JSON.stringify(entry?.unrowed)}`);
    if (JSON.stringify(entry?.unticked || []) !== JSON.stringify(spec.unticked || [])) wrong.push(`row ${spec.row}: unticked ${JSON.stringify(entry?.unticked)}`);
    if (spec.round && entry?.round !== spec.round) wrong.push(`row ${spec.row}: round ${entry?.round}, expected ${spec.round}`);
  }
  assert.deepEqual(wrong, []);
});

// Red when another repository's description is read for the two bullets (PR 2406 G2 M1).
test('a repository that sets no size limit lands a description with those words as it always did', t => {
  const rows = ROWS.filter(spec => spec.says).map(prOf);
  const asked = ROWS.filter(spec => spec.find === UNCONFIRMED).map(prOf);
  for (const [name, contract] of [['no contract', null], ['a contract with no limit', '{"schema":"toolkit-census-ratchets/v1"}']]) {
    const [found, board] = [runFind(t, contract), runBoard({ contract })];
    const held = asked.filter(n => found.skips.has(n) || !board.ready.has(n));
    assert.deepEqual(held, [], name);
    assert.ok(rows.length > held.length);
  }
  for (const contract of ['{"growth":{}}', 'not json']) assert.deepEqual(asked.filter(n => !runBoard({ contract }).ready.has(n)), asked, contract);
  // Not read is said as that, and is no landing.
  const cap = reviewCap();
  const comments = [{ body: verdictBody({ n: 160 }), author_association: 'OWNER', created_at: iso(START) }];
  const land = limited => cap.landingReview({ comments, verdict: finder.verdictFor(comments, hx(160)), number: 160, body: OVER, limited });
  const unread = land(() => cap.setsLimit(() => { throw new Error('GitHub did not answer'); }));
  assert.equal(unread.state, 'unread');
  assert.match(cap.skipText(unread, { number: 160, head: hx(160) }), /needs one more read and whether this repository limits what one pull request may add could not be read: run it again$/);
  assert.equal(land(() => false).state, 'ready');
  const { reviewCapItems } = require(path.join(ROOT, 'repo/scripts/toolkit-owed-landing-items.cjs'));
  const note = unrowed => reviewCapItems({ verdicts: [{ ...unread, unrowed, number: 160, head: hx(160), verdict: 'PASS' }] }).notes[0].text;
  assert.match(note([]), /so whether its G2 PASS can land was not checked$/);
  assert.match(note(['L1']), /so whether its G2 findings have rows was not checked$/);
});

test('M1 row 17: a task-page read that fails leaves a round-2 PASS with findings unread, never ready, and the rest decided', () => {
  const { verdict, ready } = runBoard({ refuseTasks: true });
  for (const row of [5, 6, 7, 12, 17, 23, 24, 25, 27, 28, 31, 32, 33, 35, 37, 38, 39, 40, 44, 56, 57]) {
    assert.equal(verdict(100 + row).state, 'unread', `row ${row}`);
    assert.equal(ready.has(100 + row), false, `row ${row}`);
  }
  assert.equal(ready.has(101), true, 'a verdict that needs no page still lands');
  assert.equal(verdict(102).state, 'fix');
});

// Replay of the four round-2 PASSes of 6 Dec 2026 (shapes of their public verdict comments): with a block
// and tagged rows each lands; the count lines alone (their real shape) never do, and PR 1817's count-less
// PASS is invalid where it read as clean.
test('replay: the 1813, 1814 and 1815 round-2 shapes land once their findings are blocks and rows; 1817\'s count-less PASS does not', () => {
  const cap = reviewCap();
  const comment = (body, minute) => ({ body, author_association: 'OWNER', created_at: iso(START + minute * 60000) });
  const real = [[1813, 3, 0], [1814, 5, 0], [1815, 2, 0]];
  for (const [pr, lows, mediums] of real) {
    const round1 = comment(`Toolkit-G2: PASS ${hx(pr, 1)} tier=RISKY\n${G2_STAMP}\nLows: 4\nMediums: 1\n\nG2 round 1.`, 1);
    const asWritten = comment(`Toolkit-G2: PASS ${hx(pr)} tier=RISKY\n${G2_STAMP}\nLows: ${lows}\nMediums: ${mediums}\n\nDelta G2, round 2 of 2.`, 2);
    const verdict = finder.verdictFor([round1, asWritten], hx(pr));
    const body = `Change.\n\nRefs #1467`;
    assert.equal(cap.landingReview({ comments: [round1, asWritten], verdict, number: pr, body, issueBody: () => page([]) }).state, 'invalid', `${pr} as written`);
    const ids = Array.from({ length: lows }, (_, index) => `L${index + 5}`);
    const blocked = comment(`Toolkit-G2: PASS ${hx(pr)} tier=RISKY\n${G2_STAMP}\nLows: ${lows}\nMediums: ${mediums}\n${ids.map(id => F(id)).join('\n')}\n\nDelta G2, round 2 of 2.`, 2);
    const review = cap.landingReview({ comments: [round1, blocked], verdict: finder.verdictFor([round1, blocked], hx(pr)), number: pr, body, issueBody: () => page(ids.map(id => row(pr, id))) });
    assert.deepEqual([review.state, review.round], ['ready', 2], `${pr} with block and rows`);
  }
  const countless = comment(`Toolkit-G2: PASS ${hx(1817)} tier=RISKY\n${G2_STAMP}\n\nDelta G2, round 2 of 2. M2, M3, L4 and L5 below.`, 2);
  const review = cap.landingReview({ comments: [countless], verdict: finder.verdictFor([countless], hx(1817)), number: 1817, body: 'Refs #1321', issueBody: () => page([]) });
  assert.equal(review.state, 'invalid');
});

test('the findings block reader: exact shapes only', () => {
  const { readBlock } = reviewCap();
  const ok = lines => readBlock(['Route: x', ...lines]);
  assert.deepEqual(ok(['Lows: 0', 'Mediums: 0']).ok, true);
  assert.deepEqual(ok(['Rows: 3, 4 (part)', 'Mediums: 1', 'Lows: 1', F('M1'), F('L2', 'rare-tested', ' fix=evidence/g2/fix.patch')]).findings.map(entry => [entry.id, entry.kind, entry.fix]),
    [['M1', 'real', null], ['L2', 'rare-tested', 'evidence/g2/fix.patch']]);
  assert.equal(ok(['Lows: 1', 'Mediums: 0', F('L1', 'rare-tested', ' fix=https://github.com/acme/app/pull/1#issuecomment-1')]).ok, true);
  // M3 rows 9 and 14: then= on a Low only, once, one of row, fix or text, after any fix=.
  assert.deepEqual(ok(['Lows: 3', 'Mediums: 1', F('L1', 'real', ' then=row'), F('L2', 'rare-tested', ' fix=evidence/g2/fix.patch then=fix'), F('L3', 'real', ' then=text'), F('M1')]).findings.map(entry => [entry.id, entry.then]),
    [['L1', 'row'], ['L2', 'fix'], ['L3', 'text'], ['M1', null]]);
  assert.equal(ok(['Lows: 1', 'Mediums: 0', F('L1')]).findings[0].then, null, 'an unmarked Low still reads (a verdict written before the mark)');
  const refused = [
    [['Lows: 0', 'Mediums: 1', F('M1', 'real', ' then=fix')], /Finding M1 is a Medium, so it takes no `then=`/],
    [['Lows: 1', 'Mediums: 0', F('L1', 'real', ' then=other')], /Finding line does not read/],
    [['Lows: 1', 'Mediums: 0', F('L1', 'real', ' then=Row')], /Finding line does not read/],
    [['Lows: 1', 'Mediums: 0', F('L1', 'real', ' then=row then=fix')], /Finding line does not read/],
    [['Lows: 1', 'Mediums: 0', F('L1', 'real', ' then=')], /Finding line does not read/],
    [['Lows: 1', 'Mediums: 0', F('L1', 'real', ' then = row')], /Finding line does not read/],
    [['Lows: 1', 'Mediums: 0', F('L1', 'rare-tested', ' then=row fix=evidence/a')], /Finding line does not read/],
    [['Mediums: 0'], /no `Lows:` line/],
    [['Lows: 0'], /no `Mediums:` line/],
    [['Lows: 0', 'Lows: 0', 'Mediums: 0'], /two `Lows:` lines/],
    [['Lows: 01', 'Mediums: 0'], /count line does not read/],
    [['lows: 0', 'Mediums: 0'], /count line does not read/],
    [['Lows: 1', 'Mediums: 0', F('L1'), F('L2')], /differ/],
    [['Lows: 0', 'Mediums: 0', F('M1')], /differ/],
    [['Lows: 1', 'Mediums: 0', F('L1'), F('L1')], /listed twice/],
    [['Lows: 1', 'Mediums: 0', 'Finding: L-A kind=real family=x'], /Finding line does not read/],
    [['Lows: 1', 'Mediums: 0', 'Finding: L0 kind=real family=x'], /Finding line does not read/],
    [['Lows: 1', 'Mediums: 0', 'Finding: L100 kind=real family=x'], /Finding line does not read/],
    [['Lows: 1', 'Mediums: 0', 'Finding: L1 kind=bad family=x'], /Finding line does not read/],
    [['Lows: 1', 'Mediums: 0', 'Finding: L1 kind=real family=Has-Caps'], /Finding line does not read/],
    [['Lows: 1', 'Mediums: 0', 'Finding: L1 kind=real family=two words'], /Finding line does not read/],
    [['Lows: 1', 'Mediums: 0', `Finding: L1 kind=real family=${'a'.repeat(41)}`], /Finding line does not read/],
    [['Lows: 1', 'Mediums: 0', 'Finding: L1 kind=real family=x fix=evidence/a'], /takes no `fix=`/],
    [['Lows: 1', 'Mediums: 0', 'Finding: L1 kind=rare-untested family=x fix=evidence/a'], /takes no `fix=`/],
    [['Lows: 1', 'Mediums: 0', 'Finding: L1 kind=rare-tested family=x'], /no `fix=`/],
    [['Lows: 1', 'Mediums: 0', 'Finding: L1 kind=rare-tested family=x fix=evidence/../outside'], /climbs out/],
    [['Lows: 1', 'Mediums: 0', 'Finding: L1 kind=rare-tested family=x fix=http://plain.test/x'], /Finding line does not read/],
    [['Lows: 1', 'Mediums: 0', 'finding: L1 kind=real family=x'], /Finding line does not read/],
  ];
  for (const [lines, why] of refused) {
    const read = ok(lines);
    assert.equal(read.ok, false, JSON.stringify(lines));
    assert.match(read.problem, why, JSON.stringify(lines));
  }
});

test('the findings block reader refuses hostile Finding and count lines (hostile-inputs)', () => {
  const { readBlock } = reviewCap();
  const good = ['Route: x', 'Lows: 1', 'Mediums: 0', F('L1')];
  assert.equal(readBlock(good).ok, true);
  const accepts = text => readBlock(text.split(/\r?\n/)).ok;
  // Every break, BOM and tab variant of the block, then the shared hostile shapes put on the Finding line.
  const shapes = hostile.variants(good.join('\n')).filter(shape => shape.id !== 'tabs')
    .concat(hostile.cases(['line-breaks', 'invisible', 'free-text'], ['text']).map(shape => ({ id: shape.id, text: [...good.slice(0, 3), `${F('L1')}${shape.text}`].join('\n') })))
    .concat([
      { id: 'zero-width-in-id', text: [...good.slice(0, 3), F('L1').replace('L1', `L${String.fromCodePoint(0x200b)}1`)].join('\n') },
      { id: 'nul', text: [...good.slice(0, 3), `${F('L1')}${String.fromCodePoint(0)}`].join('\n') },
      { id: 'cr-inside', text: [...good.slice(0, 3), F('L1').replace(' kind', `${String.fromCodePoint(0x0d)} kind`)].join('\n') },
      { id: 'nbsp', text: [...good.slice(0, 3), F('L1').replace(' kind', `${String.fromCodePoint(0xa0)}kind`)].join('\n') },
      { id: 'overlong', text: [...good.slice(0, 3), `${F('L1')}${' '.repeat(500)}`].join('\n') },
      { id: 'cyrillic-lows', text: ['Route: x', `L${String.fromCodePoint(0x043e)}ws: 0`, 'Mediums: 0'].join('\n') },
      { id: 'zero-width-in-then', text: [...good.slice(0, 3), F('L1', 'real', ` then=r${String.fromCodePoint(0x200b)}ow`)].join('\n') },
      { id: 'cyrillic-then', text: [...good.slice(0, 3), F('L1', 'real', ` then=r${String.fromCodePoint(0x043e)}w`)].join('\n') },
      { id: 'then-free-text', text: [...good.slice(0, 3), F('L1', 'real', ' then=row, later')].join('\n') },
    ]);
  hostile.expectDefaultDeny(assert, accepts, shapes, { allow: ['crlf'] });
  const large = hostile.timing(text => readBlock(text.split('\n')), size => ['Route: x', 'Lows: 1', 'Mediums: 0', F('L1'), ...Array.from({ length: Math.ceil(size / 20) }, () => 'Rows: 1, 2, 3')].join('\n'));
  assert.ok(large.ok, large.message);
});

test('an accepted Low and a Proof line: exact shapes only, and proof is asked for only of a rare-untested then=row Low', () => {
  const { readBlock, proofProblems, acceptedIn } = reviewCap();
  const zero = ['Route: x', 'Lows: 0', 'Mediums: 0'];
  assert.deepEqual(readBlock([...zero, ...accepts(A('L1', { file: 'app/[id]/page.tsx:12-30' }), A('L2'))]).accepted,
    [{ id: 'L1', family: 'landing-shape', file: 'app/[id]/page.tsx', why: 'needs a clock that runs backwards' }, { id: 'L2', family: 'landing-shape', file: 'src/clock.cjs', why: 'needs a clock that runs backwards' }]);
  for (const [lines, why] of [
    [[...accepts(A('L1')), A('L1')], /L1 is accepted twice/],
    [['Accepted Lows: 2', A('L1')], /count \(2\) and its Accepted lines \(1\) differ/],
    [['Accepted Lows: 1'], /count \(1\) and its Accepted lines \(0\) differ/],
    [['Accepted Lows: 1', 'Accepted Lows: 1', A('L1')], /two `Accepted Lows:` lines/],
    [[...accepts(A('L1')).map(line => `- ${line}`)], /an Accepted line does not read/],
    [['Accepted L1: rare'], /an Accepted line does not read/],
    ...['../secret.txt', 'a/../../b', '/etc/passwd', 'C:/Users/x', '~/notes', 'a\\b', 'two words', 'https://example.test/x'].map(file => [accepts(A('L1', { file })), /an Accepted line does not read/]),
    ...['x', 'n/a', 'not tested', '- - -'].map(text => [accepts(A('L1', { why: ` why=${text}` })), /an Accepted line does not read/]),
    [accepts(A('L1', { why: ` why=${'long '.repeat(80)}` })), /longer than 400/],
    [accepts(A('L1', { why: ` why=it cannot${String.fromCodePoint(0x2019)}t happen here` })), /not printable ASCII: `Accepted: L1 /],
  ]) { const read = readBlock([...zero, ...lines]); assert.equal(read.ok, false, lines.join('|')); assert.match(read.problem, why, lines.join('|')); }
  assert.match(readBlock(['Lows: 1', 'Mediums: 0', F('L1', 'real', ' then=row'), ...accepts(A('L1'))]).problem, /L1 is both a Finding and accepted/);
  const proof = (kind, then, ...lines) => proofProblems(readBlock(['Lows: 1', 'Mediums: 0', F('L1', kind, kind === 'rare-tested' ? ` fix=evidence/a then=${then}` : ` then=${then}`), ...lines]));
  for (const line of ['Proof: L1 input the stored report, section L1', 'Proof: L1 trace src/clock.cjs:12', 'Proof: L1 guard may let a push through', 'Proof: L1 data may drop a saved row', 'Proof: L1 secret prints a token name', 'Proof: L1 people somebody acts on a wrong result']) assert.deepEqual(proof('rare-untested', 'row', line), [], line);
  for (const [kind, then] of [['real', 'row'], ['rare-tested', 'row'], ['rare-untested', 'fix'], ['rare-untested', 'text']]) assert.deepEqual(proof(kind, then), [], `${kind} ${then} asks for none`);
  assert.match(proof('rare-untested', 'row').join(), /^L1 is rare-untested and marked then=row with no proof: add `Proof: <L id> <input\|trace>.*else accept it with one `Accepted: /);
  for (const line of ['Proof: L1 input', 'Proof: L1 input x', 'Proof: L1 maybe the stored report says', 'Proof: M1 input the stored report says', '- Proof: L1 input the stored report says']) assert.match(proof('rare-untested', 'row', line).join(), /a Proof line does not read.*L1 is rare-untested/, line);
  assert.match(proof('real', 'row', 'Proof: L2 input the stored report says').join(), /the Proof line for L2 names no Low/);
  // The landing never judges a Proof line: a verdict is not held for one.
  assert.equal(readBlock([...zero, 'Proof: whatever']).ok, true);
  // The later search reads each accepted Low that reads, whatever the rest of the header says, from a verdict only.
  const said = `Toolkit-G2: FAIL ${hx(1)} tier=NORMAL\n${G2_STAMP}\n${A('L1')}\n${A('L2', { not: '' })}\n\n${A('L3')}`;
  assert.deepEqual([acceptedIn(said).accepted.map(({ id }) => id), acceptedIn(said).unread], [['L1'], 1]);
  assert.deepEqual(acceptedIn(`Quoted:\n${said}`), { accepted: [], unread: 0 });
});

// PR 2367 G2 L1: a refused line says where it stops reading and what is due there. Each row: the line, what its refusal must name.
test('a refused Accepted, Proof or header line names the word that stopped it', () => {
  const { readBlock, proofProblems } = reviewCap();
  const wrong = [];
  const zero = ['Lows: 0', 'Mediums: 0', 'Accepted Lows: 1'];
  const good = A('L1');
  const inAccepted = [
    [good.replace('L1', 'M1'), /at `M1 kind=.*a Medium is never accepted/], [good.replace('L1', 'L1, L2'), /at `L1, L2 kind=.*next is the id of one Low/],
    [good.replace('rare-untested', 'real'), /at `kind=real .*next is `kind=rare-untested`/], [good.replace('landing-shape', 'Landing'), /at `family=Landing .*small letters/],
    [good.replace('src/clock.cjs', '/etc/x'), /at `file=\/etc\/x .*one path inside the repository/], [good.replace('src/clock.cjs', 'a/../../b'), /`a\/\.\.\/\.\.\/b` climbs out/],
    [good.replace('src/clock.cjs', 'n/a'), /`file=n\/a` names no file/], [good.replace(',people', ''), /at `not=guard,data,secret why=.*all four in that order/],
    [good.replace('guard,data', 'data,guard'), /at `not=data,guard.*all four in that order/], [good.replace(/ why=.*/, ''), /at `not=guard,data,secret,people`/],
    [good.replace(/why=.*/, 'why=rare'), /`rare` says too little/], [good.replace(/why=.*/, 'why=needs a clock that runs back Finding: M12 kind=real'), /`Finding: M12` stands inside it/],
    [`- ${good}`, /at `- Accepted: .*starts with exactly `Accepted: `/], [`${good}${String.fromCodePoint(0x2014)}so`, /U\+2014 after `/], [`${good}${' x'.repeat(200)}`, /longer than 400 characters \(it has \d+\): `Accepted: L1/],
  ];
  for (const [line, want] of inAccepted) { const { problem } = readBlock([...zero, line]); if (!want.test(problem || '')) wrong.push(`${line.slice(0, 120)}: ${(problem || 'taken').slice(0, 200)}`); }
  const said = line => proofProblems(readBlock(['Lows: 1', 'Mediums: 0', F('L1', 'rare-untested', ' then=row'), line])).join('; ');
  const inProof = [
    ...['no check stops a push that names two remotes', 'nothing is saved when the disk is full', 'never told that the order failed', 'not one caller reads the answer', 'without a lock two writers meet', 'None of the callers look at it', '"no" guard is asked here']
      .map(text => [`Proof: L1 guard ${text}`, new RegExp(`it opens with \`${/[A-Za-z]+/.exec(text)[0]}\`, which reads as there being no proof`)]),
    ['Proof: L1 trace a.cjs', /`a\.cjs` says too little: use at least three words/], ['Proof: L1 trace: src/a.cjs:12 loops', /at `trace: src.*next is one of `input`/], ['Proof: L1 data,people may drop a row', /at `data,people may.*next is one of/],
    ['Proof: M1 trace src/a.cjs:12 loops', /at `M1 trace.*a Medium takes no Proof line/], ['proof: L1 trace src/a.cjs:12 loops', /at `proof: L1.*starts with exactly `Proof: `/], ['Proof: L1 trace', /at `trace`.*then words/], ['Proof: L1 input the report Accepted: L2 kind=x', /`Accepted: L2` stands inside it/],
  ];
  for (const [line, want] of inProof) { const text = said(line); if (!want.test(text) || !/no proof that reads: add/.test(text)) wrong.push(`${line}: ${text.slice(0, 200)}`); }
  // A sentence with such a word further in, or one that only starts like it, is taken.
  for (const text of ['guard a push that names two remotes meets no check', 'data a full disk saves nothing at all', 'trace notes.cjs:12 never closes the file', 'input None.txt is read as text', 'guard nobody checks a second remote']) if (said(`Proof: L1 ${text}`)) wrong.push(`${text}: refused`);
  assert.deepEqual(wrong, [], `${wrong.length} wrong over ${inAccepted.length + inProof.length + 5} inputs`);
});

// PR 2367 G2 L5: a Finding or count line in a verdict's header is counted or refused, never passed over, whatever marks stand before it.
test('no Finding or count line in a header is passed over, and ordinary header lines still are', () => {
  const { readBlock, landingReview } = reviewCap();
  const wrong = [];
  const zero = ['Route: x', 'Rows #5: 1, 2 (part)', 'Lows: 0', 'Mediums: 0'];
  const low = F('L2', 'real', ' then=row');
  const marks = ['- ', '* ', '+ ', '> ', '> > ', '1. ', '2) ', '**', '__', '`', '~~', '# ', '- [ ] ', '- [x] ', '| ', '(', '"', '\t', '1.  **'];
  const lines = [...marks.map(mark => `${mark}${low}`), low.replace('Finding:', '**Finding:**'), low.replace('Finding: ', 'FINDING: '), `New ${low}`, `Report: evidence/x ${low}`, 'Finding L2: it can lose a row', 'A finding: M1 loses a row',
    ...['- Lows: 1', '> Mediums: 2', '**Lows:** 1', '| Lows | 1 |']];
  for (const line of lines) if (readBlock([...zero, line]).ok) wrong.push(`${line}: passed over`);
  for (const line of ['Findings are in the report', 'Report: evidence/g2/REPORT.md', 'Review class: merge-resolution from=abc', 'Carry: body-only uat=NOT_REQUIRED', 'Assignment: g2-1-findings', 'The next finding is in the report', '---', 'See L2 and M1 below']) if (!readBlock([...zero, line]).ok) wrong.push(`${line}: refused`);
  // Another verdict's marked line still counts there: what it lists cannot be accepted away, or its id used again.
  const entry = (k, minute, ...rest) => ({ body: [`Toolkit-G2: ${k === 1 ? 'FAIL' : 'PASS'} ${hx(5, k)} tier=NORMAL`, G2_STAMP, ...rest].join('\n'), author_association: 'OWNER', created_at: iso(START + minute * 60000) });
  const land = (...lines2) => { const comments = [entry(1, 1, 'Lows: 1', 'Mediums: 0', `- **${F('L1', 'real', ' then=row')}**`), entry(2, 2, ...lines2)]; return landingReview({ comments, verdict: g2.verdictFor(comments, hx(5, 2)), number: 5, body: 'Refs #7', issueBody: () => '' }).state; };
  for (const [what, want, got] of [['accepted away', 'invalid', land('Lows: 0', 'Mediums: 0', ...accepts(A('L1')))], ['its row is still owed', 'rows', land('Lows: 0', 'Mediums: 0')], ['its id used again', 'invalid', land('Lows: 1', 'Mediums: 0', F('L1', 'real', ' then=row'))]]) if (want !== got) wrong.push(`${what}: ${got}, not ${want}`);
  assert.deepEqual(wrong, [], `${wrong.length} wrong over ${lines.length + 11} inputs`);
});

test('rounds: writers\' verdicts in the order first written, the same first line once', () => {
  const { roundOf } = reviewCap();
  const c = (k, minute, who = 'OWNER', result = 'PASS') => ({ body: `Toolkit-G2: ${result} ${hx(1, k)} tier=NORMAL\n${G2_STAMP}`, author_association: who, created_at: iso(START + minute * 60000) });
  const comments = asked([c(1, 1), c(1, 2), c(2, 3, 'NONE'), c(0, 4)]);
  assert.equal(roundOf(comments, `Toolkit-G2: PASS ${hx(1, 1)} tier=NORMAL`), 1);
  assert.equal(roundOf(comments, `Toolkit-G2: PASS ${hx(1, 0)} tier=NORMAL`), 2, 'a duplicate counts once and a non-writer not at all');
  assert.equal(roundOf([c(0, 5), c(1, 1)], `Toolkit-G2: PASS ${hx(1, 0)} tier=NORMAL`), 2, 'by when it was written, not list order');
  assert.equal(roundOf([c(0, 1, 'OWNER', 'FAIL'), c(0, 2)], `Toolkit-G2: PASS ${hx(1, 0)} tier=NORMAL`), 2, 'a FAIL and a PASS at one head are two rounds');
});

test('row tags: only a top-level DONE WHEN checkbox item with this pull request\'s tag counts', () => {
  const { rowTags } = reviewCap();
  assert.deepEqual([...rowTags(HOSTILE_PAGE(120), 120).keys()], []);
  assert.deepEqual([...rowTags(page([row(7, 'L1, L2 and M3'), row(7, 'L4', 'x'), '- [ ] **PR 7 G2d M5:** delta, no kind', '* [X] **PR 7 G2 L6 (nit):** star bullet']), 7).keys()].sort(), ['L1', 'L2', 'L4', 'L6', 'M3', 'M5']);
  assert.deepEqual([...rowTags(page([row(7, 'L1')]).replace(/\n/g, '\r\n'), 7).keys()], ['L1'], 'CRLF pages read alike');
  assert.deepEqual([...rowTags(`## DONE WHEN\n\n<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN ROWS v2 toolkit=1.0.0 sha256=000000000000 -->\n${row(7, 'L1')}\n<!-- AI-AGENT-TOOLKIT:programme-state:END ROWS -->\n`, 7).keys()], [], 'not inside a generated block');
});
