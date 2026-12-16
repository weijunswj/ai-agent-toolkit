'use strict';

// Who sent the message Claude Code's prompt hook was given, and the owner's own words in it.
//
// The failure it prevents: the desktop app puts its own reminder blocks in front of many messages the owner
// types (the linked-sessions note, a finished side session). Claude Code hands the prompt hook all of a
// message's text blocks joined into one string, so the hook saw `<system-reminder>...</system-reminder>` and
// then the typed words, read the tag as a sign the owner had not typed it, and said nothing: the owner's
// answers to Toolkit's questions, their typed commands and their merge lines were lost in silence
// (automation, 16-17 Dec 2026). The other way round, the app's own plain-text notices and another session's
// brief read as the owner's words, so one could use up the one ticket meant for the owner's reply.
//
// The proof is the app's, never the text's: the opening row it writes to the chat's transcript for the prompt
// (toolkit-claude-waiting-launches.cjs promptOpening, by the hook input's prompt_id) says who sent it. Seen on
// Claude Code 2.1.347, in an isolated chat and in 14 days of the owner's chats: every message the owner sent
// behind reminders had a human row, and every other message of reminders and then plain text was the brief
// another session gave the chat as its first message (about 550, all host_synthetic). A message sent into a
// running turn has no row yet when the hook runs; in a chat that already opened a turn it cannot be that
// brief, so its words after whole reminder blocks count as they would with no reminder in front (a bare
// message has always counted that way). In a chat with no earlier turn nothing proves it, so it stays unread.
//
// Accepted gaps: a host that writes no such rows (an older Claude Code) changes nothing for bare messages and
// leaves one behind a reminder unread, which the gate tells the agent; a row with an origin not known here is
// read as no proof either way.

const launches = () => require('./toolkit-claude-waiting-launches.cjs');

const OPEN = '<system-reminder>';
const CLOSE = '</system-reminder>';
// The turn origins the app writes for messages no person sent.
const OTHERS = new Set(['host_synthetic', 'system', 'peer', 'task_notification', 'scheduled', 'auto_continuation']);
// How the app's own plain-text notice about another session starts. One sent into a running turn has no row yet.
const APP_NOTICE = /^\s*\[Cross-session [a-z ]+\]/;
const TAIL_BYTES = 256 * 1024;
// As far back as one long row is read (a pasted image), the waiting-launches reader's own limit.
const ROW_BYTES = 32 * 1024 * 1024;

// The text after the whole reminder blocks a prompt starts with, or null when it starts with none, when one is
// not closed or holds another's start (a title could plant either), or when nothing is left after them.
function afterReminders(prompt) {
  let rest = prompt.trimStart();
  if (!rest.startsWith(OPEN)) return null;
  while (rest.startsWith(OPEN)) {
    const end = rest.indexOf(CLOSE);
    if (end < 0 || rest.lastIndexOf(OPEN, end) > 0) return null;
    rest = rest.slice(end + CLOSE.length).trimStart();
  }
  return rest.trim() === '' ? null : rest;
}

// 'owner' or 'other' by the opening row the app wrote, else null.
function senderOf(row) {
  if (!row) return null;
  if (launches().ownerOpening(row)) return 'owner';
  const kind = row.origin?.kind;
  return row.isMeta === true || (typeof kind === 'string' && kind !== 'human') || (kind === undefined && OTHERS.has(row.turnOrigin)) ? 'other' : null;
}

// { row, opened } from the chat's transcript: this prompt's opening row or null, and whether the chat opened a
// turn before it. null when the transcript cannot be read.
function rowsFor(input) {
  const { readTail } = require('./toolkit-transcript-tail.cjs');
  const read = options => {
    const tail = readTail(input.transcript_path, TAIL_BYTES, options);
    if (!tail) return null;
    const own = tail.entries.filter(row => typeof row.sessionId !== 'string' || row.sessionId === input.session_id);
    return { row: launches().promptOpening(own, input.prompt_id), opened: !tail.complete || own.some(row => launches().turnOpening(row) && row.promptId !== input.prompt_id), complete: tail.complete };
  };
  const found = read();
  return found && !found.row && !found.complete ? read({ wholeLine: ROW_BYTES }) : found;
}

// { prompt, author }: author is 'owner' (the app's records show the owner sent it), 'other' (they show
// someone or something else did), 'unsure' (words behind the app's reminders that nothing shows the owner
// sent) or null (read by its text alone, as before). `prompt` is what to read as the message: the words after
// the app's reminders for the owner's own, else the prompt as given. A Projects envelope carries its own proof
// and is never touched. It only reads the transcript's end and never throws.
function ownerPrompt(input) {
  const prompt = typeof input?.prompt === 'string' ? input.prompt : '';
  if (prompt.trimStart().startsWith('<wake')) return { prompt, author: null };
  let found = null;
  try { found = typeof input?.prompt_id === 'string' && input.prompt_id ? rowsFor(input) : null; } catch { found = null; }
  const sender = senderOf(found && found.row);
  const words = afterReminders(prompt);
  if (sender === 'other' || (sender === null && APP_NOTICE.test(words ?? prompt))) return { prompt, author: 'other' };
  if (words === null) return { prompt, author: sender };
  if (sender === 'owner' || (found && !found.row && found.opened)) return { prompt: words, author: 'owner' };
  return { prompt, author: 'unsure', words };
}

module.exports = Object.freeze({ afterReminders, ownerPrompt });
