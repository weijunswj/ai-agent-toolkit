'use strict';

// What a controller chat's own shell calls run of the programme, for the turn-end owed check
// (toolkit-owed-check-hook.cjs): each `programme.cjs ... --controller` in a command, and the chats whose assignment one of
// its background commands is still writing. It reads the commands, the shell files they read in and the host's list of running tasks, and runs nothing.

const fs = require('node:fs');
const path = require('node:path');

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
// The values shell text gives its variables, each as it is written: [["O", "/work/tmp"]].
const valuesIn = text => [...text.matchAll(/(?:^|[;&]\s*)([A-Za-z_]\w*)=("[^"\n]*"|'[^'\n]*'|[^\s;&"']+)(?=\s*(?:[;&\n]|$))/gm)].map(match => [match[1], match[2]]);
// The functions of shell text that hand all their arguments on to `programme.cjs --controller`, each read by its own body;
// the last one of a name counts.
function handsOn(name, text) {
  const values = valuesIn(text).map(pair => pair.join('=')).join('\n');
  const found = new Map();
  for (const match of text.matchAll(/(?:^|[\s;&])(?:function\s+)?([\w-]+)\s*\(\)\s*\{/g)) {
    const from = match.index + match[0].length;
    let end = from;
    for (let deep = 1; end < text.length; end += 1) if (!(deep += { '{': 1, '}': -1 }[text[end]] ?? 0)) break;
    found.set(match[1], controllerRuns(name, `${values}\n${text.slice(from, end)}`).some(words => /^\$(?:[@*]|\{[@*](?::\d+)?\})$/.test(words[0]) && !words.includes('--dry-run')));
  }
  return found;
}
// The text of the shell files `commands` read in (`. "$O/rec.sh"`), as far as they can be read now.
const READ_BYTES = 256 * 1024;
function readIn(commands, command) {
  const values = new Map(valuesIn(command).map(([variable, value]) => [variable, value.replace(/^["']|["']$/g, '')]));
  return commands.filter(([first]) => first === '.' || first === 'source').map(([, file = '']) => {
    const at = file.replace(/\$(?:\{(\w+)\}|(\w+))/g, (all, one, two) => values.get(one ?? two) ?? all);
    try { return path.isAbsolute(at) && !/^[\\/]{2}/.test(at) && fs.statSync(at).isFile() && fs.statSync(at).size <= READ_BYTES ? fs.readFileSync(at, 'utf8') : ''; } catch { return ''; }
  }).join('\n');
}
// The chats the `assign` runs of a command name (--host-session): run as they stand, or handed to programme.cjs by a function
// of the same command, or of a file it reads in, as controllers write them (`run a1 assign --issue 7 ...`). Only a function
// seen to hand them on counts, so a launch whose assign cannot be told is still listed. One that only tries it out
// (--dry-run, --help) writes nothing.
function assignsIn(name, command) {
  if (!/\bassign\b/.test(command) || !command.includes('--host-session')) return [];
  const { scriptCommands, scriptContext } = require('./toolkit-shell-call.cjs');
  let commands;
  try { commands = scriptCommands(command, scriptContext({ tool_name: name, tool_input: { command } })).filter(one => !one.looksPast).map(({ words }) => words); } catch { return []; }
  const hands = handsOn(name, `${readIn(commands, command)}\n${command}`);
  const handed = commands.filter(words => words.indexOf('assign') > 0 && hands.get(words[0])).map(words => words.slice(words.indexOf('assign')));
  return [...controllerRuns(name, command), ...handed].filter(words => words[0] === 'assign' && words.includes('--assignment') && !words.includes('--dry-run') && !words.includes('--help'))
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
