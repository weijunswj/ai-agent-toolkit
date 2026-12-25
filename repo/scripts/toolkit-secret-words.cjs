'use strict';

// The one reader of Toolkit's own text for passwords and tokens. Setup, its plugin helpers, the background updater and
// the parts they call send what they print, save or put into JSON through it, before any cut to a length.

const { PATTERNS } = require('../../skills/secure-ci-cd/scripts/secret-patterns.cjs');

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
// A value whose end is clear: hidden already, in quotes or in brackets.
const CLEAR_END = /<hidden>|\\{0,3}["']|[{[@]/y;
// What can stand before a name that starts its line: list signs, a time, labels ("FAIL: ", "[main] ") and a quote.
const LINE_START = /[ \t]*(?:- +)*(?:(?:[\w.-]{1,40}:|\[[^\]\n]{1,40}\]|\d[\d:.,TZ+-]{0,40}) +)*["']?/y;
const LIST_SIGNS = /[ \t]*(?:- +)*/y;
const LOOK = 2000; // how far a line is read for the quotes round a value, so a long line is read once

const readAt = (pattern, text, at) => { pattern.lastIndex = at; return pattern.exec(text); };
const lineStart = (text, at) => { let start = at; while (start > 0 && at - start <= LOOK && text[start - 1] !== '\n') start -= 1; return start; };
const lineEnd = (text, at) => { const end = text.indexOf('\n', at); return end < 0 ? text.length : end; };
const slashesBefore = (text, at) => { let count = 0; while (text[at - 1 - count] === '\\') count += 1; return count; };

// Is the quote at `at` a part of the text it stands in? Then the quotes after it on its line do not pair: one of them
// is the end.
const endsLater = (text, at) => text.slice(at + 1, at + LOOK).split('\n', 1)[0].split(text[at]).length % 2 === 0;

// Where the quote at `at` closes on its own line, or -1.
function closeOnLine(text, at) {
  let close = at + 1;
  while (close < text.length && text[close] !== text[at] && text[close] !== '\n') close += 1;
  return text[close] === text[at] ? close : -1;
}

// Where a text in quotes ends: after its end quote, also on a later line, or else at the end of everything.
// at: after its first quote, which had `slashes` backslashes before it. A quote that is part of the text has more, but
// inside single quotes a backslash can be just that: 'C:\' is whole (bare). `" in PowerShell and ^" in cmd are a quote
// in the text as well.
function quoteEnd(text, at, quote, slashes, bare = quote === "'") {
  for (let end = text.indexOf(quote, at); end >= 0; end = text.indexOf(quote, end + 1)) {
    const before = Math.min(slashesBefore(text, end), end - at);
    const closes = before < slashes || (before - slashes) % (2 * (slashes + 1)) === 0;
    const marked = quote === '"' && end > at && '`^'.includes(text[end - 1]);
    if (closes && !(marked && endsLater(text, end))) return end + 1;
    if (!closes && bare && ENDS_VALUE.test(text[end + 1] || ' ') && !endsLater(text, end)) return end + 1;
  }
  return text.length;
}

// Where a word ends: at a space, but not at one in quotes (ab"c d"). stop: a pattern it does not run over.
function plainWordEnd(text, from, stop) {
  let at = from;
  while (at < text.length && IN_WORD.test(text[at]) && !(stop && readAt(stop, text, at))) {
    const opens = /["']/.test(text[at]) && !ENDS_VALUE.test(text[at + 1] || ' ');
    const close = opens ? closeOnLine(text, at) : -1;
    at = close < 0 ? at + 1 : close + 1;
  }
  return at;
}

// The same word as a shell reads it: a quote or a space after a backslash is part of it, and so is a text in quotes
// that starts right after one that ended: 'a'\''b c', 'a''b c'. outer: the quote the value itself started with.
function shellWordEnd(text, from, stop, outer) {
  let at = from;
  let joined = Boolean(outer);
  while (at < text.length && IN_WORD.test(text[at]) && !(stop && readAt(stop, text, at))) {
    const sign = text[at];
    if (sign === '\\' && /["' ]/.test(text[at + 1] || '')) {
      joined = text[at + 1] !== ' ';
      at += 2;
      continue;
    }
    const goesOn = joined && (!outer || sign === outer);
    joined = false;
    if (/["']/.test(sign) && (goesOn || !ENDS_VALUE.test(text[at + 1] || ' '))) {
      const close = goesOn && outer ? text.indexOf(sign, at + 1) : closeOnLine(text, at);
      if (close < 0 && goesOn && outer) return text.length;
      joined = close >= 0;
      if (joined) at = close;
    }
    at += 1;
  }
  return Math.min(at, text.length);
}

const wordEnd = (text, from, stop, outer) => Math.max(plainWordEnd(text, from, stop), shellWordEnd(text, from, stop, outer));
const plainEnd = (text, at) => at + readAt(/\S*/y, text, at)[0].length;

// A value goes on past its end quote or bracket when more is glued to that.
const gluedEnd = (text, at, stop, outer) => (at >= text.length || ENDS_VALUE.test(text[at]) ? at : wordEnd(text, at, stop, outer));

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
  const end = gluedEnd(text, quoteEnd(text, at + opened.length, quote, slashes.length), undefined, slashes ? undefined : quote);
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

// From the line at `from` on, the end of the last line that is further in than `own`, or else `at`. items: the items
// of a list may stand at `own` itself.
function insetEnd(text, from, at, own, items) {
  let end = at;
  for (let line = from; line < text.length; line = lineEnd(text, line) + 1) {
    const by = readAt(/[ \t]*/y, text, line)[0].length;
    if (line + by >= lineEnd(text, line)) continue;
    if (by < own || (by === own && !(items && text.startsWith('- ', line + by)))) break;
    end = Math.max(end, lineEnd(text, line));
  }
  return end;
}

// The lines that belong to the name at `name`, from the line of `at` on: those further in than its own line, and
// the items of a list right under it.
function linesEnd(text, name, at) {
  return insetEnd(text, lineStart(text, at), at, readAt(/[ \t]*/y, text, lineStart(text, name))[0].length, true);
}

// A value on the line of its name goes on in the lines below that are further in than that name (YAML), when the name
// starts its line.
function goesOnBelow(text, name, end) {
  const line = lineStart(text, name);
  if (name - line > LOOK || line + readAt(LINE_START, text, line)[0].length < name) return end;
  return insetEnd(text, lineEnd(text, end) + 1, end, readAt(LIST_SIGNS, text, line)[0].length, false);
}

// Where the value of the name at `name` ends. at: where it starts.
function valueEnd(text, at, name) {
  let start = at;
  while (start < text.length && readAt(INNER, text, start)) start = INNER.lastIndex;
  const under = readAt(LINES_UNDER, text, start);
  if (under) return linesEnd(text, name, lineEnd(text, start + under[0].length));
  const end = '{['.includes(text[start] || ' ') ? groupEnd(text, start) : oneEnd(text, start);
  if (text.slice(name, start).includes('\n')) return Math.max(end, linesEnd(text, name, start));
  return readAt(CLEAR_END, text, start) ? end : goesOnBelow(text, name, end);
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

// The signs at the end of a hidden part that close what was opened before it on its line: the quote round an address
// or an option. They are no part of the value, and a command needs them to run.
const CLOSERS = /(?:\\{0,3}["']|[)\]},;:.!>])+$/;
const CLOSER = /\\{0,3}["']|[)\]},;:.!>]/g;
function closingSigns(text, at, end) {
  const [tail] = CLOSERS.exec(text.slice(Math.max(at + 1, end - 20), end)) || [];
  if (!tail || !/["'>]/.test(tail)) return '';
  if (readAt(OPEN_QUOTE, text, at) && tail.split(/["'>]/).length === 2) return ''; // the value's own end quote
  const open = [];
  const line = text.slice(lineStart(text, at), at);
  for (const { 0: sign, index } of line.matchAll(/\\{0,3}["']|<(?=[a-z])|>/gi)) {
    const closed = open.lastIndexOf(sign);
    if (closed >= 0) open.length = closed;
    else if (sign === '<') open.push('>');
    else if (sign !== '>' && !(sign === "'" && /\w/.test(line[index - 1] || ''))) open.push(sign);
  }
  const signs = [...tail.matchAll(CLOSER)];
  const kept = signs.find(({ 0: first }, from) => {
    const left = [...open];
    return /["'>]/.test(first) && signs.slice(from).every(({ 0: sign }) => !/["'>]/.test(sign) || left.pop() === sign);
  });
  return kept ? tail.slice(kept.index) : '';
}

// Each reader below takes a text and returns the parts to hide in it: [from, to, what stays behind it, how many of its
// last signs are shown all the same, though the readers after it do not see them].

// What follows each opening. endOf(text, at, part): where that ends, or `at` when nothing is secret.
// part: where the name starts, the quote that opened (group 1), and what endOf adds: the end quote, which stays (keep).
function hide(opening, endOf) {
  OPENINGS.push({ opening, endOf });
  return (text) => {
    const parts = [];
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
      parts.push([at, last, end === own && part.keep || closingSigns(text, at, last)]);
      opening.lastIndex = last;
    }
    return parts;
  };
}

// Each match, whole or behind its group 1.
const swap = (pattern, behind) => (text) => Array.from(text.matchAll(pattern), (found) => [found.index + (behind ? found[1].length : 0), found.index + found[0].length, '']);

// What the readers hide one after the other, each in what the ones before it left. Returns the parts as places in
// `text` itself.
function partsHidden(text, readers) {
  const parts = [];
  let left = text;
  let places = Array.from({ length: text.length + 1 }, (_, at) => at); // of each sign of `left`
  for (const read of readers) {
    const found = read(left);
    if (!found.length) continue;
    let [shown, from] = ['', 0];
    const now = [];
    const show = (to) => { shown += left.slice(from, to); for (let at = from; at < to; at += 1) now.push(places[at]); };
    for (const [at, to, stays, closers = 0] of found) {
      show(at);
      let end = to;
      for (let sign = stays.length - 1; sign >= 0 && end > at && left[end - 1] === stays[sign]; sign -= 1) end -= 1;
      parts.push([places[at], places[end - closers]]); // an empty password is a part too
      shown += HIDDEN + stays;
      for (let sign = 0; sign < HIDDEN.length; sign += 1) now.push(places[at]);
      for (let sign = stays.length; sign > 0; sign -= 1) now.push(places[Math.max(end, to - sign)]);
      from = to;
    }
    show(left.length);
    now.push(text.length);
    [left, places] = [shown, now];
  }
  return parts;
}

// A quote or angle bracket that closes something: what follows it ends a text as well. One inside a password has more
// of the password after it.
const CLOSES = /<\/|["'<>][)\]}>"'`\\]*(?:[ \t\n\u00a0]|$|[,;:.!?]+(?:$|[ \t\n\u00a0"'[{\\]))/y;
const CLOSING_RUN = /[)\]}>"'`\\]*/y; // the signs of one run close alike
// A scheme and all the slashes after it, of either kind: a path reader makes https:/ or https:\ of the start of an
// address. A drive (C:/), also behind file:///, is no address, so for these two it takes the two slashes of one.
const ANY_SLASHES = /\b(?:(?!file:[\\/]+[a-z]:)([a-z][a-z0-9+.-]{1,20}):(?:[\\/]*\/|\\+)|(?:[a-z]|file):(?:\\{0,3}\/){2})/gi;
const TWO_SLASHES = /\b([a-z][a-z0-9+.-]{0,20}):(?:\\{0,3}\/){2}/gi;
// What follows the ":" when that is a port: group 1 is the port in front of a path.
const PORT = /(\d+\/)|\d*["'<>)\]},:;.\\]*/y;
const PORT_BACK = /(\d+[\\/])|\d*["'<>)\]},:;.\\]*/y;
// A host that an address can end after, with a port or not.
const HOST = /(?:\[[\da-f:.]+\]|localhost|[\w-]+(?:\.[\w-]+)+|(?=\/))(?::\d+)?(?=["'<>/?#\\])/iy;
// A name that is no whole host has a password after it, also digits and a "/", when a whole host stands after the last
// "@": me:80/x@example.test. With a dot in the name (example.test:80/x@y.test) it can be a port as well, and stays.
const WHOLE_HOST = /^(?:localhost|(?:[\w-]+\.)+[a-z]{2,})(?![\w.-])/i;
const NO_HOST_NAME = /^(?!localhost$)[^.[]*$/i;
// In ssh a name alone is no secret: the key is, and that never stands in the address.
const SSH = /^(?:[a-z]+\+)?ssh(?:\+[a-z]+)?$|^sftp$/i;
const PLAIN_USER = /^[\w.-]{1,32}$/;

// The first place of each kind from `at` on. Each is looked for from where the last one was, so a line full of addresses
// is read once.
function placesAhead(text) {
  const kept = {};
  const first = (kind, at, look) => {
    if (!(kept[kind] >= at)) kept[kind] = look();
    return kept[kind];
  };
  const find = (pattern, at) => readAt(pattern, text, at)?.index ?? text.length;
  const closing = (at, behindHost) => {
    let host = !behindHost;
    for (let sign = at; sign < text.length; sign += 1) {
      if (behindHost && text[sign] === '@') host = readAt(HOST, text, sign + 1);
      else if (host && '"<>'.includes(text[sign])) {
        if (readAt(CLOSES, text, sign)) return sign;
        sign += readAt(CLOSING_RUN, text, sign + 1)[0].length;
      }
    }
    return text.length;
  };
  return {
    at: (at) => first('at', at, () => find(/@/g, at)),
    query: (at) => first('query', at, () => find(/[?#]/g, at)),
    line: (at) => first('line', at, () => lineEnd(text, at)),
    word: (at) => first('word', at, () => addressWord(text, at)),
    // A quote or bracket that closes, and one that does so behind an "@" and a whole host. at: that of an "@".
    close: (at) => first('close', at, () => closing(at, false)),
    closeBehindHost: (at) => first('closeBehindHost', at, () => closing(at, true)),
    // The last "@" before `end`, and whether a whole host stands behind it.
    lastAt: (end) => {
      if (kept.end !== end) {
        const last = text.lastIndexOf('@', end - 1);
        Object.assign(kept, { end, last, host: WHOLE_HOST.test(text.slice(last + 1, end)) });
      }
      return kept;
    },
  };
}

// The sign-in part of a web address, also when the password holds "@", "/" or a quote, or goes on over a break mark: to
// the last "@" when a name and ":" come first, unless that is a port, else to the last "@" that no "/" comes before.
// An address ends at a quote or bracket that closes, behind a whole host. With only "\" after its scheme, a "\" is a "/"
// there too (https:\example.test\x@1), but not in a name with a ":" after it, which can hold a domain (a.test\me:...).
// spaces: also a password with a space in it, up to the next "@" on the line.
const addressSignIns = (scheme, spaces) => (text) => {
  const ahead = placesAhead(text);
  const parts = [];
  scheme.lastIndex = 0;
  for (let found = scheme.exec(text); found; found = scheme.exec(text)) {
    const at = scheme.lastIndex;
    const next = ahead.at(at);
    if (next === text.length) break;
    const word = ahead.word(at);
    if (next > (spaces ? ahead.line(at) : word)) continue;
    const back = !found[0].includes('/');
    const host = readAt(HOST, text, at);
    const name = at + readAt(/\[[\da-f:.]+\]|[^/:]*/iy, text, at)[0].length;
    const slash = at + readAt(back ? /[^\\/]*/y : /[^/]*/y, text, at)[0].length;
    let end = text[name] === ':' ? word : Math.min(word, slash);
    end = Math.min(end, host && ahead.close(at) < next ? ahead.close(at) : ahead.closeBehindHost(next));
    const behind = next < end ? ahead.lastAt(end) : { last: -1 };
    let { last } = behind;
    let password = text[name] === ':' && end > name + 1 && !(spaces && (back ? '\\/' : '/').includes(text[name + 1]));
    if (password) {
      // A name that is no host has a password after it, also digits and a "/".
      const [port, beforePath] = readAt(back ? PORT_BACK : PORT, text, name + 1);
      if (beforePath) password = last >= 0 && ahead.query(name) > next && behind.host && NO_HOST_NAME.test(text.slice(at, name));
      else password = name + 1 + port.length < end;
    }
    if (spaces) last = password && last < 0 ? text.lastIndexOf('@', addressWord(text, ahead.at(end)) - 1) : -1;
    else if (!password || last < name) last = next < Math.min(end, slash) ? text.lastIndexOf('@', Math.min(end, slash) - 1) : -1;
    if (last <= at || (SSH.test(found[1]) && PLAIN_USER.test(text.slice(at, last)))) continue;
    // A value that starts in the part, behind the name of the sign-in, goes whole: ?token=a@b. The quote that closes
    // the address behind that value is shown, but only at the end: seen by the readers after this one, it would make
    // quotes pair otherwise and could show a value.
    let shown = 0;
    if (scheme === ANY_SLASHES) {
      last = pastOpenings(text, text[name] === ':' ? Math.min(name + 1, last) : at, last);
      shown = closingSigns(text, at, last).length;
    }
    parts.push([at, last, '', shown]);
    scheme.lastIndex = last;
  }
  return parts;
};
const addressWord = (text, at) => at + readAt(/[^ \t\n\u00a0]*/y, text, at)[0].length;
const afterName = (text, at, { name }) => valueEnd(text, at, name);
const restOfLine = (text, at, { name }) => Math.max(lineEnd(text, at), valueEnd(text, at, name));

// One part of an address after its "?", also with a raw quote in it.
function parameterEnd(text, at) {
  if (text.startsWith(HIDDEN, at)) return at + HIDDEN.length;
  let end = at;
  while (end < text.length && !/[&# \t\n\u00a0]/.test(text[end]) && !readAt(CLOSES, text, end)) end += 1;
  return end;
}

// ---- a sign-in: name:password, where either can be missing ---------------------------------------
// curl's short option can stand behind others that take no value (-sSu), and -U is the one for a proxy.
const SHORT = '-[0-46BGIJLMNORSVZafgijklnpqsv#]*[uU]';
const SIGN_IN = `(?:${SHORT}|--(?:proxy-)?user)`;
// PowerShell's -Uri:https://... is no sign-in.
const NOT_URI = String.raw`(?!ri:\\{0,3}["']?https?:)`;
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
  return gluedEnd(text, end, NEXT_SIGN_IN, opened.length === 1 ? opened : undefined);
}

const SIGN_INS = [
  // Without a password the name is the secret: an access token is passed as "token:".
  swap(new RegExp(String.raw`(${QUOTE_AFTER})${QUOTED_NAME}(?=:\1)`.replaceAll('\\1', '\\2'), 'g'), true),
  swap(new RegExp(String.raw`(${QUOTE_BEFORE})${QUOTED_NAME}(?=:\1)`.replaceAll('\\1', '\\2'), 'g'), true),
  swap(new RegExp(String.raw`((?<![\w-])${SIGN_IN}(?:${SAME_LINE}+|=))${PLAIN_NAME}(?=:${SAME_LINE}*(?:-|https?:|\n|$))`, 'g'), true),
  swap(new RegExp(String.raw`((?<![\w-])${SHORT}${NOT_URI})[^\s:"'=-][^\s:"'=]*(?=:${SAME_LINE}+(?:-|https?:))`, 'g'), true),
  hide(new RegExp(String.raw`${QUOTE_AFTER}(?:${QUOTED_NAME}:|(?<=[\s=,]${QUOTE}):${PASSWORD_NEXT}|:(?=[^\s"']+\1))`, 'g'), toQuote),
  hide(new RegExp(String.raw`${QUOTE_BEFORE}(?:${QUOTED_NAME})?:`, 'g'), toQuote),
  hide(new RegExp(String.raw`(${QUOTE})${SHORT}${NOT_URI}[^\s:"'=]*:(?=\S)`, 'g'), toQuote),
  hide(new RegExp(String.raw`(?<![\w-])(?:${SIGN_IN}(?:\s+|=)${PLAIN_NAME}|${SIGN_IN}(?:${SAME_LINE}+|=)|${SHORT}${NOT_URI}(?:[^\s:"'=-][^\s:"'=]*)?):${PASSWORD_NEXT}`, 'g'), oneEnd),
];

const PRIVATE_KEY = swap(/-----BEGIN [A-Z ]{0,40}PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z ]{0,40}-----|$)/g);
const VALUES = [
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
  // Also with each in quotes, as in a list: "--token", "abc".
  hide(new RegExp(String.raw`(?<![\w-])--?(?:[\w-]{0,60}[_-])?(?:password|passwd|passphrase|pass|token|api-?key|access-?key|secret)(?:\s+|${QUOTE}(?:\s*,\s*|\s+)(?=${QUOTE}))`, 'gi'), (text, at) => valueEnd(text, at, at)),
  ...SIGN_INS,
  // The parts of a web address that let someone in.
  hide(/[?&#](?:sig|sas|key|code|auth)=/gi, parameterEnd),
  swap(new RegExp(String.raw`\b((?:bearer|basic)\s+)(?=\S)[A-Za-z0-9._~+/=${BREAK_MARKS}-]{8,}`, 'gi'), true),
  ...PATTERNS.filter((pattern) => !pattern.next).map((pattern) => swap(pattern.regex)),
  // The same providers' keys at a length the shared list does not name.
  swap(/\b(?:[rs]k-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{8,}|github_pat_\w{8,}|glpat-[\w-]{8,}|xox[a-z]-[A-Za-z0-9-]{8,}|(?:AKIA|ASIA)[0-9A-Z]{12,}|npm_[A-Za-z0-9]{16,}|AIza[\w-]{35,}|eyJ[\w-]{8,}(?:\.[\w-]+)+)/g),
];
// An address is read first, so that its password goes whole, but that can take away the name by which a value is known.
// So the text is read twice, with the addresses of two slashes alone and with all, and what either hides is hidden.
const READINGS = [TWO_SLASHES, ANY_SLASHES].map((scheme) => [PRIVATE_KEY, addressSignIns(scheme, false), ...VALUES, addressSignIns(scheme, true)]);

// Colour codes and control signs leave the text first, so that none stands inside a value.
const withoutControls = (text) => String(text).replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
  .replace(new RegExp(`[${BREAK_MARKS}]`, 'g'), ' ');

function hideSecrets(text) {
  const read = withoutControls(text).replace(/[\\^]\n|(?<=[ \t])`\n/g, ([sign]) => BREAK_MARKS[BREAK_SIGNS.indexOf(sign)]);
  const parts = READINGS.flatMap((readers) => partsHidden(read, readers)).sort(([a, aEnd], [b, bEnd]) => a - b || bEnd - aEnd);
  let [shown, from] = ['', 0];
  for (const [index, [at, to]] of parts.entries()) {
    if (at === parts[index - 1]?.[0]) continue; // the longest of those that start here came before it
    if (at >= from) shown += read.slice(from, at) + HIDDEN;
    from = Math.max(from, to);
  }
  return (shown + read.slice(from)).replace(new RegExp(`[${BREAK_MARKS}]`, 'g'), (mark) => `${BREAK_SIGNS[BREAK_MARKS.indexOf(mark)]}\n`);
}

// Does hideSecrets hide anything in this text? A colour code that leaves is no secret.
const holdsSecret = (text) => hideSecrets(text) !== withoutControls(text);

// The same for data that is printed or saved: each text in it, all that stands under a name that says it is secret, and
// the value that follows its option in a list (["--token", "abc"]) or stands beside its name ({ name: "TOKEN", value: "abc" }).
function hideInData(value, secret = false) {
  if (typeof value === 'string') return secret && value ? HIDDEN : hideSecrets(value);
  if (typeof value === 'number') return secret ? HIDDEN : value;
  if (Array.isArray(value)) return value.map((item, index) => hideInData(item, secret || followsOption(value[index - 1], item)));
  if (!value || typeof value !== 'object') return value;
  if (typeof value.toJSON === 'function') return hideInData(value.toJSON(), secret); // a date
  const pair = [value.name, value.key].some((name) => typeof name === 'string' && namesSecret(name));
  return Object.fromEntries(Object.entries(value).map(([name, held]) => [hideSecrets(name),
    hideInData(held, secret || namesSecret(name) || (pair && name === 'value'))]));
}

const namesSecret = (name) => hideSecrets(`${name}: x`) !== `${hideSecrets(name)}: x`;
function followsOption(option, item) {
  return typeof option === 'string' && /^(?:string|number)$/.test(typeof item) && /^--?[a-z]/i.test(option)
    && hideSecrets(`${option} ${item}`) !== `${withoutControls(option)} ${hideSecrets(item)}`;
}

// What a program of Toolkit's own prints with.
const say = Object.freeze({
  log: (text = '') => console.log(hideSecrets(text)),
  warn: (text = '') => console.warn(hideSecrets(text)),
  error: (text = '') => console.error(hideSecrets(text)),
  json: (value, indent = 2) => console.log(JSON.stringify(hideInData(value), null, indent)),
});

module.exports = { HIDDEN, hideSecrets, holdsSecret, hideInData, say };
