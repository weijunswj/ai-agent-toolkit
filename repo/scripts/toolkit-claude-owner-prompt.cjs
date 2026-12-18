#!/usr/bin/env node
'use strict';

// Who sent a message Claude Code's prompt hook was given, and the owner's own words in it.
//
// The failure it prevents: the desktop app puts its own reminder blocks in front of many messages the owner
// types (the linked-sessions note, a finished side session). Claude Code hands the prompt hook all of a
// message's text blocks joined into one string, so the hook saw `<system-reminder>...</system-reminder>` and
// then the typed words, read the tag as a sign the owner had not typed it, and said nothing: the owner's
// answers to Toolkit's questions, their typed commands and their merge lines were lost in silence
// (automation, 16-17 Dec 2026). The other way round, the app and other sessions send plain words too, and
// those must never count as the owner's.
//
// The proof is the app's own record of that one message, never its text, and it does not exist yet when the
// prompt hook runs (toolkit-message-sender.cjs). So nothing is decided at the hook: ownerPrompt gives the words
// with a pointer to the message, and who sent it is read when they are used. Accepted gap: a Toolkit command
// with no reminder in front gets its line by its text; the line only tells the agent what to run or show, and
// anything the command asks is still the owner's to answer.
//
// Usage: node repo/scripts/toolkit-claude-owner-prompt.cjs command <pointer>
//   run by the agent, for a Toolkit command typed behind a reminder: prints that command's line when this
//   chat's transcript shows the owner sent it, else that nothing is started.

const { pointerTo, recordSoon } = require('./toolkit-message-sender.cjs');

const OPEN = '<system-reminder>';
const CLOSE = '</system-reminder>';
// How the app frames its notice about another session, or that session's message.
const APP_NOTICE = /^\s*(?:\[Cross-session [a-z ]+\]|Another Claude session sent a message:\s*<cross-session-message\b)/;
const POINTER = /^(\d{1,15})\.([0-9a-f]{64})\.([A-Za-z0-9-]{1,64})$/;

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

// { prompt, author, sender, words }: `prompt` is what to read as the message. `author` is
//   null       no reminder in front (a Projects envelope carries its own proof and is never touched);
//   'claimed'  words behind the app's reminders, whose sender is checked when they are used;
//   'unsure'   the same with no way to check later, so `prompt` stays as given and `words` holds them;
//   'other'    the app's own notice, or another session's framed message.
// `sender` is the pointer refusal() reads later, or null.
function ownerPrompt(input, { nowMs = Date.now() } = {}) {
  const prompt = typeof input?.prompt === 'string' ? input.prompt : '';
  const words = afterReminders(prompt);
  if (/^\s*<wake/.test(words ?? prompt)) return { prompt, author: null, sender: null };
  if (APP_NOTICE.test(words ?? prompt)) return { prompt, author: 'other', sender: null };
  const sender = pointerTo({ ...input, prompt }, words !== null, nowMs);
  if (words === null) return { prompt, author: null, sender };
  return sender ? { prompt: words, author: 'claimed', sender } : { prompt, author: 'unsure', sender: null, words };
}

// The line for a Toolkit command behind the app's reminder, or ''. With a pointer the agent runs the check
// below, which prints the command's line once the app's record shows the owner sent it.
function unprovenCommand(words, sender) {
  const intent = require('./toolkit-commands.cjs').commandIntent(words);
  if (!intent) return '';
  const named = (intent.ask || [intent.phrase]).map(phrase => `\`${phrase}\``).join(' or ');
  return sender
    ? `Toolkit: this message holds what reads as the Toolkit command ${named}, behind a note the app put in front of it, and who sent it shows only now. Run exactly \`node "${require('./toolkit-user-state.cjs').managedScript('toolkit-claude-owner-prompt.cjs')}" command ${sender.from}.${sender.text}.${sender.prompt_id}\` once, first, and do what it prints. Start nothing for it before that.`
    : `Toolkit: this message holds the Toolkit command ${named}, but Toolkit could not tell that the user typed it, so nothing was started for it. Ask the user once whether to run it, unless another session sent this message.`;
}

// The same for a merge line with nothing to check its sender by: none was noted.
function unprovenMerge(words) {
  if (!require('./toolkit-merge-hold.cjs').approvalsIn(words).length) return '';
  return 'Toolkit: this message holds a merge approval line behind a note the app put in front of it, and Toolkit could not tell that the user typed it, so it recorded no approval. Run the merge when it is due: Toolkit\'s merge card asks the user.';
}

function main(argv = process.argv.slice(2), { environment = process.env, stdout = process.stdout, nowMs = Date.now() } = {}) {
  const match = argv.length === 2 && argv[0] === 'command' ? POINTER.exec(argv[1]) : null;
  if (!match) { stdout.write('Usage: node toolkit-claude-owner-prompt.cjs command <pointer Toolkit gave with the message>\n'); return 2; }
  const file = require('./toolkit-gate-route.cjs').transcriptFor(environment);
  const record = file ? recordSoon({ file, session: environment.CLAUDE_CODE_SESSION_ID || environment.TOOLKIT_HOST_SESSION, from: Number(match[1]), text: match[2], prompt_id: match[3], at: nowMs }, nowMs) : { name: 'missing', text: '' };
  if (record.name === 'other') { stdout.write('The app\'s own record shows the user did not send that message, so it starts nothing. Read it as what its sender may ask, and do not ask the user about it.\n'); return 1; }
  const line = record.name === 'owner' ? require('./toolkit-commands.cjs').phraseContext(afterReminders(record.text) ?? record.text) : '';
  stdout.write(`${line || 'Toolkit could not find the app\'s record of that message, so nothing is started for it. Ask the user once whether to run the command, unless another session sent the message.'}\n`);
  return line ? 0 : 1;
}

module.exports = Object.freeze({ afterReminders, main, ownerPrompt, unprovenCommand, unprovenMerge });

if (require.main === module) process.exitCode = main();
