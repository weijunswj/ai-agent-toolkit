'use strict';

// Whether a shell command may hold a landing the merge hold did not read (toolkit-merge-hold.cjs).
//
// The hold reads landings as plain text: `gh pr merge`, and a pull request's merge path beside
// `gh api`. This reader asks the other question: with those taken out, can anything left in the
// command still be a landing? One rule, whatever runs the words: a place where the shell may put gh,
// a subcommand and a landing word is one the hold must have read, or the command is refused. So it
// looks at every place in the text, not at a list of wrappers (find -exec, watch, a git alias, a
// script fed to a shell, a tool it has never heard of).
//
// How a place is read:
//   - the text is read as written and as the shell splits it (toolkit-shell-call.cjs splitAsShell): a separator in a quoted
//     value ends no command, and a quote in a comment or a heredoc's body pairs with none of the command's;
//   - each is read as each shell may spell it (quotes, escapes, carets, braces and line continuations undone:
//     spellingReadings);
//   - what is filled in later is a HOLE: a variable, `$(...)`, a backtick span, a PowerShell `& (...)`,
//     the name xargs or parallel puts its input in ({}, or any name after -I), a cmd for loop's %i. What
//     stands inside one is read as a command of its own. A hole may be any word or several, so
//     `$G pr merge`, `gh pr $V` and `gh $N merge` are refused as they stand;
//   - a name the command itself gives a meaning to (a shell, PowerShell, git or gh alias, a function) is a
//     hole where that program looks it up, so half a landing in an alias joins the half after it. A function
//     whose whole body is plain echo or printf lines only prints its words, so its name is none (a call of it that
//     reads `log pr merge word`, with nothing after the word, is still refused as a renamed gh would be);
//   - a redirection, whatever its form, is no word of the command;
//   - where more is hidden (`gh $A`, `$G $P $V`, `$G pr $V`), a hole counts as a landing word only when
//     the text holds that word somewhere no plainly written gh command accounts for (`A="pr merge 7"`),
//     so `gh "$@"` or `$CMD $file` beside an unrelated word passes.
// Landings: gh pr merge; gh repo sync; a gh alias that names merge, or whose expansion is filled in,
// given on stdin or loaded from a file; gh api to a merge path, to a path or GraphQL merge the hold always
// refuses, or a write whose path, with its holes filled in, may be one. A filled-in method is a write. The
// first two and an API write count behind any other program name too, since it may be a renamed gh (./hub), but a
// write whose path is hidden whole counts there only where the text names GitHub's API or hands gh on
// (namesGithub): `node server.js api -X PUT "$URL"` is that program's own. A hole in an API path may be any
// stretch of a landing's path, its start included (`$P/5/merge`), where the rest shows a whole landing word or the
// text holds the hidden ones (stretchLands).
// gh's subcommands are read in their own lower case, so prose such as "the PR merge card" is no landing.
//
// The cost is linear in the command's length. The text is only ever read, never run. Text that merely
// quotes a landing (a commit message with `$G pr merge` in it) is refused like the plain form is:
// nothing in the text shows which of the two it is.
// Not covered: a name built or reworded by a program (python's "g" + "h", sed) or by the shell itself (a file
// pattern such as m[e]rge, PowerShell's -replace, -join, -f and string methods, zsh's alias -g, parallel's
// {= =}), a file's contents (a script, a GraphQL query, a git or gh alias kept by an earlier command), gh
// extensions, a renamed gh given its words by xargs, a function or a variable, one renamed by an earlier command
// with nothing in the text that names GitHub's API (`./hub api -X PUT "$U"`), a repository with an API
// word's own name behind a filled-in owner (`repos/$O/pages/$W`), a path that shows only part of a landing's word
// beside a filled-in start (`$B/re$X`), api itself in a variable beside a path filled in in part
// (`O="api -X PUT"; gh $O "${P}5/merge"`), a gh call a
// heredoc's text gives once trimmed (`${a% x} merge 5`), and a command whose hidden words leave no landing word in the text (`gh repo $V`, `gh api -X POST "$URL"`).

const { commandWord, runAt, runsProgram, spellingReadings, splitAsShell } = require('./toolkit-shell-call.cjs');

const HOLE = '\u0001';
// Stands where a landing the hold judges was: it ends a command, and is no word.
const READ = '\u0002';
const VARIABLE = /\$(?:\{[^}\n]{0,200}\}|(?:(?:env|script|global|local|private|using|variable):)?[A-Za-z_]\w*|[@*#?0-9])(?:\[[^\]\s]{0,64}\]|\.[A-Za-z]\w{0,64}(?:\(\))?)*/y;
const CMD_VARIABLE = /%[A-Za-z_]\w{0,64}(?::[^%\r\n]{0,200})?%/g;
// cmd's delayed variable (!V!) and a for loop's (%i, %%i, %~ni).
const CMD_DELAYED = /![A-Za-z_]\w{0,64}(?::[^!\r\n]{0,200})?!/g;
const CMD_LOOP = /%{1,2}(?:~[A-Za-z$:]{0,16})?[A-Za-z#?](?![\w%])/g;
const SEPARATOR = /[;|&\r\n()\u0002]/;
// The options gh takes before a subcommand: with the next word as the value, or with it attached.
const VALUE_OPTION = /^(?:-R|--repo|--hostname)$/;
const JOINED_OPTION = /^(?:-R.|--repo=|--hostname=)/;
// A redirection, with the next word as its file, or with it attached. A here-string (<<<) is input
// for the program, so its words are read.
const REDIRECT = /^\d*(?:>{1,2}|<{1,2})$/;
const JOINED_REDIRECT = /^\d*(?:>{1,2}|<{1,2})[^<>]|^<<<$/;
// Any redirection with its file, for a reading without them: the file's words are kept on a line of their
// own, since a here-string's may be fed on as words.
const REDIRECTION = /(?:\d{1,9}|\{\w{1,64}\}|[&*])?(?:<<<|<<-?|<>|<&|>>|>\||>&|[<>])[ \t]{0,64}((?:"[^"]*"|'[^']*'|[^\s"';|&()<>])*)/g;
const FEEDS_WORDS = /\b(?:xargs|parallel)\b/;
// The names xargs and parallel put their input in: -I NAME (also after other short options), -iNAME,
// --replace=NAME, BSD's -J NAME.
const FED_NAME = /(?:^|\s)-(?:[0-9A-Za-z]{0,16}[IJ]\s{0,8}|[0-9A-Za-z]{0,16}i|-re[a-z]{0,5}=)(\S{1,64})/g;
const MOST_FED_NAMES = 8;
// A gh command whose subcommand words are both written out: its words are accounted for.
// Both take so many options, since the words of one may start the next (`gh -x;gh -x;`): past them a
// command is not plain, and its words count as loose. One after a ! is a git alias's, whose words go on
// where git reads the alias.
const PLAIN_GH = /(^|[^\w!-])gh(?:\.exe)?(?:[ \t]+-\S+){0,16}[ \t]+(?:api|[a-z][a-z-]*[ \t]+[a-z][a-z-]*)(?![\w=-])/g;
// The same with its repository or host as the next word (`gh --repo o/r pr checks 5`), where the command starts: in a
// variable's value (`A="gh --repo o/r pr"`) its words are only half of one.
const PLAIN_GH_REPOSITORY = /((?:^|[\n;|&({\u0002])[ \t]{0,8}(?:(?:do|then|else|if|while|until|!)[ \t]{1,8})?)gh(?:\.exe)?(?:[ \t]+(?:(?:-R|--repo|--hostname)[ \t]+[^\s;|&()-][^\s;|&()]*|-\S+)){1,16}[ \t]+(?:api|[a-z][a-z-]*[ \t]+[a-z][a-z-]*)(?![\w=-])/g;
const PLAIN_GIT_MERGE = /\bgit(?:[ \t]+-\S+){0,16}[ \t]+merge\b/g;
const WORD_BREAK = /[\s=,;|&(){}[\]<>:\u0001\u0002]+/;
// Programs whose words are only printed, and a command that only prints: nothing it prints goes on to
// a file or a program, and nothing in it is filled in.
const PRINTS = /^(?:echo|printf|write-output|write-host)$/i;
const ONLY_PRINTS = /^\s*(?:echo|printf|write-output|write-host)\s[^|<>&;`$()\r\n]*$/i;
const PULL_MERGE = /\bpulls\/[^\s/]{1,200}\/merge(?![\w-])|\u0001\/merges?(?![\w-])/;
// A GraphQL mutation's field whose name is filled in, wholly or in part: ${M}Request(input: ...).
const HIDDEN_FIELD = /\u0001\w{0,80}\s{0,20}\(|\bmutation(?![\w-])[^{]{0,300}\{\s{0,20}[^\s({]{0,80}\u0001/;
// What a repository's API paths go on with, so `repos/$R/contents/$P` is not read as owner $R.
const API_PART = /^(?:actions|autolinks|branches|check-runs|check-suites|collaborators|comments|commits|contents|deployments|dispatches|environments|forks|git|hooks|issues|keys|labels|merge-upstream|merges|milestones|pages|properties|pulls|releases|rulesets|statuses|tags|topics|vulnerability-alerts)$/;

// Characters withHoles() gives no meaning, and a value in braces with something the shell fills in.
const HOLE_RUN = /[^$<>`()}]+/y;
const FILLED_BRACES = /\$\{[^}\n]{0,200}[$`]/;
const BRACES_END = /[}\n]/g;
const MOST_IN_BRACES = 200;
// The text with every hole in place of what the shell fills in, and what stood inside each one as a
// command of its own after it. `spans` reads a backtick pair as bash's substitution; without it a
// backtick is PowerShell's escape and stays for the spelling readings to drop. A value in braces ends at its first }.
// `nested` gives only what stands in such values, each read to its own } with holes of its own (${V:-$(gh api "$P/5")}). Either way
// the text is read once: read again for each value, a text took twice as long for each one more.
function withHoles(text, spans, nested = false) {
  const inner = []; let values = 0;
  const open = [];
  let out = [];
  // Whether the value in braces that starts at a place ends where VARIABLE still reads it. The next end is looked for once. Named
  // failure: VARIABLE read 200 characters for each `${` with no end, there and back, most of the time that a line of them took.
  let ends = -1;
  const closes = index => {
    if (ends < index + 2) { BRACES_END.lastIndex = index + 2; ends = BRACES_END.exec(text)?.index ?? text.length; }
    return text[ends] === '}' && ends - index - 2 <= MOST_IN_BRACES;
  };
  const enter = (kind, file = false) => { open.push({ kind, out, file }); out = []; };
  const leave = () => { const last = open.pop(); if (!nested || values) inner.push(out.join('')); if (last.kind === '{') values -= 1; out = last.out; out.push(last.file ? '/dev/fd/9' : HOLE); };
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const run = runAt(HOLE_RUN, text, index);
    if (run) { out.push(run); index += run.length - 1; continue; }
    // A process substitution (`< <(...)`) is a file's name, so no word of a landing.
    if ((char === '$' || char === '<' || char === '>') && text[index + 1] === '(') { enter('(', char !== '$'); index += 1; continue; }
    if (char === '$') {
      VARIABLE.lastIndex = index;
      const name = text[index + 1] !== '{' || closes(index) ? VARIABLE.exec(text) : null;
      if (name) {
        if (nested && FILLED_BRACES.test(name[0])) { enter('{'); values += 1; index += 1; continue; }
        // A default or a pattern in the braces (${V:-merge}) is text of its own.
        if (name[0][1] === '{' && (!nested || values)) inner.push(name[0].slice(2, -1));
        out.push(HOLE);
        index += name[0].length - 1;
        continue;
      }
    } else if (char === '`' && spans && text[index - 1] !== '\\') {
      if (open.length && open[open.length - 1].kind === '`') leave(); else enter('`');
      continue;
    } else if (char === '(') {
      let at = index - 1;
      while (text[at] === ' ' || text[at] === '\t') at -= 1;
      // PowerShell runs what `& (...)` or `. (...)` gives; any other parenthesis groups commands.
      if (text[at] === '&' || text[at] === '.') { out.push(' '); enter('('); continue; }
      open.push({ kind: ')', out: null });
    } else if (char === '}' && open.at(-1)?.kind === '{') {
      leave(); continue;
    } else if (char === ')' && open.length) {
      if (open[open.length - 1].kind === '(') { leave(); continue; }
      if (open[open.length - 1].kind === ')') open.pop();
    }
    out.push(char);
  }
  // A value that never ends is none, so what is behind it stands in no value.
  while (open.length) if (open.at(-1).out && !(nested && open.at(-1).kind === '{')) leave(); else open.pop();
  return [...(nested ? [] : [out.join('')]), ...inner].join('\n');
}

// A text with what cmd, or a program that fills in {}, puts there as holes; `cmd` says whether the command names cmd.
const NAMES_CMD = /\bcmd\b/i;
const cmdHoles = (text, cmd) => { const read = text.replace(/\{\}/g, HOLE).replace(CMD_VARIABLE, HOLE); return cmd ? read.replace(CMD_DELAYED, HOLE) : read; };

// The readings of a command's text a shell may make, holes in place: as written, and as `shell` splits it, or as bash and
// PowerShell each do where it may be PowerShell's, which has two: a # glued to a variable or a number is a comment in an
// expression, and text in a command's words.
function readingsOf(text, shell) {
  const splits = shell === 'posix' ? [{}] : [{}, { powershell: true }, { powershell: true, tight: true }];
  const texts = new Set([text, ...splits.map(split => splitAsShell(text, split))]);
  return [...new Set([...texts].flatMap(spelledReadings))];
}
function spelledReadings(text) {
  let plain = text.replace(/\^/g, '').replace(/\$(?:\{IFS\}|IFS\b)/g, ' ');
  plain = cmdHoles(plain, NAMES_CMD.test(plain));
  if (/%\S\s{1,8}in\b/i.test(plain)) plain = plain.replace(CMD_LOOP, HOLE);
  if (/\bparallel\b/.test(plain)) plain = plain.replace(/\{[\d./#%-]{1,8}\}/g, HOLE);
  // A quoted list is one word after another: ["gh", "pr"], 'pr','merge', 'gh',['pr'.
  plain = plain.replace(/(["'])\s{0,8},\s{0,8}(?=\[?["'])/g, '$1 ');
  const bases = [];
  const values = FILLED_BRACES.test(plain) ? [false, true] : [false];
  for (const spans of plain.includes('`') ? [false, true] : [false]) {
    const base = values.map(nested => withHoles(plain, spans, nested)).join('\n');
    bases.push(base.replace(/\d{0,9}>&\d{0,9}/g, ' ').replace(/&>/g, '>'));
    // Beside that reading, never in its place: the pair of quotes after a > in prose may be another's.
    if (/[<>]/.test(base)) {
      const files = [];
      bases.push([base.replace(REDIRECTION, (match, file) => { files.push(file); return ' '; }), ...files].join('\n'));
    }
  }
  const readings = new Set();
  const plainOf = base => base.replace(/\$?["']|`/g, '').replace(/\\[nrt]/g, ' ').replace(/\\/g, '/');
  for (const base of bases) {
    // Quotes dropped and the path marks kept (C:\tools\gh.exe), a written line break or tab a blank.
    readings.add(plainOf(base));
    for (const reading of spellingReadings(base)) readings.add(reading);
  }
  return [...readings];
}

// A reading with the names xargs or parallel fill in as holes: null when it names none, and false when it
// names more than anyone writes, which is not read.
function fedNames(reading) {
  const at = reading.search(FEEDS_WORDS);
  if (at < 0) return null;
  const names = new Set();
  // A name may hold a hole ({}x), and what stands before the hole may be all of it. A hole alone is one already.
  for (const [, name] of reading.slice(at).matchAll(FED_NAME)) for (const one of [name, name.split(HOLE)[0]]) if (one && !isHole(one)) { names.add(one); if (names.size > MOST_FED_NAMES) return false; }
  if (!names.size) return null;
  const pattern = [...names].sort((a, b) => b.length - a.length).map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  return reading.slice(0, at) + reading.slice(at).replace(new RegExp(pattern, 'g'), HOLE);
}

// A word without the marks around it.
function bareWord(word) {
  if (/[\w\u0001@/<>-]/.test(word[word.length - 1]) && /^[\w\u0001@/.\\<>=-]/.test(word)) return word;
  let end = word.length;
  while (end > 0 && /[^\w\u0001@/<>-]/.test(word[end - 1])) end -= 1;
  return word.slice(0, end).replace(/^[^\w\u0001@/.\\<>=-]+/, '');
}
// The names a command gives a meaning to, by the program that looks them up: git, gh, or the shell.
const SETS_ALIAS = /^(?:set-alias|new-alias|sal|nal)$/i;
const FUNCTION = /(?:^|[\s;&|{])([A-Za-z_][\w-]{0,63})[ \t]{0,8}\([ \t]{0,8}\)|\bfunction[ \t]{1,8}([\w:-]{1,64})/gi;
function definedNames(text, commands) {
  const names = { git: new Set(), gh: new Set(), shell: new Set() };
  if (!/\balias|\b(?:sal|nal|function)\b|\(\s{0,8}\)/i.test(text)) return names;
  for (const [, plain, named] of text.matchAll(FUNCTION)) names.shell.add(plain || named);
  for (const words of commands) {
    let gh = false;
    for (let at = 0; at < words.length; at += 1) {
      const word = words[at];
      // Git reads a key in any letter case, also given as key=name (GIT_CONFIG_KEY_0=alias.m, --config-env=).
      const git = /(?:^|=)alias\.([^=]{1,64})/i.exec(word);
      if (git) names.git.add(git[1].toLowerCase().replace(/\.command$/, ''));
      else if (word === 'alias' && gh) { if (words[at + 1] === 'set') names.gh.add(words.slice(at + 2, at + 6).find(next => !next.startsWith('-'))); }
      else if (word === 'alias') for (at += 1; at < words.length; at += 1) { const name = /^([^=]{1,64})=/.exec(words[at]); if (name) names.shell.add(name[1]); }
      else if (SETS_ALIAS.test(word)) for (const next of words.slice(at + 1, at + 6)) if (!next.startsWith('-')) names.shell.add(next);
      gh = gh || fitsGh(word) === 2;
    }
  }
  return names;
}
// The commands that use such a name, with a hole in its place: a git alias after git, a gh alias as gh's
// first word, and any other where no gh stands before it.
function withNames(commands, names) {
  if (!names.git.size && !names.gh.size && !names.shell.size) return [];
  return commands.map(words => {
    let git = false; let gh = -1; let used = false;
    const read = words.map((word, at) => {
      const hidden = (git && names.git.has(word.toLowerCase())) || (gh < 0 && names.shell.has(word)) || (gh >= 0 && names.gh.has(word) && words.slice(gh + 1, Math.min(at, gh + 6)).every((before, index, all) => before.startsWith('-') || VALUE_OPTION.test(all[index - 1])) && at - gh < 6);
      if (/(?:^|[/\\])git(?:\.exe)?$/i.test(word)) git = true;
      if (gh < 0 && fitsGh(word) === 2) gh = at;
      used = used || hidden;
      return hidden ? HOLE : word;
    });
    return used ? read : null;
  }).filter(Boolean);
}

// A function whose whole body is echo, printf, Write-Output or Write-Host lines, up to the brace that opens it,
// and the words such a line may hold: plain ones, the function's own, variables, the date and `>&2`. Anything
// else (another program, a pipe, a file, a backtick, a typographic quote PowerShell ends a string at) is none.
// In a string a variable is its $ and one character, the rest of its name being plain text: read both ways, a
// string that never closes took twice as long for each variable more.
const FUNCTION_OPENS = /(^|[\s;&|])(?:function[ \t]{1,8}([\w-]{1,64})(?:[ \t]{0,8}\([ \t]{0,8}\))?|([A-Za-z_][\w-]{0,63})[ \t]{0,8}\([ \t]{0,8}\))(?=\s{0,8}\{\s)/gi;
const PRINTED = /[ \t]{1,16}(?:"(?:[^"`$\\\u2018-\u201f]|\\[^"]|\$(?:[A-Za-z0-9_@*#]|\{[A-Za-z0-9_@*#]{1,64}\}|\(date(?: [\w+%:. '-]{0,64})?\)))*"|'[^'\u2018-\u201f]*'|\$(?:[A-Za-z_]\w*|[@*#0-9])|[\w.:,+%/=-]+|1?>&2)(?=[\s;}])/y;
const PRINT_LINE = /\s{0,64}(?:echo|printf|write-output|write-host)(?=[\s;}])/iy;
const LINE_ENDS = /[ \t]{0,16}(?:[;\n]|(?=\}))/y;
const BODY_ENDS = /\s{0,64}\}(?=[ \t]{0,16}(?:[;\r\n]|$))/y;
const REDEFINES_PRINT = /\b(?:alias|sal|nal|set-alias|new-alias)\b|(?:^|[^\w-])(?:echo|printf|write-output|write-host)\s{0,8}\(\s{0,8}\)|\bfunction\s{1,8}(?:[a-z]+:)?(?:echo|printf|write-output|write-host)\b/i;
const MOST_PRINTED = 256;
// The text with the name of each such function dropped where it is defined: the body's words stay, so do the
// words each call prints, and a second definition of the same name still makes it a hole.
function withoutPrinters(text) {
  if (!/\{\s/.test(text) || REDEFINES_PRINT.test(text)) return text;
  return text.replace(FUNCTION_OPENS, (header, before, keyword, plain, start) => {
    let at = text.indexOf('{', start + header.length) + 1;
    const take = pattern => { pattern.lastIndex = at; const found = pattern.exec(text); if (found) at = pattern.lastIndex; return found !== null; };
    let lines = 0;
    for (let left = MOST_PRINTED; left > 0 && take(PRINT_LINE); lines += 1) {
      while (left > 0 && take(PRINTED)) left -= 1;
      if (!take(LINE_ENDS)) return header;
    }
    return lines && take(BODY_ENDS) ? before : header;
  });
}

// Every command of a reading, as words.
function commandsOf(reading) {
  return reading.split(SEPARATOR).map(part => part.split(/\s+/).map(bareWord).filter(Boolean)).filter(words => words.length > 0);
}

// How a word fits the name a landing needs: 2 as written, 1 when a hole in it may make it so, else 0.
function fits(word, name, most = 64) {
  if (word === undefined) return 0;
  if (word === name) return 2;
  if (/^@[A-Za-z_]\w*$/.test(word)) return 1;
  if (word.length > most || !word.includes(HOLE)) return 0;
  const pieces = word.split(HOLE);
  let at = pieces[0].length;
  if (!name.startsWith(pieces[0]) || !name.endsWith(pieces.at(-1)) || at + pieces.at(-1).length > name.length) return 0;
  for (const piece of pieces.slice(1, -1)) { const found = name.indexOf(piece, at); if (found < 0) return 0; at = found + piece.length; }
  return 1;
}
// The same for the gh program: a path to it, its Windows spellings, or a mark before it (!gh, x=gh).
function fitsGh(word) {
  if (!/gh|[\u0001@]/i.test(word)) return 0;
  if (word.startsWith('@') || (word.startsWith('-') && !word.includes('=')) || JOINED_OPTION.test(word) || JOINED_REDIRECT.test(word)) return 0;
  if (/(?:^|[^\w-])gh(?:\.(?:exe|cmd|bat|ps1))?$/i.test(word)) return 2;
  return fits(word.slice(Math.max(word.lastIndexOf('/'), word.lastIndexOf('\\')) + 1).replace(/\.(?:exe|cmd|bat|ps1)$/i, '').toLowerCase(), 'gh');
}
const isHole = word => /^\u0001+$/.test(word) || /^@[A-Za-z_]\w*$/.test(word);

// The places the next subcommand word may stand from `at`: past options and redirections, and past
// holes too, since a hole may be an option or nothing. The words' end is a place (undefined). Where a walk
// over options and redirections ends is worked out once for a command's words, from the last one back, so
// many gh words in a command share one walk.
const ends = new WeakMap();
function walkEnds(words) {
  if (!ends.has(words)) {
    const end = new Array(words.length + 2).fill(words.length);
    for (let at = words.length - 1; at >= 0; at -= 1) {
      const word = words[at];
      end[at] = VALUE_OPTION.test(word) || REDIRECT.test(word) ? end[at + 2] : JOINED_OPTION.test(word) || JOINED_REDIRECT.test(word) ? end[at + 1] : at;
    }
    ends.set(words, end);
  }
  return ends.get(words);
}
function places(words, at) {
  const end = walkEnds(words);
  const found = [];
  let index = Math.min(at, words.length);
  while (found.length < 5) {
    index = end[index];
    found.push(index);
    if (index >= words.length || !isHole(words[index])) break;
    index += 1;
  }
  return found;
}

// Where gh api's path stands in the words after api, read on from `at`, or -1 when that cannot be told.
function endpointAt(rest, at = 0) {
  while (at < rest.length && rest[at].startsWith('-')) {
    if (/^(?:-X|--method|--hostname|--cache)$/.test(rest[at])) at += 2;
    else if (/^(?:-X[A-Za-z]+|--(?:method|hostname|cache)=.+|-i|--(?:include|paginate|silent|slurp|verbose))$/.test(rest[at])) at += 1;
    else return -1;
  }
  return at < rest.length && !REDIRECT.test(rest[at]) && !JOINED_REDIRECT.test(rest[at]) ? at : -1;
}

// What gh itself fills in with the name of the branch the folder is on, which may be the default one: {branch}, its
// brace gone where it ends a word (bareWord), or the older :branch.
const GH_BRANCH = /\{branch(?:\}|$)|:branch\b/g;
// The words after the hole at `at` that may be the path, written out in part (`$O "${P}5/merge"`), past options and other
// holes: the first one, or each from an option on whose value may be several words (`$O -H "Accept: x" "${P}5/merge"`).
// One with no slash (`$O "${P}merge"`) is a path only where it ends as a landing does.
function pathsAfter(rest, at, heads) {
  let next = at; let from = at;
  while (next >= 0 && isHole(rest[next])) { from = next + 1; next = endpointAt(rest, from); }
  return (next < 0 ? rest.slice(from) : [rest[next]]).filter(one => {
    if (one.startsWith('-') || one.includes('/')) return !one.startsWith('-');
    const word = one.replace(/[?#].*$/, '').replace(GH_BRANCH, HOLE);
    const end = word.slice(Math.max(0, word.lastIndexOf(HOLE)));
    return ['merge', 'merges', 'merge-upstream', ...heads().map(head => head.split('/').pop())].some(name => fits(end, name, 400) === 1);
  });
}

// An API path as GitHub reads it, as parts: no query, host or doubled slash, and percent escapes decoded. A host with
// a hole in it (https://api.github.com$P/5/merge) may hold the path's start too, so that is a second reading.
function apiPaths(word) {
  const path = word.replace(/[?#].*$/, '').replace(GH_BRANCH, HOLE).replace(/%([2-7][0-9A-Fa-f])/g, (match, hex) => String.fromCharCode(parseInt(hex, 16))).replace(/\/{2,}/g, '/');
  const host = /^https?:\/([^/]+)/i.exec(path);
  const rest = host ? path.slice(host[0].length) : path;
  return [rest, ...(host?.[1].includes(HOLE) ? [HOLE + rest] : [])].map(one => one.replace(/^\/|\/$/g, '').split('/')).filter(parts => parts.length <= 24);
}
// The parts of a landing's path that have no one spelling: an owner's or a repository's name (a word of the API's own,
// written out, stands for itself), and a pull request's number.
const NAMED = part => part !== '' && !API_PART.test(part) && part !== 'refs' && part !== 'heads';
const NUMBERED = part => /^[\d\u0001]+$/.test(part);
const repository = name => [['repos', name, name], ['repositories', name]];
const suits = (part, wanted) => (typeof wanted === 'function' ? wanted(part) : fits(part, wanted, 400) > 0);
// Whether the written parts of a path can be `landing`'s, in order, a hole holding any stretch of it, slashes included:
// the end of one part, whole parts and the start of another (`${P}lls/5/merge`), or nothing. `at` holds each place in
// the landing the next written part may stand, so the cost is the two lengths multiplied, both of them short. A path's
// last part that starts as a name does (`feature-$X`) is that name: its hole does not hold all the rest of a landing.
function canBe(parts, landing) {
  let at = new Set([0]);
  for (const [index, part] of parts.entries()) {
    const next = new Set();
    const first = part.indexOf(HOLE);
    for (const place of at) {
      if (first >= 0 && isHole(part)) next.add(place);
      if (place === landing.length) continue;
      if (suits(part, landing[place])) next.add(place + 1);
      if (first < 0 || (first > 0 && landing[place] === NAMED && index === parts.length - 1) || !suits(part.slice(0, first + 1), landing[place])) continue;
      const end = part.slice(part.lastIndexOf(HOLE));
      for (let to = place + 1; to < landing.length; to += 1) if (suits(end, landing[to])) next.add(to + 1);
    }
    at = next;
  }
  return at.has(landing.length);
}
// Whether a path with holes may be a landing when each may hold any stretch of it. The path shows the landing's own word
// (`$P/5/merge`, `$P/heads/main`), or the text holds the words it hides (`names`): `"$B/$X"` alone is any path. A path
// that shows no such word and no `repos` is read with the repository in a hole too, so a branch written after its folder
// (`P=repos/o/a/git/refs/heads; "$P/feature/$X"`) is not taken for one.
function stretchLands(parts, on, names, heads) {
  if (!parts.some(part => part.includes(HOLE))) return false;
  const shows = (...words) => parts.some(part => part.split(HOLE).some(piece => words.includes(piece)));
  const lands = (shown, ...landing) => repository(shown || shows('repos', 'repositories') ? NAMED : isHole).some(start => canBe(parts, [...start, ...landing]));
  if (on('PUT') && (shows('merge') || (names('merge') && (shows('pulls') || names('pulls')))) && lands(shows('merge', 'pulls'), 'pulls', NUMBERED, 'merge')) return true;
  if (on('POST') && ['merges', 'merge-upstream'].some(word => (shows(word) || names(word)) && lands(shows(word), word))) return true;
  const shown = shows('heads') || (on('PATCH') && shows('refs'));
  return (shown || (on('PATCH') && names('heads') && names('refs'))) && on('PATCH', 'POST') && heads().some(head => lands(shown, 'git', 'refs', 'heads', ...head.split('/')));
}
// What may follow the repository in a path: a hole may be the owner, the name, both or all the rest.
function repositoryTails(parts) {
  if (parts[0] === 'repositories') return [parts.slice(2)];
  if (parts[0] !== 'repos') return parts[0].includes(HOLE) ? [parts.length > 1 ? parts.slice(1) : [HOLE]] : [];
  // A written part that only follows a repository says where it ends.
  const named = [...(isHole(parts[1] || '') && API_PART.test(parts[2] || '') ? [2] : []), ...(API_PART.test(parts[3] || '') ? [3] : [])];
  if (named.length) return named.map(at => parts.slice(at));
  const tails = [];
  if (parts[1]?.includes(HOLE)) tails.push(parts.length > 2 ? parts.slice(2) : [HOLE]);
  if (parts.length > 2) tails.push(parts.length === 3 && parts[2].endsWith(HOLE) ? [HOLE] : parts.slice(3));
  return tails.filter(tail => tail.length);
}
// Whether a write of `method` (? when that is filled in) to `word` may land: a pull request's merge path,
// a branch merge, or the ref of one of `heads`, the default branch's names. `names` says whether the text
// holds a word somewhere, which a path hidden to its last part needs (`W=merges; gh api repos/o/r/$W`), and `hidden`
// whether one whose start is filled in may be GitHub's.
function pathMayLand(word, method, names, heads, hidden) {
  const on = (...methods) => method === '?' || methods.includes(method);
  return apiPaths(word).some(parts => (hidden && stretchLands(parts, on, names, heads)) || repositoryTails(parts).some(tail => {
    const [first, second, third] = tail;
    if (tail.length === 1 && isHole(first)) return (on('PUT') && names('merge')) || (on('POST') && names('merge', 'merges', 'merge-upstream')) || (on('PATCH') && names('heads', 'refs'));
    if (on('PUT') && fits(first, 'pulls') && (tail.length === 3 ? fits(third, 'merge') : tail.length === 2 && second.endsWith(HOLE) && (method === 'PUT' || names('merge')))) return true;
    if (on('POST') && tail.length === 1 && (fits(first, 'merges') || fits(first, 'merge-upstream'))) return true;
    // A written part that cannot begin a default branch's ref (heads/feature-$X) passes.
    return on('PATCH', 'POST') && /^git(?:\/refs(?:\/heads)?)?[/\u0001]|^\u0001\/(?:refs|heads)\//.test(`${tail.join('/')}/`)
      && (method !== 'POST' || /\/heads\//.test(tail.join('/'))) && heads().some(head => fits(tail.join('/'), `git/refs/heads/${head}`, 400));
  }));
}

// What points at GitHub's API. A folder named repos (`~/repos/app`, `/srv/repos/app`, `C:/Users/me/repos/app`) is no
// path of its own: what stands before it, from the word's start, is a home, a drive or a folder.
// PowerShell's assignment (`$R = 'repos'`) starts a statement, which `[ "$X" = repos ]` does not.
const NAMES_GITHUB = /(?<![\w.-]|(?:^|[\s=])(?:~|[A-Za-z]:|\/[\w.-]{1,64})(?:\/[\w.-]{1,64}){0,16}\/)(?:repos|repositories)\/|(?<![\w.-])pulls\/|(?:=|(?:^|[\n;&|({\]])[ \t]{0,8}\u0001[ \t]{0,8}=[ \t]{0,8})\/?(?:repos|repositories|pulls)(?![\w./-])/;
const GITHUB_MARK = /\bmerge_method\b|\bapi\.github\.com\b|\bvnd\.github\b|\bx-github-|\bGH_(?:HOST|TOKEN|ENTERPRISE_TOKEN)\b|--hostname[\s=]{1,4}(?:github\.com|[\w-]{1,64}\.ghe\.com)(?![\w.-])/i;
// PowerShell's way to set one of gh's settings ($env:GH_HOST = ...), where reading its value names nothing.
const GH_SETTING = /\$(?=env:GH_(?:HOST|TOKEN|ENTERPRISE_TOKEN)[ \t]{0,8}(?:\?\?|\+)?=(?!=))/gi;
const HOME_FOLDER = /\$(?:HOME\b|\{HOME\}|env:(?:HOME|USERPROFILE)\b)(?=["']?[/\\])/gi;

// The methods that land nothing.
const READS = ['GET', 'DELETE'];
// The methods a landing takes. Every other one lands nothing, so all of them are read as one.
const LANDS = ['PUT', 'POST', 'PATCH'];
// A text without one of these names no gh, as written, filled in or by a name the command defines.
const MAY_NAME_GH = /gh|[\u0001@]|\balias|\b(?:sal|nal|function)\b|\(\s{0,8}\)/i;
// One reading of the command: its commands, and the words no plain gh command accounts for. Each
// answer about the whole text or a whole command is worked out once (`known`), so a command that
// repeats a gh word costs no more than its length.
class Reading {
  constructor(text, alwaysRefused, heads) {
    this.text = text;
    this.alwaysRefused = alwaysRefused;
    this.heads = heads;
    this.commands = commandsOf(text);
    this.commands.push(...withNames(this.commands, definedNames(text, this.commands)));
    this.fed = FEEDS_WORDS.test(text);
    this.loose = null;
    this.known = new Map();
  }

  once(about, question, work) {
    if (!this.known.has(about)) this.known.set(about, new Map());
    const answers = this.known.get(about);
    if (!answers.has(question)) answers.set(question, work());
    return answers.get(question);
  }

  // Whether the text holds each name somewhere a plainly written gh command does not account for.
  names(...names) {
    this.loose = this.loose || new Set(this.text.replace(PLAIN_GH, '$1 ').replace(PLAIN_GH_REPOSITORY, '$1 ').split(WORD_BREAK).map(word => (fitsGh(word || '-') === 2 ? 'gh' : word)));
    return names.every(name => this.loose.has(name));
  }
  // Whether one of `words` stands anywhere, in a path too, but for git's own merge.
  mentions(...words) {
    return words.some(word => this.once(this, word, () => new RegExp(`(?:^|[^\\w.-])${word}(?![\\w-])`).test(this.text.replace(PLAIN_GIT_MERGE, ' '))));
  }

  // Whether the text names GitHub's API (a path, its host, a header, a merge's own field or gh's own settings), or a command hands gh
  // to another program, as one that gives it another name does (`ln -s /usr/bin/gh hub`).
  namesGithub() {
    return NAMES_GITHUB.test(this.text) || GITHUB_MARK.test(this.text) || this.commands.some(words => {
      const program = words.findIndex(word => !/^[A-Za-z_]\w*=/.test(word));
      return words.some((word, at) => at !== program && fitsGh(word) === 2);
    });
  }

  lands() { return this.commands.some(words => words.some((word, at) => { const gh = fitsGh(word); return gh > 0 && this.landsAt(words, at, gh); })); }

  // Whether the words from a gh (gh 2) or a hole that may be gh (gh 1) at `at` may land. `aliased`
  // is set for the words a gh alias stands for.
  landsAt(words, at, gh, aliased = false) {
    for (const noun of places(words, at + 1)) {
      if (this.pairAt(words, noun, gh, 'pr', 'merge') || this.pairAt(words, noun, gh, 'repo', 'sync')) return true;
      // $A merge 7, with A="gh pr".
      if (gh === 1 && words[noun] === 'merge' && this.names('gh', 'pr')) return true;
      const api = fits(words[noun], 'api');
      // A command's first api word answers for its later ones.
      if (api && (api === 2 || this.names('api', ...(gh === 1 ? ['gh'] : []))) && this.once(words, 'api', () => this.apiLands(words.slice(noun + 1)))) return true;
      if (!aliased && words[noun] === 'alias' && this.aliasLands(words, noun + 1, gh)) return true;
    }
    return false;
  }

  pairAt(words, at, gh, noun, verb) {
    const named = at >= words.length && this.fed ? 1 : fits(words[at], noun);
    if (!named) return false;
    for (const place of places(words, at + 1)) {
      const done = place >= words.length && this.fed ? 1 : fits(words[place], verb);
      if (done === 2 && gh + named > 2) return true;
      // `gh pr $V` names no command this can read.
      if (done === 1 && gh === 2 && named === 2 && noun === 'pr') return true;
      if (!done && !(named === 1 && (at >= words.length || isHole(words[at])))) continue;
      const needed = [...(gh === 1 && named + done < 4 ? ['gh'] : []), ...(named === 1 ? [noun] : []), ...(done === 2 ? [] : [verb])];
      if (this.names(...needed)) return true;
    }
    return false;
  }

  // gh alias set <name> <what gh runs for it>, or gh alias import <file>, which this cannot read.
  aliasLands(words, at, gh) {
    return places(words, at).some(place => {
      if (words[place] === 'import') return true;
      if (!fits(words[place], 'set')) return false;
      let name = place + 1;
      while (words[name]?.startsWith('-')) name += 1;
      if (name >= words.length) return false;
      if (this.once(words, 'last merge', () => words.findLastIndex(word => word.includes('merge'))) >= name) return true;
      let expansion = name + 1;
      while (/^--?[a-z]+$/.test(words[expansion] || '')) expansion += 1;
      const given = words[expansion];
      // None or - is read from stdin, and a filled-in one may name any command.
      const unread = given === undefined || given === '-' || REDIRECT.test(given) || JOINED_REDIRECT.test(given) || given.includes(HOLE);
      return (unread && (gh === 2 || this.names('gh'))) || this.landsAt(words, name, 2, true);
    });
  }

  // Whether a text names an API landing in full, whatever the method beside it.
  namesApi(text) { return PULL_MERGE.test(text) || this.alwaysRefused(text) || (/\bgraphql\b/.test(text) && /\bmutation(?![\w-])/.test(text) && HIDDEN_FIELD.test(text)); }

  // `words` is the words after api. Behind a name that is not gh only a write counts, and only what its own
  // words name; `renamed` then says whether the text names GitHub (namesGithub).
  apiLands(words, renamed = null) {
    if (!renamed && this.once(this, 'api', () => this.namesApi(this.text))) return true;
    // gh reads joined short options: -iX PUT, -iXPUT, -fbase=main.
    const rest = words.map(word => word.replace(/^-i+(?=[A-Za-z])/, '-'));
    const given = rest.join(' ');
    // gh takes the last method, and one written in a field's text is none, so every write named counts, each kind once:
    // the path is read for each, so the cost stays in step with the words however many methods they name.
    const named = [...given.matchAll(/(?:^|\s)(?:-X|--method)[\s=]{0,4}([A-Za-z\u0001]+)/g)].map(([, one]) => (one.includes(HOLE) ? '?' : [...READS, ...LANDS].find(method => method === one.toUpperCase()) || 'OTHER'));
    const methods = named.length ? [...new Set(named)] : [/(?:^|\s)(?:-[fF]|--(?:raw-)?field\b|--input\b)/.test(given) ? 'POST' : 'GET'];
    if (renamed && methods.some(method => !READS.includes(method)) && this.namesApi(given)) return true;
    // Whether a path hidden to its last part may be GitHub's.
    const hidden = !renamed || renamed();
    return methods.some(method => this.writeLands(rest, method, hidden, named.length > 0));
  }

  writeLands(rest, stated, hidden, named) {
    let method = stated;
    // A path right after api, or after options whose value is one word, is the path; after any other
    // option a value's words may stand before it.
    let at = endpointAt(rest);
    // A hole before the path, or after it as a word of its own, may be the options that make this a write.
    if (at >= 0 && isHole(rest[at]) && /^\/?(?:repos|repositories|\u0001)\//.test(rest[at + 1] || '')) { at += 1; method = '?'; }
    else if (at >= 0 && isHole(rest[at]) && pathsAfter(rest, at, this.heads).some(word => this.wordLands(word, '?', hidden))) return true;
    else if ((method === 'GET' || !named) && rest.some((word, index) => index > at && isHole(word) && !rest[index - 1]?.startsWith('-')) && this.mentionsWrite()) method = '?';
    if (READS.includes(method)) return false;
    return (at < 0 ? rest : rest.slice(at, at + 1)).some(word => this.wordLands(word, method, hidden));
  }

  // Whether the text names a method that writes: in capitals anywhere, or in any letters as gh's own option gives it.
  mentionsWrite() { return this.mentions('PUT', 'POST', 'PATCH') || this.once(this, 'written method', () => /-(?:i{0,4}X|-method)[\s=]{0,4}(?:[Pp][Uu][Tt]|[Pp][Oo][Ss][Tt]|[Pp][Aa][Tt][Cc][Hh])(?![\w-])/.test(this.text)); }

  wordLands(word, method, hidden) {
    return !word.startsWith('-') && !word.replace(/[?#].*$/, '').includes('=')
      && ((hidden && method === 'PUT' && isHole(word.replace(/^https?:\/\//i, ''))) || pathMayLand(word, method, (...words) => hidden && this.mentions(...words), this.heads, hidden));
  }
}

// `g pr merge 7`, where g is an alias, a function or a renamed gh: the three stand as words of one
// command, so a quoted mention ("the pr merge card") is none, and what follows is what a merge takes: a
// number, a link, an option or a hole, or a branch's name with nothing but options after it. The same for
// `g repo sync`, and for `g api` where its words, as `reading` answers for gh's own, are a write that may land
// (`namesGithub` says whether the text names GitHub).
const LOOPS = /^(?:for|foreach|select|case)$/i;
function renamedGh(commands, cmd, reading, namesGithub) {
  return commands.some(({ words }) => {
    const program = words.findIndex(word => !/^[A-Za-z_]\w*=/.test(word));
    if (program < 0 || PRINTS.test(words[program])) return false;
    const gh = words.findIndex(word => fitsGh(word) === 2);
    // A command's first api word answers for its later ones.
    const api = words.indexOf('api', program + 1);
    if (api > 0 && (gh < 0 || gh > api) && reading().apiLands(words.slice(api + 1).map(word => withHoles(cmdHoles(word, cmd), true).split('\n')[0]), namesGithub)) return true;
    return words.some((word, at) => {
      if ((word !== 'merge' && word !== 'sync') || at <= program + 1 || (gh >= 0 && gh < at)) return false;
      // Past gh's own -R between pr and merge.
      const noun = VALUE_OPTION.test(words[at - 2]) ? at - 3 : JOINED_OPTION.test(words[at - 1]) ? at - 2 : at - 1;
      if (words[noun] !== (word === 'merge' ? 'pr' : 'repo') || noun <= program) return false;
      if (at + 1 === words.length) return noun === program + 1;
      if (word === 'sync') return /^(?:-|[\w.-]+\/[\w.-]+$|https?:\/\/|\{\}|["'`]*\$)/.test(words[at + 1]) && !LOOPS.test(words[program]);
      return /^(?:#?\d+$|-|https?:\/\/|\{\}|["'`]*\$)/.test(words[at + 1]) || ((at + 2 === words.length || words[at + 2].startsWith('-')) && !LOOPS.test(words[program]));
    });
  });
}

// A gh alias with merge anywhere in its name or words, up to the command's end. The next `merge` and the
// next command's end are each looked for once, so many aliases cost no more than the text.
const GH_ALIAS = /\bgh(?:\.exe)?\s+alias\s+(?:set|import)\b/gi;
function aliasNamesMerge(text) {
  const next = pattern => { let at = -1; return from => { if (at < from) { pattern.lastIndex = from; at = pattern.exec(text)?.index ?? text.length; } return at; }; };
  const merge = next(/merge/gi); const end = next(/[\n;&|]/g);
  return [...text.matchAll(GH_ALIAS)].some(found => { const from = found.index + found[0].length; return merge(from) < end(from); });
}

// Whether `text` may hold a landing besides the ones in `judged`, the patterns of the landings the
// hold reads and judges itself (each with the whole landing up to its end as its match, or up to its
// first argument when `keep` names that group). `commands` are the shared shell reader's commands, `shell` the shell
// that runs the text where it is known ('posix' or 'powershell'),
// `alwaysRefused` tests a text for the API writes no approval covers and `branchOf` gives the default
// branch's name.
function mayHoldUnreadLanding(given, { judged = [], commands = [], shell = null, alwaysRefused = () => false, branchOf = () => 'main' } = {}) {
  const text = withoutPrinters(String(given));
  if (aliasNamesMerge(text)) return true;
  if (ONLY_PRINTS.test(text)) return false;
  let heads = null;
  const headNames = () => { heads = heads || [...new Set([branchOf(), 'main', 'master'])]; return heads; };
  let rest = text.replace(/[\u0001\u0002]/g, ' ');
  for (const { pattern, keep } of judged) rest = rest.replace(new RegExp(pattern.source, `${pattern.flags.replace('g', '')}g`), (...match) => `${READ}${keep ? match[keep] : ''}`);
  let whole = null; let github = null;
  const readings = readingsOf(rest, shell);
  const namesGithub = () => (github ??= readingsOf(rest.replace(HOME_FOLDER, '~').replace(GH_SETTING, ''), shell).some(reading => new Reading(reading, alwaysRefused, headNames).namesGithub()));
  if (renamedGh(commands, NAMES_CMD.test(rest), () => (whole ??= new Reading(rest, alwaysRefused, headNames)), namesGithub)) return true;
  return readings.some(reading => {
    const fed = fedNames(reading);
    return fed === false ? landingWords(text) : [reading, ...(fed ? [fed] : [])].some(one => MAY_NAME_GH.test(one) && new Reading(one, alwaysRefused, headNames).lands());
  });
}

// What the hold says when it refuses such a landing.
const UNREAD_LANDING = 'this command may merge a pull request, or write to a default branch, in a form Toolkit cannot read whole (its words behind another program, an alias, a variable, a substitution, quotes or escapes), so it is refused. Run a merge as its own plain command, `gh pr merge <number> --match-head-commit <sha>`. If the command only mentions merging, reword it, or put the text in a file and pass the file.';

// The API calls no approval covers, and a test of a text for them or for a write to the default branch,
// whose name `branchOf` gives; it is asked once, when needed.
const ALWAYS_REFUSED_API = /\b(?:mergePullRequest|enablePullRequestAutoMerge|enqueuePullRequest|mergeBranch|updateRefs?)\b|\brepos\/[^\s/]+\/[^\s/]+\/merge(?:s|-upstream)\b/;
function alwaysRefusedApi(branchOf) {
  let ref = null;
  return text => {
    if (ALWAYS_REFUSED_API.test(text)) return true;
    if (!text.includes('git/refs/heads/')) return false;
    ref = ref || new RegExp(`\\bgit\\/refs\\/heads\\/(?:${branchOf().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}|main|master)\\b`);
    return ref.test(text);
  };
}

// Whether a command's text holds the words of a landing the hold refuses or judges, in any order
// (`echo pr merge 5 | xargs gh`), gh itself filled in (`$G pr merge`) or its command (`gh pr $V`). The hold's
// screen when it cannot read the command or fails. Each word is looked for in every spelling of the text, what
// the shell fills in marked, so quotes around one word hide no other. Words xargs or parallel feeds to gh are in
// no text, so a gh subcommand beside one is enough. Never narrower than the reading above: a test compares
// them on generated commands.
function landingWords(text) {
  const given = String(text).replace(/\$(?=[\w{(@*#?!])/g, HOLE);
  const readings = [...new Set([given, given.replace(/`/g, HOLE), given.replace(/\^/g, '')])].flatMap(reading => [reading, ...spellingReadings(reading)]);
  const some = pattern => readings.some(reading => pattern.test(reading));
  const named = some(/(?:\b|\\[nrt])(?:merges?|sync|alias|api)(?![a-z0-9])/i);
  const hidden = some(/[\u0001(%@!{<>]/) || FEEDS_WORDS.test(text);
  const subcommand = some(/\b(?:pr|repo|api|alias)\b/i);
  // A pr that a plainly written command does not follow: gh pr $V, gh pr -R o/r $V.
  if (some(/\bgh(?![a-z0-9])/i)) return named || (subcommand && FEEDS_WORDS.test(text)) || (hidden && some(/\bpr\s+(?![a-z][a-z-]*(?:[\s;|&)]|$))/i));
  if (named && some(/\brepo\s[^;|&\n]{0,200}\bsync\b/i)) return true;
  if (some(/\bapi\s/i) && some(/\brepos(?:itories)?\/|\bgraphql\b/i)) return true;
  return named && ((hidden && subcommand) || readings.some(reading => /\bpr\s[^;|&\n]{0,200}\bmerge\b/i.test(reading.replace(/[<>][&|]|&>/g, '>'))));
}

// Where words run `gh pr merge`: { gh, at } (the gh word's and the merge word's places), or null. Each
// word is read as the shell runs it (commandWord, runsProgram: g"h", g\h, $'\x67h', /usr/bin/g\h), so
// a gh path counts too.
function prMergeAt(words) {
  const plain = at => commandWord(words[at] ?? '');
  let index = 0;
  while (index < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[index])) index += 1;
  if (!runsProgram(words[index], 'gh')) return null;
  const gh = index;
  index += 1;
  while (index < words.length && plain(index).startsWith('-')) index += /^(?:-R|--repo)$/.test(plain(index)) ? 2 : 1;
  if (plain(index) !== 'pr') return null;
  index += 1;
  while (index < words.length && plain(index).startsWith('-')) index += /^(?:-R|--repo)$/.test(plain(index)) ? 2 : 1;
  return plain(index) === 'merge' ? { gh, at: index } : null;
}

module.exports = Object.freeze({ UNREAD_LANDING, alwaysRefusedApi, landingWords, mayHoldUnreadLanding, prMergeAt });
