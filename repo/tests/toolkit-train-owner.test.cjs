'use strict';

// A merge train with a RISKY member waits for the owner, with task auto-merge on too (seen live on
// 16 December 2026: a train carrying a RISKY pull request merged with no card, because the merge hold never
// looked at trains). Every train here is built by the train tool itself in a scratch repository, and the
// merge is judged by the hold's own final pass on both hosts. Red before: each of these merges went through.
// What the check cannot read is in toolkit-train-owner-unread.test.cjs, what its commits hold beside the members in
// toolkit-train-owner-commits.test.cjs, and work merged by hand in toolkit-train-owner-by-hand.test.cjs.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const hold = require('../scripts/toolkit-merge-hold.cjs');
const gate = require('../scripts/toolkit-governance-gate.cjs');
const { TrainOwner, memberTier } = require('../scripts/toolkit-train-owner.cjs');
const { pointerTo } = require('../scripts/toolkit-message-sender.cjs');
const { HOSTS, SESSION, TIERS, list, found, scene, commit, judged, waits, lands, without, clean } = require('./support/train-owner-scene.cjs');

test.after(clean);

test('a train with a RISKY member asks on both hosts with task auto-merge on, and the owner\'s approval of the train lands it', () => {
  const s = scene('risky');
  waits(s, /example\/repo#50 is a merge train that lands RISKY #2, and a RISKY pull request waits for the owner, so this merge needs the user's typed approval/);
  // Where the app has the card, the refusal leads with it, for this train at this head.
  assert.match(judged(s), new RegExp(`Merge example/repo#50 at ${s.head.slice(0, 7)}\\?`));
  // The owner's own typed line is the recorded OK.
  hold.recordPrompt({ cwd: s.f.repo, prompt: 'merge 50', session_id: SESSION }, { environment: {}, registryOptions: s.f.opts.registryOptions });
  assert.equal(judged(s), null, 'approved');
  assert.match(judged(s), /RISKY #2/, 'one approval is one merge');
});

test('an all-NORMAL train still lands with no card, in two GitHub reads', () => {
  const s = scene('normal');
  lands(s);
  assert.equal(s.reads, 2, 'one read of the train for each host, beside where the default branch is');
});

test('an edited body hides no RISKY member: the table gone, the row gone, or the row saying NORMAL', () => {
  const s = scene('risky');
  const whole = s.body;
  for (const [what, body] of [['no table', 'Small tidy.\n\nUAT: NOT_REQUIRED (internal)\n'], ['no row', without(whole, 2)], ['NORMAL', whole.replaceAll('RISKY', 'NORMAL')], ['empty', '']]) {
    assert.notEqual(body, whole, what);
    s.body = body;
    waits(s, /lands RISKY #2/, what);
  }
});

test('a tier only the review raised still counts, whatever the body says', () => {
  const s = scene('normal');
  s.tiers[2] = 'RISKY';
  waits(s, /lands RISKY #2/);
  // A later NORMAL verdict at the same head does not lower it, and neither does one from a passer-by.
  s.comments[2] = [s.verdict(2, 'RISKY'), { ...s.verdict(2, 'NORMAL'), updatedAt: '2026-12-16T09:00:00Z' }];
  waits(s, /lands RISKY #2/);
  // The table alone raises a tier too.
  s.comments = {};
  s.tiers[2] = 'NORMAL';
  lands(s, 'NORMAL everywhere');
  s.body = s.body.replace(/^(\| #2 \| `[0-9a-f]{40}` \|) NORMAL/m, '$1 RISKY');
  waits(s, /lands RISKY #2/);
});

test('a carried RISKY member with no boarding commit is found when the body leaves it out', () => {
  const s = scene('carried');
  waits(s, /lands RISKY #1/);
  s.body = without(s.body, 1);
  waits(s, /lands RISKY #1/);
});

test('a broken or loosened risk-tier list does not lower a tier', () => {
  const s = scene('normal');
  const held = tiers => {
    // The default branch's own list, as this folder last fetched it.
    s.f.git('switch', '--quiet', '-c', `list-${held.count = (held.count || 0) + 1}`, 'main');
    s.f.write(TIERS, tiers);
    s.f.git('add', '--all');
    s.f.git('commit', '--quiet', '-m', 'list');
    const base = s.main = s.f.git('rev-parse', 'HEAD');
    s.f.git('switch', '--quiet', 'main');
    return new TrainOwner({ cwd: s.f.repo, base, repository: 'example/repo', transport: () => s.transport }).waits({ number: 50, body: s.body }, s.head);
  };
  assert.equal(held(list(['none/**'])), null);
  assert.deepEqual(held(list(['c.txt'])), found({ risky: [2] }));
  assert.deepEqual(held('{ not json'), found({ unread: `the repository's risk-tier list (${TIERS}) is not readable` }));
});

// PR 2150 G2 L3. Red before: only #2 was named, the member git alone shows to be RISKY.
test('every RISKY member is named, and a list that may not be complete says so', () => {
  const s = scene('risky');
  s.tiers[1] = 'RISKY';
  waits(s, /lands RISKY #1, #2, and a RISKY pull request waits for the owner, so this merge needs the user's typed approval\. Name its RISKY pull requests in the merge summary\./);
  s.github = 502;
  waits(s, /lands RISKY #2, .* Name its RISKY pull requests in the merge summary, and say there may be more: Toolkit could not read all of it \(GitHub did not answer the read of its members\)\./);
});

// PR 2150 G2d L6. Red before: none of these said a merge line was on record, so the user typed it again.
test('a refusal on the standing answer says why a merge line on record did not count', () => {
  const said = /A merge line for it was noted and does not count: the app's own record shows the user did not send the message it was in\./;
  const s = scene('risky');
  const log = path.join(s.f.root, 'chat.jsonl');
  const session = 'noted-session';
  fs.writeFileSync(log, '');
  gate.startSession({ session_id: session, source: 'startup', cwd: s.f.repo }, { registryOptions: s.f.opts.registryOptions, environment: {}, host: 'claude' });
  const typed = { cwd: s.f.repo, prompt: 'merge 50', session_id: session, transcript_path: log, prompt_id: 'p1' };
  hold.recordPromptNote(typed, { environment: {}, registryOptions: s.f.opts.registryOptions, host: 'claude', sender: pointerTo(typed, false, Date.now()) });
  fs.appendFileSync(log, `${JSON.stringify({ type: 'user', sessionId: session, promptId: 'p1', turnPosition: { turnIndex: 0 }, origin: { kind: 'peer' }, message: { content: 'merge 50' } })}\n`);
  const risky = judged(s, { session });
  assert.match(risky, /lands RISKY #2/);
  assert.match(risky, said);
  // The same on the other answers about the pull request, and on the hold's own ones before it is read.
  s.user = 'someone-else';
  assert.match(judged(s, { session }), said);
  const early = command => hold.decide({ cwd: s.f.repo, session_id: session, tool_name: 'Bash', tool_input: { command } }, { registryOptions: s.f.opts.registryOptions, environment: {}, host: 'claude', transport: s.transport }).deny;
  assert.match(early(`gh pr merge 50 --merge --delete-branch --match-head-commit ${s.head}`), said);
  assert.match(early(`gh pr merge 50 --merge --match-head-commit ${'d'.repeat(40)}`), said);
});

// PR 2168 G2 L6. Red before: only the merge rules were named, so one approval landed the rest unseen.
test('a train that changes the merge rules names its other reasons too', () => {
  const s = scene('risky');
  const { f } = s;
  const CI = '.github/workflows/ci.yml';
  s.head = commit(f, s.built, { [CI]: 'name: by hand\n' });
  s.user = 'someone-else';
  waits(s, new RegExp(`changes the merge rules \\(.*so it waits for the user's typed merge .* Also, example/repo#50 was opened by someone-else, .* Also, example/repo#50 is a merge train that lands RISKY #2 and holds changes no member's review covers \\(commit ${s.head.slice(0, 7)} changes RISKY \\.github/workflows/ci\\.yml`));
  // A pull request that cannot be read says the list may be short.
  const transport = { request: (method, endpoint, ...rest) => (/\/pulls\/50$/.test(endpoint) ? { status: 502, json: null } : s.transport.request(method, endpoint, ...rest)) };
  for (const host of HOSTS) assert.match(judged(s, { host, session: `${SESSION}-${host}`, options: { transport } }), /changes the merge rules .* Say in the merge summary that there may be more: GitHub did not answer the read of the pull request\./, host);
});

// One approval lands the whole pull request, so the refusal that asks for it leaves no reason out.
test('a train that waits for more than one reason names them all', () => {
  const s = scene('risky');
  s.user = 'someone-else';
  s.body = s.body.replace(/^UAT: .*$/m, '');
  waits(s, /was opened by someone-else, .* Also, the eligibility check does not pass .* Also, example\/repo#50 is a merge train that lands RISKY #2/);
});

test('a pull request that is no train is never asked about its tier here', () => {
  const s = scene('risky');
  const owner = (head, body) => new TrainOwner({ cwd: s.f.repo, base: s.main, repository: 'example/repo', transport: () => assert.fail('read GitHub') }).waits({ number: 2, body }, head);
  assert.equal(owner(s.heads[2], 'Change.'), null, 'a lone RISKY pull request keeps its own rule');
  // A branch whose own commit is titled like the train tool's is no train either.
  s.f.git('switch', '--quiet', '-c', 'titled', 'main');
  s.f.git('commit', '--quiet', '--allow-empty', '-m', 'Merge train: board #9 at the right time');
  assert.equal(owner(s.f.git('rev-parse', 'HEAD'), 'Change.'), null);
  // Nor is one that merged a default branch on which a train landed.
  s.f.git('switch', '--quiet', '-C', 'landed', 'main');
  s.f.git('merge', '--quiet', '--no-ff', '-m', 'Merge pull request #50', s.head);
  const landed = s.f.git('rev-parse', 'HEAD');
  s.f.git('switch', '--quiet', '-C', 'behind', s.heads[1]);
  s.f.git('merge', '--quiet', '--no-ff', '-m', 'Merge main', landed);
  const behind = s.f.git('rev-parse', 'HEAD');
  s.f.git('switch', '--quiet', 'main');
  assert.equal(new TrainOwner({ cwd: s.f.repo, base: landed, repository: 'example/repo', transport: () => assert.fail('read GitHub') }).waits({ number: 2, body: 'Change.' }, behind), null);
  // Where only this folder's copy is behind, GitHub's says so.
  s.main = landed;
  assert.equal(new TrainOwner({ cwd: s.f.repo, base: s.f.git('rev-parse', 'main'), repository: 'example/repo', transport: () => s.transport }).waits({ number: 2, body: 'Change.' }, behind), null);
});

test('a member tier is the highest its files, its verdict and the table give, and a carried verdict counts', () => {
  const DEFAULT = [require('../scripts/toolkit-risk-tier.cjs').DEFAULT_CONFIG];
  const head = 'a'.repeat(40);
  const old = 'b'.repeat(40);
  const says = (tier, at = head, extra = {}) => ({ body: `Toolkit-G2: PASS ${at} tier=${tier}`, author_association: 'OWNER', created_at: '2026-12-16T00:00:00Z', ...extra });
  const tier = (files, comments, stated) => memberTier({ files, comments, head, lists: DEFAULT, stated });
  assert.equal(tier(['a.js'], [says('NORMAL')]), 'NORMAL');
  assert.equal(tier(['README.md'], [says('LIGHT')]), 'LIGHT');
  assert.equal(tier(['setup.cjs'], []), 'RISKY');
  assert.equal(tier(['a.js'], [says('RISKY')]), 'RISKY');
  assert.equal(tier(['a.js'], [says('NORMAL')], 'RISKY'), 'RISKY');
  assert.equal(tier(['a.js'], [says('NORMAL', old), says('RISKY', old)]), 'RISKY', 'a carried review');
  assert.equal(tier(['a.js'], [says('RISKY', old), says('NORMAL')]), 'NORMAL', 'a review at this head replaces an older one');
  assert.equal(tier(['a.js'], []), null);
  assert.equal(tier(['a.js'], null), null);
  assert.equal(path.posix.normalize(TIERS), TIERS);
});
