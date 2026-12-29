'use strict';

// Whether a shell line may reach Toolkit's own folder unseen, read from its text alone, for the time when the merge
// hold's folder check (ToolkitFolders in toolkit-merge-hold.cjs) could not answer: it threw, or its file did not load.
// The failure it prevents: the hooks then refused only what may be a merge or a push, so a line that the check would
// have refused ran in silence (#2366 row 86). Holding every line instead would stop all work on a computer whose check
// is broken, the look at what is wrong and Toolkit's own setup included.
//
// The rule: such a line still runs only if it starts outside Toolkit's folder, what each word in it stands for is written
// out, and each command is one of PROGRAMS or a plain `cd` to a full path that is neither in Toolkit's folder nor above it.
// Whatever cannot be read that way is held, so a spelling that nobody thought of is held too. A line that names Toolkit's
// folder that plainly still runs: so do the look at what is wrong there and setup, which repairs it.
// It holds far more than the check, so it is only asked after a failure, for a line too long to check, and by Codex's hook to
// choose the lines that are decided in a process of their own. A line that names Toolkit's saved files is held here too, however
// plain: the merge hold's own words for them are gone when its file is the one that failed.
// It loads nothing but Node's own modules, since any other file may be what failed, and reads the text once.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// The programs that a line may start. None moves the shell, gives a value or brings a link; one that does, or whose work is to
// run other commands (`find`, `xargs`, `cp`, `env`, any shell), stays out. Some here can run a command by an option (`node -e`,
// `npx -c`, `git rebase -x`): the working check lets those run too, so they are no way past it.
const PROGRAMS = new Set(('cat cmp curl cut date diff du echo file gh git grep head jq ls mkdir node npm npx pwd python python3 rg rm sed sha256sum sleep sort tail touch tr true uniq wc which '
  + 'get-childitem get-content get-date measure-object out-null out-string select-object select-string sort-object start-sleep test-path write-output').split(' '));
const MOVE = /^(?:cd|set-location)$/i;
// The text of a line piece by piece: blanks, what ends a command, what sends output or input elsewhere, and a part of a word.
// A part is plain characters, or whole in quotes, where bash and PowerShell read the same: no value (but the home folder by
// its name), no command, no quote mark behind a backslash, no line break but LF, and none of the marks PowerShell also takes for quotes.
const PIECE = /([ \t]+)|(&&|\|\|?|;|\r?\n)|(\d?>&\d|\d?>>?|<(?!<))|("(?:\$(?:HOME|\{HOME\})(?=[\\/]))?(?:[^"$`\\\0\r\u0085\u2028\u2029\u2018-\u201e]|\\[^"$`\0\r\n\u0085\u2028\u2029\u2018-\u201e])*"|'[^'\0\r\u0085\u2028\u2029\u2018-\u201e]*'|\$(?:HOME|\{HOME\})(?=[\\/])|[\w./:@%+,=~*?-]+)/y;
// How many moves of a line are looked up, since each asks the computer about its folder; a line with more is held.
const MOST_MOVES = 64;
const FULL_PATH = /^(?:[A-Za-z]:[\\/]|\/(?!\/))/;
// What a written-out word may not say: a step up, which may lead out of a folder in the root or of a link; a system path that
// points somewhere else (`/proc/self/cwd`, `-f/dev/fd/3`), unless the whole word is a plain device, while a folder of that name
// deeper in a path is one like any other (`/x/dev/app`), and the check reads braces in quotes as if they spread (`"/{d,p}ev"`, `"/usr/{a,.}{b,.}"`); another
// user's or an earlier folder (`~x`, `~-`); a word that moves, or that runs or renames others, and a
// setting that moves read: the check counts each behind any word (hiddenMoves, steersMoves and `opaque` in toolkit-merge-hold.cjs);
// PowerShell's `--%`, behind which it reads quotes another way; and Toolkit's saved files, whose names Codex's hook takes from here.
const STEP_UP = /(?<!\.)\.\.(?![\w.])|[\\/](?=[^\\/]*\{)[^\\/]*\.[^\\/]*\./;
const SYSTEM_PLACE = /(?:^(?:-[\w-]*)?|[^\w.~:*?\\/-]|(?<!^[A-Za-z]):)(?:[\\/][\\/.?]*)?[\\/](?:(?:proc|dev)(?![\w.-])|\w*\{)/i;
const MOVE_WORD = /(?:^|[\\/])(?:cd|chdir|pushd|popd|set-location|sl|push-location|pop-location|alias|set-alias|new-alias|sal|nal|r?bash|zsh|d?ash|k?sh|fish|pwsh|powershell|cmd|eval|invoke-expression|iex|trap)(?:\.exe)?$|auto_?cd|cd_?able_?vars/i;
const MOVE_SETTING = /(?:^|[^\w$:])(?:CDPATH|cdpath|OLDPWD|PWD|HOME)(?=$|:?=)/;
const DEVICE = /^\/dev\/(?:null|std(?:in|out|err)|tty)$/;
const OTHER_HOME = /(?:^|[=:,])~[^\\/]/;
// A wildcard before the last part of a path may go through a link, and one behind a dot may name `..`.
const WIDE = /^(?:[^*?]*[\\/=:,])?\.[*?]|^[^*?]*[*?][^\\/]*[\\/]/;
const AS_WRITTEN = /^--%$/;
const SAVED_FILES = /user-state|merge-approvals|TOOLKIT_HOST_SESSION/i;
const PLACES = [STEP_UP, SYSTEM_PLACE, OTHER_HOME, MOVE_WORD, MOVE_SETTING, AS_WRITTEN, SAVED_FILES];

// The commands of a line, each as its words: what a word stands for, whether it holds a wildcard outside quotes, and whether it
// is the file of a `>` or `<`, which is no word of the command wherever it stands (`cd 2>x` goes home, `> cat find .` runs find).
// Null for a line with anything in it that PIECE does not read.
function commandsOf(text) {
  const commands = [[]];
  let word = null;
  let file = false;
  for (let at = 0; at < text.length; at = PIECE.lastIndex) {
    PIECE.lastIndex = at;
    const [, , ends, sends, part] = PIECE.exec(text) ?? [];
    if (!PIECE.lastIndex) return null;
    if ((ends || sends) && file) return null;
    if (ends) commands.push([]);
    if (sends) file = !sends.includes('&');
    if (part === undefined) { word = null; continue; }
    if (!word) { commands.at(-1).push(word = { value: '', wild: false, file }); file = false; }
    const quoted = /^["']/.test(part);
    word.value += quoted ? part.slice(1, -1) : part;
    word.wild ||= !quoted && /[*?]/.test(part);
  }
  return file ? null : commands.filter(words => words.length);
}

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
  if (!FULL_PATH.test(target) || PLACES.some(place => place.test(target))) return false;
  try {
    const toolkit = homes();
    return bothWays(shellFolder(process.cwd(), target)).every(folder => toolkit.every(home => !within(folder, home) && !within(home, folder)));
  } catch { return false; }
}

// Whether a line may reach Toolkit's folder unseen.
function mayReach(text) {
  const commands = commandsOf(String(text));
  let moves = 0;
  return !commands || !commands.every(all => {
    const [program, ...own] = all.filter(({ file }) => !file);
    if (!program) return false;
    if (MOVE.test(program.value)) return (moves += 1) <= MOST_MOVES && all.length === 2 && own.length === 1 && !/[*?$`{}%]/.test(own[0].value) && leadsAway(own[0].value);
    return PROGRAMS.has(program.value.toLowerCase().replace(/\.exe$/, '')) && all.every(({ value, wild }) => DEVICE.test(value) || !(wild && WIDE.test(value)) && !PLACES.some(place => place.test(value)));
  });
}

const strings = value => (typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(strings) : []);
// The line of a shell call: its command, else every text of the call.
function lineOf(input) {
  const args = input?.tool_input;
  const command = strings([args?.command, args?.cmd]);
  return (command.length ? command : strings(args)).join(' ');
}

const BROKE_OFF = 'Toolkit: the check of which folder this command reaches broke off before it had an answer, so the command was not run. Nothing is known to be wrong with the command: run the same command again. If it is held again, do the same work in smaller, plain commands (such as `ls`, `cat`, `git` or `node`) that write out each folder and file in full, with no values, loops or brackets. If those are held too, say `setup toolkit` to repair the installed Toolkit.';

// Whether a call may go to Toolkit's folder unseen, by where it starts or by its line.
const callMayReach = input => startsInside(input) || mayReach(lineOf(input));

// The answer of a hook whose folder check gave none: { deny }, or null for a call that is no shell call or cannot reach
// Toolkit's folder unseen. `shellTools` holds the names of the app's shell tools. A call that cannot be read here is held.
function brokeOff(input, { shellTools }) {
  if (!shellTools.has(input?.tool_name)) return null;
  try { return callMayReach(input) ? { deny: BROKE_OFF } : null; } catch { return { deny: BROKE_OFF }; }
}

module.exports = Object.freeze({ BROKE_OFF, SAVED_FILES, brokeOff, callMayReach, mayReach, shellFolder, startsInside });
