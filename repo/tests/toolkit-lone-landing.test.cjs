'use strict';

// A lone landing asks the landing route first (toolkit-lone-landing.cjs): the merge hold before a card or an
// approval, and the merge-time bump before it pins a pull request to its own release. Closure matrix: step
// (merge, bump) x what the route says for that pull request x whether it could board at all.
// Red before: the merge hold let an approved pull request merge by itself while another one was ready or a
// train was open, `bump-version.cjs --next` bumped it, and `find --pr <n>` judged only <n> and said to merge
// it alone.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const train = require('../scripts/toolkit-merge-train.cjs');
const hold = require('../scripts/toolkit-merge-hold.cjs');
const gate = require('../scripts/toolkit-governance-gate.cjs');
const { GitHubFacts, LiveFacts } = require('../scripts/toolkit-merge-train-finder.cjs');
const { LoneLanding, boundedGh } = require('../scripts/toolkit-lone-landing.cjs');
const { fixture } = require('./support/merge-train-fixture.cjs');
const { facts, ghPreload, green, pagedGh, running, sha, VERSION_FILE } = require('./support/landing-facts.cjs');

const BUMP = path.join(__dirname, '..', 'scripts', 'bump-version.cjs');
const SLUG = 'example/repo';
const FRONT = { pr: 50, branch: 'toolkit-train/one', members: [1] };
const FIND = /Run node "[^"]+\/repo\/scripts\/toolkit-merge-train\.cjs" find --out <file>, alone, and follow its next step\./;
const lone = (f, live, options = {}) => new LoneLanding({ cwd: f.repo, registryOptions: f.opts.registryOptions, facts: repository => new LiveFacts(live, repository), ...options });

// The fixture's repository has no bump command and no version of its own, so each row also covers a
// repository that only the merge step can hold.
const ROUTES = [
  { what: 'two ready', state: { ready: [2, 4] }, refused: /^#4 is ready too, so #2 lands with a merge train, not alone \(TRAIN_NEW\)\. / },
  { what: 'one ready, main\'s checks running', state: { ready: [2], main: running }, refused: /^main's required checks are still running after a merge, so #2 .*\(TRAIN_NEW\)\. / },
  { what: 'an open train that takes joiners', state: { ready: [2], trains: [FRONT], main: running }, refused: /^train #50 is open, so #2 .*\(JOIN\)\. / },
  { what: 'an open train closed to joiners', state: { ready: [2], trains: [FRONT] }, refused: /^train #50 is open, so #2 .*\(STACK_ONTO\)\. / },
  { what: 'a lone landing in flight', state: { ready: [2], lone: [[3, running]] }, refused: /^#3 is landing now, so #2 waits for it \(WAIT_FOR\)\. Once #3 lands or closes, run node "[^"]+" find --pr 2 --out <file>/, wait: true },
  { what: 'one ready', state: { ready: [2] }, refused: null },
  { what: 'one ready beside one still in review', state: { ready: [2], waiting: [4] }, refused: null },
  { what: 'one ready beside a lone landing past its checks', state: { ready: [2], lone: [[3, green]] }, refused: null },
];

test('the merge step refuses a pull request that would train, naming the train command, and lets one that lands alone through', t => {
  const f = fixture(t);
  for (const { what, state, refused, wait } of ROUTES) {
    const answer = lone(f, facts(f, state)).merge(SLUG, 2);
    if (!refused) { assert.equal(answer, null, what); continue; }
    assert.match(answer, refused, what);
    if (!wait) assert.match(answer, FIND, what);
    assert.match(answer, /none is used up\. If the owner wants #2 alone anyway, they merge it with GitHub's own Merge button\.$/, what);
  }
});

test('the merge step leaves alone what never boards a train, another repository and a repository with trains off', t => {
  const f = fixture(t);
  const busy = { ready: [2, 4], trains: [FRONT] };
  assert.equal(lone(f, facts(f, busy)).merge(SLUG, 50), null, 'the train itself');
  assert.equal(lone(f, facts(f, { ready: [2, 4], lone: [[3, green]] })).merge(SLUG, 3), null, 'one that carries its own bump');
  assert.equal(lone(f, facts(f, { ready: [2, 4], waiting: [6] })).merge(SLUG, 6), null, 'one not ready keeps the approval flow');
  assert.equal(lone(f, facts(f, busy)).merge(SLUG, 99), null, 'one not open here');
  assert.equal(lone(f, facts(f, busy)).merge('example/other', 2), null, 'another repository');
  f.governed(null, { merge_train: 'off' });
  assert.equal(lone(f, facts(f, busy)).merge(SLUG, 2), null, 'trains off');
});

test('a GitHub read that fails refuses the merge and the bump with its reason, and a bounded gh stops at its time', t => {
  const f = fixture(t);
  const down = () => ({ pulls: () => { throw new Error('could not read the open pull requests'); } });
  assert.match(lone(f, null, { facts: down }).merge(SLUG, 2), /^whether #2 may land alone could not be read \(could not read the open pull requests\), so this merge is refused\. Retry it;/);
  assert.match(lone(f, null, { facts: down }).bump('main').refuse, /^whether this pull request may land alone could not be read \(could not read the open pull requests\)\. Retry it;/);
  const calls = [];
  const run = (file, args, options) => { calls.push([file, options.timeout]); return { status: 0, stdout: '' }; };
  const left = [500.7, 90000, 0];
  const gh = boundedGh({ ghPath: '/opt/gh', timeLeft: () => left.shift(), run });
  gh('gh', ['api', 'user'], { timeout: 30000 });
  gh('gh', ['api', 'user'], { timeout: 30000 });
  assert.deepEqual(calls, [['/opt/gh', 500], ['/opt/gh', 30000]]);
  assert.match(gh('gh', ['api', 'user']).error.message, /ran out of its own time/);
  assert.equal(calls.length, 2, 'no read starts with no time left');
});

// The merge hold reads GitHub one call at a time inside its own deadline. Red before: each pull request still
// in review cost five reads (its checks too), so eight of them took a lone merge to 52 and near its time.
test('a pull request still in review costs the check two reads, so a busy repository does not run it out of time', t => {
  const f = fixture(t);
  const reads = waiting => {
    const gh = pagedGh(facts(f, { ready: [2], waiting, changed: Object.fromEntries(waiting.map(number => [number, ['src/change.cjs']])) }));
    let count = 0;
    const spawn = (file, args) => { count += 1; return { status: 0, stdout: gh(args) }; };
    assert.equal(lone(f, null, { facts: repository => new GitHubFacts(repository, { spawn }) }).merge(SLUG, 2), null);
    return count;
  };
  const alone = reads([]);
  assert.ok(alone <= 12, `${alone} reads for one ready pull request`);
  assert.equal(reads([4, 5, 6, 7, 8, 9, 10, 11]) - alone, 16);
});

const merge = (f, pr, head) => ({ tool_name: 'Bash', cwd: f.repo, session_id: 'owner-session', tool_input: { command: `gh pr merge ${pr} --merge --match-head-commit ${head}` } });

test('the merge hold refuses an approved merge while two are ready, keeps the approval, and takes it once the pull request lands alone', t => {
  const f = fixture(t);
  const options = { registryOptions: f.opts.registryOptions, environment: {}, host: 'claude', closureGuard: { checkPullRequest: () => ({ status: 'allowed' }) } };
  const decide = (live, extra = {}) => hold.decide(merge(f, 2, sha(2)), { ...options, loneLanding: asked => lone(f, live).merge(asked.repository, asked.pr), ...extra });
  gate.startSession({ session_id: 'owner-session', source: 'startup', cwd: f.repo }, { registryOptions: f.opts.registryOptions, environment: {}, host: 'claude' });
  const approvals = () => new hold.MergeApprovals({ registryOptions: f.opts.registryOptions });
  approvals().add([{ repository: SLUG, pr: 2, sha: sha(2), session: 'owner-session' }]);
  const two = facts(f, { ready: [2, 4] });
  for (const consume of [false, true]) {
    const held = decide(two, { consume });
    assert.match(held.deny, /^Toolkit: #4 is ready too, so #2 lands with a merge train, not alone/);
    assert.match(held.deny, FIND);
    assert.doesNotMatch(held.deny, /Ask the user|AskUserQuestion/, 'no card or approval is asked for a merge that would train');
  }
  assert.ok(approvals().find(SLUG, 2), 'the approval is kept');
  assert.equal(decide(facts(f, { ready: [2] })), null, 'one ready lands alone');
  assert.equal(approvals().find(SLUG, 2), null, 'and uses the approval');
  // With no approval the route still comes first: the owner is never asked for a merge that would train.
  assert.match(decide(two).deny, /^Toolkit: #4 is ready too/);
  assert.match(decide(facts(f, { ready: [2] })).deny, /^Toolkit: Toolkit.s merge card is how the user approves this merge/);
  // Both passes of one hook call share one read.
  let reads = 0;
  const shared = { scopeProofs: new Map(), loneLanding: asked => { reads += 1; return lone(f, two).merge(asked.repository, asked.pr); } };
  decide(two, { ...shared, consume: false });
  decide(two, shared);
  assert.equal(reads, 1);
});

// The branch at HEAD holds pull request #2's head and main, as the merge-time bump runs on it.
function bumpLane(f, subject = 'Merge branch main') {
  const head = f.branch('pr-2', { 'f2.txt': 'two\n' });
  f.git('switch', '--quiet', 'main');
  f.write('main.txt', 'moved\n');
  f.git('add', '--all');
  f.git('commit', '--quiet', '-m', 'main moves on');
  f.git('switch', '--quiet', 'pr-2');
  f.git('merge', '--quiet', '--no-ff', '-m', subject, 'main');
  return head;
}

test('the bump step refuses unless the branch\'s pull request lands alone', t => {
  const f = fixture(t);
  const heads = { 2: bumpLane(f) };
  for (const { what, state, refused } of ROUTES) {
    const answer = lone(f, facts(f, { heads, ...state })).bump('main');
    if (!refused) { assert.equal(answer, null, what); continue; }
    assert.match(answer.refuse, refused, what);
    assert.match(answer.refuse, / The train makes the one version bump\.$/, what);
  }
  // Bumped before it is ready, it would carry its own version and never board.
  assert.match(lone(f, facts(f, { heads, waiting: [2], changed: { 2: ['src/change.cjs'] } })).bump('main').refuse, /^#2 is not ready to land \(no review verdict comment for its head [0-9a-f]{12}\), and a version bump would keep it off every merge train\. Bump it only once node "[^"]+" find --pr 2 --out <file> says to merge it alone\.$/);
  // A LIGHT change has no review to wait for, and one that carries its own bump lands alone already.
  assert.match(lone(f, facts(f, { heads, waiting: [2], ready: [4], changed: { 2: ['docs/notes.md'] } })).bump('main').note, /^#2 boards no merge train: no review verdict/);
  assert.match(lone(f, facts(f, { heads, waiting: [2], ready: [4], changed: { 2: [VERSION_FILE] } })).bump('main').note, /^#2 boards no merge train: carries its own version bump/);
  assert.match(lone(f, facts(f, { ready: [2, 4] })).bump('main').note, /^No open pull request holds this branch's commits/);
  // Of two stacked pull requests this branch holds, it lands the upper one.
  f.write('f5.txt', 'five\n');
  f.git('add', '--all');
  f.git('commit', '--quiet', '-m', 'stacked');
  assert.match(lone(f, facts(f, { heads: { ...heads, 5: f.git('rev-parse', 'HEAD') }, ready: [2, 5] })).bump('main').refuse, /so #5 lands with a merge train/);
});

test('bump-version.cjs --next reads the route through gh: two ready are refused, one ready and a train\'s own bump go on', t => {
  const f = fixture(t);
  const heads = { 2: bumpLane(f) };
  const bump = state => spawnSync(process.execPath, [BUMP, '--next', '--base', 'main', '--workspace', f.repo], { cwd: f.repo, encoding: 'utf8',
    env: { ...process.env, HOME: path.join(f.root, 'home'), USERPROFILE: path.join(f.root, 'home'), NODE_OPTIONS: ghPreload(f, facts(f, { heads, ...state })) } });
  const two = bump({ ready: [2, 4] });
  assert.equal(two.status, 1);
  assert.match(two.stderr, /^bump-version: #4 is ready too, so #2 lands with a merge train, not alone \(TRAIN_NEW\)\. Run node /);
  // Past the route, the bump stops at this fixture's missing version file.
  const PAST = /^bump-version: main has no readable repo\/contracts\/toolkit-local-bridge\/version\.json/;
  assert.match(bump({ ready: [2] }).stderr, PAST);
  f.git('commit', '--quiet', '--allow-empty', '-m', `Merge train: board #2 at ${heads[2].slice(0, 12)}`);
  assert.match(bump({ ready: [2, 4] }).stderr, PAST, 'the train\'s one bump');
  f.git('commit', '--quiet', '--allow-empty', '-m', 'Merge main for release maintenance');
  assert.match(bump({ ready: [2, 4] }).stderr, PAST, 'a re-bump of one that carries its own');
});

test('find --pr checks a lone answer against the other open pull requests', t => {
  const f = fixture(t);
  const find = (state, pr) => train.run(['find', '--out', path.join(f.root, 'found.json'), '--live', facts(f, state), '--pr', pr], f.repo, f.opts);
  const beside = find({ ready: [2, 4] }, '2');
  assert.equal(beside.written, false);
  assert.match(beside.next.join('\n'), /^#4 is ready too, so #2 does not land alone: they go as one train\. Run node "[^"]+" find --out <file>, alone, and follow its next step$/);
  assert.match(find({ ready: [2], waiting: [4] }, '2').next.join('\n'), /^merge #2 alone at /);
  assert.equal(find({ ready: [2, 4] }, '2,4').written, true, 'both named board one train');
  assert.ok(fs.existsSync(path.join(f.root, 'found.json')));
});
