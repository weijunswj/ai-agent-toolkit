'use strict';

// Merge train carried members and stowaways, the checking commands (verify, body, land, split and the
// manifest check): one row per cell of the G0 plan's closure matrix (#1030 row 5). build, join, eject
// and catchup are in toolkit-merge-train-carried.test.cjs (split for CI time budgets).

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const train = require('../scripts/toolkit-merge-train.cjs');
const { quotedWord } = require('../scripts/toolkit-printed-path.cjs');
const checkFacts = require('./support/check-facts.cjs');
const { fixture, MEMBER_BODY } = require('./support/merge-train-fixture.cjs');
const { buildTrain, read, run, stackedPair } = require('./support/merge-train-carried.cjs');
const TRAIN = new (require('../scripts/toolkit-landing-commands.cjs').LandingCommands)().script('toolkit-merge-train.cjs');

const sha = digit => String(digit).repeat(40);
const member = (pr, extra = {}) => ({ pr, head: sha(pr), g2: `G2 PASS report for ${pr}`, tier: 'NORMAL', uat: 'UAT: NOT_REQUIRED (internal)', links: [`Refs #${pr + 100}`], ...extra });

// #3 alone, #2 built on #1 (a1 then a2): #3 and #2 board, #1 is carried by #2.
function carrying(f) {
  const pair = stackedPair(f);
  const c = f.branch('pr-3', { 'c.txt': 'c\n' });
  const built = buildTrain(f, [f.member(3, c), f.member(2, pair.b), f.member(1, pair.a2)]);
  assert.deepEqual(built.result.boarded, [3, 2], JSON.stringify(built.result));
  return { ...pair, c, ...built };
}

const variant = (f, out, change, name) => {
  const file = path.join(f.root, `${name}.json`);
  fs.writeFileSync(file, JSON.stringify(change(read(out))));
  return file;
};
const verify = (f, file, head, main = 'main') => run(f, 'verify', '--manifest', file, '--head', head, '--main', main);

function landWith(f, built, facts, file = built.out) {
  const live = path.join(f.root, 'live.json');
  const head = built.result.head;
  fs.writeFileSync(live, JSON.stringify({ default_branch: 'main', ...checkFacts.live(head, checkFacts.GREEN), merge_states: { 70: 'clean' }, 70: { state: 'OPEN', base: 'main', head },
    3: { state: 'OPEN', head: built.c, body: MEMBER_BODY }, 2: { state: 'OPEN', head: built.b, body: MEMBER_BODY }, 1: { state: 'OPEN', head: built.a2, body: MEMBER_BODY }, ...facts }));
  return run(f, 'land', '--manifest', file, '--pr', '70', '--head', head, '--main', 'main', '--live', live);
}

const ROWS = [
  {
    command: 'verify', state: 'carried', expect: 'boards once inside its carrier, not on main; a wrong carrier refuses',
    run(f) {
      const built = carrying(f);
      const checked = verify(f, built.out, built.result.head);
      assert.equal(checked.ok, true, checked.problems.join('\n'));
      assert.deepEqual(checked.members, [3, 2]);
      assert.deepEqual(checked.carried, [1]);
      const wrong = verify(f, variant(f, built.out, value => ({ ...value, carried: value.carried.map(entry => ({ ...entry, by: 3 })) }), 'wrong'), built.result.head);
      assert.deepEqual(wrong.problems, ['#1 is listed as carried by #3, but #3\'s head does not hold it: rebuild the train']);
    },
  },
  {
    command: 'verify', state: 'ejected, contained in member', expect: 'refuses: the train holds an ejected pull request',
    run(f) {
      const built = carrying(f);
      const file = variant(f, built.out, ({ carried, ...value }) => ({ ...value, ejected: [{ pr: 1, head: built.a2, reason: 'conflicts with the train; land it on its own, or rejoin once find --pr says its resolution carries or is reviewed' }] }), 'ejected');
      const checked = verify(f, file, built.result.head);
      assert.deepEqual(checked.problems, ['ejected #1 is inside the train (#2\'s head holds it): GitHub would mark it merged when the train lands; rebuild the train, which boards it as carried']);
    },
  },
  {
    command: 'verify', state: 'on main', expect: 'a member or carried pull request already on main refuses',
    run(f) {
      const built = carrying(f);
      f.git('merge', '--quiet', '--no-ff', '--no-edit', built.a2);
      f.git('merge', '--quiet', '--no-ff', '--no-edit', built.c);
      const checked = verify(f, built.out, built.result.head);
      assert.ok(checked.problems.includes('#1 is already on main: drop it from this train and rebuild it'), checked.problems.join('\n'));
      assert.ok(checked.problems.includes('#3 is already on main: drop it from this train and rebuild it'), checked.problems.join('\n'));
    },
  },
  {
    command: 'land', state: 'carried', expect: 'live open at its head with its UAT line: lands, and the steps after the merge name it',
    run(f) {
      const built = carrying(f);
      const landing = landWith(f, built, {});
      assert.equal(landing.ok, true, landing.problems.join('\n'));
      assert.deepEqual(landing.members, [3, 2]);
      assert.deepEqual(landing.carried, [1]);
      assert.match(landing.steps[0], /on each member \(#3, #2, #1\)/);
      assert.equal(landing.steps[1], 'agent UAT: none owed');
      // Each live fact a member needs, a carried pull request needs too.
      const refusals = [
        [{ 1: { state: 'OPEN', head: built.a1, body: MEMBER_BODY } }, `#1 (carried by #2) moved to ${built.a1.slice(0, 12)} after boarding: rebuild the train once its review passes the new head`],
        [{ 1: { state: 'CLOSED', head: built.a2, body: MEMBER_BODY } }, '#1 is CLOSED'],
        [{ 1: { state: 'OPEN', head: built.a2, body: 'Bump: patch\nUAT: OWNER_TEST_NEEDED (the owner opens it)\n' } }, '#1: the manifest records UAT NOT_REQUIRED, weaker than its live OWNER_TEST_NEEDED: rebuild the manifest from find so the owner\'s test stays owed'],
      ];
      for (const [facts, problem] of refusals) {
        const refused = landWith(f, built, facts);
        assert.equal(refused.ok, false);
        assert.ok(refused.problems.includes(problem), `${problem}\n${refused.problems.join('\n')}`);
      }
      const risky = variant(f, built.out, value => ({ ...value, carried: value.carried.map(entry => ({ ...entry, tier: 'RISKY' })) }), 'risky');
      assert.ok(landWith(f, built, {}, risky).problems.includes('#1 is RISKY and has no owner merge OK recorded'));
    },
  },
  {
    command: 'land', state: 'stowaway', expect: 'refuses from the live open list, naming it',
    run(f) {
      const built = carrying(f);
      const pulls = [[7, built.a1], [3, built.c], [70, built.result.head, train.body(train.checkManifest(read(built.out)))]].map(([number, head, body = 'Change.\n']) => ({
        number, draft: false, base: { ref: 'main' }, head: { sha: head, ref: `pr-${number}`, repo: { full_name: 'example/repo' } }, body,
      }));
      const landing = landWith(f, built, { pulls });
      assert.equal(landing.ok, false);
      assert.deepEqual(landing.problems, [`#7 is open and not on this train's manifest, but its head ${built.a1.slice(0, 12)} is inside the train (#2's head holds it): GitHub would mark it merged when the train lands without the train counting it. To board it, run find for it alone (node "${TRAIN}" find --pr 7 --out <file>), add the member entry it writes for #7 to the members in ${built.out}, then rebuild the train with it on a new branch (node "${TRAIN}" build --manifest ${quotedWord(built.out)} --branch pr-70-r2 --replaces 70 --out ${quotedWord(built.out)}), where it boards as carried, and follow build's steps to open that train's pull request and close #70; or close #7 or push its next commit first`]);
    },
  },
  {
    command: 'body', state: 'carried', expect: 'a table row "carried by #m", counted in tier, level, links, UAT, Agent UAT and pack changes',
    run() {
      const manifest = train.checkManifest({ repository: 'example/repo', members: [member(2)],
        carried: [{ ...member(1, { tier: 'RISKY', links: ['Closes #101'], uat: 'UAT: OWNER_TEST_NEEDED (the owner opens it)', agent_uat: 'Agent UAT: PASSED (fresh chat)', pack_changes: ['row-1: why'] }), by: 2 }] });
      const text = train.body(manifest);
      assert.match(text, /^Lands 2 reviewed pull requests/m);
      assert.match(text, /^#1 boarded inside #2's head \(carried\): GitHub marks it merged with the train, so it counts here like a member\.$/m);
      assert.match(text, new RegExp(`^\\| #1 \\| \`${sha(1)}\` \\| RISKY \\| G2 PASS report for 1 \\(carried by #2: its head holds #1's\\) \\|$`, 'm'));
      assert.match(text, /^Tier: RISKY$/m);
      assert.match(text, /^UAT: OWNER_TEST_NEEDED \(each member's own test after the merge: #1\)$/m);
      assert.match(text, /^Agent UAT: PASSED \(#1: fresh chat\)$/m);
      assert.match(text, /^Refs #101 \(member #1, UAT: OWNER_TEST_NEEDED; closed by #1's own closing line when the train lands\)$/m);
      assert.match(text, /^row-1: why$/m);
      const { agent_uat: dropped, ...bare } = manifest.carried[0];
      assert.throws(() => train.body({ ...manifest, carried: [bare] }), /^Error: #1 owes an owner test, but the manifest records no Agent UAT: PASSED line for it/);
    },
  },
  {
    command: 'split', state: 'carried', expect: 'each carried pull request goes with its carrier',
    run(f) {
      const file = f.manifestFile({ members: [member(1), member(2), member(3), member(4)], carried: [{ ...member(5), by: 4 }, { ...member(6), by: 1 }] });
      const halves = run(f, 'split', '--manifest', file, '--out-prefix', path.join(f.root, 'half'));
      const [a, b] = halves.halves.map(half => read(half.file));
      assert.deepEqual(a.carried.map(entry => entry.pr), [6]);
      assert.deepEqual(b.carried.map(entry => entry.pr), [5]);
      for (const half of [a, b]) train.checkManifest(half);
    },
  },
  {
    command: 'manifest', state: 'carried', expect: 'a carried entry is a full member entry with a member as its carrier, listed once',
    run() {
      const check = carried => () => train.checkManifest({ members: [member(1), member(2)], carried });
      assert.doesNotThrow(check([{ ...member(3), by: 2 }]));
      assert.throws(check({}), /"carried" must be a list/);
      assert.throws(check([{ ...member(3), by: 4 }]), /carried 3: "by" must be the member whose head holds it/);
      assert.throws(check([{ ...member(3), by: 2 }, { ...member(4), by: 3 }]), /carried 4: "by" must be the member whose head holds it/);
      assert.throws(check([{ ...member(2), by: 1 }]), /carried 2 is listed twice/);
      assert.throws(check([{ ...member(3), head: sha(1), by: 2 }]), /carried 3 shares its head with another member/);
      assert.throws(check([{ ...member(3), tier: 'HUGE', by: 2 }]), /carried 3: "tier" must be/);
      assert.throws(() => train.checkManifest({ members: [member(1)], carried: [{ ...member(3), by: 1 }], ejected: [{ pr: 3, head: sha(3), reason: 'x' }] }), /ejected 3 is also carried/);
    },
  },
];

for (const row of ROWS) {
  test(`${row.command} x ${row.state}: ${row.expect}`, t => row.run(fixture(t)));
}
