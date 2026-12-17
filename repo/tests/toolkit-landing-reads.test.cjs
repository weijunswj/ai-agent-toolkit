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

test('in the hook, a read that runs out of time refuses, says so and to retry, and blames neither GitHub nor the sign-in', t => {
  const f = fixture(t);
  const { reason, calls } = mergeHook(f, facts(f, { ready: [2] }), 500000);
  assert.match(reason, /whether #2 may land alone could not be read \(Toolkit ran out of its own time for reading GitHub\), so this merge is refused\. Retry it; /);
  assert.doesNotMatch(reason, /gh auth|GitHub did not answer|merge card/);
  assert.equal(calls.length, 1, 'and asks nothing more');
});

// One check through a gh that answers `budget` calls and then runs out of time, and the calls it answered.
function check(f, live, { budget = Infinity, refuse = () => null, batch = true, bump = false } = {}) {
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
    { batch, keepIn: registryOptions, spawn: boundedGh({ ghPath: 'gh', timeLeft: () => (calls.length < budget ? 60000 : 0), run }) }) });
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
  assert.deepEqual(late.calls, ['graphql', 'graphql', `compare/${OLD}...${sha(4)}`, `compare/${MAIN}...main?per_page=1`, `compare/${MAIN}...${OLD}`]);
  const retry = check(f, live, { budget: 5 });
  assert.match(retry.answer, /^#4 is ready too/);
  assert.deepEqual(retry.calls, ['graphql', 'graphql', `compare/${MAIN}...main?per_page=1`, `compare/${OLD}...${MAIN}`, `compare/${MAIN}...${sha(4)}`]);
  assert.deepEqual(check(f, live).calls, ['graphql', 'graphql', `compare/${MAIN}...main?per_page=1`]);
  // The same commits, with main rewritten since: the kept answers never say the merge came from main.
  const rewritten = amend(carried(f), value => { value.api[`repos/${SLUG}/compare/${MAIN}...main?per_page=1`].status = 'diverged'; });
  assert.equal(check(f, rewritten).answer, null, 'so #4 is not ready and #2 lands alone');
  // A new head is read afresh, and a failed read was never kept.
  const moved = carried(f, 'c'.repeat(40));
  const down = check(f, moved, { refuse: args => (args.at(-1).includes(`${OLD}...${'c'.repeat(40)}`) ? 'gh: Server Error (HTTP 502)' : null) });
  assert.match(down.answer, /could not be read .*HTTP 502.*run gh auth status\. If GitHub refuses that read of #4 every time, make #4 a draft or close it, then retry; or the owner can merge #2 with GitHub's own Merge button\.$/);
  assert.match(check(f, moved).answer, /^#4 is ready too/);
  assert.ok(check(f, moved).calls.every(call => !call.includes('c'.repeat(40))));
});

test('a kept answer that is damaged, another read\'s or over a day old is read again', t => {
  const f = fixture(t);
  const live = carried(f);
  check(f, live);
  const folder = path.join(f.root, 'home', '.ai-agent-toolkit', 'user-state', 'merge-train', 'landing-reads');
  const files = fs.readdirSync(folder).map(name => path.join(folder, name));
  assert.equal(files.length, 4);
  const texts = files.map(file => fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(files[0], texts[0].slice(0, 20));
  fs.writeFileSync(files[1], texts[2]);
  const again = check(f, live);
  assert.match(again.answer, /^#4 is ready too/);
  assert.equal(again.calls.length, 5, 'the two, and the three that are never kept');
  for (const file of files) fs.utimesSync(file, new Date(0), new Date(0));
  assert.equal(check(f, live).calls.length, 7, 'an old answer is never used');
  assert.ok(fs.readdirSync(folder).every(name => fs.statSync(path.join(folder, name)).mtimeMs > 0), 'and is removed when a new one is kept');
});

// Every shape the one read can meet, answered as one read a fact answers it.
const FRONT = { pr: 50, branch: 'toolkit-train/one', members: [1] };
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
