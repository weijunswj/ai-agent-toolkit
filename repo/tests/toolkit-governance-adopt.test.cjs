'use strict';

// Turning governance on in a fresh repository from the governance question bank: the bank shows the
// store, parent issue and checks as status lines (or the store as a question when one is found), and
// the owner's answer makes the missing store and parent issue and publishes one turn-on pull request
// with the programme file and the CI checks only. Offline fakes stand in for GitHub.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { managedAgentsCopy } = require('./support/retired-instruction-copies.cjs');
const { OWNER, SLUG, STORE, PROPOSAL, fixture, fakeGitHub, run } = require('./support/governance-setup-fixture.cjs');
const { recordMerged } = require('./toolkit-governed-fixture-support.cjs');

const scripts = path.join(__dirname, '..', 'scripts');
const adopt = require(path.join(scripts, 'toolkit-governance-adopt.cjs'));
const gate = require(path.join(scripts, 'toolkit-governance-gate.cjs'));
const { BankTickets } = require(path.join(scripts, 'toolkit-governance-bank.cjs'));
const governance = require(path.join(scripts, 'toolkit-governance-state.cjs'));
const journey = require(path.join(scripts, 'toolkit-governance-journey.cjs'));

test('a fresh repository asks one step at a time: the store is named at step 2, and 1A 2A 3A makes the store, parent and one turn-on pull request', async t => {
  const ctx = fixture(t, { agents: '# My own rules\n\nKeep this exactly.\n' });
  const github = fakeGitHub();
  const shown = await run(ctx, ['setup', '--json'], github);
  const questions = JSON.parse(shown.out).questions;
  assert.ok(questions.some(spec => spec.id === 'evidence-store'), 'the rows Toolkit read are still given as data');
  // Step 1 is shown alone: no store is named before it is answered, and showing it makes nothing.
  const first = await run(fixture(t), ['setup'], github, { interactive: true, answers: [''] });
  assert.match(first.out, /^\*\*Step 1 of 7: GitHub governance\*\*$/m);
  assert.match(first.out, /^1\. \*\*Question: Turn on GitHub governance for [^*\n]+\?\*\*\n {3}- \*\*A\. Yes \(recommended\):\*\* [^\n]+\n {3}- \*\*B\. Later:\*\* [^\n]+\n {3}- \*\*C\. No:\*\* [^\n]+$/m);
  assert.doesNotMatch(first.out, /Step 2 of 7|as the evidence store\?/, 'the store is named only at step 2');
  assert.equal(github.calls.length, 0, 'showing the questions makes nothing');
  // Step 2 names the store before its answer: this repository's own TRANSPORT-<name>, to be created.
  const second = await run(fixture(t), ['setup'], fakeGitHub(), { interactive: true, answers: ['1A'] });
  assert.match(second.out, /^\*\*Step 2 of 7: Evidence store\*\*$/m);
  assert.match(second.out, /Question: Use toolkit-test-fixture\/TRANSPORT-fresh, folder state\/toolkit-test-fixture\/fresh\/ \(Toolkit creates it\), as the evidence store\?/);
  assert.match(second.out, /^1\. \*\*Question: Use [^*\n]+ as the evidence store\?\*\*\n {3}- \*\*A\. Use it \(recommended\):\*\* [^\n]+\n {3}- \*\*B\. Another repository \(type owner\/name\):\*\* [^\n]+\n {3}- \*\*C\. No store \(governance stays off\):\*\* [^\n]+$/m);

  const before = fs.readFileSync(path.join(ctx.repo, 'AGENTS.md'), 'utf8');
  const result = await run(ctx, ['setup'], github, { interactive: true, answers: ['1A', '2A', '3A'] });
  assert.match(result.out, /^\*\*Step 3 of 7: Auto-merge\*\*$/m, 'each step is shown in turn, task auto-merge last');
  assert.equal(result.code, 0, result.err + result.out);
  assert.deepEqual(github.calls, [['create', STORE], ['put', STORE, 'archives/README.md'], ['issue', SLUG, 'Programme: fresh']]);
  // The store is made at step 2 and said there; step 4 makes the parent issue.
  assert.match(result.out, /^Done: Toolkit created toolkit-test-fixture\/TRANSPORT-fresh\. It is private and this computer can write to it\.$/m);
  assert.match(result.out, /^- \*\*Pull request:\*\* https:\/\/github\.com\/toolkit-test-fixture\/fresh\/pull\/4 turns governance on for toolkit-test-fixture\/fresh: the programme file, parent issue #7 and Toolkit's checks/m);
  assert.doesNotMatch(result.out, /Made on GitHub|^Store: /m, 'step 4 names the parent issue; step 2 already said the store');
  assert.equal(result.published.length, 1, 'one turn-on pull request');
  const { binding, files } = result.published[0];
  assert.deepEqual(binding.parents, [{ issue: 7, record_prefix: 'INT-FRE7-' }]);
  assert.deepEqual(binding.store, { kind: 'github', repository: STORE, branch: 'main', path: `state/${SLUG}/` });
  assert.deepEqual(binding.task_prs, { auto_merge: 'after-gates', merge_train: 'on' }, 'task auto-merge with merge train is recommended');
  assert.deepEqual(binding.dependency_updates, { auto_merge: 'patch-minor', github_actions: 'owner' }, 'the same answer covers Dependabot');
  // First setup writes the newest release older copies must update to, as every later update raises
  // to (INT-TK421-1549), never the running release past it.
  const running = require(path.join(scripts, 'toolkit-version.cjs')).readToolkitVersion();
  const needed = require(path.join(scripts, 'toolkit-readers-first.cjs')).neededRelease(running);
  assert.equal(binding.min_toolkit, needed);
  assert.ok(require(path.join(scripts, 'toolkit-version.cjs')).compareVersions(needed, require(path.join(scripts, 'toolkit-governance-ready.cjs')).HOLD_FROM) >= 0, 'every such release knows the setup hold');
  assert.deepEqual(JSON.parse(files['.github/toolkit-programme.json']), binding);
  // The installed Toolkit delivers the governed rules, so the pull request carries the programme file
  // and the CI checks only. (The fake renders no cloud workflows; toolkit-default-cloud-workflows.test.cjs covers those.)
  assert.deepEqual(Object.keys(files).sort(), ['.github/dependabot.yml', '.github/plain-text.json', '.github/scripts/plain-text-check.cjs',
    '.github/toolkit-programme.json', '.github/workflows/plain-text.yml']);
  assert.match(files['.github/dependabot.yml'], /package-ecosystem: "?github-actions"?/);
  assert.doesNotMatch(result.out, /Added \.github\/dependabot\.yml/, 'no file list: the files are in the pull request');
  assert.equal(fs.readFileSync(path.join(ctx.repo, 'AGENTS.md'), 'utf8'), before, 'the repository\'s own AGENTS.md is not changed');
  assert.ok(!fs.existsSync(path.join(ctx.repo, 'CLAUDE.md')));
  assert.equal(result.plainText.length, 1);
  // The owner's commands (Toolkit permissions, the Governance App) come in the summary after the merge.
  assert.doesNotMatch(result.out, /toolkit-governance-app-setup|```/, 'no command before the merge');
  // Task auto-merge off in the same answer: both switches off.
  const auto = await run(fixture(t), ['setup'], fakeGitHub(), { interactive: true, answers: ['1A', '2A', '3B'] });
  assert.equal(auto.code, 0, auto.err + auto.out);
  assert.deepEqual(auto.published[0].binding.task_prs, { auto_merge: 'off', merge_train: 'off' });
  assert.deepEqual(auto.published[0].binding.dependency_updates, { auto_merge: 'off', github_actions: 'owner' });
});

// Red on the parent: the pull request carried no guard, and nothing said a sweep follows.
test('the one turn-on pull request carries every default cloud workflow, says what the guard never scans, and notes the first sweep', async t => {
  const workflows = require(path.join(scripts, 'toolkit-cloud-workflows.cjs'));
  const finishing = require(path.join(scripts, 'toolkit-governance-finish.cjs'));
  const { cloudWorkflowFiles } = require(path.join(scripts, 'toolkit-governance-proposal.cjs'));
  const ROOT = path.resolve(scripts, '..', '..');
  const { SWEEPS, COPIED_FILES } = require('./support/default-cloud-workflows.cjs');
  const cloudFiles = (cwd, options) => cloudWorkflowFiles(cwd, { ...options, root: ROOT, commit: workflows.toolkitHead(ROOT) });
  const noted = ctx => finishing.entryFor(ctx.registryOptions, governance.governanceState(ctx.repo, ctx.registryOptions).repository_id).first_sweep;
  const ctx = fixture(t);
  const result = await run(ctx, ['setup'], fakeGitHub(), { interactive: true, answers: ['1A', '2A', '3A'], cloudFiles });
  assert.equal(result.code, 0, result.err + result.out);
  assert.equal(result.published.length, 1, 'one pull request');
  for (const file of [...SWEEPS.map(row => row.file), ...COPIED_FILES]) assert.equal(typeof result.published[0].files[file], 'string', file);
  // Said before the owner approves the merge, since step 5 turns these on and runs the sweep without asking again.
  assert.match(result.out, /^- \*\*After the merge:\*\* step 5 turns on branch protection, a no-force-push ruleset and the free security settings, and files a task for your controller for each CI weakness it finds\. It also runs one report-only personal data sweep of what is already there, and changes no credentials or deployment\.$/m);
  for (const name of ['personal-data-guard.yml', 'dependency-auto-merge.yml']) assert.equal(fs.existsSync(path.join(ctx.repo, '.github', 'workflows', name)), false, 'the working tree is not written');
  assert.equal(noted(ctx), true);
  // Someone's own file in the guard's place: it stays, the rest is carried, the owner is told, and no sweep is noted.
  const clash = fixture(t);
  fs.mkdirSync(path.join(clash.repo, '.github', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(clash.repo, '.github', 'workflows', 'personal-data-guard.yml'), 'name: Mine\n');
  const kept = await run(clash, ['setup'], fakeGitHub(), { interactive: true, answers: ['1A', '2A', '3A'], cloudFiles });
  assert.equal(kept.code, 0, kept.err + kept.out);
  assert.match(kept.out, /^\.github\/workflows\/personal-data-guard\.yml is not a Toolkit copy, so it is left as it is/m);
  assert.doesNotMatch(kept.out, /report-only personal data sweep/, 'no guard added, so no first sweep is promised');
  assert.equal(kept.published[0].files['.github/scripts/personal-data-guard.cjs'], undefined);
  assert.equal(typeof kept.published[0].files['.github/workflows/dependency-auto-merge.yml'], 'string');
  assert.equal(noted(clash), false);
});

// Red on the parent (the 27 Nov owner test): the turn-on wrote the plain-text check and Dependabot
// settings into the checkout, which the merged pull request then also held, so the session-start
// catch-up refused to move the default branch; and the binding required no checks, so the owner was
// asked to edit required_checks and run migrate.
test('a turn-on leaves the checkout exactly as it was, carries the same 14 files and requires its own checks', async t => {
  const workflows = require(path.join(scripts, 'toolkit-cloud-workflows.cjs'));
  const { cloudWorkflowFiles } = require(path.join(scripts, 'toolkit-governance-proposal.cjs'));
  const ROOT = path.resolve(scripts, '..', '..');
  const { SWEEPS, COPIED_FILES } = require('./support/default-cloud-workflows.cjs');
  const cloudFiles = (cwd, options) => cloudWorkflowFiles(cwd, { ...options, root: ROOT, commit: workflows.toolkitHead(ROOT) });
  // A link the plain-text check flags, so the starting baseline is made from what the checkout holds.
  const ctx = fixture(t, { agents: '# Rules\n\nSee https://github.com/example-owner/example-repo/issues/3 for the history.\n' });
  const status = () => require('node:child_process').execFileSync('git', ['-C', ctx.repo, 'status', '--porcelain', '--untracked-files=all', '--ignored'], { encoding: 'utf8', windowsHide: true });
  const before = status();
  assert.equal(before, '?? AGENTS.md\n');
  const result = await run(ctx, ['setup'], fakeGitHub(), { interactive: true, answers: ['1A', '2A', '3A'], cloudFiles, realPlainText: true });
  assert.equal(result.code, 0, result.err + result.out);
  assert.equal(status(), before, 'nothing was added to or changed in the checkout');
  assert.equal(result.published.length, 1);
  const { binding, files } = result.published[0];
  const expected = ['.github/toolkit-programme.json', '.github/plain-text.json', '.github/plain-text-baseline.json', '.github/scripts/plain-text-check.cjs',
    '.github/workflows/plain-text.yml', '.github/dependabot.yml', ...SWEEPS.map(row => row.file), ...COPIED_FILES];
  assert.deepEqual(Object.keys(files).sort(), [...new Set(expected)].sort());
  assert.equal(Object.keys(files).length, 14);
  const baseline = JSON.parse(files['.github/plain-text-baseline.json']);
  assert.deepEqual(baseline.allowed.map(entry => [entry.file, entry.rule]), [['AGENTS.md', 'github-link']], 'the baseline is made from the checkout\'s own text');
  assert.match(files['.github/scripts/plain-text-check.cjs'], /^\/\/ AI-AGENT-TOOLKIT:secure-ci-cd:VENDORED plain-text-check /m);
  // The checks the pull request's own workflows run are required, with nothing for the owner to add.
  assert.deepEqual(binding.required_checks, ['personal-data', 'plain-text']);
  assert.deepEqual(JSON.parse(files['.github/toolkit-programme.json']).required_checks, ['personal-data', 'plain-text']);
  assert.match(result.out, /Toolkit's checks \(required: "personal-data", "plain-text"\)\./);
  // No owner step to edit required_checks, run migrate or pull, and every owner command in a PowerShell block.
  const answered = result.out.slice(result.out.indexOf('The plain-text check files travel'));
  assert.ok(answered.length < result.out.length, 'the answer follows the bank');
  for (const step of [/required_checks/, /\bmigrate\b/, /(?<![/\w])pull(?:ing)?\b(?! requests?\b)(?!\/)/, /untracked/]) assert.doesNotMatch(answered, step);
  assert.match(files['.github/dependabot.yml'], /package-ecosystem: "?github-actions"?/, 'the rendered workflows count for Dependabot');
  // The checkout is unchanged (checked above); step 4 says so in no extra paragraph.
  assert.doesNotMatch(result.out, /Nothing was written to your checkout/);
  // The owner's commands come in the summary after the merge (each in a PowerShell block there), never here.
  assert.doesNotMatch(result.out, /```|^node "/m);

  // Checks the default branch already requires are kept next to Toolkit's own.
  const kept = fixture(t);
  const protectedRun = await run(kept, ['setup'], fakeGitHub({ protectedChecks: ['validate'] }), { interactive: true, answers: ['1A', '2A', '3A'], cloudFiles });
  assert.equal(protectedRun.code, 0, protectedRun.err + protectedRun.out);
  assert.deepEqual(protectedRun.published[0].binding.required_checks, ['personal-data', 'validate'], 'the fixture installer\'s plain-text workflow defines no job, so only the guard\'s check is added');
});

test('answering no store makes nothing: no pull request, store or parent issue, and governance stays off', async t => {
  const ctx = fixture(t);
  const github = fakeGitHub();
  const answered = await run(ctx, ['setup'], github, { interactive: true, answers: ['1A', '2C'] });
  assert.equal(answered.code, 0, answered.err + answered.out);
  assert.match(answered.out, /^No store: governance needs one, so it stays off\. Nothing was made, and Toolkit asks again next session\.$/m);
  assert.deepEqual(github.calls, []);
  assert.equal(answered.published.length, 0);
  assert.equal(require(path.join(scripts, 'toolkit-governance-state.cjs')).governanceState(ctx.repo, ctx.registryOptions).state, 'UNDECIDED');
  // Several steps in one reply are not read: each step takes its own answer.
  const mixed = await run(fixture(t), ['setup'], fakeGitHub(), { interactive: true, answers: ['1A 2C', ''] });
  assert.match(mixed.out, /"1A 2C" is not one of this step's answers/);
  assert.equal(mixed.published.length, 0);
});

// 1485 G2 L3: at step 1 the setup takes a plain yes, no or later: yes turns governance on, later writes
// nothing, and no makes the one off pull request.
test('the setup takes a plain yes, no or later at step 1', async t => {
  const shown = await run(fixture(t), ['setup'], fakeGitHub(), { interactive: true, answers: [''] });
  assert.match(shown.out, /^\*\*Step 1 of 7: GitHub governance\*\*$/m);
  assert.match(shown.out, /^1\. \*\*Question: Turn on GitHub governance for [^*\n]+\?\*\*\n {3}- \*\*A\. Yes \(recommended\):\*\* [^\n]+\n {3}- \*\*B\. Later:\*\* [^\n]+\n {3}- \*\*C\. No:\*\* [^\n]+$/m);
  const yesGitHub = fakeGitHub();
  const yes = await run(fixture(t), ['setup'], yesGitHub, { interactive: true, answers: ['Yes.', 'use it', 'yes'] });
  assert.equal(yes.code, 0, yes.err + yes.out);
  assert.equal(yes.published.length, 1);
  assert.equal(yes.published[0].binding.governance, 'enabled');
  assert.deepEqual(yesGitHub.calls, [['create', STORE], ['put', STORE, 'archives/README.md'], ['issue', SLUG, yesGitHub.calls[2][2]]], 'the same as 1A 2A 3A');
  const laterGitHub = fakeGitHub();
  const later = await run(fixture(t), ['setup'], laterGitHub, { interactive: true, answers: ['later'] });
  assert.equal(later.code, 0, later.err + later.out);
  assert.match(later.out, /^Later: nothing was written, and governance stays off\. Toolkit asks again next session\.$/m);
  assert.deepEqual(laterGitHub.calls, []);
  assert.equal(later.published.length, 0);
  const noGitHub = fakeGitHub();
  const noCtx = fixture(t);
  const no = await run(noCtx, ['setup'], noGitHub, { interactive: true, answers: ['no'] });
  assert.equal(no.code, 0, no.err + no.out);
  assert.deepEqual(noGitHub.calls, [], 'no store or parent issue for an off decision');
  assert.equal(no.published.length, 0, 'no pull request: the no stays in this clone');
  assert.equal(governance.governanceState(noCtx.repo, noCtx.registryOptions).rule, 'L1');
  // Anything more than a plain word or the letters is not read.
  const unclear = await run(fixture(t), ['setup'], fakeGitHub(), { interactive: true, answers: ['no thanks', ''] });
  assert.match(unclear.out, /"no thanks" is not one of this step's answers/);
  assert.equal(unclear.published.length, 0);
});

// The questions stay open after a used answer, so a yes or a no meant for something else could reach
// them: after "later", a stray yes made the store, the parent issue and the pull request. Plain words
// answer them once; the letters still do.
test('in chat, the plain words answer step 1 once: after a used answer a yes or a no is not read, and the letter still is', async t => {
  const ctx = fixture(t);
  const github = fakeGitHub();
  const epochs = new gate.SessionEpochs({ registryOptions: ctx.registryOptions });
  epochs.start('session-adopt', 'startup', governance.governanceState(ctx.repo, ctx.registryOptions).repository_id);
  const tickets = new BankTickets({ registryOptions: ctx.registryOptions });
  await run(ctx, ['setup'], github);
  const reference = tickets.pendingFor('session-adopt', epochs.get('session-adopt')).bank_reference;
  const reply = answer => run(ctx, ['setup', '--answers', `${reference}: ${answer}`, '--ticket', tickets.issue('session-adopt', epochs.get('session-adopt'))], github);
  // An answer that could not be read is not a used one: the plain word after it is the first answer.
  assert.match((await reply('maybe')).out, /"maybe" is not one of this step's answers/);
  const later = await reply('later');
  assert.match(later.out, /^Later: nothing was written, and governance stays off\./m);
  for (const word of ['yes', 'no', 'later', 'Yes.']) {
    const stray = await reply(word);
    assert.match(stray.out, /^Your earlier answer was already used, and this reply changes nothing\. Nothing more was written\.$/m, word);
    assert.deepEqual([github.calls, stray.published], [[], []], word);
  }
  const letter = await reply('1A');
  assert.equal(letter.code, 0, letter.err + letter.out);
  assert.match(letter.out, /^Done: yes\. It turns on when the setup pull request merges in step 4\.$/m);
  assert.match(letter.out, /^\*\*Step 2 of 7: Evidence store\*\*$/m);
  assert.equal(new journey.JourneyRecords({ registryOptions: ctx.registryOptions }).answers(governance.governanceState(ctx.repo, ctx.registryOptions).repository_id).governance, 'yes');
});

test('a failed step stops with what was made, and answering again reuses it instead of making a second one', async t => {
  const ctx = fixture(t);
  const github = fakeGitHub({ failIssue: true });
  const failed = await run(ctx, ['setup'], github, { interactive: true, answers: ['1A', '2A', '3A'] });
  assert.equal(failed.code, 2);
  assert.match(failed.out, /The parent issue could not be opened \(gh-request-failed\)\. No pull request was prepared\./);
  assert.match(failed.out, /Already made, and reused when you answer again: private evidence store toolkit-test-fixture\/TRANSPORT-fresh\./);
  assert.match(failed.out, /^\*\*Next: once the cause is fixed, type toolkit governance and answer again\.\*\*$/m);
  assert.equal(failed.published.length, 0);

  const retry = fakeGitHub({ repos: github.world.repos });
  // The answers kept for steps 1 to 3, and the store made at step 2, are used again: only step 4 asks.
  const done = await run(ctx, ['setup'], retry, { interactive: true, answers: ['4A'] });
  assert.match(done.out, /^\*\*Step 4 of 7: Setup pull request\*\*$/m);
  assert.equal(done.code, 0, done.err + done.out);
  assert.doesNotMatch(done.out, /Step 2 of 7|as the evidence store\?/, 'the store made last time is kept, not offered again');
  assert.deepEqual(retry.calls, [['issue', SLUG, 'Programme: fresh']], 'no second store');
  assert.equal(done.published[0].binding.store.repository, STORE);
});

test('a render that fails at step 4 makes no parent issue and no pull request; the store made at step 2 is reused on the next try', async t => {
  const ctx = fixture(t);
  const github = fakeGitHub();
  const result = await run(ctx, ['setup'], github, { interactive: true, answers: ['1A', '2A', '3A'], plainTextFails: true });
  assert.notEqual(result.code, 0);
  assert.deepEqual(github.calls, [['create', STORE], ['put', STORE, 'archives/README.md']], 'the store made at step 2 is kept; no parent issue is made when the local render fails');
  assert.equal(result.published.length, 0);
  const retry = await run(ctx, ['setup'], github, { interactive: true, answers: ['yes'] });
  assert.equal(retry.code, 0, retry.err + retry.out);
  assert.deepEqual(github.calls, [['create', STORE], ['put', STORE, 'archives/README.md'], ['issue', SLUG, 'Programme: fresh']], 'no second store');
  assert.equal(retry.published.length, 1);
});

test('another repository\'s store is never picked on its own: the own TRANSPORT store is created, and a named one is used only after the same checks', async t => {
  const ctx = fixture(t);
  const other = `${OWNER}/TRANSPORT-elsewhere`;
  const parent = { number: 3, title: 'Programme tracker', state: 'open', labels: [] };
  const github = fakeGitHub({ repos: { [other]: { private: true, dirs: ['archives', 'state'] }, [`${OWNER}/fresh-evidence`]: { private: true, dirs: ['archives'] } }, issues: [parent] });
  const shown = await run(fixture(t), ['setup'], github, { interactive: true, answers: ['1A'] });
  assert.match(shown.out, /^\*\*Step 2 of 7: Evidence store\*\*$/m);
  assert.match(shown.out, /Question: Use toolkit-test-fixture\/TRANSPORT-fresh, folder state\/toolkit-test-fixture\/fresh\/ \(Toolkit creates it\), as the evidence store\?/);
  assert.doesNotMatch(shown.out, /TRANSPORT-elsewhere|fresh-evidence/, 'the other stores are not offered');
  const made = await run(ctx, ['setup'], github, { interactive: true, answers: ['1A', '2A', '3A'] });
  assert.equal(made.code, 0, made.err + made.out);
  assert.deepEqual(github.calls, [['create', STORE], ['put', STORE, 'archives/README.md']]);
  assert.equal(made.published[0].binding.store.repository, STORE);
  assert.equal(made.published[0].binding.parents[0].issue, 3);

  // Named (Another repository): used when it reads back as a private store of the same owner, and nothing is created.
  const named = fakeGitHub({ repos: { [other]: { private: true, dirs: ['archives'] } }, issues: [parent] });
  const used = await run(fixture(t), ['setup'], named, { interactive: true, answers: ['1A', `2B ${other}`, '3A'] });
  assert.equal(used.code, 0, used.err + used.out);
  assert.deepEqual(named.calls, []);
  assert.equal(used.published[0].binding.store.repository, other);
  // A named repository that is public is refused before anything is made.
  const open = fakeGitHub({ repos: { [`${OWNER}/public-one`]: { private: false, dirs: ['archives'] } } });
  const refused = await run(fixture(t), ['setup'], open, { interactive: true, answers: ['1A', `2B ${OWNER}/public-one`] });
  assert.notEqual(refused.code, 0);
  assert.match(refused.out, /toolkit-test-fixture\/public-one was not used as the evidence store, because/);
  assert.deepEqual(open.calls, []);
  assert.equal(refused.published.length, 0);
  // The task repository itself, even private and laid out like a store, is refused for that reason
  // before any parent issue is made (1460 G2 L1: main made parent #7 first, then gave the wrong reason).
  const itself = fakeGitHub({ repos: { [SLUG]: { private: true, dirs: ['state'] } } });
  const selfCtx = fixture(t);
  const self = await run(selfCtx, ['setup'], itself, { interactive: true, answers: ['1A', `2B ${SLUG.toUpperCase()}`] });
  assert.notEqual(self.code, 0);
  assert.match(self.out, /^Stopped: TOOLKIT-TEST-FIXTURE\/FRESH is this repository itself, so it was not used as the evidence store: the store must be a separate private repository\.\n\n\*\*Next: name a separate private repository you can write to\.\*\*$/m);
  assert.deepEqual(itself.calls, [], 'no parent issue, store or file');
  assert.equal(self.published.length, 0);
  assert.equal(fs.existsSync(path.join(selfCtx.repo, '.github', 'plain-text.json')), false, 'no local write either');
  // A malformed name is refused as unreadable, nothing written.
  const badGitHub = fakeGitHub();
  const bad = await run(fixture(t), ['setup'], badGitHub, { interactive: true, answers: ['1A', '2B not-a-repo', ''] });
  assert.match(bad.out, /"not-a-repo" is not a repository name/);
  assert.deepEqual(badGitHub.calls, []);
  assert.equal(bad.published.length, 0);
});

test('when GitHub cannot be searched, the questions are not shown and nothing is made', async t => {
  const ctx = fixture(t);
  const github = fakeGitHub();
  const offline = { ...github, discoveryGh: () => ({ ok: false, reason: 'gh-unavailable' }) };
  for (const answers of [[''], ['1A']]) {
    const shown = await run(ctx, ['setup'], offline, { interactive: true, answers });
    assert.equal(shown.code, 1);
    assert.match(shown.out, /^GitHub could not be read just now, so Toolkit cannot find or suggest the evidence store and parent issue yet, and the setup questions are not shown\. Nothing changed\.\n\n\*\*Next: type toolkit governance again in a moment\.\*\*$/m);
    assert.doesNotMatch(shown.out, /Question: |gh-unavailable/, 'no questions, and no internal reason');
  }
  assert.deepEqual(github.calls, [], 'no store or issue is made on a guess');
});

test('a working tree with a programme file that turns governance on is a prepared adoption; a governed block is not needed', t => {
  const ctx = fixture(t);
  const file = path.join(ctx.repo, '.github', 'toolkit-programme.json');
  assert.equal(adopt.adoptionPrepared(ctx.repo), false);
  fs.writeFileSync(path.join(ctx.repo, 'AGENTS.md'), managedAgentsCopy());
  assert.equal(adopt.adoptionPrepared(ctx.repo), false, 'a governed block alone is not a prepared adoption');
  fs.rmSync(path.join(ctx.repo, 'AGENTS.md'));
  fs.writeFileSync(file, `${JSON.stringify({ schema: 'toolkit.programme-binding.v2', repository: SLUG, governance: 'enabled' })}\n`);
  assert.equal(adopt.adoptionPrepared(ctx.repo), true, 'the programme file alone is prepared');
  // A merged programme file that turns governance off is the repository's decision, not a prepared yes.
  fs.writeFileSync(file, `${JSON.stringify({ schema: 'toolkit.programme-binding.v2', repository: SLUG, governance: 'disabled' })}\n`);
  assert.equal(adopt.adoptionPrepared(ctx.repo), false);
  fs.writeFileSync(file, 'not json\n');
  assert.equal(adopt.adoptionPrepared(ctx.repo), false);
});

// The parallel CI shards offer is retired (INT-TK421-1391): a turn-on carries no shard list (not even
// one an older Toolkit left in the checkout), records no ci_shards and copies no shard workflow, and a
// reply that still says shards= is not read as an answer, so nothing is published.
test('a turn-on carries no shard list, no ci_shards and no shard workflow, and a shards= reply publishes nothing', async t => {
  const ctx = fixture(t);
  fs.mkdirSync(path.join(ctx.repo, 'test'), { recursive: true });
  for (let index = 1; index <= 4; index += 1) fs.writeFileSync(path.join(ctx.repo, 'test', `case${index}.test.js`), "require('node:test')('ok', () => {});\n");
  fs.writeFileSync(path.join(ctx.repo, '.github', 'toolkit-test-shards.json'), `${JSON.stringify({ schema: 'toolkit-test-shards/v2', systems: {} }, null, 2)}\n`);
  const shown = await run(ctx, ['setup'], fakeGitHub(), { interactive: true, answers: [''] });
  assert.doesNotMatch(shown.out, /shard/i, 'the questions say nothing about shards');
  const result = await run(ctx, ['setup'], fakeGitHub(), { interactive: true, answers: ['1A', '2A', '3A'] });
  assert.equal(result.code, 0, result.err + result.out);
  assert.equal(result.published.length, 1, 'one turn-on pull request');
  const { binding, files } = result.published[0];
  assert.equal(binding.ci_shards, undefined);
  assert.deepEqual(Object.keys(files).filter(name => /shard/i.test(name)), [], 'no shard list or shard workflow travels');
  assert.doesNotMatch(result.out, /shard/i);
  for (const answer of ['shards=yes', '1A shards=never']) {
    const refused = await run(fixture(t), ['setup'], fakeGitHub(), { interactive: true, answers: [answer, ''] });
    assert.match(refused.out, /Nothing was written\./, answer);
    assert.equal(refused.published.length, 0, answer);
  }
});

// A version 1 programme file is read without the keys it does not know, but the turn-on writes version
// 2, which refuses them: the setup names the key to fix instead of a generic not-ready line.
test('a turn-on from a v1 programme file with a key version 2 does not know names that key and publishes nothing', async t => {
  const v1 = { schema: 'toolkit.programme-binding.v1', repository: SLUG, parent_issue: 1, record_prefix: 'INT-FX-', writer_prefix: 'INT-FX-W',
    store: { kind: 'github', repository: STORE, branch: 'main', path: 'state/' }, required_checks: ['validate'] };
  const turnOn = async binding => {
    const ctx = fixture(t);
    fs.writeFileSync(path.join(ctx.repo, '.github', 'toolkit-programme.json'), `${JSON.stringify(binding, null, 2)}\n`);
    return run(ctx, ['setup'], fakeGitHub(), { interactive: true, answers: ['1A', '3A'] });
  };
  const plain = await turnOn(v1);
  assert.equal(plain.code, 0, plain.err + plain.out);
  assert.equal(plain.published.length, 1, 'the same file without the key turns on');
  assert.equal(plain.published[0].binding.schema, 'toolkit.programme-binding.v2');
  // The pull request line names the parent from the converted file, never from the raw version 1 file.
  assert.match(plain.out, /^- \*\*Pull request:\*\* \S+ turns governance on for toolkit-test-fixture\/fresh: the programme file, parent issue #1 and Toolkit's checks/m);
  assert.doesNotMatch(plain.out, /#undefined/);
  // A retired key (a version 2 key) in a version 1 file: the file is converted first and the key is
  // dropped, so it still turns on, without the key.
  for (const retired of [{ ci_shards: { answer: 'yes' } }, { detach_finished_children: true }]) {
    const carried = await turnOn({ ...v1, ...retired });
    assert.equal(carried.code, 0, carried.err + carried.out);
    assert.equal(carried.published.length, 1, JSON.stringify(retired));
    assert.deepEqual(carried.published[0].binding, plain.published[0].binding, `${JSON.stringify(retired)}: the same programme file, without the key`);
    assert.match(carried.out, /parent issue #1 and Toolkit's checks/);
  }
  const refused = await turnOn({ ...v1, schedule_folder: 'TOOLKIT' });
  assert.equal(refused.code, 2);
  assert.equal(refused.published.length, 0);
  assert.match(refused.out, /The turn-on pull request is not ready: the programme file would not be valid \(schedule_folder is not a version 2 binding key\)\. Fix \.github\/toolkit-programme\.json/);
  assert.doesNotMatch(refused.out + refused.err, /needs the programme file and the plain-text check/);
  // A secret pasted in as a key is named only as such in that line, never printed (the sample is built
  // here so no secret-shaped text sits in this file).
  const token = ['gh', 'p_', 'A'.repeat(36)].join('');
  const secret = await turnOn({ ...v1, [token]: 'x' });
  assert.equal(secret.code, 2);
  assert.equal(secret.published.length, 0);
  assert.match(secret.out, /the programme file would not be valid \(a secret-shaped key is not a version 2 binding key; binding key looks like a GitHub token; state documents and bindings never hold secrets\)\./);
  assert.equal((secret.out + secret.err).includes(token), false, 'the key is never printed');
  assert.doesNotMatch(secret.out + secret.err, /ghp_A{20}/);
  // The same problems are what toolkit governance status prints as its Problem line for a merged file.
  const problems = governance.bindingProblems({ schema: 'toolkit.programme-binding.v2', repository: SLUG, governance: 'disabled', [token]: 'x' }, null);
  assert.deepEqual(problems, ['a secret-shaped key is not a version 2 binding key', 'binding key looks like a GitHub token; state documents and bindings never hold secrets']);
});

test('the setup reads the open governance pull requests again: one closed outside Toolkit no longer holds the turn-on, and an open one is named', async t => {
  const ctx = fixture(t);
  const first = await run(ctx, ['setup'], fakeGitHub(), { interactive: true, answers: ['1A', '2A', '3A'] });
  assert.equal(first.code, 0, first.err + first.out);
  assert.equal(first.published.length, 1);
  // The owner closed that pull request on GitHub; the last read on this computer still lists it.
  // The answers kept for steps 1 to 3 are used again, so only step 4 asks.
  const again = await run(ctx, ['setup'], fakeGitHub(), { interactive: true, answers: ['4A'] });
  assert.equal(again.code, 0, again.err + again.out);
  assert.equal(again.published.length, 1, 'a new turn-on pull request is prepared');
  assert.doesNotMatch(again.out + again.err, /not ready/);
  const open = await run(ctx, ['setup'], fakeGitHub(), { interactive: true, answers: [], opened: [PROPOSAL] });
  assert.equal(open.code, 0, open.err + open.out);
  assert.equal(open.published.length, 0, 'never a second one');
  assert.match(open.out, /^Nothing was written\.\n\n\*\*Next: merge it, or close it and type toolkit governance to answer again\.\*\*$/m);
  assert.doesNotMatch(open.out, /Question: /, 'no questions while it is open');
});

// ---- a merged programme file that turns governance off ---------------------------------------------
// A repository turned off with a programme file that says so (what an older Toolkit's turn-off merged)
// could never be turned on again: discovery stopped at that file, so no store was asked and no parent
// issue planned, the pull request was refused as not ready, and its line sent the agent back to the same
// step (15 December 2026).
const OFF = JSON.stringify({ schema: 'toolkit.programme-binding.v2', repository: SLUG, governance: 'disabled' });
function turnedOff(t, { checkout = true, now = new Date() } = {}) {
  const ctx = fixture(t);
  if (checkout) fs.writeFileSync(path.join(ctx.repo, '.github', 'toolkit-programme.json'), `${OFF}\n`);
  recordMerged(ctx.repo, { registryPath: ctx.registryOptions.registryPath, text: OFF, now });
  const state = governance.governanceState(ctx.repo, ctx.registryOptions);
  assert.deepEqual([state.state, state.rule], ['DISABLED', 'M2']);
  return ctx;
}

test('a repository whose merged file turns governance off is turned back on like a fresh one: the store is asked, the parent issue made, and one pull request replaces the file', async t => {
  for (const checkout of [true, false]) {
    const ctx = turnedOff(t, { checkout }), github = fakeGitHub();
    const result = await run(ctx, ['setup'], github, { interactive: true, answers: ['1A', '2A', '3A'] });
    const label = checkout ? 'the checkout holds the merged file' : 'the checkout is behind';
    assert.equal(result.code, 0, `${label}: ${result.err}${result.out}`);
    assert.match(result.out, /^1\. \*\*Question: Turn GitHub governance back on for [^*\n]+\?\*\*$/m, label);
    assert.match(result.out, /^1\. \*\*Question: Use toolkit-test-fixture\/TRANSPORT-fresh, [^*\n]+ as the evidence store\?\*\*$/m, `${label}: the store is asked`);
    assert.deepEqual(github.calls, [['create', STORE], ['put', STORE, 'archives/README.md'], ['issue', SLUG, 'Programme: fresh']], label);
    assert.equal(result.published.length, 1, `${label}: one turn-on pull request`);
    const { binding, files } = result.published[0];
    assert.equal(binding.governance, 'enabled', label);
    assert.deepEqual([binding.parents, binding.store.repository], [[{ issue: 7, record_prefix: 'INT-FRE7-' }], STORE], label);
    assert.deepEqual(JSON.parse(files['.github/toolkit-programme.json']), binding, label);
    assert.doesNotMatch(result.out + result.err, /not ready/, label);
  }
});

test('a turned-off repository with its own store and parent issue reuses them, and discovery says what the file replaces', async t => {
  const ctx = turnedOff(t);
  const github = fakeGitHub({ repos: { [STORE]: { private: true, dirs: ['archives'] } }, issues: [{ number: 3, title: 'Programme: fresh', state: 'open', labels: [] }] });
  const found = new (require(path.join(scripts, 'toolkit-governance-discovery.cjs')).GovernanceDiscovery)({ registryOptions: ctx.registryOptions, gh: github.discoveryGh }).discover(ctx.repo);
  assert.equal(found.status, 'propose');
  assert.ok(found.adoption.add.some(line => line.startsWith('.github/toolkit-programme.json (version 2), in place of the one that turns governance off: ')), JSON.stringify(found.adoption.add));
  const result = await run(ctx, ['setup'], github, { interactive: true, answers: ['1A', '2A', '3B'] });
  assert.equal(result.code, 0, result.err + result.out);
  assert.deepEqual(github.calls, [], 'nothing is made twice');
  assert.deepEqual([result.published[0].binding.parents[0].issue, result.published[0].binding.store.repository], [3, STORE]);
});

test('a turned-off repository with a turn-on pull request already open names it and never prepares a second', async t => {
  const ctx = turnedOff(t), github = fakeGitHub();
  const open = await run(ctx, ['setup'], github, { interactive: true, answers: ['1A', '2A', '3A'], opened: [PROPOSAL] });
  assert.equal(open.code, 0, open.err + open.out);
  assert.deepEqual([open.published, github.calls], [[], []]);
  assert.ok(open.out.includes(PROPOSAL.url), open.out);
  assert.doesNotMatch(open.out, /Question: /);
});

test('an old read of the file that turns governance off starts nothing: the step waits for GitHub', async t => {
  const ctx = turnedOff(t, { now: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) }), github = fakeGitHub();
  const stale = await run(ctx, ['setup'], github, { interactive: true, answers: ['1A', '2A', '3A'] });
  assert.equal(stale.code, 1, stale.out + stale.err);
  assert.match(stale.out, /GitHub could not be read just now/);
  assert.deepEqual([stale.published, github.calls], [[], []]);
});

// The other way the same step looped: the plain-text settings without the check's script and workflow
// were taken as the whole check, so the pull request was refused as not ready every time.
test('a checkout with the plain-text settings but no check script or workflow gets them in the turn-on, with its settings kept', async t => {
  const ctx = fixture(t);
  const settings = `${JSON.stringify({ ...require('../../skills/secure-ci-cd/scripts/install-plain-text-check.cjs').STARTING_CONFIG }, null, 2)}\n`;
  fs.writeFileSync(path.join(ctx.repo, '.github', 'plain-text.json'), settings);
  const result = await run(ctx, ['setup'], fakeGitHub(), { interactive: true, answers: ['1A', '2A', '3A'], realPlainText: true });
  assert.equal(result.code, 0, result.err + result.out);
  const { files } = result.published[0];
  assert.equal(files['.github/plain-text.json'], settings);
  for (const name of ['.github/scripts/plain-text-check.cjs', '.github/workflows/plain-text.yml']) assert.equal(typeof files[name], 'string', name);
  assert.ok(!fs.existsSync(path.join(ctx.repo, '.github', 'scripts')), 'the checkout is not written');
});

// Settings that name their own baseline path: the pull request carried the default path only, so its
// own plain-text check failed on wording already in the repository.
test('a turn-on carries the baseline at the path the checkout\'s plain-text settings name, made from the checkout', async t => {
  const ctx = fixture(t, { agents: '# Rules\n\nSee https://github.com/example-owner/example-repo/issues/3 for the history.\n' });
  const settings = `${JSON.stringify({ ...require('../../skills/secure-ci-cd/scripts/install-plain-text-check.cjs').STARTING_CONFIG, baseline: 'ci/plain-text-baseline.json' }, null, 2)}\n`;
  fs.writeFileSync(path.join(ctx.repo, '.github', 'plain-text.json'), settings);
  const result = await run(ctx, ['setup'], fakeGitHub(), { interactive: true, answers: ['1A', '2A', '3A'], realPlainText: true });
  assert.equal(result.code, 0, result.err + result.out);
  const { files } = result.published[0];
  assert.equal(files['.github/plain-text.json'], settings);
  assert.equal(files['.github/plain-text-baseline.json'], undefined, 'no baseline the settings do not name');
  const baseline = JSON.parse(files['ci/plain-text-baseline.json']);
  assert.deepEqual(baseline.allowed.map(entry => [entry.file, entry.rule]), [['AGENTS.md', 'github-link']], 'the baseline is made from the checkout\'s own text');
  assert.ok(!fs.existsSync(path.join(ctx.repo, 'ci')), 'the checkout is not written');
});

test('the not-ready line names what stopped the turn-on and its own fix, and says running setup again before that stops the same way', async t => {
  const ctx = fixture(t);
  fs.mkdirSync(path.join(ctx.repo, '.github', 'plain-text-baseline.json'));
  const result = await run(ctx, ['setup'], fakeGitHub(), { interactive: true, answers: ['1A', '2A', '3A'] });
  assert.equal(result.code, 2);
  assert.equal(result.published.length, 0);
  assert.match(result.out, /^The turn-on pull request is not ready: \.github\/plain-text-baseline\.json is a link, a folder or too large to read\. Replace it with a plain file, then run toolkit governance again\. Until then it stops here again, so do not repeat it or build the pull request by hand\.$/m);
  fs.rmSync(path.join(ctx.repo, '.github', 'plain-text-baseline.json'), { recursive: true });
  const fixed = await run(ctx, ['setup'], fakeGitHub(), { interactive: true, answers: ['4A'] });
  assert.equal(fixed.code, 0, fixed.err + fixed.out);
  assert.equal(fixed.published.length, 1, 'the named fix is the one that works');
});
