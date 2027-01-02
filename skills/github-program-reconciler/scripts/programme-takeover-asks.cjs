'use strict';

// The questions a takeover dry run puts to the owner, each once, as one card: whether the old controller has
// stopped, how many lanes may run on a computer they never told a number, whether gate chats this computer cannot
// reach are carried on here, and whether finished chats may be archived without asking. Each holds the words of the card and what every answer leads to; the controller
// asks, never this code. Failure this prevents (seen 13 December 2026): a takeover that waited ten minutes in
// silence for an answer the owner had, and one that asked what the records already said. Pure.
//
// Every command it or the takeover's owed lines print is whole (takeoverCommands), so it works as printed
// from any folder: a chat working in another governed repository would else act on that one's programme.

const path = require('node:path');
const quotedPath = at => { try { return require('../../../repo/scripts/toolkit-printed-path.cjs').quotedPath(at); } catch { return `"${at}"`; } };

// The holds the owner's word can lift. With any other hold a takeover cannot go on, so nothing is asked.
const ACCOUNT_UNREAD = 'ACCOUNT_UNREAD';
const STOP_CODES = new Set(['OLD_WRITER_ACTIVE', 'STOP_UNREADABLE', ACCOUNT_UNREAD]);
const LANES_UNSAID = 'LANES_UNSAID';
const OWNER_CODES = new Set([...STOP_CODES, LANES_UNSAID]);

// A value inside a double-quoted argument of a command line: no quote, and nothing a shell expands.
const argument = text => `"${String(text).replace(/["`]/g, '\'').replace(/\$/g, '')}"`;

// A folder as one argument, with forward slashes on Windows.
const folder = dir => quotedPath(process.platform === 'win32' ? path.resolve(dir).replaceAll('\\', '/') : path.resolve(dir));

// The programme commands a takeover prints, each in backticks and bound to the repository it ran for:
// { read, write, script, folder }, a write as the new controller, `script` any other Toolkit script by its path from the
// repository root and `folder` the repository's own folder as one argument.
function takeoverCommands({ input, repoRoot }) {
  const { managedToolkitFile, programmeCommand } = require('../../../repo/scripts/toolkit-user-state.cjs');
  const at = repoRoot ? ` --repo-root ${folder(repoRoot)}` : '';
  return { folder: repoRoot ? folder(repoRoot) : '.', script: (file, args) => `\`node ${quotedPath(managedToolkitFile(file).replace(/\\/g, '/'))} ${args}\``,
    read: text => `\`${programmeCommand(`${text}${at}`)}\``,
    write: text => `\`${programmeCommand(`${text}${at} --controller --session ${input.session}${input.prefix ? ` --prefix ${input.prefix}` : ''}`)}\`` };
}

// The one apply line that carries every answer the open holds need, whichever question it is printed under, with the
// words already given kept. `count` is the lane number an option stands for, or its placeholder.
function applyLine({ holds, input, commands, count = '<number>' }) {
  const stopped = input.ownerStop ? argument(input.ownerStop) : holds.some(code => STOP_CODES.has(code)) ? '"<the owner\'s answer, in their words>"' : null;
  const account = input.ownerAccount ? argument(input.ownerAccount) : holds.includes(ACCOUNT_UNREAD) ? '"<what they said about this account, in their words>"' : null;
  const lanes = input.lanes ? { count: input.lanes.count, said: argument(input.lanes.said) } : holds.includes(LANES_UNSAID) ? { count, said: '"<their words about lanes>"' } : null;
  return commands.write(`takeover --surface ${argument(input.surface)} --next ${argument(input.next)}${input.copy ? ` --session-copy ${folder(input.copy)}` : ''}${stopped ? ` --owner-stop ${stopped}` : ''}${account ? ` --owner-account ${account}` : ''}${lanes ? ` --live-lanes ${lanes.count} --lanes-said ${lanes.said}` : ''} --apply`);
}

function stopAsk({ holds, stop, oldName, quietAt, input, commands }) {
  if (!holds.some(code => STOP_CODES.has(code))) return null;
  const apply = applyLine({ holds, input, commands });
  const known = [oldName, stop?.last ? `last write ${stop.last.at}` : null].filter(Boolean);
  // Waiting does not help here: a second read may, where one failed, and only the owner knows an account nothing names.
  if (holds.includes(ACCOUNT_UNREAD)) {
    return { id: 'old-controller-stopped', again: Boolean(stop.failed), question: `Nothing says which account the old controller${known.length ? ` (${known.join(', ')})` : ''} writes as. Has it stopped, and may ${stop.login} take over?`,
      options: [{ label: 'Yes, it has stopped, and this account takes over', then: `run ${apply}` },
        { label: 'No, or not sure: change nothing', then: `only their own words${stop.failed ? ', or a run that reads the account,' : ''} lift this hold` }] };
  }
  return { id: 'old-controller-stopped', again: holds.includes('STOP_UNREADABLE'), question: `Has the old controller${known.length ? ` (${known.join(', ')})` : ''} stopped?`,
    options: [{ label: 'Yes, it has stopped: take over now', then: `run ${apply}` },
      { label: `No, or not sure: wait${quietAt ? ` until ${quietAt}` : ''}`, then: `run this dry run again ${quietAt ? `at ${quietAt}` : 'later'}; it is ready once the old controller has been quiet for 10 minutes` }] };
}

// Only the owner's own words set the number. It is kept on this computer and never written to GitHub.
function lanesAsk({ holds, input, commands }) {
  if (!holds.includes(LANES_UNSAID)) return null;
  const { MAX_LANES } = require('../../../repo/scripts/toolkit-controller-settings.cjs');
  return { id: 'live-lanes', question: `How many lanes may run at once on this computer? You have never told it a number (1 to ${MAX_LANES}).`,
    options: [{ label: `${MAX_LANES}, the most allowed`, then: `run ${applyLine({ holds, input, commands, count: MAX_LANES })}` },
      { label: 'Another number: say which', then: `run ${applyLine({ holds, input, commands })}` }] };
}

function gatesAsk({ gates, input, commands }) {
  const away = gates.filter(gate => gate.route === 'ask');
  if (!away.length) return null;
  // The owner decides with what it costs before them, not only in the report above the card.
  const gives = away.filter(gate => gate.gives).map(gate => `#${gate.issue} ${gate.gives}`);
  return { id: 'gates-elsewhere', question: `This computer cannot reach ${away.length === 1 ? 'this gate chat' : 'these gate chats'}: ${away.map(gate => `#${gate.issue} ${gate.role} (${gate.where()})`).join(', ')}. Carry ${away.length === 1 ? 'it' : 'them'} on here from GitHub?${gives.length ? ` A yes gives up what never reached GitHub: ${gives.join('; ')}.` : ''}`,
    options: [{ label: 'Yes, carry on here', then: `after the claim, for each: ${away.map(gate => `#${gate.issue}: ${gate.carryOn(commands)}`).join('; ')}` },
      { label: 'No, still running there: leave them', then: `leave them: their returns reach ${input.session} through the records` }] };
}

function archiveAsk({ archiveAllowed, parent }) {
  if (archiveAllowed !== false) return null;
  return { id: 'archive-finished-chats', question: 'Archive finished gate chats without asking, for this chat?',
    options: [{ label: 'Yes, archive them', then: `after the claim, quote the answer in an OWNER-DECISION record on #${parent}; it covers this controller chat until it ends, and only archiving` },
      { label: 'No, ask me each time', then: 'ask before each archive' }] };
}

// Every question this takeover has, in the order the answers are needed; [] when the records settle it all.
function takeoverAsks({ holds, stop, oldName, quietAt, input, parent, gates, archiveAllowed, commands }) {
  if (holds.some(code => !OWNER_CODES.has(code))) return [];
  return [stopAsk({ holds, stop, oldName, quietAt, input, commands }), lanesAsk({ holds, input, commands }), gatesAsk({ gates, input, commands }), archiveAsk({ archiveAllowed, parent })].filter(Boolean);
}

function formatAsks(asks, unread = false) {
  if (!asks.length) return [];
  // The same order as the hold above it: a failed read is made again before anyone is asked about what it would show.
  return ['', `${unread || asks.some(ask => ask.again) ? 'Run this dry run again first, as a read failed. If it stays so, ask the owner' : 'Ask the owner now'}, ${asks.length === 1 ? 'one card' : `${asks.length} questions together`}, before any wait:`,
    ...asks.flatMap((ask, index) => [`${index + 1}. ${ask.question}`, ...ask.options.map((option, at) => `   ${'ABC'[at]}. ${option.label} -> ${option.then}`)])];
}

module.exports = Object.freeze({ ACCOUNT_UNREAD, LANES_UNSAID, OWNER_CODES, formatAsks, takeoverAsks, takeoverCommands });
