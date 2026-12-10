'use strict';

// The governance summary (INT-TK421-1386): where governance is on, `toolkit governance` shows one top
// line, the owner's steps left with their commands in PowerShell blocks (Toolkit permissions first, then
// the GitHub App), and one settings table: What | Description | Status | Recommended | Other options, the
// owner's choices first. Changes are said in words. Red on the parent: it showed the old bank, a table of
// codes to answer (1.2=B), and listed the owner's own permission lines as raw commands.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { makeGoverned, recordMerged } = require('./toolkit-governed-fixture-support.cjs');

const scripts = path.join(__dirname, '..', 'scripts');
const { ToolkitGovernanceCli } = require(path.join(scripts, 'toolkit-governance.cjs'));
const governance = require(path.join(scripts, 'toolkit-governance-state.cjs'));
const gate = require(path.join(scripts, 'toolkit-governance-gate.cjs'));
const { BankTickets } = require(path.join(scripts, 'toolkit-governance-bank.cjs'));
const summary = require(path.join(scripts, 'toolkit-governance-summary.cjs'));
const journey = require(path.join(scripts, 'toolkit-governance-journey.cjs'));
const hostile = require('./support/hostile-inputs.cjs');
const governanceApp = require(path.join(scripts, 'toolkit-governance-app.cjs'));
const SESSION = 'session-card-1';
const SLUG = 'toolkit-test-fixture/card';

const RUNNING = require(path.join(scripts, 'toolkit-version.cjs')).readToolkitVersion();
// The release an update raises min_toolkit to: the newest release this copy's CHANGELOG says older copies
// must update to (toolkit-readers-first.cjs neededRelease), at or below RUNNING.
const NEEDED = require(path.join(scripts, 'toolkit-readers-first.cjs')).neededRelease(RUNNING);
// `minToolkit` defaults to none for the full summary (an older programme file) and to the running
// release where every part is in place; `commitFiles` makes the merged commit a real one holding them.
function fixture(t, { quiet = false, taskPrs = null, dependencyUpdates = null, minToolkit = quiet ? RUNNING : null, requiredChecks = ['validate'], commitFiles = null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-governance-summary-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  const repo = makeGoverned(path.join(root, 'card'), 'card', { home });
  const registryPath = path.join(home, '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json');
  const text = `${JSON.stringify({
    schema: 'toolkit.programme-binding.v2', repository: SLUG, governance: 'enabled',
    parents: [{ issue: 1, record_prefix: 'INT-FX', writer_prefix: 'FX' }],
    store: { kind: 'github', repository: 'toolkit-test-fixture/store', branch: 'main', path: 'state/' },
    required_checks: requiredChecks,
    ...(taskPrs ? { task_prs: taskPrs } : {}),
    ...(dependencyUpdates ? { dependency_updates: dependencyUpdates } : {}),
    ...(minToolkit ? { min_toolkit: minToolkit } : {}),
  }, null, 2)}\n`;
  fs.writeFileSync(path.join(repo, '.github', 'toolkit-programme.json'), text);
  let commit;
  if (commitFiles) {
    const git = args => require('node:child_process').execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', windowsHide: true }).trim();
    git(['init', '--quiet']);
    for (const [file, body] of Object.entries(commitFiles)) {
      fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
      fs.writeFileSync(path.join(repo, file), body);
    }
    git(['add', '--', ...Object.keys(commitFiles), '.github/toolkit-programme.json']);
    git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'merged']);
    commit = git(['rev-parse', 'HEAD']);
  }
  recordMerged(repo, { registryPath, text, ...(commit ? { commit } : {}) });
  const registryOptions = { registryPath, testOnly: true };
  new gate.SessionEpochs({ registryOptions }).start(SESSION, 'startup', governance.governanceState(repo, registryOptions).repository_id);
  if (!quiet) return { repo, registryOptions };
  // Nothing left to do: no instruction copies, permissions current, the App set up.
  const copy = fs.readFileSync(path.join(repo, 'AGENTS.md'), 'utf8');
  fs.rmSync(path.join(repo, 'AGENTS.md'));
  return { repo, registryOptions, cli: QUIET, copy };
}
const appFound = args => {
  const kind = /\/actions\/(variables|secrets)\?/.exec(args[0])[1];
  return { ok: true, value: { total_count: 1, [kind]: [{ name: kind === 'variables' ? governanceApp.APP.variable : governanceApp.APP.secret }] } };
};
const QUIET = Object.freeze({ permissionsChecker: () => ({ checked: true, host: 'claude', missing: 0, stale: 0 }), appReader: appFound });
const NO_APP = args => ({ ok: true, value: { total_count: 0, [/\/actions\/(variables|secrets)\?/.exec(args[0])[1]]: [] } });

async function run(ctx, argv, { interactive = false, answers = [] } = {}) {
  let out = ''; let err = '';
  const cli = new ToolkitGovernanceCli({
    stdout: { write: text => { out += text; return true; } }, stderr: { write: text => { err += text; return true; } },
    cwd: ctx.repo, interactive, registryOptions: ctx.registryOptions, ask: async () => answers.shift() ?? '',
    refresh: () => ({ refreshed: true }), hookReader: () => null, queueReader: () => null,
    permissionsChecker: () => ({ checked: true, host: 'claude', missing: 2, stale: 1, other: 12, review: 'Your lines:\n- `node "C:/own/thing.cjs" --go`', update: 'node fixture-apply.cjs --apply', remove: 'node fixture-apply.cjs --remove' }),
    environment: { TOOLKIT_HOST_SESSION: SESSION }, ...(ctx.cli || {}),
  });
  const code = await cli.main(argv);
  return { code, out, err };
}

// What the agent is told sits in one last line that starts with "Agents"; nothing for the agent sits elsewhere.
function agentsLast(out) {
  const paragraphs = out.trim().split(/\n\s*\n/);
  assert.match(paragraphs.at(-1), /^Agents: [^\n]+$/, 'the last paragraph is the one Agents line');
  for (const paragraph of paragraphs.slice(0, -1)) assert.doesNotMatch(paragraph, /^Agents:|AskUserQuestion|\{"questions"/m, 'no agent instruction outside it');
}
const tableOf = out => out.split('\n').filter(line => /^\| (?!What \||---)/.test(line));
const cellsOf = line => line.slice(2, -2).split(' | ');

test('the controller is no table row: a Next line under the table says takeover until a controller holds the parent document', async t => {
  const ctx = fixture(t, { quiet: true });
  const shown = async holder => {
    ctx.cli = { ...QUIET, parentHolder: () => { if (holder instanceof Error) throw holder; return holder; } };
    return (await run(ctx, ['setup'])).out;
  };
  const NEXT = /^\| [^\n]*\|\n\nNext: type controller takeover in a new chat\.$/m;
  // (No parent document at all takes setup's steps instead, which write it: the journey test's legacy row.)
  for (const holder of [{ holder: null }, { holder: 'toolkit-setup' }]) {
    const out = await shown(holder);
    assert.match(out, NEXT, String(holder));
    assert.equal(tableOf(out).find(line => line.startsWith('| Controller |')), undefined, String(holder));
  }
  assert.doesNotMatch(await shown({ holder: 'desk-controller-2' }), /Next: type controller takeover/);
  // A read that fails is never shown as "no controller", which could lead the owner to take over a working seat.
  assert.doesNotMatch(await shown(new Error('GitHub could not be read')), /controller takeover/);
});

test('a governed repository shows its steps left, Toolkit permissions first with the owner\'s own lines counted, never listed, then one table', async t => {
  const ctx = fixture(t);
  ctx.cli = { appReader: NO_APP };
  const shown = await run(ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err);
  const lines = shown.out.split('\n');
  assert.equal(lines[0], '**Governance: on, not ready: 4 steps left.**', 'an older programme file, the App and permissions, and the copies cleanup are all waiting for the owner');
  assert.equal(lines[1], 'Waiting for you: Programme file, Permissions, GitHub App and Toolkit instruction copies.', 'one short line says what waits');
  // The third step: that older programme file is offered its update, asked as the last question.
  assert.ok(lines.includes(`- **Programme file:** It is behind this Toolkit: one pull request sets min_toolkit to ${NEEDED}, so governance waits while a setup part is missing (the default branch's required checks could not be read, so only Toolkit's own are added). Answer question 1 below.`));
  assert.equal(lines.at(lines.findIndex(line => line.startsWith('Agents:')) - 2), '   - **B. No:** nothing is written, and Toolkit asks again next time.', 'the question is the last thing before the Agents line');
  const permissions = lines.findIndex(line => line.startsWith('- **Permissions (Claude Code, this computer):**'));
  const app = lines.findIndex(line => line.startsWith('- **GitHub App:**'));
  assert.ok(permissions > 0 && app > permissions, 'Permissions first, then the GitHub App');
  assert.equal(lines[permissions], '- **Permissions (Claude Code, this computer):** Lets agents run Toolkit\'s own commands without asking each time: it adds 2 Toolkit lines and updates 1 old one; your 12 own lines stay as they are. Run it in PowerShell; it shows the changes and waits for Enter.');
  const blocks = [...shown.out.matchAll(/^```powershell\n([\s\S]*?)\n```$/gm)].map(match => match[1]);
  assert.deepEqual(blocks, ['node fixture-apply.cjs --apply', `node "${path.join(scripts, 'toolkit-governance-app-setup.cjs')}" --repo ${SLUG} --store toolkit-test-fixture/store`]);
  assert.doesNotMatch(shown.out, /C:\/own\/thing|Your lines:/, 'the owner\'s own lines are never printed here');
  // Short bold-labelled bullets, no line of prose over two sentences (INT-TK421-1481).
  assert.deepEqual(require(path.join(scripts, 'toolkit-governance-journey.cjs')).ownerTextProblems(shown.out), []);
  assert.match(shown.out, /^Say done when you have run them\.$/m);
  assert.deepEqual(tableOf(shown.out), [
    '| Governance | Turns governance on | ON | A. CURRENT | B. OFF |',
    '| Auto-merge | PRs, merge trains, dependabot | OFF | A. CURRENT | B. ON |',
    '| Transport Store | To store evidence and data | ON - toolkit-test-fixture/store; not read just now | A. MANDATORY | B. Change Location |',
    '| Permissions | Update Claude Code permissions | OUT OF DATE - 2 to add, 1 old to update (this computer) | A. MANDATORY | - |',
    '| GitHub App | For repo automation | NOT SET UP | A. MANDATORY | - |',
    '| Branch protection and rulesets | Set up with governance, as the visibility allows | ON - per the programme file; not read just now | A. MANDATORY | - |',
    '| Security settings | Set up with governance, as the plan allows | ON - per the programme file; not read just now | A. MANDATORY | - |',
    "| Live lanes | Tasks worked at once | ON - 1 (Toolkit's default until a takeover makes the file here) | A. MANDATORY | B. Change |",
    '| Cloud workflows | Keep records in step from GitHub | ON - copied by setup; not read just now | A. MANDATORY | - |',
    '| Guards | Check every pull request and push | ON - copied by setup; not read just now | A. MANDATORY | - |',
    '| Toolkit instruction copies | Left by an older setup | OUT OF DATE - 1 file left; say clean up copies | A. MANDATORY | - |',
  ]);
  assert.match(shown.out, /^To change something later, say: turn off governance, task auto-merge on or off, or change store\.$/m);
  assert.doesNotMatch(shown.out, /Bank reference|1\.1=|explain 1\./, 'no bank codes');
  assert.match(shown.out.trim().split(/\n\s*\n/).at(-1), /^Agents: this line is for you alone\. .*When the owner says they have run them, run node "[^"]+toolkit-governance\.cjs" setup again and show its output\./);
  agentsLast(shown.out);
  const epoch = new gate.SessionEpochs({ registryOptions: ctx.registryOptions }).get(SESSION);
  const pending = new BankTickets({ registryOptions: ctx.registryOptions }).pendingFor(SESSION, epoch);
  assert.deepEqual(Object.keys(pending).sort(), ['at', 'bank_reference', 'epoch', 'repository_id', 'repository_mark', 'root', 'shown_parts'], 'a change in words can answer it');
  assert.ok(Object.values(pending.shown_parts).every(value => /^[0-9a-f]{12}$/.test(value)), 'what was shown is kept as short hashes, never as text');
});

test('with every part in place the summary says on and ready, with no command and no step', async t => {
  const ctx = fixture(t, { quiet: true, taskPrs: { auto_merge: 'after-gates' }, dependencyUpdates: { auto_merge: 'patch-minor', github_actions: 'owner' } });
  const { out } = await run(ctx, ['setup']);
  assert.equal(out.split('\n')[0], '**Governance: on and ready.**');
  assert.doesNotMatch(out, /```|Say done/);
  const table = tableOf(out);
  assert.ok(table.includes('| Auto-merge | PRs, merge trains, dependabot | ON | A. CURRENT | B. OFF |'), 'no merge_train key means trains on');
  assert.ok(table.includes('| Permissions | Update Claude Code permissions | UPDATED | A. MANDATORY | - |'));
  assert.ok(table.includes('| GitHub App | For repo automation | ON | A. MANDATORY | - |'));
  // A part in place that needs nothing has no row: no copies, parent or checks row (the workflow files
  // are not read in this run, so those rows show what Toolkit's records hold, never as read).
  assert.ok(!table.some(line => /^\| (Toolkit instruction copies|Parent issue|Required checks) \|/.test(line)), table.join('\n'));
  assert.ok(table.includes('| Cloud workflows | Keep records in step from GitHub | ON - copied by setup; not read just now | A. MANDATORY | - |'), table.join('\n'));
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
    assert.ok(tableOf(out).some(line => line.startsWith(`| Auto-merge | PRs, merge trains, dependabot | ${item.status} |`)), `${item.name}: ${tableOf(out).join('\n')}`);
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
// A governed repository with every Toolkit copy merged (their text is not read here, only that they are
// there), so its Cloud workflows and Guards rows are on.
const COPIES_MERGED = (() => {
  const copied = require(path.join(scripts, 'toolkit-cloud-workflows-copied.cjs'));
  const files = ['.github/workflows/toolkit-programme-sweep.yml', '.github/workflows/toolkit-programme-sweep-gate.yml', copied.SWEEP_WORKFLOW,
    require(path.join(scripts, 'toolkit-governance-security.cjs')).WORKFLOW_REL, copied.COPIED_FILES['personal-data-guard'][0]];
  return Object.fromEntries(files.map(file => [file, 'name: Toolkit copy\n']));
})();
const PLAIN_TEXT = 'name: plain-text\non: [pull_request]\njobs:\n  plain-text:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ok\n';
const RULESET_CHECK = 'Quote Basis click budget';
const protectedBy = (...contexts) => () => ({ ok: true, default_branch: 'main', repository: {}, rules: [{ type: 'required_status_checks', parameters: { required_status_checks: contexts.map(context => ({ context, integration_id: 15368 })) } }], classic: null, toolkit_ruleset: null });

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
  assert.equal(ready.out.split('\n')[0], '**Governance: on and ready.**');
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

// The controller's step when its turn-end check says the programme file is behind (toolkit-owed-check-hook.cjs
// programmeBehind): programme-update prepares the update with no question, since it holds only what
// Toolkit derives, moving min_toolkit up to the newest release older copies must update to wherever it is
// below it (the one rule the setup summary and the turn-end check share too); an open one is named, a
// file in step and an unanswered auto-merge write nothing. Red on the base: the command does not exist (usage, exit 2).
// What programme-update says about how a programme file update that only raises min_toolkit lands.
const RAISE_LANDS = 'It only raises min_toolkit, so with task auto-merge on it lands once its checks pass, with one notice to the owner after and no merge card; with it off, the owner merges it with the merge card.';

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
  assert.ok(raised.out.trim().endsWith(`and changes nothing else. ${RAISE_LANDS}`), raised.out);
  // Already open: named, nothing more.
  const open = fixture(t, { quiet: true, taskPrs: { auto_merge: 'after-gates' } });
  const none = [];
  open.cli = { ...QUIET, protectionReader: protectedBy('validate'), switchTransport: { ...transport(none), openProgrammeUpdate: () => ({ number: 40, url: `https://github.com/${SLUG}/pull/40` }) } };
  const waiting = await run(open, ['programme-update']);
  assert.equal(waiting.code, 0, waiting.err);
  assert.match(waiting.out, /^A programme file update is already open: https:\/\/github\.com\/toolkit-test-fixture\/card\/pull\/40\. Nothing else was prepared/m);
  assert.match(waiting.out, /Nothing else was prepared\. With task auto-merge on, an update that only raises min_toolkit lands once its checks pass, with one notice to the owner after; any other goes to the owner's merge card\.$/m);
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
  assert.equal(plain.out.trim(), `Brought the open update ${open.url} up to this Toolkit: it sets min_toolkit to ${NEEDED} (now 3.208.0), and changes nothing else. ${RAISE_LANDS}`);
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

test('the update keeps the repository\'s own checks, moves min_toolkit up to the needed release (the running one with no flagged release) whenever it is behind, and keeps the file\'s own layout', () => {
  const binding = { schema: 'toolkit.programme-binding.v2', repository: SLUG, governance: 'enabled', required_checks: ['own-z', 'own-a'], min_toolkit: '3.137.0' };
  const update = summary.programmeUpdate({ binding, running: '3.202.0', branchChecks: ['own-a', 'branch'], ownChecks: ['plain-text'] });
  assert.deepEqual(update, { min_toolkit: { from: '3.137.0', to: '3.202.0' }, required_checks: ['own-z', 'own-a', 'branch', 'plain-text'], added: ['branch', 'plain-text'], branchUnread: false });
  assert.equal(summary.programmeUpdate({ binding: { ...binding, min_toolkit: '3.202.0', required_checks: ['branch', 'plain-text'] }, running: '3.202.0', branchChecks: ['branch'], ownChecks: ['plain-text'] }), null, 'in step: nothing offered');
  assert.deepEqual(summary.programmeUpdate({ binding: { ...binding, min_toolkit: '3.199.0' }, running: '3.202.0', branchChecks: null, ownChecks: [] })?.min_toolkit, { from: '3.199.0', to: '3.202.0' }, 'at the hold already but behind: moved up to this release');
  assert.equal(summary.programmeUpdate({ binding: { ...binding, min_toolkit: '3.203.0' }, running: '3.202.0', branchChecks: null, ownChecks: [] }), null, 'newer than this release: never moved down');
  const unread = summary.programmeUpdate({ binding: { ...binding, min_toolkit: undefined }, running: '3.202.0', branchChecks: null, ownChecks: ['plain-text'], keyReadable: false });
  assert.deepEqual(unread, { min_toolkit: null, required_checks: ['own-z', 'own-a', 'plain-text'], added: ['plain-text'], branchUnread: true }, 'no min_toolkit added while pinned sweep copies might not read it');
  assert.equal(summary.programmeUpdate({ binding: { ...binding, governance: 'disabled' }, running: '3.202.0' }), null);
  // Layout: CRLF line ends and four-space indent stay; only the two values change.
  const text = JSON.stringify(binding, null, 4).replace(/\n/g, '\r\n') + '\r\n';
  const written = summary.programmeUpdateText(text, binding, update);
  assert.deepEqual(JSON.parse(written), { ...binding, min_toolkit: '3.202.0', required_checks: ['own-z', 'own-a', 'branch', 'plain-text'] });
  assert.equal(written.replace('"3.202.0"', '"3.137.0"').replace(/"required_checks": \[[^\]]*\]/, 'X'), text.replace(/"required_checks": \[[^\]]*\]/, 'X'));
  // Default-branch checks: rulesets and classic protection; none on a plan without protection; unknown otherwise.
  assert.deepEqual(summary.branchRequiredChecks({ ok: true, rules: [{ type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'b' }] } }, { type: 'pull_request' }], classic: { checks: [{ context: 'a' }, { context: 'b' }] } }), ['a', 'b']);
  assert.deepEqual(summary.branchRequiredChecks({ ok: false, reason: 'plan-has-no-protection' }), []);
  assert.equal(summary.branchRequiredChecks({ ok: false, reason: 'forbidden' }), null);
  assert.equal(summary.branchRequiredChecks(null), null);
});

// #1546 row 32 (owner decisions INT-TK421-1542, 1549; G0 plan g0-1546-mintoolkit matrix R1 to R12):
// min_toolkit moves only up to the newest release whose CHANGELOG entry says older copies must update,
// never past the running release and never down; a release without that section opens no update. F is
// the flagged release, the two after it are plain. Red on the base: every row behind the running
// release moved to it (R2, R12 and R7 wanted the running release).
test('the update raises min_toolkit only to the newest release older copies must update to (R1 to R12)', () => {
  const readers = require(path.join(scripts, 'toolkit-readers-first.cjs'));
  const entry = (version, flagged) => `## ${version}\n\n### Fixed\n\n- **Fix ${version}:** words.\n${flagged ? '\n### Older copies must update\n\n- **Governed repositories raise min_toolkit to this release:** it adds the finding code `X_CODE`.\n' : ''}\n`;
  const CHANGELOG = `# Changelog\n\n${entry('3.250.2', false)}${entry('3.250.1', false)}${entry('3.250.0', true)}${entry('3.249.0', false)}`;
  const PLAIN = `# Changelog\n\n${entry('3.250.2', false)}${entry('3.250.1', false)}`;
  const binding = { schema: 'toolkit.programme-binding.v2', governance: 'enabled', required_checks: ['validate'], task_prs: { auto_merge: 'off' }, dependency_updates: { auto_merge: 'off', github_actions: 'owner' } };
  const raise = (minToolkit, running, { changelogText = CHANGELOG, keyReadable = true, branchChecks = null } = {}) => summary.programmeUpdate({
    binding: { ...binding, ...(minToolkit === undefined ? {} : { min_toolkit: minToolkit }) }, running, branchChecks, ownChecks: [], keyReadable,
    needed: readers.neededRelease(running, { changelogText }),
  });
  const ROWS = [
    // [row, min_toolkit, running, options, expected min_toolkit change (null: no update at all)]
    ['R1 below the flagged release', '3.249.0', '3.250.2', {}, { from: '3.249.0', to: '3.250.0' }],
    ['R2 at the flagged release, plain releases since', '3.250.0', '3.250.2', {}, null],
    ['R2 between the flagged and the running release', '3.250.1', '3.250.2', {}, null],
    ['R3 at the running release', '3.250.2', '3.250.2', {}, null],
    ['R4 above the running release', '3.251.0', '3.250.2', {}, null],
    ['R5 no release flagged: the running release, as before', '3.249.0', '3.250.2', { changelogText: PLAIN }, { from: '3.249.0', to: '3.250.2' }],
    ['R6 the CHANGELOG cannot be read: the running release, as before', '3.249.0', '3.250.2', { changelogText: null }, { from: '3.249.0', to: '3.250.2' }],
    ['R7 no min_toolkit, the key readable: set to the flagged release', undefined, '3.250.2', {}, { from: null, to: '3.250.0' }],
    ['R8 no min_toolkit, the key not readable: nothing', undefined, '3.250.2', { keyReadable: false }, null],
    ['R12 at the flagged release, run from it', '3.250.0', '3.250.0', {}, null],
    ['R12 at the flagged release, one plain release on', '3.250.0', '3.250.1', {}, null],
    ['R12 a flagged release newer than the running one is never the target', '3.248.0', '3.249.0', {}, { from: '3.248.0', to: '3.249.0' }],
  ];
  for (const [row, minToolkit, running, options, expected] of ROWS) {
    const update = raise(minToolkit, running, options);
    assert.deepEqual(expected === null ? update : update?.min_toolkit, expected, row);
  }
  // R11: in step on min_toolkit, behind on a required check: the update holds the check alone.
  assert.deepEqual(raise('3.250.0', '3.250.2', { branchChecks: ['validate', 'build'] }), { min_toolkit: null, required_checks: ['validate', 'build'], added: ['build'], branchUnread: false }, 'R11');
  // A target the caller read that is not a release at or below the running one gives the running release.
  for (const needed of ['3.251.0', 'not-a-version', null]) {
    assert.deepEqual(summary.programmeUpdate({ binding: { ...binding, min_toolkit: '3.249.0' }, running: '3.250.2', needed })?.min_toolkit, { from: '3.249.0', to: '3.250.2' }, String(needed));
  }
  // Read from this copy's own CHANGELOG when no target is given: a file at the newest flagged release is in
  // step, one below it moves to it (never to the running release while a plain release came after it).
  const realNeeded = readers.neededRelease(RUNNING);
  assert.equal(summary.programmeUpdate({ binding: { ...binding, min_toolkit: realNeeded }, running: RUNNING }), null, `at ${realNeeded} under ${RUNNING}`);
  assert.deepEqual(summary.programmeUpdate({ binding: { ...binding, min_toolkit: '3.208.0' }, running: RUNNING })?.min_toolkit, { from: '3.208.0', to: realNeeded });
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
  const rowOf = (files, name) => tableOf(summary.renderSummary({ ...facts, files: new Set(files) })).find(line => line.startsWith(`| ${name} |`));
  assert.equal(rowOf(WORKFLOWS, 'Cloud workflows'), '| Cloud workflows | Keep records in step from GitHub | 3 OF 4 ON - Missing: personal data sweep | A. MANDATORY | - |');
  assert.equal(rowOf(WORKFLOWS, 'Guards'), '| Guards | Check every pull request and push | NOT SET UP - Missing: plain-text check and personal data guard | A. MANDATORY | - |');
  assert.equal(rowOf([...WORKFLOWS, copied.COPIED_FILES['personal-data-guard'][0]], 'Guards'), '| Guards | Check every pull request and push | 1 OF 2 ON - Missing: plain-text check | A. MANDATORY | - |');
  assert.equal(rowOf([...WORKFLOWS, copied.SWEEP_WORKFLOW, copied.COPIED_FILES['personal-data-guard'][0], '.github/workflows/plain-text.yml'], 'Guards'), '| Guards | Check every pull request and push | ON | A. MANDATORY | - |', 'every part on: an ON row');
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
  const CLOUD_ON = '| Cloud workflows | Keep records in step from GitHub | ON | A. MANDATORY | - |';
  const GUARDS_ON = '| Guards | Check every pull request and push | ON | A. MANDATORY | - |';
  for (const [name, files, branch, want] of [
    ['every copy in place', [...WORKFLOWS, copied.SWEEP_WORKFLOW, ...GUARDS], 'main', [CLOUD_ON, GUARDS_ON]],
    ['every copy a non-main default branch needs (no sweep or gate there)', [WORKFLOWS[2], copied.SWEEP_WORKFLOW, ...GUARDS], 'trunk', [CLOUD_ON, GUARDS_ON]],
    ['the guards only', [...WORKFLOWS, ...GUARDS], 'main', ['| Cloud workflows | Keep records in step from GitHub | 3 OF 4 ON - Missing: personal data sweep | A. MANDATORY | - |', GUARDS_ON]],
    ['the cloud workflows only', [...WORKFLOWS, copied.SWEEP_WORKFLOW], 'main', [CLOUD_ON, '| Guards | Check every pull request and push | NOT SET UP - Missing: plain-text check and personal data guard | A. MANDATORY | - |']],
  ]) {
    const result = summary.summaryRows({ ...facts, defaultBranch: branch, files: new Set(files) });
    const table = tableOf(summary.renderSummary({ ...facts, defaultBranch: branch, files: new Set(files) }));
    assert.deepEqual(table.filter(line => line.startsWith('| Cloud workflows |') || line.startsWith('| Guards |')), want, name);
    const on = want.filter(line => line.includes(' | ON | ')).map(line => line.split(' | ')[0].slice(2));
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
    files: new Set(ALL), permissions: { checked: true, app: 'Claude Code', missing: 0, stale: 0 }, app: { variable: 'found', secret: 'found' }, appCommand: 'x', copies: null, stale: null, controller: { holder: 'ctl' } };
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
    ['GitHub Free', { finish: { on: ['the free dependency and security settings'], unavailable: ['the no-force-push ruleset', 'default-branch protection'], held: [] } }],
    ['copies left', { copies: { files: 2 } }],
    ['DONE WHEN rows to convert', { doneWhen: { pages: [4], missing: [] }, controller: { holder: null } }],
    ['DONE WHEN rows under a controller', { doneWhen: { pages: [4], missing: [5] } }],
  ];
  const WHY = /not read just now|^NOT AVAILABLE\b|your controller/;
  for (const [why, change] of SHAPES) {
    const facts = { ...base, ...change };
    const result = summary.summaryRows(facts);
    for (const [name, , cell, recommended] of result.rows) {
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
    "The personal data guard is missing on the default branch. Your agent opens Toolkit's refresh pull request, which adds it; merge it, then say toolkit governance. The plain-text check is missing on the default branch. Your agent runs Toolkit's plain-text installer on a branch (install-plain-text-check.cjs --workflow, in the secure-ci-cd skill), which adds it with any settings and starting baseline it lacks, and opens its pull request; merge it, then say toolkit governance.",
  ]);
  // The refresh is named only where it adds the check: its settings name a baseline that is there
  // (plainTextReady, the refresh's own rule). G2 round 2: the two default file names alone named the
  // refresh for settings pointing at a missing baseline, where the refresh adds nothing.
  assert.deepEqual(steps({ files: OLD_TOOLKIT, plainTextReady: true })[1],
    "The plain-text check and personal data guard are missing on the default branch. Your agent opens Toolkit's refresh pull request, which adds them; merge it, then say toolkit governance.");
  assert.match(steps({ files: new Set([...OLD_TOOLKIT, '.github/plain-text.json', '.github/plain-text-baseline.json']), plainTextReady: false })[1], /The plain-text check is missing on the default branch. Your agent runs Toolkit's plain-text installer/);
  assert.deepEqual(steps({ files: new Set(ALL.filter(file => !file.endsWith('plain-text.yml'))) }), [
    "The plain-text check is missing on the default branch. Your agent runs Toolkit's plain-text installer on a branch (install-plain-text-check.cjs --workflow, in the secure-ci-cd skill), which adds it with any settings and starting baseline it lacks, and opens its pull request; merge it, then say toolkit governance.",
  ]);
  assert.deepEqual(steps({ files: OLD_TOOLKIT, update: { refresh: { url: 'https://github.com/example-owner/app/pull/7', checks: [] } } })[0],
    "The personal data sweep is missing on the default branch. Toolkit's refresh pull request https://github.com/example-owner/app/pull/7 adds it: its checks run first, then Toolkit's merge card asks you here.");
});

// The toolkit-uat-v4 values of 27 Nov: private on GitHub Free, the finish wrote what GitHub offers there,
// the guards and cloud workflows merged.
test('the summary after a GitHub Free finish says what is on and what GitHub Free does not offer', () => {
  const files = new Set(['.github/workflows/toolkit-programme-sweep.yml', '.github/workflows/toolkit-programme-sweep-gate.yml',
    require(path.join(scripts, 'toolkit-cloud-workflows-copied.cjs')).SWEEP_WORKFLOW, require(path.join(scripts, 'toolkit-governance-security.cjs')).WORKFLOW_REL,
    '.github/workflows/plain-text.yml', require(path.join(scripts, 'toolkit-cloud-workflows-copied.cjs')).COPIED_FILES['personal-data-guard'][0]]);
  const facts = {
    repository: 'example-owner/toolkit-uat-v4', defaultBranch: 'main', store: { repository: 'example-owner/TRANSPORT-toolkit-uat-v4', state: 'usable' }, parents: [1],
    task: { auto_merge: 'after-gates', merge_train: 'on' }, requiredChecks: ['plain-text', 'personal-data'],
    finish: { on: ['the free dependency and security settings'], unavailable: ['the no-force-push ruleset', 'default-branch protection'], held: [] }, drift: null,
    files, permissions: { checked: true, app: 'Claude Code', missing: 0, stale: 0 }, app: { variable: 'found', secret: 'found' }, appCommand: 'x', copies: null, stale: null,
    controller: { holder: null },
  };
  const text = summary.renderSummary(facts);
  assert.equal(text.split('\n')[0], '**Governance: on and ready.**');
  // The owner's five rows word for word (INT-TK421-1511), then the settings rows; nothing else needs a row.
  assert.deepEqual(tableOf(text), [
    '| Governance | Turns governance on | ON | A. CURRENT | B. OFF |',
    '| Auto-merge | PRs, merge trains, dependabot | ON | A. CURRENT | B. OFF |',
    '| Transport Store | To store evidence and data | ON - example-owner/TRANSPORT-toolkit-uat-v4 | A. MANDATORY | B. Change Location |',
    '| Permissions | Update Claude Code permissions | UPDATED | A. MANDATORY | - |',
    '| GitHub App | For repo automation | ON | A. MANDATORY | - |',
    // GitHub's settings were not read in this summary: the rows are the turn-on record, said as such.
    '| Branch protection and rulesets | Set up with governance, as the visibility allows | NOT AVAILABLE - GitHub Free (private): local guards stand in, per the turn-on record; not read just now | A. MANDATORY | - |',
    '| Security settings | Set up with governance, as the plan allows | ON - per the turn-on record; not read just now | A. MANDATORY | - |',
    // Every copy is in place at the merged commit, so these show as on.
    '| Cloud workflows | Keep records in step from GitHub | ON | A. MANDATORY | - |',
    '| Guards | Check every pull request and push | ON | A. MANDATORY | - |',
  ]);
  assert.equal(text.split('\n').find(line => line.startsWith('| What |')), summary.TABLE_HEADER);
  assert.equal(summary.TABLE_HEADER, '| What | Description | Status | Recommended | Other options |');
  // Live lanes, where this run read them: one MANDATORY row the owner may change.
  assert.ok(tableOf(summary.renderSummary({ ...facts, liveLanes: 1 })).includes('| Live lanes | Tasks worked at once | ON - 1 | A. MANDATORY | B. Change |'));
  // No lane cap (INT-TK421-1673): the row says so. Red on cac1ca1: no row at all for a word.
  assert.ok(tableOf(summary.renderSummary({ ...facts, liveLanes: 'uncapped' })).includes('| Live lanes | Tasks worked at once | ON - no cap | A. MANDATORY | B. Change |'));
  // Held: the top line says what waits; a store that cannot be used is a step; an unread App is never missing.
  const held = summary.renderSummary({ ...facts, store: { repository: 'example-owner/TRANSPORT-toolkit-uat-v4', state: 'not-private' }, app: { variable: 'unverified', secret: 'found' } }, { held: true });
  assert.equal(held.split('\n')[0], '**Governance: on, not ready: 1 step left.** Programme records, gate records and task auto-merge are held until then.');
  assert.match(held, /^- \*\*Transport Store:\*\* example-owner\/TRANSPORT-toolkit-uat-v4 is not private: make it private again on GitHub/m);
  assert.ok(tableOf(held).includes('| GitHub App | For repo automation | ON - per the programme file; not read just now | A. MANDATORY | - |'), tableOf(held).join('\n'));
  assert.ok(tableOf(held).includes('| Transport Store | To store evidence and data | NOT SET UP - example-owner/TRANSPORT-toolkit-uat-v4 is not private | A. MANDATORY | B. Change Location |'), tableOf(held).join('\n'));
  assert.ok(held.split('\n').includes('Waiting for you: Transport Store.'), 'the one line names the store as the thing that waits');
  // Missing workflow files are named.
  const missing = new Set([...files].filter(file => !file.endsWith('plain-text.yml')));
  assert.ok(tableOf(summary.renderSummary({ ...facts, files: missing })).includes('| Guards | Check every pull request and push | 1 OF 2 ON - Missing: plain-text check | A. MANDATORY | - |'));
  // One command to run is "it", never "them" (owner UAT, 28 November 2026).
  const one = summary.renderSummary({ ...facts, app: { variable: 'missing', secret: 'missing' } });
  assert.equal([...one.matchAll(/^```powershell$/gm)].length, 1);
  assert.match(one, /^Say done when you have run it\.$/m);
  assert.doesNotMatch(one, /run them/);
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

const tickets = ctx => new BankTickets({ registryOptions: ctx.registryOptions });
const epochOf = ctx => new gate.SessionEpochs({ registryOptions: ctx.registryOptions }).get(SESSION);
async function reply(ctx, answer) {
  const shown = tickets(ctx).pendingFor(SESSION, epochOf(ctx));
  assert.ok(shown, 'the summary waits for a change in words');
  const ticket = tickets(ctx).issue(SESSION, epochOf(ctx));
  return run(ctx, ['setup', '--answers', `${shown.bank_reference}: ${answer}`, '--ticket', ticket]);
}

test('a change in words is one pull request; a reply that is not one gets one line and the same summary stays open', async t => {
  const ctx = fixture(t, { quiet: true, taskPrs: { auto_merge: 'off', merge_train: 'off' }, dependencyUpdates: { auto_merge: 'off', github_actions: 'owner' } });
  const calls = [];
  ctx.cli = { ...QUIET, switchTransport: { publishSwitch: (...args) => { calls.push(args); return { number: 12, url: `https://github.com/${SLUG}/pull/12`, head: 'a'.repeat(40) }; } } };
  await run(ctx, ['setup']);
  const unclear = await reply(ctx, 'yes please');
  assert.equal(unclear.code, 0, unclear.err);
  assert.match(unclear.out, /^This was not read as a change: "yes please"\. Say turn off governance, task auto-merge on or off, or change store\. Nothing was written\.$/m);
  assert.match(unclear.out, /^To change something, say turn off governance, task auto-merge on, task auto-merge off or change store\.$/m);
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
  assert.match(store.out, /^A new evidence store is set up with the controller: say change store in your controller chat, and it sets up the new store with you\. Nothing changed here\.$/m);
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
  assert.equal(result.out.split('**Governance: on and ready.**').length, 2, 'shown once');
  assert.match(result.out, /^This was not read as a change: "maybe"\..* Nothing was written\. To change something, say/m);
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
    const good = cache.readBindingCache(governance.readIdentity(ctx.repo), stateDir);
    let reads = 0;
    ctx.cli = { refresh: (cwd, budget) => { reads += 1; cache.writeCache(stateDir, { ...good, refresh_error: error }); return { refreshed: false, error, budget, ...(error === 'shell-setting-refused' ? { refused_key: 'http.<url>.proxy', refused_more: 2 } : {}) }; } };
    const shown = await run(ctx, ['setup']);
    assert.equal(reads, 2, 'one more read after the failed one');
    assert.equal(shown.code, 1, error);
    assert.doesNotMatch(shown.out, /^\| |Governance: on/m, 'no summary from an unread binding');
    if (lasting) assert.match(shown.out, /^Toolkit governance could not be shown because the settings merged for this repository could not be read: .*this does not clear on its own: fix that, then type toolkit governance again\.$/m, error);
    if (error === 'shell-setting-refused') assert.ok(shown.out.includes('could not be read: a Git setting this shell sets for every git command is not one Toolkit accepts for reading the merged settings: `http.<url>.proxy` (and 2 more). Credential helper, username, useHttpPath and interactive settings, HTTP sign-in and timing settings, safe.directory and HTTP settings for other websites (but not their proxy, sslVerify or curloptResolve) are accepted; URL rewrites, other credential settings, and proxy, TLS and redirect settings for this repository\'s address, are not. Nothing changed'), 'the bank names the refused key');
    if (!lasting) assert.match(shown.out, /^Toolkit governance could not be shown because GitHub could not be read just now.*Nothing changed; type toolkit governance again in a moment\.$/m, error);
    assert.match(shown.out, /Run no other governance command, and never show a status or check in place of it\./);
    agentsLast(shown.out);
    const answered = await run(ctx, ['setup', '--answers', 'ABCD-EFGH-JKMN-PQRS: turn off governance', '--ticket', 'a'.repeat(32)]);
    assert.equal(answered.code, 1);
    assert.match(answered.out, /^Nothing changed, and this answer was not used: GitHub could not be read just now/m);
  }
});

// ---- the GitHub settings in an already-governed repository ------------------------------------------
// The SQAG shape of 28 Nov: governed long before this Toolkit (no finish record), an active ruleset
// requiring the check, and the repository allowing squash and rebase merges. Red on main: both rows said
// "Not checked here yet" and nothing offered the fix.
const { protectionRulesetBody } = require(path.join(scripts, 'toolkit-governance-protection.cjs'));
const NO_FORCE_PUSH = Object.freeze({ id: 5, name: 'protect all branches', target: 'branch', enforcement: 'active', bypass_actors: [], conditions: { ref_name: { include: ['~ALL'], exclude: [] } }, rules: [{ type: 'non_fast_forward' }] });
const DEPENDABOT = 'version: 2\nupdates:\n  - package-ecosystem: "github-actions"\n    directory: "/"\n    schedule:\n      interval: "weekly"\n';
const SETTINGS_ON = Object.freeze({ visibility: 'public', allow_auto_merge: true, delete_branch_on_merge: 'enabled', alerts: 'enabled', security_updates: 'enabled', secret_scanning: 'enabled', push_protection: 'enabled', code_scanning: 'enabled', private_reporting: 'enabled', advanced_codeql: null });

// One GitHub repository the readers and writers share, so a write shows in the next read. `checks` are
// the checks protect-main requires.
function fakeGitHub(ctx, { squash = true, alerts = 'enabled', unreadable = null, noForcePush = true, checks = ['plain-text'] } = {}) {
  const github = { merge: { allow_merge_commit: true, allow_squash_merge: squash, allow_rebase_merge: squash }, own: null, rulesets: noForcePush ? [NO_FORCE_PUSH] : [], alerts, writes: [] };
  const binding = { status: 'ok', text: fs.readFileSync(path.join(ctx.repo, '.github', 'toolkit-programme.json'), 'utf8') };
  // protect-main: pull requests and the check, pinned and up to date; it says nothing on merge methods.
  const rules = () => [
    { type: 'pull_request', ruleset_id: 7, parameters: { required_approving_review_count: 0 } },
    { type: 'required_status_checks', ruleset_id: 7, parameters: { strict_required_status_checks_policy: true, required_status_checks: checks.map(context => ({ context, integration_id: 15368 })) } },
    ...(github.own ? github.own.rules.map(rule => ({ ...rule, ruleset_id: 99 })) : []),
  ];
  const failed = () => ({ ok: false, reason: unreadable });
  ctx.cli = {
    ...QUIET,
    rulesetReader: () => (unreadable ? failed() : { ok: true, rulesets: github.rulesets }),
    protectionReader: () => (unreadable ? failed() : { ok: true, default_branch: 'main', repository: github.merge, rules: rules(), classic: null, toolkit_ruleset: github.own ? { id: 99 } : null }),
    securityReader: () => (unreadable ? failed() : { ok: true, ...SETTINGS_ON, alerts: github.alerts, binding }),
    rulesetCreator: slug => { github.writes.push(['no-force-push ruleset', slug]); return { ok: false, reason: 'not-expected' }; },
    protectionWriter: (slug, checks, existing) => { github.writes.push(['protection ruleset', slug, checks, existing]); github.own = protectionRulesetBody(checks); return { ok: true, id: 99 }; },
    securityWriter: (slug, plan) => {
      github.writes.push(['security', slug, Object.keys(plan).filter(key => plan[key])]);
      if (plan.alerts) github.alerts = 'enabled';
      return Object.keys(plan).filter(key => plan[key]).map(setting => ({ setting, ok: true, reason: null }));
    },
    securityFileWriter: (root, files) => { github.writes.push(['files', files]); return []; },
  };
  return github;
}
const governedSince = t => fixture(t, { quiet: true, requiredChecks: ['plain-text'], commitFiles: { ...COPIES_MERGED, '.github/workflows/plain-text.yml': PLAIN_TEXT, '.github/dependabot.yml': DEPENDABOT } });
const rowOf = (out, part) => tableOf(out).find(line => line.startsWith(`| ${part} |`));

test('an already-governed repository with squash and rebase allowed beside an active ruleset shows the drift and offers one yes; a no writes nothing, a yes fixes it the way a turn-on does', async t => {
  const ctx = governedSince(t);
  const github = fakeGitHub(ctx);
  const shown = await run(ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err);
  assert.equal(rowOf(shown.out, 'Branch protection and rulesets'), '| Branch protection and rulesets | Set up with governance, as the visibility allows | OUT OF DATE - On: 1 item; Drift: 1 item, listed below | A. MANDATORY | - |');
  assert.ok(shown.out.includes('\n**Branch protection and rulesets:**\n- On: the no-force-push ruleset\n- Drift: main allows merge, squash, rebase (repository settings); only merge commits are allowed\n'), shown.out);
  assert.equal(rowOf(shown.out, 'Security settings'), '| Security settings | Set up with governance, as the plan allows | ON | A. MANDATORY | - |');
  assert.doesNotMatch(shown.out, /\*\*Security settings:\*\*/, 'nothing to list for a part that is all on');
  assert.equal(shown.out.split('\n')[0], '**Governance: on, not ready: 1 step left.**');
  assert.ok(shown.out.split('\n').includes('- **GitHub settings:** They have drifted from what governance needs, as the table shows, and one yes fixes them the way a turn-on sets them up. Answer question 1 below.'));
  assert.match(shown.out, /^1\. \*\*Question: Fix the drifted GitHub settings\?\*\*\n {3}- \*\*A\. Yes \(recommended\):\*\* Toolkit adds the "Toolkit: protected default branch" ruleset on the default branch \(pull requests only, the programme file's required checks pinned to GitHub Actions, branches up to date before merging, merge commits only, nobody can bypass it\), then reads each one back\. Nothing else changes\.\n {3}- \*\*B\. No:\*\* nothing is written, and Toolkit asks again next time\.$/m);
  agentsLast(shown.out);
  assert.deepEqual(github.writes, [], 'nothing is written before the owner\'s yes');
  const no = await reply(ctx, '1B');
  assert.equal(no.code, 0, no.err);
  assert.match(no.out, /^GitHub settings: not changed\. Nothing was written; Toolkit asks again next time\.$/m);
  assert.deepEqual(github.writes, [], 'a no writes nothing');
  const yes = await reply(ctx, '1A');
  assert.equal(yes.code, 0, yes.err);
  assert.deepEqual(github.writes, [['protection ruleset', SLUG, ['plain-text'], null]], 'only Toolkit\'s own ruleset is written, as the finish writes it');
  assert.ok(yes.out.startsWith('**Changed and read back:**\n- The "Toolkit: protected default branch" ruleset on the default branch, added\n\n'), yes.out);
  // The settings read again after the write, in one line: the table is shown once, in the summary.
  assert.match(yes.out, /^Status now: Branch protection and rulesets ON; Security settings ON\.$/m);
  assert.doesNotMatch(yes.out, /^\| What \|/m, 'no second table after the fix');
  assert.doesNotMatch(yes.out, /Left to do/, 'nothing is left');
  const after = await run(ctx, ['setup']);
  assert.equal(rowOf(after.out, 'Branch protection and rulesets'), '| Branch protection and rulesets | Set up with governance, as the visibility allows | ON | A. MANDATORY | - |');
  assert.equal(after.out.split('\n')[0], '**Governance: on and ready.**');
  assert.doesNotMatch(after.out, /Question:/);
});

test('a fully conformant governed repository shows On for protection and security, and asks nothing', async t => {
  const ctx = governedSince(t);
  const github = fakeGitHub(ctx, { squash: false });
  const shown = await run(ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err);
  assert.equal(rowOf(shown.out, 'Branch protection and rulesets'), '| Branch protection and rulesets | Set up with governance, as the visibility allows | ON | A. MANDATORY | - |');
  assert.equal(rowOf(shown.out, 'Security settings'), '| Security settings | Set up with governance, as the plan allows | ON | A. MANDATORY | - |');
  assert.equal(shown.out.split('\n')[0], '**Governance: on and ready.**');
  assert.doesNotMatch(shown.out, /Question:|GitHub settings/);
  // The full read is saved for the session-start line, so drift saved earlier ends.
  const parts = require(path.join(scripts, 'toolkit-governance-parts.cjs'));
  assert.deepEqual(parts.saved(ctx.registryOptions, governance.governanceState(ctx.repo, ctx.registryOptions).repository_id).settings, { drift: [], unread: false });
  assert.deepEqual(github.writes, []);
});

test('GitHub that cannot be read shows what the records hold with the reason, offers nothing and clears no saved drift', async t => {
  const ctx = governedSince(t);
  const parts = require(path.join(scripts, 'toolkit-governance-parts.cjs'));
  const id = governance.governanceState(ctx.repo, ctx.registryOptions).repository_id;
  parts.record(ctx.registryOptions, id, { settings: [{ id: 'PROTECTION_MERGE_METHODS', severity: 'drift' }] });
  const github = fakeGitHub(ctx, { unreadable: 'gh-unavailable' });
  const shown = await run(ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err);
  assert.equal(rowOf(shown.out, 'Branch protection and rulesets'), '| Branch protection and rulesets | Set up with governance, as the visibility allows | ON - per the programme file; not read just now | A. MANDATORY | - |');
  assert.equal(rowOf(shown.out, 'Security settings'), '| Security settings | Set up with governance, as the plan allows | ON - per the programme file; not read just now | A. MANDATORY | - |');
  assert.doesNotMatch(shown.out, /Question: Fix/);
  assert.deepEqual(parts.saved(ctx.registryOptions, id).settings.drift, ['PROTECTION_MERGE_METHODS'], 'an unread read never clears saved drift');
  assert.deepEqual(github.writes, []);
  // Raised, never dropped (INT-TK421-1527): the run tells its agent in the Agents line, and saves the
  // rows so each session start here and the controller's turn end name them until a read.
  const agents = shown.out.trim().split(/\n\s*\n/).at(-1);
  assert.match(agents, /^Agents: [^\n]* Also: Toolkit could not read [^\n]*Branch protection and rulesets[^\n]*Security settings[^\n]* just now \([^\n]*the GitHub CLI could not run[^\n]*\)[^\n]*Find out why and fix it yourself/);
  const kept = parts.unreadOf(ctx.registryOptions, governance.governanceState(ctx.repo, ctx.registryOptions).repository);
  assert.deepEqual(kept.unread.filter(item => ['protection', 'security'].includes(item.key)), [{ key: 'protection', why: 'the GitHub CLI could not run' }, { key: 'security', why: 'the GitHub CLI could not run' }]);
  // Once GitHub answers, the next run reads them, and they leave the list.
  fakeGitHub(ctx);
  assert.equal((await run(ctx, ['setup'])).code, 0);
  const after = parts.unreadOf(ctx.registryOptions, governance.governanceState(ctx.repo, ctx.registryOptions).repository);
  assert.deepEqual((after?.unread || []).filter(item => ['protection', 'security'].includes(item.key)), []);
});

test('security drift Toolkit turns on is offered with protection drift in one yes; with the programme file update too, each answer names its question', async t => {
  const ctx = governedSince(t);
  fakeGitHub(ctx, { alerts: 'disabled' });
  const shown = await run(ctx, ['setup']);
  assert.equal(rowOf(shown.out, 'Security settings'), '| Security settings | Set up with governance, as the plan allows | OUT OF DATE - Drift: 1 item, listed below | A. MANDATORY | - |');
  assert.ok(shown.out.includes('\n**Security settings:**\n- Drift: Dependabot alerts is off\n'), shown.out);
  assert.match(shown.out, /^ {3}- \*\*A\. Yes \(recommended\):\*\* Toolkit adds the "Toolkit: protected default branch" ruleset [^\n]+ and turns on Dependabot alerts, then reads each one back\. Nothing else changes\.$/m);
  // Both questions open: a bare answer is refused, a numbered one picks its question.
  assert.deepEqual(summary.parseChange('2A', { update: true, fix: true }), { fix: 'yes' });
  assert.deepEqual(summary.parseChange('1 b', { update: true, fix: true }), { update: 'no' });
  assert.deepEqual(summary.parseChange('fix the settings', { fix: true }), { fix: 'yes' });
  assert.deepEqual(summary.parseChange('yes', { fix: true }), { fix: 'yes' });
  assert.throws(() => summary.parseChange('yes', { update: true, fix: true }), /answer question 1 or 2 with A or B, one at a time \(for example 2A\)/);
  assert.throws(() => summary.parseChange('2A', { update: true }), /answer question 1 with A or B\./);
  assert.equal(summary.questionNumbers({ update: { offer: {} }, settings: { fix: { changes: ['x'] } } }).fix, 2);
});

// G2 round 1 L2 (#1592 row 14): the summary's questions are printed numbered, so a letter after the
// question's own number as printed (1A, 1 A, 1. A) answers it, as the setup step cards read it; anything
// else, and every hostile shape, is refused.
test('the summary questions take what they show: 1. A, 2. b and 2.A pick their question; other numbers, doubled answers and hostile shapes are refused', () => {
  const both = { update: true, fix: true };
  for (const [said, expected] of [['1. A', { update: 'yes' }], ['2. b', { fix: 'no' }], ['2.A', { fix: 'yes' }], ['1 a', { update: 'yes' }], ['2A.', { fix: 'yes' }], ['1. B, no', { update: 'no' }]]) {
    assert.deepEqual(summary.parseChange(said, both), expected, said);
  }
  assert.deepEqual(summary.parseChange('1. A', { fix: true }), { fix: 'yes' });
  const accepts = options => text => { try { summary.parseChange(text, options); return true; } catch (error) { if (error instanceof journey.AnswerError) return false; throw error; } };
  const cp = (...points) => String.fromCodePoint(...points);
  assert.throws(() => summary.parseChange('2. A', { update: true }), journey.AnswerError, 'with one question open, 2 names no question');
  const near = ['3. A', '0A', '1. C', '1..A', '1.:A', '11. A', '1. A 2. B', '1A 1A', '1A, actually 2A', 'A A', 'a'.repeat(201)];
  const shaped = ['1. A', '2A', 'A', 'turn off governance', 'task auto-merge on'].flatMap(word => [
    ...hostile.variants(`${word}\nno`).map(item => ({ id: `${word}|${item.id}`, text: item.text })),
    { id: `${word}|zwsp`, text: `${word}${cp(0x200b)}` }, { id: `${word}|zwsp-inside`, text: word.replace(' ', cp(0x200b)) }, { id: `${word}|nbsp-x`, text: `${word}${cp(0xa0)}x` },
    { id: `${word}|tab`, text: word.replace(' ', '\t') }, { id: `${word}|cyrillic`, text: word.replace(/[Aa]/, cp(0x410)) },
  ]).filter(item => item.text !== item.id.split('|')[0]);
  for (const options of [both, { fix: true }, { update: true }]) {
    hostile.expectDefaultDeny(assert, accepts(options), [...hostile.cases(hostile.FAMILIES, ['text', 'shell']), ...shaped, ...near.map(text => ({ id: text.slice(0, 20), text }))]);
  }
});

// SQAG as GitHub showed it on 28 Nov: a programme file from an older Toolkit with no required checks,
// no all-branch force-push ruleset, and squash and rebase allowed. Red on main: neither row was read.
test('with no required checks in the programme file, the merge-method drift still shows and waits for the programme file update; the missing ruleset is question 2', async t => {
  const ctx = fixture(t, { quiet: true, minToolkit: '3.137.0', requiredChecks: [], commitFiles: { '.github/workflows/plain-text.yml': PLAIN_TEXT, '.github/dependabot.yml': DEPENDABOT } });
  const github = fakeGitHub(ctx, { noForcePush: false });
  ctx.cli = { ...ctx.cli, switchTransport: { openProgrammeUpdate: () => null } };
  const shown = await run(ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err);
  assert.equal(rowOf(shown.out, 'Branch protection and rulesets'), '| Branch protection and rulesets | Set up with governance, as the visibility allows | OUT OF DATE - Drift: 1 item; Waiting for you: 1 item, listed below | A. MANDATORY | - |');
  assert.ok(shown.out.includes('\n**Branch protection and rulesets:**\n- Drift: no ruleset blocks force pushes\n- Waiting for you: default-branch protection: main allows merge, squash, rebase (repository settings); only merge commits are allowed. Toolkit\'s ruleset fixes this once the programme file lists required checks (the programme file update adds them); then refresh governance offers it\n'), shown.out);
  assert.match(shown.out, /^1\. \*\*Question: Bring the programme file up to date\?\*\*$/m);
  assert.match(shown.out, /^2\. \*\*Question: Fix the drifted GitHub settings\?\*\*\n {3}- \*\*A\. Yes \(recommended\):\*\* Toolkit adds the "Toolkit: no force pushes" ruleset \(every branch, no bypass\), then reads each one back\. Nothing else changes\.$/m);
  assert.ok(shown.out.split('\n').includes('- **GitHub settings:** They have drifted from what governance needs, as the table shows, and one yes fixes them the way a turn-on sets them up. Answer question 2 below.'));
  assert.deepEqual(github.writes, []);
});

// Owner UAT, 4 December: question 1 added the protected default-branch ruleset while the Security
// settings row listed the same protection as change by hand. A step Toolkit can make is named once, as
// its question: what waits only on that protection is drift the same yes fixes (the finish writes the
// ruleset, then reads the security settings again and turns on allow auto-merge), and the yes names
// that effect. Where the ruleset is not in the yes, the protection stays the owner's step. Red before:
// "Waiting for you: change by hand: the default branch is not protected ...", ruleset offered or not.
test('the Security settings row never lists by hand what the same yes fixes by adding Toolkit\'s ruleset', () => {
  const security = require(path.join(scripts, 'toolkit-governance-security.cjs'));
  const noAutoMerge = 'the repository does not allow auto-merge';
  const unprotected = 'the default branch is not protected the way auto-merge needs';
  const ok = { status: 'ok', details: [] };
  const offered = { status: 'drift', reason: null, toolkit_ruleset: null, checks: {
    P1: { status: 'drift', details: ['"validate" is in the binding but not required'], missing: ['validate'], extra: [] },
    P2: ok, P3: { ...ok, missing: [] }, P4: ok, P5: ok, P6: ok,
  } };
  const notOffered = { ...offered, checks: { ...offered.checks, P1: { status: 'drift', details: ['"lint" is required but not in the binding'], missing: [], extra: ['lint'] } } };
  const securityResult = { status: 'drift', fixes: { alerts: false, security_updates: false, secret_scanning: false, code_scanning: false, private_reporting: false, allow_auto_merge: false, delete_branch_on_merge: false },
    files: { dependabot: false, workflow: false }, checks: { S7: { status: 'drift', details: [noAutoMerge, unprotected], findings: [] } } };
  // Allow auto-merge is Toolkit's to turn on once protection reads back, never a note by hand (owner
  // decision INT-TK421-1574).
  assert.deepEqual(security.byHandNotes(securityResult), [unprotected], 'the words dependencySecurity writes');
  for (const [name, protectionResult, details, effect] of [
    ['the yes adds Toolkit\'s ruleset', offered, [`Drift: ${noAutoMerge}`, `Drift: ${unprotected}`], true],
    // Where protection is the owner's step by hand, auto-merge waits on that one step and Toolkit then
    // turns allow auto-merge on: never two more by-hand lines (INT-TK421-1574).
    ['the ruleset is not offered', notOffered, ['Waiting for you: dependency auto-merge waits until default-branch protection is set (its step is above), then Toolkit turns on allow auto-merge'], false],
  ]) {
    const rows = summary.settingsRows({ rulesetResult: { status: 'present' }, keepState: null, protectionResult, securityResult });
    assert.deepEqual(rows.details.security, details, name);
    const changes = rows.fix?.changes || [];
    assert.equal(changes.some(change => change.startsWith('turns on allow auto-merge once the default-branch protection reads back')), effect, `${name}: the yes names allow auto-merge only when it turns it on`);
  }
});

// G2 round 1 (g2-1546-s4) L1, kept as a test: dependency auto-merge waiting on protection names the
// real cause. Red before (b12c3cd): "Waiting for you: ... until default-branch protection is in place"
// on GitHub Free (where it never can be), with protection unread (nothing is the owner's) and with
// protection on but the required checks not merged (it is in place).
test('dependency auto-merge waiting on protection names why: GitHub Free, protection unread, or required checks not merged', () => {
  const security = require(path.join(scripts, 'toolkit-governance-security.cjs'));
  const [noAutoMerge, unprotected] = security.PROTECTION_WAITS;
  const fixesOff = { alerts: false, security_updates: false, secret_scanning: false, code_scanning: false, private_reporting: false, allow_auto_merge: false, delete_branch_on_merge: false };
  const sec = details => ({ status: 'drift', fixes: fixesOff, files: { dependabot: false, workflow: false }, checks: { S7: { status: 'drift', details, findings: [] } } });
  const unread = { status: 'drift', reason: null, toolkit_ruleset: null, checks: { P1: { status: 'unverified', details: ['forbidden'] } } };
  for (const [name, reads, expected] of [
    ['GitHub Free', { rulesetResult: { status: 'not-enforceable' }, protectionResult: { status: 'not-enforceable' }, securityResult: sec([noAutoMerge, unprotected]) },
      ['On: the free dependency and security settings', 'Not available on GitHub Free: dependency auto-merge, which needs default-branch protection']],
    ['protection unread', { rulesetResult: { status: 'present' }, protectionResult: unread, securityResult: sec([noAutoMerge]) },
      ['Not checked here yet: dependency auto-merge, which waits on default-branch protection']],
    ['required checks not merged', { rulesetResult: { status: 'present' }, protectionResult: { status: 'conformant', checks: {} }, securityResult: sec([noAutoMerge]) },
      ['Held for your controller\'s fix: dependency auto-merge waits until the required checks in this working tree\'s programme file are merged, then Toolkit turns on allow auto-merge']],
  ]) {
    const rows = summary.settingsRows({ keepState: null, ...reads });
    assert.deepEqual(rows.details.security, expected, name);
    assert.doesNotMatch(rows.security, /Waiting for you/, `${name}: nothing here is the owner's`);
    assert.equal(rows.fix, null, `${name}: nothing to ask`);
  }
});

// G2 round 1 (g2-1546-s4) L2's family: where GitHub was not read, the security row names the same one
// route as the session note and the governance check. Red before (b12c3cd): "the agent runs toolkit
// governance security", a second route that fixes nothing held for the controller's fix.
test('security drift from the background check names refresh governance, never a second route', () => {
  const rows = summary.finishRows(null, ['SECURITY_AUTO_MERGE']);
  assert.equal(rows.security, 'Drift found (1); refresh governance shows it once it can read GitHub');
  assert.doesNotMatch(rows.security, /governance security/);
});

// PR 1889 G2 round 2 L3: protection drift from the background check, with GitHub not read, promised a
// fix refresh governance does not offer where protection waits on the owner or the controller. Red
// before: "refresh governance offers the fix once it can read GitHub". Now it says what the security
// row says: refresh governance shows it.
test('protection drift from the background check promises no fix, only that refresh governance shows it', () => {
  const rows = summary.finishRows(null, ['PROTECTION_REQUIRED_CHECKS', 'RULESET_NO_FORCE_PUSH']);
  assert.equal(rows.protection, 'Drift found (2); refresh governance shows it once it can read GitHub');
  assert.doesNotMatch(rows.protection, /offers/);
});

// Owner UAT, 4 December: after the owner answered question 1, the reply said only "Prepared <url>"
// and the agent stopped, so the settings question and the merge went unsaid. The reply restates every
// step still left (a question still open is asked by the summary, with its own ticket), and the
// prepared update goes to its merge summary and Toolkit's merge card in the same chat once its checks
// pass. Red before: no "Still left" and an Agents line that stops.
test('the reply after an answer restates every step still left, and the update it prepared goes to its merge card', async t => {
  const ctx = fixture(t, { quiet: true, minToolkit: '3.137.0', requiredChecks: [], commitFiles: { '.github/workflows/plain-text.yml': PLAIN_TEXT, '.github/dependabot.yml': DEPENDABOT } });
  const github = fakeGitHub(ctx, { noForcePush: false });
  const url = `https://github.com/${SLUG}/pull/31`;
  ctx.cli = { ...ctx.cli, switchTransport: { openProgrammeUpdate: () => null, publishProgrammeUpdate: () => ({ number: 31, url, head: 'b'.repeat(40) }) } };
  const shown = await run(ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err);
  assert.match(shown.out, /^2\. \*\*Question: Fix the drifted GitHub settings\?\*\*$/m, 'two questions open');
  const yes = await reply(ctx, '1A');
  assert.equal(yes.code, 0, yes.err);
  const lines = yes.out.split('\n');
  const left = lines.indexOf('**Still left:**');
  assert.ok(left > 0 && lines[0].startsWith(`Prepared ${url}: `), yes.out);
  assert.ok(lines.slice(left).includes(`- **Programme file:** An update waits in ${url}: its checks run first, then Toolkit's merge card asks you here.`), yes.out);
  assert.ok(lines.slice(left).includes('- **GitHub settings:** They have drifted from what governance needs, as the table shows, and one yes fixes them the way a turn-on sets them up. Say toolkit governance, and the summary asks it.'), yes.out);
  assert.doesNotMatch(yes.out, /Answer question \d below|Question:/, 'no question here: the summary asks it, with its own ticket');
  agentsLast(yes.out);
  assert.match(yes.out.trim().split(/\n\s*\n/).at(-1), /gh pr checks 31 --watch --interval 30\)[^\n]* post its merge summary, merge it with gh pr merge 31 --merge [^\n]*If their next own message comes back with a Toolkit ticket, send it as that ticket says\.$/);
  assert.deepEqual(github.writes, [], 'question 1 writes nothing on GitHub settings');
  // A no restates what is left too, without the question it declined.
  const again = fixture(t, { quiet: true, minToolkit: '3.137.0', requiredChecks: [], commitFiles: { '.github/workflows/plain-text.yml': PLAIN_TEXT, '.github/dependabot.yml': DEPENDABOT } });
  fakeGitHub(again, { noForcePush: false });
  again.cli = { ...again.cli, switchTransport: { openProgrammeUpdate: () => null } };
  assert.equal((await run(again, ['setup'])).code, 0);
  const no = await reply(again, '1B');
  assert.equal(no.code, 0, no.err);
  assert.ok(no.out.split('\n').includes('**Still left:**'), no.out);
  assert.doesNotMatch(no.out, /\*\*Programme file:\*\*/, 'the declined question is not restated');
  assert.ok(no.out.includes('- **GitHub settings:** '), no.out);
  assert.match(no.out.trim().split(/\n\s*\n/).at(-1), /^Agents: [^\n]*then stop\./, 'nothing to merge: the agent stops');
});

test('drift Toolkit\'s ruleset cannot fix waits for the owner by hand, and is never offered', () => {
  const branch = { status: 'drift', reason: null, toolkit_ruleset: null, checks: {
    P1: { status: 'drift', details: ['"lint" is required but not in the binding'], missing: [], extra: ['lint'] },
    P2: { status: 'ok', details: [] }, P3: { status: 'ok', details: [], missing: [] }, P4: { status: 'ok', details: [] }, P5: { status: 'ok', details: [] }, P6: { status: 'ok', details: [] },
  } };
  const rows = summary.settingsRows({ rulesetResult: { status: 'present' }, keepState: null, protectionResult: branch, securityResult: { status: 'conformant', fixes: {}, checks: {} } });
  assert.equal(rows.protection, 'On: 1 item; Waiting for you: 1 item, listed below');
  // What only the owner can change says where on GitHub, never a command.
  assert.deepEqual(rows.details.protection, ['On: the no-force-push ruleset', 'Waiting for you: default-branch protection, change by hand: "lint" is required but not in the binding', summary.WHERE.protection]);
  assert.match(summary.WHERE.protection, /^Where on GitHub: the repository's Settings, then Rules, then Rulesets/);
  assert.equal(rows.fix, null);
  // Settings in step, but a workflow the check cannot confirm: checked by hand, never offered.
  const unsure = { status: 'unverified', reason: null, toolkit_ruleset: null, checks: { ...branch.checks, P1: { status: 'ok', details: [], missing: [], extra: [] }, P4: { status: 'unverified', details: ['"plain-text" job has a needs list'], findings: [{ kind: 'job-unclear', check: 'plain-text', file: '.github/workflows/ci.yml', unverified: true, detail: '"plain-text" job has a needs list' }] } } };
  const checked = summary.settingsRows({ rulesetResult: { status: 'present' }, keepState: null, protectionResult: unsure, securityResult: { status: 'conformant', fixes: {}, checks: {} } });
  assert.deepEqual([checked.protection, checked.details.protection, checked.fix], ['On: 1 item; For your controller: 1 item, listed below', ['On: the no-force-push ruleset', 'Your controller fixes this in a pull request: "plain-text" job has a needs list.'], null]);
  // What the controller is handed is what the summary files as its task, and only the text names the task.
  assert.deepEqual(checked.controller, unsure.checks.P4.findings);
  const named = summary.withTasks(checked, [{ note: '"plain-text" job has a needs list', task: { state: 'open', number: 7, parent: 1 } }]);
  assert.deepEqual(named.details.protection, ['On: the no-force-push ruleset', 'Your controller fixes this in a pull request: "plain-text" job has a needs list. Already filed as #7, still open.']);
  assert.deepEqual([named.protection, checked.details.protection[1]], [checked.protection, 'Your controller fixes this in a pull request: "plain-text" job has a needs list.'], 'the rows themselves are left as they were');
  // GitHub Free (private): every part not enforceable.
  const free = summary.settingsRows({ rulesetResult: { status: 'not-enforceable' }, keepState: null, protectionResult: { status: 'not-enforceable', checks: {} }, securityResult: { status: 'conformant', fixes: {}, checks: {} } });
  assert.deepEqual([free.protection, free.free], ['Not available on GitHub Free (private)', true]);
});

// SQAG's protection cell held about 12 clauses (owner UAT, 28 Nov): each cell is a state with its
// count, and the clauses are a short list under the table, with where on GitHub to change them.
test('a part with many findings keeps a short cell, and lists each finding under the table with where to change it, never a command', () => {
  const branch = { status: 'drift', reason: null, toolkit_ruleset: null, checks: {
    P1: { status: 'drift', details: ['"Quote Basis click budget" is in the binding but not required'], missing: ['Quote Basis click budget'], extra: [] },
    P2: { status: 'ok', details: [] },
    P3: { status: 'unverified', details: ['no readable workflow job is named "Quote Basis click budget"', '.github/workflows/ci.yml: it is outside the YAML subset this check follows'], missing: ['Quote Basis click budget'], findings: [
      { kind: 'no-producer', check: 'Quote Basis click budget', file: null, unverified: true, detail: 'no readable workflow job is named "Quote Basis click budget"' },
      { kind: 'workflow-unreadable', check: null, file: '.github/workflows/ci.yml', unverified: true, detail: '.github/workflows/ci.yml: it is outside the YAML subset this check follows' }] },
    P4: { status: 'unverified', details: ['.github/workflows/ci.yml: it is outside the YAML subset this check follows'], findings: [
      { kind: 'workflow-unreadable', check: null, file: '.github/workflows/ci.yml', unverified: true, detail: '.github/workflows/ci.yml: it is outside the YAML subset this check follows' }] },
    P5: { status: 'drift', details: ['main allows merge, squash, rebase (rulesets); only merge commits are allowed'] },
    P6: { status: 'drift', details: ['main does not require branches to be up to date before merging'] },
  } };
  const security = { status: 'drift', fixes: {}, checks: { S4: { status: 'drift', details: ['secret scanning is off'] } } };
  const settings = summary.settingsRows({ rulesetResult: { status: 'missing' }, keepState: null, protectionResult: branch, securityResult: security });
  // The workflow file the checks could not read is the controller's, said once (P3 and P4 both name it);
  // "Quote Basis click budget" waits for that fix, never a by-hand step (G2 round 1, L1).
  // Why Toolkit's ruleset waits is a note, not counted as the owner's (G2 of PR 1582 round 2, L2).
  assert.equal(settings.protection, 'Drift: 1 item; Waiting for you: 2 items; For your controller: 2 items, listed below');
  assert.equal(settings.security, 'Waiting for you: 1 item, listed below');
  assert.deepEqual(settings.controller.map(finding => finding.kind), ['no-producer', 'workflow-unreadable'], 'each weakness to file once, as it is listed');
  const text = summary.renderSummary({ repository: SLUG, defaultBranch: 'main', store: null, parents: [], task: {}, requiredChecks: ['Quote Basis click budget'], settings, files: null, permissions: {}, app: null, copies: null, stale: null });
  // Every cell stays short; a settings cell, which can hold three counts, is only counts: each part a
  // label and its count, never a clause.
  for (const line of tableOf(text)) {
    const state = cellsOf(line)[2];
    if (/\| (?:Branch protection|Security settings)/.test(line)) assert.match(state, /^OUT OF DATE - (?:(?:On|Drift|Waiting for you|For your controller|Not available on GitHub Free|Not checked here yet): \d+ items?(?:; |, listed below$))+$/, `a short cell: ${line}`);
    else assert.ok(state.length <= 60, `a short cell: ${line}`);
  }
  const listed = text.slice(text.indexOf('**Branch protection and rulesets:**'), text.indexOf('To change something later'));
  assert.equal(listed.split('\n').filter(line => line.startsWith('- ')).length, (1 + 3 + 2 + 1) + (1 + 1), 'every finding and each where line, one per line');
  assert.doesNotMatch(listed, /change by hand: "Quote Basis click budget"/, 'an unproduced check is never a by-hand step');
  assert.equal(listed.split('it is outside the YAML subset').length - 1, 1, 'the unread workflow file is named once');
  assert.match(listed, /^- Your controller fixes this in a pull request: no readable workflow job is named "Quote Basis click budget"\.$/m);
  assert.ok(listed.includes(`- ${summary.WHERE.protection}\n`) && listed.includes(`- ${summary.WHERE.security}\n`), listed);
  assert.match(listed, /^- Waiting for you: default-branch protection, change by hand: main does not require branches to be up to date before merging$/m);
  assert.doesNotMatch(text, /migrate|own terminal|```|node /, 'no command for the owner to run');
});

// SQAG, 28 Nov: the programme file update merged (min_toolkit and checks), then a second one came for
// personal-data once Toolkit's refresh pull request landed its guard. One refresh offers one.
const PERSONAL_DATA = 'name: personal-data\non: [pull_request]\njobs:\n  personal-data:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ok\n';
test('while Toolkit\'s refresh pull request adds a check of its own, the programme file update waits for it, then one pull request covers that check too', async t => {
  const refreshUrl = `https://github.com/${SLUG}/pull/40`;
  const pending = fixture(t, { quiet: true, minToolkit: '3.137.0', requiredChecks: [], commitFiles: { '.github/workflows/plain-text.yml': PLAIN_TEXT } });
  const published = [];
  pending.cli = { ...QUIET, protectionReader: protectedBy(RULESET_CHECK), switchTransport: {
    openProgrammeUpdate: () => null,
    openRefresh: () => ({ number: 40, url: refreshUrl, checks: ['personal-data', 'plain-text'] }),
    publishProgrammeUpdate: (...args) => { published.push(args); return { number: 41, url: `https://github.com/${SLUG}/pull/41`, head: 'b'.repeat(40) }; },
  } };
  const waiting = await run(pending, ['setup']);
  assert.equal(waiting.code, 0, waiting.err);
  assert.ok(waiting.out.split('\n').includes(`- **Programme file:** It is behind this Toolkit, and Toolkit's refresh pull request ${refreshUrl} adds the personal-data check: its checks run first, then Toolkit's merge card asks you here. Once it has merged, one pull request brings the programme file up to date, with that check included.`), waiting.out);
  assert.match(waiting.out.trim().split(/\n\s*\n/).at(-1), /merge it with gh pr merge 40 --merge /, 'the refresh pull request it named goes to its merge card');
  assert.doesNotMatch(waiting.out, /Question: Bring the programme file/, 'no binding pull request is offered while the refresh is pending');
  assert.deepEqual(published, []);
  // After the refresh lands: its guard is on the default branch, so the one update lists its check.
  const landed = fixture(t, { quiet: true, minToolkit: '3.137.0', requiredChecks: [], commitFiles: { '.github/workflows/plain-text.yml': PLAIN_TEXT, '.github/workflows/personal-data-guard.yml': PERSONAL_DATA } });
  landed.cli = { ...pending.cli, switchTransport: { ...pending.cli.switchTransport, openRefresh: () => null } };
  const offered = await run(landed, ['setup']);
  assert.match(offered.out, /^1\. \*\*Question: Bring the programme file up to date\?\*\*$/m);
  assert.ok(offered.out.includes(`adds "${RULESET_CHECK}", "personal-data" and "plain-text" to the required checks`), offered.out);
  // A refresh that adds only a check the update already lists holds nothing.
  const same = fixture(t, { quiet: true, minToolkit: '3.137.0', requiredChecks: [], commitFiles: { '.github/workflows/plain-text.yml': PLAIN_TEXT } });
  same.cli = { ...pending.cli, switchTransport: { ...pending.cli.switchTransport, openRefresh: () => ({ number: 40, url: refreshUrl, checks: ['plain-text'] }) } };
  assert.match((await run(same, ['setup'])).out, /^1\. \*\*Question: Bring the programme file up to date\?\*\*$/m);
});

// Owner decision INT-TK421-1398, the SQAG shape: the repository's own ruleset allows merge, squash and
// rebase, does not require up-to-date branches and does not require plain-text. One yes covers
// Toolkit's ruleset and the exact change to the own ruleset; a no writes nothing.
const CI = 'name: CI\non: [pull_request]\njobs:\n  validate:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ok\n';
const OWN_SQAG_RULES = () => [
  { type: 'pull_request', parameters: { required_approving_review_count: 0, allowed_merge_methods: ['merge', 'squash', 'rebase'] } },
  { type: 'required_status_checks', parameters: { strict_required_status_checks_policy: false, required_status_checks: [{ context: 'validate', integration_id: 15368 }] } },
];
// One GitHub repository with the repository's own ruleset "protect-main" (on the default branch), read
// and written through Toolkit's own ruleset writer, and Toolkit's ruleset once written.
// `ci` is the repository's own workflow file; `noForcePush` false starts with no no-force-push
// ruleset, which the yes then adds.
function ownRulesetGitHub(t, { requiredChecks, ci = CI, noForcePush = true, dependencyUpdates = null, files = {}, ownRules = OWN_SQAG_RULES() }) {
  const ctx = fixture(t, { quiet: true, requiredChecks, dependencyUpdates, commitFiles: { ...COPIES_MERGED, '.github/workflows/plain-text.yml': PLAIN_TEXT, '.github/workflows/ci.yml': ci, '.github/dependabot.yml': DEPENDABOT, ...files } });
  const binding = { status: 'ok', text: fs.readFileSync(path.join(ctx.repo, '.github', 'toolkit-programme.json'), 'utf8') };
  const own = { id: 7, name: 'protect-main', target: 'branch', source_type: 'Repository', enforcement: 'active', bypass_actors: [], conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } }, rules: ownRules };
  const github = { toolkit: null, writes: [], noForcePush };
  const spawn = (command, args, options) => {
    if (args.includes('PUT')) { github.writes.push(['own ruleset', args[3], JSON.parse(options.input)]); own.rules = JSON.parse(options.input).rules; }
    return { status: 0, stdout: JSON.stringify(own) };
  };
  const { ghOwnRulesetWriter } = require(path.join(scripts, 'toolkit-governance-protection.cjs'));
  ctx.cli = {
    ...QUIET,
    rulesetReader: () => ({ ok: true, rulesets: github.noForcePush ? [NO_FORCE_PUSH] : [] }),
    protectionReader: () => ({ ok: true, default_branch: 'main', repository: { allow_merge_commit: true, allow_squash_merge: true, allow_rebase_merge: true },
      rules: [...own.rules.map(rule => ({ ...rule, ruleset_id: 7 })), ...(github.toolkit ? github.toolkit.rules.map(rule => ({ ...rule, ruleset_id: 99 })) : [])],
      classic: null, toolkit_ruleset: github.toolkit ? { id: 99 } : null,
      rulesets: [...(github.noForcePush ? [{ id: 5, name: NO_FORCE_PUSH.name, source_type: 'Repository' }] : []), { id: 7, name: 'protect-main', source_type: 'Repository', branches: { include: ['~DEFAULT_BRANCH'], exclude: [] } }, ...(github.toolkit ? [{ id: 99, name: protectionRulesetBody([]).name, source_type: 'Repository' }] : [])] }),
    securityReader: () => ({ ok: true, ...SETTINGS_ON, binding }),
    rulesetCreator: () => { if (github.noForcePush) throw new Error('not expected'); github.writes.push(['no-force-push ruleset']); github.noForcePush = true; return { ok: true }; },
    protectionWriter: (slug, checks, existing) => { github.writes.push(['toolkit ruleset', checks, existing]); github.toolkit = protectionRulesetBody(checks); return { ok: true, id: 99 }; },
    ownRulesetWriter: (slug, entry) => ghOwnRulesetWriter(slug, entry, { spawn }),
    securityWriter: () => { throw new Error('not expected'); },
    securityFileWriter: () => [],
  };
  return { ctx, own, github };
}
const OWN_WORDS = 'changes the repository\'s own ruleset "protect-main" (it covers the default branch): merge methods from merge, squash, rebase to merge commits only; branches up to date before merging from not required to required';

test('a repository\'s own ruleset that allows squash and rebase gets its exact change in the one offer; a no writes nothing, a yes writes it and reads it back', async t => {
  const { ctx, own, github } = ownRulesetGitHub(t, { requiredChecks: ['plain-text', 'validate'] });
  const shown = await run(ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err);
  assert.equal(shown.out.split('\n')[0], '**Governance: on, not ready: 1 step left.**', 'one offer');
  // Toolkit's ruleset is written only where the own change leaves it needed (G2 of PR 1580 round 2, L8).
  assert.ok(shown.out.includes(`   - **A. Yes (recommended):** Toolkit ${OWN_WORDS} and adds the "Toolkit: protected default branch" ruleset on the default branch where still needed after the change to the repository's own ruleset (`), shown.out);
  assert.deepEqual(github.writes, [], 'nothing before the yes');
  const no = await reply(ctx, '1B');
  assert.equal(no.code, 0, no.err);
  assert.deepEqual(github.writes, [], 'a no writes nothing');
  const yes = await reply(ctx, '1A');
  assert.equal(yes.code, 0, yes.err);
  assert.deepEqual(github.writes.map(entry => entry[0]), ['own ruleset', 'toolkit ruleset'], 'the own ruleset change, then Toolkit\'s ruleset, nothing else');
  assert.deepEqual(own.rules[0].parameters.allowed_merge_methods, ['merge']);
  assert.equal(own.rules[1].parameters.strict_required_status_checks_policy, true);
  assert.deepEqual(own.rules[1].parameters.required_status_checks, [{ context: 'validate', integration_id: 15368 }], 'its required checks stay as they were');
  assert.match(yes.out, /^\*\*Changed and read back:\*\*\n- The repository's own ruleset "protect-main", changed\n- The "Toolkit: protected default branch" ruleset on the default branch, added\n\nStatus now: /m);
  assert.doesNotMatch(yes.out, /^- toolkit-test-fixture\/card:/m, 'no step log');
  assert.doesNotMatch(yes.out, /by hand/, 'nothing the yes changed is left to change by hand');
  const after = await run(ctx, ['setup']);
  assert.equal(rowOf(after.out, 'Branch protection and rulesets'), '| Branch protection and rulesets | Set up with governance, as the visibility allows | ON | A. MANDATORY | - |');
  assert.equal(after.out.split('\n')[0], '**Governance: on and ready.**');
});

// G2 round 1 (probe A): where Toolkit's ruleset is not offered (a programme file check no job produces),
// the yes changes only the own ruleset. Red at 9f75922: its result first said "change by hand (Toolkit
// edits only its own ruleset)" for the merge methods and up-to-date branches the same yes then changed.
test('where Toolkit\'s ruleset is not offered, the yes to the own ruleset change never lists what it changes as by hand', async t => {
  const { ctx, own, github } = ownRulesetGitHub(t, { requiredChecks: ['ghost-check', 'plain-text', 'validate'] });
  const shown = await run(ctx, ['setup']);
  assert.ok(shown.out.includes(`   - **A. Yes (recommended):** Toolkit ${OWN_WORDS} and ${summary.FILES_TASKS}, then reads each one back. Nothing else changes.`), shown.out);
  const listed = shown.out.slice(shown.out.indexOf('**Branch protection and rulesets:**'));
  assert.match(listed, /^- Drift: main allows merge, squash, rebase \(rulesets\); only merge commits are allowed$/m, 'what the yes fixes is drift, not by hand');
  // Why Toolkit's ruleset waits is a note, not a step counted as the owner's (G2 of PR 1582 round 2, L2).
  assert.match(listed, /^- Held for your controller's fix: default-branch protection: Toolkit's ruleset is not offered while no workflow job produces "ghost-check", since requiring it would block every merge$/m);
  assert.doesNotMatch(listed, /Waiting for you: default-branch protection: waits/);
  assert.match(rowOf(shown.out, 'Branch protection and rulesets'), /; Waiting for you: 1 item;/, "only the by-hand setting counts as the owner's");
  assert.doesNotMatch(listed, /change by hand: main|workflow \(drift, fix by hand\)|by hand: Toolkit's ruleset/, 'one plain thing per line');
  const yes = await reply(ctx, '1A');
  assert.equal(yes.code, 0, yes.err);
  assert.deepEqual(github.writes.map(entry => entry[0]), ['own ruleset'], 'only the own ruleset');
  assert.deepEqual([own.rules[0].parameters.allowed_merge_methods, own.rules[1].parameters.strict_required_status_checks_policy], [['merge'], true]);
  assert.doesNotMatch(yes.out, /Toolkit edits only its own ruleset|change by hand:?\s*(?:\n\s*- )?main (?:allows|does not require)/, 'never told to change by hand what the yes changed');
  assert.doesNotMatch(yes.out, /main allows merge, squash, rebase|main does not require branches/, 'the changed settings are not listed as left');
  assert.match(yes.out, /ghost-check/, 'what is truly left is still named');
});

// PR 1584 G2 L5 and L8: protection waits only for the controller's workflow fix (a programme file check
// no job produces), and dependency auto-merge (S7) has the real "is not Toolkit's file" line for a
// workflow at Toolkit's path beside the unprotected branch. Before the yes and after it, through the real
// finish, both waits are the controller's, never "Waiting for you" or "change by hand". Red before: the
// summary listed the protection line to change by hand, and the finish counted the controller's
// protection wait as the owner's, so it handed S7's line to the owner by hand too.
test('with protection waiting only for the controller\'s fix, dependency auto-merge waits for the controller before and after the yes', async t => {
  const { WORKFLOW_REL } = require(path.join(scripts, 'toolkit-governance-security.cjs'));
  const { ctx, github } = ownRulesetGitHub(t, { requiredChecks: ['ghost-check', 'plain-text', 'validate'], dependencyUpdates: { auto_merge: 'patch-minor', github_actions: 'owner' }, ownRules: OWN_SQAG_RULES().map(rule => (rule.type === 'required_status_checks' ? { ...rule, parameters: { ...rule.parameters, required_status_checks: ['plain-text', 'validate'].map(context => ({ context, integration_id: 15368 })) } } : rule)),
    files: { [WORKFLOW_REL]: 'name: Our own auto-merge\non: pull_request\njobs:\n  merge:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ours\n' } });
  const foreign = `${WORKFLOW_REL} is not Toolkit's file`;
  const shown = await run(ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err);
  const listed = shown.out.slice(shown.out.indexOf('**Branch protection and rulesets:**'), shown.out.indexOf('\nAgents:'));
  assert.ok(listed.includes(`\n- Your controller fixes this in a pull request: ${foreign}.`), listed);
  assert.match(listed, /^- Held for your controller's fix: dependency auto-merge: the default branch is not protected the way auto-merge needs; it waits until your controller's workflow fix above has landed$/m);
  assert.doesNotMatch(listed, /Waiting for you: change by hand: the default branch is not protected/);
  assert.doesNotMatch(rowOf(shown.out, 'Security settings') || '', /Waiting for you/);
  const yes = await reply(ctx, '1A');
  assert.equal(yes.code, 0, yes.err);
  assert.deepEqual(github.writes.map(entry => entry[0]), ['own ruleset'], 'Toolkit\'s ruleset is not offered while no job produces ghost-check');
  const out = yes.out.slice(0, yes.out.indexOf('\nAgents:'));
  assert.match(out, /^- Held for your controller's fix, default-branch protection: it waits until your controller's workflow fix above has landed, since requiring "ghost-check"/m, out);
  assert.match(out, /^- Held for your controller's fix, some dependency and security settings: dependency auto-merge waits until your controller's workflow fix above has landed\.$/m, out);
  assert.doesNotMatch(out, /Waiting for you|change by hand/, 'nothing here is the owner\'s by hand');
});

// G-4f and G-4g, the SQAG final run (28 November 2026): the yes changed SQAG's own ruleset and added
// Toolkit's two rulesets, and its required job "Quote Basis click budget" waits for other jobs without
// `if: always()`. The result was about 20 raw lines with that CI line three times, told to the owner as
// "change by hand". Now: what changed, each once and read back; the CI line once, for the controller;
// then the table; no step log. Red on main: the raw log lines and the by-hand CI line.
const CI_SKIPPABLE = 'name: CI\non: [pull_request]\njobs:\n  secret-scan:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ok\n  validate:\n    needs: [secret-scan]\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ok\n';
const CI_LINE = '"validate" (.github/workflows/ci.yml) waits for secret-scan without `if: always()`, so a failed one skips it and a skipped job reports success';
test('the summary hands a skippable required CI job to the repository\'s controller, never to the owner by hand', async t => {
  const { ctx } = ownRulesetGitHub(t, { requiredChecks: ['plain-text', 'validate'], ci: CI_SKIPPABLE, noForcePush: false });
  const shown = await run(ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err);
  const listed = shown.out.slice(shown.out.indexOf('**Branch protection and rulesets:**'));
  assert.ok(listed.includes(`\n- Your controller fixes this in a pull request: ${CI_LINE}. Not filed as a task (this run does not write to GitHub); your controller files it.\n`), listed);
  assert.equal(rowOf(shown.out, 'Branch protection and rulesets'), '| Branch protection and rulesets | Set up with governance, as the visibility allows | OUT OF DATE - Drift: 4 items; For your controller: 1 item, listed below | A. MANDATORY | - |');
  assert.doesNotMatch(shown.out, /check the workflow by hand/, 'a workflow file is the controller\'s, not the owner\'s');
});

test('after the yes, the SQAG shape shows each change once, hands the CI job to the controller once, then the settings in one line, with no step log', async t => {
  const { ctx, github } = ownRulesetGitHub(t, { requiredChecks: ['plain-text', 'validate'], ci: CI_SKIPPABLE, noForcePush: false });
  // The CI weakness is filed as the controller's child task under the programme parent (#1), once
  // (owner decision INT-TK421-1399).
  const issues = [];
  const { WeaknessTasks } = require(path.join(scripts, 'toolkit-governance-weakness.cjs'));
  ctx.cli = { ...ctx.cli, weaknessTasks: new WeaknessTasks({ request: (method, endpoint, input) => {
    if (method === 'GET') return { ok: true, value: issues.filter(issue => issue.state === 'open') };
    if (endpoint === `repos/${SLUG}/issues`) { issues.push({ number: 41, id: 4100, state: 'open', ...input }); return { ok: true, value: { number: 41, id: 4100 } }; }
    if (endpoint === `repos/${SLUG}/issues/1/sub_issues`) { issues.find(issue => issue.id === input.sub_issue_id).parent = 1; return { ok: true, value: {} }; }
    return { ok: false, reason: 'gh-request-failed' };
  } }) };
  const shown = await run(ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err);
  assert.ok(shown.out.includes(`\n- Your controller fixes this in a pull request: ${CI_LINE}. Filed as #41 under #1.\n`), shown.out);
  const yes = await reply(ctx, '1A');
  assert.deepEqual(issues.map(issue => [issue.number, issue.parent, issue.title]), [[41, 1, 'CI: Required check "validate" can be skipped and still count as passed (.github/workflows/ci.yml)']]);
  assert.equal(yes.code, 0, yes.err);
  assert.deepEqual(github.writes.map(entry => entry[0]), ['no-force-push ruleset', 'own ruleset', 'toolkit ruleset']);
  const out = yes.out.slice(0, yes.out.indexOf('\nAgents:'));
  const lines = out.split('\n');
  const at = text => lines.indexOf(text);
  // What changed, each once, read back.
  assert.deepEqual(lines.slice(at('**Changed and read back:**'), at('**Changed and read back:**') + 4), [
    '**Changed and read back:**',
    '- The "Toolkit: no force pushes" ruleset, added',
    '- The repository\'s own ruleset "protect-main", changed',
    '- The "Toolkit: protected default branch" ruleset on the default branch, added',
  ], out);
  // What is left, with who acts: the CI job once, for the controller, naming its file and job.
  assert.deepEqual(lines.slice(at('**Left to do:**'), at('**Left to do:**') + 2), ['**Left to do:**', `- Your controller fixes this in a pull request: ${CI_LINE}. Already filed as #41, still open.`], out);
  assert.equal(out.split('secret-scan without').length - 1, 1, 'the CI line is said once');
  assert.doesNotMatch(out, /by hand|Waiting for you/, 'nothing is left to the owner by hand');
  // Then the settings read again after the writes, in one line (the table is shown once, in the summary).
  const status = lines.findIndex(line => line.startsWith('Status now: '));
  assert.ok(at('**Changed and read back:**') < at('**Left to do:**') && at('**Left to do:**') < status, out);
  assert.match(lines[status], /^Status now: Branch protection and rulesets OUT OF DATE; Security settings (?:ON|OUT OF DATE)\.$/);
  assert.doesNotMatch(out, /^\| What \|/m, 'no second table after the fix');
  assert.doesNotMatch(out, /listed below/);
  // No step log, and no line said twice.
  assert.doesNotMatch(out, /^- toolkit-test-fixture\/card:|These governed GitHub repositories|ruleset covers the default branch|change by hand:/m, 'the raw log stays out');
  const said = lines.filter(line => line.trim() && !/^\|---/.test(line));
  assert.deepEqual(said, [...new Set(said)], 'no line repeats');
});

// Owner decision INT-TK421-1574, the SQAG refresh of 5 December 2026: the default branch was protected
// by the repository's own ruleset except that its required job "validate" waits for another job without
// `if: always()` (P4, the controller's workflow fix), Dependabot auto-merge was on in the programme file,
// Toolkit's auto-merge workflow was current and the repository did not allow auto-merge. Red on main:
// Security settings said "Waiting for you: change by hand" for allow auto-merge and for the protection,
// pointing to "the default-branch protection findings" it never printed, and nothing was asked, so the
// owner's yes was refused. Now both wait for the controller's fix, and once that fix has landed the one
// question turns allow auto-merge on and a plain yes runs it.
const SQAG_OWN_RULES = () => [
  { type: 'pull_request', parameters: { required_approving_review_count: 0, allowed_merge_methods: ['merge'] } },
  { type: 'required_status_checks', parameters: { strict_required_status_checks_policy: true, required_status_checks: ['plain-text', 'validate'].map(context => ({ context, integration_id: 15368 })) } },
];
function sqagAutoMergeGitHub(t, { ci }) {
  const security = require(path.join(scripts, 'toolkit-governance-security.cjs'));
  const workflow = fs.readFileSync(path.join(scripts, '..', '..', security.WORKFLOW_TEMPLATE_REL), 'utf8');
  const made = ownRulesetGitHub(t, { requiredChecks: ['plain-text', 'validate'], ci, dependencyUpdates: { auto_merge: 'patch-minor', github_actions: 'owner' }, ownRules: SQAG_OWN_RULES(), files: { [security.WORKFLOW_REL]: workflow } });
  const settings = { allow_auto_merge: false };
  const read = made.ctx.cli.securityReader;
  made.ctx.cli = { ...made.ctx.cli,
    securityReader: slug => ({ ...read(slug), ...settings }),
    securityWriter: (slug, plan) => Object.keys(plan).filter(key => plan[key]).map(setting => {
      made.github.writes.push(['security', setting]);
      if (setting === 'allow_auto_merge') settings.allow_auto_merge = true;
      return { setting, ok: setting === 'allow_auto_merge', reason: setting === 'allow_auto_merge' ? null : 'not-expected' };
    }) };
  return { ...made, settings };
}
test('INT-TK421-1574: protection waiting only on the controller\'s CI fix holds allow auto-merge for that fix, never the owner by hand; once it lands a plain yes turns it on', async t => {
  const waiting = sqagAutoMergeGitHub(t, { ci: CI_SKIPPABLE });
  const shown = await run(waiting.ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err);
  const listed = shown.out.slice(shown.out.indexOf('**Security settings:**'), shown.out.indexOf('\nAgents:'));
  assert.ok(listed.includes('\n- Held for your controller\'s fix: dependency auto-merge: the default branch is not protected the way auto-merge needs; it waits until your controller\'s workflow fix above has landed, then Toolkit turns on allow auto-merge\n'), listed);
  assert.doesNotMatch(shown.out, /change by hand|protection findings/, 'nothing here is the owner\'s by hand, and no pointer to findings that are not shown');
  assert.doesNotMatch(rowOf(shown.out, 'Security settings') || '', /Waiting for you/);
  assert.doesNotMatch(shown.out.split('\n')[1] || '', /Security settings/, 'the top lines name no owner step for it');
  assert.doesNotMatch(shown.out, /Question: Fix the drifted GitHub settings/, 'nothing Toolkit can change now, so nothing is asked');
  const refused = await reply(waiting.ctx, 'yes');
  assert.match(refused.out, /^This was not read as a change: "yes"\./m);
  assert.deepEqual(waiting.github.writes, [], 'a yes with nothing asked writes nothing');

  // The controller's fix has landed: protection is conformant, so the one yes turns on allow auto-merge.
  const fixed = sqagAutoMergeGitHub(t, { ci: CI });
  const asked = await run(fixed.ctx, ['setup']);
  assert.equal(asked.code, 0, asked.err);
  assert.equal(rowOf(asked.out, 'Branch protection and rulesets'), '| Branch protection and rulesets | Set up with governance, as the visibility allows | ON | A. MANDATORY | - |');
  assert.ok(asked.out.includes('\n**Security settings:**\n- Drift: the repository does not allow auto-merge\n'), asked.out);
  assert.doesNotMatch(asked.out, /change by hand|Where on GitHub/, 'what the yes turns on is never a step by hand');
  assert.match(asked.out, /^1\. \*\*Question: Fix the drifted GitHub settings\?\*\*\n {3}- \*\*A\. Yes \(recommended\):\*\* Toolkit turns on allow auto-merge, then reads each one back\. Nothing else changes\.$/m);
  const yes = await reply(fixed.ctx, 'yes');
  assert.equal(yes.code, 0, yes.err);
  assert.deepEqual(fixed.github.writes, [['security', 'allow_auto_merge']], 'the plain yes ran the one fix it was asked');
  assert.equal(fixed.settings.allow_auto_merge, true);
  assert.doesNotMatch(yes.out, /not read as a change|Not confirmed yet|by hand/, yes.out);
});

// PR 1889 G2 round 2 L4: the yes ran the finish while protection was on but this working tree's
// required checks were not merged yet, so allow auto-merge could not be turned on. Red before: the
// finish put that wait in its retry list, so the reply said "Not confirmed yet: allow auto-merge waits
// until ... Say refresh governance to try again", a failed run for something only the merge fixes. Now
// it is held for the controller, as the summary already says, and nothing is retried.
test('allow auto-merge waiting for this working tree\'s required checks to merge is held for the controller after the yes, never a failed run', async t => {
  const unmerged = sqagAutoMergeGitHub(t, { ci: CI });
  // The merged programme file requires only plain-text; this working tree's adds validate, not merged yet.
  const merged = JSON.parse(fs.readFileSync(path.join(unmerged.ctx.repo, '.github', 'toolkit-programme.json'), 'utf8'));
  const binding = { status: 'ok', text: JSON.stringify({ ...merged, required_checks: ['plain-text'] }) };
  const settings = { ...unmerged.settings, alerts: 'disabled' };
  const read = unmerged.ctx.cli.securityReader;
  unmerged.ctx.cli = { ...unmerged.ctx.cli,
    securityReader: slug => ({ ...read(slug), ...settings, binding }),
    securityWriter: (slug, plan) => Object.keys(plan).filter(key => plan[key]).map(setting => {
      unmerged.github.writes.push(['security', setting]);
      if (setting === 'alerts') settings.alerts = 'enabled';
      return { setting, ok: setting === 'alerts', reason: setting === 'alerts' ? null : 'not-expected' };
    }) };
  const shown = await run(unmerged.ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err || shown.out);
  assert.ok(shown.out.includes('Held for your controller\'s fix: dependency auto-merge waits until the required checks in this working tree\'s programme file are merged, then Toolkit turns on allow auto-merge'), shown.out);
  assert.match(shown.out, /Question: Fix the drifted GitHub settings/, 'the alerts are asked');
  const yes = await reply(unmerged.ctx, 'yes');
  assert.equal(yes.code, 0, yes.err || yes.out);
  assert.deepEqual(unmerged.github.writes, [['security', 'alerts']], 'only what was asked is written');
  assert.doesNotMatch(yes.out, /Not confirmed yet|try again/, yes.out);
  assert.match(yes.out, /Held for your controller's fix, some dependency and security settings: allow auto-merge waits until the required checks in this working tree's programme file are merged; then Toolkit turns it on\./, yes.out);
  assert.doesNotMatch(yes.out, /Waiting for you|by hand/, 'nothing here is the owner\'s');
});

// A private repository on GitHub Free: no rulesets, no branch protection, the paid security features off.
const onGitHubFree = free => {
  const read = free.ctx.cli.securityReader;
  const notPublic = { visibility: 'private', secret_scanning: 'not-on-plan', push_protection: 'not-on-plan', code_scanning: 'not-on-plan', private_reporting: 'not-on-plan' };
  free.ctx.cli = { ...free.ctx.cli,
    rulesetReader: () => ({ ok: false, reason: 'plan-has-no-rulesets' }),
    protectionReader: () => ({ ok: false, reason: 'plan-has-no-protection' }),
    securityReader: slug => ({ ...read(slug), ...notPublic }) };
  return free;
};

// PR 1889 G2 round 2 L5: GitHub Free does not enforce default-branch protection on a private repository,
// so Dependabot auto-merge can never be set up there. Red before: S7 read it as drift, SECURITY_AUTO_MERGE
// was saved and every session start said the settings had drifted. Now S7 is not on the plan: no drift
// saved, no session note, and the summary still names it as not available.
test('on GitHub Free (private), dependency auto-merge is not on the plan: no drift saved and no session note every session', async t => {
  const parts = require(path.join(scripts, 'toolkit-governance-parts.cjs'));
  const conformance = require(path.join(scripts, 'toolkit-governance-conformance.cjs'));
  const free = onGitHubFree(sqagAutoMergeGitHub(t, { ci: CI }));
  const shown = await run(free.ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err || shown.out);
  assert.ok(shown.out.includes('Not available on GitHub Free: dependency auto-merge, which needs default-branch protection'), shown.out);
  assert.doesNotMatch(shown.out, /change by hand|Waiting for you: dependency auto-merge/, 'nothing here is the owner\'s');
  const state = governance.governanceState(free.ctx.repo, free.ctx.registryOptions);
  const note = parts.sessionLines(state, free.ctx.registryOptions, { store: null }).find(line => /settings have drifted/.test(line)) || '';
  assert.equal(note, '', 'no drift note at session start');
  const { rulesetReader, protectionReader, securityReader } = free.ctx.cli;
  const findings = conformance.settingsReads(state, { ...free.ctx.registryOptions, rulesetReader, protectionReader, securityReader }).findings;
  assert.equal(findings.find(item => item.id === 'SECURITY_AUTO_MERGE'), undefined, 'the background check saves no auto-merge drift');
  const info = findings.find(item => item.id === 'SECURITY_AUTO_MERGE_NOT_ON_PLAN');
  assert.ok(info, 'the check names why it is not required');
  assert.equal(info.severity, 'info');
  assert.match(info.message, /GitHub Free does not enforce default-branch protection on a private repository/);
});

// PR 1966 G2 round 1 L1: the same repository with Toolkit's auto-merge workflow missing or an older copy still
// names dependency auto-merge as not available. Red before: S7 had no protection line to name GitHub Free from.
test('on GitHub Free (private), dependency auto-merge is named as not available even while its workflow is missing or older', async t => {
  const security = require(path.join(scripts, 'toolkit-governance-security.cjs'));
  for (const [name, change] of [
    ['missing', file => fs.rmSync(file)],
    ['an older copy', file => fs.writeFileSync(file, `${fs.readFileSync(file, 'utf8')}# an older Toolkit copy\n`)],
  ]) {
    const free = onGitHubFree(sqagAutoMergeGitHub(t, { ci: CI }));
    change(path.join(free.ctx.repo, ...security.WORKFLOW_REL.split('/')));
    const shown = await run(free.ctx, ['setup']);
    assert.equal(shown.code, 0, shown.err || shown.out);
    assert.ok(shown.out.includes(`${security.WORKFLOW_REL} ${name === 'missing' ? 'is missing' : 'is an older Toolkit copy'}`), `${name}: the workflow drift is still shown\n${shown.out}`);
    assert.ok(shown.out.includes('Not available on GitHub Free: dependency auto-merge, which needs default-branch protection'), `${name}\n${shown.out}`);
    assert.equal(shown.out.split('dependency auto-merge, which needs default-branch protection').length - 1, 1, `${name}: said once`);
  }
});

// G2 round 1 (g2-1546-s4) M1, kept as a test: the session-start note the same summary read saves
// promises the owner a yes only where that summary asks the settings question. Red before (b12c3cd):
// in the held SQAG shape the note told the agent to promise a yes, and the summary refused it.
test('INT-TK421-1574: the session note promises the owner a yes only where refresh governance asks for it', async t => {
  const parts = require(path.join(scripts, 'toolkit-governance-parts.cjs'));
  const noteOf = ctx => {
    const state = governance.governanceState(ctx.repo, ctx.registryOptions);
    return parts.sessionLines(state, ctx.registryOptions, { store: null }).find(line => /settings have drifted/.test(line)) || '';
  };
  const waiting = sqagAutoMergeGitHub(t, { ci: CI_SKIPPABLE });
  const shown = await run(waiting.ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err);
  assert.doesNotMatch(shown.out, /Question: Fix the drifted GitHub settings/);
  const held = noteOf(waiting.ctx);
  assert.match(held, /Dependabot auto-merge is not fully set up/, 'the drift is still named');
  assert.doesNotMatch(held, /yes|nothing waits on it/, 'no yes is promised while refresh governance asks nothing, and it does wait');
  assert.match(held, /ask them nothing about it/);
  // G2 round 1 (g2-1546-s4) L2: the governance check names the same one route. Red before (b12c3cd):
  // "`toolkit governance security` fixes the settings and the workflow", which fixes neither here.
  const conformance = require(path.join(scripts, 'toolkit-governance-conformance.cjs'));
  const state = governance.governanceState(waiting.ctx.repo, waiting.ctx.registryOptions);
  const { rulesetReader, protectionReader, securityReader } = waiting.ctx.cli;
  const s7 = conformance.settingsReads(state, { ...waiting.ctx.registryOptions, rulesetReader, protectionReader, securityReader }).findings.find(item => item.id === 'SECURITY_AUTO_MERGE');
  assert.ok(s7, 'the check names the auto-merge drift');
  assert.doesNotMatch(s7.message, /governance security/);
  assert.match(s7.message, /Refresh governance shows who it waits on and asks one question for what Toolkit can fix now; a binding change goes through a pull request\.$/);

  const fixed = sqagAutoMergeGitHub(t, { ci: CI });
  const asked = await run(fixed.ctx, ['setup']);
  assert.equal(asked.code, 0, asked.err);
  assert.match(asked.out, /Question: Fix the drifted GitHub settings/);
  assert.match(noteOf(fixed.ctx), /their yes to that question fixes it \(you run refresh governance and send their yes as its answer; they run no command\)/, 'the question it asks keeps the promise');
  const yes = await reply(fixed.ctx, 'yes');
  assert.equal(yes.code, 0, yes.err);
  assert.deepEqual(fixed.github.writes, [['security', 'allow_auto_merge']]);
});

// G-4e edge (G2 round 1, L5): an update opened before the refresh added a check says so, and how to
// end with one binding pull request.
test('an update already open while Toolkit\'s refresh pull request adds a check it lacks says to merge the refresh first', async t => {
  const ctx = fixture(t, { quiet: true, minToolkit: '3.137.0', requiredChecks: [], commitFiles: { '.github/workflows/plain-text.yml': PLAIN_TEXT } });
  ctx.cli = { ...QUIET, protectionReader: protectedBy(RULESET_CHECK), switchTransport: {
    openProgrammeUpdate: () => ({ number: 30, url: `https://github.com/${SLUG}/pull/30` }),
    openRefresh: () => ({ number: 40, url: `https://github.com/${SLUG}/pull/40`, checks: ['personal-data', 'plain-text'] }),
  } };
  const shown = await run(ctx, ['setup']);
  assert.ok(shown.out.split('\n').includes(`- **Programme file:** An update waits in https://github.com/${SLUG}/pull/30, but Toolkit's refresh pull request https://github.com/${SLUG}/pull/40 adds the personal-data check, which that update does not list. The refresh pull request comes first (its checks run first, then Toolkit's merge card asks you here); then tell your agent to close the update and say toolkit governance, so one update covers it too.`), shown.out);
  assert.match(shown.out.trim().split(/\n\s*\n/).at(-1), /merge it with gh pr merge 40 --merge /, 'the refresh pull request comes first, never the update it supersedes');
  assert.doesNotMatch(shown.out, /Question: Bring the programme file/);
});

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
  assert.equal(rowOf(shown.out, 'Branch protection and rulesets'), '| Branch protection and rulesets | Set up with governance, as the visibility allows | OUT OF DATE - On: 1 item; For your controller: 1 item, listed below | A. MANDATORY | - |');
  assert.ok(shown.out.includes(`\n- Your controller fixes this in a pull request: ${CI_LINE}. Filed as #41 under #1.\n`), shown.out);
  assert.deepEqual(tracker.issues.map(issue => [issue.number, issue.parent, issue.title]), [[41, 1, 'CI: Required check "validate" can be skipped and still count as passed (.github/workflows/ci.yml)']]);
  assert.ok(tracker.issues[0].body.split('\n').includes('**File:** `.github/workflows/ci.yml`'), tracker.issues[0].body);
  assert.deepEqual(github.writes, [], 'no GitHub setting is written');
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

// ---- the one table: five columns, a status word, the owner's choices first ---------------------
// Table-driven over facts the summary draws from, with example names only. A settings branch is a
// read in the shape protectionOffer and settingsRows take (checks P1 to P6 as the readers give them).
const TABLE_HEADER = '| What | Description | Status | Recommended | Other options |';
const STATUS_WORD = /^(?:ON|OFF|UPDATED|OUT OF DATE|NOT SET UP|NOT AVAILABLE)(?: - .+)?$/;
const CHECKS_OK = () => ({ P1: { status: 'ok', details: [], missing: [], extra: [] }, P2: { status: 'ok', details: [] }, P3: { status: 'ok', details: [], missing: [] }, P4: { status: 'ok', details: [] }, P5: { status: 'ok', details: [] }, P6: { status: 'ok', details: [] } });
const BRANCH = (checks = {}) => ({ status: 'drift', reason: null, toolkit_ruleset: null, checks: { ...CHECKS_OK(), ...checks } });
const CONFORMANT_BRANCH = { status: 'conformant', reason: null, toolkit_ruleset: null, checks: CHECKS_OK() };
const CONFORMANT_SECURITY = { status: 'conformant', fixes: {}, checks: {} };
const settingsOf = branch => summary.settingsRows({ rulesetResult: { status: 'present' }, keepState: null, protectionResult: branch, securityResult: CONFORMANT_SECURITY });
const NO_JOB = 'no workflow job is named "ghost-check"';
// Protection waits on a check no job produces; its weakness is filed as task #41 under parent #1.
const WAITS_ON_TASK = BRANCH({
  P1: { status: 'drift', details: ['"ghost-check" is required but not in the binding'], missing: ['ghost-check'], extra: [] },
  P3: { status: 'drift', details: [NO_JOB], missing: ['ghost-check'], findings: [{ kind: 'no-producer', check: 'ghost-check', file: null, unverified: false, detail: NO_JOB }] },
});
const TASK_41 = { note: NO_JOB, task: { state: 'filed', number: 41, parent: 1 } };
// Protection waits for the owner by hand on two items (the automation shape: "Waiting for you" twice).
const WAITING_TWO = BRANCH({ P1: { status: 'drift', details: ['"lint" is required but not in the binding', '"docs" is required but not in the binding'], missing: [], extra: ['lint', 'docs'] } });
const ALL_FILES = new Set([
  '.github/workflows/toolkit-programme-sweep.yml', '.github/workflows/toolkit-programme-sweep-gate.yml',
  require(path.join(scripts, 'toolkit-cloud-workflows-copied.cjs')).SWEEP_WORKFLOW, require(path.join(scripts, 'toolkit-governance-security.cjs')).WORKFLOW_REL,
  '.github/workflows/plain-text.yml', require(path.join(scripts, 'toolkit-cloud-workflows-copied.cjs')).COPIED_FILES['personal-data-guard'][0],
]);
const COMPLETE = Object.freeze({
  repository: SLUG, defaultBranch: 'main', store: { repository: 'toolkit-test-fixture/TRANSPORT-card', state: 'usable' }, parents: [1],
  task: { auto_merge: 'after-gates', merge_train: 'on' }, requiredChecks: ['plain-text'], finish: null, drift: null, files: ALL_FILES,
  permissions: { checked: true, app: 'Claude Code', missing: 0, stale: 0 }, app: { variable: 'found', secret: 'found' }, appCommand: null,
  copies: null, doneWhen: null, stale: null, controller: { holder: null }, unread: null, settings: settingsOf(CONFORMANT_BRANCH),
});
const FIXTURES = {
  'a complete repository': COMPLETE,
  'a store, App and permissions still to set, with copies and a DONE WHEN backfill': { ...COMPLETE, store: { repository: 'toolkit-test-fixture/TRANSPORT-card', state: 'not-private' }, app: null, appCommand: 'x', permissions: { checked: true, app: 'Claude Code', missing: 2, stale: 1, update: 'x' }, copies: { files: 1 }, doneWhen: { pages: [7], missing: [8] } },
  'GitHub not read in this run': { ...COMPLETE, settings: null, unread: 'this run does not read GitHub' },
  'protection waiting for the owner, with two items': { ...COMPLETE, settings: settingsOf(WAITING_TWO) },
  'protection waiting for a controller task that is filed': { ...COMPLETE, settings: summary.withTasks(settingsOf(WAITS_ON_TASK), [TASK_41]) },
};

for (const [name, facts] of Object.entries(FIXTURES)) {
  test(`the summary table has five columns, Status starts with a status word, and every MANDATORY row comes after the owner's choices: ${name}`, () => {
    for (const text of [summary.renderSummary({ ...facts, liveLanes: 1 }), summary.renderFinalTable({ ...facts, liveLanes: 1 }).join('\n')]) {
      assert.equal(text.split('\n').find(line => line.startsWith('| What |')), TABLE_HEADER);
      const rows = tableOf(text);
      assert.ok(rows.length > 2, 'the table has rows');
      assert.deepEqual(rows.slice(0, 2).map(line => cellsOf(line)[0]), ['Governance', 'Auto-merge'], 'the owner\'s choices first');
      const firstMandatory = rows.findIndex(line => cellsOf(line)[3] === 'A. MANDATORY');
      for (const [index, line] of rows.entries()) {
        const cells = cellsOf(line);
        assert.equal(cells.length, 5, line);
        assert.match(cells[2], STATUS_WORD, `Status starts with a status word: ${line}`);
        assert.ok(['A. CURRENT', 'A. MANDATORY'].includes(cells[3]), line);
        assert.ok(cells[4].length > 0, line);
        if (index >= firstMandatory) assert.equal(cells[3], 'A. MANDATORY', `every MANDATORY row after every other row: ${line}`);
      }
    }
  });
}

test('the summary and the final table carry no Controller row; the Next line shows only while the parent has state and no controller holds it', () => {
  for (const [controller, next] of [
    [{ holder: null }, true],
    [{ holder: 'toolkit-setup' }, true],
    [{ holder: 'claude-code-desktop-controller-4' }, false],
    // No parent document yet: a takeover would find nothing to take (programme-takeover STATE_MISSING).
    [null, false],
    // Not read here: never shown as no controller.
    [undefined, false],
  ]) {
    for (const text of [summary.renderSummary({ ...COMPLETE, controller }), summary.renderFinalTable({ ...COMPLETE, controller }).join('\n')]) {
      assert.equal(rowOf(text, 'Controller'), undefined, String(controller));
      assert.equal(/^\| [^\n]*\|\n\nNext: type controller takeover in a new chat\.$/m.test(text), next, `${String(controller)}: ${text}`);
    }
  }
});

test('a parent with no programme state yet is NOT SET UP and is a step left, so the top line is never on and ready', () => {
  const text = summary.renderSummary({ ...COMPLETE, controller: null });
  assert.equal(rowOf(text, 'Parent issue'), `| Parent issue | Tracks every task as a sub-issue | NOT SET UP - #${COMPLETE.parents[0]}: no programme state yet | A. MANDATORY | - |`);
  assert.doesNotMatch(text.split('\n')[0], /on and ready/);
  assert.match(text, /has no programme state yet, so the sweep cannot draw it\. Say toolkit governance to finish setup, which writes it\./);
  assert.equal(rowOf(summary.renderSummary({ ...COMPLETE, controller: { holder: null } }), 'Parent issue'), undefined, 'a parent in place needs no row');
  assert.equal(rowOf(summary.renderSummary({ ...COMPLETE, parents: [] }), 'Parent issue'), '| Parent issue | Tracks every task as a sub-issue | NOT SET UP | A. MANDATORY | - |');
  assert.equal(rowOf(summary.renderSummary({ ...COMPLETE, requiredChecks: [] }), 'Required checks'), '| Required checks | Every pull request passes these first | NOT SET UP - none listed | A. MANDATORY | - |');
});

test('the top line is never on and ready beside a Disabled row that waits for the owner, and one line says what waits', () => {
  const text = summary.renderSummary(FIXTURES['protection waiting for the owner, with two items']);
  assert.equal(text.split('\n')[0], '**Governance: on, not ready: 2 steps left.**');
  assert.ok(text.split('\n').includes('Waiting for you: Branch protection and rulesets.'), text);
  assert.doesNotMatch(text, /on and ready/);
  assert.equal(rowOf(text, 'Branch protection and rulesets'), '| Branch protection and rulesets | Set up with governance, as the visibility allows | OUT OF DATE - On: 1 item; Waiting for you: 2 items, listed below | A. MANDATORY | - |');
  assert.equal(summary.renderSummary(COMPLETE).split('\n')[0], '**Governance: on and ready.**', 'with everything in place it is still ready');
});

test('filed controller tasks have no row; the protection row names the first task it waits on, and an unfiled one is one row', () => {
  const text = summary.renderSummary(FIXTURES['protection waiting for a controller task that is filed']);
  assert.equal(rowOf(text, 'Controller tasks'), undefined);
  assert.equal(rowOf(text, 'Branch protection and rulesets'), '| Branch protection and rulesets | Set up with governance, as the visibility allows | OUT OF DATE - waits for task #41 (first in the queue) | A. MANDATORY | - |');
  assert.match(text, /^- Your controller fixes this in a pull request: no workflow job is named "ghost-check"\. Filed as #41 under #1\.$/m, 'the filed task is named under the table');
  const unfiled = summary.renderSummary({ ...COMPLETE, settings: summary.withTasks(settingsOf(WAITS_ON_TASK), [{ note: NO_JOB, task: { state: 'not-filed', reason: 'GitHub refused' } }]) });
  assert.deepEqual(tableOf(unfiled).filter(line => line.includes('Controller tasks')), ["| Controller tasks | Fixes for this repository's CI, for your controller | OUT OF DATE - 1 task under #1; 1 not filed yet | A. MANDATORY | - |"]);
});

test('a settings yes names the two settings rows in one line, and a summary prints one table', () => {
  const facts = { ...COMPLETE, settings: settingsOf(WAITS_ON_TASK) };
  assert.equal(summary.settingsStatusLine(facts), 'Status now: Branch protection and rulesets OUT OF DATE; Security settings ON.');
  assert.equal(summary.renderSummary(COMPLETE).split('\n').filter(line => line.startsWith('| What |')).length, 1, 'one table per summary');
  // The one renderer puts the owner's choices before the MANDATORY rows, whatever order it is given.
  assert.deepEqual(summary.tableLines([['B', 'b', 'ON', 'A. MANDATORY', '-'], ['A', 'a', 'OFF', 'A. CURRENT', 'B. ON'], ['C', 'c', 'ON', 'A. MANDATORY', '-']]).slice(2),
    ['| A | a | OFF | A. CURRENT | B. ON |', '| B | b | ON | A. MANDATORY | - |', '| C | c | ON | A. MANDATORY | - |']);
});

test('setup ends with the TOOLKIT_REF line, and the setup pull request shows the same table for what it sets', () => {
  const final = summary.renderFinalTable(COMPLETE);
  assert.equal(final.at(-1), 'The cloud workflows run Toolkit main; to hold this repository on one Toolkit commit, set its TOOLKIT_REF repository variable to that commit.');
  assert.doesNotMatch(summary.renderSummary(COMPLETE), /TOOLKIT_REF/, 'said once, at the end of setup');
  // The setup pull request: the rows its programme file sets, rendered by the same table, equal to the summary's rows.
  const binding = { governance: 'enabled', ...governance.autoMergeChanges(true), store: { repository: COMPLETE.store.repository } };
  const pr = summary.proposalTable(binding);
  assert.deepEqual(pr, [TABLE_HEADER, '|---|---|---|---|---|',
    '| Governance | Turns governance on | ON | A. CURRENT | B. OFF |',
    '| Auto-merge | PRs, merge trains, dependabot | ON | A. CURRENT | B. OFF |',
    '| Transport Store | To store evidence and data | ON - toolkit-test-fixture/TRANSPORT-card | A. MANDATORY | B. Change Location |']);
  for (const line of pr.slice(2)) assert.ok(tableOf(summary.renderSummary(COMPLETE)).includes(line), `the same row in the summary: ${line}`);
  for (const line of pr.slice(2)) assert.ok(final.includes(line), `the same row at setup's end: ${line}`);
  assert.deepEqual(summary.proposalTable({ governance: 'enabled', task_prs: { auto_merge: 'off' } }).slice(2), ['| Governance | Turns governance on | ON | A. CURRENT | B. OFF |', '| Auto-merge | PRs, merge trains, dependabot | OFF | A. CURRENT | B. ON |']);
  assert.deepEqual(summary.proposalTable({ governance: 'disabled' }).slice(2), ['| Governance | Turns governance on | OFF | A. CURRENT | B. ON |']);
  assert.equal(tableOf(summary.renderSummary({ ...COMPLETE, task: { auto_merge: 'after-gates', merge_train: 'off' } }))[1], '| Auto-merge | PRs, merge trains, dependabot | ON - merge trains off | A. CURRENT | B. OFF |');
  // The row never says more than the file: a part the one answer does not reach yet is named.
  assert.equal(summary.proposalTable({ governance: 'enabled', task_prs: { auto_merge: 'after-gates' } })[3], '| Auto-merge | PRs, merge trains, dependabot | ON - Dependabot off | A. CURRENT | B. OFF |');
  assert.equal(tableOf(summary.renderSummary({ ...COMPLETE, task: { auto_merge: 'after-gates', merge_train: 'off', dependency: 'off' } }))[1], '| Auto-merge | PRs, merge trains, dependabot | ON - merge trains off, Dependabot off | A. CURRENT | B. OFF |');
});

// The DONE WHEN backfill under a controller (#1592 DELTA-2 row C6). The failure this prevents: a setup
// run in a second chat offered "say convert done-when rows" while a working controller held the parent,
// so the owner's answer rewrote task pages that controller's refresh draws. Under a real holder the
// sweep's DONE_WHEN_ROWS_MISSING finding already asks the controller, so the row names it instead.
test('the DONE WHEN backfill is offered only while no real controller holds the parent', () => {
  const pages = { pages: [7], missing: [8] };
  // facts.controller is the parent document's { holder } (programme.cjs ownerParentHolder), or null with none.
  const held = summary.renderSummary({ ...COMPLETE, doneWhen: pages, controller: { holder: 'claude-code-desktop-controller-4' } });
  assert.equal(rowOf(held, 'Task DONE WHEN rows'), '| Task DONE WHEN rows | Progress rows on each open task | OUT OF DATE - 1 page has plain rows (#7), for your controller to convert; 1 without rows for the controller to write (#8) | A. MANDATORY | - |');
  assert.doesNotMatch(held, /convert done-when rows/, 'no backfill offer under a real controller');
  assert.doesNotMatch(held, /Waiting for you: [^\n]*Task DONE WHEN rows/, 'the rows are the controller\'s, not a step for the owner');
  assert.equal(summary.rowConversionOffered({ ...COMPLETE, doneWhen: pages, controller: { holder: 'claude-code-desktop-controller-4' } }), false);
  // No parent state yet, no holder, the setup-only holder, or a holder not read here: offered as before.
  for (const controller of [null, { holder: null }, { holder: 'toolkit-setup' }, undefined]) {
    const text = summary.renderSummary({ ...COMPLETE, doneWhen: pages, controller });
    assert.match(rowOf(text, 'Task DONE WHEN rows'), /1 page has plain rows \(#7\); say convert done-when rows; 1 without rows for the controller to write \(#8\) \| A\. MANDATORY \| - \|$/, String(controller));
    assert.equal(summary.rowConversionOffered({ ...COMPLETE, doneWhen: pages, controller }), true, String(controller));
  }
  assert.equal(summary.rowConversionOffered({ ...COMPLETE, doneWhen: { pages: [], missing: [8] }, controller: null }), false, 'nothing to convert, nothing offered');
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

// INT-TK421-1527: the table has no NOT CHECKED. A row whose live state could not be read shows what
// Toolkit's own records hold and says it was not read; the run raises it, with why, to its agent; a run
// offline by design raises nothing, and a row that was read is never on the list.
test('rows GitHub could not answer for show the records, are listed for the agent, and a deliberate offline run raises none', () => {
  const facts = { repository: 'acme/app', store: { repository: 'acme/TRANSPORT-app', state: null }, task: {}, permissions: { checked: true, app: 'Claude Code', missing: 0, stale: 0 },
    app: { variable: 'unverified', secret: 'unverified', reason: 'gh-unavailable' } };
  const { rows, unread } = summary.summaryRows(facts);
  assert.deepEqual(unread.map(item => item.key), ['store', 'app', 'protection', 'security', 'workflows', 'guards'], 'permissions was read, so it is not listed');
  for (const [part, , state] of rows) assert.doesNotMatch(state, /NOT CHECKED|UNREAD/, part);
  const cell = part => rows.find(row => row[0] === part)[2];
  assert.equal(cell('Transport Store'), 'ON - acme/TRANSPORT-app; not read just now');
  assert.equal(cell('GitHub App'), 'ON - per the programme file; not read just now');
  // This computer's last read of the App, where one is saved, is what the row shows.
  const saved = { app: { variable: 'missing', secret: 'missing' }, checked_at: '2026-11-20T08:00:00Z' };
  assert.equal(summary.summaryRows({ ...facts, appSaved: saved }).rows.find(row => row[0] === 'GitHub App')[2], 'NOT SET UP - last read 2026-11-20; not read just now');
  // One line for the agent, joined to the Agents paragraph; none when every row was read.
  const line = summary.unreadAgentLine(unread);
  assert.match(line, /^Also: Toolkit could not read Transport Store, GitHub App, Branch protection and rulesets, Security settings, Cloud workflows and Guards just now \(/);
  assert.match(line, /not a live read\. Find out why and fix it yourself [^]*ask the owner only for a step that is truly theirs, as a plain ask\. Then run this command again to read them; until they are read, each session start here names them\.$/);
  assert.doesNotMatch(line, /\n/);
  assert.equal(summary.unreadAgentLine([]), null);
  // Offline by design: the same record cells, and nothing raised.
  const offline = summary.summaryRows({ ...facts, offline: true });
  assert.deepEqual(offline.unread, []);
  assert.equal(offline.rows.find(row => row[0] === 'Transport Store')[2], 'ON - acme/TRANSPORT-app; not read just now');
  // The store's last background check, used because GitHub did not answer now: shown as that record and
  // raised, with no owner step for a state no read showed now.
  for (const [state, shown] of [['usable', 'ON - acme/TRANSPORT-app, last read 2026-11-20; not read just now'], ['missing', /^NOT SET UP - acme\/TRANSPORT-app .*, last read 2026-11-20; not read just now$/]]) {
    const savedStore = summary.summaryRows({ ...facts, store: { repository: 'acme/TRANSPORT-app', state, saved: true, checked_at: '2026-11-20T08:00:00Z' } });
    const storeCell = savedStore.rows.find(row => row[0] === 'Transport Store')[2];
    if (typeof shown === 'string') assert.equal(storeCell, shown); else assert.match(storeCell, shown);
    assert.ok(savedStore.unread.some(item => item.key === 'store'), state);
    assert.deepEqual(savedStore.steps.filter(step => step.part === 'Transport Store'), [], state);
  }
  // Settings not read, the turn-on record all on: each row says it is that record, and both are raised.
  const finish = { on: ['the no-force-push ruleset', 'default-branch protection', 'the free dependency and security settings'], unavailable: [], held: [] };
  const fromRecord = summary.summaryRows({ ...facts, settings: null, unread: 'GitHub could not be read just now', finish });
  const recordCell = part => fromRecord.rows.find(row => row[0] === part)?.[2];
  assert.match(recordCell('Branch protection and rulesets'), /^ON - .*per the turn-on record; not read just now$/);
  assert.match(recordCell('Security settings'), /^ON - .*per the turn-on record; not read just now$/);
  assert.ok(['protection', 'security'].every(key => fromRecord.unread.some(item => item.key === key && item.why === 'GitHub could not be read just now')), JSON.stringify(fromRecord.unread));
});

// A run offline by design (a test registry or TOOLKIT_GOVERNANCE_OFFLINE=1, no GitHub settings reader)
// read nothing, so the rows an earlier run could not read stay saved until a real read takes them off.
test('an offline setup run leaves the saved unread rows in place', async t => {
  const parts = require(path.join(scripts, 'toolkit-governance-parts.cjs'));
  const ctx = fixture(t, { quiet: true });
  ctx.cli = QUIET;
  const id = governance.governanceState(ctx.repo, ctx.registryOptions).repository_id;
  parts.recordUnread(ctx.registryOptions, id, [{ key: 'protection', why: 'the GitHub CLI could not run' }], { repository: SLUG });
  const shown = await run(ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err);
  assert.deepEqual(parts.unreadOf(ctx.registryOptions, SLUG)?.unread, [{ key: 'protection', why: 'the GitHub CLI could not run' }]);
});
