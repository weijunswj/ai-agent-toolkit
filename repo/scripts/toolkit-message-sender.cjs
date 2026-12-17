'use strict';

// Who sent a message, read from the host's own record of it when what came from the message is used.
//
// A prompt hook cannot tell: Claude Code writes a message's record only after the hook ran (2.1.345 and
// 2.1.347: none of 45 messages had theirs), and before that
//   - a message that opens a turn has no row: its user row, with its `promptId`, comes after the hook;
//   - a message sent into a running turn carries that turn's prompt id, so the row already there under it is
//     another message's. Its own record is the `queued_command` attachment written after the hook.
// So the hook keeps a pointer to the message (pointerTo: how long the transcript was when it came, its prompt
// id, a hash of its text: never the text), the reply ticket, merge approval or command that came from it
// carries the pointer, and refusal() reads the message's own record when that is used. A record counts only
// when it came after the pointer and holds the same text.
//
// A record still missing then never counts as the owner. Words behind the app's reminder are refused, and the
// agent is told so; a bare message is read by its text alone, as it always was (older apps write no such
// records, and nothing the owner types today may stop working). A record that names another sender refuses
// both. Accepted gap: two messages with the same text in one batch, one the owner's and one not, read as a
// missing record. A host that gives no pointer is read as before.

const crypto = require('node:crypto');
const fs = require('node:fs');
const { readSlice } = require('./toolkit-transcript-head.cjs');

// What the app writes for messages no person sent: a record's origin kind, or its turn origin where it has none.
const OTHERS = new Set(['host_synthetic', 'system', 'peer', 'task_notification', 'task-notification', 'scheduled', 'auto_continuation', 'auto-continuation']);
// As far past the pointer as a message's own record is looked for: one long row (a pasted image), the
// waiting-launches reader's own limit, and the rows around it.
const RECORD_BYTES = 33 * 1024 * 1024;
// How long after a message its record may still be on its way (0.4 to 1.5 s in the desktop app).
const RECORD_WAIT_MS = 3000;

const resultsOnly = content => Array.isArray(content) && content.length > 0 && content.every(part => part?.type === 'tool_result');

// A row that opens a turn: a user row of this chat (not a sidechain, not copied from another chat) with a whole
// turn number, that is neither a compaction summary nor tool results. A message the owner sends into a running
// turn is a queued_command attachment and opens nothing.
function turnOpening(row) {
  return Boolean(row) && typeof row === 'object' && row.type === 'user' && !row.isSidechain && row.forkedFrom === undefined
    && Number.isInteger(row.turnPosition?.turnIndex) && row.isCompactSummary !== true && !resultsOnly(row.message?.content);
}

// A message's text as the hook and the transcript both give it: its text blocks joined, blanks aside.
const blocksText = content => (typeof content === 'string' ? content : Array.isArray(content) ? content.filter(part => part?.type === 'text').map(part => String(part.text)).join('\n') : '');
const textHash = text => crypto.createHash('sha256').update(text.replace(/\s+/g, ' ').trim()).digest('hex');

// The pointer to the message this hook input gives, or null when the input names no transcript or prompt.
// `behind` says the words came behind the app's reminder.
function pointerTo(input, behind, nowMs) {
  if (typeof input.transcript_path !== 'string' || !input.transcript_path || typeof input.prompt_id !== 'string' || !input.prompt_id || typeof input.session_id !== 'string') return null;
  let from = 0;
  try { from = fs.statSync(input.transcript_path).size; } catch (error) { if (error.code !== 'ENOENT') return null; }
  return { file: input.transcript_path, session: input.session_id, prompt_id: input.prompt_id, from, text: textHash(input.prompt), behind, at: nowMs };
}

// Who a message's own record names: 'owner', 'other' or 'unknown' (a mark not known here). `textNotTyped` is
// the app's mark for text a person did not type.
function nameOf(record, turnOrigin) {
  const kind = record.origin?.kind;
  if (record.isMeta === true || OTHERS.has(kind) || (kind === undefined && OTHERS.has(turnOrigin))) return 'other';
  return kind === 'human' && (turnOrigin === undefined || turnOrigin === 'human') && record.textNotTyped !== true ? 'owner' : 'unknown';
}

// { name, text } from the message's own record: `name` as nameOf gives it, 'unknown' with no record. Records
// of the same text in one batch (no reply between them) that name different senders prove neither.
function recordOf(sender) {
  const missing = { name: 'unknown', text: '' };
  const found = [];
  try {
    const size = fs.statSync(sender.file).size;
    if (!(size > sender.from)) return missing;
    for (const line of readSlice(sender.file, sender.from, Math.min(size - sender.from, RECORD_BYTES)).split('\n')) {
      // Long transcripts: only a row that could be the record, or the reply after one, is parsed.
      if (!found.length && !line.includes(sender.prompt_id) && !line.includes('"queued_command"')) continue;
      let row = null;
      try { row = JSON.parse(line); } catch { continue; }
      if (!row || typeof row !== 'object' || row.isSidechain || (typeof row.sessionId === 'string' && row.sessionId !== sender.session)) continue;
      if (row.type === 'assistant' && found.length) break;
      const sentIn = row.type === 'attachment' && row.attachment?.type === 'queued_command' ? row.attachment : null;
      if (!sentIn && !(turnOpening(row) && row.promptId === sender.prompt_id)) continue;
      const text = blocksText(sentIn ? sentIn.prompt : row.message?.content);
      if (textHash(text) === sender.text) found.push({ name: sentIn ? nameOf(sentIn) : nameOf(row, String(row.turnOrigin)), text });
    }
  } catch { return missing; }
  return found.length && found.every(item => item.name === found[0].name) ? found[0] : missing;
}

const rest = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const pointed = sender => typeof sender === 'object' && typeof sender.file === 'string' && Number.isSafeInteger(sender.from) && typeof sender.text === 'string' && typeof sender.prompt_id === 'string';

// The record of a message just sent may still be on its way, so it is looked for until RECORD_WAIT_MS after it.
function recordSoon(sender, nowMs) {
  let record = recordOf(sender);
  for (let left = Number(sender.at) + RECORD_WAIT_MS - nowMs; record.name === 'unknown' && left > 0 && left <= RECORD_WAIT_MS; left -= 100) {
    rest(100);
    record = recordOf(sender);
  }
  return record;
}

// Why what came from a message must not be used as the owner's, or null when it may be: 'other' (its own record
// names another sender) or 'unproved' (words behind the app's reminder with no record that names the owner).
// No pointer (another host, a Projects delivery, a tap) is no reason here. `wait` false never waits: a record
// that may still be on its way is then 'early'.
function refusal(sender, { nowMs = Date.now(), wait = true } = {}) {
  if (sender === null || sender === undefined) return null;
  if (!pointed(sender)) return 'unproved';
  const { name } = wait ? recordSoon(sender, nowMs) : recordOf(sender);
  if (name === 'owner') return null;
  if (name === 'other') return 'other';
  if (sender.behind === false) return null;
  return !wait && nowMs - Number(sender.at) < RECORD_WAIT_MS ? 'early' : 'unproved';
}

// Whether a message is known by now not to be the owner's own, without waiting for a record on its way.
const notOwner = (sender, nowMs) => ['other', 'unproved'].includes(refusal(sender, { nowMs, wait: false }));

// For what is said once per question: { first, told }. `told` ({ what: whom it was said to }) is the map to keep.
// Said to a message that was not the owner's own, it is still to be said.
function sayOnce(told, what, sender, nowMs) {
  const map = told && typeof told === 'object' && !Array.isArray(told) ? told : {};
  const earlier = Object.hasOwn(map, what) ? map[what] : null;
  const first = earlier === null || (earlier !== true && notOwner(earlier, nowMs));
  return { first, told: { ...map, [what]: first && sender ? sender : true } };
}

// Of merge lines noted for one pull request, newest first: { entry, why }, the first whose message was the
// owner's own, or null with why the newest does not count, as a sentence.
function firstOwn(entries, nowMs) {
  let why = '';
  for (const entry of entries) {
    const refused = refusal(entry.sender, { nowMs });
    if (!refused) return { entry, why: '' };
    why ||= ` A merge line for it was noted and does not count: ${refused === 'other' ? 'the app\'s own record shows the user did not send the message it was in' : 'Toolkit could not find the app\'s record that the user sent the message it was in'}.`;
  }
  return { entry: null, why };
}

module.exports = Object.freeze({ RECORD_WAIT_MS, firstOwn, notOwner, pointerTo, recordSoon, refusal, sayOnce, turnOpening });
