'use strict';

// What a controller chat's own shell calls run of the programme, for the turn-end owed check
// (toolkit-owed-check-hook.cjs): each `programme.cjs ... --controller` in a command, and the chats whose assignment one of
// its background commands is still writing. It reads the commands and the host's list of running tasks, and runs nothing.

// The arguments of each programme.cjs run with --controller in a shell call: `node <...>/programme.cjs ... --controller`
// as a command it executes, with the script or the flags written out or held in a variable the same call
// sets. A command that only mentions them (a search, a commit message, a file it writes, --help) does
// not count. Accepted gaps, each toward silence: a script file that runs it, a variable set in a loop, by
// `export`, as an array or as a PowerShell splat, a PowerShell variable whose path holds a space, and a
// node flag that takes a value. A controller that launched a gate counts without this.
function controllerRuns(name, command) {
  if (!/programme\.cjs/.test(command) || !/--controller\b/.test(command)) return [];
  const { scriptCommands, scriptContext } = require('./toolkit-shell-call.cjs');
  let commands;
  try { commands = scriptCommands(command, scriptContext({ tool_name: name, tool_input: { command } })).filter(one => !one.looksPast); } catch { return []; }
  const found = [];
  const variables = new Map();
  const split = words => words.join(' ').split(/\s+/).map(word => word.replace(/^["']+|["']+$/g, '')).filter(Boolean);
  for (const { words, sourceWords = [] } of commands) {
    // NAME=value (bash), or $name = value and $name=value (PowerShell).
    const assignment = /^\$?([A-Za-z_]\w*)(?:=(.*))?$/s.exec(sourceWords[0] || '');
    if (assignment && (assignment[2] !== undefined || sourceWords[1] === '=')) {
      variables.set(assignment[1], split(assignment[2] ? [assignment[2], ...sourceWords.slice(1)] : sourceWords.slice(sourceWords[1] === '=' ? 2 : 1)));
    }
    const run = words.flatMap(word => {
      const variable = /^\$(?:\{(\w+)\}|(\w+))$/.exec(word);
      return (variable && variables.get(variable[1] || variable[2])) || [word];
    });
    if (!/(?:^|[\\/])node(?:\.exe)?$/i.test(run[0] || '')) continue;
    const script = run.findIndex((word, index) => index > 0 && !word.startsWith('-'));
    if (script < 0 || !/(?:^|[\\/])programme\.cjs$/.test(run[script])) continue;
    const flags = run.slice(script + 1);
    if (flags.includes('--controller') && !flags.includes('--help')) found.push(flags);
  }
  return found;
}

// A command that runs this long says nothing any more of the assign in it.
const ASSIGN_MS = 60 * 60 * 1000;
// The chats the `assign` runs of a command name (--host-session): run as they stand, or handed to programme.cjs by a function
// of the same command, or of a file it reads in, as controllers write them (`run a1 assign --issue 7 ...`). One that only
// tries it out (--dry-run, --help) or prints the words writes nothing.
const PRINTS = /^(?:echo|printf|grep|rg|cat|git|gh|sed|awk)$/;
function assignsIn(name, command) {
  if (!/\bassign\b/.test(command) || !command.includes('--host-session')) return [];
  const { scriptCommands, scriptContext } = require('./toolkit-shell-call.cjs');
  let commands;
  try { commands = scriptCommands(command, scriptContext({ tool_name: name, tool_input: { command } })).filter(one => !one.looksPast).map(({ words }) => words); } catch { return []; }
  const own = new Set([...command.matchAll(/(?:^|[\s;&])(?:function\s+)?([\w-]+)\s*\(\)\s*\{/g)].map(match => match[1]));
  const runs = controllerRuns(name, command);
  const passes = runs.some(words => words.some(word => /^\$[@*]$/.test(word)));
  const reads = commands.some(([first]) => first === '.' || first === 'source');
  const hands = ([first]) => (own.has(first) ? passes : reads && /^[\w-]+$/.test(first) && !PRINTS.test(first));
  const handed = commands.filter(words => words.indexOf('assign') > 0 && hands(words)).map(words => words.slice(words.indexOf('assign')));
  return [...runs, ...handed].filter(words => words[0] === 'assign' && words.includes('--assignment') && !words.includes('--dry-run') && !words.includes('--help'))
    .map(words => words[words.indexOf('--host-session') + 1]).filter((session, index, all) => /^local_/.test(session) && all.indexOf(session) === index);
}
// The background command `call` ({ name, input, at }) as { task, at, sessions }: the host's id for it, from its own answer
// `text`, and the chats its assigns name. null where it names none, or is no background command.
function backgroundAssign({ name, input, at }, text) {
  const task = /^Command [^\n]{0,60}?\bID: ([\w-]+)/.exec(String(text || ''))?.[1];
  const sessions = task && typeof input?.command === 'string' ? assignsIn(name, input.command) : [];
  return sessions.length ? { task, at, sessions } : null;
}
// The chats an assign of `assigns` still at work names, by the host's own `tasks` (the turn end's background_tasks). An
// assign that ended, failed or not, names none: what it wrote is in the records by then. Nor does one the host does not
// list, one it lists nothing of, or one at work for ASSIGN_MS. With no `assigns` to read, no chat is named, so each launch
// with no record is still listed.
function beingAssigned(assigns, tasks, nowMs) {
  const running = new Set((Array.isArray(tasks) ? tasks : []).filter(task => task?.status === 'running').map(task => String(task.id)));
  return new Set((Array.isArray(assigns) ? assigns : []).filter(({ task, at }) => running.has(task) && nowMs - at < ASSIGN_MS).flatMap(({ sessions }) => sessions));
}

module.exports = Object.freeze({ backgroundAssign, beingAssigned, controllerRuns });
