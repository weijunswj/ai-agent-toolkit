'use strict';

// Merges that wait for the owner to be here (Claude Code, #1808 row 267, INT-TK421-1445), for the governance hook
// (toolkit-governance-hook.cjs). Toolkit's merge card is a question, and an open question holds the whole turn. So in
// a controller's chat the card goes up only in a turn the owner's own message opened, or within NEAR_MS of a message
// of theirs. In any other turn the merge is kept here and goes on the Needs you list with its summary, the turn ends,
// and the owner's next turn starts with it (promptContext), at whatever head is newest and green then.
//
// The failure it prevents: a card put up in a turn a side-session event opened stayed open for hours while the owner
// was away, and every lane, review and landing behind it waited.
//
// It only ever holds a card back. What approves a merge is still the merge hold's to say (toolkit-merge-hold.cjs): a
// tap on its exact card or a merge line the owner types, each for the head it names, and what is kept here is a pull
// request to ask about, never an approval. Where who opened the turn cannot be told (a transcript that cannot be read,
// or one with no turn numbers) the card goes up as before, since a card held for good would leave no way to approve.
// Other chats (a gate, an ordinary chat, a cloud session, Codex) hold nothing else up and are unchanged, as is a
// controller's first turn, before the owed check keeps a memory of its chat.

const HELD_SCHEMA = 'toolkit.held-merges.v1';
// How long after a message the owner still counts as here.
const NEAR_MS = 5 * 60 * 1000;
// A merge kept longer than this is no longer named: the turn-end check still lists its pull request.
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
// How far back the start of a turn is looked for.
const LOOK_BYTES = 256 * 1024 * 1024;
const CARD_TOOL = 'AskUserQuestion';
// Where the merge hold's offer of its card starts, and what the card in it merges.
const OFFER = 'Toolkit\'s merge card is how the user approves this merge';
const OFFERED = /Merges pull request (\d{1,6}) of ([\w.-]+\/[\w.-]+) into its base branch, at commit ([0-9a-f]{40})\./;

// Whether the owner is here: true in a turn a message of theirs opened, or NEAR_MS after one; false in any other;
// null when that cannot be told.
function ownerHere(file, sessionId, nowMs) {
  const { ownerJoined, turnOpening } = require('./toolkit-message-sender.cjs');
  const { ownerOpening } = require('./toolkit-claude-waiting-launches.cjs');
  try {
    const rows = require('./toolkit-transcript-tail.cjs').entriesBack(file, { wanted: /"turnPosition"|"queued_command"/, limit: LOOK_BYTES });
    let current = null;
    for (let next = rows.next(); ; next = rows.next()) {
      if (next.done) return next.value && current !== null ? false : null;
      const row = next.value;
      if (typeof row.sessionId === 'string' && row.sessionId !== sessionId) continue;
      const ago = nowMs - Date.parse(row.timestamp);
      const opens = turnOpening(row);
      if (opens) current ??= row.turnPosition.turnIndex;
      const inTurn = opens && row.turnPosition.turnIndex === current;
      if (inTurn ? ownerOpening(row) : (opens ? ownerOpening(row) : ownerJoined(row)) && Math.abs(ago) <= NEAR_MS) return true;
      if (opens && !inTurn && ago > NEAR_MS) return false;
    }
  } catch { return null; }
}

// The merges one chat keeps, in a file beside the owed check's memory of it (`memoryFile`, given, as that check is the
// running program at a turn end and cannot be loaded again there): { repository, pr, sha, at }, one a pull request.
class HeldMerges {
  #memory; #nowMs;
  constructor(memoryFile, nowMs = Date.now()) {
    const { ChatMemory } = require('./toolkit-owed-turn-end.cjs');
    this.#memory = new ChatMemory(memoryFile.replace(/\.json$/, '.merges.json'), HELD_SCHEMA);
    this.#nowMs = nowMs;
  }
  // { merges, lost }: `lost` says there is a file and it cannot be read; nothing is then written over it.
  read() {
    const stored = this.#memory.read();
    const merges = (Array.isArray(stored?.merges) ? stored.merges : []).filter(item => typeof item?.repository === 'string' && Number.isInteger(item.pr) && typeof item.sha === 'string' && this.#nowMs - item.at < KEEP_MS);
    return { merges, lost: !stored && this.#memory.kept };
  }
  // Whether it was saved.
  hold({ repository, pr, sha }) {
    const { merges, lost } = this.read();
    return !lost && this.#memory.write({ merges: [...merges.filter(item => !same(item, repository, pr)), { repository, pr, sha, at: this.#nowMs }] });
  }
  settle(repository, pr) { this.#keep(item => !same(item, repository, pr)); }
  // At a turn end that read which pull requests of `repository` are open: the others need no card.
  keepOpen(repository, open) { this.#keep(item => item.repository.toLowerCase() !== repository.toLowerCase() || open.includes(item.pr)); }
  #keep(wanted) {
    const { merges } = this.read();
    const kept = merges.filter(wanted);
    if (kept.length < merges.length) this.#memory.write({ merges: kept });
  }
  // A file that cannot be read starts again, once the controller was told so.
  restart() { this.#memory.write({ merges: [] }); }
}
const same = (item, repository, pr) => item.repository.toLowerCase() === repository.toLowerCase() && item.pr === pr;

const homeOf = options => options.home ?? (options.registryOptions?.testOnly === true ? options.registryOptions.userHome ?? options.registryOptions.home : undefined);
const nowOf = options => options.nowMs ?? (options.now ? options.now().getTime() : Date.now());
const keptFor = (sessionId, options) => new HeldMerges(require('./toolkit-owed-check-hook.cjs').stateFile(sessionId, { home: homeOf(options) }), nowOf(options));
// A controller's chat on this computer, where the owner is known not to be here.
function ownerAway(input, options) {
  if (options.cloud === true || typeof input?.session_id !== 'string' || typeof input.transcript_path !== 'string') return false;
  return require('./toolkit-owed-check-hook.cjs').controllersChat(input.session_id, { home: homeOf(options) }) && ownerHere(input.transcript_path, input.session_id, nowOf(options)) === false;
}

// What to do with a merge whose card waits; `saved` false means nothing brings it back by itself.
function waitText({ repository, pr, sha }, saved) {
  return [`The user is not here to answer a merge card (no message of theirs opened this turn or came in the last ${NEAR_MS / 60000} minutes), and an open card would hold all other work, so show none now and ask no merge question of your own.`,
    `Put this merge on the **Needs you:** list with its merge summary: pull request ${pr} of ${repository} at ${sha.slice(0, 7)}. Nothing else waits for it: go on with other work and let this turn end.`,
    saved ? 'Toolkit names it at the top of the user\'s next turn, and the card goes up then, for the newest green head.' : 'Toolkit could not save it, so run this merge again yourself at the top of the user\'s next turn.',
    'A merge line the user types still counts.'].join(' ');
}

// PreToolUse, the merge card itself: why it waits, or null when it may go up.
function cardWaits(input, options, hold) {
  try {
    const card = input.tool_name === CARD_TOOL ? hold().cardOf(input.tool_input) : null;
    return card && ownerAway(input, options) ? `Toolkit: ${waitText(card, keptFor(input.session_id, options).hold(card))}` : null;
  } catch { return null; }
}

// A refusal that offers the card, with what to do instead in the offer's place while the owner is not here. Every other
// step it gives stays. One it cannot place is left as it is: the card it offers is then held when it is called.
function refusalNow(reason, input, options, hold) {
  try {
    const found = OFFERED.exec(reason);
    if (!found) return reason;
    const card = { repository: found[2], pr: Number(found[1]), sha: found[3] };
    const shown = JSON.stringify(hold().mergeCard(card.repository, card.pr, card.sha));
    const end = reason.indexOf(shown);
    const start = reason.lastIndexOf(OFFER, end);
    if (end < 0 || start < 0 || !ownerAway(input, options)) return reason;
    return `${reason.slice(0, start)}${waitText(card, keptFor(input.session_id, options).hold(card))}${reason.slice(end + shown.length)}`;
  } catch { return reason; }
}

// PostToolUse, once the merge hold read the card's answer (`context`): a merge the owner decided waits no more. An
// answer that did not count names no pull request, and leaves it waiting.
function answered(input, options, hold, context) {
  try {
    const card = hold().cardOf(input.tool_input, true);
    if (card && context.includes(`${card.repository}#${card.pr}`)) keptFor(input.session_id, options).settle(card.repository, card.pr);
  } catch { /* named once more, to be checked first */ }
}

// The top of a turn the owner's own message opens: the merges that waited for it, to put up before other work. '' in
// any other turn, and in a chat with none.
function promptContext(input, options) {
  try {
    if (options.cloud === true || typeof input?.session_id !== 'string') return '';
    const store = keptFor(input.session_id, options);
    const { merges, lost } = store.read();
    if (!merges.length && !lost) return '';
    const by = require('./toolkit-claude-waiting-launches.cjs').openedTurn(input)?.by;
    if (by !== 'owner' && by !== 'unsure') return '';
    if (lost) options.afterAnswer?.push(() => store.restart());
    const named = merges.map(item => `${item.repository}#${item.pr} (then at ${item.sha.slice(0, 7)})`).join('; ');
    return [`Toolkit merges waiting for the user: ${lost ? 'which ones could not be read, so take every merge on your last Needs you list.' : `the merge card for ${named} was held back until the user was here, as they are now.`}`,
      'After any session starts named here and before other work, take each in turn: read its state, newest head and checks. One merged or closed needs nothing. One whose checks are green gets its merge summary, then its merge run at that newest head (gh pr merge <n> --merge --match-head-commit <its full head>), which lands it or gives the card to show. One not green stays on the Needs you list, and work goes on.',
      'A merge this message already approves needs no card.', ...(by === 'unsure' ? ['If another session or the app sent this message, show no card now.'] : [])].join(' ');
  } catch { return ''; }
}

module.exports = Object.freeze({ HeldMerges, NEAR_MS, answered, cardWaits, ownerHere, promptContext, refusalNow });
