'use strict';

// The scripts a command prints into a shell (`echo '...' | sh`), found in the commands the shared reader gives
// (toolkit-shell-call.cjs, which loads this and hands it on), and every reading of a call that the launch check and the closing
// check go through (textsRun). It only reads the words it is given, and never runs them.

const path = require('node:path');
const { settledReadings } = require('./toolkit-shell-layout.cjs');

// The last part of a program's path, in lower case.
const lastPart = word => String(word || '').split(/[\\/]/).pop().toLowerCase();
// A command word that runs its quoted arguments as a further command line (bash -c "...",
// pwsh -Command "...", eval "..."), which the checks read up to two levels deep.
const SHELLS = /(?:^|[\\/])(?:r?bash|sh|zsh|d?ash|ksh|fish|pwsh|powershell|cmd|eval|invoke-expression|iex)(?:\.exe)?$/i;
// A shell that reads its script from what is piped to it: no script option and no file named. PowerShell's
// `-Command -` leaves the `-` alone, and Windows PowerShell's other options stand without its name.
// cmd and PowerShell told to read their input by its name read it too.
// The file of an input may be spelled in many ways (`/dev/fd//0`, `/proc/self/root/dev/stdin`, `/dev/std?n`, `../dev/stdin`), so what it starts
// with, or its last name, tells it, as written and with its path tidied once (`/dev/../dev/fd/0`).
const INPUT_FILE = /^\/(?:dev\/(?:stdin|fd\/|.*[?*[])|proc\/)|(?:^|\/)stdin$/;
const inputFile = word => INPUT_FILE.test(word) || (word.includes('/') && INPUT_FILE.test(path.posix.normalize(word)));
// A place whose text nobody can read before the call runs, behind a redirection's sign or an option's too: a numbered input, a link or a
// wildcard under /dev or /proc, or a path that steps up from a top folder. A relative one is read from `base`, the folder a move wrote out. The
// input itself (inputFile reads it), and every other device or fact of the computer, is none.
const UNREAD_PLACE = /^\/(?:dev\/(?:fd(?:\/|$)|[^/]*[*?[{$`])|proc\/(?:.*\/)?(?:fd|cwd|root|exe)(?:\/|$))/i;
const KNOWN_PLACE = /^\/dev\/fd\/{1,2}[01]$/;
function unreadPlace(word, base = '') {
  if (!base && !word.includes('/')) return false; // most words, told at once
  const given = word.replace(/[\\"']/g, '').replace(/^(?:\d*&?[<>]+|-[\w-]*=|\w+=|-[A-Za-z](?=\/))/, '');
  if (!given || /\s/.test(given)) return false;
  // Steps up from a folder nobody wrote out may end at the top.
  if (!base && /^(?:\.\.\/)+(?:dev\/(?:std|fd)|proc\/)/i.test(given) && /^(?:\.\.\/){3}|\/(?:fd|std\w*)\b/.test(given)) return true;
  const file = given.startsWith('/') || !base ? given : `${base}/${given}`;
  if (!file.startsWith('/')) return false;
  let deep = 0;
  for (const step of file.split('/')) { if (step === '..') { deep -= 1; if (deep <= 0) return true; } else if (step && step !== '.') deep += 1; }
  return /dev|proc/i.test(file) && UNREAD_PLACE.test(path.posix.normalize(file)) && !KNOWN_PLACE.test(file);
}
// Whether a place gives input under any name, the plain ones too: for where a place stands that is no plain argument.
const givesInput = word => word.includes('/') && (unreadPlace(word) || /^\/dev\/(?:std(?:in)?|fd(?:\/0)?\/?)$/i.test(path.posix.normalize(word)));
const readsInput = word => /^(?:-.*|\+[A-Za-z]+)$/.test(word) || inputFile(word);
// What names it to bash, after which every word is an argument of the script: -s, or the file of an input.
const saysInput = word => /^-[A-Za-z]*s[A-Za-z]*$/.test(word) || inputFile(word);
const POSIX_NAME = /^(?:r?bash|sh|zsh|d?ash|ksh|fish)$/;
// The options of bash, and of PowerShell, whose value is the next word.
const POSIX_VALUE = /^(?:[-+][A-Za-z]*[oO]|--rcfile|--init-file)$/;
const POWERSHELL_VALUE = /^-(?:ep|ex(?:ec|ecutionpolicy)?|w(?:indowstyle)?|(?:in|out)putformat|version)$/i;
const CMD_OPTION = /^(?:\/{1,2}[a-z](?::[^\s/]*)?)+$/i;
// cmd runs a command and reads no input only with /c, /k or /r, glued behind other options or not; any other word it
// leaves alone (`cmd foo` reads its input).
const CMD_RUNS_SCRIPT = /^(?:\/{1,2}[a-z](?::[^\s/]*)?)*\/{1,2}[ckr]/i;
// What opens a redirection, and one whose file is the next word.
const REDIRECTION = /^(?:\d*|\*|\{\w+\})(?:&?>|<)/; const TAKES_FILE = /^(?:\d*|\*|\{\w+\})&?[<>]+&?$/;
// A redirection is the same wherever it stands among a command's words (`>f sh -c "..."`, `! <<A sh -c "..."`, `nohup >f sh -c "..."`), so all
// of them are put last, where every reader of the words looks past them. Says whether that moved one: a document's place counts as one, and a <
// PowerShell reads as no redirection stays. A > with nothing behind it, which opens a group (`tee >(sh)`), is still the last word. In a text read
// as it stands (`asStands`), only those before the program are, but for a document, a here-string of one plain word, which is no script, and a *>.
const HEREDOC = /^__heredoc_\d+__$/;
function redirectsLast(command, raw, powershell, asStands) {
  const { words, offsets } = command; const own = []; const redirects = []; let leads = true;
  for (let at = 0; at < words.length; at += 1) {
    const place = HEREDOC.test(words[at]);
    leads &&= !asStands || !(place || /^(?:\*|\d*<<(?!<))/.test(words[at]) || (words[at] === '<<<' && /^\w+$/.test(words[at + 1])) || !(REDIRECTION.test(words[at]) || /^[A-Za-z_]\w*=/.test(words[at])));
    if (!leads || !place && !(REDIRECTION.test(words[at]) && !(powershell && /^<+[^<'"\s]/.test(raw.slice(offsets[at], offsets[at] + 8))) && /[\d*<>&{]/.test(raw[offsets[at]]))) { own.push(at); continue; }
    redirects.push(at); if (!place && TAKES_FILE.test(words[at]) && at + 1 < words.length) redirects.push(at += 1);
  }
  const order = [...own, ...redirects]; const moved = own.length > 0 && order.some((from, at) => from !== at);
  if (moved) for (const key of ['words', 'offsets', 'expanding']) { const all = command[key]; command[key] = order.map(at => all[at]); }
  return moved;
}
// Whether the word of a command at `at` opens a redirection, written as one in `raw`, and the files that a command's redirections write to.
const redirects = ({ words, offsets }, at, raw) => REDIRECTION.test(words[at]) && /[\d*<>&{]/.test(raw[offsets[at]]);
const WRITES = /^(?:\d*|\*|\{\w+\})&?<?>>?[&|]?(.*)$/s;
const writtenFiles = (command, raw) => command.words.flatMap((word, at) => { const [, file] = (redirects(command, at, raw) && WRITES.exec(word)) || []; return file === undefined ? [] : [file || command.words[at + 1] || '']; });
// Whether a shell around a command writes to a file that `names` finds: `into` holds the files of each such shell, one list that all its commands
// share. A list is asked once, so many commands beside many files cost no more than their length.
const writesInto = names => { const asked = new Set(); return ({ into = [] }) => into.some(files => !asked.has(files) && Boolean(asked.add(files)) && files.some(names)); };
// The words of a command, the last of `command`, without its redirections, which are written as such in `raw`.
function withoutRedirects(command, words, raw) {
  const lead = command.words.length - words.length; let file = false;
  return words.filter((word, at) => {
    if (file) { file = false; return false; }
    const opens = redirects(command, lead + at, raw);
    file = opens && TAKES_FILE.test(word); return !opens;
  });
}
// The texts here-strings give a command's input (`cat <<< '...'`), of which bash takes the last. PowerShell has none.
function givenTexts({ words, offsets }, raw, powershell) {
  return powershell ? [] : words.flatMap((word, at) => (/^0?<<</.test(word) && /[0<]/.test(raw[offsets[at]]) ? [word.replace(/^0?<<</, '') || words[at + 1] || ''] : []));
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
function readsStdin([given = '', ...rest]) {
  // Bash drops a backslash before a letter or a dot (`\. /dev/stdin`, `so\urce`).
  const dropped = given.replace(/\\/g, ''); const shell = /^(?:\.|source)$/.test(dropped) ? dropped : given; const words = [shell, ...rest];
  if (shell === '-' && words.length === 1) return true;
  // A dot or source given the input's name runs it, whatever stands before it (`. /dev/stdin`, `source -- /dev/stdin`).
  if (/^(?:\.|source)$/.test(shell)) return words.some(inputFile);
  if (!SHELLS.test(shell) && !shell.startsWith('-')) return false;
  const name = lastPart(shell).replace(/\.exe$/, '');
  if (ONLY_POWERSHELL.test(name)) return [words.slice(1), expressionWords(words)].some(said => said.every(readsInput));
  if (name === 'cmd' && !words.slice(1).some(word => CMD_RUNS_SCRIPT.test(word))) return true;
  const posix = POSIX_NAME.test(name);
  for (let at = shell.startsWith('-') ? 0 : 1; at < words.length; at += 1) {
    if (posix && saysInput(words[at])) return true;
    if ((posix ? POSIX_VALUE : POWERSHELL_VALUE).test(words[at])) at += 1;
    else if (!readsInput(words[at]) && !(name === 'cmd' && CMD_OPTION.test(words[at]))) return false;
  }
  return true;
}
const PRINTS_WORDS = /^(?:echo|printf|write-output|write-host)$/i;
// The scripts a command prints into a shell (`echo 'claude -p x' | bash`), past the programs between them, one a
// program writes to (`tee >(bash)`) among them: each printed word, since printf's first is its format, and all of
// them joined, with written line breaks as such.
// A group behind a |, or in a `>( )`, reads what was printed to it wherever in the group its shell stands (`echo '...' | (true; sh)`, `| tee >(true; sh)`), as the
// program a variable names (`while read -r l; do $l; done`) or as that variable's own text (`sh -c "$l"`) too. In PowerShell a
// variable runs only when it is called, by & or a dot (`% { & $_ }`) or as a shell's text (`iex $_`): alone it is printed.
const RUNS_VARIABLE = /^"?\$(?:\w|\{\w|$)/;
const OPENS_LOOP = /^(?:while|until|do)$/;
function runsVariable({ words: [first = '', second = ''], powershell, psLike, called, fed }) {
  if (psLike && (first === '.' ? RUNS_VARIABLE.test(second) : first.startsWith('.') && RUNS_VARIABLE.test(first.slice(1)))) return true;
  return RUNS_VARIABLE.test(first) && (called || !(powershell || fed?.loop));
}
// A text on its way to a shell ({ said, from }: what was printed, and what goes on with it), or null for none. Each is shared by all that are
// given it, never copied, and taken once, so many groups and programs that hand it on cost no more than their length.
const flow = (said, ...from) => { const given = [...new Set(from.filter(Boolean))]; return said.length || given.length > 1 ? { said, from: given, taken: false } : given[0] || null; };
function pipedScripts(commands, inBash = false) {
  // What was printed into the pipeline under way and the input of its groups that it hands on, both again as the last program written to was given
  // them, and what each group is given.
  const scripts = []; let loops = false; let runsFed = false; let printed = null; let carried = null; let given = null; let handed = null; const inputs = new Map();
  const take = (...from) => { for (const left = from; left.length;) { const one = left.pop(); if (!one || one.taken) continue; one.taken = true; left.push(...one.from); for (const script of one.said) scripts.push(script); } };
  // A program that a variable names is run anew for each line the loop reads, so each line is read as a text of its own as well.
  const takeLines = from => { const first = scripts.length; take(from); for (const script of scripts.slice(first)) if (script.includes('\n')) for (const line of new Set(script.split('\n'))) if (line.trim()) scripts.push(line); };
  for (const command of commands) {
    const { words, allWords = words, pipes, fed, aside } = command; loops ||= (command.sourceWords || words).some(word => OPENS_LOOP.test(word));
    const opens = command.opens || allWords.at(-1) === '>';
    // Another reading of the command behind it (`aside`) is given what that one is, and leaves it all of that: no group in it takes any. Named
    // failure: `echo '...' | env -S "bash -c 'tee >(cat > log) | bash'"` passed, since a `>( )` of the first reading had taken what was printed.
    if (aside) { if (readsStdin(words) && !(aside === 'options' && inBash && command.psLike === false)) take(inputs.get(fed), carried, printed); continue; }
    // A group is given what was printed before any that stands in it (`after`), so the others in it are given that too. Named failure:
    // `echo '...' | if sh -c 'ls'; then sh; fi` passed, since the script of the condition had taken what the whole `if` is given.
    const unread = []; for (let one = fed; one && !inputs.has(one); one = one.after) unread.push(one);
    for (const one of unread.reverse()) { inputs.set(one, flow([], printed, carried, inputs.get(one.after))); printed = null; carried = null; }
    const input = inputs.get(fed);
    // A second program tee writes to (`tee >(cat) >(sh)`) is given what the first was, a group's input too. Named failure: what was piped to
    // `env -S 'tee f' >(cat) >(sh)` is the input of what env splits, and only the first program was given that.
    if (opens && !printed) { printed = given; carried = flow([], carried, handed); }
    if (command.runsGiven || readsStdin(words) && !(inBash && command.psLike === false && ONLY_POWERSHELL.test(lastPart(words[0])))) { take(input, carried, printed); printed = null; }
    else if (runsVariable(command)) { runsFed ||= loops; if (input) takeLines(input); }
    if (opens) { given = printed; handed = flow([], input, carried); }
    if (!pipes && !opens) { printed = null; carried = null; continue; }
    carried = flow([], carried, input);
    // A value alone is printed, and so is each of a PowerShell list ('a', 'b').
    const said = PRINTS_WORDS.test(words[0] || '') ? words.slice(1) : words.slice(0, -1).every(word => word.endsWith(',')) ? words.flatMap(word => [word, ...word.split(',')]) : [];
    printed = flow([...new Set([...said, said.join(' ')].filter(Boolean).map(script => script.replace(/\\[nr]/g, '\n')))], printed);
    // What a here-string behind `done`, or what closes a group around the loop, gives it stands behind the loop's own commands.
    if (command.feedsLoop && runsFed) takeLines(printed);
  }
  return scripts;
}

// The texts that here-strings give an input with a number of its own (`exec 3<<< '...'`), where a command of the text reads such an input.
function numberedScripts(commands) {
  const all = commands.map(({ words, allWords = words }) => allWords);
  const texts = all.flatMap(words => words.flatMap((word, at) => (/^\d+<<</.test(word) ? [word.replace(/^\d+<<</, '') || words[at + 1] || ''] : [])));
  return texts.length && all.some(words => words.some(word => /\/fd\/|^\d*<&\d/.test(word))) ? texts : [];
}

// The commands of a text read before, in groups of their own (`fed`): the same text run a second time is given an input of its own. Named failure:
// `sh -c 'cat | (ls; sh)'; echo '...' | sh -c 'cat | (ls; sh)'` passed, since the second group was taken for the first. Those that stand in no
// other group of the text stand in `around`, the group the text itself runs in.
function ownGroups(commands, around) {
  const own = new Map(); for (const { fed } of commands) for (let one = fed; one && !own.has(one); one = one.after) own.set(one, { ...one });
  for (const one of own.values()) one.after = own.get(one.after) || around;
  return commands.map(one => (one.fed ? { ...one, fed: own.get(one.fed) } : one));
}

// The text watch hands to a shell again and again (`watch -n 5 'gh pr view 7'`): the launch check adds one that stands behind other programs.
const watched = commands => commands.filter(({ words }) => lastPart(words[0]) === 'watch').flatMap(({ words }) => words.slice(1).filter(word => /\s/.test(word)).slice(0, 1));

// The commands a text runs in their order, then by themselves those found in the words of a shell whose script is read already (`besideScript`):
// they may run too, but not between the others, whose folder, files and pipes they leave alone.
const inOrder = commands => [commands.filter(one => !one.besideScript), commands.filter(one => one.besideScript)];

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
      for (const [at, own] of inOrder(commands || []).entries()) {
        const moved = moves || own.some(command => command.movesTarget);
        for (const script of [...(at ? [] : scripts), ...pipedScripts(own, inBash && depth === 0), ...numberedScripts(own), ...watched(own)]) {
          const key = `${moved} ${script}`; if (seen.has(key)) continue;
          around ??= [...outer, ...(commands || [])];
          seen.add(key); queue.push({ text: script, depth: depth + 1, outer: around, moves: moved });
        }
      }
    }
  }
}

module.exports = Object.freeze({ REDIRECTION, SHELLS, TAKES_FILE, expressionWords, givenTexts, givesInput, inOrder, lastPart, ownGroups, pipedScripts, readsStdin, redirectsLast, textsRun, unreadPlace, withoutRedirects, writesInto, writtenFiles });
