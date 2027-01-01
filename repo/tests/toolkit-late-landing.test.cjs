'use strict';

// A merge whose check runs out of time (#1807 rows 223 and 236): the same merge again ends, and nothing goes through
// that was not read. Red before: every try read the same again and was refused, until the owner's own Merge button was
// the way out, and a pull request whose review failed was called ready where the time ended on the question.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const gate = require('../scripts/toolkit-governance-gate.cjs');
const { GitHubFacts } = require('../scripts/toolkit-merge-train-finder.cjs');
const { KeptReads } = require('../scripts/toolkit-landing-reads.cjs');
const { LoneLanding } = require('../scripts/toolkit-lone-landing.cjs');
const { fixture } = require('./support/merge-train-fixture.cjs');
const { besides, facts, ghPreload, pagedGh, running, sha } = require('./support/landing-facts.cjs');

const SLUG = 'example/repo';
const HOOK = path.join(__dirname, '..', 'scripts', 'toolkit-governance-hook.cjs');
const TRAIN = path.join(__dirname, '..', 'scripts', 'toolkit-merge-train.cjs');
const AGAIN = /ran out of its own time.*so this merge is refused\. Retry it; run the same merge again/;
const CARD = /^Toolkit: Toolkit.s merge card is how the user approves this merge/;
const amend = (file, change) => { const value = JSON.parse(fs.readFileSync(file, 'utf8')); change(value); fs.writeFileSync(file, JSON.stringify(value)); return file; };

const environment = (f, live, options) => {
  const home = path.join(f.root, 'home'), bin = path.join(f.root, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  for (const name of ['gh', 'gh.exe']) fs.writeFileSync(path.join(bin, name), '');
  // Without the host chat this test may itself run in, but with the clock the test run may have moved.
  const outside = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:CLAUDE|CODEX|AI_AGENT|TOOLKIT_(?!TEST_CLOCK_)|PATH$)/i.test(name)));
  return { ...outside, HOME: home, USERPROFILE: home, PATH: `${bin}${path.delimiter}${process.env.PATH}`, NODE_OPTIONS: ghPreload(f, live, options) };
};
// The real hook process on `gh pr merge 2`, its gh taking `slowMs` a read and `smallMs` for a small one: its refusal and how many reads the landing check made.
function mergeHook(f, live, slowMs, smallMs) {
  gate.startSession({ session_id: 'owner-session', source: 'startup', cwd: f.repo }, { registryOptions: f.opts.registryOptions, environment: {}, host: 'claude' });
  const log = path.join(f.root, 'gh.log');
  fs.writeFileSync(log, '');
  const result = spawnSync(process.execPath, [HOOK, '--event', 'PreToolUse'], { cwd: f.repo, encoding: 'utf8', env: environment(f, live, { slowMs, smallMs, log }),
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd: f.repo, session_id: 'owner-session', tool_input: { command: `gh pr merge 2 --merge --match-head-commit ${sha(2)}` } }) });
  assert.equal(result.status, 0, result.stderr);
  return { reason: JSON.parse(result.stdout).hookSpecificOutput.permissionDecisionReason, reads: fs.readFileSync(log, 'utf8').split('\n').filter(line => line && JSON.parse(line)[1] !== '-i').length };
}

// gh answering from the facts file `live`, each read taking `cost(args)` of the `budget` one check has.
function slowGh(live, { budget = Infinity, cost = () => 0 } = {}) {
  const gh = pagedGh(live), calls = [];
  let left = budget;
  const spawn = (file, args) => {
    calls.push(args[1] === 'graphql' ? (/own: pullRequest/.test(args.at(-1)) ? 'small' : 'whole') : args.at(-1));
    left -= cost(args);
    if (left < 0) return { status: null, stdout: '', stderr: '', error: Object.assign(new Error('spawnSync gh ETIMEDOUT'), { code: 'ETIMEDOUT' }) };
    const stdout = gh(args);
    return stdout === null ? { status: 1, stdout: '', stderr: 'gh: Not Found (HTTP 404)' } : { status: stdout.includes('"errors":[') ? 1 : 0, stdout, stderr: '' };
  };
  return { spawn, calls };
}
// A whole read never fits, and a small one always does.
const WHOLE_LATE = { budget: 100, cost: args => (/own: pullRequest/.test(args.at(-1)) || args[1] !== 'graphql' ? 1 : 1000) };
// One merge check of #2 as the hook makes it, or `find`'s answer through the same gh, kept as `find` keeps it.
function check(f, live, { deadline, head = sha(2), ...slow } = {}) {
  const { registryOptions } = f.opts, { spawn, calls } = slowGh(live, slow), landing = { repository: SLUG, pr: 2, head };
  const answer = new LoneLanding({ cwd: f.repo, registryOptions, deadline, landing,
    facts: (repository, own) => new GitHubFacts(repository, { batch: true, keepIn: registryOptions, landing, own, spawn }) }).merge(SLUG, 2);
  return { answer, calls };
}
function find(f, live, ...args) {
  const result = spawnSync(process.execPath, [TRAIN, 'find', '--pr', '2', '--out', path.join(f.root, 'found.json'), ...args, '--json'], { cwd: f.repo, encoding: 'utf8', env: environment(f, live) });
  return JSON.parse(result.stdout);
}
// `find` ran, then a try ran out of time.
function lateOnce(f, live) {
  const said = find(f, live);
  assert.match(said.next.join(' '), /^merge #2 alone/);
  assert.match(check(f, live, WHOLE_LATE).answer, AGAIN);
}

test('in the hook, a lone merge whose every whole read is late lands on its second try, after find', t => {
  const f = fixture(t), live = facts(f, { ready: [2] });
  assert.match(find(f, live).next.join(' '), /^merge #2 alone/);
  // Timed at a full computer, the small read took about half of the whole one.
  const first = mergeHook(f, live, 70000, 35000);
  assert.match(first.reason, AGAIN);
  assert.doesNotMatch(first.reason, /Merge button|GitHub did not|gh auth/);
  const second = mergeHook(f, live, 70000, 35000);
  assert.match(second.reason, CARD);
  assert.equal(second.reads, 1, 'one small read');
});

test('a second late try in a row names the way out, and a try that read all of it starts the count again', t => {
  // Git knows the commit, so it can say that this is no train, for which `find` keeps no answer.
  const f = fixture(t), head = f.branch('pr-2', { 'b.txt': 'b\n' }), live = facts(f, { ready: [2], heads: { 2: head } }), late = { head, budget: 0, cost: () => 1 };
  assert.doesNotMatch(check(f, live, late).answer, /twice in a row|Merge button/);
  const second = check(f, live, late).answer;
  assert.match(second, AGAIN);
  assert.match(second, /twice in a row.*find.*--pr 2.*the owner can merge #2 with GitHub's own Merge button/s);
  assert.equal(check(f, live, { head }).answer, null);
  assert.doesNotMatch(check(f, live, late).answer, /twice in a row|Merge button/);
  // Another head is another merge.
  assert.doesNotMatch(check(f, live, { ...late, head: sha(99) }).answer, /twice in a row/);
});

test('the finder\'s answer stands in only after a late try, and is not used once it is ten minutes old', t => {
  const f = fixture(t), live = facts(f, { ready: [2] });
  find(f, live);
  assert.deepEqual(check(f, live).calls.filter(call => call === 'small'), [], 'a check in time reads as it always did');
  lateOnce(f, live);
  assert.deepEqual(check(f, live, WHOLE_LATE), { answer: null, calls: ['small'] });
  lateOnce(f, live);
  const reads = new KeptReads(f.opts.registryOptions), landing = { repository: SLUG, pr: 2, head: sha(2) };
  for (const began of [Date.now() - 11 * 60000, Date.now() + 11 * 60000, 'soon']) {
    const said = reads.alone(landing) || { main: sha(0), others: [] };
    reads.keepAlone(landing, { ...said, began });
    assert.equal(reads.alone(landing), null, String(began));
  }
  assert.match(check(f, live, WHOLE_LATE).answer, AGAIN);
  // An answer from a facts file is never kept: it is not GitHub's.
  const g = fixture(t), file = facts(g, { ready: [2] });
  find(g, file, '--live', file);
  assert.equal(new KeptReads(g.opts.registryOptions).alone(landing), null);
});

// What can change between find and the merge. Each row: what changed, and how the next try ends: `whole` a whole read,
// which is late here, so it is refused as on main; else the refusal of the small read.
const CHANGES = {
  'a failed review of it': [live => { live.comments[2].push({ ...live.comments[2][0], body: live.comments[2][0].body.replace('PASS', 'FAIL'), created_at: '2026-12-01T00:00:00Z' }); }, /#2 is not as find read it \(its newest verdict for .* is FAIL\)/],
  'a red check of it': [live => { live.checks[sha(2)][0].conclusion = 'failure'; }, /#2 is not as find read it \(required checks not green: validate\)/],
  'its UAT line gone': [live => { live.pulls.find(pull => pull.number === 2).body = 'Change.'; }, /#2 is not as find read it \(no UAT: line/],
  'it became a draft': [live => { live.pulls.find(pull => pull.number === 2).draft = true; }, /#2 is not as find read it \(a draft\)/],
  'main moved on': [live => { live.main_head = sha(77); }, /the default branch moved since find read it/],
  'main\'s checks run again': [(live, f) => { live.main_checks[0].status = 'in_progress'; live.main_checks[0].conclusion = null; live.main_committed_at = new Date().toISOString(); void f; }, /main's required checks are still running after a merge, so #2 lands with a merge train/],
  'a train is open': [live => { live.pulls.push({ ...live.pulls[0], number: 50, head: { ...live.pulls[0].head, sha: sha(50), ref: 'toolkit-train/one' }, body: `## Merge train\n\n| Member | Reviewed head | Tier | Review |\n|---|---|---|---|\n| #1 | \`${sha(1)}\` | NORMAL | x |\n` }); }, 'whole'],
  'a train carries it': [live => { live.pulls.push({ ...live.pulls[0], number: 50, head: { ...live.pulls[0].head, sha: sha(50), ref: 'toolkit-train/one' }, body: `## Merge train\n\n| Member | Reviewed head | Tier | Review |\n|---|---|---|---|\n| #2 | \`${sha(2)}\` | NORMAL | x |\n` }); }, /#2 is aboard open train #50/],
  'another was opened': [live => { live.pulls.push({ ...live.pulls[0], number: 9, head: { ...live.pulls[0].head, sha: sha(9), ref: 'pr-9' } }); }, 'whole'],
  'another has a new head': [live => { live.pulls.find(pull => pull.number === 6).head.sha = sha(66); }, 'whole'],
  'another got a comment': [live => { live.pulls.find(pull => pull.number === 6).updated_at = '2026-12-02T00:00:00Z'; }, 'whole'],
  'the checks another waited for passed': [live => { live.checks[sha(4)][0].status = 'completed'; live.checks[sha(4)][0].conclusion = 'success'; }, 'whole'],
  'another closed': [live => { live.pulls = live.pulls.filter(pull => pull.number !== 6); }, 'whole'],
};
test('what changed since the finder read it stops the merge, or is read whole again', async t => {
  for (const [what, [change, ends]] of Object.entries(CHANGES)) await t.test(what, t => {
    const f = fixture(t), live = amend(facts(f, { ready: [2, 4], waiting: [6], changed: { 6: ['src/change.cjs'] } }), value => { Object.assign(value.checks[sha(4)][0], running[0], { conclusion: null }); });
    lateOnce(f, live);
    amend(live, value => change(value, f));
    const next = check(f, live, WHOLE_LATE);
    assert.equal(next.calls[0], 'small');
    if (ends === 'whole') assert.match(next.answer, AGAIN);
    else assert.match(next.answer, ends);
    assert.equal(next.calls.includes('whole'), ends === 'whole', next.calls.join());
  });
});

// Row 236. #4 was failed by another account and stands beside #2, so it holds nothing back; git is asked that last.
test('where the time ends on whether a failed one may come along, the merge step says so, and never that it is ready', t => {
  const f = fixture(t), heads = besides(f.repo, f.main, [2, 4]);
  const live = facts(f, { ready: [2, 4], failed: [4], heads, main_head: f.main });
  assert.equal(check(f, live, { head: heads[2] }).answer, null);
  const late = check(f, live, { head: heads[2], deadline: performance.now() + 900 }).answer;
  assert.match(late, AGAIN);
  assert.doesNotMatch(late, /ready too/);
  assert.equal(check(f, live, { head: heads[2] }).answer, null, 'the next try goes on');
});
