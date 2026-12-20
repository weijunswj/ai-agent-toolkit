'use strict';

// The closing check's shared GitHub read (toolkit-closing-read.cjs) under the real issue closure guard, on a
// clock of its own: one call where the guard made five or more, a retry that goes on from what the last try
// had to ask, and the same answers as reading one at a time. Red before: every try of an approved merge read
// the pull request, its commits, each issue and its sub-issues, and the pull request again, one after another,
// so from about 25 seconds a read every try ran out of time alike.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { closingRead } = require('../scripts/toolkit-closing-read.cjs');
const { userStateDirectory } = require('../scripts/toolkit-user-state.cjs');
const { IssueClosureGuard } = require('../../skills/github-program-reconciler/scripts/issue-closure.cjs');
const closing = require('./support/closing-facts.cjs');

const SLUG = 'example/repo';
const HEAD = 'a'.repeat(40);
const CLOSES = { pull: { number: 7, body: 'The change.\n\nCloses #1', head: HEAD }, commits: ['One', 'Two'],
  issues: { [`${SLUG}#1`]: { state: 'open', children: [`${SLUG}#2`, `${SLUG}#3`] }, [`${SLUG}#2`]: { state: 'closed', children: [`${SLUG}#4`] }, [`${SLUG}#3`]: { state: 'closed' }, [`${SLUG}#4`]: { state: 'closed' } } };
const changed = change => { const facts = structuredClone(CLOSES); change(facts); return facts; };

function home(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'closing-read-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  return { userHome: folder, testOnly: true };
}

// One closing check with `timeLeft` ms, each read taking `ms`: its answer and the calls it made. Without
// `registryOptions` the guard reads one thing at a time, as it does where no ClosingRead is given.
function check(registryOptions, facts, { ms = 0, timeLeft = 60000, refuse, single = false } = {}) {
  const clock = { at: 0 }, calls = [];
  const github = closing.transport(SLUG, () => (typeof facts === 'function' ? facts(calls.length) : facts), { clock, ms, calls, refuse });
  const reads = single ? null : closingRead({ repository: SLUG, pr: 7, sha: HEAD }, { transport: github, registryOptions });
  const guard = new IssueClosureGuard({ transport: reads || github, repository: SLUG, deadline: timeLeft, now: () => clock.at, readFloorMs: 1000, onTargets: reads && (targets => reads.closes(targets)) });
  return { answer: guard.checkPullRequest(7, { head: HEAD }), calls, at: clock.at };
}

test('a check that ran out of time goes on from what it had to ask, and its retry finishes in one read', t => {
  const keep = home(t);
  const first = check(keep, CLOSES, { ms: 25000 });
  assert.equal(first.answer.status, 'unknown');
  assert.match(first.answer.reason, /ran out of its own time/);
  const retry = check(keep, CLOSES, { ms: 25000, timeLeft: 55000 });
  assert.equal(retry.answer.status, 'unknown', 'the nested sub-issue it learned of on this try was not asked for yet');
  const last = check(keep, CLOSES, { ms: 25000, timeLeft: 30000 });
  assert.equal(last.answer.status, 'allowed', last.answer.reason);
  assert.deepEqual(last.calls, ['graphql']);
});

test('what changed between the tries is what decides, and nothing GitHub answered is kept on this computer', t => {
  const keep = home(t);
  assert.equal(check(keep, CLOSES).answer.status, 'allowed');
  const open = check(keep, changed(facts => { facts.issues[`${SLUG}#4`].state = 'open'; }));
  assert.equal(open.answer.status, 'refused');
  assert.match(open.answer.reason, /example\/repo#1 has open native descendants/);
  const other = check(keep, changed(facts => { facts.pull.body = 'Closes #3'; facts.issues[`${SLUG}#3`] = { state: 'open', children: [`${SLUG}#5`] }; facts.issues[`${SLUG}#5`] = { state: 'open' }; }));
  assert.match(other.answer.reason, /example\/repo#3 has open native descendants/);
  const folder = path.join(userStateDirectory(keep), 'merge-train', 'closing-questions');
  const kept = fs.readdirSync(folder).map(name => JSON.parse(fs.readFileSync(path.join(folder, name), 'utf8')));
  assert.deepEqual(kept.map(entry => [Object.keys(entry.value), entry.value.issues.every(issue => /^example\/repo#\d$/.test(issue))]), [[['issues'], true]]);
});

test('a read that does not finish refuses, on the first call and on the second', t => {
  const keep = home(t);
  for (const timeLeft of [20000, 45000]) {
    const { answer } = check(keep, CLOSES, { ms: 25000, timeLeft });
    assert.equal(answer.status, 'unknown');
    assert.match(answer.reason, /ran out of its own time/);
  }
});

test('a pull request that changed while its issues were read refuses', t => {
  for (const change of [facts => { facts.pull.body += ' and closes #3'; }, facts => { facts.pull.title = 'Closes #3'; }, facts => { facts.pull.head = 'b'.repeat(40); }, facts => { facts.commits.push('Closes #3'); }]) {
    const { answer } = check(home(t), call => (call > 1 ? changed(change) : CLOSES));
    assert.equal(answer.status, 'unknown');
    assert.match(answer.reason, /changed during inspection/);
  }
});

// Each set of facts read together, twice (the retry with its kept questions), and one at a time.
const many = count => changed(facts => {
  facts.pull.body = Array.from({ length: count }, (_, index) => `Closes #${index + 10}`).join('\n');
  for (let index = 0; index < count; index += 1) facts.issues[`${SLUG}#${index + 10}`] = { state: 'open' };
});
const SAME = {
  'no closing word': [changed(facts => { facts.pull.body = 'Refs #1'; }), 'allowed'],
  'an empty description': [changed(facts => { facts.pull.body = ''; }), 'allowed'],
  'a sub-issue with closed sub-issues of its own': [CLOSES, 'allowed'],
  'an open sub-issue': [changed(facts => { facts.issues[`${SLUG}#3`].state = 'open'; }), 'refused'],
  'an owed test on the task page': [changed(facts => { facts.issues[`${SLUG}#1`] = { state: 'open', body: '<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN STATE v2 toolkit=3.0.0 sha256=0123456789ab -->\n<!-- Task status: open \u00b7 UAT: PENDING -->\n<!-- AI-AGENT-TOOLKIT:programme-state:END STATE -->' }; }), 'refused'],
  'a closing word in a commit message': [changed(facts => { facts.pull.body = ''; facts.commits.push('Fixes #1'); facts.issues[`${SLUG}#3`].state = 'open'; }), 'refused'],
  'a number that is a pull request': [changed(facts => { facts.issues[`${SLUG}#1`] = { state: 'open', pull: true }; }), 'allowed'],
  'a number nothing is at': [changed(facts => { facts.pull.body = 'Closes #99'; }), 'allowed'],
  'an issue of another repository': [changed(facts => { facts.pull.body = 'Closes Example/Other#5 and #1'; facts.issues['example/other#5'] = { state: 'open', children: [`${SLUG}#2`] }; }), 'allowed'],
  'an issue this account cannot see in another repository': [changed(facts => { facts.pull.body = 'Closes example/private#5'; }), 'unknown'],
  'more issues than one call holds': [many(45), 'allowed'],
  'more commits than one call holds': [changed(facts => { facts.commits = Array.from({ length: 130 }, (_, index) => `Change ${index}`); }), 'allowed'],
  'more sub-issues than one call holds': [changed(facts => {
    const children = Array.from({ length: 130 }, (_, index) => `${SLUG}#${index + 200}`);
    for (const child of children) facts.issues[child] = { state: 'closed' };
    facts.issues[children[129]].state = 'open';
    facts.issues[`${SLUG}#1`].children = children;
  }), 'refused'],
  'a cycle of sub-issues': [changed(facts => { facts.issues[`${SLUG}#4`].children = [`${SLUG}#1`]; }), 'unknown'],
};
for (const [name, [facts, status]] of Object.entries(SAME)) {
  test(`${name}: the shared read gives the guard the same answer as reading one at a time`, t => {
    const keep = home(t);
    const alone = check(null, facts, { single: true }).answer;
    assert.equal(alone.status, status, alone.reason);
    for (const { answer } of [check(keep, facts), check(keep, facts)]) assert.deepEqual([answer.status, answer.reason], [alone.status, alone.reason]);
  });
}

test('where GitHub refuses the shared read, the check reads one at a time as before', t => {
  const keep = home(t);
  const refuse = apiPath => apiPath === 'graphql';
  for (let tries = 0; tries < 2; tries += 1) {
    const { answer, calls } = check(keep, CLOSES, { refuse });
    assert.equal(answer.status, 'allowed', answer.reason);
    assert.deepEqual(calls, ['graphql', ...check(null, CLOSES, { single: true }).calls]);
  }
  assert.equal(check(keep, changed(facts => { facts.issues[`${SLUG}#4`].state = 'open'; }), { refuse }).answer.status, 'refused');
});

test('a read after a slowly refused shared read gets only the time that is left', t => {
  const refuse = apiPath => apiPath === 'graphql';
  for (const [ms, timeLeft] of [[10000, 11000], [18000, 20000], [25000, 30000], [29000, 30000]]) {
    const { answer, calls, at } = check(home(t), CLOSES, { ms, timeLeft, refuse });
    assert.equal(answer.status, 'unknown');
    assert.match(answer.reason, /ran out of its own time/);
    assert.deepEqual([calls, at], [['graphql', 'pulls/7'], timeLeft], `${ms} ms a read with ${timeLeft} ms left`);
  }
  // With less left than a read needs, none starts.
  assert.deepEqual(check(home(t), CLOSES, { ms: 29500, timeLeft: 30000, refuse }).calls, ['graphql']);
});

test('issues GitHub would not read are asked for after the pull request next time, unless the check went on to name them', t => {
  const keep = home(t);
  let asked;
  const refuse = (apiPath, query) => { if (apiPath !== 'graphql') return false; const issues = query.includes('issueOrPullRequest('); asked.push(issues ? 'issues' : 'pull request alone'); return issues; };
  const tries = () => { asked = []; assert.equal(check(keep, CLOSES, { refuse }).answer.status, 'allowed'); return asked; };
  assert.deepEqual([tries(), tries()], [['pull request alone', 'issues'], ['pull request alone', 'issues']]);
  assert.equal(check(keep, CLOSES).answer.status, 'allowed');
  assert.deepEqual([tries(), tries()], [['issues'], ['issues']]);
});

test('forty-five tasks closed at once cost the retry three reads', t => {
  const keep = home(t);
  check(keep, many(45));
  assert.deepEqual(check(keep, many(45)).calls, ['graphql', 'graphql', 'graphql']);
});
