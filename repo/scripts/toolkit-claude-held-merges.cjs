'use strict';

// Merges that wait for the owner to be here (Claude Code, #1808 row 267, INT-TK421-1445), for the governance hook
// (toolkit-governance-hook.cjs). Toolkit's merge card is a question, and an open question holds the whole turn. So in
// a controller's chat the card goes up only in a turn the owner's own message opened, or within NEAR_MS of a message
// or a card tap of theirs. In any other turn the merge is kept here and goes on the Needs you list in its set layout
// (toolkit-needs-you-merge-print.cjs), the turn ends, and the owner's next turn starts with it (promptContext), at whatever
// head is newest and green then.
//
// The failure it prevents: a card put up in a turn a side-session event opened stayed open for hours while the owner
// was away, and every lane, review and landing behind it waited.
//
// It only ever holds a card back. What approves a merge is still the merge hold's to say (toolkit-merge-hold.cjs): a
// tap on its exact card or a merge line the owner types, each for the head it names, and what is kept here is a pull
// request to ask about, never an approval. Where who opened the turn cannot be told (a transcript that cannot be read,
// one with no turn numbers or no mark of who sent the message, or no time left to look) the card goes up as before,
// since a card held for good would leave no way to approve.
// Other chats (a gate, an ordinary chat, a cloud session, Codex) hold nothing else up and are unchanged, as is a
// controller's first turn, before the owed check keeps a memory of its chat.

// How long after a message or a tap the owner still counts as here.
const NEAR_MS = 5 * 60 * 1000;
// How far back the start of a turn is looked for.
const LOOK_BYTES = 256 * 1024 * 1024;
// How long that look may take: with the merge hold's own 90 seconds before it, well inside the host's 120.
const LOOK_MS = 10000;
const { HeldMerges } = require('./toolkit-claude-held-merge-store.cjs');
const { LandingCommands } = require('./toolkit-landing-commands.cjs');

const CARD_TOOL = 'AskUserQuestion';
// Where the merge hold's offer of its card starts, and what the card in it merges.
const OFFER = 'Toolkit\'s merge card is how the user approves this merge';
const OFFERED = /Merges pull request (\d{1,6}) of ([\w.-]+\/[\w.-]+) into its base branch, at commit ([0-9a-f]{40})\./;

// A question card the owner answered: its answers come back. One closed, or one the app answered by itself when its
// time ran out (afkTimeoutMs), shows nobody.
const tapped = row => row.type === 'user' && !row.isSidechain && row.forkedFrom === undefined && Object.keys(row.toolUseResult?.answers ?? {}).length > 0 && row.toolUseResult.afkTimeoutMs === undefined;

// Whether the owner is here: true in a turn a message of theirs opened, or NEAR_MS after one or after a card tap; false
// where neither is so; null when that cannot be told, and 'late' when the time ran out first (`until`, on
// performance.now()'s clock). A row that names nobody decides only where it opened this turn (the oldest with its
// number): the app puts such notes (a CI event, a side-session event) into a controller's running turn many times an
// hour, and each brought the card up with the owner away. A row that names the owner, or a person, counts anywhere in
// this turn, since the app may write an event's row before theirs under the same number, and in the last NEAR_MS.
function ownerHere(file, sessionId, nowMs, until) {
  const { senderOf, turnOpening } = require('./toolkit-message-sender.cjs');
  try {
    const rows = require('./toolkit-transcript-tail.cjs').entriesBack(file, { wanted: /"turnPosition"|"queued_command"|"answers"/, limit: LOOK_BYTES, until });
    let current = null, opener = null;
    for (let next = rows.next(); ; next = rows.next()) {
      if (next.done) return next.value === null ? 'late' : next.value && opener === 'other' ? false : null;
      const row = next.value;
      if (typeof row.sessionId === 'string' && row.sessionId !== sessionId) continue;
      const ago = nowMs - Date.parse(row.timestamp);
      // Written at a time still to come: the clock was put back since, so how long ago anything was cannot be told.
      if (ago < -NEAR_MS) return null;
      const opens = turnOpening(row);
      if (opens) current ??= row.turnPosition.turnIndex;
      const inTurn = opens && row.turnPosition.turnIndex === current;
      const sender = tapped(row) ? 'owner' : senderOf(row);
      if (sender === 'owner' && (inTurn || ago <= NEAR_MS)) return true;
      if (sender === 'person' && (inTurn || ago <= NEAR_MS)) return null;
      if (inTurn) opener = sender;
      else if (opens && opener !== 'other') return null;
      else if (opens && ago > NEAR_MS) return false;
    }
  } catch { return null; }
}

const homeOf = options => options.home ?? (options.registryOptions?.testOnly === true ? options.registryOptions.userHome ?? options.registryOptions.home : undefined);
const nowOf = options => options.nowMs ?? (options.now ? options.now().getTime() : Date.now());
const keptFor = (sessionId, options) => new HeldMerges(require('./toolkit-owed-check-hook.cjs').stateFile(sessionId, { home: homeOf(options) }), nowOf(options));
// In a controller's chat on this computer, 'away' where the owner is known not to be here and 'late' where the time ran
// out before that was known; null anywhere else.
function ownerAway(input, options) {
  if (options.cloud === true || typeof input?.session_id !== 'string' || typeof input.transcript_path !== 'string') return null;
  if (!require('./toolkit-owed-check-hook.cjs').controllersChat(input.session_id, { home: homeOf(options) })) return null;
  const here = ownerHere(input.transcript_path, input.session_id, nowOf(options), Math.min(performance.now() + LOOK_MS, options.deadline ?? Infinity));
  return here === false ? 'away' : here === 'late' ? 'late' : null;
}
const LATE = 'Toolkit: this computer ran out of time checking whether the user is here, so the merge card goes up as it does when they are.';

// The merge's item for the list, its facts read from GitHub in the time that is left, or all of it to fill in, and why it cannot land yet.
function itemOf(card, input, options) {
  const { approve } = require('./toolkit-claude-code-merge-wording.cjs');
  try {
    return require('./toolkit-needs-you-merge-print.cjs').itemFor(card, { cwd: input.cwd, environment: options.environment || process.env, approve, until: options.deadline, ...(options.transport ? { transport: () => options.transport } : {}) });
  } catch { return { item: require('./toolkit-needs-you-merge.cjs').layout(card, { approve }), reasons: [] }; }
}

// What to do with a merge whose card waits; `saved` false means nothing brings it back by itself. One that cannot land yet
// is the controller's to put right, and no item for the owner. The item comes last: what the refusal goes on to say after
// it starts a line of its own.
function waitText(card, saved, input, options) {
  const { repository, pr, sha } = card;
  const { item, reasons } = itemOf(card, input, options);
  const named = `pull request ${pr} of ${repository} at ${sha.slice(0, 7)}`;
  const steps = [`The user is not here to answer a merge card (no message of theirs opened this turn, and none and no card tap came in the last ${NEAR_MS / 60000} minutes), and an open card would hold all other work, so show none now and ask no merge question of your own.`,
    reasons.length ? `This merge, ${named}, cannot land yet: ${reasons.join('; ')}. That is yours to put right, so keep it off the **Needs you:** list and tell the user nothing of it to approve; run it again at the newest green head to get its item.` : `Put this merge, ${named}, on the **Needs you:** list as the item below: fill in every blank, keep it whole each time the list is shown, and give each waiting merge an item of its own.`,
    'Nothing else waits for it: go on with other work and let this turn end.',
    saved ? 'Toolkit names it at the top of the user\'s next turn, and the card goes up then, for the newest green head.' : 'Toolkit could not save it, so run this merge again yourself at the top of the user\'s next turn.',
    'A merge line the user types still counts.'];
  return [steps.join(' '), ...(reasons.length ? [] : [item])].join('\n\n');
}

// PreToolUse, the merge card itself: { deny } with why it waits, { note } where it goes up for want of time, or null.
function cardWaits(input, options, hold) {
  try {
    const card = input.tool_name === CARD_TOOL ? hold().cardOf(input.tool_input) : null;
    const away = card && ownerAway(input, options);
    if (away === 'late') return { note: LATE };
    return away ? { deny: `Toolkit: ${waitText(card, keptFor(input.session_id, options).hold(card), input, options)}` } : null;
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
    const away = end < 0 || start < 0 ? null : ownerAway(input, options);
    if (away !== 'away') return away ? `${reason} ${LATE}` : reason;
    return `${reason.slice(0, start)}${waitText(card, keptFor(input.session_id, options).hold(card), input, options)}\n\n${reason.slice(end + shown.length).replace(/^[.\s]+/, '')}`;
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
// any other turn, and in a chat with none. One whose row does not say who opened it counts, as it does for the card.
function promptContext(input, options) {
  try {
    if (options.cloud === true || typeof input?.session_id !== 'string') return '';
    const store = keptFor(input.session_id, options);
    const { merges, lost } = store.read();
    if (!merges.length && !lost) return '';
    const by = require('./toolkit-claude-waiting-launches.cjs').openedTurn(input)?.by;
    if (!['owner', 'unsure', 'unmarked'].includes(by)) return '';
    if (lost) options.afterAnswer?.push(() => store.restart());
    const named = merges.map(item => `${item.repository}#${item.pr} (then at ${item.sha.slice(0, 7)})`).join('; ');
    return [`Toolkit merges waiting for the user: ${lost ? 'which ones could not be read, so take every merge on your last Needs you list.' : `the merge card for ${named} was held back until the user was here, as they are now.`}`,
      `After any session starts named here and before other work, take each in turn: read its state, newest head and checks. One merged or closed needs nothing. One whose checks are green gets its merge summary, then its merge run at that newest head (${LandingCommands.merge('<n>', '<its full head>')}), which lands it or gives the card to show. One not green is not put to the user until it is: where the Needs you list holds it, set that step aside (step wait), and go on with other work.`,
      'A merge this message already approves needs no card.', ...(by !== 'owner' ? ['If another session or the app sent this message, show no card now.'] : [])].join(' ');
  } catch { return ''; }
}

module.exports = Object.freeze({ NEAR_MS, answered, cardWaits, ownerHere, promptContext, refusalNow });
