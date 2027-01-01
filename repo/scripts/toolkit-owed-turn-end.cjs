'use strict';

// Whether a controller's turn end stops, from what is owed, what this chat was already told and what its
// transcript shows it did since (toolkit-owed-check-hook.cjs builds the list and the words; INT-TK421-1733,
// -1735). Two owners:
//
// - ChatMemory: the one memory file of a chat. A run's memory is written beside it, under a name of its own,
//   before the answer is printed and takes its place after, so a run the host cuts off leaves the memory as it
//   was and nothing it would have listed counts as told.
// - TurnEnd: the decision. The first pass of a turn end stops for an entry this chat was not told of, for one
//   unanswered a day, and for entries an hour limit held back. After a stop the check runs again: it stops once
//   more for a new entry, for a reply that breaks the format, and for entries the stop first listed that were
//   passed over (still owed, no wait recorded, and no acting call since).
//
// The failure it prevents: 34 of the 50 stops whose new entries nothing was done about, in one controller
// repository over 7 days of December 2026, were answered with a bare "." and no call.
//
// Limits: STOPS_PER_TURN stops in one turn, counted by their place in the transcript so that neither a memory
// that cannot be saved nor a clock that moves back ever loops; one stop for passed-over entries per RETURN_GAP_MS;
// each entry sent back once a day. Without a memory that can be saved, or that holds the last stop (`mark`), one
// stop per turn the owner opened. Without a transcript, none after the first.
//
// An item: { key, section, text } and any of
//   daily   stops again a day after the last stop while it is owed;
//   every   stops at every turn end (unanswered for a day or more);
//   again   stops again this long after the last stop that listed anything, which listed it too;
//   quiet   a read that did not finish: told again only this long after the last stop that listed it;
//   read    the same, `live` from GitHub or `local`: a wait recorded for it covers that read only (#1808 row 449);
//   of      the names of the reads it tells of, itself with none given, and `through` the ones a local read needs first;
//   live    read live from GitHub, so a failed or skipped read does not mean it is gone;
//   fact    the same thing under two names: `<code>:<number>`, shared by a live item and the cached finding
//           that restates it, so the list going from one to the other is nothing new;
//   stands  what a wait recorded for it answers: the wait holds for every later item that says the same, and ends at the first
//           turn end whose live read finds none;
//   session the session a result is of, and `reportedAt` when that session last reported something (a return, a
//           verdict, a question): what `wait --check` holds back, and what ends it early.
// Entries are remembered by hash only; the starts the prompt hook names at the owner's next message (`starts`, the
// caller's part) are fixed words with task and pull request numbers.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
// The owner's limit on stops for passed-over entries: at most one per chat in this long.
const RETURN_GAP_MS = HOUR_MS;
// The most stops in one turn, the first included.
const STOPS_PER_TURN = 3;
// After a live read ran out of time, or the host cut a check off, no live read for this long.
const REST_MS = 15 * 60 * 1000;
// Entries remembered as told once, per chat, at most.
const TOLD_LIMIT = 500;
// The longest time to a session's next check; a check that came due is remembered this long too.
const CHECK_MAX_HOURS = 24;

// A session's result or message that arrives while the controller works on a stop waits for the next turn end.
const ARRIVALS = new Set(['result', 'message', 'ready', 'newhead']);
// Told once, never sent back.
const TOLD_ONCE = new Set(['waitmiss', 'declined', 'freed']);
// Settled by a numbered Needs-you item in the reply, and leaving the list once told, so never read again.
const OWNERS = new Set(['owner', 'ownerack', 'refused']);
const LEAVES_ONCE_TOLD = new Set(['refused']);
// Listed in one stop and in none after it.
const LISTED_ONCE = new Set(['refused', 'declined', 'freed', 'newhead', 'deadreview', 'spare']);
// Answered on the parent itself (ack or dispose, or a takeover step marked done or skipped), never by a wait kept here.
const ANSWERED = new Set(['findings', 'close', 'takesteps']);
// The findings a live read restates: after a stop nothing is read live, so a cached one this chat was not told
// of may be one the live read just found settled, and is left out.
const RESTATED = new Set(['LAND_DUE', 'TRAIN_BOARD_DUE', 'PR_HEAD_MOVED', 'UNBLOCKED']);

const hashOf = key => crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);
const REF_LENGTH = 6;
const namesOf = item => item.of ?? [item.key];
const refOf = item => hashOf(item.key).slice(0, REF_LENGTH);
const factHash = (form, fact) => hashOf(`${form}:${fact}`);
const isTime = value => Number.isSafeInteger(value) && value > 0;
const times = (value, keep = () => true) => new Map(Object.entries(value && typeof value === 'object' && !Array.isArray(value) ? value : {}).filter(([, at]) => isTime(at) && keep(at)));
const hashes = value => (Array.isArray(value) ? value.filter(entry => typeof entry === 'string') : []);
const isCount = value => Number.isSafeInteger(value) && value >= 0;
// A turn's name in a chat's memory: its turn number and its opening row's time, as written there.
const turnName = turn => (turn ? `${turn.index}:${turn.at}` : null);
const UNSAVED = 'Not saved: the owed check\'s memory file could not be written. Check its folder can be written, then run the command again.';
const waitable = item => !OWNERS.has(item.section) && !ANSWERED.has(item.section) && !TOLD_ONCE.has(item.section);

// Another check of this chat, or a virus scan, can hold the file for a moment on Windows: `work` is tried again
// for up to about a second: at full CPU a sixth of a second was too short for 5 of 6,400 saves (17 Dec 2026).
// `left` is the tries left, for a caller that shares them between files.
const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY']);
function patiently(work, left = { tries: 25 }) {
  for (;;) {
    try { return work(); } catch (error) {
      left.tries -= 1;
      if (left.tries <= 0 || !BUSY.has(error.code)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40);
    }
  }
}

// How long an update waits for another program's: each holds the file for milliseconds, longer at full CPU.
const LOCK_WAIT_MS = 5000;

class ChatMemory {
  #file;
  #schema;
  // The value written beside the file, waiting to take its place.
  #beside = null;
  constructor(file, schema) { this.#file = file; this.#schema = schema; }
  get folder() { return path.dirname(this.#file); }
  // Whether this chat has a memory, one that cannot be read included.
  get kept() { return fs.existsSync(this.#file); }
  read() {
    try {
      const value = JSON.parse(patiently(() => fs.readFileSync(this.#file, 'utf8')));
      return value && value.schema === this.#schema ? value : null;
    } catch { return null; }
  }
  // Writes `value` beside the file and says whether it can take its place.
  prepare(value) {
    this.#beside = `${this.#file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
      fs.mkdirSync(this.folder, { recursive: true });
      fs.writeFileSync(this.#beside, `${JSON.stringify({ schema: this.#schema, ...value })}\n`, { flag: 'wx', mode: 0o600 });
      if (!this.#replaceable()) throw new Error('the memory file cannot be replaced');
      return true;
    } catch {
      this.#drop();
      return false;
    }
  }
  // Whether the file can be replaced, tried on the file itself: renaming it to its own name changes nothing and
  // fails where a program holds it.
  #replaceable() {
    const found = fs.statSync(this.#file, { throwIfNoEntry: false });
    if (!found) return true;
    if (!found.isFile()) return false;
    fs.accessSync(this.#file, fs.constants.W_OK);
    patiently(() => fs.renameSync(this.#file, this.#file));
    return true;
  }
  // The prepared value takes the file's place. A failure here shows at the next pass: the memory then does not
  // hold the stop the transcript shows (TurnEnd, `mark`).
  commit() {
    try { patiently(() => fs.renameSync(this.#beside, this.#file)); return true; } catch { this.#drop(); return false; }
  }
  #drop() { try { fs.rmSync(this.#beside, { force: true }); } catch { /* removed with the old stamps (toolkit-owed-check-hook.cjs pruneOld) */ } }
  write(value) { return this.prepare(value) && this.commit(); }
  // Reads, changes and writes with no other update in between: two programs that each read the same memory and wrote it
  // back lost one's change, and both said saved (PR 2327 G2 L1). `change(stored, lost)` gets what is kept, null where
  // nothing is or (`lost`) where it cannot be read, and returns what to keep, or undefined to leave it. Whether it was
  // saved: false too where the lock was not got within `waitMs`.
  update(change, waitMs = LOCK_WAIT_MS) {
    const lock = this.#lock(waitMs);
    if (!lock) return false;
    try {
      const stored = this.read();
      const value = change(stored, !stored && this.kept);
      if (value === undefined || !this.prepare(value)) return false;
      // Asked last: a lock held over a long sleep may be another program's by now, which has written since.
      if (lock.owns()) return this.commit();
      this.#drop();
      return false;
    } finally { lock.release(); }
  }
  #lock(waitMs) {
    const { takeLock } = require('../../skills/github-program-reconciler/scripts/programme-lock.cjs');
    for (const until = performance.now() + waitMs; ;) {
      try {
        const lock = takeLock(`${this.#file}.lock`);
        if (lock) return lock;
      } catch (error) { if (!BUSY.has(error.code)) return null; }
      if (performance.now() >= until) return null;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
}

class TurnEnd {
  #memory;
  #nowMs;
  #after;
  #transcript;
  #known;
  #live;
  #seen;
  #fresh;
  #left;
  #passed;
  #waits;
  #checks;
  #reads;
  #told;

  // `memory`: the chat's memory as read, or null. `transcript`: { turns, stops, kills, acted } of the owed
  // check's scan, or null when it could not be read. `afterStop`: the host says this turn end follows a stop.
  constructor({ memory, nowMs, transcript, afterStop = false }) {
    const value = memory || {};
    this.#memory = value;
    this.#nowMs = nowMs;
    this.#after = afterStop;
    this.#transcript = transcript;
    const past = at => at <= nowMs;
    const today = at => past(at) && nowMs - at < DAY_MS;
    this.#known = new Set(hashes(value.keys));
    this.#live = new Set(hashes(value.live));
    this.#seen = times(value.seen, today);
    this.#fresh = afterStop && value.fresh && typeof value.fresh === 'object' ? value.fresh : {};
    this.#left = new Set(hashes(value.left));
    this.#passed = times(value.passed, today);
    // A wait on a read that did not finish is over once that read was listed again.
    this.#waits = new Map(Object.entries(value.waits && typeof value.waits === 'object' ? value.waits : {}).filter(([hash, wait]) => isTime(wait?.at) && today(wait.at) && !(this.#seen.get(hash) > wait.at)));
    this.#reads = new Map(Object.entries(value.reads && typeof value.reads === 'object' ? value.reads : {}).filter(([, read]) => isTime(read?.at) && past(read.at)));
    this.#checks = new Map(Object.entries(value.checks && typeof value.checks === 'object' ? value.checks : {}).filter(([, check]) => isTime(check?.at) && past(check.at)
      && isTime(check.until) && check.until - check.at <= CHECK_MAX_HOURS * HOUR_MS && nowMs - check.until < DAY_MS));
    this.#told = hashes(value.told);
  }

  // The stops of the turn now ending, by the host's own rows after the one that opened it.
  get #stops() { return this.#transcript?.stops?.[this.#transcript.turns.length] || 0; }

  // Whether the memory lacks the last stop the transcript shows, so a save after it failed. Every pass marks its
  // turn and that turn's stops before it, whichever hook stops then. A memory with no mark, one of a turn the
  // transcript no longer holds, or one whose last check the host cut off proves nothing at a first pass.
  get behind() {
    const { turns = [], stops = [] } = this.#transcript || {};
    const { mark } = this.#memory;
    if (this.#after) return !(mark && mark.turn === turnName(turns.at(-1)) && mark.stops >= this.#stops - 1);
    if (this.cutOff) return false;
    const last = stops.findLastIndex(count => count > 0);
    const marked = turns.findIndex(turn => turnName(turn) === mark?.turn) + 1;
    return marked > 0 && last > 0 && (marked < last || (marked === last && mark.stops < stops[last] - 1));
  }

  // Whether the host cut off the last check of this chat: it ended a Stop hook on its time limit after this
  // check last finished here, within the last two turns. The row does not say which Stop hook it was; a check that
  // finished beside it left its own time.
  get cutOff() {
    if (this.#after) return false;
    const { kills = [], turns = [] } = this.#transcript || {};
    const checked = this.#memory.checked_at;
    if (!turns.length && !isTime(checked)) return false;
    // A time ahead of the clock was written before the clock moved back, and says nothing.
    const finished = isTime(checked) && checked <= this.#nowMs ? checked : -Infinity;
    return kills.some(kill => kill.turn >= Math.min(turns.length, Math.max(1, turns.length - 1)) && kill.at - kill.ms > finished);
  }

  // Why no live read starts at this turn end: { after } for the pass after a stop, { why } for a rest, or null.
  get noLive() {
    if (this.#after) return { after: true };
    if (this.cutOff) return { why: 'the host cut the last check off at its time limit' };
    const until = this.#memory.slow_until;
    return isTime(until) && this.#nowMs < until && until - this.#nowMs <= REST_MS
      ? { why: `a live read ran out of time less than ${REST_MS / 60000} minutes ago, so none was started` } : null;
  }

  // Whether a session marked as still at work (`wait --check`) has reached its next check time, so its last result
  // is listed again however long ago that turn ended.
  checkDue(session) { return (this.#checks.get(hashOf(session))?.until ?? Infinity) <= this.#nowMs; }

  // The mark that holds a session's result back: until its check time, or until the session reports something
  // after the mark was made.
  #inProgress(item) {
    const check = item.session ? this.#checks.get(hashOf(item.session)) : null;
    return check && this.#nowMs < check.until && !(item.reportedAt > check.at) ? check : null;
  }

  // Since when the read `name` has not finished at the turn ends before this one, and since when no live one has: the first
  // that failed after the last that worked. Null where none did.
  unreadSince(name) { return this.#reads.get(hashOf(name))?.at ?? null; }
  get drySince() {
    const failed = [...this.#reads.values()].filter(entry => entry.read === 'live' && !(entry.at <= this.#liveAt)).map(entry => entry.at);
    return failed.length ? Math.min(...failed) : null;
  }
  // When a live read last worked, before this turn end.
  get #liveAt() { return isTime(this.#memory.live_at) && this.#memory.live_at <= this.#nowMs ? this.#memory.live_at : null; }

  // The items still to judge: not one already told once, nor one with a wait recorded. `waiting` names what the
  // recorded waits held back.
  open(items) {
    const waiting = [];
    const open = items.filter(item => {
      const hash = hashOf(item.key);
      if (this.#after && !item.live && RESTATED.has(String(item.fact || '').split(':')[0]) && this.#isNew(item)) return false;
      if (LISTED_ONCE.has(item.section) && this.#told.includes(hash)) return false;
      const check = this.#inProgress(item);
      if (check) {
        waiting.push(`${item.text} (still at work, next check ${new Date(check.until).toISOString().slice(0, 16)}Z: ${String(check.reason)})`);
        return false;
      }
      const wait = this.#waits.get(hash) || (item.fact && !item.live ? [...this.#waits.values()].find(entry => entry.fact === factHash('live', item.fact)) : null) || (item.stands ? [...this.#waits.values()].find(entry => entry.stands === hashOf(item.stands)) : null);
      // One that names no read, as an older memory holds it, covers none.
      if (!wait || (item.read && !namesOf(item).every(name => wait.of?.includes(hashOf(name)))) || (item.quiet && this.#nowMs - (this.#seen.get(hash) ?? wait.at) >= item.quiet)) return true;
      waiting.push(`${item.text} (wait recorded: ${String(wait.reason)})`);
      return false;
    });
    return { items: open, waiting };
  }

  // Of `items`, those still to judge that this chat was not told of (toolkit-claude-session-waiter.cjs).
  untold(items) { return this.open(items).items.filter(item => this.#isNew(item)); }

  #isNew(item) {
    const hash = hashOf(item.key);
    if (item.quiet) return !this.#seen.has(hash) || this.#nowMs - this.#seen.get(hash) >= item.quiet;
    if (this.#known.has(hash)) return false;
    if (!item.fact) return true;
    const live = this.#known.has(factHash('live', item.fact));
    return item.live ? live || !this.#known.has(factHash('cache', item.fact)) : !live;
  }

  get #stoppedAt() { return isTime(this.#memory.stopped_at) && this.#memory.stopped_at <= this.#nowMs ? this.#memory.stopped_at : this.#nowMs; }
  get #mayReturn() { return !isTime(this.#memory.passed_at) || this.#memory.passed_at > this.#nowMs || this.#nowMs - this.#memory.passed_at >= RETURN_GAP_MS; }

  // The entries first listed in this turn's stops that were passed over: { items, refs }, the refs of those this
  // pass cannot read again (a live read, or one that leaves the list once told).
  #passedOver(items, needsYou) {
    const acted = this.#transcript.acted;
    const owed = new Map(items.map(item => [hashOf(item.key), item]));
    const found = { items: [], refs: [], hashes: [] };
    for (const [hash, entry] of Object.entries(this.#fresh)) {
      const item = owed.get(hash);
      if (!isCount(entry?.stop) || entry.stop <= acted || this.#passed.has(hash) || this.#waits.has(hash) || (entry.owner && needsYou)) continue;
      if (!item && !entry.kept) continue;
      if (item) found.items.push(item); else found.refs.push(hash.slice(0, REF_LENGTH));
      found.hashes.push(hash);
    }
    return found;
  }

  // The decision on `items`, with `format` a fault in the reply, `needsYou` whether the reply holds a numbered
  // Needs-you list and `saved` whether the memory can be saved:
  // { stop, list, passed, refs, left }. `list` is false for a stop that is only about the reply.
  decide(items, { format = false, needsYou = false, saved = true } = {}) {
    const none = { stop: false, list: false, passed: [], refs: [], left: [] };
    if (!this.#after) {
      const added = items.some(item => this.#isNew(item));
      const held = items.filter(item => this.#left.has(hashOf(item.key)));
      const due = held.length > 0 && this.#mayReturn;
      const daily = !added && items.some(item => item.daily) && this.#nowMs - this.#stoppedAt >= DAY_MS;
      const again = items.some(item => item.again && this.#nowMs - this.#stoppedAt >= item.again);
      const list = added || daily || due || again || items.some(item => item.every);
      const opening = this.#transcript?.turns?.at(-1);
      if (!list || (!saved && !(opening?.owner && !this.#stops))) return { ...none, stop: format };
      return { ...none, stop: true, list, passed: due ? held.map(item => hashOf(item.key)) : [] };
    }
    const stops = this.#stops;
    if (!saved || !stops) return none;
    const added = items.some(item => !item.quiet && !ARRIVALS.has(item.section) && this.#isNew(item));
    const over = this.#passedOver(items, needsYou);
    if (stops >= STOPS_PER_TURN) return { ...none, left: over.hashes };
    const back = over.hashes.length > 0 && this.#mayReturn;
    if (!added && !back && !format) return { ...none, left: over.hashes };
    const list = added || back;
    return { stop: true, list, passed: list ? over.hashes : [], refs: list ? over.refs : [], left: list ? [] : over.hashes };
  }

  // The reads not finished and the waits, after a pass over `all` its items. Each read keeps the time it first failed until it
  // works itself: a live one by its name in `worked`, a local one once it is gone from a pass that tried them (`whole`) and what
  // it is read through worked. The pass after a stop ends none. The failure it prevents: one look by hand hid 18 hours of time-outs.
  #readsAfter(all, { worked, whole }) {
    const failing = new Map(all.filter(item => item.read).flatMap(item => namesOf(item).map(name => [hashOf(name), { at: this.#nowMs, read: item.read, ...(item.through ? { through: item.through } : {}) }])));
    const live = new Set([...worked].map(hashOf));
    const standing = new Set(all.filter(item => item.stands).map(item => hashOf(item.stands)));
    const stood = name => (name.startsWith('read:') ? !failing.has(hashOf(name)) : live.has(hashOf(name)));
    const over = (hash, { read, through = [] }) => !this.#after && !failing.has(hash) && (read === 'live' ? live.has(hash) : whole && through.every(stood));
    const reads = new Map([...failing, ...[...this.#reads].filter(([hash, entry]) => !over(hash, entry))]);
    const waits = new Map([...this.#waits].map(([hash, wait]) => [hash, wait.of ? { ...wait, of: wait.of.filter(name => reads.has(name)) } : wait]).filter(([, wait]) => wait.of?.length !== 0 && (!wait.stands || this.#after || !live.has(hashOf('landing')) || standing.has(wait.stands))));
    return { reads, waits };
  }

  // The memory after `decision` on `items`: told is what a stop listed. `liveFailed` keeps what an earlier live
  // read listed, `slow` starts the rest from live reads, `finishedAt` is when this check ended. `all`, `worked` and `whole`: #readsAfter. The caller adds its own parts.
  after(decision, items, { liveFailed = false, slow = false, finishedAt = this.#nowMs, all = items, worked = new Set(), whole = false } = {}) {
    const now = this.#nowMs;
    const { reads, waits } = this.#readsAfter(all, { worked, whole });
    const listed = decision.stop && decision.list;
    const told = items.filter(item => !item.quiet && (listed || !this.#isNew(item)));
    const keys = new Set(told.flatMap(item => [hashOf(item.key), ...(item.fact ? [factHash(item.live ? 'live' : 'cache', item.fact)] : [])]));
    const live = new Set(told.filter(item => item.live).flatMap(item => [hashOf(item.key), ...(item.fact ? [factHash('live', item.fact)] : [])]));
    const waited = new Set([...this.#waits].flatMap(([hash, wait]) => [hash, wait.fact]));
    if (liveFailed || this.#after) for (const hash of this.#live) if (this.#known.has(hash) && !waited.has(hash)) { keys.add(hash); live.add(hash); }
    const seen = new Map(this.#seen);
    if (decision.stop) for (const item of items) if (item.quiet) seen.set(hashOf(item.key), now);
    const fresh = decision.stop ? { ...this.#fresh } : {};
    if (listed) {
      for (const item of items) {
        const hash = hashOf(item.key);
        // A live read that failed never sends a reply back.
        if (fresh[hash] || !this.#isNew(item) || TOLD_ONCE.has(item.section) || (item.quiet && item.quiet < DAY_MS)) continue;
        fresh[hash] = { stop: this.#stops + 1, ...(item.live || LEAVES_ONCE_TOLD.has(item.section) ? { kept: true } : {}), ...(OWNERS.has(item.section) ? { owner: true } : {}) };
      }
    }
    const passed = new Map(this.#passed);
    for (const hash of decision.passed) passed.set(hash, now);
    const present = new Set(items.map(item => hashOf(item.key)));
    const kept = listed ? [] : [...this.#left].filter(hash => present.has(hash) || live.has(hash));
    const left = [...new Set([...kept, ...decision.left])];
    const refused = listed ? items.filter(item => LISTED_ONCE.has(item.section)).map(item => hashOf(item.key)) : [];
    const past = this.#memory;
    const rest = slow ? now + REST_MS : isTime(past.slow_until) && past.slow_until > now ? past.slow_until : null;
    return {
      ...(this.#transcript ? { mark: { turn: turnName(this.#transcript.turns.at(-1)), stops: this.#stops } } : {}),
      keys: [...keys].sort(), stopped_at: listed ? now : this.#stoppedAt, checked_at: finishedAt,
      ...(live.size ? { live: [...live].sort() } : {}),
      ...(seen.size ? { seen: Object.fromEntries(seen) } : {}),
      ...(Object.keys(fresh).length ? { fresh } : {}),
      ...(left.length ? { left } : {}),
      ...(passed.size ? { passed: Object.fromEntries(passed) } : {}),
      ...(decision.passed.length ? { passed_at: now } : isTime(past.passed_at) ? { passed_at: past.passed_at } : {}),
      ...(waits.size ? { waits: Object.fromEntries(waits) } : {}),
      ...(reads.size ? { reads: Object.fromEntries(reads) } : {}),
      ...(worked.size ? { live_at: now } : this.#liveAt ? { live_at: this.#liveAt } : {}),
      ...(this.#checks.size ? { checks: Object.fromEntries(this.#checks) } : {}),
      // What `wait` may name: the entries of the last stop, each with the fact a live one shares and its session.
      waitable: listed ? Object.fromEntries(items.filter(waitable).map(item => [hashOf(item.key), { ...(item.fact && item.live ? { fact: factHash('live', item.fact) } : {}), ...(item.session ? { session: hashOf(item.session) } : {}), ...(item.stands ? { stands: hashOf(item.stands) } : {}), ...(item.read ? { of: namesOf(item).map(hashOf), hours: (item.quiet ?? DAY_MS) / HOUR_MS } : {}) }])) : past.waitable || {},
      ...(rest ? { slow_until: rest } : {}),
      ...(past.crash ? { crash: past.crash } : {}),
      ...(this.#told.length || refused.length ? { told: [...this.#told, ...refused].slice(-TOLD_LIMIT) } : {}),
    };
  }

  // `wait <ref>... | all --because "<reason>" [--check <hours>h] [--session <id>]`: records why listed entries wait,
  // for a day or until they change; one on a read that did not finish covers that read only. With `--check`, marks the sessions whose results are named as still at work (a
  // builder whose tests or CI run, or one parked on purpose): their later turns stay off the list until that time,
  // unless one reports something. The failure it prevents: a wait on one turn's result ended at the session's next
  // turn, so a working builder came back at every turn end (14 Dec 2026).
  // `memory(id)` gives the memory of the chat an explicit `--session` id names or, given null, the chat's own; null when it knows
  // no such session (`refusal` then says why). Returns the exit code: 0 saved, 1 nothing saved.
  static command(args, { memory, refusal, nowMs, stdout, stderr }) {
    const flag = name => { const at = args.indexOf(name); return at < 0 ? undefined : args[at + 1] ?? ''; };
    const reason = flag('--because');
    const session = flag('--session');
    const check = flag('--check');
    const flags = ['--because', '--check', '--session'];
    const refs = args.filter((word, index) => !word.startsWith('--') && !flags.includes(args[index - 1]));
    const fail = text => { stderr.write(`${text}\n`); return 1; };
    if (!refs.length || args.some(word => word.startsWith('--') && !flags.includes(word))) return fail('Usage: toolkit-owed-check-hook.cjs wait <ref>... | all --because "<reason>" [--check <hours>h] [--session <session id>]');
    const why = String(reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!why) return fail('Not saved: say why with --because "<reason>".');
    const hours = check === undefined ? null : Number(/^(\d{1,2})h?$/.exec(check)?.[1] ?? NaN);
    if (hours !== null && !(hours >= 1 && hours <= CHECK_MAX_HOURS)) return fail(`Not saved: --check takes the hours until the next check, 1h to ${CHECK_MAX_HOURS}h.`);
    const store = memory(session ? session : null);
    if (!store) return fail(refusal.trim());
    const previous = store.read();
    const listed = Object.entries(previous?.waitable || {});
    if (!listed.length) return fail('Not saved: the last owed check listed nothing that can wait. Findings take ack or dispose, and an owner step goes on the Needs you list.');
    const chosen = new Map();
    for (const ref of refs) {
      const found = ref === 'all' ? listed : listed.filter(([hash]) => /^[0-9a-f]{4,16}$/.test(ref) && hash.startsWith(ref));
      if (!found.length || (ref !== 'all' && found.length > 1)) return fail(`Not saved: ${ref} names ${found.length ? 'more than one entry' : 'no entry'} of the last owed check that can wait (findings take ack or dispose, and an owner step goes on the Needs you list).`);
      for (const [hash, entry] of found) chosen.set(hash, entry);
    }
    if (hours !== null) {
      const sessions = [...chosen.values()].map(entry => entry?.session);
      if (!sessions.every(Boolean)) return fail('Not saved: --check marks a session still at work, so it takes refs of session results only. Record any other entry without it.');
      const until = nowMs + hours * HOUR_MS;
      if (!store.update(now => ({ ...(now || previous), checks: { ...((now || previous).checks || {}), ...Object.fromEntries(sessions.map(hash => [hash, { at: nowMs, until, reason: why }])) } }))) return fail(UNSAVED);
      stdout.write(`Saved: ${sessions.length} ${sessions.length === 1 ? 'session is' : 'sessions are'} still at work (${why}). This check lists ${sessions.length === 1 ? 'it' : 'each'} again at ${new Date(until).toISOString().slice(0, 16)}Z, or sooner once it returns its work or asks something.\n`);
      return 0;
    }
    const waits = Object.fromEntries([...chosen].map(([hash, entry]) => [hash, { at: nowMs, reason: why, ...(entry?.fact ? { fact: entry.fact } : {}), ...(entry?.stands ? { stands: entry.stands } : {}), ...(entry?.of ? { of: entry.of } : {}) }]));
    if (!store.update(now => ({ ...(now || previous), waits: { ...((now || previous).waits || {}), ...waits } }))) return fail(UNSAVED);
    const reads = [...chosen.values()].filter(entry => entry?.of), spans = [...new Set(reads.map(entry => entry.hours))].sort((a, b) => a - b);
    const once = `for this read only: until a read works, or ${spans.join(' or ')} ${spans.at(-1) === 1 ? 'hour' : 'hours'} after it was listed`;
    const plain = `for 24 hours or until ${chosen.size === 1 ? 'it changes' : 'they change'}`;
    stdout.write(`Saved: ${chosen.size} ${chosen.size === 1 ? 'entry waits' : 'entries wait'} (${why}), ${!reads.length ? plain : reads.length === chosen.size ? once : `${plain}; ${reads.length} of them, ${reads.length === 1 ? 'a read' : 'reads'} that did not finish, ${once}`}.\n`);
    return 0;
  }
}

module.exports = Object.freeze({ ChatMemory, RESTATED, RETURN_GAP_MS, STOPS_PER_TURN, TurnEnd, hashOf, patiently, refOf, waitable });
