'use strict';

// The request budget of one sweep process. Requests run one at a time, as GitHub advises; a pass
// never sends more than `cap` of them, keeps `reserve` for saving and settling once reading stops,
// stops reading when GitHub's own remaining count reaches the safety margin, and honours retry-after.
const state = require('./programme-state.cjs');

const CAP = 300;
// What one request takes while GitHub answers normally: a full pass on the live parent sent 260 to
// 340 requests in 4 to 5 minutes, under a second each, one at a time.
const REQUEST_MS = 1000;
// A scheduled pass on GitHub sends at most as many requests as fit in half its 50-minute budget at
// that pace, so a full pass leaves the other half for a slow GitHub. It runs under the governance
// App's own hourly allowance, one App per governed repository, and also stops reading when GitHub's
// remaining count reaches the safety margin below. Stopped at either, it saves where it got to and
// the next run resumes, changed and new tasks first: at once after the cap, after the reset at the
// margin. On a computer the pass shares the signed-in account's limit with everything else that
// account does, so it keeps 600. A refresh a session starts after its own write stays small, at CAP,
// on both hosts, so it never spends the hour's allowance.
const HALF_BUDGET_CAP = Math.floor(state.PASS_BUDGETS.scheduled.budgetMs / 2 / REQUEST_MS);
const PASS_CAPS = Object.freeze({
  cloud: Object.freeze({ scheduled: HALF_BUDGET_CAP, 'after-write': CAP }),
  computer: Object.freeze({ scheduled: 600, 'after-write': CAP }),
});
const passCap = ({ host, scheduled }) => (PASS_CAPS[host] || PASS_CAPS.computer)[scheduled === true ? 'scheduled' : 'after-write'];
const RESERVE = 60;
const LOW_REMAINING = 200;
// The safety margin: a pass stops reading while this share of GitHub's hourly limit (its own
// x-ratelimit-limit) is still left, and never below LOW_REMAINING. Other jobs on the same App (the
// shard timings job, the re-bump push, a sweep started by a merge) keep that much for the hour.
// Change this one number to change the margin.
const MARGIN_SHARE = 0.10;
const margin = limit => Math.max(LOW_REMAINING, Number.isFinite(limit) && limit > 0 ? Math.ceil(limit * MARGIN_SHARE) : 0);
// What one task usually costs to read (comments, its PR, blockers), and what drawing its task page
// costs later in the same pass: measured at about seven requests (the page read, its comments, the
// read before the write, the write, its read-back and the state checks around it). A task is started
// only when its reads and the pages of every task read so far still fit before the reserve, which
// the state commit, the parent page and the lease keep for themselves. An estimate below the real
// cost lets a large parent read every task and then run out before its first page, every pass.
const TASK_COST = 3;
const PAGE_COST = 7;
// Past reading: below SETTLE_FLOOR left the queue phases stop (the stop report and the parent's
// redraw still run); below LAST_REQUESTS only bookkeeping runs (settling intents, the lease).
const SETTLE_FLOOR = 30;
const LAST_REQUESTS = 10;

const stop = reason => Object.assign(new state.ProgrammeError('PASS_STOPPED', `The sweep stopped: ${reason}.`), { reason });

class SweepRequests {
  constructor({ transport, cap = CAP, reserve = Math.min(RESERVE, Math.floor(cap / 3)), nowMs = Date.now,
    wait = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) }) {
    Object.assign(this, { transport, cap, reserve, nowMs, wait });
    this.count = 0;
    this.reading = true;
    this.reason = null;
    this.retryAt = 0;
    this.active = false;
    // How much of the reserve the reads after the task loop may spend (endTaskReads).
    this.grace = 0;
    // The extra reads this pass made (takeExtra), and whether it has the time for one.
    this.extra = 0;
    // The pages the tasks read so far may need (canStartTask).
    this.pages = 0;
    this.timeLeft = () => true;
    // Asked through the transports that wrap this one too, and counted here.
    this.takeExtra = this.takeExtra.bind(this);
    // GitHub's last reported x-ratelimit-remaining for the REST (core) limit, or null before any REST
    // response carried one. GraphQL has its own limit, named by x-ratelimit-resource, and never
    // stands in for it: pages are written over REST, and their edit lists read over GraphQL.
    this.remaining = null;
    // GitHub's last reported x-ratelimit-limit for the same REST limit, or null.
    this.limit = null;
  }

  // The remaining count below which this pass leaves GitHub's allowance to others.
  floor() { return margin(this.limit); }

  // What this pass may still spend: its own cap, and GitHub's remaining count above the margin.
  left() { return Math.min(this.cap - this.count, this.remaining === null ? Infinity : this.remaining - this.floor()); }

  // Which limit stops this pass: GitHub's hourly allowance, or the pass's own request cap.
  bound() { return this.remaining !== null && this.remaining - this.floor() <= this.cap - this.count ? 'GitHub rate limit' : 'request cap'; }

  // Whether another task may start: its reads, and the pages of the `pages` tasks read so far that
  // may need one (plus its own when `needsPage`), must fit before the reserve.
  // GitHub's own remaining count bounds it too (left()): the reads and pages must also fit above the
  // margin, so a pass never draws pages into the share the margin keeps for other jobs. `extra`: the
  // requests a batched read ahead adds to the task's own reads.
  canStartTask(pages = 0, needsPage = true, extra = 0) {
    const drawn = pages + (needsPage ? 1 : 0);
    const starts = !this.reason && this.left() >= this.reserve + TASK_COST + extra + PAGE_COST * drawn;
    this.pages = starts ? drawn : pages;
    return starts;
  }

  // The task loop is over: the reads planning still makes may spend half the reserve (30 of the usual
  // 60; measured on the live programme: 10 after a whole read, 19 after a read cut at the cap), and the
  // rest stays for the state commit, the parent page and the lease. No task starts after this.
  endTaskReads() { this.grace = Math.floor(this.reserve / 2); }

  // Whether one more read the pass can finish without (who can write here, writer-standing.cjs) may be made now, and
  // counts it: only while the full RESERVE (a small cap keeps less, but settling costs the same), the pages of the tasks
  // read and the requests settling stops short at are still there, with time left, and at most the reserve's own size a
  // pass. So many strangers' comments never take what the plan or the last writes need (#1808 row 337).
  takeExtra() {
    const kept = RESERVE + PAGE_COST * this.pages + SETTLE_FLOOR;
    if (this.reason || this.retryAt > this.nowMs() || this.extra >= this.reserve || this.left() <= kept || !this.timeLeft()) return false;
    this.extra += 1;
    return true;
  }

  request(method, endpoint, body, options) {
    if (this.active) throw new state.ProgrammeError('SERIAL_REQUEST_REQUIRED', 'A sweep request is already running.');
    if (this.count >= this.cap) throw stop('request cap');
    if (this.reading && (this.reason || this.left() <= this.reserve - this.grace)) throw stop(this.reason || this.bound());
    if (this.retryAt > this.nowMs()) {
      if (this.reading) throw stop('GitHub rate limit');
      this.wait(this.retryAt - this.nowMs());
    }
    this.active = true;
    this.count += 1;
    // Past reading, a low budget ends the queue phases cleanly; what is left records the stop and redraws.
    if (!this.reading && this.left() <= SETTLE_FLOOR && !this.limited) { this.limited = true; this.onLimit?.(this.bound()); }
    if (!this.reading && this.left() <= LAST_REQUESTS && !this.exhausted) { this.exhausted = true; this.onExhausted?.(); }
    try {
      const response = this.transport.request(method, endpoint, body, options);
      const headers = response?.headers || {};
      // GitHub's own time at the start of the pass: the next pass reads what changed since then.
      if (!this.serverStart && Number.isFinite(Date.parse(headers.date))) this.serverStart = new Date(Date.parse(headers.date)).toISOString();
      if (headers['x-ratelimit-remaining'] !== undefined && Number.isFinite(Number(headers['x-ratelimit-remaining']))) {
        const remaining = Number(headers['x-ratelimit-remaining']);
        const resource = headers['x-ratelimit-resource'];
        if (resource === undefined || resource === 'core') {
          this.remaining = remaining;
          const limit = Number(headers['x-ratelimit-limit']);
          if (Number.isFinite(limit) && limit > 0) this.limit = limit;
          if (remaining < this.floor()) this.reason = 'GitHub rate limit';
        } else if (remaining < LOW_REMAINING) this.reason = 'GitHub rate limit';
      }
      if (headers['retry-after'] !== undefined) {
        const seconds = Number(headers['retry-after']);
        this.retryAt = Number.isFinite(seconds) ? this.nowMs() + Math.max(0, seconds) * 1000 : Date.parse(headers['retry-after']) || this.nowMs();
        this.reason = 'GitHub rate limit';
      }
      return response;
    } finally { this.active = false; }
  }

  // The cloud transport checks each token reaches only its own repository; those reads count too.
  verify() {
    if (typeof this.transport.verify !== 'function') return true;
    this.transport.verify();
    this.count += this.transport.routes.size;
    return true;
  }

  graphql(query, variables) {
    return state.graphqlData(this.request('POST', 'graphql', { query, variables }));
  }
}

module.exports = { SweepRequests, CAP, REQUEST_MS, HALF_BUDGET_CAP, PASS_CAPS, passCap, RESERVE, LOW_REMAINING, MARGIN_SHARE, margin, TASK_COST, PAGE_COST, SETTLE_FLOOR, LAST_REQUESTS };
