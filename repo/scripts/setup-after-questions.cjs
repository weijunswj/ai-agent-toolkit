'use strict';

// What a setup run does after its questions. The managed copy waits until its questions are on screen,
// or until it has said there are none, and may write from then on. So from there nothing stops it for the
// size of its output, and a step that fails is reported as that: setup may already have made changes,
// which step it was, and the reason the step gave.

const os = require('node:os');
const { StringDecoder } = require('node:string_decoder');
const { PATTERNS } = require('../../skills/secure-ci-cd/scripts/secret-patterns.cjs');

const PAUSED = 23; // setup waits for an answer
const ACTION_REQUIRED = 24; // setup finished, and a person must do something
const STEP_FAILED = 'SETUP_STEP_FAILED';
const LINE_MAX = 8000; // longer than any command setup prints
const SHOWN_MAX = 40; // reports, warnings, or lines under a report

const AFTER = Object.freeze({
  questions: 'after the questions',
  refresh: 'after the refresh kept your current answers',
  'nothing-to-change': 'after setup found no setting to change',
});
const MAY_HAVE_CHANGED = 'Setup may already have made changes.';

// ---- what may be shown ---------------------------------------------------------------------------

const HIDDEN = '<hidden>';

// A line that ends in one of these signs goes on in the next one (Bash, PowerShell, cmd). While secrets are hidden,
// the sign and its line break are one mark, which counts as a space, so each rule reads such a command as one line.
// PowerShell's sign stands after a space; one glued to a word ends `code`.
const BREAK_SIGNS = '\\`^';
const BREAK_MARKS = '\u2028\u2029\u205f';
const SAME_LINE = `[ \\t${BREAK_MARKS}]`;
const IN_WORD = new RegExp(`[\\S${BREAK_MARKS}]`);
const ENDS_VALUE = new RegExp(`(?![${BREAK_MARKS}])[\\s,;&)\\]}]`);

const NAMES = String.raw`(?:api|access|private|encryption|decryption|signing|account|storage|shared|master|license|client|session|service|auth|security)[ _-]?key|[_-]key|token|secret|passw(?:or)?d|passcode|pwd|credentials?|signature`;
// The sign between a name and its value, with the quote that ends the name.
// Not after a program's name (git-askpass): what follows is then what the system says of that program, to the end of
// the line, and is the reason itself.
const SYSTEM_SAYS = String.raw`No such file or directory|Permission denied|Is a directory|Exec format error|Text file busy|(?:command )?not found|cannot execute(?: binary file|: required file not found)?|The system cannot find the (?:file|path) specified|Access is denied`;
const SIGN = String.raw`(?!["']?: (?:${SYSTEM_SAYS})[.)]?[ \t]*(?:[\r\n]|$))\\{0,3}["']?\s*[:=]\s*`;
// What can stand between a name and the value itself: a name of its own ("key:" with "password: x" under it), the
// kind of token, or an option (--token x). The first word of git's own lines is no such name.
const INNER = new RegExp(String.raw`(?!(?:error|fatal|warning|hint|usage): )(?:[\w.-]{1,60}|\\{0,3}["'][\w.-]{1,60}(?=\\{0,3}["']))${SIGN}|(?:bearer|basic|token)\s+(?=\S)|--?[a-z][\w-]{0,60}${SAME_LINE}+(?=\S)`, 'iy');
const QUOTE = String.raw`\\{0,3}["']`;
const OPEN_QUOTE = /(\\{0,3})(["'])/y;
// A text of many lines: PowerShell's @" and "@, and three quotes.
const LONG_QUOTE = /@(["'])\n|"""|'''/y;
// YAML: the value is the lines under it.
const LINES_UNDER = /[|>][+-]?\d?[+-]?[ \t]*\n/y;

const readAt = (pattern, text, at) => { pattern.lastIndex = at; return pattern.exec(text); };
const lineEnd = (text, at) => { const end = text.indexOf('\n', at); return end < 0 ? text.length : end; };
const slashesBefore = (text, at) => { let count = 0; while (text[at - 1 - count] === '\\') count += 1; return count; };

// Where a text in quotes ends: after its end quote, also on a later line, or else at the end of everything.
// at: after its first quote, which had `slashes` backslashes before it. A quote that is part of the text has more, but
// inside single quotes a backslash can be just that: 'C:\' is whole (bare).
function quoteEnd(text, at, quote, slashes, bare = quote === "'") {
  for (let end = text.indexOf(quote, at); end >= 0; end = text.indexOf(quote, end + 1)) {
    const before = Math.min(slashesBefore(text, end), end - at);
    if (before < slashes || (before - slashes) % (2 * (slashes + 1)) === 0) return end + 1;
    if (bare && ENDS_VALUE.test(text[end + 1] || ' ')) return end + 1;
  }
  return text.length;
}

// Where a word ends: at a space, but not at one in quotes (ab"c d"). stop: a pattern it does not run over.
function wordEnd(text, from, stop) {
  let at = from;
  while (at < text.length && IN_WORD.test(text[at]) && !(stop && readAt(stop, text, at))) {
    const opens = /["']/.test(text[at]) && !ENDS_VALUE.test(text[at + 1] || ' ');
    const close = opens ? text.indexOf(text[at], at + 1) : -1;
    at = close < 0 || close > lineEnd(text, at) ? at + 1 : close + 1;
  }
  return at;
}

const plainEnd = (text, at) => at + readAt(/\S*/y, text, at)[0].length;

// A value goes on past its end quote or bracket when more is glued to that.
const gluedEnd = (text, at, stop) => (at >= text.length || ENDS_VALUE.test(text[at]) ? at : wordEnd(text, at, stop));

// One value: a text in quotes, also with the quotes escaped, or a word.
function oneEnd(text, at) {
  if (text.startsWith(HIDDEN, at)) return at + HIDDEN.length;
  const long = readAt(LONG_QUOTE, text, at);
  if (long) {
    const last = long[1] ? `\n${long[1]}@` : long[0];
    const end = text.indexOf(last, at + long[0].length);
    return end < 0 ? text.length : gluedEnd(text, end + last.length);
  }
  const [opened, slashes, quote] = readAt(OPEN_QUOTE, text, at) || [];
  if (!opened) return wordEnd(text, at);
  const end = gluedEnd(text, quoteEnd(text, at + opened.length, quote, slashes.length));
  // \' at the start of a word can be a sign of the password itself.
  return slashes && quote === "'" ? Math.max(end, plainEnd(text, at)) : end;
}

// A list or an object, whole, also over lines. A bracket in quotes does not count. A password can start with a bracket
// too, so it is never less than the word there.
function groupEnd(text, from) {
  let depth = 0;
  for (let at = from; at < text.length; at += 1) {
    const sign = text[at];
    if (sign === '{' || sign === '[') depth += 1;
    else if (sign === '}' || sign === ']') {
      depth -= 1;
      if (!depth) return Math.max(gluedEnd(text, at + 1), plainEnd(text, from));
    } else if (sign === '"' || (sign === "'" && !/\w/.test(text[at - 1]))) at = quoteEnd(text, at + 1, sign, slashesBefore(text, at)) - 1;
  }
  return text.length;
}

// The lines that belong to the name at `name`, from the line of `at` on: those further in than its own line, and
// the items of a list right under it.
function linesEnd(text, name, at) {
  const inset = (from) => { let to = from; while (text[to] === ' ' || text[to] === '\t') to += 1; return to - from; };
  const own = inset(text.lastIndexOf('\n', name) + 1);
  let end = at;
  for (let line = text.lastIndexOf('\n', at - 1) + 1; line < text.length; line = lineEnd(text, line) + 1) {
    const by = inset(line);
    if (line + by >= lineEnd(text, line)) continue;
    if (by < own || (by === own && !text.startsWith('- ', line + by))) break;
    end = Math.max(end, lineEnd(text, line));
  }
  return end;
}

// Where the value of the name at `name` ends. at: where it starts.
function valueEnd(text, at, name) {
  let start = at;
  while (start < text.length && readAt(INNER, text, start)) start = INNER.lastIndex;
  const under = readAt(LINES_UNDER, text, start);
  if (under) return linesEnd(text, name, lineEnd(text, start + under[0].length));
  const end = '{['.includes(text[start] || ' ') ? groupEnd(text, start) : oneEnd(text, start);
  return text.slice(name, start).includes('\n') ? Math.max(end, linesEnd(text, name, start)) : end;
}

// What stands before each kind of value, with what reads where that value ends.
const OPENINGS = [];
const REACH = 200; // longer than any name with its sign

// Where a hidden part ends, when what it took in last is itself the start of a value: one odd quote can make a text in
// quotes end there. Then that value goes too.
function pastOpenings(text, at, to) {
  let end = to;
  for (let more = true; more;) {
    more = false;
    const from = Math.max(at, end - REACH);
    const piece = text.slice(from, end + REACH);
    for (const { opening, endOf } of OPENINGS) {
      opening.lastIndex = 0;
      for (let found = opening.exec(piece); found && from + found.index < end; found = opening.exec(piece)) {
        const start = from + opening.lastIndex;
        const last = start < text.length ? endOf(text, start, { name: from + found.index, opened: found[1] }) : start;
        if (last > end) { end = last; more = true; }
      }
    }
  }
  return end;
}

// Hides what follows each opening. endOf(text, at, part): where that ends, or `at` when nothing is secret.
// part: where the name starts, the quote that opened (group 1), and what endOf adds: the end quote, which stays (keep).
function hide(opening, endOf) {
  OPENINGS.push({ opening, endOf });
  return (text) => {
    let shown = '';
    let from = 0;
    opening.lastIndex = 0;
    for (let found = opening.exec(text); found; found = opening.exec(text)) {
      const at = opening.lastIndex;
      if (at >= text.length) break;
      const part = { name: found.index, opened: found[1] };
      const own = endOf(text, at, part);
      if (own <= at) continue;
      const end = pastOpenings(text, at, own);
      // The break after the last word stays.
      const last = end > at + 1 && BREAK_MARKS.includes(text[end - 1]) ? end - 1 : end;
      shown += text.slice(from, at) + HIDDEN + (end === own && part.keep || '');
      from = last;
      opening.lastIndex = last;
    }
    return shown + text.slice(from);
  };
}

// The sign-in part of a web address, also when the password holds "@" or "/", or goes on over a break mark: to the last
// "@" when a name and ":" come first, unless that is a port, else to the last "@" that no "/" comes before.
const withoutAddressSignIns = (text) => text.replace(/[^ \t\n\u00a0"<>]+/g, (word) => {
  const last = word.lastIndexOf('@');
  if (last < 0) return word;
  let shown = '';
  let from = 0;
  for (const { 0: scheme, index } of word.matchAll(/\b[a-z][a-z0-9+.-]{0,20}:\/\//gi)) {
    const at = index + scheme.length;
    if (at < from) continue;
    const name = at + readAt(/[^/:]*/y, word, at)[0].length;
    const slash = word.indexOf('/', at);
    const password = word[name] === ':' && name < last && !readAt(/\d+(?:\/|$)/y, word, name + 1);
    const end = password ? last : at + word.slice(at, slash < 0 ? word.length : slash).lastIndexOf('@');
    if (end <= at) continue;
    shown += word.slice(from, at) + HIDDEN;
    from = end;
  }
  return shown + word.slice(from);
});
const swap = (pattern, to) => (text) => text.replace(pattern, to);
const afterName = (text, at, { name }) => valueEnd(text, at, name);
const restOfLine = (text, at, { name }) => Math.max(lineEnd(text, at), valueEnd(text, at, name));

// ---- a sign-in: name:password, where either can be missing ---------------------------------------
const SIGN_IN = '(?:-u|--(?:proxy-)?user)';
const NEXT_SIGN_IN = new RegExp(String.raw`(?<![\w-])${SIGN_IN}[\s="'\\]`, 'y');
// In quotes, round the option as well or not, both parts may hold spaces. Group 1 is the quote that opened.
const QUOTED_NAME = String.raw`(?:(?!\1)[^:\r\n])+`;
const QUOTE_AFTER = String.raw`(?<![\w-])${SIGN_IN}(?:${QUOTE})?[\s=,]*(${QUOTE})`;
const QUOTE_BEFORE = String.raw`(${QUOTE})${SIGN_IN}(?:=|\s+(?!\s))`;
// Without quotes a name stops where another option starts, so a line full of them is read once.
const PLAIN_NAME = String.raw`(?!["'\s])(?:(?!(?<![\w-])${SIGN_IN}=)(?:[^\s:"']|[${BREAK_MARKS}](?!-)))+`;
const PASSWORD_NEXT = `(?=[\\S${BREAK_MARKS}])`;

// To the end quote, which stays, but never over the next sign-in.
function toQuote(text, at, part) {
  const { opened } = part;
  const end = quoteEnd(text, at, opened.at(-1), opened.length - 1, false);
  if (text[end - 1] === opened.at(-1)) part.keep = opened;
  return gluedEnd(text, end, NEXT_SIGN_IN);
}

const SIGN_INS = [
  // Without a password the name is the secret: an access token is passed as "token:".
  swap(new RegExp(String.raw`(${QUOTE_AFTER})${QUOTED_NAME}(?=:\1)`.replaceAll('\\1', '\\2'), 'g'), `$1${HIDDEN}`),
  swap(new RegExp(String.raw`(${QUOTE_BEFORE})${QUOTED_NAME}(?=:\1)`.replaceAll('\\1', '\\2'), 'g'), `$1${HIDDEN}`),
  swap(new RegExp(String.raw`((?<![\w-])${SIGN_IN}(?:${SAME_LINE}+|=))${PLAIN_NAME}(?=:${SAME_LINE}*(?:-|https?:|\n|$))`, 'g'), `$1${HIDDEN}`),
  hide(new RegExp(String.raw`${QUOTE_AFTER}(?:${QUOTED_NAME}:|(?<=[\s=,]${QUOTE}):${PASSWORD_NEXT}|:(?=[^\s"']+\1))`, 'g'), toQuote),
  hide(new RegExp(String.raw`${QUOTE_BEFORE}(?:${QUOTED_NAME})?:`, 'g'), toQuote),
  hide(new RegExp(String.raw`(${QUOTE})-u[^\s:"'=]*:(?=\S)`, 'g'), toQuote),
  hide(new RegExp(String.raw`(?<![\w-])(?:${SIGN_IN}(?:\s+|=)${PLAIN_NAME}|${SIGN_IN}(?:${SAME_LINE}+|=)|-u(?:[^\s:"'=-][^\s:"'=]*)?):${PASSWORD_NEXT}`, 'g'), oneEnd),
];

const SECRETS = Object.freeze([
  swap(/-----BEGIN [A-Z ]{0,40}PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z ]{0,40}-----|$)/g, HIDDEN),
  withoutAddressSignIns,
  // A header that carries a key, to the end of its line.
  hide(/\b(?:(?:proxy-)?authorization|(?:set-)?cookie)\\{0,3}["']?\s*[:=]\s*/gi, restOfLine),
  // name=value, "name": "value" and --name value, where the name says it is a key, token or password.
  hide(new RegExp(String.raw`(?<![\w-])[\w-]{0,60}(?:${NAMES})[\w-]{0,60}${SIGN}`, 'gi'), afterName),
  // encryptionKey=value: the capital says that the name ends in a word of its own, so "monkey:" is not one.
  hide(new RegExp(String.raw`(?<![\w-])[\w-]{0,60}[a-z0-9]Key${SIGN}`, 'g'), afterName),
  // "pass" and "auth" end many a name too, but "bypass" and "compass" are other words.
  hide(new RegExp(String.raw`(?<![\w-])(?![\w-]{0,60}(?:by|com)pass)[\w-]{0,60}(?:pass(?:[_-]?\d+)?|auth)${SIGN}`, 'gi'), afterName),
  // A passphrase is words, so its whole line goes.
  hide(new RegExp(String.raw`passphrase${SIGN}`, 'gi'), restOfLine),
  hide(/(?<![\w-])--?(?:[\w-]{0,60}[_-])?(?:password|passwd|passphrase|pass|token|api-?key|access-?key|secret)\s+/gi, (text, at) => valueEnd(text, at, at)),
  ...SIGN_INS,
  // The parts of a web address that let someone in.
  swap(/([?&#](?:sig|sas|key|code|auth)=)[^&# \t\n\u00a0"'<>]+/gi, `$1${HIDDEN}`),
  swap(new RegExp(String.raw`\b((?:bearer|basic)\s+)(?=\S)[A-Za-z0-9._~+/=${BREAK_MARKS}-]{8,}`, 'gi'), `$1${HIDDEN}`),
  ...PATTERNS.filter((pattern) => !pattern.next).map((pattern) => swap(pattern.regex, HIDDEN)),
  // The same providers' keys at a length the shared list does not name.
  swap(/\b(?:sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{8,}|github_pat_\w{8,}|glpat-[\w-]{8,}|xox[a-z]-[A-Za-z0-9-]{8,}|(?:AKIA|ASIA)[0-9A-Z]{12,}|npm_[A-Za-z0-9]{16,}|eyJ[\w-]{8,}(?:\.[\w-]+){1,2})/g, HIDDEN),
]);

// Keys and passwords leave the text, and so do colour codes and control signs, so that none stands inside a value.
function hideSecrets(text) {
  let shown = String(text).replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
    .replace(new RegExp(`[${BREAK_MARKS}]`, 'g'), ' ')
    .replace(/[\\^]\n|(?<=[ \t])`\n/g, ([sign]) => BREAK_MARKS[BREAK_SIGNS.indexOf(sign)]);
  for (const without of SECRETS) shown = without(shown);
  return shown.replace(new RegExp(`[${BREAK_MARKS}]`, 'g'), (mark) => `${BREAK_SIGNS[BREAK_MARKS.indexOf(mark)]}\n`);
}

const literal = (text) => text.replace(/[.*+?^$|()[\]{}\\]/g, '\\$&');

// The home folder in each way a program writes it: either slash, doubled backslashes, the /c/ of Git Bash,
// WSL and Cygwin, and a file address (%20 for a space).
function homePattern(home) {
  const parts = String(home || '').split(/[\\/]+/).filter(Boolean);
  if (parts.length < 2) return null; // a drive or "/" alone would match every path
  const drive = /^([a-z]):$/i.exec(parts[0])?.[1];
  const start = drive ? String.raw`(?<!\w)(?:${drive}:|/(?:mnt/|cygdrive/)?${drive})` : String.raw`(?<![\w.-])[\\/]${literal(parts[0])}`;
  const either = (part) => `(?:${literal(part)}|${literal(encodeURIComponent(part))})`;
  return String.raw`${start}[\\/]+${parts.slice(1).map(either).join(String.raw`[\\/]+`)}(?![\w-]|\.\w)`;
}

// Windows' short name for the home folder (Users\SOMEON~1). It may be another person's, so it is hidden and
// never becomes $HOME.
function shortHomePattern(home) {
  const [name, above] = String(home || '').split(/[\\/]+/).filter(Boolean).reverse();
  return above && new RegExp(String.raw`(${literal(above)}[\\/]+)${literal(name.replace(/[ .]/g, '').slice(0, 6))}~\d(?!\w)`, 'gi');
}

// The home folder leaves the text as well. Line breaks, commit ids and commands stay, and a command still runs:
// PowerShell and Bash both open $HOME, inside double quotes only.
function screen(text, home = os.homedir()) {
  const shown = hideSecrets(text);
  const at = homePattern(home);
  if (!at) return shown;
  return shown.replace(shortHomePattern(home), `$1${HIDDEN}`)
    .replace(new RegExp(String.raw`'${at}([^'"$\r\n\x60]*)'`, 'gi'), (all, rest) => `"$HOME${rest}"`)
    .replace(new RegExp(at, 'gi'), () => '$HOME');
}

// ---- reading the output as it comes --------------------------------------------------------------

// What a program may write before the first word of a line: a byte order mark and colour codes.
const MARKS = /\ufeff|\u001b\[[0-9;:?]*[A-Za-z]/g;
const LABELLED = /^(FAIL|SETUP PAUSED): (.*)/;
const WARNING = /^WARN(?:ING)?: /;

// Whole lines from chunks. A longer line keeps its start, up to its last whole word, so no key is cut in two.
class Lines {
  #decoder = new StringDecoder('utf8'); #line = ''; #long = false; #read;
  constructor(read) { this.#read = read; }

  push(chunk) {
    this.#decoder.write(chunk).split('\n').forEach((part, index) => {
      if (index) this.#give();
      this.#long = this.#long || this.#line.length + part.length > LINE_MAX;
      this.#line = (this.#line + part).slice(0, LINE_MAX);
    });
  }

  end() { if (this.#line) this.#give(); }

  #give() {
    this.#read(this.#long ? `${/^.*\s/s.exec(this.#line)?.[0] || ''}[cut]` : this.#line.replace(/\r$/, ''));
    this.#line = '';
    this.#long = false;
  }
}

// Whether one of the words came by, also split over two chunks, without keeping the output.
class Finder {
  #words; #keep; #carry = Buffer.alloc(0); found = false;
  constructor(words) {
    this.#words = words.map((word) => Buffer.from(word));
    this.#keep = Math.max(...this.#words.map((word) => word.length)) - 1;
  }

  push(chunk) {
    const text = Buffer.concat([this.#carry, chunk]);
    this.found = this.found || this.#words.some((word) => text.includes(word));
    this.#carry = Buffer.from(text.subarray(Math.max(0, text.length - this.#keep)));
  }
}

// ---- the outcome ---------------------------------------------------------------------------------

// The message is a fixed sentence. What the step said is in details, so none of its words can turn a
// failure into a pause (reportSetupError).
class SetupStepError extends Error {
  constructor(message, details = '') {
    super(message);
    this.name = 'SetupStepError';
    this.code = STEP_FAILED;
    this.details = details;
  }
}

// Setup ends 1 or 23 with its own words last. Any other end can leave another program's text there.
const endsInOwnWords = (status) => status === 1 || status === PAUSED;

class WorkAfterQuestions {
  #kind; #home; #out; #err; #finders;
  #step = ''; #reports = []; #reportsLeftOut = 0; #open = null; #warnings = []; #unshown = 0; #inputBroke = false;

  // kind: how the questions ended (AFTER). before: the output up to then. refused: words that a run which
  // said it has no questions may not print.
  constructor({ kind, before, refused, home }) {
    this.#kind = kind;
    this.#home = home;
    this.#out = new Lines((line) => { this.#step = /^==> (.+)/.exec(line)?.[1] || this.#step; });
    this.#err = new Lines((line) => this.#errorLine(line));
    this.#finders = kind === 'questions' ? [] : [new Finder(refused), new Finder(refused)];
    this.stdout(before.stdout);
    this.stderr(before.stderr);
    // A failure setup went on from before its questions is not why a later step failed.
    this.#close();
    this.#unshown += this.#reports.reduce((count, report) => count + 1 + report.more.length, 0);
    this.#step = '';
    this.#reports = [];
  }

  stdout(chunk) { this.#out.push(chunk); this.#finders[0]?.push(chunk); }
  stderr(chunk) { this.#err.push(chunk); this.#finders[1]?.push(chunk); }
  inputBroke() { this.#inputBroke = true; }

  #errorLine(raw) {
    const line = raw.replace(MARKS, '');
    const [, label, text] = LABELLED.exec(line) || [];
    if (label) this.#report({ label, text, more: [] });
    else if (WARNING.test(line)) this.#warning(line);
    else if (/^Question bank pause is intentional\./.test(line)) this.#open = null;
    else if (this.#open && this.#open.more.length < SHOWN_MAX) this.#open.more.push(line);
    else if (line.trim()) this.#unshown += 1;
  }

  #report(report) {
    this.#close();
    this.#open = report;
    this.#reports.push(report);
    // The first and the last are kept: a step's own line can stand before those of a helper it quotes.
    if (this.#reports.length > SHOWN_MAX) {
      this.#reports.splice(SHOWN_MAX / 2, 1);
      this.#reportsLeftOut += 1;
    }
  }

  // A warning under a report can be a line that the report quotes, so it stays there until the end tells (#close).
  #warning(line) {
    if (this.#open && this.#open.more.length < SHOWN_MAX) this.#open.more.push(line);
    else if (this.#warnings.length < SHOWN_MAX) this.#warnings.push(line);
    else this.#unshown += 1;
  }

  // Only the last report of a run that ends with setup's own words keeps the lines under it: text between two can be
  // another program's. A warning among them is one of its own then.
  #close() {
    const under = this.#open?.more.splice(0) || [];
    this.#open = null;
    for (const line of under) {
      if (WARNING.test(line)) this.#warning(line);
      else if (line.trim()) this.#unshown += 1;
    }
  }

  // Every failure line, and the lines under the last one when they are setup's own.
  #said(own) {
    const lines = this.#reports.map((report) => report.text);
    if (this.#reportsLeftOut) lines.splice(SHOWN_MAX / 2, 0, `[${this.#reportsLeftOut} more failure lines not shown]`);
    return [...lines, ...(own && this.#reports.at(-1)?.more || [])].join('\n').trimEnd();
  }

  #details(status) {
    const own = endsInOwnWords(status);
    const said = this.#said(own);
    return screen([
      this.#step && `Last step started: ${this.#step}`,
      this.#inputBroke && 'The answers sent to setup broke off before their end.',
      own && said ? `Reason: ${said}` : `Setup gave no reason${Number.isInteger(status) ? ` (exit code ${status})` : ''}.`,
      !own && said && `Failures printed before it ended:\n${said}`,
    ].filter(Boolean).join('\n'), this.#home);
  }

  // What was wrong with the answer (answerIn), when only that ended the run. Setup reads the answer before
  // its first step, so once a step has started the same words are about something else.
  #answer(status) {
    const [report, ...others] = this.#reports;
    if (this.#kind !== 'questions' || others.length || !report || this.#step) return '';
    const answer = answerIn(report.text);
    const ended = { missing: [PAUSED, 'SETUP PAUSED'], refused: [1, 'FAIL'] }[answer] || [];
    return ended[0] === status && ended[1] === report.label ? answer : '';
  }

  // How the run ended. failure: what to throw, or null. notes: what to print first.
  end(status, signal) {
    this.#out.end();
    this.#err.end();
    if (signal || !endsInOwnWords(status)) this.#close();
    const notes = this.#warnings.map((line) => screen(line, this.#home));
    const finished = !signal && (status === 0 || status === ACTION_REQUIRED);
    const stopped = (message, details = this.#details(signal ? null : status)) => new SetupStepError(`${message} ${MAY_HAVE_CHANGED}`, details);
    const answer = signal ? '' : this.#answer(status);
    let failure = null;
    if (this.#finders.some((finder) => finder.found)) {
      failure = stopped('Managed setup printed setup questions after its control receipt said there were none.', finished ? '' : undefined);
    } else if (signal) {
      failure = stopped(`Setup was stopped ${AFTER[this.#kind]}, before it finished.`);
    } else if (answer === 'missing') {
      notes.push(`SETUP PAUSED: Managed setup displayed the complete question bank and requires additional approved answers.\n${this.#details(status)}`);
    } else if (answer === 'refused') {
      failure = new SetupStepError('Setup did not accept the answer, and had not started any step. Ask the user for a new answer.', this.#details(status));
    } else if (this.#kind === 'questions' && status === PAUSED) {
      notes.push(`SETUP PAUSED: Setup stopped ${AFTER.questions}, before it finished. ${MAY_HAVE_CHANGED}\n${this.#details(status)}`);
    } else if (!finished) {
      failure = stopped(`A setup step failed ${AFTER[this.#kind]}.`);
    }
    if (finished && this.#reports.length) notes.push(screen(`Setup went on to its end after a step reported:\n${this.#said(false)}`, this.#home));
    if (this.#unshown) notes.push(`Not shown: ${this.#unshown} other line${this.#unshown === 1 ? '' : 's'} of setup's error output, which can hold private details.`);
    return { failure, notes: notes.map((note) => `${note}\n`).join('') };
  }
}

// ---- the end of a setup run ----------------------------------------------------------------------

const UNAPPLIED = /Selected helper setting remains unapplied/;
const MISSING = /Setup question bank requires|must be one of|requires a path answer|requires a helper-count answer|require the exact approval answer/;
const REFUSED = /question bank (?:reference|(?:changed-only )?answer|row \S+ is already set)|question bank received unexpected|etup answers require the displayed|Setup did not read that change|That choice needs a value|need your Enter at the RAM prompt|requires a positive day-count answer|requires a (?:positive|non-negative) integer|cannot limit helpers to zero|setup input exceeded the bounded transport limit|update source cannot be preserved/;

// What setup's own words say of the answers: 'missing' (setup waits for one), 'refused' (it cannot take the one
// it got), 'unapplied' (a helper setting, which names its own next step) or ''. Words that setup quotes from a
// failed command are that command's.
function answerIn(message) {
  const [own] = String(message).split('\n')[0].split(' failed with exit code ');
  if (UNAPPLIED.test(own)) return 'unapplied';
  if (MISSING.test(own)) return 'missing';
  return REFUSED.test(own) ? 'refused' : '';
}

// Prints why setup stopped and returns its exit code, for both files setup can be started from. The message can hold
// a failed command's own words, and no parent setup hides a key in them when this run has none.
function reportSetupError(error, write = console.error) {
  const { message } = error;
  // Another program can have left a line without its end. The parent setup takes a report only from the start of a line.
  if (Number(process.env.AI_AGENT_TOOLKIT_MANAGED_DELEGATION_DEPTH || 0) > 0) write('');
  const answer = error.code === STEP_FAILED ? '' : answerIn(message);
  if (answer !== 'missing' && answer !== 'unapplied') {
    write(hideSecrets([`FAIL: ${message}`, error.code === STEP_FAILED && error.details].filter(Boolean).join('\n')));
    return 1;
  }
  write(hideSecrets(`SETUP PAUSED: ${message}`));
  if (answer === 'missing') {
    write('Question bank pause is intentional. Ask the user for the missing setup answers; do not rerun with --yes-recommended unless the user explicitly requested recommended defaults.');
  }
  return PAUSED;
}

module.exports = { WorkAfterQuestions, SetupStepError, reportSetupError, hideSecrets, screen };
