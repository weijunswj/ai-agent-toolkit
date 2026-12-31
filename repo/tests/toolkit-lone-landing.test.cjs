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
// While main's checks run or a train is open, the step names only #2: a plain find also boards a ready one held back on purpose.
const FIND_TWO = /Run node "[^"]+\/repo\/scripts\/toolkit-merge-train\.cjs" find --pr 2 --out <file>, alone, and follow its next step\. It boards only the pull requests it names, so for each other ready one that lands now add its number \(--pr 2,<n>\)\./;
const lone = (f, live, options = {}) => new LoneLanding({ cwd: f.repo, registryOptions: f.opts.registryOptions, facts: repository => new LiveFacts(live, repository), ...options });

// The fixture's repository has no bump command and no version of its own, so each row also covers a
// repository that only the merge step can hold.
const ROUTES = [
  { what: 'two ready', state: { ready: [2, 4] }, refused: /^#4 is ready too, so #2 lands with a merge train, not alone \(TRAIN_NEW\)\. / },
  { what: 'one ready, main\'s checks running', state: { ready: [2], main: running }, refused: /^main's required checks are still running after a merge, so #2 .*\(TRAIN_NEW\)\. / },
  { what: 'an open train that takes joiners', state: { ready: [2], trains: [FRONT], main: running }, refused: /^train #50 is open, so #2 .*\(JOIN\)\. / },
  { what: 'an open train closed to joiners', state: { ready: [2], trains: [FRONT] }, refused: /^train #50 is open, so #2 .*\(STACK_ONTO\)\. / },
  { what: 'a lone landing in flight', state: { ready: [2], lone: [[3, running]] }, refused: /^#3 is landing now, so #2 waits for it \(WAIT_FOR\)\. Once #3 lands or closes, or its checks finish, run node "[^"]+" find --pr 2 --out <file>/, wait: true },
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
    if (!wait) assert.match(answer, state.ready.length > 1 ? FIND : FIND_TWO, what);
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

// Through the finder's own gh reader. Red before: the rows under "refused" named a train or nothing, and not the review.
// Whatever else is open or runs, the failed review is the reason given, and no train is named.
test('one that a teammate failed after our PASS does not land until that is answered, and says who failed it', t => {
  const f = fixture(t);
  // Whose work lands with whose is read from the commits (toolkit-landing-together.test.cjs), so these are real ones, side by side.
  const heads = Object.fromEntries([2, 4, 6].map(number => [number, f.branch(`pr-${number}`, { [`f${number}.txt`]: 'x\n' })]));
  const said = (state, on, who, at = heads[2], association = 'COLLABORATOR') => ({ body: `Toolkit-G2: ${state} ${at} tier=NORMAL\nLows: 0\nMediums: 0`, user: { login: who, type: 'User' }, author_association: association, created_at: `2026-12-0${on}T00:00:00Z` });
  const may = permission => ({ status: 0, stdout: JSON.stringify({ permission, user: { login: 'teammate', type: 'User' } }), stderr: '' });
  const merge = (state, said, permission = may('read'), change = () => {}) => mergeThroughGh(f, amend(facts(f, { heads, ready: [2], ...state }), value => { value.main_head = f.main; value.comments[2].push(...said); change(value); }), 2, endpoint => (endpoint.startsWith('collaborators/') ? permission : null));
  const fail = said('FAIL', 1, 'teammate'), outsider = said('FAIL', 1, 'teammate', heads[2], 'NONE');
  const NAMES = new RegExp(`^#2 does not land now: teammate failed it at ${heads[2].slice(0, 7)}, and no later review answers that, so get that answered first\\. An approval does not change this`);
  const states = { 'nothing else is open': [{}, null], 'another one is ready': [{ ready: [2, 4] }, /^#4 is ready too, so #2 .*\(TRAIN_NEW\)/], 'a train is open': [{ trains: [FRONT] }, /^train #50 is open, so #2 .*\(STACK_ONTO\)/], 'main\'s checks run': [{ main: running }, /^main's required checks are still running after a merge, so #2 .*\(TRAIN_NEW\)/] };
  const refused = { 'a teammate': [[fail]], 'one GitHub says may write': [[outsider], may('write')], 'an answered one before it': [[said('FAIL', 1, 'second-mate'), said('PASS', 2, 'second-mate'), said('FAIL', 3, 'teammate')]], 'an outsider\'s before it': [[said('FAIL', 1, 'passer-by', heads[2], 'NONE'), fail]] };
  for (const [what, [state, expected]] of Object.entries(states)) {
    for (const [who, [comments, permission]] of Object.entries(refused)) {
      assert.match(merge(state, comments, permission) || 'the merge went through', NAMES, `${what}, ${who}`);
    }
    // Answered since, or by one who cannot write here: it waits as any ready one does, and nobody is named.
    for (const [who, comments] of [['answered since', [fail, { ...said('PASS', 2, 'example-builder'), author_association: 'OWNER' }]], ['an outsider', [outsider]]]) {
      const answer = merge(state, comments);
      if (!expected) { assert.equal(answer, null, `${what}, ${who}`); continue; }
      assert.match(answer, expected, `${what}, ${who}`);
      assert.doesNotMatch(answer, /failed it/, `${what}, ${who}`);
    }
  }
  // Whether its author can write here could not be read: nobody can tell, so it is refused with both ways on, whatever else is open. Red before: with
  // nothing else open, or beside one that a teammate failed, it went through with no word.
  const failed4 = said('FAIL', 1, 'teammate', heads[4]), outsider4 = said('FAIL', 1, 'teammate', heads[4], 'NONE'), four = (...comments) => value => { value.comments[4].push(...comments); };
  const REFUSED = { status: 1, stderr: 'gh: Must have push access to view collaborator permission. (HTTP 403)' }, passed = { ...said('PASS', 2, 'example-builder'), author_association: 'OWNER' };
  const UNTOLD = new RegExp(`^#2 does not land now: whether the author of .* can write to this repository could not be read \\(GitHub answered (502|403)\\).* Run it again.* A PASS of ${heads[2].slice(0, 7)} by example-builder, written after the failed review, answers it as well\\. An approval`);
  for (const [what, state, change] of [['nothing else is open', {}], ['another waits for its review', { waiting: [4] }], ['another was failed', { ready: [2, 4] }, four(failed4)], ['our own review failed it too', {}, value => { value.comments[2].push({ ...said('FAIL', 2, 'example-builder'), author_association: 'OWNER' }); }], ['another was failed, its author not read either', { ready: [2, 4] }, four(outsider4)]]) {
    for (const right of [DOWN, REFUSED]) assert.match(merge(state, [outsider], right, change) || 'the merge went through', UNTOLD, what);
    if (!/our own/.test(what)) assert.equal(merge(state, [outsider, passed], DOWN, what.endsWith('either') ? four(failed4) : change), null, `${what}: our later PASS answers it, its author still not read`);
  }
  // That read decides nothing for one that could never board: red with the note of it left standing.
  assert.equal(merge({ ready: [2, 4] }, [], DOWN, value => { four(outsider4)(value); value.pulls.find(pull => pull.number === 4).draft = true; }), null, 'a draft beside it, its author not read');
  assert.equal(merge({ ready: [2, 4] }, [], DOWN, four(outsider4, { ...said('FAIL', 2, 'example-builder', heads[4]), author_association: 'OWNER' })), null, 'one we failed too beside it, its author not read');
  assert.equal(merge({ ready: [2, 4] }, [fail], undefined, value => { value.pulls.find(pull => pull.number === 2).draft = true; }), null, 'a draft is not ready, whoever failed it');
  // Beside one that a teammate failed, #2 has nothing to wait for: that one boards no train, and find names #2 alone too.
  assert.equal(merge({ ready: [2, 4] }, [], undefined, value => { value.comments[4].push(said('FAIL', 1, 'teammate', heads[4])); }), null, 'the other one failed');
  // It still waits where that one counts as ready after all, or something else is in the way.
  const beside = (state, comments, permission) => merge(state, [], permission, value => { value.comments[4].push(...comments); });
  for (const [name, expected, ...given] of [['the other one passed since', /^#4 is ready too/, { ready: [2, 4] }, [failed4, said('PASS', 2, 'teammate', heads[4])]], ['only an outsider failed it', /^#4 is ready too/, { ready: [2, 4] }, [outsider4]],
    ['who failed it could not be read', /^whether #2 may land alone could not be read \(whether #4 is ready too is not known: whether the author of .* answers it as well\), so this merge is refused\.$/, { ready: [2, 4] }, [outsider4], DOWN], ['a third one is ready', /^#6 is ready too/, { ready: [2, 4, 6] }, [failed4]], ['a train is open as well', /^train #50 is open/, { ready: [2, 4], trains: [FRONT] }, [failed4]]]) assert.match(beside(...given) || 'the merge went through', expected, name);
});

// PR 2125 review M1. Red before: a member skipped as "already on an open train" read as not ready, so the
// merge step let it through to the approval.
test('a member of an open train is refused at both steps, naming its train and the way out', t => {
  const f = fixture(t);
  const heads = { 2: bumpLane(f) };
  const aboard = { heads, trains: [{ pr: 50, branch: 'toolkit-train/one', members: [1, 2] }] };
  const REFUSED = /^#2 is aboard open train #50, so it lands with that train, not alone\. Land the train, or take #2 off it first: run node "[^"]+\/toolkit-merge-train\.cjs" eject --manifest <train #50's manifest> --branch toolkit-train\/one --pr 2 --reason <why>, alone, and follow its next step\./;
  for (const [what, state] of [['ready', { ready: [2, 4] }], ['not ready', { waiting: [2] }], ['carrying its own bump', { lone: [[2, green]] }]]) {
    assert.match(lone(f, facts(f, { ...aboard, ...state })).merge(SLUG, 2), REFUSED, what);
    assert.match(lone(f, facts(f, { ...aboard, ...state })).bump('main').refuse, REFUSED, what);
  }
  // With the login unknown no train reads as ours, yet the member still belongs to one.
  const unknown = facts(f, { ...aboard, ready: [2] });
  amend(unknown, value => { delete value.viewer; });
  assert.match(lone(f, unknown).merge(SLUG, 2), REFUSED);
});

const amend = (file, change) => { const value = JSON.parse(fs.readFileSync(file, 'utf8')); change(value); fs.writeFileSync(file, JSON.stringify(value)); return file; };
// The merge step through the finder's own gh reader: `answer(endpoint)` gives one read's answer (an object, or
// gh's own failure), or null for the facts file's.
function mergeThroughGh(f, live, number, answer, options = {}) {
  const gh = pagedGh(live);
  const run = (file, args) => {
    const endpoint = args.find(arg => arg === 'user' || arg.startsWith('repos/'));
    const given = answer(endpoint.replace('repos/example/repo/', ''));
    if (given) return given.status === undefined ? { status: 0, stdout: JSON.stringify(given), stderr: '' } : { stdout: '', ...given };
    const stdout = gh(args);
    return stdout === null ? { status: 1, stdout: '', stderr: 'gh: Not Found (HTTP 404)' } : { status: 0, stdout, stderr: '' };
  };
  const step = new LoneLanding({ cwd: f.repo, registryOptions: f.opts.registryOptions, facts: repository => new GitHubFacts(repository, { spawn: run }) });
  return options.bump ? step.bump('main') : step.merge(SLUG, number);
}
const DOWN = { status: 1, stderr: 'gh: Server Error (HTTP 502)' };
const LATE = { status: null, stdout: '', stderr: '', error: Object.assign(new Error('Toolkit ran out of its own time for reading GitHub'), { code: 'ETIMEDOUT' }) };
const LIMITED = { status: 1, stderr: 'gh: API rate limit exceeded for user ID 1. (HTTP 403)' };
const OLD = 'e'.repeat(40);

// PR 2125 review M2. Red before: each of these reads, when it failed, turned a ready pull request into an
// ordinary "not ready" skip, so the merge went on to the approval although #2 and #4 were both ready.
test('a read that fails or comes late never reads as not ready: the login, a task page and a carry compare refuse with the retry', t => {
  const f = fixture(t);
  const ready = () => facts(f, { ready: [2, 4] });
  // Round-1 Lows that land as rows, so whether each is ready is on its task page.
  const rows = () => amend(ready(), value => { for (const number of [2, 4]) value.comments[number][0].body = value.comments[number][0].body.replace('Lows: 0\nMediums: 0', 'Lows: 1\nMediums: 0\nFinding: L1 kind=real family=small then=row'); });
  const page = endpoint => { const task = /^issues\/(\d+)$/.exec(endpoint); return task && { number: Number(task[1]), body: `# DONE WHEN\n\n- [ ] **PR ${task[1] - 100} G2 L1 (real, then=row):** a small thing\n` }; };
  // A PASS at an earlier head of #2 or #4, so whether it stands is in GitHub's compare answer.
  const carried = number => amend(ready(), value => { value.comments[number][0].body = value.comments[number][0].body.replace(sha(number), OLD); });
  const compare = endpoint => endpoint.startsWith(`compare/${OLD}...`);
  const cases = [
    ['the signed-in login', ready, endpoint => endpoint === 'user', () => null],
    ['#2\'s task page', rows, endpoint => endpoint === 'issues/102', page],
    ['#4\'s task page', rows, endpoint => endpoint === 'issues/104', page],
    ['#2\'s carry compare', () => carried(2), compare, () => null],
    ['#4\'s carry compare', () => carried(4), compare, () => null],
  ];
  assert.match(mergeThroughGh(f, ready(), 2, () => null), /^#4 is ready too/, 'control');
  assert.match(mergeThroughGh(f, rows(), 2, page), /^#4 is ready too/, 'control with rows');
  for (const [what, live, hit, rest] of cases) {
    for (const [how, failure, said] of [['502', DOWN, /HTTP 502/], ['late', LATE, /ran out of its own time/], ['rate limit', LIMITED, /rate limit/]]) {
      const answer = mergeThroughGh(f, live(), 2, endpoint => (hit(endpoint) ? failure : rest(endpoint)));
      assert.match(answer, /^whether #2 may land alone could not be read \(.*\), so this merge is refused\. Retry it;/, `${what}, ${how}`);
      assert.match(answer, said, `${what}, ${how}`);
    }
  }
  // A read shared by two pull requests is asked once: its failure still counts for the second.
  const shared = amend(rows(), value => { for (const number of [2, 4]) value.pulls.find(pull => pull.number === number).body = value.pulls.find(pull => pull.number === number).body.replace(/Refs #\d+/, 'Refs #104'); value.pulls = value.pulls.filter(pull => pull.number !== 2).concat(value.pulls.filter(pull => pull.number === 2)); });
  assert.match(mergeThroughGh(f, shared, 2, endpoint => (endpoint === 'issues/104' ? DOWN : null)), /could not be read/);
  // The bump step answers alike.
  const heads = { 2: bumpLane(f) };
  assert.match(mergeThroughGh(f, facts(f, { heads, ready: [2, 4] }), 2, endpoint => (endpoint === 'user' ? DOWN : null), { bump: true }).refuse, /^whether #2 may land alone could not be read .*HTTP 502.*Retry it;/);
});

test('an answer GitHub gives the same way every time never blocks a lone landing: a list cut short, a missing page, a login it will not name', t => {
  const f = fixture(t);
  // #4's PASS is at an earlier head and GitHub lists only part of the commits since, on every try.
  const cut = amend(facts(f, { ready: [2, 4] }), value => { value.comments[4][0].body = value.comments[4][0].body.replace(sha(4), OLD); });
  const listed = { status: 0, stdout: JSON.stringify({ status: 'ahead', total_commits: 900, commits: [{ sha: sha(4), parents: [] }], files: [] }), stderr: '' };
  assert.equal(mergeThroughGh(f, cut, 2, endpoint => (endpoint.startsWith('compare/') ? listed : null)), null, 'a list cut short');
  assert.equal(mergeThroughGh(f, cut, 4, endpoint => (endpoint.startsWith('compare/') ? listed : null)), null, 'the same for its own merge, which keeps the approval flow');
  assert.equal(mergeThroughGh(f, cut, 2, () => null), null, 'a compare GitHub answers with 404');
  assert.equal(mergeThroughGh(f, facts(f, { ready: [2, 4] }), 2, endpoint => (endpoint === 'user' ? { status: 1, stderr: 'gh: Resource not accessible by integration (HTTP 403)' } : null)), null, 'an app token has no login');
  const rowsOn = amend(facts(f, { ready: [2, 4] }), value => { value.comments[4][0].body = value.comments[4][0].body.replace('Lows: 0\nMediums: 0', 'Lows: 1\nMediums: 0\nFinding: L1 kind=real family=small then=row'); });
  assert.equal(mergeThroughGh(f, rowsOn, 2, endpoint => (endpoint === 'issues/104' ? { status: 1, stderr: 'gh: This issue was deleted (HTTP 410)' } : null)), null, 'a deleted task page');
});

test('with the required checks\' workflow files unreadable here the merge is refused, naming the governance refresh', t => {
  const f = fixture(t);
  const governance = require('../scripts/toolkit-governance-state.cjs');
  const read = require('../scripts/toolkit-governance-binding.cjs').cacheFileFor(governance.userStateDirectory(f.opts.registryOptions), governance.readIdentity(f.repo).repository_id);
  amend(read, value => { value.commit = '0'.repeat(40); });
  assert.match(lone(f, facts(f, { ready: [2, 4] })).merge(SLUG, 2), /could not be read \(.*run refresh governance, then .*\), so this merge is refused/);
  assert.equal(lone(f, facts(f, { ready: [4], waiting: [2], changed: { 2: ['src/change.cjs'] } })).merge(SLUG, 2), null, 'one with no review yet keeps the approval flow');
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

// When GitHub refuses the one batched read, the merge hold reads one call at a time inside its own deadline. Red before: each pull request still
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
  // One a teammate failed is open, and its commit is not here, so nobody can say whether its work comes along.
  assert.match(lone(f, facts(f, { heads, ready: [2, 4], failed: [4] })).bump('main')?.refuse || 'the bump went ahead', /^#2 is not ready to land \(whether work of #4 would land with it is not known in this folder, and on #4 teammate failed it/);
  assert.match(lone(f, facts(f, { heads, waiting: [2], ready: [4], changed: { 2: ['docs/notes.md'] } })).bump('main').note, /^#2 boards no merge train: no review verdict/);
  assert.match(lone(f, facts(f, { heads, waiting: [2], ready: [4], changed: { 2: [VERSION_FILE] } })).bump('main').note, /^#2 boards no merge train: carries its own version bump/);
  assert.match(lone(f, facts(f, { ready: [4, 6] })).bump('main').note, /^No open pull request holds this branch's commits/);
  // Of two stacked pull requests this branch holds, it lands the upper one.
  f.write('f5.txt', 'five\n');
  f.git('add', '--all');
  f.git('commit', '--quiet', '-m', 'stacked');
  assert.match(lone(f, facts(f, { heads: { ...heads, 5: f.git('rev-parse', 'HEAD') }, ready: [2, 5] })).bump('main').refuse, /so #5 lands with a merge train/);
});

// PR 2125 review L2. Red before: a branch that lacked the pull request's newest commit matched none, so
// --next printed a note and bumped it although two were ready.
test('the bump stops when the branch is behind its pull request, matched by name', t => {
  const f = fixture(t);
  bumpLane(f);
  const BEHIND = /^this branch is behind pull request #2: it does not hold its head [0-9a-f]{12} on GitHub, so what lands was not checked\. Pull that branch \(pr-2\), then run this again\.$/;
  assert.match(lone(f, facts(f, { ready: [2, 4] })).bump('main').refuse, BEHIND);
  assert.match(lone(f, facts(f, { ready: [2] })).bump('main').refuse, BEHIND, 'the only ready one too');
  // A local branch of another name is matched by the branch it pulls from or pushes to.
  f.git('switch', '--quiet', '-c', 'landing-2');
  f.git('remote', 'add', 'elsewhere', f.repo);
  f.git('config', 'branch.landing-2.remote', 'elsewhere');
  f.git('config', 'branch.landing-2.merge', 'refs/heads/pr-2');
  f.git('config', 'remote.elsewhere.fetch', '+refs/heads/*:refs/remotes/elsewhere/*');
  f.git('update-ref', 'refs/remotes/elsewhere/pr-2', 'HEAD');
  assert.match(lone(f, facts(f, { ready: [2, 4] })).bump('main').refuse, BEHIND);
  // A checkout on no branch is matched by the pull request's last fetched branch.
  f.git('switch', '--quiet', '--detach');
  assert.match(lone(f, facts(f, { ready: [2, 4] })).bump('main').refuse, BEHIND);
  // A fork's branch of the same name is not this one, and a pull request below this one that moved on does not stop it.
  const fork = amend(facts(f, { ready: [2, 4] }), value => { value.pulls[0].head.repo.full_name = 'someone/repo'; });
  assert.match(lone(f, fork).bump('main').note, /^No open pull request holds/);
  f.git('switch', '--quiet', '-c', 'pr-5');
  f.write('f5.txt', 'five\n');
  f.git('add', '--all');
  f.git('commit', '--quiet', '-m', 'stacked');
  assert.equal(lone(f, facts(f, { heads: { 5: f.git('rev-parse', 'HEAD') }, ready: [5], waiting: [2], changed: { 2: ['src/change.cjs'] } })).bump('main'), null);
});

// PR 2125 G2 L7. Red on a02809d: with the newer commit already fetched and HEAD on no branch, or on one of another name
// with no upstream, nothing matched the pull request by name, so --next printed a note and bumped.
test('the bump stops when HEAD is inside an open pull request\'s newer head, whatever the branch is called', t => {
  const f = fixture(t);
  const before = f.branch('pr-2', { 'f2.txt': 'two\n' });
  f.git('switch', '--quiet', 'pr-2');
  f.write('f3.txt', 'three\n');
  f.git('add', '--all');
  f.git('commit', '--quiet', '-m', 'a newer commit');
  const heads = { 2: f.git('rev-parse', 'HEAD') };
  const bump = (extra = {}) => lone(f, facts(f, { heads, ready: [2], ...extra })).bump('main');
  const BEHIND = new RegExp(`^this branch is behind pull request #2: it does not hold its head ${heads[2].slice(0, 12)} on GitHub, so what lands was not checked\\. Pull that branch \\(pr-2\\), then run this again\\.$`);
  f.git('switch', '--quiet', '--detach', before);
  assert.match(bump().refuse, BEHIND, 'on no branch');
  f.git('switch', '--quiet', '-c', 'landing-2');
  assert.match(bump().refuse, BEHIND, 'on a branch of another name with no upstream');
  // The landing's own main merge on top of the older head, with main already merged into the newer one too.
  f.git('switch', '--quiet', 'main');
  f.write('main.txt', 'moved\n');
  f.git('add', '--all');
  f.git('commit', '--quiet', '-m', 'main moves on');
  f.git('switch', '--quiet', 'landing-2');
  f.git('merge', '--quiet', '--no-ff', '-m', 'Merge branch main', 'main');
  assert.match(bump().refuse, BEHIND, 'main merged on top of the older head');
  f.git('switch', '--quiet', '-C', 'newer', heads[2]);
  f.git('merge', '--quiet', '--no-ff', '-m', 'Merge branch main', 'main');
  heads[2] = f.git('rev-parse', 'HEAD');
  f.git('switch', '--quiet', 'landing-2');
  assert.match(bump().refuse, /^this branch is behind pull request #2: /, 'main merged on both');
  // Only main's own commits shared, or a fork's pull request: not this branch's.
  const fork = amend(facts(f, { heads, ready: [2] }), value => { value.pulls[0].head.repo.full_name = 'someone/repo'; });
  assert.match(lone(f, fork).bump('main').note, /^No open pull request holds/);
  f.git('switch', '--quiet', '-c', 'unrelated', 'main');
  f.write('f9.txt', 'nine\n');
  f.git('add', '--all');
  f.git('commit', '--quiet', '-m', 'unrelated work');
  assert.match(bump().note, /^No open pull request holds/);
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
  // PR 2125 review L1. Red before: it wrote nothing and named plain find, which boards the one held back too.
  const two = { heads: { 2: f.branch('pr-2', { 'f2.txt': 'two\n' }) }, ready: [2, 4] };
  const beside = find(two, '2');
  assert.equal(beside.written, true);
  assert.match(beside.next.join('\n'), /^#4 is ready too, so #2 does not land alone\. To land both as one train, run node "[^"]+" find --out <file>, alone, and follow its next step; if #4 is being held back, build this train, which holds only #2$/);
  const manifest = JSON.parse(fs.readFileSync(beside.out, 'utf8'));
  assert.deepEqual([manifest.members.map(member => member.pr), manifest.onto, manifest.join], [[2], undefined, undefined]);
  const boarded = train.run(['build', '--manifest', beside.out, '--branch', 'toolkit-train/named', '--main', 'main', '--live', facts(f, two), '--out', path.join(f.root, 'boarded.json')], f.repo, f.opts);
  assert.equal(boarded.ok, true, 'and that train builds while #4 is ready: ' + JSON.stringify(boarded.problems));
  assert.deepEqual(boarded.boarded.map(member => member.pr ?? member), [2]);
  assert.match(lone(f, facts(f, { ready: [2, 4] })).merge(SLUG, 2), /If #4 is being held back, run node "[^"]+" find --pr 2 --out <file> instead: it writes a train of only the pull requests it names\./);
  assert.match(find({ ready: [2], waiting: [4] }, '2').next.join('\n'), /^merge #2 alone at /);
  assert.equal(find({ ready: [2, 4] }, '2,4').written, true, 'both named board one train');
  assert.ok(fs.existsSync(path.join(f.root, 'found.json')));
});
