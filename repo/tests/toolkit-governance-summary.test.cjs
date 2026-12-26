'use strict';

// The governance summary (INT-TK421-1386): where governance is on, `toolkit governance` shows one top
// line, the owner's steps left with their commands in PowerShell blocks (Toolkit permissions first, then
// the GitHub App), one settings table (# | What | Description | Status | Recommended | Other options), what
// is still outdated with who fixes it, the questions, and last, in bold, what the owner does next. A row is
// changed by its number or in words. Red on the parent: it showed the old bank, a table of
// codes to answer (1.2=B), and listed the owner's own permission lines as raw commands.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { recordMerged } = require('./toolkit-governed-fixture-support.cjs');

const scripts = path.join(__dirname, '..', 'scripts');
const governance = require(path.join(scripts, 'toolkit-governance-state.cjs'));
const gate = require(path.join(scripts, 'toolkit-governance-gate.cjs'));
const { BankTickets } = require(path.join(scripts, 'toolkit-governance-bank.cjs'));
const summary = require(path.join(scripts, 'toolkit-governance-summary.cjs'));
const { ownRulesetGitHub, CI_SKIPPABLE, CI_LINE, RULESET_CHECK, protectedBy, CONFORMANT_BRANCH, settingsOf, agentsLast, tableOf, cellsOf, rowOf, ownerText, lastLine, running, SESSION, SLUG, RUNNING, NEEDED, fixture, ALL_RUN, QUIET, NO_APP, run, COPIES_MERGED, PLAIN_TEXT, DEPENDABOT, SETTINGS_ON, tickets, epochOf, reply, askAgain, fakeGitHub, governedSince } = require('./support/governance-summary-fixture.cjs');

test('the controller is no table row: a Next line under the table says takeover until a controller holds the parent document', async t => {
  const ctx = fixture(t, { quiet: true });
  const shown = async holder => {
    ctx.cli = { ...QUIET, parentHolder: () => { if (holder instanceof Error) throw holder; return holder; } };
    askAgain(ctx);
    return (await run(ctx, ['setup'])).out;
  };
  const NEXT = '**Next: type controller takeover in a new chat.**';
  // (No parent document at all takes setup's steps instead, which write it: the journey test's legacy row.)
  for (const holder of [{ holder: null }, { holder: 'toolkit-setup' }]) {
    const out = await shown(holder);
    assert.equal(lastLine(out), NEXT, String(holder));
    assert.equal(rowOf(out, 'Controller'), undefined, String(holder));
  }
  assert.doesNotMatch(await shown({ holder: 'desk-controller-2' }), /controller takeover/);
  // A read that fails is never shown as "no controller", which could lead the owner to take over a working
  // seat: the Parent issue row says it was not read.
  const failed = await shown(new Error('GitHub could not be read'));
  assert.doesNotMatch(failed, /controller takeover/);
  assert.equal(rowOf(failed, 'Parent issue'), '| 1.8 | Parent issue | Tracks every task as a sub-issue | NOT READ - #1 | A. CHECK AGAIN | - |');
});

test('a governed repository shows its steps left, Toolkit permissions first with the owner\'s own lines counted, never listed, under one table', async t => {
  const ctx = fixture(t);
  ctx.cli = { appReader: NO_APP };
  const shown = await run(ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err);
  const lines = shown.out.split('\n');
  assert.equal(lines[0], '**Governance: on, not ready: 4 steps left.**', 'an older programme file, the App and permissions, and the copies cleanup are all waiting for the owner');
  assert.ok(lines.includes('Waiting for you: Programme file, Permissions, GitHub App and Toolkit instruction copies.'), 'one short line says what waits');
  // The third step: that older programme file is offered its update, asked as the last question.
  assert.ok(lines.includes(`- **Programme file:** It is behind this Toolkit: one pull request sets min_toolkit to ${NEEDED}, so governance waits while a setup part is missing (the default branch's required checks could not be read, so only Toolkit's own are added). Answer question 1 below.`));
  // INT-TK421-1738 point 8: what the owner does next is bold, last and on its own, under the question.
  assert.deepEqual(ownerText(shown.out).split('\n').slice(-3), ['   - **B. No:** nothing is written, and Toolkit asks again next time.', '',
    '**Next: run the 2 commands above in PowerShell, then say done; then say clean up copies; then answer question 1 above with 1A or 1B.**']);
  const permissions = lines.findIndex(line => line.startsWith('- **Permissions (Claude Code, this computer):**'));
  const app = lines.findIndex(line => line.startsWith('- **GitHub App:**'));
  assert.ok(permissions > 0 && app > permissions, 'Permissions first, then the GitHub App');
  assert.equal(lines[permissions], '- **Permissions (Claude Code, this computer):** Lets agents run Toolkit\'s own commands without asking each time: it adds 2 Toolkit lines and updates 1 old one; your 12 own lines stay as they are. Run it in PowerShell; it shows the changes and waits for Enter.');
  const blocks = [...shown.out.matchAll(/^```powershell\n([\s\S]*?)\n```$/gm)].map(match => match[1]);
  assert.deepEqual(blocks, ['node fixture-apply.cjs --apply', `node "${path.join(scripts, 'toolkit-governance-app-setup.cjs')}" --repo ${SLUG} --store toolkit-test-fixture/store`]);
  assert.doesNotMatch(shown.out, /C:\/own\/thing|Your lines:/, 'the owner\'s own lines are never printed here');
  // Short bold-labelled bullets, no line of prose over two sentences (INT-TK421-1481).
  assert.deepEqual(require(path.join(scripts, 'toolkit-governance-journey.cjs')).ownerTextProblems(shown.out), []);
  assert.deepEqual(tableOf(shown.out), [
    '| 1 | Governance | Turns governance on | ON | A. CURRENT | B. OFF |',
    '| 1.1 | Auto-merge | PRs, merge trains, dependabot | OFF | A. CURRENT | B. ON |',
    '| 1.2 | Transport Store | To store evidence and data | NOT READ - toolkit-test-fixture/store | A. CHECK AGAIN | B. Change Location |',
    '| 1.3 | Permissions | Update Claude Code permissions | OUT OF DATE - 2 to add, 1 old to update (this computer) | A. UPDATE | - |',
    '| 1.4 | GitHub App | For repo automation | NOT SET UP | A. SET UP | - |',
    // What was not read never says ON (INT-TK421-1738 point 10): red before, each of these rows did.
    '| 1.5 | Branch protection and rulesets | Set up with governance, as the visibility allows | NOT READ - nothing on record here yet | A. CHECK AGAIN | - |',
    '| 1.6 | Security settings | Set up with governance, as the plan allows | NOT READ - nothing on record here yet | A. CHECK AGAIN | - |',
    '| 1.7 | Live lanes | Max pull request cycles running at once (open PRs are capped at 9) | ON - 9 | A. CURRENT | B. SET A NUMBER |',
    '| 1.10 | Cloud workflows | Keep records in step from GitHub | NOT READ - the files were not read here | A. CHECK AGAIN | - |',
    '| 1.11 | Guards | Check every pull request and push | NOT READ - the files were not read here | A. CHECK AGAIN | - |',
    '| 1.13 | Toolkit instruction copies | Left by an older setup | OUT OF DATE - 1 file left; say clean up copies | A. UPDATE | - |',
  ]);
  // Each outdated item with who fixes it, and what was not read said apart.
  assert.ok(shown.out.includes(['**Still outdated: 4, each with who fixes it**', '- **1.3 Permissions:** you, with the command below.', '- **1.4 GitHub App:** you, with the command below.',
    '- **1.13 Toolkit instruction copies:** you: say clean up copies.', '- **Programme file:** your yes to question 1.'].join('\n')), shown.out);
  assert.match(shown.out, /^Not read just now, so not known: 1\.2 Transport Store, 1\.5 Branch protection and rulesets, 1\.6 Security settings, 1\.10 Cloud workflows and 1\.11 Guards\. /m);
  assert.match(shown.out, /^To change something later, say change and the row's number, for example change 1\.7\. Plain words work too: turn off governance, task auto-merge on or off, or change store\.$/m);
  assert.doesNotMatch(shown.out, /Bank reference|1\.1=|explain 1\./, 'no bank codes');
  assert.match(shown.out.trim().split(/\n\s*\n/).at(-1), /^Agents: this line is for you alone\. .*When the owner says they have run them, run node "[^"]+toolkit-governance\.cjs" setup again and show its output\./);
  agentsLast(shown.out);
  const epoch = new gate.SessionEpochs({ registryOptions: ctx.registryOptions }).get(SESSION);
  const pending = new BankTickets({ registryOptions: ctx.registryOptions }).pendingFor(SESSION, epoch);
  assert.deepEqual(Object.keys(pending).sort(), ['at', 'bank_reference', 'epoch', 'read', 'repository_id', 'repository_mark', 'root', 'shown_parts'], 'a change in words can answer it');
  assert.ok(Object.values(pending.shown_parts).every(value => /^[0-9a-f]{12}$/.test(value)), 'what was shown is kept as short hashes, never as text');
});

test('with every part in place and read the summary says on and ready, nothing outdated, with no command, step or Next line', async t => {
  const ctx = governedSince(t);
  fakeGitHub(ctx, { squash: false });
  const before = { ...ctx.cli };
  const app = require('./support/governance-setup-fixture.cjs').appOnGitHub({ slug: SLUG });
  const store = args => (args[0] === 'repos/toolkit-test-fixture/store' ? { ok: true, value: { private: true, permissions: { push: true } } } : app(args));
  ctx.cli = { ...before, appReader: store, parentHolder: () => ({ holder: 'desk-controller-2' }) };
  const { out } = await run(ctx, ['setup']);
  assert.equal(out.split('\n')[0], '**Governance: on and ready.**', out);
  assert.doesNotMatch(out, /```|\*\*Next:|NOT READ/);
  assert.match(out, /^Nothing is outdated\.\nA new chat in this repository says so when one goes out of date\.$/m);
  const table = tableOf(out);
  assert.ok(table.includes('| 1.3 | Permissions | Update Claude Code permissions | UPDATED | A. CURRENT | - |'));
  assert.ok(table.includes('| 1.4 | GitHub App | For repo automation | ON | A. CURRENT | - |'));
  assert.ok(table.includes('| 1.10 | Cloud workflows | Keep records in step from GitHub | ON | A. CURRENT | - |'), table.join('\n'));
  // A part in place that needs nothing has no row, and the rows shown keep their numbers.
  assert.deepEqual(table.map(line => line.split(' | ')[0].slice(2)), ['1', '1.1', '1.2', '1.3', '1.4', '1.5', '1.6', '1.7', '1.10', '1.11']);
  // The same repository with one part not read is never called ready.
  ctx.cli = { ...ctx.cli, workflowReader: () => ({ ok: false, reason: 'gh-request-failed' }) };
  askAgain(ctx);
  const blind = (await run(ctx, ['setup'])).out;
  assert.equal(blind.split('\n')[0], '**Governance: on, but not every part could be read just now.**');
  assert.equal(rowOf(blind, 'Cloud workflows'), '| 1.10 | Cloud workflows | Keep records in step from GitHub | NOT READ - the files are there, but not read as running | A. CHECK AGAIN | - |');
  assert.match(blind, /^Nothing that was read is outdated\.\nNot read just now, so not known: 1\.10 Cloud workflows and 1\.11 Guards\. /m);
});

// INT-TK421-1738 point 10: a workflow file on the default branch is not proof that it runs. Red before:
// Cloud workflows and Guards said ON from the files alone while GitHub had one switched off.
test('a Toolkit workflow GitHub has switched off is never ON; one yes switches it back on and reads it back', async t => {
  const ctx = governedSince(t);
  fakeGitHub(ctx, { squash: false });
  const SWEEP = '.github/workflows/toolkit-programme-sweep.yml';
  let state = 'disabled_manually';
  const writes = [];
  ctx.cli = { ...ctx.cli, workflowReader: () => ({ ok: true, actions: true, workflows: ALL_RUN().workflows.map(item => (item.path === SWEEP ? { ...item, state } : item)) }),
    workflowWriter: (slug, file) => { writes.push([slug, file]); state = 'active'; return { ok: true }; } };
  const shown = await run(ctx, ['setup']);
  assert.equal(rowOf(shown.out, 'Cloud workflows'), '| 1.10 | Cloud workflows | Keep records in step from GitHub | 3 OF 4 ON - Switched off on GitHub: programme sweep | A. UPDATE | - |');
  assert.match(shown.out, /^- \*\*1\.10 Cloud workflows:\*\* your yes to question 1\.$/m);
  assert.match(shown.out, /\*\*A\. Yes \(recommended\):\*\* Toolkit switches the programme sweep workflow back on at GitHub, then reads each one back\./);
  const refused = await reply(ctx, 'change 1.10');
  assert.match(refused.out, /Row 1\.10 \(Cloud workflows\): answer question 1 for what Toolkit can fix\. Nothing was written\./);
  assert.deepEqual(writes, []);
  const fixed = await reply(ctx, '1A');
  assert.equal(fixed.code, 0, fixed.out + fixed.err);
  assert.deepEqual(writes, [[SLUG, SWEEP]]);
  assert.match(fixed.out, /^- The programme sweep workflow, switched on$/m);
  // All of GitHub Actions off is the owner's own step on GitHub, and both rows are OFF.
  ctx.cli = { ...ctx.cli, workflowReader: () => ({ ok: true, actions: false, workflows: [] }) };
  askAgain(ctx);
  const off = (await run(ctx, ['setup'])).out;
  for (const name of ['Cloud workflows', 'Guards']) assert.match(rowOf(off, name), /\| OFF - GitHub Actions is switched off here \| A\. UPDATE \|/);
  assert.equal(lastLine(off), '**Next: switch GitHub Actions on, as the step above says.**');
});

// INT-TK421-1738 point 10, the automation case of 16 December 2026: the row read ON from the saved choice
// while GitHub did not allow auto-merge, and Security settings listed the same fault as drift.
test('Auto-merge is ON only when GitHub allows it: chosen ON and live off are both said, and one fault is never ON in one row and drift in another', async t => {
  const security = require(path.join(scripts, 'toolkit-governance-security.cjs'));
  const ctx = fixture(t, { quiet: true, taskPrs: { auto_merge: 'after-gates' }, dependencyUpdates: { auto_merge: 'patch-minor', github_actions: 'owner' }, requiredChecks: ['plain-text'],
    commitFiles: { ...COPIES_MERGED, '.github/workflows/plain-text.yml': PLAIN_TEXT, '.github/dependabot.yml': DEPENDABOT,
      [security.WORKFLOW_REL]: fs.readFileSync(path.join(scripts, '..', '..', security.WORKFLOW_TEMPLATE_REL), 'utf8') } });
  fakeGitHub(ctx, { squash: false });
  const read = ctx.cli.securityReader;
  const on = (await run(ctx, ['setup'])).out;
  assert.equal(rowOf(on, 'Auto-merge'), '| 1.1 | Auto-merge | PRs, merge trains, dependabot | ON | A. CURRENT | B. OFF |', on);
  ctx.cli = { ...ctx.cli, securityReader: (...args) => ({ ...read(...args), allow_auto_merge: false }) };
  const off = (await run(ctx, ['setup'])).out;
  assert.equal(rowOf(off, 'Auto-merge'), '| 1.1 | Auto-merge | PRs, merge trains, dependabot | OUT OF DATE - chosen ON, but GitHub does not allow auto-merge | A. UPDATE | B. OFF |', off);
  assert.match(off, /^- \*\*1\.1 Auto-merge:\*\* your yes to question 1\.$/m);
  ctx.cli = { ...ctx.cli, securityReader: () => ({ ok: false, reason: 'gh-request-failed' }) };
  const unread = (await run(ctx, ['setup'])).out;
  assert.match(rowOf(unread, 'Auto-merge'), /\| NOT READ - chosen ON; GitHub was not read \([^|]+\) \| A\. CHECK AGAIN \| B\. OFF \|$/);
});

// One auto-merge answer covers Dependabot (INT-TK421-1511). A programme file from before that (the SQAG
// shape: task auto-merge on, no dependency_updates) shows the gap and gets one update that adds it; an
// unanswered auto-merge is the owner's question, never derived. Red on the parent branch: the row said ON
// and nothing was offered, so Dependabot pull requests waited unseen.
test('a programme file whose auto-merge answer does not reach Dependabot shows it and offers one update that adds it', async t => {
  const cases = [
    { name: 'on, no dependency_updates', taskPrs: { auto_merge: 'after-gates' }, deps: null, status: 'ON - Dependabot off', adds: { auto_merge: 'patch-minor', github_actions: 'owner' } },
    { name: 'on, Dependabot off', taskPrs: { auto_merge: 'after-gates' }, deps: { auto_merge: 'off', github_actions: 'auto-merge' }, status: 'ON - Dependabot off', adds: { auto_merge: 'patch-minor' } },
    { name: 'off, Dependabot on', taskPrs: { auto_merge: 'off' }, deps: { auto_merge: 'patch-minor', github_actions: 'owner' }, status: 'OFF - Dependabot on', adds: { auto_merge: 'off' } },
    { name: 'on, in step', taskPrs: { auto_merge: 'after-gates' }, deps: { auto_merge: 'patch-minor', github_actions: 'owner' }, status: 'ON', adds: null },
    { name: 'unanswered', taskPrs: null, deps: null, status: 'OFF', adds: null },
    // G2 M1 on PR 1730: a missing key reads as its readers' default (Dependabot off, GitHub Actions for
    // the owner, merge trains on), so these are in step. Red before: each was offered an update that
    // changed nothing, and the repository read "not ready".
    { name: 'off, trains off, no dependency_updates', taskPrs: { auto_merge: 'off', merge_train: 'off' }, deps: null, status: 'OFF', adds: null },
    { name: 'on, Dependabot on, no github_actions', taskPrs: { auto_merge: 'after-gates' }, deps: { auto_merge: 'patch-minor' }, status: 'ON', adds: null },
    { name: 'on, no merge_train (this repository)', taskPrs: { auto_merge: 'after-gates' }, deps: { auto_merge: 'patch-minor', github_actions: 'owner' }, status: 'ON', adds: null },
  ];
  for (const item of cases) {
    const ctx = fixture(t, { quiet: true, taskPrs: item.taskPrs, dependencyUpdates: item.deps });
    const { out } = await run(ctx, ['setup']);
    // GitHub's settings are not read in this run, so an answer that needs them says so after the choice.
    const said = cellsOf(rowOf(out, 'Auto-merge'))[2];
    assert.equal(said, item.status === 'ON' ? 'NOT READ - chosen ON; this run does not read GitHub' : item.status, `${item.name}: ${tableOf(out).join('\n')}`);
    const binding = JSON.parse(fs.readFileSync(path.join(ctx.repo, '.github', 'toolkit-programme.json'), 'utf8'));
    const update = summary.programmeUpdate({ binding, running: RUNNING, branchChecks: ['validate'], ownChecks: [] });
    assert.deepEqual(update?.dependency_updates || null, item.adds, item.name);
    if (!item.adds) {
      assert.doesNotMatch(out, /sets Dependabot auto-merge/, `${item.name}: no Dependabot update is offered`);
      continue;
    }
    assert.match(out, /^- \*\*Programme file:\*\* It is behind this Toolkit: one pull request sets Dependabot auto-merge (on|off), as your auto-merge answer covers Dependabot too\. Answer question 1 below\.$/m, item.name);
    const text = summary.programmeUpdateText(JSON.stringify(binding, null, 2), binding, update);
    assert.deepEqual(JSON.parse(text).dependency_updates, { ...(item.deps || {}), ...item.adds }, `${item.name}: only Dependabot's members change`);
    assert.deepEqual({ ...JSON.parse(text), dependency_updates: null }, { ...binding, dependency_updates: null }, `${item.name}: nothing else changes`);
  }
});

// ---- the programme file update ----------------------------------------------------------------
// An older governed programme file (the SQAG shape: min_toolkit 3.137.0, below the setup hold, and no
// required checks while a ruleset requires one). Red on main: the summary offered nothing, and the
// finish told the owner to edit required_checks by hand.

test('an older programme file gets one update pull request on the owner\'s yes: min_toolkit to the release older copies must update to, the ruleset\'s check and Toolkit\'s own; a no writes nothing', async t => {
  const ctx = fixture(t, { quiet: true, minToolkit: '3.137.0', requiredChecks: [], commitFiles: { ...COPIES_MERGED, '.github/workflows/plain-text.yml': PLAIN_TEXT } });
  const published = [];
  const writes = [];
  ctx.cli = { ...QUIET, protectionReader: protectedBy(RULESET_CHECK), switchTransport: {
    openProgrammeUpdate: () => null,
    publishProgrammeUpdate: (...args) => { published.push(args); return { number: 31, url: `https://github.com/${SLUG}/pull/31`, head: 'b'.repeat(40) }; },
    publishSwitch: (...args) => { writes.push(args); throw new Error('not this one'); },
  } };
  const words = `sets min_toolkit to ${NEEDED} (now 3.137.0), so governance waits while a setup part is missing, and adds "${RULESET_CHECK}" and "plain-text" to the required checks`;
  const shown = await run(ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err);
  assert.equal(shown.out.split('\n')[0], '**Governance: on, not ready: 1 step left.**');
  assert.ok(shown.out.split('\n').includes(`- **Programme file:** It is behind this Toolkit: one pull request ${words}. Answer question 1 below.`));
  assert.match(shown.out, /^1\. \*\*Question: Bring the programme file up to date\?\*\*\n {3}- \*\*A\. Yes \(recommended\):\*\* one pull request [^\n]+ Nothing else changes, and it applies only after you merge it\.\n {3}- \*\*B\. No:\*\* nothing is written, and Toolkit asks again next time\.$/m);
  agentsLast(shown.out);
  assert.deepEqual(published, [], 'nothing is written before the owner\'s yes');
  const no = await reply(ctx, '1B');
  assert.equal(no.code, 0, no.err);
  assert.match(no.out, /^Programme file: not updated\. Nothing was written; Toolkit asks again next time\.$/m);
  assert.deepEqual(published, [], 'a no writes nothing');
  // A plain yes after that used answer is never read as a second one.
  const stray = await reply(ctx, 'yes');
  assert.match(stray.out, /^Your earlier answer was already used, and this reply changes nothing\. Nothing more was written\.$/m);
  assert.deepEqual(published, []);
  const yes = await reply(ctx, '1A');
  assert.equal(yes.code, 0, yes.err);
  assert.equal(published.length, 1, 'one pull request');
  assert.deepEqual(writes, [], 'no other pull request');
  const [repository, mergedText, text, update] = published[0];
  assert.equal(repository, SLUG);
  assert.equal(mergedText, fs.readFileSync(path.join(ctx.repo, '.github', 'toolkit-programme.json'), 'utf8'), 'built from the exact merged text');
  const before = JSON.parse(mergedText), after = JSON.parse(text);
  assert.deepEqual(after, { ...before, min_toolkit: NEEDED, required_checks: [RULESET_CHECK, 'plain-text'] }, 'only min_toolkit and required_checks change');
  assert.deepEqual(text.split('\n').filter(line => !mergedText.split('\n').includes(line)), [`  "required_checks": ["${RULESET_CHECK}", "plain-text"],`, `  "min_toolkit": "${NEEDED}"`], 'the diff shows only those two lines');
  assert.deepEqual(update.added, [RULESET_CHECK, 'plain-text']);
  assert.ok(yes.out.split('\n').includes(`Prepared https://github.com/${SLUG}/pull/31: it ${words}, and changes nothing else. It applies only after you merge it.`), yes.out);
});

// Row 29, PR 1774's owner test (4 December 2026): refresh governance in a plain chat showed "Waiting for
// you: Programme file" and handed the chat a merge step for an update that only raised min_toolkit,
// though with task auto-merge on the controller lands it with one notice after (the merge hold's
// scope check, toolkit-auto-merge-eligible.cjs minToolkitRaise). Such an update is listed under the
// programme file for the controller, counts as nothing waiting for the owner and hands the chat no
// merge. With task auto-merge off, with any other change to the file, or with the update's file
// unread, it stays the owner's step with its merge card. Red on main: every open update was the
// owner's step.
test('an open update that only raises min_toolkit is the controller\'s under task auto-merge, never the owner\'s step', async t => {
  const url = `https://github.com/${SLUG}/pull/30`;
  // The switches in step with this Toolkit either way (Dependabot follows the one answer), so the
  // only update is min_toolkit.
  const shown = async ({ on = true, change = merged => ({ ...merged, min_toolkit: RUNNING }), unread = false }) => {
    const ctx = fixture(t, on
      ? { quiet: true, minToolkit: '3.137.0', taskPrs: { auto_merge: 'after-gates' }, dependencyUpdates: { auto_merge: 'patch-minor', github_actions: 'owner' } }
      : { quiet: true, minToolkit: '3.137.0', taskPrs: { auto_merge: 'off', merge_train: 'off' } });
    const merged = JSON.parse(fs.readFileSync(path.join(ctx.repo, '.github', 'toolkit-programme.json'), 'utf8'));
    const head = `${JSON.stringify(change(merged), null, 2)}\n`;
    ctx.cli = { ...QUIET, protectionReader: protectedBy('validate'), switchTransport: { openProgrammeUpdate: () => ({ number: 30, url, text: unread ? null : head }) } };
    const result = await run(ctx, ['setup']);
    assert.equal(result.code, 0, result.err);
    return result.out;
  };
  const STEP = /^- \*\*Programme file:\*\* An update waits in https:\/\/github\.com\/toolkit-test-fixture\/card\/pull\/30: its checks run first, then Toolkit's merge card asks you here\.$/m;
  const CONTROLLER = `- For your controller: the update in ${url} only raises min_toolkit, so with task auto-merge on your controller lands it once its checks pass, with one notice to you after. Nothing waits for you.`;

  const on = await shown({});
  assert.doesNotMatch(on, STEP, 'no owner step');
  assert.doesNotMatch(on, /^Waiting for you: [^\n]*Programme file/m, 'not waiting for the owner');
  const lines = on.split('\n');
  assert.equal(lines[lines.indexOf('**Programme file:**') + 1], CONTROLLER, on);
  agentsLast(on);
  assert.doesNotMatch(on.trim().split(/\n\s*\n/).at(-1), /gh pr merge 30|gh pr checks 30/, 'the chat is handed no merge');

  // The owner's step, with its merge card, everywhere else.
  const owners = {
    'task auto-merge off': { on: false },
    'a raise beside another change': { change: merged => ({ ...merged, min_toolkit: RUNNING, required_checks: ['validate', 'plain-text'] }) },
    'a raise past this Toolkit': { change: merged => ({ ...merged, min_toolkit: '999.0.0' }) },
    'the update\'s file unread': { unread: true },
  };
  for (const [why, options] of Object.entries(owners)) {
    const out = await shown(options);
    assert.match(out, STEP, why);
    assert.match(out, /^Waiting for you: [^\n]*Programme file/m, why);
    assert.doesNotMatch(out, /For your controller: the update/, why);
    assert.match(out.trim().split(/\n\s*\n/).at(-1), /gh pr merge 30 --merge/, why);
  }

  // The owner's yes to such an update: the reply says the controller lands it and hands the chat no
  // merge; with task auto-merge off, the chat goes to the merge card as before.
  for (const on of [true, false]) {
    const ctx = fixture(t, on
      ? { quiet: true, minToolkit: '3.137.0', taskPrs: { auto_merge: 'after-gates' }, dependencyUpdates: { auto_merge: 'patch-minor', github_actions: 'owner' } }
      : { quiet: true, minToolkit: '3.137.0', taskPrs: { auto_merge: 'off', merge_train: 'off' } });
    const prepared = `https://github.com/${SLUG}/pull/31`;
    ctx.cli = { ...QUIET, protectionReader: protectedBy('validate'), switchTransport: { openProgrammeUpdate: () => null, publishProgrammeUpdate: () => ({ number: 31, url: prepared, head: 'b'.repeat(40) }) } };
    assert.equal((await run(ctx, ['setup'])).code, 0);
    const yes = await reply(ctx, '1A');
    assert.equal(yes.code, 0, yes.err);
    const agents = yes.out.trim().split(/\n\s*\n/).at(-1);
    if (on) {
      assert.match(yes.out, /^Prepared https:\/\/github\.com\/toolkit-test-fixture\/card\/pull\/31: it sets min_toolkit to [^\n]*, and changes nothing else\. It only raises min_toolkit, so with task auto-merge on it lands once its checks pass, with one notice to the owner after and no merge card;/m);
      assert.doesNotMatch(yes.out, /An update waits in/, 'no owner step left');
      assert.doesNotMatch(agents, /gh pr merge 31|gh pr checks 31/, 'the chat is handed no merge');
    } else {
      assert.match(yes.out, /and changes nothing else\. It applies only after you merge it\./);
      assert.match(agents, /gh pr merge 31 --merge/);
    }
  }
});

test('an update already open is the step to merge, never a second question; a file in step is asked nothing', async t => {
  const open = fixture(t, { quiet: true, minToolkit: '3.137.0' });
  open.cli = { ...QUIET, protectionReader: protectedBy('validate'), switchTransport: { openProgrammeUpdate: () => ({ number: 30, url: `https://github.com/${SLUG}/pull/30` }) } };
  const waiting = await run(open, ['setup']);
  // Owner UAT, 4 December: a Toolkit update pull request the summary names goes to its merge summary
  // and Toolkit's merge card in the same chat once its checks pass. Red before: "merge it, then say
  // toolkit governance", and the Agents line said stop.
  assert.match(waiting.out, /^- \*\*Programme file:\*\* An update waits in https:\/\/github\.com\/toolkit-test-fixture\/card\/pull\/30: its checks run first, then Toolkit's merge card asks you here\.$/m);
  agentsLast(waiting.out);
  const agents = waiting.out.trim().split(/\n\s*\n/).at(-1);
  assert.match(agents, /wait for the checks of pull request #30 in one wait, [^\n]*gh pr checks 30 --watch --interval 30\)[^\n]* When they pass, post its merge summary, merge it with gh pr merge 30 --merge and do what Toolkit's merge hold says: the owner approves the merge there, never you\. After it has merged, run node "[^"]+toolkit-governance\.cjs" setup and show its output as printed\./);
  assert.doesNotMatch(agents, /then stop\./, 'the summary does not stop at a pull request it named');
  assert.doesNotMatch(waiting.out, /Question: Bring the programme file/);
  const current = fixture(t, { quiet: true });
  current.cli = { ...QUIET, protectionReader: protectedBy('validate'), switchTransport: { openProgrammeUpdate: () => { throw new Error('not read for a file in step'); } } };
  const ready = await run(current, ['setup']);
  assert.equal(ready.out.split('\n')[0], '**Governance: on, but not every part could be read just now.**');
  assert.doesNotMatch(ready.out, /\*\*Programme file:\*\*|Question:/, 'the table names the programme file as where the switch lives, but no step asks anything');
});

// Owner finding, 3 December (SQAG, min_toolkit 3.208.0): refresh governance offered no update, since
// the summary moved min_toolkit only below the setup hold release. One target everywhere: the summary,
// the turn-end check and programme-update all move it up to the newest release older copies must update to
// (the running release while no release carries that CHANGELOG section) whenever it is behind,
// as a counted step. Above the hold already, the words do not claim the update starts the hold.
test('a programme file at or above the hold but behind the release older copies must update to gets the update as a counted step', async t => {
  const { compareVersions } = require(path.join(scripts, 'toolkit-version.cjs'));
  assert.ok(compareVersions('3.208.0', RUNNING) < 0 && compareVersions('3.208.0', require(path.join(scripts, 'toolkit-governance-ready.cjs')).HOLD_FROM) > 0);
  const ctx = fixture(t, { quiet: true, minToolkit: '3.208.0' });
  ctx.cli = { ...QUIET, protectionReader: protectedBy('validate'), switchTransport: { openProgrammeUpdate: () => null } };
  const shown = await run(ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err);
  assert.equal(shown.out.split('\n')[0], '**Governance: on, not ready: 1 step left.**', shown.out);
  assert.ok(shown.out.split('\n').includes(`- **Programme file:** It is behind this Toolkit: one pull request sets min_toolkit to ${NEEDED} (now 3.208.0). Answer question 1 below.`), shown.out);
  assert.match(shown.out, /^1\. \*\*Question: Bring the programme file up to date\?\*\*$/m);
});

// The controller's step when its turn-end check says the programme file is behind
// (toolkit-owed-check-governance.cjs programmeBehind): programme-update prepares the update with no
// question, since it holds only what Toolkit derives, moving min_toolkit up to the newest release older copies must update to wherever it is
// below it (the one rule the setup summary and the turn-end check share too); an open one is named, a
// file in step and an unanswered auto-merge write nothing. Red on the base: the command does not exist (usage, exit 2).
// What programme-update says about how a programme file update that only raises min_toolkit lands: the
// task auto-merge check for that exact head, run alone, before the merge (owner, 10 Dec 2026,
// INT-TK421-1704: an update merged with no check in the session was refused by auto mode). Red on the
// base: the line named no check, only "lands once its checks pass".
const RAISE_LANDS_START = 'It only raises min_toolkit, so with task auto-merge on it lands once its checks pass: run node "';
function namesCheckFirst(out, number, head) {
  const check = out.indexOf(`toolkit-auto-merge-eligible.cjs" --base origin/`);
  const forHead = out.indexOf(` --head ${head} --body-file `);
  const merge = out.indexOf(`gh pr merge ${number} --merge --match-head-commit ${head}`);
  assert.ok(check > 0 && forHead > check && merge > forHead, out);
  assert.match(out, /on exit 0 only, gh pr merge/, out);
  assert.match(out, /on exit 2[^.;]* run the check again/, out);
  assert.doesNotMatch(out, /repo\/scripts\/toolkit-auto-merge-eligible\.cjs" --base[^\n]*\|/, 'never piped');
}

test('programme-update prepares the derived programme file update with no question, once, and never writes an owner choice', async t => {
  const transport = published => ({
    openProgrammeUpdate: () => null, openRefresh: () => null,
    publishProgrammeUpdate: (...args) => { published.push(args); return { number: 41, url: `https://github.com/${SLUG}/pull/41`, head: 'c'.repeat(40) }; },
    publishSwitch: () => { throw new Error('never a switch'); },
  });
  // Auto-merge answered on, no Dependabot values.
  const behind = fixture(t, { quiet: true, taskPrs: { auto_merge: 'after-gates' } });
  const published = [];
  behind.cli = { ...QUIET, protectionReader: protectedBy('validate'), switchTransport: transport(published) };
  const made = await run(behind, ['programme-update']);
  assert.equal(made.code, 0, made.err);
  assert.equal(published.length, 1, 'one pull request');
  const [repository, mergedText, text] = published[0];
  assert.equal(repository, SLUG);
  assert.deepEqual(JSON.parse(text), { ...JSON.parse(mergedText), dependency_updates: { auto_merge: 'patch-minor', github_actions: 'owner' } }, 'only Dependabot\'s values are added');
  assert.equal(made.out.trim(), `Prepared https://github.com/${SLUG}/pull/41: it sets Dependabot auto-merge on, as your auto-merge answer covers Dependabot too, and changes nothing else. The owner merges it with the merge card.`);
  assert.doesNotMatch(made.out, /Question:|Answer question/, 'no question');
  // A min_toolkit at or past the setup hold but below the needed release: moved up to it.
  const old = fixture(t, { quiet: true, minToolkit: '3.208.0' });
  const moved = [];
  old.cli = { ...QUIET, protectionReader: protectedBy('validate'), switchTransport: transport(moved) };
  const raised = await run(old, ['programme-update']);
  assert.equal(raised.code, 0, raised.err);
  assert.equal(moved.length, 1, raised.out);
  assert.deepEqual(JSON.parse(moved[0][2]), { ...JSON.parse(moved[0][1]), min_toolkit: NEEDED });
  assert.match(raised.out, new RegExp(`^Prepared .*: it sets min_toolkit to ${NEEDED.replaceAll('.', '[.]')} [(]now 3[.]208[.]0[)]`, 'm'));
  // Row 29 (owner pick A): a raise alone lands under task auto-merge, by the merge hold's own rule.
  assert.ok(raised.out.includes(`and changes nothing else. ${RAISE_LANDS_START}`), raised.out);
  namesCheckFirst(raised.out, 41, 'c'.repeat(40));
  // Already open: named, nothing more.
  const open = fixture(t, { quiet: true, taskPrs: { auto_merge: 'after-gates' } });
  const none = [];
  open.cli = { ...QUIET, protectionReader: protectedBy('validate'), switchTransport: { ...transport(none), openProgrammeUpdate: () => ({ number: 40, url: `https://github.com/${SLUG}/pull/40` }) } };
  const waiting = await run(open, ['programme-update']);
  assert.equal(waiting.code, 0, waiting.err);
  assert.match(waiting.out, /^A programme file update is already open: https:\/\/github\.com\/toolkit-test-fixture\/card\/pull\/40\. Nothing else was prepared/m);
  assert.match(waiting.out, /Nothing else was prepared\. With task auto-merge on, an update that only raises min_toolkit lands once its checks pass: run node "[^"]+toolkit-auto-merge-eligible\.cjs" --base origin\/<default branch> --head <its full head> [^\n]*, with one notice to the owner after; any other goes to the owner's merge card\.$/m);
  // In step, at the newest release older copies must update to with plain releases since (#1546 row 32:
  // red on the base, which raised it to the running release), and an auto-merge never answered (the
  // owner's choice): nothing written.
  const inStep = { taskPrs: { auto_merge: 'after-gates' }, dependencyUpdates: { auto_merge: 'patch-minor', github_actions: 'owner' } };
  for (const options of [inStep, { ...inStep, minToolkit: NEEDED }, { taskPrs: null }]) {
    const ctx = fixture(t, { quiet: true, ...options });
    ctx.cli = { ...QUIET, protectionReader: protectedBy('validate'), switchTransport: transport(none) };
    const result = await run(ctx, ['programme-update']);
    assert.equal(result.code, 0, result.err);
    assert.equal(result.out.trim(), 'The programme file already holds what this Toolkit sets. Nothing was written.');
  }
  assert.deepEqual(none, [], 'nothing published where nothing is derived');
  // Governance off here: refused, nothing written.
  const off = fixture(t, { quiet: true, taskPrs: { auto_merge: 'after-gates' } });
  fs.writeFileSync(path.join(off.repo, '.github', 'toolkit-programme.json'), `${JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(off.repo, '.github', 'toolkit-programme.json'), 'utf8')), governance: 'disabled' }, null, 2)}\n`);
  recordMerged(off.repo, { registryPath: off.registryOptions.registryPath, text: fs.readFileSync(path.join(off.repo, '.github', 'toolkit-programme.json'), 'utf8') });
  off.cli = { ...QUIET, protectionReader: protectedBy('validate'), switchTransport: transport(none) };
  const refused = await run(off, ['programme-update']);
  assert.equal(refused.code, 2, refused.out);
  assert.match(refused.err, /Governance is not on in this repository/);
  assert.deepEqual(none, []);
});

// Owner, 10 Dec 2026 (INT-TK421-1704): a programme file update that only raised min_toolkit was named
// ready while it was behind main, so GitHub refused its merge. An open update behind its base branch is
// brought up to date by programme-update (GitHub's own update, pinned to the head it read) and named not
// ready until its checks pass again; one GitHub refuses to update is named as needing it. Red on the
// base: named ready with no update.
test('an open programme file update behind main is brought up to date before it is named ready', async t => {
  const make = (behind, update) => {
    const ctx = fixture(t, { quiet: true, taskPrs: { auto_merge: 'after-gates' } });
    const open = { number: 40, url: `https://github.com/${SLUG}/pull/40`, ref: `toolkit/programme-update-${'e'.repeat(32)}`, head: 'e'.repeat(40), text: null, base: 'main', behind };
    const asked = [];
    ctx.cli = { ...QUIET, protectionReader: protectedBy('validate'), switchTransport: {
      openProgrammeUpdate: () => open, openRefresh: () => null,
      updateProgrammeUpdate: (...args) => { asked.push(args); if (!update) throw new Error('refused'); return true; },
      publishProgrammeUpdate: () => { throw new Error('never a second update'); }, publishSwitch: () => { throw new Error('never a switch'); },
    } };
    return { ctx, open, asked };
  };
  const behind = make(3, true);
  const brought = await run(behind.ctx, ['programme-update']);
  assert.equal(brought.code, 0, brought.err);
  assert.deepEqual(behind.asked, [[SLUG, behind.open]], 'brought up to date once, at the head it read');
  assert.match(brought.out, /It was 3 commits behind main, so it was brought up to date with it now; it is not ready until its checks pass again at its new head/);
  assert.doesNotMatch(brought.out, /gh pr merge 40/, 'never named ready while behind');
  const refused = make(1, false);
  const needs = await run(refused.ctx, ['programme-update']);
  assert.match(needs.out, /It is 1 commit behind main, so it cannot merge yet, and bringing it up to date failed: run gh pr update-branch 40 in this repository's folder/);
  assert.doesNotMatch(needs.out, /gh pr merge 40/);
  // Level with main: named with its check first, as before.
  const level = make(0, true);
  const named = await run(level.ctx, ['programme-update']);
  assert.deepEqual(level.asked, [], 'nothing to bring up to date');
  namesCheckFirst(named.out, 40, 'e'.repeat(40));
});

// Controller finding, 4 December (this repository, Toolkit 3.237.0): the turn-end check said the
// programme file was behind, but programme-update named the open update an older Toolkit had made,
// which set min_toolkit to an older release, so after its merge the file would still be behind. An open
// update that sets less than this Toolkit is raised in place, by programme-update and by the owner's
// yes alike; one that holds it all is still named. Red on the base: named as done, nothing raised.
test('an open update an older Toolkit made is raised in place to the release older copies must update to, never named as done', async t => {
  const OLDER = '3.230.0';
  const { compareVersions } = require(path.join(scripts, 'toolkit-version.cjs'));
  assert.ok(compareVersions('3.208.0', OLDER) < 0 && compareVersions(OLDER, RUNNING) < 0);
  const fileOf = ctx => fs.readFileSync(path.join(ctx.repo, '.github', 'toolkit-programme.json'), 'utf8');
  const openWith = (ctx, minToolkit) => ({ number: 40, url: `https://github.com/${SLUG}/pull/40`, ref: `toolkit/programme-update-${'e'.repeat(32)}`, head: 'e'.repeat(40), text: `${JSON.stringify({ ...JSON.parse(fileOf(ctx)), min_toolkit: minToolkit }, null, 2)}\n` });
  const transport = (open, raised) => ({
    openProgrammeUpdate: () => open, openRefresh: () => null,
    raiseProgrammeUpdate: (...args) => { raised.push(args); return { number: 40, url: open.url, head: 'f'.repeat(40) }; },
    publishProgrammeUpdate: () => { throw new Error('never a second update'); },
    publishSwitch: () => { throw new Error('never a switch'); },
  });
  // programme-update: the open update sets an older release, so it is raised, not named.
  const ctx = fixture(t, { quiet: true, minToolkit: '3.208.0' });
  const open = openWith(ctx, OLDER);
  const raised = [];
  ctx.cli = { ...QUIET, protectionReader: protectedBy('validate'), switchTransport: transport(open, raised) };
  const made = await run(ctx, ['programme-update', '--json']);
  assert.equal(made.code, 0, made.err);
  assert.equal(raised.length, 1, made.out);
  const [repository, which, mergedText, text, update] = raised[0];
  assert.equal(repository, SLUG);
  assert.equal(which, open, 'the open update is the one raised');
  assert.equal(mergedText, fileOf(ctx), 'built from the exact merged text');
  assert.deepEqual(JSON.parse(text), { ...JSON.parse(mergedText), min_toolkit: NEEDED });
  assert.deepEqual(update.min_toolkit, { from: '3.208.0', to: NEEDED });
  assert.deepEqual(JSON.parse(made.out), { result: 'raised', url: open.url });
  const plain = await run(ctx, ['programme-update']);
  assert.ok(plain.out.trim().startsWith(`Brought the open update ${open.url} up to this Toolkit: it sets min_toolkit to ${NEEDED} (now 3.208.0), and changes nothing else. ${RAISE_LANDS_START}`), plain.out);
  namesCheckFirst(plain.out, 40, 'f'.repeat(40));
  // An open update that already sets this release is still named, and nothing is written.
  const current = fixture(t, { quiet: true, minToolkit: '3.208.0' });
  const none = [];
  current.cli = { ...QUIET, protectionReader: protectedBy('validate'), switchTransport: transport(openWith(current, RUNNING), none) };
  const named = await run(current, ['programme-update']);
  assert.match(named.out, /^A programme file update is already open: https:\/\/github\.com\/toolkit-test-fixture\/card\/pull\/40\. Nothing else was prepared/m);
  // One at the newest release older copies must update to is not behind either: named, never raised to
  // the running release (#1546 row 32, matrix R10; red on the base while a plain release came after it).
  const flagged = fixture(t, { quiet: true, minToolkit: '3.208.0' });
  flagged.cli = { ...QUIET, protectionReader: protectedBy('validate'), switchTransport: transport(openWith(flagged, NEEDED), none) };
  assert.match((await run(flagged, ['programme-update'])).out, /^A programme file update is already open: https:\/\/github\.com\/toolkit-test-fixture\/card\/pull\/40\. Nothing else was prepared/m);
  // An open update whose file cannot be read is named, as before.
  const unread = fixture(t, { quiet: true, minToolkit: '3.208.0' });
  unread.cli = { ...QUIET, protectionReader: protectedBy('validate'), switchTransport: transport({ ...openWith(unread, OLDER), text: null }, none) };
  assert.match((await run(unread, ['programme-update'])).out, /^A programme file update is already open: /m);
  // An open update a newer Toolkit made (min_toolkit above this release) is never raised, even where it
  // lacks a check now required: raising rewrites min_toolkit to this release, which would lower it.
  const [major, minor] = RUNNING.split('.').map(Number);
  const NEWER = `${major}.${minor + 3}.0`;
  assert.ok(compareVersions(NEWER, RUNNING) > 0);
  const newer = fixture(t, { quiet: true, minToolkit: '3.208.0' });
  newer.cli = { ...QUIET, protectionReader: protectedBy('validate', 'newly required'), switchTransport: transport(openWith(newer, NEWER), none) };
  const kept = await run(newer, ['programme-update']);
  assert.match(kept.out, /^A programme file update is already open: https:\/\/github\.com\/toolkit-test-fixture\/card\/pull\/40\. Nothing else was prepared/m, kept.out);
  assert.deepEqual(none, [], 'nothing raised where the open update holds it all, cannot be read or was made by a newer Toolkit');
  // The owner's summary: the question stands, and the yes raises the open update.
  const owner = fixture(t, { quiet: true, minToolkit: '3.208.0' });
  const asked = [];
  owner.cli = { ...QUIET, protectionReader: protectedBy('validate'), switchTransport: transport(openWith(owner, OLDER), asked) };
  const shown = await run(owner, ['setup']);
  assert.ok(shown.out.split('\n').includes(`- **Programme file:** It is behind this Toolkit: one pull request sets min_toolkit to ${NEEDED} (now 3.208.0). Answer question 1 below.`), shown.out);
  assert.doesNotMatch(shown.out, /An update waits in/);
  const yes = await reply(owner, '1A');
  assert.equal(yes.code, 0, yes.err);
  assert.equal(asked.length, 1, yes.out);
  assert.ok(yes.out.split('\n').includes(`Brought the open update https://github.com/${SLUG}/pull/40 up to this Toolkit: it sets min_toolkit to ${NEEDED} (now 3.208.0), and changes nothing else. It applies only after you merge it.`), yes.out);
});

// Owner UAT of the settings table on this repository: a row with some parts on said NOT SET UP. Some
// parts on reads "<n> OF <m> ON - Missing: <parts>" (owner wording A); NOT SET UP stays for a row with
// nothing on. Red before: both read "NOT SET UP - On: ... Missing: ...".
test('a part-set-up Cloud workflows or Guards row says how many of how many are on', () => {
  const copied = require(path.join(scripts, 'toolkit-cloud-workflows-copied.cjs'));
  const WORKFLOWS = ['.github/workflows/toolkit-programme-sweep.yml', '.github/workflows/toolkit-programme-sweep-gate.yml', require(path.join(scripts, 'toolkit-governance-security.cjs')).WORKFLOW_REL];
  const facts = { repository: 'example-owner/app', defaultBranch: 'main', store: { repository: 'example-owner/TRANSPORT-app', state: 'usable' }, parents: [1],
    task: { auto_merge: 'off', merge_train: 'off' }, requiredChecks: ['validate'], finish: null, drift: null,
    permissions: { checked: true, app: 'Claude Code', missing: 0, stale: 0 }, app: { variable: 'found', secret: 'found' }, appCommand: 'x', copies: null, stale: null, controller: { holder: null } };
  const drawn = (files, name) => rowOf(summary.renderSummary({ ...facts, files: new Set(files), settings: { ...settingsOf(CONFORMANT_BRANCH), workflows: running(files) } }), name);
  assert.equal(drawn(WORKFLOWS, 'Cloud workflows'), '| 1.10 | Cloud workflows | Keep records in step from GitHub | 3 OF 4 ON - Missing: personal data sweep | A. UPDATE | - |');
  assert.equal(drawn(WORKFLOWS, 'Guards'), '| 1.11 | Guards | Check every pull request and push | NOT SET UP - Missing: plain-text check and personal data guard | A. SET UP | - |');
  assert.equal(drawn([...WORKFLOWS, copied.COPIED_FILES['personal-data-guard'][0]], 'Guards'), '| 1.11 | Guards | Check every pull request and push | 1 OF 2 ON - Missing: plain-text check | A. UPDATE | - |');
  assert.equal(drawn([...WORKFLOWS, copied.SWEEP_WORKFLOW, copied.COPIED_FILES['personal-data-guard'][0], '.github/workflows/plain-text.yml'], 'Guards'), '| 1.11 | Guards | Check every pull request and push | ON | A. CURRENT | - |', 'every part on: an ON row');
});

// Owner pick A after the Cloud workflows test on 4 Dec: Guards and Cloud workflows show as ON rows when
// every copy is in place, as the other mandatory parts do. Red before: those rows were left out unless
// a copy was missing.
test('Cloud workflows and Guards show as ON rows when every copy is in place', () => {
  const copied = require(path.join(scripts, 'toolkit-cloud-workflows-copied.cjs'));
  const WORKFLOWS = ['.github/workflows/toolkit-programme-sweep.yml', '.github/workflows/toolkit-programme-sweep-gate.yml', require(path.join(scripts, 'toolkit-governance-security.cjs')).WORKFLOW_REL];
  const GUARDS = [copied.COPIED_FILES['personal-data-guard'][0], '.github/workflows/plain-text.yml'];
  const facts = { repository: 'example-owner/app', defaultBranch: 'main', store: { repository: 'example-owner/TRANSPORT-app', state: 'usable' }, parents: [1],
    task: { auto_merge: 'off', merge_train: 'off' }, requiredChecks: ['validate'], finish: null, drift: null,
    permissions: { checked: true, app: 'Claude Code', missing: 0, stale: 0 }, app: { variable: 'found', secret: 'found' }, appCommand: 'x', copies: null, stale: null, controller: { holder: null } };
  const CLOUD_ON = '| 1.10 | Cloud workflows | Keep records in step from GitHub | ON | A. CURRENT | - |';
  const GUARDS_ON = '| 1.11 | Guards | Check every pull request and push | ON | A. CURRENT | - |';
  for (const [name, files, branch, want] of [
    ['every copy in place', [...WORKFLOWS, copied.SWEEP_WORKFLOW, ...GUARDS], 'main', [CLOUD_ON, GUARDS_ON]],
    ['every copy a non-main default branch needs (no sweep or gate there)', [WORKFLOWS[2], copied.SWEEP_WORKFLOW, ...GUARDS], 'trunk', [CLOUD_ON, GUARDS_ON]],
    ['the guards only', [...WORKFLOWS, ...GUARDS], 'main', ['| 1.10 | Cloud workflows | Keep records in step from GitHub | 3 OF 4 ON - Missing: personal data sweep | A. UPDATE | - |', GUARDS_ON]],
    ['the cloud workflows only', [...WORKFLOWS, copied.SWEEP_WORKFLOW], 'main', [CLOUD_ON, '| 1.11 | Guards | Check every pull request and push | NOT SET UP - Missing: plain-text check and personal data guard | A. SET UP | - |']],
  ]) {
    const read = { ...facts, defaultBranch: branch, files: new Set(files), settings: { ...settingsOf(CONFORMANT_BRANCH), workflows: running(files) } };
    const result = summary.summaryRows(read);
    const text = summary.renderSummary(read);
    assert.deepEqual([rowOf(text, 'Cloud workflows'), rowOf(text, 'Guards')], want, name);
    const on = want.filter(line => line.includes(' | ON | ')).map(line => cellsOf(line)[0]);
    assert.deepEqual(result.steps.filter(step => on.includes(step.row)), [], `${name}: an ON row has no step`);
  }
});

// Owner UAT on this repository: Cloud workflows and Guards read NOT SET UP, yet the top line said one step
// left and offered only the programme file. Every row that is not ON comes with its step, counted in the
// steps left, or says why none is offered: GitHub Free, a part not read just now (the agent finds out), or
// your controller's to do. Red before: Cloud workflows and Guards had no step and said no why.
test('every row that is not ON names its step, counted in the steps left, or says why none is offered', () => {
  const copied = require(path.join(scripts, 'toolkit-cloud-workflows-copied.cjs'));
  const ALL = ['.github/workflows/toolkit-programme-sweep.yml', '.github/workflows/toolkit-programme-sweep-gate.yml', copied.SWEEP_WORKFLOW,
    require(path.join(scripts, 'toolkit-governance-security.cjs')).WORKFLOW_REL, '.github/workflows/plain-text.yml', copied.COPIED_FILES['personal-data-guard'][0]];
  const OLD_TOOLKIT = new Set([ALL[0], ALL[1], ALL[3]]);
  const base = { repository: 'example-owner/app', defaultBranch: 'main', store: { repository: 'example-owner/TRANSPORT-app', state: 'usable' }, parents: [1],
    task: { auto_merge: 'after-gates', merge_train: 'on' }, requiredChecks: ['validate'], finish: { on: ['the no-force-push ruleset', 'the free dependency and security settings'], unavailable: [], held: [] }, drift: null,
    files: new Set(ALL), permissions: { checked: true, app: 'Claude Code', missing: 0, stale: 0 }, app: { variable: 'found', secret: 'found' }, appCommand: 'x', copies: null, stale: null, controller: { holder: 'ctl' },
    settings: { ...settingsOf(CONFORMANT_BRANCH), workflows: running(ALL) } };
  // With auto-merge on the page offers the always-ask list, or says what is on it; with it off it says nothing of one.
  for (const [task, wanted] of [[{ ask: null }, /No always-ask list yet\./], [{ ask: ['Who can sign in', 'Prices'] }, /Always asks you first: "Who can sign in" and "Prices"\./], [{ ask: ['Prices'], auto_merge: 'off' }, null], [{}, null]]) {
    const shown = summary.renderSummary({ ...base, task: { ...base.task, ...task } });
    if (wanted) assert.match(shown, wanted); else assert.doesNotMatch(shown, /[Aa]lways-ask|Always asks/);
  }
  const SHAPES = [
    ['every part on', {}],
    ['this repository before its copies', { files: OLD_TOOLKIT }],
    ['a refresh pull request already open', { files: OLD_TOOLKIT, update: { refresh: { url: 'https://github.com/example-owner/app/pull/7', checks: [] } } }],
    ['the merged commit not read', { files: null }],
    ['no store named', { store: {} }],
    ['the store not private', { store: { repository: 'example-owner/TRANSPORT-app', state: 'not-private' } }],
    ['no parent', { parents: [] }],
    ['a parent with no programme state', { controller: null }],
    ['no required checks', { requiredChecks: [] }],
    ['the App not set up', { app: { variable: 'missing', secret: 'missing' } }],
    ['the App partly set up', { app: { variable: 'found', secret: 'missing' } }],
    ['permissions out of date', { permissions: { checked: true, app: 'Claude Code', missing: 2, stale: 0, update: 'x' } }],
    ['a parent not read', { controller: undefined, controllerUnread: true }],
    ['GitHub Free', { settings: null, finish: { on: ['the free dependency and security settings'], unavailable: ['the no-force-push ruleset', 'default-branch protection'], held: [] } }],
    ['copies left', { copies: { files: 2 } }],
    ['DONE WHEN rows to convert', { doneWhen: { pages: [4], missing: [] }, controller: { holder: null } }],
    ['DONE WHEN rows under a controller', { doneWhen: { pages: [4], missing: [5] } }],
  ];
  const WHY = /^NOT READ\b|^NOT AVAILABLE\b|your controller/;
  for (const [why, change] of SHAPES) {
    const facts = { ...base, ...change };
    const result = summary.summaryRows(facts);
    for (const { what: name, status: cell, recommended, who } of result.rows) {
      if (recommended !== 'A. CURRENT' && !/^NOT READ\b/.test(cell)) assert.ok(who.length, `${why}: the ${name} row says who fixes it`);
      const word = String(cell).split(' - ')[0];
      if (recommended === 'A. CURRENT' || word === 'ON' || word === 'UPDATED') continue;
      assert.ok(result.waiting.includes(name) || WHY.test(cell), `${why}: the ${name} row (${cell}) names no step and says no why`);
    }
    // The top line counts the same steps the rows name.
    const top = summary.renderSummary(facts).split('\n')[0];
    if (result.waiting.length) assert.match(top, new RegExp(`${new Set(result.waiting).size === 1 ? '1 step' : `${new Set(result.waiting).size} steps`} left`), why);
  }
  // The copies step names what is missing, and the refresh pull request where one is open. A plain-text
  // check with no settings or baseline is the plain-text installer's to add, since the refresh never
  // makes a starting baseline (G2 M1: the step named a refresh that never added it).
  const steps = facts => summary.summaryRows({ ...base, ...facts }).steps.filter(step => step.row === 'Cloud workflows' || step.row === 'Guards').map(step => step.text);
  assert.deepEqual(steps({ files: OLD_TOOLKIT }), [
    "The personal data sweep is missing on the default branch. Your agent opens Toolkit's refresh pull request, which adds it; merge it, then say toolkit governance.",
    "The personal data guard is missing on the default branch. Your agent opens Toolkit's refresh pull request, which adds it; merge it, then say toolkit governance.",
    "The plain-text check is missing on the default branch. Your agent runs Toolkit's plain-text installer on a branch (install-plain-text-check.cjs --workflow, in the secure-ci-cd skill), which adds it with any settings and starting baseline it lacks, and opens its pull request; merge it, then say toolkit governance.",
  ]);
  // The refresh is named only where it adds the check: its settings name a baseline that is there
  // (plainTextReady, the refresh's own rule). G2 round 2: the two default file names alone named the
  // refresh for settings pointing at a missing baseline, where the refresh adds nothing.
  assert.deepEqual(steps({ files: OLD_TOOLKIT, plainTextReady: true })[1],
    "The plain-text check and personal data guard are missing on the default branch. Your agent opens Toolkit's refresh pull request, which adds them; merge it, then say toolkit governance.");
  assert.match(steps({ files: new Set([...OLD_TOOLKIT, '.github/plain-text.json', '.github/plain-text-baseline.json']), plainTextReady: false }).at(-1), /The plain-text check is missing on the default branch. Your agent runs Toolkit's plain-text installer/);
  assert.deepEqual(steps({ files: new Set(ALL.filter(file => !file.endsWith('plain-text.yml'))) }), [
    "The plain-text check is missing on the default branch. Your agent runs Toolkit's plain-text installer on a branch (install-plain-text-check.cjs --workflow, in the secure-ci-cd skill), which adds it with any settings and starting baseline it lacks, and opens its pull request; merge it, then say toolkit governance.",
  ]);
  assert.deepEqual(steps({ files: OLD_TOOLKIT, update: { refresh: { url: 'https://github.com/example-owner/app/pull/7', checks: [] } } })[0],
    "The personal data sweep is missing on the default branch. Toolkit's refresh pull request https://github.com/example-owner/app/pull/7 adds it: its checks run first, then Toolkit's merge card asks you here.");
});

// The toolkit-uat-v4 values of 27 Nov: private on GitHub Free, the finish wrote what GitHub offers there,
// the guards and cloud workflows merged.
test('the summary after a GitHub Free finish says what is on and what GitHub Free does not offer', () => {
  const swept = new Date(Date.now() - 3600000).toISOString();
  const files = new Set(['.github/workflows/toolkit-programme-sweep.yml', '.github/workflows/toolkit-programme-sweep-gate.yml',
    require(path.join(scripts, 'toolkit-cloud-workflows-copied.cjs')).SWEEP_WORKFLOW, require(path.join(scripts, 'toolkit-governance-security.cjs')).WORKFLOW_REL,
    '.github/workflows/plain-text.yml', require(path.join(scripts, 'toolkit-cloud-workflows-copied.cjs')).COPIED_FILES['personal-data-guard'][0]]);
  const facts = {
    repository: 'example-owner/toolkit-uat-v4', defaultBranch: 'main', store: { repository: 'example-owner/TRANSPORT-toolkit-uat-v4', state: 'usable' }, parents: [1],
    task: { auto_merge: 'after-gates', merge_train: 'on' }, requiredChecks: ['plain-text', 'personal-data'],
    finish: { on: ['the free dependency and security settings'], unavailable: ['the no-force-push ruleset', 'default-branch protection'], held: [] }, drift: null,
    files, permissions: { checked: true, app: 'Claude Code', missing: 0, stale: 0 }, app: { variable: 'found', secret: 'found' }, appCommand: 'x', copies: null, stale: null,
    controller: { holder: null }, sweep: { ok: true, run: { status: 'completed', conclusion: 'success', created_at: swept } },
  };
  const text = summary.renderSummary(facts);
  assert.equal(text.split('\n')[0], '**Governance: on, but not every part could be read just now.**');
  // The owner's five rows word for word (INT-TK421-1511), then the settings rows; nothing else needs a row.
  assert.deepEqual(tableOf(text), [
    '| 1 | Governance | Turns governance on | ON | A. CURRENT | B. OFF |',
    '| 1.1 | Auto-merge | PRs, merge trains, dependabot | NOT READ - chosen ON; GitHub was not read | A. CHECK AGAIN | B. OFF |',
    '| 1.2 | Transport Store | To store evidence and data | ON - example-owner/TRANSPORT-toolkit-uat-v4 | A. CURRENT | B. Change Location |',
    '| 1.3 | Permissions | Update Claude Code permissions | UPDATED | A. CURRENT | - |',
    // A personal account's GitHub never shows the App's permissions here: its newest sweep is the proof.
    `| 1.4 | GitHub App | For repo automation | ON - its last cloud sweep signed in on ${swept.slice(0, 10)} | A. CURRENT | - |`,
    // GitHub's settings were not read in this summary: the rows are the turn-on record, said as such.
    '| 1.5 | Branch protection and rulesets | Set up with governance, as the visibility allows | NOT READ - NOT AVAILABLE per the turn-on record: GitHub Free (private): local guards stand in | A. CHECK AGAIN | - |',
    '| 1.6 | Security settings | Set up with governance, as the plan allows | NOT READ - ON per the turn-on record | A. CHECK AGAIN | - |',
    '| 1.10 | Cloud workflows | Keep records in step from GitHub | NOT READ - the files are there, but not read as running | A. CHECK AGAIN | - |',
    '| 1.11 | Guards | Check every pull request and push | NOT READ - the files are there, but not read as running | A. CHECK AGAIN | - |',
  ]);
  assert.equal(text.split('\n').find(line => line.startsWith('| # |')), summary.TABLE_HEADER);
  assert.equal(summary.TABLE_HEADER, '| # | What | Description | Status | Recommended | Other options |');
  // Live lanes, where this run read them: the open pull request cap from its one home, landing-route.cjs.
  assert.equal(require(path.join(scripts, '..', '..', 'skills', 'github-program-reconciler', 'scripts', 'landing-route.cjs')).OPEN_PR_CAP, 9);
  assert.ok(tableOf(summary.renderSummary({ ...facts, liveLanes: 1 })).includes('| 1.7 | Live lanes | Max pull request cycles running at once (open PRs are capped at 9) | ON - 1 | A. CURRENT | B. SET A NUMBER |'));
  // Held: the top line says what waits; a store that cannot be used is a step; an unread App is never missing.
  const held = summary.renderSummary({ ...facts, store: { repository: 'example-owner/TRANSPORT-toolkit-uat-v4', state: 'not-private' }, app: { variable: 'unverified', secret: 'found' } }, { held: true });
  assert.equal(held.split('\n')[0], '**Governance: on, not ready: 1 step left.** Programme records, gate records and task auto-merge are held until then.');
  assert.match(held, /^- \*\*Transport Store:\*\* example-owner\/TRANSPORT-toolkit-uat-v4 is not private: make it private again on GitHub/m);
  assert.ok(tableOf(held).includes('| 1.4 | GitHub App | For repo automation | NOT READ - nothing on record here yet | A. CHECK AGAIN | - |'), tableOf(held).join('\n'));
  assert.ok(tableOf(held).includes('| 1.2 | Transport Store | To store evidence and data | NOT SET UP - example-owner/TRANSPORT-toolkit-uat-v4 is not private | A. SET UP | B. Change Location |'), tableOf(held).join('\n'));
  assert.ok(held.split('\n').includes('Waiting for you: Transport Store.'), 'the one line names the store as the thing that waits');
  // Missing workflow files are named.
  const missing = new Set([...files].filter(file => !file.endsWith('plain-text.yml')));
  assert.ok(tableOf(summary.renderSummary({ ...facts, files: missing })).includes('| 1.11 | Guards | Check every pull request and push | OUT OF DATE - Missing: plain-text check | A. UPDATE | - |'));
  // One command to run is "it", never "them" (owner UAT, 28 November 2026).
  const one = summary.renderSummary({ ...facts, app: { variable: 'missing', secret: 'missing' } });
  assert.equal([...one.matchAll(/^```powershell$/gm)].length, 1);
  assert.equal(lastLine(one), '**Next: run the command above in PowerShell, then say done; then type controller takeover in a new chat.**');
});

// The cloud workflow and guard rows read the merged commit's files with git from its PATH location (the
// binding reader's runner), never a git.exe planted in the repository.
test('the merged files come from the merged commit, through the binding reader\'s git runner', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-governance-summary-git-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = args => require('node:child_process').execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true }).trim();
  git(['init', '--quiet']);
  fs.mkdirSync(path.join(root, '.github', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(root, '.github', 'workflows', 'plain-text.yml'), 'name: plain-text\n');
  git(['add', '.']);
  git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', 'commit', '--quiet', '-m', 'base']);
  const commit = git(['rev-parse', 'HEAD']);
  assert.deepEqual([...summary.mergedFiles(root, commit)], ['.github/workflows/plain-text.yml']);
  assert.equal(summary.mergedFiles(root, 'not-a-commit'), null);
  assert.equal(summary.mergedFiles(root, 'f'.repeat(40)), null, 'a commit that is not here reads as not read');
  const calls = [];
  summary.mergedFiles(root, commit, { runGit: (args, options) => { calls.push([args, options.cwd]); return { status: 0, stdout: Buffer.from('') }; } });
  assert.deepEqual(calls, [[['-c', 'core.quotePath=false', 'ls-tree', '-r', '--name-only', commit, '--', '.github'], root]]);
  assert.match(fs.readFileSync(path.join(scripts, 'toolkit-governance-summary.cjs'), 'utf8'), /defaultRunGit/, 'the default runner is the binding reader\'s');
});

test('the finish record keeps the part names the summary reads, and the parts record keeps settings drift', t => {
  const finishing = require(path.join(scripts, 'toolkit-governance-finish.cjs'));
  const parts = require(path.join(scripts, 'toolkit-governance-parts.cjs'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-governance-summary-records-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const registryOptions = { registryPath: path.join(home, 'user-state', 'repository-governance.v1.json'), testOnly: true };
  finishing.markPending(registryOptions, 'r1', { proposal: 2 });
  finishing.record(registryOptions, 'r1', { result: 'done', on: ['the free dependency and security settings'], unavailable: ['default-branch protection'], held: [{ name: 'the first personal data sweep', step: 'start it by hand.' }] });
  assert.deepEqual(finishing.entryFor(registryOptions, 'r1').parts, { on: ['the free dependency and security settings'], unavailable: ['default-branch protection'], held: ['the first personal data sweep'] });
  parts.record(registryOptions, 'r1', { settings: [{ id: 'SECURITY_DEPENDABOT_ALERTS', severity: 'drift' }] });
  assert.deepEqual(parts.saved(registryOptions, 'r1').settings, { drift: ['SECURITY_DEPENDABOT_ALERTS'], unread: false });
});

// ---- changes in words, with the owner's ticket ---------------------------------------------------

test('a change in words is one pull request; a reply that is not one gets one line and the same summary stays open', async t => {
  const ctx = fixture(t, { quiet: true, taskPrs: { auto_merge: 'off', merge_train: 'off' }, dependencyUpdates: { auto_merge: 'off', github_actions: 'owner' } });
  const calls = [];
  ctx.cli = { ...QUIET, switchTransport: { publishSwitch: (...args) => { calls.push(args); return { number: 12, url: `https://github.com/${SLUG}/pull/12`, head: 'a'.repeat(40) }; } } };
  await run(ctx, ['setup']);
  const unclear = await reply(ctx, 'yes please');
  assert.equal(unclear.code, 0, unclear.err);
  assert.match(unclear.out, /^This was not read as a change: "yes please"\. Nothing was written\.$/m);
  assert.match(unclear.out, /^To change something later, say change and the row's number, for example change 1\.7\. /m);
  assert.doesNotMatch(unclear.out, /^\| /m, 'the table is not shown again');
  agentsLast(unclear.out);
  const already = await reply(ctx, 'task auto-merge off');
  assert.match(already.out, /^Auto-merge is already off for task pull requests, merge trains and Dependabot\. Nothing changed\.$/m);
  const on = await reply(ctx, 'task auto-merge on');
  assert.equal(on.code, 0, on.err);
  assert.equal(calls.length, 1, 'one switch pull request');
  assert.deepEqual(calls[0][3], { task_prs: { auto_merge: 'after-gates', merge_train: 'on' }, dependency_updates: { auto_merge: 'patch-minor' } }, 'one answer sets all three; the GitHub Actions answer stays');
  assert.match(on.out, /^Prepared https:\/\/github\.com\/toolkit-test-fixture\/card\/pull\/12: it sets auto-merge on for task pull requests, merge trains and Dependabot patch and minor updates, and changes nothing else\. It applies only after you merge it\.$/m);
  const store = await reply(ctx, 'change store');
  assert.match(store.out, /^A new evidence store is set up with the controller\. Nothing changed here\.\n\n\*\*Next: say change store in your controller chat, and it sets up the new store with you\.\*\*$/m);
  // After a used change, a bare ok is told the answer was used.
  const ok = await reply(ctx, 'ok');
  assert.match(ok.out, /^Your earlier answer was already used, and this reply changes nothing\. Nothing more was written\.$/m);
  const forged = await run(ctx, ['setup', '--answers', `${tickets(ctx).pendingFor(SESSION, epochOf(ctx)).bank_reference}: turn off governance`, '--ticket', 'f'.repeat(32)]);
  assert.equal(forged.code, 2);
  assert.match(forged.err, /^No live reply ticket from the owner/m);
});

test('a reply after what was shown changed is not used, and the summary as it stands now is shown for the next reply', async t => {
  const ctx = fixture(t, { quiet: true });
  await run(ctx, ['setup']);
  ctx.cli = { ...QUIET, permissionsChecker: () => ({ checked: true, host: 'claude', missing: 3, stale: 0, update: 'node fixture-apply.cjs --apply' }) };
  const changed = await reply(ctx, 'turn off governance');
  assert.equal(changed.code, 0, changed.err);
  // The reason names what changed (owner UAT, 28 Nov: a dropped "2A" said only that something had).
  assert.match(changed.out, /^What Toolkit showed has changed since, so the answer was not used and nothing was written\. What changed: Permissions\. Here it is as it stands now:$/m);
  assert.match(changed.out, /^\*\*Governance: on, not ready: 1 step left\.\*\*$/m);
  assert.ok(tickets(ctx).pendingFor(SESSION, epochOf(ctx)), 'the owner\'s next reply answers the summary as it is now');
});

test('in the owner\'s own terminal the summary is shown once and an empty reply changes nothing', async t => {
  const ctx = fixture(t, { quiet: true });
  const result = await run(ctx, ['setup'], { interactive: true, answers: ['maybe', ''] });
  assert.equal(result.code, 0, result.err);
  assert.equal(result.out.split('**Governance: on').length, 2, 'shown once');
  assert.match(result.out, /^This was not read as a change: "maybe"\. Nothing was written\. To change something later, say change/m);
  assert.match(result.out, /^Nothing was written\.$/m);
  assert.doesNotMatch(result.out, /^Agents:/m, 'no Agents line in the owner\'s own terminal');
});

test('commands name the managed Toolkit checkout when this computer records one, and the gate accepts exactly that path too', t => {
  const { managedScript } = require(path.join(scripts, 'toolkit-user-state.cjs'));
  const { bankTicketCommand } = require(path.join(scripts, 'toolkit-governance-bank.cjs'));
  const commands = require(path.join(scripts, 'toolkit-commands.cjs'));
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-managed-home-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const own = path.join(scripts, 'toolkit-governance.cjs');
  const checkout = path.join(home, 'GitHub', 'ai-agent-toolkit');
  const state = path.join(home, '.ai-agent-toolkit', 'current', 'state.json');
  fs.mkdirSync(path.dirname(state), { recursive: true });
  fs.writeFileSync(state, JSON.stringify({ repo_path: checkout }));
  fs.mkdirSync(path.join(checkout, 'repo', 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(checkout, 'repo', 'scripts', 'toolkit-governance.cjs'), '');
  const { safePath } = require(path.join(scripts, 'toolkit-permissions.cjs'));
  const managed = `${safePath(checkout, process.platform)}/repo/scripts/toolkit-governance.cjs`;
  assert.equal(managedScript('toolkit-governance.cjs', { userHome: home }), managed);
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  process.env.HOME = home; process.env.USERPROFILE = home;
  t.after(() => { for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } });
  assert.ok(commands.bankGuide().includes(`node "${managed}" setup`));
  assert.match(commands.bankGuide(), /Each step is shown once: after their reply, show only what Toolkit prints \(the next step included\), and never show a step again unless they type toolkit governance\./);
  assert.doesNotMatch(commands.bankGuide(), /1\.2=B|all recommended|question bank/);
  const live = { peek: () => ({}) };
  const command = scriptPath => `node "${scriptPath}" setup --answers "ABCD-EFGH-JKMN-PQRS: 1A" --ticket ${'a'.repeat(32)}`;
  for (const scriptPath of [own, managed]) assert.equal(bankTicketCommand(command(scriptPath), SESSION, live), true, scriptPath);
  assert.equal(bankTicketCommand(command(path.join(home, 'elsewhere', 'toolkit-governance.cjs')), SESSION, live), false, 'any other copy is refused');
});

// #1373: typing the phrase while the summary or questions wait asks for them afresh, never a reply ticket.
test('typing toolkit governance while the summary is open asks for it afresh, never a reply ticket', async t => {
  const hook = require(path.join(scripts, 'toolkit-governance-hook.cjs'));
  const ctx = fixture(t, { quiet: true });
  const prompt = text => hook.respond('UserPromptSubmit', { cwd: ctx.repo, prompt: text, session_id: SESSION }, {
    registryOptions: ctx.registryOptions, environment: { [gate.HOST_SESSION_VARIABLE]: SESSION }, mergeHold: { recordPromptNote: () => ({ count: 0, note: '' }) },
  }).hookSpecificOutput?.additionalContext || '';
  // The hook's own line runs the setup afresh (INT-TK421-1538), for a phrase read by intent too.
  for (const phrase of ['toolkit governance', 'Governance setup.', 'refresh governance', 'governance refresh']) {
    await run(ctx, ['setup']);
    const line = prompt(phrase);
    assert.match(line, /^Toolkit command: the user typed `[^`]+`(, which is the Toolkit command `[^`]+`\. Do what it asks, and nothing else in its place)?\. Show the user Toolkit's governance setup/, phrase);
    assert.doesNotMatch(line, /--ticket/, `${phrase}: no ticket`);
    assert.equal(tickets(ctx).pendingFor(SESSION, epochOf(ctx)), null, `${phrase}: nothing waits for a reply`);
  }
  await run(ctx, ['setup']);
  assert.match(prompt('task auto-merge on'), /--ticket [0-9a-f]{32}/, 'any other own message still gets its ticket');
});

test('a repository whose governance cannot be read gets one more read, then the line to type it again, never the summary', async t => {
  const cache = require(path.join(scripts, 'toolkit-governance-binding.cjs'));
  for (const [error, lasting] of [['remote-redirected', true], ['shell-setting-refused', true], ['config-unreadable', true], ['git-not-started', true], ['read-timed-out', false]]) {
    const ctx = fixture(t);
    const stateDir = path.dirname(ctx.registryOptions.registryPath);
    // A passing failure leaves a read under 24 hours old standing (below), so here the last good read is older.
    const read = cache.readBindingCache(governance.readIdentity(ctx.repo), stateDir);
    const good = cache.transientRefreshError(error) ? { ...read, fetched_at: new Date(Date.now() - 25 * 3600 * 1000).toISOString() } : read;
    let reads = 0;
    ctx.cli = { refresh: (cwd, budget) => { reads += 1; cache.writeCache(stateDir, { ...good, refresh_error: error }); return { refreshed: false, error, budget, ...(error === 'shell-setting-refused' ? { refused_key: 'http.<url>.proxy', refused_more: 2 } : {}) }; } };
    const shown = await run(ctx, ['setup']);
    assert.equal(reads, 2, 'one more read after the failed one');
    assert.equal(shown.code, 1, error);
    assert.doesNotMatch(shown.out, /^\| |Governance: on/m, 'no summary from an unread binding');
    if (lasting) assert.match(shown.out, /^Toolkit governance could not be shown because the settings merged for this repository could not be read: .*this does not clear on its own\.\n\n\*\*Next: fix that, then type toolkit governance again\.\*\*$/m, error);
    if (error === 'shell-setting-refused') assert.ok(shown.out.includes('could not be read: a Git setting this shell sets for every git command is not one Toolkit accepts for reading the merged settings: `http.<url>.proxy` (and 2 more). Credential helper, username, useHttpPath and interactive settings, HTTP sign-in and timing settings, safe.directory and HTTP settings for other websites (but not their proxy, sslVerify or curloptResolve) are accepted; URL rewrites, other credential settings, and proxy, TLS and redirect settings for this repository\'s address, are not. Nothing changed'), 'the bank names the refused key');
    if (!lasting) assert.match(shown.out, /^Toolkit governance could not be shown: a read ran out of time on this computer .*Nothing changed\.\n\n\*\*Next: type toolkit governance again in a moment\.\*\*$/m, error);
    assert.match(shown.out, /Run no other governance command, and never show a status or check in place of it\./);
    agentsLast(shown.out);
    const answered = await run(ctx, ['setup', '--answers', 'ABCD-EFGH-JKMN-PQRS: turn off governance', '--ticket', 'a'.repeat(32)]);
    assert.equal(answered.code, lasting ? 1 : 2, error);
    // A cause that stays until it is fixed refuses the answer; a passing one needs the owner's own live reply to keep.
    if (lasting) assert.match(answered.out, /^Nothing changed, and this answer was not used: the settings merged for this repository could not be read: .*This does not clear on its own: fix that/m, error);
    else assert.match(answered.err, /No live reply ticket from the owner for this session and repository, so nothing was written\./);
  }
  // A passing failure after a good read under 24 hours old: that read stands, so the summary shows after one read.
  for (const error of ['read-timed-out', 'git-not-started']) {
    const ctx = fixture(t);
    const stateDir = path.dirname(ctx.registryOptions.registryPath);
    const good = cache.readBindingCache(governance.readIdentity(ctx.repo), stateDir);
    let reads = 0;
    ctx.cli = { refresh: (cwd, budget) => { reads += 1; cache.writeCache(stateDir, { ...good, refresh_error: error }); return { refreshed: false, error, budget }; } };
    const shown = await run(ctx, ['setup']);
    assert.equal(reads, 1, `${error}: no second read`);
    assert.doesNotMatch(shown.out, /could not be shown because/, error);
    assert.match(shown.out, /^\| |Governance: on/m, `${error}: the summary shows`);
  }
});

// ---- what a settings yes wrote, and what is filed for the controller ------------------------------------

// G2 round 1 (g2-1242-g4fg) probes, kept as tests. Each is red at ed6874f for the finding it names.

// M1 (probe A): GitHub accepts a write, but reading it back still shows drift. The result never says
// nothing was changed: it names the write as not confirmed yet, and how to try again.
test('a write GitHub accepted that does not read back is named as written, not confirmed, never "nothing was changed"', async t => {
  // Toolkit's default-branch ruleset: accepted, but the read still shows drift.
  const ctx = governedSince(t);
  const github = fakeGitHub(ctx);
  ctx.cli = { ...ctx.cli, protectionWriter: (slug, checks, existing) => { github.writes.push(['protection ruleset', slug, checks, existing]); return { ok: true, id: 99 }; } };
  assert.equal((await run(ctx, ['setup'])).code, 0);
  const yes = await reply(ctx, '1A');
  assert.equal(yes.code, 2, yes.err);
  assert.equal(github.writes.length, 1, 'the write was sent');
  assert.doesNotMatch(yes.out, /Nothing was changed on GitHub/);
  assert.ok(yes.out.startsWith('**Written, not confirmed yet:**\n- The "Toolkit: protected default branch" ruleset on the default branch: GitHub accepted it, but reading it back still shows drift\n'), yes.out);
  assert.match(yes.out, /^- Not confirmed yet: default-branch protection did not read back after the write\. Say refresh governance to try again, or toolkit governance to see what is left\.$/m);
  // The no-force-push ruleset: created, but not found when read back.
  const lost = governedSince(t);
  fakeGitHub(lost, { squash: false, noForcePush: false });
  lost.cli = { ...lost.cli, rulesetCreator: () => ({ ok: true }) };
  assert.equal((await run(lost, ['setup'])).code, 0);
  const second = await reply(lost, '1A');
  assert.doesNotMatch(second.out, /Nothing was changed on GitHub/);
  assert.match(second.out, /^- The "Toolkit: no force pushes" ruleset: GitHub accepted it, but it was not found when read back$/m);
});

test('the repository\'s own ruleset written but not read back, and security settings partly refused, are never "nothing was changed"', async t => {
  const { ctx } = ownRulesetGitHub(t, { requiredChecks: ['ghost-check', 'plain-text', 'validate'] });
  ctx.cli = { ...ctx.cli, ownRulesetWriter: () => ({ ok: false, reason: 'not-read-back' }) };
  assert.equal((await run(ctx, ['setup'])).code, 0);
  const own = await reply(ctx, '1A');
  assert.doesNotMatch(own.out, /Nothing was changed on GitHub/);
  assert.match(own.out, /^- The repository's own ruleset "protect-main": GitHub accepted the change, but reading it back does not show it as shown$/m);
  // Two free security settings off: GitHub turns one on and refuses the other.
  const partly = governedSince(t);
  const github = fakeGitHub(partly, { squash: false, alerts: 'disabled' });
  const binding = { status: 'ok', text: fs.readFileSync(path.join(partly.repo, '.github', 'toolkit-programme.json'), 'utf8') };
  github.updates = 'disabled';
  partly.cli = { ...partly.cli,
    securityReader: () => ({ ok: true, ...SETTINGS_ON, alerts: github.alerts, security_updates: github.updates, binding }),
    securityWriter: (slug, plan) => {
      github.writes.push(['security', slug, Object.keys(plan).filter(key => plan[key])]);
      if (plan.alerts) github.alerts = 'enabled';
      return Object.keys(plan).filter(key => plan[key]).map(setting => (setting === 'alerts' ? { setting, ok: true, reason: null } : { setting, ok: false, reason: 'gh-request-failed' }));
    },
  };
  assert.equal((await run(partly, ['setup'])).code, 0);
  const yes = await reply(partly, '1A');
  assert.doesNotMatch(yes.out, /Nothing was changed on GitHub/);
  assert.match(yes.out, /^\*\*Changed and read back:\*\*\n- Dependabot alerts, turned on$/m, 'the setting that read back on is named');
});

// M2 (probe B) and M3 (probe D): a Dependabot file the repository owns misses an ecosystem. It is the
// controller's, filed as its task, never the owner's by hand; the question names the filing.
test('a Dependabot file gap goes to the controller and is filed as its task, and the yes question says the yes files it', async t => {
  const ctx = fixture(t, { quiet: true, requiredChecks: ['plain-text'], commitFiles: { '.github/workflows/plain-text.yml': PLAIN_TEXT, '.github/dependabot.yml': DEPENDABOT, 'package.json': '{"name":"probe","version":"1.0.0"}\n' } });
  fakeGitHub(ctx);
  const issues = [];
  const { WeaknessTasks } = require(path.join(scripts, 'toolkit-governance-weakness.cjs'));
  ctx.cli = { ...ctx.cli, weaknessTasks: new WeaknessTasks({ request: (method, endpoint, input) => {
    if (method === 'GET') return { ok: true, value: issues.filter(issue => issue.state === 'open') };
    if (endpoint === `repos/${SLUG}/issues`) { issues.push({ number: 42, id: 4200, state: 'open', ...input }); return { ok: true, value: { number: 42, id: 4200 } }; }
    if (endpoint === `repos/${SLUG}/issues/1/sub_issues`) return { ok: true, value: {} };
    return { ok: false, reason: 'gh-request-failed' };
  } }) };
  const shown = await run(ctx, ['setup']);
  const gap = '.github/dependabot.yml has no "npm" entry for /';
  assert.ok(shown.out.includes(`\n- Your controller fixes this in a pull request: ${gap}. Filed as #42 under #1.\n`), shown.out);
  assert.doesNotMatch(shown.out, /change by hand: \.github\/dependabot\.yml/);
  const question = shown.out.split('\n').find(line => line.startsWith('   - **A. Yes (recommended):** Toolkit '));
  assert.ok(question && question.endsWith(` and ${summary.FILES_TASKS}, then reads each one back. Nothing else changes.`), `the question names the filing: ${question}`);
  // Shown after the summary filed it, so the question says it files only what is not filed yet (G2 of PR 1583, L2).
  assert.ok(question.includes('files each weakness listed for your controller that is not filed yet, once, as a task under the programme parent issue'), question);
  const yes = await reply(ctx, '1A');
  assert.equal(yes.code, 0, yes.err);
  assert.ok(yes.out.split('\n').includes(`- Your controller fixes this in a pull request: ${gap}. Already filed as #42, still open.`), yes.out);
  assert.doesNotMatch(yes.out, /by hand/);
  assert.deepEqual(issues.map(issue => issue.title), ['CI: Dependabot file .github/dependabot.yml misses a package ecosystem']);
});

test('the yes question names the filing only when there is a weakness for the controller', async t => {
  const ctx = governedSince(t);
  fakeGitHub(ctx);
  const shown = await run(ctx, ['setup']);
  assert.match(shown.out, /\*\*A\. Yes \(recommended\):\*\* Toolkit adds the "Toolkit: protected default branch" ruleset/);
  assert.ok(!shown.out.includes(summary.FILES_TASKS), 'nothing to file, so the question does not say it files');
});

// G-5 (SQAG final run on 3.212.0): with no settings drift left there was no yes, so the skippable
// required job "Quote Basis click budget" was handed to the controller but never filed. Red on main:
// the summary filed nothing and named no task.
const CI_FILES = { '.github/workflows/plain-text.yml': PLAIN_TEXT, '.github/workflows/ci.yml': CI_SKIPPABLE, '.github/dependabot.yml': DEPENDABOT };
// The programme parent's issues on GitHub, through the weakness filer's own request route: every
// request is kept, so a run that reads or files anything shows.
function issueTracker() {
  const issues = [], requests = [];
  const { WeaknessTasks } = require(path.join(scripts, 'toolkit-governance-weakness.cjs'));
  const tasks = new WeaknessTasks({ request: (method, endpoint, input) => {
    requests.push([method, endpoint]);
    if (method === 'GET' && endpoint.startsWith(`repos/${SLUG}/issues?state=open&`)) return { ok: true, value: issues.filter(issue => issue.state === 'open') };
    const parentOf = /^repos\/[^/]+\/[^/]+\/issues\/(\d+)\/parent$/.exec(endpoint);
    if (method === 'GET' && parentOf) {
      const issue = issues.find(entry => entry.number === Number(parentOf[1]));
      return issue?.parent ? { ok: true, value: { number: issue.parent } } : { ok: false, reason: 'not-visible' };
    }
    if (method === 'POST' && endpoint === `repos/${SLUG}/issues`) {
      const number = 41 + issues.length;
      issues.push({ number, id: number * 100, state: 'open', ...input });
      return { ok: true, value: { number, id: number * 100 } };
    }
    if (method === 'POST' && endpoint === `repos/${SLUG}/issues/1/sub_issues`) { issues.find(issue => issue.id === input.sub_issue_id).parent = 1; return { ok: true, value: {} }; }
    return { ok: false, reason: 'gh-request-failed' };
  } });
  return { issues, requests, tasks };
}
// A governed repository whose GitHub settings are all in step, with one skippable required job.
function noSettingsDrift(t) {
  const ctx = fixture(t, { quiet: true, requiredChecks: ['plain-text', 'validate'], commitFiles: CI_FILES });
  const github = fakeGitHub(ctx, { squash: false, checks: ['plain-text', 'validate'] });
  const tracker = issueTracker();
  ctx.cli = { ...ctx.cli, weaknessTasks: tracker.tasks };
  return { ctx, github, tracker };
}

test('with no settings drift, refresh governance files a skippable required job once as the controller\'s task, and a rerun names it without filing again', async t => {
  const { ctx, github, tracker } = noSettingsDrift(t);
  const shown = await run(ctx, ['refresh']);
  assert.equal(shown.code, 0, shown.err);
  assert.doesNotMatch(shown.out, /Question:/, 'no settings drift, so there is no yes to wait for');
  assert.equal(rowOf(shown.out, 'Branch protection and rulesets'), '| 1.5 | Branch protection and rulesets | Set up with governance, as the visibility allows | OUT OF DATE - On: 1 item; For your controller: 1 item, listed below | A. UPDATE | - |');
  assert.ok(shown.out.includes(`\n- Your controller fixes this in a pull request: ${CI_LINE}. Filed as #41 under #1.\n`), shown.out);
  assert.deepEqual(tracker.issues.map(issue => [issue.number, issue.parent, issue.title]), [[41, 1, 'CI: Required check "validate" can be skipped and still count as passed (.github/workflows/ci.yml)']]);
  assert.ok(tracker.issues[0].body.split('\n').includes('**File:** `.github/workflows/ci.yml`'), tracker.issues[0].body);
  assert.deepEqual(github.writes, [], 'no GitHub setting is written');
  askAgain(ctx);
  const again = await run(ctx, ['refresh']);
  assert.equal(again.code, 0, again.err);
  assert.ok(again.out.includes(`\n- Your controller fixes this in a pull request: ${CI_LINE}. Already filed as #41, still open.\n`), again.out);
  assert.equal(tracker.issues.length, 1, 'never filed twice');
  assert.deepEqual(tracker.requests.filter(([method]) => method === 'POST').map(([, endpoint]) => endpoint), [`repos/${SLUG}/issues`, `repos/${SLUG}/issues/1/sub_issues`], 'the rerun writes nothing');
});

test('status, check, a --json read and an answer file nothing; only the summary shown to the owner files', async t => {
  const { ctx, tracker } = noSettingsDrift(t);
  for (const argv of [['status'], ['check'], ['setup', '--json'], ['refresh', '--json']]) {
    await run(ctx, argv);
    assert.deepEqual(tracker.requests, [], `${argv.join(' ')} reads and files nothing`);
  }
  // The same weakness is filed by the run that shows it, so the reads above had it to file.
  assert.equal((await run(ctx, ['setup'])).code, 0);
  assert.equal(tracker.issues.length, 1, 'the summary shown files it');
  const before = tracker.requests.length;
  const answer = await reply(ctx, 'change store');
  assert.equal(answer.code, 0, answer.err);
  assert.match(answer.out, /Nothing changed here\.$/m);
  assert.equal(tracker.requests.length, before, 'an answer to the summary reads and files nothing more');
  // An answer that finds the summary changed shows it again as it stands: that showing names the task.
  ctx.cli = { ...ctx.cli, permissionsChecker: () => ({ checked: true, host: 'claude', missing: 3, stale: 0, update: 'node fixture-apply.cjs --apply' }) };
  const changed = await reply(ctx, 'task auto-merge on');
  assert.match(changed.out, /Here it is as it stands now:$/m);
  assert.ok(changed.out.includes(`\n- Your controller fixes this in a pull request: ${CI_LINE}. Already filed as #41, still open.\n`), changed.out);
  assert.equal(tracker.issues.length, 1, 'never filed twice');
});

// G2 of PR 1582 round 2, L8 (its probe E): where GitHub's security settings could not be read, the
// summary lists no Dependabot file gap and its question names no filing, so the yes files none either:
// an approval names every effect.
test('with the security settings unread, the yes files no Dependabot gap the question did not name', async t => {
  const ctx = fixture(t, { quiet: true, requiredChecks: ['plain-text'], commitFiles: { '.github/workflows/plain-text.yml': PLAIN_TEXT, '.github/dependabot.yml': DEPENDABOT, 'package.json': '{"name":"probe","version":"1.0.0"}\n' } });
  const github = fakeGitHub(ctx);
  const issues = [];
  const { WeaknessTasks } = require(path.join(scripts, 'toolkit-governance-weakness.cjs'));
  ctx.cli = { ...ctx.cli, securityReader: () => ({ ok: false, reason: 'forbidden' }), weaknessTasks: new WeaknessTasks({ request: (method, endpoint, input) => {
    if (method === 'GET' && /\/issues\?/.test(endpoint)) return { ok: true, value: issues.filter(issue => issue.state === 'open') };
    if (endpoint === `repos/${SLUG}/issues`) { issues.push({ number: 43, id: 4300, state: 'open', ...input }); return { ok: true, value: { number: 43, id: 4300 } }; }
    if (endpoint === `repos/${SLUG}/issues/1/sub_issues`) return { ok: true, value: {} };
    return { ok: false, reason: 'gh-request-failed' };
  } }) };
  const shown = await run(ctx, ['setup']);
  const question = shown.out.split('\n').find(line => line.startsWith('   - **A. Yes (recommended):** Toolkit '));
  assert.ok(question && !question.includes(summary.FILES_TASKS), `no filing named: ${question}`);
  const yes = await reply(ctx, '1A');
  assert.equal(yes.code, 2, 'not finished: the security settings are still to read');
  assert.match(yes.out, /the security settings could not be read back/);
  assert.ok(github.writes.length > 0, 'the yes still writes what it named');
  assert.deepEqual(issues, [], 'nothing filed that the question did not name');
  assert.doesNotMatch(yes.out, /dependabot\.yml has no/);
});

// G2 round 1 (PR 1690 M1): the repository's own ruleset also covers a branch pattern with GitHub's `**`
// syntax, and its name holds ". ". Both go into the reason of "Fix the drifted GitHub settings?"; the
// summary still shows, with the pattern as written and no bold.
for (const [name, include, rename] of [['default branch only', ['~DEFAULT_BRANCH'], null], ['a ** branch pattern and a name with ". "', ['~DEFAULT_BRANCH', 'refs/heads/releases/**/*'], 'Release. Rules']]) {
  test(`the drift fix question shows whatever the repository's own ruleset covers (${name})`, async t => {
    const { ctx } = ownRulesetGitHub(t, { requiredChecks: ['plain-text', 'validate'] });
    const read = ctx.cli.protectionReader;
    ctx.cli.protectionReader = (...args) => {
      const result = read(...args);
      return { ...result, rulesets: result.rulesets.map(entry => (entry.id === 7 ? { ...entry, ...(rename ? { name: rename } : {}), branches: { include, exclude: [] } } : entry)) };
    };
    const shown = await run(ctx, ['setup']);
    assert.equal(shown.code, 0, shown.err);
    assert.match(shown.out, /^\d\. \*\*Question: Fix the drifted GitHub settings\?\*\*$/m);
    if (rename) assert.match(shown.out, /^ {3}- \*\*A\. Yes \(recommended\):\*\* [^\n]*"Release\. Rules" \(it covers the default branch and releases\/\\\*\\\*\/\\\*\)/m);
  });
}

// G2 delta 1 (DM1, PROBE J): the default branch requires a check whose name holds a sentence break.
// The programme file update names it in the step and in the question's reason, quoted; the summary
// still shows, and its text passes the two-sentence rule.
for (const check of ['Quote Basis click budget', 'Build. Test', 'lint! then test.']) {
  test(`the summary with a programme file update shows whatever a required check is called (${check})`, async t => {
    const ctx = fixture(t, { quiet: true, minToolkit: '3.137.0', requiredChecks: [], commitFiles: { '.github/workflows/plain-text.yml': PLAIN_TEXT } });
    ctx.cli = { ...QUIET, protectionReader: protectedBy(check), switchTransport: { openProgrammeUpdate: () => null, publishProgrammeUpdate: () => { throw new Error('not expected'); }, publishSwitch: () => { throw new Error('not expected'); } } };
    const shown = await run(ctx, ['setup']);
    assert.equal(shown.code, 0, shown.err);
    assert.match(shown.out, /^1\. \*\*Question: Bring the programme file up to date\?\*\*$/m);
    assert.ok(shown.out.includes(`"${check}"`), 'the check name is quoted');
    assert.deepEqual(require(path.join(scripts, 'toolkit-owner-format.cjs')).ownerFormat.longLines(shown.out.split('\nAgents:')[0]), []);
  });
}
