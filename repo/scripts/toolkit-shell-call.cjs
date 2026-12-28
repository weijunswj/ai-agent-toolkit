'use strict';

// The one reader of a shell tool call, for every hook check that judges a git or gh command: the
// governance gate, the merge hold and the attribution, force-push and push checks. Hosts shape a
// shell call differently:
//   - Claude Code sends Bash, PowerShell or Monitor with a string `command` and the session folder as
//     the top-level `cwd`; its desktop app's Terminal panel tool (`mcp__terminal__run_in_terminal`)
//     sends one command line and the tab's folder as `cwd`, typed into the user's own PowerShell, or
//     the login shell of an SSH host, which the call does not say, so it is judged as an unknown shell
//     (shellOf gives null, scriptContext an uncertain shell);
//   - Codex documents Bash with a string `command`, but its shell and exec tools also carry `cmd`,
//     an argument list, and `workdir`, the folder the command runs in, which can differ from `cwd`.
//     Nested code-mode shell calls arrive as Bash, including when Codex uses PowerShell.
//     This reader only inspects calls the host actually delivers to the hook.
// ShellCall.from(input) reads all of these the same way:
//   - text: a string `command` and a string `cmd` (both, a line apart, when both are given), or an
//     argument list: the script of a shell wrapper (`bash -lc <script>`, `pwsh -Command <script>`,
//     `cmd /c <script>`), else the words quoted so that shell parsing gives back the same words;
//   - folder: `workdir`, else the tool's own `cwd`, else the top-level `cwd`, else this process's
//     folder, a relative value resolved against the top-level `cwd`. `folders` lists only what the
//     call itself names, so a caller can tell a Codex call that named no folder: its top-level `cwd`
//     may not be where the command runs. shellPath() resolves every folder or file a command names
//     the same way, Git Bash drive paths included;
//   - unreadable: a shell call whose command or folder has a type no host sends, or that has no
//     command at all. The checks cannot read it, so a call whose raw input could commit, push or open,
//     edit or merge a pull request is refused (refusal()); any other unreadable call runs.

const os = require('node:os');
const path = require('node:path');
const { Onward, bashWaits, continuedReadings, documentsIn, runAt, settledReadings, settledText, splitAsShell, waysOf, withEdits } = require('./toolkit-shell-layout.cjs');
const { REDIRECTION, SHELLS, TAKES_FILE, expressionWords, inOrder, lastPart, readsStdin, redirectsLast, textsRun } = require('./toolkit-shell-piped.cjs');
const { ENV_SPLITS, MORE_WRAPPERS, RUNNERS, programName, runsGiven, shortens, unwrap, valueFollows } = require('./toolkit-shell-wrappers.cjs');

// Every tool that runs a command line. A new one goes here and in the Claude attribution hook's
// matcher; repo/tests/toolkit-shell-call.test.cjs fails when a known command tool is missing.
const SHELL_TOOL_NAMES = Object.freeze(['Bash', 'PowerShell', 'Monitor', 'mcp__terminal__run_in_terminal', 'exec_command', 'shell', 'local_shell']);
const SHELL_TOOLS = new RegExp(`^(?:${SHELL_TOOL_NAMES.join('|')})$`);
const UNREADABLE = 'Toolkit could not read this shell command, so it was refused. Retry it; if this repeats, run `setup toolkit`.';
// Whole words that stand in a text in this order, in any letter case, with anything between them. Each is
// looked for from where the one before it ends, so a search is one pass over the text. Named failure: as one
// pattern (git, anything, push) the search began again at every git, so 180,000 characters of git words took
// 13.6 s, and a slow check can outlast its hook. `test` stands in for a pattern's, so mentions takes one.
class WordsInOrder {
  #patterns;
  constructor(...words) {
    this.words = Object.freeze(words);
    this.#patterns = words.map((word) => new RegExp(`\\b(?:${word})\\b`, 'gi'));
  }
  test(text) {
    let at = 0;
    return this.#patterns.every((pattern) => {
      pattern.lastIndex = at;
      const found = pattern.test(text);
      at = pattern.lastIndex;
      return found;
    });
  }
}
// The same broad screen the launcher uses when a check cannot run (toolkit-codex-helper-hook.ps1):
// git ... commit or push, gh ... pr ... create, new, edit or merge, gh ... issue ... close, and gh ... merge, sync, alias or api.
const GUARDED = [['git', 'commit|push'], ['gh', 'pr', 'create|new|edit|merge'], ['gh', 'issue', 'close'], ['gh', 'merge|sync|alias|api']].map((words) => new WordsInOrder(...words));
// What a shell may remove from inside a word: ASCII quotes, PowerShell's other quote marks, the
// backslash and backtick escapes, and the $ of bash's $'...' quoting. `g"it"`, `gi\t` and `$'git'` run
// git, so a raw-text screen for a word also reads the text without these (mentions) and the git
// command reader matches a program word without them.
const SPELLING_MARKS = /["'`\\$\u2018-\u201e]/g;
const withoutSpellingMarks = (text) => String(text).replace(SPELLING_MARKS, '');
// A shell also joins a line continuation (a backslash, or PowerShell's backtick, before a line end:
// gi\<line end>t), and bash's $'...' quoting turns a character escape into its character ($'\x67it',
// $'\147it' and $'\U00000067it' are git, as is the four-digit \u form). Brace expansion gives each alternative as its
// own word ({git,push} is `git push`, an outer group first), an empty one as nothing
// (pu{sh,} is push) and a sequence as each of its items (g{h..h} is gh, {a..c} is `a b c`). This reading has
// the continuations joined and the escapes decoded, wherever they stand, then the marks dropped. A
// continuation also counts as JSON writes it (a backslash or backtick before `\n`), since the hooks'
// failure screens read the call as JSON. The hooks keep their own copy of these lines and of
// braceSequence, braceReading and spellingReadings, since this module may be what failed; a test keeps them the same.
const LINE_CONTINUATION = /[\\`](?:\r?\n|(?:\\r)?\\n)/g;
const CHARACTER_ESCAPE = /\\(?:x([0-9A-Fa-f]{1,2})|u([0-9A-Fa-f]{1,4})|U([0-9A-Fa-f]{1,8})|([0-7]{1,3}))/g;
const BRACE_SEQUENCE = /^(?:(-?\d{1,9})\.\.(-?\d{1,9})|([A-Za-z])\.\.([A-Za-z]))(?:\.\.(-?\d{1,9}))?$/;
// A brace group's text read as a sequence ({a..e}, {1..9..2}, {01..10}): its first 64 items, or null.
function braceSequence(inner) {
  const found = BRACE_SEQUENCE.exec(inner);
  if (!found) return null;
  const letters = found[3] !== undefined;
  const from = letters ? found[3].charCodeAt(0) : Number(found[1]);
  const to = letters ? found[4].charCodeAt(0) : Number(found[2]);
  const step = (Math.abs(Number(found[5] || 1)) || 1) * (from <= to ? 1 : -1);
  const width = !letters && (/^-?0\d/.test(found[1]) || /^-?0\d/.test(found[2])) ? Math.max(found[1].length, found[2].length) : 0;
  const items = [];
  for (let value = from; (step > 0 ? value <= to : value >= to) && items.length < 64; value += step) {
    items.push(letters ? String.fromCharCode(value) : value < 0 ? `-${String(-value).padStart(width - 1, '0')}` : String(value).padStart(width, '0'));
  }
  return items;
}
// Brace expansion as a raw-text screen reads it, in one pass and in time linear in the text: each
// group with a comma at its own level gives its alternatives joined by `joiner` (a space: as words;
// nothing: as one word), and each sequence its items, inner groups first.
function braceReading(text, joiner) {
  const out = []; const open = [];
  for (const char of String(text)) {
    if (char === '{') { open.push({ at: out.length, commas: [] }); out.push(char); }
    else if (char === ',' && open.length) { open[open.length - 1].commas.push(out.length); out.push(char); }
    else if (char === '}' && open.length) {
      const group = open.pop();
      if (group.commas.length) { out[group.at] = ''; for (const at of group.commas) out[at] = joiner; continue; }
      const items = out.length - group.at <= 32 ? braceSequence(out.slice(group.at + 1).join('')) : null;
      if (items) { out.length = group.at; out.push(items.join(joiner)); } else out.push(char);
    } else out.push(char);
  }
  return out.join('');
}
// The readings a raw-text screen tests besides the text itself: without the marks, as the shell
// spells it, and that with brace groups read as words and as nothing.
function spellingReadings(text) {
  const spelled = String(text).replace(LINE_CONTINUATION, '').replace(CHARACTER_ESCAPE, (match, hex, short, long, octal) => {
    const code = octal === undefined ? parseInt(hex ?? short ?? long, 16) : parseInt(octal, 8);
    return code <= 0x10ffff ? String.fromCodePoint(code) : '';
  }).replace(SPELLING_MARKS, '');
  const readings = [String(text).replace(SPELLING_MARKS, ''), spelled];
  if (spelled.includes('{')) readings.push(braceReading(spelled, ' '), braceReading(spelled, ''));
  return readings;
}
const shellSpelling = (text) => spellingReadings(text)[1];
// Whether raw text may hold a word a screen looks for, as written or as the shell would join it.
const mentions = (pattern, text) => pattern.test(text) || spellingReadings(text).some((reading) => pattern.test(reading));
// A command or subcommand word as the shell runs it: without the marks (pu\sh, "pu"sh) when that
// leaves letters and dashes, else with escapes decoded too (pus$'\x68'). The first reading wins when
// both are words, since an escape of hex letters alone never decodes to an ASCII letter.
function commandWord(word) {
  const plain = withoutSpellingMarks(word);
  return /^[A-Za-z][A-Za-z-]*$/.test(plain) ? plain : shellSpelling(word);
}
// Whether a command word runs `program` (git or gh): the program or a path to it, as written, without
// the marks, or as the shell spells it (g"it", gi\t, $'\x67it', /usr/bin/gi\t).
const PROGRAM_WORDS = { git: /(?:^|[\\/])git(?:\.exe)?$/i, gh: /(?:^|[\\/])gh(?:\.exe)?$/i };
function runsProgram(word, program) {
  const pattern = PROGRAM_WORDS[program];
  const text = String(word ?? '');
  return pattern.test(text) || pattern.test(withoutSpellingMarks(text)) || pattern.test(shellSpelling(text));
}

const WORD_RUN = /[^\s"'`\\$#;|&(){<>]+/y;
const QUOTED_RUNS = { "'": /[^']+/y, '"': /[^"`\\$]+/y };
const SCRIPT_RUN = /[^$`\\"'()<#{}&;|\n]+/y;

// A shell program at the start of an argument list, and the option that hands it a script.
const POSIX_SHELL = /^(?:r?bash|sh|zsh|d?ash|ksh|fish)$/;
// Those whose words are also looked through where they stand, as any program's are, since a script can run the words behind it
// (`rbash -c '. f' a sh -c '...'`). Named failure: once these three were read as shells, a launch in those words passed.
const LOOKED_THROUGH = /^(?:rbash|ash|fish)$/;
// The marks of what that finds: another reading of a shell whose script is read already, so it is no command that ran before any other
// (ranBefore), and a reader that takes the commands in order takes these by themselves (inOrder). Named failure:
// the shell's own words name the body file of an approved merge in its script (`$(ash -c '... --body-file b.md')`), which was then refused as if
// something had written that file.
const BESIDE_SCRIPT = Object.freeze({ besideScript: true, looksPast: true });
const POWERSHELL = /^(?:pwsh|powershell)$/;
// cmd runs what follows /c, /k or /r (an old spelling of /c), which may stand glued behind its other options (/q/c) and
// in front of the script's first word (/cgit). CMD_PLAIN is /c or /k by itself or in front of that word, CMD_ALONE by
// itself only.
// CMD_RUNS finds such a run anywhere in a text, so it reads eight glued options at most and stays in step with the
// text's length; at a word's start (CMD_OPTION) the run is read however long it is.
const CMD_RUN = String.raw`[a-z](?::[^\s/]{0,64})?\/{1,2}`;
const CMD_RUNS = String.raw`(?:${CMD_RUN}){0,8}[ckr]`;
const CMD_OPTION = new RegExp(String.raw`^\/{1,2}(?:${CMD_RUN})*[ckr](.*)$`, 'is');
const CMD_PLAIN = /^\/{1,2}[ck]/i;
const CMD_ALONE = /^\/{1,2}[ck]()$/i;
const SCRIPT_OPTION = { posix: /^-[A-Za-z]*c$/, powershell: /^-(?:c|co|com|comm|comma|comman|command)$/i, cmd: /^\/[ck]$/i };
// Backslashes are quoted too: outside quotes, one before a space or quote escapes it.
const PLAIN_WORD = /^[A-Za-z0-9_@%+=:,./-]+$/;
// Read shell words in one pass: [{ words, offsets }] per command. Quotes protect separators; shell
// escapes and both Bash and PowerShell line continuations stay inside the same command. Backslashes
// in Windows paths stay.
// A cmd script (`cmd: true`) has no backslash or backtick escapes, single quotes or # comments.
// A command cut by an opening parenthesis is marked `opensGroup`: in PowerShell its next argument
// is the group's value, which this reader does not see. One whose output a `|` hands on is marked `pipes`, and so is each
// command of a group that a `|` follows, in parentheses or in bash's if, case and loops, whatever redirections stand between
// (`(cat; true) 2>&1 | sh`). Each command of a group that stands behind a `|` holds the same `fed`, an object of that group's own:
// any of them may read what was piped to it (`loop` says PowerShell's % or ? opened it), and so does each in a `>( )`, which reads what is
// written there (`after` is the `fed` of the one before it in the same command, which is given the same: `tee >(ls) >(sh)`); a group that writes there itself (`(echo a; ls) > >(sh)`) is marked `writes`. One in several such groups holds the innermost one's. A command that stands behind a
// `|` itself is marked `behind`. `line` counts the lines the commands start on, a line that a |, && or || carries on as one with the next.
// By default a backtick escapes the next character, as PowerShell reads it, so one reading stands for
// both shells. `backtickSpans` (a bash-only reading, never with `powershell`) reads a backtick span as
// bash does: one command substitution kept whole in its word, spaces included, its value unknown
// (expanding), so `> \`echo push.log\`` is one redirection target (#1467 row 112).
const GROUP_ENDS = Object.freeze({ if: 'fi', while: 'done', until: 'done', for: 'done', select: 'done', case: 'esac' }); const GROUP_LEADS = /^(?:then|do|else|elif|!|time|-p|--)$/;
const LOOP_BLOCK = /^(?:%|\?|foreach(?:-object)?|where(?:-object)?)$/i;
function shellCommands(text, { powershell = false, uncertainShell = false, cmd = false, backtickSpans = false, braces = braceBudget(text) } = {}) {
  const commands = [];
  let words = []; let offsets = []; let expanding = []; let expands = false; let word = ''; let started = false; let quote = ''; let offset = 0; let braced = false;
  // Where the last unquoted, unescaped `<` or `>` was: only that one makes a following `&` part of a
  // redirection (`2>&1`). An escaped `\>` is text, so `echo \>&git push` still runs the push (#1467 row 115).
  let redirectAt = -1;
  // One brace budget for the whole text, shared by every braced word (braceWords). A caller that reads
  // parts of one command (nested scripts, segments) passes the command's own budget in `braces`.
  const finishWord = () => {
    if (!started) { expands = false; return; }
    for (const piece of braced ? braceWords(word, braces) : [word]) { words.push(piece); offsets.push(offset); expanding.push(expands); }
    word = ''; started = false; expands = false; braced = false;
  };
  // Each open group ({ from, around, end, cases }: where its commands start, the `fed` around it, the word of bash that ends it,
  // '' for one in parentheses, and how many case commands are open in those), and where the group's commands start that ended with
  // nothing but words after it (-1 for none).
  // `piped` gives where the marked commands from a place on end, so groups inside one another are marked once. `behind` says a
  // `|` stands before the command under way.
  const groups = []; let ended = -1; const piped = new Map(); let behind = false; let fed = null; let before = null; let line = 0; let carries = false;
  const openGroup = (from, end, stands, loop = false, writes = null) => { groups.push({ from, around: fed, end, writes, cases: (end && groups.at(-1)?.end ? groups.at(-1).cases : 0) + (end === 'esac' ? 1 : 0) }); if (writes || stands) fed = { loop, ...writes }; };
  const closeGroup = () => { const group = groups.pop(); before = group.writes && fed; fed = group.around; return group.from; };
  // A word ends the group it belongs to alone: in a case, `fi)` is a pattern. esac ends what a pattern such as `if)` seemed to open.
  const endsGroup = word => { const group = groups.at(-1); if (!group?.end) return false; if (word === 'esac' && group.cases) { while (groups.at(-1).end !== word) closeGroup(); return true; } return group.end === word; };
  const finishCommand = (opensGroup = false, pipes = false, writes = false) => {
    finishWord();
    const stands = behind; if (words.length) { behind = false; carries = false; }
    if (!powershell && !cmd && words.length) {
      if (endsGroup(words[0])) ended = closeGroup();
      else for (const lead of words) { if (Object.hasOwn(GROUP_ENDS, lead)) openGroup(commands.length, GROUP_ENDS[lead], stands); else if (!GROUP_LEADS.test(lead)) break; if (/^(?:for|select|case)$/.test(lead)) break; }
    }
    // A group with no command in it marks none.
    if (pipes && ended >= 0 && ended < commands.length) {
      const onward = new Onward(ended);
      for (let at = ended; at < commands.length; at = onward.to(piped.get(at) ?? at + 1)) commands[at].pipes = true;
      piped.set(ended, commands.length);
    }
    const after = ended >= 0 && before;
    if (writes && ended >= 0 && !after) for (let at = ended; at < commands.length; at += 1) commands[at].writes = true;
    ended = -1;
    // What opens the group stands in it for what is piped to it (`| % { iex $_ }`), but for a file made of one (`| cat <(sh)`, `| tee >(sh)`).
    const around = fed;
    if (opensGroup) { openGroup(commands.length + (words.length ? 1 : 0), '', stands && !/^[<>]$/.test(words.at(-1) || ''), LOOP_BLOCK.test(words[0] || ''), writes && { after }); behind = false; }
    if (words.length) commands.push({ words, offsets, expanding, line, ...(opensGroup ? { opensGroup } : {}), ...(pipes ? { pipes } : {}), ...((writes ? around : fed) ? { fed: writes ? around : fed } : {}), ...(stands ? { behind: true } : {}), ...(writes ? { writes } : {}) });
    words = []; offsets = []; expanding = [];
    if (pipes) behind = true;
  };
  const onward = new Onward();
  for (let index = 0; index < text.length; index = onward.to(index + 1)) {
    const char = text[index];
    const next = text[index + 1];
    if (!started) offset = index;
    const run = quote || char !== ' ' ? runAt(quote ? QUOTED_RUNS[quote] : WORD_RUN, text, index) : '';
    if (run) { word += run; started = true; index += run.length - 1; continue; }
    if (backtickSpans && quote !== "'" && char === '`') {
      let end = index + 1;
      while (end < text.length && text[end] !== '`') end += text[end] === '\\' ? 2 : 1;
      end = Math.min(end, text.length - 1);
      word += text.slice(index, end + 1); started = true; expands = true; index = end; continue;
    }
    if (!cmd && quote !== "'" && (char === '\\' && !powershell || char === '`')) {
      // Preserve the generic reader's unquoted backslash while recording a literal dollar.
      if (!quote && char === '\\' && next === '$') { word += '\\$'; expands ||= powershell || uncertainShell; started = true; index++; continue; }
      if (next === '\n' || (next === '\r' && text[index + 2] === '\n')) {
        index += next === '\r' ? 2 : 1;
        continue;
      }
      if (next && (char === '`' || (quote === '"' ? '"\\$`'.includes(next) : /[\s"'\\;&|()<>]/.test(next) || backtickSpans && next === '`'))) {
        if (char === '\\' && next === '$' && (powershell || uncertainShell)) expands = true;
        word += next; started = true; index += 1; continue;
      }
    }
    if (quote !== "'" && char === '$' && next && (/[A-Za-z0-9_{(?!@#$*:-]/.test(next) || !quote && !/[\s;&|()]/.test(next) || (powershell || uncertainShell) && !/[\s'";&|()]/.test(next))) expands = true;
    if (quote) {
      if (char === quote) {
        if (quote === "'" && next === "'") { word += char; index += 1; }
        else quote = '';
      } else word += char;
      continue;
    }
    if (char === '"' || char === "'" && !cmd) { quote = char; started = true; continue; }
    if (char === '#' && !started && !cmd) {
      while (index + 1 < text.length && text[index + 1] !== '\n') index += 1;
      continue;
    }
    // A lone unquoted `&` ends a command as `;` does, glued or not (`git push origin feat&`,
    // `echo a&git push`). It stays in its word right after an unquoted, unescaped `<` or `>` (`2>&1`,
    // `<&3`; after `\>` it ends the command, as bash runs it); before `>` it opens a
    // redirection word of its own (`feat&>out.log` is `feat`, then `&>out.log`); first in a command it is
    // PowerShell's call operator (`& git push`), read as a word.
    if (char === '&' && next !== '&') {
      if (started && redirectAt === index - 1) word += char;
      else if (next === '>') { finishWord(); offset = index; word = char; started = true; }
      else if (!words.length && !started) { word = char; started = true; }
      else finishCommand();
      continue;
    }
    if (char === ';' || char === '|' || char === '\n' || char === '(' || char === ')' || (char === '&' && next === '&')) {
      finishCommand(char === '(', char === '|' && next !== '|', !powershell && !cmd && char === '(' && started && redirectAt === index - 1 && text[redirectAt] === '>');
      if (char === '\n') line += carries ? 0 : 1; else if (char === '|' || char === '&') carries = true;
      if (char === ')') { while (groups.at(-1)?.end) closeGroup(); if (groups.length) ended = closeGroup(); }
      if ((char === '|' || char === '&') && next === char) index += 1;
    } else if (/\s/.test(char)) finishWord();
    else {
      // An unquoted `{` (not `${` or PowerShell's `@{`) may open a brace expansion, outside PowerShell and cmd.
      // The text's previous character, not the word's: reading a growing word's last character copies it.
      if (char === '{' && !powershell && !cmd && text[index - 1] !== '$' && text[index - 1] !== '@') braced = true;
      if (char === '<' || char === '>') redirectAt = index;
      word += char; started = true;
    }
  }
  finishCommand();
  return commands;
}

// The brace group bash expands first in a word, found in one pass: the group that opens first among
// those with a comma at their own level or a sequence inside ({a{b,c}} expands {b,c}; {{gh,pr},merge}
// expands the outer group). { at, close, commas, items }, or null.
function firstBraceGroup(word) {
  const open = []; let first = null;
  for (let index = 0; index < word.length; index += 1) {
    const char = word[index];
    if (char === '{') open.push({ at: index, commas: [] });
    else if (char === ',' && open.length) open[open.length - 1].commas.push(index);
    else if (char === '}' && open.length) {
      const group = open.pop();
      const items = group.commas.length || index - group.at > 32 ? null : braceSequence(word.slice(group.at + 1, index));
      if ((group.commas.length || items) && (!first || group.at < first.at)) first = { at: group.at, close: index, commas: group.commas, items };
    }
  }
  return first;
}

// A word with bash's brace expansion done, outer groups first and left to right: `{git,push}` is
// `git push`, `pu{sh,}` is `push pu`, `{{a,b},c}` is `a b c` and `g{h..h}` is gh. An empty
// result is dropped. Alternatives are built one at a time, so a word keeps its first MAX_BRACE_WORDS
// words. Every word of one command spends one shared budget (`braces.left`, braceBudget: linear in
// the command's text), however many reading calls read its parts (nested scripts, segments, heredoc
// headers): each string built or scanned costs its length plus one, an empty one too. When the budget
// runs out before a word is read, the reading throws BRACE_LIMIT, so the checks treat the command as
// unreadable and refuse it where it may commit, push or merge, instead of reading part of it or
// running out of time.
const MAX_BRACE_WORDS = 64;
const braceBudget = (text) => ({ left: 8 * String(text).length + 65536 });
const BRACE_LIMIT = 'Toolkit could not read this shell command: its brace expansions ({a,b}) are too many or nested too deeply to read in time, so it was refused. Write the words out in full.';
const braceLimit = () => Object.assign(new Error(BRACE_LIMIT), { code: 'SHELL_BRACE_LIMIT' });
// Whether an error says the reader gave a command up, for its brace expansions or a place it could not get past (Onward): its
// message is the reason a check refuses with.
const readGaveUp = error => error?.code === 'SHELL_BRACE_LIMIT' || error?.code === 'SHELL_READ_STUCK';
function braceWords(word, braces) {
  const pending = [word]; const done = [];
  while (pending.length && done.length < MAX_BRACE_WORDS) {
    if (braces.left <= 0) throw braceLimit();
    const top = pending[pending.length - 1];
    if (typeof top !== 'string') {
      if (top.next >= top.count) { pending.pop(); continue; }
      const current = top.before + top.item(top.next) + top.after;
      top.next += 1; braces.left -= current.length + 1; pending.push(current); continue;
    }
    pending.pop(); braces.left -= top.length + 1;
    const group = firstBraceGroup(top);
    if (!group) { if (top) done.push(top); continue; }
    const cuts = [group.at, ...group.commas, group.close];
    pending.push({ before: top.slice(0, group.at), after: top.slice(group.close + 1), next: 0, count: group.items ? group.items.length : cuts.length - 1, item: (k) => (group.items ? group.items[k] : top.slice(cuts[k] + 1, cuts[k + 1])) });
  }
  return done.length ? done : [word];
}

// The shared safe subset for a push checked without interpreting shell syntax: exactly one git
// command, no substitutions anywhere (even quoted), and no unquoted operators or cmd variables.
function plainGitLine(text) {
  if (/\$[({]|`|[<>]\(/.test(text)) return false;
  let quote = '';
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];
    if (quote !== "'" && char === '\\' && next
      && (quote === '"' ? '"\\$'.includes(next) : /[\s"'\\]/.test(next))) {
      if (!quote && /[\r\n]/.test(next)) return false;
      index += 1;
      continue;
    }
    if (quote) {
      if (char === quote) {
        if (quote === "'" && next === "'") index += 1;
        else quote = '';
      }
    } else if (char === '"' || char === "'") quote = char;
    else if (/[;&|(){}\r\n]/.test(char) || (char === '%' && /^%[^%\s]+%/.test(text.slice(index)))) return false;
  }
  if (quote) return false;
  const commands = shellCommands(text);
  return commands.length === 1 && /(?:^|[\\/])git(?:\.exe)?$/i.test(commands[0].words[0]);
}

// A folder or file a shell command names, resolved against `base` as the shell would: a leading `~`
// (alone, `~/` or `~\`) is the home folder in every shell. On Windows a Git Bash drive path
// (`/c/Users/...`, `/cygdrive/c/...`, `/proc/cygdrive/c/...`, any drive letter) names that drive and `/tmp` the user's temp
// folder, as Git Bash reads them; it is the shell behind Claude Code's Bash tool there. Node alone
// would read `/c/Users` as a folder `c` on the current drive, which does not exist, and the checks
// would look in the wrong place. A variable or command substitution (`$HOME`, `$(...)`,
// `$env:USERPROFILE`) is left as written, so its folder is not found and a push from it is refused.
function shellPath(base, value, { platform = process.platform, home = os.homedir(), temp = os.tmpdir() } = {}) {
  const text = String(value);
  const paths = platform === 'win32' ? path.win32 : path;
  const tilde = /^~(?:[\\/](.*))?$/s.exec(text);
  if (tilde) return paths.resolve(home, tilde[1] || '');
  if (platform === 'win32') {
    const drive = /^\/(?:(?:proc\/)?cygdrive\/)?([A-Za-z])(?:\/(.*))?$/s.exec(text);
    if (drive) return path.win32.resolve(`${drive[1].toUpperCase()}:\\`, drive[2] || '');
    const tmp = /^\/tmp(?:\/(.*))?$/s.exec(text);
    if (tmp) return path.win32.resolve(temp, tmp[1] || '');
    return path.win32.resolve(base, text);
  }
  return path.resolve(base, text);
}

// Whether a folder a shell command names stands on its own, whatever folder the command starts in:
// `~`, a rooted path (`/...`, which on Windows also covers Git Bash drive paths), a drive path
// (`C:\...` or `C:/...`) or a network path (`\\server\...`), the last two on Windows only. A relative
// path or a variable does not.
function absoluteShellPath(value, { platform = process.platform } = {}) {
  return (platform === 'win32' ? /^(?:~(?:[\\/]|$)|[\\/]|[A-Za-z]:[\\/])/ : /^(?:~(?:\/|$)|\/)/).test(String(value));
}

// A variable a command segment assigns a literal to, as [key, value]: PowerShell `$name = 'value'`,
// whose names ignore case, or POSIX `name=value`, whose names keep it (`D` and `d` are two variables).
// Anything else is null.
function assignmentOf(words) {
  if (words.length === 3 && /^\$[A-Za-z_][A-Za-z0-9_]*$/.test(words[0]) && words[1] === '=') return [`ps:${words[0].slice(1).toLowerCase()}`, words[2]];
  const posix = words.length === 1 ? /^([A-Za-z_][A-Za-z0-9_]*)=(?:"([^"$`]*)"|'([^']*)'|([^\s"'$`]*))$/.exec(words[0]) : null;
  return posix ? [`sh:${posix[1]}`, posix[2] ?? posix[3] ?? posix[4]] : null;
}

// Leading home variables: `$HOME` (`${HOME}` too) is the home folder in bash and PowerShell alike;
// `$env:USERPROFILE`, `$env:HOME` and `%USERPROFILE%` only in PowerShell and cmd. Bash reads `$env` as
// an unset variable, so such a word is not the home folder there.
const HOME_EVERYWHERE = /^(?:\$HOME|\$\{HOME\})(?=$|[\\/])/;
const HOME_WINDOWS = /^(?:\$env:USERPROFILE|\$env:HOME|%USERPROFILE%)(?=$|[\\/])/i;

// Records an assignment (assignmentOf) in `variables`, noting a name assigned more than once.
function assignVariable(variables, [key, value]) {
  variables.set(key, { value, reassigned: variables.has(key) });
}

// A folder word as the shell would read it: a whole-word variable the same command assigned earlier,
// and a leading home variable as `~` (shellPath resolves it). Names are read only as the shell that
// runs the command reads them (`shell`: 'posix' or 'powershell', from shellOf): a POSIX name in its
// exact case, a PowerShell name in any case, the last assignment winning. When the shell is not known
// (null), a name assigned in both forms or more than once is left unread, so the folder stays the
// literal word and the check fails closed; and the caller also judges the command a second time with
// `shell` 'unset' (shellReadings), where every assigned name reads as empty, as it does in the shell
// that cannot run the assignment, so the folder is the one the command is already in. The home
// variables follow the same shells: a Windows-only one is the home folder in PowerShell and in the
// unknown reading, a literal word in bash, and empty in the 'unset' reading.
function folderWord(word, variables, shell = null) {
  const name = /^\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))$/.exec(word);
  let value = word;
  if (name) {
    const posix = variables.get(`sh:${name[1] || name[2]}`);
    const power = variables.get(`ps:${(name[1] || name[2]).toLowerCase()}`);
    if (shell === 'posix') value = posix ? posix.value : word;
    else if (shell === 'powershell') value = power ? power.value : word;
    else if (shell === 'unset') value = posix || power ? '' : word;
    else {
      const found = [posix, power].filter(Boolean);
      if (found.length === 1 && !found[0].reassigned) value = found[0].value;
    }
  }
  value = String(value).replace(HOME_EVERYWHERE, '~');
  if (HOME_WINDOWS.test(value)) {
    if (shell === 'unset') return '';
    if (shell !== 'posix') value = value.replace(HOME_WINDOWS, '~');
  }
  return value;
}

// The readings a check judges a command under: the known shell, or for an unknown one both the
// variables as assigned and the variables as unset. A check refuses when any reading refuses.
function shellReadings(shell) { return shell ? [shell] : [null, 'unset']; }

// The shell a call runs in, when the host says: Claude Code's Bash tool runs bash and its PowerShell
// tool PowerShell. Codex names no shell (its Bash tool may run PowerShell on Windows), so it is null,
// and so is Claude's Terminal panel tool (PowerShell here, or an SSH host's login shell).
function shellOf(input, host) {
  if (host !== 'claude') return null;
  const tool = input && (input.tool_name || input.toolName);
  return tool === 'Bash' ? 'posix' : tool === 'PowerShell' ? 'powershell' : null;
}

// An argument list as one command line that shellCommands reads back word for word:
// plain words as they are, others in single quotes with each quote doubled.
function quoteWords(words) {
  return words.map(word => (word && PLAIN_WORD.test(word) ? word : `'${word.replace(/'/g, "''")}'`)).join(' ');
}

// The words after cmd's /c as cmd hands them to the program they start, or '' where no word holds a blank: one with a
// blank stays one word, and one without keeps what cmd itself reads in it (`&&`, `|`).
function cmdWords(words) {
  if (words.length < 2 || !words.some(word => /\s/.test(word))) return '';
  return words.map(word => (word && !/[\s"'`#{\\]/.test(word) ? word : quoteWords([word]))).join(' ');
}

// The same for an argument list that starts cmd, after the first word `option` finds, '' for any other.
function cmdListWords(words, option) {
  const at = words.length && programName(words[0]) === 'cmd' ? words.findIndex((word, index) => index > 0 && option.test(word)) : -1;
  return at < 0 ? '' : cmdWords([option.exec(words[at])[1], ...words.slice(at + 1)].filter((word, index) => index || word));
}

// Every reading of an argument list. Where cmd hands words on in quotes, that reading stands first: an open quote in the
// plain one (`cmd /c echo "a \"b" && ...`) hides all behind it. The plain one, then the words after a /c of its own again,
// keep what is refused for such a quote, and for a later `cmd /c` the first only prints.
function argvReadings(words) {
  const plain = argvText(words); const alone = cmdListWords(words, CMD_ALONE);
  const first = [...new Set([cmdListWords(words, CMD_OPTION), alone])].filter(Boolean);
  return [...first, [plain, alone].filter(Boolean).join('\n')].join('\n;\n');
}

// What a list that starts a shell in LOOKED_THROUGH says beside that, each word in its quotes: the words behind its script, or the whole list where
// no script is found. The first word behind a script is the script's own name, so they are read with a plain name in its place too. Named failure:
// `['ash', '-c', '. f', 'echo', 'sh', '-c', '...']` was read as an echo, which runs none of its words. Each is a text of its own (none for any other
// list), so it takes no place of the first and stands before none of its commands.
function wordsBeside(words) {
  if (!LOOKED_THROUGH.test(programName(words[0] || ''))) return [];
  const at = words.indexOf(argvText(words)) + 1; const behind = words.slice(at);
  return [...new Set([behind, ...(at && behind.length > 1 ? [['name', ...behind.slice(1)]] : [])].map(quoteWords))].filter(Boolean);
}

// The command line an argument list runs.
function argvText(words) {
  const program = words.length ? programName(words[0]) : '';
  const kind = POSIX_SHELL.test(program) ? 'posix' : POWERSHELL.test(program) ? 'powershell' : program === 'cmd' ? 'cmd' : null;
  if (kind) {
    for (let index = 1; index < words.length; index += 1) {
      const word = words[index];
      if (SCRIPT_OPTION[kind].test(word)) {
        // POSIX shells can take more options and -- before the script. Later words are its
        // arguments; PowerShell and cmd read the rest after their command option.
        let start = index + 1;
        if (kind === 'posix') {
          while (start < words.length && /^[-+]/.test(words[start])) {
            // Options with a separate value make the script boundary uncertain here.
            if (/^(?:[-+][oO]|--(?:rcfile|init-file))$/.test(words[start])) return words.join(' ');
            start += 1;
          }
        }
        const script = kind === 'posix' ? words.slice(start, start + 1) : words.slice(start);
        if (script.length && script[0]) return script.join(' ');
        return words.join(' ');
      }
      if (!/^[-/]/.test(word)) break;
    }
  }
  return kind ? words.join(' ') : quoteWords(words);
}

// Every key and string in the raw input, a line apart, with line continuations (\, a PowerShell
// backtick or a cmd caret before a line break) joined, so the screen sees the words as a shell would:
// a tab or a continued line still separates them. Past its depth or count bound the walk adds the
// whole input as JSON with its escapes read as spaces, so nothing deeper goes unscreened.
const MAX_SCREEN_DEPTH = 16;
const MAX_SCREEN_ITEMS = 10000;
function screenText(value) {
  const parts = [];
  let cut = false;
  const walk = (item, depth) => {
    if (parts.length >= MAX_SCREEN_ITEMS) { cut = true; return; }
    if (typeof item === 'string') parts.push(item);
    else if (typeof item === 'number' || typeof item === 'boolean') parts.push(String(item));
    else if (item && typeof item === 'object') {
      if (depth >= MAX_SCREEN_DEPTH) { cut = true; return; }
      for (const [key, entry] of Object.entries(item)) {
        if (!Array.isArray(item)) parts.push(key);
        walk(entry, depth + 1);
      }
    }
  };
  walk(value, 0);
  if (cut) { try { parts.push(JSON.stringify(value).replace(/\\[nrt]/g, ' ')); } catch { /* the parts read so far */ } }
  return parts.join('\n');
}

function stringList(value) {
  return Array.isArray(value) && value.every(item => typeof item === 'string');
}

class ShellCall {
  #isShell; #text; #beside; #joined; #folder; #folders; #unreadable; #raw;

  constructor({ isShell, text, beside, joined, folder, folders, unreadable, raw }) {
    this.#isShell = isShell; this.#text = text; this.#beside = beside; this.#joined = joined; this.#folder = folder; this.#folders = folders; this.#unreadable = unreadable; this.#raw = raw;
  }

  static isShellTool(name) { return typeof name === 'string' && SHELL_TOOLS.test(name); }

  // `shell: true` reads the call as a shell call whatever its tool name, for a caller that has
  // already routed it as one.
  static from(input, { cwd = process.cwd(), shell = false } = {}) {
    const tool = input && (input.tool_name || input.toolName);
    const args = input && (input.tool_input ?? input.toolInput);
    const isShell = shell === true || ShellCall.isShellTool(tool);
    const base = path.resolve(typeof input?.cwd === 'string' && input.cwd ? input.cwd : cwd);
    const raw = screenText(args);
    const named = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
    let unreadable = isShell && (args === undefined || args === null ? false : named !== args);
    const texts = []; const beside = [];
    const joined = [];
    for (const field of ['command', 'cmd']) {
      const value = named[field];
      if (value === undefined || value === null) continue;
      if (typeof value === 'string') texts.push(value);
      else if (stringList(value)) { texts.push(argvReadings(value)); beside.push(...wordsBeside(value)); joined.push(value.join(' ')); }
      else unreadable = true;
    }
    const folders = [];
    for (const field of ['workdir', 'cwd']) {
      const value = named[field];
      if (value === undefined || value === null || value === '') continue;
      if (typeof value === 'string') folders.push(shellPath(base, value));
      else unreadable = true;
    }
    if (isShell && !texts.length) unreadable = true;
    return new ShellCall({ isShell, text: texts.join('\n'), beside, joined: joined.join('\n'), folder: folders[0] || base, folders, unreadable: isShell && unreadable, raw });
  }

  get isShell() { return this.#isShell; }
  // The command text every check reads ('' when there is none).
  get text() { return this.#text; }
  // The texts the launch check and the closing check read as well, each on its own (none for most: wordsBeside).
  get beside() { return [...this.#beside]; }
  // Each argument list joined with plain spaces, unquoted (''), for a reader that also screens the
  // words as they would read without quoting.
  get joinedWords() { return this.#joined; }
  // The folder the command runs in.
  get folder() { return this.#folder; }
  // Every folder the call itself names (workdir and the tool's cwd), resolved.
  get folders() { return [...this.#folders]; }
  get unreadable() { return this.#unreadable; }

  // The refusal for an unreadable call whose raw input (every key and string in it) could commit,
  // push, close an issue or touch a pull request, or ''. A line continuation is read as a space and,
  // as bash joins one inside a word (gi\<line end>t), as nothing (mentions).
  refusal() {
    if (!this.#unreadable) return '';
    const spaced = this.#raw.replace(/[\\`^]\r?\n/g, ' ');
    return GUARDED.some(pattern => mentions(pattern, spaced) || mentions(pattern, this.#raw)) ? UNREADABLE : '';
  }
}

// Default-deny closure reader: unknown positions containing guarded gh words are marked hidden.
// Attached punctuation, stop-parsing and variable command words are read; documented data stays data.
// This bounded word reader performs no expansion or execution and does not cover all shell syntax.
function scriptContext(input, { bashMayBePowershell = false } = {}) {
  const args = input?.tool_input ?? input?.toolInput ?? {};
  const values = [args.command,args.cmd].filter(value => value != null);
  const name = values.length === 1 && Array.isArray(values[0]) && typeof values[0][0] === 'string' ? programName(values[0][0]) : typeof args.shell === 'string' ? programName(args.shell) : '';
  if (POWERSHELL.test(name)) return { powershell: true, uncertainShell: false };
  if (POSIX_SHELL.test(name)) return { powershell: false, uncertainShell: false };
  const tool = input?.tool_name || input?.toolName;
  return { powershell: tool === 'PowerShell', uncertainShell: tool !== 'PowerShell' && tool !== 'Bash', bashMayBePowershell: Boolean(bashMayBePowershell) && tool === 'Bash' };
}
// How a text of a call in `shell` ('posix', 'powershell' or neither, for one the call does not say) is read in one of its readings (textsRun):
// settled for PowerShell, by PowerShell's escapes too.
function readingContext(shell, { settled = '', waits = false, moves = false } = {}) {
  const powershell = shell === 'powershell' || settled === 'powershell'; const uncertainShell = !powershell && shell !== 'posix';
  return { powershell, uncertainShell, settled, waits: waits && shell !== 'posix' && shell !== 'powershell', movesTarget: moves };
}
const MOVES_TARGET = /(?:^|[\s;&|({])(?:cd|pushd|chdir|set-location|sl|push-location)\s|\bGH_REPO\s*=/i;
const NUMBER_FIELDS = Object.freeze(['pr_number', 'pull_number', 'pullNumber', 'pull_request_number', 'number']);
const GRAPHQL_OPERATION = /(?:^|__)(?:graphql|graphql_query|execute_graphql)$/i;
function connectorTarget(args, numberFields = NUMBER_FIELDS) {
  const given = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
  const has = key => Object.prototype.hasOwnProperty.call(given, key) && given[key] !== undefined;
  let repository = null; let readable = true; let unclear = null;
  if (has('repository_full_name')) {
    if (typeof given.repository_full_name === 'string' && /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(given.repository_full_name)) repository = given.repository_full_name;
    else readable = false;
  }
  if (has('owner') || has('repo')) {
    const pair = typeof given.owner === 'string' && typeof given.repo === 'string' && /^[a-z0-9_.-]+$/i.test(given.owner) && /^[a-z0-9_.-]+$/i.test(given.repo) ? `${given.owner}/${given.repo}` : null;
    if (!pair) readable = false;
    else if (repository && repository.toLowerCase() !== pair.toLowerCase()) unclear = 'repository';
    else repository ||= pair;
  }
  if (!readable) repository = null;
  const numbers = numberFields.filter(has).map(key => {
    const value = given[key];
    const number = typeof value === 'number' ? value : typeof value === 'string' && /^\d{1,10}$/.test(value) ? Number(value) : NaN;
    return Number.isSafeInteger(number) && number > 0 ? number : null;
  });
  let pr = numbers.length && numbers.every(n => n !== null) ? numbers[0] : null;
  if (pr !== null && numbers.some(n => n !== pr)) { unclear ||= 'pull request'; pr = null; }
  return { repository, pr, unclear };
}

// What may stand before a command's own words; its redirections (TAKES_FILE: one whose file is the next word), and what names the file
// number of a document; what makes a script of a text in PowerShell; the place of a document, and how deep in $(...) one is looked for;
// and the words that give a shell no script, so it reads its input, an option's value (behind SHELL_VALUE) among them.
const LEADS = /^(?:[&{(!]|then|do|else|elif|if|while|until|time|-p|--|coproc)$/; const NUMBERS = /^(?:\d+|\{\w+\})$/;
const MAKES_SCRIPT = /scriptblock\]::create$|(?:invokescript|newscriptblock)$/i; const UNTOLD = '<<#'; const PLACE = /__here(?:doc|str)_\d+__/g; const MOST_PLACE_DEPTH = 8; const MOST_SCRIPT_DEPTH = 2; const GIVES_NO_SCRIPT = /^(?:[-+<>&\d}]|__heredoc_|\/dev\/|\/proc\/)/; const SHELL_VALUE = /^(?:[-+][A-Za-z]*[oO]|--rcfile|--init-file|-ep|-executionpolicy)$/i;
// What a refusal says beside its reason when what it refuses is a command of a document's text (`document` on the command).
const DOCUMENT_READ = 'It stands in the text of a document (a here-document or a here-string), which Toolkit read as commands, since a shell may run it or Toolkit cannot tell that none does. If it is only text, give that one document a command of its own, such as one that saves it to a file.';
// The documents of a text that its commands may run (a Set of their places): each with a shell on its line, each heredoc where a shell
// anywhere reads its input or behind another one on its line, and each that no command is seen to be given. `source` is the text with each
// document's place in it, and `shells` how the shells that may run it split it (settledText's options), since a quote or a comment that
// is none to them hides the shell and the place alike from a plain reading. The text and its lines are read as written too: a shell that
// one of the readings sees counts, and of the heredocs opened on one line of it only the one whose text comes first may be text.
function documentsRun(source, places, shells) {
  const run = new Set(); const isHeredoc = word => /^__heredoc_/.test(word || ''); const heredocs = places.filter(isHeredoc);
  // Whether a command of the text `from` is a shell or makes a script, whether it is a shell that reads its input, and the places given to it.
  // Its redirections and a document's own number are no words of its program, but what only looks like one may be an option's value
  // (`timeout 5 <<A sh`, `xargs -I '<c>' sh`), and skipped it hides the shell behind it. So the program is read three ways: without
  // each of them, without those written as one (no quote, and the number glued to its <<), and with all. A shell that one shows counts.
  const scriptReads = (program, rest, depth) => {
    const at = rest.findIndex(word => /^-[A-Za-z]*c[A-Za-z]*$/.test(word)); const script = /^eval$/i.test(program) ? rest.join(' ') : at < 0 ? '' : rest[at + 1];
    return Boolean(script) && shellCommands(script, { braces: braceBudget(script) }).some(command => look(command, script, depth + 1).reads);
  };
  const look = ({ words, expanding, offsets }, from, depth = 0) => {
    const isNumber = at => NUMBERS.test(words[at]) && isHeredoc(words[at + 1]); const asWritten = (at, start) => from.startsWith(start, offsets[at]);
    const skipped = [() => true, at => (isNumber(at) ? asWritten(at, words[at]) && offsets[at + 1] - offsets[at] === words[at].length + 1 : asWritten(at, REDIRECTION.exec(words[at])[0])), () => false];
    const found = { runs: false, reads: false, given: words.filter(word => !/\s/.test(word)).flatMap(word => word.match(PLACE) || []) };
    for (const skips of words.some((word, at) => REDIRECTION.test(word) || isNumber(at)) ? skipped : skipped.slice(0, 1)) {
      const own = []; const flags = [];
      for (let at = 0; at < words.length; at += 1) {
        const redirects = REDIRECTION.test(words[at]);
        if ((redirects || isNumber(at)) && skips(at)) at += redirects && TAKES_FILE.test(words[at]) ? 1 : 0;
        else if (!isHeredoc(words[at]) && (own.length || !LEADS.test(words[at]))) { own.push(words[at]); flags.push(expanding[at]); }
      }
      // What env splits (-S) is env's own words again, with those behind it, which are read alone too.
      let read = unwrap({ words: own, expanding: flags }, RUNNERS); const programs = [read.words]; for (let turns = 0; read.script !== undefined && turns < MOST_SCRIPT_DEPTH; turns += 1) read = unwrap({ words: ['env', ...shellCommands(read.script, { braces: braceBudget(read.script) }).flatMap(one => one.words), ...read.words], expanding: [] }, RUNNERS);
      if (read.words !== programs[0]) programs.push(read.script === undefined ? read.words : ['sh']);
      for (const [program = '', ...rest] of programs) {
        const says = readsStdin([program, ...rest]); const shell = SHELLS.test(program) || says;
        found.runs ||= shell || MAKES_SCRIPT.test(program); found.reads ||= says || shell && (rest.every((word, at) => GIVES_NO_SCRIPT.test(word) || SHELL_VALUE.test(rest[at - 1] || '')) || (depth < MOST_SCRIPT_DEPTH && scriptReads(program, rest, depth)));
      }
    }
    return found;
  };
  if (heredocs.length) {
    const order = new Map(heredocs.map((place, at) => [place, at])); const braces = braceBudget(source); const written = one => shellCommands(one, { braces }).map(command => look(command, one));
    if (written(source).some(({ reads }) => reads)) for (const place of heredocs) run.add(place);
    for (const line of source.split('\n')) {
      const given = (line.match(PLACE) || []).filter(place => order.has(place)); const first = heredocs[given.reduce((least, place) => Math.min(least, order.get(place)), Infinity)];
      if (first && written(line).some(({ runs }) => runs)) run.add(first);
      for (const place of given) if (place !== first) run.add(place);
    }
  }
  for (const shell of shells) {
    const read = { powershell: Boolean(shell.powershell), braces: braceBudget(source) }; const lines = []; let input = false;
    const { clean } = readScript(settledText(source.replace(/'(__herestr_\d+__)'/g, ' $1 '), shell), { ...read, placing: 1 });
    for (const command of shellCommands(clean, { ...read, backtickSpans: !shell.powershell })) {
      const { runs, reads, given } = look(command, clean); const here = (lines[command.line] ??= { runs: false, given: [] });
      here.runs ||= runs; input ||= reads; here.given.push(...given);
    }
    const text = new Set(lines.flatMap(({ runs, given }) => {
      return runs ? [] : [...given.filter(place => !isHeredoc(place)), ...(input ? [] : given.filter(isHeredoc).slice(0, 1))];
    }));
    for (const place of places) if (!text.has(place)) run.add(place);
  }
  return run;
}
// Reads a text with each document in it as one word where it was opened: the layout scan says where the shell opens one and where
// it ends (documentsIn), and all else is read as commands. `settled` ('posix', 'powershell' or 'tight', for a shell the call does
// not say) reads the text as the layout scan settles it (settledText). `waits` says bash runs none of the documents (bashWaits), so
// PowerShell alone decides which it runs. `placing` (how deep, from 1) reads one for documentsRun: what
// stands in a $(...), a backtick span or a block with a document's place in it is given where it stands, as a group, and one too deep as a shell.
// For bash, the text it is given is settled, so nothing in it is a comment, a backtick is no escape, and
// a span loses the escapes bash takes off.
function readScript(text, { marked = false, untested = false, powershell = false, interpolation = false, cmd = false, uncertainShell = false, bashMayBePowershell = false, pipedOut = false, settled = '', waits = false, placing = 0, braces = braceBudget(text) } = {}) {
  const settle = (one, prose) => (settled && !cmd ? settledText(one, { powershell: powershell || (uncertainShell && settled !== 'posix'), tight: settled === 'tight', prose, marked, untested }) : one);
  const others = new Set(interpolation || cmd || placing ? [] : waysOf(text, { marked }));
  if (!interpolation) text = settle(text, false);
  text = text.replace(/\r\n/g, '\n');
  // A place's number is one the text itself names nowhere.
  const docs = new Map(); const nested = []; const edits = []; const first = (text.match(PLACE) || []).reduce((most, place) => Math.max(most, Number(/\d{1,12}(?=__)/.exec(place)) + 1), 0);
  const { opened, endless, either, ways = [] } = interpolation || cmd || placing ? { opened: [] } : documentsIn(text, { powershell: powershell || uncertainShell || bashMayBePowershell, unsure: !powershell, marked, untested });
  if (!marked) for (const way of ways) others.add(way);
  if (either) nested.push(text.slice(either));
  // A marker that goes on over a line continuation is read as one that cannot be told as well: what follows its line is commands.
  const split = opened.filter(({ heredoc }) => heredoc && text.slice(heredoc.from, heredoc.to).includes('\n')).map(({ heredoc: { from, to } }) => ({ from, to, as: UNTOLD }));
  if (split.length) nested.push(withEdits(text, split));
  // A document that never ends is read as commands, and what the shell fills in of it as well.
  if (endless?.fills && /[$`]/.test(text.slice(endless.from))) nested.push(...readScript(settle(text.slice(endless.from), true), { powershell, interpolation: true, braces, marked, untested }).nested);
  for (const { from, to, body: end, fills, opener, heredoc, runs } of opened) {
    const given = text.slice(from, end).replace(/\n$/, ''); const body = heredoc?.tabs ? given.replace(/^\t+/gm, '') : given;
    const key = `__${heredoc ? 'heredoc' : 'herestr'}_${first + docs.size}__`; const literal = !fills || !/[$`]/.test(body);
    docs.set(key, { value: body, literal });
    if (!literal) nested.push(...readScript(settle(body, true), { powershell, interpolation: true, braces, marked, untested }).nested);
    if (runs || (heredoc && !heredoc.plain)) nested.push({ text: body, document: true });
    if (!heredoc) { edits.push({ from: opener, to, as: `'${key}'${/[#<]/.test(text[to]) ? ' ' : ''}` }); continue; }
    edits.push({ from: heredoc.from, to: heredoc.to, as: ` ${key} ` }, { from: from - 1, to, as: '' });
  }
  const source = withEdits(text, edits);
  if (docs.size) {
    const shells = [{ marked, untested }, { powershell: true }, { powershell: true, tight: true }];
    for (const place of documentsRun(source, [...docs.keys()], powershell || waits ? shells.slice(1) : uncertainShell || bashMayBePowershell ? shells : shells.slice(0, 1))) nested.push({ text: docs.get(place).value, document: true });
  }
  const inPlace = (inner, around = '') => (placing ? `${around}(${placing < MOST_PLACE_DEPTH ? readScript(inner, { powershell, braces, placing: placing + 1 }).clean : 'sh'})${around}` : '');
  const blockInPlace = inner => (inner.search(PLACE) >= 0 ? inPlace(inner) : '');
  const chunks = []; let prefixText = ''; let quote = ''; let unbalancedBlock = false; const blocks = []; let escapedAt = -1;
  const asBash = placing > 0 && !powershell; let noBlockComment = cmd || asBash; let bodyReadTo = -1; let noBody = false; const blanks = new Set();
  // A data command's block stays data, unless the block sits in a parenthesised group or is a
  // hash literal (@{...}), whose values PowerShell runs before the data command sees them.
  // Where PowerShell may run it, a script block followed by member access ({...}.Invoke(),
  // {...}?.Invoke()) or piped on to any further stage in the same statement runs too: a later stage
  // can invoke it however it likes (| % Invoke, | Where-Object { $_.Invoke() }, | Out-String | iex).
  // The statement ends at a `;`, a line break, `&`, `&&` or `||`; quoted text, comments, nested
  // groups and an escaped line break do not end it, and PowerShell 7 carries a pipeline on to a next
  // line that starts with `|`. Every statement in a group outputs to the group, so when the
  // statement ends inside a group ((...), $(...), {...} run by ., &, % or Invoke-Command), the scan
  // carries on after the group in the statement around it. A $(...) subexpression is read as its own
  // text, so pipedOut says whether the statement around it pipes the subexpression's output on.
  const scriptBlocks = powershell || uncertainShell || bashMayBePowershell;
  const escapes = c => !cmd && (c === '\\' && !powershell || c === '`' && !asBash);
  // scanTo reads on from `from` to the first pipe, statement end or end of the enclosing group, as
  // { kind: 'pipe' | 'end' | 'group', at }; with `statements` it reads past statement ends to the end
  // of the enclosing group only. Each memo maps every position a scan passed to its result, so each
  // position is read once per kind and the scans stay linear.
  const statementScans = new Map(); const groupScans = new Map(); const pipedFrom = new Map();
  const scanTo = (from, statements) => {
    const memo = statements ? groupScans : statementScans; const visited = []; let q = ''; let found = { kind: 'end', at: source.length };
    const onward = new Onward(from);
    for (let j = from; j < source.length; j = onward.to(j + 1)) {
      if (!q) { if (memo.has(j)) { found = memo.get(j); break; } visited.push(j); }
      const c = source[j];
      if (q !== "'" && escapes(c)) { j++; continue; }
      if (q) { if (c === q) q = ''; continue; }
      if (c === '"' || c === "'" && !cmd) { q = c; continue; }
      if (c === '<' && source[j + 1] === '#') { const close = source.indexOf('#>', j + 2); if (close < 0) break; j = close + 1; continue; }
      if (c === '#' && /[\s;&|{}()]/.test(source[j - 1] || ' ')) { while (j + 1 < source.length && source[j + 1] !== '\n') j++; continue; }
      if (c === '(' || c === '{') { const close = balanced(j, c, c === '(' ? ')' : '}'); if (close < 0) break; j = close; continue; }
      if (c === ')' || c === '}') { found = { kind: 'group', at: j }; break; }
      if (statements) continue;
      if (c === '|') { found = { kind: source[j + 1] === '|' ? 'end' : 'pipe', at: j }; break; }
      if (c === '\n') { found = { kind: /^[ \t\r]*\|(?!\|)/.test(source.slice(j + 1, j + 256)) ? 'pipe' : 'end', at: j }; break; }
      if (c === ';' || c === '&') { found = { kind: 'end', at: j }; break; }
    }
    for (const j of visited) memo.set(j, found);
    return found;
  };
  // A block is piped on when its own statement pipes, or when a group around it ends and the
  // statement around that group pipes, however many groups out.
  const pipedOn = from => {
    const visited = []; let piped = false; const onward = new Onward(from);
    for (let j = from; ; ) {
      if (j >= source.length) { piped = pipedOut; break; }
      if (pipedFrom.has(j)) { piped = pipedFrom.get(j); break; }
      visited.push(j);
      const statement = scanTo(j, false);
      if (statement.kind === 'pipe') { piped = true; break; }
      const group = statement.kind === 'group' ? statement : scanTo(statement.at + 1, true);
      if (group.kind !== 'group') { piped = pipedOut; break; }
      j = onward.to(group.at + 1);
    }
    for (const j of visited) pipedFrom.set(j, piped);
    return piped;
  };
  const invoked = end => scriptBlocks && (/^\??\./.test(source.slice(end + 1, end + 3)) || pipedOn(end + 1));
  const runsGh = (prefix, body, at, end) => /\bgh\b/i.test(body) && (!DATA_COMMAND.test(programName(prefix.split(/\s/)[0])) || /\(/.test(prefix) || source[at - 1] === '@' || invoked(end));
  const emit = value => { chunks.push(value); if (prefixText.length < 64) prefixText += value.slice(0, 64 - prefixText.length); };
  const boundary = () => { prefixText = ''; };
  const balanced = (start, open, close) => {
    let count = 1; let q = '';
    for (let j = start + 1; j < source.length; j++) {
      const c = source[j];
      if (q !== "'" && escapes(c)) { j++; continue; }
      if (q) { if (c === q) q = ''; continue; }
      if (c === '"' || c === "'" && !cmd) { q = c; continue; }
      if (c === '#' && !cmd && /[\s;&|{}()]/.test(source[j - 1] || ' ')) { while (j + 1 < source.length && source[j + 1] !== '\n') j++; continue; }
      if (c === open) count++;
      if (c === close && --count === 0) return j;
    }
    return -1;
  };
  // Where a brace expansion word that opens at `start` ends ({git,push}, {g..g}it), or -1: its
  // matching `}` before any space or ; & |, with a comma or `..` inside. One pass over the source maps
  // every `{` to its match and counts those marks, so each look is constant time.
  let braceEnds = null; let marks = null;
  const braceWordEnd = start => {
    if (!braceEnds) {
      braceEnds = new Map(); marks = [0]; const open = [];
      for (let j = 0; j < source.length; j++) {
        const c = source[j];
        marks.push(marks[j] + (c === ',' || c === '.' && source[j + 1] === '.' ? 1 : 0));
        if (/[\s;&|]/.test(c)) open.length = 0;
        else if (c === '{') open.push(j);
        else if (c === '}' && open.length) braceEnds.set(open.pop(), j);
      }
    }
    const end = braceEnds.get(start) ?? -1;
    return end > 0 && marks[end] - marks[start + 1] > 0 ? end : -1;
  };
  const onward = new Onward();
  for (let i = 0; i < source.length; i = onward.to(i + 1)) {
    const c = source[i];
    if (blanks.has(i)) { emit(' '); continue; }
    // A blank may stand inside single quotes as this loop reads them, so a run stops at each `)` then.
    const run = runAt(quote === "'" && !blanks.size ? QUOTED_RUNS["'"] : SCRIPT_RUN, source, i);
    if (run) { emit(run); i += run.length - 1; continue; }
    if (quote !== "'" && c === '$' && source[i + 1] === '(') {
      const end = balanced(i + 1, '(', ')');
      if (end < 0) { emit(source.slice(i)); break; }
      const inner = source.slice(i + 2, end); const placed = inPlace(inner, quote); if (placed) { emit(placed); i = end; continue; }
      nested.push(/\bgh\b/i.test(inner) && invoked(end) ? { text: inner, pipedOut: true } : inner);
      const cat = /^\s*cat\s+(__heredoc_\d+__)\s*$/.exec(inner);
      emit(cat ? `$(cat ${cat[1]})` : '$(__subst__)'); i = end; continue;
    }
    if (quote !== "'" && c === '`' && !powershell && !cmd) {
      let end = i + 1;
      while (end < source.length && source[end] !== '`') { if (source[end] === '\\') end++; end++; }
      if (end < source.length) { const inner = source.slice(i + 1, end); const taken = inner.replace(quote ? /\\([`\\$"])/g : /\\([`\\$])/g, '$1'); nested.push(...new Set([inner, taken])); emit(inPlace(taken, quote) || '$(__subst__)'); i = end; continue; }
      if (asBash) { emit('\\`'); continue; }
    }
    if (quote !== "'" && escapes(c)) { emit(c + (source[++i] || '')); escapedAt = i; continue; }
    // Quotes in expanding document bodies are text, not shell quoting. Only their
    // substitution spans execute; ordinary gh words in that text remain data.
    if (interpolation) { emit(c); continue; }
    if (quote) { if (c === quote) quote = ''; emit(c); continue; }
    if (c === '"' || c === "'" && !cmd) { quote = c; emit(c); continue; }
    // iex(...) and Invoke-Expression(...) run the group's string: read it as an argument.
    if (c === '(' && (powershell || uncertainShell || bashMayBePowershell) && /(?:^|[\s;&|{(=])(?:iex|invoke-expression)\s*$/i.test(chunks.slice(-24).join(''))) {
      const end = balanced(i, '(', ')');
      if (end > 0) { blanks.add(end); emit(' '); continue; }
    }
    if (c === '<' && source[i + 1] === '#' && !noBlockComment && (i === 0 || /[\s;&|{}]/.test(source[i - 1]))) { const close = source.indexOf('#>', i + 2); if (close >= 0) { emit(' '); i = close + 1; continue; } noBlockComment = true; }
    // What is left of a # is part of a word, and >| is one redirection.
    if (asBash && c === '#') { emit('\\#'); continue; }
    if (asBash && c === '|' && source[i - 1] === '>' && escapedAt !== i - 1) continue;
    if (c === '#' && !cmd && (i === 0 || /[\s;&|{}]/.test(source[i - 1]))) { while (i + 1 < source.length && source[i + 1] !== '\n') i++; continue; }
    if (c === '{') {
      if (unbalancedBlock) { emit(c); continue; }
      const prefix = prefixText.trim();
      const keyword = /^(?:for(?:each)?|while|until|if|elif|elseif|else|do|then|try|catch|finally|switch|function|filter|%|\.|foreach-object|invoke-command|icm|start-job|measure-command)(?:\b|\s|$)|^[\w-]+\s*\(\s*\)\s*$/i.test(prefix);
      // Outside PowerShell one opens after what may stand before a command too: !, time, coproc, a parenthesis, or a case pattern's end.
      const leads = !powershell && /\s/.test(source[i + 1] || '') && /^(?:(?:[(!]+|time|-p|--)(?:\s+|$))+$|^coproc(?:\s+\w+)?$|[(!)]$/.test(prefix);
      const attached = i > 0 && !/[\s;&|()}]/.test(source[i - 1]) && source[i - 1] !== '@' && !keyword;
      if (attached) {
        const end = balanced(i, '{', '}');
        if (end < 0) { emit(source.slice(i)); break; }
        if (source[i - 1] !== '$' && runsGh(prefix, source.slice(i + 1, end), i, end)) nested.push({ text: source.slice(i + 1, end), hidden: true });
        emit(blockInPlace(source.slice(i + 1, end)) || source.slice(i, end + 1)); i = end; continue;
      }
      // Outside PowerShell a `{` opens a group only as a word of its own, so `{git,push} origin main`
      // at a command's start is one brace expansion word (shellCommands expands it), not a block.
      if (!powershell && !prefix && !keyword) {
        const end = braceWordEnd(i);
        if (end > 0) { emit(source.slice(i, end + 1)); i = end; continue; }
      }
      if (!prefix || keyword || leads || blocks.at(-1) === 'switch') {
        blocks.push(/^switch\b/i.test(prefix) ? 'switch' : 'block'); emit('(;'); boundary(); continue;
      }
      if (!powershell) { if (i > bodyReadTo && !noBody) { const end = balanced(i, '{', '}'); if (end < 0) noBody = true; else { bodyReadTo = end; if (runsGh(prefix, source.slice(i + 1, end), i, end)) nested.push({ text: source.slice(i + 1, end), hidden: true }); } } emit(c); continue; }
      const end = balanced(i, '{', '}');
      if (end < 0) { unbalancedBlock = true; emit(c); continue; }
      if (runsGh(prefix, source.slice(i + 1, end), i, end)) nested.push({ text: source.slice(i + 1, end), hidden: true });
      emit(blockInPlace(source.slice(i + 1, end)) || " '__inert_block__' "); i = end; boundary(); continue;
    }
    // A block is a group in what this gives, so shellCommands reads both kinds alike.
    if (c === '}' && blocks.length) { blocks.pop(); emit(')'); boundary(); continue; }
    // A lone `&` ends the statement, unless an unescaped `<` or `>` right before it makes it a redirection
    // (`2>&1`); an escaped `\>` is text, so the gh command after `echo \>&` still runs (#1467 row 115).
    if (c === '&' && source[i + 1] !== '&' && source[i - 1] !== '&' && (!/[<>]/.test(source[i - 1] || ' ') || escapedAt === i - 1) && source[i + 1] !== '>') { emit(';;'); boundary(); continue; }
    emit(c);
    if (/[;|\n]/.test(c) || c === '&' && source[i - 1] === '&') boundary();
  }
  return { clean: chunks.join(''), docs, nested, others };
}

function wordText(command, i, docs = command.docs || new Map()) {
  const value = command.words[i];
  if (value === undefined) return { value };
  const doc = /^(?:\$\(cat )?(__heredoc_\d+__|__herestr_\d+__)(?:\))?$/.exec(value);
  if (doc) { const found = docs.get(doc[1]); return found?.literal ? { value: found.value } : { unresolved: true }; }
  if (command.expanding?.[i] || /__(?:subst|inert_block|heredoc_\d+|herestr_\d+)__/.test(value)) return { unresolved: true };
  return { value };
}

function stdinText(command) {
  const documents = [...command.docs.values()];
  if (documents.length !== 1 || !documents[0].literal || !command.unreadableInput) throw new Error('Stdin content cannot be inspected. Provide a literal heredoc or readable body file.');
  return documents[0].value;
}
// Whether `earlier`, at `j`, may have run before `command`, at `index`. Of a text read twice, the same command in the other reading is not one before it.
function ranBefore(earlier, j, command, index) {
  if (earlier.besideScript) return false;
  return j < index ? !earlier.looksPast || Boolean(command.looksPast) : j > index && Boolean(earlier.nested) && Boolean(earlier.looksPast) === Boolean(command.looksPast);
}
function fileIsGenerated(file, command, commands, index) {
  const basename = String(file).replace(/\\/g, '/').split('/').at(-1);
  if (file === '-' || /^\/dev\/(?:stdin|fd\/)/.test(file)) return 'stdin';
  if (command.movesTarget && !/^(?:\/|[A-Za-z]:[\\/])/.test(file)) return 'moved';
  return commands.some((earlier, j) => ranBefore(earlier, j, command, index) && ((earlier.allWords || earlier.words).some(word => word.includes(basename)) || printsInto(earlier, basename))) ? 'named' : false;
}
// Whether what `command` prints goes into a file of that name because the shell that runs it writes there (`into`). Only the name itself counts,
// and what Windows takes for it (`b.md.`, `b.md::$DATA`), so a log beside the body file of an approved merge (`body.md.log`) stops none; a name that
// is partly made when it runs (`$D"b.md"`) counts where it holds the other.
function printsInto({ into = [] }, name) {
  const own = name.toLowerCase();
  return Boolean(own) && into.some(target => { const last = lastPart(target); return /[$`%]|__subst__/.test(last) ? last.includes(own) : last.startsWith(own) && /^(?:[ .]*$|:)/.test(last.slice(own.length)); });
}

const DATA_COMMAND = /^(?:echo|printf|write-output|write-host|write-warning|write-error|write-verbose|grep|rg|select-string|cat|get-content|git|command)$/i;
// Attached punctuation still runs gh; --name=gh is an option value.
function attachedProgram(word) { return /^-[^{]*=/.test(word) ? word : word.slice(Math.max(word.lastIndexOf('{'), word.lastIndexOf('=')) + 1); }
// POSIX gh refuses this word too. A quoted '--%' stays data.
function dropStopParsing(command, raw) { if (!command.words.includes('--%')) return; const keep = command.words.map((word, i) => !(word === '--%' && raw.startsWith('--%', command.offsets[i]))); if (keep.every(Boolean)) return; for (const key of ['words', 'offsets', 'expanding']) command[key] = command[key].filter((_, i) => keep[i]); }
function guardedGh(gh) { return gh && (gh.variable || gh.noun === 'api' || gh.noun === 'pr' && ['create','new','edit'].includes(gh.verb) || gh.noun === 'issue' && gh.verb === 'close'); }
function startProcess(words, expanding, raw, offsets) {
  let target; let argument; let argumentAt; let strict = true; let movesTarget = false; const into = [];
  const flags = /^(?:-Wait|-NoNewWindow|-PassThru|-UseNewEnvironment)$/i;
  const values = /^(?:-WindowStyle|-WorkingDirectory|-RedirectStandardOutput|-RedirectStandardError|-RedirectStandardInput|-Verb)$/i;
  for (let i = 1; i < words.length; i++) {
    if (flags.test(words[i])) continue;
    if (values.test(words[i])) { movesTarget ||= /^-WorkingDirectory$/i.test(words[i]); if (/^-RedirectStandard(?:Output|Error)$/i.test(words[i])) into.push(words[i + 1] || ''); if (words[++i] === undefined) strict = false; continue; }
    if (/^-FilePath$/i.test(words[i])) { if (target !== undefined) strict = false; target = words[++i]; continue; }
    if (/^-ArgumentList$/i.test(words[i])) { if (argumentAt !== undefined) strict = false; argumentAt = ++i; argument = words[i]; continue; }
    if (target === undefined && !words[i].startsWith('-')) target = words[i]; else strict = false;
  }
  const literalAt = i => {
    if (i === undefined || expanding[i]) return false;
    const match = /(?:'(?:[^']|'')*'|"[^"`$]*"|[^\s,'"`$@]+)/y; match.lastIndex = offsets[i];
    const found = match.exec(raw); return Boolean(found && (found.index + found[0].length === raw.length || /\s/.test(raw[found.index + found[0].length])));
  };
  const hasGh = words.some(word => /(?:^|[\\/:\s,(@])gh(?:\.exe)?(?:$|\s)/i.test(word));
  const gh = /(?:^|[\\/])gh(?:\.exe)?$/i.test(target || '');
  const literal = strict && literalAt(argumentAt);
  if (gh) return literal ? { script: `${target} ${argument}`, movesTarget } : { unreadableGh: true, movesTarget };
  if (SHELLS.test(target || '') && argumentAt !== undefined) return literal ? { script: `${target} ${argument}`, movesTarget, into } : { unreadableGh: hasGh, movesTarget };
  return { unreadableGh: !strict && hasGh, movesTarget };
}

// A -c script's positional parameters: $0 to $9, ${0} to ${9}, $@, $*, ${@} and ${*}.
const POSITIONAL = /\$(?:\{([0-9@*])\}|([0-9@*]))/;
const POSITIONALS = new RegExp(POSITIONAL.source, 'g');
// Put a -c script's words in its positional slots. "$@" gives one quoted word per value, as the
// shell does; every other slot is text in place, so the script's own quotes and spaces still decide
// where words break. An escaped \$1 stays the text $1, for a -c script nested inside this one.
// Every placement is charged to the budget its whole command text shares: one step and the larger
// of the text it reads (the script and its words; a script of empty slots still reads all of it)
// and the text it builds (a script that repeats a slot multiplies that word). null means the budget
// ran out and nothing was built.
const PLACED_SLOTS = /\\\$|"\$(?:\{@\}|@)"|\$(?:\{([0-9@*])\}|([0-9@*]))/g;
function placePositional(script, values, budget) {
  const list = values.slice(1);
  const posixQuote = word => `'${word.replace(/'/g, `'\\''`)}'`;
  const quotedList = () => list.length ? list.map(posixQuote).join(' ') : '""';
  const slotText = (whole, braced, bare, size) => {
    if (whole === '\\$') return size ? 1 : '$';
    if (whole.startsWith('"')) return size ? quotedSize : quotedList();
    const slot = braced ?? bare;
    if (/\d/.test(slot)) { const value = values[Number(slot)] ?? ''; return size ? value.length : value; }
    return size ? joinedSize : list.join(' ');
  };
  let quotedSize = 0; let joinedSize = 0;
  if (budget) {
    // Checked before the script is scanned, so a script of empty slots cannot rescan for free.
    const read = values.reduce((sum, value) => sum + value.length + 1, script.length);
    if (--budget.steps < 0 || budget.chars < read) return null;
    quotedSize = list.length ? list.reduce((sum, word) => sum + word.length + 2 + (word.match(/'/g) || []).length * 3, list.length - 1) : 2;
    joinedSize = list.reduce((sum, word) => sum + word.length, Math.max(list.length - 1, 0));
    let size = script.length;
    for (const match of script.matchAll(PLACED_SLOTS)) size += slotText(match[0], match[1], match[2], true) - match[0].length;
    if ((budget.chars -= Math.max(read, size)) < 0) return null;
  }
  return script.replace(PLACED_SLOTS, (whole, braced, bare) => slotText(whole, braced, bare, false));
}
// Whether a -c script and its words could make gh once the words are put in place: gh in the
// script or a word, a word that is a gh piece, or script text glued to a slot with g or h.
function placementMayRunGh(script, extra) {
  return /gh|g\$|\$\{?[0-9@*]\}?h/i.test(script) || extra.some(word => /gh/i.test(word) || writePieces(word).gh);
}
// A word that can be a piece of a guarded gh write once glued into a command: one of its parts is
// gh (or a path to it), g or h, or two or more letters of a guarded noun or verb.
const WRITE_WORDS = ['issue', 'close', 'pr', 'create', 'new', 'edit', 'api'];
const GH_PIECE = /^(?:[^\\/]*[\\/])*(?:g|gh|h)(?:\.exe)?$/i;
function writePieces(word) {
  const parts = word.split(/[\s;&|()<>'"`]+/).filter(Boolean);
  const gh = parts.some(part => GH_PIECE.test(part));
  return { gh, piece: gh || parts.some(part => part.length > 1 && WRITE_WORDS.some(write => write.includes(part.toLowerCase()))) };
}
// Shell code can reorder a -c script's words before it expands them (set --, shift). Put the
// words that can be pieces of a gh write in every slot order the script can see, keeping the other
// words in their given order, and return each placed script once. The reads share one budget per
// command text; null means the budget ran out, so the caller refuses.
function reorderedPlacements(script, extra, budget, given) {
  const slots = [...script.matchAll(POSITIONALS)].map(match => match[1] ?? match[2]);
  const list = slots.some(slot => !/\d/.test(slot));
  const pieces = extra.map(word => writePieces(word));
  const relevant = extra.flatMap((word, i) => pieces[i].piece ? [i] : []);
  if (!relevant.length || !(pieces.some(found => found.gh) || /gh|g\$|\$\{?[0-9@*]\}?h/i.test(script))) return [];
  if (relevant.length > 6) return null;
  const moved = new Set(relevant);
  // Without $@ or $*, slots past the highest number the script names are never seen. A word can
  // also leave the seen slots (shift), so each word takes a seen slot or none.
  const seen = list ? extra.length : Math.min(extra.length, Math.max(...slots.map(Number)) + 1);
  const others = extra.filter((_, i) => !moved.has(i));
  const placed = new Set(); const order = new Array(seen).fill(null);
  const visit = n => {
    if (n === relevant.length) {
      const values = []; let other = 0;
      for (let at = 0; at < seen; at++) values.push(order[at] !== null ? extra[order[at]] : others[other++] ?? '');
      if (list) values.push(...others.slice(other));
      const text = placePositional(script, values, budget);
      if (text === null) return false;
      if (text !== given) placed.add(text);
      return true;
    }
    for (let at = -1; at < seen; at++) {
      if (at >= 0 && order[at] !== null) continue;
      if (at >= 0) order[at] = relevant[n];
      const going = visit(n + 1);
      if (at >= 0) order[at] = null;
      if (!going) return false;
    }
    return true;
  };
  return visit(0) ? [...placed] : null;
}
// A reading that runs a guarded gh write, other than a plain API read.
function runsWrite(commands) {
  return commands.some(command => {
    if (command.unreadableGh) return true;
    const gh = ghCommand(command.words);
    if (!guardedGh(gh)) return false;
    return gh.noun !== 'api' || !['GET', 'HEAD'].includes(writeFacts(command).method);
  });
}
// Text that may hold a gh command's pieces: gh itself, a guarded noun, a character cast or a lone
// quoted g. A built or substituted string that mentions none of these is not read as a gh command.
const GH_PIECES = /\bgh\b|\b(?:issue|pr|api)\b|\[char\]|['"]g['"]/i;
// PowerShell ways to make a script block from text: [scriptblock]::Create(...) and the
// $ExecutionContext.InvokeCommand methods.
// What stands before a word PowerShell runs as a program's name or a script's text: &, which readScript leaves as ;; (a block's {,
// whose own words run by themselves, is left as (;), or what makes a script block of it.
const CALLS = /(?:;;|scriptblock\]\s*::\s*create|\b(?:invokescript|newscriptblock))[\s("]*$/i;
const SCRIPT_FROM_TEXT = /scriptblock\]\s*::\s*create\b|\binvokecommand\s*\.\s*(?:invokescript|newscriptblock)\b/i;

function scriptCommands(text, opts = {}) { return executableCommands(text, 0, opts); }
// Readings where PowerShell may run the command: its own tool, an unknown shell, or a Bash tool that may run it.
function powershellLike(context) { return Boolean(context.powershell || context.uncertainShell || context.bashMayBePowershell); }
// A here-string or heredoc a runner takes as its script is read as that script.
function documentScript(script, docs) {
  let expands = false;
  const text = script.replace(/(?:\$\(cat )?(__(?:heredoc|herestr)_\d+__)\)?/g, (whole, key) => {
    const found = docs.get(key); if (!found) return whole;
    expands ||= !found.literal; return found.value;
  });
  return { text, expands };
}
// The commands `inner` of what `command` runs, where it stands. What a shell runs writes where the shell does, so a pipe behind it is theirs too
// (`cmd /c more | bash`), and so is a program it writes to (`ash -c 'tee' >(sh)`: `opens`). What stands behind a | hands its input to the shell
// in its script (`| sh -c 'true; sh'`), as a group does (one of its own, in a group too), but for a group in that script with an input of its own. The files the shell writes to
// (`into`) are theirs as well, and a script with no command in it still opens them. Named failure: a body file that a shell's own output went into
// (`sh -c 'gen' > b.md; gh pr edit 5 --body-file b.md`) was read as it stood before the command.
function inPlaceOf({ words, opensGroup, writes, pipes, behind, fed: around }, inner, into) {
  const fed = behind ? { after: around } : around;
  const opens = writes || (opensGroup && words.at(-1) === '>'); const commands = inner.length || !into.length ? inner : [{ words: [], expanding: [], docs: new Map() }];
  return pipes || opens || fed || into.length ? commands.map(one => ({ ...one, ...(pipes ? { pipes } : {}), ...(opens ? { opens } : {}), ...(fed ? { fed: one.fed || fed, called: true } : {}), ...(into.length ? { into: [...(one.into || []), ...into] } : {}) })) : commands;
}
// Whether the word of a command at `at` opens a redirection, written as one in `raw`, and the files that a command's redirections write to.
const redirects = ({ words, offsets }, at, raw) => REDIRECTION.test(words[at]) && /[\d*<>&{]/.test(raw[offsets[at]]);
const WRITES = /^(?:\d*|\*|\{\w+\})&?<?>>?[&|]?(.*)$/s;
const writtenFiles = (command, raw) => command.words.flatMap((word, at) => { const [, file] = (redirects(command, at, raw) && WRITES.exec(word)) || []; return file === undefined ? [] : [file || command.words[at + 1] || '']; });
// The words of a command, the last of `command`, without its redirections, which are written as such in `raw`.
function withoutRedirects(command, words, raw) {
  const lead = command.words.length - words.length; let file = false;
  return words.filter((word, at) => {
    if (file) { file = false; return false; }
    const opens = redirects(command, lead + at, raw);
    file = opens && TAKES_FILE.test(word); return !opens;
  });
}
function scriptWords(words, expanding) {
  if (words.length === 1) return words[0];
  return words.map((word,i) => expanding[i] ? '"' + word.replace(/["\\]/g, '\\$&') + '"' : quoteWords([word])).join(' ');
}
// The scripts that watch hands to sh again and again, and wsl to the shell of its Linux: all its words behind its options, joined as they are
// (`watch 'ls -l;' 'gh pr view 7'`), or with their quotes where -x has watch start them itself. How wsl's quotes reach it differs by the shell
// that calls it, so it has both; and without any word it starts that shell alone.
const HANDS_ON = /^(?:watch|wsl)$/;
function handedScripts(program, words, expanding) {
  let at = 1; let starts = false; const linux = program === 'wsl';
  while (words[at] !== '--' && (words[at]?.startsWith('-') || (linux && words[at] === '~'))) { starts ||= /^-[a-z]*x/i.test(words[at]) || shortens(words[at], '--exec'); at += valueFollows(RUNNERS[program], words[at]) ? 2 : 1; }
  if (words[at] === '--') at += 1;
  const rest = words.slice(at); if (linux && !rest.length) return ['sh'];
  return [...(starts || linux ? [scriptWords(rest, expanding.slice(at))] : []), ...(starts && !linux ? [] : [rest.join(' ')])];
}
// The texts here-strings give a command's input (`cat <<< '...'`), of which bash takes the last. PowerShell has none.
function givenTexts({ words, offsets }, raw, powershell) {
  return powershell ? [] : words.flatMap((word, at) => (/^0?<<</.test(word) && /[0<]/.test(raw[offsets[at]]) ? [word.replace(/^0?<<</, '') || words[at + 1] || ''] : []));
}
// The commands of a text. Where its reading looked past something that stands before a program (a redirection, a here-string, setsid, watch), the
// text is read a second time with each word left where it stands, and gives the commands of both, the first marked `looksPast`. Named failure: a guarded gh write in words that
// the first reading took for plain text (`setsid echo gh issue close 1 | xargs env`) passed, since that reading had taken the other one's place.
function executableCommands(text, depth = 0, context = {}) {
  if (!context.past && !context.asStands) {
    const past = { looked: false }; const commands = executableCommands(text, depth, { ...context, past });
    return past.looked ? [...commands.map(one => ({ ...one, looksPast: true })), ...executableCommands(text, depth, { ...context, asStands: true })] : commands;
  }
  if (typeof text !== 'string' || text.length > 1024 * 1024 || depth > 4) {
    // A caller that passes an `unread` object learns that part of its text was left unread.
    if (context.unread) context.unread.cut = true;
    if (typeof text === 'string' && !/\bgh\b/i.test(text)) return [];
    throw new Error('Executable command read bound exceeded.');
  }
  // One budget for the reordered -c readings of this whole text, however deeply they nest, and one
  // brace budget for every reading of its parts (nested and placed scripts, heredoc headers).
  if (!context.placements) context = { ...context, placements: { steps: 2048, chars: 2 * 1024 * 1024 } };
  if (!context.braces) context = { ...context, braces: braceBudget(text) };
  if (!context.reads) context = { ...context, reads: new Map() };
  // Shells inside one another ask for the same text many times over (`cmd //c "a b" /c cmd //c ...`): it is read once for
  // each way to read it. Asked for again, it spends what its read spent, so a limit refuses what it always did.
  const { placements, braces, reads } = context;
  // Standing behind another program marks the commands and changes nothing else in their reading.
  if (context.hidden) return executableCommands(text, depth, { ...context, hidden: false }).map(one => ('hidden' in one ? { ...one, hidden: true } : one));
  const key = `${depth} ${Object.keys(context).filter(name => context[name] && typeof context[name] !== 'object').sort()} ${text}`;
  const spent = reads.get(key);
  if (spent && braces.left > spent.left && placements.steps >= spent.steps && placements.chars >= spent.chars) {
    braces.left -= spent.left; placements.steps -= spent.steps; placements.chars -= spent.chars;
    return ownGroups(spent.commands);
  }
  const { left } = braces; const { steps, chars } = placements;
  const commands = readCommands(text, depth, context);
  reads.set(key, { commands, left: left - braces.left, steps: steps - placements.steps, chars: chars - placements.chars });
  return commands;
}
// The commands of a text read before, in groups of their own (`fed`): the same text run a second time is given an input of its own. Named failure:
// `sh -c 'cat | (ls; sh)'; echo '...' | sh -c 'cat | (ls; sh)'` passed, since the second group was taken for the first.
function ownGroups(commands) {
  const own = new Map(commands.filter(one => one.fed).map(({ fed }) => [fed, { ...fed }])); for (const fed of own.values()) fed.after = own.get(fed.after);
  return commands.map(one => (one.fed ? { ...one, fed: own.get(one.fed) } : one));
}
function readCommands(text, depth, context) {
  if (context.uncertainShell || context.cmd) text = text.replace(/\^\r?\n/g, ' ');
  const { clean, docs, nested, others } = readScript(text, { ...context, waits: depth === 0 && context.waits });
  // pipedOut belongs to this text alone, not to the scripts read inside it.
  if (context.pipedOut) context = { ...context, pipedOut: false };
  // Protect substitution sentinels from the generic tokenizer's parenthesis separators.
  const substitutions = [];
  const masked = clean.replace(/\$\((?:cat __heredoc_\d+__|__subst__)\)/g, value => { substitutions.push(value); return `__subword_${substitutions.length - 1}__`; });
  let movesTarget = Boolean(context.movesTarget); const result = [];
  // A script block made from text runs that text wherever it is invoked later; where PowerShell may
  // run the command, text that may hold gh pieces is refused.
  if (powershellLike(context) && SCRIPT_FROM_TEXT.test(text) && GH_PIECES.test(text)) {
    result.push({ words: ['gh'], expanding: [false], allWords: [], docs, movesTarget, unreadableGh: true, unreadableReason: 'This command makes a script block from text ([scriptblock]::Create or InvokeCommand), so Toolkit cannot tell what it runs and it was refused. Write the gh command out in full.', hidden: true });
  }
  for (const command of shellCommands(masked, context)) {
    dropStopParsing(command, masked); const { asStands } = context; const moved = redirectsLast(command, masked, context.powershell, asStands);
    if (substitutions.length) command.words = command.words.map((word, i) => word.replace(/__subword_(\d+)__/g, (_, n) => { command.expanding[i] = true; return substitutions[n]; }));
    if (context.outerExpansion) command.expanding = command.expanding.map((value,i) => value || /\$/.test(command.words[i]));
    // A here-string is what stands before a pipe to its command (`cat <<< '...' | sh` is `echo '...' | cat | sh`). Its group's own input, which that
    // command is not given, is told on the echo, for the shell that stands behind it in the group (`{ cat <<< a; sh; }`).
    const given = asStands ? [] : givenTexts(command, masked, context.powershell);
    if (given.length) { const said = ['echo', ...given]; result.push({ words: said, expanding: said.map(Boolean), allWords: said, sourceWords: said, powershell: context.powershell, docs, movesTarget, offsets: said.map(() => command.offsets[0]), pipes: true, ...(command.fed ? { fed: command.fed } : {}) }); command.behind = true; delete command.fed; }
    const unwrapped = unwrap(command, asStands ? undefined : MORE_WRAPPERS); let { words, expanding } = unwrapped;
    if (!asStands && (moved || given.length || unwrapped.past)) context.past.looked = true;
    const hidden = Boolean(context.hidden || unwrapped.hidden); const nextContext = { ...context, hidden };
    movesTarget ||= unwrapped.movesTarget;
    // PowerShell hash entries (@{a=gh ...}, @{a=iex '...'}) look like environment assignments but run
    // their value: a value that starts gh, a runner or Start-Process is read as that command.
    if (powershellLike(context)) {
      const lead = command.words.length - words.length; let hashValue = false;
      for (let at = 0; at < lead && !hashValue; at++) {
        const value = /^[A-Za-z_][\w-]*=(.+)$/s.exec(command.words[at])?.[1];
        if (!value) continue;
        if (guardedGh(ghCommand([value, ...command.words.slice(at + 1, at + 8)]))) {
          result.push({ words: [value, ...command.words.slice(at + 1)], expanding: command.expanding.slice(at), allWords: command.words, sourceWords: command.words, powershell: context.powershell, docs, movesTarget, hidden: true, offsets: command.offsets });
          hashValue = true;
        } else if (SHELLS.test(value) || /^(?:start-process|saps|start)$/i.test(programName(value))) {
          result.push(...executableCommands(scriptWords([value, ...command.words.slice(at + 1)], command.expanding.slice(at)), depth + 1, { ...context, hidden: true, movesTarget }));
          hashValue = true;
        }
      }
      if (hashValue) continue;
    }
    // What env splits is env's own words again, with those behind it (`env -S 'sh -c' 'gh ...'`), and is read alone too.
    if (unwrapped.script !== undefined) { result.push(...executableCommands(unwrapped.script, depth + 1, { ...nextContext, outerExpansion: context.outerExpansion || unwrapped.scriptExpanding, movesTarget }).map(one => ({ ...one, aside: 'env' })), ...inPlaceOf(command, executableCommands(scriptWords(['env', ...words], [false, ...expanding]).replace('env', env => `${env} ${unwrapped.script}`), depth + 1, { ...nextContext, outerExpansion: context.outerExpansion || unwrapped.scriptExpanding, movesTarget }), writtenFiles(command, masked))); continue; }
    const place = { ...(command.writes ? { opens: true } : {}), ...(runsGiven(command.words) && !withoutRedirects(command, words, masked).length ? { runsGiven: true } : {}), ...(command.fed ? { fed: command.fed, called: CALLS.test(masked.slice(Math.max(0, command.offsets[0] - 64), command.offsets[0])) } : {}) };
    if (!words.length) { result.push({ words, expanding, allWords: command.words, sourceWords: command.words, powershell: context.powershell, docs, movesTarget, offsets: command.offsets, ...place }); continue; }
    if (/^(?:for|foreach|done|fi|esac)$/i.test(words[0])) continue;
    if (/^(?:export|unset)$/i.test(words[0]) && words.slice(1).some(word => /^GH_REPO(?:=|$)/.test(word))) movesTarget = true;
    if (MOVES_TARGET.test(words[0] + ' ') || /^\$env:GH_REPO$/i.test(words[0])) movesTarget = true;
    const program = programName(words[0]);
    let script = null; let beside = null; let outerExpansion = Boolean(context.outerExpansion); const alsoRuns = []; let doubled = false; let standing = moved; const into = writtenFiles(command, masked);
    if (/^(?:start-process|saps|start)$/i.test(program)) {
      const start = startProcess(words, expanding, masked, command.offsets.slice(command.words.length - words.length));
      movesTarget ||= start.movesTarget;
      if (start.unreadableGh) { result.push({ words: ['gh'], expanding: [false], allWords: words, docs, movesTarget, unreadableGh: true, hidden }); continue; }
      script = start.script; into.push(...(start.into || []));
    } else if (!asStands && HANDS_ON.test(program)) {
      context.past.looked = true; const [first, ...more] = handedScripts(program, words, expanding);
      script = first; alsoRuns.push(...more); outerExpansion ||= expanding.some(Boolean);
    } else if (SHELLS.test(words[0])) {
      const kind = POSIX_SHELL.test(program) ? 'posix' : POWERSHELL.test(program) ? 'powershell' : 'cmd';
      const scriptOption = kind === 'posix' ? /^-[A-Za-z]*c[A-Za-z]*$/ : kind === 'powershell' ? /^(?:--?|\/)(?:c|co|com|comm|comma|comman|command|cwa|commandwithargs)(?::(.*))?$/is : CMD_OPTION;
      const index = words.findIndex((word, i) => i > 0 && scriptOption.test(word));
      const attachedScript = kind !== 'posix' && index >= 0 ? scriptOption.exec(words[index])[1] || '' : '';
      let scriptAt = index + 1;
      if (kind === 'posix' && index >= 0) while (words[scriptAt]?.startsWith('-')) { const flag = words[scriptAt++]; if (['-o','-O','--rcfile','--init-file'].includes(flag)) scriptAt++; }
      const here = kind === 'posix' ? words.findIndex(word => /^0?<<</.test(word)) : -1;
      const expression = /^(?:eval|iex|invoke-expression)$/.test(program);
      script = expression ? expressionWords(asStands ? words : withoutRedirects(command, words, masked)).join(' ') : index >= 0 ? (kind === 'posix' ? words[scriptAt] : [attachedScript, ...words.slice(index + 1)].filter(Boolean).join(' ')) : here >= 0 ? words[here].replace(/^0?<<</, '') || words[here + 1] : program === 'powershell' ? words.slice(1).join(' ') : null;
      // Its options as written too, since a word taken for an option's value may be the text; and what stands behind a 0<<< as words of its own.
      if (expression && script !== words.slice(1).join(' ')) result.push(...executableCommands(words.slice(1).join(' '), depth + 1, { ...nextContext, outerExpansion: outerExpansion || expanding.slice(1).some(Boolean), movesTarget }).map(one => ({ ...one, aside: 'options', ...(command.fed ? { fed: command.fed } : {}) })));
      standing ||= here >= 0 && words[here].startsWith('0');
      // cmd hands a quoted word on whole, or drops its line's first and last quote: `script` is its words with no quotes,
      // cmdWords the same words with theirs, and both are read (`cmd /c bash -c "npx claude"`, `cmd /c "cd x &" claude`).
      if (kind === 'cmd' && index >= 0) {
        alsoRuns.push(cmdWords([attachedScript, ...words.slice(index + 1)].filter((word, at) => at || word).map(word => documentScript(word, docs).text)));
        // Behind Git Bash's `//c` the words are also read where they stand, as any program's are below, and after a later
        // `/c`, so a guarded gh write or a shell among them is found however the call is quoted. So are those behind /r or
        // options written together, which may be plain words of a program called cmd.
        doubled = words[index].startsWith('//'); const loose = doubled || !CMD_PLAIN.test(words[index]); standing ||= loose;
        const later = loose ? words.findIndex((word, i) => i > index && (doubled ? /^\/[ckr]/i : CMD_PLAIN).test(word)) : -1;
        if (later > 0) alsoRuns.push([words[later].replace(/^\/{1,2}./, ''), ...words.slice(later + 1)].filter(Boolean).join(' '));
      }
      // Words after a POSIX -c script are its $0, $1 ...; "$0" "$@" runs them as a command.
      if (kind === 'posix' && index >= 0) {
        const extra = words.slice(scriptAt + 1); const at = extra.findIndex((_, n) => guardedGh(ghCommand(extra.slice(n, n + 8))));
        // A gh command among the words is read as one, and the script is still read below: a read
        // such as gh api user among the words must not stand in for the script.
        if (at >= 0) result.push({ words: extra.slice(at), expanding: expanding.slice(scriptAt + 1 + at), allWords: words, sourceWords: command.words, powershell: context.powershell, docs, movesTarget, hidden: true, offsets: command.offsets });
        // A single word ('$1' x 'gh issue close 1', eval "$1") can hold the whole command.
        // ... or several words ($@, $*, $1 $2) can together: read them joined as well. These reads
        // count against the placement budget too, since nested -c calls read their words again.
        const refuseOverBudget = () => result.push({ words: ['gh'], expanding: [false], allWords: words, docs, movesTarget, unreadableGh: true, unreadableReason: 'This command\'s -c scripts put their words in place into more text than Toolkit reads, so it was refused. Run the gh command as its own command.', hidden: true });
        if (extra.some(word => /\bgh\b/i.test(word))) {
          const parts = [...extra, extra.join(' ')]; const placements = nextContext.placements;
          if ((placements.chars -= parts.reduce((sum, part) => sum + part.length, 0)) < 0) { refuseOverBudget(); continue; }
          for (const part of parts) result.push(...executableCommands(part, depth + 1, { ...nextContext, powershell: false, uncertainShell: false, bashMayBePowershell: false, cmd: false, hidden: true, movesTarget }));
        }
        // A script that expands its positional parameters ($0 to $9, ${n}, $@, $*) can glue them
        // together or to its own text: read the script with them put in place. It can also reorder
        // them first (set --, shift): refuse when another order of the words that can be pieces of a
        // gh write puts a guarded write in place. Words count only as whole words of the placed
        // script, so gh inside "high" or "ghost" is not gh.
        const body = words[scriptAt];
        if (extra.length && typeof body === 'string' && POSITIONAL.test(body)) {
          const posix = { ...nextContext, powershell: false, uncertainShell: false, bashMayBePowershell: false, cmd: false, hidden: true, movesTarget };
          const given = placePositional(body, extra, posix.placements);
          if (given === null) { if (placementMayRunGh(body, extra)) { refuseOverBudget(); continue; } }
          else result.push(...executableCommands(given, depth + 1, posix));
          const reordered = given === null ? [] : reorderedPlacements(body, extra, posix.placements, given);
          if (!reordered || reordered.some(text => runsWrite(executableCommands(text, depth + 1, posix)))) {
            result.push({ words: ['gh'], expanding: [false], allWords: words, docs, movesTarget, unreadableGh: true, unreadableReason: 'This command\'s -c script can reorder the words after it (set --, shift) into a gh command that changes GitHub, or gives Toolkit more orders than it reads, so it was refused. Run the gh command as its own command.', hidden: true });
            continue;
          }
        }
      }
      // iex with a string built by +, -f, -join, a method call, a cast or a $(...) substitution: the
      // command text is not literal, so text that may hold gh pieces is refused.
      const built = command.opensGroup || words.slice(1).some(word => word === '+' || /^-(?:f|format|join)$/i.test(word) || /::|^\[|\[char\]|__subst__/i.test(word));
      if (powershellLike(context) && /^(?:iex|invoke-expression)$/.test(program) && built && GH_PIECES.test(command.opensGroup || words.slice(1).some(word => /__subst__/.test(word)) ? text : words.slice(1).join(' '))) {
        result.push({ words: ['gh'], expanding: [false], allWords: words, docs, movesTarget, unreadableGh: true, unreadableReason: 'This command builds the text it runs with iex from joined, formatted or substituted strings, so Toolkit cannot tell what it runs and it was refused. Write the gh command out in full.', hidden });
        continue;
      }
      outerExpansion ||= expression ? expanding.slice(1).some(Boolean) : index >= 0 ? kind === 'posix' ? Boolean(expanding[scriptAt]) : expanding.slice(attachedScript ? index : index + 1).some(Boolean) : here >= 0 ? Boolean(expanding[here] || expanding[here + 1]) : program === 'powershell' && expanding.slice(1).some(Boolean);
    }
    if (script) {
      const knownShell = POSIX_SHELL.test(program) || POWERSHELL.test(program) || program === 'cmd' || HANDS_ON.test(program);
      const fromDocument = documentScript(script, docs); script = fromDocument.text; outerExpansion ||= fromDocument.expands;
      const inner = [script, ...alsoRuns.filter(Boolean)].flatMap((one, at) => executableCommands(one, depth + 1, { ...nextContext, cmd: program === 'cmd' && at === 0, powershell: POWERSHELL.test(program) ? true : knownShell ? false : context.powershell, uncertainShell: knownShell ? false : context.uncertainShell, bashMayBePowershell: knownShell ? false : context.bashMayBePowershell, outerExpansion, movesTarget }));
      result.push(...inPlaceOf(command, inner, into));
      // PowerShell hands cmd.exe a script with legacy quoting, so embedded quotes may not quote there.
      if (program === 'cmd' && powershellLike(context) && script.includes('"') && /\bgh\b/i.test(script)) result.push(...executableCommands(script.replace(/"/g, ' '), depth + 1, { ...nextContext, cmd: true, powershell: false, uncertainShell: false, bashMayBePowershell: false, outerExpansion, movesTarget, hidden: true }));
      if (/^(?:eval|iex|invoke-expression)$/.test(program) && inner.some(command => command.movesTarget)) movesTarget = true;
      if (!standing) { if (!LOOKED_THROUGH.test(program)) continue; beside = BESIDE_SCRIPT; }
    }
    const allWords = [...words]; const kept = []; const keptFlags = [];
    for (let i = 0; i < words.length; i++) {
      if (/^__heredoc_\d+__$/.test(words[i]) && docs.has(words[i])) continue;
      const redirect = /^(?:\d*>>?|\d*<|&>)/.exec(words[i]);
      const offset = command.offsets[command.words.length - words.length + i];
      if (redirect && masked.slice(offset, offset + redirect[0].length) === redirect[0]) { if (words[i] === redirect[0]) i++; continue; }
      kept.push(words[i]); keptFlags.push(expanding[i] || context.powershell && words[i] === '{' && masked[offset] === '{');
    }
    const record = { words: kept, expanding: keptFlags, allWords, sourceWords: command.words, powershell: context.powershell, psLike: powershellLike(context), docs, movesTarget, hidden, unreadableInput: allWords.some(word => docs.has(word)), offsets: command.offsets, ...(command.pipes ? { pipes: true } : {}), ...place, ...beside };
    // gh (...) or gh api (...): PowerShell passes the group's value as the next argument.
    const grouped = command.opensGroup && powershellLike(context) && ghCommand(kept);
    if (grouped && (!grouped.noun || ['pr','issue'].includes(grouped.noun) && !grouped.verb || guardedGh(grouped))) {
      result.push({ ...record, words: ['gh'], expanding: [false], unreadableGh: true, unreadableReason: 'This gh command takes arguments from a parenthesised expression, so Toolkit cannot tell what it runs and it was refused. Write the gh command out in full.' });
      continue;
    }
    result.push(record);
    if (ghCommand(kept) || DATA_COMMAND.test(programName(kept[0] || ''))) continue;
    // Of the env words the first is read, with all behind it, and the words behind it are looked through too. A gh write in the words of a
    // shell whose script is read (`beside`) is found above.
    for (let at = 0, split = false; at < kept.length; at++) {
      const bare = attachedProgram(kept[at]); if (at === 0 && bare === kept[0]) continue;
      if (!beside && guardedGh(ghCommand([bare, ...kept.slice(at + 1, at + 7)]))) { result.push({ ...record, words: [bare, ...kept.slice(at + 1)], expanding: keptFlags.slice(at), hidden: true }); break; }
      const splits = !split && programName(bare) === 'env' && kept.slice(at + 1, at + 5).some(word => ENV_SPLITS.test(word)); split ||= splits;
      if (splits || (!asStands && HANDS_ON.test(programName(bare))) || SHELLS.test(bare) && (/^(?:eval|iex|invoke-expression|powershell)$/.test(programName(bare)) || kept.slice(at + 1, at + 5).some(word => (/^(?:-[A-Za-z]*c[A-Za-z]*|--?command|<<<)/i.test(word) || CMD_OPTION.test(word)) && !(doubled && word.startsWith('//'))))) {
        result.push(...executableCommands(scriptWords([bare, ...kept.slice(at + 1)], keptFlags.slice(at)), depth + 1, { ...context, hidden: true, movesTarget }).map(one => (beside ? { ...one, ...beside } : one))); if (!splits) break;
      }
    }
  }
  return [...result, ...[...others].flatMap(way => readCommands(text, depth, { ...context, ...way })), ...nested.flatMap(script => executableCommands(typeof script === 'string' ? script : script.text, depth + 1, { ...context, hidden: context.hidden || script.hidden, pipedOut: Boolean(script.pipedOut), movesTarget }).map(command => ({ ...command, nested: true, ...(script.document ? { document: true } : {}) })))];
}

// closingReferences, when given, reads the closing references of PR text for the two-reading key
// (the issue-closure decision passes it). Without it the key leaves PR text out; callers without it
// refuse every guarded write anyway, since they run only when that decision is unavailable.
function closureCommands(input, { bashMayBePowershell, closingReferences } = {}) {
  const text = ShellCall.from(input).text; const context = scriptContext(input, { bashMayBePowershell });
  if (context.uncertainShell || context.bashMayBePowershell) context.waits = bashWaits(text);
  const commands = executableCommands(text, 0, context);
  if ((context.uncertainShell || context.bashMayBePowershell) && /\\"/.test(text)) {
    const alternate = executableCommands(text, 0, { ...context, powershell: true });
    const writes = (list, looksPast) => list.filter(command => Boolean(command.looksPast) === looksPast && (command.unreadableGh || guardedGh(ghCommand(command.words)))).map(command => writeKey(command, closingReferences));
    const judged = writes(commands, false); const other = writes(alternate, false); const known = new Set(judged); const all = new Set([...judged, ...writes(commands, true)]);
    // The judged reading must see every write the other reading runs: as many, and each one by the
    // facts that decide closure (writeFacts). A write only the judged reading sees is judged as usual.
    // What looking past a word finds stands in for no write of the texts as they stand.
    if (other.length > judged.length || other.some(key => !known.has(key)) || writes(alternate, true).some(key => !all.has(key))) throw Object.assign(new Error('The shell quoting around this GitHub write can be read two ways, so it was refused. Run the GitHub write as its own command, without backslash-escaped quotes around it.'), { complete: true });
  }
  return commands;
}
// The commands of a call the closing check judges, each as { command, index, commands } with the reading it stands in: the call as
// closureCommands reads it, then each other text and way of reading that the launch check takes (textsRun), one with its lines joined
// as a shell joins them among them. Of the call's own text read another way only the writes the first reading lacks are judged, so an everyday command
// is judged once; a write is the same one when its facts are (writeKey) and what its files hold is as well known. A script printed into a
// shell is judged whole, its commands behind those around it, so a file one of its writes names counts as written by the call.
function closureReadings(input, options = {}) {
  const { bashMayBePowershell, closingReferences } = options; const { text: written, beside } = ShellCall.from(input);
  const commands = closureCommands(input, options); const judged = commands.map((command, index) => ({ command, index, commands }));
  if (![written, ...beside].some(text => mentions(/gh/i, text))) return judged;
  const { powershell, uncertainShell, bashMayBePowershell: unsure } = scriptContext(input, { bashMayBePowershell });
  const shell = uncertainShell || unsure ? null : powershell ? 'powershell' : 'posix';
  // The guarded writes of a reading, by what tells two of them apart: those `wanted`.
  const writesOf = (list, wanted = () => true) => {
    const writes = new Map();
    for (const [index, command] of list.entries()) if (wanted(command) && (command.unreadableGh || guardedGh(ghCommand(command.words)))) {
      const { files = [], fields = [] } = command.unreadableGh ? {} : writeFacts(command, closingReferences);
      const named = [...files, ...fields.flatMap(field => /^(?:input=|[^=]+=@)(.+)$/s.exec(field)?.[1] ?? [])];
      const key = [writeKey(command, closingReferences), ...named.map(file => fileIsGenerated(file, command, list, index))].join(' ');
      writes.set(key, [...(writes.get(key) || []), { command, index, commands: list }]);
    }
    return writes;
  };
  // A write of a text as it stands is known only from the first reading of it as it stands, and one found by looking past a word from either.
  const asStands = command => !command.looksPast; const kinds = [[asStands, writesOf(commands, asStands)], [command => command.looksPast, writesOf(commands)]];
  const read = (text, how) => (text === written && !how.settled ? commands : executableCommands(text, 0, readingContext(shell, how)));
  for (const { commands: found, outer } of textsRun([written, ...beside].flatMap(text => (text ? [text, ...continuedReadings(text, shell).readings] : [])), shell, read, { waits: !shell && bashWaits(written), inBash: shell === 'posix' && !written.includes('<<') })) {
    if (found === commands) continue;
    if (!outer.length) { for (const [wanted, known] of kinds) for (const [key, writes] of writesOf(found, wanted)) if (writes.length > (known.get(key)?.length ?? 0)) judged.push(...writes); continue; }
    for (const writes of writesOf(found).values()) { const all = [...outer, ...found]; judged.push(...writes.map(({ command, index }) => ({ command, index: outer.length + index, commands: all }))); }
  }
  return judged;
}

// What decides a guarded write's closure effect: noun, verb, repository and target (the issue or
// PR number, or the API endpoint), the API method and the fields it sends, and the closing
// references, UAT line and body files of PR text. Two readings of the same text compare these.
function writeFacts(command, closingReferences) {
  const gh = ghCommand(command.words);
  let repository = gh.inherited || ''; const targets = []; let method = ''; const fields = []; const files = [];
  const valueOf = (word, i, short, long) => word === short || word === long ? [gh.rest[i + 1] ?? '', i + 1] : [word.startsWith('--') ? word.slice(long.length + 1) : word.slice(word[2] === '=' ? 3 : 2), i];
  for (let i = 0; i < gh.rest.length; i++) {
    const word = gh.rest[i]; let value;
    if (/^(?:-R|--repo)(?:$|=|(?<=^-R).)/.test(word)) [repository, i] = valueOf(word, i, '-R', '--repo');
    else if (gh.noun === 'api' && /^(?:-X|--method)(?:$|=|(?<=^-X).)/.test(word)) [method, i] = valueOf(word, i, '-X', '--method');
    else if (gh.noun === 'api' && /^(?:-[fF]|--(?:raw-)?field|--input)(?:$|=|(?<=^-[fF]).)/.test(word)) {
      const long = /^--(?:raw-field|field|input)/.exec(word)?.[0] || word.slice(0, 2);
      [value, i] = valueOf(word, i, word.slice(0, 2), long);
      fields.push(long === '--input' ? `input=${value}` : value);
    } else if (gh.noun === 'pr' && /^(?:-F|--body-file)(?:$|=|(?<=^-F).)/.test(word)) { [value, i] = valueOf(word, i, '-F', '--body-file'); files.push(value); }
    else if (gh.noun === 'api' ? /^(?:https:\/\/api\.github\.com\/)?\/?(?:repos\/|graphql$)/.test(word) : /^#?\d+$/.test(word)) targets.push(word.replace(/^#/, ''));
  }
  const references = text => {
    if (!closingReferences) return [];
    try { return [...new Set(closingReferences(text, 'x/x').map(ref => `${ref.repository}#${ref.number}`))].sort(); } catch { return ['unreadable']; }
  };
  // Without -R, a folder change or GH_REPO before the write decides the repository, so a reading
  // that moves the target names a different one than a reading that does not.
  if (!repository && command.movesTarget) repository = '(moved)';
  const facts = { noun: gh.noun, verb: gh.verb, repository: repository.toLowerCase(), target: targets[0] ?? null };
  if (gh.noun === 'api') {
    facts.method = (method || (fields.length ? 'POST' : 'GET')).toUpperCase();
    facts.fields = fields.map(field => {
      const [key, value = ''] = field.split(/=(.*)/s);
      if (key === 'input' || value.startsWith('@')) return field;
      if (key === 'state') return `state=${value.toLowerCase()}`;
      if (key === 'title' || key === 'body') return `${key}:${references(value).join(',')}`;
      if (key === 'query') return `query:${[...new Set(value.match(/\b(?:mutation|closeIssue|updateIssue|updatePullRequest|createPullRequest)\b/g) || [])].sort().join(',')}`;
      return key;
    }).sort();
  } else if (gh.noun === 'pr') {
    const text = gh.rest.join(' ');
    facts.references = references(text);
    facts.uat = /^[ \t]*UAT:[ \t]*(\S*)/m.exec(gh.rest.join('\n'))?.[1] ?? null;
    facts.files = files;
  }
  return facts;
}
function writeKey(command, closingReferences) {
  if (command.unreadableGh) return 'unreadable';
  if (ghCommand(command.words).variable) return 'variable';
  return JSON.stringify(writeFacts(command, closingReferences));
}

function ghCommand(words) {
  if (!/(?:^|[\\/])gh(?:\.exe)?$/i.test(words[0] || '')) return null;
  let i = 1; let inherited;
  const repo = () => {
    if (['-R','--repo'].includes(words[i])) { inherited = words[i + 1]; i += 2; return true; }
    if (/^(?:-R.+|--repo=)/.test(words[i] || '')) { inherited = words[i].startsWith('--') ? words[i].slice(7) : words[i].slice(2); i++; return true; }
    return false;
  };
  repo(); const noun = words[i++]; repo(); const verb = noun === 'api' ? null : words[i++];
  const loose = word => /^@|\$/.test(word || '');
  return { inherited, noun, verb, rest: words.slice(i), start: i, variable: loose(noun) || (noun === 'pr' || noun === 'issue') && loose(verb) };
}
function closureWriteCandidate(input, options = {}) {
  const tool = input?.tool_name || '';
  if (!ShellCall.isShellTool(tool)) return /(?:create|update|edit)_pull_request$|close_issue$/.test(tool) || /(?:issue_write|update_issue)$/.test(tool) && String(input?.tool_input?.state).toLowerCase() === 'closed' || GRAPHQL_OPERATION.test(tool);
  return closureReadings(input, options).some(({ command: { words, unreadableGh } }) => {
    if (unreadableGh) return true;
    const gh = ghCommand(words); if (!gh) return false;
    if (['--help','-h'].includes(gh.rest.at(-1)) && gh.rest.length === 1) return false;
    return guardedGh(gh);
  });
}

// ---- evidence store pushes ----------------------------------------------------------------------

// The refusal text for a raw git push to an evidence store this computer has bound. The attribution
// guard and the merge hold both show it, so an agent is pointed at the store command, never at a pull
// request.
const STORE_PUSH_MESSAGE = 'This is a raw git push to an evidence store this computer has bound. A push the owner wants by hand runs in their own terminal. Store work goes through the store command, which checks the store, scans what it commits for secrets and pushes only the bound branch (--repo-root can go when you run it from the governed repository; run toolkit governance status first if it reports a stale binding). Run this instead: node "<Toolkit folder>/repo/scripts/toolkit-store.cjs" save --store <store folder> --path <path in the store> --message <text> --repo-root <governed repository folder>';

// owner/name, lower case, from a github.com remote URL; null for anything else.
function githubSlug(url) {
  const match = /^(?:(?:https?|git):\/\/(?:[^@/\s]+@)?(?:www\.)?github\.com(?::\d+)?\/|(?:[^@/\s:]+@)?(?:ssh\.)?github\.com:(?!\d+\/)|ssh:\/\/(?:[^@/\s]+@)?(?:ssh\.)?github\.com(?::\d+)?\/)([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(String(url || '').trim());
  return match ? match[1].toLowerCase() : null;
}

module.exports = Object.freeze({ CMD_RUNS, DOCUMENT_READ, GUARDED_SCREEN: GUARDED, RUNNERS, WordsInOrder, bashWaits, braceBudget, commandWord, continuedReadings, lastPart, mentions, readingContext, runsProgram, spellingReadings, splitAsShell, textsRun, valueFollows, withoutSpellingMarks, STORE_PUSH_MESSAGE, githubSlug, SHELLS, SHELL_TOOL_NAMES, SHELL_TOOLS, UNREADABLE, ShellCall, MOVES_TARGET, GRAPHQL_OPERATION, connectorTarget, closureCommands, closureReadings, executableCommands, scriptCommands, scriptContext, wordText, stdinText, fileIsGenerated, ghCommand, inOrder, closureWriteCandidate, absoluteShellPath, argvText, assignVariable, assignmentOf, folderWord, plainGitLine, quoteWords, ranBefore, readGaveUp, runAt, settledReadings, shellCommands, shellOf, shellPath, shellReadings });
