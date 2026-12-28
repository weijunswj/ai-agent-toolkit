'use strict';

// Whether a bash line goes somewhere that nobody can place before it runs, for the merge hold's folder guard
// (ToolkitFolders in toolkit-merge-hold.cjs). The failure it prevents: the guard took such a place for a plain folder,
// so the line went on, and could list or change Toolkit's folder unseen. Six kinds are not known:
//   - a move to a value that is not set once, by one plain `NAME=text` or loops over plain text: something else in the
//     line sets it (`read S`), a program gives it, but for one that names its own new or present folder (OWN_FOLDER), or
//     it may not be set by then (`false && D=x`, `(D=x)`), which LineOrder tells, and it is read outside quotes, where an
//     empty one goes home;
//   - a system path that points somewhere else (`/proc/self/cwd`, `/dev/fd/3`), as a move or as a file;
//   - a value with a wildcard, read outside quotes (`S=in*; cat $S/x`), typed or found by a program in quotes or `read`;
//   - a move that names no folder, so it goes home;
//   - on Windows, a step up out of a folder that stands in the root (`/usr`, `/tmp`, `/c`): Git Bash keeps the root's
//     folders in places of its own, so Windows reads the same step as another place. Elsewhere only a link in the root
//     (`/bin`) or one level down (`/var/run`) has two readings, and one not named plainly (`/b*`) counts as one;
//   - a move into, or a step up out of, a link that the line itself makes, moves or copies, since the guard looks
//     before the line runs, also where it is copied into `.` or `..`.
// A move may fail, so a line may still be in each folder it was in before. Only behind `&&` does nothing run then.
// It only ever adds a refusal: the guard asks it about a line it would let go. It has no shell reader of its own: the
// guard's reader parts the line, and here-documents and comments are cut out first, so text that is no command counts
// for nothing. A body is read as a line of its own where a shell in the line may run it.
// Not covered, as in the rest of the guard: code inside other programs and in files, what stands in a "$(...)" inside
// double quotes, a loop's name over a wildcard list, a name that a program finds by a wildcard outside quotes
// (`S=$(ls -d in*)`), and a link that another program (tar, git) puts there.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { CLIMBS, globs, within } = require('./toolkit-checkout-exit.cjs');
const { LineOrder } = require('./toolkit-line-order.cjs');
const { commentsIn, documentsIn, withEdits } = require('./toolkit-shell-layout.cjs');
const { shellCommands, shellPath } = require('./toolkit-shell-call.cjs');
const { SpelledLine } = require('./toolkit-spelled-moves.cjs');

const NAME = '[A-Za-z_]\\w*';
const READ = new RegExp(`\\$(?:\\{(${NAME})\\}|(${NAME}))`, 'g');
const EACH_NAME = new RegExp(NAME, 'g');
const SETS = new RegExp(`^(${NAME})(\\+?)=`);
const PLAIN_SET = new RegExp(`^${NAME}=`);
// The names bash gives a value that is a folder or may be one, besides those it has from the environment.
const KEPT = /^(?:_|OLDPWD)$/;
// What may stand in front of a command: bash's own words, a setting for that command, and what runs a builtin.
const BEFORE = new RegExp(`^(?:if|elif|while|until|do|then|else|time|builtin|command|[{}!]|-p|${NAME}\\+?=.*)$`, 's');
const MOVE = /^(?:cd|chdir|pushd)$/;
const MOVE_OPTION = /^-(?:-|[LPe@n]+)$/;
// Bash's commands that set a name their words give, those that take one glued to an option, and those that run a file here.
const SETTERS = /^(?:read|mapfile|readarray|getopts|unset|export|declare|typeset|local|readonly|let|wait|printf|for|select|coproc)$/;
const GLUES = /^(?:read|mapfile|readarray|wait|printf)$/;
const RUNS_HERE = /^(?:source|\.|eval)$/;
// Those whose every word must be spelled out for #standing (the last ones are zsh's), the words that a command stands behind, and what else may be in front.
const GIVES_NAMES = /^(?:read|mapfile|readarray|getopts|unset|export|declare|typeset|local|readonly|let|wait|compgen|coproc|set|print|vared|integer|float|private|zstyle|zparseopts|strftime|sysread|zstat)$/;
const REOPENS = /^(?:do|then|else|\{)$/;
const IN_FRONT = new RegExp(`^(?:if|elif|while|until|!|time|builtin|command|exec|noglob|nocorrect|function|-\\w*|--|\\d+|${NAME}\\+?=.*|)$`, 's');
// A value that a program gives and that is still a folder of the line's own: where it stands, its repository, or a new folder.
const OWN_FOLDER = /^\s*\w+=("?)\$\((?:pwd|git rev-parse --show-toplevel|mktemp -d[^()`]*)(?: 2>\/dev\/null)?\)(?:\/[\w.@+-]+)*\/?\1(?=[\s;&|]|$)/;
// Commands whose words are printed or compared and name no file.
const TEXT_ONLY = /^(?:echo|printf|:|true|exit|return|test|\[|\[\[|case)$/;
const QUOTED = /\\[\s\S]|'[^']*'|"(?:\\[\s\S]|[^"\\])*"/g;
// The options that do, whatever is glued to them (`-at.`), and long ones by the front that names them alone.
const COPIES_LINKS = /^(?:-\w*[aRrdP]|--(?:ar|rec|no-d|li|pre))/;
const FILTER = /(?<=^["']?|\s)--[a-z-]+=[\w.*?-]*(?=["']?$|\s)/g;
const BRINGS = /^(?:.*[\\/])?(?:mv|cp|ln|rsync)(?:\.exe)?$/;
// A folder named so that what it holds is copied, and not the folder.
const HOLDS_ALL = /(?:^|[\\/])\.{0,2}$/;
const MAKES_LINK = /^(?:mklink|junction|symboliclink)\b|\bmklink\b/i;
// The most ways the loops of a line may fill in one command, and places it may be in; a line with more is not known.
const MOST_READINGS = 512;
// The most commands of one line read here, each way of a loop's counted, and the most words that values give to commands.
const MOST_COMMANDS = 4000;
// The most times over that one line is read for where its lists end.
const MOST_SPANS = 16;
// The most names one line may bring before it is too much to follow, and that are looked at for what they may hold.
const MOST_BROUGHT = 256;
// A word that bash makes several of by its braces, and the most paths that shellCommands makes of one.
const SPREADS = /\{[^{}]*(?:,|\.\.)/;
const MOST_SPREAD = 64;
// Text that bash may run more than once, or later than it stands: a loop, a function, a trap.
const REPEATS = /(?:^|[\s;&|({])(?:for|while|until|select|function|trap)\s|\w\s*\(\s*\)/;
const WILD = /[*?[]/;
// A name that the line spells out: no wildcard, brace, value or command in it.
const PLAIN_NAME = /^[^*?[\]{}$()]+$/;
// What tells whether a `$(pwd)` is a word of a copying command: that command's name, the folder, and what ends a command.
const HERE = /(\b(?:mv|cp|ln|rsync)(?:\.exe)?["']?\s)|(\$\(\s*pwd(?:\s+-[LP])?\s*\)|`\s*pwd(?:\s+-[LP])?\s*`)|\\\n|[;&|\n]/g;
// A program that runs a script given to it as text, in a shell of its own.
const SHELL = /^(?:.*[\\/])?(?:ba|da|z|k)?sh(?:\.exe)?$/;
const FILLS = /^(?:read|mapfile|readarray)$/;
// What ends a loop or a block, whose input a `read` in it takes, or what the reader leaves in front of an input behind `2>&1`; and
// the name here for any word that `set` gives a line.
const CLOSES = /^(?:done|fi|esac|\}|\d+|-|\{\w+\})?$/;
const ARGUMENT = '1';
// Each read of a name in a text, however it is spelled; of the line's own words, `$1x` reads the first one with an x behind it.
const READS = /\$\{?!?(?:([A-Za-z_]\w*)|[\d@*])/g;
// A wildcard as `printf` or `$'...'` may be given it, and the options of `set` with which bash puts in no names for one.
const NUMBERED = /\\(?:x|u0*|U0*)(?:2a|3f|5b)|\\0*(?:52|77|133)/gi;
const NO_GLOB = /^-\w*f|^noglob$/;
const IN_QUOTES = new RegExp(`\\$'(?:\\\\[\\s\\S]|[^'\\\\])*'|${QUOTED.source}`, 'g');
// A word of grep that makes it print the names of files, or that may be one.
const LISTS_NAMES = /^-(?!-)\w*[lL]|^--files|^-{0,2}\w*\$/;
// An item of a list with its key (`[a]=x`), both spelled out: the key is a name and no wildcard.
const TEXT = String.raw`(?:[\w./:@%+,#~=-]|"(?:[^"\\\`$]|\$(?:${NAME}(?![\w[])|\{${NAME}\}))*"|'[^']*')`;
// The key of such an item, whatever stands behind it.
const KEYED = /^\[[^\]]*\]\+?=/;
const ITEM = new RegExp(String.raw`^(?:\[(${TEXT}+|[\w./:@ -]+)\]\+?=)?(${TEXT}*)$`);
// The words behind `command --` are a command that is not read here.
const MOVES_UNSEEN = /^(?:popd|source|\.|eval|--)$/;
// The option of `mapfile` that has bash run a text as it reads, or a word that may be that option.
const RUNS_AS_IT_READS = /^-\w*C|[$`{]/;
// A text that is an option, or names a command which moves, brings a link, or runs a text or another command.
const COMMANDS = [MOVE, BRINGS, MAKES_LINK, SHELL, MOVES_UNSEEN, /^--?\w/, /^(?:.*[\\/])?(?:pwsh|powershell|cmd|node|python[\d.]*|perl|ruby|xargs|env|git|gh)(?:\.exe)?$/i];
// A read of a value that the line does not spell out, as the guard's reader keeps it in a word: `$x`, `{H[a]}`.
const UNREAD = /\$\{\w+\}|\$\w+|\{[!#]?\w+(?:\[(?:[^[\]{}]|\{\w+\})*\])?\}/g;
// One that bash changes as it reads it (`${H[a]/x/y}`), and one item that is set on its own. The ] is asked for before what stands in
// front of it. Named failure: asked for behind it, a Node that does not look for the ] first read back to the last one at every
// character, so four times the text took 16 times as long.
const CHANGED = /\](?<=\{[!#]?\w+\[[^\]]*\])[^}]|\{[!#]?\w+[:%#/^,@+=?-]/;
const ONE_ITEM = /^\w+\[[^\]]*\](?:\+?=|$)/;
// The front of one, and what that reader drops.
const VALUE = /(?:\$\{?|\{[!#]?)\w/;
const UNKEPT = /\$['"\d@*]|`/;
// A plain read of a name, and the names that the shell itself gives a text of the line.
const PLAIN_READ = new RegExp(`\\$\\{(${NAME})\\}|\\$(${NAME})|\\{(${NAME})\\}`, 'g');
const BY_SHELL = /^(?:_|(?:OLD)?PWD|REPLY|MAPFILE|COPROC|DIRSTACK|OPTARG|BASH\w*|MATCH|ARGV)$/i;
// A read that quotes keep from the letters behind it (`"$x"y`), which the guard's reader joins, a read through another name,
// which may set that (`${!n:=x}`, zsh `${(P)n::=x}`), and a text that bash runs unasked.
const JOINED = /\$\w+(?:\\\n|["'\\])+\w|\$\{(?:!\w+(?:\[[^@*]|[^\w[])|\(\w*P)|PROMPT_COMMAND/;
// The most places to look up for the texts that the items of the line's lists make of its words, each word counted once,
// and of places that are looked at on the disk for that.
const MOST_MADE = 6000;
// The most characters of those texts, and folders in one path of them or of what a copy brings to a folder.
const MOST_TEXT = 2_000_000;
const MOST_STEPS = 256;
// A setting that cuts values at something else than spaces.
const SPLITS = /\bIFS=(?!(?:""|'')?(?:\s|$))/;
// Where a list begins: its =( is asked for first, as the ] of CHANGED is.
const LIST = /=\((?<=(?<![\w$])[A-Za-z_]\w*(?:\[[^\]]*\])?\+?=\()/g;
// The front of a loop, which gives no word of its own to what stands in it.
const LOOPS = /(?:^|[\s;&|({])(?:for|while|until|select)\s/g;
// Bash's ways to read a list's keys.
const READS_KEYS = /\$\{!|@[AKk]\}/;
// A sed script or an awk program that only picks lines by a pattern: no slash in it is a path's. One with a slash in
// `[...]` may be read in two ways, so it counts as words. Each sign has one reading here, a `^` in `[^a]` too: with two, a
// script that is no such pattern takes twice as long for each.
const PATTERN = String.raw`/(?:\\[^\n]|\[[^\]/\\\n]+\]|[^\\\n/[])+/`;
const LINES = String.raw`(?:${PATTERN}|\d+|\$)`;
const PICKS = {
  sed: new RegExp(String.raw`^${LINES}(?:,${LINES})?!?(?:[pdq=]|\{(?:[pdq=];?)+\})(?:; ?${LINES}(?:,${LINES})?!?[pdq=])*$`),
  awk: new RegExp(String.raw`^!?${PATTERN}(?: ?(?:&&|\|\||,) ?!?${PATTERN})*(?: ?\{[^<>|()/\\=]*\})?$`),
};
const PICKS_WITH = { sed: /^-(?:[nErsuz]+|[nErsuz]*i(?:\.\w+)?)$/, awk: /^-F[^\\/]+$/ };
// Text that gives one of these names another meaning.
const RENAMES = /\balias\b|\b(?:sed|awk)\s*\(\s*\)|\bfunction\s+(?:sed|awk)\b/;
// Text that may send a plain `cd` somewhere else than its word says.
const PLAIN_MOVE = /^[\w./][\w./:@+ -]*$/;
const STEERS = /\b(?:CDPATH|alias|set|shopt)\b|\s-\w*P/;
// A folder in the root that a program names, and a step up out of it: the reader parts the line at its brackets.
const NAMED_BY_PROGRAM = /(?<![\w.@+~*?)}$/-])\/[\w.-]*\$\([^()]*\)[\w.-]*[\\/]+\.\.(?![\w.])/;

// A path's names from the root as Git Bash sees them, or null for a relative one: `C:/x`, `/c/x` and `/cygdrive/c/x` are one.
function rootNames(text) {
  const from = /^~(?=$|[\\/])/.test(text) ? os.homedir() + text.slice(1) : text;
  const spelled = from.replaceAll('\\', '/').replace(/^([A-Za-z]):(?=\/|$)/, '/$1').replace(/^\/+(?:proc\/+)?cygdrive(?=\/+[A-Za-z](?:\/|$))/i, '');
  return spelled.startsWith('/') ? spelled.split('/').filter(name => name && name !== '.') : null;
}

// Whether a path is, or goes through, a system path that is a link of a process: its folder, root or open files, but
// for its own input and output as a file (`/dev/fd/0`). As a move, any place in there counts, since the next word goes
// on from it, but for `/dev` itself and its shared memory, from where the next words are read (#climbsOut).
function isProcessLink(text, move) {
  const names = [];
  if (!move && /^dev\/fd\/[012]$/.test(rootNames(text)?.join('/'))) return false;
  // Asked at each name on the way, since a `..` behind a link steps up from where the link leads.
  return (rootNames(text) ?? []).some(name => {
    if (name === '..') names.pop(); else names.push(name.toLowerCase());
    const [first, second = '', ...rest] = names;
    if (first === 'dev') return second === 'fd' || /[*?[{$]/.test(second) || (/^std(?:in|out|err)$/.test(second) && rest.length > 0);
    return first === 'proc' && (/^(?:sys|cwd|root|fd)$/.test(second) || rest.some(part => /^(?:cwd|root|fd|map_files)$|[*?[{$]/.test(part)));
  }) || (move && (names[0] === 'proc' || (names[0] === 'dev' && names.length > 1 && !/^(?:shm|null)$/.test(names[1]))));
}

// The paths one word may hold: itself, what stands behind its `=`, and what is glued to an option letter.
const pathsOf = text => [text, ...(text.includes('=') ? [text.slice(text.indexOf('=') + 1)] : []), ...(/^-\w./.test(text) ? [text.slice(2)] : [])];
const readsOf = text => new Set([...text.matchAll(READS)].map(([, name]) => name ?? ARGUMENT));
// The names a text reads, with '' for a `$` that is not a plain read of one.
const namesIn = text => { const names = [...text.matchAll(READ)].map(([, braced, plain]) => braced ?? plain); return text.replace(READ, '').includes('$') ? [...names, ''] : names; };
const namesOf = text => text.split(/[\\/]+/).filter(name => name && name !== '.');

// The name of what a folder holds, brought to one that the line may be in or below: any name may be in there.
const ANY = '*';

// The text that stands outside quotes, with '' for each quoted one, but for the commands of a "$(...)" in one.
function unquoted(text) {
  const inside = [];
  let out = '';
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at];
    const quoted = inside.at(-1) === '"';
    if (char === '\\') { if (!quoted) out += '_'; at += 1; } else if (char === '"') {
      if (quoted) inside.pop(); else { inside.push('"'); out += "''"; }
    } else if (char === '(' && (!quoted || text[at - 1] === '$')) { inside.push('('); out += char; } else if (quoted) continue;
    else if (char === ')') { if (inside.at(-1) === '(') inside.pop(); out += char; } else if (char === "'") {
      const end = text.indexOf("'", at + 1);
      if (end < 0) break;
      out += "''";
      at = end;
    } else out += char;
  }
  return out;
}

// Where the word that starts at `at` ends, whatever its quotes and brackets hold: a list goes to its own `)`.
function wordEnd(text, at) {
  const inside = [];
  for (let end = at; end < text.length; end += 1) {
    const char = text[end];
    const quoted = inside.at(-1) === '"';
    if (char === '\\') end += 1; else if (char === "'" && !quoted) {
      const close = text.indexOf(char, end + 1);
      if (close < 0) break;
      end = close;
    } else if (char === inside.at(-1)) inside.pop(); else if (char === '"' || char === '`') inside.push(char);
    else if (/[({]/.test(char) && (text[end - 1] === '$' || (char === '(' && !quoted))) inside.push(char === '(' ? ')' : '}');
    else if (!inside.length && /[\s;&|<>)]/.test(char)) return end;
  }
  return text.length;
}

// The words of a list, each as it stands.
function wordsOf(list) {
  const words = [];
  for (let at = 0; at < list.length;) {
    const end = Math.max(wordEnd(list, at), at + 1);
    if (list.slice(at, end).trim()) words.push(list.slice(at, end));
    at = end;
  }
  return words;
}

// A line with the folder that a copying command stands in put where a program gives it, read once from its front.
function withHere(text) {
  let copies = false;
  return text.replace(HERE, (sign, copy, folder) => {
    const said = folder && copies ? '.' : sign;
    copies = Boolean(copy) || (copies && (folder ? !folder.includes('\n') : sign === '\\\n'));
    return said;
  });
}

// Whether a program's output stands against a value in one word of a text, inside quotes or outside.
const meetsOutput = text => text.split(/\s+/).some(word => {
  const [value, from] = [word.search(VALUE), word.indexOf(')')];
  return value >= 0 && (word.lastIndexOf('(') > value || (from >= 0 && VALUE.test(word.slice(from))));
});

// A name as a disk that takes two spellings for the same one reads it.
const nameAs = name => name.normalize('NFC').toLowerCase();

// Whether a look at the disk failed because nothing is there. After any other failure the place is not known.
const isMissing = error => error.code === 'ENOENT' || error.code === 'ENOTDIR';

// What to write instead, by what stopped the line. For a move, the guard has its own words (CheckoutExit.instead).
const INSTEAD = {
  long: 'This line has more loops, commands or moved names than Toolkit follows. Run this instead: the same work in smaller calls.',
  many: name => `What stopped it: the items of the list \`${name}\` make more paths in this line than Toolkit looks up. Run this instead: the same command with the item written in it where the list is read, in smaller calls where there are many.`,
  keyed: name => `What stopped it: this line may use an item of the list \`${name}\`, which has keys, as something else than a plain word that Toolkit can place, such as a command or a step up. Run this instead: the same command with the item written in it.`,
  wildcard: (name, list) => (list ? `What stopped it: the list \`${name}\` is made with a wildcard. Run this instead: the same command with the wildcard, or each file, written in it.`
    : `What stopped it: \`$${name}\` holds a wildcard and is read outside quotes, where bash puts in every name it matches. Run this instead: the same command with quotes around it (\`"$${name}"\`) where it is a search text, else with the wildcard, or each file, written in it.`),
  path: text => `What stopped it: \`${text.slice(0, 80)}\` goes through a system path that points somewhere else, or steps up out of a folder in the root. Run this instead: the same command with that file or folder named by its own absolute path, with no \`..\`.`,
  link: text => `What stopped it: \`${text.slice(0, 80)}\` may go through a link that this command itself makes, moves or copies. Run this instead: two calls, first the one that makes, moves or copies it, then the one that uses it.`,
};
// The end of a "$(...)" that prints only a count, and the programs that only pass on some of the lines they get.
const COUNTS = /(?:^|\|)\s*(?:wc(?:\s+-\w+)*|grep\s+-\w*c(?!\w)[^|]*)\s*$/;
const PASSES = /^(?:head|tail|sort|uniq)(?: -\S+| \d+)*$/;

class UnknownPlaces {
  #cwd;
  #text;
  #foldersOf;
  #partsOf;
  #leads;
  // Each command: the part it stands in, its words with known values put in (`words`), the files its redirections name
  // (`opened`), its text outside quotes (`bare`), and whether it does nothing but set a name (`set`).
  #commands = [];
  // The plain values each name is set to, and those a loop gives it: null where its list is not all plain text. A list is added to
  // in place: copied for each value, a line of 128,000 characters that sets one name again and again took 12 seconds.
  #values = new Map();
  #loops = new Map();
  #counts = new Map();
  // The word that gives each name exported with plain text (`export NAME=text`).
  #exported = new Map();
  // Each real path that was looked up, so one line reads it once.
  #reals = new Map();
  #tooMany = false;
  // How many words values gave to the commands they name.
  #byValues = 0;
  // Whether the line does the same with the items of its lists as with plain words; null until it is asked. And whether
  // that was not looked up to its end, since there are too many places.
  #harmless = null;
  #beyond = false;
  // The words asked about that, the texts that the items made of them, and how many places those are.
  #judged = new Set();
  #made = 0;
  #lengths = 0;
  // The line with its here-documents and comments, and the names that stand there, once asked for.
  #whole;
  #named;
  // The names with a space in them that each folder which was looked into holds.
  #held = new Map();
  // What #through answered no to.
  #asked = new Set();
  // Whether a command may run again after one that stands behind it, and whether the line gives commands of its own a
  // name (`f() { ls $1; }`), or `sed` or `awk` another meaning.
  #again;
  #defines;
  #renames;
  #order;
  // The parts whose command the line spells out.
  #led = null;
  // Where the list that starts at a place ends, and how many characters were read for that.
  #ends = new Map();
  #spanned = 0;
  // Each line up to its last )), where a sum may count a name up or down: cut once, not looked for behind each such name.
  #sums;
  // Whether quotes keep a name in a script from the shell around it, by where the script stands.
  #kept = new Map();
  // The plain scripts that a shell in the line runs.
  #scripts;
  // The commands with a `<<<` whose text another part may read: one that ends a loop or a block, or is of a function or script, and
  // any where an `exec` may give it to all behind it (`lasting`).
  #feeds;
  #lasting;
  // Whether a `set` in the line may stop bash from putting in names for a wildcard, once asked for.
  #keepsAll;

  constructor(text, { cwd, partsOf, foldersOf, leads, whole }) {
    this.#cwd = cwd;
    this.#text = text;
    this.#whole = whole;
    this.#sums = text.split('\n').map(line => line.slice(0, Math.max(0, line.lastIndexOf('))')))).join('\n');
    this.#foldersOf = foldersOf;
    this.#partsOf = partsOf;
    this.#leads = leads;
    const given = partsOf(text);
    this.#order = new LineOrder(text, given);
    // One in a script is read with that script; the guard's reader joins its words anew, so a word there may be half of one.
    this.#scripts = new Set(given.flatMap(part => { const { words, nests } = part; return nests && !this.#order.runsIn(part) && words[nests] && !words[nests].vars && !words[nests].open && words.slice(0, nests).some(word => SHELL.test(word.text)) ? [words[nests].text] : []; }));
    const parts = given.map((part, order) => ({ part, order })).sort((one, two) => one.part.at - two.part.at || one.order - two.order).map(({ part }) => part);
    const bare = unquoted(text);
    this.#again = REPEATS.test(bare);
    this.#defines = this.#again && REPEATS.test(bare.replace(LOOPS, ''));
    this.#renames = RENAMES.test(text);
    const known = new Set();
    for (const { words, raw } of parts) {
      const exports = words[0].text === 'export';
      for (const only of exports ? words.slice(1) : words.slice(0, Number(words.length === 1))) {
        const [whole, name] = SETS.exec(only.text) || [];
        // A value may name others that stand before it (`P=$S/sub`), but for a `$` that may be only text (`'$S'`).
        const plain = name && !only.open && (!only.vars || (!/['\\]/.test(raw) && namesIn(only.text).every(other => other === 'HOME' || known.has(other))));
        if (!plain) continue;
        const value = this.#filled(only).slice(whole.length);
        if (known.has(name)) this.#values.get(name).push(value); else this.#values.set(name, [value]);
        known.add(name);
        if (exports) this.#exported.set(name, only);
      }
      const at = words.findIndex((word, place) => word.text === 'for' && words[place + 2]?.text === 'in');
      if (at < 0) continue;
      const list = words.slice(at + 3).filter(word => !word.fd && !word.target);
      const loop = words[at + 1].text;
      const texts = list.length && list.every(word => !word.open && namesIn(word.text).every(other => word.vars && known.has(other))) ? list.map(word => this.#filled(word)) : null;
      const before = this.#loops.get(loop);
      if (texts && before) for (const text of texts) before.push(text); else this.#loops.set(loop, before === null ? null : texts);
    }
    for (const part of parts) {
      const plain = part.words.filter(word => !word.fd && !word.target);
      const set = plain.length === 1 && SETS.exec(plain[0].text)?.[1];
      const from = set ? 0 : plain.findIndex(word => !BEFORE.test(word.text));
      // A command that reads a name counts once for each text the name may hold.
      const bare = unquoted(part.raw);
      const ways = this.#ways(part.words);
      if (this.#commands.length + ways.length > MOST_COMMANDS) { this.#tooMany = true; break; }
      for (const names of ways) {
        const words = from < 0 ? [] : plain.slice(from).map(word => ({ ...word, given: word.text, text: this.#filled(word, names) }));
        const command = { part, bare, set, words, head: words[0]?.text ?? '', opened: part.words.filter(word => word.target).map(word => this.#filled(word, names)) };
        this.#commands.push(command, ...this.#byValue(command));
      }
    }
    // A text that a shell is given to read is a script too.
    const feeds = this.#commands.filter(({ part }) => part.raw.includes('<<<'));
    this.#lasting = this.#commands.some(({ words }) => words.some(({ text }) => text === 'exec'));
    this.#feeds = feeds.filter(({ part: { nests, words } }) => this.#lasting || this.#defines || nests || CLOSES.test(words.find(({ target }) => !target)?.text ?? ''));
    const shells = new Set(this.#commands.filter(({ part, words, head }) => /^(?:source|\.)$/.test(head) || (part.opaque && words.some(({ text }) => SHELL.test(text)))).map(({ part }) => part));
    // The first shell with no input of its own may read that of each one behind it.
    const first = [...shells].find(part => !part.raw.includes('<<<'));
    for (const { opened } of [...feeds.filter(({ part }) => shells.has(part)), ...(first ? this.#feeds.slice(this.#fedFrom(first)) : [])]) for (const script of opened) this.#scripts.add(script);
  }

  // The command that a value gives with its words (`P="cd .."; $P`), read beside the one of a single word. Its first word stays
  // one that the line does not spell out, so a chain never counts it as a move that is sure.
  #byValue(command) {
    const [first, ...rest] = command.words;
    if (this.#tooMany || !first?.vars || !/\s/.test(first.text)) return [];
    const [head, ...more] = first.text.trim().split(/\s+/);
    if (!more.length) return [];
    this.#byValues += more.length;
    if (this.#byValues > MOST_COMMANDS) { this.#tooMany = true; return []; }
    return [{ ...command, head, words: [{ ...first, text: head }, ...more.map(text => ({ ...first, text, given: text, vars: false })), ...rest] }];
  }

  // What to write instead where the line goes somewhere that is not known: true for a move, or '' where it does not.
  // `partsOf` is the guard's reader of a line's parts, and `foldersOf(targets)` gives the real folders a line may be in
  // after such moves. `leads(folder, steps)` says whether Toolkit's folder is in, above or at most so many steps up from
  // a real folder.
  static in(given, asked) {
    const how = { ...asked, whole: given };
    const { opened, either, ways } = documentsIn(given);
    // Where the end of a here-document is not certain, all of it counts as commands.
    const certain = typeof either !== 'number' && !ways?.length;
    let text = certain ? withEdits(given, opened.map(({ from, to }) => ({ from, to, as: '' }))) : given;
    text = withEdits(text, commentsIn(text).map(({ from, to }) => ({ from, to, as: '' })));
    const line = new UnknownPlaces(text, how);
    const runs = certain && line.#commands.some(({ part, head }) => part.opaque || RUNS_HERE.test(head));
    // One that a program or a file takes as text is code of its own, and not read.
    const takers = how.partsOf(given);
    const taken = ({ heredoc }) => { const taker = heredoc && takers.findLast(({ at }) => at <= heredoc.from); return Boolean(taker) && SpelledLine.takesText(taker); };
    // A copy of `$(pwd)` is one of `.` too.
    const here = withHere(text);
    const read = [line, ...(here === text ? [] : [new UnknownPlaces(here, how)]), ...(runs ? opened.filter(one => !taken(one)).map(one => new UnknownPlaces(given.slice(one.from, one.body), how)) : [])].reduce((found, one) => found || one.#goes(), '');
    return [...line.#scripts].reduce((found, script) => found || UnknownPlaces.in(script, how), read);
  }

  // A word's text with the value of each name in it that the line sets to plain text (its last one), or that `names` gives.
  #filled({ text, vars }, names = null) { return vars ? text.replace(READ, (whole, braced, plain) => (whole === '$HOME' || whole === '${HOME}' ? '~' : names?.get(braced ?? plain) ?? this.#values.get(braced ?? plain)?.at(-1) ?? whole)) : text; }

  // Each way the loops' lists, and the values the line sets, fill the names that some words read.
  #ways(words) {
    let ways = [new Map()];
    for (const name of new Set(words.flatMap(word => (word.vars ? namesIn(word.text) : [])))) {
      const texts = [...new Set([...(this.#loops.get(name) ?? []), ...(this.#values.get(name) ?? [])])];
      if (texts.length) ways = ways.flatMap(way => texts.map(text => new Map([...way, [name, text]])));
      if (ways.length > MOST_READINGS) { this.#tooMany = true; return [new Map()]; }
    }
    return ways;
  }

  #goes() {
    const moves = this.#commands.filter(({ head }) => MOVE.test(head)).map(command => ({ command, to: command.words.slice(1).find(word => !MOVE_OPTION.test(word.text)) }));
    const targets = moves.flatMap(({ to }) => to?.text ?? []);
    const long = () => this.#tooMany && INSTEAD.long;
    return long() || moves.some(move => this.#lost(move)) || this.#wildcards(targets) || this.#climbsOut() || this.#links(targets) || long() || '';
  }

  // Whether one move names no folder, a value that is not certain, or a system path that points somewhere else.
  #lost({ command, to }) {
    // An empty value outside quotes is no word at all.
    // The name of a function (`cd() { ... }`) is no move.
    if (!to && /^\s*\(\s*\)/.test(this.#text.slice(command.part.at + command.part.raw.length))) return false;
    if (command.head !== 'pushd' && (!to || (!to.text && to.vars && !command.part.raw.includes('"')))) return true;
    if (!to) return false;
    const [, braced, plain] = new RegExp(`^${READ.source}$`).exec(to.given) ?? [];
    const name = braced ?? plain;
    if (name && name !== 'HOME' && !this.#setOnce(name, command, command, UnknownPlaces.#stays(name, command.part))) return true;
    return (/^~(?=$|[\\/])/.test(to.text) && this.#setters('HOME') > 0) || isProcessLink(to.text, true);
  }

  // Whether a move to a name stays in the folder where the line has not set it: an empty value in quotes is a word that
  // moves nowhere, and no other value is there.
  static #stays(name, { raw }) {
    return !KEPT.test(name) && !(name in process.env) && !new RegExp(`\\$\\{?${name}(?!\\w)`).test(raw.replace(new RegExp(`"\\$(?:${name}|\\{${name}\\})"`, 'g'), ''));
  }

  // Whether one plain `NAME=text`, or loops over plain lists, and nothing else in the line, set a name that `reader`
  // reads, and have certainly done so in its shell by then, but where an empty value `stays` in the folder. `user` is the
  // command that `reader` has the value from.
  #setOnce(name, reader, user = reader, stays = false) {
    // An export gives a value as a plain setting does; which folder it is, the guard has judged.
    const given = this.#exported.get(name);
    if (given && this.#setters(name) === 1) return !given.vars || namesIn(given.text).every(other => (other === 'HOME' ? !this.#setters(other) : this.#setOnce(other, reader)));
    const own = this.#commands.filter(({ set }) => set === name);
    if (!own.length && this.#loops.get(name)) return Number.isFinite(this.#setters(name));
    if (own.length !== 1 || this.#setters(name) !== 1) return false;
    const [{ part, words: [word] }] = own;
    if (!stays && !this.#order.ranBefore(part, user.part) && !this.#readsOutside(name, part, user.part)) return false;
    const after = this.#text[part.at + part.raw.length];
    if (!word.open) return !(after === '(' && part.raw.trimEnd().endsWith('=')) && (!word.vars || (this.#values.has(name) && namesIn(word.given).every(other => (other === 'HOME' ? !this.#setters(other) : this.#setOnce(other, reader, own[0])))));
    // A step up from a folder that only the program knows leads to one that nobody knows.
    const later = this.#commands.slice(this.#again ? 0 : this.#commands.indexOf(reader));
    const [value] = OWN_FOLDER.exec(this.#text.slice(part.at)) ?? [];
    return Boolean(value) && !CLIMBS.test(value.replaceAll('"', '')) && !CLIMBS.test(this.#text.slice(this.#again ? 0 : reader.part.at)) && !later.some(({ words }) => words.some(({ text }) => CLIMBS.test(text)));
  }

  // Whether the shell around a script puts the value into it (`bash -c "cd $D"`), and has set it by then.
  #readsOutside(name, set, reader) {
    const outer = this.#order.runsIn(reader);
    if (!outer?.words[outer.nests]?.vars || !this.#order.ranBefore(set, outer)) return false;
    const key = `${outer.at} ${name}`;
    if (!this.#kept.has(key)) {
      const read = `\\$\\{?${name}(?!\\w)`;
      this.#kept.set(key, new RegExp(`\\\\${read}`).test(outer.raw) || [...outer.raw.matchAll(QUOTED)].some(([text]) => text.startsWith("'") && new RegExp(read).test(text)));
    }
    return !this.#kept.get(key);
  }

  // Where the word at a place of the line ends. Lists do not stand in one another, so a line where they do many times
  // over, or never end, is not known.
  #endOf(at) {
    if (this.#spanned > MOST_SPANS * this.#text.length) { this.#tooMany = true; return at + 1; }
    if (!this.#ends.has(at)) { this.#ends.set(at, wordEnd(this.#text, at)); this.#spanned += this.#ends.get(at) - at; }
    return this.#ends.get(at);
  }

  // How often the line sets a name, or may: Infinity where that is not certain.
  #setters(name) {
    if (!this.#counts.has(name)) this.#counts.set(name, this.#counted(name));
    return this.#counts.get(name);
  }

  #counted(name) {
    const assigns = new RegExp(`(?<![\\w$.:/{-])${name}(?:\\[[^\\]]*\\])?\\s*(?:\\+\\+|--|(?:[-+*/%&|^]|<<|>>)?=(?![=~]))`, 'g');
    const hidden = new RegExp(`\\$\\{${name}:?=|(?<!\\$)\\{${name}\\}[<>]`);
    let count = hidden.test(this.#text) || new RegExp(`(?:\\+\\+|--)${name}(?!\\w)`).test(this.#sums) ? Infinity : 0;
    for (const { part, words, head, bare } of this.#commands) {
      if (bare.includes(name)) count += [...bare.matchAll(assigns)].length;
      if (RUNS_HERE.test(head) && (head !== 'eval' || words.some(word => word.lost || word.vars))) return Infinity;
      const at = words.findIndex(({ text }) => SETTERS.test(text));
      const unread = words[0]?.vars && words[0].text.includes('$');
      if (at < 0 && !unread) continue;
      const setter = at < 0 ? '' : words[at].text;
      const given = words.slice(at + 1, /^(?:for|select)$/.test(setter) ? at + 2 : undefined);
      // A name alone keeps its value there, but in a function, where `declare` makes a new one.
      if ((/^(?:export|readonly)$/.test(setter) || (/^(?:declare|typeset)$/.test(setter) && !this.#again)) && given.every(({ text, lost }) => !lost && /^(?:-[rx]+$|\w+(?:\+?=|$))/.test(text))) {
        const sets = given.filter(({ text }) => text.startsWith(`${name}=`) || text.startsWith(`${name}+=`)).length;
        if (sets !== [...bare.matchAll(assigns)].length) return Infinity;
        continue;
      }
      if (setter === 'for' && this.#loops.get(words[at + 1]?.given)) { count += Number(words[at + 1].given === name); continue; }
      for (const [place, word] of given.entries()) {
        const [start] = word.text.split(/[+=[]/);
        // An `export NAME=text` was counted by its `=` already, unless quotes stand in it.
        if (start === name && !(word.text.includes('=') && !/['"\\]/.test(part.raw))) return Infinity;
        if (GLUES.test(setter) && new RegExp(`^-\\w*${name}$`).test(word.text)) return Infinity;
        if (setter === 'let' && new RegExp(`(?<![\\w$])${name}(?!\\w)`).test(word.text)) return Infinity;
        if (/^(?:declare|typeset|local)$/.test(setter) && /^-\w*n/.test(word.text)) return Infinity;
        // A name that is put together when the line runs may be this one.
        const built = start.includes('$') || (word.lost && !(/^\w+$/.test(start) && new RegExp(`(?:^|\\s)${start}\\+?="?[$\`]`).test(part.raw)));
        if (built && (setter === 'printf' ? /^-v/.test(given[place - 1]?.text ?? '') || /^-v/.test(word.text) || /%[^A-Za-z%(]*[hlLjzt]*n/.test(given.map(({ text }) => text).join(' ')) : setter)) return Infinity;
      }
    }
    return count;
  }

  // What a value may hold: a wildcard (`wild`), what a program in quotes found by one of its own (`finds`), and the names it reads.
  #judge(given, targets) {
    // In `$'...'` a wildcard may be written by its number.
    const [value, list] = given.map(text => (text.includes("$'") ? text.replace(NUMBERED, '*') : text));
    // Not a wildcard: a long option that filters names, `$?`, what cuts a value (`${x%.*}`), and an address.
    const whole = (value + list).replace(/[^\]]*(?:\]\}?|$)/g, piece => (piece.endsWith(']}') ? piece.replace(/\$\{(\w+)\[.*$/s, '$$$1') : piece));
    let finds = false;
    // A list is made of what it holds, whatever prints it.
    const kept = whole.replace(/\$\(([^()`&;\n]*)\)/g, (all, inner) => {
      if (list || inner.includes('||')) return all;
      if (this.#printsCount(inner)) return '';
      if (!WILD.test(inner) || !this.#findsFiles(inner, targets)) return all;
      finds = true;
      return '';
    });
    const text = kept.replace(FILTER, '').replace(/\$[?*@#$!-]|\$\{[!#]?\w+(?:\[[^\]]*\])?(?:[%#/^,]|:(?![-=+?]))[^}]*\}/g, '');
    const reads = readsOf(text);
    if (readsOf(kept).has(ARGUMENT)) reads.add(ARGUMENT);
    return { wild: /[*?[]/.test(text) && !/^["']?\w+:\/\//.test(text), finds, reads };
  }

  // Whether a value with a wildcard in it is read outside quotes, where bash puts in every name it matches.
  #wildcards(targets) {
    const wild = new Map();
    // The names that hold what a program in quotes found by a wildcard of its own: read alone, they hold none.
    const found = new Set();
    // The last of the inputs in `#feeds` with a wildcard, with files that were found, that reads each name, and that reads one of the
    // names above. Named failure: asked for each `read` and each name anew, 6,000 names and 6,000 inputs ended the hook.
    const last = { wild: -1, finds: -1, reads: new Map(), known: -1 };
    if (this.#commands.some(({ head }) => FILLS.test(head))) {
      const judged = new Set();
      for (const [at, { part }] of this.#feeds.entries()) {
        if (judged.has(part)) continue;
        judged.add(part);
        for (const value of new Set(this.#inputsOf(part, /<<</g))) {
          const input = this.#judge([value, ''], targets);
          if (input.wild) last.wild = at;
          if (input.finds) last.finds = at;
          for (const name of input.reads) last.reads.set(name, at);
        }
      }
    }
    const learn = name => { last.known = Math.max(last.known, last.reads.get(name) ?? -1); };
    for (const command of this.#commands) {
      for (const { names, values = [], list = '', from = Infinity } of this.#given(command, targets)) {
        const read = [...new Set(values)].map(value => this.#judge([value, list], targets));
        if (last.finds >= from || read.some(({ finds }) => finds)) for (const name of names) { found.add(name); learn(name); }
        if (Math.max(last.wild, last.known) >= from || read.some(({ wild: holds, reads }) => holds || [...reads].some(name => wild.has(name) || found.has(name)))) for (const name of names) { wild.set(name, list); learn(name); }
      }
    }
    // As a part of a path, or in the list of a loop, a name that was found may lead through a link.
    const leads = (raw, name, head) => {
      const read = name === ARGUMENT ? '[\\d@*]' : `${name}(?!\\w)`;
      return /^(?:for|select|set)$/.test(head) || TEXT_ONLY.test(head) || raw.includes('<<<') || new RegExp(`[^\\s'"]\\$\\{?${read}|\\$(?:${read}|\\{${read}\\})[^\\s'"]|\\$\\{${read}[^}]`).test(raw);
    };
    for (const { part, words, set, head } of this.#commands) {
      if (set || (TEXT_ONLY.test(head) && !part.sub)) continue;
      const bare = readsOf(unquoted(part.raw));
      // The shell around a script puts its own words into it (`bash -c "cat $1/x"`).
      const name = [...readsOf(part.raw)].find(one => wild.has(one) && (bare.has(one) || wild.get(one) || (one === ARGUMENT && part.nests))) ?? [...bare].find(one => found.has(one) && leads(part.raw, one, words[0]?.text ?? ''));
      if (name) return this.#instead(name, wild.get(name) ?? '');
    }
    return '';
  }

  // What to write instead of a name that holds a wildcard, or a list that does or has keys.
  #instead(name, list) {
    const items = wordsOf(list);
    if (!items.some(item => KEYED.test(item)) || items.some(item => WILD.test(item.replace(KEYED, '')))) return INSTEAD.wildcard(name, list);
    return this.#beyond ? INSTEAD.many(name) : INSTEAD.keyed(name);
  }

  // The first of `#feeds` whose text a part with none of its own may read, as it may that of each one behind it.
  #fedFrom(part) {
    const at = this.#lasting ? 0 : this.#feeds.findIndex(one => one.part.at >= part.at);
    return at < 0 ? this.#feeds.length : at;
  }

  // The texts that a part gives its command to read, each behind a sign, or null.
  #inputsOf(part, signs) {
    const own = this.#text.startsWith(part.raw, part.at);
    const text = own ? this.#text : part.raw;
    const found = [...part.raw.matchAll(signs)].map(({ 0: sign, index }) => {
      const begin = (own ? part.at : 0) + index + sign.length;
      const start = begin + /^\s*/.exec(text.slice(begin))[0].length;
      return (sign === '<<<' ? '' : '$') + text.slice(start, own ? this.#endOf(start) : wordEnd(text, start));
    });
    return found.length ? found : null;
  }

  // The names a command gives a value by its words, with the texts it may be, and that of a list's items; or, for one that reads the input
  // of a loop or a block, `from` which of `#feeds` on.
  #given({ part, words, set, head }, targets) {
    const own = this.#text.startsWith(part.raw, part.at);
    if (FILLS.test(head)) {
      const put = new Set(words.slice(1).flatMap(word => /^-\w*a(\w+)$|^([A-Za-z_]\w*)$/.exec(word.text)?.slice(1).filter(Boolean) ?? []));
      const names = put.size ? [...put] : ['REPLY', 'MAPFILE'];
      const values = this.#inputsOf(part, /<<<|<\s*<\s*$/g);
      return [values ? { names, values } : { names, from: this.#fedFrom(part) }];
    }
    if (head === 'printf') {
      // A `*` in a format may be a width (`%*s`), and a wildcard be written by its number.
      const texts = words.flatMap(({ text }) => this.#spread(text));
      const at = texts.findIndex(text => text.startsWith('-v'));
      const [name] = (at < 0 ? '' : texts[at].slice(2) || texts[at + 1] || '').split('[');
      return name ? [{ names: [name], values: [part.raw.replace(/%%|%[-+ #\d.]*\*/g, '%').replace(NUMBERED, '*')] }] : [];
    }
    // Bash puts in the names that a wildcard outside quotes matches, but keeps one in quotes, or with `set -f` any.
    if (head === 'set') {
      this.#keepsAll ??= this.#commands.some(one => one.head === 'set' && one.words.some(({ text }) => NO_GLOB.test(text)));
      return [{ names: [ARGUMENT], values: [this.#keepsAll ? part.raw : (part.raw.match(IN_QUOTES) ?? []).join(' ')] }];
    }
    if (!set && !/^(?:(?:export|declare|typeset|local|readonly)$|\w+\[[^\]]*\]\+?=)/.test(words[0]?.text ?? part.words[0]?.text ?? '')) return [];
    return [...part.raw.matchAll(new RegExp(`(?<![\\w$.:/{-])(${NAME})(?:\\[[^\\]]*\\])?\\+?=((?:${QUOTED.source}|[^\\s;&|'"\\\\])*)`, 'g'))].map(([, name, value]) => {
      const end = part.at + part.raw.length;
      return { names: [name], values: [value], list: value === '' && own && this.#text[end] === '(' ? this.#listed(this.#text.slice(end + 1, this.#endOf(end) - 1), targets) : '' };
    });
  }

  // A list's text, or none where its items have keys and the line does the same with any of them as with plain words.
  // Else a key counts as the wildcard it looks like.
  #listed(list, targets) {
    if (!wordsOf(list).some(word => ITEM.exec(word)?.[1])) return list;
    if (this.#harmless === null) {
      const items = this.#items();
      const folders = this.#foldersOf(targets);
      // A program may read an item from a folder that another word gives it (`git -C ~ add ...`, `xargs -I% ls ~/%`).
      const named = this.#commands.flatMap(({ words }) => words.flatMap(({ text }) => pathsOf(text))).filter(text => rootNames(text)).map(text => shellPath(this.#cwd, text));
      const all = [...new Set([...folders, ...named.flatMap(place => [place, path.dirname(place)])])];
      this.#harmless = items !== null && !all.some(folder => this.#past(namesOf(folder).length > MOST_STEPS)) && !this.#commands.some(command => this.#steers(command, items, all));
    }
    return this.#harmless ? '' : list;
  }

  // What the items of all lists in the line hold, and none; or null where one is not spelled out, holds a wildcard, or
  // is one of COMMANDS.
  #items() {
    const items = [...this.#text.matchAll(LIST)].flatMap(({ index }) => wordsOf(this.#text.slice(index + 2, this.#endOf(index + 1) - 1))).map(word => ITEM.exec(word));
    if (items.includes(null)) return null;
    let known = true;
    const spelled = text => text.replace(QUOTED, quoted => (quoted.startsWith("'") ? quoted.slice(1, -1) : quoted.slice(1, -1).replace(READ, (all, braced, plain) => {
      const values = this.#values.get(braced ?? plain) ?? [];
      known &&= values.length === 1 && this.#setters(braced ?? plain) === 1;
      return values[0] ?? '';
    })));
    const texts = items.flatMap(([, key, text]) => (READS_KEYS.test(this.#text) ? [key ?? '', text] : [text])).map(spelled);
    // An item may fall apart at its spaces, and at other places where the line says so, and a name be given one piece.
    if (SPLITS.test(this.#text)) return null;
    if (this.#commands.some(({ head, words, bare }) => FILLS.test(head) || (words.some(({ text }) => /^(?:for|select|set)$/.test(text)) && bare.includes('$')))) texts.push(...texts.flatMap(text => text.split(/\s+/)));
    return known && !texts.some(text => WILD.test(text) || text.split(/\s+/).some(word => COMMANDS.some(one => one.test(word)))) ? [...new Set(['', ...texts])] : null;
  }

  // Whether a command may do something else with a value it reads than with a plain word: it is the command, it brings a
  // link, or an item in its place makes a step up, a process's link or a path to Toolkit's folder.
  #steers({ part, words, head, set, opened }, items, folders) {
    if (part.opaque || part.nests || RUNS_HERE.test(head) || words.some(({ text }) => BRINGS.test(text) || MAKES_LINK.test(text))) return true;
    const plain = part.words.filter(({ fd, target }) => !fd && !target);
    const front = plain.slice(0, plain.length - words.length).map(word => ({ ...word, text: this.#filled(word) }));
    const files = part.words.filter(({ target }) => target).map((word, at) => ({ ...word, text: opened[at] }));
    const reads = [...front, ...words, ...files].filter(({ text, vars, lost }) => (vars || lost) && this.#withoutFree(text).search(UNREAD) >= 0);
    // What a program prints right in front of a value, or behind it, is one word with it.
    const end = part.at + part.raw.length;
    const around = this.#text.slice(Math.max(0, part.at - 1), part.at) + part.raw + this.#text.slice(end, end + 1);
    const near = this.#withoutFree(around);
    if (reads.some(({ text }) => meetsOutput(text)) || (reads.length > 0 && (/^\)\S*\$[\w{]/.test(near) || (near.endsWith('$(') && /\$[\w{]/.test(near.slice(0, -2).split(/\s/).at(-1)))))) return true;
    const lost = [...front, ...words, ...files].filter(word => word.lost);
    if (lost.some(({ text }) => CHANGED.test(text)) || (lost.length > 0 && UNKEPT.test(around.replace(/(?<!\$)'[^']*'/g, ''))) || plain.some(({ text }) => ONE_ITEM.test(text))) return true;
    // A name, or a function's own word, that is given a text put together with a value holds none of the items.
    const gives = set || this.#defines || words.some(({ text }) => SETTERS.test(text) || text === 'set');
    if (gives && reads.some(({ text }) => text.replace(PLAIN_SET, '').replace(UNREAD, '') !== '')) return true;
    if (reads.some(({ text }) => this.#leadsOff(text, items, folders))) return true;
    // A command by a value. Words that go on with a command in front are none, where that is spelled out; behind a
    // redirection at its front, any of them may be the command.
    if (this.#hasFront(part)) return false;
    return !set && (this.#order.goesOn(part) ? words : words.slice(0, 1)).some(({ text, lost }) => lost || text.includes('$'));
  }

  // Whether a part only goes on with the words of a command in front of it.
  #hasFront(part) {
    this.#led ??= new Set(this.#commands.filter(one => one.words.length > 0 && !one.set).map(one => one.part));
    return this.#led.has(this.#order.goesOn(part));
  }

  // Notes and gives whether there is more than is looked up.
  #past(more) { this.#beyond ||= more; return more; }

  // A text without the reads of names that hold no item.
  #withoutFree(text) {
    return text.replace(PLAIN_READ, (read, braced, plain, kept) => (this.#isFree(braced ?? plain ?? kept) ? '' : read));
  }

  // Whether a name holds no item of a list, since nothing in the line sets it, or only plain text does.
  #isFree(name) {
    if (this.#named === undefined) this.#named = this.#standing();
    return this.#named !== null && !this.#named.has(name) && !BY_SHELL.test(name);
  }

  // The names that stand in the line, but for the plain reads of them and those that only `NAME=text` or a loop over plain
  // words sets, or null where it may set any other: each command must be spelled out, and one that may set a name with all its words.
  // Named failure: looked for in every spelling bash has, the next one was missed each time (`O="-r -aP"; read $O`), and a line
  // that reaches Toolkit's folder ran.
  #standing() {
    if (JOINED.test(this.#whole)) return null;
    const spelled = word => word && !word.vars && !word.lost && !(word.open && /[*?[{]/.test(word.text)) && word.text.length <= MOST_BROUGHT;
    const parts = [...new Set(this.#commands.map(({ part }) => part))];
    const named = new Map();
    const plain = new Map();
    const add = (names, name) => names.set(name, (names.get(name) ?? 0) + 1);
    // Where the reading of a part ended: a command may stand `next`, one `gives` names, or its words set nothing (`done`).
    const ends = new Map();
    for (const part of parts) {
      // The items of a list are no command.
      if (this.#text.startsWith('=(', part.at - 2)) continue;
      let how = ends.get(this.#order.goesOn(part)) ?? 'next';
      const words = part.words.filter(({ fd, target }) => !fd && !target);
      for (const [at, word] of words.entries()) {
        const { text } = word;
        const [, name] = (how === 'next' && spelled(word) && SETS.exec(text)) || [];
        if (name) add(plain, name);
        if (how === 'gives') {
          // `mapfile -C` runs a text, as `coproc .` does a file. Behind an option's letters, each ending may be a name.
          if (!spelled(word) || RUNS_HERE.test(text) || /^-\w*C/.test(text)) return null;
          for (let letters = /^-\w(\w+)/.exec(text)?.[1]; letters; letters = letters.slice(1)) add(named, letters);
        } else if (REOPENS.test(text)) how = 'next'; else if (how !== 'next' || !IN_FRONT.test(text) || (word.lost && !SETS.test(text))) {
          if (how === 'next' && (RUNS_HERE.test(text) || (/^(?:for|select)$/.test(text) && words[at + 1] && !spelled(words[at + 1])) || (!spelled(word) && (word.lost || !/^\[\[?$/.test(text)) && !KEYED.test(text)))) return null;
          if (text === 'for' && words[at + 2]?.text === 'in' && words.slice(at + 1).every(spelled)) add(plain, words[at + 1].text);
          // Behind a plain format with no `%n`, `printf` only prints.
          const format = text === 'printf' && words[at + 1];
          how = 'done';
          if (spelled(format) && !/^-|%[^A-Za-z%(]*[hlLjzt]*n/.test(format.text)) break;
          if (format !== false || GIVES_NAMES.test(text)) how = 'gives';
        }
      }
      ends.set(part, how);
    }
    const standing = text => [...text.replace(READ, ' ').matchAll(EACH_NAME)].map(([name]) => name);
    for (const name of standing(this.#whole)) add(named, name);
    // One that quotes part in the line stands only in its word.
    for (const name of parts.flatMap(({ words }) => words.flatMap(({ text }) => standing(text)))) if (!named.has(name)) named.set(name, Infinity);
    // Each place where it stands sets it to plain text.
    for (const [name, times] of plain) if (named.get(name) === times) named.delete(name);
    return named;
  }

  // Whether a word that reads values leads somewhere that is not known, or to Toolkit's folder, with some of the items in
  // their places.
  #leadsOff(word, items, folders) {
    if (this.#judged.has(`read ${word}`)) return false;
    this.#judged.add(`read ${word}`);
    // A name that holds no item (`$PWD`, or what a program gave it) may be any folder in front of one.
    if (word.split(/\s+/).map(piece => piece.match(UNREAD) ?? []).some(reads => reads.length > 1 && reads.some(read => read.startsWith('$')))) return true;
    const around = word.split(UNREAD);
    if (/[{}$`]/.test(around.join(''))) return true;
    const ways = texts => items.length ** (texts.length - 1);
    const fits = count => this.#made + count * folders.length <= MOST_MADE && this.#lengths + word.length * count <= MOST_TEXT;
    const fill = ([first, ...rest]) => {
      this.#made += items.length ** rest.length * folders.length;
      this.#lengths += word.length * items.length ** rest.length;
      return rest.reduce((texts, piece) => texts.flatMap(text => items.map(item => text + item + piece)), [first]);
    };
    const whole = () => this.#past(!fits(ways(around))) || this.#anyOff(fill(around), folders);
    // The parts between its spaces are looked at one by one. They are all there is to it, where nothing is there that has a
    // space in its name and that the word as a whole may name: else each way to fill all of it is looked at too.
    const parts = [];
    for (const [at, text] of around.entries()) {
      const [first, ...rest] = text.split(/(\s+)/);
      if (at) parts.at(-1).texts.push(first); else parts.push({ gap: '', texts: [first] });
      for (let next = 0; next < rest.length; next += 2) parts.push({ gap: rest[next], texts: [rest[next + 1]] });
    }
    const count = parts.reduce((sum, { texts }) => sum + ways(texts), 0);
    if (count >= ways(around)) return whole();
    if (this.#past(!fits(count))) return true;
    const made = parts.map(({ texts }) => fill(texts));
    // A folder of a drive's own, or on a server, is not looked into.
    if (made.some(texts => texts.flatMap(pathsOf).some(text => /^(?:[A-Za-z]:(?![\\/])|[\\/]{2})/.test(text)))) return whole();
    // Behind the first part, only what an `=` stands in front of begins a path.
    return made.some(texts => this.#anyOff(texts, folders)) || (made.slice(0, -1).some((texts, at) => [...new Set(texts.flatMap(text => pathsOf(text).slice(at ? 1 : 0)))].some(text => this.#goesOn(text + parts[at + 1].gap, folders))) && whole());
  }

  // Whether something may be there whose name starts with the last one of a path that ends in a space.
  #goesOn(text, folders) {
    const cut = Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\')) + 1;
    const start = nameAs(text.slice(cut));
    return folders.some(folder => {
      const held = this.#holds(shellPath(folder, text.slice(0, cut) || '.'));
      this.#lengths += held?.length ?? 0;
      return held === null || this.#lengths > MOST_TEXT || held.some(name => name.startsWith(start));
    });
  }

  // The names with a space in them that a folder holds, none where it is not there, or null where that cannot be looked up.
  #holds(folder) {
    if (!this.#held.has(folder)) {
      let names = [];
      try { names = fs.readdirSync(folder).filter(name => /\s/.test(name)).map(nameAs); } catch (error) { if (!isMissing(error)) names = null; }
      this.#held.set(folder, names);
    }
    return this.#held.get(folder);
  }

  // Whether one of the texts that the items made is, or holds, a step up, a process's link or a path to Toolkit's folder.
  #anyOff(made, folders) {
    const texts = new Set(made.flatMap(text => [text, ...text.split(/\s+/)]).flatMap(pathsOf));
    return [...texts].filter(text => text && !this.#judged.has(text)).some(text => this.#judged.add(text) && (this.#past(namesOf(text).length > MOST_STEPS) || CLIMBS.test(text) || isProcessLink(text, false) || folders.some(folder => {
      if (this.#past(this.#reals.size > MOST_MADE)) return true;
      let place = shellPath(folder, text);
      // What is not there stands in the nearest folder that is.
      while (this.#real(place) === undefined && path.dirname(place) !== place) place = path.dirname(place);
      const real = this.#real(place);
      // On a disk that is not there, nothing is.
      return real === null || Boolean(real) && this.#leads(path.join(real, path.relative(place, shellPath(folder, text))), 0);
    })));
  }

  // Whether what stands in a "$(...)" prints only a count.
  #printsCount(inner) {
    const last = this.#partsOf(inner).reduce((found, part) => (found && found.at >= part.at ? found : part), null);
    return COUNTS.test(inner) && !(last.words[0].text === 'grep' && last.words.some(({ text, lost }) => lost || LISTS_NAMES.test(text)));
  }

  // Whether what stands in a "$(...)" prints only files that `ls` lists, each looked up here and neither a link nor a
  // folder, or what `gh` picks out, and no pattern of its own.
  #findsFiles(inner, targets) {
    if (/<|\$[\w{]/.test(inner)) return false;
    const folders = this.#foldersOf(targets);
    const linked = place => { const real = this.#real(path.dirname(place)); return real === null || (real !== undefined && path.relative(path.dirname(place), real) !== ''); };
    const file = text => !folders.some(folder => linked(shellPath(folder, text))) && this.#sources({ text }, folders, []).every(({ from }) => from !== null && !(from && this.#isFolder(from, folders)));
    return this.#partsOf(inner).every(({ words: [program, ...given] }, at) => {
      const texts = given.filter(word => !word.fd && !word.target).map(({ text }) => text);
      if (at > 0) return PASSES.test([program.text, ...texts].join(' '));
      if (program.text === 'gh') return !texts.some(text => /["']|^(?:-t|--template)/.test(text));
      return program.text === 'ls' && texts.every(text => (text.startsWith('-') ? !WILD.test(text) : file(text)));
    });
  }

  // The words of a command that may name a file, with what its redirections open.
  // What follows a $(...) stands in a part of its own there, and is no path from the root (`$(...)/../x`).
  #files({ part, words, head, opened }) {
    const tail = this.#text[part.at - 1] === ')' && /^[\\/]+\.\./.test(part.raw);
    const given = tail || MOVE.test(head) ? words.slice(1) : this.#unpicked(part, words, head);
    return [...(TEXT_ONLY.test(head) ? [] : SpelledLine.places(given).map(({ text }) => text)), ...opened].flatMap(text => this.#spread(text)).flatMap(pathsOf);
  }

  // The words without a sed script or an awk program that only picks lines by a pattern with `..` in it.
  #unpicked(part, words, head) {
    if (!Object.hasOwn(PICKS, head) || this.#renames) return words;
    let at = 1;
    while (PICKS_WITH[head].test(words[at]?.text ?? '')) at += 1;
    if (head === 'sed' && /^-[nErsuz]*e$/.test(words[at]?.text)) at += 1;
    // An option behind it may give the script, and then this is a file.
    else if (words.slice(at + 1).some(({ text }) => text.startsWith('-'))) return words;
    const script = words[at];
    // Outside quotes, bash reads a wildcard in it as a path.
    const picks = script && !script.vars && !script.open && script.text.includes('..') && PICKS[head].test(script.text) && ["'", '"'].some(quote => part.raw.includes(quote + script.text + quote));
    return picks ? words.filter(word => word !== script) : words;
  }

  // A path with the ones that bash makes of its braces.
  #spread(text) {
    if (!/^[\w./,{}*?$@+~:=%-]+$/.test(text) || !/\{[^{},]*,[^{}]*\}/.test(text)) return [text];
    const made = shellCommands(text).flatMap(({ words }) => words);
    this.#tooMany ||= made.length >= MOST_SPREAD;
    return [text, ...made];
  }

  // Whether a word goes through a process's link, or steps up out of a folder that has two readings: from the root, or
  // from any folder that a move before it may have led to, since a move may fail; behind an `&&`, nothing runs then.
  // Each folder in the root has two on Windows; elsewhere only one that is itself a link (`/bin`), or a link in it
  // (`/var/run`), and one that is not named plainly may be one.
  #climbsOut() {
    const windows = process.platform === 'win32';
    const looked = new Map();
    const twofold = names => {
      const text = `/${names.join('/')}`;
      if (!looked.has(text)) looked.set(text, names.some(name => !PLAIN_NAME.test(name)) || this.#found(text, '').some(({ from }) => from === null));
      return looked.get(text);
    };
    // Each folder the line may be in: how many names below the root it is (`at`), and the first two of them (`top`).
    const root = { at: 0, top: [] };
    const all = new Map();
    const note = (places, place) => places.set([place.at, ...place.top].join('/'), place);
    const start = rootNames(this.#cwd);
    note(all, start ? { at: start.length, top: start.slice(0, 2) } : { at: Infinity, top: [] });
    // Where a path leads to from one, with its names from the root (`full`) where it comes by it, or null where it
    // steps up out of a folder with two readings on its way.
    const walk = (names, { at, top }) => {
      let full = at === 0 ? names : null;
      for (const [place, name] of names.entries()) {
        if (name !== '..') { if (at < 2) top = [...top, name]; at += 1; continue; }
        if (windows ? at < 2 : at > 0 && at <= top.length && twofold(top)) return null;
        at = Math.max(0, at - 1);
        top = top.slice(0, at);
        if (at === 0) full ??= names.slice(place + 1);
      }
      return { at, top, full };
    };
    const leaves = (text, place, move) => {
      const names = namesOf(text);
      // From the root itself, a relative name is a disk or one of Git Bash's own folders.
      if (place.at === 0 && windows) return names[0] === '..' || isProcessLink(`/${text}`, false) || (/[\\/]/.test(text) && /^(?:[a-z]|cygdrive|tmp)$/i.test(names[0] ?? ''));
      const to = walk(names, place);
      return !to || Boolean(to.full && isProcessLink(`/${to.full.join('/')}`, move));
    };
    // Whether the line may be in /dev, or only in its shared memory, from where a step up leads there.
    let devices = '';
    const linksFromDevices = (text, move) => {
      const names = namesOf(text);
      const up = names.lastIndexOf('..');
      return [...(devices === 'dev' ? [names] : []), ...(up < 0 ? [] : [names.slice(up + 1)])].some(rest => isProcessLink(['/dev', ...rest, ...(move && rest.length ? ['.', 'x'] : [])].join('/'), false));
    };
    const [named] = NAMED_BY_PROGRAM.exec(unquoted(this.#text)) ?? [];
    if (named) return INSTEAD.path(named);
    // Behind `&&`, the folders the moves in front of it lead to, where each is a plain `cd`; else all of them.
    const chains = !this.#again && !STEERS.test(this.#text);
    let here = all;
    // Whether a command in front may have moved to a folder that is not among those (`$P`, `. ./f`, `popd`), and whether the
    // chain is sure all the same, since a plain `cd` from the root stands behind the last such command in it.
    let unseen = false;
    let sure = true;
    // Where the part starts from, and where it leads: each way to read it is the same one command.
    let starts = all;
    let led = new Map();
    let last = null;
    // What may run again is read a second time, from where the first time led.
    for (const command of this.#again ? [...this.#commands, ...this.#commands] : this.#commands) {
      const { part, head, words, set } = command;
      if (part !== last) {
        if (!(chains && last && this.#order.onlyAfter(last, part))) [here, sure] = [all, !unseen];
        [starts, led] = [here, new Map()];
      }
      last = part;
      const move = MOVE.test(head);
      const from = [...starts.values()];
      // Where a folder is itself a link, a file's `..` steps up from where it leads, but a plain `cd ..` goes back.
      const reads = move ? from : [...all.values()];
      for (const text of this.#files(command)) {
        const names = rootNames(text);
        if (devices && !names && linksFromDevices(text, move)) return INSTEAD.path(text);
        if (isProcessLink(text, false) || (names?.length && !walk(names, root))) return INSTEAD.path(text);
        if (!names && (CLIMBS.test(text) || reads.some(({ at }) => at === 0)) && !/^-|^\w+:\/\//.test(text) && reads.some(place => leaves(text, place, move))) return INSTEAD.path(text);
      }
      // A command that the line does not spell out may be a move too, whatever value it has.
      const [{ given = ':', vars = false, open = false, lost = false } = {}] = words;
      const spelled = set || TEXT_ONLY.test(given) || (PLAIN_NAME.test(given) && !vars && !open && !lost);
      if (MOVES_UNSEEN.test(head) || !spelled || (/^(?:mapfile|readarray)$/.test(head) && words.some(({ text }) => RUNS_AS_IT_READS.test(text)))) [here, unseen, sure] = [all, true, false];
      const target = move && words.slice(1).find(word => !MOVE_OPTION.test(word.text));
      const to = target?.text;
      if (!to) continue;
      const names = rootNames(to);
      const next = names ? [walk(names, root)] : from.map(place => (windows && place.at === 0 && namesOf(to).length ? null : walk(namesOf(to), place)));
      if (next.includes(null)) return INSTEAD.path(to);
      if (devices && !names && namesOf(to).includes('..')) devices = 'dev';
      for (const place of next) {
        const [first, second, ...rest] = (place.full ?? []).map(name => name.toLowerCase());
        // Nothing can move into /dev/null.
        if (first === 'dev' && !(second === 'null' && !rest.length)) devices = devices === 'dev' || second !== 'shm' || rest.includes('..') ? 'dev' : 'shm';
        note(led, place);
        note(all, place);
      }
      const plain = spelled && head === 'cd' && this.#order.isPlain(part) && !target.vars && !target.open && PLAIN_MOVE.test(to);
      // Any other move may go back to where the unseen one led (`cd -`).
      sure = plain ? sure || names !== null : !unseen;
      here = plain && sure ? led : all;
      if (all.size > MOST_READINGS) return INSTEAD.long;
    }
    return '';
  }

  // Whether the line moves into, or steps up out of, a link it makes, moves or copies.
  #links(targets) {
    // Each name that may be such a link (`from` null, or undefined where only a step up counts), or a folder brought from
    // `from`, which may hold links. A null name is not known, so any name that is not a folder already may be it.
    const made = [];
    // One name and source counts once, from the first command that brings it.
    const make = (name, from, at) => { if (!made.some(one => one.name === name && one.from === from)) made.push({ name, from, at }); };
    let folders = null;
    const last = text => namesOf(text).at(-1)?.toLowerCase();
    for (const [at, { part, words: given, head }] of this.#commands.entries()) {
      // Bash makes words of braces before it runs any, so an option, a source or the program itself may stand in them. Braces
      // that are not read here may give any word.
      const words = given.flatMap(word => { const [, ...made] = this.#spread(word.text); return made.length ? made.map(text => ({ ...word, text })) : [SPREADS.test(word.text) ? { ...word, text: ANY, lost: true } : word]; });
      // It may stand behind another program (`env mv`, `git mv`, `xargs cp`).
      const first = TEXT_ONLY.test(head) ? -1 : words.findIndex(({ text }) => BRINGS.test(text));
      const program = first < 0 ? '' : namesOf(words[first].text).at(-1).replace(/\.exe$/i, '');
      const rest = words.slice(first + 1);
      const operands = rest.filter(({ text }) => !/^-|^\/\/?[a-z]$/i.test(text));
      const makes = words.some(({ text }) => MAKES_LINK.test(text)) || (program === 'ln' && rest.some(({ text }) => /^-\w*s|^--sym/.test(text)));
      if (makes) for (const text of operands.flatMap(operand => operand.text.split(/["'\s]+/))) make(last(text), null, at);
      if (program !== 'mv' && !(/^(?:cp|rsync)$/.test(program) && rest.some(({ text }) => COPIES_LINKS.test(text)))) continue;
      folders ??= this.#foldersOf(targets);
      const into = operands.at(-1);
      // What stands behind a $(...) in it is a part of its own, so where it goes to is not known.
      if (this.#text[part.at + part.raw.length] === '(' && part.raw.endsWith('$')) make(null, null, at);
      // After a move, the line may stand in a folder that it brought itself.
      const stays = !this.#again && !(made.length && this.#commands.slice(0, at).some(command => MOVE.test(command.head)));
      // With `-t` the folder it goes to is an option's.
      const byOption = rest.some(({ text }) => /^-\w*t|^--ta/.test(text));
      const around = byOption || !into || into.lost || into.text.includes('$') || folders.some(folder => { const to = shellPath(folder, into.text); return folders.some(one => within(one, this.#real(to) ?? to)); });
      const whole = rest.some(({ text }) => /^-\w*T|^--no-target-directory$/.test(text));
      for (const source of byOption ? operands : operands.slice(0, -1)) {
        for (const { name, from } of this.#sources(source, folders, made, stays)) {
          if (around && (whole || HOLDS_ALL.test(source.text)) && from !== undefined) make(from && ANY, from, at);
          if (into && (name || !this.#isFolder(into.text, folders))) make(last(into.text), from, at);
          make(name, from, at);
        }
      }
      if (made.length > MOST_BROUGHT) return INSTEAD.long;
    }
    // The real folders (`at`) behind the names that the line has moved into so far, each in one that was brought (`root`).
    const stands = [];
    const through = (command, place) => this.#files(command).find(text => {
      const parts = namesOf(text);
      const names = parts.map(part => part.toLowerCase());
      const move = MOVE.test(command.head);
      if (!rootNames(text) && stands.some(stand => this.#through(stand, parts, move, stands))) return true;
      return made.some(({ name, from, at }) => {
        // Where it was moved away from, or before it was, the name is the one the guard has looked at.
        if (this.#again ? command === this.#commands[at] : place <= at) return false;
        if (name === null) return names.some((part, index) => part !== '..' && names[index + 1] === '..') || (move && !rootNames(text) && names[0] !== '..' && !this.#isFolder(text, folders));
        return this.#deeperIn(name, parts).some(deeper => (from ? this.#through({ root: from, at: from }, deeper, move, stands) : (from === null && move) || deeper.includes('..')));
      });
    });
    for (const [place, command] of this.#commands.entries()) {
      const text = through(command, place);
      if (text !== undefined) return INSTEAD.link(text);
    }
    return '';
  }

  // What the names of a path may name in a folder that was brought as `name`: what stands behind it, for ANY from each on.
  #deeperIn(name, parts) {
    if (name === ANY && parts.length > MOST_STEPS) { this.#tooMany = true; return []; }
    if (name === ANY) return Array.from({ length: Math.max(1, parts.length) }, (_, at) => parts.slice(at));
    const found = parts.findIndex(part => part.toLowerCase() === name);
    return found < 0 ? [] : [parts.slice(found + 1)];
  }

  // Whether a path from a real folder in one that was brought goes through a link, as bash takes each step, to where
  // Toolkit's folder may be reached, or cannot be followed. Where a move goes on from is noted in `stands`.
  #through({ root, at: from }, names, move, stands) {
    // One line may ask the same many times over.
    const key = JSON.stringify([root, from, move, names]);
    if (this.#asked.has(key)) return false;
    this.#asked.add(key);
    let at = from;
    let crossed = false;
    for (const name of names) {
      // Out of the folder that was brought, the guard knows the place.
      if (name === '..' && !crossed && at === root) return false;
      const next = name === '..' ? path.dirname(at) : path.join(at, name);
      at = this.#real(next);
      // No link stands behind a name that is not there.
      if (!at) return at === null;
      crossed ||= next !== at && path.relative(next, at) !== '';
      if (crossed && this.#leads(at, move ? Infinity : 0)) return true;
    }
    if (move && !stands.some(stand => stand.root === root && stand.at === at)) stands.push({ root, at });
    return false;
  }

  // What a source of a move or copy may bring: its name, and the real folder or file it is, or null where it is a link
  // or is not certain. It is undefined for one that is not there, and that nothing before it in the line brought.
  #sources({ text, lost }, folders, made, stays) {
    const names = namesOf(text);
    const name = names.at(-1)?.toLowerCase();
    // The folder the line stands in, where that is one of `folders` and holds none of Toolkit's.
    if (!lost && /^\.[\\/]*$/.test(text) && stays) return folders.flatMap(folder => this.#found(folder, '.')).map(one => (one.from && this.#leads(one.from, 0) ? { name: null, from: null } : one));
    if (lost || names.slice(0, -1).some(part => /[$*?[]/.test(part)) || /[$`]/.test(name ?? '$')) return [{ name: /[$*?[`]/.test(name ?? '$') ? null : name, from: null }];
    // One that the line brought itself is where that came from.
    const brought = made.filter(one => one.name === null || names.some(part => part.toLowerCase() === one.name) || (one.name === ANY && one.from)).flatMap(one => {
      if (!one.from) return [{ name, from: one.from }];
      return [...this.#deeperIn(one.name, names), ...(one.name === ANY && names.at(-1) === '..' ? [[]] : [])].flatMap(deeper => this.#found(path.join(one.from, ...deeper), name));
    });
    const here = folders.map(folder => shellPath(folder, text));
    if (!WILD.test(name)) {
      const found = [...brought, ...here.flatMap(place => this.#found(place, name))];
      return found.length ? found : [{ name, from: undefined }];
    }
    return [...brought, ...here.flatMap(place => {
      let entries;
      try { entries = fs.readdirSync(path.dirname(place), { withFileTypes: true }); } catch (error) { return isMissing(error) ? [] : [{ name: null, from: null }]; }
      return entries.filter(entry => globs(name, entry.name)).map(entry => ({ name: entry.name.toLowerCase(), from: entry.isSymbolicLink() ? null : path.join(path.dirname(place), entry.name) }));
    })];
  }

  #found(place, name) {
    try { return [{ name, from: fs.lstatSync(place).isSymbolicLink() ? null : this.#real(place) }]; } catch (error) { return isMissing(error) ? [] : [{ name, from: null }]; }
  }

  // Whether a text is a folder, and no link, in each folder the line may be in where it is there at all.
  #isFolder(text, folders) {
    const there = folders.flatMap(folder => { try { return [fs.lstatSync(shellPath(folder, text))]; } catch (error) { return isMissing(error) ? [] : [null]; } });
    return there.length > 0 && there.every(stat => stat?.isDirectory());
  }

  // A place through its links, undefined where it is not there, or null where it cannot be looked up.
  #real(place) {
    if (!this.#reals.has(place)) this.#reals.set(place, (() => { try { return fs.lstatSync(place, { throwIfNoEntry: false }) && fs.realpathSync.native(place); } catch (error) { return isMissing(error) ? undefined : null; } })());
    return this.#reals.get(place);
  }
}

module.exports = Object.freeze({ UnknownPlaces });
