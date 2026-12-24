'use strict';

// The scripts a command prints into a shell (`echo '...' | sh`), found in the commands the shared reader gives
// (toolkit-shell-call.cjs, which loads this and hands it on), and every reading of a call that the launch check and the closing
// check go through (textsRun). It only reads the words it is given, and never runs them.

const { settledReadings } = require('./toolkit-shell-layout.cjs');

// The last part of a program's path, in lower case.
const lastPart = word => String(word || '').split(/[\\/]/).pop().toLowerCase();
// A command word that runs its quoted arguments as a further command line (bash -c "...",
// pwsh -Command "...", eval "..."), which the checks read up to two levels deep.
const SHELLS = /(?:^|[\\/])(?:bash|sh|zsh|dash|ksh|pwsh|powershell|cmd|eval|invoke-expression|iex)(?:\.exe)?$/i;
// A shell that reads its script from what is piped to it: no script option and no file named. PowerShell's
// `-Command -` leaves the `-` alone, and Windows PowerShell's other options stand without its name.
// cmd and PowerShell told to read their input by its name read it too.
// The file of an input may be spelled in many ways (`/dev/fd//0`, `/proc/self/root/dev/stdin`), so what it starts with tells it.
const INPUT_FILE = /^\/(?:dev\/(?:stdin|fd\/)|proc\/)/;
const READS_STDIN = new RegExp(`^(?:-.*|\\+[A-Za-z]+)$|${INPUT_FILE.source}`);
// What names it to bash, after which every word is an argument of the script: -s, or the file of an input.
const SAYS_STDIN = new RegExp(`^-[A-Za-z]*s[A-Za-z]*$|${INPUT_FILE.source}`);
const POSIX_NAME = /^(?:bash|sh|zsh|dash|ksh)$/;
// The options of bash, and of PowerShell, whose value is the next word.
const POSIX_VALUE = /^(?:[-+][A-Za-z]*[oO]|--rcfile|--init-file)$/;
const POWERSHELL_VALUE = /^-(?:ep|ex(?:ec|ecutionpolicy)?|w(?:indowstyle)?|(?:in|out)putformat|version)$/i;
const CMD_OPTION = /^(?:\/{1,2}[a-z](?::[^\s/]*)?)+$/i;
// cmd runs a command and reads no input only with /c, /k or /r, glued behind other options or not; any other word it
// leaves alone (`cmd foo` reads its input).
const CMD_RUNS_SCRIPT = /^(?:\/{1,2}[a-z](?::[^\s/]*)?)*\/{1,2}[ckr]/i;
// What opens a redirection, and one whose file is the next word.
const REDIRECTION = /^(?:\d*|\{\w+\})(?:&?>|<)/; const TAKES_FILE = /^(?:\d*|\{\w+\})&?[<>]+&?$/;
// A redirection before a program is the same behind it (`>f sh -c "..."`), where every reader of its words looks past it. Says whether it moved one:
// a document's marker, a here-string of one plain word, which is no script, and a < PowerShell reads as no redirection stay.
function redirectsLast(command, raw, powershell) {
  const { words, offsets } = command; const from = words.findIndex(word => !/^[A-Za-z_]\w*=/.test(word)); let to = from;
  while (to >= 0 && to < words.length && REDIRECTION.test(words[to]) && !/^\d*<<(?!<)/.test(words[to]) && !(words[to] === '<<<' && /^\w+$/.test(words[to + 1])) && !(powershell && /^<+[^<'"\s]/.test(raw.slice(offsets[to], offsets[to] + 8))) && /[\d<>&{]/.test(raw[offsets[to]])) to += TAKES_FILE.test(words[to]) ? 2 : 1;
  const moved = to > from && to < words.length; if (moved) for (const key of ['words', 'offsets', 'expanding']) command[key] = [...command[key].slice(0, from), ...command[key].slice(to), ...command[key].slice(from, to)];
  return moved;
}
// PowerShell's own command for running a text, which bash has none of (`inBash`, below), and its options: a value is glued on behind a
// colon, or is the next word of one that takes any. Every other option is a switch, or none it has, and then it runs nothing.
const ONLY_POWERSHELL = /^(?:iex|invoke-expression)$/;
const OPTION = /^[-\u2013-\u2015]([A-Za-z]+)(?:(:)(.*))?$/s;
const TAKES_VALUE = ['erroraction', 'warningaction', 'informationaction', 'progressaction', 'errorvariable', 'warningvariable', 'informationvariable', 'outvariable', 'outbuffer', 'pipelinevariable'];
const TAKES_VALUE_SHORT = /^(?:ea|wa|infa|proga|ev|wv|iv|ov|ob|pv)$/;
// The words of the text that eval or iex runs, without the options before it. Bash's eval has none but --.
function expressionWords([program, ...words]) {
  const named = ONLY_POWERSHELL.test(lastPart(program).replace(/\.exe$/, ''));
  for (let at = 0; at < words.length; at += 1) {
    if (words[at] === '--') return words.slice(at + 1);
    const [, name = '', colon, glued = ''] = (named && OPTION.exec(words[at])) || []; const option = name.toLowerCase();
    if (!option) return words.slice(at);
    if ('command'.startsWith(option)) { if (glued) return [glued, ...words.slice(at + 1)]; } else if (colon ? !glued : TAKES_VALUE_SHORT.test(option) || TAKES_VALUE.some(one => one.startsWith(option))) at += 1;
  }
  return [];
}
function readsStdin(words) {
  const [shell = ''] = words;
  if (shell === '-' && words.length === 1) return true;
  // A dot or source given the input's name runs it, whatever stands before it (`. /dev/stdin`, `source -- /dev/stdin`).
  if (/^(?:\.|source)$/.test(shell)) return words.some(word => INPUT_FILE.test(word));
  if (!SHELLS.test(shell) && !shell.startsWith('-')) return false;
  const name = lastPart(shell).replace(/\.exe$/, '');
  if (ONLY_POWERSHELL.test(name)) return [words.slice(1), expressionWords(words)].some(said => said.every(word => READS_STDIN.test(word)));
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
function pipedScripts(commands, inBash = false) {
  const scripts = []; let printed = []; let given = [];
  // What each group is given ({ list, from }: what was printed to it, and the group whose input goes on to it), taken once; and
  // the group whose own input the pipeline under way hands on.
  const inputs = new Map(); let carried = null;
  const take = input => { for (let one = input; one && !one.taken; one = one.from) { one.taken = true; for (const script of one.list) scripts.push(script); } };
  for (const command of commands) {
    const { words, allWords = words, pipes, fed, aside } = command;
    const opens = allWords.at(-1) === '>';
    if (fed && !inputs.has(fed)) { inputs.set(fed, { list: printed, from: carried, taken: false }); printed = []; carried = null; }
    const input = inputs.get(fed);
    // Another reading of the command behind it (`aside`) is given what that one is, and takes none of what the pipeline hands on.
    if (aside) { if (readsStdin(words) && !(aside === 'options' && inBash && command.psLike === false)) { scripts.push(...printed); take(carried); take(input); } continue; }
    // A second program tee writes to (`tee >(cat) >(sh)`) is given what the first was.
    if (opens && !printed.length) printed = [...given];
    if (readsStdin(words) && !(inBash && command.psLike === false && ONLY_POWERSHELL.test(lastPart(words[0])))) { for (const script of printed) scripts.push(script); printed = []; take(carried); take(input); }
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
// The text watch hands to a shell again and again (`watch -n 5 'gh pr view 7'`): the launch check adds one that stands behind other programs.
const watched = commands => commands.filter(({ words }) => lastPart(words[0]) === 'watch').flatMap(({ words }) => words.slice(1).filter(word => /\s/.test(word)).slice(0, 1));

// Every text a shell runs of `texts`, each as written and as settledReadings settles it: those texts, and each script printed into a shell in
// them, read the same way again. The launch check and the closing check both take their readings from here, so neither passes a text
// for a reading the other one makes. Named failure: a close piped to a shell, or behind a quote only one shell sees, passed the
// closing check while a launch in the same place was refused.
// `read(text, { settled, waits, moves })` gives the commands of one reading, or null; `waits` says bash runs none of the call's own documents
// (bashWaits), which is said of no script in it, and `moves` that what runs the script changed folder first. Gives { text, commands, outer,
// scripts }: `outer` holds the commands around a printed script (none for the call's own text), and a check may add to `scripts` a text it
// finds one of the commands to run. `inBash` says bash runs the call's own text, so what that text pipes to iex runs nowhere: the closing check
// lets it pass, while the launch check refuses it all the same. What runs a printed script or a document is not told, so there iex counts for both.
const MOST_PRINTED_DEPTH = 4;
function* textsRun(texts, shell, read, { waits = false, inBash = false } = {}) {
  const queue = [...new Set(texts)].map(text => ({ text, depth: 0, outer: [], moves: false })); const seen = new Set();
  for (const { text, depth, outer, moves } of queue) {
    for (const settled of ['', ...settledReadings(text, shell)]) {
      const scripts = new Set(); const commands = read(text, { settled, waits: waits && depth === 0, moves });
      yield { text, commands, outer, scripts };
      if (depth === MOST_PRINTED_DEPTH) continue;
      // Built once for all the scripts of a reading, and for none where there is none, so many scripts cost no more than their length.
      let around = null;
      const moved = moves || (commands || []).some(command => command.movesTarget);
      for (const script of [...scripts, ...pipedScripts(commands || [], inBash && depth === 0), ...watched(commands || [])]) {
        const key = `${moved} ${script}`; if (seen.has(key)) continue;
        around ??= [...outer, ...(commands || [])];
        seen.add(key); queue.push({ text: script, depth: depth + 1, outer: around, moves: moved });
      }
    }
  }
}

module.exports = Object.freeze({ REDIRECTION, SHELLS, TAKES_FILE, expressionWords, lastPart, pipedScripts, readsStdin, redirectsLast, textsRun });
