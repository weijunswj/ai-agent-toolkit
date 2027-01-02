'use strict';

// The reads a turn-end owed check (toolkit-owed-check-hook.cjs) could not finish, as items on its list, each
// with the step that repairs it or does the same by hand.
//
// The failure it prevents: until December 2026 a failed read was one line to the owner, who could do nothing
// about it, while the controller was told nothing unless some other item stopped it (INT-TK421-1733). Read
// late on a full computer, it also read as GitHub failing (INT-TK421-1735).
//
// An item's key is the kind of read, or a live read's cause, never a count, an age or a list of pull requests,
// so a number that moves does not raise it again. `quiet` is how long after a stop that listed it the same key stays
// quiet on its own (toolkit-owed-turn-end.cjs); every stop made for another reason lists it all the same. All
// live GitHub reads that ran out of time are one item, and so are those GitHub answered with an error. `read` (`live` or
// `local`) marks an item as a read that did not finish, so a wait recorded for it covers that read only (#1808 row 449).
// Pure: no file, git or network access.

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
// A live read that failed, and nothing else, stops a turn at most this often.
const LIVE_QUIET_MS = 4 * 60 * 60 * 1000;

const minute = at => `${new Date(at).toISOString().slice(0, 16)}Z`;
const BY_HAND = attention => `Check by hand: \`gh pr list\`, then ${attention}`;
// The step for each kind of local read; `<kind>:<part>` ones share one. `attention` is the runnable command.
const STEPS = Object.freeze({
  cache: ({ attention }) => `Run ${attention} to rebuild it; if this stays, file the fault`,
  takeover: ({ steps }) => `Run ${steps}, which writes it again and lists the steps`,
  'cache-old': ({ attention, refreshLog }) => `Run ${attention}; if this stays, read why the background refresh fails in ${refreshLog}`,
  'programme-file': () => 'Check `.github/toolkit-programme.json` in this checkout with git status and git diff, and restore it',
  settings: ({ show }) => `Count the lanes in use by hand with ${show('--queue')}`,
  'landing-steps': ({ show }) => `Before a start, look whether a pull request just let through still waits for its push, and count it beside ${show('--queue')}; such a note goes by itself within a day`,
  'task-page': ({ show }) => `Read that task with ${show('--issue <n>')} and check its rows by hand`,
  'desktop-files': () => 'Check this chat\'s side sessions with the app\'s session list, and archive the finished ones',
  builder: ({ record }) => `Check with the app's session list whether a builder sits idle on it; if a task owns the pull request, record its builder with ${record}`,
  'side-transcripts': () => 'Read that session\'s last events by its id',
  'gate-sessions': ({ show }) => `Check this chat's gate launches with ${show('--issue <n>')} and record the ones missing`,
  starts: () => 'Check those chats with the app\'s session list, and start the missing ones again',
  transcript: ({ show }) => `Check this chat's gate launches with ${show('--issue <n>')}; \`controller takeover\`, typed in a new chat, works at any time`,
  'owner-line': () => 'Tell the owner yourself, on the Needs you list if it is their step, and file the fault',
  questions: () => 'Keep every question the owner has not answered on the Needs you list by hand, and check that folder can be read and written. A damaged one leaves the list with `question close Q<n> --because "damaged"`, once its question is asked again',
  steps: () => 'Keep every step of the owner\'s that is not done on the Needs you list by hand, and check that folder can be read and written. A damaged one leaves the list with `step close N<n> --because "damaged"`, once its step is named again; one that is too long is named again in fewer words',
  memory: ({ folder }) => `Do the list now, then check that ${folder} can be written: until it can, the same list comes back at each turn the owner opens`,
  unsaved: ({ bind }) => `Ask that build's chat whether all its work is pushed, and to run ${bind} again in its own folder if it never bound there; where the chat is gone, look in its folder with \`git status\` and \`git log HEAD --not --remotes\``,
  crash: ({ attention }) => `Run ${attention} for the findings and check this chat's sessions yourself; if it stays, file the fault`,
});

// What a kind of local read is read through: while that does not work, one that is not listed was not tried, and so has not
// worked. `landing` is the live read of the open pull requests (toolkit-owed-live-reads.cjs), the rest are kinds of their own.
const [CACHE, FILES] = ['read:cache:net', 'read:desktop-files'];
const THROUGH = Object.freeze({
  'task-page': ['landing'], settings: ['landing'], 'cache:lanes': ['landing', CACHE], builder: ['landing', FILES], 'cache:builders': ['landing', FILES, CACHE],
  'desktop-files:rest': [FILES], 'side-transcripts': [FILES], 'cache-old': [CACHE], 'cache:waits': [CACHE], 'cache:agent_uats': [CACHE], 'cache:owner_steps': [CACHE],
});
const throughOf = kind => THROUGH[kind] ?? (kind.startsWith('unsaved:') ? ['read:unsaved'] : []);

// Why a part of the attention cache is not held, in words: its writer's code never reaches the controller.
function heldWhy(code) {
  if (code === 'MALFORMED') return 'the list on this computer is damaged';
  if (!code || code === 'NOT_RECORDED') return 'an older Toolkit wrote it, or it was never read here';
  return 'the last pass could not read it';
}

// Why a gate chat's turn was not recorded (programme-checkpoint.cjs recordError), in words.
const UNSAVED = Object.freeze({
  RETURN_BLOCK_INVALID: 'its return block could not be recorded as written',
  RETURN_ID_REUSED: 'it used a return id that already holds another return',
  QUEUE_FULL: 'more turns waited for GitHub than are kept',
  QUEUE_EXPIRED: 'it waited for GitHub for over seven days',
  QUEUE_ENTRY_INVALID: 'its copy on this computer is damaged',
  QUEUE_SKIPPED: 'it belonged to another task or assignment',
  BINDING_MOVED: 'the checkout now names another repository',
  JOURNAL_MISSING: 'its journal is missing from the evidence store',
  GH_AUTH: 'gh is not signed in',
  GH_FAILED: 'GitHub refused it or gave no answer',
});
const unsavedWhy = ({ code, why }) => `${Object.hasOwn(UNSAVED, String(code)) ? UNSAVED[code] : 'the save failed'}${why ? `: ${why}` : ''}`;

class UnreadReads {
  #local = new Map();
  #live = new Map();
  #info = [];

  // A local read that did not finish. `kind` names its step: a key of STEPS, or `<key>:<part>`.
  add(kind, text) {
    if (!Object.hasOwn(STEPS, kind.split(':')[0])) throw new TypeError(`"${kind}" is no kind of read`);
    this.#local.set(kind, [...(this.#local.get(kind) || []), text]);
  }
  addAll(notes) { for (const { kind, text } of notes || []) this.add(kind, text); }

  // Something a stop made for another reason says, and that stops nothing.
  info(text) { if (text) this.#info.push(text); }
  get notes() { return [...this.#info]; }

  // A live GitHub read (`what`) that failed: { name, cause: 'slow' | 'limit' | 'http' | 'auth' | 'other', why }. Its `name` stays
  // the same whatever it asked for.
  live(what, { name, cause, why }) {
    const entry = this.#live.get(cause) || { what: new Map(), why: [] };
    entry.what.set(name, what);
    if (!entry.why.includes(why)) entry.why.push(why);
    this.#live.set(cause, entry);
  }
  // What one read (`{ items, notes, info, failed }`) could not say, taken in; its items back.
  took({ items = [], notes, info = [], failed }) {
    this.addAll(notes);
    for (const text of info) this.info(text);
    if (failed) this.live(failed.what, failed);
    return items;
  }
  // Whether any live read failed, so what an earlier one listed is not known to be gone.
  get liveFailed() { return this.#live.size > 0; }

  // The items, `given` holding the commands the steps name; `asOf` says how old the last good answer is, `since(name)`
  // since when that read has not finished at the turn ends before this one, and `dry()` since when no live one has, or null (toolkit-owed-turn-end.cjs).
  items({ asOf = '', since = () => null, dry = () => null, ...given }) {
    const items = [], none = dry();
    for (const [cause, { what, why }] of this.#live) {
      const said = `Not checked live: ${[...what].map(([name, text]) => `${text}${since(name) ? ` (not read since ${minute(since(name))})` : ''}`).join('; ')}`;
      const last = `The list here uses the last good answer${asOf ? `, ${asOf} old` : ''}.${none ? ` Nothing was read live here since ${minute(none)}.` : ''}`;
      const text = cause === 'slow' ? `${said}. This computer ran out of time (${why.join('; ')}); that is not a GitHub fault. ${last} ${BY_HAND(given.attention)}`
        : cause === 'limit' ? `${said} (${why.join('; ')}). ${last} It clears by itself, as a rule within the hour (\`gh api rate_limit\` shows when); signing in again does not help`
        : cause === 'auth' ? `${said} (${why.join('; ')}). ${last} Run \`gh auth status\` and try another saved login (\`toolkit env status\` names them); only when none works is signing in the owner's step, for the Needs you list`
          : `${said} (${why.join('; ')}). ${last} ${BY_HAND(given.attention)}`;
      items.push({ key: `live:${cause}`, section: 'reads', read: 'live', of: [...what.keys()], quiet: LIVE_QUIET_MS, text });
    }
    for (const [kind, texts] of this.#local) {
      const key = `read:${kind}`, from = since(key);
      items.push({ key, section: 'reads', read: 'local', through: throughOf(kind), quiet: kind === 'takeover' ? HOUR_MS : DAY_MS, text: `${texts.join('; ')}. ${from ? `Not read since ${minute(from)}. ` : ''}${STEPS[kind.split(':')[0]](given)}` });
    }
    return items;
  }
}

module.exports = Object.freeze({ LIVE_QUIET_MS, UnreadReads, heldWhy, unsavedWhy });
