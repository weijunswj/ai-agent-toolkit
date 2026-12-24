'use strict';

// The repository's one task auto-merge switch (`task_prs.auto_merge` in the merged binding), set
// through the governance question bank (`toolkit governance`): a change is one binding pull request,
// prepared only from the owner's own reply (its bank ticket); the old per-app answers are removed only
// once the new switch is merged and read back.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { governedHome, makeGoverned, recordMerged, recordAbsent } = require('./toolkit-governed-fixture-support.cjs');

const scripts = path.join(__dirname, '..', 'scripts');
const { ToolkitGovernanceCli } = require(path.join(scripts, 'toolkit-governance.cjs'));
const governance = require(path.join(scripts, 'toolkit-governance-state.cjs'));
const { GitHubProposalTransport, MARKER, switchNote } = require(path.join(scripts, 'toolkit-governance-proposal.cjs'));
const gate = require(path.join(scripts, 'toolkit-governance-gate.cjs'));
const { BankTickets } = require(path.join(scripts, 'toolkit-governance-bank.cjs'));
const SESSION = 'session-owner-1';

const SLUG = 'toolkit-test-fixture/switch';
const VERSION = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'contracts', 'toolkit-local-bridge', 'version.json'), 'utf8')).version;
// The switch states its effect on older copies and never hands the owner a check of every computer and
// cloud copy (owner UAT, 28 November 2026): beside it, the terminal names the copies read on this computer.
const VERSION_LINE = `Toolkit copies older than Toolkit ${VERSION} read this switch as invalid and show governance ERROR for this repository until they update.`;
const OWNER_CHECK = /every computer and cloud copy|Merge only after/;
// The release identity check's answer for this computer, as the CLI's copies reader returns it.
const COPIES = { copies: [
  { id: 'managed-checkout', label: 'managed checkout', state: 'delivered', detail: VERSION },
  { id: 'claude-account-copy', label: 'claude.ai account copy', state: 'not-delivered', detail: `3.1.0, needs ${VERSION}` },
  { id: 'cloud-synced-plugin', label: 'cloud synced plugin copy', state: 'unknown', detail: 'plugin.json has no version' },
  { id: 'projects-guidebook', label: 'Projects guidebook', state: 'absent', detail: '' },
] };
const COPIES_LINE = `Toolkit copies on this computer: managed checkout ${VERSION}; claude.ai account copy 3.1.0 (older than ${VERSION}); cloud synced plugin copy (could not be read: plugin.json has no version). Toolkit cannot read the copies on other computers or in cloud sessions.`;

function bindingText(extra = {}) {
  return `${JSON.stringify({
    schema: 'toolkit.programme-binding.v2', repository: SLUG, governance: 'enabled',
    parents: [{ issue: 1, record_prefix: 'INT-FX', writer_prefix: 'FX' }],
    store: { kind: 'github', repository: 'toolkit-test-fixture/store', branch: 'main', path: 'state/' },
    required_checks: ['validate'], ...extra,
  }, null, 2)}\n`;
}
// The one auto-merge answer, on, as the programme file holds it: task pull requests and Dependabot.
const AUTO_MERGE_ON = Object.freeze({ task_prs: { auto_merge: 'after-gates' }, dependency_updates: { auto_merge: 'patch-minor', github_actions: 'owner' } });
// What the switch pull request is given for that answer on a file with neither section.
const ON_CHANGES = governance.autoMergeChanges(true);

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-governance-switch-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  const repo = makeGoverned(path.join(root, 'switch'), 'switch', { home });
  const registryPath = path.join(home, '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json');
  const ctx = { root, home, repo, registryPath, registryOptions: { registryPath, testOnly: true } };
  ctx.merge = (text, ageMs = 0) => {
    fs.writeFileSync(path.join(repo, '.github', 'toolkit-programme.json'), text);
    recordMerged(repo, { registryPath, text, now: new Date(Date.now() - ageMs) });
    ctx.mergedText = text;
  };
  ctx.merge(bindingText());
  return ctx;
}

function legacyAnswers(ctx) {
  const folder = path.dirname(ctx.registryPath);
  for (const host of ['codex', 'claude-code']) fs.writeFileSync(path.join(folder, `task-auto-merge.${host}.v1.json`), `${JSON.stringify({ schema: 'toolkit.task-auto-merge-preferences.v1', host, value: 'after-gates' })}\n`);
  return () => governance.LEGACY_TASK_ANSWERS.filter(name => fs.existsSync(path.join(folder, name)));
}

// These runs read no GitHub, so a choice that is on shows as chosen, never as working now.
const CHOSEN_ON = (detail = '') => `| 1.1 | Auto-merge | PRs, merge trains, dependabot | NOT READ - chosen ON${detail}; this run does not read GitHub | A. CHECK AGAIN | B. OFF |`;

async function run(ctx, argv, { interactive = false, answers = [], switchTransport = null, proposalTransport = null, environment = { TOOLKIT_HOST_SESSION: SESSION }, missing = 0, appReader = null } = {}) {
  let out = ''; let err = '';
  const asked = [];
  const cli = new ToolkitGovernanceCli({
    stdout: { write: text => { out += text; return true; } }, stderr: { write: text => { err += text; return true; } },
    cwd: ctx.repo, interactive, registryOptions: ctx.registryOptions,
    ask: async question => { asked.push(question); return answers.shift() ?? ''; },
    refresh: () => ({ refreshed: true }), hookReader: () => null, queueReader: () => null,
    copiesReader: version => { assert.equal(version, VERSION, 'the copies are read against this release'); return COPIES; },
    permissionsChecker: () => ({ checked: true, host: 'claude', missing, stale: 0, update: 'node fixture-apply.cjs --apply', remove: 'node fixture-apply.cjs --remove' }), environment,
    ...(switchTransport ? { switchTransport } : {}),
    ...(appReader ? { appReader } : {}),
    ...(proposalTransport ? { proposalTransport, cloudWorkflows: () => ({ files: {}, warning: null }) } : {}),
    // Toolkit's rulesets on the fake GitHub: none to remove before a turn-off.
    offRulesets: { list: () => ({ ok: true, dependabotRules: [], rulesets: [] }), remove: () => ({ ok: true }) },
  });
  const code = await cli.main(argv);
  return { code, out, err, asked };
}

// The session-start hook's mark for SESSION, so the bank can be noted for its run.
function startOwnerSession(ctx) {
  new gate.SessionEpochs({ registryOptions: ctx.registryOptions }).start(SESSION, 'startup', governance.governanceState(ctx.repo, ctx.registryOptions).repository_id);
}

// Shows the summary or questions, has the owner's next own reply turn it into a ticket (as the prompt
// hook does), then sends the answer with that ticket.
async function answerBank(ctx, answer, options = {}) {
  startOwnerSession(ctx);
  const shown = await run(ctx, ['setup'], options);
  assert.equal(shown.code, 0, shown.err);
  const epoch = new gate.SessionEpochs({ registryOptions: ctx.registryOptions }).get(SESSION);
  const tickets = new BankTickets({ registryOptions: ctx.registryOptions });
  const reference = tickets.pendingFor(SESSION, epoch).bank_reference;
  const ticket = tickets.issue(SESSION, epoch);
  assert.ok(ticket, 'the shown summary gives the next reply a ticket');
  const result = await run(ctx, ['setup', '--answers', `${reference}: ${answer}`, '--ticket', ticket], options);
  return { ...result, shown, reference, ticket };
}
const row = (out, part) => out.split('\n').find(line => line.startsWith('| 1') && line.split(' | ')[1] === part);

test('toolkit governance shows the summary where governance is on, and keeps the old per-app answers while no switch is set', async t => {
  const ctx = fixture(t);
  const present = legacyAnswers(ctx);
  startOwnerSession(ctx);
  const before = fs.readFileSync(path.join(ctx.repo, '.github', 'toolkit-programme.json'), 'utf8');
  for (const command of ['setup', 'refresh']) {
    // The owner asks each time, so the table is shown in full each time.
    new BankTickets({ registryOptions: ctx.registryOptions }).ask(SESSION, new gate.SessionEpochs({ registryOptions: ctx.registryOptions }).get(SESSION));
    const result = await run(ctx, [command], { missing: 6 });
    assert.equal(result.code, 0, result.err);
    // Permissions, and this older programme file (no min_toolkit): refresh governance offers its update.
    // The copies cleanup is a step too: the owner's word is still waited for (it is a Disabled row).
    assert.match(result.out, /^\*\*Governance: on, not ready: 3 steps left\.\*\*$/m);
    assert.match(result.out, /^- \*\*Programme file:\*\* It is behind this Toolkit: one pull request sets min_toolkit to \d+\.\d+\.\d+, so governance waits while a setup part is missing(?:\.| \(the default branch's required checks could not be read)/m, command);
    assert.match(result.out, /^1\. \*\*Question: Bring the programme file up to date\?\*\*$/m, command);
    assert.match(result.out, /^\| # \| What \| Description \| Status \| Recommended \| Other options \|$/m);
    assert.equal(row(result.out, 'Governance'), '| 1 | Governance | Turns governance on | ON | A. CURRENT | B. OFF |');
    assert.equal(row(result.out, 'Auto-merge'), '| 1.1 | Auto-merge | PRs, merge trains, dependabot | OFF | A. CURRENT | B. ON |');
    assert.match(row(result.out, 'Permissions'), /\| OUT OF DATE - 6 to add \(this computer\) \| A\. UPDATE \| - \|$/);
    assert.match(row(result.out, 'Toolkit instruction copies'), /\| OUT OF DATE - 1 file left; say clean up copies \|/);
    assert.doesNotMatch(result.out, /shard/i, 'no parallel CI shards row');
    assert.ok(result.out.includes('\n```powershell\nnode fixture-apply.cjs --apply\n```\n'), 'the owner\'s permissions command, in a PowerShell block');
    assert.doesNotMatch(result.out, /Bank reference|1\.1=|could not note this/);
  }
  assert.equal(present().length, 2, 'no switch read back yet, so the old answers stay');
  assert.equal(fs.readFileSync(path.join(ctx.repo, '.github', 'toolkit-programme.json'), 'utf8'), before, 'showing the summary never writes the binding');
  const json = JSON.parse((await run(ctx, ['setup', '--json'])).out);
  assert.match(json.bank_reference, /^[0-9A-Z]{4}(-[0-9A-Z]{4}){3}$/);
  const unmarked = await run(ctx, ['setup'], { environment: {} });
  assert.match(unmarked.out, /could not note this for this session/, 'a session without a mark is told a chat reply cannot count');
});

test('once the merged switch is read back, refresh and status remove the old per-app answers, never before', async t => {
  const ctx = fixture(t);
  let present = legacyAnswers(ctx);
  ctx.merge(bindingText({ task_prs: { auto_merge: 'after-gates' } }), 25 * 60 * 60 * 1000);
  const stale = await run(ctx, ['refresh']);
  assert.equal(stale.code, 1);
  assert.match(stale.out, /^Toolkit governance could not be shown: a read ran out of time on this computer .*Nothing changed\.\n\n\*\*Next: type toolkit governance again in a moment\.\*\*$/m);
  assert.equal(present().length, 2, 'a stale read is not a read-back');
  ctx.merge(bindingText(AUTO_MERGE_ON));
  const result = await run(ctx, ['refresh']);
  assert.equal(result.code, 0, result.err);
  assert.equal(row(result.out, 'Auto-merge'), CHOSEN_ON());
  assert.equal(present().length, 0, 'the summary read the merged switch back, so the old answers went');
  present = legacyAnswers(ctx);
  ctx.merge(bindingText({ task_prs: { auto_merge: 'off' } }));
  const status = await run(ctx, ['status']);
  assert.match(status.out, /Task auto-merge: off \(every pull request waits for a typed merge\)\./);
  assert.match(status.out, /Removed the old per-app task auto-merge answers/);
  assert.equal(present().length, 0, 'status is a governance read too');
});

test('a change in words with the owner\'s ticket prepares one binding pull request that changes only the switch', async t => {
  const ctx = fixture(t);
  const calls = [];
  const switchTransport = { publishSwitch: (...args) => { calls.push(args); return { number: 12, url: `https://github.com/${SLUG}/pull/12`, head: 'a'.repeat(40) }; } };
  const result = await answerBank(ctx, 'task auto-merge on', { switchTransport });
  assert.equal(result.code, 0, result.err);
  assert.equal(calls.length, 1);
  const [repository, mergedText, text, value] = calls[0];
  assert.equal(repository, SLUG);
  assert.equal(mergedText, ctx.mergedText);
  assert.deepEqual(value, { task_prs: { auto_merge: 'after-gates', merge_train: 'on' }, dependency_updates: { auto_merge: 'patch-minor', github_actions: 'owner' } }, 'one answer: task pull requests, merge trains and Dependabot');
  const proposal = JSON.parse(text);
  assert.deepEqual(proposal.task_prs, { auto_merge: 'after-gates', merge_train: 'on' });
  assert.deepEqual(proposal.dependency_updates, { auto_merge: 'patch-minor', github_actions: 'owner' }, 'a file with no GitHub Actions answer gets the safe default');
  delete proposal.task_prs;
  delete proposal.dependency_updates;
  assert.deepEqual(proposal, JSON.parse(ctx.mergedText), 'nothing else changes, and no reader-only field leaks in');
  assert.ok(result.out.includes(VERSION_LINE), 'the older-copies warning is shown with this release');
  assert.ok(result.out.includes(COPIES_LINE), 'the copies read on this computer, and what could not be read, are stated');
  assert.doesNotMatch(result.out, OWNER_CHECK, 'the owner is not handed a check of every copy');
  assert.match(result.out, /Prepared https:\/\/github\.com\/toolkit-test-fixture\/switch\/pull\/12: it sets auto-merge on for task pull requests, merge trains and Dependabot patch and minor updates, and changes nothing else\. It applies only after you merge it/);
  assert.equal(governance.taskAutoMerge(ctx.repo, ctx.registryOptions).auto_merge, 'off', 'preparing grants nothing');

  const spent = await run(ctx, ['setup', '--answers', `${result.reference}: task auto-merge on`, '--ticket', result.ticket], { switchTransport });
  assert.equal(spent.code, 2, 'a ticket works once');
  assert.match(spent.err, /No live reply ticket from the owner.*nothing was written/);
  const forged = await run(ctx, ['setup', '--answers', `${result.reference}: task auto-merge on`, '--ticket', 'f'.repeat(32)], { switchTransport });
  assert.equal(forged.code, 2, 'an agent cannot make up a ticket');
  assert.equal(calls.length, 1);

  const offline = await answerBank(ctx, 'task auto-merge on');
  assert.equal(offline.code, 2);
  assert.match(offline.err, /no pull request was prepared\. Nothing was written\./);
  const moved = await answerBank(ctx, 'task auto-merge on', { switchTransport: { publishSwitch: () => { throw Object.assign(new Error('x'), { code: 'SWITCH_BASE_CHANGED' }); } } });
  assert.equal(moved.code, 2);
  assert.match(moved.err, /changed since this computer read it/);
  const unread = await answerBank(ctx, 'maybe', { switchTransport });
  assert.equal(unread.code, 0, 'an answer that cannot be read is not a failure');
  assert.match(unread.out, /This was not read as a change: "maybe"\..* Nothing was written\.\n/);
  assert.doesNotMatch(unread.out, /^\| /m, 'the summary is not shown again');
  for (const bad of [['refresh', '--set', 'on'], ['setup', '--answers', 'x'], ['setup', '--answers', 'explain 1.1'], ['setup', '--answers', 'x', '--ticket', 'nothex'], ['status', '--answers', 'x', '--ticket', 'f'.repeat(32)]]) assert.equal((await run(ctx, bad)).code, 2, bad.join(' '));
});

test('a ticket answers only what it was given for: a changed state shows the summary as it stands and writes nothing', async t => {
  const ctx = fixture(t);
  const calls = [];
  const switchTransport = { publishSwitch: (...args) => { calls.push(args); return { number: 12, url: `https://github.com/${SLUG}/pull/12`, head: 'a'.repeat(40) }; } };
  startOwnerSession(ctx);
  await run(ctx, ['setup']);
  const epoch = new gate.SessionEpochs({ registryOptions: ctx.registryOptions }).get(SESSION);
  const tickets = new BankTickets({ registryOptions: ctx.registryOptions });
  const reference = tickets.pendingFor(SESSION, epoch).bank_reference;
  const ticket = tickets.issue(SESSION, epoch);
  ctx.merge(bindingText(AUTO_MERGE_ON));
  const result = await run(ctx, ['setup', '--answers', `${reference}: task auto-merge off`, '--ticket', ticket], { switchTransport });
  assert.equal(result.code, 0);
  // The ticket keeps what was shown part by part, so the line names the part that changed.
  assert.match(result.out, /^What Toolkit showed has changed since, so the answer was not used and nothing was written\. What changed: Auto-merge\. Here it is as it stands now:$/m);
  assert.equal(row(result.out, 'Auto-merge'), CHOSEN_ON());
  assert.equal(calls.length, 0);
  const other = await run(ctx, ['setup', '--answers', `${reference}: task auto-merge off`, '--ticket', ticket], { switchTransport, environment: { TOOLKIT_HOST_SESSION: 'another-session' } });
  assert.equal(other.code, 2, 'another session cannot spend it either');
});

test('a cloud session shows the summary but says a chat answer cannot be recorded there, and refuses an answer', async t => {
  const ctx = fixture(t);
  startOwnerSession(ctx);
  const cloud = { TOOLKIT_HOST_SESSION: SESSION, CLAUDE_CODE_REMOTE: 'true' };
  const shown = await run(ctx, ['setup'], { environment: cloud });
  assert.equal(shown.code, 0, shown.err);
  assert.ok(row(shown.out, 'Auto-merge'));
  assert.match(shown.out, /This is a cloud session, .* an answer in this chat cannot be recorded\. Answer from a Remote Control session on your computer, or run .* in your own terminal\./);
  const epoch = new gate.SessionEpochs({ registryOptions: ctx.registryOptions }).get(SESSION);
  assert.equal(new BankTickets({ registryOptions: ctx.registryOptions }).pendingFor(SESSION, epoch), null, 'nothing is noted for a reply');
  const answered = await run(ctx, ['setup', '--answers', 'ABCD-EFGH-JKMN-PQRS: task auto-merge on', '--ticket', 'a'.repeat(32)], { environment: cloud });
  assert.notEqual(answered.code, 0);
  assert.match(answered.err, /This is a cloud session.*Nothing was written\./);
});

test('the permissions step gives the owner one command to run themselves when lines are outdated, never the blocks', async t => {
  const ctx = fixture(t);
  startOwnerSession(ctx);
  const update = await run(ctx, ['setup'], { missing: 3 });
  assert.equal(update.code, 0, update.err);
  assert.match(update.out, /^- \*\*Permissions \(Claude Code, this computer\):\*\* Lets agents run Toolkit's own commands without asking each time: it adds 3 Toolkit lines\. Run it in PowerShell; it shows the changes and waits for Enter\.$/m);
  assert.ok(update.out.includes('\n```powershell\nnode fixture-apply.cjs --apply\n```\n'), 'the command sits in Toolkit\'s own PowerShell block, so the app keeps its quotes straight and gives it a Run button');
  assert.match(update.out, /Never run a command above yourself\./);
  assert.equal(update.out.match(/^Agents: /gm).length, 1, 'one Agents line, the last');
  const none = await run(ctx, ['setup'], { missing: 0 });
  assert.doesNotMatch(none.out, /fixture-apply/);
});

test('where governance is off, task auto-merge is asked only after turning it back on', async t => {
  const ctx = fixture(t);
  recordMerged(ctx.repo, { registryPath: ctx.registryPath, text: JSON.stringify({ schema: 'toolkit.programme-binding.v2', repository: SLUG, governance: 'disabled' }) });
  startOwnerSession(ctx);
  const shown = await run(ctx, ['setup']);
  assert.match(shown.out, /^\*\*Step 1 of 7: GitHub governance\*\*$/m);
  assert.match(shown.out, /^1\. \*\*Question: Turn GitHub governance back on for [^*\n]+\?\*\*\n {3}- \*\*A\. Yes \(recommended\):\*\* [^\n]+\n {3}- \*\*B\. No:\*\* [^\n]+$/m);
  assert.doesNotMatch(shown.out, /Step 3 of 7/, 'task auto-merge is not shown on its own');
  const alone = await answerBank(ctx, '3A');
  assert.match(alone.out, /"3A" answers step 3, but this is step 1\./);
  assert.match(alone.out, /Nothing was written/);
  // Turning it back on leads on to task auto-merge, the next step, shown in the same output.
  const turned = await answerBank(ctx, '1A');
  assert.match(turned.out, /^Done: yes\. It turns on when the setup pull request merges in step 4\.$/m);
  assert.match(turned.out, /^\*\*Step 3 of 7: Auto-merge\*\*$/m);
});

// One answer sets all three (INT-TK421-1511): off turns merge trains and Dependabot off with task
// pull requests, and a GitHub Actions answer the file holds stays. Red on the parent branch: off
// changed task auto-merge only and left Dependabot merging on its own.
test('the one auto-merge answer sets task pull requests, merge trains and Dependabot together, either way', async t => {
  const ctx = fixture(t);
  const calls = [];
  const switchTransport = { publishSwitch: (...args) => { calls.push(args); return { number: 13, url: `https://github.com/${SLUG}/pull/13`, head: 'a'.repeat(40) }; } };
  startOwnerSession(ctx);
  ctx.merge(bindingText({ task_prs: { auto_merge: 'after-gates', merge_train: 'off' }, dependency_updates: { auto_merge: 'patch-minor', github_actions: 'auto-merge' } }));
  startOwnerSession(ctx);
  assert.equal(row((await run(ctx, ['setup'])).out, 'Auto-merge'), CHOSEN_ON(', merge trains off'));
  const off = await answerBank(ctx, 'task auto-merge off', { switchTransport });
  assert.equal(off.code, 0, off.err);
  assert.deepEqual(calls.at(-1)[3], { task_prs: { auto_merge: 'off', merge_train: 'off' }, dependency_updates: { auto_merge: 'off' } });
  const written = JSON.parse(calls.at(-1)[2]);
  assert.deepEqual([written.task_prs, written.dependency_updates], [{ auto_merge: 'off', merge_train: 'off' }, { auto_merge: 'off', github_actions: 'auto-merge' }], 'the GitHub Actions answer stays');
  ctx.merge(bindingText({ task_prs: { auto_merge: 'off', merge_train: 'off' }, dependency_updates: { auto_merge: 'off', github_actions: 'owner' } }));
  startOwnerSession(ctx);
  assert.equal(row((await run(ctx, ['setup'])).out, 'Auto-merge'), '| 1.1 | Auto-merge | PRs, merge trains, dependabot | OFF | A. CURRENT | B. ON |');
  const already = await answerBank(ctx, 'task auto-merge off', { switchTransport });
  assert.match(already.out, /^Auto-merge is already off for task pull requests, merge trains and Dependabot\. Nothing changed\.$/m);
  assert.equal(calls.length, 1, 'nothing prepared when every value is already set');
  const on = await answerBank(ctx, 'task auto-merge on', { switchTransport });
  assert.equal(on.code, 0, on.err);
  assert.deepEqual(calls.at(-1)[3], { task_prs: { auto_merge: 'after-gates', merge_train: 'on' }, dependency_updates: { auto_merge: 'patch-minor' } });
});

// G2 M1 on PR 1730: "already set" compares the values the file's readers use, where no merge_train means
// on, no Dependabot auto_merge means off and no github_actions means owner. Red before: this repository's
// own shape answering on prepared a pull request that only added "merge_train": "on".
test('an answer already in effect through a missing key prepares nothing', async t => {
  const SHAPES = [
    ['on', { task_prs: { auto_merge: 'after-gates' }, dependency_updates: { auto_merge: 'patch-minor', github_actions: 'owner' } }],
    ['on', { task_prs: { auto_merge: 'after-gates', merge_train: 'on' }, dependency_updates: { auto_merge: 'patch-minor' } }],
    ['off', { task_prs: { auto_merge: 'off', merge_train: 'off' } }],
  ];
  for (const [answer, shape] of SHAPES) {
    const ctx = fixture(t);
    const calls = [];
    const switchTransport = { publishSwitch: (...args) => { calls.push(args); return { number: 13, url: `https://github.com/${SLUG}/pull/13`, head: 'a'.repeat(40) }; } };
    startOwnerSession(ctx);
    ctx.merge(bindingText(shape));
    startOwnerSession(ctx);
    const said = await answerBank(ctx, `task auto-merge ${answer}`, { switchTransport });
    assert.match(said.out, new RegExp(`^Auto-merge is already ${answer} for task pull requests, merge trains and Dependabot\\. Nothing changed\\.$`, 'm'), JSON.stringify(shape));
    assert.equal(calls.length, 0, `nothing prepared: ${JSON.stringify(shape)}`);
  }
});

test('the switch pull request keeps the merged formatting: a compact binding gains one member, a set value is replaced in place', async t => {
  const ctx = fixture(t);
  const texts = [];
  const switchTransport = { publishSwitch: (repository, mergedText, text) => { texts.push(text); return { number: 3, url: `https://github.com/${SLUG}/pull/3`, head: 'a'.repeat(40) }; } };
  const DEPS_ON = '"dependency_updates": { "auto_merge": "patch-minor", "github_actions": "owner" }';
  const compact = JSON.stringify(JSON.parse(bindingText()));
  ctx.merge(compact);
  assert.equal((await answerBank(ctx, 'task auto-merge on', { switchTransport })).code, 0);
  assert.equal(texts.at(-1), `${compact.slice(0, -1)},"task_prs":{"auto_merge":"after-gates","merge_train":"on"},"dependency_updates":{"auto_merge":"patch-minor","github_actions":"owner"}}`);
  // Each value set in place inside its own section; a member a section lacks joins it there.
  const set = bindingText(AUTO_MERGE_ON);
  ctx.merge(set);
  assert.equal((await answerBank(ctx, 'task auto-merge off', { switchTransport })).code, 0);
  assert.equal(texts.at(-1), set.replace('"auto_merge": "after-gates"\n  }', '"auto_merge": "off",\n    "merge_train": "off"\n  }').replace('"auto_merge": "patch-minor"', '"auto_merge": "off"'));
  const crlf = bindingText().replace(/\n/g, '\r\n');
  ctx.merge(crlf);
  assert.equal((await answerBank(ctx, 'task auto-merge on', { switchTransport })).code, 0);
  assert.equal(texts.at(-1), crlf.replace(/\r\n\}\r\n$/, `,\r\n  "task_prs": { "auto_merge": "after-gates", "merge_train": "on" },\r\n  ${DEPS_ON}\r\n}\r\n`));
  // A switch task_prs does not hold yet joins it in place, in its layout.
  const inline = bindingText({ task_prs: { merge_train: 'on' } }).replace(/"task_prs": \{[^}]*\}/, '"task_prs": { "merge_train": "on" }');
  ctx.merge(inline);
  assert.equal((await answerBank(ctx, 'task auto-merge on', { switchTransport })).code, 0);
  assert.equal(texts.at(-1), inline.replace('"merge_train": "on" }', '"merge_train": "on", "auto_merge": "after-gates" }').replace(/\n\}\n$/, `,\n  ${DEPS_ON}\n}\n`));
});

test('turning governance on carries the switch in the same enable proposal, for a version 1 or 2 working binding', async t => {
  for (const version of [1, 2]) {
    const ctx = fixture(t);
    const binding = JSON.parse(bindingText());
    const working = version === 2 ? binding : { schema: 'toolkit.programme-binding.v1', repository: SLUG, parent_issue: 1, record_prefix: 'INT-FX', writer_prefix: 'FX', store: binding.store, required_checks: binding.required_checks };
    fs.writeFileSync(path.join(ctx.repo, '.github', 'toolkit-programme.json'), `${JSON.stringify(working, null, 2)}\n`);
    recordAbsent(ctx.repo, { registryPath: ctx.registryPath });
    const published = [];
    let open = [];
    const proposal = { repository: SLUG, number: 4, head: 'e'.repeat(40), url: `https://github.com/${SLUG}/pull/4`, state: 'open', answer: 'yes' };
    const proposalTransport = { list: () => open, publish: (repository, prepared, files) => { published.push({ prepared, files }); open = [proposal]; return proposal; }, read: () => proposal };
    const result = await run(ctx, ['setup'], { interactive: true, answers: ['1A', '3A'], proposalTransport });
    assert.equal(result.code, 0, result.out + result.err);
    assert.equal(result.asked.length, 2, 'the owner\'s own terminal reads one reply per step: governance, then task auto-merge');
    assert.doesNotMatch(result.out, /Step 2 of 7/, 'the prepared programme file names the store, so step 2 is not asked');
    assert.equal(published.length, 1, `version ${version}`);
    const text = published[0].files['.github/toolkit-programme.json'];
    assert.deepEqual(JSON.parse(text).task_prs, { auto_merge: 'after-gates', merge_train: 'on' }, `version ${version}`);
    assert.deepEqual(JSON.parse(text).dependency_updates, { auto_merge: 'patch-minor', github_actions: 'owner' }, `version ${version}: the same answer covers Dependabot`);
    assert.equal(JSON.parse(text).schema, 'toolkit.programme-binding.v2');
    // Step 4 gives one line for a copy here that is too old to read the programme file, and no copies list.
    assert.match(result.out, /^A Toolkit copy older than \d+\.\d+\.\d+ on this computer reads this repository as ERROR until it updates\.$/m);
    assert.ok(!result.out.includes(COPIES_LINE), 'no list of the copies');
    assert.doesNotMatch(result.out, OWNER_CHECK, 'the turn-on summary hands the owner no check of every copy');
    assert.equal(governance.taskAutoMerge(ctx.repo, ctx.registryOptions).answered, false, 'a pending proposal grants nothing');
  }
  assert.equal(switchNote({ governance: 'enabled' }), '', 'an enable proposal without the switch says nothing about it');
  const note = switchNote({ governance: 'enabled', task_prs: { auto_merge: 'after-gates' } });
  assert.match(note, /sets this repository's switches: `task_prs\.auto_merge` to `after-gates`/);
  assert.ok(note.includes(VERSION_LINE), 'the enable pull request warns about older copies');
  assert.ok(!note.includes('Toolkit copies on this computer'), 'a pull request body carries no one computer\'s copies');
  assert.doesNotMatch(note, OWNER_CHECK);
});

test('the copies line names what was read on this computer and what could not be read', () => {
  assert.equal(governance.toolkitCopiesLine(COPIES, VERSION), COPIES_LINE);
  const beyond = 'Toolkit cannot read the copies on other computers or in cloud sessions.';
  assert.equal(governance.toolkitCopiesLine({ copies: [{ label: 'managed checkout', state: 'absent', detail: '' }] }, VERSION), `Toolkit found no copy of itself to read on this computer. ${beyond}`);
  assert.equal(governance.toolkitCopiesLine(null, VERSION), `Toolkit could not read its copies on this computer. ${beyond}`);
  assert.equal(governance.toolkitCopiesLine(COPIES, null), `Toolkit could not read its copies on this computer. ${beyond}`, 'without its own release nothing is compared');
});

test('the summary turns governance off without the terminal, and a chat answer needs the owner\'s ticket', async t => {
  const ctx = fixture(t);
  const published = [];
  let open = [];
  const proposal = { repository: SLUG, number: 5, head: 'e'.repeat(40), url: `https://github.com/${SLUG}/pull/5`, state: 'open', answer: 'no' };
  let outcome = 'open';
  const proposalTransport = { list: () => open, canWrite: () => true, outcome: () => outcome,
    publishOff: repository => { published.push(repository); open = [proposal]; return { number: 5, head: proposal.head, kept: [] }; }, read: () => proposal };
  const noTicket = await run(ctx, ['setup', '--answers', 'AAAA-AAAA-AAAA-AAAA: turn off governance', '--ticket', 'a'.repeat(32)], { proposalTransport });
  assert.equal(noTicket.code, 2);
  assert.equal(published.length, 0, 'nothing is prepared without the owner\'s ticket');
  // The summary's turn off governance shows the turn-off card; its Turn off, with the owner's own ticket, opens the pull request.
  const card = await answerBank(ctx, 'turn off governance', { proposalTransport });
  assert.equal(card.code, 0, card.err);
  assert.match(card.out, /^1\. \*\*Question: Turn off governance for [^*\n]+\?\*\*\n {3}- \*\*A\. Turn off \(recommended\):\*\* [^\n]+\n {3}- \*\*B\. Keep on:\*\* [^\n]+$/m);
  assert.equal(published.length, 0, 'the card first');
  const epoch = new gate.SessionEpochs({ registryOptions: ctx.registryOptions }).get(SESSION);
  const tickets = new BankTickets({ registryOptions: ctx.registryOptions });
  const off = await run(ctx, ['setup', '--answers', `${tickets.pendingFor(SESSION, epoch).bank_reference}: Turn off`, '--ticket', tickets.issue(SESSION, epoch)], { proposalTransport });
  assert.equal(off.code, 0, off.err + off.out);
  assert.deepEqual(published, [SLUG]);

  // It merged (here as an older disabled programme file): the turn-off ends, with no App to ask about.
  outcome = 'merged';
  recordMerged(ctx.repo, { registryPath: ctx.registryPath, text: JSON.stringify({ schema: 'toolkit.programme-binding.v2', repository: SLUG, governance: 'disabled' }) });
  startOwnerSession(ctx);
  const noApp = args => ({ ok: true, value: { total_count: 0, [/variables/.test(args[0]) ? 'variables' : 'secrets']: [] } });
  const ended = await run(ctx, ['setup'], { proposalTransport, appReader: noApp });
  assert.match(ended.out, /^Done: no App on /m, ended.out + ended.err);
  const disabled = await run(ctx, ['setup'], { appReader: noApp });
  assert.equal(disabled.code, 0);
  assert.match(disabled.out, /^1\. \*\*Question: Turn GitHub governance back on for [^*\n]+\?\*\*\n {3}- \*\*A\. Yes \(recommended\):\*\* [^\n]+\n {3}- \*\*B\. No:\*\* [^\n]+$/m);
  const kept = await answerBank(ctx, '1B');
  assert.equal(kept.code, 0, kept.err);
  assert.match(kept.out, /^Kept off\. Nothing changed\.$/m);
  const unanswered = await run(ctx, ['setup'], { interactive: true, answers: ['maybe'] });
  assert.equal(unanswered.code, 1);
  assert.match(unanswered.out, /"maybe" is not one of this step's answers\. Step 1 takes A \(Yes\), B \(No\)\. Nothing was written\./);
});

// 1460 G2 L2: turning governance back on from off gave no App line at all, while a first turn-on does.
// Every turn-on now gives the owner's two commands in the summary after the merge.
test('turning governance back on from off says the two commands come after the merge, and staying off changes nothing', async t => {
  const ctx = fixture(t);
  fs.writeFileSync(path.join(ctx.repo, '.github', 'toolkit-programme.json'), bindingText());
  recordMerged(ctx.repo, { registryPath: ctx.registryPath, text: JSON.stringify({ schema: 'toolkit.programme-binding.v2', repository: SLUG, governance: 'disabled' }) });
  const proposal = { repository: SLUG, number: 6, head: 'e'.repeat(40), url: `https://github.com/${SLUG}/pull/6`, state: 'open', answer: 'yes' };
  let open = [];
  const proposalTransport = { list: () => open, publish: () => { open = [proposal]; return proposal; }, read: () => proposal };
  const kept = await run(ctx, ['setup'], { interactive: true, answers: ['1B'], proposalTransport });
  assert.equal(kept.code, 0, kept.err);
  assert.match(kept.out, /^Kept off\. Nothing changed\.$/m);
  const on = await run(ctx, ['setup'], { interactive: true, answers: ['1A', '3A'], proposalTransport });
  assert.equal(on.code, 0, on.err + on.out);
  assert.match(on.out, /^- \*\*Pull request:\*\* https:\/\/github\.com\/toolkit-test-fixture\/switch\/pull\/6 turns governance on for toolkit-test-fixture\/switch: /m);
  assert.match(on.out, /^Running: waiting for its checks, then Toolkit's merge card asks you\.$/m);
});

// A gh stand-in for the transport: answers each `gh api` call from `routes` and records writes.
function fakeGh(routes) {
  const calls = [];
  const runner = (args, input) => {
    calls.push({ args, input });
    if (args[0] === 'auth') return '';
    const endpoint = args[1];
    const method = args.includes('--method') ? args[args.indexOf('--method') + 1] : (input === undefined ? 'GET' : 'POST');
    for (const [pattern, reply] of routes) if (pattern.test(`${method} ${endpoint}`)) return JSON.stringify(typeof reply === 'function' ? reply(input) : reply);
    throw Object.assign(new Error('PROPOSAL_NOT_FOUND'), { code: 'PROPOSAL_NOT_FOUND' });
  };
  return { calls, runner };
}

test('the switch transport refuses a moved default branch and opens a pull request that is not a governance proposal', () => {
  const merged = bindingText();
  const proposal = bindingText({ task_prs: { auto_merge: 'after-gates' } });
  const base = 'b'.repeat(40);
  const routes = (current) => [
    [/^GET user$/, { login: 'owner' }],
    [/^GET repos\/toolkit-test-fixture\/switch$/, { default_branch: 'main' }],
    [/^GET repos\/toolkit-test-fixture\/switch\/git\/ref\/heads\/main$/, { object: { sha: base } }],
    [/^GET repos\/toolkit-test-fixture\/switch\/contents\/\.github\/toolkit-programme\.json\?ref=/, { type: 'file', encoding: 'base64', content: Buffer.from(current).toString('base64'), sha: 'c'.repeat(40) }],
    [/^GET repos\/toolkit-test-fixture\/switch\/pulls\?state=open&head=/, []],
    [/^POST repos\/toolkit-test-fixture\/switch\/git\/refs$/, { ref: 'x' }],
    [/^PUT repos\/toolkit-test-fixture\/switch\/contents\/\.github\/toolkit-programme\.json$/, { commit: { sha: 'd'.repeat(40) } }],
    [/^POST repos\/toolkit-test-fixture\/switch\/pulls$/, input => ({ number: 7, html_url: `https://github.com/${SLUG}/pull/7`, body: input.body })],
  ];
  const moved = fakeGh(routes(bindingText({ required_checks: ['validate', 'other'] })));
  assert.throws(() => new GitHubProposalTransport({ run: moved.runner }).publishSwitch(SLUG, merged, proposal, ON_CHANGES), { code: 'SWITCH_BASE_CHANGED' });
  assert.ok(!moved.calls.some(call => /git\/refs$|pulls$/.test(call.args[1] || '') && call.input !== undefined), 'nothing written');

  const gh = fakeGh(routes(merged));
  const result = new GitHubProposalTransport({ run: gh.runner }).publishSwitch(SLUG, merged, proposal, ON_CHANGES);
  assert.equal(result.number, 7);
  const put = gh.calls.find(call => call.args.includes('PUT'));
  assert.equal(Buffer.from(put.input.content, 'base64').toString('utf8'), proposal);
  assert.match(put.input.branch, /^toolkit\/switches-auto-merge-on-[0-9a-f]{32}$/);
  const pr = gh.calls.find(call => /pulls$/.test(call.args[1]) && call.input);
  assert.equal(pr.input.base, 'main');
  assert.ok(!pr.input.body.includes(MARKER), 'never read as a governance decision');
  assert.match(pr.input.body, /changes only `task_prs\.auto_merge`, `task_prs\.merge_train`, `dependency_updates\.auto_merge` and `dependency_updates\.github_actions`.*Dependabot auto-merge on: a patch or minor Dependabot update merges once the required checks pass\..*It applies only after the owner merges it/s);
  assert.equal(pr.input.title, 'Set auto-merge on for this repository');
  assert.ok(pr.input.body.includes(VERSION_LINE), 'the switch pull request warns about older copies');
  assert.doesNotMatch(pr.input.body, OWNER_CHECK, 'the switch pull request hands the owner no check of every copy');
});

test('the programme file update refuses a moved default branch or a second open update, and opens one pull request that is not a governance proposal', () => {
  const merged = bindingText({ required_checks: [], min_toolkit: '3.137.0' });
  const update = { min_toolkit: { from: '3.137.0', to: '3.202.0' }, required_checks: ['Quote Basis click budget', 'plain-text'], added: ['Quote Basis click budget', 'plain-text'], branchUnread: false };
  const text = bindingText({ required_checks: update.required_checks, min_toolkit: '3.202.0' });
  const base = 'b'.repeat(40);
  const routes = (current, open = []) => [
    [/^GET user$/, { login: 'owner' }],
    [/^GET repos\/toolkit-test-fixture\/switch$/, { default_branch: 'main' }],
    [/^GET repos\/toolkit-test-fixture\/switch\/git\/ref\/heads\/main$/, { object: { sha: base } }],
    [/^GET repos\/toolkit-test-fixture\/switch\/contents\/\.github\/toolkit-programme\.json\?ref=/, { type: 'file', encoding: 'base64', content: Buffer.from(current).toString('base64'), sha: 'c'.repeat(40) }],
    [/^GET repos\/toolkit-test-fixture\/switch\/pulls\?state=open&head=/, []],
    [/^GET repos\/toolkit-test-fixture\/switch\/pulls\?state=open&per_page=100$/, open],
    [/^POST repos\/toolkit-test-fixture\/switch\/git\/refs$/, { ref: 'x' }],
    [/^PUT repos\/toolkit-test-fixture\/switch\/contents\/\.github\/toolkit-programme\.json$/, { commit: { sha: 'd'.repeat(40) } }],
    [/^POST repos\/toolkit-test-fixture\/switch\/pulls$/, input => ({ number: 8, html_url: `https://github.com/${SLUG}/pull/8`, body: input.body })],
  ];
  const wrote = calls => calls.some(call => call.input !== undefined && /git\/refs$|pulls$|contents\//.test(call.args[1] || ''));
  const moved = fakeGh(routes(bindingText()));
  assert.throws(() => new GitHubProposalTransport({ run: moved.runner }).publishProgrammeUpdate(SLUG, merged, text, update), { code: 'SWITCH_BASE_CHANGED' });
  assert.ok(!wrote(moved.calls), 'nothing written over a moved default branch');
  const waiting = fakeGh(routes(merged, [{ number: 5, url: `https://github.com/${SLUG}/pull/5`, ref: `toolkit/programme-update-${'e'.repeat(32)}`, repo: SLUG }]));
  assert.throws(() => new GitHubProposalTransport({ run: waiting.runner }).publishProgrammeUpdate(SLUG, merged, text, update), { code: 'UPDATE_PR_OPEN', url: `https://github.com/${SLUG}/pull/5` });
  assert.ok(!wrote(waiting.calls), 'never a second update beside an open one');

  const gh = fakeGh(routes(merged));
  const result = new GitHubProposalTransport({ run: gh.runner }).publishProgrammeUpdate(SLUG, merged, text, update);
  assert.equal(result.number, 8);
  const put = gh.calls.find(call => call.args.includes('PUT'));
  assert.equal(Buffer.from(put.input.content, 'base64').toString('utf8'), text);
  assert.match(put.input.branch, /^toolkit\/programme-update-[0-9a-f]{32}$/);
  const pr = gh.calls.find(call => /pulls$/.test(call.args[1]) && call.input);
  assert.equal(pr.input.base, 'main');
  assert.equal(pr.input.title, 'Bring the programme file up to date');
  assert.ok(!pr.input.body.includes(MARKER), 'never read as a governance decision');
  assert.match(pr.input.body, /^This sets min_toolkit to 3\.202\.0 \(now 3\.137\.0\), so governance waits while a setup part is missing, and adds "Quote Basis click budget" and "plain-text" to the required checks in `\.github\/toolkit-programme\.json`\. Nothing else changes\./);
  assert.match(pr.input.body, /the checks already listed stay.*It applies only after the owner merges it\./s);
  assert.doesNotMatch(pr.input.body, /UAT:|only raises min_toolkit/, 'more than a raise keeps the owner\'s merge');
});

// An open update an older Toolkit made is read with its head's programme file, and raised in place on
// its own branch: never over a moved default branch or a branch pushed since it was read. Red on the
// base: no head file was read and raiseProgrammeUpdate did not exist.
test('an open programme file update is read with its file and raised in place on its own branch', () => {
  const merged = bindingText({ required_checks: [], min_toolkit: '3.208.0' });
  const update = { min_toolkit: { from: '3.208.0', to: '3.237.0' }, required_checks: [], added: [], branchUnread: false };
  const text = bindingText({ required_checks: [], min_toolkit: '3.237.0' });
  const older = bindingText({ required_checks: [], min_toolkit: '3.230.0' });
  const base = 'b'.repeat(40), head = 'e'.repeat(40), ref = `toolkit/programme-update-${'e'.repeat(32)}`;
  const file = value => ({ type: 'file', encoding: 'base64', content: Buffer.from(value).toString('base64'), sha: 'c'.repeat(40) });
  const routes = ({ current = merged, branchAt = head } = {}) => [
    [/^GET user$/, { login: 'owner' }],
    [/^GET repos\/toolkit-test-fixture\/switch$/, { default_branch: 'main' }],
    [/^GET repos\/toolkit-test-fixture\/switch\/git\/ref\/heads\/main$/, { object: { sha: base } }],
    [new RegExp(`^GET repos/toolkit-test-fixture/switch/git/ref/heads/${ref}$`), { object: { sha: branchAt } }],
    [/^GET repos\/toolkit-test-fixture\/switch\/pulls\?state=open&per_page=100$/, [{ number: 5, url: `https://github.com/${SLUG}/pull/5`, ref, repo: SLUG, sha: head, base: 'main' }]],
    [new RegExp(`^GET repos/toolkit-test-fixture/switch/compare/main\\.\\.\\.${head}$`), { behind_by: 2 }],
    [/^PUT repos\/toolkit-test-fixture\/switch\/pulls\/5\/update-branch$/, { message: 'Updating pull request branch.' }],
    [new RegExp(`^GET repos/toolkit-test-fixture/switch/contents/\\.github/toolkit-programme\\.json\\?ref=${head}$`), file(older)],
    [/^GET repos\/toolkit-test-fixture\/switch\/contents\/\.github\/toolkit-programme\.json\?ref=/, file(current)],
    [/^PUT repos\/toolkit-test-fixture\/switch\/contents\/\.github\/toolkit-programme\.json$/, { commit: { sha: 'd'.repeat(40) } }],
    [/^PATCH repos\/toolkit-test-fixture\/switch\/pulls\/5$/, input => ({ number: 5, body: input.body })],
  ];
  const wrote = calls => calls.some(call => call.input !== undefined && /contents\/|pulls\/5$/.test(call.args[1] || ''));
  const gh = fakeGh(routes());
  const open = new GitHubProposalTransport({ run: gh.runner }).openProgrammeUpdate(SLUG);
  // With its base branch and how far behind it the update is, so one behind is brought up to date first.
  assert.deepEqual(open, { number: 5, url: `https://github.com/${SLUG}/pull/5`, ref, head, text: older, base: 'main', behind: 2 }, 'the open update comes with its own file');
  assert.equal(wrote(gh.calls), false, 'reading writes nothing');
  // GitHub's own update for that pull request, pinned to the head read, and nothing else.
  const updating = fakeGh(routes());
  assert.equal(new GitHubProposalTransport({ run: updating.runner }).updateProgrammeUpdate(SLUG, open), true);
  assert.deepEqual(updating.calls.filter(call => call.input !== undefined).map(call => [call.args[1], call.input]), [[`repos/${SLUG}/pulls/5/update-branch`, { expected_head_sha: head }]]);
  assert.throws(() => new GitHubProposalTransport({ run: updating.runner }).updateProgrammeUpdate(SLUG, { ...open, ref: 'feature/other' }), { code: 'PROPOSAL_BRANCH_CHANGED' });
  const result = new GitHubProposalTransport({ run: gh.runner }).raiseProgrammeUpdate(SLUG, open, merged, text, update);
  assert.deepEqual(result, { number: 5, url: `https://github.com/${SLUG}/pull/5`, head: 'd'.repeat(40), base: 'main' });
  const put = gh.calls.find(call => call.args.includes('PUT'));
  assert.equal(Buffer.from(put.input.content, 'base64').toString('utf8'), text);
  assert.equal(put.input.branch, ref, 'on the open update\'s own branch, never a new one');
  assert.equal(put.input.sha, 'c'.repeat(40));
  const patch = gh.calls.find(call => call.args.includes('PATCH'));
  assert.equal(patch.input.title, 'Bring the programme file up to date');
  assert.match(patch.input.body, /^This sets min_toolkit to 3\.237\.0 \(now 3\.208\.0\) in `\.github\/toolkit-programme\.json`\. Nothing else changes\./);
  // Row 29 (owner pick A): a raise alone says it lands under task auto-merge and carries the UAT line
  // the merge-scope check reads; the publish test above (more than a raise) keeps the owner's merge.
  assert.match(patch.input.body, /\n\nIt only raises min_toolkit, so where task auto-merge is on it lands once its checks pass, with one notice after and no merge card; elsewhere it applies only after the owner merges it\. After the merge/);
  assert.match(patch.input.body, /\n\nUAT: NOT_REQUIRED \(it only raises min_toolkit; nothing for the owner to try\)$/);
  assert.ok(!gh.calls.some(call => /git\/refs$|pulls$/.test(call.args[1] || '') && call.input !== undefined), 'no new branch or pull request');
  const pushed = fakeGh(routes({ branchAt: 'a'.repeat(40) }));
  assert.throws(() => new GitHubProposalTransport({ run: pushed.runner }).raiseProgrammeUpdate(SLUG, open, merged, text, update), { code: 'PROPOSAL_BRANCH_CHANGED' });
  assert.equal(wrote(pushed.calls), false, 'nothing written over a branch pushed since it was read');
  const moved = fakeGh(routes({ current: bindingText() }));
  assert.throws(() => new GitHubProposalTransport({ run: moved.runner }).raiseProgrammeUpdate(SLUG, open, merged, text, update), { code: 'SWITCH_BASE_CHANGED' });
  assert.equal(wrote(moved.calls), false, 'nothing written over a moved default branch');
});

// ci_shards is retired: the reader still accepts it, but a switch pull request drops it.
const RETIRED = '  "ci_shards": { "answer": "yes", "offered_at": "2026-11-01T00:00:00Z" },\n';
const withRetired = text => text.replace('  "required_checks"', `${RETIRED}  "required_checks"`);

test('a switch pull request drops the retired ci_shards line in the same diff and changes nothing else', async t => {
  const ctx = fixture(t);
  const calls = [];
  const switchTransport = { publishSwitch: (...args) => { calls.push(args); return { number: 4, url: `https://github.com/${SLUG}/pull/4`, head: 'a'.repeat(40) }; } };
  for (const [layout, extra, change] of [['pretty, switch added', {}, 'task auto-merge on'], ['pretty, switch set in place', { task_prs: { auto_merge: 'after-gates' } }, 'task auto-merge off']]) {
    const plain = bindingText(extra);
    ctx.merge(plain);
    assert.equal((await answerBank(ctx, change, { switchTransport })).code, 0, layout);
    const before = calls.at(-1)[2];
    const carried = withRetired(plain);
    assert.notEqual(carried, plain, 'the fixture carries the key');
    ctx.merge(carried);
    assert.equal((await answerBank(ctx, change, { switchTransport })).code, 0, layout);
    const [, mergedText, text] = calls.at(-1);
    assert.equal(mergedText, carried, `${layout}: the pull request starts from the exact merged text`);
    assert.equal(text, before, `${layout}: the only other change is the removed ci_shards line`);
  }
  // A compact or CRLF binding keeps its layout too, and a key at the end takes the comma before it.
  const compact = JSON.stringify({ ...JSON.parse(bindingText()), ci_shards: { answer: 'yes', offered_at: '2026-11-01T00:00:00Z' } });
  ctx.merge(compact);
  assert.equal((await answerBank(ctx, 'task auto-merge on', { switchTransport })).code, 0);
  assert.equal(calls.at(-1)[2], `${JSON.stringify(JSON.parse(bindingText())).slice(0, -1)},"task_prs":{"auto_merge":"after-gates","merge_train":"on"},"dependency_updates":{"auto_merge":"patch-minor","github_actions":"owner"}}`);
  const crlf = withRetired(bindingText()).replace(/\n/g, '\r\n');
  ctx.merge(crlf);
  assert.equal((await answerBank(ctx, 'task auto-merge on', { switchTransport })).code, 0);
  assert.equal(calls.at(-1)[2], bindingText().replace(/\n/g, '\r\n').replace(/\r\n\}\r\n$/, ',\r\n  "task_prs": { "auto_merge": "after-gates", "merge_train": "on" },\r\n  "dependency_updates": { "auto_merge": "patch-minor", "github_actions": "owner" }\r\n}\r\n'));
});

test('the switch pull request text names the retired line it deletes, and only when it deletes one', () => {
  const routes = current => [
    [/^GET user$/, { login: 'owner' }],
    [/^GET repos\/toolkit-test-fixture\/switch$/, { default_branch: 'main' }],
    [/^GET repos\/toolkit-test-fixture\/switch\/git\/ref\/heads\/main$/, { object: { sha: 'b'.repeat(40) } }],
    [/^GET repos\/toolkit-test-fixture\/switch\/contents\/\.github\/toolkit-programme\.json\?ref=/, { type: 'file', encoding: 'base64', content: Buffer.from(current).toString('base64'), sha: 'c'.repeat(40) }],
    [/^GET repos\/toolkit-test-fixture\/switch\/pulls\?state=open&head=/, []],
    [/^POST repos\/toolkit-test-fixture\/switch\/git\/refs$/, { ref: 'x' }],
    [/^PUT repos\/toolkit-test-fixture\/switch\/contents\/\.github\/toolkit-programme\.json$/, { commit: { sha: 'd'.repeat(40) } }],
    [/^POST repos\/toolkit-test-fixture\/switch\/pulls$/, input => ({ number: 8, html_url: `https://github.com/${SLUG}/pull/8`, body: input.body })],
  ];
  const proposal = bindingText({ task_prs: { auto_merge: 'after-gates' } });
  const body = merged => {
    const gh = fakeGh(routes(merged));
    new GitHubProposalTransport({ run: gh.runner }).publishSwitch(SLUG, merged, proposal, ON_CHANGES);
    return gh.calls.find(call => /pulls$/.test(call.args[1]) && call.input).input.body;
  };
  const changed = 'This changes only `task_prs\\.auto_merge`, `task_prs\\.merge_train`, `dependency_updates\\.auto_merge` and `dependency_updates\\.github_actions` in `\\.github\\/toolkit-programme\\.json`';
  assert.match(body(withRetired(bindingText())), new RegExp(`^${changed}, and deletes the retired \`ci_shards\`, which nothing reads any more\\. These are`));
  assert.match(body(bindingText()), new RegExp(`^${changed}\\. These are`));
});

// A chat the session-start hook did not reach (hooks off or untrusted, a host without hooks) gets
// the line that names the file's path from status, so status names it where a session start would
// give the rules (ENABLED, a stale read included), and only there. It runs in a scratch home, so the
// managed checkout named is the one the test records, never this computer's.
test('status names the governed rules file exactly where a session start gives the rules', async t => {
  const home = governedHome();
  const hub = path.join(home, '.ai-agent-toolkit', 'current');
  fs.rmSync(hub, { recursive: true, force: true });
  const ctx = fixture(t);
  const ownFile = path.join(__dirname, '..', 'contracts', 'agent-rules', 'toolkit-governed-rules.md');
  const named = async () => {
    const text = await run(ctx, ['status']);
    const json = JSON.parse((await run(ctx, ['status', '--json'])).out);
    const line = text.out.split('\n').find(row => row.startsWith('Governed rules: ')) || null;
    return { state: json.state, line, key: json.governed_rules, unreadable: json.governed_rules_unreadable };
  };
  const enabled = await named();
  assert.equal(enabled.state, 'ENABLED');
  assert.match(enabled.line, /^Governed rules: .+[\\/]repo[\\/]contracts[\\/]agent-rules[\\/]toolkit-governed-rules\.md\. Toolkit's hooks give them to each new chat, at its start or with its first message; where no hook ran, read this file\.$/);
  const file = enabled.line.slice('Governed rules: '.length, enabled.line.indexOf('.md. ') + 3);
  assert.equal(path.resolve(file), path.resolve(ownFile), 'no managed checkout recorded: this copy\'s file');
  assert.match(fs.readFileSync(file, 'utf8'), /^# Toolkit-Governed Repository Rules/, 'the named file is the governed rules');
  assert.equal(enabled.key, file);
  assert.equal(enabled.unreadable, undefined);

  // A managed checkout recorded on this computer that holds the file: status names that copy.
  const managed = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-managed-checkout-'));
  t.after(() => fs.rmSync(managed, { recursive: true, force: true }));
  fs.mkdirSync(path.join(managed, 'repo', 'contracts', 'agent-rules'), { recursive: true });
  fs.copyFileSync(ownFile, path.join(managed, 'repo', 'contracts', 'agent-rules', 'toolkit-governed-rules.md'));
  fs.mkdirSync(hub, { recursive: true });
  fs.writeFileSync(path.join(hub, 'state.json'), JSON.stringify({ repo_path: managed }));
  t.after(() => fs.rmSync(hub, { recursive: true, force: true }));
  const fromManaged = await named();
  const managedFile = `${managed.replace(/\\/g, '/')}/repo/contracts/agent-rules/toolkit-governed-rules.md`;
  assert.equal(fromManaged.key, managedFile);
  assert.equal(fromManaged.line.startsWith(`Governed rules: ${managedFile}. `), true, fromManaged.line);

  // A stale read still gives the rules at a session start, so status still names the file.
  ctx.merge(bindingText(), 25 * 3600000);
  const stale = await named();
  assert.deepEqual([stale.state, stale.key], ['ENABLED', managedFile]);

  // No rules at a session start, so no line and no key.
  const silent = async (label, setup) => {
    setup();
    const result = await named();
    assert.equal(result.line, null, `${label}: ${result.line}`);
    assert.equal(result.key, undefined, label);
    assert.equal(result.unreadable, undefined, label);
    return result.state;
  };
  assert.equal(await silent('disabled', () => ctx.merge(bindingText({ governance: 'disabled' }))), 'DISABLED');
  assert.equal(await silent('too old', () => ctx.merge(bindingText({ min_toolkit: '999.0.0' }))), 'ERROR');
  assert.equal(await silent('no binding on the default branch', () => recordAbsent(ctx.repo, { registryPath: ctx.registryPath })), 'UNDECIDED');
  assert.equal(await silent('never read', () => fs.rmSync(path.dirname(ctx.registryPath), { recursive: true, force: true })), 'UNAVAILABLE');
});

// A copy whose rules file cannot be read says so and how to repair it, as a session start in the same install does, and
// never names that file as the one to read. The file is the managed checkout's, but for the first row: with none there,
// status turns to this copy's own.
test('status says a governed rules file it cannot read is broken, with the repair, and names one it can', async t => {
  const hub = path.join(governedHome(), '.ai-agent-toolkit', 'current');
  fs.rmSync(hub, { recursive: true, force: true });
  t.after(() => fs.rmSync(hub, { recursive: true, force: true }));
  const ctx = fixture(t);
  const ownFile = path.resolve(__dirname, '..', 'contracts', 'agent-rules', 'toolkit-governed-rules.md');
  const good = fs.readFileSync(ownFile, 'utf8').replace(/\r\n/g, '\n');
  const said = async () => {
    const text = await run(ctx, ['status']);
    assert.equal(text.code, 0, text.err);
    const json = JSON.parse((await run(ctx, ['status', '--json'])).out);
    const lines = text.out.split('\n').filter(line => line.startsWith('Governed rules: '));
    assert.equal(lines.length, 1, text.out);
    const told = {
      'Governed rules: the governed rules file of this Toolkit copy cannot be read (it is missing, empty or damaged). Run `setup toolkit` to repair the plugin; until then hold programme records, gate admission and finality.': ['cannot be read', 'damaged'],
      'Governed rules: the governed rules file of this Toolkit copy could not be opened just now, as when another program is using it. Try again in a moment, and hold programme records, gate admission and finality until it can be read. If it stays so, run `setup toolkit`.': ['not opened', 'not opened'],
      'Governed rules: this Toolkit copy could not check its governed rules file. Run `setup toolkit` to repair the plugin; until then hold programme records, gate admission and finality.': ['not checked', 'not checked'],
    }[lines[0]];
    if (told) assert.doesNotMatch(text.out, /toolkit-governed-rules\.md/);
    else assert.ok(lines[0].endsWith('where no hook ran, read this file.'), lines[0]);
    assert.deepEqual([json.governed_rules === undefined, json.governed_rules_unreadable], told ? [true, told[1]] : [false, undefined], 'a JSON reader is told the same');
    return told ? told[0] : path.resolve(json.governed_rules) === ownFile ? 'read this copy\'s own' : 'read it';
  };
  const answers = {};
  const read = fs.readFileSync, exists = fs.existsSync;
  const lost = [t.mock.method(fs, 'readFileSync', (file, ...more) => { if (path.resolve(String(file)) === ownFile) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); return read(file, ...more); }),
    t.mock.method(fs, 'existsSync', file => (path.resolve(String(file)) === ownFile ? false : exists(file)))];
  answers['no managed checkout, this copy\'s own file missing'] = await said();
  for (const mock of lost) mock.mock.restore();

  const managed = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-managed-rules-'));
  t.after(() => fs.rmSync(managed, { recursive: true, force: true }));
  fs.mkdirSync(hub, { recursive: true });
  fs.writeFileSync(path.join(hub, 'state.json'), JSON.stringify({ repo_path: managed }));
  const file = path.join(managed, 'repo', 'contracts', 'agent-rules', 'toolkit-governed-rules.md');
  const rows = {
    missing: [null, 'read this copy\'s own'],
    'empty (main: read it)': ['', 'cannot be read'],
    'only blanks and a byte-order mark (main: read it)': ['\uFEFF \r\n\n', 'cannot be read'],
    'zero bytes in place of all of it (main: read it)': ['\0'.repeat(good.length), 'cannot be read'],
    'zero bytes in place of its end (main: read it)': [good.slice(0, 4096) + '\0'.repeat(700), 'cannot be read'],
    'zero bytes at its start (main: read it)': ['\0'.repeat(512) + good.slice(512), 'cannot be read'],
    'one zero byte behind it (main: read it)': [`${good}\0`, 'cannot be read'],
    'a folder of its name (main: read it)': ['folder', 'cannot be read'],
    'cut short, which reads as whole': [good.slice(0, 4096), 'read it'],
    whole: [good, 'read it'],
    'whole, with Windows line ends': [good.replace(/\n/g, '\r\n'), 'read it'],
  };
  for (const [what, [holds]] of Object.entries(rows)) {
    fs.rmSync(file, { recursive: true, force: true });
    fs.mkdirSync(holds === 'folder' ? file : path.dirname(file), { recursive: true });
    if (holds !== null && holds !== 'folder') fs.writeFileSync(file, holds);
    answers[what] = await said();
  }
  // A good file that cannot be opened, as while another program holds it; then the same file let go.
  for (const code of ['EBUSY', 'EPERM', 'EACCES', 'EMFILE']) {
    const held = t.mock.method(fs, 'readFileSync', (name, ...more) => { if (path.resolve(String(name)) === path.resolve(file)) throw Object.assign(new Error('held'), { code }); return read(name, ...more); });
    answers[`good, and it cannot be opened (${code}) (main: read it)`] = await said();
    held.mock.restore();
  }
  answers['good, and let go again'] = await said();
  // The file that reads the rules is damaged: the rest of the status still comes.
  const reader = require.resolve('../scripts/toolkit-governed-rules-file.cjs');
  require(reader);
  const loaded = require.cache[reader];
  t.after(() => { require.cache[reader] = loaded; });
  require.cache[reader] = { ...loaded, exports: {} };
  answers['good, and the file that reads it is empty'] = await said();
  require.cache[reader] = loaded;
  assert.deepEqual(answers, { 'no managed checkout, this copy\'s own file missing': 'cannot be read', ...Object.fromEntries(Object.entries(rows).map(([what, [, right]]) => [what, right])),
    ...Object.fromEntries(['EBUSY', 'EPERM', 'EACCES', 'EMFILE'].map(code => [`good, and it cannot be opened (${code}) (main: read it)`, 'not opened'])), 'good, and let go again': 'read it', 'good, and the file that reads it is empty': 'not checked' });
});
