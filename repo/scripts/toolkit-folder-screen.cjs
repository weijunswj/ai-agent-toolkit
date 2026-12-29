'use strict';

// Whether a shell line may reach Toolkit's own folder unseen, read from its text alone, for the time when the merge
// hold's folder check (ToolkitFolders in toolkit-merge-hold.cjs) could not answer: it threw, or its file did not load.
// The failure it prevents: the hooks then refused only what may be a merge or a push, so a line that the check would
// have refused ran in silence (#2366 row 86). Holding every line instead would stop all work on a computer whose check
// is broken, the look at what is wrong and Toolkit's own setup included.
//
// The rule: such a line still runs only if it starts outside Toolkit's folder, each move in it is a plain `cd` to a full
// path that is written out and is neither in Toolkit's folder nor above it, and it holds none of SIGNS.
// It is never narrower than the check: a test asks both about each line the check's own tests refuse. It is wider, so it
// is only asked after a failure, and by Codex's hook to choose the lines that are decided in a process of their own.
// A line that names Toolkit's folder plainly may run, as with a check that works: setup, which repairs it, is one. What
// names its saved files is held by the merge hold's and the hooks' own screens.
// It loads nothing but Node's own modules, since any other file may be what failed, and each test reads the text once.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// A plain move as it is written, and any word that may be a move. A path in double quotes holds no value and no command.
const PLAIN_MOVE = /(?<=^|[;&|\n({]|\b(?:then|do|else)\s)[ \t]*(?:cd|set-location)[ \t]+(?:"([^"$`\n]+)"|'([^'\n]+)'|([\w./:@+,=-]+))[ \t]*(?=$|[;&|\n)])/gi;
const FULL_PATH = /^(?:[A-Za-z]:[\\/]|\/(?!\/))/;
const STEP_UP = /(?<!\.)\.\.(?![\w.])/;
const SYSTEM_PLACE = /[\\/](?:proc|dev)(?![\w.-])(?![\\/]+(?:null|std(?:in|out|err)|tty)(?![\w\\/.-]))/i;
const READS_VALUE = /\$[\w{@*]/;
// A wildcard as it stands, or as `printf` and `$'...'` may be given it by its number.
const WILDCARD = /[*?[]|\\(?:[xuU]|0|[1-7][0-7])/;
// What gives a value in the line itself: a word that sets one, or a setting, but not behind an option (`-f name=x`),
// other than a shell's `-c`.
const GIVES_VALUE = /(?<![\w.$-])(?:export|declare|typeset|local|readonly|read|mapfile|readarray|printf|getopts|set|let)(?![\w.=-])|(?:^|[\s;&|({`"'])(?=[A-Za-z_])(?<!(?![ \t]--?[\w-]*c[ \t])[ \t]--?[\w-]+[ \t]+["']?)[A-Za-z_]\w*(?:\+?=|\[[^\][\n]*(?:\]\+?=|\[))/i;
// Whether a word in it may come to name a system place or a step up by the values it is put together from (`/p${x}c`, `$x.`,
// `$x$y`, or `/$x` beside a plain `proc`).
const READ = /\$\{\w+\}|\$\w+/g;
const PIECES = /^(?:[procdev]*|\.*)$/i;
function joinsPlace(text) {
  if (!READS_VALUE.test(text) || !(GIVES_VALUE.test(text) || /(?<![\w.$-])(?:for|select)(?![\w.=-])/i.test(text))) return false;
  return /(?<![\w.$-])(?:proc|dev)(?![\w.-])/i.test(text) || (text.match(/[\w.${}-]+/g) ?? []).some(word => {
    const reads = word.match(READ)?.length ?? 0;
    const rest = reads && word.replace(READ, '');
    return reads > 0 && PIECES.test(rest) && (reads > 1 || rest !== '');
  });
}
const BRINGS = /(?<![\w.$-])(?:ln|mv|cp|rsync|mklink|junction|symboliclink)(?![\w.=-])/i;
// Toolkit's folder by its name, and what may send a command there unseen once it is named: a shell that reads its script
// from a file, words read as a command, and a setting or another name that a move goes by.
const NAMED = /\.ai-agent-toolkit(?![\w.-])/i;
const SENDS = /(?<![\w.$-])(?:(?:ba|da|z|k)?sh|pwsh|powershell|cmd|eval|iex|invoke-expression|trap|alias|set-alias|new-alias|sal|nal)(?:\.exe)?(?![\w.=-])|(?<![\w$:])(?:CDPATH|OLDPWD|PWD|HOME)(?![\w.-])|auto_?cd|cd_?able_?vars/i;
const SIGNS = Object.freeze([
  // A move that is not such a plain one.
  text => /(?<![\w.$-])(?:cd|chdir|pushd|popd|set-location|sl|push-location|pop-location)(?![\w.=-])/i.test(text),
  // A step up, which may lead out of a folder in the root or of a link.
  text => STEP_UP.test(text),
  // A system path that points somewhere else (`/proc/self/cwd`, `/dev/fd/3`), but for the plain devices.
  text => SYSTEM_PLACE.test(text) || joinsPlace(text),
  // A value given in the line beside a wildcard, which it may hold.
  text => READS_VALUE.test(text) && WILDCARD.test(text) && GIVES_VALUE.test(text),
  // What brings a link, beside another command that may go through it.
  text => BRINGS.test(text) && /[;&|\n]/.test(text.trim()),
  // Toolkit's folder named beside what may send a command there.
  text => NAMED.test(text) && SENDS.test(text),
]);

const within = (folder, base) => { const relative = path.relative(base, folder); return relative === '' || !(relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)); };

// A folder through its links: what is not there stands in the nearest folder that is. One that cannot be looked up throws.
function realFolder(folder) {
  let current = path.resolve(folder);
  const rest = [];
  for (;;) {
    try { return path.join(fs.realpathSync.native(current), ...rest); } catch (error) { if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error; }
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

// Toolkit's own folder, as named and through its links.
const homes = () => { const home = path.join(os.homedir(), '.ai-agent-toolkit'); return [home, realFolder(home)]; };
const bothWays = folder => [folder, realFolder(folder)];

// Whether a shell call runs in Toolkit's own folder or inside it: the chat's folder, or a `workdir` or `cwd` of the tool,
// each also as a plain path. A folder that cannot be looked up counts as one.
function startsInside(input) {
  try {
    const base = typeof input?.cwd === 'string' && input.cwd ? path.resolve(input.cwd) : process.cwd();
    const args = input?.tool_input && typeof input.tool_input === 'object' ? input.tool_input : {};
    const named = ['workdir', 'cwd'].map(field => args[field]).filter(value => typeof value === 'string' && value);
    const folders = [base, ...named.flatMap(value => [shellFolder(base, value), path.resolve(base, value)])];
    const toolkit = homes();
    return folders.flatMap(bothWays).some(folder => toolkit.some(home => within(folder, home)));
  } catch { return true; }
}

// Whether a plain move goes to a folder that is neither in Toolkit's folder nor above it.
function leadsAway(target) {
  if (!FULL_PATH.test(target) || STEP_UP.test(target) || SYSTEM_PLACE.test(target)) return false;
  try {
    const toolkit = homes();
    return bothWays(shellFolder(process.cwd(), target)).every(folder => toolkit.every(home => !within(folder, home) && !within(home, folder)));
  } catch { return false; }
}

// Whether a line may reach Toolkit's folder unseen. `spelled` gives a text as the shell may read its words (`c"d"` as
// `cd`); cmd.exe drops a caret in a word. The plain moves go first: they are read as written.
function mayReach(text, { spelled }) {
  const left = String(text).replace(PLAIN_MOVE, (whole, double, single, bare) => (leadsAway(double ?? single ?? bare) ? ' ' : whole));
  const readings = [left, ...spelled(left)];
  if (left.includes('^')) readings.push(left.replaceAll('^', ''));
  return [...new Set(readings)].some(reading => SIGNS.some(sign => sign(reading)));
}

// The shell tools' names (SHELL_TOOL_NAMES in toolkit-shell-call.cjs, written out since that file may be what failed).
const SHELL_TOOLS = Object.freeze(['Bash', 'PowerShell', 'Monitor', 'mcp__terminal__run_in_terminal', 'exec_command', 'shell', 'local_shell']);

const strings = value => (typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(strings) : []);
// The line of a shell call: its command, else every text of the call.
function lineOf(input) {
  const args = input?.tool_input;
  const command = strings([args?.command, args?.cmd]);
  return (command.length ? command : strings(args)).join(' ');
}

const BROKE_OFF = 'Toolkit: the check of which folder this command reaches broke off before it had an answer, so the command was not run. Nothing is known to be wrong with the command: run the same command again. If it is held again, do the same work in smaller commands that write out the full path of each folder and file. If those are held too, say `setup toolkit` to repair the installed Toolkit.';

// Whether a call may go to Toolkit's folder unseen, by where it starts or by its line.
const callMayReach = (input, spelled) => startsInside(input) || mayReach(lineOf(input), { spelled });

// The answer of a hook whose folder check gave none: { deny }, or null for a call that is no shell call or cannot reach
// Toolkit's folder unseen. A call that cannot be read here is held.
function brokeOff(input, spelled) {
  if (!SHELL_TOOLS.includes(input?.tool_name)) return null;
  try { return callMayReach(input, spelled) ? { deny: BROKE_OFF } : null; } catch { return { deny: BROKE_OFF }; }
}

module.exports = Object.freeze({ BROKE_OFF, SHELL_TOOLS, brokeOff, callMayReach, mayReach, shellFolder, startsInside });
