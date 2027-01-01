'use strict';

// The turn-end owed check's moved-head line (repo/scripts/toolkit-owed-check-hook.cjs, its landing-read
// items in toolkit-owed-landing-items.cjs): an open pull request whose head moved past its G2 PASS with no
// review running is named at the controller's turn end. Every test builds its own temp home, checkout,
// transcript, desktop session files and fake GitHub (repo/tests/support/owed-check-fixture.cjs).

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const { NOW, HOUR, iso, fixture, writeSide, GREEN_RUN, returnText, readyTurn, builderCli, builderDoc, sectionOf } = require('./support/owed-check-fixture.cjs');

// The reviewer's route stamp, its model read from the stack registry's owner-claude stack rather than copied here.
const REGISTRY = require(path.join(__dirname, '..', 'contracts', 'controller-kernel', 'stack-registry-v3.json'));
const stack = (function find(node) {
  if (!node || typeof node !== 'object') return null;
  return node['owner-claude'] || Object.values(node).map(find).find(Boolean) || null;
}(REGISTRY));
const ROUTE = `Route: host-verified ${stack.routes.BUILDER.model}/xhigh pin=owner-claude/opus`;
const readyOf = result => sectionOf(result, 'Ready for the next gate');

// #1808 row 38 (INT-TK421-1703): a moved head with no review running is owed. On 10 Dec 2026 PR 1977 sat
// about 30 minutes after a Lows fix round moved its head past its G2 PASS: the builder's report carried no
// return block (so no ready line), and `toolkit-merge-train.cjs find` already said it needed a delta review.
// The moved head is judged by the finder's own rule (g2-verdict.cjs movedPast with the carry reader); here
// GitHub's compare and commit reads answer as they did for a fix commit and for a version-only bump.
const PASSED_AT = 'd'.repeat(40);
const MOVED_TO = 'e'.repeat(40);
const MOVED_TITLE = 'Pull requests whose head moved past their G2 PASS, with no review running (read live from GitHub)';
const movedOf = result => sectionOf(result, MOVED_TITLE);
const FIX_FILES = [{ filename: 'repo/scripts/toolkit-owed-check-hook.cjs', status: 'modified', patch: '@@ -1,1 +1,1 @@\n-const a = 1;\n+const a = 2;' }];
const BUMP_FILES = [{ filename: 'repo/contracts/toolkit-local-bridge/version.json', status: 'modified', patch: '@@ -1,3 +1,3 @@\n {\n-  "version": "3.282.0",\n+  "version": "3.282.1",\n   "schema": 1' }];
// One controller chat with PR #21 (task #11) passed at PASSED_AT 6 hours ago and now at MOVED_TO by one
// commit changing `files`; `then(fx)` adds launches or records before the transcript is written.
function movedCase(t, { files = FIX_FILES, then = fx => fx, builders = [], cut = false, pr = {} } = {}) {
  const fx = fixture(t).controller();
  then(fx).writeTranscript().desktop();
  fx.builders = builders;
  fx.net([]);
  fx.github.mainContexts = GREEN_RUN;
  fx.github.addPr(21, { head: MOVED_TO, contexts: GREEN_RUN, createdAt: iso(NOW - 8 * HOUR), body: 'Refs #11', ...pr });
  fx.github.addComment(21, { body: `Toolkit-G2: PASS ${PASSED_AT} tier=RISKY\n${ROUTE}\nLows: 3\nMediums: 0`, association: 'OWNER', createdAt: iso(NOW - 6 * HOUR) });
  fx.github.intercept(call => {
    if (call.method !== 'GET') return undefined;
    if (call.path.endsWith(`/compare/${PASSED_AT}...${MOVED_TO}`)) return { status: 200, json: { status: 'ahead', total_commits: cut ? 300 : 1, commits: [{ sha: MOVED_TO, parents: [{ sha: PASSED_AT }] }] } };
    if (call.path.endsWith(`/commits/${MOVED_TO}`)) return { status: 200, json: { sha: MOVED_TO, files } };
    return undefined;
  });
  return fx.run();
}

test('red-first (#1808 row 38): a fix-round head with no return and no review is named at turn end; a delta review assigned or started quiets it', t => {
  const named = movedCase(t);
  assert.equal(named.outcome, 'BLOCK', JSON.stringify(named));
  const section = movedOf(named);
  assert.ok(section.startsWith(`${MOVED_TITLE} (1):\n- PR #21 moved from its G2 PASS at ddddddd to eeeeeee (more than a clean main merge or a version-only bump), and no review of that head is assigned or running\n`), section);
  assert.match(section, /Each needs a delta review \(`node "[^"]+\/repo\/scripts\/toolkit-merge-train\.cjs" find --pr <n> --out <file>` says so\): assign it this turn \(node "[^"]*programme\.cjs" assign --issue <task> --role G2 --assignment g2d-<task>-pr<n>, its id naming pr<n>\) and start it/);
  // The task from the cache's builders, when it records one.
  assert.match(movedOf(movedCase(t, { builders: [{ issue: 11, pr: 21, builder: 'f'.repeat(32), at: iso(NOW - 9 * HOUR) }] })), /- PR #21 \(#11\) moved from its G2 PASS/);
  // A delta review this chat launched after the PASS (parked or not), or assigned on this computer after it: quiet.
  assert.equal(movedOf(movedCase(t, { then: fx => fx.launch(61, { gate: 'G2', hoursAgo: 1, brief: 'Assignment: g2d-11-pr21' }) })), '', 'started');
  assert.equal(movedOf(movedCase(t, { then: fx => fx.held(62, { gate: 'G2', hoursAgo: 1, brief: 'FIRST TURN: reply only READY, then stop. The controller sends the go-ahead.\nAssignment: g2d-11-pr21' }) })), '', 'parked');
  assert.equal(movedOf(movedCase(t, { then: fx => fx.record(null, 'g2d-11-pr21', { issue: 11 }) })), '', 'assigned here (its id names pr21)');
  assert.equal(movedOf(movedCase(t, { builders: [{ issue: 11, pr: 21, builder: 'f'.repeat(32), at: iso(NOW - 9 * HOUR) }], then: fx => fx.record(null, 'g2d-11-r2', { issue: 11 }) })), '', 'assigned here on its task');
  // Red on main: one archived and brought back was no review for a week (#1808 row 450).
  assert.equal(movedOf(movedCase(t, { then: fx => fx.launch(61, { gate: 'G2', hoursAgo: 2, brief: 'Assignment: g2d-11-pr21' }).archive(61, { hoursAgo: 1 }).unarchive(61, { hoursAgo: 0.5 }) })), '', 'archived and brought back');
  // Not a review of this head: the reviewer that wrote the PASS (launched before it), one since archived, a
  // closed assignment, a G1, or a G2 for another pull request.
  for (const [why, then] of [
    ['the review that wrote the PASS', fx => fx.launch(63, { gate: 'G2', hoursAgo: 7, brief: 'Assignment: g2-11-pr21' })],
    ['an archived review', fx => fx.launch(64, { gate: 'G2', hoursAgo: 2, brief: 'Assignment: g2d-11-pr21' }).archive(64, { hoursAgo: 1 })],
    ['a closed assignment', fx => fx.record(null, 'g2d-11-pr21', { issue: 11, closed: true })],
    ['a fix-round builder', fx => fx.launch(65, { gate: 'G1', hoursAgo: 2, brief: 'Assignment: g1-11-pr21' })],
    ['another pull request\'s review', fx => fx.launch(66, { gate: 'G2', hoursAgo: 1, brief: 'Assignment: g2-12-pr22' })],
  ]) assert.match(movedOf(movedCase(t, { then })), /- PR #21 moved from its G2 PASS at ddddddd to eeeeeee/, why);
});

test('#1808 row 38: a head moved only by a version-only bump is carried, never named; one GitHub cuts short is named', t => {
  assert.equal(movedOf(movedCase(t, { files: BUMP_FILES })), '', 'a version-only bump: the PASS still stands, as `find` reads it');
  assert.match(movedOf(movedCase(t, { cut: true })), /- PR #21 moved from its G2 PASS at ddddddd to eeeeeee \(the commits since could not be read in full\)/);
});

test('red-first (#1546): a head that is only a builder\'s save waits for no review, and is named for its builder once it has stood for two hours', t => {
  const saved = hours => movedOf(movedCase(t, { pr: { message: 'Save the fix so far [skip ci]', committedAt: iso(NOW - hours * HOUR) } }));
  assert.equal(saved(1), '', 'a save an hour old is work going on');
  assert.match(saved(3), /- PR #21 moved from its G2 PASS at ddddddd to eeeeeee \(.*\), and no review of that head is assigned or running\. That head is only a save with no checks asked for: ask its builder to finish and hand over before any review\n/);
  assert.match(movedOf(movedCase(t, { pr: { message: 'Save the fix so far [skip ci]', committedAt: 'not a time' } })), /only a save/, 'a save whose time was not read is not taken as new');
  assert.doesNotMatch(movedOf(movedCase(t, { pr: { message: 'Fix the finding', committedAt: iso(NOW - HOUR) } })), /only a save with/);
});

test('#1808 row 38: a ready line for the same pull request and head names it once, as ready', t => {
  const fx = fixture(t).controller();
  fx.launch(1, { gate: 'G1', hoursAgo: 5, brief: 'Assignment: g1-11-a1' }).writeTranscript().net([]);
  fx.desktop({}, [builderDoc(1)]);
  writeSide(fx, readyTurn({ n: 1, text: returnText({ head: MOVED_TO }) }), { cli: builderCli(1) });
  fx.github.mainContexts = GREEN_RUN;
  fx.github.addPr(21, { head: MOVED_TO, contexts: GREEN_RUN, createdAt: iso(NOW - 8 * HOUR), body: 'Refs #11' });
  fx.github.addComment(21, { body: `Toolkit-G2: PASS ${PASSED_AT} tier=RISKY\n${ROUTE}\nLows: 3\nMediums: 0`, association: 'OWNER', createdAt: iso(NOW - 6 * HOUR) });
  fx.github.intercept(call => (call.method === 'GET' && call.path.endsWith(`/compare/${PASSED_AT}...${MOVED_TO}`) ? { status: 200, json: { status: 'ahead', total_commits: 1, commits: [{ sha: MOVED_TO, parents: [{ sha: PASSED_AT }] }] } }
    : call.method === 'GET' && call.path.endsWith(`/commits/${MOVED_TO}`) ? { status: 200, json: { sha: MOVED_TO, files: FIX_FILES } } : undefined));
  const run = fx.run();
  assert.match(readyOf(run), /- PR #21 \(#11\) is ready for review at eeeeeee; its review has not started/);
  assert.equal(movedOf(run), '', 'not named twice');
});

// #1808 row "PR 2130 G2 L6": the landing read asked GitHub for the same comparison again and again and ran out
// of its 8 seconds, and a moved head it had not finished checking was then listed as owing a review.
const MAIN = '5'.repeat(40);
const BASE = '6'.repeat(40);
const pass = n => `${n}`.repeat(40);
const merged = n => `${n}a`.repeat(20);
// A controller chat with one open pull request per digit in `prs`, each passed at pass(n) and then updated with
// one clean merge of the same main commit. `answer(path)` may answer a read first. Returns the run with every
// comparison asked for. `list()` may answer the open list first.
function mergedCase(t, prs, answer = () => undefined, list = () => undefined) {
  const fx = fixture(t).controller().writeTranscript().desktop().net([]);
  const [own, theirs] = [FIX_FILES, [{ filename: 'README.md', status: 'modified', patch: '@@ -1,1 +1,1 @@\n-a\n+b' }]];
  const asked = [];
  const compare = (status, files, commits = []) => ({ status: 200, json: { status, files, commits, total_commits: commits.length, merge_base_commit: { sha: BASE } } });
  fx.github.mainContexts = GREEN_RUN;
  const paths = new Map([[`${MAIN}...main?per_page=1`, compare('identical', [])]]);
  for (const n of prs) {
    fx.github.addPr(n, { head: merged(n), contexts: GREEN_RUN, createdAt: iso(NOW - 8 * HOUR), body: 'Refs #11' });
    fx.github.addComment(n, { body: `Toolkit-G2: PASS ${pass(n)} tier=RISKY\n${ROUTE}\nLows: 0\nMediums: 0`, association: 'OWNER', createdAt: iso(NOW - 6 * HOUR) });
    paths.set(`${pass(n)}...${merged(n)}`, compare('ahead', theirs, [{ sha: merged(n), parents: [{ sha: pass(n) }, { sha: MAIN }] }]));
    paths.set(`${MAIN}...${pass(n)}`, compare('diverged', own));
    paths.set(`${pass(n)}...${MAIN}`, compare('diverged', theirs));
    paths.set(`${MAIN}...${merged(n)}`, compare('ahead', own));
  }
  fx.github.intercept(call => {
    if (call.method === 'GET' && call.path === `repos/${fx.repository}`) return { status: 200, json: { default_branch: 'main' } };
    if (call.method === 'GET' && /\/pulls\?state=open/.test(call.path)) return list();
    const path = call.method === 'GET' ? /\/compare\/(.+)$/.exec(call.path)?.[1] : null;
    if (!path) return undefined;
    asked.push(path);
    return answer(path, asked) || paths.get(path);
  });
  return { run: input => fx.run(input), deps: fx.deps, github: fx.github, asked, paths };
}
const repeated = asked => asked.filter((path, index) => asked.indexOf(path) !== index);

test('red-first (#1808 PR 2130 L6): the turn-end read asks for each comparison once, and the PASS still carries', t => {
  const one = mergedCase(t, [7]);
  assert.equal(movedOf(one.run()), '', 'a clean main merge: the PASS stands');
  assert.deepEqual(repeated(one.asked), []);
  assert.deepEqual([...one.asked].sort(), [...one.paths.keys()].sort(), 'every comparison the judgement needs, once each');
  // Two pull requests that merged the same main commit share its comparison with main.
  const two = mergedCase(t, [7, 8]);
  assert.equal(movedOf(two.run()), '');
  assert.deepEqual(repeated(two.asked), []);
  assert.equal(two.asked.length, 9);
  // Nothing is kept for the next turn end.
  two.run();
  assert.equal(two.asked.length, 18);
});

test('red-first (#1808 PR 2130 L6): a moved head whose check did not finish is one read to finish, with its cause and the two heads to compare, never as owing a review or as carried', t => {
  const shared = `${MAIN}...main?per_page=1`;
  // The shared comparison fails for the first pull request only: the failure is not kept, so the second still carries.
  const once = mergedCase(t, [7, 8], (path, asked) => (path === shared && asked.filter(other => other === shared).length === 1 ? { status: 502, json: {} } : undefined));
  const run = once.run();
  assert.equal(movedOf(run), '', 'not owed');
  assert.equal(once.asked.filter(path => path === shared).length, 2);
  // The owner hears nothing of it; the agent reads one line, and again in any other stop.
  const told = mergedCase(t, [7], path => (path === shared ? { status: 502, json: {} } : undefined));
  const COMPARE = /- Not checked live: whether PR #7's G2 PASS still stands \(compare by hand: gh api repos\/toolkit-test-fixture\/owed\/compare\/[0-9a-f]{40}\.\.\.[0-9a-f]{40}; assign a delta review unless only merges of main or a version bump came since\)(?: \(not read since [-\dT:]+Z\))? \(GitHub answered HTTP 502\)\./;
  assert.match(told.run().output.reason, COMPARE);
  for (let turn = 2; turn <= 4; turn += 1) assert.equal(told.run().output, null, `turn end ${turn}`);
  const stop = told.run({ last_assistant_message: 'Merged.\n\n.' }).output;
  assert.equal(stop.decision, 'block');
  assert.match(stop.reason, COMPARE);
  // An answer that does not read is no answer either, and is asked for again.
  const blank = mergedCase(t, [7, 8], (path, asked) => (path === shared && asked.filter(other => other === shared).length === 1 ? { status: 200, json: null } : undefined));
  assert.equal(movedOf(blank.run()), '');
  assert.equal(blank.asked.filter(path => path === shared).length, 2);
});

test('red-first (#1808 row 449): each moved head keeps the time its own check first failed', t => {
  const failing = new Set([7]);
  const fx = mergedCase(t, [7, 8], path => ([...failing].some(n => path.startsWith(pass(n))) ? { status: 502, json: {} } : undefined));
  // A reply that breaks the format, so that every stop shows the line.
  const since = hours => {
    fx.deps.nowMs = NOW + hours * HOUR;
    const text = fx.run({ last_assistant_message: 'Merged.\n\n.' }).output.reason;
    return [7, 8].map(n => (text.includes(`whether PR #${n}'s`) ? new RegExp(`whether PR #${n}'s[^;]*;[^;]*?\\(not read since [\\d-]+T(\\d\\d)`).exec(text)?.[1] ?? 'new' : '-')).join(' ');
  };
  assert.equal(since(0), 'new -');
  failing.add(8);
  assert.equal(since(1), '12 new');
  failing.delete(7);
  assert.equal(since(2), '- 13');
  failing.add(7);
  assert.equal(since(3), 'new 13', 'it was read in between');
});

// The limit of the read's shared deadline: from the first call it stops, every later one is stopped too.
const pastLimit = (from, asked = { late: false }) => path => {
  asked.late ||= path.startsWith(from);
  if (asked.late) throw Object.assign(new Error('x'), { code: 'GH_FAILED', details: { timed_out: true } });
};

test('red-first (#1808 PR 2130 L6): the limit passing on a comparison keeps what was read and leaves only the unfinished pull requests unread', t => {
  const late = mergedCase(t, [7, 8], pastLimit(pass(7)));
  // PR 8 is judged first, as the open list gives it (the newest first).
  // A third pull request, passed at its own head with green checks: ready from the reads that came first.
  late.github.addPr(9, { head: '9'.repeat(40), contexts: GREEN_RUN, createdAt: iso(NOW - 8 * HOUR), body: 'Refs #11' });
  late.github.addComment(9, { body: `Toolkit-G2: PASS ${'9'.repeat(40)} tier=RISKY\n${ROUTE}\nLows: 0\nMediums: 0`, association: 'OWNER', createdAt: iso(NOW - 6 * HOUR) });
  const run = late.run();
  assert.equal(run.output.decision, 'block', JSON.stringify(run));
  assert.match(run.output.reason, /LAND_DUE on PR #9: ready at 9999999/);
  assert.doesNotMatch(run.output.reason, /_DUE on PR #[78]/, 'never ready on an unread check');
  assert.equal(movedOf(run), '', 'never owing a review');
  assert.match(run.output.reason, /- Not checked live: whether PR #7's G2 PASS still stands \([^)]+\)\. This computer ran out of time \(timed out: its gh calls share 8 seconds\)/);
  assert.doesNotMatch(run.output.reason, /PR #8|GH_FAILED|the open pull requests/, 'PR 8 finished, and the read did not fail whole');
  // Both unfinished: one line.
  const both = mergedCase(t, [7, 8], pastLimit(pass(8)));
  assert.match(both.run().output.reason, /Reads that did not finish \(1\):\n- Not checked live: whether PR #7's G2 PASS still stands \([^)]+\); whether PR #8's G2 PASS still stands \([^)]+\)\. This computer ran out of time/);
});

test('#1808 PR 2130 L6: the limit passing on the open list is still a whole failed read, told to the agent alone', t => {
  const whole = mergedCase(t, [7], () => undefined, () => { throw Object.assign(new Error('x'), { code: 'GH_FAILED', details: { timed_out: true } }); });
  const { output } = whole.run();
  assert.equal(output.systemMessage, undefined);
  assert.match(output.reason, /- Not checked live: the open pull requests \([^)]+\)\. This computer ran out of time \(timed out: its gh calls share 8 seconds\)/);
  assert.deepEqual(whole.asked, []);
});

// #1808 "Round-cap PRs are not sent for a delta review after a clean main merge" (14 Dec 2026): two pull requests
// with two G2 verdicts each were said to have moved past their PASS although the only new commit was GitHub's own
// merge of main. The GitHub comparisons that judge it took 7 to 19 seconds there, against the read's 8. At the round
// cap git on this computer proves the merge instead. Each case is a real scratch repository whose GitHub comparison
// is cut short. `build(git, write)` makes the commits after the PASS.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const { LocalMainMerges } = require('../scripts/toolkit-local-main-merges.cjs');
function capCase(t, build, { verdicts = 2, fetched = true, budgetMs = 120000, comparison = { status: 'ahead', total_commits: 300, commits: [] }, read = movedOf } = {}) {
  const fx = fixture(t).controller().writeTranscript().desktop().net([]);
  // A busy computer running these tests never decides them: each says the time git gets.
  fx.deps.localMerges = new LocalMainMerges({ root: fx.work, budgetMs });
  const git = (...args) => execFileSync('git', ['-C', fx.work, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const write = (file, text) => fs.writeFileSync(path.join(fx.work, file), text);
  const commit = (file, text) => { write(file, text); git('add', file); git('commit', '--quiet', '-m', `Change ${file}`); return git('rev-parse', 'HEAD'); };
  git('checkout', '--quiet', '-B', 'main');
  commit('shared.txt', 'one\ntwo\nthree\nfour\nfive\nsix\nseven\n');
  git('checkout', '--quiet', '-b', 'task');
  const from = commit('own.txt', 'the pull request\n');
  git('checkout', '--quiet', 'main');
  commit('other.txt', 'main moved on\n');
  if (fetched) git('update-ref', 'refs/remotes/origin/main', 'main');
  git('checkout', '--quiet', 'task');
  build({ git, write, commit });
  const head = git('rev-parse', 'HEAD');
  fx.github.mainContexts = GREEN_RUN;
  fx.github.addPr(21, { head, contexts: GREEN_RUN, createdAt: iso(NOW - 8 * HOUR), body: 'Refs #11' });
  if (verdicts > 1) fx.github.addComment(21, { body: `Toolkit-G2: FAIL ${PASSED_AT} tier=RISKY\n${ROUTE}\nLows: 0\nMediums: 1`, association: 'OWNER', createdAt: iso(NOW - 7 * HOUR) });
  fx.github.addComment(21, { body: `Toolkit-G2: PASS ${from} tier=RISKY\n${ROUTE}\nLows: 0\nMediums: 0`, association: 'OWNER', createdAt: iso(NOW - 6 * HOUR) });
  fx.github.intercept(call => (call.method === 'GET' && call.path.includes('/compare/') ? { status: 200, json: comparison } : undefined));
  return read(fx.run());
}
const mergeMain = ({ git }) => git('merge', '--quiet', '--no-ff', '-m', 'Merge branch main', 'main');

test('red-first (#1808): at the round cap a head moved only by clean merges of main is never named', t => {
  assert.equal(capCase(t, mergeMain), '');
  assert.equal(capCase(t, ({ git, commit }) => {
    mergeMain({ git });
    git('checkout', '--quiet', 'main');
    commit('third.txt', 'main again\n');
    git('update-ref', 'refs/remotes/origin/main', 'main');
    git('checkout', '--quiet', 'task');
    mergeMain({ git });
  }), '', 'two merges of main');
});

test('#1808: at the round cap a code commit is still named, and below it the finder\'s own rule stands', t => {
  const NAMED = /- PR #21 moved from its G2 PASS at [0-9a-f]{7} to [0-9a-f]{7}/;
  assert.match(capCase(t, fx => { mergeMain(fx); fx.commit('own.txt', 'changed after the review'); }), NAMED, 'a clean merge, then a code commit');
  assert.match(capCase(t, mergeMain, { verdicts: 1 }), NAMED, 'one verdict');
});

// Found testing this change on a full computer: git ran out of its time and the head was said to need a review.
test('red-first (#1808): at the round cap a git out of time is said as not checked, never as a review owed', t => {
  const { output } = capCase(t, mergeMain, { budgetMs: 0, read: result => result });
  assert.equal(movedOf({ output }), '');
  assert.match(output.reason, /- Not checked live: [^\n]*#21[^\n]*This computer ran out of time \(git here ran out of its 3 seconds and GitHub cut its comparison short\)/);
  // Control: GitHub's answer is whole and says the head was rewritten, so the review is owed whatever git did.
  assert.match(capCase(t, ({ commit }) => commit('own.txt', 'changed after the review'), { budgetMs: 0, comparison: { status: 'diverged', total_commits: 1, commits: [] } }), /- PR #21 moved from its G2 PASS at /);
});

test('#1808: git proves only unbroken clean merges of main as last fetched, and nothing when it cannot tell', t => {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'main-merges-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const write = (file, lines) => fs.writeFileSync(path.join(dir, file), lines.map(line => line + '\n').join(''));
  const commit = (file, lines) => { write(file, lines); git('add', file); git('commit', '--quiet', '-m', 'Change ' + file); return git('rev-parse', 'HEAD'); };
  git('init', '--quiet', '-b', 'main');
  commit('shared.txt', ['one', 'two', 'three']);
  git('checkout', '--quiet', '-b', 'task');
  const from = commit('own.txt', ['the pull request']);
  git('checkout', '--quiet', 'main');
  const main = commit('other.txt', ['main moved on']);
  // Each case starts at the reviewed head; `make` leaves the branch at its new head.
  const headOf = make => { git('checkout', '--quiet', '--force', '--detach', from); make(); return git('rev-parse', 'HEAD'); };
  const merge = (what, extra = []) => git('merge', '--quiet', '--no-ff', ...extra, '-m', 'Merge branch main', what);
  const clean = headOf(() => merge(main));
  const side = headOf(() => { git('checkout', '--quiet', '--detach', main); commit('side.txt', ['never on main']); });
  const slipped = file => headOf(() => { merge(main, ['--no-commit']); write(file, ['slipped into the merge']); git('add', file); git('commit', '--quiet', '-m', 'Merge branch main'); });
  const cases = [
    ['a code commit', headOf(() => commit('own.txt', ['changed']))],
    ['a code commit, then a clean merge', headOf(() => { commit('own.txt', ['changed']); merge(main); })],
    ['a change of an existing file inside the merge', slipped('own.txt')],
    ['a new file inside the merge', slipped('new.txt')],
    ['main\'s change dropped in the merge', headOf(() => merge(main, ['-s', 'ours']))],
    ['a merge of a branch that is not on main', headOf(() => merge(side))],
    ['a main that swallowed the branch', headOf(() => { git('checkout', '--quiet', '--detach', main); merge(from); })],
  ];
  const conflicted = headOf(() => {
    commit('shared.txt', ['one', 'the branch', 'three']);
  });
  const only = (a, b, options = {}) => new LocalMainMerges({ root: dir, budgetMs: 60000, ...options }).only(a, b, 'main');
  assert.equal(only(from, clean), false, 'main not fetched here');
  git('update-ref', 'refs/remotes/origin/main', main);
  assert.equal(only(from, clean), true, 'a clean merge');
  for (const [why, head] of cases) assert.equal(only(from, head), false, why);
  // A conflict fixed by hand, from a reviewed head that meets main.
  git('checkout', '--quiet', '--force', '--detach', main);
  const later = commit('shared.txt', ['one', 'main too', 'three']);
  git('update-ref', 'refs/remotes/origin/main', later);
  git('checkout', '--quiet', '--detach', conflicted);
  assert.throws(() => merge(later));
  write('shared.txt', ['one', 'the branch', 'main too', 'three']);
  git('add', 'shared.txt');
  git('commit', '--quiet', '-m', 'Merge branch main');
  assert.equal(only(conflicted, git('rev-parse', 'HEAD')), false, 'a conflict fixed by hand');
  // Nothing to prove with: no such commit, the same head, a short or hostile name, no git, no time left.
  for (const [a, b] of [[from, 'f'.repeat(40)], ['f'.repeat(40), clean], [from, from], [from.slice(0, 7), clean], ['--all', clean], [from, null]]) assert.equal(only(a, b), false, a + ' ' + b);
  assert.equal(new LocalMainMerges({ root: dir, budgetMs: 60000 }).only(from, clean, ''), false, 'no branch name');
  assert.equal(only(from, clean, { run: () => ({ error: new Error('no git'), status: null }) }), false, 'no git');
  let now = 0;
  assert.equal(only(from, clean, { budgetMs: 10, clock: () => (now += 20) }), false, 'no time left');
});
