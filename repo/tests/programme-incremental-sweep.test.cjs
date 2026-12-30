'use strict';

// The queued sweep (plan closure rows 1 to 9, 15 and 17, and delta rows R8 and R18): what a pass
// reads, in which order, what it leaves queued, its request budget and the board's freshness line.
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
const cli = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme.cjs'));
const { SweepRequests } = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-sweep.cjs'));
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');

const NOW = '2026-11-12T01:00:00.000Z';
const HOUR = 60 * 60 * 1000;
const controller = { session: 'fixture-controller', prefix: 'TEST-' };

// `count` tasks natively under #421, their pages drawn once by a full pass, `prs` merged PRs
// linked from the tasks' timelines and a parent discussion of `discussion` comments. `body` is every
// task page's text; `named` gives each task a catalogue name, so its title needs no page read.
// `readers`: the binding's min_toolkit reads the codes added after the readers-first release.
function fixture(t, { count = 6, prs = 0, discussion = 0, cached = true, closed = 0, body = '', named = false, readers = false } = {}) {
  const github = new FakeGitHub({ repository: 'example.test/app', store: 'example.test/store' });
  const binding = { schema: state.SCHEMA.binding, repository: github.repository, parent_issue: 421, record_prefix: 'TEST-', writer_prefix: 'TEST-',
    store: { kind: 'github', repository: github.storeRepository, branch: 'main', path: 'state/' }, required_checks: [],
    ...(readers ? { min_toolkit: require('../../skills/github-program-reconciler/scripts/programme-readers.cjs').NEW_READERS_SINCE } : {}) };
  github.addIssue(421, { body: '# Programme\n' });
  const name = (label, i) => (named ? { name: `${label} ${i}` } : {});
  const outcomes = Array.from({ length: count }, (_, i) => ({ issue: 500 + i, ...name('Open task', i), class: 'COMMITTED', parent: 421, order: i + 1 }));
  for (const outcome of outcomes) github.addIssue(outcome.issue, { parent: 421, body });
  // Closed tasks taken out from under the parent (GitHub caps a parent at 100 sub-issues).
  for (let i = 0; i < closed; i += 1) {
    outcomes.push({ issue: 700 + i, ...name('Done task', i), class: 'COMPLETED', parent: 421, order: count + i + 1 });
    github.addIssue(700 + i, { state: 'closed', body });
  }
  for (let i = 0; i < prs; i += 1) {
    const task = outcomes[i % count].issue;
    github.addPr(2000 + i, { head: 'a'.repeat(40), merged: true, body: `Refs #${task}` });
    const links = github.issuePrLinks.get(task) || { timeline: [] }; links.timeline.push(2000 + i); github.issuePrLinks.set(task, links);
  }
  for (let i = 0; i < discussion; i += 1) github.addComment(421, { body: `Discussion ${i}` });
  let clock = Date.parse(NOW);
  const now = () => new Date(clock).toISOString();
  const store = new state.StateStore({ transport: github, store: binding.store, now, toolkitVersion: '3.66.0' });
  store.write('parent', 421, state.claimDocument(state.newParent({ repository: github.repository, parentIssue: 421, outcomes }), controller), { sha: null, previous: null });
  // The pages as a full pass leaves them, before the sweep has a queue.
  const full = new state.Reconciler({ store, binding, writer: state.refreshWriter(store.read('parent', 421).doc), refreshFacts: true, toolkitVersion: '3.66.0', now,
    reader: new state.ProgrammeGraphReader({ transport: github, repository: github.repository }), mutator: new state.GitHubMutator({ transport: github, repository: github.repository }) });
  // A long discussion moves its comments into archive parts first, which settles over two passes.
  let holds;
  for (let pass = 0; pass < 3 && holds?.length !== 0; pass += 1) holds = full.run({ apply: true }).holds;
  assert.deepEqual(holds, []);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'programme-sweep-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const lockFile = path.join(dir, 'pass.lock');
  // One hourly sweep: an hour passes on GitHub and on the computer first.
  const run = (extra = {}, argv = []) => {
    clock += HOUR; github.clock += HOUR;
    const start = github.calls.length;
    let output = '';
    const code = cli.main(['refresh', ...argv, '--json'], { transport: github, binding, originUrl: 'https://github.com/example.test/app.git', repoRoot: '.', toolkitVersion: '3.66.0',
      now, passClock: () => clock, lockFile: cached ? lockFile : null, environment: {}, stdout: { write: text => { output += text; } }, ...extra });
    const report = JSON.parse(output.slice(output.lastIndexOf('\n{') + 1));
    return { code, report, requests: github.calls.length - start, calls: github.calls.slice(start) };
  };
  const parent = () => store.read('parent', 421).doc;
  const page = number => github.issues.get(number).body;
  return { github, store, binding, run, parent, page, outcomes, lockFile, now, tick: () => github.tick() };
}

test('request cap / I4: reading stops at the reserve, saving stops at the cap', () => {
  const calls = [];
  const budget = new SweepRequests({ transport: { request: (...args) => { calls.push(args); return { status: 200, json: {} }; } }, cap: 6, reserve: 3 });
  for (let i = 0; i < 3; i += 1) budget.request('GET', 'read');
  assert.throws(() => budget.request('GET', 'read'), error => error.code === 'PASS_STOPPED' && error.reason === 'request cap');
  budget.reading = false;
  budget.request('POST', 'save'); budget.request('POST', 'save'); budget.request('POST', 'save');
  assert.throws(() => budget.request('POST', 'save'), { code: 'PASS_STOPPED' });
  assert.equal(calls.length, 6, 'never more than the cap');
  // Once the task loop is over, planning's own reads may spend half the reserve, and no more.
  const after = new SweepRequests({ transport: { request: () => ({ status: 200, json: {} }) }, cap: 100, reserve: 60 });
  for (let i = 0; i < 40; i += 1) after.request('GET', 'read');
  assert.throws(() => after.request('GET', 'read'), { code: 'PASS_STOPPED' });
  after.endTaskReads();
  for (let i = 0; i < 30; i += 1) after.request('GET', 'plan');
  assert.throws(() => after.request('GET', 'plan'), { code: 'PASS_STOPPED' });
  assert.equal(after.count, 70, 'forty in the task loop, thirty more after it, thirty kept');
});

// PR 1843 G2 M2: a computer refresh runs another pass when a change came in during one, and each pass
// takes the lease afresh. The grace the first pass's task loop ended with (planning may spend half the
// reserve) must not carry into the second pass, or that pass reads into its reserve from its first
// request. GitHub's hourly count binds here: the wrapper answers its rate-limit headers (REST counts
// down, GraphQL answers its own resource) from 500 + `above`, and 500 is the margin other jobs keep.
// Each level leaves the first pass enough to finish and stops the second at GitHub's limit.
test('a second pass in one run starts without the grace of the first and never reads into the margin', t => {
  for (const above of [120, 140, 200]) {
    const f = fixture(t, { count: 20 });
    for (let pass = 0; pass < 10; pass += 1) { f.run({ requestCap: 3000 }); if (!f.parent().sweep.queue.length) break; }
    // The first pass takes its lease, a change is flagged, and the late comments land as that pass
    // gives its lease back, so the first pass reads little and the second has every task to read.
    let leaseWrites = 0;
    f.github.intercept(call => {
      if (call.method !== 'PUT' || !String(call.path).endsWith('/sweep-lease.json')) return undefined;
      leaseWrites += 1;
      if (leaseWrites === 1) fs.writeFileSync(cli.againFile(f.lockFile), 'again');
      if (leaseWrites === 2) { f.tick(); for (const outcome of f.outcomes) f.github.addComment(outcome.issue, { body: 'late' }); }
      return undefined;
    });
    let core = 500 + above;
    let belowMargin = 0;
    const transport = { request(method, endpoint, body, options) {
      const graphql = method === 'POST' && endpoint === 'graphql';
      const response = f.github.request(method, endpoint, body, options);
      if (!graphql) { core -= 1; if (core < 500) belowMargin += 1; }
      return { ...response, headers: { ...(response?.headers || {}), 'x-ratelimit-remaining': String(graphql ? 4000 : core), 'x-ratelimit-limit': '5000', 'x-ratelimit-resource': graphql ? 'graphql' : 'core' } };
    } };
    // The grace each lease write sees: a pass takes its lease (writes 1 and 3) before it reads.
    const graces = [];
    const original = SweepRequests.prototype.request;
    SweepRequests.prototype.request = function (method, endpoint, ...rest) {
      if (method === 'PUT' && String(endpoint).endsWith('/sweep-lease.json')) graces.push(this.grace);
      return original.call(this, method, endpoint, ...rest);
    };
    try { f.run({ requestCap: 3000, transport }); } finally { SweepRequests.prototype.request = original; }
    const takes = graces.filter((_, index) => index % 2 === 0);
    assert.ok(takes.length >= 2, `${above}: the run took a second pass (${takes.length})`);
    assert.deepEqual(takes, takes.map(() => 0), `${above}: every pass takes its lease with no grace`);
    assert.equal(belowMargin, 0, `${above}: no REST request inside GitHub's margin`);
  }
});

test('requests are serial: a request inside a request is refused', () => {
  let budget;
  budget = new SweepRequests({ transport: { request: () => budget.request('GET', 'nested') } });
  assert.throws(() => budget.request('GET', 'outer'), { code: 'SERIAL_REQUEST_REQUIRED' });
});

for (const [label, headers] of [['remaining low', { 'x-ratelimit-remaining': '199' }], ['retry-after', { 'retry-after': '2' }]]) test(`rate-limit ${label} / I4`, () => {
  const waits = []; let now = 0;
  const response = Object.defineProperty({ status: 200, json: {} }, 'headers', { value: headers, enumerable: false });
  const budget = new SweepRequests({ transport: { request: () => response }, nowMs: () => now, wait: ms => { waits.push(ms); now += ms; } });
  budget.request('GET', 'one');
  assert.throws(() => budget.request('GET', 'two'), error => error.code === 'PASS_STOPPED' && error.reason === 'GitHub rate limit');
  if (headers['retry-after']) { budget.reading = false; budget.request('POST', 'save'); assert.deepEqual(waits, [2000]); }
});

test('the rate-limit headers ride along without changing the parsed answer', () => {
  const result = state.GitHubTransport.parse('HTTP/2.0 200 OK\r\nX-RateLimit-Remaining: 199\r\nRetry-After: 2\r\nDate: Thu, 12 Nov 2026 01:00:00 GMT\r\n\r\n{}');
  assert.deepEqual(result, { status: 200, json: {} });
  assert.equal(result.headers['x-ratelimit-remaining'], '199');
  assert.equal(result.headers['retry-after'], '2');
  assert.equal(result.headers.date, 'Thu, 12 Nov 2026 01:00:00 GMT');
});

test('GraphQL batches never exceed twenty aliases; a refusal reads the same facts over REST', () => {
  const sizes = [];
  const reader = new state.ProgrammeGraphReader({ repository: 'example.test/app', transport: { request(method, endpoint, body) {
    const numbers = [...body.query.matchAll(/p(\d+): pullRequest/g)].map(match => Number(match[1])); sizes.push(numbers.length);
    return { status: 200, json: { data: { repository: { defaultBranchRef: { name: 'main' }, ...Object.fromEntries(numbers.map(number => [`p${number}`, { number, title: 'Example', state: 'OPEN', headRefOid: 'a'.repeat(40) }])) } } } };
  } } });
  assert.equal(reader.pullRequests(Array.from({ length: 45 }, (_, i) => i + 1)).size, 45);
  assert.deepEqual(sizes, [20, 20, 5]);
  const rest = new state.ProgrammeGraphReader({ repository: 'example.test/app', transport: { request(method, endpoint) {
    if (endpoint === 'graphql') return { status: 403, json: {} };
    if (endpoint.includes('check-runs')) return { status: 200, json: { total_count: 0, check_runs: [] } };
    if (endpoint.endsWith('/status')) return { status: 200, json: { total_count: 0, statuses: [] } };
    return { status: 200, json: { number: 42, title: 'Example task', state: 'open', head: { sha: 'a'.repeat(40) }, base: { ref: 'main', repo: { default_branch: 'main' } } } };
  } } });
  const facts = rest.pullRequests([42]).get(42);
  assert.deepEqual([facts.state, facts.head, facts.title], ['OPEN', 'a'.repeat(40), 'Example task']);
});

test('legacy-state / I7: a parent without a queue reads every task once, then saves an empty queue', t => {
  const f = fixture(t);
  assert.equal(f.parent().sweep, undefined);
  assert.deepEqual(state.validateParent(f.parent()), []);
  const first = f.run();
  assert.equal(first.code, 0, JSON.stringify(first.report.holds));
  assert.equal(first.report.sweep.read, 6);
  assert.deepEqual(f.parent().sweep, { queue: [], failures: {} });
  assert.deepEqual(state.validateParent(f.parent()), []);
});

// The board settles: hourly passes until nothing is left queued and a pass edits no task page (a page
// edit moves its issue's update time, so the next pass counts that task as moved).
function settle(f, extra = {}) {
  for (let passes = 0; passes < 10; passes += 1) {
    const result = f.run(extra);
    const edited = result.calls.some(call => call.method === 'PATCH' && /\/issues\/(?!421$)\d+$/.test(call.path));
    if (!f.parent().sweep.queue.length && !edited) return;
  }
  assert.fail('the board did not settle in ten passes');
}

// The nightly audit (refresh --scheduled --full) reads every task again on a board whose pages are
// drawn (draw on write keeps them so). It budgets a page only for a task with a reason to read (a
// change, a drifted page, an intent, a gate) or whose issue moved since the last pass started; budgeting
// one for every task stopped it after about a third of a large board, every night.
test('audit budget: the nightly full pass reads every task of a drawn board under the computer cap', t => {
  const f = fixture(t, { count: 80 });
  settle(f);
  const audit = f.run({ requestCap: 300 }, ['--scheduled', '--full']);
  assert.equal(audit.code, 0, JSON.stringify(audit.report.holds));
  assert.ok(audit.requests <= 300, `never more than the cap: ${audit.requests}`);
  assert.equal(audit.report.sweep.read, 80, JSON.stringify(audit.report.sweep));
  assert.equal(audit.report.sweep.complete, true, JSON.stringify(audit.report.sweep));
});

// Batched reads: a full pass reads its tasks twenty to a request (issue facts, comments and blockers,
// their pull requests, their journal listings) instead of several single requests each. Measured on
// the live programme (342 tasks): about 4.3 requests a task before, so a full pass could not fit
// even a 1500-request cap.
test('batched reads: the nightly audit of 200 tasks with comments and closed tasks fits the computer cap', t => {
  const f = fixture(t, { count: 100, closed: 100 });
  for (const outcome of f.outcomes) f.github.addComment(outcome.issue, { body: `A note on ${outcome.issue}` });
  settle(f, { requestCap: 1500 });
  const audit = f.run({ requestCap: 600 }, ['--scheduled', '--full']);
  t.diagnostic(`audit: ${audit.requests} requests, ${audit.report.sweep.read} read`);
  assert.equal(audit.code, 0, JSON.stringify(audit.report.holds));
  assert.equal(audit.report.sweep.read, 200, JSON.stringify(audit.report.sweep));
  assert.equal(audit.report.sweep.complete, true, JSON.stringify(audit.report.sweep));
  const single = audit.calls.filter(call => call.method === 'GET' && /\/issues\/\d+(?:\/comments)?(?:\?|$)/.test(call.path) && !/\/issues\/421\b/.test(call.path));
  assert.ok(single.length <= 10, `${single.length} single issue or comment reads: ${single.slice(0, 5).map(call => call.path).join(', ')}`);
});

test('batched reads: a task with 244 comments reads every one, and each read matches the single REST reads', t => {
  const f = fixture(t, { count: 3 });
  f.github.issues.get(501).blockedBy = [500, 502];
  for (let i = 0; i < 244; i += 1) f.github.addComment(500, { body: `Comment ${i}` });
  f.github.addComment(501, { body: 'From an app', login: 'toolkit-governance[bot]', type: 'Bot', association: 'NONE' });
  const reader = new state.ProgrammeGraphReader({ transport: f.github, repository: f.github.repository });
  const start = f.github.calls.length;
  const facts = reader.taskFacts([500, 501, 502]);
  assert.equal(f.github.calls.length - start, 3, 'one request for the three, and two more pages back for the long one');
  const slim = rows => rows.map(row => ({ ...row, user: { login: row.user.login, type: row.user.type } }));
  for (const number of [500, 501, 502]) {
    assert.deepEqual(facts.get(number).issue, reader.issue(number), `#${number} issue facts`);
    assert.deepEqual(slim(facts.get(number).comments), slim(reader.comments(number)), `#${number} comments`);
  }
  assert.equal(facts.get(500).comments.length, 244);
  assert.deepEqual(facts.get(501).comments[0].user, { login: 'toolkit-governance[bot]', type: 'Bot' }, 'an app keeps its [bot] login and type');
  assert.deepEqual(facts.get(501).blockedBy, reader.blockedBy(501));
  // A refused request gives no partial facts.
  f.github.taskFactsRefused = true;
  assert.equal(reader.taskFacts([500, 501]), null);
  f.github.taskFactsRefused = false;
});

// GitHub's GraphQL `issueDependenciesSummary.blockedBy` counts open blockers only; REST's
// `total_blocked_by` counts open and closed, as `totalBlockedBy` does (live: an issue blocked only by a
// closed one answers blockedBy 0, totalBlockedBy 1, REST 1). The fake answers both as GitHub does.
test('batched reads: a task whose only blocker is closed reads the same issue facts and blockers as REST', t => {
  const f = fixture(t, { count: 3 });
  f.github.addIssue(900, { state: 'closed' });
  f.github.issues.get(501).blockedBy = [900];
  const reader = new state.ProgrammeGraphReader({ transport: f.github, repository: f.github.repository });
  const batched = reader.taskFacts([501]).get(501);
  assert.equal(reader.issue(501).blocked_by_total, 1);
  assert.deepEqual(batched.issue, reader.issue(501));
  assert.deepEqual(batched.blockedBy, reader.blockedBy(501));
});

// A catalogue task with no parent and only a closed blocker: the reconcile raises
// DEPENDENCY_IMPLIES_PARENT from its blocker list. No native list carries it, so its facts come from the
// batched read, which must agree with the single reads.
test('batched reads: a parentless task blocked only by a closed issue gets the same finding on both routes', t => {
  const finding = refused => {
    const github = new FakeGitHub({ repository: 'example.test/app', store: 'example.test/store' });
    const binding = { schema: state.SCHEMA.binding, repository: github.repository, parent_issue: 421, record_prefix: 'TEST-', writer_prefix: 'TEST-',
      store: { kind: 'github', repository: github.storeRepository, branch: 'main', path: 'state/' }, required_checks: [] };
    github.addIssue(421, { body: '# Programme\n' });
    github.addIssue(500, { parent: 421 });
    github.addIssue(601, { state: 'closed' });
    github.addIssue(600, { blockedBy: [601] });
    const outcomes = [{ issue: 500, class: 'COMMITTED', parent: 421, order: 1 }, { issue: 600, class: 'COMMITTED', parent: null, order: 2 }];
    let clock = Date.parse(NOW);
    const now = () => new Date(clock).toISOString();
    const store = new state.StateStore({ transport: github, store: binding.store, now, toolkitVersion: '3.66.0' });
    store.write('parent', 421, state.claimDocument(state.newParent({ repository: github.repository, parentIssue: 421, outcomes }), controller), { sha: null, previous: null });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'programme-sweep-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    github.taskFactsRefused = refused;
    for (const argv of [[], ['--scheduled', '--full']]) {
      clock += HOUR; github.clock += HOUR;
      cli.main(['refresh', ...argv, '--json'], { transport: github, binding, originUrl: 'https://github.com/example.test/app.git', repoRoot: '.', toolkitVersion: '3.66.0',
        now, passClock: () => clock, lockFile: path.join(dir, 'pass.lock'), environment: {}, stdout: { write: () => {} } });
    }
    return (store.read('parent', 421).doc.attention || []).some(entry => entry.issue === 600 && entry.code === 'DEPENDENCY_IMPLIES_PARENT' && ['new', 'acknowledged'].includes(entry.state));
  };
  assert.equal(finding(true), true, 'the single reads raise it');
  assert.equal(finding(false), true, 'and so does the batched read');
});

// A number GitHub cannot resolve as an issue (a pull request's, a deleted or moved issue's) answers
// NOT_FOUND on its own alias: that task is left to its REST read, which says what it is, and the rest
// of the batch keeps its facts. Any other error still drops the whole batch.
test('batched reads: an alias GitHub cannot resolve leaves out only that task', t => {
  const f = fixture(t, { count: 3 });
  f.github.addPr(2000, { head: 'a'.repeat(40) });
  const reader = new state.ProgrammeGraphReader({ transport: f.github, repository: f.github.repository });
  const start = f.github.calls.length;
  const facts = reader.taskFacts([500, 501, 2000, 9999]);
  assert.equal(f.github.calls.length - start, 1);
  assert.deepEqual([...facts.keys()].sort(), [500, 501]);
  for (const number of [500, 501]) assert.deepEqual(facts.get(number).issue, reader.issue(number));
  f.github.intercept(call => (call.body?.query?.includes('query taskFacts') ? { status: 200, json: { data: { repository: { t500: null } }, errors: [{ type: 'RATE_LIMITED', path: ['repository', 't500'] }] } } : undefined));
  assert.equal(reader.taskFacts([500, 501]), null, 'another error type');
  f.github.hooks = [];
  f.github.intercept(call => (call.body?.query?.includes('query taskFacts') ? { status: 200, json: { data: { repository: null }, errors: [{ type: 'NOT_FOUND', path: ['repository'] }] } } : undefined));
  assert.equal(reader.taskFacts([500, 501]), null, 'a NOT_FOUND on the repository itself');
  f.github.hooks = [];
});

// A read ahead's cost is known before it starts: it pages back through long threads only within its
// allowance and leaves a longer one to its task's REST read.
test('batched reads: paging back through long threads stays within the allowance', t => {
  const f = fixture(t, { count: 3 });
  for (const number of [500, 501]) for (let i = 0; i < 250; i += 1) f.github.addComment(number, { body: `Comment ${i}` });
  const reader = new state.ProgrammeGraphReader({ transport: f.github, repository: f.github.repository });
  const cost = pageBacks => { const start = f.github.calls.length; const facts = reader.taskFacts([500, 501, 502], { pageBacks }); return [f.github.calls.length - start, [...facts.keys()].sort()]; };
  assert.deepEqual(cost(Infinity), [5, [500, 501, 502]], 'two pages back for each long thread');
  assert.deepEqual(cost(3), [3, [500, 502]], 'the second long thread no longer fits: it is left out unread');
  assert.deepEqual(cost(0), [1, [502]]);
});

// The audit of a quiet board holds no page budgets, so it reads right up to its reserve. Neither a read
// ahead nor the reads planning makes after the task loop may then cross the reserve: a request refused
// there stops the pass in planning, and every read it made is lost (nothing saved, nothing drawn).
test('audit budget: an audit that reaches the cap while reading long threads pauses with what it read', t => {
  const f = fixture(t, { count: 60 });
  for (const outcome of f.outcomes) for (let i = 0; i < 250; i += 1) f.github.addComment(outcome.issue, { body: `Comment ${i}` });
  settle(f, { requestCap: 3000 });
  const audit = f.run({ requestCap: 180 }, ['--scheduled', '--full']);
  assert.ok(audit.requests <= 180, `${audit.requests} requests`);
  const stop = (f.parent().attention || []).find(entry => entry.code === 'PASS_STOPPED' && ['new', 'acknowledged'].includes(entry.state));
  assert.notEqual(stop?.diagnostics?.phase, 'planning', 'never stopped in planning');
  assert.ok(audit.report.sweep.read >= 30, JSON.stringify(audit.report.sweep));
  assert.equal(f.parent().sweep.queue.length, 60 - audit.report.sweep.read, 'what it did not read waits in the queue');
});

test('batched reads: with the batched reads refused, a pass reads the same facts singly and draws the same pages', t => {
  const pages = refused => {
    const f = fixture(t, { count: 30, closed: 10 });
    for (const outcome of f.outcomes) f.github.addComment(outcome.issue, { body: `A note on ${outcome.issue}` });
    f.github.taskFactsRefused = refused;
    f.github.journalListingsRefused = refused;
    const audit = f.run({ requestCap: 1500 }, ['--scheduled', '--full']);
    assert.equal(audit.report.sweep.read, 40, JSON.stringify(audit.report.sweep));
    return { requests: audit.requests, bodies: f.outcomes.map(outcome => f.page(outcome.issue)), docs: f.outcomes.map(outcome => f.store.read('child', outcome.issue).doc.revision) };
  };
  const batched = pages(false);
  const single = pages(true);
  assert.deepEqual(single.bodies, batched.bodies);
  assert.deepEqual(single.docs, batched.docs);
  assert.ok(single.requests > batched.requests + 30, `singles ${single.requests}, batched ${batched.requests}`);
});

test('batched reads: a journal listing lists what the REST folder read lists, and a refused one leaves it to REST', t => {
  const github = new FakeGitHub({ repository: 'example.test/app', store: 'example.test/store' });
  const store = new state.StateStore({ transport: github, store: { kind: 'github', repository: github.storeRepository, branch: 'main', path: 'state/' }, now: () => NOW, toolkitVersion: '3.66.0' });
  const files = { [`state/journal/issue-500/g1-500-a--${'a'.repeat(16)}.json`]: '{}', [`state/journal/issue-500/g2-500-b--${'b'.repeat(16)}.json`]: '{}', 'state/journal/issue-500/notes.txt': 'x' };
  for (const [file, text] of Object.entries(files)) github.files.set(file, { text, sha: require('node:crypto').createHash('sha1').update(file).digest('hex') });
  const listed = store.journalListings([500, 501]);
  assert.deepEqual(listed.get(500), store.listJournals(500));
  assert.equal(listed.get(500).length, 2);
  assert.deepEqual(listed.get(501), []);
  github.journalListingsRefused = true;
  assert.equal(store.journalListings([500]), null);
});

test('complete-pass / I1 I5: a warm pass empties the queue and says when the board was updated', t => {
  const f = fixture(t);
  f.run();
  const warm = f.run();
  assert.equal(warm.code, 0);
  assert.deepEqual(f.parent().sweep.queue, []);
  assert.match(f.page(421), new RegExp(`^Board updated: \\d+ \\w+ 2026, \\d\\d:\\d\\d SGT \\(state revision ${f.parent().revision}\\)$`, 'm'));
  assert.ok(warm.report.sweep.read < 6, 'only the rotation share and changed tasks are read');
});

test('detached closed tasks wait for their rotation turn, are never re-attached and keep their rows', t => {
  const f = fixture(t, { count: 4, closed: 24 });
  assert.equal(f.run().code, 0);
  const warm = f.run();
  assert.equal(warm.code, 0, JSON.stringify(warm.report.holds));
  assert.equal(warm.report.sweep.why.unverified, 0, 'a closed task off the native list is not re-read every pass');
  assert.ok(warm.report.sweep.read < 28, JSON.stringify(warm.report.sweep));
  assert.equal(f.github.calls.filter(call => call.method === 'POST' && /\/sub_issues$/.test(call.path)).length, 0, 'nothing is attached');
  for (let i = 0; i < 24; i += 1) assert.equal(f.github.issues.get(700 + i).parent, null);
  assert.ok(!f.parent().attention.some(entry => entry.code.startsWith('NATIVE_')), JSON.stringify(f.parent().attention));
  // Its row is on the page or, as an older completion, in the graph archive comment the page links.
  assert.ok([f.page(421), ...f.github.commentsOf(421).map(comment => comment.body)].some(text => /^\|[^|\n]*\|#700\|/m.test(text)), 'the closed task keeps its graph row');
  // A reopened detached task is a change, so it is read on the next pass.
  Object.assign(f.github.issues.get(705), { state: 'open', updated_at: f.tick() });
  assert.ok(f.run().report.sweep.tasks.includes(705));
});

test('cold-resume / I1: a capped pass saves what it read and its queue; the next pass continues', t => {
  const f = fixture(t, { count: 30 });
  f.run();
  // Thirty tasks changed on GitHub at once (each with a comment to read), and a pass that can
  // afford only some of them.
  for (const outcome of f.outcomes) {
    f.github.addComment(outcome.issue, { body: `Note on ${outcome.issue}` });
    Object.assign(f.github.issues.get(outcome.issue), { title: `Renamed ${outcome.issue}`, updated_at: f.tick() });
  }
  const capped = f.run({ requestCap: 100 });
  // It may also run out of budget while drawing task pages; those pages follow next pass.
  assert.ok(capped.code === 0 || capped.report.holds.every(hold => hold.code === 'PASS_STOPPED'), JSON.stringify(capped.report.holds));
  const left = f.parent().sweep.queue;
  assert.ok(left.length > 0 && capped.report.sweep.read > 0, JSON.stringify(capped.report.sweep));
  assert.ok(capped.requests <= 100, `never more than the cap: ${capped.requests}`);
  assert.match(f.page(421), new RegExp(`^Board updated: .*SGT \\(state revision \\d+\\)\\. (Paused at this pass's request limit; the next run|The next run) picks up the ${left.length} tasks left\\.$`, 'm'));
  const read = new Set(capped.report.sweep.tasks);
  assert.ok(left.every(number => !read.has(number)), 'the tasks it read are not queued again');
  // Each capped pass also draws the pages of the changed tasks it read (about seven requests each),
  // so at this small cap it reads only a few; the old bound of six passes held only because a capped
  // pass read tasks and drew none of their pages. Thirty changed tasks at seven requests a page and a
  // cap of 100 need about fifteen passes.
  assert.ok(capped.report.holds.every(hold => !/\(0 of \d+ done\)/.test(hold.detail)), `the capped pass drew pages: ${JSON.stringify(capped.report.holds)}`);
  let passes = 1;
  while (f.parent().sweep.queue.length && passes < 20) { f.run({ requestCap: 100 }); passes += 1; }
  assert.deepEqual(f.parent().sweep.queue, []);
  // Pages a capped pass could not draw follow on the next full pass.
  assert.equal(f.run().code, 0);
  assert.deepEqual(f.outcomes.filter(outcome => !f.page(421).includes(`Renamed ${outcome.issue}`)).map(outcome => outcome.issue), []);
  assert.match(f.page(421), /^Board updated: /m);
});

test('change-priority / I2: a task GitHub changed is read first, newest change first', t => {
  const f = fixture(t, { count: 12 });
  f.run();
  f.github.issues.get(507).updated_at = f.tick();
  f.github.issues.get(503).updated_at = f.tick();
  const result = f.run();
  assert.deepEqual(result.report.sweep.tasks.slice(0, 2), [503, 507]);
  assert.equal(result.report.sweep.why.changed, 2);
});

test('stuck-task / I1 I2: a task that cannot be read goes to the back; three in a row raise a finding', t => {
  const f = fixture(t, { count: 4 });
  f.github.addComment(501, { body: 'A note' });
  f.run();
  // #501's comments cannot be read on either route: the batched read refused, then the REST read.
  f.github.taskFactsRefused = true;
  f.github.intercept(call => (call.method === 'GET' && /\/issues\/501\/comments/.test(call.path) ? { status: 500, json: {} } : undefined));
  for (let pass = 1; pass <= 3; pass += 1) {
    f.github.issues.get(501).updated_at = f.tick();
    f.github.issues.get(502).updated_at = f.tick();
    const result = f.run();
    assert.ok(result.report.sweep.tasks.includes(502), 'the others still progress');
    assert.equal(f.parent().sweep.failures['501'], pass);
    assert.equal(f.parent().sweep.queue.at(-1), 501);
  }
  assert.equal(f.parent().attention.find(entry => entry.code === 'SWEEP_TASK_UNREADABLE' && entry.issue === 501)?.state, 'new');
  f.github.hooks = [];
  f.github.taskFactsRefused = false;
  f.run();
  assert.equal(f.parent().sweep.failures['501'], undefined, 'a successful read clears the count');
});

test('page queue: a frozen closed page is no drift reason, whatever revision it shows', t => {
  const f = fixture(t, { count: 4 });
  f.run();
  const parent = f.parent();
  f.store.mutate('child', 502, { writer: controller, parentDoc: parent, change: doc => { doc.lifecycle = 'DONE'; doc.completed_at = '2026-11-01T00:00:00Z'; return doc; } });
  f.store.mutate('parent', parent.parent_issue, { writer: controller, change: doc => { doc.outcomes.find(outcome => outcome.issue === 502).class = 'COMPLETED'; return doc; } });
  Object.assign(f.github.issues.get(502), { state: 'closed', state_reason: 'completed', closed_at: f.tick(), updated_at: f.tick() });
  f.run();
  const frozen = f.page(502);
  assert.match(state.findStateBlock(frozen).block.body, /\n<!-- Task status: COMPLETED -->\n/);
  f.store.mutate('child', 502, { writer: controller, parentDoc: f.parent(), change: doc => { doc.next_action = 'None: closed later'; return doc; } });
  const result = f.run();
  assert.equal(result.report.sweep.why.drifted, 0, 'a frozen page drawn at an older revision is not re-read for it');
  assert.equal(f.page(502), frozen, 'and it is not drawn again');
});

test('page queue: a changed blob id redraws the task and PR pages', t => {
  const f = fixture(t, { count: 4 });
  f.github.addPr(900, { head: 'b'.repeat(40), body: 'Refs #502' });
  f.run();
  // The controller writes the task's state; nothing changes on GitHub.
  const parent = f.parent();
  f.store.mutate('child', 502, { writer: controller, parentDoc: parent, change: doc => { doc.next_action = 'Controller: next step'; doc.pr = { ...doc.pr, number: 900, state: 'OPEN', head: 'b'.repeat(40) }; return doc; } });
  const result = f.run();
  const revision = f.store.read('child', 502).doc.revision;
  assert.equal(result.report.sweep.why.drifted >= 1, true);
  assert.ok(result.report.sweep.tasks.includes(502));
  assert.match(f.page(502), new RegExp(`State revision ${revision} \\(issue-502\\.json\\)`));
  assert.match(f.github.prs.get(900).body, /#502/, 'the PR page carries the task link');
});

test('stop phases: every sweep stop validates', t => {
  const Ajv = require('ajv/dist/2020');
  const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'repo/contracts/programme-state/parent-state-v1.schema.json'), 'utf8'));
  const validate = new Ajv({ strict: false }).compile(schema);
  const seen = new Set();
  for (const cap of [40, 60, 80, 120, 200]) {
    const f = fixture(t, { count: 8 });
    for (const outcome of f.outcomes) f.github.issues.get(outcome.issue).body = '';
    f.run({ requestCap: cap });
    f.run({ requestCap: 1000 });
    const parent = f.parent();
    assert.deepEqual(state.validateParent(parent), [], `cap ${cap}`);
    assert.equal(validate(parent), true, JSON.stringify(validate.errors));
    const stop = (parent.attention || []).find(entry => entry.code === 'PASS_STOPPED');
    if (stop) { assert.ok(state.PASS_PHASES.includes(stop.diagnostics.phase)); seen.add(stop.diagnostics.phase); }
  }
  assert.ok(seen.size >= 1, 'at least one capped pass stopped');
});

test('103 tasks and 645 PRs: request counts per pass, cold and warm, computer and cloud', t => {
  const counts = {};
  for (const mode of ['computer', 'cloud']) {
    const f = fixture(t, { count: 103, prs: 645, discussion: 874, cached: mode === 'computer' });
    const before = f.page(421).length;
    const cold = []; let pass = 0;
    do { cold.push(f.run().requests); pass += 1; } while (f.parent().sweep.queue.length && pass < 5);
    // As after the release, every open task's handover file is written once, so the warm passes measure
    // the steady state (each pass then reads the handover folder once and rewrites nothing).
    const keeper = new (require('../../skills/github-program-reconciler/scripts/programme-handover.cjs').HandoverKeeper)({ context: { binding: f.binding, transport: f.github, repository: f.binding.repository, store: f.store } });
    for (const outcome of f.outcomes) if (f.github.issues.get(outcome.issue)?.state !== 'closed') keeper.write(outcome.issue);
    const warm = [f.run().requests, f.run().requests];
    counts[mode] = { cold, warm };
    assert.ok(cold.every(count => count <= 300), `${mode} cold within the cap: ${cold}`);
    assert.ok(f.page(421).length < state.SAFE_LIMIT, 'the parent stays under its size threshold');
    assert.ok(f.page(421).length - before < 4096, 'the freshness line adds little');
  }
  t.diagnostic(JSON.stringify(counts));
  assert.ok(counts.computer.warm.every(count => count < 80), `computer warm: ${counts.computer.warm}`);
  assert.ok(counts.cloud.warm.every(count => count < 120), `cloud warm: ${counts.cloud.warm}`);
});

test('page budget: a capped first pass on a large parent draws pages and finishes within a few passes', t => {
  // The parent never drew its task pages: every one is planned. Reading every task first and then
  // drawing none, the same way every pass, is the failure this guards.
  const github = new FakeGitHub({ repository: 'example.test/app', store: 'example.test/store' });
  const binding = { schema: state.SCHEMA.binding, repository: github.repository, parent_issue: 421, record_prefix: 'TEST-', writer_prefix: 'TEST-',
    store: { kind: 'github', repository: github.storeRepository, branch: 'main', path: 'state/' }, required_checks: [] };
  github.addIssue(421, { body: '# Programme\n' });
  const outcomes = Array.from({ length: 117 }, (_, i) => ({ issue: 500 + i, class: 'COMMITTED', parent: 421, order: i + 1 }));
  for (const outcome of outcomes) github.addIssue(outcome.issue, { parent: 421 });
  let clock = Date.parse(NOW);
  const now = () => new Date(clock).toISOString();
  const store = new state.StateStore({ transport: github, store: binding.store, now, toolkitVersion: '3.66.0' });
  store.write('parent', 421, state.claimDocument(state.newParent({ repository: github.repository, parentIssue: 421, outcomes }), controller), { sha: null, previous: null });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'programme-pages-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const drawn = () => outcomes.filter(outcome => /programme-state child=/.test(github.issues.get(outcome.issue).body)).length;
  const run = () => {
    clock += HOUR; github.clock += HOUR;
    const start = github.calls.length;
    let output = '';
    const code = cli.main(['refresh', '--json'], { transport: github, binding, originUrl: 'https://github.com/example.test/app.git', repoRoot: '.', toolkitVersion: '3.66.0',
      now, passClock: () => clock, lockFile: path.join(dir, 'pass.lock'), environment: {}, stdout: { write: text => { output += text; } } });
    return { code, requests: github.calls.length - start };
  };
  const first = run();
  assert.ok(first.requests <= 300, `never more than the cap: ${first.requests}`);
  assert.ok(drawn() >= 20, `the first capped pass draws pages, not only reads: ${drawn()} drawn`);
  let passes = 1;
  while (drawn() < outcomes.length && passes < 6) { run(); passes += 1; }
  assert.equal(drawn(), outcomes.length, 'every page is drawn within six passes');
  const stopped = () => (store.read('parent', 421).doc.attention || []).some(entry => entry.code === 'PASS_STOPPED' && entry.state === 'new');
  while (stopped() && passes < 12) { run(); passes += 1; }
  assert.equal(stopped(), false, 'a complete pass clears the stop');
});

test('self-record: a queued sweep pass records the one open PR that claims an unrecorded task as soon as the PR opens', t => {
  const f = fixture(t, { count: 12 });
  f.run(); f.run();
  f.github.addPr(3000, { head: 'b'.repeat(40), body: 'Refs #507', branch: 'feature-507' });
  f.github.prs.get(3000).updated_at = f.tick();
  const result = f.run();
  assert.equal(result.code, 0);
  assert.ok(result.report.sweep.tasks.includes(507), 'the task the new PR names is read this pass');
  const doc = f.store.read('child', 507).doc;
  assert.deepEqual([doc.pr.number, doc.pr.state, doc.candidate.branch, doc.candidate.head, doc.lifecycle], [3000, 'OPEN', 'feature-507', 'b'.repeat(40), 'ACTIVE']);
  assert.match(f.page(421), /\|#507\|NEXT UP\|PR #3000 - waits for its review\|/);
});

test('DONE WHEN progress: warm sweeps keep every archived graph row\'s count and write no archive comment', t => {
  // Finished tasks taken off the parent's list are read only on their rotation turn, so each row's
  // count must come from state, not from the pages this pass happened to read.
  const f = fixture(t, { count: 4, closed: 24, named: true, body: 'Goal.\n\n## DONE WHEN\n\n- [x] Row 1\n- [ ] Row 2\n' });
  const archived = () => f.parent().page_archive.filter(entry => entry.kind === 'graph' && entry.comment_id)
    .flatMap(entry => (f.github.comments.get(entry.comment_id)?.body || '').split('\n').filter(line => /^\|[^|]*\|#\d+\|/.test(line)));
  assert.equal(f.run().code, 0);
  const rows = archived();
  assert.ok(rows.length >= 10, `finished rows are archived (${rows.length})`);
  for (let pass = 0; pass < 4; pass += 1) {
    const warm = f.run();
    assert.equal(warm.code, 0, JSON.stringify(warm.report.holds));
    const writes = warm.calls.filter(call => ['POST', 'PATCH'].includes(call.method) && /# Programme graph: /.test(String(call.body?.body || '')));
    assert.deepEqual(writes.map(call => `${call.method} ${call.path}`), [], `pass ${pass + 1} writes no graph archive comment`);
    assert.deepEqual(archived(), rows, `pass ${pass + 1} leaves the archived rows as they were`);
  }
  assert.ok(rows.every(line => /\|Progress: 1\/2\|/.test(line)), rows.find(line => !/\|Progress: 1\/2\|/.test(line)));
});

// The parent's handover file rides every complete pass's state commit (#1331, slice 1).
const HANDOVER = 'state/handover/issue-421.md';
const handoverCommits = f => f.github.commitRows.filter(row => row.files.includes(HANDOVER));
// The takeover's own rule for a refresh commit (programme-takeover.cjs REFRESH_COMMIT).
const refreshCommit = message => /^programme[ -]state: /.test(message) && message.endsWith(state.REFRESH_MARK);

test('handover: a complete pass writes the parent file in its state commit; a pass with no change writes nothing', t => {
  const f = fixture(t, { count: 4 });
  // The fixture's own full refresh passes wrote the file once already.
  assert.equal(handoverCommits(f).length, 1);
  assert.match(f.github.files.get(HANDOVER).text, /## OPEN PRS\n\n- None\.\n/);
  f.github.addPr(3100, { head: 'c'.repeat(40), title: 'Stray change', body: 'Names no task.' });
  const first = f.run();
  assert.equal(first.code, 0, JSON.stringify(first.report.holds));
  assert.equal(first.report.handover.outcome, 'WRITTEN', JSON.stringify(first.report.handover));
  const text = f.github.files.get(HANDOVER).text;
  assert.match(text, /^- #3100: Stray change; no task; CI -; next: /m);
  assert.match(text, /^- Last updated: .* by a refresh pass$/m);
  const rows = handoverCommits(f);
  assert.equal(rows.length, 2);
  assert.ok(refreshCommit(rows[1].message), `the takeover never counts it as the controller's own write: ${rows[1].message}`);
  assert.equal(f.github.calls.some(call => call.method === 'PUT' && call.path.endsWith('/handover/issue-421.md')), false, 'it rides the tree commit, not a Contents write');
  const quiet = f.run();
  assert.equal(quiet.code, 0);
  assert.equal(quiet.report.handover.outcome, 'NOOP');
  assert.equal(handoverCommits(f).length, 2, 'no second write of an unchanged file');
  assert.equal(quiet.calls.some(call => call.path.endsWith('/git/trees') && call.body.tree.some(entry => entry.path === HANDOVER)), false);
});

test('handover: a new parent decision alone is saved in a commit of its own, with the refresh mark', t => {
  const f = fixture(t, { count: 4 });
  f.run(); f.run();
  f.github.addComment(421, { body: 'SCOPE\n---\nTEST-77 The parent file is current every pass.' });
  const result = f.run();
  assert.equal(result.code, 0, JSON.stringify(result.report.holds));
  assert.equal(result.report.handover.outcome, 'WRITTEN');
  assert.match(f.github.files.get(HANDOVER).text, /^- SCOPE · \d{4}-\d\d-\d\d · \[TEST-77 The parent file is current every pass\.\]/m);
  const row = handoverCommits(f).at(-1);
  assert.ok(refreshCommit(row.message), row.message);
  assert.match(row.message, /^programme state: pass: handover\/issue-421\.md \[skip ci\]/, 'no state document changed, so the file is all the commit names');
  assert.ok(row.files.includes(HANDOVER));
});

test('handover: a gate-end write between the snapshot and the ref update reruns once and keeps the gate\'s plan and note', t => {
  const f = fixture(t, { count: 4 });
  f.run();
  f.github.addComment(421, { body: 'PLAN\n---\nTEST-78 Switch controllers after the sweep.' });
  const plan = 'https://github.com/example.test/store/blob/abc1234/plans/421.md';
  let raced = false;
  f.github.intercept((call, github) => {
    if (raced || call.method !== 'PATCH' || !/\/git\/refs\/heads\//.test(call.path)) return undefined;
    raced = true;
    // The controller's gate end lands first, through the Contents API, against the blob it read.
    const earlier = github.files.get(HANDOVER);
    const text = earlier.text.replace('## PLAN\n\n- Not recorded yet.', `## PLAN\n\n- ${plan}`).replace(/\n$/, '\n- Note: Checkpoint before the switch\n');
    github.request('PUT', `repos/${github.storeRepository}/contents/${HANDOVER}`, { message: 'programme handover: issue-421.md', branch: 'main', sha: earlier.sha, content: Buffer.from(text).toString('base64') });
    return undefined;
  });
  const result = f.run();
  assert.equal(raced, true);
  assert.equal(result.code, 0, JSON.stringify(result.report.holds));
  const text = f.github.files.get(HANDOVER).text;
  assert.ok(text.includes(`- ${plan}`), text);
  assert.ok(text.includes('- Note: Checkpoint before the switch'), text);
  assert.ok(text.includes('TEST-78 Switch controllers after the sweep.'), text);
});

test('handover: a pass cut short leaves the file as it was and says why', t => {
  const f = fixture(t, { count: 30 });
  f.run();
  const before = f.github.files.get(HANDOVER).text;
  for (const outcome of f.outcomes) Object.assign(f.github.issues.get(outcome.issue), { title: `Renamed ${outcome.issue}`, updated_at: f.tick() });
  f.github.addComment(421, { body: 'SCOPE\n---\nTEST-79 A decision the cut pass must not half-show.' });
  const capped = f.run({ requestCap: 100 });
  assert.ok(f.parent().sweep.queue.length > 0, 'the pass was cut short');
  assert.equal(capped.report.handover.outcome, 'SKIPPED');
  assert.equal(capped.report.handover.reason, 'pass incomplete');
  assert.equal(f.github.files.get(HANDOVER).text, before);
});

test('handover: with GraphQL refused the earlier file is read by one Contents read and the commit still reads back', t => {
  const f = fixture(t, { count: 4 });
  f.run();
  f.github.intercept(call => (call.path === 'graphql' && call.body.query.includes('stateSnapshot') ? { status: 502, json: {} } : undefined));
  f.github.addComment(421, { body: 'SCOPE\n---\nTEST-80 Read over REST.' });
  const result = f.run();
  assert.equal(result.code, 0, JSON.stringify(result.report.holds));
  assert.equal(result.report.handover.outcome, 'WRITTEN');
  assert.ok(result.calls.some(call => call.method === 'GET' && call.path.startsWith(`repos/${f.github.storeRepository}/contents/state/handover/issue-421.md?ref=`)));
  assert.ok(f.github.files.get(HANDOVER).text.includes('TEST-80 Read over REST.'));
  assert.equal(result.report.holds.some(hold => hold.code === 'STATE_READBACK_MISMATCH'), false);
});

test('handover: a public state binding never puts the file on the public branch; gate ends still write it', () => {
  const reconciler = new state.Reconciler({ store: {}, reader: null, mutator: null, refreshFacts: true,
    binding: { parent_issue: 421, store: { kind: 'github', repository: 'example.test/store', branch: 'main', path: 'state/' }, state: { kind: 'branch' } } });
  assert.equal(reconciler.handoverName(), null, 'the snapshot never asks for it');
  assert.equal(reconciler.handoverSkip({}), 'not refreshed on a public state branch; gate ends still write it');
  const local = new state.Reconciler({ store: {}, reader: null, mutator: null, refreshFacts: false, binding: { parent_issue: 421, store: {} } });
  assert.equal(local.handoverName(), null, 'a pass that is not a refresh does not read the open PRs in full');
});

test('handover: another writer changing the parent during the save sets the file aside for one pass; the documents still land', t => {
  const f = fixture(t, { count: 30 });
  f.run();
  for (const outcome of f.outcomes) Object.assign(f.github.issues.get(outcome.issue), { title: `Renamed ${outcome.issue}`, updated_at: f.tick() });
  f.run({ requestCap: 100 });
  assert.ok(f.parent().sweep.queue.length > 0, 'a cut pass left a queue, so the next pass changes the parent');
  let raced = false;
  f.github.intercept(call => {
    if (raced || call.method !== 'PATCH' || !/\/git\/refs\/heads\//.test(call.path)) return undefined;
    raced = true;
    // The same field the pass changes, saved by another writer between the snapshot and the ref update.
    const read = f.store.read('parent', 421);
    const doc = JSON.parse(JSON.stringify(read.doc));
    doc.sweep = { queue: doc.sweep.queue, failures: { ...doc.sweep.failures, 501: 1 } };
    f.store.write('parent', 421, doc, read);
    return undefined;
  });
  const result = f.run();
  assert.equal(raced, true);
  assert.equal(result.code, 0, JSON.stringify(result.report?.holds));
  assert.deepEqual(result.report.handover && [result.report.handover.outcome, result.report.handover.reason], ['SKIPPED', 'the parent changed during the save']);
  assert.ok(result.report.writes.state > 0, JSON.stringify(result.report.writes));
});

test('handover: a task another writer changed during the save is drawn as the commit holds it', t => {
  const f = fixture(t, { count: 12 });
  f.run(); f.run();
  f.github.addPr(3000, { head: 'b'.repeat(40), body: 'Refs #507', branch: 'feature-507' });
  f.github.prs.get(3000).updated_at = f.tick();
  let raced = false;
  f.github.intercept(call => {
    if (raced || call.method !== 'PATCH' || !/\/git\/refs\/heads\//.test(call.path)) return undefined;
    raced = true;
    // The controller assigns G1 and moves the task to ACTIVE, the field the pass's own record also sets.
    const read = f.store.read('child', 507);
    const doc = state.assignGate(read.doc, { assignment: 'g1-507', role: 'G1', now: NOW });
    doc.lifecycle = 'ACTIVE';
    f.store.write('child', 507, doc, read);
    return undefined;
  });
  const result = f.run();
  assert.equal(raced, true);
  // The task's own change is set aside and held for the controller (exit 1, as on main); the rest lands.
  assert.deepEqual(result.report.holds.map(hold => `${hold.code} ${hold.target}`), ['STATE_CONFLICT #507']);
  assert.equal(result.code, 1);
  assert.match(f.github.files.get(HANDOVER).text, /^- #507 G1 ASSIGNED \(g1-507\)$/m);
});

test('handover: an earlier file the whole-file screen refuses is left alone, reported REFUSED, and the state still lands', t => {
  const f = fixture(t, { count: 4 });
  f.run();
  const earlier = f.github.files.get(HANDOVER);
  const planted = earlier.text.replace(/\n$/, '\n- Note: see C:\\Users\\someone\\notes.txt\n');
  f.github.request('PUT', `repos/${f.github.storeRepository}/contents/${HANDOVER}`, { message: 'programme handover: issue-421.md', branch: 'main', sha: earlier.sha, content: Buffer.from(planted).toString('base64') });
  f.github.addComment(421, { body: 'SCOPE\n---\nTEST-90 A new decision.' });
  const parentSaves = () => f.github.commitRows.filter(row => row.files.includes('state/parent-421.json')).length;
  const saved = parentSaves();
  // Open for three days with no task, so the pass raises a finding and saves the parent.
  f.github.addPr(3200, { head: 'e'.repeat(40), title: 'Another stray', body: 'Names no task.', createdAt: new Date(f.github.clock - 72 * HOUR).toISOString() });
  const result = f.run();
  assert.equal(result.code, 0);
  assert.ok(f.parent().attention.some(entry => entry.code === 'PR_UNOWNED' && entry.issue === 3200), JSON.stringify(f.parent().attention.map(entry => entry.code)));
  assert.equal(result.report.handover.outcome, 'REFUSED');
  assert.match(result.report.handover.reason, /path on a computer/);
  assert.equal(f.github.files.get(HANDOVER).text, planted);
  assert.ok(parentSaves() > saved, 'the pass saved its state');
});

// --- Task handover files follow the state (the sweep heals what a write command could not) ---

const handoverModule = () => require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-handover.cjs'));
const taskFile = issue => `state/handover/issue-${issue}.md`;
const keeperOf = f => new (handoverModule().HandoverKeeper)({ context: { binding: f.binding, transport: f.github, repository: f.binding.repository, store: f.store }, now: () => new Date(f.github.clock).toISOString() });
// A state change the sweep reads this pass: the document moves and GitHub shows the task changed.
const moveState = (f, issue, change) => {
  f.store.mutate('child', issue, { writer: controller, parentDoc: f.parent(), change });
  Object.assign(f.github.issues.get(issue), { updated_at: f.tick() });
};
const inStep = (f, issue) => handoverModule().fileDigest(f.github.files.get(taskFile(issue))?.text) === handoverModule().stateDigest(f.store.read('child', issue).doc);

test('T10 handover: the sweep rewrites a missing task file and one whose state moved, keeps their plan and evidence links, and leaves a matching file alone', t => {
  const f = fixture(t, { count: 4 });
  for (const issue of [500, 501, 502, 503]) assert.ok(inStep(f, issue), `#${issue}: the first passes wrote its file`);
  const plan = 'https://github.com/example.test/store/blob/abc1234/plans/501.md';
  const evidence = 'https://github.com/example.test/store/blob/def5678/501/G2-report.md';
  keeperOf(f).write(501, { gate: 'G2', plan, evidence: [evidence] });
  assert.match(f.github.files.get(taskFile(501)).text, /at the end of G2/);
  // The #1435 shape: the file says the end of G2, while the state shows the PR merged and G1 live again.
  moveState(f, 501, doc => ({ ...doc, lifecycle: 'ACTIVE', pr: { number: 2600, state: 'MERGED', head: 'b'.repeat(40), checks: { state: 'GREEN', required_total: 1, required_passed: 1, at_head: 'b'.repeat(40) } }, gate: { ...doc.gate, role: 'G1', state: 'ACTIVE', assignment: { id: 'g1-501-next', role: 'G1' } } }));
  f.github.files.delete(taskFile(500));
  const untouched = f.github.files.get(taskFile(502)).sha;
  const result = f.run();
  assert.equal(result.code, 0, JSON.stringify(result.report.holds));
  assert.deepEqual(result.report.handover_tasks.map(entry => [entry.issue, entry.outcome]).sort((a, b) => a[0] - b[0]), [[500, 'WRITTEN'], [501, 'WRITTEN']], JSON.stringify(result.report.handover_tasks));
  for (const issue of [500, 501, 502]) assert.ok(inStep(f, issue), `#${issue} matches its state`);
  const text = f.github.files.get(taskFile(501)).text;
  assert.ok(text.includes(`- ${plan}`) && text.includes(`- ${evidence}`), text);
  assert.ok(text.includes('- Status: ACTIVE; gate G1 ACTIVE; release -'), text);
  assert.match(text, /^- Last updated: \S+ by a refresh pass: the state changed$/m);
  assert.equal(f.github.files.get(taskFile(502)).sha, untouched, 'a matching file is not touched');
  assert.equal(f.run().report.handover_tasks, undefined, 'the next pass finds nothing to rewrite');
});

test('T9 handover: after a takeover the next refresh pass rewrites the parent file with the new epoch', t => {
  const f = fixture(t, { count: 4 });
  f.run();
  const parentFile = () => f.github.files.get(HANDOVER).text;
  assert.equal(handoverModule().fileDigest(parentFile()), handoverModule().parentDigest(f.parent()));
  const held = f.store.read('parent', 421);
  f.store.write('parent', 421, state.claimDocument(held.doc, { session: 'successor', prefix: 'TEST-' }, { takeover: true }), held);
  assert.notEqual(handoverModule().fileDigest(parentFile()), handoverModule().parentDigest(f.parent()), 'the file still shows the old epoch');
  const result = f.run();
  assert.equal(result.code, 0, JSON.stringify(result.report.holds));
  assert.equal(result.report.handover.outcome, 'WRITTEN', JSON.stringify(result.report.handover));
  assert.equal(handoverModule().fileDigest(parentFile()), handoverModule().parentDigest(f.parent()));
});

// S4 review: HANDOVER_STALE is a code older Toolkit copies refuse, so it waits for the readers; the
// rewrites run either way.
test('red-first: a failing handover rewrite raises no HANDOVER_STALE until the binding\'s min_toolkit reads it', t => {
  const f = fixture(t, { count: 4 });
  f.github.intercept(call => (call.method === 'PUT' && call.path.includes('/handover/issue-501.md') ? { status: 409, json: { message: 'conflict' } } : undefined));
  moveState(f, 501, doc => ({ ...doc, lifecycle: 'ACTIVE', next_action: 'Executor: finish the merged slice' }));
  assert.deepEqual(f.run().report.handover_tasks.map(entry => [entry.issue, entry.outcome]), [[501, 'FAILED']]);
  f.run();
  f.run();
  assert.deepEqual(f.parent().attention.filter(entry => entry.code === 'HANDOVER_STALE'), []);
});

test('T11 handover: a rewrite that keeps failing is HANDOVER_STALE once the file is two hours old; a landed rewrite resolves it', t => {
  const f = fixture(t, { count: 4, readers: true });
  const refuse = { on: true };
  f.github.intercept(call => (refuse.on && call.method === 'PUT' && call.path.includes('/handover/issue-501.md') ? { status: 409, json: { message: 'conflict' } } : undefined));
  moveState(f, 501, doc => ({ ...doc, lifecycle: 'ACTIVE', next_action: 'Executor: finish the merged slice' }));
  const stale = () => f.parent().attention.filter(entry => entry.code === 'HANDOVER_STALE' && !['resolved', 'disposed'].includes(entry.state)).map(entry => entry.issue);
  const first = f.run();
  assert.equal(first.code, 0, JSON.stringify(first.report.holds));
  assert.deepEqual(first.report.handover_tasks.map(entry => [entry.issue, entry.outcome]), [[501, 'FAILED']]);
  assert.match(first.report.handover_tasks[0].reason, /\S+: /);
  assert.deepEqual(stale(), [], 'an hour out of step is not yet a finding');
  const second = f.run();
  assert.deepEqual(stale(), [501], 'two hours since the file was last written, and still failing');
  assert.match(second.report.findings.find(entry => entry.code === 'HANDOVER_STALE').detail,
    /^its handover file is out of step with its stored state, with no rewrite since .*Z, and this pass could not rewrite it: FAILED, \S+: /);
  // A pass that cannot read the handover folder cannot judge the file, so the finding is held as it is.
  const blind = { on: true };
  f.github.intercept(call => (blind.on && ((call.path === 'graphql' && call.body.query.includes('handoverFolder'))
    || (call.method === 'GET' && call.path.startsWith(`repos/${f.github.storeRepository}/contents/state/handover?`))) ? { status: 500, json: {} } : undefined));
  const unjudged = f.run();
  assert.equal(unjudged.code, 0, JSON.stringify(unjudged.report.holds));
  assert.equal(unjudged.report.handover_tasks, undefined);
  assert.deepEqual(stale(), [501], 'held, not resolved');
  blind.on = false;
  refuse.on = false;
  const healed = f.run();
  assert.deepEqual(healed.report.handover_tasks.map(entry => [entry.issue, entry.outcome]), [[501, 'WRITTEN']]);
  assert.ok(inStep(f, 501));
  f.run();
  assert.deepEqual(stale(), [], 'the file matches, so the finding resolves');
});

// S4 review round 2, M1 (the reviewer's trace): real work on a task moves its file's clock, so the file
// stops being a candidate, but it is still out of step and every rewrite still fails: the open finding
// stays open, whatever the clock, and resolves only once the file is in step.
test('red-first: real work on a task whose file stays out of step and unwritten keeps its HANDOVER_STALE open', t => {
  const f = fixture(t, { count: 4, readers: true });
  const refuse = { on: true };
  f.github.intercept(call => (refuse.on && call.method === 'PUT' && call.path.includes('/handover/issue-501.md') ? { status: 409, json: { message: 'conflict' } } : undefined));
  moveState(f, 501, doc => ({ ...doc, lifecycle: 'ACTIVE', next_action: 'Executor: finish the merged slice' }));
  f.run();
  f.run();
  assert.deepEqual(staleOn(f).map(entry => entry.issue), [501], 'raised');
  moveState(f, 501, doc => ({ ...doc, blockers: ['task #502: the first part lands first'] }));
  const worked = f.store.read('child', 501).doc.private.worked_at;
  for (let pass = 1; pass <= 3; pass += 1) {
    const report = f.run().report;
    assert.deepEqual(report.handover_tasks.map(entry => [entry.issue, entry.outcome]), [[501, 'FAILED']], `pass ${pass} still fails`);
    assert.deepEqual(staleOn(f).map(entry => entry.issue), [501], `pass ${pass} after the work at ${worked}: still open`);
  }
  refuse.on = false;
  assert.deepEqual(f.run().report.handover_tasks.map(entry => [entry.issue, entry.outcome]), [[501, 'WRITTEN']]);
  f.run();
  assert.deepEqual(staleOn(f), [], 'in step, so it resolves');
});

// S4 review round 3, L1: a closed task's file is never judged again (the sweep keeps open tasks' files),
// so its open HANDOVER_STALE resolves when the task closes, on GitHub or in the catalogue.
test('red-first: a task that closes while its HANDOVER_STALE is open resolves it', t => {
  for (const how of ['closed on GitHub', 'completed in the catalogue']) {
    const f = fixture(t, { count: 4, readers: true });
    f.github.intercept(call => (call.method === 'PUT' && call.path.includes('/handover/issue-501.md') ? { status: 409, json: { message: 'conflict' } } : undefined));
    moveState(f, 501, doc => ({ ...doc, lifecycle: 'ACTIVE', next_action: 'Executor: finish the merged slice' }));
    f.run();
    f.run();
    assert.deepEqual(staleOn(f).map(entry => entry.issue), [501], `${how}: raised`);
    if (how === 'closed on GitHub') Object.assign(f.github.issues.get(501), { state: 'closed', state_reason: 'completed', closed_at: f.tick(), updated_at: f.tick() });
    else f.store.mutate('parent', 421, { writer: controller, change: doc => { doc.outcomes.find(outcome => outcome.issue === 501).class = 'COMPLETED'; return doc; } });
    f.run();
    f.run();
    assert.deepEqual(staleOn(f), [], `${how}: resolved`);
  }
});

// Every write of the parent's attention goes through its one writer, kept answers included: a disposal
// the attention bound moved off the list stays disposed when the handover check raises it again.
test('red-first: a HANDOVER_STALE disposal kept off the list stays disposed when a still-failing rewrite raises it again', t => {
  const f = fixture(t, { count: 4, readers: true });
  f.github.intercept(call => (call.method === 'PUT' && call.path.includes('/handover/issue-501.md') ? { status: 409, json: { message: 'conflict' } } : undefined));
  moveState(f, 501, doc => ({ ...doc, lifecycle: 'ACTIVE', next_action: 'Executor: finish the merged slice' }));
  f.run();
  f.run();
  const entry = f.parent().attention.find(item => item.code === 'HANDOVER_STALE' && item.issue === 501);
  assert.equal(entry?.state, 'new');
  const now = f.now();
  f.store.mutate('parent', 421, { writer: controller, change: doc => {
    const answered = state.answerFinding(doc, { id: entry.id, state: 'disposed', reason: 'the store is read-only this week', now });
    // As the bound leaves it: off the list, its answer kept under its id.
    return { ...answered, attention: answered.attention.filter(item => item.id !== entry.id),
      private: { ...answered.private, attention_kept: { [entry.id]: { code: 'HANDOVER_STALE', issue: 501, answer: 'disposed', at: now, note: 'the store is read-only this week' } } } };
  } });
  const report = f.run().report;
  assert.deepEqual(report.handover_tasks.map(item => [item.issue, item.outcome]), [[501, 'FAILED']]);
  assert.equal(state.attentionEntries(f.parent()).find(item => item.id === entry.id)?.state, 'disposed');
});

// --- S4 review round 2 (M2, L1, L2) -----------------------------------------------------------------

// A pass that cannot read the open pull request list in full is incomplete, so it does not write the
// parent's file.
const refuseOpenList = f => {
  const refused = { on: true };
  f.github.intercept(call => (refused.on && call.method === 'GET' && call.path.includes('/pulls?state=open') ? { status: 502, json: {} } : undefined));
  return refused;
};
const staleOn = f => f.parent().attention.filter(entry => entry.code === 'HANDOVER_STALE' && ['new', 'acknowledged'].includes(entry.state));

// M2, the 22 Nov shape: the parent's handover file did not exist, and nothing said so.
test('red-first: a missing parent handover file is HANDOVER_STALE on the parent when a pass cannot write it, naming why', t => {
  const f = fixture(t, { count: 4, readers: true });
  f.run();
  f.github.files.delete(HANDOVER);
  const refused = refuseOpenList(f);
  const report = f.run().report;
  assert.equal(report.handover.outcome, 'SKIPPED');
  assert.deepEqual(staleOn(f).map(entry => entry.issue), [421]);
  assert.match(report.findings.find(entry => entry.code === 'HANDOVER_STALE').detail,
    /^the parent's handover file is missing \(the parent issue opened .*Z\), and this pass could not rewrite it: SKIPPED, pass incomplete$/);
  refused.on = false;
  assert.equal(f.run().report.handover.outcome, 'WRITTEN');
  f.run();
  assert.deepEqual(staleOn(f), [], 'the next pass finds the file in step and resolves it');
});

// M2: the parent rewrite moved from the takeover to the next complete pass; incomplete passes after a
// takeover left the file on the old epoch with nothing flagged.
test('red-first: after a takeover, a parent file left on the old epoch by incomplete passes is HANDOVER_STALE once it was last written two hours ago', t => {
  const f = fixture(t, { count: 4, readers: true });
  f.run();
  const held = f.store.read('parent', 421);
  f.store.write('parent', 421, state.claimDocument(held.doc, { session: 'successor', prefix: 'TEST-' }, { takeover: true }), held);
  // The file was last written just before the takeover (the reconciler's clock, as the takeover's write).
  const file = f.github.files.get(HANDOVER);
  file.text = file.text.replace(/^- Last updated: \S+/m, `- Last updated: ${f.store.read('parent', 421).doc.volatile.written_at}`);
  const refused = refuseOpenList(f);
  f.run();
  assert.deepEqual(staleOn(f), [], 'an hour out of step is not yet a finding');
  const report = f.run().report;
  assert.deepEqual(staleOn(f).map(entry => entry.issue), [421]);
  assert.match(report.findings.find(entry => entry.code === 'HANDOVER_STALE').detail, /^the parent's handover file is out of step with the parent's fence and was last written .*Z, and this pass could not rewrite it: SKIPPED, pass incomplete$/);
  refused.on = false;
  f.run();
  assert.equal(handoverModule().fileDigest(f.github.files.get(HANDOVER).text), handoverModule().parentDigest(f.parent()));
  f.run();
  assert.deepEqual(staleOn(f), []);
});

// L1: a file in step for hours that a non-rewriting write knocks out of step is healed by the next pass,
// which raised HANDOVER_STALE for it first.
test('red-first: a pass that rewrites an out-of-step file raises no HANDOVER_STALE for it', t => {
  const f = fixture(t, { count: 4, readers: true });
  f.run(); f.run(); f.run();
  assert.ok(inStep(f, 501));
  moveState(f, 501, doc => ({ ...doc, lifecycle: 'ACTIVE', next_action: 'Executor: finish the merged slice' }));
  const report = f.run().report;
  assert.deepEqual(report.handover_tasks.map(entry => [entry.issue, entry.outcome]), [[501, 'WRITTEN']]);
  assert.ok(inStep(f, 501));
  assert.deepEqual(report.findings.filter(entry => entry.code === 'HANDOVER_STALE'), []);
  assert.deepEqual(staleOn(f), []);
});

test('T12 handover: more than five out-of-step files: five are written, the rest deferred; with GraphQL refused the folder is listed and read over REST', t => {
  const f = fixture(t, { count: 8 });
  // The fixture's first pass already wrote five files and left three for the next.
  assert.deepEqual(f.outcomes.map(outcome => inStep(f, outcome.issue)).filter(Boolean).length, 5);
  f.run();
  for (const outcome of f.outcomes) assert.ok(inStep(f, outcome.issue), `#${outcome.issue}: the next pass wrote its file`);
  // Seven files lost on tasks GitHub shows changed, so this pass reads all seven.
  for (const issue of [500, 501, 502, 503, 504, 505, 506]) { f.github.files.delete(taskFile(issue)); Object.assign(f.github.issues.get(issue), { updated_at: f.tick() }); }
  const first = f.run();
  assert.equal(first.code, 0, JSON.stringify(first.report.holds));
  const outcomes = first.report.handover_tasks.map(entry => entry.outcome);
  assert.deepEqual([outcomes.filter(value => value === 'WRITTEN').length, outcomes.filter(value => value === 'DEFERRED').length], [5, 2], JSON.stringify(first.report.handover_tasks));
  assert.ok(first.report.handover_tasks.filter(entry => entry.outcome === 'DEFERRED').every(entry => entry.reason === 'over 5 a pass'));
  assert.deepEqual(f.parent().attention.filter(entry => entry.code === 'HANDOVER_STALE'), [], 'files missing on tasks with no recorded work heal quietly');
  // The two deferred are rewritten when a pass reads their tasks again (their rotation turn).
  for (let pass = 0; pass < 6 && !f.outcomes.every(outcome => inStep(f, outcome.issue)); pass += 1) f.run();
  for (const outcome of f.outcomes) assert.ok(inStep(f, outcome.issue), `#${outcome.issue} healed by a later pass`);
  // GraphQL refused: one folder listing, then the out-of-step file is read and rewritten over REST.
  f.github.intercept(call => (call.path === 'graphql' && call.body.query.includes('handoverFolder') ? { status: 502, json: {} } : undefined));
  moveState(f, 503, doc => ({ ...doc, lifecycle: 'ACTIVE', next_action: 'Executor: start the next slice' }));
  const rest = f.run();
  assert.equal(rest.code, 0, JSON.stringify(rest.report.holds));
  assert.ok(rest.calls.some(call => call.method === 'GET' && call.path.startsWith(`repos/${f.github.storeRepository}/contents/state/handover?ref=`)), 'the folder is listed');
  assert.deepEqual(rest.report.handover_tasks.map(entry => [entry.issue, entry.outcome]), [[503, 'WRITTEN']]);
  assert.ok(inStep(f, 503));
});

test('red-first: a blocked task the sweep has no other reason to read is unblocked within one sweep of its blocker closing', t => {
  const f = fixture(t, { count: 12, readers: true });
  f.github.addIssue(1592, { title: 'Outside task' });
  // #503 is shaped like #1256 on 2 Dec 2026: started, no live gate, blocked on `task #1592: ...`.
  f.store.mutate('child', 503, { writer: controller, parentDoc: f.parent(), change: doc => ({ ...state.interruptGate(state.assignGate({ ...doc, lifecycle: 'ACTIVE' }, { assignment: 'g1-503-a', role: 'G1' }), { reason: 'stopped' }), blockers: ['task #1592: setup lands first'] }) });
  // Settle: the full read, then the pass reading the task the write moved, then a rotation-only pass.
  for (let pass = 0; pass < 3; pass += 1) f.run();
  const open = () => state.openFindings(f.parent().attention || []).filter(entry => entry.code === 'UNBLOCKED').map(entry => entry.issue);
  assert.deepEqual(open(), [], '#1592 is still open');
  Object.assign(f.github.issues.get(1592), { state: 'closed', state_reason: 'completed', closed_at: new Date(f.github.clock).toISOString(), updated_at: f.tick() });
  const result = f.run();
  assert.ok(result.report.sweep.tasks.includes(503), 'the task waiting on what changed is read this pass');
  assert.deepEqual([f.store.read('child', 503).doc.blockers, open()], [[], []], 'and the pass took the blocker out');
});

// G2 M1 on PR 1737: every blocker kind is rechecked within one sweep. An `owner #n after` blocker is met by
// an owner record on #n, a comment that moves #n; a `toolkit x.y.z` blocker by main's version, which every
// pass reads. Red on e1a1bcf: only `task #n` and `pr #n` blockers queued the read.
for (const [kind, blocker, meet] of [
  ['owner', 'owner #1592 after 2026-01-01: the owner picks the order', f => {
    f.github.addComment(1592, { body: 'TEST-41 OWNER-DECISION: order picked\n---\n- owner', createdAt: new Date(f.github.clock).toISOString() });
    f.github.issues.get(1592).updated_at = f.tick();
  }],
  ['toolkit', 'toolkit 9.0.0: the account copy ships the fix', f => { f.version = '9.0.0'; }],
]) test(`red-first (G2 M1 on PR 1737): a task blocked on \`${kind}\` is unblocked within one sweep of it being met`, t => {
  const f = fixture(t, { count: 12, readers: true });
  f.github.addIssue(1592, { title: 'Outside task' });
  f.version = '8.0.0';
  f.github.intercept(call => (call.method === 'GET' && call.path.endsWith('/contents/repo/contracts/toolkit-local-bridge/version.json') && call.path.includes(f.github.repository)
    ? { status: 200, json: { content: Buffer.from(JSON.stringify({ version: f.version })).toString('base64') } } : undefined));
  f.store.mutate('child', 503, { writer: controller, parentDoc: f.parent(), change: doc => ({ ...state.interruptGate(state.assignGate({ ...doc, lifecycle: 'ACTIVE' }, { assignment: 'g1-503-a', role: 'G1' }), { reason: 'stopped' }), blockers: [blocker] }) });
  for (let pass = 0; pass < 3; pass += 1) f.run();
  const open = () => state.openFindings(f.parent().attention || []).filter(entry => entry.code === 'UNBLOCKED').map(entry => entry.issue);
  assert.deepEqual(open(), [], 'not met yet');
  meet(f);
  const result = f.run();
  assert.ok(result.report.sweep.tasks.includes(503), 'the blocked task is read this pass');
  // The owner's record is the controller's to read; the release is not.
  assert.deepEqual([f.store.read('child', 503).doc.blockers, open()], kind === 'owner' ? [[blocker], [503]] : [[], []]);
});

// The board checks itself (INT-TK421-1533), a status older than its newest event: a task closed on GitHub
// whose change the sweep never saw (its update time fell before the pass's bookmark), so no pass reads it
// until its rotation turn, while the parent's sub-issue list already shows it closed. Red on 0025a8b: the
// row kept reading NOW with nothing raised.
test('red-first (INT-TK421-1533): a NOW row whose issue the sweep\'s lists show closed, with no read queued, raises BOARD_ROW_STALE', t => {
  const f = fixture(t, { count: 12, readers: true });
  f.store.mutate('child', 503, { writer: controller, parentDoc: f.parent(), change: doc => ({ ...doc, lifecycle: 'ACTIVE' }) });
  for (let pass = 0; pass < 3; pass += 1) f.run();
  const open = () => state.openFindings(f.parent().attention || []).filter(entry => entry.code === 'BOARD_ROW_STALE').map(entry => entry.issue);
  assert.deepEqual(open(), []);
  const issue = f.github.issues.get(503);
  Object.assign(issue, { state: 'closed', state_reason: 'completed', closed_at: issue.updated_at });
  const result = f.run();
  assert.ok(!result.report.sweep.tasks.includes(503), 'the change was missed, so the task was not read');
  assert.deepEqual(open(), [503]);
  assert.match(result.report.findings.find(entry => entry.code === 'BOARD_ROW_STALE')?.detail, /^shown NEXT UP .+, but its issue closed at .+Z while its state still shows it started and unfinished$/);
});
