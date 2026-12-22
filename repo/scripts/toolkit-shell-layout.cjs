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
// Gives `kept`, those separators' places, and `patterns`, the ones among them that end a case pattern in a $(...); `cuts`, the
// comments and bodies in order ({ from, to, body, comment, fills }: a body ends at `body`, where its marker's line starts, and
// `fills` says the shell fills in what stands in it); and `comments`, the place each comment ends, those inside a body among
// them. `prose` reads a body as its text, whose quotes are no quotes.
// Not covered: a comment glued to a variable or a number in a PowerShell expression (`$y = $x#it's`), which is read as text, as
// PowerShell reads it in a command's words.
const KEPT_SEPARATOR = /[;|&\r\n()]/;
const LAYOUT_RUN = { '': /[^\s"'`\\$#<@;&|(){}\u2018-\u201e]+/y, "'": /[^'`\u2018-\u201b;|&\r\n()]+/y, '"': /[^"`\\$;|&\r\n()\u201c-\u201e]+/y, $: /[^'`\\;|&\r\n()]+/y, prose: /[^`\\$]+/y };
const HEREDOC = /<<(-?)[ \t]*((?:\\[^\r\n]|'[^'\r\n]*'|"[^"\r\n]*"|[^\s;&|()<>'"\\`])+)/y;
const HERE_STRING = /@(['"])[ \t]*\r?\n/y;
const MOST_NESTED_BODIES = 4;
// A ${...} that takes a pattern: ${x%y}, ${x#y}, ${x/y/z}, ${x^y}, ${x,y}, with an index or a ! before the name.
const TAKES_PATTERN = /\$\{!?(?:\w+|[-@*#?$!])(?:\[[^\]\n]{0,64}\])?[#%/^,]/y;
const VALUES = { value: true, pattern: true };
// What a bash case stands after, where it starts a command and is no plain word.
const BEFORE_CASE = /(?:[(;&|\n{!]|(?:^|[\s;(])(?:then|do|else|elif|if|while|until|time))\s*$/;
function shellLayout(text, { powershell = false, prose = false } = {}, nested = 0) {
  const kept = []; const patterns = new Set(); const cuts = []; const comments = []; const waiting = []; const frames = [];
  const singles = powershell ? /['\u2018-\u201b]/ : /'/; const doubles = powershell ? /["\u201c-\u201e]/ : /"/;
  const escape = powershell ? '`' : '\\';
  // The quote open here ('' for none) and where `kept` stood when it opened; what is around it ('(' for $(...), '`' for a
  // backtick span, '{' for ${ ...; }, 'value' or 'pattern' for ${...}, '' for nothing), where `kept` stood when that opened and
  // how deep its brackets are, and how deep each case command open in it stands; whether a word is under way; and whether the quote or
  // $(...) open here started its word.
  let quote = prose ? 'prose' : ''; let mark = 0; let kind = ''; let start = 0; let depth = 0; let cases = []; let glued = false; let first = false;
  // Where the backtick span under way ends: at its next unescaped backtick, whatever quote or $(...) stands open inside it.
  // A heredoc opened inside it has no body after it.
  let spanEnd = Infinity; let outside = 0;
  const enter = opened => { if (!quote) first = !glued; frames.push({ quote, mark, kind, start, depth, cases, first }); quote = ''; kind = opened; start = kept.length; depth = 1; cases = []; glued = false; };
  const leave = () => { ({ quote, mark, kind, start, depth, cases, first } = frames.pop()); glued = !powershell || !first; };
  const open = (opened, width = 1) => { quote = opened; mark = kept.length; first = !glued; glued = true; return width - 1; };
  const close = () => { quote = ''; glued = !powershell || !first; };
  // Where `kept` stood when what a state has open began: a value, else its quote. -1 when it has neither.
  const openedAt = state => (VALUES[state.kind] ? state.start : state.quote && state.quote !== 'prose' ? state.mark : -1);
  const lastBrace = powershell ? text.lastIndexOf('}') : -1;
  // The last place each line and each here-string's end stands, so one that never comes is looked for once.
  let lastLines = null; const lastEnds = {};
  const bodyEnd = (from, marker, tabs) => {
    if (!lastLines) {
      lastLines = [new Map(), new Map()]; let at = 0;
      for (const line of text.split('\n')) { const bare = line.replace(/\r$/, ''); lastLines[0].set(bare, at); lastLines[1].set(bare.replace(/^\t+/, ''), at); at += line.length + 1; }
    }
    if ((lastLines[tabs ? 1 : 0].get(marker) ?? -1) < from) return null;
    const lines = new Onward(from);
    for (let at = from; ;) {
      const end = text.indexOf('\n', at); const line = text.slice(at, end < 0 ? text.length : end);
      if ((tabs ? line.replace(/^\t+/, '') : line).replace(/\r$/, '') === marker) return { body: at, to: at + line.length };
      at = lines.to(end + 1);
    }
  };
  const cutBody = (from, body, to, fills) => {
    cuts.push({ from, to, body, comment: false, fills });
    if (nested < MOST_NESTED_BODIES) for (const end of shellLayout(text.slice(from, body), { powershell }, nested + 1).comments) comments.push(from + end);
  };
  const onward = new Onward();
  for (let at = 0; at < text.length; at = onward.to(at + 1)) {
    const char = text[at]; const next = text[at + 1];
    if (at >= spanEnd) {
      for (let inner = true; inner;) { const opened = openedAt({ quote, mark, kind, start }); if (opened >= 0) kept.length = opened; inner = kind !== '`'; leave(); }
      waiting.length = Math.min(waiting.length, outside); spanEnd = Infinity; continue;
    }
    const run = runAt(LAYOUT_RUN[quote], text, at);
    if (run) {
      if (kind === '(' && !quote && !glued && !powershell) { if (run === 'case' && BEFORE_CASE.test(text.slice(Math.max(0, at - 64), at))) cases.push(depth); else if (run === 'esac') cases.pop(); }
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
      glued ||= next !== '\n' && width === 1; at += width; continue;
    }
    if (quote === '$') { if (char === "'") close(); else if (KEPT_SEPARATOR.test(char)) kept.push(at); continue; }
    if (char === '$' && next === '(') { enter('('); at += 1; continue; }
    if (char === '$' && next === '{' && !powershell) {
      TAKES_PATTERN.lastIndex = at;
      enter(/[\s|]/.test(text[at + 2] || '') ? '{' : quote && !TAKES_PATTERN.test(text) ? 'value' : 'pattern'); at += 1; continue;
    }
    if (char === '$' && next === '{' && at < lastBrace) {
      const end = text.indexOf('}', at); for (let one = at; one < end; one += 1) if (KEPT_SEPARATOR.test(text[one])) kept.push(one);
      at = end; glued = true; continue;
    }
    if (char === '`') {
      let end = at + 1; while (end < text.length && text[end] !== '`') end += text[end] === '\\' ? 2 : 1;
      if (end >= text.length) { glued = true; continue; }
      spanEnd = end; outside = waiting.length; enter('`'); continue;
    }
    if (VALUES[kind] && !quote) {
      if (char === '}') leave();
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
    if ((char === '#' || block) && (!glued || (powershell && /[{}]/.test(text[at - 1])))) {
      const end = text.indexOf(block ? '#>' : '\n', at + 1); const to = Math.min(spanEnd, end < 0 ? text.length : block ? end + 2 : end);
      cuts.push({ from: at, to, body: to, comment: true, fills: false }); if (!block) comments.push(to);
      at = to - 1; continue;
    }
    if (block) { at += 1; continue; }
    if (powershell && char === '@' && !glued) {
      HERE_STRING.lastIndex = at; const mark = HERE_STRING.exec(text)?.[1];
      if (mark) {
        const from = HERE_STRING.lastIndex; const ending = `\n${mark}@`;
        lastEnds[mark] ??= text.lastIndexOf(ending);
        if (lastEnds[mark] >= from - 1) { const end = text.indexOf(ending, from - 1); cutBody(from, end + 1, end + 3, mark === '"'); at = end + 2; glued = true; continue; }
      }
    }
    if (!powershell && char === '<' && next === '<') {
      if (text[at + 2] === '<') { at += 2; glued = false; continue; }
      HEREDOC.lastIndex = at; const opener = HEREDOC.exec(text);
      if (opener && HEREDOC.lastIndex <= spanEnd) {
        for (let one = HEREDOC.lastIndex - opener[2].length; one < HEREDOC.lastIndex; one += 1) if (KEPT_SEPARATOR.test(text[one])) kept.push(one);
        waiting.push({ marker: opener[2].replace(/\\(.)|['"]/g, '$1'), tabs: opener[1] === '-', fills: !/['"\\]/.test(opener[2]) });
        at = HEREDOC.lastIndex - 1; glued = true; continue;
      }
    }
    if (singles.test(char) || doubles.test(char)) { open(singles.test(char) ? "'" : '"'); continue; }
    if (char === '\n') for (const { marker, tabs, fills } of waiting.splice(0)) { const end = bodyEnd(at + 1, marker, tabs); if (end && end.to < spanEnd) { cutBody(at + 1, end.body, end.to, fills); at = end.to; } }
    if (char === ')' && kind === '(' && cases.at(-1) === depth) { kept.push(at); patterns.add(at); glued = false; continue; }
    if (kind === '(' || (kind === '{' && !glued)) { if (char === kind) depth += 1; else if (char === (kind === '(' ? ')' : '}') && --depth === 0) { leave(); continue; } }
    glued = !/[\s;&|()<>]/.test(char);
  }
  const opened = [...frames, { quote, mark, kind, start }].map(openedAt).find(place => place >= 0);
  if (opened !== undefined) kept.length = opened;
  return { kept, patterns, cuts, comments };
}

// A text split as the shell splits it: each separator kept in a word is a blank, since to the program it is text and never
// ends its command, but a line break where a case pattern's ) stood, so no reader closes the $(...) around it there; and each comment and body stands on lines of its own after the commands, split the same way by itself.
// A body the shell fills in is there as a script and as prose, since only what stands in its $(...) runs unless a shell is
// given it.
function splitAsShell(text, { powershell = false, prose = false } = {}, nested = 0) {
  const { kept, patterns, cuts } = shellLayout(text, { powershell, prose }, MOST_NESTED_BODIES);
  if (!kept.length && !cuts.length) return text;
  const commands = []; const after = []; let from = 0; let next = 0;
  const take = to => {
    for (; next < kept.length && kept[next] < to; next += 1) { commands.push(text.slice(from, kept[next]), patterns.has(kept[next]) ? '\n' : ' '); from = kept[next] + 1; }
    commands.push(text.slice(from, to));
  };
  for (const { from: start, to, body, comment, fills } of cuts) {
    take(start); from = to;
    const piece = comment ? text.slice(start, body).replace(/^<?#+/, ' ') : text.slice(start, body);
    after.push(nested < MOST_NESTED_BODIES ? splitAsShell(piece, { powershell }, nested + 1) : piece);
    if (fills && nested === 0 && /[$`]/.test(piece)) after.push(splitAsShell(piece, { powershell, prose: true }, nested + 1));
  }
  take(text.length);
  return [commands.join(''), ...after].join('\n');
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
  return given.replace(/(\\+|`+|\^+)\r?\n/g, (whole, marks, at) => (ends.has(at + whole.length - 1) ? '\n' : marks.length % 2 === 0 ? `${marks}\n` : marks.slice(1) + between(marks[0])));
}

module.exports = Object.freeze({ Onward, joinedLines, runAt, splitAsShell });
