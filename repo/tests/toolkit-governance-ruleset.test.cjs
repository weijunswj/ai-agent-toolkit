'use strict';

// The no-force-push branch ruleset check: which rulesets count, how `gh api` answers map to
// present, missing, not-enforceable (GitHub Free private repository) and unverified, and that a
// non-GitHub repository is not applicable. Closure rows NF-01 to NF-07.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const ruleset = require(path.join(__dirname, '..', 'scripts', 'toolkit-governance-ruleset.cjs'));
const { ghOwnRulesetWriter, protectionRulesetBody } = require(path.join(__dirname, '..', 'scripts', 'toolkit-governance-protection.cjs'));
const { oldShape, rulesetGitHub } = require('./support/ruleset-github.cjs');
const { run, reply, askAgain, fakeGitHub, governedSince, OWN_SQAG_RULES } = require('./support/governance-summary-fixture.cjs');

// Written out, not read from the module: GitHub matches with fnmatch and FNM_PATHNAME, so only the form
// ending in /**/* leaves out a real Dependabot branch such as dependabot/npm_and_yarn/lib-1.2.
const DEPENDABOT = 'refs/heads/dependabot/**/*';

function protectedRuleset(overrides = {}) {
  return {
    id: 1, enforcement: 'active', target: 'branch',
    conditions: { ref_name: { include: ['~ALL'], exclude: [DEPENDABOT] } },
    rules: [{ type: 'deletion' }, { type: 'non_fast_forward' }],
    bypass_actors: [],
    ...overrides,
  };
}

function repoWithRemote(t, remote) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-governance-ruleset-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, '.git'));
  fs.writeFileSync(path.join(root, '.git', 'config'), `[remote "origin"]\n\turl = ${remote}\n`);
  return root;
}

// A spawnSync stand-in answering `gh api <endpoint>` from a table.
function fakeGh(answers, calls = []) {
  return (command, args) => {
    calls.push(args.join(' '));
    const endpoint = args[1];
    const answer = Object.entries(answers).find(([prefix]) => endpoint.startsWith(prefix));
    if (!answer) return { status: 1, stdout: '', stderr: 'gh: Not Found (HTTP 404)' };
    return typeof answer[1] === 'function' ? answer[1]() : { status: 0, stdout: JSON.stringify(answer[1]), stderr: '' };
  };
}

test('NF-01: only an active all-branch non_fast_forward ruleset counts', () => {
  assert.equal(ruleset.rulesetVerdict([protectedRuleset()], []).status, 'present');
  assert.equal(ruleset.rulesetVerdict([protectedRuleset()], []).bypass, 'none');
  for (const broken of [
    { enforcement: 'disabled' },
    { enforcement: 'evaluate' },
    { target: 'tag' },
    { conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } } },
    { conditions: { ref_name: { include: ['~ALL'], exclude: ['refs/heads/scratch/*'] } } },
    { conditions: { ref_name: { include: ['~ALL'], exclude: [DEPENDABOT, 'refs/heads/scratch/*'] } } },
    { conditions: { ref_name: { include: ['~ALL'], exclude: ['refs/heads/dependabot/**'] } } },
    { rules: [{ type: 'deletion' }] },
  ]) assert.equal(ruleset.rulesetVerdict([protectedRuleset(broken)], []).status, 'missing', JSON.stringify(broken));
  assert.equal(ruleset.rulesetVerdict([], []).status, 'missing');
  assert.equal(ruleset.rulesetVerdict([protectedRuleset({ bypass_actors: [{ actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'always' }] })], []).bypass, 'allowed');
  const { bypass_actors: _hidden, ...noBypassField } = protectedRuleset();
  assert.equal(ruleset.rulesetVerdict([noBypassField], []).bypass, 'not-visible');
});

test('NF-02: the gh reader lists branch rulesets, then reads each by id', () => {
  const calls = [];
  const spawn = fakeGh({
    'repos/example-owner/example-repo/rulesets?': [{ id: 11 }, { id: 12 }],
    'repos/example-owner/example-repo/rulesets/11': protectedRuleset({ id: 11, target: 'tag' }),
    'repos/example-owner/example-repo/rulesets/12': protectedRuleset({ id: 12 }),
    'repos/example-owner/example-repo/rules/branches/': [],
  }, calls);
  const read = ruleset.ghRulesetReader('example-owner/example-repo', { spawn });
  assert.equal(read.ok, true);
  assert.equal(ruleset.rulesetVerdict(read.rulesets, read.dependabotRules).status, 'present');
  assert.match(calls[0], /^api repos\/example-owner\/example-repo\/rulesets\?includes_parents=true&targets=branch&per_page=100$/);
  assert.equal(calls[3], 'api repos/example-owner/example-repo/rules/branches/dependabot/npm_and_yarn/example-package-1.2.3?per_page=100', 'then the rules for a branch named as Dependabot names its own');
  assert.equal(calls.length, 4);
  assert.deepEqual(read.dependabotRules, []);
});

test('NF-03: GitHub Free private repositories are not enforceable; other failures are unverified', (t) => {
  const root = repoWithRemote(t, 'https://github.com/example-owner/example-repo.git');
  const plan = () => ({ status: 1, stdout: '{"message":"Upgrade to GitHub Pro or make this repository public to enable this feature."}', stderr: 'gh: Upgrade to GitHub Pro or make this repository public to enable this feature. (HTTP 403)' });
  const viaGh = (spawn) => ruleset.noForcePushRuleset(root, { reader: (slug) => ruleset.ghRulesetReader(slug, { spawn }) });
  assert.deepEqual({ ...viaGh(fakeGh({ 'repos/': plan })) }, { status: 'not-enforceable', reason: 'plan-has-no-rulesets', bypass: null });
  const refused = viaGh(fakeGh({ 'repos/': () => ({ status: 1, stdout: '', stderr: 'gh: Resource not accessible (HTTP 403)' }) }));
  assert.deepEqual([refused.status, refused.reason], ['unverified', 'forbidden'], 'a 403 that is not about the plan is a refusal for this account');
  assert.equal(viaGh(fakeGh({ 'repos/': () => ({ status: 1, stdout: '', stderr: 'gh: API rate limit exceeded (HTTP 403)' }) })).reason, 'gh-request-failed', 'a rate limit passes');
  assert.equal(viaGh(fakeGh({})).reason, 'repository-not-visible');
  assert.equal(viaGh(() => { throw new Error('ENOENT'); }).reason, 'gh-unavailable');
  assert.equal(viaGh(fakeGh({ 'repos/': () => ({ status: 0, stdout: 'not json', stderr: '' }) })).reason, 'gh-output-invalid');
  assert.equal(ruleset.noForcePushRuleset(root, { reader: () => { throw new Error('boom'); } }).status, 'unverified');
  assert.equal(ruleset.noForcePushRuleset(root, { reader: () => ({ ok: true, dependabotRules: [], rulesets: [] }) }).status, 'missing');
});

test('NF-04: repositories not on github.com are not applicable and GitHub is never asked', (t) => {
  for (const remote of ['https://gitlab.com/group/sub/project.git', 'git@bitbucket.org:team/repo.git', 'https://github.com/only-one-segment']) {
    const root = repoWithRemote(t, remote);
    let asked = false;
    const result = ruleset.noForcePushRuleset(root, { reader: () => { asked = true; return { ok: true, dependabotRules: [], rulesets: [] }; } });
    assert.equal(result.status, 'not-applicable', remote);
    assert.equal(asked, false);
  }
});

// Dependabot force-pushes its own branches to rebase or recreate its pull requests, so a ruleset over
// every branch stopped each update ("branch is protected", 15 December 2026).
test('NF-05: the ruleset Toolkit adds leaves out exactly Dependabot\'s branches, and the check accepts what it adds', () => {
  const body = ruleset.noForcePushRulesetBody();
  assert.deepEqual(body.conditions.ref_name, { include: ['~ALL'], exclude: [DEPENDABOT] });
  assert.deepEqual([body.enforcement, body.bypass_actors, body.rules], ['active', [], [{ type: 'non_fast_forward' }]], 'nothing else is loosened');
  assert.deepEqual({ ...ruleset.rulesetVerdict([body], []) }, { status: 'present', reason: null, bypass: 'none', blocked_by: [] });
});

test('NF-06: a ruleset with the old shape is to repair, even beside the new one, and says whose it is', () => {
  const current = { ...ruleset.noForcePushRulesetBody(), id: 9, source_type: 'Repository' };
  const own = oldShape({ id: 6, name: 'protect all branches' });
  const cases = [
    ['Toolkit\'s own', [oldShape()], [{ id: 5, name: 'Toolkit: no force pushes', toolkit: true }]],
    ['the repository\'s own', [own], [{ id: 6, name: 'protect all branches', toolkit: false }]],
    ['one beside the new shape', [current, own], [{ id: 6, name: 'protect all branches', toolkit: false }]],
    ['both', [oldShape(), own], [{ id: 5, name: 'Toolkit: no force pushes', toolkit: true }, { id: 6, name: 'protect all branches', toolkit: false }]],
  ];
  for (const [label, rulesets, old] of cases) {
    const verdict = ruleset.rulesetVerdict(rulesets, []);
    assert.equal(verdict.status, 'old-shape', label);
    assert.deepEqual(verdict.old.map(entry => ({ ...entry })), old, label);
  }
  // This repository cannot change an organisation's ruleset, so one never counts as a repair here.
  assert.equal(ruleset.rulesetVerdict([oldShape({ source_type: 'Organization' })], []).status, 'missing');
  for (const [label, changes] of [['off', { enforcement: 'disabled' }], ['tags', { target: 'tag' }], ['no force-push rule', { rules: [{ type: 'deletion' }] }]]) {
    assert.equal(ruleset.rulesetVerdict([current, oldShape(changes)], []).status, 'present', label);
  }
});

// The check read `present` while another ruleset still stopped Dependabot: an organisation's ruleset of
// the old shape, or the repository's own every-branch ruleset that leaves out other branches.
test('NF-08: every other ruleset that still blocks force pushes on Dependabot\'s branches is named, from GitHub\'s rules for such a branch', (t) => {
  const current = { ...ruleset.noForcePushRulesetBody(), id: 9, source_type: 'Repository' };
  const organisation = oldShape({ id: 20, name: 'org force pushes', source_type: 'Organization', source: 'example-org' });
  const scratch = oldShape({ id: 21, name: 'protect all but scratch', conditions: { ref_name: { include: ['~ALL'], exclude: ['refs/heads/scratch/*'] } } });
  const rule = (id, type = 'non_fast_forward', sourceType = 'Repository', source = 'example-owner/example-repo') => ({ type, ruleset_source_type: sourceType, ruleset_source: source, ruleset_id: id });
  const orgRules = [rule(20, 'deletion', 'Organization', 'example-org'), rule(20, 'non_fast_forward', 'Organization', 'example-org')];
  const present = ruleset.rulesetVerdict([current, organisation, scratch], [...orgRules, rule(21), rule(21, 'deletion')]);
  assert.equal(present.status, 'present', 'Toolkit\'s own ruleset still counts');
  assert.deepEqual(present.blocked_by.map(entry => ({ ...entry })), [
    { id: 20, name: 'org force pushes', source_type: 'Organization', source: 'example-org' },
    { id: 21, name: 'protect all but scratch', source_type: 'Repository', source: 'example-owner/example-repo' },
  ]);
  assert.deepEqual(present.blocked_by.map(ruleset.blockerName), ['the "org force pushes" ruleset of the example-org organisation', 'the "protect all but scratch" ruleset']);
  // One Toolkit repairs is named once, as the repair; one GitHub names but the list does not is named by id.
  const repairing = ruleset.rulesetVerdict([oldShape(), organisation], [rule(5), ...orgRules, rule(33)]);
  assert.equal(repairing.status, 'old-shape');
  assert.deepEqual(repairing.blocked_by.map(entry => entry.id), [20, 33]);
  assert.equal(ruleset.blockerName(repairing.blocked_by[1]), 'ruleset 33');
  assert.deepEqual(ruleset.rulesetVerdict([organisation], orgRules).blocked_by.map(entry => entry.id), [20], 'named while Toolkit\'s own is missing too');
  assert.deepEqual(ruleset.rulesetVerdict([current], [rule(9, 'deletion')]).blocked_by, [], 'only a rule that blocks force pushes counts');
  // Without GitHub's rules for that branch the check cannot say, so it never reads present.
  assert.deepEqual({ ...ruleset.rulesetVerdict([current]) }, { status: 'unverified', reason: 'dependabot-branch-rules-unread', bypass: null });
  const root = repoWithRemote(t, 'https://github.com/example-owner/example-repo.git');
  const spawn = fakeGh({ 'repos/example-owner/example-repo/rulesets?': [{ id: 9 }], 'repos/example-owner/example-repo/rulesets/9': current });
  const unread = ruleset.noForcePushRuleset(root, { reader: slug => ruleset.ghRulesetReader(slug, { spawn }) });
  assert.deepEqual([unread.status, unread.reason], ['unverified', 'repository-not-visible']);
  const github = rulesetGitHub([current, scratch]);
  assert.deepEqual(ruleset.noForcePushRuleset(root, { reader: github.reader }).blocked_by.map(entry => entry.name), ['protect all but scratch'], 'through the gh reader');
});

test('NF-07: the repair writes only the branch conditions of the shown ruleset and reads every other part back unchanged', () => {
  const slug = 'example-owner/example-repo';
  const github = rulesetGitHub([oldShape({ rules: [{ type: 'deletion' }, { type: 'non_fast_forward' }] })]);
  const before = structuredClone(github.rulesets[0]);
  assert.deepEqual(github.exclusionWriter(slug, { id: 5, name: before.name }), { ok: true });
  assert.deepEqual(github.writes, [['PUT', `repos/${slug}/rulesets/5`, { conditions: { ref_name: { exclude: [DEPENDABOT], include: ['~ALL'] } } }]]);
  assert.deepEqual(github.rulesets[0], { ...before, conditions: { ref_name: { exclude: [DEPENDABOT], include: ['~ALL'] } } });
  assert.equal(ruleset.rulesetVerdict(github.rulesets, []).status, 'present');
});

test('NF-07: the repair refuses a ruleset that changed since it was shown, and never says done on a read-back that differs', () => {
  const slug = 'example-owner/example-repo', shown = { id: 5, name: ruleset.RULESET_NAME };
  const changed = [
    ['renamed', oldShape({ name: 'something else' })],
    ['turned off', oldShape({ enforcement: 'disabled' })],
    ['already repaired', oldShape({ conditions: { ref_name: { include: ['~ALL'], exclude: [DEPENDABOT] } } })],
    ['other branches left out', oldShape({ conditions: { ref_name: { include: ['~ALL'], exclude: ['refs/heads/scratch/*'] } } })],
    ['an organisation\'s', oldShape({ source_type: 'Organization' })],
  ];
  for (const [label, held] of changed) {
    const github = rulesetGitHub([held]);
    assert.deepEqual(github.exclusionWriter(slug, shown), { ok: false, reason: 'ruleset-changed' }, label);
    assert.deepEqual(github.writes, [], `${label}: nothing written`);
  }
  const differs = [
    ['not applied', held => { held.conditions = { ref_name: { include: ['~ALL'], exclude: [] } }; }],
    ['turned off', held => { held.enforcement = 'disabled'; }],
    ['rules lost', held => { held.rules = []; }],
    ['a bypass appeared', held => { held.bypass_actors = [{ actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'always' }]; }],
    ['fewer branches', held => { held.conditions.ref_name.include = ['~DEFAULT_BRANCH']; }],
  ];
  for (const [label, onWrite] of differs) assert.deepEqual(rulesetGitHub([oldShape()], { onWrite }).exclusionWriter(slug, shown), { ok: false, reason: 'not-read-back' }, label);
  assert.deepEqual(rulesetGitHub([oldShape()], { refuse: { PUT: 'gh: Must have admin rights (HTTP 403)' } }).exclusionWriter(slug, shown), { ok: false, reason: 'forbidden' });
  assert.deepEqual(rulesetGitHub([]).exclusionWriter(slug, shown), { ok: false, reason: 'repository-not-visible', untouched: true }, 'it could not be read, so nothing was sent');
});

// ---- the governance summary's one yes ----------------------------------------------------------
// Dependabot could not rebase its own pull requests in any governed repository, because the ruleset that
// blocks force pushes covered its branches too. A governed repository with that older ruleset shows it as
// drift and one yes repairs it, the repository's own only as named in the question.
test('a ruleset that stops Dependabot shows as drift, and one yes leaves its branches out: Toolkit\'s own and the repository\'s own, each named', async t => {
  const ctx = governedSince(t);
  fakeGitHub(ctx, { squash: false });
  const github = rulesetGitHub([oldShape(), oldShape({ id: 6, name: 'protect all branches' })]);
  ctx.cli = { ...ctx.cli, rulesetReader: github.reader, rulesetCreator: github.creator, dependabotExclusionWriter: github.exclusionWriter };
  const shown = await run(ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err);
  for (const { name } of github.rulesets) assert.ok(shown.out.includes(`\n- Drift: the "${name}" ruleset stops Dependabot updating its own pull requests\n`), shown.out);
  const question = shown.out.slice(shown.out.indexOf('**Question: Fix the drifted GitHub settings?**'));
  assert.ok(question.includes('leaves Dependabot\'s own branches out of the "Toolkit: no force pushes" ruleset'), question);
  assert.ok(question.includes('leaves Dependabot\'s own branches out of the repository\'s own "protect all branches" ruleset'), question);
  assert.equal((await reply(ctx, '1B')).code, 0);
  assert.deepEqual(github.writes, [], 'a no writes nothing');
  const yes = await reply(ctx, '1A');
  assert.equal(yes.code, 0, yes.out + yes.err);
  assert.deepEqual(github.writes.map(([method, endpoint, body]) => [method, endpoint.split('/').pop(), body]), ['5', '6'].map(id => ['PUT', id, { conditions: { ref_name: { exclude: ['refs/heads/dependabot/**/*'], include: ['~ALL'] } } }]), 'only the branches of the shown rulesets are written');
  assert.match(yes.out, /^\*\*Changed and read back:\*\*\n- The "Toolkit: no force pushes" ruleset, which now leaves Dependabot's own branches out\n- The repository's own "protect all branches" ruleset, which now leaves Dependabot's own branches out$/m);
  askAgain(ctx);
  const after = await run(ctx, ['setup']);
  assert.equal(after.out.split('\n')[0], '**Governance: on and ready.**');
});

// Another ruleset that stops Dependabot is named as the owner's step, never changed by the yes.
test('another ruleset that still stops Dependabot waits for the owner, named, and the yes never writes it', async t => {
  const ctx = governedSince(t);
  fakeGitHub(ctx, { squash: false });
  const github = rulesetGitHub([{ ...ruleset.noForcePushRulesetBody(), id: 9, source_type: 'Repository' },
    oldShape({ id: 21, name: 'protect all but scratch', conditions: { ref_name: { include: ['~ALL'], exclude: ['refs/heads/scratch/*'] } } })]);
  ctx.cli = { ...ctx.cli, rulesetReader: github.reader, rulesetCreator: github.creator, dependabotExclusionWriter: github.exclusionWriter };
  const shown = await run(ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err);
  assert.ok(shown.out.includes('\n- Waiting for you: the "protect all but scratch" ruleset stops Dependabot updating its own pull requests, change by hand: leave refs/heads/dependabot/**/* out of it\n'), shown.out);
  assert.ok(shown.out.includes('\n- Where on GitHub: the repository\'s Settings, then Rules, then Rulesets'), shown.out);
  assert.doesNotMatch(shown.out, /protect all but scratch" ruleset, so Dependabot|leaves Dependabot's own branches out of/, 'no yes offers to change it');
  assert.deepEqual(github.writes, []);
});

// The repository's own ruleset may need its rules changed in the same yes (INT-TK421-1398), and that
// writer refuses a ruleset whose branches are no longer the shown ones, so the repair goes after it.
test('one yes that changes a ruleset\'s rules and leaves Dependabot out of it makes both changes', async t => {
  const ctx = governedSince(t);
  fakeGitHub(ctx, { squash: false });
  const github = rulesetGitHub([oldShape({ id: 7, name: 'protect everything', rules: [{ type: 'non_fast_forward' }, ...OWN_SQAG_RULES().map(rule => (rule.type === 'required_status_checks' ? { ...rule, parameters: { ...rule.parameters, required_status_checks: [{ context: 'plain-text', integration_id: 15368 }] } } : rule))] })]);
  ctx.cli = {
    ...ctx.cli, rulesetReader: github.reader, rulesetCreator: github.creator, dependabotExclusionWriter: github.exclusionWriter,
    ownRulesetWriter: (slug, entry) => ghOwnRulesetWriter(slug, entry, { spawn: github.spawn }),
    protectionReader: () => ({ ok: true, default_branch: 'main', repository: { allow_merge_commit: true, allow_squash_merge: false, allow_rebase_merge: false },
      rules: github.rulesets.flatMap(entry => entry.rules.map(rule => ({ ...rule, ruleset_id: entry.id }))), classic: null, toolkit_ruleset: null,
      rulesets: github.rulesets.map(entry => ({ id: entry.id, name: entry.name, source_type: 'Repository', branches: { include: entry.conditions.ref_name.include, exclude: entry.conditions.ref_name.exclude } })) }),
    protectionWriter: (slug, checks) => { github.rulesets.push({ id: 99, source_type: 'Repository', ...protectionRulesetBody(checks) }); return { ok: true, id: 99 }; },
  };
  const shown = await run(ctx, ['setup']);
  assert.match(shown.out, /changes the repository's own ruleset "protect everything"/);
  const yes = await reply(ctx, '1A');
  assert.equal(yes.code, 0, yes.out + yes.err);
  const own = github.rulesets.find(entry => entry.id === 7);
  assert.deepEqual(own.conditions.ref_name, { include: ['~ALL'], exclude: ['refs/heads/dependabot/**/*'] });
  assert.deepEqual(own.rules.find(rule => rule.type === 'pull_request').parameters.allowed_merge_methods, ['merge']);
  assert.ok(own.rules.some(rule => rule.type === 'non_fast_forward'), 'force pushes stay blocked');
});
