'use strict';

// The merge train finder picks ready pull requests from GitHub facts (here a --live file) and writes
// the manifest build takes; it reads only, and every refusal names its reason.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const train = require('../scripts/toolkit-merge-train.cjs');
const finder = require('../scripts/toolkit-merge-train-finder.cjs');
const { fixture } = require('./support/merge-train-fixture.cjs');
const checkFacts = require('./support/check-facts.cjs');
const { asked } = require('./support/writer-permissions.cjs');

const sha = n => String(n).repeat(40).slice(0, 40);
const at = minutes => new Date(Date.UTC(2026, 10, 15, 0, minutes)).toISOString();
// Route stamps (toolkit-gate-route.cjs): the G2 one is the verdict's second line, the G1 one a body line.
const G2_STAMP = 'Route: host-verified opus-5.6/xhigh pin=owner-claude/opus';
const G1_STAMP = 'Route: host-verified opus-5.6/high pin=owner-claude/BUILDER';
// The signed-in account the finder acts for (its --live `viewer`), which opens and reviews every pull
// request here unless a test says otherwise.
const ME = 'example-builder';
const verdict = (head, { result = 'PASS', tier = 'NORMAL', who = 'OWNER', by = ME, when = 1, route = G2_STAMP, counts = 'Lows: 0\nMediums: 0\n' } = {}) => ({
  body: `Toolkit-G2: ${result} ${head} tier=${tier}\n${route === null ? '' : `${route}\n`}${counts}---\nReport: evidence/g2.md`, user: { login: by }, author_association: who, created_at: at(when), html_url: `https://example.test/c/${head.slice(0, 4)}-${when}`,
});
const green = [{ id: 1, name: 'validate', status: 'completed', conclusion: 'success' }];
const pull = (number, extra = {}) => ({
  number, draft: false, user: { login: ME }, base: { ref: 'main' }, head: { sha: sha(number) },
  body: `Change ${number}.\n\n${G1_STAMP}\nBump: patch\nUAT: NOT_REQUIRED (internal)\n\nRefs #${number + 100}`, ...extra,
});

// A ready pull request: PASS at its head, green checks, Bump and UAT lines, no version file.
function ready(number, extra = {}) {
  return { pull: pull(number, extra.pull), comments: extra.comments || [verdict(sha(number))], checks: extra.checks || green, files: extra.files || ['b.txt'] };
}

function facts(f, entries, more = {}) {
  const file = path.join(f.root, 'facts.json');
  fs.writeFileSync(file, JSON.stringify({
    default_branch: 'main', viewer: ME, permissions: { [ME]: 'read' }, queue: {},
    pulls: [...entries.map(entry => entry.pull), ...(more.pulls || [])],
    comments: Object.fromEntries(entries.map(entry => [entry.pull.number, entry.comments])),
    ...checkFacts.liveAll(entries.map(entry => [entry.pull.head.sha, entry.checks])),
    files: Object.fromEntries(entries.map(entry => [entry.pull.number, entry.files])),
  }));
  return file;
}

const find = (f, live, out = path.join(f.root, 'found.json')) => ({ result: train.run(['find', '--out', out, '--live', live], f.repo, f.opts), out });

test('verdicts: only an exact first line from a writer counts, and the newest for the head wins', () => {
  const head = sha(7);
  assert.equal(finder.verdictFor([verdict(head)], head).verdict, 'PASS');
  assert.equal(finder.verdictFor(asked([verdict(head, { who: 'CONTRIBUTOR' })]), head), null, 'a non-writer is ignored');
  assert.equal(finder.verdictFor(asked([verdict(head, { who: 'NONE' })]), head), null);
  assert.equal(finder.verdictFor([{ ...verdict(head), body: `Looks good.\nToolkit-G2: PASS ${head} tier=NORMAL` }], head), null, 'not the first line');
  assert.equal(finder.verdictFor([verdict(sha(8))], head), null, 'another head');
  assert.equal(finder.verdictFor([verdict(head, { when: 1 }), verdict(head, { result: 'FAIL', when: 2 })], head).verdict, 'FAIL');
  assert.equal(finder.verdictFor([verdict(head, { result: 'FAIL', when: 1 }), verdict(head, { tier: 'RISKY', when: 2 })], head).tier, 'RISKY');
  const head7 = sha(7);
  assert.deepEqual(finder.missingChecks(finder.liveChecks(checkFacts.live(head7, [{ id: 1 }, { id: 2, conclusion: 'failure' }]), head7), ['validate']), ['validate'], 'the latest run counts');
  assert.deepEqual(finder.memberLines('x\n## Pack changes\n\n- row-1: why\n- row-2: why\n\n## Next\n- not this').pack, ['- row-1: why', '- row-2: why']);
});

test('Pack changes stop at the body lines after them, so a train body never copies a member UAT, Bump or programme block', () => {
  // A real member body shape (a G1 body on 24 November 2026): the Pack changes section runs straight
  // into the UAT, Agent UAT, Bump and Refs lines and the programme-state block, with no heading.
  const body = [
    '## CHECKED', '', '- Tests pass.', '',
    '## Pack changes', '',
    '9 CARD rows added; one changed:', '',
    '- `MERGE.card-agent-merge-question-task-auto-merge`: question shortened under 120 characters so the new length rule does not refuse it; what it tests is unchanged.', '',
    'UAT: NOT_REQUIRED (nothing for the owner to run: the agent asks in its closing message instead)',
    'Agent UAT: OWED (after merge, fresh desktop chat on the installed build: text then card refused, card first shown)', '',
    'Bump: minor', '', 'Refs #1467', '',
    '<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN STATE v2 toolkit=3.169.0 sha256=8bf66b9efd45 -->',
    '<!-- programme-pr-status pr=1482 -->', '# STATUS', '', '#1467: Gate G1 ASSIGNED',
    '<!-- AI-AGENT-TOOLKIT:programme-state:END STATE -->',
  ].join('\r\n');
  assert.deepEqual(finder.memberLines(body).pack, ['9 CARD rows added; one changed:', '- `MERGE.card-agent-merge-question-task-auto-merge`: question shortened under 120 characters so the new length rule does not refuse it; what it tests is unchanged.']);
  for (const stop of ['Route: host-verified opus-5.6/high pin=owner-claude/BUILDER', 'Tier: RISKY', 'Closes #12', '## Next', '<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN STATE -->']) {
    assert.deepEqual(finder.memberLines(`## Pack changes\n\n- row-1: why\n${stop}\n- not this`).pack, ['- row-1: why'], stop);
  }
});

test('a verdict never lowers a tier: the risk-tier list of the changed files wins when it is higher', t => {
  const f = fixture(t);
  const live = facts(f, [
    ready(1, { comments: [verdict(sha(1), { tier: 'LIGHT' })], files: ['.github/workflows/ci.yml', 'repo/scripts/toolkit-merge-hold.cjs'] }),
    ready(2, { comments: [verdict(sha(2), { tier: 'RISKY' })], files: ['README.md'] }),
  ]);
  const { result, out } = find(f, live);
  assert.equal(result.written, true);
  const tiers = JSON.parse(fs.readFileSync(out, 'utf8')).members.map(member => [member.pr, member.tier]);
  assert.deepEqual(tiers, [[1, 'RISKY'], [2, 'RISKY']]);
});

test('an edited verdict counts from its edit', () => {
  const head = sha(7);
  const passEditedLater = { ...verdict(head, { when: 1 }), updated_at: at(5) };
  assert.equal(finder.verdictFor([passEditedLater, verdict(head, { result: 'FAIL', when: 3 })], head).verdict, 'PASS');
  assert.equal(finder.verdictFor([verdict(head, { when: 1 }), verdict(head, { result: 'FAIL', when: 3 })], head).verdict, 'FAIL');
});

test('find writes the manifest of ready pull requests, oldest first, that build takes as it is', t => {
  const f = fixture(t);
  const live = facts(f, [ready(3, { pull: { body: 'Three.\n\nRoute: launcher-attested opus-5.6/high pin=owner-claude/BUILDER, self-check unavailable\nBump: minor\nUAT: OWNER_TEST_NEEDED (try it)\nAgent UAT: PASSED (fresh chat on the branch)\n\nCloses #30\n\n## Pack changes\n\n- row-9: changed' } }), ready(2, { comments: [verdict(sha(2), { tier: 'RISKY' })] })]);
  const { result, out } = find(f, live);
  assert.equal(result.written, true, JSON.stringify(result));
  const manifest = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(manifest.repository, 'example/repo');
  assert.deepEqual(manifest.members.map(member => member.pr), [2, 3]);
  assert.deepEqual(manifest.members[0], { pr: 2, head: sha(2), g2: `https://example.test/c/${sha(2).slice(0, 4)}-1`, tier: 'RISKY', uat: 'UAT: NOT_REQUIRED (internal)', links: ['Refs #102'] });
  assert.equal(manifest.members[0].owner_ok, undefined, 'a RISKY member keeps the owner gate');
  assert.deepEqual([manifest.members[1].uat, manifest.members[1].agent_uat, manifest.members[1].links, manifest.members[1].pack_changes], ['UAT: OWNER_TEST_NEEDED (try it)', 'Agent UAT: PASSED (fresh chat on the branch)', ['Closes #30'], ['- row-9: changed']]);
  assert.deepEqual(train.checkManifest(manifest).members.length, 2, 'build accepts it');
});

// PR 1935 G2 M2: find copies a member's Rows lines, one `Rows #<task>:` line for each task it links, so
// the train body carries them (a bare `Rows:` line takes the one task the member links).
test('find copies each member\'s Rows lines for the tasks it links, which build takes as they are', t => {
  const f = fixture(t);
  const body = (rows, links) => `Change.\n\n${G1_STAMP}\nBump: patch\nUAT: NOT_REQUIRED (internal)\n\n${rows}\n\n${links}`;
  const live = facts(f, [
    ready(4, { pull: { body: body('Rows: 2, 3 (part)', 'Closes #40') } }),
    ready(5, { pull: { body: body('Rows #41: none\nRows #42: 1', 'Refs #41\nRefs #42') } }),
    ready(6, { pull: { body: body('Rows: 1', 'Closes #43\n\nThis also fixes #99 in passing.') } }),
  ]);
  const { result, out } = find(f, live);
  assert.equal(result.written, true, JSON.stringify(result));
  const manifest = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.deepEqual(manifest.members.map(member => [member.pr, member.rows]), [[4, ['Rows #40: 2, 3 (part)']], [5, ['Rows #41: none', 'Rows #42: 1']], [6, undefined]],
    'a bare Rows line beside a second named task claims nothing, as the closing check reads it');
  assert.equal(train.checkManifest(manifest).members.length, 3, 'build accepts it');
});

// Trains 1775 and 1765 (4 Dec 2026) wrote "Agent UAT: PASSED" for #1767 and #1748, whose own bodies (the
// fixture, read from GitHub) have no Agent UAT line. find boards an owner-test pull request only with its
// own visible `Agent UAT: PASSED (<evidence>)` line, read as the pull request body check reads it, and
// carries that line into the manifest. Red on main (1eb40a2): both real bodies boarded.
const REAL = require('./fixtures/merge-train-agent-uat-2026-12.json');
const realMember = pr => REAL.trains.flatMap(entry => entry.members).find(member => member.pr === pr);
const NEEDS_AGENT_UAT = 'an owner-test pull request needs its own Agent UAT: PASSED (<evidence>) line before it boards: run each UAT step a tool reaches first, then add that line';

test('find boards an owner-test pull request only with its own Agent UAT: PASSED line (the members of trains 1775 and 1765)', t => {
  const f = fixture(t);
  const real = (pr, body = realMember(pr).body) => ready(pr, { pull: { head: { sha: realMember(pr).head }, body }, comments: [verdict(realMember(pr).head, { tier: 'RISKY' })], files: ['repo/scripts/toolkit-merge-train.cjs'] });
  const withLine = (pr, line) => realMember(pr).body.replace(/^(UAT: OWNER_TEST_NEEDED .*)$/m, `$1\n${line}`);
  const judged = (entries, prs) => train.run(['find', '--out', path.join(f.root, 'agent.json'), '--live', facts(f, entries), '--pr', prs.join(',')], f.repo, f.opts);
  const reasonOf = (result, pr) => (result.skipped.find(line => line.startsWith(`#${pr}: `)) || '').slice(`#${pr}: `.length);

  // The two real owner-test members, as they boarded on 4 Dec; the real NOT_REQUIRED member beside them boards.
  const asBoarded = judged([real(1767), real(1748), real(1749)], [1767, 1748, 1749]);
  assert.deepEqual(asBoarded.ready, ['#1749'], JSON.stringify(asBoarded));
  assert.equal(reasonOf(asBoarded, 1767), `${NEEDS_AGENT_UAT} (has none)`);
  assert.equal(reasonOf(asBoarded, 1748), `${NEEDS_AGENT_UAT} (has none)`);

  // Each line that is not a visible PASSED with evidence keeps it off.
  const rows = [
    ['OWED', 'Agent UAT: OWED (after merge, a fresh chat on the installed build)', '(has Agent UAT: OWED)'],
    ['PASSED with no evidence', 'Agent UAT: PASSED', '(has Agent UAT: PASSED with no evidence)'],
    ['hidden in a comment', '<!--\nAgent UAT: PASSED (fresh chat)\n-->', '(has none)'],
    ['hidden in fenced code', '```\nAgent UAT: PASSED (fresh chat)\n```', '(has none)'],
    ['two lines', 'Agent UAT: PASSED (fresh chat)\nAgent UAT: PASSED (again)', '(has 2)'],
    // G2 on PR 1814: GitHub renders these inside the quote and as `PASSED ()`. Red on c427345.
    ['continuing a quote', '> the agent steps run first\nAgent UAT: PASSED (fresh chat)', '(has none)'],
    ['the template placeholder', 'Agent UAT: PASSED (<evidence>)', '(has Agent UAT: PASSED with no evidence)'],
  ];
  for (const [name, line, has] of rows) {
    const result = judged([real(1767, withLine(1767, line))], [1767]);
    assert.equal(reasonOf(result, 1767), `${NEEDS_AGENT_UAT} ${has}`, name);
  }

  // With their own lines both board, and each member carries its line into the manifest.
  const fixed = judged([real(1767, withLine(1767, 'Agent UAT: PASSED (fresh Claude Code chat in a clone of the branch: /memory lists AGENTS.md, no CLAUDE.md)')),
    real(1748, withLine(1748, 'Agent UAT: PASSED  (refresh governance in a scratch governed repository: Still left list and merge card shown)  '))], [1767, 1748]);
  assert.equal(fixed.written, true, JSON.stringify(fixed));
  const members = JSON.parse(fs.readFileSync(fixed.out, 'utf8')).members;
  assert.deepEqual(members.map(member => [member.pr, member.agent_uat]), [
    [1748, 'Agent UAT: PASSED (refresh governance in a scratch governed repository: Still left list and merge card shown)'],
    [1767, 'Agent UAT: PASSED (fresh Claude Code chat in a clone of the branch: /memory lists AGENTS.md, no CLAUDE.md)'],
  ]);
  // A NOT_REQUIRED member needs no line and gets no field, whatever its body says.
  const plain = judged([real(1749), real(1750, `${realMember(1750).body}\nAgent UAT: OWED (later)\n`)], [1749, 1750]);
  assert.deepEqual(JSON.parse(fs.readFileSync(plain.out, 'utf8')).members.map(member => member.agent_uat), [undefined, undefined]);
});

// G2 on PR 1814 (L5): judge took the first `UAT:` line anywhere, so a commented or fenced NOT_REQUIRED line
// above the visible OWNER_TEST_NEEDED one let the member board with no Agent UAT line (land refused it
// later). find reads only the visible line, as the auto-merge check does. Red on 3d869fd: #4 and #5 boarded
// as NOT_REQUIRED.
test('find takes only the visible UAT line, so a hidden NOT_REQUIRED line never skips the Agent UAT check', t => {
  const f = fixture(t);
  const body = (hidden, extra = '') => `Change.\n\n${G1_STAMP}\nBump: patch\n${hidden}\nUAT: OWNER_TEST_NEEDED (the owner tries it)\n${extra}\nRefs #104`;
  const hiddenLines = { 4: '<!--\nUAT: NOT_REQUIRED (an old draft)\n-->', 5: '```\nUAT: NOT_REQUIRED (an example)\n```', 6: '> UAT: NOT_REQUIRED (a quoted note)\n' };
  const live = facts(f, Object.entries(hiddenLines).map(([pr, hidden]) => ready(Number(pr), { pull: { body: body(hidden) } })));
  const { result } = find(f, live);
  assert.deepEqual(result.ready, [], JSON.stringify(result));
  for (const pr of [4, 5, 6]) assert.ok(result.skipped.includes(`#${pr}: ${NEEDS_AGENT_UAT} (has none)`), result.skipped.join('\n'));
  // With its own Agent UAT line it boards (beside a plain member, so a train is written), recorded with the visible line.
  const fixed = find(f, facts(f, [ready(4, { pull: { body: body(hiddenLines[4], 'Agent UAT: PASSED (fresh chat on the branch)\n') } }), ready(7)]), path.join(f.root, 'fixed.json'));
  assert.equal(fixed.result.written, true, JSON.stringify(fixed.result));
  assert.deepEqual(JSON.parse(fs.readFileSync(fixed.out, 'utf8')).members.map(member => [member.pr, member.uat, member.agent_uat]),
    [[4, 'UAT: OWNER_TEST_NEEDED (the owner tries it)', 'Agent UAT: PASSED (fresh chat on the branch)'], [7, 'UAT: NOT_REQUIRED (internal)', undefined]]);
});

test('find skips each unready pull request with its reason', t => {
  const f = fixture(t);
  const live = facts(f, [
    ready(1), ready(2),
    ready(10, { pull: { draft: true } }),
    ready(11, { pull: { base: { ref: 'toolkit-train/one' } } }),
    ready(12, { comments: [verdict(sha(99))] }),
    ready(13, { comments: [verdict(sha(13), { when: 1 }), verdict(sha(13), { result: 'FAIL', when: 2 })] }),
    ready(14, { comments: [verdict(sha(14), { who: 'CONTRIBUTOR' })] }),
    ready(15, { checks: [{ id: 1, name: 'validate', status: 'in_progress', conclusion: null }] }),
    ready(16, { checks: [] }),
    ready(17, { pull: { body: 'A repository with no versions.\n\nUAT: NOT_REQUIRED (x)' } }),
    ready(19, { pull: { body: 'No UAT.\n\nBump: patch' } }),
    ready(20, { files: ['repo/contracts/toolkit-local-bridge/version.json'] }),
    ready(21, { pull: { body: 'Free text.\n\nBump: patch\nUAT: laptop paste check done' } }),
    // G2 L2 on PR 1727: a PASS listing Lows or open Mediums owes a fix before landing, so it never boards.
    ready(22, { comments: [verdict(sha(22), { counts: 'Lows: 2\nMediums: 0\n' })] }),
    ready(23, { comments: [verdict(sha(23), { counts: 'Lows: 0\nMediums: 1\n' })] }),
    ready(24, { comments: [verdict(sha(24), { counts: 'Lows: 0\nMediums: 0\n' })] }),
  ]);
  const { result, out } = find(f, live);
  assert.deepEqual(result.ready, ['#1', '#2', '#17', '#24']);
  const reasons = Object.fromEntries(result.skipped.map(line => line.split(': ').map((part, index, all) => (index ? all.slice(1).join(': ') : part)).slice(0, 2)));
  assert.equal(reasons['#10'], 'a draft');
  assert.match(reasons['#11'], /based on toolkit-train\/one, not main/);
  assert.match(reasons['#12'], /no review verdict comment for its head/);
  assert.match(reasons['#13'], /newest verdict .* is FAIL/);
  assert.match(reasons['#14'], /no review verdict comment/);
  assert.match(reasons['#15'], /required checks not green: validate/);
  assert.match(reasons['#16'], /required checks not green: validate/);
  assert.match(reasons['#19'], /^no UAT: line the auto-merge check accepts \(missing\)$/);
  assert.match(reasons['#21'], /^no UAT: line the auto-merge check accepts \(invalid: the verdict must be NOT_REQUIRED, OWNER_TEST_NEEDED or PASSED, in capitals\)$/);
  assert.match(reasons['#20'], /carries its own version bump/);
  assert.match(reasons['#22'], /^its PASS for [0-9a-f]{12} lists 2 Lows: a fix is owed before it lands$/);
  assert.match(reasons['#23'], /^its PASS for [0-9a-f]{12} lists 1 open Medium: a fix is owed before it lands$/);
  assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')).members.map(member => member.pr), [1, 2, 17, 24]);
});

// Lows as rows (#1030 S3, INT-TK421-1643): a round-1 PASS whose Lows are all marked then=row boards once
// each is a DONE WHEN row on the task it names, and holds for the controller's rows until then; a then=fix
// Low still owes the builder's fix. Red on main, where any round-1 Low was a fix owed.
test('find boards a round-1 PASS whose then=row Lows are rows on the named task', t => {
  const f = fixture(t);
  const counts = marks => `Lows: ${marks.length}\nMediums: 0\n${marks.map((mark, index) => `Finding: L${index + 1} kind=real family=board-text then=${mark}\n`).join('')}`;
  const page = rows => `# TASK\n\n## DONE WHEN\n\n- [ ] The task's own row.\n${rows.map(row => `- [ ] **PR ${row} G2 L1 (real):** wording to tidy with the next slice.`).join('\n')}\n`;
  const file = facts(f, [
    ready(40, { comments: [verdict(sha(40), { counts: counts(['row']) })] }),
    ready(41, { comments: [verdict(sha(41), { counts: counts(['row']) })] }),
    ready(42, { comments: [verdict(sha(42), { counts: counts(['fix']) })] }),
  ]);
  const live = JSON.parse(fs.readFileSync(file, 'utf8'));
  // Each pull request names task number + 100 (pull()'s Refs line); 140 rows PR 40's L1, 141 has no row.
  fs.writeFileSync(file, JSON.stringify({ ...live, issues: { 140: { body: page([40]) }, 141: { body: page([]) }, 142: { body: page([42]) } } }));
  const { result } = find(f, file);
  assert.deepEqual(result.ready, ['#40']);
  const reasons = Object.fromEntries(result.skipped.map(line => [line.slice(0, line.indexOf(': ')), line.slice(line.indexOf(': ') + 2)]));
  assert.match(reasons['#41'], /^its round-1 PASS lists L1 with no row on #141: the controller adds a `\*\*PR 41 G2 <id> \(\.\.\.\)\*\*` DONE WHEN row for each \(Lows as rows: no fix round\)$/);
  assert.match(reasons['#42'], /^its PASS for [0-9a-f]{12} lists 1 Low: a fix is owed before it lands \(L1\)$/);
});

// Dependabot follows auto-merge (row 11, INT-TK421-1504; closure matrix "Train, carry, task auto-merge"):
// a dependency update never boards, even with a writer's G2 PASS at its head, green checks and valid
// Bump and UAT lines; the train's auto-merge route and carries read only what boards. Red on the base,
// where such a pull request boards like any other.
test('find never boards a dependency update: its own workflow or the owner\'s merge card lands one', t => {
  const f = fixture(t);
  const live = facts(f, [
    ready(1), ready(2),
    ready(30, { pull: { user: { login: 'dependabot[bot]' } } }),
    ready(31, { pull: { user: { login: 'renovate[bot]' } } }),
    ready(32, { pull: { user: { login: 'Dependabot[bot]' } } }),
    ready(33, { pull: { user: { login: 'example-builder' } } }),
  ]);
  const { result, out } = find(f, live);
  assert.deepEqual(result.ready, ['#1', '#2', '#33']);
  for (const number of [30, 31, 32]) {
    assert.ok(result.skipped.includes(`#${number}: a dependency update: its own workflow lands it, else the owner's merge card`), result.skipped.join('\n'));
  }
  assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')).members.map(member => member.pr), [1, 2, 33]);
  // Named by the owner with --pr: still never a member.
  const named = path.join(f.root, 'named.json');
  const one = train.run(['find', '--out', named, '--live', live, '--pr', '30'], f.repo, f.opts);
  assert.deepEqual(one.ready, []);
});

// An open train pull request: its body holds the member table, as `body` writes it.
const trainBody = (...members) => `## Merge train\n\n| Member | Reviewed head | Tier | Bump | Review |\n|---|---|---|---|---|\n${members.map(n => `| #${n} | \`${sha(n)}\` | NORMAL | patch | x |\n`).join('')}`;
const openTrain = (number, branch, base, ...members) => ({ number, draft: false, user: { login: ME }, base: { ref: base }, head: { sha: sha(number), ref: branch, repo: { full_name: 'example/repo' } }, body: trainBody(...members) });

// A PR the train body lists under "### Ejected" never boarded: the body says it lands on its own or
// rejoins the next train, so find judges it like any other PR instead of skipping it as held.
test('find does not hold a pull request listed only under an open train\'s "### Ejected" table', t => {
  const f = fixture(t);
  const ejected = { ...openTrain(50, 'toolkit/train-50', 'main', 1, 2) };
  ejected.body += `\n### Ejected\n\nThese did not board.\n\n| Pull request | Head | Reason | Next step |\n|---|---|---|---|\n| #3 | \`${sha(3)}\` | already on the train base | land it on its own |\n`;
  const { result } = find(f, facts(f, [1, 2, 3].map(n => ready(n)), { pulls: [ejected] }));
  assert.ok(result.skipped.includes('#1: already on an open train'), result.skipped.join('\n'));
  assert.ok(!result.skipped.some(line => line.startsWith('#3:')), result.skipped.join('\n'));
  assert.deepEqual(result.ready, ['#3']);
});

test('find leaves out pull requests an open train holds, stacks the rest onto it, caps at nine and writes nothing for one alone', t => {
  const f = fixture(t);
  let live = facts(f, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(n => ready(n)), { pulls: [openTrain(50, 'toolkit/train-50', 'main', 1, 2)] });
  let { result, out } = find(f, live);
  assert.deepEqual(result.ready, ['#3', '#4', '#5', '#6', '#7', '#8', '#9', '#10', '#11']);
  assert.ok(result.skipped.includes('#1: already on an open train'), result.skipped.join('\n'));
  // The 23 November miss: three trains built on main beside an open one. find now stacks onto it.
  const manifest = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.deepEqual(manifest.onto, { pr: 50, branch: 'toolkit/train-50', head: sha(50) });
  assert.deepEqual(result.onto, manifest.onto);
  assert.equal(manifest.members.length, 9);
  // Main's checks are done (none listed), so train #50 is closed to joiners: the next train starts behind it.
  assert.deepEqual(result.next, ['train #50 closed to joiners (main\'s required checks are done) and lands next: this starts the next train behind it', `stack #3, #4, #5, #6, #7, #8, #9, #10, #11 onto train #50 (toolkit/train-50 at ${sha(50).slice(0, 12)}): fetch it, then build takes onto from this manifest`, 'board the next train with #12']);
  assert.equal(train.checkManifest(manifest).onto.pr, 50, 'build accepts it');

  // One ready pull request with an open train stacks too: one bump and one owner ask, not two.
  live = facts(f, [ready(3)], { pulls: [openTrain(50, 'toolkit/train-50', 'main', 1, 2)] });
  const one = path.join(f.root, 'one.json');
  ({ result } = find(f, live, one));
  assert.equal(result.written, true, JSON.stringify(result));
  assert.deepEqual(JSON.parse(fs.readFileSync(one, 'utf8')).members.map(member => member.pr), [3]);
  assert.equal(JSON.parse(fs.readFileSync(one, 'utf8')).onto.pr, 50);

  live = facts(f, [ready(4), ready(5, { checks: [] })]);
  const lone = path.join(f.root, 'lone.json');
  ({ result } = find(f, live, lone));
  assert.deepEqual([result.written, result.ready, result.next.length], [false, ['#4'], 1]);
  // Under task auto-merge the eligibility check for that exact head comes first, by the installed copy,
  // alone, and the merge only on its exit 0, in the exact shape (10 Dec 2026: a lone merge run with no
  // eligibility check was refused by auto mode).
  const head = String(sha(4));
  const lonely = result.next[0];
  assert.match(lonely, /^merge #4 alone at [0-9a-f]{12}, in this repository's folder\./);
  assert.match(lonely, /: one ready pull request makes no train while nothing is landing$/);
  const check = lonely.indexOf(`/repo/scripts/toolkit-auto-merge-eligible.cjs" --base origin/main --head ${head} --body-file `);
  const merge = lonely.indexOf(`; on exit 0 run gh pr merge 4 --merge --match-head-commit ${head} `);
  assert.ok(check > 0 && merge > check, lonely);
  assert.doesNotMatch(lonely, /node repo\/scripts\/|--repo /);
  assert.equal(fs.existsSync(lone), false);
  assert.equal(result.onto, undefined);
});

test('find stacks onto the end of a train chain, and onto the newest when two chains are open', t => {
  const f = fixture(t);
  // #51 is stacked on #50 (its pull request targets #50's branch): it waits behind #50, so it is the
  // last train in the queue and new members join it.
  let live = facts(f, [ready(3), ready(4)], { pulls: [openTrain(50, 'toolkit/train-50', 'main', 1), openTrain(51, 'toolkit/train-51', 'toolkit/train-50', 2)] });
  let { result, out } = find(f, live);
  assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')).join, { pr: 51, branch: 'toolkit/train-51', head: sha(51) });
  assert.equal(result.next.length, 1, result.next.join('\n'));
  // Two trains built on main side by side: stack onto the newest and name the other.
  live = facts(f, [ready(3), ready(4)], { pulls: [openTrain(50, 'toolkit/train-50', 'main', 1), openTrain(52, 'toolkit/train-52', 'main', 2)] });
  ({ result, out } = find(f, live));
  assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).onto.pr, 52);
  assert.ok(result.next.includes('#50 is also open on a chain of its own: this train stacks onto the newest, #52'), result.next.join('\n'));
  // Only a train pull request from this repository counts: a fork's body with the member table
  // (this repository is public) neither takes onto nor holds a member back.
  const fork = { ...openTrain(60, 'toolkit/train-60', 'main', 3), head: { sha: sha(60), ref: 'toolkit/train-60', repo: { full_name: 'someone/fork' } } };
  const gone = { ...openTrain(61, 'toolkit/train-61', 'main', 4), head: { sha: sha(61), ref: 'toolkit/train-61', repo: null } };
  live = facts(f, [ready(3), ready(4)], { pulls: [fork, gone] });
  ({ result, out } = find(f, live));
  assert.deepEqual([result.ready, JSON.parse(fs.readFileSync(out, 'utf8')).onto], [['#3', '#4'], undefined]);
  assert.deepEqual(finder.openTrains([fork, gone, openTrain(50, 'a', 'main', 1)], 'Example/Repo').map(entry => entry.pr), [50], 'owner/name compares without case');
  // A train with no readable head branch cannot be stacked onto: find says so instead of guessing.
  live = facts(f, [ready(3), ready(4)], { pulls: [{ ...openTrain(50, 'toolkit/train-50', 'main', 1), head: { sha: sha(50), repo: { full_name: 'example/repo' } } }] });
  assert.throws(() => find(f, live), /open train #50 has no readable head branch and SHA/);
  assert.deepEqual(finder.stackedOn(finder.openTrains([openTrain(50, 'a', 'main', 1), openTrain(51, 'b', 'a', 2), openTrain(52, 'c', 'b', 3), openTrain(53, 'd', 'main', 4)], 'example/repo'), 'a').map(entry => entry.pr), [51, 52]);
});

test('find --pr judges only the named pull requests and writes the ready ones, so a train holds the owner-approved members', t => {
  const f = fixture(t);
  // The 24 November miss: seven ready, the owner approved the newest four, find wrote the oldest six.
  let live = facts(f, [1, 2, 3, 4, 5, 6, 7].map(n => ready(n)));
  let out = path.join(f.root, 'named.json');
  let result = train.run(['find', '--out', out, '--live', live, '--pr', '7,5,4,6'], f.repo, f.opts);
  assert.equal(result.written, true, JSON.stringify(result));
  assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')).members.map(member => member.pr), [4, 5, 6, 7]);
  assert.deepEqual([result.ready, result.skipped], [['#4', '#5', '#6', '#7'], []], 'unnamed pull requests are not judged or listed');
  // A named pull request that is not ready, or not open, is reported with its reason and left out.
  live = facts(f, [ready(1), ready(2), ready(3, { checks: [] })]);
  out = path.join(f.root, 'named-2.json');
  result = train.run(['find', '--out', out, '--live', live, '--pr', '2,3,9,1'], f.repo, f.opts);
  assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')).members.map(member => member.pr), [1, 2]);
  assert.deepEqual(result.skipped, ['#3: required checks not green: validate', '#9: not an open pull request here']);
  // Named past the cap: the first nine board, the rest go to the next train.
  live = facts(f, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12].map(n => ready(n)));
  result = train.run(['find', '--out', path.join(f.root, 'named-3.json'), '--live', live, '--pr', '1,2,3,4,5,6,7,8,9,10,12'], f.repo, f.opts);
  assert.deepEqual(result.next, ['board the next train with #10, #12']);
  for (const bad of ['', '7,,5', 'x', '7,7', '0']) {
    assert.throws(() => train.run(['find', '--out', out, '--live', live, '--pr', bad], f.repo, f.opts), /--pr for find takes pull request numbers separated by commas, each once/, JSON.stringify(bad));
  }
});

test('find refuses where trains are off, like build', t => {
  const f = fixture(t);
  f.governed({ merge_train: 'off' });
  assert.throws(() => find(f, facts(f, [ready(1), ready(2)])), /merge trains are off here \(repository-off\)/);
  const cli = f.cli('find', '--out', path.join(f.root, 'x.json'), '--live', facts(f, [ready(1), ready(2)]));
  assert.equal(cli.status, 1);
});

test('route stamps: an off-pin stamp never boards, and a RISKY pull request needs both stamps verified or attested', t => {
  const f = fixture(t);
  const bodyWith = (number, stamp) => `Change ${number}.\n\n${stamp === null ? '' : `${stamp}\n`}Bump: patch\nUAT: NOT_REQUIRED (internal)`;
  const live = facts(f, [
    ready(1), ready(2, { comments: [verdict(sha(2), { tier: 'RISKY' })] }),
    // The 15 November miss: a G2 at medium effort against the xhigh pin.
    ready(3, { comments: [verdict(sha(3), { route: 'Route: host-verified opus-5.6/medium pin=owner-claude/opus' })] }),
    ready(4, { pull: { body: bodyWith(4, 'Route: host-verified opus-5.6/xhigh pin=owner-claude/BUILDER') } }),
    ready(5, { comments: [verdict(sha(5), { route: 'Route: host-verified opus-5.6/high pin=owner-claude/BUILDER' })] }),
    ready(6, { comments: [verdict(sha(6), { tier: 'RISKY', route: 'Route: UNVERIFIED' })] }),
    ready(7, { comments: [verdict(sha(7), { tier: 'RISKY', route: null })] }),
    ready(8, { comments: [verdict(sha(8), { tier: 'RISKY' })], pull: { body: bodyWith(8, null) } }),
    ready(9, { comments: [verdict(sha(9), { route: 'Route: UNVERIFIED' })], pull: { body: bodyWith(9, null) } }),
    ready(10, { pull: { body: bodyWith(10, `${G1_STAMP}\nRoute: UNVERIFIED`) } }),
    // A retired owner override stamp is off the pin, so a non-registry model never boards, NORMAL or RISKY.
    ready(11, { comments: [verdict(sha(11), { tier: 'RISKY' })], pull: { body: bodyWith(11, 'Route: host-verified deepseek-v4/high pin=owner-claude/BUILDER override=rec-990') } }),
    ready(13, { pull: { body: bodyWith(13, 'Route: host-verified deepseek-v4/high pin=owner-claude/BUILDER override=cmsg_FAKE123') } }),
    ready(12, { comments: [verdict(sha(12), { route: 'Route: host-verified opus-5.6/xhigh' })] }),
    // A stamp its page does not show.
    ready(14, { comments: [verdict(sha(14), { tier: 'RISKY' })], pull: { body: bodyWith(14, `<!--\n${G1_STAMP}\n-->`) } }),
  ]);
  const { result } = find(f, live);
  assert.deepEqual(result.ready, ['#1', '#2', '#9', '#12']);
  const reasons = Object.fromEntries(result.skipped.map(line => [line.split(':')[0], line.slice(line.indexOf(': ') + 2)]));
  assert.match(reasons['#3'], /G2 route stamp is off the stack-registry pin: Route: host-verified opus-5.6\/medium/);
  assert.match(reasons['#4'], /G1 route stamp is off the stack-registry pin/);
  assert.match(reasons['#5'], /G2 route stamp is off the stack-registry pin/, 'a builder pin does not stand in for the reviewer');
  assert.match(reasons['#6'], /RISKY pull request needs a verified or launcher-attested G2 route stamp \(unverified\)/);
  assert.match(reasons['#7'], /RISKY pull request needs a verified or launcher-attested G2 route stamp \(missing\)/);
  assert.match(reasons['#8'], /RISKY pull request needs a verified or launcher-attested G1 route stamp \(missing\)/);
  assert.match(reasons['#14'], /its page does not show its G1 route stamp as text: write the Route: line on a line of its own/);
  assert.match(reasons['#10'], /2 route stamp lines/);
  assert.match(reasons['#11'], /G1 route stamp is off the stack-registry pin: .*override=rec-990/);
  assert.match(reasons['#13'], /G1 route stamp is off the stack-registry pin: .*override=cmsg_FAKE123/);
  assert.equal(finder.verdictFor([verdict(sha(1))], sha(1)).route, G2_STAMP);
});

test('under an always-ask list find says which ready members ask and why, and which entry covers no file any more', t => {
  const f = fixture(t);
  f.governed({ auto_merge: 'after-gates' });
  const LIST = [{ words: 'Who can sign in', paths: ['auth/**'] }, { words: 'Prices', paths: ['prices.json'] }];
  const member = (number, name, files, extra = {}) => {
    const head = f.branch(name, files);
    return ready(number, { ...extra, pull: { ...extra.pull, head: { sha: head } }, comments: [verdict(head, extra.verdict)], files: Object.keys(files) });
  };
  const entries = [member(1, 'pr-1', { 'b.txt': 'b\n' }, { verdict: { tier: 'RISKY' } }), member(2, 'pr-2', { 'auth/login.ts': 'x\n' }),
    member(3, 'pr-3', { 'c.txt': 'c\n' }, { pull: { body: `Three.\n\n${G1_STAMP}\nUAT: NOT_REQUIRED (internal)\nAlways ask: Prices\n\nRefs #103` } })];
  const main = f.git('rev-parse', 'main');
  // The default branch as GitHub has it: a commit whose programme file holds this list, or no such file.
  const tip = ask_owner => {
    if (ask_owner === null) return [main, {}];
    const text = JSON.stringify({ task_prs: { ask_owner } });
    f.git('switch', '--quiet', '--detach', main);
    f.write('.github/toolkit-programme.json', text);
    f.git('add', '--all');
    f.git('commit', '--quiet', '-m', 'list');
    const head = f.git('rev-parse', 'HEAD');
    f.git('switch', '--quiet', 'main');
    return [head, { [`${head}:.github/toolkit-programme.json`]: text }];
  };
  const found = ask_owner => {
    const [main_head, contents] = tip(ask_owner);
    const file = facts(f, entries);
    const live = JSON.parse(fs.readFileSync(file, 'utf8'));
    fs.writeFileSync(file, JSON.stringify({ ...live, main_head, contents }));
    return find(f, file).result;
  };
  const listed = found(LIST);
  assert.deepEqual(listed.asks, ['#2 asks the owner: it touches "Who can sign in" on the always-ask list (auth/login.ts)', '#3 asks the owner: its description or a review marks it "Always ask: Prices"'], JSON.stringify(listed));
  assert.equal(listed.list_notes.length, 2, 'no file of either is on the default branch yet');
  assert.match(listed.list_notes[1], /^"Prices" on the always-ask list covers no file on the default branch any more/);
  const unread = found([]);
  assert.equal(unread.asks.length, 3, 'a list nobody can read asks for each');
  assert.match(unread.asks[0], /could not be read: task_prs\.ask_owner is empty/);
  const none = found(null);
  assert.deepEqual([none.asks, none.list_notes], [undefined, undefined], 'no list, nothing said');
  // GitHub not answering the read of the list says nothing new where this folder's copy of the default branch has none, and
  // every one asks where it has one.
  const unanswered = ask_owner => {
    const { text } = finder.LiveFacts.prototype;
    f.git('update-ref', 'refs/remotes/origin/main', tip(ask_owner)[0]);
    finder.LiveFacts.prototype.text = () => { throw new Error('GitHub did not answer'); };
    try { return found(ask_owner); } finally { finder.LiveFacts.prototype.text = text; f.git('update-ref', 'refs/remotes/origin/main', main); }
  };
  assert.deepEqual([unanswered(null).asks, unanswered(null).list_notes], [undefined, undefined], 'no list, and GitHub did not answer');
  assert.equal(unanswered(LIST).asks.length, 3);
  assert.match(unanswered(LIST).asks[0], /could not be read: GitHub did not answer the read of it/);
  f.governed({ auto_merge: 'off' });
  assert.equal(found(LIST).asks, undefined, 'task auto-merge off: every merge waits as before');
});
