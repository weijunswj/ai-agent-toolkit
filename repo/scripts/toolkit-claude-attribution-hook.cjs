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
// reason; every other command still runs. The hook is registered without `onFailure: "block"` on purpose:
// that would stop every shell command whenever the hook process could not start.
const fs = require('node:fs');

const CHECK_FAILED_REASON = 'Toolkit could not check this commit or pull request command for AI attribution lines. Retry it; if this repeats, run `setup toolkit` to repair the Toolkit plugin.';
const PUSH_CHECK_FAILED_REASON = 'Toolkit could not check this push or pull request for credentials (the check could not load), so it refused it. Retry it; if this repeats, run `setup toolkit` to repair the Toolkit plugin.';
const UNREADABLE_REASON = 'Toolkit could not read this tool call, so it could not check it for a push or a commit that must not go out; retry it. If this repeats, run `setup toolkit` to repair the Toolkit plugin.';

// What a shell may remove from inside a word, as SPELLING_MARKS in toolkit-shell-call.cjs, written out
// here so these screens still work when that module cannot load: g"it", gi\t and $'git' run git.
const SPELLING_MARKS = /["'`\\$\u2018-\u201e]/g;
const screen = (pattern, command) => pattern.test(command) || pattern.test(String(command).replace(SPELLING_MARKS, ''));

// A deliberately broad screen, independent of the guard module: `git ... commit` or `gh pr create|edit|merge`,
// also behind PowerShell's stop-parsing word (`gh --% pr create`), in any letter case (Git and GIT run git on Windows).
function mayCarryAttribution(command) {
  return screen(/\bgit\b[\s\S]*\bcommit\b/i, command) || screen(/\bgh\s+(?:--%\s+)*pr\s+(?:create|edit|merge)\b/i, command);
}

// The same broad screen for a push (`git ... push`), so a guard that cannot load refuses it as on Codex.
function mayPush(command) {
  return screen(/\bgit\b[\s\S]*\bpush\b/i, command);
}

// The command text as the guard reads it (toolkit-shell-call.cjs), or the raw tool input when there
// is none or that module cannot load either, so the screen above still sees the words.
function commandText(input) {
  let text = '';
  try { text = require('./toolkit-shell-call.cjs').ShellCall.from(input, { shell: true }).text; } catch { /* the raw input below */ }
  if (text) return text;
  try { return JSON.stringify(input?.tool_input ?? '') || ''; } catch { return ''; }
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

function main(guard = () => require('./toolkit-attribution-guard.cjs')) {
  let input;
  try { input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); }
  catch { return governedHere() ? refuse(UNREADABLE_REASON) : 0; }
  let decision;
  try { decision = guard().attributionDecision(input, { host: 'claude' }); }
  catch {
    const text = commandText(input);
    if (mayCarryAttribution(text)) return refuse(CHECK_FAILED_REASON);
    return mayPush(text) ? refuse(PUSH_CHECK_FAILED_REASON) : 0;
  }
  return decision?.hookSpecificOutput ? refuse(decision.hookSpecificOutput.permissionDecisionReason) : 0;
}

if (require.main === module) process.exitCode = main();

module.exports = { main, mayCarryAttribution, mayPush, CHECK_FAILED_REASON, PUSH_CHECK_FAILED_REASON, UNREADABLE_REASON };
