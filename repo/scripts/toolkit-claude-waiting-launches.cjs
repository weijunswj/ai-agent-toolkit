#!/usr/bin/env node
'use strict';

// Waiting launches (#1430 S4, Claude Code): a session start the Claude desktop app refused, read from the
// chat's own transcript, is a launch waiting for the owner's "go". The failure it prevents: the controller
// believes a gate or agent UAT session started when the app refused it, and nobody notices until the owner
// next writes (25 Nov 2026: two gate starts refused after a side-session event).
//
// The app writes each start_session call and its result into the transcript; a refused start is a result
// with `is_error: true`. Which refusals wait for the owner is decided by default-deny openings (refusalKind):
// the "only on the user's own words" and the auto-mode "gave no verdict" refusals ask for a plain "go"; the
// Remote Control refusals ask for a "go" typed in the desktop app. Toolkit's own launch-check refusals, a
// stale proposal and an auto-mode safety denial are known and wait for nothing. Any other error text is
// unknown and counted, so a new app wording shows up as a note instead of passing silently.
//
// It only reads: the turn-end owed check (toolkit-owed-check-hook.cjs) and `programme.cjs update` use it,
// and `node repo/scripts/toolkit-claude-waiting-launches.cjs list` prints this chat's waiting launches, so a
// "go" after a context compaction still restarts the right sessions. Accepted gaps: a start that went
// through outside this chat and its desktop session list stays listed for up to a day; a new app wording
// is an unknown error (one note) until its opening is added here.

const fs = require('node:fs');
const path = require('node:path');

const START = /(?:^|__)start_session$/;
const WINDOW_MS = 24 * 60 * 60 * 1000;
const GO = Object.freeze(['Start sessions only on the user\'s own words', 'The server-side auto mode classifier gave no verdict for mcp__ccd_session__start_session']);
const REMOTE = 'The user is working over Remote Control';
const DENIED = 'Permission for this action was denied by the Claude Code auto mode classifier';

const route = () => require('./toolkit-gate-route.cjs');

// The text of a tool result: a string, or the text parts of an array.
function textOf(content) {
  if (typeof content === 'string') return content;
  return Array.isArray(content) ? content.map(part => (part && typeof part.text === 'string' ? part.text : '')).join('\n') : '';
}

// go, desktop, known or unknown, by the result's opening (leading whitespace trimmed, nothing else).
function refusalKind(content) {
  const text = textOf(content).replace(/^\s+/, '');
  if (!text) return 'unknown';
  if (GO.some(opening => text.startsWith(opening))) return 'go';
  if (text.startsWith(REMOTE) || text.startsWith(`Not started: ${REMOTE}`)) return 'desktop';
  if (text.startsWith('PreToolUse:') && text.includes('hook error:')) return 'known';
  if (text.startsWith('Proposal task_') && text.includes('is no longer pending')) return 'known';
  if (text.startsWith(DENIED)) return 'known';
  return 'unknown';
}

const oneLine = text => String(text ?? '').replace(/\s+/g, ' ').trim();

// The brief as the started session reads it: the background, then the prompt (no background for a fork).
function briefOf(input) {
  return [input.context === 'fork' ? null : input.background, input.prompt].filter(text => typeof text === 'string').join('\n\n');
}

// The waiting launches among `calls` (transcript order, { id, name, input, at } with `at` in epoch ms):
// each refused start (an id in `errors`, kind go or desktop, under a day old) that no later real start of
// the same title cleared, newest per title. `startedTitles` ({ title, at }) are the sessions the desktop
// app shows started from this chat. Returns { entries (oldest first), unknown (errored starts of unknown
// kind) }.
function waitingLaunches({ calls = [], results = new Map(), errors = new Set(), startedTitles = [], nowMs = Date.now() } = {}) {
  const starts = calls.filter(call => call && START.test(String(call.name || '')));
  const byTitle = new Map();
  let unknown = 0;
  for (const call of starts) {
    const input = call.input && typeof call.input === 'object' ? call.input : {};
    const title = oneLine(input.title);
    if (!errors.has(call.id)) {
      // A real start clears any earlier refusal of the same title.
      if (/session_id: local_/.test(textOf(results.get(call.id))) && byTitle.has(title)) byTitle.delete(title);
      continue;
    }
    const kind = refusalKind(results.get(call.id));
    if (kind === 'unknown') { unknown += 1; continue; }
    if (kind === 'known' || !Number.isFinite(call.at) || nowMs - call.at > WINDOW_MS) continue;
    const brief = briefOf(input);
    const parsed = route().parseBrief(brief);
    byTitle.delete(title);
    byTitle.set(title, { id: call.id, title, kind, at: call.at, gate: route().declaredGate(parsed) || null, assignment: parsed.assignment, agentUat: parsed.agentUat, brief });
  }
  const entries = [...byTitle.values()].filter(entry => !startedTitles.some(started => oneLine(started.title) === entry.title && Number(started.at) > entry.at));
  return { entries, unknown };
}

// The one line for the owner, or '' when nothing waits.
function line(entries) {
  if (!entries.length) return '';
  const where = entries.some(entry => entry.kind === 'desktop') ? 'say go in the desktop app' : 'say go';
  return `Waiting on you: ${where} to start ${entries.length} session${entries.length === 1 ? '' : 's'}: ${entries.map(entry => entry.title).join('; ')}`;
}

// The start_session calls and their results in a transcript, from this session's own rows only (no
// sidechain, no row of another session, no row copied into a branch). Throws when the file cannot be read.
function readStartCalls(file, sessionId) {
  const calls = [];
  const results = new Map();
  const errors = new Set();
  const wanted = new Set();
  for (const raw of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!raw.includes('start_session') && !raw.includes('tool_result')) continue;
    let row;
    try { row = JSON.parse(raw); } catch { continue; }
    if (!row || row.isSidechain || row.forkedFrom !== undefined || (typeof row.sessionId === 'string' && sessionId && row.sessionId !== sessionId)) continue;
    for (const part of Array.isArray(row.message?.content) ? row.message.content : []) {
      if (!part || typeof part !== 'object') continue;
      if (part.type === 'tool_use' && START.test(String(part.name || ''))) {
        calls.push({ id: part.id, name: part.name, input: part.input, at: Date.parse(row.timestamp) });
        wanted.add(part.id);
      } else if (part.type === 'tool_result' && wanted.has(part.tool_use_id)) {
        results.set(part.tool_use_id, part.content);
        if (part.is_error === true) errors.add(part.tool_use_id);
      }
    }
  }
  return { calls, results, errors };
}

function describe(entry) {
  const uat = entry.agentUat ? `#${entry.agentUat.issue}${entry.agentUat.head ? ` at ${entry.agentUat.head}` : ''}` : 'none';
  return [`- ${entry.title} (${entry.kind === 'desktop' ? 'refused over Remote Control: say go in the desktop app' : 'refused: say go'})`,
    `  assignment: ${entry.assignment || 'none'}; Agent UAT: ${uat}`, '  brief:', ...entry.brief.split(/\r?\n/).map(text => `    ${text}`)].join('\n');
}

// The sessions the Claude desktop app shows this chat (CLAUDE_CODE_HOST_SESSION_ID) started, written
// since `sinceMs`: { title, at }. None outside the desktop app, and none when the files cannot be read.
function startedFromHere(environment, sinceMs, { localAppData } = {}) {
  const self = String(environment.CLAUDE_CODE_HOST_SESSION_ID || '');
  if (!/^local_[0-9a-f-]{36}$/.test(self)) return [];
  const started = [];
  for (const file of require('./toolkit-owed-check-hook.cjs').sessionFiles(environment, { localAppData })) {
    try {
      if (fs.statSync(file).mtimeMs < sinceMs) continue;
      const text = fs.readFileSync(file, 'utf8');
      if (!text.includes(self)) continue;
      const doc = JSON.parse(text);
      if (doc?.spawnedFrom?.sessionId === self) started.push({ title: oneLine(doc.spawnedFrom.title || doc.title), at: Number(doc.createdAt) });
    } catch { /* an unreadable file clears nothing */ }
  }
  return started;
}

// This chat's waiting launches: { entries, note }. The note says why none could be read.
function read(environment, { nowMs = Date.now(), localAppData } = {}) {
  const file = route().transcriptFor(environment);
  if (!file) return { entries: [], note: 'no transcript for this chat was found (CLAUDE_CODE_SESSION_ID), so refused session starts were not checked' };
  let calls;
  try { calls = readStartCalls(file, environment.CLAUDE_CODE_SESSION_ID); } catch { return { entries: [], note: `this chat's transcript could not be read (${path.basename(file)}), so refused session starts were not checked` }; }
  const first = waitingLaunches({ ...calls, nowMs }).entries;
  if (!first.length) return { entries: [], note: null };
  // Only the session files written since the oldest refusal can clear one.
  const startedTitles = startedFromHere(environment, Math.min(...first.map(entry => entry.at)), { localAppData });
  return { entries: waitingLaunches({ ...calls, startedTitles, nowMs }).entries, note: null };
}

// `list`: this chat's waiting launches, from its own transcript and the desktop app's started sessions.
function main(argv = process.argv.slice(2), { environment = process.env, stdout = process.stdout, nowMs = Date.now(), localAppData } = {}) {
  if (argv[0] !== 'list' || argv.length !== 1) { stdout.write('Usage: node repo/scripts/toolkit-claude-waiting-launches.cjs list\n'); return 2; }
  const { entries, note } = read(environment, { nowMs, localAppData });
  if (note) { stdout.write(`Waiting launches cannot be listed: ${note}.\n`); return 1; }
  stdout.write(entries.length ? `${line(entries)}\n${entries.map(describe).join('\n')}\n` : 'No waiting launches.\n');
  return 0;
}

if (require.main === module) process.exitCode = main();

module.exports = Object.freeze({ WINDOW_MS, line, main, read, readStartCalls, refusalKind, startedFromHere, waitingLaunches });
