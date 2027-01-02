#!/usr/bin/env node
'use strict';

// Claude Code PreToolUse hook for every tool that runs a command line (Bash, PowerShell, Monitor and the
// desktop app's Terminal panel tool, `mcp__terminal__run_in_terminal`): refuses a git commit or gh pr create/edit/merge that carries AI
// attribution, a force push in a governed or guarded repository or to an evidence store, and a push or new pull
// request whose changes carry a credential or that the credential check could not check (see toolkit-attribution-guard.cjs).
// A shell call whose shape it cannot read is refused when its raw input could commit, push or touch a
// pull request (toolkit-shell-call.cjs). Hook input that is not JSON could be any of those, so it is
// refused in governed work (toolkit-governed-repo.cjs, for the folder the hook runs in) and passes
// elsewhere, as in the Codex helper hook. Any other command passes.
//
// If the check itself fails (the guard module is missing or throws), commands the guard would have looked
// at for attribution, and every push (whose credential check the guard runs), are refused with a plain
// reason; every other command still runs, a plain git read of the repository included (plainRead).
//
// Its time: Claude Code throws away what a hook printed when it stops it at its limit, and then runs the
// command unless the hook has `onFailure: "block"`. That setting alone would also stop every shell command
// whenever the hook process could not start, so the command line in hooks.json ends with `exit 0`: a hook
// that cannot start or crashes passes as before, a refusal is the JSON printed here, and only running out of
// time blocks (hook design playbook, Its time).
//
// A check that never finishes loading (the guard or the shell reader it loads) would hold this process
// until the host stops it at its timeout. So a call the quick screens below flag as a
// commit, a push or a pull request command, read from the raw tool input with no other file loaded, is
// checked in this script's own node process (CHILD_FLAG) with time limits (checkInOwnProcess): one that
// has not loaded its checks within LOAD_MS, or not answered within ANSWER_MS, is stopped and the call
// refused, a plain git read excepted. Every other call is checked in this process, as before (owner
// pick 6A on #1005). Costs one node start per flagged call. A call no screen flags runs when QUIET_MS is up, with a
// note to the agent that it ran unchecked (toolkit-claude-time-limit.cjs), so a check that never loads does not stop
// ordinary commands.
const fs = require('node:fs');

const CHECK_FAILED_REASON = 'Toolkit could not check this commit or pull request command for AI attribution lines. Retry it; if this repeats, run `setup toolkit` to repair the Toolkit plugin.';
const PUSH_CHECK_FAILED_REASON = 'Toolkit could not check this push or pull request for credentials (the check could not load), so it refused it. Retry it; if this repeats, run `setup toolkit` to repair the Toolkit plugin.';
const stalledReason = (cause) => `Toolkit could not check this commit, push or pull request command for AI attribution or credentials (${cause}), so it refused it. Run the same command again; if this repeats, run \`setup toolkit\` to repair the Toolkit plugin.`;
const CHILD_FLAG = '--attribution-check-child';
// Claude Code stops this hook at 120 seconds (hooks.json). The check loads in well under a second; the
// push check it may start has 35 seconds of its own (toolkit-attribution-guard.cjs PUSH_BUDGET_MS and
// PUSH_START_MS), so the answer comes well before the host's limit.
const LOAD_MS = 20000;
const ANSWER_MS = 52000;
// Counted from the process start: how long the check of a call no screen flags may take.
const QUIET_MS = 50000;
const UNREADABLE_REASON = 'Toolkit could not read this tool call, so it could not check it for a push or a commit that must not go out; retry it. If this repeats, run `setup toolkit` to repair the Toolkit plugin.';

// The text as the shell may spell its words, as spellingReadings in toolkit-shell-call.cjs, written out
// here so these screens still work when that module cannot load: g"it", gi\t, $'git', $'\x67it', a
// line continuation inside a word, {git,push} and gi{t..t} run git.
const SPELLING_MARKS = /["'`\\$\u2018-\u201e]/g;
const LINE_CONTINUATION = /[\\`](?:\r?\n|(?:\\r)?\\n)/g;
const CHARACTER_ESCAPE = /\\(?:x([0-9A-Fa-f]{1,2})|u([0-9A-Fa-f]{1,4})|U([0-9A-Fa-f]{1,8})|([0-7]{1,3}))/g;
const BRACE_SEQUENCE = /^(?:(-?\d{1,9})\.\.(-?\d{1,9})|([A-Za-z])\.\.([A-Za-z]))(?:\.\.(-?\d{1,9}))?$/;
function braceSequence(inner) {
  const found = BRACE_SEQUENCE.exec(inner);
  if (!found) return null;
  const letters = found[3] !== undefined;
  const from = letters ? found[3].charCodeAt(0) : Number(found[1]);
  const to = letters ? found[4].charCodeAt(0) : Number(found[2]);
  const step = (Math.abs(Number(found[5] || 1)) || 1) * (from <= to ? 1 : -1);
  const width = !letters && (/^-?0\d/.test(found[1]) || /^-?0\d/.test(found[2])) ? Math.max(found[1].length, found[2].length) : 0;
  const items = [];
  for (let value = from; (step > 0 ? value <= to : value >= to) && items.length < 64; value += step) {
    items.push(letters ? String.fromCharCode(value) : value < 0 ? `-${String(-value).padStart(width - 1, '0')}` : String(value).padStart(width, '0'));
  }
  return items;
}
function braceReading(text, joiner) {
  const out = []; const open = [];
  for (const char of String(text)) {
    if (char === '{') { open.push({ at: out.length, commas: [] }); out.push(char); }
    else if (char === ',' && open.length) { open[open.length - 1].commas.push(out.length); out.push(char); }
    else if (char === '}' && open.length) {
      const group = open.pop();
      if (group.commas.length) { out[group.at] = ''; for (const at of group.commas) out[at] = joiner; continue; }
      const items = out.length - group.at <= 32 ? braceSequence(out.slice(group.at + 1).join('')) : null;
      if (items) { out.length = group.at; out.push(items.join(joiner)); } else out.push(char);
    } else out.push(char);
  }
  return out.join('');
}
function spellingReadings(text) {
  const spelled = String(text).replace(LINE_CONTINUATION, '').replace(CHARACTER_ESCAPE, (match, hex, short, long, octal) => {
    const code = octal === undefined ? parseInt(hex ?? short ?? long, 16) : parseInt(octal, 8);
    return code <= 0x10ffff ? String.fromCodePoint(code) : '';
  }).replace(SPELLING_MARKS, '');
  const readings = [String(text).replace(SPELLING_MARKS, ''), spelled];
  if (spelled.includes('{')) readings.push(braceReading(spelled, ' '), braceReading(spelled, ''));
  return readings;
}
const screen = (pattern, command) => pattern.test(command) || spellingReadings(command).some((reading) => pattern.test(reading));

// A deliberately broad screen, independent of the guard module: `git ... commit` or `gh ... pr ... create|new|edit|merge`,
// with options such as `-R` or PowerShell's stop-parsing word (`gh --% pr create`) between the words, in any
// letter case (Git and GIT run git on Windows). The gh word is read as the git word is: with or without `.exe`,
// after a path, and quoted (`"C:\tools\gh.exe" pr create`). A program word and its subcommand are looked for
// apart, in any order, so the screen stays linear in the command's length (a long run of `git` words cost
// one pass from each when they had to come in order).
const all = (...patterns) => ({ test: (text) => patterns.every((pattern) => pattern.test(text)) });
const GH_PR_COMMAND = all(/\bgh\b/i, /\bpr\b/i, /\b(?:create|new|edit|merge)\b/i);
const GIT_COMMIT = all(/\bgit\b/i, /\bcommit\b/i);
const GIT_PUSH = all(/\bgit\b/i, /\bpush\b/i);
function mayCarryAttribution(command) {
  return screen(GIT_COMMIT, command) || screen(GH_PR_COMMAND, command);
}

// The same broad screen for a push (`git ... push`), so a guard that cannot load refuses it as on Codex.
function mayPush(command) {
  return screen(GIT_PUSH, command);
}

// The string values of a tool input, joined by spaces: the words as the shell gets them, so a tab or a
// line break between two words reads as the space it is (the input's JSON text writes it as `\t` or
// `\n`, which no word screen reads as a space: `git<TAB>push`).
function inputText(toolInput) {
  const parts = [];
  const pending = [toolInput];
  while (pending.length) {
    const value = pending.pop();
    if (typeof value === 'string') parts.push(value);
    else if (value && typeof value === 'object') { const items = Object.values(value); for (let at = items.length - 1; at >= 0; at -= 1) pending.push(items[at]); }
  }
  return parts.join(' ');
}

// The command text as the guard reads it (toolkit-shell-call.cjs), or the raw tool input's words when
// there is none or that module cannot load either, so the screen above still sees the words.
function commandText(input) {
  let text = '';
  try { text = require('./toolkit-shell-call.cjs').ShellCall.from(input, { shell: true }).text; } catch { /* the raw input below */ }
  if (text) return text;
  try { return inputText(input?.tool_input); } catch { return ''; }
}

// A plain git read of this repository in Claude Code's Bash or PowerShell tool
// (toolkit-plain-git-read.cjs, which loads nothing) neither commits nor pushes, so the screens above
// do not hold it for words or a folder that name them (`git diff main...feature/push-fix`). False
// when that reader cannot load either.
const PLAIN_READ_TOOLS = new Set(['Bash', 'PowerShell']);
function plainRead(input) {
  try {
    const args = input && PLAIN_READ_TOOLS.has(input.tool_name) ? input.tool_input : null;
    if (!args || typeof args !== 'object' || typeof input.cwd !== 'string' || !input.cwd) return false;
    return require('./toolkit-plain-git-read.cjs').plainGitRead(args.command, { folders: [input.cwd] });
  } catch { return false; }
}

// Whether the folder this hook runs in is governed work. Unknown (the module cannot load) counts as
// not governed, as the module's own errors do.
function governedHere() {
  try { return require('./toolkit-governed-repo.cjs').governedRepo(undefined, process.env).governed; } catch { return false; }
}

function refuse(reason) {
  const decision = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } };
  process.stdout.write(`${JSON.stringify(decision)}\n`);
  process.stderr.write(`${reason}\n`);
  return 2;
}

// The refusal reason for one call, or '': the guard's decision, or the screens above when it fails. `notes` takes what
// the agent is told about a call that goes on.
function refusalOf(input, guard, notes = []) {
  let decision;
  try { decision = guard().attributionDecision(input, { host: 'claude' }); }
  catch {
    if (plainRead(input)) return '';
    const text = commandText(input);
    if (mayCarryAttribution(text)) return CHECK_FAILED_REASON;
    return mayPush(text) ? PUSH_CHECK_FAILED_REASON : '';
  }
  if (decision?.hookSpecificOutput?.additionalContext) notes.push(decision.hookSpecificOutput.additionalContext);
  return decision?.hookSpecificOutput?.permissionDecisionReason || '';
}

// Whether the quick screens flag a call, read from its raw tool input alone (no module loaded).
function flagged(input) {
  let text;
  try { text = inputText(input?.tool_input); } catch { return true; }
  return mayCarryAttribution(text) || mayPush(text);
}

// Runs refusalOf in this script's own node process: { reason } from its answer, or { stalled: cause }
// when it did not load its checks within `loadMs`, did not answer within `answerMs`, or gave no answer
// that can be read. The process writes `loaded` once its checks have loaded, then its answer as JSON.
function checkInOwnProcess(raw, { loadMs = LOAD_MS, answerMs = ANSWER_MS } = {}) {
  return new Promise((resolve) => {
    let child;
    try { child = require('node:child_process').spawn(process.execPath, [...process.execArgv, __filename, CHILD_FLAG], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }); }
    catch (error) { resolve({ stalled: `the check could not start (${error?.code || 'error'})` }); return; }
    let out = '';
    let settled = false;
    const finish = (result) => { if (settled) return; settled = true; clearTimeout(load); clearTimeout(answer); try { child.kill('SIGKILL'); } catch { /* already gone */ } resolve(result); };
    const load = setTimeout(() => finish({ stalled: `this computer ran out of time: the check did not load within ${loadMs / 1000} seconds` }), loadMs);
    const answer = setTimeout(() => finish({ stalled: `this computer ran out of time: the check did not finish within ${Math.round(answerMs / 1000)} seconds` }), answerMs);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { out += chunk; if (/^loaded\n/.test(out)) clearTimeout(load); });
    child.on('error', (error) => finish({ stalled: `the check could not start (${error?.code || 'error'})` }));
    child.on('close', () => {
      const lines = out.split('\n');
      let result = null;
      try { result = lines[0] === 'loaded' ? JSON.parse(lines[1]) : null; } catch { result = null; }
      finish(result && typeof result === 'object' && typeof result.reason === 'string' ? result : { stalled: 'the check gave no answer Toolkit could read' });
    });
    child.stdin.on('error', () => { /* a process that ended early: its close settles it */ });
    child.stdin.end(raw);
  });
}

// The check's own process: loads the guard (a module that throws is the screens' case in refusalOf),
// says so, then writes the refusal reason as JSON.
function childMain(raw, guard) {
  try { guard(); } catch { /* refusalOf handles a guard that cannot load */ }
  process.stdout.write('loaded\n');
  let input;
  try { input = JSON.parse(raw || '{}'); } catch { input = {}; }
  const notes = [];
  process.stdout.write(`${JSON.stringify({ reason: refusalOf(input, guard, notes), notes })}\n`);
  return 0;
}

// The time limit of a call no screen flags, with the note the agent gets when it is up; none where its modules cannot load.
function quietLimit() {
  try {
    const { lateText, timeLimit } = require('./toolkit-claude-time-limit.cjs');
    const note = require('./toolkit-claude-hook-route.cjs').toAgent('PreToolUse', `Toolkit commit and push check: ${lateText(QUIET_MS)}, so this command goes ahead unchecked.`,
      'Its words name no commit, push or pull request. If it makes one all the same, check it yourself for AI attribution and for credentials.');
    return timeLimit({ ms: QUIET_MS, answer: `${JSON.stringify(note)}\n` });
  } catch { return () => {}; }
}

async function main(guard = () => require('./toolkit-attribution-guard.cjs'), { argv = process.argv, check = checkInOwnProcess } = {}) {
  let raw = '';
  try { raw = fs.readFileSync(0, 'utf8'); } catch { raw = null; }
  if (argv[2] === CHILD_FLAG) return childMain(raw, guard);
  let input;
  try { if (raw === null) throw new Error('unreadable'); input = JSON.parse(raw || '{}'); }
  catch { return governedHere() ? refuse(UNREADABLE_REASON) : 0; }
  if (!flagged(input)) {
    const mine = quietLimit();
    const reason = refusalOf(input, guard);
    mine();
    return reason ? refuse(reason) : 0;
  }
  const result = await check(raw);
  if (result.stalled) return plainRead(input) ? 0 : refuse(stalledReason(result.stalled));
  if (result.reason) return refuse(result.reason);
  if (result.notes?.length) process.stdout.write(`${JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: result.notes.join('\n') } })}\n`);
  return 0;
}

if (require.main === module) main().then((code) => { process.exitCode = code; }, () => { process.exitCode = 1; });

module.exports = { main, flagged, inputText, checkInOwnProcess, mayCarryAttribution, mayPush, stalledReason, CHECK_FAILED_REASON, PUSH_CHECK_FAILED_REASON, UNREADABLE_REASON, LOAD_MS, ANSWER_MS, QUIET_MS };
