#!/usr/bin/env node
'use strict';

// Finds outdated guidance in the scheduled tasks the Claude desktop app runs on this computer, and proves its
// correction, at a controller takeover (playbook step 9g; skills/agent-cost-control/references/host-models.md has
// the steps). The failure it prevents: a task's text that names a tool the app refuses costs every run a failed call.
// The texts are the owner's own, and no pattern can tell what a sentence means: this script finds and compares, and
// changes no task. The controller reads the lines it names and corrects them with the app's own tool.
//
//   plan <read-back-file>                 each task: named (with its lines), clear, stopped (paused) or unread
//   keep <plan-file> <task id>            straight before that task's update: its text is still the plan's; keeps a copy
//   verify <plan-file> <read-back-file>   a second list, after the updates: only lines the plan named may differ
//
// Exit 0 nothing to read, kept or as planned, 1 something to read or name, 2 malformed input or bad arguments.
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { CHAT_MESSAGE_TOOL } = require('./toolkit-claude-desktop-chat.cjs');

const READ_BACK_SCHEMA = 'toolkit.computer-task-read-back.v1';
const PLAN_SCHEMA = 'toolkit.computer-task-plan.v1';
// The closed list: what to look for (in any spelling), why it is outdated, and the right form.
const OUTDATED_GUIDANCE = Object.freeze([{
  find: /sendmessage/i,
  why: 'the app refuses SendMessage to another chat from a chat a scheduled task started',
  right: `to message another chat, such a chat uses ${CHAT_MESSAGE_TOOL} with session_id (that chat's local_ ID) and message`,
}]);

const refuse = message => { throw Object.assign(new Error(message), { refused: true }); };
const digest = text => (text === undefined ? null : createHash('sha256').update(text).digest('hex'));
const linesOf = text => text.split(/(?<=\n)/);

function readJson(file, schema) {
  let value = null;
  try { value = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { /* refused below */ }
  if (value?.schema !== schema || !Array.isArray(value.tasks)) refuse(`${path.basename(file)} is not a JSON object with the schema ${schema} and a tasks list`);
  return value;
}

// A task's text to the byte, { text }, or { why }: what its file holds below the app's header and the one blank line
// after it. The file's folder is named for its task, so another task's file is never read as this one's.
function textOf(id, file) {
  if (typeof file !== 'string' || !path.isAbsolute(file) || path.basename(path.dirname(file)) !== id) return { why: 'the app gave no file for it, or one that is not in a folder named for this task' };
  let bytes;
  try { bytes = fs.readFileSync(file); } catch (error) { return { why: `its file gave ${error.code || 'an error'}` }; }
  const [header, text] = /^(---\r?\nname:(?:(?!\n---\r?\n)[^])*\n---\r?\n(?:\r?\n)?)([^]+)$/.exec(bytes)?.slice(1) || [];
  if (!text) return { why: 'its file is not the app\'s header with a text below it' };
  return Buffer.from(header + text).equals(bytes) ? { text } : { why: 'its file is not UTF-8 text' };
}

// Each task of a read-back with its text, or why it cannot be read, which stops none of the others.
const tasksOf = ({ tasks }) => tasks.map((given, index) => {
  const { id, name, cron, enabled, file } = given || {};
  const whole = typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id) && typeof name === 'string' && typeof cron === 'string' && typeof enabled === 'boolean' && tasks.filter(task => task?.id === id).length === 1;
  return whole ? { id, name, cron, enabled, file, ...textOf(id, file) } : { id: `entry ${index + 1}`, name: String(name ?? id ?? 'no name'), why: 'its id, name, cron or enabled is missing, of another kind, or its id is there twice' };
});

function plan(raw) {
  const tasks = tasksOf(raw).map(({ text, why, ...task }) => {
    const row = { ...task, sha256: digest(text) };
    if (task.enabled === false) return { ...row, state: 'stopped' };
    if (why) return { ...row, state: 'unread', why };
    const lines = linesOf(text).flatMap((line, index) => OUTDATED_GUIDANCE.filter(({ find }) => find.test(line)).map(guidance => ({ line: index + 1, text: line, why: guidance.why, right: guidance.right })));
    return lines.length ? { ...row, state: 'named', lines, text } : { ...row, state: 'clear' };
  });
  return { schema: PLAN_SCHEMA, tasks };
}

// Keeps a named task's text in a new file, read back before it counts: { kept }, or { why } where it is not the plan's.
function keep({ tasks }, id, home = os.homedir()) {
  const row = tasks.find(task => task.id === id && task.state === 'named');
  if (!row) refuse('the plan names no line of that task');
  const now = textOf(id, row.file);
  if (now.text !== row.text) return { why: `${now.why || 'its text changed since the plan'}: leave it and name it` };
  const file = path.join(home, '.ai-agent-toolkit', 'backups', 'scheduled-tasks', `${new Date().toISOString().replace(/[:.]/g, '-')}-${id}.json`);
  const copy = `${JSON.stringify({ id, name: row.name, text: row.text }, null, 2)}\n`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, copy, { flag: 'wx', mode: 0o600 });
    if (fs.readFileSync(file, 'utf8') !== copy) throw new Error('it reads back otherwise');
  } catch { refuse('the copy to put back could not be written, so do not change this task'); }
  return { kept: file };
}

// Each planned task against the list as it is now. A one-time task whose time has come since is no fault; a text that
// could not be read at the plan was never to be changed, so it is named and fails nothing.
function verify(planned, raw) {
  const after = new Map(tasksOf(raw).map(task => [task.id, task]));
  const tasks = planned.tasks.map(row => {
    const task = after.get(row.id);
    after.delete(row.id);
    const answer = (result, more) => ({ id: row.id, name: row.name, result, ...more });
    if (!task) return answer('changed', { why: 'it is no longer in the list' });
    const fired = row.enabled && task.enabled === false && /^\d{4}-\d\d-\d\dT/.test(row.cron) && Date.parse(row.cron) <= Date.now();
    const wrong = ['name', 'cron', 'enabled'].filter(key => task[key] !== row[key] && !(fired && (key === 'enabled' || (key === 'cron' && task.cron === 'none')))).map(key => `its ${key} was ${JSON.stringify(row[key])}`);
    if (row.sha256 && task.why) wrong.push(task.why);
    const moved = row.sha256 && !task.why && digest(task.text) !== row.sha256;
    if (moved && !row.text) wrong.push('its text changed, and the plan named no line of it');
    const [was, is] = moved && row.text ? [row.text, task.text].map(linesOf) : [[], []];
    const named = new Set((row.lines || []).map(({ line }) => line));
    const held = lines => lines.map((line, index) => (named.has(index + 1) ? /\r?\n?$/.exec(line)[0] : line));
    if (JSON.stringify(held(was)) !== JSON.stringify(held(is))) wrong.push('its text changed outside the lines the plan named, or in the number or the ends of its lines');
    const changed = was.flatMap((before, index) => (before === is[index] ? [] : [{ line: index + 1, before, after: is[index] ?? null }]));
    if (wrong.length) return answer('changed', { why: wrong.join('; '), changed });
    return row.sha256 ? answer(changed.length ? 'corrected' : 'as it was', { changed }) : answer('unread', { why: row.why || 'its text could not be read at the plan' });
  });
  for (const { id, name } of after.values()) tasks.push({ id, name, result: 'changed', why: 'it is new since the plan' });
  return { verified: tasks.every(({ result }) => result !== 'changed'), tasks };
}

function main([mode, first, second, ...rest] = process.argv.slice(2)) {
  try {
    if (!first || rest.length || !{ plan: !second, keep: second, verify: second }[mode]) refuse('use plan <read-back-file>, keep <plan-file> <task id>, or verify <plan-file> <read-back-file>');
    const given = readJson(first, mode === 'plan' ? READ_BACK_SCHEMA : PLAN_SCHEMA);
    const answer = mode === 'plan' ? plan(given) : mode === 'keep' ? keep(given, second) : verify(given, readJson(second, READ_BACK_SCHEMA));
    process.stdout.write(`${JSON.stringify(answer, null, 2)}\n`);
    return answer.kept || answer.verified || (mode === 'plan' && answer.tasks.every(({ state }) => ['clear', 'stopped'].includes(state))) ? 0 : 1;
  } catch (error) {
    process.stderr.write(`Scheduled tasks not checked: ${error.refused ? error.message : 'an unexpected error'}.\n`);
    return 2;
  }
}

if (require.main === module) process.exitCode = main();
module.exports = Object.freeze({ PLAN_SCHEMA, READ_BACK_SCHEMA, keep, plan, verify });
