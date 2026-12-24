'use strict';

// What a failed fetch or push of the evidence store means, and how long one store command keeps
// trying. toolkit-store.cjs asks both; nothing here runs Git or changes anything.

const { scanText } = require('../../skills/secure-ci-cd/scripts/secret-patterns.cjs');

// The branch moved after it was read: read it again and try again. The whole reason must match, since a
// rule's own words can start the same way.
const MOVED = /^(?:fetch first|non-fast-forward|incorrect old value provided|cannot lock ref '[^']+': is at [0-9a-f]+ but expected [0-9a-f]+)$/i;
// A rejection that says nothing certain about the next try.
const PASSING = /^(?:failed to update ref|unpacker error|internal (?:server )?error|unable to (?:migrate|create|write) .*|cannot lock ref '[^']+': unable to create .*file exists.*|.*\b(?:timed? ?out|temporar(?:y|ily)|try again|unavailable)\b.*)$/i;
// Trying again never helps these. The words are ours, since Git's own line names the address, which
// can hold a sign-in.
const REFUSALS = Object.freeze([
  [/\barchived\b.*\bread-only\b/i, 'the store is archived, so it is read-only'],
  [/Permission to \S+ denied|returned error: 403/i, 'this account has no permission there'],
  [/Authentication failed|returned error: 401|Permission denied \(publickey/i, 'Git could not sign in'],
  [/Repository not found|returned error: 404/i, 'the store was not found with this sign-in'],
  [/Host key verification failed/i, 'the ssh host key check failed'],
  [/returned error: 413/i, 'the push is larger than the store takes'],
  // Any other answer that the request itself is wrong; 408 and 429 ask for a later try.
  [/returned error: 4(?!08|29)\d\d/i, 'the store turned the request down'],
]);
const RATE_LIMIT = /rate limit|too many requests|abuse detection/i;
const UNREACHABLE = /could not resolve|(?:connection|operation|request) (?:was |has )?(?:timed out|reset|refused|aborted|closed)|failed to connect|couldn't connect|(?:recv|send) failure|SSL_ERROR_SYSCALL|HTTP\/2 stream|RPC failed|early EOF|hung up unexpectedly|unexpected disconnect|network is (?:unreachable|down)|returned error: (?:408|429|5\d\d)/i;

// Git's words, safe to print: one line, no address, and nothing the secret scan flags.
function plain(text) {
  const line = String(text).replace(/[\0-\x1f\x7f]+/g, ' ').replace(/[a-z][a-z0-9+.-]*:\/\/\S+|\S+:\S+@\S+/gi, '<address>').replace(/\s+/g, ' ').trim();
  return scanText(line).length ? 'its words are left out: they may hold a secret' : line.slice(0, 200);
}

// Reads one failed fetch or push ({ out, err, timedOut }) as { kind, reason, doubt }:
//   moved        another writer got in first;
//   unreachable  the network, a time-out or a busy server: trying again can fix it;
//   refused      trying again cannot fix it;
//   unsure       anything else, tried again only a few times.
// `doubt` says a push may have landed all the same, so only a read of the store can tell. `raced` marks
// words a server also uses for a lost race: it was one when the next read finds the store moved.
function readFailure({ out = '', err = '', timedOut = false }) {
  if (timedOut) return { kind: 'unreachable', reason: 'it took too long', doubt: true };
  const text = `${out}\n${err}`;
  // The line `git push --porcelain` prints for the branch: `!<tab>from:to<tab>[rejected] (why)`.
  const reasons = [...out.matchAll(/^!\t[^\t\n]*\t\[(?:rejected|remote rejected)\] \((.*)\)\s*$/gm)].map(match => match[1].trim());
  if (reasons.length) {
    if (reasons.every(why => MOVED.test(why))) return { kind: 'moved', reason: 'the store moved', doubt: false };
    const why = reasons.find(reason => !MOVED.test(reason) && !PASSING.test(reason));
    if (!why) {
      const passing = reasons.find(reason => !MOVED.test(reason));
      return { kind: 'unsure', reason: plain(passing), doubt: true, raced: /^failed to update ref$/i.test(passing) };
    }
    // The store's own lines say which rule refused it.
    const said = err.split(/\r?\n/).map(line => /^remote:\s+((?:error:|-) .+)$/.exec(line)).filter(Boolean).slice(0, 3).map(match => plain(match[1]));
    return { kind: 'refused', reason: [plain(why), ...said].join('; '), doubt: false };
  }
  if (RATE_LIMIT.test(text)) return { kind: 'unreachable', reason: 'too many requests', doubt: true };
  const refusal = REFUSALS.find(([shape]) => shape.test(text));
  if (refusal) return { kind: 'refused', reason: refusal[1], doubt: false };
  if (UNREACHABLE.test(text)) return { kind: 'unreachable', reason: 'the network failed', doubt: true };
  const last = err.split(/\r?\n/).filter(line => /^(?:fatal|error):/.test(line)).pop() || err.trim().split(/\r?\n/).pop() || '';
  return { kind: 'unsure', reason: plain(last) || 'Git gave no reason', doubt: true };
}

// One store command's time. It counts from the command's start on a clock no clock change moves, so
// the wait for another store command in the same checkout and every try share it.
class StoreBudget {
  #clock; #sleep; #random; #start; #limitMs;

  constructor({ limitMs, clock, sleep, random }) {
    this.#clock = clock; this.#sleep = sleep; this.#random = random; this.#limitMs = limitMs; this.#start = clock();
  }

  get minutes() { return Math.max(1, Math.round((this.#clock() - this.#start) / 60000)); }

  get left() { return this.#limitMs - (this.#clock() - this.#start); }

  // The time one network call may take: never past the budget by more than a minute, and never less
  // than a minute, so a call that starts late can still finish on a busy computer.
  network(mostMs) { return Math.round(Math.max(60000, Math.min(mostMs, this.left))); }

  // A random wait that grows with each try, so writers that lost together do not meet again. False,
  // without waiting, when the time would run out first.
  wait(tries, mostMs = 8000) {
    const ms = Math.round(200 + this.#random() * Math.min(mostMs, 1000 * 2 ** Math.min(tries - 1, 10)));
    if (ms >= this.left) return false;
    this.#sleep(ms);
    return true;
  }
}

module.exports = Object.freeze({ StoreBudget, readFailure });
