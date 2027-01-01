'use strict';

// Says, in a merge's refusal, that the owner's approval of it was lost because the computer ran out of time (Claude
// Code, #1808 row 319), for the governance hook (toolkit-governance-hook.cjs).
//
// The failure it prevents: on a computer at full load the app stopped the message check at its time limit while the
// owner typed `merge 5`, sent the message on, and nothing recorded the approval or told anyone. The merge was then
// refused as if the owner had never typed it. A stopped hook can say nothing itself, but the app writes a
// `hook_cancelled` row in the chat's transcript, with the limit that ran out, so the next step reads it there.
//
// It only adds a sentence to a refusal. What it reads is never an approval: the owner taps the card or types the line
// again. The newest message or tap of theirs about the pull request decides, so one after a lost one says nothing more,
// and an approval the check recorded before it was stopped is not called lost. Time is named only where it is the cause:
// nothing is said in a chat that records no approval, or of a message that would have approved nothing with all the time
// in the world. Accepted gap: the app's row names only
// the limit, not the hook, so another plugin's prompt hook with the same limit reads as this one.

const path = require('node:path');
const fs = require('node:fs');

// The limit hooks.json gives the message check and the merge card check; Toolkit's other hooks on those events have
// other ones.
const LIMIT_MS = 60000;
// An approval counts for a day (toolkit-merge-hold.cjs MAX_AGE_MS), so an older lost one is not worth naming.
const DAY_MS = 24 * 60 * 60 * 1000;
const LOOK_BYTES = 64 * 1024 * 1024;
const LOOK_MS = 5000;
// A merge refused for want of the owner's approval, and the pull request it names (toolkit-merge-hold.cjs).
const CANNOT = /this chat cannot record one/;
const WANTING = /no unused approval|waits for the user's typed merge|needs the user's typed approval|approved .* but this merge names|the user's approval lands it/;
const NAMED = /([\w.-]+\/[\w.-]+)#([1-9]\d{0,5})(?!\d)/;
const CARD = /^Merge ([\w.-]+\/[\w.-]+)#(\d{1,6}) at [0-9a-f]{7}\?$/;

const same = (one, other) => String(one).toLowerCase() === String(other).toLowerCase();
const cutOff = (row, event) => row.type === 'attachment' && row.attachment?.type === 'hook_cancelled' && row.attachment.hookEvent === event && row.attachment.timedOut === true && row.attachment.timeoutMs === LIMIT_MS;
const textOf = content => (typeof content === 'string' ? content : Array.isArray(content) ? content.filter(part => part?.type === 'text').map(part => String(part.text)).join('\n') : '');

// "owner/name" of the GitHub repository a bare number was typed in, or null.
function repositoryOf(cwd) {
  const governance = require('./toolkit-governance-state.cjs');
  try {
    const identity = governance.readIdentity(cwd);
    return identity.valid && identity.remote.host === 'github.com' ? governance.remoteSlug(identity.remote) : null;
  } catch { return null; }
}

// What an owner's row says of the pull request: { how, stops } where it approves it (`stops` picks the rows of a stopped
// check of it from `later`, the rows of its batch written after it, and all of them), { how: null } where a tap on its
// card leaves it open, else null. The message is read as the message check reads it, so a line that check would not have
// recorded is no approval here either.
function saidIn(row, wanted, transcript) {
  const { senderOf } = require('./toolkit-message-sender.cjs');
  const answers = row.type === 'user' ? row.toolUseResult?.answers : null;
  if (answers && typeof answers === 'object') {
    for (const [question, answer] of Object.entries(answers)) {
      const card = CARD.exec(question);
      if (!card || Number(card[2]) !== wanted.pr || !same(card[1], wanted.repository)) continue;
      const call = Array.isArray(row.message?.content) ? row.message.content.find(part => part?.type === 'tool_result')?.tool_use_id : undefined;
      return answer === 'Merge' ? { how: 'tapped Merge on the card for', stops: (later, all) => all.filter(other => call !== undefined && cutOff(other, 'PostToolUse') && other.attachment.toolUseID === call) } : { how: null };
    }
    return null;
  }
  if (!['owner', 'person'].includes(senderOf(row))) return null;
  const sent = require('./toolkit-claude-owner-prompt.cjs').ownerPrompt({ prompt: textOf(row.type === 'attachment' ? row.attachment.prompt : row.message?.content) });
  if (sent.author === 'other') return null;
  const read = require('./toolkit-typed-approval.cjs').mergeLines(sent.words ?? sent.prompt, require('./toolkit-governance-gate.cjs'));
  const found = [...read.found];
  // A line with a list number would have counted only by the list this chat showed before it.
  if (read.numbered.some(item => item.approval?.pr === wanted.pr)) {
    const shown = { ...require('./toolkit-claude-owner-prompt.cjs').shownIn(transcript), before: Date.parse(row.timestamp) };
    found.push(...require('./toolkit-numbered-approval.cjs').answered(read, { shown, here: repositoryOf(row.cwd) }).found);
  }
  const line = found.find(item => item.pr === wanted.pr && same(item.repository ?? repositoryOf(row.cwd), wanted.repository));
  // The app writes a stopped check's row behind its own message's, before the next message's (15 of 15 seen, Dec 2026).
  const own = later => { const next = later.findIndex(other => senderOf(other) !== null); return next < 0 ? later : later.slice(0, next); };
  return line ? { how: 'typed a merge approval for', stops: later => own(later).filter(other => cutOff(other, 'UserPromptSubmit')) } : null;
}

// The owner's newest word on the pull request in the transcript, { how, at, since, lost }, null for none, or 'late'
// where the time ran out before one was found. The rows between two replies are one batch: the app writes a stopped
// check's row after the message's or before the card's, so they are read together. `since` is the earliest its check can
// have recorded it.
function newestWord(file, sessionId, wanted, nowMs, until) {
  const rows = require('./toolkit-transcript-tail.cjs').entriesBack(file, { wanted: /"hook_cancelled"|"turnPosition"|"queued_command"|"answers"|"type":"assistant"/, limit: LOOK_BYTES, until });
  let batch = [];
  const inBatch = () => {
    for (const [index, row] of batch.entries()) {
      const said = saidIn(row, wanted, { transcript_path: file, session_id: sessionId });
      if (!said) continue;
      // The batch is read back from the end, so what was written after the row stands before it.
      const stopped = said.how ? said.stops(batch.slice(0, index).reverse(), batch) : [];
      return { how: said.how, at: row.timestamp, lost: stopped.length > 0, since: Math.min(...[row, ...stopped].map(item => Date.parse(item.timestamp))) - 2 * LIMIT_MS };
    }
    return null;
  };
  for (let next = rows.next(); ; next = rows.next()) {
    if (next.done) return inBatch() ?? (next.value === null ? 'late' : null);
    const row = next.value;
    if (row.isSidechain || row.forkedFrom !== undefined || (typeof row.sessionId === 'string' && row.sessionId !== sessionId)) continue;
    if (row.type !== 'assistant') { batch.push(row); continue; }
    const found = inBatch();
    if (found) return found;
    if (nowMs - Date.parse(row.timestamp) > DAY_MS) return null;
    batch = [];
  }
}

// Whether the merge hold's store has an approval of the pull request from this chat since then, used or not.
function recorded(wanted, sessionId, since, registryOptions) {
  const file = path.join(require('./toolkit-governance-state.cjs').userStateDirectory(registryOptions), require('./toolkit-merge-hold.cjs').APPROVALS_BASENAME);
  let store;
  try { store = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  return [store.approvals, store.spent].flat().some(entry => entry?.pr === wanted.pr && same(entry.repository, wanted.repository) && entry.session === sessionId && Date.parse(entry.at) >= since);
}

// The merge refusal, with what was lost after it; unchanged where nothing was, or where the chat's transcript is plainly not
// there. A look that failed on anything else, a file of Toolkit's own that is gone too, is said.
function withLost(reason, input, options = {}) {
  try {
    const named = typeof reason === 'string' && WANTING.test(reason) && !CANNOT.test(reason) ? NAMED.exec(reason) : null;
    if (!named || options.cloud === true || typeof input?.transcript_path !== 'string' || typeof input.session_id !== 'string') return reason;
    const size = require('./toolkit-message-sender.cjs').logSize(input.transcript_path);
    if (size === null) return reason;
    if (Number.isNaN(size)) throw new Error('the transcript cannot be read');
    const wanted = { repository: named[1], pr: Number(named[2]) };
    const nowMs = options.nowMs ?? (options.now ? options.now().getTime() : Date.now());
    const word = newestWord(input.transcript_path, input.session_id, wanted, nowMs, Math.min(performance.now() + LOOK_MS, options.deadline ?? Infinity));
    if (word === 'late') return `${reason} Toolkit: this computer ran out of time checking whether an approval the user already gave for it was lost.`;
    if (!word?.lost || recorded(wanted, input.session_id, word.since, options.registryOptions || {})) return reason;
    return `${reason} Toolkit: the user ${word.how} ${wanted.repository}#${wanted.pr} (${word.at}), and it was not recorded: this computer ran out of time, and the app stopped Toolkit's check of it after ${LIMIT_MS / 1000} seconds. Nothing is wrong with GitHub or with what they did. Say so in one line when you ask again.`;
  } catch { return `${reason} Toolkit: whether an approval the user already gave for it was lost could not be checked.`; }
}

module.exports = Object.freeze({ LIMIT_MS, withLost });
