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

// A text from `from` to `to` with each edit ({ from, to, as }) made in it; one inside an earlier one is dropped.
function withEdits(text, edits, from = 0, to = text.length) {
  const parts = []; let at = from;
  for (const edit of edits.sort((one, two) => one.from - two.from || two.to - one.to)) if (edit.from >= at) { parts.push(text.slice(at, edit.from), edit.as); at = edit.to; }
  return parts.join('') + text.slice(at, to);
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
//   - bash's << opens a heredoc, but not in arithmetic (((...)), $((...)), $[...] or the name[...] of an assignment) or an array's
//     brackets; in [[ ]] it is a pattern's text or an error. An operator in an array's brackets makes bash drop its line (`breaks`). (( is
//     arithmetic only where its own ) has a ) right behind it, else two groups. PowerShell has no heredoc: it cannot parse a <<
//     that starts a word, and takes one inside a word, or behind --%, as text;
//   - bodies start at the next line end that no quote, ${...} or arithmetic holds. A $(...), ${ ...; } or backtick span waits for
//     its own bodies alone; what a $(...) still waits for when it closes comes before what the line around it does, but a
//     backtick span and $((...); ...) are read by themselves, so a body their own commands wait for never comes;
//   - a comment starts where a word would and ends with its line; a body ends at its marker's own line. One whose marker never
//     comes, or cannot be told, is no body: it and all behind it on its line are read as commands. A quote or ${ that never closes
//     keeps nothing. PowerShell ends a word where the quote or $(...) it started with closes, so a comment may start there; inside
//     a word, <# and # are text.
// Gives:
//   - `kept`, those separators' places, and `swaps`, what a place is read as for a reader that knows no case and no ${ ...; };
//   - `values`, each ${...} and the commands in it ({ from, to, commands });
//   - `cuts`, the comments and bodies in order ({ from, to, body, comment, fills, opener, heredoc }): a body ends at `body`, where
//     its marker's line starts, `fills` says the shell fills in what stands in it, `opener` is where a here-string starts, and
//     `heredoc` what opened one ({ from, to, tabs, plain }: `plain` when every reader takes its marker, and so its end, the same way);
//   - `comments`, the place each comment ends, those inside a body among them;
//   - `endless`, where the first body whose marker never comes would start ({ from, fills }), or null;
//   - `either`, from where on the text is commands as well, whatever documents are read in it, or null;
//   - `unparsed`, whether PowerShell has a << it cannot parse, so it runs nothing of the text, and `open`, whether a quote or
//     bracket never closes;
//   - `unended`, where the first quote or backtick span that never closes opens, outside every bracket (Infinity for none): the shell
//     waits for its end, so it runs nothing from there on;
//   - `ways`, the other ways a shell may read the text, each as options for this function (waysOf). bash 5.3 ends a body in $(...) at a line that
//     starts with its marker and closes the bracket, where dash and older ones read on to the marker's own line (`marked`), and dash has no
//     [[ ]], so a << there opens a document to it (`untested`). Every reader takes them all: a command in any one of them counts.
// `prose` reads a body as its text, whose quotes are no quotes. `tight` reads a # glued to a value in PowerShell (`$y = $x#it's`)
// as a comment, as an expression does; without it the # is text, as in a command's words.
// Not covered: bash before 5.2, which gives a $(...) that closes before its body no body at all.
const KEPT_SEPARATOR = /[;|&\r\n()]/;
const LAYOUT_RUN = { '': /[^\s"'`\\$#<@;&|(){}\u2018-\u201e]+/y, '[': /[^\s"'`\\$[\]]+/y, "'": /[^'`\u2018-\u201b;|&\r\n()]+/y, '"': /[^"`\\$;|&\r\n()\u201c-\u201e]+/y, $: /[^'`\\;|&\r\n()]+/y, prose: /[^`\\$]+/y };
// A heredoc's marker: the whole word, whose quotes and escapes the shell takes off, but what stands in $(...), ${...} or a backtick
// span is part of it as written (AS_WRITTEN). A line continuation before it, in it or behind it is dropped, as the shell drops it. A word
// this does not read to its end is a marker that cannot be told.
const AS_WRITTEN = String.raw`\$\((?:[^()\\\r\n]|\([^()\\\r\n]*\))*\)|\$\{[^{}\\\r\n]*\}|${'`'}[^${'`'}\\\r\n]*${'`'}`;
const QUOTED_MARK = String.raw`\\([^\r\n])|\$?(?:'([^'\r\n]*)'|"((?:[^"\\\r\n]|\\[^\r\n])*)")`;
const JOINED = String.raw`\\\r?\n`;
const HEREDOC = new RegExp(String.raw`<<(-?)(?:[ \t]|${JOINED})*((?:${JOINED}|${AS_WRITTEN}|${QUOTED_MARK}|[^\s;&|()<>'"\\$${'`'}]|\$(?!['"({]))+)(?=[\s;&|)<>]|$)`, 'y');
const MARK_PIECES = new RegExp(`(${AS_WRITTEN})|${QUOTED_MARK}`, 'g');
const unjoined = word => word.replace(new RegExp(JOINED, 'g'), '');
const markerOf = word => (/^#|\$'[^']*\\/.test(word) ? null : word.replace(MARK_PIECES, (_, whole = '', one = '', single = '', double = '') => whole + one + single + double.replace(/\\(["\\$`])/g, '$1')));
const fillsIn = word => !/['"\\]/.test(word.replace(new RegExp(AS_WRITTEN, 'g'), ''));
// A marker every reader takes the same way: a plain name, or plain text in one pair of quotes.
const PLAIN_MARK = /^(?:(['"])[^'"\\$`]+\1|\\?[A-Za-z_][\w.-]*)$/;
// What PowerShell passes on as it stands: --% and all behind it on its line, up to a | outside double quotes.
const VERBATIM = /--%(?=\s)(?:"[^"\n]*"|[^\n|])*/y;
const HERE_STRING = /@(['"])[ \t]*\r?\n/y;
const MOST_NESTED_BODIES = 4;
// A ${...} that takes a pattern: ${x%y}, ${x#y}, ${x/y/z}, ${x^y}, ${x,y}, ${x~y}, with an index (which may hold one: ${x[a[0]]%y})
// or a ! before the name.
const TAKES_PATTERN = /\$\{!?(?:\w+|[-@*#?$!])(?:\[(?:[^[\]\n]|\[[^[\]\n]{0,64}\]){0,64}\])?[#%/^,~]/y;
const VALUES = { value: true, pattern: true };
// What runs no command of its own: a value, an index or $[...] ('['), and an array's brackets ('=('). (( stands for (( ... ).
const RUNS = { '(': true, '{': true, '`': true };
const CLOSES = { '(': ')', '{': '}' };
const HOLDS_TEXT = { ...VALUES, '[': true, '=(': true };
// The name[ that starts an assignment, which is read to its ] whatever stands in it. Only assignments may stand before it, and
// redirections before those: ASSIGNS and REDIRECTS are such words, and TARGET what stands before a redirection's own file.
const SUBSCRIPT = /[A-Za-z_]\w*\[/y;
const ASSIGNS = /^[A-Za-z_]\w*(?:\+?=|\[)/; const REDIRECTS = /^(?:\d*|\{\w+\})[<>]/; const TARGET = /[<>][&|]?[ \t]*$/;
// The words of bash after which a command, or a } that ends some, may start, as after a separator; and a name coproc gives.
const LEADS_COMMAND = /^(?:!|then|do|else|elif|if|while|until|time|-p|coproc|fi|done|esac|\]\])$/;
const NAMES_COPROC = /\bcoproc[ \t]+\w+[ \t]+$/; const MOST_NAMED = 128; const NAMED = /^[ \t]+[^\s()]+\s+$/;
const MARKED = Object.freeze({ marked: true }); const UNTESTED = Object.freeze({ marked: true, untested: true });
// What a comment may stand glued to in a PowerShell expression: a variable, a number, a [type], a closed quote or bracket, an
// operator. In a command's own words the same # is text, and nothing here says which it is, so `tight` is a reading of its own.
const BEFORE_TIGHT = /(?:[=+*/%,-]|[\])}"'@](?:\.\w+)*|(?:^|[^\w$.:-])(?:\$[\w:]+|\d[\w.]*)(?:\.\w+)*)$/;
// Whether the letter escaped at `at` stands in a word that reads as one of gh's own without its escapes and quotes (`g\h`, `"cl"\ose`). In any other word
// the backslash is kept, since most are a Windows path (`C:\Users\me`), and a path without them is another folder or file.
const GH_WORDS = /^(?:gh|pr|issues?|api|graphql|repos|pulls|close|create|new|edit|merge|patch|post|put|state|closed|title|body|method|input|field)$/i;
const MOST_ESCAPED = 16;
function spellsGhWord(text, at) {
  const before = /[A-Za-z\\'"]*$/.exec(text.slice(Math.max(0, at - MOST_ESCAPED), at))[0]; const after = /^[A-Za-z\\'"]*/.exec(text.slice(at, at + MOST_ESCAPED))[0];
  return before.length < MOST_ESCAPED && after.length < MOST_ESCAPED && !/[\w.:~$%]/.test(text[at - before.length - 1] || '') && !/[\w.:]/.test(text[at + after.length] || '') && GH_WORDS.test((before + after).replace(/[\\'"]/g, ''));
}

function shellLayout(text, { powershell = false, prose = false, tight = false, marked = false, untested = false } = {}, nested = 0) {
  const ways = new Set();
  const kept = []; const swaps = new Map(); const values = []; const cuts = []; const comments = []; const frames = []; let unparsed = false; let endless = null; let either = null; let lone = Infinity; let verbatim = -1; let broken = false;
  const singles = powershell ? /['\u2018-\u201b]/ : /'/; const doubles = powershell ? /["\u201c-\u201e]/ : /"/;
  const escape = powershell ? '`' : '\\';
  // The quote open here ('' for none), its place (`quoted`) and where `kept` stood when it opened; what is around it ('(' for $(...), '`' for a
  // backtick span, '{' for ${ ...; }, 'value' or 'pattern' for ${...}, the others in HOLDS_TEXT, '' for nothing), where `kept` stood when that opened and
  // how deep its brackets are, and each case command open in it, innermost last; whether a word is under way; whether the quote or
  // $(...) open here started its word; and whether a command starts here.
  let quote = prose ? 'prose' : ''; let quoted = 0; let mark = 0; let kind = ''; let start = 0; let depth = 0; let cases = []; let glued = false; let first = false; let fresh = true;
  // The ${...} under way that stands in no other one but by way of a command: where it starts, and the $(...), backtick spans and
  // ${ ...; } in it, whose commands run ({ from, to }). Each of those starts with none under way, so a ${...} in it is its own.
  let value = null;
  // Where the backtick span under way ends: at its next unescaped backtick, whatever quote or $(...) stands open inside it.
  let spanEnd = Infinity;
  // The heredocs opened here whose bodies are still to come, in the order they come ({ marker, tabs, fills, from, to, closed }:
  // `closed` when a $(...) that opened it has closed since); where this frame began; where the word under way starts; what may
  // stand here as an assignment (2 for its command's first words, 1 behind an assignment, 0 for none); how deep in a [[ this is: 0 outside one,
  // and one more for each bracket open in it, where a ]] is a pattern's text (`[[ $a =~ (]]<<B) ]]`); whether one is open that starts a command
  // and ends at the first ]], as `marked` reads it; and where the function or coproc ends that starts a command and may name one (-1 for none).
  let waiting = []; let began = 0; let word = 0; let lead = 0; let testing = 0; let tested = false; let names = -1;
  const enter = (opened, at) => {
    if (!quote) first = !glued;
    frames.push({ quote, quoted, mark, kind, start, depth, cases, first, value, waiting, began, word, lead, testing, tested, names });
    if (VALUES[opened]) value ??= { from: at, commands: [] }; else if (opened in RUNS) { value?.commands.push({ from: at, to: at }); value = null; }
    // A line end in an array's brackets starts the bodies the line waits for, as one outside them does.
    if (opened !== '=(') waiting = [];
    quote = ''; kind = opened; start = kept.length; depth = 1; cases = []; glued = false; fresh = !HOLDS_TEXT[opened]; began = at; testing = 0; tested = false; names = -1;
  };
  const leave = to => {
    const left = kind; const had = value; let ours = waiting;
    if (left === '((') {
      // Its own ) with another behind it ends arithmetic, whose << were shifts; else it was a group in a group, which bash reads
      // twice, so whether a $(...) in it still gets its body cannot be told: that is read both ways (`plain` is off).
      ours = text[to] === ')' ? ours.filter(one => one.closed) : ours.map(one => (one.closed ? { ...one, plain: false } : one));
    } else if (left === '`') ours = [];
    else if (left === '(' && text.startsWith('((', text[began] === '$' ? began + 1 : began)) ours = ours.filter(one => one.closed).map(one => ({ ...one, plain: false }));
    // (The shell forgets the quotes of a <<'' there, so it fills its body in.)
    else if (left in RUNS) ours = ours.map(one => ({ ...one, closed: true, fills: one.fills || !one.marker }));
    ({ quote, quoted, mark, kind, start, depth, cases, first, value, waiting, began, word, lead, testing, tested, names } = frames.pop()); glued = !powershell || !first; fresh = false;
    if (left === '=(') waiting = ours; else if (ours.length) { const all = [...waiting, ...ours]; waiting = [...all.filter(one => one.closed), ...all.filter(one => !one.closed)]; }
    if (left in RUNS) { if (value) value.commands.at(-1).to = to; } else if (VALUES[left] && !value) values.push({ ...had, to });
    if (left === '((') { glued = false; fresh = true; }
  };
  const open = (opened, at, width = 1) => { quote = opened; quoted = at; mark = kept.length; first = !glued; glued = true; return width - 1; };
  const close = () => { quote = ''; glued = !powershell || !first; };
  // Where `kept` stood when what a state has open began: a value, else its quote. -1 when it has neither.
  const openedAt = state => (VALUES[state.kind] ? state.start : state.quote && state.quote !== 'prose' ? state.mark : -1);
  const lastBrace = powershell ? text.lastIndexOf('}') : -1;
  // Where every line of the text stands, by what it says, so a marker's next line is found without a walk over the body; and the
  // last place each here-string's end stands, so one that never comes is looked for once.
  let markerLines = null; const lastEnds = {};
  // The lines that start with a marker and close the bracket around it (`closing`) somewhere behind it: bash ends a body there too, and reads
  // the rest of the line as commands. They are looked up by the marker's length, so each line is cut once for each length asked for.
  const addTo = (known, key, place) => { const places = known.get(key); if (places) places.push(place); else known.set(key, [place]); };
  const closers = []; const starts = new Map();
  const startsWith = (marker, tabs, closing) => {
    const key = `${closing}${tabs}${marker.length}`;
    if (!starts.has(key)) {
      const known = new Map(); starts.set(key, known);
      for (const { line, body, joined } of closers) {
        const from = tabs ? /^\t*/.exec(line)[0].length : 0; const to = from + marker.length;
        if (line.lastIndexOf(closing) >= to) addTo(known, line.slice(from, to), { body, to: joined ? body : body + to, glued: true });
      }
    }
    return starts.get(key).get(marker) || [];
  };
  const bodyEnd = (from, marker, tabs, closing) => {
    if (!markerLines) {
      markerLines = [new Map(), new Map()]; let at = 0; let joined = null;
      const mark = (line, place) => [line, line.replace(/^\t+/, '')].forEach((key, tabbed) => addTo(markerLines[tabbed], key, place));
      for (const line of text.split('\n')) {
        const bare = line.replace(/\r$/, ''); const place = { body: at, to: at + line.length }; at += line.length + 1;
        // Lines a backslash joins are one line to a body the shell fills in, so its marker may be split over them.
        const goesOn = /(?<!\\)(?:\\\\)*\\$/.test(bare);
        if (joined) { joined.line += goesOn ? bare.slice(0, -1) : bare; if (!goesOn) { mark(joined.line, { body: joined.body, to: place.to }); closers.push({ line: joined.line, body: joined.body, joined: true }); joined = null; } } else if (goesOn) joined = { line: bare.slice(0, -1), body: place.body };
        mark(bare, place); if (/[)}]/.test(bare)) closers.push({ line: bare, body: place.body });
      }
      closers.sort((one, two) => one.body - two.body);
    }
    const next = places => {
      let low = 0; let high = places.length;
      while (low < high) { const middle = (low + high) >> 1; if (places[middle].body < from) low = middle + 1; else high = middle; }
      return places[low] || null;
    };
    const whole = next(markerLines[Number(tabs)].get(marker) || []); const glued = closing && !marked ? next(startsWith(marker, tabs, closing)) : null;
    if (!glued || (whole && whole.body <= glued.body)) return whole;
    ways.add(MARKED); return glued;
  };
  const cutBody = (from, body, to, fills, opener = null, heredoc = null) => {
    cuts.push({ from, to, body, comment: false, fills, opener, heredoc });
    if (nested < MOST_NESTED_BODIES) for (const end of shellLayout(text.slice(from, body), { powershell, marked, untested }, nested + 1).comments) comments.push(from + end);
  };
  // An operator in an array's brackets: bash gives up the line it stands on, and mostly the heredocs it opens too, but not each one
  // behind a $(...). So those are read both ways: as documents (`plain` is off), and all behind the line as commands (`either`).
  const unsure = list => list.map(one => ({ ...one, plain: false }));
  const breaks = () => { broken = true; waiting = unsure(waiting); for (const frame of frames) frame.waiting = unsure(frame.waiting); };
  // Whether a bracket of a case pattern stands where a reader pairs brackets to find the end: in $(...) or ${ ...; }.
  const pairs = () => kind === '(' || kind === '{' || kind === '((';
  const onward = new Onward();
  for (let at = 0; at < text.length; at = onward.to(at + 1)) {
    const char = text[at]; const next = text[at + 1];
    if (at >= spanEnd) {
      for (let within = true; within;) { const opened = openedAt({ quote, mark, kind, start }); if (opened >= 0) kept.length = opened; within = kind !== '`'; leave(at + 1); }
      spanEnd = Infinity; continue;
    }
    const run = runAt(LAYOUT_RUN[quote || (kind === '[' ? '[' : '')], text, at);
    // Whether a command starts here, and the innermost case command open, by what is read of it (`part`: its word, a pattern or a body).
    const led = fresh; fresh = led && /\s/.test(char); const current = quote || powershell ? undefined : cases.at(-1); const part = current?.part;
    if (!quote && !glued) { word = at; if (led) lead = 2; }
    if (run) {
      if (!quote && !glued && !powershell && !HOLDS_TEXT[kind]) {
        SUBSCRIPT.lastIndex = at;
        if (lead && part !== 'pattern' && SUBSCRIPT.test(text)) { glued = true; enter('[', at); at = SUBSCRIPT.lastIndex - 1; glued = true; continue; }
        if (run === '[[' && !untested) {
          if (!testing && (led || (!marked && names >= 0 && at - names < MOST_NAMED && NAMED.test(text.slice(names, at))))) testing = 1;
          tested ||= led;
        } else if (run === ']]') { tested = false; if (marked || testing === 1) testing = 0; }
        if (led && /^(?:function|coproc)$/.test(run)) names = at + run.length;
        if (part === 'word') { if (run === 'in' && text.slice(current.at, at).trim()) Object.assign(current, { part: 'pattern', begun: false }); }
        else if (run === 'esac' && current && (part === 'pattern' ? !current.begun : led)) cases.pop();
        else if (run === 'case' && part !== 'pattern' && (led || NAMES_COPROC.test(text.slice(Math.max(0, at - 64), at)))) cases.push({ part: 'word', at: at + run.length, begun: false, groups: 0 });
        fresh = LEADS_COMMAND.test(run) && (led || run === ']]');
      }
      if (part === 'pattern') current.begun = true;
      if (!quote && !glued && kind === '=(' && run[0] === '[') { enter('[', at); glued = true; continue; }
      if (!quote && kind === '=(' && run.replace(/>$/, end => (text[at + run.length] === '(' ? '' : end)).includes('>')) breaks();
      if (powershell && !quote && !glued && run === '--%') verbatim = at + runAt(VERBATIM, text, at).length;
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
      if (quote === '$' && next === "'") swaps.set(at, '').set(at + 1, '_');
      else if (!quote && !powershell && spellsGhWord(text, at)) swaps.set(at, '');
      glued ||= next !== '\n' && width === 1; fresh = led && !glued; at += width; continue;
    }
    if (quote === '$') { if (char === "'") close(); else if (KEPT_SEPARATOR.test(char)) kept.push(at); continue; }
    if (char === '$' && next === '(') { enter('(', at); at += 1; continue; }
    if (char === '$' && next === '[' && !powershell && quote !== 'prose') { enter('[', at); at += 1; glued = true; continue; }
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
      if (end >= text.length) { if (!frames.length && quote !== 'prose') lone = Math.min(lone, at); glued = true; continue; }
      spanEnd = end; enter('`', at); continue;
    }
    if (kind === '[' && !quote) {
      if (char === '[') depth += 1; else if (char === ']' && --depth === 0) leave(at + 1);
      else if (char === '"' || char === "'") open(char, at); else if (char === '$' && next === "'") at += open('$', at, 2);
      continue;
    }
    if (VALUES[kind] && !quote) {
      if (char === '}') leave(at + 1);
      else if (char === '"' || (char === "'" && kind === 'pattern')) open(char, at); else if (char === '$' && next === "'" && kind === 'pattern') at += open('$', at, 2); else if (KEPT_SEPARATOR.test(char)) kept.push(at);
      continue;
    }
    if (quote === '"') {
      if (!doubles.test(char)) { if (KEPT_SEPARATOR.test(char)) kept.push(at); } else if (powershell && doubles.test(next || '')) at += 1; else close();
      continue;
    }
    if (quote === 'prose') continue;
    if (char === '$') { if (/['"]/.test(next || '')) swaps.set(at, ''); if (!powershell && next === "'") at += open('$', at, 2); else if (next === '$' || next === '#') at += 1; glued = true; continue; }
    const block = powershell && char === '<' && next === '#';
    if ((char === '#' || block) && kind !== '((' && (!glued || (powershell && /[{}]/.test(text[at - 1])) || (powershell && tight && BEFORE_TIGHT.test(text.slice(Math.max(0, at - 256), at))))) {
      const end = text.indexOf(block ? '#>' : '\n', at + 1); const to = Math.min(spanEnd, end < 0 ? text.length : block ? end + 2 : end);
      cuts.push({ from: at, to, body: to, comment: true, fills: false }); if (!block) comments.push(to);
      at = to - 1; fresh = led; continue;
    }
    if (block) { at += 1; continue; }
    // It may be glued to an operator or a bracket (`$x+@'`, `[string]@'`), but in a word (`a@'`) it is text.
    if (powershell && char === '@' && !(glued && /[\w'"]/.test(text[at - 1]))) {
      HERE_STRING.lastIndex = at; const mark = HERE_STRING.exec(text)?.[1];
      if (mark) {
        const from = HERE_STRING.lastIndex; const ending = `\n${mark}@`;
        lastEnds[mark] ??= text.lastIndexOf(ending);
        if (lastEnds[mark] >= from - 1) { const end = text.indexOf(ending, from - 1); cutBody(from, end + 1, end + 3, mark === '"', at); at = end + 2; glued = false; continue; }
      }
    }
    if (kind === '=(' && depth === 1 && (/[;|&]/.test(char) || (char === '<' && next !== '(') || (char === '(' && !/[@?*+!<>]/.test(text[at - 1])))) breaks();
    if (!powershell && char === '<' && next === '<') {
      if (text[at + 2] === '<') { at += 2; glued = false; continue; }
      if (testing) { ways.add(UNTESTED); if (!tested) ways.add(MARKED); }
      if (kind !== '=(' && !testing) {
        HEREDOC.lastIndex = at; const read = HEREDOC.exec(text); const opener = read && HEREDOC.lastIndex <= spanEnd ? read : null; const to = opener ? HEREDOC.lastIndex : at + 2;
        // In (( the word behind << is an operand to a )) and a marker to a ), so its text is read on from behind the <<.
        waiting.push({ marker: opener ? markerOf(unjoined(opener[2])) : null, tabs: opener?.[1] === '-', fills: fillsIn(unjoined(opener?.[2] ?? '')), plain: !broken && !opener?.[0].includes('\n') && PLAIN_MARK.test(opener?.[2] ?? ''), from: at, to, closed: false });
        if (opener) for (let one = to - opener[2].length; one < to; one += 1) if (KEPT_SEPARATOR.test(text[one])) kept.push(one);
        at = to - 1; glued = true; continue;
      }
      at += 1; glued = false; continue;
    }
    if (powershell && char === '<' && next === '<' && !glued && at > verbatim) unparsed = true;
    if (singles.test(char) || doubles.test(char)) { open(singles.test(char) ? "'" : '"', at); continue; }
    if (char === '\n' && broken) { broken = false; either ??= at + 1; }
    if (char === '\n' && kind !== '((') for (const { marker, tabs, fills, plain, from, to } of waiting.splice(0)) {
      const end = marker === null ? null : bodyEnd(at + 1, marker, tabs, CLOSES[kind]);
      if (!end || end.to >= spanEnd) { endless ??= { from: at + 1, fills }; break; }
      cutBody(at + 1, end.body, end.to, fills, null, { from, to, tabs, plain: plain && !end.glued }); at = end.to - (end.glued ? 1 : 0);
    }
    if (/\s/.test(char) && glued) {
      const said = text.slice(word, at); const redirects = REDIRECTS.test(said) || TARGET.test(text.slice(Math.max(0, word - 64), word));
      lead = redirects ? (lead === 2 ? 2 : 0) : lead && ASSIGNS.test(said) ? 1 : 0;
    }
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
    if (!powershell && char === '(') {
      const before = text[at - 1]; const inTest = testing && !marked;
      if (inTest && /[=(]/.test(before || '')) ways.add(MARKED);
      if (glued && before === '=' && !HOLDS_TEXT[kind] && !inTest) { enter('=(', at); continue; }
      if (/[<>]/.test(before || '') && kind !== '((') { enter('(', at); continue; }
      if (before === '(' && !HOLDS_TEXT[kind] && !inTest) { enter('((', at); continue; }
    }
    if (testing && !marked) testing = Math.max(1, testing + (char === '(' ? 1 : char === ')' ? -1 : 0));
    // Its commands end at ;; and the like, but for one in brackets of their own (`for ((;;))`).
    if (part === 'body' && char === '(') current.groups += 1;
    else if (part === 'body' && char === ')' && current.groups > 0) current.groups -= 1;
    else if (part === 'body' && !current.groups && char === ';' && /[;&]/.test(next || '')) { current.part = 'pattern'; current.begun = false; at += next === ';' && text[at + 2] === '&' ? 2 : 1; glued = false; continue; }
    if (kind === '((' || kind === '=(') { if (char === '(') depth += 1; else if (char === ')' && --depth === 0) { leave(at + 1); continue; } }
    // A { or } groups commands only where one may start (`echo }` prints it).
    if (kind === '(' || (kind === '{' && led)) { if (char === kind) depth += 1; else if (char === (kind === '(' ? ')' : '}') && --depth === 0) { if (kind === '{') { swaps.set(at, ')'); kept.push(at); } leave(at + 1); continue; } }
    fresh = /[;&|\n)]/.test(char) || (led && char === '}') || (char === '(' && !glued) || (led && /[\s{]/.test(char));
    glued = !/[\s;&|()<>]/.test(char);
  }
  const opened = [...frames, { quote, mark, kind, start }].map(openedAt).find(place => place >= 0);
  if (opened !== undefined) kept.length = opened;
  const outer = frames[0] ?? { quote, quoted };
  return { kept, swaps, values, cuts, comments, endless, either, unparsed, ways: [...ways], open: Boolean(quote || frames.length), unended: Math.min(lone, outer.quote && outer.quote !== 'prose' ? outer.quoted : Infinity) };
}

// The other ways a shell may read a text (`ways`), as options for the readers below: none for most texts, and none beside one of them.
const TWO_WAYS = /<</;
const waysOf = (text, { marked = false } = {}) => (marked || !TWO_WAYS.test(text) ? [] : shellLayout(text, {}, MOST_NESTED_BODIES).ways);

// Whether bash, typed or with -c, runs nothing of a whole command as its tool was given it, but for lines of $x = ... and Set-Content,
// since it waits in a quote that never closes ($p = "C:\a\"). Only that text can show it: a copy of it with its comments or its line
// breaks taken off has other quotes. A typed bash drops a line it cannot parse or whose ! or leading ^ names no earlier command, the quotes
// on it too, completes a word at a tab, and gives a program such as read the lines behind it. So no line may hold one of those (DROPS), each line before
// the quote is whole by itself (WHOLE) and its commands are none that bash has, and the quote's own line is plain words up to it (OPENS). A cmdlet
// is told from a program by its verb, one PowerShell uses, and its one dash: `Ssh-Keygen` and `Start-Ssh-Agent` run in a folder that
// takes a name in any case, and the first reads the lines behind it.
const DROPS = /\$[({[]|!(?![ \n]|$)|(?:^|[\n\u2028\u2029])\^|[\x00-\x09\x0b-\x1f\x7f]/;
const PLAIN = String.raw`(?:[\w.,:=+/%@~*? -]|\\[^\n]|\$(?=\w)|'[^'\n]*'|"(?:[^"\\$${'`'}\n]|[\\$](?=\w))*")*`;
// The verbs Get-Verb lists (PowerShell 7.7), and those that Windows' and PowerShell's own cmdlets use beside them.
const CMDLET_VERBS = 'Add|Approve|Assert|Backup|Block|Build|Checkpoint|Clear|Close|Compare|Complete|Compress|Confirm|Connect|Convert|ConvertFrom|ConvertTo|Copy|Debug|Deny|Deploy|Disable|Disconnect|Dismount|Edit|Enable|Enter|Exit|Expand|Export|Find|Format|Get|Grant|Group|Hide|Import|Initialize|Install|Invoke|Join|Limit|Lock|Measure|Merge|Mount|Move|New|Open|Optimize|Out|Ping|Pop|Protect|Publish|Push|Read|Receive|Redo|Register|Remove|Rename|Repair|Request|Reset|Resize|Resolve|Restart|Restore|Resume|Revoke|Save|Search|Select|Send|Set|Show|Skip|Split|Start|Step|Stop|Submit|Suspend|Switch|Sync|Test|Trace|Unblock|Undo|Uninstall|Unlock|Unprotect|Unpublish|Unregister|Update|Use|Wait|Watch|Write|Apply|BackupToAAD|BackupToMSA|Delete|Flush|ForEach|Foreach|Sort|Tee|Where';
const NOT_BASH = String.raw`(?:\$(?![A-Z\d_]+\b)\w+(?::\w+)? *[+-]?=|(?:${CMDLET_VERBS})-[A-Z][A-Za-z\d]*(?![\w.-]))`;
const WHOLE = new RegExp(String.raw`^ *(?:#[^'"\\${'`'}]*|${NOT_BASH}${PLAIN}(?:[;|] *${NOT_BASH}${PLAIN})*(?:; *)?)?$`);
const OPENS = new RegExp(String.raw`^(?: *${NOT_BASH}${PLAIN}[;|])*(?! *(?:case|coproc|do|done|elif|else|esac|fi|for|function|if|in|select|then|time|until|while)\b)${PLAIN}(?:"[^"\\$${'`'}\n]*)?$`);
function bashWaits(written) {
  const text = written.replace(/\r\n/g, '\n');
  if (!/@['"]\n/.test(text) || DROPS.test(text)) return false;
  const { unended } = shellLayout(text, {}, MOST_NESTED_BODIES);
  const lines = text.slice(0, unended).split('\n'); const last = lines.pop();
  return unended < text.length && OPENS.test(last) && lines.every(line => WHOLE.test(line));
}

// The documents a text opens (`opened`, in the order their bodies come, as in shellLayout's cuts) with its `endless` and `either`, for the
// reader that takes them out of it. Where `powershell` may run the text, one it cannot parse is read as bash's, since PowerShell
// runs nothing of it; any other one has PowerShell's here-strings and no heredoc, so what a << stands before is commands. Where bash
// may run it too (`unsure`), what opens a heredoc in bash and is text to PowerShell (`cat 3<<B`) is taken as bash's, and so is all
// of a text PowerShell never sees the end of; the body is marked `runs`, since it is commands to PowerShell.
function documentsIn(text, { powershell = false, unsure = false, marked = false, untested = false } = {}) {
  if (!/<<|@['"]/.test(text)) return { opened: [] };
  const documents = ({ cuts, endless, either, ways }) => ({ opened: cuts.filter(cut => !cut.comment), endless, either, ways }); const inBash = () => documents(shellLayout(text, { marked, untested }, MOST_NESTED_BODIES));
  if (!powershell) return inBash();
  const theirs = shellLayout(text, { powershell }, MOST_NESTED_BODIES);
  if (theirs.unparsed) return inBash();
  // A # glued to what stands behind a here-string (`'@.Length#it's`) may open a comment, so what follows its line is commands too.
  const { opened } = documents(theirs); const maybe = opened.map(({ to }) => [to, /^[^\n]*?[^\s#]#[^\n]*['"`(){}[\]][^\n]*\n/.exec(text.slice(to))]).find(([, line]) => line); const behind = maybe ? maybe[0] + maybe[1][0].length : null;
  if (!unsure) return { opened, either: behind };
  const others = inBash(); const heres = theirs.open ? [] : opened.filter(({ opener, to }) => !others.opened.some(other => other.heredoc.from < to && other.to > opener));
  return { ...others, either: others.either ?? behind, opened: [...others.opened.map(cut => ({ ...cut, runs: true })), ...heres].sort((one, two) => one.from - two.from) };
}

// The comments of a text as bash reads it, each ({ from, to }) without the line break that ends it.
const commentsIn = text => (text.includes('#') ? shellLayout(text, {}, MOST_NESTED_BODIES).cuts.filter(cut => cut.comment) : []);

// A text as PowerShell passes on what stands behind --%: a << there opens nothing, and a lone quote is text.
const verbatimText = text => text.replace(new RegExp(`(?<=\\s)${VERBATIM.source}`, 'g'), rest => ["'", '"'].reduce((one, mark) => (one.split(mark).length % 2 ? one : one.replaceAll(mark, ' ')), rest.replaceAll('<<', '< <')));

// A text split as the shell splits it: each separator kept in a word is a blank, since to the program it is text and never
// ends its command, but a line break where a case pattern's ) stood, so no reader closes the $(...) around it there; and each comment and body stands on lines of its own after the commands, split the same way by itself.
// A body the shell fills in is there as a script and as prose, since only what stands in its $(...) runs unless a shell is
// given it.
function splitAsShell(text, { powershell = false, prose = false, tight = false, marked = false, untested = false } = {}, nested = 0) {
  const { kept, swaps, cuts, ways } = shellLayout(text, { powershell, prose, tight, marked, untested }, MOST_NESTED_BODIES);
  if (!kept.length && !cuts.length) return text;
  const commands = []; const after = (marked ? [] : ways).map(way => splitAsShell(text, { powershell, prose, tight, ...way }, nested)); let from = 0; let next = 0;
  const take = to => {
    for (; next < kept.length && kept[next] < to; next += 1) { commands.push(text.slice(from, kept[next]), swaps.get(kept[next]) ?? ' '); from = kept[next] + 1; }
    commands.push(text.slice(from, to));
  };
  for (const { from: start, to, body, comment, fills, opener } of cuts) {
    // A here-string is one word where it stands.
    take(opener ?? start); from = to; if (opener !== null && opener !== undefined) commands.push("''");
    const piece = comment ? text.slice(start, body).replace(/^<?#+/, ' ') : text.slice(start, body);
    after.push(nested < MOST_NESTED_BODIES ? splitAsShell(piece, { powershell, tight, marked, untested }, nested + 1) : piece);
    if (fills && nested === 0 && /[$`]/.test(piece)) after.push(splitAsShell(piece, { powershell, tight, prose: true, marked, untested }, nested + 1));
  }
  take(text.length);
  return [commands.join(''), ...after].join('\n');
}

// A text as a reader of commands may take it whatever stands in its ${...}: each ${...} is its name alone, with the $(...) and
// backtick spans in it behind it, settled the same way, ${ ...; } is $( ...; ), a comment is gone, a case pattern ends its line
// and a here-string with more behind it is a plain quoted word. Heredoc bodies, quotes and separators stay as they are. Named
// failure: a quote or # in ${x%% #*} hid the command after it from the reader, which pairs quotes with no ${...} in mind.
function settledText(text, { powershell = false, prose = false, tight = false, marked = false, untested = false } = {}) {
  const { swaps, values, cuts } = shellLayout(text, { powershell, prose, tight, marked, untested }, MOST_NESTED_BODIES);
  // What stands between a value's commands goes, so what is settled in them is an edit of its own.
  const edits = values.flatMap(({ from, to, commands }) => [...commands, { from: to }].map((command, at) => ({
    from: at ? commands[at - 1].to : from, to: command.from, as: at ? '' : `\${${/^\$\{[!#]?([A-Za-z_]\w*)/.exec(text.slice(from, from + 128))?.[1] ?? 'x'}}`,
  })));
  for (const [at, as] of swaps) edits.push({ from: at, to: at + 1, as });
  for (const { from, to, body, comment, opener } of cuts) {
    if (comment) edits.push({ from, to, as: ' ' });
    else if (opener !== null && /[^\r\n]/.test(text[to] || '')) { const mark = text[to - 2]; edits.push({ from: opener, to, as: mark + text.slice(from, body).replaceAll(mark, mark + mark) + mark }); }
  }
  return edits.length ? withEdits(text, edits) : text;
}

// The layouts a launch or a push is read by once more beside the text as written: the shared reader pairs quotes with no
// ${...}, comment, case pattern or here-string in mind, so what one of these holds may hide the command after it from it
// (`y=${x%% #*}; claude ...`). PowerShell has two, since a # glued to a variable or a number is a comment in an expression and
// text in a command's words. Bash's $'...' and $"..." are plain quotes in it, since the reader ends the first at a \' it holds, and a letter it escapes in one of gh's words is that letter (spellsGhWord). A text with none of
// these reads the same settled, so it is read once.
const SETTLES = /\$[{'"]|#|@['"]|\bcase\b|\\[A-Za-z]/;
function settledReadings(text, shell) {
  if (!SETTLES.test(text)) return [];
  return shell === 'posix' ? ['tight'] : shell === 'powershell' ? ['powershell', 'tight'] : ['posix', 'powershell', 'tight'];
}

// A text with each line continuation (a backslash, a PowerShell backtick or a cmd caret before a line end) joined by what
// `between` gives for its mark. The shell joins none at a comment's end, nor at a mark that another one escapes (`a\\`), so the
// line after either stays a command of its own. Where the shell is `unknown`, only a comment both shells read there ends one. `untold` reads a
// marker that goes on over a line continuation as one that cannot be told: no line behind it is a document's.
function joinedLines(text, between, { powershell = false, unknown = false, untold = false, ...way } = {}) {
  const given = String(text);
  if (!/[\\`^]\r?\n/.test(given)) return given;
  const endsIn = shell => new Set(given.includes('#') ? shellLayout(given, { ...shell, ...way }).comments : []);
  const ends = endsIn({ powershell }); const asWritten = new Set();
  // Lines of a body the shell takes as written are not joined.
  if (/<<|@['"]/.test(given)) for (const { from, body, fills, heredoc } of documentsIn(given, { powershell: powershell || unknown, unsure: unknown, ...way }).opened) if (untold && heredoc && given.slice(heredoc.from, heredoc.to).includes('\n')) break; else if (!fills) for (let end = given.indexOf('\n', from); end >= 0 && end < body; end = given.indexOf('\n', end + 1)) asWritten.add(end);
  if (unknown && ends.size) { const others = endsIn({ powershell: !powershell }); for (const end of ends) if (!others.has(end)) ends.delete(end); }
  return given.replace(/((?<!\\)\\+|(?<!`)`+|(?<!\^)\^+)\r?\n/g, (whole, marks, at) => (asWritten.has(at + whole.length - 1) ? whole : ends.has(at + whole.length - 1) ? '\n' : marks.length % 2 === 0 ? `${marks}\n` : marks.slice(1) + between(marks[0])));
}

// A command with its line continuations joined (joinedLines). `text` joins only those its own shell does, a backslash in bash and
// a backtick in PowerShell (any where the shell is unknown), with a blank between, so the line after another mark stays a command
// of its own. `tight` joins every mark, as a script handed to another shell is read, with nothing between, as bash and cmd join
// a word (`user\` and `-state` on the next line is `user-state`), but for PowerShell's backtick. `readings` are what a refusal is
// looked for in: both, each again with a document's marker that goes on over a line continuation taken as untold, as bash joins a text whose document may stand behind a line that ends in a backtick, and where the shell is unknown, as bash reads a line that ends in a closed backtick span, and as PowerShell reads --%.
const STOP_PARSING = /(^|\s)--%(?=\s|$)/g;
const CONTINUES = { posix: '\\', powershell: '`' };
const SPAN_ENDS_LINE = /`[^`\r\n]*`\r?\n/; const TICK_ENDS_LINE = /`\r?\n/; const LINE_GOES_ON = /\\\r?\n/;
function continuedReadings(given, shell, way = {}) {
  const joined = (between, known, untold = false) => { const one = joinedLines(given, between, { powershell: shell === 'powershell', unknown: !shell, untold, ...way }); return (known === 'powershell' ? verbatimText(one) : one).replace(STOP_PARSING, '$1'); };
  const textIn = (known, untold) => joined(mark => (!known || mark === CONTINUES[known] ? ' ' : `${mark}\n`), known, untold); const tightly = untold => joined(mark => (mark === '`' ? ' ' : ''), shell, untold);
  const text = textIn(shell); const tight = tightly();
  return { text, tight, readings: [...new Set([text, tight, ...(given.includes('<<') && LINE_GOES_ON.test(given) ? [textIn(shell, true), tightly(true)] : []), ...(shell !== 'powershell' && given.includes('<<') && TICK_ENDS_LINE.test(given) ? [joined(mark => (mark === '\\' ? '' : `${mark}\n`), 'posix')] : []), ...(!shell && SPAN_ENDS_LINE.test(given) ? [textIn('posix')] : []), ...(!shell && /\s--%\s/.test(given) ? [textIn('powershell')] : []), ...(/[\\`^]\r?\n/.test(given) ? waysOf(given, way).flatMap(one => continuedReadings(given, shell, one).readings) : [])])] };
}

// The longest line a check reads, in characters, and the longest text that the values of a line may make of a word.
const LONGEST_LINE = 1024 * 1024;

// A text with each read of a name (`$x`, `${x}`) for what `valueOf(read, name)` gives, or null where that is longer than
// LONGEST_LINE. Named failure (#2366 row 79): `a=aaaaaaaa; a=$a$a$a$a; ...` makes a value too long for Node to hold with 12
// settings, so the length is counted before anything is joined.
const READ = /\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/g;
function withValues(text, valueOf) {
  let length = text.length;
  for (const [read, braced, plain] of text.matchAll(READ)) length += valueOf(read, braced ?? plain).length - read.length;
  return length > LONGEST_LINE ? null : text.replace(READ, (read, braced, plain) => valueOf(read, braced ?? plain));
}

module.exports = Object.freeze({ LONGEST_LINE, READ, Onward, bashWaits, commentsIn, continuedReadings, documentsIn, runAt, settledReadings, settledText, splitAsShell, waysOf, withEdits, withValues });
