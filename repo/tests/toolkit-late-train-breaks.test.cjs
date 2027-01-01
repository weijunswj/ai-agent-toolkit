'use strict';

// The places on the owner's side of a merge check that ran out of time (#1807 rows 220 and 223), with inputs that meet
// each one's condition as coded and must still bring the question, or be read anew. What lets a landing go by its route
// is in toolkit-late-breaks.test.cjs. Red before: the first row of each place showed the merge card at once.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const { GitHubFacts } = require('../scripts/toolkit-merge-train-finder.cjs');
const { KeptReads, LateTries } = require('../scripts/toolkit-landing-reads.cjs');
const { LoneLanding } = require('../scripts/toolkit-lone-landing.cjs');
const { scene, judged, lone, commit, at, clean } = require('./support/train-owner-scene.cjs');
const { facts, pagedGh } = require('./support/landing-facts.cjs');

test.after(clean);

const CARD = /AskUserQuestion once|needs the user's typed approval/, AGAIN = /so this merge (?:of \S+ )?is refused\. Retry it; run the same merge again as it is: .*Ask the user nothing\.$/;
const notes = (s, question, main) => new LateTries(s.f.opts.registryOptions, { repository: 'example/repo', pr: 50, head: s.head, main, question });
const fresh = s => { notes(s, 'owner', s.main).over(); notes(s, 'main', null).over(); return s; };
// One try of the merge, its time over after the read `ends`, and `answer` in place of what GitHub says to one.
function attempt(t, s, { ends = null, answer = () => undefined, session = 'late-breaks' } = {}) {
  const start = performance.now();
  let now = start;
  const mock = t.mock.method(globalThis.performance, 'now', () => now);
  const transport = { request: (method, endpoint, ...rest) => {
    const said = answer(endpoint) ?? s.transport.request(method, endpoint, ...rest);
    if (ends && endpoint === ends) now += 10 * 60 * 1000;
    return said;
  } };
  try { return judged(s, { session, options: { transport, deadline: start + 5 * 60 * 1000 } }) ?? 'it goes'; } finally { mock.mock.restore(); }
}
const FAILS = endpoint => (endpoint === 'graphql' ? { status: 502, json: null } : undefined);

// [what, the answers in turn]
const PLACES = {
  'a late try of what the merge lands shows no card (toolkit-standing-merge.cjs refusal)': [
    ['plain, and then a second one', s => s, [{ ends: 'graphql' }, AGAIN], [{ ends: 'graphql' }, CARD]],
    ['a second one from another chat', s => s, [{ ends: 'graphql' }, AGAIN], [{ ends: 'graphql', session: 'another' }, CARD]],
    ['the read failed with time left', s => s, [{ answer: FAILS }, CARD]],
    ['what was read beside it asks', s => Object.assign(s, { body: 'Merge train.\n' }), [{ ends: 'graphql' }, CARD]],
    ['the next try reads all of it, and the one after is late', s => s, [{ ends: 'graphql' }, AGAIN], [{}, /^it goes$/], [{ ends: 'graphql' }, AGAIN]],
  ],
};
for (const [place, rows] of Object.entries(PLACES)) test(place, async t => {
  for (const [what, make, ...tries] of rows) await t.test(what, () => {
    const s = make(fresh(scene('normal')));
    for (const [given, want] of tries) assert.match(attempt(t, s, given), want);
  });
});

// A train of #1 and #2 is late once; then what must not be answered from what git said by then.
test('what git said by then is for the same head and the same default branch only (toolkit-landing-reads.cjs KeptGit)', async t => {
  const s = fresh(scene('risky'));
  assert.match(attempt(t, s, { ends: 'graphql' }), AGAIN);
  assert.ok(notes(s, 'owner', s.main).answers.length, 'git answers are kept');
  await t.test('the default branch moved', () => assert.deepEqual(notes(s, 'owner', 'e'.repeat(40)).answers, []));
  await t.test('work was added to the branch', () => {
    const more = commit(s.f, s.head, { 'more.txt': 'more\n' });
    assert.deepEqual(notes({ ...s, head: more }, 'owner', s.main).answers, []);
    at(s, more, [1, 2], s.body);
    assert.match(attempt(t, s, {}), CARD);
  });
  await t.test('the note is damaged', () => { for (const damaged of ['x', ['x', null, ['y', 1]]]) { const again = fresh(scene('risky')); notes(again, 'owner', again.main).late(damaged); assert.match(attempt(t, again, {}), /lands RISKY #2/); } });
  await t.test('the RISKY one is read on the next try', () => { const again = fresh(scene('risky')); assert.match(attempt(t, again, { ends: 'graphql' }), AGAIN); assert.match(attempt(t, again, {}), /lands RISKY #2/); });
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
    return new LoneLanding({ cwd: s.f.repo, registryOptions, landing: asked,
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

// The last try was late, and the finder read this one as landing alone: it is still asked again before it lands.
test('the finder\'s answer after a late try decides the route only', async t => {
  const failed = at => [{ ...at.verdict(50, 'NORMAL'), body: `Toolkit-G2: FAIL ${at.head} tier=NORMAL\nLows: 0\nMediums: 1` }];
  const ends = {
    'RISKY work': [() => lone({ value: null, tier: 'RISKY', files: { 'setup-tool.txt': 'x\n' } })],
    'a change to the merge rules': [() => lone({ value: null, files: { '.github/workflows/ci.yml': 'name: x\n' } }), /changes the merge rules/],
    'one on the always-ask list': [() => lone({ files: { 'auth/login.js': 'x\n' } }), /always-ask list|Who can sign in/],
    'one whose review failed, under a list': [() => lone({ files: { 'b.js': 'x\n' }, said: failed }), /review/],
  };
  for (const [what, [make, asks]] of Object.entries(ends)) await t.test(what, () => {
    const s = make(), { registryOptions } = s.f.opts, asked = { repository: 'example/repo', pr: 50, head: s.head };
    const live = facts(s.f, { ready: [50], heads: { 50: s.head }, main_head: s.main });
    const plain = judged(s, { options: { loneLanding: landing(s, live).loneLanding } });
    if (process.env.SHOW) console.log(`${what} | ${plain}`);
    if (asks) assert.match(plain, asks);
    new LateTries(registryOptions, { ...asked, question: 'alone' }).late();
    new KeptReads(registryOptions).keepAlone(asked, { began: Date.now(), main: s.main, others: [] });
    const made = landing(s, live);
    assert.equal(judged(s, { options: { loneLanding: made.loneLanding } }), plain, 'the same words as with the whole read');
    assert.deepEqual(made.calls, ['small'], 'and the finder\'s answer was the one used');
  });
  // A late try before brings a train's card on the next late one, and holds up nothing that is in time.
  const s = fresh(scene('normal')), note = notes(s, 'owner', s.main);
  note.late();
  assert.equal(attempt(t, s), 'it goes', 'in time it goes, after a late one too');
  note.late();
  assert.match(attempt(t, s, { ends: 'graphql' }), CARD);
});
