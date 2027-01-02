'use strict';

// Each place where a merge check that ran out of time, or a landing that goes first, lets something through, passes over a
// read or takes two things as the same (#1807 rows 220, 223, 224, 236 and 237), with inputs that meet its condition as
// coded and must still be stopped, asked about or named. A row is [what, the landing step's answer, how the release before
// answered, the state]: `same` where that is the same. The places of the owner's own question are in
// toolkit-late-train-breaks.test.cjs. SHOW=1 prints each answer; BEFORE=1, on a copy of that release, checks its column.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const reads = require('../scripts/toolkit-landing-reads.cjs');
const train = require('../scripts/toolkit-merge-train.cjs');
const { GitHubFacts, LandingSurvey } = require('../scripts/toolkit-merge-train-finder.cjs');
const { LoneLanding } = require('../scripts/toolkit-lone-landing.cjs');
const { userStateDirectory } = require('../scripts/toolkit-user-state.cjs');
const { fixture } = require('./support/merge-train-fixture.cjs');
const { besides, facts, pagedGh, running, sha } = require('./support/landing-facts.cjs');

const SLUG = 'example/repo';
const cleanups = [];
const f = fixture({ after: clean => cleanups.push(clean) });
test.after(() => { for (const clean of cleanups.reverse()) clean(); });
const commit = (files, message, from, ...parents) => {
  f.git('switch', '--quiet', '--detach', from);
  for (const [name, text] of Object.entries(files)) f.write(name, text);
  f.git('add', '--all');
  const tree = f.git('write-tree'), made = f.git('commit-tree', tree, '-p', from, ...parents.flatMap(parent => ['-p', parent]), '-m', message);
  f.git('reset', '--quiet', '--hard', made);
  f.git('switch', '--quiet', 'main');
  return made;
};
const OLD = f.main, BUMP = { 'repo/scripts/bump-version.cjs': '' }, NOTE = { 'repo/docs/changelog.d/pr-4.md': '### Fixed\n\n- A change.\n' };
const MAIN = commit({ 'newer.txt': 'newer\n', ...BUMP }, 'newer', OLD);
f.git('switch', '--quiet', 'main');
f.git('merge', '--quiet', '--ff-only', MAIN);
f.git('update-ref', 'refs/remotes/origin/main', MAIN);
const ON = besides(f.repo, MAIN, [2, 4, 6]), BEHIND = besides(f.repo, OLD, [2, 4, 6]);
const NOTED = commit(NOTE, 'work', MAIN), CAUGHT_UP = commit(NOTE, 'Merge main', OLD, MAIN), UNRELEASED = commit({ 'repo/docs/CHANGELOG.md': '# Changelog\n\n## Unreleased\n\n### Fixed\n\n- A change.\n\n## 1.0.0\n\n- First.\n' }, 'work', MAIN);
const BOARDED = commit({ 'b.txt': 'b\n' }, `Merge train: board #1 at ${'1'.repeat(12)}`, MAIN), NEWEST = commit({ 'n.txt': 'n\n' }, 'newest', MAIN);

const SMALL = args => /own: pullRequest/.test(args.at(-1));
// A whole read never fits, and a small one always does.
const WHOLE_LATE = args => (SMALL(args) || args[1] !== 'graphql' ? 1 : 1000);
function slowGh(live, { budget = 100, cost = () => 0, fails = () => false } = {}) {
  const gh = pagedGh(live);
  let left = budget;
  return (file, args) => {
    left -= cost(args);
    if (left < 0) return { status: null, stdout: '', stderr: '', error: Object.assign(new Error('spawnSync gh ETIMEDOUT'), { code: 'ETIMEDOUT' }) };
    const stdout = fails(args) ? null : gh(args);
    return stdout === null ? { status: 1, stdout: '', stderr: 'gh: Server Error (HTTP 502)' } : { status: stdout.includes('"errors":[') ? 1 : 0, stdout, stderr: '' };
  };
}
const folder = () => path.join(userStateDirectory(f.opts.registryOptions), 'merge-train');
const forget = () => fs.rmSync(folder(), { recursive: true, force: true });
// The merge step for #`pr` as the hook asks it.
function step(live, { pr = 2, head, deadline, ...slow } = {}) {
  const { registryOptions } = f.opts, landing = { repository: SLUG, pr, head };
  return new LoneLanding({ cwd: f.repo, registryOptions, deadline, landing, facts: (repository, own) => new GitHubFacts(repository, { batch: true, keepIn: registryOptions, landing, own, spawn: slowGh(live, slow) }) }).merge(SLUG, pr) ?? 'it goes';
}
const state = ({ edit, ...given }) => {
  const live = facts(f, { heads: ON, main_head: MAIN, ...given });
  if (edit) { const value = JSON.parse(fs.readFileSync(live, 'utf8')); edit(value); fs.writeFileSync(live, JSON.stringify(value)); }
  return live;
};
const pullOf = (value, number) => value.pulls.find(pull => pull.number === number);
const LATE = { cost: () => 1000 }, OUT_OF_TIME = /ran out of its own time for reading GitHub\), so this merge is refused/, AGAIN = /ran out of its own time.*Retry it; run the same merge again/;

// find read #2 as landing alone beside #6, whose checks run, a try was late, then `edit` happened.
function afterFind(edit, slow = { cost: WHOLE_LATE }) {
  const given = { ready: [2, 6], waiting: [4], changed: { 4: ['src/change.cjs'] } };
  const before = value => Object.assign(value.checks[ON[6]][0], running[0], { conclusion: null });
  new LandingSurvey(f.repo, { facts: new GitHubFacts(SLUG, { batch: true, spawn: slowGh(state({ ...given, edit: before })) }), maxMembers: 9, registryOptions: f.opts.registryOptions }).keepAlone?.({ pr: 2, head: ON[2] });
  step(state({ ...given, edit: before }), { head: ON[2], ...LATE });
  return step(state({ ...given, edit: value => { before(value); edit(value); } }), { head: ON[2], ...slow });
}
const chat = { body: 'Thanks.', user: { login: 'example-builder' }, author_association: 'OWNER', created_at: '2026-12-02T00:00:00Z' };
const failedNow = value => ({ ...value.comments[2][0], body: value.comments[2][0].body.replace('PASS', 'FAIL'), created_at: '2026-12-01T00:00:00Z' });
const garbled = () => { for (const name of fs.readdirSync(path.join(folder(), 'landing-questions'))) fs.writeFileSync(path.join(folder(), 'landing-questions', name), '{'); };
const TWICE = /twice in a row/;
// Another account failed #4, which stands beside #2, so what it holds is asked of git last.
const failedBeside = (more = {}) => state({ ready: [2, 4, ...(more.also || [])], failed: [4], heads: { ...BEHIND }, ...more.state });
const found = (live, ...args) => { const said = train.run(['find', '--live', live, '--out', path.join(f.root, 'found.json'), ...args], f.repo, f.opts); return [...said.next, ...said.skipped, said.written ? 'a manifest is written' : ''].join('\n'); };
const trainOf = (number, members, head) => value => { value.pulls.push({ ...value.pulls[0], number, head: { ...value.pulls[0].head, sha: head || sha(number), ref: 'toolkit-train/one' }, body: `## Merge train\n\n| Member | Reviewed head | Tier | Review |\n|---|---|---|---|\n${members.map(pr => `| #${pr} | \`${sha(pr)}\` | NORMAL | x |\n`).join('')}` }); };
const FIRST = /^#4 is ready too, holds the newest main and needs no version bump, so it goes first, alone, and #2 after it/;
const TOGETHER = /is ready too, so #\d lands with a merge train, not alone \(TRAIN_NEW\)/, SAME = /at the very same commit, so merging one lands both/;
const tick = (t, ms) => t.mock.timers.enable({ apis: ['Date'], now: Date.now() + ms });

const PLACES = {
  'find\'s answer stands in for the read of every other pull request (toolkit-lone-landing.cjs #small)': [
    ['its own PASS was edited into a FAIL', /#2 is not as find read it \(its newest verdict for .* is FAIL/, OUT_OF_TIME, () => afterFind(value => { value.comments[2] = [failedNow(value)]; })],
    ['a FAIL stands behind a comment that says nothing', /#2 is not as find read it \(its newest verdict/, OUT_OF_TIME, () => afterFind(value => { value.comments[2].push(failedNow(value), chat); })],
    ['its checks went red', /#2 is not as find read it \(/, OUT_OF_TIME, () => afterFind(value => { value.checks[ON[2]] = [{ ...value.checks[ON[2]][0], conclusion: 'failure' }]; })],
    ['an open train carries it now', /#2 is aboard open train #50/, OUT_OF_TIME, () => afterFind(trainOf(50, [2]))],
    ['a second one was opened as another one closed', AGAIN, OUT_OF_TIME, () => afterFind(value => { value.pulls = value.pulls.filter(pull => pull.number !== 4); value.pulls.push({ ...value.pulls[0], number: 9, head: { ...value.pulls[0].head, sha: sha(9), ref: 'pr-9' } }); })],
    ['the small read fails', AGAIN, OUT_OF_TIME, () => afterFind(() => {}, { cost: WHOLE_LATE, fails: SMALL })],
  ],
  'nothing changed since (toolkit-merge-train-finder.cjs changedSince)': [
    ['another one has a new commit, at the same time as before', AGAIN, OUT_OF_TIME, () => afterFind(value => { pullOf(value, 4).head.sha = sha(44); })],
    ['another one was made ready for review', AGAIN, OUT_OF_TIME, () => afterFind(value => { pullOf(value, 4).updated_at = '2026-12-02T00:00:00Z'; })],
    ['the checks of the one that waited for them passed', AGAIN, OUT_OF_TIME, () => afterFind(value => { Object.assign(value.checks[ON[6]][0], { status: 'completed', conclusion: 'success' }); })],
    ['main moved', /the default branch moved since find read it/, OUT_OF_TIME, () => afterFind(value => { value.main_head = sha(77); })],
  ],
  'a train\'s own description ends the check (toolkit-lone-landing.cjs #boards)': [
    ['its commits board members and its description names none', TOGETHER, 'same', () => step(state({ ready: [2, 4], heads: { ...BEHIND, 2: BOARDED }, main_head: NEWEST }), { head: BOARDED })],
    ['the same, and it is aboard an open train itself', /#2 is aboard open train #50/, 'same', () => step(state({ ready: [2], heads: { 2: BOARDED }, edit: trainOf(50, [2]) }), { head: BOARDED })],
    ['the same, beside an open train', /train #50 is open/, 'same', () => step(state({ ready: [2], heads: { 2: BOARDED }, edit: trainOf(50, [1]) }), { head: BOARDED })],
    ['the small read fails', TOGETHER, 'same', () => step(state({ ready: [2, 4], heads: { ...BEHIND, 2: BOARDED }, main_head: NEWEST }), { head: BOARDED, fails: SMALL })],
  ],
  'a late try counts as the one before (toolkit-landing-reads.cjs LateTries)': [
    ['the one before was of another head', TWICE, OUT_OF_TIME, () => { step(state({ ready: [2] }), { head: sha(99), ...LATE }); return step(state({ ready: [2] }), { head: ON[2], ...LATE }); }, 'not'],
    ['a try between them read all of it', TWICE, OUT_OF_TIME, () => { const live = state({ ready: [2] }); step(live, { head: ON[2], ...LATE }); step(live, { head: ON[2] }); return step(live, { head: ON[2], ...LATE }); }, 'not'],
    ['the one before was of another pull request at that commit', TWICE, OUT_OF_TIME, () => { const live = state({ ready: [2, 4], heads: { 2: ON[2], 4: ON[2] } }); step(live, { pr: 4, head: ON[2], ...LATE }); return step(live, { head: ON[2], ...LATE }); }, 'not'],
    ['its note could not be read', TWICE, OUT_OF_TIME, () => { const live = state({ ready: [2] }); step(live, { head: ON[2], ...LATE }); if (fs.existsSync(path.join(folder(), 'landing-questions'))) garbled(); return step(live, { head: ON[2], ...LATE }); }, 'not'],
  ],
  'one that can merge as it is goes first (toolkit-merge-train-finder.cjs asItIs)': [
    ['its note is under Unreleased in the changelog', TOGETHER, 'same', () => step(state({ ready: [2, 4], heads: { 2: UNRELEASED, 4: BEHIND[4] } }), { head: UNRELEASED })],
    ['it holds main by a merge, and brings a note', TOGETHER, 'same', () => step(state({ ready: [2, 4], heads: { 2: CAUGHT_UP, 4: BEHIND[4] } }), { head: CAUGHT_UP })],
    ['it is built on the other one', FIRST, TOGETHER, () => { const on = commit({ 'x.txt': 'x\n' }, 'work', ON[4]); return step(state({ ready: [2, 4], heads: { 2: on, 4: ON[4] } }), { head: on }); }],
    ['the other one was merged into it by hand', FIRST, TOGETHER, () => { const on = commit({ 'f4.txt': 'change 4\n' }, 'Merge', ON[2], ON[4]); return step(state({ ready: [2, 4], heads: { 2: on, 4: ON[4] } }), { head: on }); }],
    ['it holds what the other one was before a rebase', TOGETHER, 'same', () => { const on = commit({ 'f4.txt': 'change 4\n', 'x.txt': 'x\n' }, 'work', MAIN); return step(state({ ready: [2, 4], heads: { 2: on, 4: ON[4] } }), { head: on }); }],
    ['the commit of the other one is not in this folder', TOGETHER, 'same', () => step(state({ ready: [2, 4], heads: { 2: ON[2], 4: sha(4) } }), { head: ON[2] })],
    ['two behind it, and it is not ready itself', TOGETHER, 'same', () => step(state({ ready: [2, 4], waiting: [6], heads: { ...BEHIND, 6: ON[6] } }), { head: BEHIND[2] })],
    ['whether the other one is ready could not be read', /whether #4 is ready too is not known/, 'same', () => step(state({ ready: [2, 4], edit: value => { delete value.comments[4]; pullOf(value, 4).user = { login: 'example-builder' }; value.comments[4] = [{ body: `Toolkit-G2: FAIL ${ON[4]} tier=NORMAL\nLows: 0\nMediums: 1`, user: { login: 'nobody-knows' }, author_association: 'NONE', created_at: '2026-11-30T00:02:00Z' }, { ...value.comments[2][0], body: value.comments[2][0].body.replaceAll(ON[2], ON[4]) }]; } }), { head: ON[2] })],
  ],
  'two at the very same commit board no train (toolkit-merge-train-finder.cjs sameCommit)': [
    ['three of them', SAME, TOGETHER, () => step(state({ ready: [2, 4, 6], heads: { 2: NOTED, 4: NOTED, 6: NOTED } }), { pr: 6, head: NOTED })],
    ['a third one is ready and could go first', SAME, TOGETHER, () => step(state({ ready: [2, 4, 6], heads: { 2: BEHIND[2], 4: ON[4], 6: BEHIND[2] } }), { head: BEHIND[2] })],
    ['the other one is on an open train', /train #50 is open/, 'same', () => step(state({ ready: [2, 4], heads: { 2: NOTED, 4: NOTED }, edit: trainOf(50, [4]) }), { head: NOTED })],
    ['find names one of them alone', SAME, /train of only the named one|does not land alone/, () => found(state({ ready: [2, 4], heads: { 2: NOTED, 4: NOTED } }), '--pr', '2')],
  ],
  'the time ended on whether a failed one may come along (toolkit-merge-train-finder.cjs #mayComeAlong)': [
    ['before git was asked', AGAIN, /#4 is ready too/, () => step(failedBeside(), { head: BEHIND[2], deadline: performance.now() + 500 })],
    ['a third one that is ready stands behind it', AGAIN, /#4 is ready too/, () => step(failedBeside({ also: [6] }), { head: BEHIND[2], deadline: performance.now() + 500 })],
    ['git lacks its commit, with time left', /#4 is ready too/, 'same', () => step(failedBeside({ state: { heads: { ...BEHIND, 4: sha(4) } } }), { head: BEHIND[2] })],
    ['the two hold one commit', SAME, /#4 is ready too/, () => step(failedBeside({ state: { heads: { 2: BEHIND[2], 4: BEHIND[2] } } }), { head: BEHIND[2] })],
  ],
  'find writes no train beside the one that goes first (toolkit-merge-train-finder.cjs landingStep)': [
    ['the named one is behind, and the other could go first', /#4 is ready too, so #2 does not land alone\. To land both, run /, /To land both as one train/, () => found(state({ ready: [2, 4], heads: { 2: BEHIND[2], 4: ON[4] } }), '--pr', '2')],
    ['two behind it: they are told to come after', /^merge #4 alone at .*run find again for #2, #6 once it landed/, /a manifest is written/, () => found(state({ ready: [2, 4, 6], heads: { ...BEHIND, 4: ON[4] } }))],
    ['main\'s checks run', /^(?!merge #)[^]*a manifest is written$/, 'same', () => found(state({ ready: [2, 4], main: running }))],
    ['another one is landing', /#3 is landing alone/, 'same', () => found(state({ ready: [2, 4], lone: [[3, running]] }))],
  ],
};

for (const [place, rows] of Object.entries(PLACES)) {
  test(place, async t => {
    for (const [what, want, before, answer, not] of rows) await t.test(what, () => {
      forget();
      const said = answer();
      if (process.env.SHOW) { console.log(`${what} | ${said.slice(0, 190).replaceAll('\n', ' / ')}`); return; }
      if (process.env.BEFORE) assert.match(said, before === 'same' ? want : before);
      else if (not) assert.doesNotMatch(said, want);
      else assert.match(said, want);
    });
  });
}

test('a damaged answer of the finder is none', () => {
  const kept = new reads.KeptReads(f.opts.registryOptions), landing = { repository: SLUG, pr: 2, head: ON[2] };
  for (const others of [undefined, 'x', [null], [{ number: 4 }]]) { kept.keepAlone(landing, { began: Date.now(), main: MAIN, others }); assert.equal(kept.alone(landing), null); }
});

test('the finder\'s answer is not used once it is older than ten minutes', t => {
  forget();
  const live = state({ ready: [2] }), { registryOptions } = f.opts, landing = { repository: SLUG, pr: 2, head: ON[2] };
  new LandingSurvey(f.repo, { facts: new GitHubFacts(SLUG, { batch: true, spawn: slowGh(live) }), maxMembers: 9, registryOptions }).keepAlone(landing);
  step(live, { head: ON[2], ...LATE });
  tick(t, 11 * 60000);
  assert.match(step(live, { head: ON[2], cost: WHOLE_LATE }), AGAIN);
  assert.equal(new reads.KeptReads(registryOptions).alone(landing), null);
});
