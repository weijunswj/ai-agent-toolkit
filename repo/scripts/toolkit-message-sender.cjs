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
// when it came after the pointer, and proves the owner only when it holds the same text.
//
// Only a record that names a person counts, with or without the app's reminder in front. One that names
// another sender, or nobody at all, is refused and the agent is told so: the app often writes its own messages
// with no mark of who sent them. A row that opens a turn with the message's own prompt id is its record whatever
// its text, but then it can only refuse: another message of the same batch may share the id. Two messages with
// the same text in one batch, one of them not the owner's, are refused too.
//
// The same holds for a chat a program runs through the Agent SDK: its messages carry no person's mark
// (`turnOrigin` is `sdk`), so they never count as the owner's. The owner answers in a chat they opened in the
// app or in their own terminal, where what they type is marked as theirs.
//
// With no record at all, words behind the app's reminder are refused and a bare message is read by its text
// alone: older apps write no such records, and what the owner types there must keep working. So is a bare
// message whose record names a person but says the text was not typed: the app puts that mark on a reply sent
// with a file, on a Projects wake and on its own line after a usage limit. A host that gives no pointer is
// read as before.

const crypto = require('node:crypto');
const fs = require('node:fs');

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

const OPEN = '<system-reminder>';
const CLOSE = '</system-reminder>';
// The text after the whole reminder blocks a prompt starts with, or null when it starts with none, when one is
// not closed or holds another's start (a title could plant either), or when nothing is left after them. It starts with a
// whole line: the blanks in front of its first word say whether that line is set in as code (toolkit-typed-approval.cjs).
function afterReminders(prompt) {
  let rest = prompt.trimStart();
  if (!rest.startsWith(OPEN)) return null;
  while (rest.startsWith(OPEN)) {
    const end = rest.indexOf(CLOSE);
    if (end < 0 || rest.lastIndexOf(OPEN, end) > 0) return null;
    rest = rest.slice(end + CLOSE.length);
    if (rest.trimStart().startsWith(OPEN)) rest = rest.trimStart();
  }
  return rest.trim() === '' ? null : rest.replace(/^\s*[\n\r\v\f\u2028\u2029]/, '');
}

// The size of a chat's log: null where it is plainly not there, NaN where that cannot be told (no right to it, a link that
// leads nowhere, a folder in its place).
function logSize(file) {
  const gone = error => (error.code === 'ENOENT' ? null : Number.NaN);
  try {
    const log = fs.statSync(file);
    return log.isFile() ? log.size : Number.NaN;
  } catch (error) {
    if (gone(error) !== null) return Number.NaN;
    try { fs.lstatSync(file); return Number.NaN; } catch (missing) { return gone(missing); }
  }
}

// The pointer to the message this hook input gives, or null when the input names no transcript or prompt.
// `behind` says the words came behind the app's reminder. `absent` says the log was plainly not there yet, and a `from` of
// null that it could not be read, so who sent the message can never be shown (`pointed`).
function pointerTo(input, behind, nowMs) {
  if (typeof input.transcript_path !== 'string' || !input.transcript_path || typeof input.prompt_id !== 'string' || !input.prompt_id || typeof input.session_id !== 'string') return null;
  const size = logSize(input.transcript_path);
  return { file: input.transcript_path, session: input.session_id, prompt_id: input.prompt_id, from: Number.isNaN(size) ? null : size ?? 0, ...(size === null ? { absent: true } : {}), text: textHash(input.prompt), behind, at: nowMs };
}

// Who a message's own record names: 'owner'; 'person' (a person, but the app says the text was not typed, or the
// turn's row does not say who opened it); 'other'; or 'unnamed' (no mark of who sent it, or one not known here).
// `turnOrigin` is null for a message sent into a running turn, whose record has none.
function nameOf(record, turnOrigin) {
  const kind = record.origin?.kind;
  if (record.isMeta === true || OTHERS.has(kind) || (kind === undefined && OTHERS.has(turnOrigin))) return 'other';
  if (kind !== 'human' || ![null, undefined, 'human'].includes(turnOrigin)) return 'unnamed';
  return turnOrigin !== undefined && record.textNotTyped !== true ? 'owner' : 'person';
}

// Who sent the message `row` is the record of (nameOf), be it one that opens a turn or one sent into a running turn;
// null for any other row.
function senderOf(row) {
  if (turnOpening(row)) return nameOf(row, row.turnOrigin);
  return row?.type === 'attachment' && row.attachment?.type === 'queued_command' && !row.isSidechain && row.forkedFrom === undefined ? nameOf(row.attachment, null) : null;
}

// The one name for the records of one batch (no reply between them) that could each be the message's own.
function nameAll(names) {
  if (names.every(name => name === names[0])) return names[0];
  return names.every(name => name === 'owner' || name === 'person') ? 'person' : 'unnamed';
}

// What a log that was not read says of a message.
const UNREAD = Object.freeze({ name: 'unnamed', text: '', own: false, unread: true, unfinished: false });
const rowIn = text => { try { const row = JSON.parse(text); return row && typeof row === 'object' ? row : null; } catch { return null; } };

// { name, text, own, unread, unfinished } from the message's own record: `name` as nameOf gives it, or 'missing'. `own` says the
// record holds the message's text; without one, the row that opened the turn under the message's prompt id can
// only refuse. So can rows that could not be read (`unread`: a row cut in half, one past RECORD_BYTES, a file
// that is gone, empty or shorter than it was), since the record, or another one of its batch, may be among them. A chat has
// no log only where it was plainly not there as the message came and is not there now. The
// failure that prevents: another session's plain "merge 5" with such a record counted as the owner's. So every row up to
// the reply is parsed: one cut early holds no mark of the message, and with the next row on its line it looks whole.
// `unfinished` says the last row is not whole, as one still being written is.
function recordOf(sender) {
  const found = [], opened = [];
  let unread = false, unfinished = false, readSlice, lineStart;
  // The log readers are loaded here, not with this script: every tool call's check loads it, and a reader that cannot load
  // must refuse this message alone, never a call that needs no record.
  try {
    ({ readSlice } = require('./toolkit-transcript-head.cjs'));
    ({ lineStart } = require('./toolkit-transcript-tail.cjs'));
  } catch { return UNREAD; }
  const size = logSize(sender.file);
  if (size === null && sender.absent) return { ...UNREAD, name: 'missing', unread: false };
  if (!(size > 0)) return UNREAD;
  try {
    let past = size - sender.from > RECORD_BYTES;
    const length = Math.max(0, Math.min(size - sender.from, RECORD_BYTES)), slice = readSlice(sender.file, sender.from, length);
    unread = size < sender.from || Buffer.byteLength(slice) < length;
    const lines = slice.split('\n');
    // The message may come while another row is half written. That row began before it, so it is not the record, and the rest
    // of it is passed over once the row is whole.
    const start = sender.from > 0 && !unread ? lineStart(sender.file, sender.from, RECORD_BYTES) : sender.from;
    if (start !== null && start < sender.from && rowIn(readSlice(sender.file, start, sender.from - start) + lines[0])) lines[0] = '';
    for (const [at, line] of lines.entries()) {
      // The row that opened the turn never ends the search: a message sent into the turn may have its record after a reply.
      if (!line.trim()) continue;
      const row = rowIn(line);
      if (!row) { unread = true; unfinished = !past && at === lines.length - 1; continue; }
      if (row.isSidechain || (typeof row.sessionId === 'string' && row.sessionId !== sender.session)) continue;
      if (row.type === 'assistant' && found.length) { past = false; break; }
      const sentIn = row.type === 'attachment' && row.attachment?.type === 'queued_command' ? row.attachment : null;
      if (!sentIn && !(turnOpening(row) && row.promptId === sender.prompt_id)) continue;
      const said = blocksText(sentIn ? sentIn.prompt : row.message?.content);
      const name = sentIn ? nameOf(sentIn, null) : nameOf(row, row.turnOrigin);
      if (textHash(said) === sender.text) found.push({ name, text: said });
      else if (!sentIn) opened.push(name);
    }
    unread ||= past;
  } catch { unread = true; }
  const names = found.length ? found.map(item => item.name) : opened;
  const name = names.length ? nameAll(names) : 'missing';
  const refused = name === 'other' || name === 'unnamed';
  const given = refused || found.length ? name : 'missing';
  return { name: unread && !refused ? 'unnamed' : given, text: found[0]?.text ?? '', own: found.length > 0, unread, unfinished };
}

const rest = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const pointed = sender => typeof sender === 'object' && typeof sender.file === 'string' && Number.isSafeInteger(sender.from) && typeof sender.text === 'string' && typeof sender.prompt_id === 'string';

const waitFrom = () => performance.now() + RECORD_WAIT_MS;

// The record of a message just sent may still be on its way, so it is looked for until RECORD_WAIT_MS after it (from now,
// where the computer's clock was set back meanwhile); a last row that is not whole may still be being written, whenever the
// message came, and is waited for until `until`, on performance.now()'s clock. The last look is one that starts when the
// time is up: a look takes a second on a long transcript or a busy computer, and what lands meanwhile is not in it. The
// failure that prevents: another session's bare "merge 5" was judged by its text, its record there but not read.
function recordSoon(sender, nowMs, until = waitFrom()) {
  if (!pointed(sender)) return UNREAD;
  const left = Number(sender.at) + RECORD_WAIT_MS - nowMs;
  const due = left > 0 ? performance.now() + left : -Infinity;
  let started = performance.now(), record = recordOf(sender);
  while ((!record.own || record.unread) && started < (record.unfinished ? until : Math.min(until, due))) {
    rest(100);
    started = performance.now();
    record = recordOf(sender);
  }
  return record;
}

// Why what came from a message must not be used as the owner's, or null when it may be: 'other' (its own record
// names another sender) or 'unproved' (its record names nobody, or the words came behind the app's reminder and
// no record shows the owner typed them). No pointer (another host, a Projects delivery, a tap) is no reason
// here. `wait` false never waits: a record that may still be on its way is then 'early'.
function refusal(sender, { nowMs = Date.now(), wait = true, until } = {}) {
  if (sender === null || sender === undefined) return null;
  if (!pointed(sender)) return 'unproved';
  const { name, own, unread, unfinished } = wait ? recordSoon(sender, nowMs, until) : recordOf(sender);
  if (name === 'owner') return null;
  if (own && name === 'other') return 'other';
  if (!wait && (!own || unread) && (unfinished || nowMs - Number(sender.at) < RECORD_WAIT_MS)) return 'early';
  if (name === 'other') return 'other';
  return name === 'unnamed' || sender.behind !== false ? 'unproved' : null;
}

// Whether a message is known by now not to be the owner's own, without waiting for a record on its way.
const notOwner = (sender, nowMs) => ['other', 'unproved'].includes(refusal(sender, { nowMs, wait: false }));

// Whether a message has no record of its own yet: the app writes the records of messages it sends together only
// after the prompt hook has run for each.
const unrecorded = sender => pointed(sender) && !recordOf(sender).own;

// For what is said once per question: { first, told }. `told` ({ what: whom it was said to }) is the map to keep.
// Said to a message that was not the owner's own, it is still to be said. `answers` says the message reads like
// an answer: it is told even where a message about something else already was.
function sayOnce(told, what, sender, nowMs, answers = false) {
  const map = told && typeof told === 'object' && !Array.isArray(told) ? told : {};
  const toAnswer = `${what} to an answer`, own = answers ? toAnswer : what;
  const earlier = Object.hasOwn(map, own) ? map[own] : null;
  const first = earlier === null || (earlier !== true && notOwner(earlier, nowMs));
  const kept = first && sender ? sender : true;
  return { first, told: { ...map, [own]: kept, ...(first ? { [what]: kept } : {}) } };
}

// Of merge lines noted for one pull request, newest first: { entry, why }, the first whose message was the
// owner's own, or null with why the newest does not count, as a sentence. They share one wait.
function firstOwn(entries, nowMs) {
  const until = waitFrom();
  let why = '';
  for (const entry of entries) {
    const refused = refusal(entry.sender, { nowMs, until });
    if (!refused) return { entry, why: '' };
    why ||= ` A merge line for it was noted and does not count: ${refused === 'other' ? 'the app\'s own record shows the user did not send the message it was in' : 'Toolkit could not find the app\'s record that the user sent the message it was in'}.`;
  }
  return { entry: null, why };
}

module.exports = Object.freeze({ RECORD_WAIT_MS, afterReminders, blocksText, firstOwn, logSize, notOwner, pointerTo, recordSoon, refusal, sayOnce, senderOf, turnOpening, unrecorded });
