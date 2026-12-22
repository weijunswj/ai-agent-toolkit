'use strict';

// The lone landing check's GitHub reads (toolkit-landing-reads.cjs): few enough for a hook's time on a busy
// computer, the same answers as one read a fact, and a retry that goes on from what a late one finished.
// Red before: with nine pull requests open the check made about 28 `gh` calls, one after another, so a busy
// computer ran out of the hook's time, every retry asked all of them again, and the refusal blamed GitHub.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { GitHubFacts } = require('../scripts/toolkit-merge-train-finder.cjs');
const gate = require('../scripts/toolkit-governance-gate.cjs');
const { LoneLanding, boundedGh } = require('../scripts/toolkit-lone-landing.cjs');
const { fixture } = require('./support/merge-train-fixture.cjs');
const checkFacts = require('./support/check-facts.cjs');
const { facts, ghPreload, green, pagedGh, running, sha, VERSION_FILE } = require('./support/landing-facts.cjs');

const HOOK = path.join(__dirname, '..', 'scripts', 'toolkit-governance-hook.cjs');
const SLUG = 'example/repo';
const OLD = 'e'.repeat(40), MAIN = 'd'.repeat(40);
const amend = (file, change) => { const value = JSON.parse(fs.readFileSync(file, 'utf8')); change(value); fs.writeFileSync(file, JSON.stringify(value)); return file; };
const FRONT = { pr: 50, branch: 'toolkit-train/one', members: [1] };
const REVIEWS = [5, 6, 7, 8, 9, 10, 11, 12];
const inReview = numbers => ({ waiting: numbers, changed: Object.fromEntries(numbers.map(number => [number, ['src/change.cjs']])) });

// The real hook process on `gh pr merge 2`, with a gh that takes `slowMs` a call on that process's clock:
// its refusal, and the calls the landing check made (the hold's own transport asks with -i).
function mergeHook(f, live, slowMs) {
  const home = path.join(f.root, 'home');
  gate.startSession({ session_id: 'owner-session', source: 'startup', cwd: f.repo }, { registryOptions: f.opts.registryOptions, environment: {}, host: 'claude' });
  const bin = path.join(f.root, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  for (const name of ['gh', 'gh.exe']) fs.writeFileSync(path.join(bin, name), '');
  const log = path.join(f.root, 'gh.log');
  // Without the host chat this test may itself run in.
  const outside = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:CLAUDE|CODEX|AI_AGENT|TOOLKIT_|PATH$)/i.test(name)));
  fs.writeFileSync(log, '');
  const result = spawnSync(process.execPath, [HOOK, '--event', 'PreToolUse'], { cwd: f.repo, encoding: 'utf8',
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd: f.repo, session_id: 'owner-session', tool_input: { command: `gh pr merge 2 --merge --match-head-commit ${sha(2)}` } }),
    env: { ...outside, HOME: home, USERPROFILE: home, PATH: `${bin}${path.delimiter}${process.env.PATH}`, NODE_OPTIONS: ghPreload(f, live, { slowMs, log }) } });
  assert.equal(result.status, 0, result.stderr);
  const calls = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)).filter(args => args[1] !== '-i');
  return { reason: JSON.parse(result.stdout).hookSpecificOutput.permissionDecisionReason, calls };
}

test('in the hook, nine open pull requests cost the check two reads, so a slow computer still gets the merge card', t => {
  const f = fixture(t);
  const { reason, calls } = mergeHook(f, facts(f, { ready: [2], ...inReview(REVIEWS) }), 4500);
  assert.match(reason, /^Toolkit: Toolkit.s merge card is how the user approves this merge/);
  assert.equal(calls.length, 2, JSON.stringify(calls));
  const two = mergeHook(f, facts(f, { ready: [2, 4], ...inReview(REVIEWS) }), 4500);
  assert.match(two.reason, /^Toolkit: #4 is ready too, so #2 lands with a merge train, not alone/);
  assert.equal(two.calls.length, 2);
});

// Task 1030 row 121, seen live on 18 Dec 2026 at 100% CPU: four tries in a row were refused and the merge card never
// showed. Red before: each try made the same two or three calls one after another, so each ran out of time alike.
test('in the hook, a check whose second read runs out of time gets the merge card on the next try, in one read', t => {
  const f = fixture(t);
  const live = facts(f, { ready: [2], ...inReview(REVIEWS) });
  const first = mergeHook(f, live, 35000);
  assert.match(first.reason, /whether #2 may land alone could not be read \(Toolkit ran out of its own time for reading GitHub\), so this merge is refused\. Retry it; within 30 minutes the next try asks GitHub for all of this in one read\. /);
  assert.equal(first.calls.length, 2);
  const second = mergeHook(f, live, 35000);
  assert.match(second.reason, /^Toolkit: Toolkit.s merge card is how the user approves this merge/);
  assert.equal(second.calls.length, 1);
});

test('in the hook, what changed between the tries is what decides: one that became ready since is seen on the next try', t => {
  const f = fixture(t);
  assert.match(mergeHook(f, facts(f, { ready: [2], ...inReview(REVIEWS) }), 35000).reason, /Retry it; within 30 minutes/);
  const second = mergeHook(f, facts(f, { ready: [2], trains: [FRONT], ...inReview(REVIEWS) }), 35000);
  assert.match(second.reason, /^Toolkit: train #50 is open, so #2 lands with a merge train, not alone/);
  assert.equal(second.calls.length, 1);
});

test('in the hook, a read that runs out of time refuses, says so and to retry, and blames neither GitHub nor the sign-in', t => {
  const f = fixture(t);
  const { reason, calls } = mergeHook(f, facts(f, { ready: [2] }), 500000);
  assert.match(reason, /whether #2 may land alone could not be read \(Toolkit ran out of its own time for reading GitHub\), so this merge is refused\. Retry it; the first read did not finish in this check's time, as on a busy computer\. If that repeats, stop other work on this computer first, or the owner can merge #2 with GitHub's own Merge button\.$/);
  assert.doesNotMatch(reason, /gh auth|GitHub did not answer|merge card/);
  assert.equal(calls.length, 1, 'and asks nothing more');
});

// One check through a gh that answers `budget` calls and then runs out of time, and the calls it answered.
function check(f, live, { budget = Infinity, refuse = () => null, batch = true, bump = false, landing = null } = {}) {
  const gh = pagedGh(live);
  const calls = [];
  const run = (file, args) => {
    const refused = refuse(args);
    if (refused) return { status: 1, stdout: '', stderr: 'gh: refused', ...(typeof refused === 'string' ? { stderr: refused } : refused) };
    calls.push(args);
    const stdout = gh(args);
    return stdout === null ? { status: 1, stdout: '', stderr: 'gh: Not Found (HTTP 404)' } : { status: stdout.includes('"errors":[') ? 1 : 0, stdout, stderr: '' };
  };
  const { registryOptions } = f.opts;
  const step = new LoneLanding({ cwd: f.repo, registryOptions, facts: repository => new GitHubFacts(repository,
    { batch, keepIn: registryOptions, landing, spawn: boundedGh({ ghPath: 'gh', timeLeft: () => (calls.length < budget ? 60000 : 0), run }) }) });
  const answer = bump ? step.bump('main') : step.merge(SLUG, 2);
  return { answer, calls: calls.map(args => (args[1] === 'graphql' ? 'graphql' : args.at(-1).replace(`repos/${SLUG}/`, ''))) };
}

// #4's PASS is at an earlier head, and its head is a clean merge of main since.
function carried(f, head = sha(4)) {
  const ours = [{ filename: 'f4.txt', status: 'modified', patch: '@@ -1 +1 @@\n-a\n+b' }], theirs = [{ filename: 'm.txt', status: 'modified', patch: '@@ -1 +1 @@\n-c\n+d' }];
  return amend(facts(f, { ready: [2, 4], heads: { 4: head } }), value => {
    value.comments[4][0].body = value.comments[4][0].body.replace(head, OLD);
    value.api = {
      [`repos/${SLUG}/compare/${OLD}...${head}`]: { status: 'ahead', total_commits: 1, commits: [{ sha: head, parents: [{ sha: OLD }, { sha: MAIN }] }], files: theirs },
      [`repos/${SLUG}/compare/${MAIN}...main?per_page=1`]: { status: 'identical' },
      [`repos/${SLUG}/compare/${MAIN}...${OLD}`]: { files: ours, merge_base_commit: { sha: 'b'.repeat(40) } },
      [`repos/${SLUG}/compare/${OLD}...${MAIN}`]: { files: theirs },
      [`repos/${SLUG}/compare/${MAIN}...${head}`]: { files: ours },
    };
  });
}

test('a retry goes on from the answers about exact commits a late check finished, and asks again for what can change', t => {
  const f = fixture(t);
  const live = carried(f);
  const late = check(f, live, { budget: 5 });
  assert.match(late.answer, /ran out of its own time.*Retry it;/);
  // What a commit holds against main is asked of main's head as just read, so that answer is kept while main stands.
  assert.deepEqual(late.calls, ['graphql', 'graphql', `compare/${OLD}...${sha(4)}`, `compare/${MAIN}...${sha(0)}?per_page=1`, `compare/${MAIN}...${OLD}`]);
  const retry = check(f, live, { budget: 5 });
  assert.match(retry.answer, /^#4 is ready too/);
  assert.deepEqual(retry.calls, ['graphql', 'graphql', `compare/${OLD}...${MAIN}`, `compare/${MAIN}...${sha(4)}`]);
  assert.deepEqual(check(f, live).calls, ['graphql', 'graphql']);
  // The same commits, with main rewritten since: the kept answers never say the merge came from main.
  const rewritten = amend(carried(f), value => { value.main_head = 'f'.repeat(40); value.api[`repos/${SLUG}/compare/${MAIN}...main?per_page=1`].status = 'diverged'; });
  assert.equal(check(f, rewritten).answer, null, 'so #4 is not ready and #2 lands alone');
  // A new head is read afresh, and a failed read was never kept.
  const moved = carried(f, 'c'.repeat(40));
  const down = check(f, moved, { refuse: args => (args.at(-1).includes(`${OLD}...${'c'.repeat(40)}`) ? 'gh: Server Error (HTTP 502)' : null) });
  assert.match(down.answer, /could not be read .*HTTP 502.*run gh auth status\. If GitHub refuses that read of #4 every time, make #4 a draft or close it, then retry; or the owner can merge #2 with GitHub's own Merge button\.$/);
  assert.match(check(f, moved).answer, /^#4 is ready too/);
  assert.ok(check(f, moved).calls.every(call => !call.includes('c'.repeat(40))));
});

test('a head that only reworded its own changelog note since its PASS is ready, and a retry asks only which open pull requests hold that note', t => {
  const f = fixture(t);
  const note = 'repo/docs/changelog.d/fix-four.md', head = sha(4);
  const words = text => ({ encoding: 'base64', content: Buffer.from(`### Fixed\n\n- ${text}\n`).toString('base64') });
  const live = amend(carried(f), value => {
    value.api = {
      [`repos/${SLUG}/compare/${OLD}...${head}`]: { status: 'ahead', total_commits: 1, commits: [{ sha: head, parents: [{ sha: OLD }] }] },
      [`repos/${SLUG}/commits/${head}`]: { sha: head, files: [{ filename: note, status: 'modified', patch: '@@ -3 +3 @@\n-- It reads once.\n+- It reads twice.' }] },
      [`repos/${SLUG}/compare/main...${head}`]: { status: 'ahead', files: [{ filename: note, status: 'added', patch: '@@ -0,0 +1 @@\n+x' }] },
      [`repos/${SLUG}/contents/${note}?ref=${OLD}`]: words('It reads once.'),
      [`repos/${SLUG}/contents/${note}?ref=${head}`]: words('It reads twice.'),
      [`repos/${SLUG}/commits?sha=${head}&path=${encodeURIComponent(note)}&per_page=100`]: [{ sha: head }, { sha: OLD }],
      [`repos/${SLUG}/commits/${OLD}/pulls?per_page=100`]: [{ number: 4, state: 'open', head: { sha: head } }],
    };
  });
  const first = check(f, live);
  assert.match(first.answer, /^#4 is ready too/);
  assert.ok(first.calls.includes(`compare/${sha(0)}...${head}`), 'main is asked by the exact head just read');
  assert.deepEqual(check(f, live).calls, ['graphql', 'graphql', `commits/${OLD}/pulls?per_page=100`]);
});

test('a kept answer that is damaged, another read\'s or over a day old is read again', t => {
  const f = fixture(t);
  const live = carried(f);
  check(f, live);
  const folder = path.join(f.root, 'home', '.ai-agent-toolkit', 'user-state', 'merge-train', 'landing-reads');
  const files = fs.readdirSync(folder).map(name => path.join(folder, name));
  assert.equal(files.length, 5);
  const texts = files.map(file => fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(files[0], texts[0].slice(0, 20));
  fs.writeFileSync(files[1], texts[2]);
  const again = check(f, live);
  assert.match(again.answer, /^#4 is ready too/);
  assert.equal(again.calls.length, 4, 'the two, and the two that are never kept');
  for (const file of files) fs.utimesSync(file, new Date(0), new Date(0));
  assert.equal(check(f, live).calls.length, 7, 'an old answer is never used');
  assert.ok(fs.readdirSync(folder).every(name => fs.statSync(path.join(folder, name)).mtimeMs > 0), 'and is removed when a new one is kept');
});

// What a retry of one landing asks in one call: the questions the last try of it kept, never an answer.
const LANDING = { pr: 2, head: sha(2) };
const withRows = live => amend(live, value => {
  for (const number of [2, 4]) value.comments[number][0].body = value.comments[number][0].body.replace('Lows: 0\nMediums: 0', 'Lows: 1\nMediums: 0\nFinding: L1 kind=real family=small then=row');
  value.issues = Object.fromEntries([2, 4].map(number => [number + 100, { number: number + 100, body: `# DONE WHEN\n\n- [ ] **PR ${number} G2 L1 (real, then=row):** a small thing\n` }]));
});

test('a retry of the same landing asks for the open pull requests, their checks and their task pages in one call, and each is read now', t => {
  const f = fixture(t);
  const live = withRows(facts(f, { ready: [2, 4] }));
  const late = check(f, live, { budget: 1, landing: LANDING });
  assert.match(late.answer, /ran out of its own time.*Retry it; within 30 minutes the next try asks GitHub for all of this in one read/);
  assert.deepEqual(late.calls, ['graphql']);
  const retry = check(f, live, { budget: 1, landing: LANDING });
  assert.match(retry.answer, /^#4 is ready too/);
  assert.deepEqual(retry.calls, ['graphql']);
  // Each thing that can change, changed since the questions were kept: the answer is the one a first check gives.
  const changes = [
    ['#4\'s check failed since', null, [{ id: 3, conclusion: 'failure' }]],
    ['#4\'s check is running again', null, running],
    ['#4\'s row was taken off its task page', value => { value.issues[104].body = '# DONE WHEN\n'; }],
    ['#4\'s task page is gone', value => { delete value.issues[104]; }],
    ['#4\'s verdict is a FAIL now', value => { value.comments[4][0].body = value.comments[4][0].body.replace('PASS', 'FAIL'); }],
    ['#4 is a draft now', value => { value.pulls.find(pull => pull.number === 4).draft = true; }],
    ['#4 closed', value => { value.pulls = value.pulls.filter(pull => pull.number !== 4); }],
    ['main has a check running', value => Object.assign(value, checkFacts.live(null, running))],
  ];
  for (const [what, change, runs] of changes) {
    const fresh = withRows(facts(f, { ready: [2, 4] }));
    const changed = runs ? checksAt(fresh, sha(4), runs) : amend(fresh, change);
    const now = check(f, changed, { landing: LANDING });
    assert.equal(now.calls.length, 1, what);
    assert.equal(now.answer, check(f, changed, { batch: false }).answer, what);
    check(f, live, { landing: LANDING });
  }
  // One whose head moved, or that became ready since: its checks were not asked for, so they are read too.
  const moved = amend(withRows(facts(f, { ready: [2, 4, 6] })), value => { value.comments[4] = []; });
  assert.match(check(f, moved, { landing: LANDING }).answer, /^#6 is ready too/);
});

test('what is kept is bound to the repository, pull request and head, for 30 minutes, and holds no answer', t => {
  const f = fixture(t);
  const live = facts(f, { ready: [2, 4] });
  const first = landing => check(f, live, { landing }).calls;
  assert.deepEqual(first(LANDING), ['graphql', 'graphql']);
  assert.deepEqual(first(LANDING), ['graphql']);
  assert.deepEqual(first({ ...LANDING, pr: 4 }), ['graphql', 'graphql'], 'another pull request');
  assert.deepEqual(first({ ...LANDING, head: 'c'.repeat(40) }), ['graphql', 'graphql'], 'another head');
  assert.deepEqual(first({ ...LANDING, head: '' }), ['graphql', 'graphql'], 'a merge that names no full head');
  const folder = path.join(f.root, 'home', '.ai-agent-toolkit', 'user-state', 'merge-train', 'landing-questions');
  const files = () => fs.readdirSync(folder).map(name => path.join(folder, name));
  assert.equal(files().length, 3);
  const value = files().map(file => JSON.parse(fs.readFileSync(file, 'utf8'))).find(entry => entry.key.pr === 2 && entry.key.head === sha(2));
  assert.deepEqual(value, { key: { repository: SLUG, ...LANDING }, value: { heads: [sha(2), sha(4)], tasks: [], beside: 6 } });
  const old = new Date(Date.now() - 31 * 60 * 1000);
  for (const file of files()) fs.utimesSync(file, old, old);
  assert.deepEqual(first(LANDING), ['graphql', 'graphql'], 'over 30 minutes old');
  for (const file of files()) fs.writeFileSync(file, '{"key":');
  assert.deepEqual(first(LANDING), ['graphql', 'graphql'], 'damaged');
});

test('a one call GitHub will not read is asked in parts at once, and the next retry asks for half as many heads there', t => {
  const f = fixture(t);
  const ready = [2, 4, 6, 8];
  const live = facts(f, { ready });
  const asked = [];
  const heads = args => (String(args.at(-1)).includes('pullRequests(') ? [...String(args.at(-1)).matchAll(/c\d+: object/g)].length : null);
  const refuse = limit => args => {
    if (heads(args) !== null) asked.push(heads(args));
    return heads(args) > limit ? { stdout: JSON.stringify({ data: { repository: { nameWithOwner: SLUG, pullRequests: null } }, errors: [{ type: 'RESOURCE_LIMITS_EXCEEDED', message: 'Resource limits for this query exceeded.' }] }) } : null;
  };
  const tries = limit => check(f, live, { landing: LANDING, refuse: refuse(limit) });
  tries(3);
  assert.match(tries(3).answer, /^#4 is ready too/);
  assert.deepEqual(asked, [0, 4, 0], 'all four, then in parts');
  assert.deepEqual(tries(3).calls, ['graphql'], 'two beside the pull requests, and they are enough here');
  assert.equal(asked.at(-1), 2);
  // A passing failure changes nothing: the next retry asks for as many again.
  const down = check(f, live, { landing: LANDING, refuse: args => (heads(args) ? 'gh: Server Error (HTTP 502)' : null) });
  assert.match(down.answer, /^#4 is ready too/);
  tries(3);
  assert.equal(asked.at(-1), 2);
});

// Every shape the one read can meet, answered as one read a fact answers it.
const many = (count, make) => Array.from({ length: count }, (_, index) => make(index));
const SHAPES = [
  ['two ready', f => facts(f, { ready: [2, 4] }), /^#4 is ready too/],
  ['one ready', f => facts(f, { ready: [2], ...inReview([4]) }), null],
  ['main\'s checks running', f => facts(f, { ready: [2], main: running }), /^main's required checks are still running/],
  ['an open train', f => facts(f, { ready: [2], trains: [FRONT] }), /^train #50 is open/],
  ['a lone landing in flight', f => facts(f, { ready: [2], lone: [[3, running]] }), /^#3 is landing now/],
  ['a lone landing past its checks', f => facts(f, { ready: [2], lone: [[3, green]] }), null],
  ['another account\'s pull request', f => amend(facts(f, { ready: [2, 4] }), value => { value.pulls.find(pull => pull.number === 4).user.login = 'someone'; }), null],
  ['a bot\'s pull request', f => amend(facts(f, { ready: [2, 4] }), value => { value.pulls.find(pull => pull.number === 4).user = { login: 'timings[bot]', type: 'Bot' }; }), /^#4 is ready too/],
  ['a dependency update', f => amend(facts(f, { ready: [2, 4] }), value => { value.pulls.find(pull => pull.number === 4).user = { login: 'dependabot[bot]', type: 'Bot' }; }), null],
  ['a draft', f => amend(facts(f, { ready: [2, 4] }), value => { value.pulls.find(pull => pull.number === 4).draft = true; }), null],
  ['a deleted fork and account', f => amend(facts(f, { ready: [2, 4] }), value => { Object.assign(value.pulls.find(pull => pull.number === 4), { user: null }).head.repo = null; }), null],
  ['over twenty open', f => amend(facts(f, { ready: [2, 4], ...inReview(many(45, index => index + 60)) }), value => { value.pulls.reverse(); }), /^#4 is ready too/],
  ['a failed check past the hundredth', f => amend(facts(f, { ready: [2, 4] }), value => {
    const [run] = value.checks[sha(4)];
    value.checks[sha(4)] = [...many(230, index => ({ ...run, id: 1000 + index, name: `other-${index}` })), { ...run, conclusion: 'failure' }];
  }), null],
  ['a pass past the hundredth', f => amend(facts(f, { ready: [2, 4] }), value => {
    const [run] = value.checks[sha(4)];
    value.checks[sha(4)] = [...many(130, index => ({ ...run, id: 1000 + index, name: `other-${index}` })), run];
  }), /^#4 is ready too/],
  ['a version bump past the hundredth file', f => facts(f, { ready: [2, 4], changed: { 4: [...many(120, index => `f${index}.txt`), VERSION_FILE] } }), null],
  ['a verdict before the last hundred comments', f => amend(facts(f, { ready: [2, 4] }), value => {
    value.comments[4].push(...many(140, () => ({ body: 'Noted.', user: { login: 'example-builder' }, author_association: 'OWNER', created_at: '2026-11-30T00:02:00Z' })));
  }), /^#4 is ready too/],
  ['no readable login', f => amend(facts(f, { ready: [2, 4] }), value => { value.viewer = null; }), null],
];

test('the one read answers as one read a fact does, and a list it cuts short or an answer GitHub refuses is read on its own', t => {
  const f = fixture(t);
  const refused = args => (args[1] === 'graphql' ? 'gh: API rate limit exceeded for user ID 1. (HTTP 403)' : null);
  for (const [what, make, expected] of SHAPES) {
    const live = make(f);
    const apart = check(f, live, { batch: false }).answer;
    if (expected) assert.match(apart, expected, what); else assert.equal(apart, null, what);
    assert.equal(check(f, live).answer, apart, what);
    assert.equal(check(f, live, { refuse: refused }).answer, apart, `${what}, GraphQL refused`);
  }
});

// Checks GitHub's statusCheckRollup does not hold as the separate reads do: runs started by hand (or on a
// schedule, or by an issue, a comment or another workflow) are not in it, and a run GitHub manages itself has no
// workflow file there. Red before: the one read took the rollup for the whole list, so the first four merges and
// trains were let through on a failed, running or unseen check, and in the fifth no pull request was ever ready.
const BY_HAND = { event: 'workflow_dispatch' };
const ALSO_RUNNING = [{ id: 1 }, { ...BY_HAND, id: 9, status: 'in_progress', conclusion: null }];
const checksAt = (live, head, runs) => amend(live, value => {
  const { checks, workflow_runs: workflowRuns } = checkFacts.live(head, runs);
  Object.assign(value.checks, checks);
  Object.assign(value.workflow_runs, workflowRuns);
});
const CODEQL = { id: 2, name: 'Analyze (python)', event: 'dynamic', workflow: 'dynamic/github-code-scanning/codeql' };
const UNROLLED = [
  ['main\'s required check is running, started by hand', f => amend(facts(f, { ready: [2] }), value => Object.assign(value, checkFacts.live(null, ALSO_RUNNING))), /^main's required checks are still running/],
  ['another ready pull request\'s only pass was started by hand', f => checksAt(facts(f, { ready: [2, 4] }), sha(4), [{ ...BY_HAND, id: 5 }]), /^#4 is ready too/],
  ['a lone landing\'s required check is running, started by hand', f => checksAt(facts(f, { ready: [2], lone: [[3, green]] }), sha(3), ALSO_RUNNING), /^#3 is landing now/],
  ['a required check failed, started by hand, beside a pass', f => checksAt(facts(f, { ready: [2, 4] }), sha(4), [{ id: 1 }, { ...BY_HAND, id: 9, conclusion: 'failure' }]), null],
  ['a required check is CodeQL\'s default setup, passed', f => {
    f.governed(null, { required_checks: ['validate', CODEQL.name] });
    return [2, 4].reduce((live, number) => checksAt(live, sha(number), [{ id: 1 }, CODEQL]), facts(f, { ready: [2, 4] }));
  }, /^#4 is ready too/],
  ['a same-named status is pending on main, beside its pass', f => amend(facts(f, { ready: [2] }), value => Object.assign(value, checkFacts.live(null, [{ id: 1 }], [checkFacts.status('pending')]))), /^main's required checks are still running/],
  ['a same-named status failed at another pull request\'s head, beside its pass', f => amend(facts(f, { ready: [2, 4] }), value => { value.statuses[sha(4)] = [checkFacts.status('failure')]; }), null],
];
for (const [what, make, expected] of UNROLLED) {
  test(`the one read sees every check the separate reads see: ${what}`, t => {
    const f = fixture(t);
    const live = make(f);
    const apart = check(f, live, { batch: false }).answer;
    if (expected) assert.match(apart, expected); else assert.equal(apart, null);
    const one = check(f, live);
    assert.equal(one.answer, apart);
    assert.deepEqual(one.calls, ['graphql', 'graphql'], 'the open pull requests, then the checks at their heads');
  });
}

test('check suites past the first page are read on, and checks the one read cannot hold or place are read on their own, never as none', t => {
  const f = fixture(t);
  checkFacts.bindAt(f.repo, f.opts.registryOptions, checkFacts.workflowsCommit(f.repo));
  const others = count => many(count, index => ({ id: 100 + index, name: `other-${index}`, ...BY_HAND }));
  const failed = { ...BY_HAND, id: 900, conclusion: 'failure' };
  const apartly = head => [`commits/${head}/check-runs?per_page=100`, `actions/runs?head_sha=${head}&per_page=100`, `commits/${head}/status?per_page=100`];
  const read = (runs, expected, calls, options) => {
    const live = checksAt(facts(f, { ready: [2, 4] }), sha(4), runs);
    const apart = check(f, live, { batch: false }).answer;
    if (expected) assert.match(apart, expected); else assert.equal(apart, null);
    const one = check(f, live, options);
    assert.equal(one.answer, apart);
    assert.deepEqual(one.calls, calls);
  };
  // One suite a run: the failure sits on the third page, then a pass does.
  read([{ id: 1 }, ...others(230), failed], null, ['graphql', 'graphql', 'graphql', 'graphql']);
  read([...others(130), { id: 1 }], /^#4 is ready too/, ['graphql', 'graphql', 'graphql']);
  // The checks at the heads, then a later page of them, refused; and the answer GitHub gives a query past its
  // resource limit (read live on 17 December 2026): what it had read so far, beside the errors.
  const nth = (count, answer) => { let asked = 0; return { refuse: args => (args[1] === 'graphql' && (asked += 1) === count ? answer : null) }; };
  const cut = { stdout: JSON.stringify({ data: { repository: Object.fromEntries(['c0', 'c1'].map(key => [key, { status: null, checkSuites: { pageInfo: { hasNextPage: false }, nodes: [] } }])) },
    errors: [{ type: 'RESOURCE_LIMITS_EXCEEDED', message: 'Resource limits for this query exceeded.' }] }) };
  const late = [{ id: 1 }, ...others(130), failed];
  read(late, null, ['graphql', ...apartly(sha(2)), ...apartly(sha(4))], nth(2, 'gh: Server Error (HTTP 502)'));
  read([{ id: 1 }], /^#4 is ready too/, ['graphql', ...apartly(sha(2)), ...apartly(sha(4))], nth(2, cut));
  read(late, null, ['graphql', 'graphql', ...apartly(sha(4))], nth(3, 'gh: Server Error (HTTP 502)'));
  // Over a hundred runs in one suite, as one workflow's matrix makes.
  read([{ id: 1 }, ...others(130).map(run => ({ ...run, suite: 7 })), { ...failed, suite: 7 }], null, ['graphql', 'graphql', ...apartly(sha(4))]);
  // An organisation's required workflow never counts as this repository's file at the same path.
  read([{ id: 1, rules: 'example/rules' }], null, ['graphql', 'graphql', ...apartly(sha(4))]);
  // A run whose workflow run GitHub does not give, beside one it does.
  read([{ id: 1 }, { id: 9, joined: false }], null, ['graphql', 'graphql', ...apartly(sha(4))]);
});

test('one call reads every task page the verdicts name, and a page GitHub does not have or will not give is not ready', t => {
  const f = fixture(t);
  const numbers = [2, 4, 6, 8];
  const row = (number, done = true) => ({ number, body: `# DONE WHEN\n\n- [ ] **PR ${number - 100} G2 L${done ? 1 : 2} (real, then=row):** a small thing\n` });
  const live = change => amend(facts(f, { ready: numbers }), value => {
    for (const number of numbers) value.comments[number][0].body = value.comments[number][0].body.replace('Lows: 0\nMediums: 0', 'Lows: 1\nMediums: 0\nFinding: L1 kind=real family=small then=row');
    value.issues = { 102: row(102), 104: row(104, false), 106: row(106, false), 108: row(108, false) };
    change?.(value);
  });
  const open = check(f, live());
  assert.deepEqual([open.answer, open.calls], [null, ['graphql', 'graphql', 'graphql']]);
  assert.match(check(f, live(value => { value.issues[108] = row(108); })).answer, /^#8 is ready too/);
  // GitHub answers the rest of the batch when one number is gone, and that one stays not ready.
  assert.equal(check(f, live(value => { delete value.issues[104]; })).answer, null);
  // A refused batch is read page by page, and a page that then fails refuses the merge.
  const pages = { refuse: args => (args.at(-1).includes('issueOrPullRequest') ? 'gh: Server Error (HTTP 502)' : null) };
  assert.equal(check(f, live(), pages).answer, null);
  assert.match(check(f, live(), { refuse: args => pages.refuse(args) || (args.at(-1).endsWith('/issues/104') ? 'gh: Server Error (HTTP 502)' : null) }).answer, /could not be read .*HTTP 502/);
});

test('checks whose workflow runs GitHub hides stop the check with the permission they need, batched or not', t => {
  const f = fixture(t);
  const live = amend(facts(f, { ready: [2, 4] }), value => { value.workflow_runs = {}; });
  const apart = check(f, live, { batch: false }).answer;
  assert.match(apart, /could not be read \(.*Actions.*\)/);
  assert.equal(check(f, live).answer, apart);
});
