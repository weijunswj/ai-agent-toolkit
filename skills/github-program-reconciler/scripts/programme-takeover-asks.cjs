'use strict';

// The questions a takeover dry run puts to the owner, each once, as one card: whether the old controller has
// stopped, whether gate chats this computer cannot reach still run, and whether finished chats may be
// archived without asking. Each holds the words of the card and what every answer leads to; the controller
// asks, never this code. Failure this prevents (seen 13 December 2026): a takeover that waited ten minutes in
// silence for an answer the owner had, and one that asked what the records already said. Pure.
//
// Every command it or the takeover's owed lines print is whole (takeoverCommands), so it works as printed
// from any folder: a chat working in another governed repository would else act on that one's programme.

const path = require('node:path');

// The holds the owner's word can lift. With any other hold a takeover cannot go on, so nothing is asked.
const STOP_CODES = new Set(['OLD_WRITER_ACTIVE', 'STOP_UNREADABLE']);

// A value inside a double-quoted argument of a command line: no quote, and nothing a shell expands.
const argument = text => `"${String(text).replace(/["`]/g, '\'').replace(/\$/g, '')}"`;

// A folder as one argument in PowerShell and in Bash: forward slashes on Windows, and single quotes where
// double quotes would expand a character of it.
function folder(dir) {
  const full = process.platform === 'win32' ? path.resolve(dir).replace(/\\/g, '/') : path.resolve(dir);
  return /["`$]/.test(full) ? `'${full}'` : `"${full}"`;
}

// The programme commands a takeover prints, each in backticks and bound to the repository it ran for:
// { read, write, script, folder }, a write as the new controller, `script` any other Toolkit script by its path from the
// repository root and `folder` the repository's own folder as one argument.
function takeoverCommands({ input, repoRoot }) {
  const { managedToolkitFile, programmeCommand } = require('../../../repo/scripts/toolkit-user-state.cjs');
  const at = repoRoot ? ` --repo-root ${folder(repoRoot)}` : '';
  return { folder: repoRoot ? folder(repoRoot) : '.', script: (file, args) => `\`node "${managedToolkitFile(file).replace(/\\/g, '/')}" ${args}\``,
    read: text => `\`${programmeCommand(`${text}${at}`)}\``,
    write: text => `\`${programmeCommand(`${text}${at} --controller --session ${input.session}${input.prefix ? ` --prefix ${input.prefix}` : ''}`)}\`` };
}

function stopAsk({ holds, stop, oldName, quietAt, input, commands }) {
  if (!holds.length) return null;
  const apply = commands.write(`takeover --surface ${argument(input.surface)} --next ${argument(input.next)}${input.copy ? ` --session-copy ${folder(input.copy)}` : ''} --owner-stop "<the owner's answer, in their words>" --apply`);
  const known = [oldName, stop?.last ? `last write ${stop.last.at}` : null].filter(Boolean);
  return { id: 'old-controller-stopped', question: `Has the old controller${known.length ? ` (${known.join(', ')})` : ''} stopped?`,
    options: [{ label: 'Yes, it has stopped: take over now', then: `run ${apply}` },
      { label: `No, or not sure: wait${quietAt ? ` until ${quietAt}` : ''}`, then: `run this dry run again ${quietAt ? `at ${quietAt}` : 'later'}; it is ready once the old controller has been quiet for 10 minutes` }] };
}

function gatesAsk({ gates, input, commands }) {
  const away = gates.filter(gate => gate.route === 'ask');
  if (!away.length) return null;
  const replace = gate => (gate.kind === 'kept' ? commands.write(`gate-session --issue ${gate.issue} --assignment ${gate.assignment} --closed`)
    : `${commands.write(`assign --issue ${gate.issue} --role ${gate.role} --assignment <new id> --supersede --reason "lost at the takeover: the owner said <their words>"`)}, then start it here`);
  return { id: 'gates-elsewhere', question: `This computer cannot reach ${away.length === 1 ? 'this gate chat' : 'these gate chats'}: ${away.map(gate => `#${gate.issue} ${gate.role} (${gate.where()})`).join(', ')}. Still running there?`,
    options: [{ label: 'Yes, leave them running', then: `leave them: their returns reach ${input.session} through the records` },
      { label: 'No, start them again here', then: `after the claim, for each: ${away.map(gate => `#${gate.issue}: ${replace(gate)}`).join('; ')}` }] };
}

function archiveAsk({ archiveAllowed, parent }) {
  if (archiveAllowed !== false) return null;
  return { id: 'archive-finished-chats', question: 'Archive finished gate chats without asking, for this chat?',
    options: [{ label: 'Yes, archive them', then: `after the claim, quote the answer in an OWNER-DECISION record on #${parent}; it covers this controller chat until it ends, and only archiving` },
      { label: 'No, ask me each time', then: 'ask before each archive' }] };
}

// Every question this takeover has, in the order the answers are needed; [] when the records settle it all.
function takeoverAsks({ holds, stop, oldName, quietAt, input, parent, gates, archiveAllowed, commands }) {
  if (holds.some(code => !STOP_CODES.has(code))) return [];
  return [stopAsk({ holds, stop, oldName, quietAt, input, commands }), gatesAsk({ gates, input, commands }), archiveAsk({ archiveAllowed, parent })].filter(Boolean);
}

function formatAsks(asks) {
  if (!asks.length) return [];
  return ['', `Ask the owner now, ${asks.length === 1 ? 'one card' : `${asks.length} questions together`}, before any wait:`,
    ...asks.flatMap((ask, index) => [`${index + 1}. ${ask.question}`, ...ask.options.map((option, at) => `   ${'ABC'[at]}. ${option.label} -> ${option.then}`)])];
}

module.exports = Object.freeze({ STOP_CODES, formatAsks, takeoverAsks, takeoverCommands });
