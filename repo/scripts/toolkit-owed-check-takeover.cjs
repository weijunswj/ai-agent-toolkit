'use strict';

// The open steps of a controller takeover, for the turn-end owed check (toolkit-owed-check-hook.cjs) and the note after a
// compaction (toolkit-keep-this.cjs): which chat took over, and what it still owes.
//
// The failure it prevents (24 December 2026): a chat took over, started new gate chats at once, and ended its turns with most
// of the takeover undone and nothing said. Only the chat that took over is told to settle the steps: a claim it ran itself,
// under the name that holds the parent now. A chat that was replaced, one that only passes messages on and an ordinary chat
// are told nothing.
//
// Pure: no file, git or network access. `stored` is what this computer keeps of the parent's takeover
// (programme-attention-cache.cjs readTakeover), written by the claim, by each mark and by every refresh.

const path = require('node:path');

const SCRIPTS = path.join(__dirname, '..', '..', 'skills', 'github-program-reconciler', 'scripts');
const ID = 'takesteps';
// A claim's own words that it landed, with the name and the epoch (programme-takeover.cjs doneLine and stopped).
const LANDED = /Takeover claimed, not done yet: (\S+) holds #\d+ at epoch (\d+)|The claim of #\d+ landed: (\S+) took epoch (\d+)/;
// A failed call that may have written first: the claim says so itself, or the host ended the command. Real Claude Code
// transcripts hold a command that ran past its time as a failed result that opens "Exit code 143\nCommand timed out after 10m 0s".
const CUT_OFF = /The claim of #\d+ may have landed\b|^\s*(?:Error: )?Exit code (?:130|137|143)\b|\bCommand timed out after \d|\binterrupted by user\b/i;
// A refusal's own words, `CODE_WORDS: ...` or that code as JSON: nothing was claimed.
const REFUSED = /\b[A-Z]+(?:_[A-Z]+)+: |"code": ?"[A-Z_]+"/;
// How long after a claim with no answer a list kept under another name can still be older than it: the command may outlive the
// call the host ended, and go on in the background.
const SETTLES_MS = 30 * 60 * 1000;

const valueOf = (words, flag) => {
  const at = words.findIndex(word => word === flag || word.startsWith(`${flag}=`));
  return at < 0 ? null : words[at] === flag ? words[at + 1] ?? null : words[at].slice(flag.length + 1);
};
const isName = value => typeof value === 'string' && value !== '' && !/[$`<>]/.test(value);

// The claim one programme.cjs run made, { session, epoch, at, landed }, or null for a run that made none: `words` are its
// arguments, `text` its result as the host kept it (undefined for none yet), `failed` whether the host marked it as failed. `landed` is true where
// the claim says so, null where nothing says whether it did (cut off, still running, or its answer sent elsewhere), and false for a
// refusal whose exit code was lost, such as behind a pipe. `packs` holds the relay packs this chat was given: a claim one of
// them orders is the claim of the controller that wrote it, never this chat's.
function claimOf(words, { text, failed, at, packs = [] }) {
  if (words[0] !== 'takeover' || !words.includes('--apply')) return null;
  const said = LANDED.exec(text || '');
  const unsure = text === undefined || CUT_OFF.test(text) || (!failed && !REFUSED.test(text));
  if (failed && !said && !unsure) return null;
  const named = valueOf(words, '--session');
  const session = said ? said[1] ?? said[3] : isName(named) ? named : null;
  if (session && packs.some(pack => pack.split(/[^A-Za-z0-9._-]+/).includes(session))) return null;
  return { session, epoch: said ? Number(said[2] ?? said[4]) : null, at, landed: said ? true : unsure ? null : false };
}

// What a chat that ran `claims` is told, from `stored`: { state, epoch, open }. `state` is 'open' where its own takeover has
// steps left, 'unknown' where its claim may stand and this computer does not know the steps, 'damaged' where the kept list
// cannot be read, and 'none' otherwise.
function owedBy(claims, stored) {
  const none = { state: 'none', epoch: null, open: [] };
  const { sessionHash } = require(path.join(SCRIPTS, 'programme-checkpoint.cjs'));
  if (stored && !stored.damaged && claims.some(claim => claim.session && sessionHash(claim.session) === stored.holder)) {
    return stored.open.length ? { state: 'open', epoch: stored.epoch, open: stored.open } : none;
  }
  const last = claims.findLast(claim => claim.landed !== false);
  if (!last) return none;
  if (stored?.damaged) return { ...none, state: 'damaged' };
  // Another name holds what is kept here. It replaced this claim, or the list is older than the claim and says nothing of it.
  const newer = stored && (last.landed ? stored.epoch >= last.epoch : Date.parse(stored.at) >= last.at + SETTLES_MS);
  return newer ? none : { ...none, state: 'unknown' };
}

// The one item of a turn end, or none. Its key changes with every mark, so the check stops again while a step is left;
// `held` is how many starts of new work the list leaves out meanwhile.
function items({ state, epoch, open }, held = 0) {
  const left = held ? ` ${held} other ${held === 1 ? 'entry that starts' : 'entries that start'} new work ${held === 1 ? 'is' : 'are'} left out until then.` : '';
  if (state === 'open') return [{ key: `${ID}:${epoch}:${open.join(',')}`, section: ID, daily: false, text: `takeover claimed at epoch ${epoch}, not done yet: open, in this order: ${open.join(', ')}.${left}` }];
  if (state === 'unknown') return [{ key: `${ID}:unknown`, section: ID, daily: false, text: 'this chat ran a takeover, and which of its steps are open is not known here (its command may have been cut off)' }];
  return [];
}
const step = command => `List them with ${command('takeover-steps')}, settle each in that order, and mark them with ${command('takeover-steps --done <ids> --controller --session <your writer name>')}, or a step you will not do with --skip <ids> --reason "<why>" in place of --done: no wait answers this entry. New plans and builds start after the last mark; reviews, fix rounds and landings go on now.`;

// The line of the note after a compaction, or null: the steps in the chat that owes them, else, for a chat the owner
// started, the one fact.
function keptLine(claims, stored, ownerChat, command) {
  const owed = owedBy(claims, stored);
  if (owed.state === 'open') return `- This chat took over as controller (epoch ${owed.epoch}) and is not done: open steps ${owed.open.join(', ')}. Settle them in that order before any new plan or build: ${command}.`;
  if (owed.state !== 'none') return `- This chat ran a takeover, and which of its steps are open is not known here: run ${command}.`;
  return stored?.open?.length && ownerChat() ? `- The controller takeover at epoch ${stored.epoch} is not done (open: ${stored.open.join(', ')}); the chat that claimed it settles that.` : null;
}

module.exports = Object.freeze({ ID, claimOf, items, keptLine, owedBy, step });
