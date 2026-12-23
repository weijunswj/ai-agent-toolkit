'use strict';

// How a shell splits a command's text before it reads a word, for bash and for PowerShell: which characters its quotes and
// escapes keep in a word, where its comments and heredoc bodies stand, and which lines it joins. The shared reader of a shell
// call (toolkit-shell-call.cjs) loads this and hands it on. It only reads the text it is given, and never runs it.

// The readers take ordinary text a run at a time, not a character at a time: a command near the read
// limit is a million characters, and a string grown by one for each costs more than reading them.
// The run `pattern` (sticky: characters its reader gives no meaning) finds at `at`, or ''.
function runAt(pattern, text, at) {
  pattern.lastIndex = at;
  return pattern.test(text) ? text.slice(at, pattern.lastIndex) : '';
}

// The hard end of a loop that sets its own place: each next place goes through `to`, and one that is not further on ends the
// read, which the checks refuse with this reason. Named failure: an empty group sent one back to the place it stood at, so the
// hook never answered, and the call ran unchecked once the hook's time was up.
const READ_STUCK = 'Toolkit could not read this shell command: its reader stopped moving on at one place in it, so it was refused. Write it as simpler commands, or put the text in a file first.';
class Onward {
  #last;
  constructor(from = 0) { this.#last = from; }
  to(at) {
    if (!(at > this.#last)) throw Object.assign(new Error(READ_STUCK), { code: 'SHELL_READ_STUCK' });
    this.#last = at;
    return at;
  }
}

// Where a command's text is not command text: its comments, the bodies of its heredocs and here-strings, and the separators a
// closed quote or an escape keeps inside a word. One pass, split as the shell itself splits a text before it reads a word:
//   - bash: a backslash outside quotes, in "..." and in $'...' keeps the next character (so two are one kept backslash), and
//     single quotes take no escape. PowerShell: the backtick is the escape and a backslash is text, a quote doubled inside
//     its own kind is one character, and <# #> is a comment too;
//   - $(...), and bash's backtick span and ${ ...; }, have quotes of their own, inside double quotes and a heredoc's body too. In
//     bash a case pattern's ) closes no $(...);
//   - bash's ${...} is part of its word to its own }: no comment or heredoc starts in it, and its quotes pair with each other. In
//     double quotes a single quote is text there, but for a pattern (${x%'"'}). PowerShell's ${...} is a name to the next };
//   - a comment starts where a word would and ends with its line; a body ends at its marker's own line, and one whose marker
//     never comes is no body. A quote or ${ that never closes keeps nothing. PowerShell ends a word where the quote or $(...) it
//     started with closes, so a comment may start there; inside a word, <# and # are text.
// Gives `kept`, those separators' places; `swaps`, what a place is read as for a reader that knows no case and no ${ ...; };
// `values`, each ${...} and the commands in it ({ from, to, commands }); `cuts`, the comments and bodies in order ({ from, to,
// body, comment, fills, opener }: a body ends at `body`, where its marker's line starts, `fills` says the shell fills in what
// stands in it, and `opener` is where a here-string starts); and `comments`, the place each comment ends, those inside a body
// among them. `prose` reads a body as its text, whose quotes are no quotes. `tight` reads a # glued to a value in PowerShell
// (`$y = $x#it's`) as a comment, as an expression does; without it the # is text, as in a command's words.
// Not covered: a shift (1<<B) in arithmetic that spans lines, or 256 characters from the bracket it stands in, which is read as
// a heredoc where its word stands on a later line alone.
const KEPT_SEPARATOR = /[;|&\r\n()]/;
const LAYOUT_RUN = { '': /[^\s"'`\\$#<@;&|(){}\u2018-\u201e]+/y, "'": /[^'`\u2018-\u201b;|&\r\n()]+/y, '"': /[^"`\\$;|&\r\n()\u201c-\u201e]+/y, $: /[^'`\\;|&\r\n()]+/y, prose: /[^`\\$]+/y };
const HEREDOC = /<<(-?)[ \t]*((?:\\[^\r\n]|'[^'\r\n]*'|"[^"\r\n]*"|[^\s;&|()<>'"\\`])+)/y;
const HERE_STRING = /@(['"])[ \t]*\r?\n/y;
const MOST_NESTED_BODIES = 4;
// A ${...} that takes a pattern: ${x%y}, ${x#y}, ${x/y/z}, ${x^y}, ${x,y}, ${x~y}, with an index (which may hold one: ${x[a[0]]%y})
// or a ! before the name.
const TAKES_PATTERN = /\$\{!?(?:\w+|[-@*#?$!])(?:\[(?:[^[\]\n]|\[[^[\]\n]{0,64}\]){0,64}\])?[#%/^,~]/y;
// Whether a << at `at` is a shift in bash's ((...)), $((...)), $[...] or name[...] on its line, which opens no heredoc.
function shifts(text, at) {
  const [line] = text.slice(Math.max(0, at - 256), at).split('\n').slice(-1); const [rest] = text.slice(at, at + 256).split('\n', 1);
  return [['((', '))'], ['[', ']']].some(([opens, ends]) => {
    const from = line.lastIndexOf(opens);
    return from >= 0 && !line.includes(ends, from) && rest.includes(ends) && (opens === '((' || /[\w$]/.test(line[from - 1] || ''));
  });
}
const VALUES = { value: true, pattern: true };
// The words of bash after which a command, or a } that ends some, may start, as after a separator; and a name coproc gives.
const LEADS_COMMAND = /^(?:!|then|do|else|elif|if|while|until|time|-p|coproc|fi|done|esac|\]\])$/;
const NAMES_COPROC = /\bcoproc[ \t]+\w+[ \t]+$/;
// What a comment may stand glued to in a PowerShell expression: a variable, a number, a [type], a closed quote or bracket, an
// operator. In a command's own words the same # is text, and nothing here says which it is, so `tight` is a reading of its own.
const BEFORE_TIGHT = /(?:[\])}"'=+*/%,-]|(?:^|[^\w$.:-])(?:\$[\w:]+|\d[\w.]*)(?:\.\w+)*)$/;
function shellLayout(text, { powershell = false, prose = false, tight = false } = {}, nested = 0) {
  const kept = []; const swaps = new Map(); const values = []; const cuts = []; const comments = []; const waiting = []; const frames = [];
  const singles = powershell ? /['\u2018-\u201b]/ : /'/; const doubles = powershell ? /["\u201c-\u201e]/ : /"/;
  const escape = powershell ? '`' : '\\';
  // The quote open here ('' for none) and where `kept` stood when it opened; what is around it ('(' for $(...), '`' for a
  // backtick span, '{' for ${ ...; }, 'value' or 'pattern' for ${...}, '' for nothing), where `kept` stood when that opened and
  // how deep its brackets are, and each case command open in it, innermost last; whether a word is under way; whether the quote or
  // $(...) open here started its word; and whether a command starts here.
  let quote = prose ? 'prose' : ''; let mark = 0; let kind = ''; let start = 0; let depth = 0; let cases = []; let glued = false; let first = false; let fresh = true;
  // The ${...} under way that stands in no other one but by way of a command: where it starts, and the $(...), backtick spans and
  // ${ ...; } in it, whose commands run ({ from, to }). Each of those starts with none under way, so a ${...} in it is its own.
  let value = null;
  // Where the backtick span under way ends: at its next unescaped backtick, whatever quote or $(...) stands open inside it.
  // A heredoc opened inside it has no body after it.
  let spanEnd = Infinity; let outside = 0;
  const enter = (opened, at) => {
    if (!quote) first = !glued;
    frames.push({ quote, mark, kind, start, depth, cases, first, value });
    if (VALUES[opened]) value ??= { from: at, commands: [] }; else { value?.commands.push({ from: at, to: at }); value = null; }
    quote = ''; kind = opened; start = kept.length; depth = 1; cases = []; glued = false; fresh = true;
  };
  const leave = to => {
    const ran = !VALUES[kind]; const had = value;
    ({ quote, mark, kind, start, depth, cases, first, value } = frames.pop()); glued = !powershell || !first; fresh = false;
    if (ran && value) value.commands.at(-1).to = to; else if (!ran && !value) values.push({ ...had, to });
  };
  const open = (opened, width = 1) => { quote = opened; mark = kept.length; first = !glued; glued = true; return width - 1; };
  const close = () => { quote = ''; glued = !powershell || !first; };
  // Where `kept` stood when what a state has open began: a value, else its quote. -1 when it has neither.
  const openedAt = state => (VALUES[state.kind] ? state.start : state.quote && state.quote !== 'prose' ? state.mark : -1);
  const lastBrace = powershell ? text.lastIndexOf('}') : -1;
  // Where every line of the text stands, by what it says, so a marker's next line is found without a walk over the body; and the
  // last place each here-string's end stands, so one that never comes is looked for once.
  let markerLines = null; const lastEnds = {};
  const bodyEnd = (from, marker, tabs) => {
    if (!markerLines) {
      markerLines = [new Map(), new Map()]; let at = 0;
      for (const line of text.split('\n')) {
        const bare = line.replace(/\r$/, ''); const place = { body: at, to: at + line.length }; at += line.length + 1;
        [bare, bare.replace(/^\t+/, '')].forEach((key, index) => { const places = markerLines[index].get(key); if (places) places.push(place); else markerLines[index].set(key, [place]); });
      }
    }
    const places = markerLines[tabs ? 1 : 0].get(marker) || []; let low = 0; let high = places.length;
    while (low < high) { const middle = (low + high) >> 1; if (places[middle].body < from) low = middle + 1; else high = middle; }
    return places[low] || null;
  };
  const cutBody = (from, body, to, fills, opener = null) => {
    cuts.push({ from, to, body, comment: false, fills, opener });
    if (nested < MOST_NESTED_BODIES) for (const end of shellLayout(text.slice(from, body), { powershell }, nested + 1).comments) comments.push(from + end);
  };
  // Whether a bracket of a case pattern stands where a reader pairs brackets to find the end: in $(...) or ${ ...; }.
  const pairs = () => kind === '(' || kind === '{';
  const onward = new Onward();
  for (let at = 0; at < text.length; at = onward.to(at + 1)) {
    const char = text[at]; const next = text[at + 1];
    if (at >= spanEnd) {
      for (let within = true; within;) { const opened = openedAt({ quote, mark, kind, start }); if (opened >= 0) kept.length = opened; within = kind !== '`'; leave(at + 1); }
      waiting.length = Math.min(waiting.length, outside); spanEnd = Infinity; continue;
    }
    const run = runAt(LAYOUT_RUN[quote], text, at);
    // Whether a command starts here, and the innermost case command open, by what is read of it (`part`: its word, a pattern or a body).
    const led = fresh; fresh = led && /\s/.test(char); const current = quote || powershell ? undefined : cases.at(-1); const part = current?.part;
    if (run) {
      if (!quote && !glued && !powershell && !VALUES[kind]) {
        if (part === 'word') { if (run === 'in' && text.slice(current.at, at).trim()) Object.assign(current, { part: 'pattern', begun: false }); }
        else if (run === 'esac' && current && (part === 'pattern' ? !current.begun : led)) cases.pop();
        else if (run === 'case' && part !== 'pattern' && (led || NAMES_COPROC.test(text.slice(Math.max(0, at - 64), at)))) cases.push({ part: 'word', at: at + run.length, begun: false, groups: 0 });
        fresh = LEADS_COMMAND.test(run) && (led || run === ']]');
      }
      if (part === 'pattern') current.begun = true;
      at += run.length - 1; glued = true; continue;
    }
    if (quote === "'") {
      if (!singles.test(char)) { if (KEPT_SEPARATOR.test(char)) kept.push(at); } else if (powershell && singles.test(next || '')) at += 1; else close();
      continue;
    }
    if (char === escape) {
      const width = next === '\r' && text[at + 2] === '\n' ? 2 : 1;
      if (quote !== 'prose' && KEPT_SEPARATOR.test(next || '')) for (let one = 1; one <= width; one += 1) kept.push(at + one);
      // A line continuation neither starts a word nor ends one.
      glued ||= next !== '\n' && width === 1; fresh = led && !glued; at += width; continue;
    }
    if (quote === '$') { if (char === "'") close(); else if (KEPT_SEPARATOR.test(char)) kept.push(at); continue; }
    if (char === '$' && next === '(') { enter('(', at); at += 1; continue; }
    if (char === '$' && next === '{' && !powershell) {
      TAKES_PATTERN.lastIndex = at; const runs = /[\s|]/.test(text[at + 2] || '');
      if (runs) { swaps.set(at + 1, '('); kept.push(at + 1); }
      enter(runs ? '{' : quote && !TAKES_PATTERN.test(text) ? 'value' : 'pattern', at); at += 1; continue;
    }
    if (char === '$' && next === '{' && at < lastBrace) {
      const end = text.indexOf('}', at); for (let one = at; one < end; one += 1) if (KEPT_SEPARATOR.test(text[one])) kept.push(one);
      if (!value) values.push({ from: at, to: end + 1, commands: [] });
      at = end; glued = true; continue;
    }
    if (char === '`') {
      let end = at + 1; while (end < text.length && text[end] !== '`') end += text[end] === '\\' ? 2 : 1;
      if (end >= text.length) { glued = true; continue; }
      spanEnd = end; outside = waiting.length; enter('`', at); continue;
    }
    if (VALUES[kind] && !quote) {
      if (char === '}') leave(at + 1);
      else if (char === '"' || (char === "'" && kind === 'pattern')) open(char); else if (char === '$' && next === "'" && kind === 'pattern') at += open('$', 2); else if (KEPT_SEPARATOR.test(char)) kept.push(at);
      continue;
    }
    if (quote === '"') {
      if (!doubles.test(char)) { if (KEPT_SEPARATOR.test(char)) kept.push(at); } else if (powershell && doubles.test(next || '')) at += 1; else close();
      continue;
    }
    if (quote === 'prose') continue;
    if (char === '$') { if (!powershell && next === "'") at += open('$', 2); else if (next === '$' || next === '#') at += 1; glued = true; continue; }
    const block = powershell && char === '<' && next === '#';
    if ((char === '#' || block) && (!glued || (powershell && /[{}]/.test(text[at - 1])) || (powershell && tight && BEFORE_TIGHT.test(text.slice(Math.max(0, at - 256), at))))) {
      const end = text.indexOf(block ? '#>' : '\n', at + 1); const to = Math.min(spanEnd, end < 0 ? text.length : block ? end + 2 : end);
      cuts.push({ from: at, to, body: to, comment: true, fills: false }); if (!block) comments.push(to);
      at = to - 1; fresh = led; continue;
    }
    if (block) { at += 1; continue; }
    if (powershell && char === '@' && !glued) {
      HERE_STRING.lastIndex = at; const mark = HERE_STRING.exec(text)?.[1];
      if (mark) {
        const from = HERE_STRING.lastIndex; const ending = `\n${mark}@`;
        lastEnds[mark] ??= text.lastIndexOf(ending);
        if (lastEnds[mark] >= from - 1) { const end = text.indexOf(ending, from - 1); cutBody(from, end + 1, end + 3, mark === '"', at); at = end + 2; glued = true; continue; }
      }
    }
    if (!powershell && char === '<' && next === '<') {
      if (text[at + 2] === '<') { at += 2; glued = false; continue; }
      HEREDOC.lastIndex = at; const opener = shifts(text, at) ? null : HEREDOC.exec(text);
      if (opener && HEREDOC.lastIndex <= spanEnd) {
        for (let one = HEREDOC.lastIndex - opener[2].length; one < HEREDOC.lastIndex; one += 1) if (KEPT_SEPARATOR.test(text[one])) kept.push(one);
        waiting.push({ marker: opener[2].replace(/\\(.)|['"]/g, '$1'), tabs: opener[1] === '-', fills: !/['"\\]/.test(opener[2]) });
        at = HEREDOC.lastIndex - 1; glued = true; continue;
      }
    }
    if (singles.test(char) || doubles.test(char)) { open(singles.test(char) ? "'" : '"'); continue; }
    if (char === '\n') for (const { marker, tabs, fills } of waiting.splice(0)) { const end = bodyEnd(at + 1, marker, tabs); if (end && end.to < spanEnd) { cutBody(at + 1, end.body, end.to, fills); at = end.to; } }
    if (part === 'pattern' && /\S/.test(char)) {
      // A pattern may stand in brackets, and hold some (`@(a|b)`); the ) after it ends it, and its commands start there.
      const { begun } = current; current.begun = true;
      if (char === '(') { if (begun) current.groups += 1; else { swaps.set(at, ' '); if (pairs()) kept.push(at); } glued = begun; continue; }
      if (char === ')') {
        if (current.groups > 0) { current.groups -= 1; glued = true; continue; }
        current.part = 'body'; swaps.set(at, '\n'); if (pairs()) kept.push(at);
        glued = false; fresh = true; continue;
      }
    }
    // Its commands end at ;; and the like, but for one in brackets of their own (`for ((;;))`).
    if (part === 'body' && char === '(') current.groups += 1;
    else if (part === 'body' && char === ')' && current.groups > 0) current.groups -= 1;
    else if (part === 'body' && !current.groups && char === ';' && /[;&]/.test(next || '')) { current.part = 'pattern'; current.begun = false; at += next === ';' && text[at + 2] === '&' ? 2 : 1; glued = false; continue; }
    // A { or } groups commands only where one may start (`echo }` prints it).
    if (kind === '(' || (kind === '{' && led)) { if (char === kind) depth += 1; else if (char === (kind === '(' ? ')' : '}') && --depth === 0) { if (kind === '{') { swaps.set(at, ')'); kept.push(at); } leave(at + 1); continue; } }
    fresh = /[;&|\n)]/.test(char) || (led && char === '}') || (char === '(' && !glued) || (led && /[\s{]/.test(char));
    glued = !/[\s;&|()<>]/.test(char);
  }
  const opened = [...frames, { quote, mark, kind, start }].map(openedAt).find(place => place >= 0);
  if (opened !== undefined) kept.length = opened;
  return { kept, swaps, values, cuts, comments };
}

// A text split as the shell splits it: each separator kept in a word is a blank, since to the program it is text and never
// ends its command, but a line break where a case pattern's ) stood, so no reader closes the $(...) around it there; and each comment and body stands on lines of its own after the commands, split the same way by itself.
// A body the shell fills in is there as a script and as prose, since only what stands in its $(...) runs unless a shell is
// given it.
function splitAsShell(text, { powershell = false, prose = false, tight = false } = {}, nested = 0) {
  const { kept, swaps, cuts } = shellLayout(text, { powershell, prose, tight }, MOST_NESTED_BODIES);
  if (!kept.length && !cuts.length) return text;
  const commands = []; const after = []; let from = 0; let next = 0;
  const take = to => {
    for (; next < kept.length && kept[next] < to; next += 1) { commands.push(text.slice(from, kept[next]), swaps.get(kept[next]) ?? ' '); from = kept[next] + 1; }
    commands.push(text.slice(from, to));
  };
  for (const { from: start, to, body, comment, fills, opener } of cuts) {
    // A here-string is one word where it stands.
    take(opener ?? start); from = to; if (opener !== null && opener !== undefined) commands.push("''");
    const piece = comment ? text.slice(start, body).replace(/^<?#+/, ' ') : text.slice(start, body);
    after.push(nested < MOST_NESTED_BODIES ? splitAsShell(piece, { powershell, tight }, nested + 1) : piece);
    if (fills && nested === 0 && /[$`]/.test(piece)) after.push(splitAsShell(piece, { powershell, tight, prose: true }, nested + 1));
  }
  take(text.length);
  return [commands.join(''), ...after].join('\n');
}

// A text as a reader of commands may take it whatever stands in its ${...}: each ${...} is its name alone, with the $(...) and
// backtick spans in it behind it, settled the same way, ${ ...; } is $( ...; ), a comment is gone, a case pattern ends its line
// and a here-string with more behind it is a plain quoted word. Heredoc bodies, quotes and separators stay as they are. Named
// failure: a quote or # in ${x%% #*} hid the command after it from the reader, which pairs quotes with no ${...} in mind.
function settledText(text, { powershell = false, prose = false, tight = false } = {}) {
  const { swaps, values, cuts } = shellLayout(text, { powershell, prose, tight }, MOST_NESTED_BODIES);
  // What stands between a value's commands goes, so what is settled in them is an edit of its own.
  const edits = values.flatMap(({ from, to, commands }) => [...commands, { from: to }].map((command, at) => ({
    from: at ? commands[at - 1].to : from, to: command.from, as: at ? '' : `\${${/^\$\{[!#]?([A-Za-z_]\w*)/.exec(text.slice(from, from + 128))?.[1] ?? 'x'}}`,
  })));
  for (const [at, as] of swaps) edits.push({ from: at, to: at + 1, as });
  for (const { from, to, body, comment, opener } of cuts) {
    if (comment) edits.push({ from, to, as: ' ' });
    else if (opener !== null && /[^\r\n]/.test(text[to] || '')) { const mark = text[to - 2]; edits.push({ from: opener, to, as: mark + text.slice(from, body).replaceAll(mark, mark + mark) + mark }); }
  }
  if (!edits.length) return text;
  const parts = []; let at = 0;
  for (const { from, to, as } of edits.sort((one, two) => one.from - two.from || two.to - one.to)) if (from >= at) { parts.push(text.slice(at, from), as); at = to; }
  return parts.join('') + text.slice(at);
}

// The layouts a launch or a push is read by once more beside the text as written: the shared reader pairs quotes with no
// ${...}, comment, case pattern or here-string in mind, so what one of these holds may hide the command after it from it
// (`y=${x%% #*}; claude ...`). PowerShell has two, since a # glued to a variable or a number is a comment in an expression and
// text in a command's words. A text with none of these reads the same settled, so it is read once.
const SETTLES = /\$\{|#|@['"]|\bcase\b/;
function settledReadings(text, shell) {
  if (!SETTLES.test(text)) return [];
  return shell === 'posix' ? ['tight'] : shell === 'powershell' ? ['powershell', 'tight'] : ['posix', 'powershell', 'tight'];
}

// A text with each line continuation (a backslash, a PowerShell backtick or a cmd caret before a line end) joined by what
// `between` gives for its mark. The shell joins none at a comment's end, nor at a mark that another one escapes (`a\\`), so the
// line after either stays a command of its own. Where the shell is `unknown`, only a comment both shells read there ends one.
function joinedLines(text, between, { powershell = false, unknown = false } = {}) {
  const given = String(text);
  if (!/[\\`^]\r?\n/.test(given)) return given;
  const endsIn = shell => new Set(given.includes('#') ? shellLayout(given, shell).comments : []);
  const ends = endsIn({ powershell });
  if (unknown && ends.size) { const others = endsIn({ powershell: !powershell }); for (const end of ends) if (!others.has(end)) ends.delete(end); }
  return given.replace(/((?<!\\)\\+|(?<!`)`+|(?<!\^)\^+)\r?\n/g, (whole, marks, at) => (ends.has(at + whole.length - 1) ? '\n' : marks.length % 2 === 0 ? `${marks}\n` : marks.slice(1) + between(marks[0])));
}

module.exports = Object.freeze({ Onward, joinedLines, runAt, settledReadings, settledText, shifts, splitAsShell });
