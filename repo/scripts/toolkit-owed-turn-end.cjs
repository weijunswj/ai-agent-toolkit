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
//   quiet   a read that did not finish: told again only this long after the last stop that listed it;
//   live    read live from GitHub, so a failed or skipped read does not mean it is gone;
//   fact    the same thing under two names: `<code>:<number>`, shared by a live item and the cached finding
//           that restates it, so the list going from one to the other is nothing new.
// Entries are remembered by hash only.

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

// A session's result or message that arrives while the controller works on a stop waits for the next turn end.
const ARRIVALS = new Set(['result', 'message', 'ready']);
// Told once, never sent back.
const TOLD_ONCE = new Set(['waitmiss', 'windstart']);
// Settled by a numbered Needs-you item in the reply, and leaving the list once told, so never read again.
const OWNERS = new Set(['owner', 'ownerack', 'refused', 'winddown', 'takeover']);
const LEAVES_ONCE_TOLD = new Set(['refused', 'winddown', 'takeover']);
// Answered on the parent itself (ack or dispose), never by a wait kept here.
const ANSWERED = new Set(['findings', 'close']);
// The findings a live read restates: after a stop nothing is read live, so a cached one this chat was not told
// of may be one the live read just found settled, and is left out.
const RESTATED = new Set(['LAND_DUE', 'TRAIN_BOARD_DUE', 'PR_HEAD_MOVED', 'UNBLOCKED']);

const hashOf = key => crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);
const REF_LENGTH = 6;
const refOf = item => hashOf(item.key).slice(0, REF_LENGTH);
const factHash = (form, fact) => hashOf(`${form}:${fact}`);
const isTime = value => Number.isSafeInteger(value) && value > 0;
const times = (value, keep = () => true) => new Map(Object.entries(value && typeof value === 'object' && !Array.isArray(value) ? value : {}).filter(([, at]) => isTime(at) && keep(at)));
const hashes = value => (Array.isArray(value) ? value.filter(entry => typeof entry === 'string') : []);
const isCount = value => Number.isSafeInteger(value) && value >= 0;
// A turn's name in a chat's memory: its turn number and its opening row's time, as written there.
const turnName = turn => (turn ? `${turn.index}:${turn.at}` : null);
const waitable = item => !OWNERS.has(item.section) && !ANSWERED.has(item.section) && !TOLD_ONCE.has(item.section);

// Another check of this chat, or a virus scan, can hold the file for a moment on Windows: `work` is tried again
// for up to about a second: at full CPU a sixth of a second was too short for 5 of 6,400 saves (17 Dec 2026).
const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY']);
function patiently(work) {
  for (let tries = 1; ; tries += 1) {
    try { return work(); } catch (error) {
      if (tries >= 25 || !BUSY.has(error.code)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40);
    }
  }
}

class ChatMemory {
  #file;
  #schema;
  // The value written beside the file, waiting to take its place.
  #beside = null;
  constructor(file, schema) { this.#file = file; this.#schema = schema; }
  get folder() { return path.dirname(this.#file); }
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
    this.#waits = new Map(Object.entries(value.waits && typeof value.waits === 'object' ? value.waits : {}).filter(([, wait]) => isTime(wait?.at) && today(wait.at)));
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

  // The items still to judge: not one already told once, nor one with a wait recorded. `waiting` names what the
  // recorded waits held back.
  open(items) {
    const waiting = [];
    const open = items.filter(item => {
      const hash = hashOf(item.key);
      if (this.#after && !item.live && RESTATED.has(String(item.fact || '').split(':')[0]) && this.#isNew(item)) return false;
      if (item.section === 'refused' && this.#told.includes(hash)) return false;
      const wait = this.#waits.get(hash) || (item.fact && !item.live ? [...this.#waits.values()].find(entry => entry.fact === factHash('live', item.fact)) : null);
      if (!wait) return true;
      waiting.push(`${item.text} (wait recorded: ${String(wait.reason)})`);
      return false;
    });
    return { items: open, waiting };
  }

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
      const list = added || daily || due || items.some(item => item.every);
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

  // The memory after `decision` on `items`: told is what a stop listed. `liveFailed` keeps what an earlier live
  // read listed, `slow` starts the rest from live reads, `finishedAt` is when this check ended. The caller adds its own parts.
  after(decision, items, { liveFailed = false, slow = false, finishedAt = this.#nowMs } = {}) {
    const now = this.#nowMs;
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
    const refused = listed ? items.filter(item => item.section === 'refused').map(item => hashOf(item.key)) : [];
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
      ...(this.#waits.size ? { waits: Object.fromEntries(this.#waits) } : {}),
      // What `wait` may name: the entries of the last stop, each with the fact a live one shares.
      waitable: listed ? Object.fromEntries(items.filter(waitable).map(item => [hashOf(item.key), item.fact && item.live ? factHash('live', item.fact) : null])) : past.waitable || {},
      ...(rest ? { slow_until: rest } : {}),
      ...(past.crash ? { crash: past.crash } : {}),
      ...(this.#told.length || refused.length ? { told: [...this.#told, ...refused].slice(-TOLD_LIMIT) } : {}),
    };
  }

  // `wait <ref>... | all --because "<reason>" [--session <id>]`: records why listed entries wait, for a day or
  // until they change. `memory(id)` is as in WindDown.command. Returns the exit code: 0 saved, 1 nothing saved.
  static command(args, { memory, refusal, nowMs, stdout, stderr }) {
    const flag = name => { const at = args.indexOf(name); return at < 0 ? undefined : args[at + 1] ?? ''; };
    const reason = flag('--because');
    const session = flag('--session');
    const refs = args.filter((word, index) => !word.startsWith('--') && !['--because', '--session'].includes(args[index - 1]));
    const fail = text => { stderr.write(`${text}\n`); return 1; };
    if (!refs.length || args.some(word => word.startsWith('--') && word !== '--because' && word !== '--session')) return fail('Usage: toolkit-owed-check-hook.cjs wait <ref>... | all --because "<reason>" [--session <session id>]');
    const why = String(reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!why) return fail('Not saved: say why with --because "<reason>".');
    const store = memory(session ? session : null);
    if (!store) return fail(refusal.trim());
    const previous = store.read();
    const listed = Object.entries(previous?.waitable || {});
    if (!listed.length) return fail('Not saved: the last owed check listed nothing that can wait. Findings take ack or dispose, and an owner step goes on the Needs you list.');
    const chosen = new Map();
    for (const ref of refs) {
      const found = ref === 'all' ? listed : listed.filter(([hash]) => /^[0-9a-f]{4,16}$/.test(ref) && hash.startsWith(ref));
      if (!found.length || (ref !== 'all' && found.length > 1)) return fail(`Not saved: ${ref} names ${found.length ? 'more than one entry' : 'no entry'} of the last owed check that can wait (findings take ack or dispose, and an owner step goes on the Needs you list).`);
      for (const [hash, fact] of found) chosen.set(hash, fact);
    }
    const waits = { ...(previous.waits || {}), ...Object.fromEntries([...chosen].map(([hash, fact]) => [hash, { at: nowMs, reason: why, ...(fact ? { fact } : {}) }])) };
    if (!store.write({ ...previous, waits })) return fail('Not saved: the owed check\'s memory file could not be written. Check its folder can be written, then run the command again.');
    stdout.write(`Saved: ${chosen.size} ${chosen.size === 1 ? 'entry waits' : 'entries wait'} (${why}), for 24 hours or until ${chosen.size === 1 ? 'it changes' : 'they change'}.\n`);
    return 0;
  }
}

module.exports = Object.freeze({ ChatMemory, RESTATED, RETURN_GAP_MS, STOPS_PER_TURN, TurnEnd, hashOf, refOf, waitable });
