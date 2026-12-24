'use strict';

// Whether a shell command starts a Claude or Codex session: the merge hold's launch rule (toolkit-merge-hold.cjs)
// refuses one whose text holds the letters merge. The hold hands in how it reads a command (HostLaunches); the text
// is only ever read, never run. What it does not read is in the hold's Not covered list.

const { CMD_RUNS, RUNNERS, SHELLS, settledReadings, spellingReadings, valueFollows } = require('./toolkit-shell-call.cjs');

// A coding-agent host program: a word whose last path part is exactly claude, claude-code or codex,
// with an optional @<version> and .exe, .cmd or .ps1 (C:/tools/codex.cmd, @openai/codex,
// @anthropic-ai/claude-code@latest). A word that only holds one of these names inside it, such as a
// session name (claude-code-desktop-controller-8), is not one. The word is read as written and as the shell
// spells it (c\laude, $'\x63laude'), but a variable's name ($claude) is no program.
const HOST_PROGRAM = /^(?:claude(?:-code)?|codex)$/i;
function hostProgram(word) {
  const given = String(word || '');
  return [given, ...(given.includes('\\') && !given.includes('$') ? spellingReadings(given) : [])]
    .some(one => HOST_PROGRAM.test(one.split(/[\\/]/).pop().replace(/@[^@]*$/, '').replace(/\.(?:exe|cmd|ps1)$/i, '')));
}
// Claude or Codex named as a word anywhere: what a text the readers cannot read in full is held for.
const HOST_NAMED = /\b(?:claude|codex)\b/i;
const ASSIGNS = /^[A-Za-z_][A-Za-z0-9_]*=/;
// The programs the launch rule reads past to the program they run, with their dash options. `source`
// and PowerShell's `.` run the file after them, and bash's coproc may give its program a name (`coproc C { claude; }`).
const LAUNCH_WRAPPER = /^(?:env|npx|bunx|pnpm|dlx|exec|nohup|start|coproc|source|\.)$/i;
// The words after which npm, yarn and bun run a program (`npm exec claude`); `npm start claude` gives a package's own
// script a word. yarn and bun also run one by its name alone, or after run (`yarn claude`, `bun run claude`).
const PACKAGE_RUNNER = /^(npm|yarn|bun)(?:\.(?:cmd|exe))?$/;
const PACKAGE_RUNS = /^(?:exec|x|dlx)$/;
// Their options whose value may be the next word.
const PACKAGE_VALUE = ['--cwd', '--prefix', '--workspace', '-C', '-w'];
// The package that npx, npm exec and yarn dlx fetch before they run a program (`yarn dlx -p x claude`): the value may be the
// next word, so the program may stand after it.
const PACKAGE_OPTION = /^(?:-p|--package)$/;
// The shared reader drops its own wrappers (sudo, timeout) at a command's start; behind another program they, and the rest of its
// RUNNERS, are read here, under any path.
const lastPart = word => String(word || '').split(/[\\/]/).pop().toLowerCase();
// What find runs on each file.
const FIND_RUNS = /^-(?:exec|ok)(?:dir)?$/;
// cmd's options for start, those with their value in the next word among them. Git Bash writes each with two slashes,
// since it turns a word that starts with one into a path.
// /d may hold its folder glued on, blanks and all (`/d"x y"` is one word, `/dx y`).
const START_OPTION = /^\/{1,2}(?:[a-z]+(?::.*)?|d.+)$/is;
const START_VALUE = /^\/{1,2}(?:d|node|affinity|machine)$/i;
// What stands in quotes where cmd looks for a window title or a program: after a start and its options, after that
// title, and after cmd's own /c. Read again as cmd's own words it has lost its quotes, so each is looked for in the
// text, in those places alone. A quote inside another shell's quotes is doubled or escaped ('' or `"), the first form here.
const OPTIONS = String.raw`(?:\s{1,16}(?:\/{1,2}(?:d|node|affinity|machine)\s{1,16}(?:[^\s"']{1,200}|"[^"\n]{0,200}")|\/{1,2}[a-z]{1,16}(?::[^\s"']{0,64})?)){0,8}`;
const QUOTED = String.raw`(?:["'\\${'`'}]{2,8}(?=[^\s"'\\${'`'}])([^"'\n${'`'}]{1,200}?)["'\\${'`'}]{1,8}(?=\s)|\\?"([^"\n]{0,200}?)\\?"|\\?'([^'\n]{0,200}?)\\?')`;
const CMD_QUOTED = new RegExp(String.raw`(?:\b(start)\b(?=${OPTIONS}\s{1,16}${QUOTED}(?:${OPTIONS}\s{1,16}${QUOTED})?)|(?<![\w/])\/{1,2}${CMD_RUNS}(?=\s{1,16}${QUOTED}))`, 'gi');
// The folder start's /d names, where it has a blank in it.
const START_FOLDER = /(?<![\w/])\/{1,2}d\s{1,16}\\?"([^"\s]{0,200}\s[^"\n]{0,200}?)\\?"/gi;
// The titles those may be (an empty one always), the host programs among them whose path has a blank in it, and the folders.
function quotedPieces(text) {
  const titles = new Set(['']); const hosts = new Set();
  for (const [, start, ...pieces] of text.matchAll(CMD_QUOTED)) {
    // Three forms of quoting for each place: a title, the program after it, and the one after /c.
    const [title, ...programs] = [0, 3, 6].map(from => pieces.slice(from, from + 3).find(piece => piece !== undefined));
    if (start) titles.add(title);
    for (const piece of [title, ...programs]) if (piece && /\s/.test(piece) && hostProgram(piece)) hosts.add(piece);
  }
  return { titles, hosts, folders: new Set([...text.matchAll(START_FOLDER)].map(([, folder]) => folder)) };
}
const MOST_QUOTED_WORDS = 16;
// Where the words from `from` read as one of `pieces` end, in every way they may.
function endsOf(words, from, pieces) {
  const ends = [];
  if (pieces.size) for (let end = Math.min(words.length, from + MOST_QUOTED_WORDS); end > from; end -= 1) if (pieces.has(words.slice(from, end).join(' '))) ends.push(end);
  return ends;
}
// Whether a command's words start a host: the program they run is one, past NAME=value assignments and the wrappers.
// What start takes before its program can be a guess (a title has no mark of its own), so every place the program may
// stand is looked at, each once; a host's own name is never stepped over, since PowerShell's start takes no title and
// bash hands start its words without their quotes. `scripts` gets each text watch hands to a shell.
function startsHost(words, { titles, hosts, folders }, scripts) {
  const places = [0]; const seen = new Set(); let found = false;
  while (places.length) {
    const at = places.pop(); const word = words[at];
    if (word === undefined || seen.has(at)) continue;
    seen.add(at);
    const name = lastPart(word);
    if (ASSIGNS.test(word) || (word.startsWith('-') && at > 0)) { places.push(at + 1); if (PACKAGE_OPTION.test(word)) places.push(at + 2); continue; }
    const wraps = LAUNCH_WRAPPER.test(word);
    if (!wraps && (hostProgram(word) || endsOf(words, at, hosts).length)) return true;
    if (name === 'find' && !found) { found = true; words.forEach((one, index) => { if (index > at && FIND_RUNS.test(one)) places.push(index + 1); }); }
    const packages = PACKAGE_RUNNER.exec(name)?.[1];
    const past = (from, valued = []) => { let next = from; while (words[next]?.startsWith('-')) next += valueFollows(valued, words[next]) ? 2 : 1; return next; };
    if (packages) {
      const first = past(at + 1);
      for (const next of PACKAGE_VALUE.includes(words[first - 1]) ? [first, past(first + 1)] : [first]) {
        if (PACKAGE_RUNS.test(words[next] || '')) places.push(next + 1);
        // run's own options (`bun run --bun claude`) stand before the program.
        else if (packages !== 'npm' && hostProgram(words[words[next] === 'run' ? past(next + 1) : next])) return true;
      }
    } else if (Object.hasOwn(RUNNERS, name) && !(name === 'command' && /^-[vV]$/.test(words[at + 1] || ''))) {
      // timeout's first word is how long it waits; `command -v claude` only says where claude is.
      const next = past(at + 1, RUNNERS[name]) + (name === 'timeout' ? 1 : 0);
      places.push(next);
      if (name === 'watch' && /\s/.test(words[next] || '')) scripts.add(words[next]);
    }
    if (!wraps) continue;
    places.push(at + 1);
    if (name === 'coproc') places.push(words[at + 1] === '{' ? at + 2 : words[at + 2] === '{' ? at + 3 : at + 1);
    if (name !== 'start') continue;
    const program = from => {
      let next = from;
      while (START_OPTION.test(words[next] || '') && !hostProgram(words[next])) {
        const valued = START_VALUE.test(words[next]);
        const folder = /\/d$/i.test(words[next]);
        // A value may be missing, and the program stand in its place.
        if (valued) places.push(folder ? next + 2 : next + 1);
        next = (folder && endsOf(words, next + 1, folders)[0]) || next + (valued ? 2 : 1);
      }
      places.push(next);
      return next;
    };
    const title = program(at + 1);
    if (!hostProgram(words[title])) for (const end of endsOf(words, title, titles)) program(end);
  }
  return false;
}
// A shell that reads its script from what is piped to it: no script option and no file named. PowerShell's
// `-Command -` leaves the `-` alone, and Windows PowerShell's other options stand without its name.
// cmd and PowerShell told to read their input by its name read it too.
const READS_STDIN = /^(?:-.*|\+[A-Za-z]+|\/dev\/(?:stdin|fd\/0)|\/proc\/self\/fd\/0)$/;
// What names it to bash, after which every word is an argument of the script: -s, or its file.
const SAYS_STDIN = /^(?:-[A-Za-z]*s[A-Za-z]*|\/dev\/(?:stdin|fd\/0)|\/proc\/self\/fd\/0)$/;
const POSIX_NAME = /^(?:bash|sh|zsh|dash|ksh)$/;
// The options of bash, and of PowerShell, whose value is the next word.
const POSIX_VALUE = /^(?:[-+][A-Za-z]*[oO]|--rcfile|--init-file)$/;
const POWERSHELL_VALUE = /^-(?:ep|ex(?:ec|ecutionpolicy)?|w(?:indowstyle)?|(?:in|out)putformat|version)$/i;
const CMD_OPTION = /^(?:\/{1,2}[a-z](?::[^\s/]*)?)+$/i;
// cmd runs a command and reads no input only with /c, /k or /r, glued behind other options or not; any other word it
// leaves alone (`cmd foo` reads its input).
const CMD_RUNS_SCRIPT = /^(?:\/{1,2}[a-z](?::[^\s/]*)?)*\/{1,2}[ckr]/i;
function readsStdin(words) {
  const [shell = ''] = words;
  if (shell === '-' && words.length === 1) return true;
  // A dot or source given the input's name runs it (`. /dev/stdin`).
  if (/^(?:\.|source)$/.test(shell)) return SAYS_STDIN.test(words[1] || '') && !words[1].startsWith('-');
  if (!SHELLS.test(shell) && !shell.startsWith('-')) return false;
  const name = lastPart(shell).replace(/\.exe$/, '');
  if (name === 'cmd' && !words.slice(1).some(word => CMD_RUNS_SCRIPT.test(word))) return true;
  const posix = POSIX_NAME.test(name);
  for (let at = shell.startsWith('-') ? 0 : 1; at < words.length; at += 1) {
    if (posix && SAYS_STDIN.test(words[at])) return true;
    if ((posix ? POSIX_VALUE : POWERSHELL_VALUE).test(words[at])) at += 1;
    else if (!READS_STDIN.test(words[at]) && !(name === 'cmd' && CMD_OPTION.test(words[at]))) return false;
  }
  return true;
}
const PRINTS_WORDS = /^(?:echo|printf|write-output|write-host)$/i;
// The scripts a command prints into a shell (`echo 'claude -p x' | bash`), past the programs between them, one a
// program writes to (`tee >(bash)`) among them: each printed word, since printf's first is its format, and all of
// them joined, with written line breaks as such.
// A group behind a | reads what was printed to it wherever in the group its shell stands (`echo '...' | (true; sh)`), as the
// program a variable names (`while read -r l; do $l; done`) or as that variable's own text (`sh -c "$l"`) too. In PowerShell a
// variable runs only when it is called, by & or a dot (`% { & $_ }`) or as a shell's text (`iex $_`): alone it is printed.
const RUNS_VARIABLE = /^"?\$(?:\w|\{\w)/;
function runsVariable({ words: [first = '', second = ''], powershell, psLike, called, fed }) {
  if (psLike && (first === '.' ? RUNS_VARIABLE.test(second) : first.startsWith('.') && RUNS_VARIABLE.test(first.slice(1)))) return true;
  return RUNS_VARIABLE.test(first) && (called || !(powershell || fed?.loop));
}
function pipedScripts(commands) {
  const scripts = []; let printed = []; let given = [];
  // What each group is given ({ list, from }: what was printed to it, and the group whose input goes on to it), taken once; and
  // the group whose own input the pipeline under way hands on.
  const inputs = new Map(); let carried = null;
  const take = input => { for (let one = input; one && !one.taken; one = one.from) { one.taken = true; for (const script of one.list) scripts.push(script); } };
  for (const command of commands) {
    const { words, allWords = words, pipes, fed } = command;
    const opens = allWords.at(-1) === '>';
    if (fed && !inputs.has(fed)) { inputs.set(fed, { list: printed, from: carried, taken: false }); printed = []; carried = null; }
    const input = inputs.get(fed);
    // A second program tee writes to (`tee >(cat) >(sh)`) is given what the first was.
    if (opens && !printed.length) printed = [...given];
    if (readsStdin(words)) { for (const script of printed) scripts.push(script); printed = []; take(carried); take(input); }
    else if (input && runsVariable(command)) take(input);
    if (opens) given = [...printed];
    if (!pipes && !opens) { printed = []; carried = null; continue; }
    if (input) carried = input;
    // A value alone is printed, and so is each of a PowerShell list ('a', 'b').
    const said = PRINTS_WORDS.test(words[0] || '') ? words.slice(1) : words.slice(0, -1).every(word => word.endsWith(',')) ? words.flatMap(word => [word, ...word.split(',')]) : [];
    printed.push(...new Set([...said, said.join(' ')].filter(Boolean).map(script => script.replace(/\\[nr]/g, '\n'))));
  }
  return scripts;
}
// A command's text, read on the commands the hold's shell reader finds in it:
//   - commandsOf(text, shell, unread, settled, waits): those commands, or null; unread.cut is set when part of the text is left unread,
//     and `settled` is one further way to settle the text before it is read (settledReadings), or nothing;
//     `waits` says bash runs none of the call's documents (bashWaits on the call's own text, whichever copy of it this is);
//   - segmentOf(command): its leading assignments and program words, wrappers dropped;
//   - spelledOut(text): the text as written and with the shell's quote and escape marks dropped.
class HostLaunches {
  constructor({ commandsOf, segmentOf, spelledOut }) { Object.assign(this, { commandsOf, segmentOf, spelledOut }); }

  // The commands of the text as written, and those of each settled reading, read when first asked for.
  read(text, shell, waits = false) {
    const unread = { cut: false }; let settled;
    const shared = this.commandsOf(text, shell, unread, '', waits);
    return { shared, get cut() { return unread.cut; }, settled: () => (settled ??= settledReadings(text, shell).map(one => this.commandsOf(text, shell, unread, one, waits))) };
  }

  // The reader's commands (`read`) keep a quoted NAME=value whole and a heredoc body as data, so a host name in a
  // value, a path argument, a heredoc or a session name starts nothing. The commands it did read always decide; when
  // it could not read the whole text (nested too deeply, or not at all), the text also counts as a launch when it
  // names claude or codex as a word, as written or spelled out (cl"aude"). A $ before a quote is bash's ('claude' and
  // $'claude' are one word), so a text with one is read without it too.
  // The readings of one text give the same inner texts again, so each is read once at its depth (`seen`).
  // Gives 'document' for a launch in a document's text, true for any other, else false.
  starts(text, shell, read = this.read(text, shell), depth = 0, seen = new Set()) {
    const pieces = quotedPieces(text); const scripts = new Set(/\$['"]/.test(text) ? [text.replace(/\$(?=['"])/g, '')] : []);
    for (const commands of [read.shared, ...read.settled()]) {
      const started = (commands || []).find(command => startsHost(this.segmentOf(command), pieces, scripts) || startsHost(command.words, pieces, scripts));
      if (started) return started.document ? 'document' : true;
      if ((commands === null || read.cut) && this.spelledOut(text).some(reading => HOST_NAMED.test(reading))) return true;
      for (const script of pipedScripts(commands || [])) scripts.add(script);
    }
    if (depth > 3) return false;
    for (const one of scripts) { const key = `${depth} ${one}`; if (seen.has(key)) continue; seen.add(key); const started = this.starts(one, shell, undefined, depth + 1, seen); if (started) return started; }
    return false;
  }
}

module.exports = { HOST_NAMED, HostLaunches, hostProgram };
