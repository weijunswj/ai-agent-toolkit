'use strict';

// The texts of a call that a shell may be given (HandedTexts), found in the commands the shared reader gives
// (toolkit-shell-call.cjs, which loads this and hands it on), and every reading of a call that the launch check and the closing
// check go through (textsRun). It only reads the words it is given, and never runs them.

const path = require('node:path');
const { settledReadings } = require('./toolkit-shell-layout.cjs');
const { RUNNERS, valueFollows } = require('./toolkit-shell-wrappers.cjs');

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
const POSIX_NAME = /^(?:r?bash|sh|zsh|d?ash|ksh|fish)$/; const POWERSHELL = /^(?:pwsh|powershell)$/;
// How readsStdin (below) tells an option's value and cmd's options. It stands apart from shellParts on purpose: where one of the two misreads a word, the
// other still holds the line, so a wrong word costs a check too many and frees no text.
const ASKED = { posix: /^(?:[-+][A-Za-z]*[oO]|--rcfile|--init-file)$/, other: /^-(?:ep|ex(?:ec|ecutionpolicy)?|w(?:indowstyle)?|(?:in|out)putformat|version)$/i, cmd: /^(?:\/{1,2}[a-z](?::[^\s/]*)?)+$/i, script: /^(?:\/{1,2}[a-z](?::[^\s/]*)?)*\/{1,2}[ckr]/i };
// What stands where among the words of a shell, for every reader of them: its kind, the option whose value is its script, that script (the word behind
// the option, or behind a POSIX shell's further options), what is glued to the option, and the first word that is no option, no option's value and no
// redirection: its script's file, or a - for its input. -1 stands for none. cmd runs a command and reads no input only with /c, /k or /r, glued
// behind other options or not; any other word it leaves alone (`cmd foo` reads its input). PowerShell knows an option by the start of its name, each
// from as many letters as stand here on, behind one sign or two. Named failure: six places that decided this differed, and each such word let a text go.
const TAKES = { outputformat: 1, inputformat: 3, executionpolicy: 2, windowstyle: 1, workingdirectory: 2, configurationname: 6, configurationfile: 6, custompipename: 3, settingsfile: 8, version: 1, psconsolefile: 2, encodedarguments: 8 };
const POWERSHELL_VALUE = new Set(['of', 'if', 'ep', 'ea', 'wd', ...Object.entries(TAKES).flatMap(([name, least]) => [...name].map((_, at) => name.slice(0, at + 1)).slice(least - 1))]);
const SCRIPT_OF = { posix: /^-[A-Za-z]*c[A-Za-z]*()$/, powershell: /^(?:--?|\/{1,2})(?:c|co|com|comm|comma|comman|command|cwa|commandwithargs)(?::(.*))?$/is, cmd: /^(?:\/{1,2}[a-z](?::[^\s/]*)?)*\/{1,2}[ckr](.*)$/is };
const shellKind = name => (POSIX_NAME.test(name) ? 'posix' : POWERSHELL.test(name) ? 'powershell' : name === 'cmd' ? 'cmd' : 'expression');
// Whether cmd is handed that option and then runs its script and no more. What cmd is handed of such a word differs by the shell in front, as runs in each
// of them showed; where it is no option, cmd opens and runs its input. Named failure: cmd was taken to run its script wherever one stood there.
const cmdRuns = (word, powershell) => { const own = word.slice(0, word.length - SCRIPT_OF.cmd.exec(word)[1].length); return !/k$/i.test(own) && (powershell ? !/\/\/.$/.test(own) : /^\/\/[^/]*$/.test(word) || /^\/\/.*[^/]\/.$/.test(own)); };
const takesValue = (kind, word = '') => (kind === 'posix' ? /^(?:[-+][A-Za-z]*[oO]|--rcfile|--init-file)$/.test(word) : kind === 'powershell' && POWERSHELL_VALUE.has(/^(?:--?|\/{1,2})([a-z]+)$/i.exec(word)?.[1].toLowerCase()));
function shellParts(words) {
  const kind = shellKind(programOf(words[0])); const option = words.findIndex((word, at) => at > 0 && Boolean(SCRIPT_OF[kind]?.test(word)));
  const isOption = word => /^(?:-.|\+|\\?;$)/.test(word) || (kind === 'powershell' && /^\/{1,2}[a-z]+(?::.*)?$/is.test(word));
  const file = kind === 'cmd' ? -1 : words.findIndex((word, at) => at > 0 && isPlain(word, at, words) && !isOption(word) && !HEREDOC.test(word) && !takesValue(kind, words[at - 1]));
  let script = option < 0 ? -1 : option + (takesValue(kind, words[option]) ? 2 : 1); if (kind === 'posix' && option > 0) while (/^[-+]/.test(words[script] || '')) script += takesValue(kind, words[script]) ? 2 : 1;
  return { kind, option, script, glued: (option > 0 && SCRIPT_OF[kind].exec(words[option])[1]) || '', file, first: option > 0 && !(file > 0 && file < option) }; // `first`: the script option stands before any file
}
// What opens a redirection, and one whose file is the next word.
const REDIRECTION = /^(?:\d*|\*|\{\w+\})(?:&?>|<)/; const TAKES_FILE = /^(?:\d*|\*|\{\w+\})&?[<>]+&?$/;
// A redirection is the same wherever it stands among a command's words (`>f sh -c "..."`, `! <<A sh -c "..."`, `nohup >f sh -c "..."`), so all
// of them are put last, where every reader of the words looks past them. Says whether that moved one: a document's place counts as one, and a <
// PowerShell reads as no redirection stays. A > with nothing behind it, which opens a group (`tee >(sh)`), is still the last word. In a text read
// as it stands (`asStands`), only those before the program are, but for a document, a here-string of one plain word, which is no script, and a *>.
const HEREDOC = /^__heredoc_\d+__$/; const BLOCK = /^\{(?!\})|^__inert_block__$/; // a block of PowerShell, as bash splits it and as PowerShell does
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
    file = opens && TAKES_FILE.test(word); return !opens && !HEREDOC.test(word);
  });
}
// PowerShell's own command for running a text, which bash has none of (`inBash`, below), and its options: a value is glued on behind a
// colon, or is the next word of one that takes any. Every other option is a switch, or none it has, and then it runs nothing.
const ONLY_POWERSHELL = /^(?:iex|invoke-expression)$/;
const MAKES_SCRIPT = /scriptblock\]::create$|(?:invokescript|newscriptblock)$/i; // and what makes a script of a text there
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
  // Asked a third time as if each option of iex but its command took a value, so a value taken for a text hides no input.
  if (ONLY_POWERSHELL.test(name)) return [words.slice(1), expressionWords(words), words.slice(1).filter((_, at, all) => !/^-(?![-c])/i.test(all[at - 1] || ''))].some(said => said.every(readsInput));
  if (name === 'cmd' && !words.slice(1).some(word => ASKED.script.test(word))) return true;
  const posix = POSIX_NAME.test(name);
  for (let at = shell.startsWith('-') ? 0 : 1; at < words.length; at += 1) {
    if (posix && saysInput(words[at])) return true;
    if ((posix ? ASKED.posix : ASKED.other).test(words[at])) at += 1;
    else if (!readsInput(words[at]) && !(name === 'cmd' && ASKED.cmd.test(words[at]))) return false;
  }
  return true;
}
const MOST_TEXT = 4; const LEAST_TEXT = 1024 * 1024; // each text a shell may be given is read as a script, so a limit keeps that in time
const TEXT_LIMIT = 'Toolkit ran out of time for this command, so it was refused: it holds more text that a shell in it may be given than can be read in one go. Save the text to a file in a call of its own, or split the command.';
class TextBudget {
  #left;
  constructor(texts) { this.#left = LEAST_TEXT + MOST_TEXT * texts.reduce((sum, text) => sum + text.length, 0); }
  spend(length) { if ((this.#left -= length) < 0) throw Object.assign(new Error(TEXT_LIMIT), { code: 'SHELL_TEXT_LIMIT', complete: true }); }
}
// A coding agent's own program, as a whole word and named anywhere in a text, which a text that cannot be read in full is held for.
const HOST_NAMES = 'claude(?:-code)?|codex'; const HOST_PROGRAM = new RegExp(`^(?:${HOST_NAMES})$`, 'i'); const HOST_NAMED = new RegExp(`\\b(?:${HOST_NAMES})\\b`, 'i');
// What a guarded act starts with. A text that names none of them is never read by the rule below, and so never held by it.
const GUARDED_NAME = new RegExp(`(?<![\\w-])(?:gh|git|${HOST_NAMES}|toolkit-[\\w-]+)(?:\\.\\w+)?(?!\\w)`, 'i');
const isGuarded = text => GUARDED_NAME.test(text) || GUARDED_NAME.test(text.replace(/["'\\`]/g, ''));
const programOf = word => lastPart(word).replace(/\.exe$/, '').replace(/^\\/, '');
// A text with the characters that echo, printf and $'...' write as numbers or as a control letter (`\\x67h`, `\\u000a`, `\\cJ`), and its written line breaks as such.
const decoded = text => text.replace(/\\(?:x([\da-fA-F]{1,2})|u([\da-fA-F]{1,4})|U([\da-fA-F]{1,8})|0?([0-7]{1,3})|c([@-_a-z]))/g, (_, hex, short, long, octal, control) => String.fromCodePoint(octal ? parseInt(octal, 8) % 256 : control ? control.charCodeAt(0) % 32 : Math.min(parseInt(hex ?? short ?? long, 16), 0x10ffff))).replace(/\\[nr]/g, '\n');
// The programs whose words are only text to them, each group with its reason. Every other program may hand its words to a shell. One that does so
// in some places of its own says which words stand there (`hands`), and those are read as an unknown program's are.
const GIT_TEXT = /^(?:-[A-Za-z]*m|-[SGF]|--(?:message|grep|author|trailer|format|pretty|date|file))$/; const GIT_GLUED = /^(?:-[A-Za-z]*m.|-[SG].|--(?:message|grep|author|trailer|format|pretty|date|file)=)/;
const gitHands = given => { const verb = given.findIndex((word, at) => !word.startsWith('-') && !/^(?:-[cC]|--(?:git-dir|work-tree|namespace|attr-source|config-env|super-prefix))$/.test(given[at - 1])); return given.filter((word, at) => (given[verb] === 'grep' && at > verb ? /^-O.|^--open/.test(word) : given[verb] === 'stash' && at > verb ? false : !GIT_GLUED.test(word) && !GIT_TEXT.test(given[at - 1]))); };
const startHands = given => { let at = given.findIndex(word => !word.startsWith('/')); if (at < 0) return given; if (/^$|\s/.test(given[at]) && at + 1 < given.length) at += 1; while (/^\//.test(given[at])) at += 1; const only = onlyText(programOf(given[at])); return only ? only.hands?.(given.slice(at + 1)) : given.slice(at); }; const IN_PLACE = /^[^[]*\[[^]*(?:\$\(|`)/;
const ONLY_TEXT = Object.freeze([
  { names: /^(?:echo|printf|cat|[ef]?grep|findstr|rg|cut|sort|tr|od|head|tail|ls|stat|file|wc|jq|readlink|realpath|pwd|true|:|__subst__)$/, why: 'prints, searches or measures what it is given' },
  { names: /^(?:cd|pushd|popd|for|select|case|set|return|exit)$/, why: 'goes to a folder, or keeps a value: what runs a value is asked for itself' },
  { names: /^(?:export|local|declare)$/, why: 'keeps a value, which may be a setting of a later program', hands: given => given.filter(word => SETTING.test(word) || IN_PLACE.test(word)) },
  { names: /^(?:test|\[|\[\[|read)$/, why: 'compares or keeps a value, but works out a place in a list (`a[$(...)]`)', hands: given => given.filter(word => IN_PLACE.test(word)) },
  { names: /^(?:(?:write|get|where|select|format|sort|measure|test|out|convertto|convertfrom)-[a-z]+|where|\?|\[(?:system\.)?(?:io\.(?:file|path|directory)|console|convert|regex|string|environment|text\.[\w.]+)\]::\w+)$/, why: 'shows or filters it in PowerShell' },
  { names: /^(?:(?:set|add)-content|new-item)$/, why: 'stores it, but may store it as a function or an alias', hands: given => (given.some(word => /^(?:function|alias):/i.test(word)) ? given : []) },
  { names: /^(?:sed|g?awk|node|python3?)$/, why: 'takes code of a language of its own, which no reader here reads' },
  { names: /^(?:curl|notepad)$/, why: 'sends it on, or opens it as a file' },
  { names: /^start$/, why: 'takes a title for a window, but starts the program behind it', hands: startHands },
  { names: HOST_PROGRAM, why: 'takes a prompt, but runs the text of an MCP server and of a setting', hands: given => (given[0] === 'mcp' ? given : given.filter(word => /^(?:--settings=)?\{|^[\w.]+=\[/.test(word)).flatMap(word => word.match(/\\.|(["'])(?:(?!\1)[^\\]|\\.)*\1/gs)?.map(one => one.slice(1, -1)) || [])) },
  { names: /^git$/, why: 'takes a message or a pattern, but runs the text of an alias, a setting, --exec, bisect run, submodule foreach or a pager', hands: gitHands },
  { names: /^gh$/, why: 'takes titles, bodies and queries, but runs an alias, an extension, a setting or a codespace command', hands: given => (/^(?:api|auth|browse|gist|issue|label|org|pr|project|release|run|search|secret|status|variable|workflow)$/.test(given.find((word, at) => !word.startsWith('-') && !/^(?:-R|--repo|--hostname)$/.test(given[at - 1]))) ? [] : given) },
]);
const onlyText = name => ONLY_TEXT.find(({ names }) => names.test(name)); // and whether a shell's whole input starts only such programs, so that the rest of the call stays text:
const startsText = (input = '(') => !/[(){}<>]/.test(input) && input.split(/[;&|\n]+/).every(part => { const name = programOf(part.trim().split(/\s/)[0]); const only = onlyText(name); return only && (!only.hands || /^(?:git|gh)$/.test(name)); });
const PRINTS = /^(?:echo|printf|grep|rg|cat|sed|g?awk)$/; // those that print what is behind them, whatever starts them (`flock f echo '...'`)
// Where a shell's words stay whole: "$@" alone as a command, and quoted ones put in a new order. Anywhere else they may be joined (JOINED).
const WHOLE = /(?<=^|[;&|\n'])[ \t]*"\$@"(?=[ \t]*(?:$|[;&|\n']))|\bset --(?: "\$\d")+/g; const JOINED = /\$\{?[@*\d]/;
const VALUE = /^["'`]?(?:\$[\w{("'@*#]|`)|__subst__/; const SETTING = /^[A-Za-z_]\w*\+?=/;
const SSH_VALUES = [...'BbcDEeFIiJLlmOopQRSWw'].map(letter => `-${letter}`); const RUNS_INPUT = /^(?:parallel|at|batch|crontab|script|chroot|unshare|nsenter|newgrp)$/; // ssh's options whose value is the next word; what runs its input or starts a shell
const isPlain = (word, at, words) => (!REDIRECTION.test(word) || (/\s/.test(word) && !/^\d*<</.test(word))) && !TAKES_FILE.test(words[at - 1]); const plainWords = words => words.filter(isPlain); // a quoted text that starts with a sign stays; next, whether a pipe, a group or a loop gives input to what may run it (a pattern behind =~ holds none)
const feeds = text => /[<>]\(|\bdone\s{0,9}\d*</.test(text) || [...text.replace(/=~\s*\S+/g, '').matchAll(/(?<!\|)\|(?!\|)&?\s*([^\s;|&]*)/g)].some(([, word]) => /^(?:for|select|case|start)$/.test(word) || !(word === 'tee' || onlyText(programOf(word)))) || text.replace(/=~\s*\S+|'[^']*'|"[^"]*"/g, '').split(/[;\n]/).some(part => /^[^|]*(?:\|\|[^|]*)*\|(?!\|)[^]*(?:\(|(?<!\$)\{)/.test(part));
// Whether a program of a command that starts another one (env, nohup) stands before its own.
const isWrapped = (said, words) => said.slice(0, said.length - words.length).some(word => Object.hasOwn(RUNNERS, programOf(word)));
const RUNS_FIRST = /^[^]*?(?:[;&|({\n]|\b(?:do|then|else|if|while|until))\s{0,9}(?=\$)/; // what stands before a value that a script runs
const NAMES = /\$\{?(\w+|[@*])(?:\[[^\]]*\])?\}?/g;
const WRITES_A_FILE = /(?:^|[^<>&\d-])\d?>{1,2}(?!&|\s*\/dev\/null)|\b(?:tee|cp|mv|dd|install|set-content|add-content|out-file)\b/i;
const SCRIPT_PLACE = /(?<![\w.-])(?:(?:r?bash|sh|zsh|d?ash|ksh|fish|pwsh|powershell)(?:\.exe)?|source|\.)[ \t]+(?:-(?:[eux]*o|O|ep|ExecutionPolicy)[ \t]+\w+[ \t]+|-[-\w]+[ \t]+)*["']?[^\s"';|&<>()]+/g; // a shell and its script's name
// The rule on a text that reaches a shell from a place nobody sees here, asked of the `calls` of one reading: a command's words (`said`), those of
// the program behind its wrappers, which hold a value (`live`), its documents, and whether PowerShell calls it by & or a script block (`called`). A
// shell is fed from elsewhere in the cases of #isFed. Then every text of the call is read as a script of its own, in whatever order its commands
// stand; else only the words of a program not on ONLY_TEXT. Named failure: a text that one part of a call gave to a shell in another was not read.
class HandedTexts {
  #text; #inBash; #budget; #names = null; texts = new Set(); #values = new Map(); #given = new Set(); documents = new Set();
  constructor(calls, text, { fed, inBash, budget }) {
    this.#text = text; this.#inBash = inBash; this.#budget = budget; this.fed = fed;
    if (!text.includes('$') && !isGuarded(decoded(text))) return; // only saves time
    this.writes = WRITES_A_FILE.test(text); this.splits = /\benv\b/.test(text) && /(?:^|\s)-(?:[A-Za-z]*S|-sp)/.test(text); // env splits a text into a command
    // A file may have the name of a document's place, and then no word of the call says which of the two it is.
    this.fed ||= (/\d<<</.test(text) && /\bfd\/|stdin/.test(text)) || /__heredoc_\d/.test(text) || calls.some(call => this.#isFed(call));
    for (const call of calls) this.#keep(call);
    for (const call of calls) if (this.fed) this.#all(call); else this.#handed(call);
  }
  // How often the call names a file or a program, by its last part and outside a shell's own place for it.
  #named(word) {
    if (!this.#names) { this.#names = new Map(); for (const [name] of this.#text.replace(SCRIPT_PLACE, ' ').toLowerCase().matchAll(/[\w.-]+/g)) this.#names.set(name, (this.#names.get(name) || 0) + 1); }
    const name = lastPart(word); return /^[\w.-]+$/.test(name) ? this.#names.get(name) : Infinity;
  }
  #written(file, own = 0) { return this.writes && this.#named(file) > own; }
  // Whether each $( ) of the text only starts a program that stood there before the call (`eval "$(ssh-agent)"`), with no file the call writes.
  #outside() {
    const all = this.#text.match(/\$\(|`/g) || []; const alone = [...this.#text.matchAll(/\$\(\s*([\w./-]+)((?:\s+[\w./=-]+)*)\s*\)/g)];
    return all.length > 0 && all.length === alone.length && alone.every(([, program, given]) => !onlyText(programOf(program)) && !SHELLS.test(program) && this.#named(program) === 1 && !given.split(/\s+/).some(word => word && this.#written(word, 1)));
  }
  #unseen(word) { return VALUE.test(word.trimStart()) && !(/__subst__/.test(word) && (this.outside ??= this.#outside())); }

  // Whether a pipe, a group or a loop brings a text to what may run it, or a file or a here-string does to a program with these words.
  #isBroughtTo(words) { return (this.brought ??= feeds(this.#text)) || words.some(word => /^\d*</.test(word)); }
  #isFed(call) {
    const { said, program: words, live, called, psLike, powershell } = call; const [first = '', second = ''] = words; const name = programOf(first); const inBash = this.#inBash && psLike === false;
    const starts = names => said.findIndex(word => names.test(programOf(word))); const bare = plainWords(words);
    const own = bare.filter(word => !HEREDOC.test(word)); const given = own.length === bare.length || this.#isBroughtTo(words); // not a document alone
    if (said.some(word => /^(?:BASH_ENV|ENV)=/.test(word)) || RUNS_INPUT.test(name) || (/^-/.test(plainWords(said)[0]) && said.some(word => /^\d*<|^__heredoc_/.test(word)))) return true;
    // sudo, wsl, su and ssh start a shell of their own where no program stands behind them.
    if (given && starts(/^(?:sudo|doas|wsl)$/) >= 0 && (!own.length || (name === 'wsl' && (words.at(-1) === '>' || own.slice(1).every(word => word.startsWith('-')))))) return true;
    if (name === 'su' ? !words.some(word => /^(?:-[a-z]*c[a-z]*|--command)$/i.test(word)) : given && name === 'ssh' && own.filter((word, at, all) => at && !word.startsWith('-') && !valueFollows(SSH_VALUES, all[at - 1])).length < 2) return true;
    const xargs = starts(/^xargs$/); if (xargs >= 0 && (name ? !onlyText(name) : plainWords(said.slice(xargs + 1)).some(word => /^[^-\d]/.test(word)))) return true;
    // What runs its words as a command may be given one by a document or a here-string too.
    if ((MAKES_SCRIPT.test(first) && !inBash) || (/^(?:watch|iex|invoke-expression)$/.test(name) && words.some(word => /^\d*<</.test(word)))) return true;
    // Each command of a shell's script is asked these two by itself, whatever the words around it said: whether it reads its input, its words with their
    // redirections too, and whether a value stands in its place. Only the two ways out below stand in front of them, each for its one case. Named
    // failure: where the first was asked of the outer words alone, every word of those that was misread let a text go.
    if (readsStdin(given ? own : bare) || (given && readsStdin(words.filter(word => !HEREDOC.test(word))))) { if (inBash && ONLY_POWERSHELL.test(name)) return this.splits; const seen = startsText(call.plain); if (seen) this.#add(call.plain); return !seen; }
    // A value alone is printed in PowerShell, and run behind &, a dot or a program that starts another, or where env splits a text.
    const printed = (powershell && !isWrapped(said, words) && !this.splits) || (psLike && /^["']?\$_\b/.test(first) && (this.block ??= /(?:^|[\s|;])(?:%|\?|foreach(?:-object)?|where(?:-object)?)\s*\{/i.test(this.#text)));
    if (first === '$' && (second !== ']]' || this.#isBroughtTo([]))) return true;
    if (first === '>&' && this.#unseen(second)) return true;
    if (printed && !(call.inside && this.#isBroughtTo(words)) ? called && /[$`]|__subst__|^\(/.test(first) : this.#unseen(first)) return true;
    // A shell may stand in one word with its options too, or as an alias (`--exec 'sh -s'`, `alias.x=!sh`), and in the words that git, gh or start hand on.
    const only = onlyText(name); const handed = only ? (/^(?:git|gh|start)$/.test(name) && only.hands(words.slice(1))) || [] : words; const spread = word => { const bare = word.replace(/^(?:-[\w-]*=|[\w.]+=!|!)?\s*/, ''); return SHELLS.test(bare) ? bare : bare.split(/\s+/, 1)[0]; };
    const at = handed.findIndex((word, i) => SHELLS.test(spread(word)) || (!only && !i && /^\\?(?:\.|source)$/.test(word)));
    if (at >= 0 && handed[at] !== spread(handed[at])) return this.#scriptUnseen([...handed[at].slice(handed[at].indexOf(spread(handed[at]))).split(/\s+/)], [], { ...call, behind: true });
    return at < 0 ? /^\.{0,2}[\\/]/.test(first) && this.#written(first, 1) : this.#scriptUnseen(handed.slice(at), only ? [] : live.slice(at), { ...call, behind: Boolean(only) || at > 0 });
  }
  // Whether a shell, whose words these are, may run a text that does not stand in them. Each text it is given is asked for itself: a document or a block
  // that stands there is read there, and never answers for what a pipe brings beside it (zsh reads a pipe and a document, a block runs its $input).
  // One given to a shell `behind` a program nobody knows is read by no other reader. Named failure: a text piped to a shell that had a document or a
  // block too was let go.
  #scriptUnseen(words, live, { group, psLike, powershell, behind }) {
    const shell = programOf(words[0]);
    if (ONLY_POWERSHELL.test(shell) && this.#inBash && psLike === false) return false;
    const given = plainWords(words).slice(1).filter(word => !HEREDOC.test(word)); if (this.#isBroughtTo(words) && readsStdin([words[0], ...given])) return true;
    if (behind && !POSIX_NAME.test(shell) && this.#isBroughtTo(words) && given.some(word => SHELLS.test(word) || /\||\$input\b/i.test(word))) return true;
    if (shell === 'eval' || ONLY_POWERSHELL.test(shell)) {
      const own = expressionWords(words); const lead = words.length - own.length; const plain = expressionWords([shell, ...given]).length;
      return !plain || (shell !== 'eval' && plain > 1) || own.some((word, i) => // iex takes one text, so more words are an expression's (`iex (gc f)`)
         (live[lead + i] && !(/__subst__|\$\(/.test(word) && (this.outside ??= this.#outside()))) || this.#unseen(word.replace(RUNS_FIRST, '')) || /^-$|^[\s-]*\d*[<>][^]*\s/.test(word) || inputFile(word.replace(/^[\s-]+|\s[^]*$/g, '')));
    }
    if (POWERSHELL.test(shell) && words.some(word => BLOCK.test(word)) && this.#isBroughtTo(words)) return true;
    const { kind, option, script: at, file: place, first } = shellParts(words); const script = first ? words[at] : undefined;
    if (script !== undefined) return Boolean(live[at]) ||
      (kind === 'cmd' && !cmdRuns(words[option], powershell) && (this.#isBroughtTo(words) || (behind && words.some(word => HEREDOC.test(word))))) ||
      /^\d*[<>]|^-$/.test(script);
    const named = words[place]; const file = named === '-' ? undefined : named;
    const brought = behind || this.#isBroughtTo(words); if (words.some(word => HEREDOC.test(word)) && (brought || !file)) return brought;
    // A dot with nothing behind it stands before a block, which is read where it stands, or in PowerShell before a name in parentheses.
    if (!file && !SHELLS.test(words[0])) return group && psLike;
    return !file || inputFile(file) || /[$`<]|__subst__|^\{\}$/.test(lastPart(file)) || this.#written(file);
  }
  // A text as it stands, with its number escapes read, and what stands behind a lone backtick. An alias of git or gh that runs a shell starts with a !.
  #add(given) {
    for (const one of [given, decoded(given), ...(/^[^`]*`[^`]*$/.test(given) ? [given.split('`')[1]] : [])]) {
      const script = one.trim().replace(/^!|\\+$/g, ''); if (/\s/.test(script) && script !== this.#text && isGuarded(script) && !this.texts.has(script)) { this.#budget.spend(script.length / 4); this.texts.add(script); }
    }
  }
  // The values a call gives its names, and a shell its script's own ($1, $@).
  #keep({ said, program }) {
    const keep = (name, value) => { if (!this.#values.has(name)) this.#values.set(name, []); if (value) this.#values.get(name).push(value); };
    for (const [at, word] of said.entries()) { const [, name, value] = /^\$?([A-Za-z_][\w-]*)(?:\[[^\]]*\])?\+?=(.*)$/s.exec(word) || (said[at + 1] === '=' && [word, word.replace(/^\$/, ''), said[at + 2]]) || []; if (name) keep(name, value); }
    const { first, script } = SHELLS.test(program[0]) ? shellParts(program) : {};
    if (first) for (const [at, word] of program.slice(script + 1).entries()) for (const name of [String(at), '@', '*']) keep(name, word);
  }
  // A word with the last value of each name in it put in its place. To put one there takes far less time than to read it.
  #filled(word) { return word.replace(NAMES, (whole, name) => { const value = this.#values.get(name)?.at(-1) ?? whole; this.#budget.spend(value.length / 64); return value; }); }
  // A word, or what it gives a name or an option, and each part of a list.
  #word(given) {
    const word = this.fed && !/\$\{?[A-Za-z_]/.test(given) ? given : this.#filled(given); if (this.fed) this.#add(word); // a script's own $1 is put in by the reader
    // Every value a name in it has is handed on with it, whichever it has by then.
    if (!this.fed) for (const [, name] of given.matchAll(NAMES)) { const values = this.#values.get(name) || []; if (!this.#given.has(name)) for (const one of values) this.#add(one); this.#given.add(name); }
    const [, value] = /^[\w.-]+(?:\[[^\]]*\])?\+?=(.*)$/s.exec(word) || [];
    if (IN_PLACE.test(word)) this.#add(word);
    this.#add(value ?? word.replace(/^(?:\d*<<[<-]?\s*|-[A-Za-z](?=\S))/, '')); if (word.includes(',')) for (const part of word.split(',')) this.#add(part);
  }
  #all({ said, program, docs }) {
    for (const word of said) this.#word(word);
    // Its words behind the program and its first options, as one line, with what stands before the program and without, and those from a here-string on.
    const whole = said[0] === 'set' && !(this.joins ??= JOINED.test(this.#text.replace(WHOLE, ''))); // "$@" alone runs the words that set keeps, each as it is
    if (!whole || JOINED.test(this.#text)) for (const words of said.length === program.length ? [said] : [said, program]) this.#add(plainWords(words).slice(1).map(word => (whole ? `'${word.replaceAll("'", "'\\''")}'` : word)).join(' ').replace(/^(?:'?-\S*\s+)+/, ''));
    this.#here(said);
    if (programOf(program[0]) === 'printf') { const fills = program.slice(2); this.#add((program[1] || '').replace(/%[sbq]/g, () => fills.shift() ?? '')); }
    if (VALUE.test(program[0])) this.#add(this.#filled(program.join(' ')));
    // All commands of one text share its documents, so they are walked once: once for each command took time that grew with the square.
    if (!this.#given.has(docs)) for (const { value } of docs.values()) { this.#add(value); this.documents.add(value.trim()); }
    this.#given.add(docs);
  }
  #here(said) { const here = said.findIndex(word => /^\d*<<</.test(word)); if (here >= 0) this.#add(said.slice(here).join(' ').replace(/^\d*<<<\s*/, '')); }
  #handed({ said, program: words, powershell, psLike }) {
    if (this.copies ??= /<&/.test(this.#text)) this.#here(said); // beside a copied input it is not told which of the two is read
    const program = plainWords(words); const [first = ''] = program; const name = programOf(first);
    if (!program.length || /^-|,$/.test(first) || (powershell && VALUE.test(first)) || (this.#inBash && psLike === false && ONLY_POWERSHELL.test(name))) return;
    for (const word of said.slice(0, said.length - words.length)) if (SETTING.test(word)) this.#word(word);
    const own = program.slice(1); const only = onlyText(name); if (only) { for (const word of only.hands?.(own) || []) this.#word(word); return; }
    // A shell's script is read where it stands, but behind a sign in PowerShell, and the words behind it run only where it takes them or is a file.
    if (SHELLS.test(first) && words[0] === first) { const parts = shellParts(program); const script = program[parts.script]; if (parts.first && !/`|__subst__|(?:^|[\s;&|(])(?:\.|source)\s/.test(script)) return; }
    const printer = name === 'watch' || own.slice(0, -1).some(word => /^[;&|]+$/.test(word)) ? -1 : own.findIndex(word => PRINTS.test(programOf(word)));
    for (const word of printer < 0 ? own : own.slice(0, printer)) this.#word(word);
  }
}

// The commands a text runs in their order, then by themselves those found in the words of a shell whose script is read already (`besideScript`):
// they may run too, but not between the others, whose folder, files and pipes they leave alone.
const inOrder = commands => [commands.filter(one => !one.besideScript), commands.filter(one => one.besideScript)];

// Every text a shell runs of `texts`, each as written and as settledReadings settles it: those texts, and each text in them that a shell may be
// given (HandedTexts), read the same way again. The launch check and the closing check both take their readings from here, so neither passes a text
// for a reading the other one makes. Named failure: a close piped to a shell, or behind a quote only one shell sees, passed the
// closing check while a launch in the same place was refused.
// `read(text, { settled, waits, moves })` gives the commands of one reading, with the `calls` HandedTexts asks about, or null; `waits` says bash
// runs none of the call's own documents (bashWaits), which is said of no script in it, and `moves` that what runs the script changed folder first.
// Gives { text, commands, outer, document, scripts }: `outer` holds the commands around a handed text (empty for the call's own), `document` says it is
// one's text, and a check may add to `scripts` what a command runs. `inBash` says bash runs the call's own text, so what it pipes to iex runs nowhere:
// the closing check lets it pass, while the launch check refuses it all the same. What runs a handed text or a document is not told, so there iex counts for both.
const MOST_PRINTED_DEPTH = 4;
function* textsRun(texts, shell, read, { waits = false, inBash = false } = {}) {
  const queue = [...new Set(texts)].map(text => ({ text, depth: 0, outer: [], moves: false, fed: false })); const seen = new Set(); const budget = new TextBudget(texts);
  for (const one of queue) {
    const { text, depth, outer, document, moves, fed } = one; if (text.includes('>|')) queue.push({ ...one, text: text.replaceAll('>|', '>') }); // >| is the sign >, so it is read as that too
    for (const settled of ['', ...settledReadings(text, shell)]) {
      if (depth) budget.spend(text.length);
      const scripts = new Set(); const commands = read(text, { settled, waits: waits && depth === 0, moves });
      yield { text, commands, outer, document, scripts };
      if (depth === MOST_PRINTED_DEPTH) continue;
      const handed = new HandedTexts(commands?.calls || [], text, { fed, inBash: inBash && depth === 0, budget });
      const moved = moves || (commands || []).some(command => command.movesTarget); const around = new Around(commands || [], outer, budget);
      for (const script of [...scripts, ...handed.texts]) {
        const key = `${moved} ${handed.fed} ${script}`; if (seen.has(key)) continue;
        seen.add(key); queue.push({ text: script, depth: depth + 1, outer: around, document: handed.documents.has(script), moves: moved, fed: handed.fed });
      }
    }
  }
}
class Around { // the commands around a handed text, those of each text it stands in, outermost first: put together once, for a check that asks
  #commands; #outer; #budget; #all = null;
  constructor(commands, outer, budget) { this.#commands = commands; this.#outer = outer; this.#budget = budget; }
  get length() { return this.#outer.length + 1; } // how many texts it stands in; `with` gives those commands with the `own` ones behind them
  with(own) { this.#all ??= this.#outer.length ? this.#outer.with(this.#commands) : this.#commands; this.#budget.spend(this.#all.length + own.length); return [...this.#all, ...own]; }
}

module.exports = Object.freeze({ HOST_NAMED, HOST_PROGRAM, MAKES_SCRIPT, POSIX_NAME, POWERSHELL, REDIRECTION, SHELLS, TAKES_FILE, decoded, expressionWords, feeds, givesInput, inOrder, isPlain, lastPart, readsStdin, redirectsLast, shellParts, textsRun, unreadPlace, withoutRedirects, writesInto, writtenFiles });
