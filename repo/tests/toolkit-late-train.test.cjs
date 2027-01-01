'use strict';

// A merge train whose check runs out of time (#1807 row 220): the same merge is run again first, and the owner is asked
// only where work that asks was read, or where two tries in a row could not read it. Red before: one late try of a train
// with nothing to ask for showed the merge card. And what Toolkit keeps for a retry of any merge decides its route only.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { GitHubFacts } = require('../scripts/toolkit-merge-train-finder.cjs');
const { KeptGit, KeptReads, LateTries } = require('../scripts/toolkit-landing-reads.cjs');
const { LoneLanding } = require('../scripts/toolkit-lone-landing.cjs');
const { HOSTS, SESSION, scene, judged, lone, clean } = require('./support/train-owner-scene.cjs');
const { facts, pagedGh } = require('./support/landing-facts.cjs');

test.after(clean);

// The notes of late tries of one scene, gone, so no test starts on another's.
const fresh = s => { for (const [question, main] of [['owner', s.base], ['main', null]]) new LateTries(s.f.opts.registryOptions, { repository: 'example/repo', pr: 50, head: s.head, main, question }).over(); return s; };

const CARD = /AskUserQuestion once|needs the user's typed approval/;
const AGAIN = /^Toolkit: whether example\/repo#50 waits for the user could not be read \(Toolkit ran out of its own time before reading all of it\), so this merge is refused\. Retry it; run the same merge again as it is: .*Ask the user nothing\.$/;
// This process's own clock, moved only by \`late\`: the time of the hook call is over once \`from\` GitHub reads of a kind were made.
function clock(t) {
  let now = globalThis.performance.now();
  const start = now;
  t.mock.method(globalThis.performance, 'now', () => now);
  return (s, { at = 'graphql', session = SESSION, host = 'claude', options = {} } = {}) => {
    now = start;
    const transport = { request: (method, endpoint, ...rest) => {
      const answer = s.transport.request(method, endpoint, ...rest);
      if (at && endpoint === at) now += 10 * 60 * 1000;
      return answer;
    } };
    return judged(s, { host, session, options: { transport, deadline: start + 5 * 60 * 1000, ...options } });
  };
}

test('a train with nothing to ask for is run again after one late try, and asks after two in a row', t => {
  const s = scene('normal'), merge = clock(t);
  assert.match(merge(s), AGAIN);
  assert.equal(merge(s, { at: null }), null, 'in time it goes, and the count starts again');
  for (const host of HOSTS) {
    const on = { host, session: `late-${host}` };
    assert.match(merge(s, on), AGAIN, host);
    const second = merge(s, on);
    assert.match(second, CARD, host);
    assert.match(second, host === 'claude' ? /^Toolkit: example\/repo#50: run the same merge again as it is: [^.]*\. Only if it is refused again: / : /Before you ask, run the same merge again as it is: .*\. Ask the user to type/, host);
    assert.match(second, /could not tell whether it lands a RISKY pull request \(Toolkit ran out of its own time before reading all of it\)/);
    assert.doesNotMatch(second, /GitHub did not/);
    assert.equal(merge(s, { ...on, at: null }), null, `${host}: and then it goes`);
  }
});

test('the login read alone being late is run again too, and work that was read asks at once', t => {
  const s = fresh(scene('normal')), merge = clock(t);
  assert.match(merge(s, { at: 'user' }), AGAIN);
  merge(s, { at: null });
  // Its own table calls #2 RISKY, and its description has no UAT line: both were read whatever the time.
  s.body = 'Merge train.\n';
  const asked = merge(s);
  assert.match(asked, CARD);
  assert.match(asked, /has no UAT: line/);
});

test('under an always-ask list a late try is run again too', t => {
  const s = scene('stacked'), merge = clock(t);
  s.reviewer = s.user;
  assert.match(merge(s), AGAIN);
  assert.match(merge(s), CARD);
});

test('at whatever read the time ends, a train with RISKY work never goes, and is run again only where none of it was read', t => {
  const s = scene('risky'), start = globalThis.performance.now();
  let asked = 0, ends = Infinity;
  const reads = () => { asked += 1; return asked > ends ? start + 10 * 60 * 1000 : start; };
  t.mock.method(globalThis.performance, 'now', reads);
  const options = { deadline: start + 5 * 60 * 1000 };
  assert.match(judged(s, { session: 'risky', options }), /lands RISKY #2/);
  const all = asked, said = new Set();
  // The first read, three between, and the last two, where part of it was read.
  for (const at of [1, Math.floor(all / 4), Math.floor(all / 2), Math.floor(3 * all / 4), all - 1, all]) {
    fresh(s);
    asked = 0; ends = at;
    const text = judged(s, { session: 'risky', options });
    assert.ok(text, `the time ended at ${at} of ${all}, and it went`);
    if (/RISKY #2/.test(text)) { said.add('asks'); assert.match(text, CARD); } else { said.add('again'); assert.match(text, /run the same merge again|Retry the same command/); assert.doesNotMatch(text, /AskUserQuestion once with/, `at ${at} of ${all}: ${text.slice(0, 300)}`); }
  }
  assert.deepEqual([...said].sort(), ['again', 'asks']);
});

// What git is asked, as git itself writes it down.
function gitStarts(s, work) {
  const log = path.join(s.f.root, 'git.log');
  fs.writeFileSync(log, '');
  process.env.GIT_TRACE = log;
  try { work(); } finally { delete process.env.GIT_TRACE; }
  return fs.readFileSync(log, 'utf8').split('\n').filter(line => / built-in: git (?:merge-base|diff-tree|ls-tree|cat-file|log|rev-list)/.test(line)).length;
}

test('the next try asks git only for what the late one had not', t => {
  const s = fresh(scene('risky')), merge = clock(t);
  let first = null;
  const whole = gitStarts(s, () => { first = merge(s, { at: null }); });
  // Late at the last GitHub read, with what git said by then kept.
  assert.match(merge(s), AGAIN);
  let second = null;
  const rest = gitStarts(s, () => { second = merge(s, { at: null }); });
  assert.equal(second, first, 'the same answer');
  assert.ok(rest < whole, `${rest} of ${whole}`);
});

test('only an answer about full commits that are here is kept', () => {
  const one = 'a'.repeat(40), two = 'b'.repeat(40), asked = [];
  const git = (status = 0) => new KeptGit([], (file, args) => { asked.push(args); return { status, stdout: 'x', stderr: '' }; });
  const twice = (args, status) => { const kept = git(status); asked.length = 0; kept.run('git', args, { cwd: 'here' }); kept.run('git', args, { cwd: 'here' }); return asked.length === 1; };
  const on = ['--no-replace-objects'];
  for (const args of [['merge-base', '--all', one, two], ['cat-file', 'blob', `${one}:a b.txt`], ['diff-tree', '-r', '-z', one, two], ['log', '--first-parent', `${one}..${two}`], ['log', '--format=', `^${one}`, two], ['-C', 'x', 'diff', `${one}..${two}`, '--', 'main']]) assert.equal(twice([...on, ...args]), true, args.join(' '));
  for (const args of [['merge-base', one, 'HEAD'], ['log', `origin/main..${one}`], ['rev-list', '--ignore-missing', one, `^${two}`], ['rev-parse', '--is-shallow-repository'], ['ls-tree', one.slice(0, 12)], ['log', '-n', '50', one], ['cat-file', 'blob', 'main:a.txt']]) assert.equal(twice([...on, ...args]), false, args.join(' '));
  assert.equal(twice([...on, 'merge-base', '--all', one, two], 1), false, 'a failed one');
  const kept = git();
  kept.run('git', [...on, 'diff-tree', one, two], { cwd: 'here' });
  asked.length = 0;
  kept.run('git', [...on, 'diff-tree', one, two], { cwd: 'another folder' });
  assert.equal(asked.length, 1);
});

// The lone landing check as the hook asks it, over a gh that answers from \`live\`, and the reads it made.
function landing(s, live) {
  const gh = pagedGh(live), calls = [], { registryOptions } = s.f.opts;
  const spawn = (file, args) => {
    calls.push(args[1] === 'graphql' ? (/own: pullRequest/.test(args.at(-1)) ? 'small' : 'whole') : args.at(-1));
    const stdout = gh(args);
    return stdout === null ? { status: 1, stdout: '', stderr: 'gh: Not Found (HTTP 404)' } : { status: 0, stdout, stderr: '' };
  };
  const loneLanding = merge => {
    const asked = { repository: merge.repository, pr: merge.pr, head: merge.sha };
    return new LoneLanding({ cwd: s.f.repo, registryOptions, landing: asked, tries: new LateTries(registryOptions, { ...asked, question: 'alone' }),
      facts: (repository, own) => new GitHubFacts(repository, { batch: true, keepIn: registryOptions, landing: asked, own, spawn }) }).merge(merge.repository, merge.pr);
  };
  return { loneLanding, calls };
}

test('the lone landing check ends at the description of a train, in one small read', () => {
  const s = scene('normal');
  const live = facts(s.f, { trains: [{ pr: 50, branch: 'toolkit-train/one', members: [1, 2] }], waiting: [6], heads: { ...s.heads, 50: s.head }, main_head: s.base });
  const { loneLanding, calls } = landing(s, live);
  assert.equal(judged(s, { options: { loneLanding } }), null);
  assert.deepEqual(calls, ['small']);
  // Its description no longer says so: read whole, as any other.
  const value = JSON.parse(fs.readFileSync(live, 'utf8'));
  value.pulls.find(pull => pull.number === 50).body = 'Change.';
  fs.writeFileSync(live, JSON.stringify(value));
  const other = landing(s, live);
  other.loneLanding({ repository: 'example/repo', pr: 50, sha: s.head });
  assert.deepEqual(other.calls.slice(0, 2), ['small', 'whole']);
});

// What a made-up file could say: that the last try was late, and that the finder read this one as landing alone.
test('a made-up answer of the finder, or a made-up late try, decides the route only', async t => {
  const ends = {
    'a change to the merge rules': [() => lone({ value: null, files: { '.github/workflows/ci.yml': 'name: x\n' } }), /changes the merge rules/],
    'one on the always-ask list': [() => lone({ files: { 'auth/login.js': 'x\n' } }), /always-ask list|Who can sign in/],
    'one whose review failed, under a list': [() => lone({ files: { 'b.js': 'x\n' }, said: at => [{ ...at.verdict(50, 'NORMAL'), body: `Toolkit-G2: FAIL ${at.head} tier=NORMAL\nLows: 0\nMediums: 1` }] }), /review/],
  };
  for (const [what, [make, asks]] of Object.entries(ends)) await t.test(what, () => {
    const s = make(), { registryOptions } = s.f.opts, asked = { repository: 'example/repo', pr: 50, head: s.head };
    const live = facts(s.f, { ready: [50], heads: { 50: s.head }, main_head: s.main });
    const plain = judged(s, { options: { loneLanding: landing(s, live).loneLanding } });
    assert.match(plain, asks);
    new LateTries(registryOptions, { ...asked, question: 'alone' }).late();
    new KeptReads(registryOptions).keepAlone(asked, { began: Date.now(), main: s.main, others: [] });
    const made = landing(s, live);
    assert.equal(judged(s, { options: { loneLanding: made.loneLanding } }), plain, 'the same words as with the whole read');
    assert.deepEqual(made.calls, ['small'], 'and the made-up answer was the one used');
  });
  // The note that a train's last try was late may only bring the card sooner.
  const s = fresh(scene('normal')), merge = clock(t);
  const note = new LateTries(s.f.opts.registryOptions, { repository: 'example/repo', pr: 50, head: s.head, main: s.base, question: 'owner' });
  note.late();
  assert.equal(merge(s, { at: null }), null, 'in time it goes, whatever the note says');
  note.late();
  assert.match(merge(s), CARD);
});
