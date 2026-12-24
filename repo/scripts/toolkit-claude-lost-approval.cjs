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
// and an approval the check recorded before it was stopped is not called lost. Accepted gap: the app's row names only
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
const WANTING = /no unused approval|waits for the user's typed merge|needs the user's typed approval|approved .* but this merge names|the user's approval lands it/;
const NAMED = /([\w.-]+\/[\w.-]+)#([1-9]\d{0,5})(?!\d)/;
const CARD = /^Merge ([\w.-]+\/[\w.-]+)#(\d{1,6}) at [0-9a-f]{7}\?$/;

const same = (one, other) => String(one).toLowerCase() === String(other).toLowerCase();
const cutOff = (row, event) => row.type === 'attachment' && row.attachment?.type === 'hook_cancelled' && row.attachment.hookEvent === event && row.attachment.timedOut === true && row.attachment.timeoutMs === LIMIT_MS;
const textOf = content => (typeof content === 'string' ? content : Array.isArray(content) ? content.filter(part => part?.type === 'text').map(part => String(part.text)).join('\n') : '');

// "owner/name" of the GitHub repository a bare number was typed in, or null.
function repositoryOf(cwd) {
  try {
    const governance = require('./toolkit-governance-state.cjs');
    const identity = governance.readIdentity(cwd);
    return identity.valid && identity.remote.host === 'github.com' ? governance.remoteSlug(identity.remote) : null;
  } catch { return null; }
}

// What an owner's row says of the pull request: { how, stops } where it approves it (`stops` tells the row of a stopped
// check of it), { how: null } where a tap on its card leaves it open, else null.
function saidIn(row, wanted) {
  const { afterReminders, senderOf } = require('./toolkit-message-sender.cjs');
  const answers = row.type === 'user' ? row.toolUseResult?.answers : null;
  if (answers && typeof answers === 'object') {
    for (const [question, answer] of Object.entries(answers)) {
      const card = CARD.exec(question);
      if (!card || Number(card[2]) !== wanted.pr || !same(card[1], wanted.repository)) continue;
      const call = Array.isArray(row.message?.content) ? row.message.content.find(part => part?.type === 'tool_result')?.tool_use_id : undefined;
      return answer === 'Merge' ? { how: 'tapped Merge on the card for', stops: other => call !== undefined && cutOff(other, 'PostToolUse') && other.attachment.toolUseID === call } : { how: null };
    }
    return null;
  }
  if (!['owner', 'person'].includes(senderOf(row))) return null;
  const text = textOf(row.type === 'attachment' ? row.attachment.prompt : row.message?.content);
  const line = require('./toolkit-typed-approval.cjs').approvalsIn(afterReminders(text) ?? text).find(item => item.pr === wanted.pr);
  const repository = line && (line.repository ?? repositoryOf(row.cwd));
  return line && (!repository || same(repository, wanted.repository)) ? { how: 'typed a merge approval for', stops: other => cutOff(other, 'UserPromptSubmit') } : null;
}

// The owner's newest word on the pull request in the transcript, { how, at, since, lost }, null for none, or 'late'
// where the time ran out before one was found. The rows between two replies are one batch: the app writes a stopped
// check's row after the message's or before the card's, so they are read together. `since` is the earliest its check can
// have recorded it.
function newestWord(file, sessionId, wanted, nowMs, until) {
  const rows = require('./toolkit-transcript-tail.cjs').entriesBack(file, { wanted: /"hook_cancelled"|"turnPosition"|"queued_command"|"answers"|"type":"assistant"/, limit: LOOK_BYTES, until });
  let batch = [];
  const inBatch = () => {
    for (const row of batch) {
      const said = saidIn(row, wanted);
      if (!said) continue;
      const stopped = said.how ? batch.filter(said.stops) : [];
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

// The merge refusal, with what was lost after it; unchanged where nothing was, or where the chat has no transcript.
function withLost(reason, input, options = {}) {
  try {
    const named = typeof reason === 'string' && WANTING.test(reason) ? NAMED.exec(reason) : null;
    if (!named || options.cloud === true || typeof input?.transcript_path !== 'string' || typeof input.session_id !== 'string') return reason;
    const wanted = { repository: named[1], pr: Number(named[2]) };
    const nowMs = options.nowMs ?? (options.now ? options.now().getTime() : Date.now());
    const word = newestWord(input.transcript_path, input.session_id, wanted, nowMs, Math.min(performance.now() + LOOK_MS, options.deadline ?? Infinity));
    if (word === 'late') return `${reason} Toolkit: this computer ran out of time checking whether an approval the user already gave for it was lost.`;
    if (!word?.lost || recorded(wanted, input.session_id, word.since, options.registryOptions || {})) return reason;
    return `${reason} Toolkit: the user ${word.how} ${wanted.repository}#${wanted.pr} (${word.at}), and it was not recorded: this computer ran out of time, and the app stopped Toolkit's check of it after ${LIMIT_MS / 1000} seconds. Nothing is wrong with GitHub or with what they did. Say so in one line when you ask again.`;
  } catch (error) { return error.code === 'ENOENT' ? reason : `${reason} Toolkit: whether an approval the user already gave for it was lost could not be checked.`; }
}

module.exports = Object.freeze({ LIMIT_MS, withLost });
