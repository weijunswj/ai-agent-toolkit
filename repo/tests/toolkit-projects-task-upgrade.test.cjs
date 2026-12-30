'use strict';

// A takeover's upgrade of a project's scheduled tasks (#1242 S5): the plan from the host's read-back
// (current, outdated with its exact replacement, waiting for its additions, hand-made, damaged, not
// Toolkit's, stopped by the owner), the paused tasks in one unpause question, and the check of the
// second read-back after the swaps. Fixtures only: no host, no live task.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const hostile = require('./support/hostile-inputs.cjs');
const { renderBlock } = require('../scripts/toolkit-managed-block.cjs');
const { ProjectsTasks, TaskUpgradePlanner, READ_BACK_SCHEMA, PLAN_SCHEMA, PROJECT_HEADING, validateParams } = require('../scripts/toolkit-projects-tasks.cjs');

const ROOT = path.resolve(__dirname, '../..');
const SCRIPT = path.join(ROOT, 'repo/scripts/toolkit-projects-tasks.cjs');
const tasks = new ProjectsTasks({ root: ROOT });
const planner = new TaskUpgradePlanner({ tasks });
const PARAMS = {
  'daily-check-in': validateParams('daily-check-in', { project: 'EXAMPLE', repo: 'example-owner/example-repo', parent_issue: '12', report_dir: '/mnt/project-files/daily-check-in', effort: 'medium' }),
  'hourly-nudge': validateParams('hourly-nudge', { project: 'EXAMPLE', repo: 'example-owner/example-repo', report_dir: '/mnt/project-files/hourly-nudge', effort: 'medium' }),
  custom: validateParams('custom', { project: 'EXAMPLE', repo: 'none', report_dir: '/mnt/project-files/sweep', effort: 'medium' }),
};
const OWN_TEXT = 'Task: check the example folder and list what changed.\n1. List the folder.\n2. Compare with the last report.';

// The stored prompt from before pings: the full instructions as managed blocks (outdated today).
function full(kind, projectText) {
  const [setup, ...rest] = tasks.instructionBlocks(kind, PARAMS[kind]).map(renderBlock);
  const delivery = rest.pop();
  const fence = ['```toolkit-task-params', JSON.stringify(PARAMS[kind], null, 2), '```'].join('\n');
  return [setup, '', fence, '', ...rest.flatMap(block => [block, '']), projectText || `${PROJECT_HEADING}\n- none`, '', delivery, ''].join('\n');
}
const current = kind => tasks.render(kind, PARAMS[kind], kind === 'custom' ? OWN_TEXT : undefined);
const task = (id, name, prompt, enabled = true) => ({ id, name, enabled, cron: '0 * * * *', prompt });
const readBack = list => ({ schema: READ_BACK_SCHEMA, tasks: list });
const MEMORY = '- SCHEDULED TASKS: EXAMPLE: Daily check-in | trig_daily | 0 8 * * * | fresh; Old sweep | trig_old | 0 9 * * * | fresh | stopped by owner 2026-11-01\n';

test('the plan names each task\'s state, gives the exact replacement and never touches a task the owner stopped', () => {
  const back = readBack([
    task('trig_daily', 'EXAMPLE: Daily check-in', full('daily-check-in'), false),
    task('trig_nudge', 'EXAMPLE: Hourly nudge', current('hourly-nudge')),
    task('trig_sweep', 'EXAMPLE sweep', current('custom')),
    task('trig_old', 'EXAMPLE: Hourly nudge', full('hourly-nudge'), false),
    task('trig_mine', 'My own reminder', 'Remind me to water the plants.'),
    task('trig_hand', 'EXAMPLE: Daily check-in', 'Check the repository every morning.'),
    task('trig_broken', 'EXAMPLE: Hourly nudge', `${current('hourly-nudge')}\n<!-- AI-AGENT-TOOLKIT:claude-projects:BEGIN TASK-PING v2 toolkit=1.0.0 sha256=000000000000 -->\n`),
  ]);
  const plan = planner.plan(back, { memory: MEMORY });
  assert.equal(plan.schema, PLAN_SCHEMA);
  assert.deepEqual(plan.tasks.map(row => [row.id, row.kind, row.state, row.paused]), [
    ['trig_daily', 'daily-check-in', 'outdated', true],
    ['trig_nudge', 'hourly-nudge', 'current', false],
    ['trig_sweep', 'custom', 'current', false],
    ['trig_old', 'hourly-nudge', 'stopped', true],
    ['trig_mine', null, 'not-toolkit', false],
    ['trig_hand', 'daily-check-in', 'hand-made', false],
    ['trig_broken', 'hourly-nudge', 'damaged', false],
  ]);
  // The replacement is the ping a refresh gives in the same session, so the swap is an update in place.
  assert.equal(plan.tasks[0].replacement, current('daily-check-in'));
  assert.equal(tasks.check('daily-check-in', plan.tasks[0].replacement).state, 'current');
  for (const row of plan.tasks.slice(1)) assert.equal(row.replacement, undefined, row.id);
  // The stopped task is paused too, but only the owner restarts it, so it is not in the question.
  assert.deepEqual(plan.unpause.ids, ['trig_daily']);
  assert.equal(plan.unpause.question, 'Unpause "EXAMPLE: Daily check-in"? It is paused now, and an upgrade keeps a paused task paused. Reply with the ones to unpause, all, or none.');
});

test('a task whose prompt still holds project lines waits until they are saved word for word', () => {
  const lines = `${PROJECT_HEADING}\n- Also list the example sweep.`;
  const back = readBack([task('trig_daily', 'EXAMPLE: Daily check-in', full('daily-check-in', lines))]);
  const waiting = planner.plan(back, { memory: MEMORY }).tasks[0];
  assert.deepEqual([waiting.state, waiting.replacement, waiting.additions], ['additions-unsaved', undefined, lines]);
  assert.equal(planner.plan(back, { memory: MEMORY, additions: '- something else\n' }).tasks[0].state, 'additions-unsaved', 'a saved file without the lines does not count');
  const ready = planner.plan(back, { memory: MEMORY, additions: `${lines}\n` }).tasks[0];
  assert.deepEqual([ready.state, ready.replacement], ['outdated', current('daily-check-in')]);
});

test('with nothing to upgrade or unpause the plan says so, and the CLI exits 0', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-task-upgrade-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'read-back.json');
  const memory = path.join(dir, 'memory.md');
  fs.writeFileSync(memory, MEMORY);
  fs.writeFileSync(file, JSON.stringify(readBack([task('trig_nudge', 'EXAMPLE: Hourly nudge', current('hourly-nudge'))])));
  // Without the project memory a stopped task could be planned as a swap, so the plan refuses.
  const bare = spawnSync(process.execPath, [SCRIPT, '--upgrade-plan', file], { encoding: 'utf8' });
  assert.equal(bare.status, 2);
  assert.match(bare.stderr, /Upgrade plan refused \(TASK_ARGUMENTS\): an upgrade plan needs --memory with the project memory/);
  const quiet = spawnSync(process.execPath, [SCRIPT, '--upgrade-plan', file, '--memory', memory], { encoding: 'utf8' });
  assert.equal(quiet.status, 0, quiet.stderr);
  assert.equal(JSON.parse(quiet.stdout).unpause, null);
  fs.writeFileSync(file, JSON.stringify(readBack([task('trig_nudge', 'EXAMPLE: Hourly nudge', current('hourly-nudge'), false)])));
  const paused = spawnSync(process.execPath, [SCRIPT, '--upgrade-plan', file, '--memory', memory], { encoding: 'utf8' });
  assert.equal(paused.status, 1, 'a paused task is one question for the owner');
  assert.equal(JSON.parse(paused.stdout).unpause.question, 'Unpause "EXAMPLE: Hourly nudge"? It is paused now. Reply with the ones to unpause, all, or none.');
});

test('the second read-back is verified only when it holds exactly the plan and the owner\'s unpauses', t => {
  const before = readBack([
    task('trig_daily', 'EXAMPLE: Daily check-in', full('daily-check-in'), false),
    task('trig_nudge', 'EXAMPLE: Hourly nudge', current('hourly-nudge'), false),
  ]);
  const plan = planner.plan(before, { memory: MEMORY });
  const after = (changes = {}) => readBack([
    { ...task('trig_daily', 'EXAMPLE: Daily check-in', current('daily-check-in').replace(/\n/g, '\r\n'), false), ...changes.daily },
    { ...task('trig_nudge', 'EXAMPLE: Hourly nudge', current('hourly-nudge'), false), ...changes.nudge },
  ]);
  assert.deepEqual(planner.verify(plan, after()), { verified: true, tasks: [{ id: 'trig_daily', name: 'EXAMPLE: Daily check-in', verified: true }, { id: 'trig_nudge', name: 'EXAMPLE: Hourly nudge', verified: true }] });
  assert.equal(planner.verify(plan, after({ nudge: { enabled: true } }), { unpaused: ['trig_nudge'] }).verified, true, 'unpaused on the owner\'s word');
  const why = (result, id) => result.tasks.find(row => row.id === id).why;
  assert.equal(why(planner.verify(plan, after({ daily: { prompt: full('daily-check-in') } })), 'trig_daily'), 'its prompt is not the planned replacement');
  assert.equal(why(planner.verify(plan, after({ nudge: { enabled: true } })), 'trig_nudge'), 'it is no longer paused', 'never unpaused without the owner');
  assert.equal(why(planner.verify(plan, after(), { unpaused: ['trig_nudge'] }), 'trig_nudge'), 'it is still paused');
  assert.equal(why(planner.verify(plan, after({ daily: { cron: '0 9 * * *', name: 'Renamed' } })), 'trig_daily'), 'its name changed; its schedule changed');
  assert.equal(why(planner.verify(plan, readBack([after().tasks[1]])), 'trig_daily'), 'it is not in the read-back');
  assert.equal(why(planner.verify(plan, after({ nudge: { prompt: `${current('hourly-nudge')}- one more line
` } })), 'trig_nudge'), 'its prompt changed, and the plan changes none here');
  assert.throws(() => planner.verify(plan, after(), { unpaused: ['trig_other'] }), /TASK_ARGUMENTS/);
  // From the command line: verified exits 0, anything else 1.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-task-upgrade-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const planFile = path.join(dir, 'plan.json');
  const backFile = path.join(dir, 'after.json');
  fs.writeFileSync(planFile, JSON.stringify(plan));
  fs.writeFileSync(backFile, JSON.stringify(after()));
  assert.equal(spawnSync(process.execPath, [SCRIPT, '--upgrade-verify', planFile, backFile], { encoding: 'utf8' }).status, 0);
  fs.writeFileSync(backFile, JSON.stringify(after({ nudge: { enabled: true } })));
  const refused = spawnSync(process.execPath, [SCRIPT, '--upgrade-verify', planFile, backFile], { encoding: 'utf8' });
  assert.equal(refused.status, 1);
  assert.equal(JSON.parse(refused.stdout).verified, false);
});

test('a read-back or memory line Toolkit cannot read refuses the whole plan, without echoing it', t => {
  const good = task('trig_daily', 'EXAMPLE: Daily check-in', current('daily-check-in'));
  for (const [label, raw] of [
    ['no schema', { tasks: [good] }],
    ['an extra top key', { ...readBack([good]), more: 1 }],
    ['an extra task key', readBack([{ ...good, thread: 'x' }])],
    ['a missing task key', readBack([{ id: good.id, name: good.name, enabled: true, prompt: good.prompt }])],
    ['enabled as text', readBack([{ ...good, enabled: 'false' }])],
    ['a repeated id', readBack([good, good])],
    ['an id of another shape', readBack([{ ...good, id: 'trig_a/b' }])],
    ['a name with a line break', readBack([{ ...good, name: 'EXAMPLE:\nDaily check-in' }])],
    ['a list, not an object', [good]],
  ]) assert.throws(() => planner.plan(raw, { memory: MEMORY }), error => error.message === 'TASK_READ_BACK', label);
  assert.throws(() => planner.plan(readBack([good]), { memory: '- SCHEDULED TASKS: not an entry\n' }), error => error.message === 'TASK_MEMORY');
  assert.throws(() => planner.plan(readBack([good]), { memory: 'no tasks line\n' }), error => error.message === 'TASK_MEMORY');
  // A stop mark the reader cannot read whole refuses the plan, so a task the owner stopped is never
  // planned as one to swap because a hidden character or line break hid its mark.
  const stopped = text => `- SCHEDULED TASKS: EXAMPLE: Daily check-in | trig_daily | 0 8 * * * | fresh; Old ${text} sweep | trig_old | 0 9 * * * | fresh | stopped by owner 2026-11-01\n`;
  const plans = text => {
    try { planner.plan(readBack([good]), { memory: stopped(text) }); return true; } catch (error) { if (error.message !== 'TASK_MEMORY') throw error; return false; }
  };
  // A look-alike letter in a task's name is a name, as --check-memory reads it; one inside the stop mark
  // fails the entry pattern, so it refuses rather than hiding the mark.
  hostile.expectDefaultDeny(assert, plans, hostile.cases(['line-breaks', 'invisible']), { allow: ['cyrillic-look-alike', 'non-breaking-hyphen', 'cyrillic-look-alike-in-text', 'non-breaking-hyphen-in-text'] });
  assert.throws(() => planner.plan(readBack([good]), { memory: '- SCHEDULED TASKS: Old sweep | trig_old | 0 9 * * * | fresh | stopped by \u043ewner 2026-11-01\n' }), error => error.message === 'TASK_MEMORY');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-task-upgrade-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'read-back.json');
  fs.writeFileSync(file, JSON.stringify({ tasks: [{ ...good, name: 'SECRET-NAME-1' }] }));
  const memory = path.join(dir, 'memory.md');
  fs.writeFileSync(memory, MEMORY);
  const refused = spawnSync(process.execPath, [SCRIPT, '--upgrade-plan', file, '--memory', memory], { encoding: 'utf8' });
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /^Task prompt could not be processed \(PROJECT_TASKS_INVALID\)\.\nUpgrade plan refused \(TASK_READ_BACK\): /);
  assert.doesNotMatch(refused.stderr, /SECRET-NAME-1/);
});

// G2 round 1 of PR 1544 (evidence/g2-1544-r1), red at 2b62a77: the stop guard is never opt-in, a
// hand-rendered task verifies once it checks current, a task the plan does not hold is reported, a
// person's own task name may hold any character a person types, and a store that is not private gets
// no advice to move sessions.
test('M1: without the project memory the plan refuses, and a memory line --check-memory calls current is read', () => {
  const back = readBack([task('trig_old', 'EXAMPLE: Hourly nudge', full('hourly-nudge'), false)]);
  assert.throws(() => planner.plan(back), error => error.message === 'TASK_MEMORY' && /needs the project memory/.test(error.rule));
  assert.equal(planner.plan(back, { memory: MEMORY }).tasks.find(row => row.id === 'trig_old').state, 'stopped');
  const accented = '- SCHEDULED TASKS: Caf\u00e9 sweep | trig_old | 0 9 * * * | fresh | stopped by owner 2026-11-01\n';
  assert.deepEqual(require('../scripts/toolkit-projects-tasks.cjs').checkMemory(`- BINDING: example-owner/example-repo main commit ${'a'.repeat(40)} CONTROLLER.md blob ${'b'.repeat(40)} toolkit 3.1.0 skill x bound 2026-11-01\n${accented}`).lines, ['current']);
  const read = planner.plan(back, { memory: accented });
  assert.deepEqual([read.tasks[0].state, read.unpause], ['stopped', null]);
});

test('M2: a hand-made or damaged task rendered by hand verifies once it checks current, and only then', () => {
  const back = readBack([task('trig_hand', 'EXAMPLE: Daily check-in', 'Check the repository every morning.')]);
  const plan = planner.plan(back, { memory: MEMORY });
  assert.equal(plan.tasks[0].state, 'hand-made');
  const rendered = tasks.refresh('daily-check-in', 'Check the repository every morning.', { params: PARAMS['daily-check-in'], session: 'bound', additions: '- none\n' });
  assert.equal(tasks.check('daily-check-in', rendered).state, 'current');
  assert.equal(planner.verify(plan, readBack([task('trig_hand', 'EXAMPLE: Daily check-in', rendered)])).verified, true);
  assert.equal(planner.verify(plan, readBack([task('trig_hand', 'EXAMPLE: Daily check-in', 'Check it every evening.')])).tasks[0].why, 'its prompt changed, and it does not check current');
  assert.equal(planner.verify(plan, readBack([task('trig_hand', 'EXAMPLE: Daily check-in', rendered, false)])).verified, false, 'paused by the swap: not verified');
});

test('L1: a task in the second read-back that the plan does not hold is reported', () => {
  const back = readBack([task('trig_nudge', 'EXAMPLE: Hourly nudge', current('hourly-nudge'))]);
  const plan = planner.plan(back, { memory: MEMORY });
  const result = planner.verify(plan, readBack([...back.tasks, task('trig_extra', 'EXAMPLE: Hourly nudge', current('hourly-nudge'))]));
  assert.equal(result.verified, false);
  assert.deepEqual(result.tasks.at(-1), { id: 'trig_extra', name: 'EXAMPLE: Hourly nudge', verified: false, why: 'it is not in the plan' });
});

test('L4: a project task named in any language is read; a name with a hidden or line-break character is not', () => {
  const back = readBack([task('trig_nudge', 'EXAMPLE: Hourly nudge', current('hourly-nudge')), task('trig_mine', 'Caf\u00e9 reminder \u2013 weekly', 'Remind me.')]);
  assert.equal(planner.plan(back, { memory: MEMORY }).tasks[1].state, 'not-toolkit');
  for (const name of ['Caf\u200be', 'two\u2028lines', 'tab\there', ' padded']) {
    assert.throws(() => planner.plan(readBack([task('trig_mine', name, 'Remind me.')]), { memory: MEMORY }), error => error.message === 'TASK_READ_BACK', JSON.stringify(name));
  }
});

// The daily check-in (#1546 PR 3): the same plan in its daily mode, over every task read back once.
// The owner's answer (INT-TK421-1378, 3): tasks on Toolkit's shell get shell updates without asking,
// with the same read-back as a takeover; a stopped task is never touched; a paused one stays paused and
// is listed. Red on main: no daily mode (the CLI refuses --daily, the plan asks the unpause question)
// and an old full shell reads as not Toolkit's, so it is never brought in step.
test('the daily plan swaps every outdated Toolkit and shell task, never a stopped one, and keeps a paused one paused with no question', () => {
  const back = readBack([
    task('trig_daily', 'EXAMPLE: Daily check-in', full('daily-check-in')),
    task('trig_nudge', 'EXAMPLE: Hourly nudge', current('hourly-nudge')),
    task('trig_sweep', 'EXAMPLE: Example sweep', full('custom', OWN_TEXT)),
    task('trig_weekly', 'EXAMPLE: Weekly sweep', full('custom', OWN_TEXT), false),
    task('trig_old', 'EXAMPLE: Hourly nudge', full('hourly-nudge'), false),
    task('trig_mine', 'My own reminder', 'Remind me to water the plants.', false),
  ]);
  const plan = planner.plan(back, { memory: MEMORY, daily: true });
  assert.equal(plan.mode, 'daily');
  assert.deepEqual(plan.tasks.map(row => [row.id, row.kind, row.state, row.paused]), [
    ['trig_daily', 'daily-check-in', 'outdated', false],
    ['trig_nudge', 'hourly-nudge', 'current', false],
    ['trig_sweep', 'custom', 'outdated', false],
    ['trig_weekly', 'custom', 'outdated', true],
    ['trig_old', 'hourly-nudge', 'stopped', true],
    ['trig_mine', null, 'not-toolkit', true],
  ]);
  // Each replacement is the current prompt for that task; the shell task keeps its own steps word for word.
  assert.equal(plan.tasks[0].replacement, current('daily-check-in'));
  for (const row of [plan.tasks[2], plan.tasks[3]]) {
    assert.equal(tasks.check('custom', row.replacement).state, 'current', row.id);
    assert.ok(row.replacement.includes(OWN_TEXT), row.id);
  }
  assert.equal(plan.tasks[4].replacement, undefined, 'a stopped task is never planned as a swap');
  // No unpause question in the daily run: the paused shell task is listed and stays paused.
  assert.equal(plan.unpause, null);
  assert.deepEqual(plan.paused, [{ id: 'trig_weekly', name: 'EXAMPLE: Weekly sweep' }]);
  // The takeover keeps its one question.
  assert.deepEqual(planner.plan(back, { memory: MEMORY }).unpause.ids, ['trig_weekly']);

  const after = (changes = {}) => readBack(back.tasks.map(entry => {
    const row = plan.tasks.find(planned => planned.id === entry.id);
    return { ...entry, ...(row.replacement ? { prompt: row.replacement } : {}), ...changes[entry.id] };
  }));
  // Only the exact second read-back verifies: every swap in place, the paused task still paused.
  assert.equal(planner.verify(plan, after()).verified, true);
  const why = (result, id) => result.tasks.find(row => row.id === id).why;
  assert.equal(why(planner.verify(plan, after({ trig_weekly: { enabled: true } })), 'trig_weekly'), 'it is no longer paused');
  assert.equal(why(planner.verify(plan, after({ trig_old: { prompt: current('hourly-nudge') } })), 'trig_old'), 'its prompt changed, and the plan changes none here');
  assert.equal(why(planner.verify(plan, after({ trig_sweep: { prompt: full('custom', OWN_TEXT) } })), 'trig_sweep'), 'its prompt is not the planned replacement');
  assert.throws(() => planner.verify(plan, after({ trig_weekly: { enabled: true } }), { unpaused: ['trig_weekly'] }), /TASK_ARGUMENTS/, 'the daily run never unpauses');
});

test('from the command line the daily plan asks nothing: a paused task alone exits 0, a swap to make exits 1', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-task-upgrade-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'read-back.json');
  const memory = path.join(dir, 'memory.md');
  fs.writeFileSync(memory, MEMORY);
  const plan = (...extra) => spawnSync(process.execPath, [SCRIPT, '--upgrade-plan', file, '--memory', memory, ...extra], { encoding: 'utf8' });
  fs.writeFileSync(file, JSON.stringify(readBack([task('trig_nudge', 'EXAMPLE: Hourly nudge', current('hourly-nudge'), false)])));
  const quiet = plan('--daily');
  assert.equal(quiet.status, 0, quiet.stderr);
  assert.deepEqual([JSON.parse(quiet.stdout).mode, JSON.parse(quiet.stdout).unpause, JSON.parse(quiet.stdout).paused], ['daily', null, [{ id: 'trig_nudge', name: 'EXAMPLE: Hourly nudge' }]]);
  assert.equal(plan().status, 1, 'the takeover still asks');
  fs.writeFileSync(file, JSON.stringify(readBack([task('trig_sweep', 'EXAMPLE: Example sweep', full('custom', OWN_TEXT))])));
  const swap = plan('--daily');
  assert.equal(swap.status, 1);
  assert.equal(JSON.parse(swap.stdout).tasks[0].state, 'outdated');
  // --daily is a switch: a value after it, or on the check, is refused.
  assert.equal(plan('--daily', 'yes').status, 2);
  const planFile = path.join(dir, 'plan.json');
  fs.writeFileSync(planFile, swap.stdout);
  assert.equal(spawnSync(process.execPath, [SCRIPT, '--upgrade-verify', planFile, file, '--daily'], { encoding: 'utf8' }).status, 2);
});

// ---- The scheduled tasks an app runs on this computer (#2068 row 60) ----

const { computerPlan, verifyComputer, READ_BACK_SCHEMA: COMPUTER_READ_BACK_SCHEMA, OUTDATED_GUIDANCE } = require('../scripts/toolkit-claude-computer-tasks.cjs');
const COMPUTER_SCRIPT = path.join(ROOT, 'repo/scripts/toolkit-claude-computer-tasks.cjs');
const SEND = 'mcp__ccd_session_mgmt__send_message';
const HOME_CHAT = 'local_11111111-1111-4111-8111-111111111111';
const OLD_TEXT = `Weekly sweep of the example folder.\n1. List the folder. Never delete anything.\n2. As the very last action, also after an error or a refusal: send exactly one message with the SendMessage tool (load it with ToolSearch "select:SendMessage" if it is deferred). to: "${HOME_CHAT}" (the home chat). message: "sweep finished".`;
const NEW_TEXT = `Weekly sweep of the example folder.\n1. List the folder. Never delete anything.\n2. As the very last action, also after an error or a refusal: send exactly one message with the ${SEND} tool (load it with ToolSearch "select:${SEND}" if it is deferred). session_id: "${HOME_CHAT}" (the home chat). message: "sweep finished".`;

// The app's side, in a scratch folder: each task a folder with its text under a header, and the list its tool gives.
function computer(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-computer-tasks-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const list = new Map();
  const fileOf = id => path.join(dir, 'tasks', id, 'SKILL.md');
  return {
    dir,
    put(id, text, fields = {}) {
      fs.mkdirSync(path.dirname(fileOf(id)), { recursive: true });
      fs.writeFileSync(fileOf(id), `---\nname: ${id}\ndescription: Fixture task\n---\n\n${text}\n`);
      list.set(id, { id, name: `Task ${id}`, enabled: true, cron: '0 9 * * 1', file: fileOf(id), ...fields });
    },
    // What update_scheduled_task does with a prompt alone.
    update(id, prompt) { this.put(id, prompt.replace(/\n/g, '\r\n'), list.get(id)); },
    set(id, fields) { Object.assign(list.get(id), fields); },
    raw(id, bytes) { fs.writeFileSync(fileOf(id), bytes); },
    back: () => ({ schema: COMPUTER_READ_BACK_SCHEMA, tasks: [...list.values()].map(entry => ({ ...entry })) }),
  };
}

test('a takeover finds the one outdated task on a computer, corrects only its guidance, checks it, and can undo it', t => {
  const app = computer(t);
  app.put('sweep', OLD_TEXT);
  app.put('watch', NEW_TEXT);
  app.put('water-plants', 'Remind me to water the plants.');
  app.put('old-sweep', OLD_TEXT, { enabled: false });
  const run = (...args) => spawnSync(process.execPath, [COMPUTER_SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, HOME: app.dir, USERPROFILE: app.dir } });
  const file = path.join(app.dir, 'read-back.json');
  const save = () => { fs.writeFileSync(file, JSON.stringify(app.back())); return file; };
  const planned = run('plan', save());
  assert.equal(planned.status, 1, planned.stderr);
  const plan = JSON.parse(planned.stdout);
  assert.deepEqual(plan.tasks.map(row => [row.id, row.state]), [['sweep', 'outdated'], ['watch', 'current'], ['water-plants', 'current'], ['old-sweep', 'stopped']]);
  assert.equal(plan.unpause, null, 'the owner is asked nothing');
  assert.deepEqual([plan.tasks[0].before, plan.tasks[0].replacement], [OLD_TEXT, NEW_TEXT], 'only the tool and the name of its field change');
  assert.equal(plan.tasks[0].why, OUTDATED_GUIDANCE[0].why);
  for (const row of plan.tasks.slice(1)) assert.deepEqual([row.replacement, row.before], [undefined, undefined], row.id);
  // The kept copy is the plan, in a file no later run writes over.
  const kept = /^Plan and copy to undo from: (.+)\n$/.exec(planned.stderr)[1];
  assert.equal(path.dirname(kept), path.join(app.dir, '.ai-agent-toolkit', 'backups', 'scheduled-tasks'));
  assert.equal(fs.readFileSync(kept, 'utf8'), planned.stdout);
  // Not done yet, then done as the plan says, then done with something else moved.
  assert.equal(JSON.parse(run('verify', kept, save()).stdout).tasks[0].why, 'its prompt is not the planned replacement');
  app.update('sweep', plan.tasks[0].replacement);
  const done = run('verify', kept, save());
  assert.equal(done.status, 0, done.stdout);
  const again = run('plan', save());
  assert.equal(again.status, 0, 'nothing is left to correct');
  assert.equal(JSON.parse(fs.readFileSync(kept, 'utf8')).tasks[0].before, OLD_TEXT, 'the second plan left the first copy alone');
  for (const [fields, why] of [[{ cron: '0 8 * * 1' }, 'its schedule changed'], [{ enabled: false }, 'it is paused now'], [{ name: 'Other' }, 'its name changed']]) {
    const was = app.back().tasks[0];
    app.set('sweep', fields);
    const moved = run('verify', kept, save());
    assert.deepEqual([moved.status, JSON.parse(moved.stdout).tasks[0].why], [1, why]);
    app.set('sweep', was);
  }
  app.set('old-sweep', { enabled: true });
  assert.equal(JSON.parse(run('verify', kept, save()).stdout).tasks[3].why, 'it is no longer paused');
  app.set('old-sweep', { enabled: false });
  // Undone from the kept copy: the text is what it was.
  app.update('sweep', JSON.parse(fs.readFileSync(kept, 'utf8')).tasks[0].before);
  assert.equal(JSON.parse(run('plan', save()).stdout).tasks[0].before, OLD_TEXT);
});

test('a task whose text cannot be read is named with its reason, never passed over or taken for another\'s', t => {
  const app = computer(t);
  for (const id of ['no-file', 'gone', 'swapped', 'half', 'ruled', 'empty', 'long', 'bytes']) app.put(id, OLD_TEXT);
  const other = app.back().tasks.find(task => task.id === 'half').file;
  app.set('no-file', { file: null });
  app.set('gone', { file: path.join(app.dir, 'nowhere', 'gone', 'SKILL.md') });
  app.set('swapped', { file: other });
  app.raw('half', `---\nname: half\n${OLD_TEXT}`);
  // No header of the app's: what stands between two rules is the task's own text, never dropped from it.
  app.raw('ruled', `---\nKeep the archive.\n---\n${OLD_TEXT}`);
  app.raw('empty', '---\nname: empty\n---\n\n');
  app.raw('long', 'x'.repeat(64 * 1024 + 1));
  app.raw('bytes', Buffer.concat([Buffer.from(OLD_TEXT), Buffer.from([0xff, 0xfe])]));
  const plan = computerPlan(app.back(), '1.2.3');
  const reason = { 'no-file': 'the app gave no file for it', gone: 'the file gave ENOENT', swapped: 'the file given is not in a folder named for this task', half: 'its header has no end', ruled: 'its header is not the one the app writes', empty: 'it holds no text', long: 'it is too long', bytes: 'it is not plain UTF-8 text' };
  assert.deepEqual(plan.tasks.map(row => [row.id, row.state, row.why]), Object.entries(reason).map(([id, why]) => [id, 'unread', `its text could not be read: ${why}`]));
  const checked = verifyComputer(plan, app.back());
  assert.equal(checked.verified, false);
  assert.ok(checked.tasks.every(row => !row.verified && row.why.startsWith('its text could not be read: ')), 'an unread task never checks as fine');
});

test('a computer read-back or option Toolkit cannot read refuses the whole plan, and with no copy no plan is printed', t => {
  const app = computer(t);
  app.put('sweep', OLD_TEXT);
  const good = app.back().tasks[0];
  const back = (...list) => ({ schema: COMPUTER_READ_BACK_SCHEMA, tasks: list });
  for (const [label, raw] of [
    ['a project read-back', { ...back(good), schema: READ_BACK_SCHEMA }], ['a prompt beside the file', back({ ...good, prompt: 'x' })], ['no file key', back({ id: 'sweep', name: 'x', enabled: true, cron: 'none' })],
    ['a relative path', back({ ...good, file: 'sweep/SKILL.md' })], ['enabled as text', back({ ...good, enabled: 'false' })], ['a repeated id', back(good, good)], ['an id with a slash', back({ ...good, id: 'a/sweep' })],
  ]) assert.throws(() => computerPlan(raw, '1.2.3'), error => error.message === 'TASK_READ_BACK', label);
  const file = path.join(app.dir, 'read-back.json');
  fs.writeFileSync(file, JSON.stringify(app.back()));
  const run = (home, ...args) => spawnSync(process.execPath, [COMPUTER_SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home } });
  for (const args of [[], ['plan'], ['plan', file, file], ['plan', '--daily'], ['verify', file], ['check', file]]) assert.equal(run(app.dir, ...args).status, 2, args.join(' '));
  // Neither script takes the other's plan for its own.
  assert.throws(() => verifyComputer(planner.plan(readBack([]), { memory: MEMORY }), app.back()), /TASK_PLAN/);
  assert.throws(() => planner.verify(computerPlan(app.back(), '1.2.3'), app.back()), /TASK_READ_BACK/);
  const blocked = run(file, 'plan', file);
  assert.deepEqual([blocked.status, blocked.stdout], [2, '']);
  assert.match(blocked.stderr, /Scheduled tasks not checked \(TASK_COPY\): the copy to undo from could not be written, so change no task\./);
});

// Break table: for each place that lets a text through (current) or changes it (outdated), texts that meet
// its condition and must still be named. [text, state]
test('a text is corrected only where that is certain, and otherwise named', t => {
  const to = `to ${HOME_CHAT}`;
  const rows = [
    // Corrected: the plain forms.
    [`When done, SendMessage ${to}.`, 'outdated'],
    [`Use \`SendMessage\` with {"to": "${HOME_CHAT}", "message": "done"}.`, 'outdated'],
    [`Do not finish early. Then use SendMessage ${to}.`, 'outdated'],
    [`Report twice: SendMessage ${to}; at the end SendMessage ${to} again.`, 'outdated'],
    [`Tell ${HOME_CHAT} with SendMessage.`, 'outdated'],
    // Current: none of the guidance.
    ['Call the Telegram sendMessage method with the report.', 'current'],
    [`Use ${SEND} with session_id "${HOME_CHAT}".`, 'current'],
    [`Read ${HOME_CHAT} and write the report.`, 'current'],
    // Place 1, no exact SendMessage: another spelling beside a chat's ID.
    [`Use sendMessage ${to}.`, 'unsure'],
    [`Use SENDMESSAGE ${to}. Then stop.`, 'unsure'],
    [`Use SendMessage ${to}, then sendMessage ${to}.`, 'unsure'],
    [`Use mcp__other__SendMessage ${to}.`, 'unsure'],
    // Place 2, a chat ID is named: the tool is for something else, or for something else too.
    ['When done, SendMessage to the home chat.', 'unsure'],
    ['When done, SendMessage to local_example.', 'unsure'],
    [`Start a subagent and SendMessage it the list. The log of ${HOME_CHAT} is the input.`, 'unsure'],
    [`Use SendMessage ${to}, and SendMessage to steer your helpers.`, 'unsure'],
    [`Use SendMessage for the agent you started, and tell ${HOME_CHAT}.`, 'unsure'],
    [`Use SendMessage with to: "worker". The chat ${HOME_CHAT} reads it.`, 'unsure'],
    // A second message, to someone the text names another way.
    [`SendMessage ${to}, and SendMessage to "Ops home".`, 'unsure'],
    [`SendMessage ${to}. Then SendMessage to main.`, 'unsure'],
    [`SendMessage ${to} and to "worker" with the list.`, 'unsure'],
    [`SendMessage the summary. The log is in ${HOME_CHAT}; SendMessage ${to}.`, 'unsure'],
    // Place 3, a text that already tells the two apart.
    [`Never use SendMessage ${to}.`, 'unsure'],
    [`Use ${SEND} instead of SendMessage ${to}.`, 'unsure'],
    [`Use SendMessage ${to}; where it is refused use send_message.`, 'unsure'],
    [`SendMessage fails here, so write a file. Chat: ${HOME_CHAT}.`, 'unsure'],
    [`Don't call SendMessage; ${HOME_CHAT} is only read.`, 'unsure'],
  ];
  const app = computer(t);
  rows.forEach(([text], index) => app.put(`t${index}`, text));
  const plan = computerPlan(app.back(), '1.2.3');
  plan.tasks.forEach((row, index) => {
    assert.equal(row.state, rows[index][1], `${rows[index][0]} -> ${row.state}: ${row.why || ''}`);
    if (row.state === 'outdated') {
      assert.ok(!row.replacement.includes('SendMessage') && row.replacement.includes(SEND), row.replacement);
      assert.equal(OUTDATED_GUIDANCE[0].read(row.replacement), null, 'a corrected text is current');
    } else assert.equal(row.replacement, undefined);
    if (row.state === 'unsure') assert.match(row.why, /^it names SendMessage, but .+: left as it is, name it in the report$/);
  });
  assert.equal(JSON.stringify(plan.tasks[1].replacement), JSON.stringify(`Use \`${SEND}\` with {"session_id": "${HOME_CHAT}", "message": "done"}.`));
});

test('the takeover step and the host\'s own page name the check the script runs', () => {
  const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
  const step = read('repo/docs/agent-playbooks/controller-takeover.md').split('\n').find(line => line.startsWith('- **9g Scheduled tasks on this computer:**'));
  assert.match(step, /in any governance state, once it has claimed or recorded/);
  assert.match(step, /never a task's job, schedule or state; a paused task is left alone\. It asks the owner nothing: report each task corrected, with the kept copy's path that undoes it, and by name each one left as `unsure` or `unread`/);
  assert.ok(!/SendMessage|send_message|mcp__/.test(step), 'the tool names stand in the host\'s own page');
  const skill = read('skills/agent-cost-control/SKILL.md');
  assert.match(skill, /\*\*A scheduled run that messages another chat\*\* uses the tool its host lets such a run use/);
  assert.ok(!/SendMessage|send_message|mcp__/.test(skill));
  const host = read('skills/agent-cost-control/references/host-models.md').split('## Scheduled tasks on a computer\n')[1].split('\n## ')[0];
  for (const words of [SEND, COMPUTER_READ_BACK_SCHEMA, 'toolkit-claude-computer-tasks.cjs plan <file>', '`verify <kept plan> <second file>`', 'with `taskId` and `prompt` alone']) assert.ok(host.includes(words), words);
});
