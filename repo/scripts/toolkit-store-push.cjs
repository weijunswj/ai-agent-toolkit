'use strict';

// What a failed fetch or push of the evidence store means, and how long one store command keeps
// trying. toolkit-store.cjs asks both; nothing here runs Git or changes anything.

const { scanText } = require('../../skills/secure-ci-cd/scripts/secret-patterns.cjs');
const { signInFailed } = require('./toolkit-git-words.cjs');
const { hideSecrets } = require('./toolkit-secret-words.cjs');

// The branch moved after it was read: read it again and try again. The whole reason must match, since a
// rule's own words can start the same way.
const MOVED = /^(?:fetch first|non-fast-forward|incorrect old value provided|cannot lock ref '[^']+': is at [0-9a-f]+ but expected [0-9a-f]+)$/i;
// A rejection that names a fault of the store's own and no rule. Some of these are also its words for a
// lost race. A branch lock is one, except where a branch of a clashing name is in the way for good.
const FAULT = /^(?:(?:(?:an? )?(?:unknown|unexpected|internal|server|internal server) )?(?:error|failure)|fatal error in commit_refs|failed to (?:update ref|lock|write)|transaction failed to start|missing necessary objects|unpacker error|(?:object )?unpack(?:ing)? failed|index-pack (?:failed|abnormal exit)|unable to (?:migrate|create|write) .*|cannot lock ref(?: '[^']+')?(?::(?!.*exists; cannot create).*)?|.*\b(?:timed? ?out|deadline exceeded|temporar(?:y|ily)|try again|unavailable|(?:server|service) is (?:too )?busy)\b.*)$/i;
// Whether the sign-in is what failed. Git also asks for a name when its sign-in helper could not reach the network or
// had no room to run, so the first line that names one of these is the cause. The faults the store's own computer
// writes of are not this one's.
const signInFirst = text => signInFailed(text.split(/\r?\n/).find(line => signInFailed(line) || (!/^remote:/.test(line) && (UNREACHABLE.test(line) || STRAINED.test(line)))));
// Trying again never helps these. The words are ours, since Git's own line names the address, which
// can hold a sign-in.
const REFUSALS = Object.freeze([
  [/\barchived\b.*\bread-only\b/i, 'the store is archived, so it is read-only'],
  [/Permission to \S+ denied|returned error: 403|key you are authenticating with has been marked as read.only/i, 'this account has no permission there'],
  [{ test: signInFirst }, 'Git could not sign in'],
  [/Repository not found|returned error: 404/i, 'the store was not found with this sign-in'],
  [/Host key verification failed/i, 'the ssh host key check failed'],
  [/returned error: 413/i, 'the push is larger than the store takes'],
  // Any other answer that the request itself is wrong; 408 and 429 ask for a later try.
  [/returned error: 4(?!08|29)\d\d/i, 'the store turned the request down'],
]);
const RATE_LIMIT = /rate limit|too many requests|abuse detection/i;
// The line to the store broke or never opened. A certificate Git does not trust is not one of these.
const UNREACHABLE = new RegExp([
  'could not resolve|temporary failure in name resolution|resolving timed out|network is (?:unreachable|down)|no route to host',
  '(?:connection|operation|request) (?:was |has )?(?:timed out|reset|refused|aborted|closed|died)|connection time(?:d )?out|timeout was reached|operation too slow',
  'failed to connect|couldn\'t connect|(?:recv|send) failure|caused connection abort|empty reply from server|transfer closed with',
  'SSL_ERROR_SYSCALL|unexpected eof while reading|SSL/TLS connection failed|failed to receive handshake|server closed abruptly|connection was non-properly terminated|unexpected length was received|error in the (?:pull|push) function|CRYPT_E_REVOCATION_OFFLINE',
  // The same faults as Git's sign-in helpers name them: Git Credential Manager, then gh.
  'no such host|(?:remote )?name could not be resolved|(?:name|nodename) .*not known|error occurred while sending the request|did not properly respond|unreachable (?:network|host)|HttpClient\\.Timeout|a task was canceled',
  'SSL connection could not be established(?!.*certificate)|actively refused|forcibly closed|response ended prematurely|unable to read data from the transport|status code does not indicate success: (?:408|429|5\\d\\d)',
  'dial tcp|i/o timeout|TLS handshake timeout|context deadline exceeded|Client\\.Timeout exceeded|error connecting to|unexpected EOF|HTTP (?:408|429|5\\d\\d)\\b',
  'HTTP/?2 (?:stream|framing)|RPC failed|early EOF|hung up (?:unexpectedly|upon initial contact)|unexpected disconnect|returned error: (?:408|429|5\\d\\d)',
].join('|'), 'i');
// This computer had no room to run the step, which passes when its other work does.
const STRAINED = /out of ?memory|insufficient memory|0x8007000E|create CoreCLR|fork: (?:retry|Resource)|died (?:of signal|unexpectedly)|cannot create child process|cannot allocate memory|malloc failed|cannot (?:fork|spawn)\b.*(?:temporarily unavailable|not enough|memory)|not enough (?:memory|storage|quota)|insufficient system resources|paging file is too small|could not be run \((?:EAGAIN|ENOMEM)\)/i;

// A web address, a sign-in, and anything with an @ between two parts, whatever letters or digits they hold.
// `HEAD@{1}` is none, nor is a file or folder named for a picture size or a version (`a/logo@2x.png`): behind the
// size or version comes a slash, or the ending of a file. A mail host can start the same way, so an ending that mail
// hosts have too (`.md`, `.zip`) hides the name, and so does any other that is not in this list.
const ADDRESS = /[a-z][a-z0-9+.-]*:\/\/\S+|[^\s:]+:\S+@\S+|(?:"[^"]*"|[^\s<>"'(),;:@/\\]+)(?:@|%40)(?!\{)[^\s'"<>]+/gi;
const ENDINGS = 'avif|bmp|c?js|css|csv|diff|gif|gz|html?|ico|jpe?g|jsonl?|jsx|log|mjs|patch|pdf|png|svg|tar|tgz|toml|tsv|tsx?|txt|webp|xml|ya?ml';
const SIZE_OR_VERSION = new RegExp(`^[^@]+@(?:[1-4]x|v?\\d+(?:\\.\\d+){0,2})(?:/|\\.(?:${ENDINGS})[,:.]*$)`, 'i');
// The most letters of one reason. A longer one loses its middle, a long path: Git gives the cause first or last.
const LONGEST = 200;

// Git's words, safe to print: one line, no web or mail address, nothing the secret scan flags, and
// any other secret the shared reader knows hidden.
function plain(text) {
  const line = String(text).replace(/[\0-\x1f\x7f]+/g, ' ').replace(ADDRESS, (found, at, all) => (all[at - 1] === '/' && SIZE_OR_VERSION.test(found) ? found : '<address>')).replace(/\s+/g, ' ').trim();
  if (scanText(line).length) return 'its words are left out: they may hold a secret';
  const shown = hideSecrets(line);
  return shown.length > LONGEST ? `${shown.slice(0, LONGEST / 2)} ... ${shown.slice(-LONGEST / 2)}` : shown;
}

// The words for a Git that said nothing: how it ended is the one clue then.
function noReason({ status = null, signal = null } = {}) {
  return `Git gave no reason${signal ? ` (ended by ${signal})` : Number.isInteger(status) ? ` (exit code ${status})` : ''}`;
}

// One folder's path as Git may write it: with either slash, in any letters, and never as the start of another name.
function folderShape(folder) {
  const parts = folder.split(/[\\/]+/).map(part => part.replace(/[^\w ]/g, '\\$&'));
  return new RegExp(`${parts.join('[\\\\/]+')}(?![\\w-]|\\.\\w)`, 'gi');
}

// Why Git says a step failed, safe to print, or '' when it gave no reason. `hidden`: folders of this computer, each with
// the words that stand for its path, [path, words]. `most`: how many of its reasons to give, each told once: the last
// ones, and before them the first, which is the cause the others follow from. The files Git lists under a reason, each
// on a line of its own behind a tab, belong to it.
function gitSaid(err, hidden = [], most = 1) {
  const lines = String(err).replace(/:((?:\r?\n\t[^\r\n]+)+)/g, (_, files) => `: ${files.trim().split(/\r?\n\t/).join(', ')}`).split(/\r?\n/);
  const given = [...new Set(lines.filter(text => /^(?:fatal|error|gpg):/.test(text)))];
  const reasons = given.length > most && most > 1 ? [given[0], ...given.slice(1 - most)] : given.slice(-most);
  const near = line => hidden.reduce((text, [folder, words]) => text.replace(folderShape(folder), () => words), line);
  return (reasons.length ? reasons : [lines.filter(text => text.trim()).pop() || '']).map(line => plain(near(line)).replace(/[.:]$/, '')).join('; ');
}

// Reads one failed fetch or push ({ out, err, timedOut, status, signal }) as { kind, reason, doubt }:
//   moved        another writer got in first;
//   unreachable  the network, a time-out or a busy server: trying again can fix it;
//   strained     this computer was out of memory or processes: trying again can fix it;
//   faulty       the store named a fault of its own: trying again can fix it;
//   refused      trying again cannot fix it;
//   unsure       anything else, tried again only a few times.
// `doubt` says a push may have landed all the same, so only a read of the store can tell.
function readFailure({ out = '', err = '', timedOut = false, status = null, signal = null }, hidden = []) {
  if (timedOut) return { kind: 'unreachable', reason: 'it took too long', doubt: true };
  const text = `${out}\n${err}`;
  // The line `git push --porcelain` prints for the branch: `!<tab>from:to<tab>[rejected] (why)`.
  const reasons = [...out.matchAll(/^!\t[^\t\n]*\t\[(?:rejected|remote rejected)\] \((.*)\)\s*$/gm)].map(match => match[1].trim());
  if (reasons.length) {
    if (reasons.every(why => MOVED.test(why))) return { kind: 'moved', reason: 'the store moved', doubt: false };
    const why = reasons.find(reason => !MOVED.test(reason) && !FAULT.test(reason));
    if (!why) return { kind: 'faulty', reason: plain(reasons.find(reason => !MOVED.test(reason))), doubt: true };
    // The store's own lines say which rule refused it.
    const said = err.split(/\r?\n/).map(line => /^remote:\s+((?:error:|-) .+)$/.exec(line)).filter(Boolean).slice(0, 3).map(match => plain(match[1]));
    return { kind: 'refused', reason: [plain(why), ...said].join('; '), doubt: false };
  }
  if (RATE_LIMIT.test(text)) return { kind: 'unreachable', reason: 'too many requests', doubt: true };
  const refusal = REFUSALS.find(([shape]) => shape.test(text));
  if (refusal) return { kind: 'refused', reason: refusal[1], doubt: false };
  // Not the lines the store's own computer wrote.
  if (STRAINED.test(text.replace(/^remote:.*$/gm, ''))) return { kind: 'strained', reason: 'this computer was out of memory or processes', doubt: true };
  if (UNREACHABLE.test(text)) return { kind: 'unreachable', reason: 'the network failed', doubt: true };
  // The line ended before the store said what became of the push.
  if (/^!\t[^\t\n]*\t\[remote failure\]/m.test(out)) return { kind: 'unreachable', reason: 'the store did not say how the push ended', doubt: true };
  return { kind: 'unsure', reason: gitSaid(err, hidden) || noReason({ status, signal }), doubt: true };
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

module.exports = Object.freeze({ StoreBudget, gitSaid, noReason, readFailure });
