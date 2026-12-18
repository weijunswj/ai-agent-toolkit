'use strict';

// The governance table (INT-TK421-1738): its numbers, words and live reads, a row changed by its number, and
// setup's last screen. Drawn mostly from facts as data; toolkit-governance-summary.test.cjs runs the whole
// summary. Red before: rows had no number, ON came from files and saved choices, and Recommended said MANDATORY.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { ALL_FILES, CHECKS_OK, CONFORMANT_BRANCH, CONFORMANT_SECURITY, settingsOf, tableOf, cellsOf, rowOf, lastLine, running, SLUG, fixture, QUIET, run, reply, askAgain } = require('./support/governance-summary-fixture.cjs');

const scripts = path.join(__dirname, '..', 'scripts');
const governance = require(path.join(scripts, 'toolkit-governance-state.cjs'));
const gate = require(path.join(scripts, 'toolkit-governance-gate.cjs'));
const summary = require(path.join(scripts, 'toolkit-governance-summary.cjs'));
const journey = require(path.join(scripts, 'toolkit-governance-journey.cjs'));

// ---- the one table: five columns, a status word, the owner's choices first ---------------------
// Table-driven over facts the summary draws from, with example names only. A settings branch is a
// read in the shape protectionOffer and settingsRows take (checks P1 to P6 as the readers give them).
const TABLE_HEADER = '| # | What | Description | Status | Recommended | Other options |';
const STATUS_WORD = /^(?:ON|OFF|UPDATED|OUT OF DATE|NOT SET UP|NOT AVAILABLE|NOT READ|\d OF \d ON)(?: - .+)?$/;
const BRANCH = (checks = {}) => ({ status: 'drift', reason: null, toolkit_ruleset: null, checks: { ...CHECKS_OK(), ...checks } });
const NO_JOB = 'no workflow job is named "ghost-check"';
// Protection waits on a check no job produces; its weakness is filed as task #41 under parent #1.
const WAITS_ON_TASK = BRANCH({
  P1: { status: 'drift', details: ['"ghost-check" is required but not in the binding'], missing: ['ghost-check'], extra: [] },
  P3: { status: 'drift', details: [NO_JOB], missing: ['ghost-check'], findings: [{ kind: 'no-producer', check: 'ghost-check', file: null, unverified: false, detail: NO_JOB }] },
});
const TASK_41 = { note: NO_JOB, task: { state: 'filed', number: 41, parent: 1 } };
// Protection waits for the owner by hand on two items (the automation shape: "Waiting for you" twice).
const WAITING_TWO = BRANCH({ P1: { status: 'drift', details: ['"lint" is required but not in the binding', '"docs" is required but not in the binding'], missing: [], extra: ['lint', 'docs'] } });
const COMPLETE = Object.freeze({
  repository: SLUG, defaultBranch: 'main', store: { repository: 'toolkit-test-fixture/TRANSPORT-card', state: 'usable' }, parents: [1],
  task: { auto_merge: 'after-gates', merge_train: 'on' }, requiredChecks: ['plain-text'], finish: null, drift: null, files: ALL_FILES,
  permissions: { checked: true, app: 'Claude Code', missing: 0, stale: 0 }, app: { variable: 'found', secret: 'found', access: { state: 'complete' } }, appCommand: null,
  copies: null, doneWhen: null, stale: null, controller: { holder: null }, unread: null, maxLanes: 9, settings: settingsOf(CONFORMANT_BRANCH),
});
const FIXTURES = {
  'a complete repository': COMPLETE,
  'a store, App and permissions still to set, with copies and a DONE WHEN backfill': { ...COMPLETE, store: { repository: 'toolkit-test-fixture/TRANSPORT-card', state: 'not-private' }, app: null, appCommand: 'x', permissions: { checked: true, app: 'Claude Code', missing: 2, stale: 1, update: 'x' }, copies: { files: 1 }, doneWhen: { pages: [7], missing: [8] } },
  'GitHub not read in this run': { ...COMPLETE, settings: null, unread: 'this run does not read GitHub' },
  'protection waiting for the owner, with two items': { ...COMPLETE, settings: settingsOf(WAITING_TWO) },
  'protection waiting for a controller task that is filed': { ...COMPLETE, settings: summary.withTasks(settingsOf(WAITS_ON_TASK), [TASK_41]) },
};

for (const [name, facts] of Object.entries(FIXTURES)) {
  test(`the table has six columns, its rows in number order, Status starts with a status word and Recommended says CURRENT or what to do: ${name}`, () => {
    for (const text of [summary.renderSummary({ ...facts, liveLanes: 1 }), summary.renderSummary({ ...facts, liveLanes: 1 }, { finished: true })]) {
      assert.equal(text.split('\n').find(line => line.startsWith('| # |')), TABLE_HEADER);
      const rows = tableOf(text);
      assert.deepEqual(rows.slice(0, 2).map(line => cellsOf(line)[0]), ['Governance', 'Auto-merge']);
      const order = rows.map(line => Number(line.split(' | ')[0].slice(2).split('.')[1] || 0));
      assert.deepEqual(order, [...order].sort((a, b) => a - b));
      for (const line of rows) {
        const cells = cellsOf(line);
        assert.equal(cells.length, 5, line);
        assert.match(cells[2], STATUS_WORD, `Status starts with a status word: ${line}`);
        // Never MANDATORY (INT-TK421-1738 point 5): CURRENT exactly where the status is fine.
        assert.ok(['A. CURRENT', 'A. UPDATE', 'A. SET UP', 'A. CHECK AGAIN'].includes(cells[3]), line);
        assert.equal(/^(?:OUT OF DATE|NOT SET UP|NOT READ|\d OF)/.test(cells[2]), cells[3] !== 'A. CURRENT', line);
        assert.ok(cells[4].length > 0, line);
      }
      // Every outdated row is in the list under the table with who fixes it.
      for (const line of rows.filter(row => /^A\. (?:UPDATE|SET UP)$/.test(cellsOf(row)[3]))) {
        assert.ok(text.split('\n').some(said => said.startsWith(`- **${line.split(' | ')[0].slice(2)} ${cellsOf(line)[0]}:** `)), `${line} says who fixes it`);
      }
      assert.doesNotMatch(text.split('\n').slice(0, -1).join('\n'), /^\*\*Next:/m, 'one Next line, the last line');
    }
  });
}

test('the summary and setup\'s last screen carry no Controller row; the takeover is the Next line only while the parent has state and no controller holds it', () => {
  for (const [controller, next] of [
    [{ holder: null }, true],
    [{ holder: 'toolkit-setup' }, true],
    [{ holder: 'claude-code-desktop-controller-4' }, false],
    // No parent document yet: a takeover would find nothing to take (programme-takeover STATE_MISSING).
    [null, false],
    // Not read here: never shown as no controller.
    [undefined, false],
  ]) {
    for (const text of [summary.renderSummary({ ...COMPLETE, controller }), summary.renderSummary({ ...COMPLETE, controller }, { finished: true })]) {
      assert.equal(rowOf(text, 'Controller'), undefined, String(controller));
      assert.equal(lastLine(text) === '**Next: type controller takeover in a new chat.**', next, `${String(controller)}: ${text}`);
    }
  }
});

test('a parent with no programme state yet is NOT SET UP and is a step left, so the top line is never on and ready', () => {
  const text = summary.renderSummary({ ...COMPLETE, controller: null });
  assert.equal(rowOf(text, 'Parent issue'), `| 1.8 | Parent issue | Tracks every task as a sub-issue | NOT SET UP - #${COMPLETE.parents[0]}: no programme state yet | A. SET UP | - |`);
  assert.doesNotMatch(text.split('\n')[0], /on and ready/);
  assert.match(text, /has no programme state yet, so the sweep cannot draw it\. Say toolkit governance to finish setup, which writes it\./);
  assert.equal(rowOf(summary.renderSummary({ ...COMPLETE, controller: { holder: null } }), 'Parent issue'), undefined, 'a parent in place needs no row');
  assert.equal(rowOf(summary.renderSummary({ ...COMPLETE, parents: [] }), 'Parent issue'), '| 1.8 | Parent issue | Tracks every task as a sub-issue | NOT SET UP | A. SET UP | - |');
  assert.equal(rowOf(summary.renderSummary({ ...COMPLETE, requiredChecks: [] }), 'Required checks'), '| 1.9 | Required checks | Every pull request passes these first | NOT SET UP - none listed | A. SET UP | - |');
});

test('the top line is never on and ready beside a Disabled row that waits for the owner, and one line says what waits', () => {
  const text = summary.renderSummary(FIXTURES['protection waiting for the owner, with two items']);
  assert.equal(text.split('\n')[0], '**Governance: on, not ready: 1 step left.**', 'the count is the rows named under it');
  assert.ok(text.split('\n').includes('Waiting for you: Branch protection and rulesets.'), text);
  assert.doesNotMatch(text, /on and ready/);
  assert.equal(rowOf(text, 'Branch protection and rulesets'), '| 1.5 | Branch protection and rulesets | Set up with governance, as the visibility allows | OUT OF DATE - On: 1 item; Waiting for you: 2 items, listed below | A. UPDATE | - |');
  assert.equal(summary.renderSummary(COMPLETE).split('\n')[0], '**Governance: on and ready.**', 'with everything in place it is still ready');
});

// Red before (3.327.0): "Governance: on and ready." stood above a row only the controller can bring up to date.
test('the top line says what is still outdated where nothing waits for the owner, after setup too', () => {
  const task = number => ({ ...COMPLETE, settings: summary.withTasks(settingsOf(WAITS_ON_TASK), [{ note: NO_JOB, task: number ? { state: 'filed', number, parent: 1 } : { state: 'not-filed', why: 'GitHub refused' } }]) });
  const filed = summary.renderSummary(task(41));
  assert.match(filed, /^\*\*Still outdated: 1, each with who fixes it/m);
  assert.equal(filed.split('\n')[0], '**Governance: on, but 1 part is still outdated.**');
  assert.equal(summary.renderSummary(task(null)).split('\n')[0], '**Governance: on, but 2 parts are still outdated.**');
  assert.equal(summary.renderSummary(task(41), { finished: true }).split('\n')[0], `**Governance is on for ${COMPLETE.repository}, but 1 part is still outdated.**`);
  assert.equal(summary.renderSummary({ ...task(41), store: { repository: COMPLETE.store.repository, state: null } }).split('\n')[0], '**Governance: on, but 1 part is still outdated, and not every part could be read just now.**');
  assert.equal(summary.renderSummary(COMPLETE).split('\n')[0], '**Governance: on and ready.**');
  assert.equal(summary.renderSummary(COMPLETE, { finished: true }).split('\n')[0], `**Governance is set up for ${COMPLETE.repository}.**`);
});

test('filed controller tasks have no row; the protection row names the first task it waits on, and an unfiled one is one row', () => {
  const text = summary.renderSummary(FIXTURES['protection waiting for a controller task that is filed']);
  assert.equal(rowOf(text, 'Controller tasks'), undefined);
  assert.equal(rowOf(text, 'Branch protection and rulesets'), '| 1.5 | Branch protection and rulesets | Set up with governance, as the visibility allows | OUT OF DATE - waits for task #41 | A. UPDATE | - |');
  assert.match(text, /^- Your controller fixes this in a pull request: no workflow job is named "ghost-check"\. Filed as #41 under #1\.$/m, 'the filed task is named under the table');
  const unfiled = summary.renderSummary({ ...COMPLETE, settings: summary.withTasks(settingsOf(WAITS_ON_TASK), [{ note: NO_JOB, task: { state: 'not-filed', reason: 'GitHub refused' } }]) });
  assert.deepEqual(tableOf(unfiled).filter(line => line.includes('Controller tasks')), ["| 1.12 | Controller tasks | Fixes for this repository's CI, for your controller | OUT OF DATE - 1 task under #1; 1 not filed yet | A. UPDATE | - |"]);
});

test('a settings yes names the two settings rows in one line, and a summary prints one table', () => {
  const facts = { ...COMPLETE, settings: settingsOf(WAITS_ON_TASK) };
  assert.equal(summary.settingsStatusLine(facts), 'Status now: Branch protection and rulesets OUT OF DATE; Security settings ON.');
  assert.equal(summary.renderSummary(COMPLETE).split('\n').filter(line => line.startsWith('| # |')).length, 1, 'one table per summary');
});

// INT-TK421-1738 points 1 and 7: a row is named by its number, which stays the same when another row is
// hidden. Red before: a number was never read as a change.
test('a row is changed by its number, and a wrong, hidden or finished one is refused in plain words with nothing written', () => {
  const facts = { ...COMPLETE, liveLanes: 'uncapped', copies: { files: 2 } };
  const table = summary.summaryRows(facts).rows;
  const change = (text, options = {}) => summary.parseChange(text, { table, copies: true, ...options });
  for (const [text, want] of [
    ['change 1', { governance: 'off' }], ['Change 1 B', { governance: 'off' }], ['change 1.1', { taskAutoMerge: 'off' }], ['1.1 B', { taskAutoMerge: 'off' }], ['1.1 off', { taskAutoMerge: 'off' }], ['1.1', { taskAutoMerge: 'off' }],
    ['change 1.2', { changeStore: true }], ['change row 1.13', { cleanCopies: true }], ['1.13 A', { cleanCopies: true }], ['1.1 A', { kept: 'Row 1.1 (Auto-merge)' }],
    ['change 1.7 to 3', { liveLanes: 3, said: 'change 1.7 to 3' }], ['1.7 3', { liveLanes: 3, said: '1.7 3' }], ['change 1.7: no cap.', { liveLanes: 'uncapped', said: 'change 1.7: no cap.' }], ['live lanes 5', { liveLanes: 5, said: 'live lanes 5' }],
  ]) assert.deepEqual(change(text), want, text);
  for (const [text, why] of [
    ['change 1.99', /^There is no row 1\.99 in the table\.$/], ['change 2', /^There is no row 2 in the table\.$/],
    ['change 1.8', /^Row 1\.8 \(Parent issue\) is not shown, because nothing about it needs a change now\.$/],
    ['change 1.5', /^Row 1\.5 \(Branch protection and rulesets\) has nothing to change: it is fine as it is\.$/],
    ['1.5 B', /^Row 1\.5 \(Branch protection and rulesets\) offers no B\.$/], ['1.2 C', /^Row 1\.2 \(Transport Store\) does not take "c"\.$/],
    // From no cap there is no one other choice, so the number is asked for, never picked for the owner.
    ['change 1.7', /^Row 1\.7 \(Live lanes\): say how many, from 1 to 9, for example change 1\.7 to 3\.$/], ['1.7 B', /say how many, from 1 to 9/],
    ['change 1.7 to 0', /say how many, from 1 to 9/], ['change 1.7 to 10', /say how many, from 1 to 9/], ['change 1.7 to 2.5', /say how many/], ['change 1.7 to many', /say how many/],
    ['change 1.7 and 1.1', /say how many/], ['change 1.1 and 1.2', /does not take "and 1\.2"/], ['change everything', /^This was not read/],
  ]) assert.throws(() => change(text), error => error instanceof journey.AnswerError && why.test(error.message), text);
  // A number with a set count offers no cap; a lone 1B never reaches row 1 (turning governance off).
  assert.deepEqual(summary.parseChange('1.7 B', { table: summary.summaryRows({ ...COMPLETE, liveLanes: 4 }).rows }), { liveLanes: 'uncapped', said: '1.7 B' });
  assert.throws(() => change('1B'), /^AnswerError: This was not read as a change/);
  assert.deepEqual(change('1B', { fix: true }), { fix: 'no' }, 'the open question takes its own number');
  // A row its question covers points to that question.
  const asked = summary.summaryRows({ ...COMPLETE, settings: summary.settingsRows({ rulesetResult: { status: 'missing' }, keepState: null, protectionResult: CONFORMANT_BRANCH, securityResult: CONFORMANT_SECURITY, workflows: running(ALL_FILES) }) }).rows;
  assert.throws(() => summary.parseChange('change 1.5', { table: asked, fix: true }), /Row 1\.5 \(Branch protection and rulesets\): answer question 1 for what Toolkit can fix\./);
  // A row that is fine has no step to point at (red before: told to do a step that was not shown); one that is
  // not still points to the step it shows.
  for (const number of ['1.3', '1.4', '1.10', '1.11']) assert.throws(() => change(`change ${number}`), /^AnswerError: Row 1\.\d+ \([^)]+\) has nothing to change: it is fine as it is\.$/, number);
  const behind = summary.summaryRows({ ...COMPLETE, files: new Set(), permissions: { checked: true, app: 'Claude Code', missing: 2, stale: 0, update: 'x' }, app: { variable: 'missing', secret: 'missing' }, appCommand: 'x' }).rows;
  for (const [number, why] of [['1.3', /run the command its step shows/], ['1.4', /do its step under the table/], ['1.10', /do its step under the table/], ['1.11', /do its step under the table/]]) assert.throws(() => summary.parseChange(`change ${number}`, { table: behind }), why, number);
  // Every row keeps its number whatever else is shown.
  const numbers = new Map();
  for (const shape of Object.values(FIXTURES)) for (const row of summary.summaryRows(shape).rows) { assert.equal(numbers.get(row.key) ?? row.number, row.number); numbers.set(row.key, row.number); }
});

// INT-TK421-1738 point 7: on automation "Live lanes - change to uncapped" was refused until a takeover had
// made this computer's settings file. Red before: no reply set it from the table.
test('Live lanes is changed from the table on a computer with no settings file yet, and a copy that cannot be made changes nothing', async t => {
  const settings = require(path.join(scripts, 'toolkit-controller-settings.cjs'));
  const ctx = fixture(t, { quiet: true });
  const id = governance.governanceState(ctx.repo, ctx.registryOptions).repository_id;
  const file = settings.localFile(id, ctx.registryOptions);
  ctx.cli = { ...QUIET, settingsMaker: () => ({ state: 'unread', text: 'the evidence store could not be read' }) };
  assert.equal(rowOf((await run(ctx, ['setup'])).out, 'Live lanes'), '| 1.7 | Live lanes | Max gate chats working at once (open PRs are capped at 9) | ON - no cap | A. CURRENT | B. SET A NUMBER |');
  const stopped = await reply(ctx, 'change 1.7 to 3');
  assert.match(stopped.out, /^Live lanes: not changed, because the evidence store could not be read\. Nothing was written\.$/m);
  assert.equal(fs.existsSync(file), false);
  let made = 0;
  ctx.cli = { ...QUIET, settingsMaker: () => { made += 1; settings.localSettings({ repositoryId: id, repository: SLUG, registryOptions: ctx.registryOptions }); return { state: 'set', text: 'made' }; } };
  await run(ctx, ['setup']);
  const done = await reply(ctx, 'change 1.7 to 3');
  assert.equal(done.code, 0, done.out + done.err);
  assert.match(done.out, /^Live lanes: 3 from now on\. The controller's next gate start follows it, and nothing running is stopped\.$/m);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual([saved.live_lanes, saved.said.live_lanes.owner_said], [3, 'change 1.7 to 3'], 'the owner\'s own words are kept beside the value');
  askAgain(ctx);
  assert.equal(rowOf((await run(ctx, ['setup'])).out, 'Live lanes'), '| 1.7 | Live lanes | Max gate chats working at once (open PRs are capped at 9) | ON - 3 | A. CURRENT | B. NO CAP |');
  assert.match((await reply(ctx, '1.7 B')).out, /^Live lanes: no cap from now on\./m);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).live_lanes, 'uncapped');
  assert.equal(made, 1, 'the file there is used, never made again');
  // A settings file that cannot be used is never replaced.
  fs.writeFileSync(file, '{');
  const broken = (await run(ctx, ['setup'])).out;
  assert.equal(cellsOf(rowOf(broken, 'Live lanes'))[2], 'NOT READ - the controller settings file here cannot be used');
  assert.match((await reply(ctx, 'change 1.7 to 2')).out, /Row 1\.7 \(Live lanes\): the controller settings file on this computer cannot be used/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{');
});

// The owner, 17 December 2026 (Toolkit 3.324.0): "the actions were asked above instead of below the table which
// confused me for awhile". Red before: the step and its command came first, so the table was the last thing shown.
// What each case shows of the owner's, in the order shown: steps, commands, settings by hand, questions.
const PERMISSIONS = { checked: true, app: 'Claude Code', missing: 2, stale: 0, repo: true, update: 'node fixture-apply.cjs --apply' };
const NO_APP_YET = { app: { variable: 'missing', secret: 'missing' }, appCommand: 'node fixture-app.cjs' };
const UPDATE_OFFER = { update: { offer: { min_toolkit: { from: '2.0.0', to: '3.0.0' }, required_checks: [], added: [] } } };
for (const [label, changed, owed, next] of [
  ['one step', { permissions: PERMISSIONS }, ['- **Permissions (', 'node fixture-apply.cjs --apply'], '**Next: run the command above in PowerShell, then say done.**'],
  ['two steps', { permissions: PERMISSIONS, ...NO_APP_YET }, ['- **Permissions (', 'node fixture-apply.cjs --apply', '- **GitHub App:**', 'node fixture-app.cjs'], '**Next: run the 2 commands above in PowerShell, then say done.**'],
  ['a step and a question', { permissions: PERMISSIONS, ...UPDATE_OFFER }, ['- **Programme file:**', '- **Permissions (', 'node fixture-apply.cjs --apply', '1. **Question: Bring the programme file up to date?**'], '**Next: run the command above in PowerShell, then say done; then answer question 1 above with 1A or 1B.**'],
  ['settings the owner changes by hand', FIXTURES['protection waiting for the owner, with two items'], ['**Branch protection and rulesets:**', '- Waiting for you: ', '- Where on GitHub: '], null],
]) {
  test(`with ${label} left, the screen is the status line, the table, then everything the owner has to do, its command included, as the last thing shown`, () => {
    for (const finished of [false, true]) {
      const text = summary.renderSummary({ ...COMPLETE, controller: { holder: 'ctl' }, ...changed }, { finished });
      const lines = text.split('\n');
      assert.match(lines[0], /^\*\*Governance.* steps? left\.\*\*/);
      assert.deepEqual(lines.slice(1, 3), ['', '| # | What | Description | Status | Recommended | Other options |'], 'nothing stands between the status line and the table');
      const from = lines.findIndex(line => line.startsWith('Waiting for you: '));
      const notes = lines.findIndex(line => line.startsWith('To change something later'));
      assert.ok(notes > 2 && from > notes, 'the side notes come before what is theirs');
      let at = from;
      for (const start of owed) {
        const found = lines.findIndex((line, index) => index > at && line.startsWith(start));
        assert.ok(found > at, `${start} comes after line ${at}: ${text}`);
        at = found;
      }
      assert.equal(lines.filter(line => line.startsWith('```powershell')).length, owed.filter(start => start.startsWith('node ')).length, 'each command is in its own block, once');
      assert.match(lines.at(-1), /^\*\*Next: /);
      if (next) assert.equal(lines.at(-1), next);
      assert.doesNotMatch(lines.slice(0, from).join('\n'), /\babove\b|```|^- Waiting for you: |Where on GitHub/m, 'nothing before it points up at a step that is below');
    }
  });
}

// INT-TK421-1738 points 6, 8 and 9: red before, setup's last screen said done and showed the table alone,
// with no fix question, while the next showing offered a yes that changed a setting.
test('setup\'s last screen is the summary under its own first line: never finished while its own yes would change a setting, and the setup pull request shows the same table', () => {
  const finish = facts => summary.renderSummary(facts, { finished: true });
  const held = { ...COMPLETE, controller: { holder: 'ctl' } };
  assert.equal(finish(held).split('\n')[0], `**Governance is set up for ${SLUG}.**`);
  assert.equal(finish(held).split('\n').slice(1).join('\n'), summary.renderSummary(held).split('\n').slice(1).join('\n'), 'the same screen under another first line');
  const drifted = summary.settingsRows({ rulesetResult: { status: 'missing' }, keepState: null, protectionResult: CONFORMANT_BRANCH, securityResult: CONFORMANT_SECURITY, workflows: running(ALL_FILES) });
  assert.ok(drifted.fix, 'a missing ruleset is Toolkit\'s to fix');
  const left = finish({ ...held, settings: drifted });
  assert.equal(left.split('\n')[0], `**Governance is on for ${SLUG}, but setup is not finished: 1 step left.**`);
  assert.match(left, /^- \*\*1\.5 Branch protection and rulesets:\*\* your yes to question 1\.$/m);
  assert.ok(left.indexOf('Question: Fix the drifted GitHub settings?') < left.indexOf('**Next:'), 'the question comes before the Next line');
  assert.equal(lastLine(left), '**Next: answer question 1 above with 1A or 1B.**');
  assert.match(finish({ ...held, store: { ...held.store, saved: true } }).split('\n')[0], /but not every part could be read just now/);
  assert.doesNotMatch(finish(COMPLETE), /TOOLKIT_REF/, 'that note is in the docs, not on the screen');
  // The setup pull request: the rows its programme file sets, rendered by the same table, equal to the summary's rows.
  const binding = { governance: 'enabled', ...governance.autoMergeChanges(true), store: { repository: COMPLETE.store.repository } };
  const pr = summary.proposalTable(binding);
  assert.deepEqual(pr, [TABLE_HEADER, '|---|---|---|---|---|---|',
    '| 1 | Governance | Turns governance on | ON | A. CURRENT | B. OFF |',
    '| 1.1 | Auto-merge | PRs, merge trains, dependabot | ON | A. CURRENT | B. OFF |',
    '| 1.2 | Transport Store | To store evidence and data | ON - toolkit-test-fixture/TRANSPORT-card | A. CURRENT | B. Change Location |']);
  for (const line of pr.slice(2)) assert.ok(tableOf(summary.renderSummary(COMPLETE)).includes(line), `the same row in the summary: ${line}`);
  assert.deepEqual(summary.proposalTable({ governance: 'enabled', task_prs: { auto_merge: 'off' } }).slice(2), ['| 1 | Governance | Turns governance on | ON | A. CURRENT | B. OFF |', '| 1.1 | Auto-merge | PRs, merge trains, dependabot | OFF | A. CURRENT | B. ON |']);
  assert.deepEqual(summary.proposalTable({ governance: 'disabled' }).slice(2), ['| 1 | Governance | Turns governance on | OFF | A. CURRENT | B. ON |']);
  assert.equal(tableOf(summary.renderSummary({ ...COMPLETE, task: { auto_merge: 'after-gates', merge_train: 'off' } }))[1], '| 1.1 | Auto-merge | PRs, merge trains, dependabot | ON - merge trains off | A. UPDATE | B. OFF |');
  // The row never says more than the file: a part the one answer does not reach yet is named.
  assert.equal(summary.proposalTable({ governance: 'enabled', task_prs: { auto_merge: 'after-gates' } })[3], '| 1.1 | Auto-merge | PRs, merge trains, dependabot | ON - Dependabot off | A. UPDATE | B. OFF |');
  assert.equal(tableOf(summary.renderSummary({ ...COMPLETE, task: { auto_merge: 'after-gates', merge_train: 'off', dependency: 'off' } }))[1], '| 1.1 | Auto-merge | PRs, merge trains, dependabot | ON - merge trains off, Dependabot off | A. UPDATE | B. OFF |');
});

// The DONE WHEN backfill under a controller (#1592 DELTA-2 row C6). The failure this prevents: a setup
// run in a second chat offered "say convert done-when rows" while a working controller held the parent,
// so the owner's answer rewrote task pages that controller's refresh draws. Under a real holder the
// sweep's DONE_WHEN_ROWS_MISSING finding already asks the controller, so the row names it instead.
test('the DONE WHEN backfill is offered only while no real controller holds the parent', () => {
  const pages = { pages: [7], missing: [8] };
  // facts.controller is the parent document's { holder, epoch } (programme.cjs ownerParentHolder), or null with none.
  const held = summary.renderSummary({ ...COMPLETE, doneWhen: pages, controller: { holder: 'claude-code-desktop-controller-4', epoch: 9 } });
  assert.equal(rowOf(held, 'Task DONE WHEN rows'), '| 1.14 | Task DONE WHEN rows | Progress rows on each open task | OUT OF DATE - 1 page has plain rows (#7), for your controller to convert; 1 without rows for the controller to write (#8) | A. UPDATE | - |');
  assert.doesNotMatch(held, /convert done-when rows/, 'no backfill offer under a real controller');
  assert.doesNotMatch(held, /Waiting for you: [^\n]*Task DONE WHEN rows/, 'the rows are the controller\'s, not a step for the owner');
  assert.equal(summary.rowConversionOffered({ ...COMPLETE, doneWhen: pages, controller: { holder: 'claude-code-desktop-controller-4' } }), false);
  // No parent state yet, no holder, the setup-only holder, or a holder not read here: offered as before.
  for (const controller of [null, { holder: null }, { holder: 'toolkit-setup' }, undefined]) {
    const text = summary.renderSummary({ ...COMPLETE, doneWhen: pages, controller });
    assert.match(rowOf(text, 'Task DONE WHEN rows'), /1 page has plain rows \(#7\); say convert done-when rows; 1 without rows for the controller to write \(#8\) \| A\. UPDATE \| - \|$/, String(controller));
    assert.equal(summary.rowConversionOffered({ ...COMPLETE, doneWhen: pages, controller }), true, String(controller));
  }
  assert.equal(summary.rowConversionOffered({ ...COMPLETE, doneWhen: { pages: [], missing: [8] }, controller: null }), false, 'nothing to convert, nothing offered');
});

// INT-TK421-1527, -1738: a row whose live state could not be read says NOT READ, never ON, with what
// Toolkit's own records hold after it; the run raises it, with why, to its agent; a run offline by design
// raises nothing, and a row that was read is never on the list.
test('rows GitHub could not answer for show the records, are listed for the agent, and a deliberate offline run raises none', () => {
  const facts = { repository: 'acme/app', store: { repository: 'acme/TRANSPORT-app', state: null }, task: {}, permissions: { checked: true, app: 'Claude Code', missing: 0, stale: 0 },
    app: { variable: 'unverified', secret: 'unverified', reason: 'gh-unavailable' } };
  const { rows, unread } = summary.summaryRows(facts);
  assert.deepEqual(unread.map(item => item.key), ['store', 'app', 'protection', 'security', 'workflows', 'guards'], 'permissions was read, so it is not listed');
  const cellIn = (list, part) => list.find(row => row.what === part)?.status;
  const cell = part => cellIn(rows, part);
  for (const item of unread) assert.match(rows.find(row => row.key === item.key).status, /^NOT READ - (?!.*UNREAD)/, item.key);
  assert.equal(cell('Transport Store'), 'NOT READ - acme/TRANSPORT-app');
  assert.equal(cell('GitHub App'), 'NOT READ - nothing on record here yet');
  // This computer's last read of the App, where one is saved, is what the row shows.
  const saved = { app: { variable: 'missing', secret: 'missing' }, checked_at: '2026-11-20T08:00:00Z' };
  assert.equal(cellIn(summary.summaryRows({ ...facts, appSaved: saved }).rows, 'GitHub App'), 'NOT READ - it was not set up when last read on 2026-11-20');
  // One line for the agent, joined to the Agents paragraph; none when every row was read.
  const line = summary.unreadAgentLine(unread);
  assert.match(line, /^Also: Toolkit could not read Transport Store, GitHub App, Branch protection and rulesets, Security settings, Cloud workflows and Guards just now \(/);
  assert.match(line, /so their rows say what was not read, with what Toolkit's own records hold\. Find out why and fix it yourself [^]*ask the owner only for a step that is truly theirs, as a plain ask\. Then run this command again to read them; until they are read, each session start here names them\.$/);
  assert.doesNotMatch(line, /\n/);
  assert.equal(summary.unreadAgentLine([]), null);
  // Offline by design: the same record cells, and nothing raised.
  const offline = summary.summaryRows({ ...facts, offline: true });
  assert.deepEqual(offline.unread, []);
  assert.equal(cellIn(offline.rows, 'Transport Store'), 'NOT READ - acme/TRANSPORT-app');
  // The store's last background check, used because GitHub did not answer now: shown as that record and
  // raised, with no owner step for a state no read showed now.
  for (const [state, shown] of [['usable', 'NOT READ - acme/TRANSPORT-app was usable, last read 2026-11-20'], ['missing', /^NOT READ - acme\/TRANSPORT-app .*, last read 2026-11-20$/]]) {
    const savedStore = summary.summaryRows({ ...facts, store: { repository: 'acme/TRANSPORT-app', state, saved: true, checked_at: '2026-11-20T08:00:00Z' } });
    const storeCell = cellIn(savedStore.rows, 'Transport Store');
    if (typeof shown === 'string') assert.equal(storeCell, shown); else assert.match(storeCell, shown);
    assert.ok(savedStore.unread.some(item => item.key === 'store'), state);
    assert.deepEqual(savedStore.steps.filter(step => step.part === 'Transport Store'), [], state);
  }
  // Settings not read, the turn-on record all on: each row says it is that record, and both are raised.
  const finish = { on: ['the no-force-push ruleset', 'default-branch protection', 'the free dependency and security settings'], unavailable: [], held: [] };
  const fromRecord = summary.summaryRows({ ...facts, settings: null, unread: 'GitHub could not be read just now', finish });
  assert.equal(cellIn(fromRecord.rows, 'Branch protection and rulesets'), 'NOT READ - ON per the turn-on record');
  assert.equal(cellIn(fromRecord.rows, 'Security settings'), 'NOT READ - ON per the turn-on record');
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

test('the GitHub App row is not ON while GitHub would refuse the App: the missing permission and both pages are its step', () => {
  const { access } = require(path.join(scripts, 'toolkit-governance-app.cjs'));
  const { ALL_PERMISSIONS, appOnGitHub } = require('./support/governance-setup-fixture.cjs');
  const { actions: _actions, ...older } = ALL_PERMISSIONS;
  const shown = world => summary.renderSummary({ ...COMPLETE, sweep: { ok: true, run: null }, app: { variable: 'found', secret: 'found', access: access('example-owner/example-repo', { reader: appOnGitHub(world) }) } });
  const row = text => cellsOf(rowOf(text, 'GitHub App'));
  const lacks = shown({ granted: older });
  assert.equal(row(lacks)[2], 'OUT OF DATE - GitHub refuses its sign-in');
  assert.match(lacks, /Actions read-only is missing\. On GitHub, add it in the App's own settings \(https:[^)]+\/settings\/apps\/example-governance\)[^\n]*; then accept the new permissions on the App's installation page \(https:[^)]+\/installations\/4242\)\./);
  assert.deepEqual(require(path.join(scripts, 'toolkit-governance-journey.cjs')).ownerTextProblems(lacks), []);
  assert.equal(row(shown({}))[2], 'ON');
  for (const unread of [{ type: 'User' }, { listed: false }]) assert.equal(row(shown(unread))[2], 'NOT READ - set up, but no cloud sweep has finished yet', 'set up, and never claimed as working');
});
