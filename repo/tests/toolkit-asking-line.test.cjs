'use strict';

// The desktop asking line once had the agent open a question card on a later turn, started by a
// background wait; the 27 Nov 2026 retest showed agents skipping it, and the owner decided how a question
// shows (card, end-of-turn box or text) is the app's choice (INT-TK421-1389). The line keeps only what
// avoids lost context: the context, options and pick go in the closing message.
const assert = require('node:assert/strict');
const test = require('node:test');
const { ASKING_LINE, respond } = require('../scripts/toolkit-governance-hook.cjs');

test('the asking line keeps the context in the closing message and leaves the question\'s form to the app', () => {
  assert.match(ASKING_LINE, /1\. Put the full context, options and your pick in your closing message and end the turn\./);
  assert.match(ASKING_LINE, /2\. Leave how the question shows \(a card, the end-of-turn box or plain text\) to the app\./);
  // No step steers a card: no wait to start, no next-turn card, no card shape. (Item 3's wait is for a
  // merge's checks, not for a question card.)
  const general = ASKING_LINE.slice(0, ASKING_LINE.indexOf('3. A merge is the exception'));
  assert.doesNotMatch(general, /background|automatic turn|next turn|question card|open the card|open a card|card holds/);
  assert.doesNotMatch(ASKING_LINE, /automatic turn|next turn|question card|open the card|open a card|card holds/);
});

// 27 Nov 2026: an agent read item 1 as covering merges, asked "Merge PR 453 now? Next turn I'll show
// Toolkit's merge card", and the owner approved twice. A merge is the exception: the summary and the
// merge come in the same turn, and Toolkit's merge card is the only ask.
test('a merge is the exception: summary and merge in the same turn, and the merge card is the only ask', () => {
  assert.match(ASKING_LINE, /3\. A merge is the exception: post its summary and run the merge in the same turn; Toolkit's merge card, in its exact text, is the only ask, never a merge question of your own first\. /);
  // Item 1 still reads as the rule for every other question, and the exception follows it.
  assert.ok(ASKING_LINE.indexOf('1. Put the full context') < ASKING_LINE.indexOf('3. A merge is the exception'));
});

// 28 Nov 2026 owner UAT: the turn-on pull request's checks were still running, so the agent ended with its
// own "Approve merging #2?" (the checks passed 30 seconds later). Running checks are waited for in one
// background wait and the merge then runs; only a failed check or another refusal is a reason to ask.
test('a merge whose checks are still running waits for them in the background, then runs the merge', () => {
  assert.match(ASKING_LINE, /never a merge question of your own first\. If its checks are still running, wait for them in one background wait, then run the merge; ask only if a check fails or the merge is refused for a reason other than the card\.$/);
});

// #2068 row 60: at every kind of session start, since a compaction or a second firing drops what an
// earlier start said.
test('a chat a scheduled task started is told which tool messages another chat, at each start and even when the check fails', t => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { SCHEDULED_CHAT_LINE } = require('../scripts/toolkit-claude-desktop-chat.cjs');
  const localAppData = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'toolkit-scheduled-line-'));
  t.after(() => fs.rmSync(localAppData, { recursive: true, force: true }));
  const folder = path.join(localAppData, 'Claude-Data', 'claude_fixture', 'claude-code-sessions', 'a', 'b');
  fs.mkdirSync(folder, { recursive: true });
  const chat = digit => `local_${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`;
  for (const [digit, fields] of [['1', { scheduledTaskId: 'fixture-task' }], ['2', {}], ['3', { spawnedFrom: { sessionId: chat('2') } }]]) {
    fs.writeFileSync(path.join(folder, `${chat(digit)}.json`), JSON.stringify({ sessionId: chat(digit), ...fields }));
  }
  const start = (digit, source, sessionLine = () => 'governance', extra = {}) => respond('SessionStart', { cwd: localAppData, session_id: 's1', source }, {
    environment: { HOME: localAppData, USERPROFILE: localAppData, CLAUDE_CODE_ENTRYPOINT: 'claude-desktop', CLAUDE_CODE_HOST_SESSION_ID: chat(digit), ...extra }, localAppData, home: localAppData, userHome: localAppData, refreshBinding: () => {},
    keepThis: { text: () => '' }, sessionRules: { record() {}, forget() {} },
    gate: { SESSION_TEXT_LIMIT: 10000, startSession() {}, sessionIdOf: input => input.session_id, sessionLine },
    repoCatchUp: { catchUp: () => null },
  }).hookSpecificOutput?.additionalContext || '';
  for (const source of ['startup', 'resume', 'clear', 'compact']) assert.equal(start('1', source), `governance\n\n${ASKING_LINE}\n\n${SCHEDULED_CHAT_LINE}`, source);
  assert.ok(start('1', 'startup', () => { throw new Error('fixture failure'); }).endsWith(SCHEDULED_CHAT_LINE), 'a governance check that fails');
  // Room for both lines is kept out of the governance text's own limit, and text that fills it drops only the last line.
  let given = null;
  start('1', 'startup', (cwd, options) => { given = options.limit; return ''; });
  assert.equal(given, 10000 - Buffer.byteLength(`\n\n${ASKING_LINE}\n\n${SCHEDULED_CHAT_LINE}`));
  const full = 'x'.repeat(10000 - Buffer.byteLength(`\n\n${ASKING_LINE}`));
  assert.equal(start('1', 'startup', () => full), `${full}\n\n${ASKING_LINE}`);
  for (const digit of ['2', '3', '4']) assert.equal(start(digit, 'startup'), `governance\n\n${ASKING_LINE}`, `chat ${digit}`);
});

test('the desktop session start carries the line, and other entry points get no asking line', () => {
  const start = environment => respond('SessionStart', { cwd: require('node:os').tmpdir(), session_id: 's1', source: 'startup' }, {
    environment, refreshBinding: () => {},
    gate: { SESSION_TEXT_LIMIT: 10000, startSession() {}, sessionIdOf: input => input.session_id, sessionLine: () => '' },
    repoCatchUp: { catchUp: () => null },
  }).hookSpecificOutput?.additionalContext || '';
  assert.equal(start({ CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' }), ASKING_LINE);
  assert.equal(start({ CLAUDE_CODE_ENTRYPOINT: 'cli' }), '');
});
