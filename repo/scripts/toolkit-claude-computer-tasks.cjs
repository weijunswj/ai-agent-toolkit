#!/usr/bin/env node
'use strict';

// Checks the scheduled tasks the Claude desktop app runs on this computer against current guidance, at a
// controller takeover (playbook step 9g; skills/agent-cost-control/references/host-models.md has the
// steps). The failure it prevents: a task's text that names a tool the app refuses costs every run a
// failed call, and each run is a new chat that learns it again.
//
// The texts are the owner's own, so nothing compares them with a template: only guidance on a closed list
// changes, each entry with its reason, never a task's job, schedule or state. The agent lists the tasks
// with the app's own tool and gives each one's file; the text is read here, so no long text is copied by
// hand. The app's own tool writes the replacement. This script writes one file, its copy to undo from.
// The read-back's shape check, the plan's format and the check after the change are the shared ones
// (toolkit-projects-tasks.cjs); the app's side is here, since shared code names no host.
//
//   plan <read-back-file>                 the plan (JSON), kept in a new file whose path goes to stderr
//   verify <plan-file> <read-back-file>   checks a second read-back, after the changes, against that plan
//
// Exit 0 nothing to do or verified, 1 something to change or name, 2 malformed input or bad arguments.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { CHAT_MESSAGE_TOOL } = require('./toolkit-claude-desktop-chat.cjs');
const { MAX_PROMPT, PLAN_SCHEMA, ProjectsTasks, TaskInputError, TaskUpgradePlanner, lfText, plainText, promptDigest, readBack, readJson } = require('./toolkit-projects-tasks.cjs');

const READ_BACK_SCHEMA = 'toolkit.computer-task-read-back.v1';
// A task gives its file, read here, or null where the app says it could not read it.
const READ_BACK = Object.freeze({ schema: READ_BACK_SCHEMA, id: /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/, text: 'file', reads: value => value === null || (plainText(value, 1000) && path.isAbsolute(value)) });
const CHAT_ID = /\blocal_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/;

// Each entry: what it is, why it is outdated, and read(text): null when the text has none of it,
// { text } with the corrected text, or { unsure } with why that cannot be told. It changes a text only
// where that is certain; a text it cannot be certain of is named, with why, and left as it is.
const OUTDATED_GUIDANCE = Object.freeze([
  {
    id: 'message-tool',
    why: 'the app refuses SendMessage to another chat from a chat a scheduled task started',
    read(text) {
      const unsure = why => ({ unsure: `it names SendMessage, but ${why}` });
      const named = /(?<![\w-])SendMessage(?![\w-])/g;
      const exact = (text.match(named) || []).length;
      // Another spelling beside a chat's ID may mean this tool; alone it is some other service's own name.
      if ((text.match(/SendMessage/gi) || []).length !== exact && (exact || CHAT_ID.test(text))) return unsure('not only by that exact name');
      if (!text.includes('SendMessage')) return null;
      if (/send_message/i.test(text)) return unsure('it names send_message too');
      // Each mention names its own chat: in its clause, as a "to" field before the next mention, or, for the first, just before it.
      const [first, ...parts] = text.replace(/select:SendMessage/g, '').split(named);
      const clauses = part => part.split(/[.;\n]/);
      const names = (part, index) => CHAT_ID.test(clauses(part)[0]) || /\bto["'`]?\s*[:=]\s*["'`]?local_/.test(part) || (index === 0 && CHAT_ID.test(clauses(first).pop()));
      if (!CHAT_ID.test(text) || !parts.length || !parts.every(names)) return unsure('not each time with a chat by its local_ ID');
      if (/SendMessage[^.;\n]*\bto\s+["'`](?!local_)/.test(text)) return unsure('it sends to a name that is no local_ ID');
      if (/\b(?:sub-?agents?|helpers?|teammates?|agentId|ListAgents)\b|\bagents?\b[^.;\n]*SendMessage|SendMessage[^.;\n]*\bagents?\b/i.test(text)) return unsure('it speaks of agents too, which SendMessage does reach');
      if (/(?:\b(?:not|never|no longer|cannot|avoid|instead of|rather than|without|except|stop using)\b|n't\b)[^.:;\n]{0,80}SendMessage|SendMessage[^.:;\n]{0,80}(?:\b(?:not|never|cannot|refus\w*|fails?|failed|blocked|unavailable|unless)\b|n't\b)/i.test(text)) return unsure('it also says where that tool is not to be used');
      if (/\bto\b["'`]?\s*[:=]\s*["'`]?(?!local_|["'`\s])/i.test(text)) return unsure('a "to" names something other than a local_ ID');
      return { text: text.replace(named, () => CHAT_MESSAGE_TOOL).replace(/(["'`]?)\bto\1(\s*[:=]\s*["'`]?local_)/g, '$1session_id$1$2') };
    },
  },
]);

// A task's text as its file holds it, without the header the app writes above it: { prompt }, or
// { prompt: null, unread: why }. The file sits in a folder named for its task, so a path given for the
// wrong task is never read as this one's.
function taskText(id, file) {
  const unread = why => ({ prompt: null, unread: `its text could not be read: ${why}` });
  if (file === null) return unread('the app gave no file for it');
  if (path.basename(path.dirname(file)) !== id) return unread('the file given is not in a folder named for this task');
  let text;
  try { text = lfText(fs.readFileSync(file, 'utf8')); } catch (error) { return unread(`the file gave ${error.code || 'an error'}`); }
  const header = /^---\n(?:[^\n]*\n)*?---(?:\n|$)/.exec(text);
  if (text.startsWith('---\n') && !header) return unread('its header has no end');
  if (header && !/^name:/m.test(header[0])) return unread('its header is not the one the app writes');
  const prompt = (header ? text.slice(header[0].length) : text).trim();
  if (!prompt) return unread('it holds no text');
  if (prompt.includes('\ufffd')) return unread('it is not plain UTF-8 text');
  return prompt.length > MAX_PROMPT ? unread('it is too long') : { prompt };
}

const computerTasks = raw => readBack(raw, READ_BACK).map(({ file, ...task }) => ({ ...task, ...taskText(task.id, file) }));

// The plan for this computer's tasks. States: current (none of the listed guidance), outdated (before and
// replacement), unsure and unread (named, left as they are) and stopped (paused in the app: left alone).
function computerPlan(raw, version) {
  const rows = computerTasks(raw).map(({ prompt, unread, ...task }) => {
    const row = { id: task.id, name: task.name, cron: task.cron, prompt_sha256: prompt === null ? null : promptDigest(prompt), paused: !task.enabled };
    if (row.paused) return { ...row, state: 'stopped', why: 'it is paused in the app: left as it is' };
    if (prompt === null) return { ...row, state: 'unread', why: unread };
    let text = prompt;
    const changes = [];
    const doubts = [];
    for (const entry of OUTDATED_GUIDANCE) {
      const found = entry.read(text);
      if (found && found.unsure) doubts.push(found.unsure);
      else if (found) { text = found.text; changes.push(entry.why); }
    }
    if (doubts.length) return { ...row, state: 'unsure', why: `${doubts.join('; ')}: left as it is, name it in the report` };
    return changes.length ? { ...row, state: 'outdated', why: changes.join('; '), before: prompt, replacement: text } : { ...row, state: 'current' };
  });
  return { schema: PLAN_SCHEMA, mode: 'computer', toolkit: version, tasks: rows, unpause: null };
}

// The shared check, reading each task's file again. A project's plan is not one of these.
function verifyComputer(plan, raw) {
  if (!plan || plan.mode !== 'computer') throw new TaskInputError('TASK_PLAN', 'the plan file is not one this script wrote');
  return new TaskUpgradePlanner().verify(plan, raw, { read: computerTasks });
}

// Keeps the plan, with each changed task's text as it was, in a file of its own that no later run writes
// over: a second plan, made once the tasks are corrected, holds no earlier text. Read back before it counts.
function keepPlan(text, { home = os.homedir(), now = new Date() } = {}) {
  const folder = path.join(home, '.ai-agent-toolkit', 'backups', 'scheduled-tasks');
  const file = path.join(folder, `${now.toISOString().replace(/[:.]/g, '-')}.json`);
  try {
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(file, text, { flag: 'wx', mode: 0o600 });
    if (fs.readFileSync(file, 'utf8') !== text) throw new Error('read back otherwise');
  } catch { throw new TaskInputError('TASK_COPY', 'the copy to undo from could not be written, so change no task'); }
  return file;
}

function main(args = process.argv.slice(2)) {
  try {
    const [mode, ...files] = args;
    const wanted = mode === 'plan' ? 1 : mode === 'verify' ? 2 : 0;
    if (!wanted || files.length !== wanted || files.some(file => file.startsWith('--'))) throw new TaskInputError('TASK_ARGUMENTS', 'use plan <read-back-file>, or verify <plan-file> <read-back-file>');
    if (mode === 'plan') {
      const plan = computerPlan(readJson(files[0]), new ProjectsTasks().version());
      const output = `${JSON.stringify(plan, null, 2)}\n`;
      process.stderr.write(`Plan and copy to undo from: ${keepPlan(output)}\n`);
      process.stdout.write(output);
      return plan.tasks.some(row => !['current', 'stopped'].includes(row.state)) ? 1 : 0;
    }
    const result = verifyComputer(readJson(files[0], 'TASK_PLAN'), readJson(files[1]));
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return result.verified ? 0 : 1;
  } catch (error) {
    process.stderr.write(`Scheduled tasks not checked${error instanceof TaskInputError ? ` (${error.message}): ${error.rule}` : ': an unexpected error'}.\n`);
    return 2;
  }
}

if (require.main === module) process.exitCode = main();
module.exports = Object.freeze({ OUTDATED_GUIDANCE, READ_BACK_SCHEMA, computerPlan, verifyComputer });
