'use strict';

// The one owner of the check on Toolkit's own folder (~/.ai-agent-toolkit). It reads two facts of a shell command: does it start
// in that folder, and does its text name it. The merge hold asks it about every shell call, both hooks ask it when the merge
// hold cannot answer, and Codex's hook asks it which calls to decide in a process of their own, so all give the same answer.
//
// The rule:
//   1. A command that names Toolkit's saved files is refused.
//   2. One that names the folder itself, or cuts its name off (`.ai*`), runs only if the whole line has a shape that is known to be
//      harmless (onlyShows): plain commands, of which that one just lists names (LOOK, FILTER) on the screen.
//   3. One that names another part of the folder runs, unless the path or a later step climbs back up to the folder itself.
//   4. One that starts in Toolkit's copy of its code runs, unless a step climbs up to the folder itself.
//   5. One that starts anywhere else in the folder runs only if all of it stands on the short written list (insideOnly), and in
//      the saved files' folder nothing runs.
//
// It does not follow a command: no values, links, loops or scripts are worked out, so a line that hides the folder is not seen.
// That is the owner's choice, since a new way to write a line then changes neither fact. A command whose folder nobody knows (one
// typed into a terminal that is already open) counts as started in the chat's folder, and its text is read all the same.
// It loads nothing but Node's own modules, since any other file may be what failed, and reads in step with the line's length.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const FOLDER_NAME = '.ai-agent-toolkit';
const CODE_COPY = 'source/ai-agent-toolkit';
const SAVED_FOLDER = 'user-state';

// Toolkit's saved files by name, and any setting or clearing of the session variable that tells a session another one started
// it. Searching for its bare name is fine; PowerShell variable and environment-provider references are refused too, reads included.
const SAVED_FILES = /merge-approvals|[\\/]\.ai-agent-toolkit[\\/]user-state\b|\bTOOLKIT_HOST_SESSION\s*=|(?:\bunset|-u|--unset(?:=|\s+)|\benv:\\?|\$env:|\bexport\s+-n\s+|\bdeclare\s+\+x\s+)\s*TOOLKIT_HOST_SESSION\b|\bSetEnvironmentVariable\s*\(\s*['"]TOOLKIT_HOST_SESSION['"]/i;
// The words of those files that no line may hold which starts in the folder, where a short name is enough.
const SAVED_WORDS = /user-state|merge-approvals|TOOLKIT_HOST_SESSION/i;
// Whether a text names them: by path, or the folder and `user-state` anywhere in it, read as two linear checks. It is also read
// without quotes and escapes, and with its carets dropped, as cmd.exe reads them and any shell can start cmd.
function namesSavedFiles(text) {
  const written = String(text);
  const spelled = written.includes('^') ? [written, written.replace(/\^/g, '')] : [written];
  return spelled.flatMap(one => [one, one.replace(/\\(.)/gs, '$1').replace(/['"`]/g, '')])
    .some(one => SAVED_FILES.test(one) || (/\.ai-agent-toolkit\b/i.test(one) && /\buser-state\b/i.test(one)));
}

// Where the folder's name stands: whole, or cut off behind `.ai` by a wildcard, a bracket or a value.
const NAMES = /\.ai-agent-toolkit(?![\w-]|\.\w)|(?<!\w)\.ai(?:-(?:a(?:g(?:e(?:n(?:t(?:-(?:t(?:o(?:o(?:l(?:k(?:i(?:t)?)?)?)?)?)?)?)?)?)?)?)?)?)?(?=[*?[{$])/gi;
// The commands that only show names, what may stand behind one in a pipe, and the options and uses of both that do more, also
// cut short (`--outp`), joined to other letters (`-ao`), or in a value or a set of options that this file does not read.
const LOOK = /^(?:ls|dir|find|stat|du|tree|test|\[|pwd|echo|printf|true|which|get-childitem|gci|test-path)(?=\s|$)/i;
const FILTER = /^(?:head|tail|wc|cut|uniq|tr|grep|sort|select-object|select-string)(?=\s|$)/i;
const DOES_MORE = /\s-(?:delete|exec|execdir|ok|okdir|fprint\w*|fls|o|-o(?:u(?:t(?:p(?:ut?)?)?)?)?|-com[a-z-]*|ov|outv\w*|pv|pi\w*)(?![\w-])|^printf\s+-v|^sort\s(?:.*\s)?-[a-z]*o|^tree\s(?:.*\s)?-[a-z]*[or]|^(?:find|tree|sort|uniq|printf)\s[^$]*\$|\s@\w|^uniq\s(?:.*\s)?(?!-|\d+(?:\s|$))\S/is;
const TO_NOWHERE = /[\d&]?>{1,2} *(?:\/dev\/null|\$null|&\d)(?![\w.\/-])/g;
// The other programs that may stand in a line with such a look (a command of the shell itself could move the shell's output, keep
// what was shown or give a name another meaning), a value that a line sets for itself, and the values it may use beside those.
const BESIDE = /^(?:cd|git|gh|node|npm|npx|python3?|cat|sed|awk|cut|diff|jq|rg|env|where|date|df|sleep|timeout|basename|dirname|realpath|readlink|base64|sha\d*sum|mkdir|touch|cp|mv|rm|tar|get-content|get-item|write-output|remove-item|copy-item)$/i;
const SETS = /^([a-z]{1,2})=\S*$/i;
const VALUES = /^(?:home|pwd|user|userprofile|temp|tmp|path|appdata|localappdata|null|claude_\w+|codex_\w+)$/i;
// A command that goes to a folder or makes a link to one, an option that names the folder a program works in, a command that
// keeps a path for later, and a line that can do a step again.
const GOES = /(?:^|[/.:])(?:cd|chdir|pushd|set-location|sl|push-location|setcurrentdirectory|ln|mklink|new-item|ni)$/i;
const WORKS_IN = /^-(?:\w*C(?=$|[~/.$]|[A-Za-z]:)|-?[\w-]*(?:[Cc]wd|[Dd]ir|[Dd]irectory|prefix|tree|root|folder)(?=$|=))/;
const KEEPS = /=|^(?:for|foreach|read|set)\b/i;
const LAST_WORD = /\$\{?_(?!\w)/;
const VALUE = /[$%]|\{\}/;
const REPEATS = /\b(?:for|while|until|select(?!-)|foreach|function|do)\b/i;
const REPEATED = /\bdone\b|\{/;
const CALLS = /\(\s*\)|[%=]\s*\{/;
const PLAIN_PATH = /^(?!-)[\w./:@+,~%#*?-]+$/;
// From inside the folder: a line of plain characters, a move to a named part, git that only reads, and Toolkit's own scripts.
const PLAIN_LINE = /^[\w \t\n./:@+,=&|;-]*$/;
const LISTED = [/^cd [\w-][\w.-]*(?:\/[\w.-]+)*$/, /^git -C [\w-][\w.-]*(?:\/[\w.-]+)* (?:status|log|rev-parse)(?=\s|$)/,
  /^node (?:current|source\/ai-agent-toolkit)\/(?:repo\/scripts|skills\/[\w-]+\/scripts)\/[\w-]+\.cjs(?=\s|$)/];

// How a shell writes quoted text, an escaped sign, a comment and a quote sign left over, and the signs that part commands outside those.
const BASH = { escape: /\\[\s\S]/g, parts: /"[^"\\]*(?:\\[\s\S][^"\\]*)*"|'[^']*'|\\[\s\S]|(?<=^|[\s;&|()])#[^\n]*|["']/g, signs: /[\n\r;&|`]/g };
const POWERSHELL = { escape: /`[\s\S]/g, parts: /"[^"`]*(?:`[\s\S][^"`]*)*"|'[^']*'|`[\s\S]|(?<=^|[\s;&|()])#[^\n]*|["']/g, signs: /[\n\r;&|]/g };
// One reading of a line: `text`, where a sign in quotes parts no commands (it becomes a blank, U+00A0, that parts words only, and a
// blank one that joins the parts of a path, U+2002), `flat`, where it does, `apart`, where a quote parts words too (`r'..'`), and
// `shape` (shapeOf).
function reading(raw, shell, plain) {
  const held = raw.replace(shell.parts, part => part.replace(shell.signs, '\u00a0').replace(/(?!^)[ \t]/g, '\u2002'));
  return { text: plain(held), flat: plain(raw), apart: plain(held.replace(/["']/g, ' ')), shape: () => shapeOf(raw, shell) };
}
// The line with what stands in quotes, behind an escape or in a comment as plain letters and blanks, or null where a sign is left that
// this file does not know: an open quote, a group, a substitution, or a value that VALUES does not hold and the line does not set.
function shapeOf(raw, { parts, escape }) {
  let known = true;
  const letters = part => part.replace(/[^\w.\/\\:~=*?[\]$-]/g, ' ');
  const text = raw.replace(parts, part => {
    if (part[0] === '#') return '';
    if (part.length === 1) { known = false; return ''; }
    if (part[0] === "'") return letters(part.replace(/\$/g, ' ')).trim() || 'x';
    if (part[0] !== '"') return letters(part[1]);
    const inside = part.slice(1, -1).replace(escape, sign => letters(sign[1]).replace('$', ' ')).replace(/\$\{(\w+)\}/g, '$$$1');
    if (/`|\$[({]/.test(inside)) known = false;
    return letters(inside.replace(/\$(?![\w?$^!#@*-])/g, ' ')).trim() || 'x';
  }).replace(TO_NOWHERE, ' ');
  const own = new Set([...text.matchAll(/(?:^|[\n;&])[ \t]*([a-z]{1,2})=/gi)].map(([, name]) => name));
  const values = text.replace(/\$(?:env:)?(\w+)|\$\?/g, (value, name) => (name === undefined || VALUES.test(name) || own.has(name) ? 'v' : '$'));
  return known && !/[^\w\s.\/\\:@+,=~%#*?^![\]>;|&-]|!(?![\s=])/.test(values) ? text : null;
}
const single = text => text.replace(/["']/g, '').replace(/\/{2,}/g, '/').replace(/\b(cd|chdir)(?=\.\.)/gi, '$1 ');
const escaped = text => single(text.replace(/`/g, '\n').replace(/\\(.)/gs, '$1').replace(/\\/g, '/'));
const powershell = text => single(text.replace(/`/g, '').replace(/\\/g, '/'));
// The ways a line may be read. In bash a backslash escapes a sign, and a doubled one stands for one that parts folders; an app's
// Bash tool may run PowerShell, where each backslash parts folders and the escape sign is a backtick; and cmd.exe drops a caret.
// One refused reading is enough.
function readings(raw, onlyPowerShell) {
  const spelled = raw.includes('^') ? [raw, raw.replace(/\^(?:\r?\n)?/g, '')] : [raw];
  return spelled.flatMap(text => {
    const bash = text.replace(/\\\n/g, '');
    const other = text.replace(/\r\n?/g, '\n').replace(/[\u201c-\u201e]/g, '"').replace(/[\u2018-\u201b]/g, "'").replace(/[\u2013-\u2015]/g, '-');
    return [...(onlyPowerShell ? [] : [reading(bash, BASH, escaped)]), reading(other, POWERSHELL, powershell)];
  });
}

const commandsOf = text => text.split(/\n|;|&&|\|\||&/).map(command => command.trim()).filter(Boolean);
const wordsOf = command => command.split(/[\s()]+/);

// Whether one piece of a pipe only shows names. A piece behind the first may also be a filter that does not name the folder.
const looks = (piece, behind) => !/[<>`(){}]/.test(piece) && !DOES_MORE.test(piece) && (LOOK.test(piece) || (behind && FILTER.test(piece) && piece.search(NAMES) < 0));
// The part of the folder that a name in a command goes on to, or '' where it is the folder itself.
function partOf(command, hit) {
  const from = hit.index + hit[0].length;
  const part = hit[0].toLowerCase() === FOLDER_NAME && /[\\/]/.test(command[from] ?? '') ? /^[\w.@+-]*/.exec(command.slice(from + 1, from + 257))[0] : '';
  return /^\.*$/.test(part) || /[*?[{$]/.test(command[from + 1 + part.length] ?? '') ? '' : part;
}
const names = text => (text.match(NAMES) || []).length;
// Whether a line has the one shape in which it may name the folder itself. As many names as in `text` must be left in its shape, so
// none stands where the shape shows only letters.
function onlyShows(shape, text) {
  if (shape === null || names(shape) !== names(text)) return false;
  return shape.split(/\n|;|&&|\|\|/).map(command => command.trim()).filter(Boolean).every(command => {
    const pieces = command.split('|').map(piece => piece.trim());
    if (![...command.matchAll(NAMES)].every(hit => partOf(command, hit))) return pieces.every((piece, at) => !piece.includes('&') && looks(piece, at > 0));
    return pieces.every(piece => {
      const own = piece.replace(/\d?>{1,2} *[^\s<>&]+/g, ' ').trim(); const [program] = own.split(/\s/, 1);
      return !/[<>&]/.test(own) && (SETS.test(own) || BESIDE.test(program) || LOOK.test(own) || FILTER.test(own));
    });
  });
}

// How many steps up a word writes: each `..` that is a whole part of a path, whatever sign stands around it (`['..'`, `+../`), or that a
// wildcard or a brace could make one (`.?`, `.*`, `{.,}.`, `[.].`). A range (`main..HEAD`), three dots and dots in a name are none.
const STEP = /^[{,[]*\.[.*?[\]{},]+$/;
const isStep = part => STEP.test(part) && !/^\.{3,}$/.test(part) && /\.[^.]*\.|[*?{]/.test(part);
const stepsOf = word => word.replace(/^-+[A-Za-z]+(?=[.{])/, '').split(/[^\w.*?[\]{},$]/)
  .filter(part => isStep(part) || (/[{,]/.test(part) && part.split(/[,{}]/).some(isStep))).length;

// The most steps up that a line can make: those of all its moves, of each option that names a folder and of each word that is no
// plain path, together, and of the one plain path with the most. A move in a loop may go all the way. `fromValue` counts only
// those that may start at a folder the line keeps in a value: all once a move goes to a value, else those of a command that works in
// one and of a word that holds one.
const goesToValue = text => text.split(/[\n;&|]+/).some(command => VALUE.test(command) && wordsOf(command).some(word => GOES.test(word)));
function climbs(text, fromValue = false) {
  let moved = 0, other = 0, most = 0;
  const all = !fromValue || goesToValue(text);
  for (const command of text.split(/[\n;&|]+/)) {
    const words = wordsOf(command);
    const move = words.some(word => GOES.test(word));
    const near = all || (VALUE.test(command) && words.some(word => WORKS_IN.test(word)));
    words.forEach((word, at) => {
      const steps = stepsOf(word);
      if (!steps || !(near || VALUE.test(word))) return;
      if (move) moved += steps;
      else if (PLAIN_PATH.test(word) && !WORKS_IN.test(words[at - 1] ?? '')) most = Math.max(most, steps);
      else other += steps;
    });
  }
  return moved && (CALLS.test(text) || (REPEATS.test(text) && REPEATED.test(text))) ? Infinity : moved + other + most;
}

// How deep in the folder a path behind its name ends, and whether a step in it may leave the folder.
function wayOf(way) {
  let depth = 0, leaves = false;
  for (const step of way.split('/')) {
    const up = step.includes('\u2002') ? 0 : stepsOf(step);
    depth += up ? -up : Number(step !== '' && step !== '.');
    leaves ||= up > 0 && depth <= 0;
  }
  return { depth, leaves };
}
// What a reading names: 'folder' for the folder itself where the line may do more than look, 'climbs' for a part of it from
// which the path or a later step leads back up, '' for neither.
function named({ text, apart, shape }) {
  let gone = Infinity, kept = Infinity, shows, toValue;
  for (const command of commandsOf(text.replace(TO_NOWHERE, ''))) {
    let read = 0, goes, keeps;
    const hits = [...command.matchAll(NAMES)];
    for (const [at, hit] of hits.entries()) {
      const from = hit.index + hit[0].length;
      if (!partOf(command, hit)) {
        shows ??= onlyShows(shape(), text);
        if (!shows) return 'folder';
        continue;
      }
      // A path in quotes may hold blanks, and goes on to the next name at most.
      if (wayOf(/^\S*(?:\u2002+\S*)*/.exec(command.slice(from, hits[at + 1]?.index))[0]).leaves) return 'climbs';
      if (hit.index < read) continue;
      // The path of one word is read once, from the first name in it.
      const way = /^\S*/.exec(command.slice(from))[0];
      read = from + way.length;
      const { depth, leaves } = wayOf(way);
      if (leaves || (/[{,:;=@]/.test(way) && way.split('/').some(stepsOf))) return 'climbs';
      goes ??= wordsOf(command).some(word => GOES.test(word) || WORKS_IN.test(word));
      toValue ??= LAST_WORD.test(text) || goesToValue(text);
      keeps ??= KEEPS.test(command) || toValue;
      if (goes) gone = Math.min(gone, depth);
      if (keeps) kept = Math.min(kept, depth);
    }
  }
  return [text, apart].some(one => (gone < Infinity && climbs(one) >= gone) || (kept < Infinity && climbs(one, true) >= kept)) ? 'climbs' : '';
}

// Whether a line that starts in the folder, but not in the code copy, is on the short written list.
function insideOnly(raw, onlyPowerShell) {
  const text = (onlyPowerShell ? raw.replace(/\\/g, '/') : raw).replace(/\r\n/g, '\n').replace(TO_NOWHERE, '');
  return PLAIN_LINE.test(text) && !SAVED_WORDS.test(text) && !wordsOf(text).some(stepsOf) && commandsOf(text).every(command => command.split('|').every((piece, at) => {
    const one = piece.trim();
    return looks(one, at > 0) || (!DOES_MORE.test(one) && LISTED.some(listed => listed.test(one)));
  }));
}

const within = (folder, base) => { const relative = path.relative(base, folder); return relative === '' || !(relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)); };

// A folder through its links: what is not there, or cannot be looked up, stands in the nearest folder above it that can.
function realFolder(folder) {
  let current = path.resolve(folder);
  const rest = [];
  for (;;) {
    try { return path.join(fs.realpathSync.native(current), ...rest); } catch { /* the folder above it may be there */ }
    const parent = path.dirname(current);
    if (parent === current) return path.resolve(folder);
    rest.unshift(path.basename(current));
    current = parent;
  }
}

// A folder a call names, resolved as the merge hold resolves it (shellPath in toolkit-shell-call.cjs, written out since
// that file may be what failed): a leading `~` is the home folder, and on Windows a Git Bash drive path (`/c/...`,
// `/cygdrive/c/...`, `/proc/cygdrive/c/...`) names that drive and `/tmp` the temp folder. A test keeps the two the same.
function shellFolder(base, value, { platform = process.platform, home = os.homedir(), temp = os.tmpdir() } = {}) {
  const paths = platform === 'win32' ? path.win32 : path;
  const text = String(value);
  const tilde = /^~(?:[\\/](.*))?$/s.exec(text);
  if (tilde) return paths.resolve(home, tilde[1] || '');
  if (platform === 'win32') {
    const drive = /^\/(?:(?:proc\/)?cygdrive\/)?([A-Za-z])(?:\/(.*))?$/s.exec(text);
    if (drive) return path.win32.resolve(`${drive[1].toUpperCase()}:\\`, drive[2] || '');
    const tmp = /^\/tmp(?:\/(.*))?$/s.exec(text);
    if (tmp) return path.win32.resolve(temp, tmp[1] || '');
  }
  return paths.resolve(base, text);
}

// The fields of a shell call, and the folder it starts in: its `workdir`, else its own `cwd`, else the chat's folder.
const argumentsOf = input => input?.tool_input ?? input?.toolInput;
function startOf(input) {
  const base = path.resolve(typeof input?.cwd === 'string' && input.cwd ? input.cwd : process.cwd());
  const args = argumentsOf(input);
  const own = [args?.workdir, args?.cwd].find(value => typeof value === 'string' && value);
  return own === undefined ? base : shellFolder(base, own);
}

// The line of a shell call: its command, else every text of the call. Of a shell started by a list of words, its script, or the
// whole list where the words before the script may name the folder or a step up.
const SHELL = /(?:^|[\\/])(?:bash|sh|zsh|dash|pwsh|powershell|cmd)(?:\.exe)?$/i;
const SCRIPT_NEXT = /^(?:-\w*c|-command|\/c)$/i;
const textsOf = value => (typeof value === 'string' ? [value] : Array.isArray(value) ? [listLine(value)] : value && typeof value === 'object' ? Object.values(value).flatMap(textsOf) : []);
function listLine(words) {
  const script = SHELL.test(String(words[0])) ? words.findIndex(word => SCRIPT_NEXT.test(String(word))) + 1 : 0;
  const before = words.slice(0, script).join(' ');
  return words.slice(/\.ai|\.\./i.test(before) ? 0 : script).flatMap(textsOf).join(' ');
}
function lineOf(input) {
  const args = argumentsOf(input);
  const command = [args?.command, args?.cmd].flatMap(textsOf);
  return (command.length ? command : textsOf(args)).join('\n');
}

// What a refusal says: the fact it rests on, and what to do instead.
const WRITE_OUT = 'To work in one part of it, write that part out, such as `~/.ai-agent-toolkit/source/ai-agent-toolkit`.';
const ELSEWHERE = 'Start the command in your repository instead (its `workdir`, where the call has one) and name each file by its full path.';
const REFUSALS = Object.freeze({
  saved: 'Toolkit\'s user-state files (merge approvals, GitHub observations and pending proposals) and its session variable must be read and changed only by Toolkit itself. Never act as the user.',
  folder: `this command names Toolkit's own folder (\`.ai-agent-toolkit\`, or a name cut off like \`.ai*\`), and only a plain listing of it may run, with nothing in the line that uses the result (a loop, \`$(...)\`, a file, another program). To search for the name, use the app's own search. For a message or a script that holds it, put the text in a file first and pass the file. ${WRITE_OUT}`,
  climbs: `a step up (\`..\`) in this command can reach Toolkit's own folder. Write the full path of the file or folder instead. ${WRITE_OUT}`,
  inside: `this command starts in Toolkit's own folder, where only a plain listing, \`cd\` to a named part, \`git -C <part> status\` and Toolkit's own scripts run, written without quotes, backslashes, values, wildcards or \`..\`. ${ELSEWHERE}`,
  feed: 'merge authority must come from the user, so commands that feed Toolkit\'s hook scripts a session-start event are refused.',
  savedInside: `this command starts in the folder of Toolkit's user-state files, where nothing runs. ${ELSEWHERE}`,
});

class ToolkitFolder {
  #home;

  // `home` is Toolkit's folder itself.
  constructor(home = path.join(os.homedir(), FOLDER_NAME)) { this.#home = realFolder(home); }

  // Why a shell call may not run, in words for the agent, or '' when it may. `onlyPowerShell` says that the call's tool runs
  // nothing but PowerShell.
  refusal(input, onlyPowerShell = false) { return REFUSALS[this.#broken(input, onlyPowerShell)] ?? ''; }

  // Which of the refusals above a call meets, or ''.
  #broken(input, onlyPowerShell) {
    const raw = lineOf(input);
    const read = readings(raw, onlyPowerShell);
    if ([raw, ...read.map(({ flat }) => flat)].some(namesSavedFiles)) return 'saved';
    const name = read.map(named).find(Boolean);
    if (name) return name;
    const start = realFolder(startOf(input));
    if (!within(start, this.#home)) return '';
    if (within(start, path.join(this.#home, SAVED_FOLDER))) return 'savedInside';
    if (!within(start, path.join(this.#home, CODE_COPY))) return insideOnly(raw, onlyPowerShell) ? '' : 'inside';
    const depth = path.relative(this.#home, start).split(path.sep).length;
    return read.some(({ text, apart }) => climbs(text) >= depth || climbs(apart) >= depth) ? 'climbs' : '';
  }
}

// Whether a line starts one of Toolkit's hook scripts with a session's start event, which the merge hold refuses while it works.
function feedsStart(line) {
  const text = line.replace(/['"\\^`]/g, '');
  return /(?<![\w-])node(?:\.exe)?\s/i.test(text) && (/toolkit-(?:\w{1,20}-)?session-start\.cjs/i.test(text) || (/toolkit-(?:[\w-]{1,40}-hook|merge-hold)\.cjs/i.test(text) && text.includes('SessionStart')));
}

// The answer of a hook whose merge hold gave none: { deny }, or null for a call that may run. `shellTools` holds the names of the
// app's shell tools.
function standIn(input, shellTools, onlyPowerShell = false) {
  if (!shellTools.has(input?.tool_name)) return null;
  const refusal = new ToolkitFolder().refusal(input, onlyPowerShell) || (feedsStart(lineOf(input)) ? REFUSALS.feed : '');
  return refusal ? { deny: `Toolkit: ${refusal}` } : null;
}

module.exports = Object.freeze({ REFUSALS, ToolkitFolder, namesSavedFiles, shellFolder, standIn });
