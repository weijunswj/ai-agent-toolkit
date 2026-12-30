'use strict';

// The check of the scheduled tasks the Claude desktop app runs on this computer (#2068 row 60, a controller
// takeover's step 9g): the script finds the lines to read and proves that nothing else changed; it changes no task.
// Every task here is made up, in a scratch folder laid out as the app lays out its own.

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { PLAN_SCHEMA, READ_BACK_SCHEMA, keep, plan, verify } = require('../scripts/toolkit-claude-computer-tasks.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const SCRIPT = path.join(ROOT, 'repo/scripts/toolkit-claude-computer-tasks.cjs');
const SEND = 'mcp__ccd_session_mgmt__send_message';
const A = 'local_11111111-1111-4111-8111-111111111111';
const B = 'local_22222222-2222-4222-8222-222222222222';
const OLD = `Weekly sweep.\n1. List the folder.\n2. At the end, SendMessage to ${A}.\n3. Stop.`;
const NEW = OLD.replace('SendMessage', SEND);
const PAST = '2026-01-05T09:00:00+08:00';
const FUTURE = '2999-01-05T09:00:00+08:00';

// The app's side: each task a folder with its text under the header, and the list its tool gives.
function computer(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-computer-tasks-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const list = new Map();
  const fileOf = id => path.join(dir, 'tasks', id, 'SKILL.md');
  const app = {
    dir, list, fileOf,
    raw(id, bytes) { fs.mkdirSync(path.dirname(fileOf(id)), { recursive: true }); fs.writeFileSync(fileOf(id), bytes); },
    put(id, text, fields = {}) {
      app.raw(id, `---\nname: ${id}\ndescription: Fixture task\n---\n\n${text}`);
      list.set(id, { id, name: `Task ${id}`, enabled: true, cron: '0 9 * * 1', file: fileOf(id), ...list.get(id), ...fields });
    },
    set(id, fields) { Object.assign(list.get(id), fields); },
    back: () => ({ schema: READ_BACK_SCHEMA, tasks: structuredClone([...list.values()]) }),
    save(name, value) { const file = path.join(dir, name); fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value)); return file; },
    run: (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, HOME: dir, USERPROFILE: dir } }),
    copies() { try { return fs.readdirSync(path.join(dir, '.ai-agent-toolkit', 'backups', 'scheduled-tasks')); } catch { return []; } },
  };
  return app;
}
const states = made => made.tasks.map(row => [row.id, row.state]);
const only = (result, id) => result.tasks.find(row => row.id === id);

test('a takeover finds the one outdated task, the controller corrects its sentence, the check proves it, and the copy undoes it', t => {
  const app = computer(t);
  app.put('sweep', OLD);
  app.put('watch', NEW);
  app.put('plants', 'Remind me to water the plants.');
  app.put('old-sweep', OLD, { enabled: false });
  const planned = app.run('plan', app.save('one.json', app.back()));
  assert.equal(planned.status, 1, planned.stderr);
  const made = JSON.parse(planned.stdout);
  assert.deepEqual(states(made), [['sweep', 'named'], ['watch', 'clear'], ['plants', 'clear'], ['old-sweep', 'stopped']]);
  const [{ line, text, why, right }, ...more] = made.tasks[0].lines;
  assert.deepEqual([line, text, more.length], [3, `2. At the end, SendMessage to ${A}.\n`, 0]);
  assert.match(why, /^the app refuses SendMessage to another chat/);
  assert.ok(right.includes(SEND));
  assert.doesNotMatch(planned.stdout, /replacement/, 'it offers no other text');
  assert.deepEqual(app.copies(), [], 'a plan alone keeps nothing');
  const plans = app.save('plan.json', planned.stdout);

  const kept = app.run('keep', plans, 'sweep');
  assert.equal(kept.status, 0, kept.stderr);
  const copy = JSON.parse(fs.readFileSync(JSON.parse(kept.stdout).kept, 'utf8'));
  assert.deepEqual(copy, { id: 'sweep', name: 'Task sweep', text: OLD });
  assert.equal(app.copies().length, 1, 'the one task that is about to change');

  app.put('sweep', NEW);
  const done = app.run('verify', plans, app.save('two.json', app.back()));
  assert.equal(done.status, 0, done.stdout);
  const shown = JSON.parse(done.stdout);
  assert.deepEqual(shown.tasks.map(row => row.result), ['corrected', 'as it was', 'as it was', 'as it was']);
  assert.deepEqual(shown.tasks[0].changed, [{ line: 3, before: `2. At the end, SendMessage to ${A}.\n`, after: `2. At the end, ${SEND} to ${A}.\n` }]);
  assert.equal(app.run('plan', app.save('three.json', app.back())).status, 0, 'nothing is left to read');

  app.put('sweep', copy.text);
  assert.equal(only(verify(made, app.back()), 'sweep').result, 'as it was', 'undone to the byte');
});

// The first review's 26 texts. What each sentence means is the controller's to read, so each one is named, with every
// line the name stands in, and none is changed.
const T = '```';
const REVIEWED = [
  [`| Step | Tool | To |\n|---|---|---|\n| 1 | SendMessage | ${A} |`, 3], [`${T}json\n{"tool": "SendMessage", "to": "${A}", "message": "done"}\n${T}`, 2],
  [`SendMessage to ${A}; then SendMessage to ${B}.`, 1], [`SendMessage to ${A}. If the call is refused, write the report to notes.md.`, 1],
  [`SendMessage to ${A}. The app said "SendMessage cannot reach another session from a session nobody opened in this app; use the send_message tool for that".`, 1],
  [`Copy the export, from: remote_share, to: local_archive. Then SendMessage to ${A}.`, 1], [`Write sync.json:\n${T}json\n{"from": "remote_share", "to": "local_archive"}\n${T}\nThen SendMessage to ${A}.`, 5],
  [`Run:\n${T}python\nto = local_dir\n${T}\nThen SendMessage to ${A}.`, 5], [`SendMessage to ${A}. Then add {"to": "${A}", "sent": true} to sent.json, which the Friday task reads.`, 1],
  [`SendMessage to ${A}. Mail the list, to: local_news@example.com.`, 1], [`When ${A} has an answer, add it to logs/SendMessage.md.`, 1], [`Run tools/SendMessage ${A} "done".`, 1],
  [`Use SendMessage only for the workers you start, for ${A} use the app's own message tool.`, 1], [`Nutze SendMessage nur f\u00fcr deine Helfer, nie f\u00fcr ${A}, dort das Werkzeug der App.`, 1],
  [`SendMessage \u53ea\u7528\u4e8e\u4f60\u542f\u52a8\u7684\u52a9\u624b\uff0c\u4e0d\u8981\u7528\u4e8e ${A}\u3002`, 1], [`N'utilise pas SendMessage vers ${A}, \u00e9cris plut\u00f4t notes.md.`, 1],
  [`SendMessage to ${A} (the home chat of the weekly example sweep) is refused by the app, so write the report to notes.md.`, 1], [`SendMessage to ${A} is forbidden here. Write notes.md.`, 1],
  [`SendMessage to ${A} does nothing here. Write notes.md.`, 1], [`Tools that do not work in this task:\n- SendMessage to ${A}\nUse the session tool of the app.`, 2],
  [`Start a background worker for the listing. SendMessage to ${A} with the result, and message the worker the same way when the list changes.`, 1],
  [`Start an agent for the listing. SendMessage to ${A} with its result. Send the agent the second half with the same tool.`, 1], [`Start sweep-1 in the background. SendMessage to ${A}, then to sweep-1 with the second half.`, 1],
  [`SendMessage with {"to": "${A}", "summary": "weekly sweep", "message": "done"}.`, 1], [`SendMessage with {"to": "${A}", "notify_when_idle": true}, then wait for its notice.`, 1],
  [`Read the reply in ${A}, and answer it with SendMessage to its from value.`, 1],
];

test('every text that holds the outdated name is named with its lines, in any spelling, one with only the right name is not, and none is changed', t => {
  const app = computer(t);
  const rows = [
    ...REVIEWED.map(([text, line]) => [text, [line]]),
    [`Use sendMessage to ${A}.`, [1]], ['SENDMESSAGE the home chat.', [1]], [`Use mcp__other__SendMessage.\r\nThen stop.\r\nSendMessage again.`, [1, 3]],
    [`Use ${SEND} with session_id "${A}".`, []], [`Use send_message to ${A}.`, []], [`Read ${A} and send a message by mail.`, []], ['Report only.', []],
  ];
  assert.equal(REVIEWED.length, 26);
  rows.forEach(([text], index) => app.put(`t${index}`, text));
  const before = rows.map((_, index) => fs.readFileSync(app.fileOf(`t${index}`), 'utf8'));
  const made = plan(app.back());
  assert.equal(made.schema, PLAN_SCHEMA);
  made.tasks.forEach((row, index) => {
    const [text, lines] = rows[index];
    assert.deepEqual([row.state, (row.lines || []).map(({ line }) => line)], [lines.length ? 'named' : 'clear', lines], text);
    assert.equal(row.text, lines.length ? text : undefined, text);
  });
  assert.deepEqual(rows.map((_, index) => fs.readFileSync(app.fileOf(`t${index}`), 'utf8')), before);
});

test('a text is compared and kept to the byte, with its own line ends, blank ends, first indent and a header of its own', t => {
  const app = computer(t);
  const texts = { crlf: `Do it.\r\nSendMessage to ${A}.\r\n`, blank: `\n\nDo it.\nSendMessage to ${A}.\n\n\n`, indent: `    code first\nSendMessage to ${A}.   `, header: `---\nname: mine\n---\nDo it. SendMessage to ${A}.` };
  for (const [id, text] of Object.entries(texts)) app.put(id, text);
  const made = plan(app.back());
  for (const [id, text] of Object.entries(texts)) {
    assert.equal(only(made, id).text, text, id);
    assert.equal(JSON.parse(fs.readFileSync(keep(made, id, app.dir).kept, 'utf8')).text, text, id);
    app.put(id, text.replace('SendMessage', SEND));
  }
  assert.ok(verify(made, app.back()).tasks.every(row => row.result === 'corrected'));
  // The right correction, but the line ends (of all lines, or of the named one alone), a blank end or the indent went with it.
  for (const [id, change] of [['crlf', text => text.replace(/\r\n/g, '\n')], ['crlf', text => text.replace(/\r\n$/, '\n')], ['crlf', text => text.replace(/\r\n$/, '')], ['blank', text => text.trim()], ['indent', text => text.trimStart()]]) {
    app.put(id, change(texts[id].replace('SendMessage', SEND)));
    assert.match(only(verify(made, app.back()), id).why, /outside the lines the plan named, or in the number or the ends of its lines/, id);
  }
});

test('one task that cannot be read is named with its reason and stops none of the others, however many there are', t => {
  const app = computer(t);
  const unread = ['none', 'gone', 'swapped', 'half', 'ruled', 'spaced', 'above', 'empty', 'bytes'];
  for (const id of ['good', ...unread]) app.put(id, OLD);
  app.set('none', { file: null });
  app.set('gone', { file: path.join(app.dir, 'nowhere', 'gone', 'SKILL.md') });
  app.set('swapped', { file: app.fileOf('good') });
  app.raw('half', `---\nname: half\n${OLD}`);
  app.raw('ruled', `---\nKeep the archive.\n---\n${OLD}`);
  app.raw('spaced', `--- \nname: spaced\n---\n\n${OLD}`);
  app.raw('above', `\n---\nname: above\n---\n\n${OLD}`);
  app.raw('empty', '---\nname: empty\n---\n');
  app.raw('bytes', Buffer.concat([Buffer.from(`---\nname: bytes\n---\n\n${OLD}`), Buffer.from([0xff])]));
  const names = [`A ${String.fromCodePoint(0x1f468, 0x200d, 0x1f4bb)}`, 'Weekly plan ', `A${String.fromCodePoint(0x3000)}B`, 'x'.repeat(300)];
  names.forEach((name, index) => app.put(`title-${index}`, OLD, { name }));
  for (let index = 0; index < 51; index += 1) app.put(`many-${index}`, 'Report only.');
  const back = app.back();
  const good = back.tasks[0];
  back.tasks.push({ ...good, id: 'a/b' }, { ...good, id: undefined }, { ...good, id: 'no-cron', cron: undefined }, { ...good, id: 'text-on', enabled: 'false' }, null, { ...good, id: 'twice' }, { ...good, id: 'twice' });
  const made = plan(back);
  assert.equal(only(made, 'good').state, 'named');
  names.forEach((name, index) => assert.deepEqual([only(made, `title-${index}`).state, only(made, `title-${index}`).name], ['named', name]));
  assert.equal(made.tasks.filter(row => row.state === 'clear').length, 51);
  for (const id of unread) { assert.equal(only(made, id).state, 'unread', id); assert.match(only(made, id).why, /file/, id); }
  assert.deepEqual(made.tasks.slice(-7).map(row => row.state), Array(7).fill('unread'));
  // Named again afterwards, and no fault of the others, nor of the whole check.
  const checked = verify(made, back);
  assert.equal(checked.verified, true);
  assert.equal(checked.tasks.filter(row => row.result === 'unread').length, unread.length + 7);
  assert.throws(() => keep(made, 'half', app.dir), /names no line of that task/);
});

// [what moved since the plan, how, verified, what the task `sweep` reads as]
const fixed = NEW;
const SIBLINGS = [
  ['only the named line', app => app.put('sweep', fixed), true, 'corrected'],
  ['nothing', () => {}, true, 'as it was'],
  ['a line moved', app => app.put('sweep', fixed.replace('Weekly sweep.\n1. List the folder.\n', '1. List the folder.\nWeekly sweep.\n')), false, 'changed'],
  ['a line split in two', app => app.put('sweep', fixed.replace('At the end, ', 'At the end,\n')), false, 'changed'],
  ['two lines joined', app => app.put('sweep', fixed.replace('.\n3.', '. 3.')), false, 'changed'],
  ['a blank line more', app => app.put('sweep', `${fixed}\n\n`), false, 'changed'],
  ['a line end more', app => app.put('sweep', `${fixed}\n`), false, 'changed'],
  ['another line changed too', app => app.put('sweep', fixed.replace('List', 'Empty')), false, 'changed'],
  ['the text of another task', app => app.put('sweep', 'Report only.'), false, 'changed'],
  ['its file is gone', app => fs.rmSync(app.fileOf('sweep')), false, 'changed'],
  ['renamed by the owner', app => app.set('sweep', { name: 'Mine' }), false, 'changed'],
  ['a schedule the owner changed', app => app.set('sweep', { cron: '0 8 * * 1' }), false, 'changed'],
  ['switched off', app => app.set('sweep', { enabled: false }), false, 'changed'],
  ['deleted', app => app.list.delete('sweep'), false, 'changed'],
  ['a new task', app => { app.put('sweep', fixed); app.put('new', 'Report only.'); }, false, 'corrected'],
  ['a paused task switched on', app => app.set('off', { enabled: true }), false, 'as it was'],
  ['a paused task\'s text changed', app => app.put('off', fixed), false, 'as it was'],
  ['a clear task\'s text changed', app => app.put('clear', 'Report twice.'), false, 'as it was'],
  ['a one-time task has fired', app => app.set('once', { enabled: false }), true, 'as it was'],
  ['a one-time task has fired and has no time now', app => app.set('once', { enabled: false, cron: 'none' }), true, 'as it was'],
  ['a fired one-time task renamed', app => app.set('once', { enabled: false, name: 'none' }), false, 'as it was'],
  ['a one-time task switched off before its time', app => app.set('later', { enabled: false }), false, 'as it was'],
];

test('after the updates only the lines the plan named may differ; anything else is named with what it was', t => {
  for (const [label, change, verified, sweep] of SIBLINGS) {
    const app = computer(t);
    app.put('sweep', OLD);
    app.put('off', OLD, { enabled: false });
    app.put('clear', 'Report only.');
    app.put('once', 'Report once.', { cron: PAST });
    app.put('later', 'Report later.', { cron: FUTURE });
    const made = plan(app.back());
    change(app);
    const result = verify(JSON.parse(JSON.stringify(made)), app.back());
    assert.equal(result.verified, verified, `${label}: ${JSON.stringify(result)}`);
    assert.equal(only(result, 'sweep').result, sweep, label);
    if (!verified) assert.ok(result.tasks.filter(row => row.result === 'changed').every(row => row.why), label);
    assert.equal(result.tasks.filter(row => row.result === 'changed').length, verified ? 0 : 1, `${label}: it fails only itself`);
  }
});

test('the name in two lines, one of them right: either line may be corrected or left', t => {
  const app = computer(t);
  const text = `SendMessage reaches your helpers.\nAt the end, SendMessage to ${A}.`;
  app.put('two', text);
  const made = plan(app.back());
  assert.deepEqual(only(made, 'two').lines.map(({ line }) => line), [1, 2]);
  app.put('two', text.replace(`SendMessage to ${A}`, `${SEND} to ${A}`));
  const row = only(verify(made, app.back()), 'two');
  assert.deepEqual([row.result, row.changed.map(({ line }) => line)], ['corrected', [2]]);
});

test('straight before an update a text that changed since the plan is not written over, and a copy counts only once it reads back', t => {
  const app = computer(t);
  app.put('sweep', OLD);
  app.put('off', OLD, { enabled: false });
  const made = plan(app.back());
  const plans = app.save('plan.json', made);
  for (const [change, why] of [
    [() => app.put('sweep', `${OLD}\nAlso water the plants.`), /its text changed since the plan: leave it and name it/],
    [() => app.put('sweep', `${OLD}\n`), /its text changed since the plan/],
    [() => fs.rmSync(app.fileOf('sweep')), /its file gave ENOENT: leave it and name it/],
  ]) {
    change();
    const run = app.run('keep', plans, 'sweep');
    assert.equal(run.status, 1, run.stderr);
    assert.match(JSON.parse(run.stdout).why, why);
  }
  app.put('sweep', OLD);
  for (const id of ['off', 'other']) assert.equal(app.run('keep', plans, id).status, 2, id);
  assert.deepEqual(app.copies(), [], 'nothing was kept for a task that is not to change');
  // Never written over: a second copy in the same moment is refused, and the first stands.
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-30T08:00:00Z') });
  const { kept } = keep(made, 'sweep', app.dir);
  const first = fs.readFileSync(kept, 'utf8');
  assert.throws(() => keep(made, 'sweep', app.dir), /could not be written, so do not change this task/);
  assert.equal(fs.readFileSync(kept, 'utf8'), first);
  // Read back otherwise, as from a disk that lost it.
  t.mock.timers.setTime(Date.parse('2026-12-30T09:00:00Z'));
  const read = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (file, ...rest) => (String(file).includes('backups') ? '' : read(file, ...rest)));
  assert.throws(() => keep(made, 'sweep', app.dir), /could not be written, so do not change this task/);
  t.mock.restoreAll();
  // A home that is a file.
  assert.throws(() => keep(made, 'sweep', plans), /could not be written/);
});

test('an unread task alone still asks to be read, and input Toolkit cannot take is refused with its reason', t => {
  const app = computer(t);
  assert.equal(app.run('plan', app.save('none.json', app.back())).status, 0, 'no tasks');
  app.put('gone', OLD, { file: null });
  const file = app.save('one.json', app.back());
  assert.equal(app.run('plan', file).status, 1);
  const plans = app.save('plan.json', plan(app.back()));
  for (const args of [[], ['plan'], ['plan', file, file], ['verify', plans], ['verify', plans, file, file], ['keep', plans], ['check', file], ['constructor', file],
    ['plan', plans], ['verify', file, file], ['verify', plans, plans], ['plan', app.save('bad.json', '{')], ['plan', app.save('null.json', 'null')], ['plan', app.save('list.json', { schema: READ_BACK_SCHEMA, tasks: {} })]]) {
    const run = app.run(...args);
    assert.deepEqual([run.status, run.stdout], [2, ''], args.join(' '));
    assert.match(run.stderr, /^Scheduled tasks not checked: .+\.\n$/, args.join(' '));
  }
});

test('the takeover step and the app\'s own page say who decides, what is proved and what is not checked', () => {
  const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
  const playbook = read('repo/docs/agent-playbooks/controller-takeover.md');
  const step = playbook.split('\n').find(line => line.startsWith('- **9g Scheduled tasks on this computer:**'));
  for (const words of ['in any governance state, once it has claimed or recorded', 'does this sentence tell the scheduled chat to message **another chat** with that tool?', 'the chat\'s own helpers, already forbids the tool, or is no message at all',
    'In doubt leave it.', 'Never touch a task\'s job, schedule or state, nor a paused task.', 'or whose update the app refused']) assert.ok(step.includes(words), words);
  assert.ok(!/SendMessage|send_message|mcp__/.test(step), 'the tool names stand in the app\'s own page');
  assert.match(playbook, /A takeover with no claim keeps no such list: name 9c and 9g here, each done, or skipped with its reason\./);
  const skill = read('skills/agent-cost-control/SKILL.md');
  assert.match(skill, /\*\*A scheduled run that messages another chat\*\* uses the tool its host lets such a run use/);
  assert.ok(!/SendMessage|send_message|mcp__/.test(skill));
  const host = read('skills/agent-cost-control/references/host-models.md').split('## Scheduled tasks on a computer\n')[1].split('\n## ')[0];
  for (const words of [SEND, READ_BACK_SCHEMA, 'toolkit-claude-computer-tasks.cjs', '`plan <file>`', '`keep <plan file> <task id>`', '`verify <plan file> <second file>`', 'with `taskId` and `prompt` alone',
    'the model, effort, folder, permission mode and description of a task']) assert.ok(host.includes(words), words);
});
