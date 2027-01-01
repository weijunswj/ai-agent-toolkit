'use strict';

// The one answer both hooks give for a shell call while the merge hold cannot answer: its file is damaged, or it broke off.
// The folder rule answers as always. Beside it a line runs only if each of its programs is a plain word with its usual meaning, and
// none could merge, push or start a session unseen. The files the hold itself asks do the reading (toolkit-shell-call.cjs,
// toolkit-landing-reader.cjs), so a hidden part gets the answer it gets while the hold works. When one of those files cannot load
// or gives up, this throws and the hook refuses the call. Codex's hook also asks it which calls to decide in a process of their own.

const { REFUSALS, ToolkitFolder, lineOf } = require('./toolkit-folder-screen.cjs');
const { HostLaunches, hostProgram } = require('./toolkit-host-launch.cjs');
const { alwaysRefusedApi, mayHoldUnreadLanding } = require('./toolkit-landing-reader.cjs');
const { commandWord, readingContext, scriptCommands, scriptContext, shellOf, spellingReadings } = require('./toolkit-shell-call.cjs');
const { SHELLS, lastPart } = require('./toolkit-shell-piped.cjs');

const MERGE_CHECK_FAILED = 'the merge check failed, so this merge or push is refused, as is a command with a part that may hide one. Retry it; if this repeats, run `setup toolkit` to repair the Toolkit plugin.';
const MOST_SHELLS = 4; // named in one line: the hold itself stops reading at some count of nested ones
// A part that the shell fills in, one in a word that is only passed on, a script given to PowerShell in code, one joined to cmd's
// own option, a shell's own list of other names and a program started by a value, and the programs that give another one a new name.
const FILLED = /[$`*?]|\{[^{},]*\}|%\w+%/;
const PASSED_ON = /[$`]|%\w+%|\{\}/;
const IN_CODE = /\b(?:pwsh|powershell)(?:\.exe)?["'`)]*\s(?:(?![-/](?:c|command|f|file)\s)[^\n;|&]){0,400}?(?<=[\s"'`])[\p{Pd}/]e(?:c|n[a-z]*)?(?=[\s"'`:]|$)|\bcmd(?:\.exe)?\s[^\n]{0,200}\/[ck]\w|\bBASH_ALIASES\b|\|\s*(?:node|python\d?|perl|ruby)(?:\.exe)?(?:\s+-)?\s*(?=$|[;|&\n)])|\b(?:iex|invoke-expression)\s*\(|\s-\w*c\s+["']?\{\}|(?:^|[;|{(\n])[ \t]{0,64}&[ \t]{0,64}\(|\b(?:start-process|saps)\s[^\n;|&]{0,400}[$(@]/iu;
const RENAMES = /^(?:alias|set-alias|new-alias|sal|nal|doskey|hash|enable)$/;
// A hook script of Toolkit's started with settings of the line's own (for a session, see mayLand).
const OWN_SETTINGS = /\benv\s[^;|&\n]{0,200}toolkit-|(?:^|[\s;&|])\w{1,64}=[^\n]{0,400}toolkit-(?:merge-hold|[\w-]{1,30}-(?:hook|session-start))\b/i;
// The options of git and gh that take the next word, those of `gh api` whose value is no address and no method, and those of a write.
const OPTION_VALUE = /^(?:-[cCR]|--(?:git-dir|work-tree|namespace|repo|hostname))$/;
const API_BESIDE = /^(?:-[qtHfF]|--(?:jq|template|header|cache|field|raw-field|input))$/;
const API_WRITE = /^(?:-[XfF]|--(?:method|field|raw-field|input)\b)/;

// Whether one command could land something. The shared reader has read each script that is written out, so a shell that still stands
// here runs a file, which must be named plainly, or something that nobody reads.
function mayLand({ words: written, sourceWords = written }, shows) {
  const words = written.map(word => word.replace(/\$(?:HOME|PWD)\b|\$\{(?:HOME|PWD)\}/g, ''));
  const [program = '', ...rest] = words;
  const name = lastPart(commandWord(program)).replace(/\.exe$/, '');
  // What xargs gives, under the name the line gives it.
  const fed = /^(?:xargs|parallel)$/.test(sourceWords[0]) ? sourceWords.findIndex(word => /^-[IJ]/.test(word)) : -1;
  const given = fed < 0 ? '' : sourceWords[fed].slice(2) || sourceWords[fed + 1] || '';
  const filled = word => FILLED.test(word) || (given && word.includes(given));
  if (filled(program)) return rest.length > 0 || !shows(program);
  if (RENAMES.test(name) || (sourceWords.includes('env') && hostProgram(program))) return rest.length > 0;
  if (words.some(word => /\bapi\.github\.com\b/i.test(word) && PASSED_ON.test(word))) return true;
  if (name === 'parallel') return rest.some(word => /^(?:git|gh|hub)$/.test(lastPart(word)) || SHELLS.test(word));
  const own = rest.findIndex((word, at) => !/^[-+]/.test(word) && !(/^(?:git|gh)$/.test(name) && OPTION_VALUE.test(rest[at - 1])));
  const part = rest[own] ?? '';
  if (name === '.' || name === 'source' || SHELLS.test(name)) return (!part && !rest.some(word => /^--(?:version|help)$/.test(word))) || PASSED_ON.test(part) || (/^p/.test(name) && rest.some(word => PASSED_ON.test(word)));
  if (name !== 'git' && name !== 'gh' && name !== 'hub') return false;
  if (/^@/.test(part) || filled(part || rest.join('')) || (!part && /^(?:xargs|parallel)$/.test(sourceWords[0]))) return true;
  if (name === 'git') return part === 'push' || (rest.some(word => /^alias\./i.test(word)) && rest.some(word => PASSED_ON.test(word)));
  const address = rest.slice(own).filter((word, at, all) => !API_BESIDE.test(all[at - 1]) && PASSED_ON.test(word));
  return part === 'api' && (address.some(word => !word.includes('/')) || (address.length > 0 && rest.some(word => API_WRITE.test(word))));
}

// Whether a line starts one of Toolkit's hook scripts with a session's start event, which the merge hold refuses while it works.
function feedsStart(line) {
  const text = line.replace(/['"\\^`]/g, '');
  return /(?<![\w-])node(?:\.exe)?\s/i.test(text) && (/toolkit-(?:\w{1,20}-)?session-start\.cjs/i.test(text) || (/toolkit-(?:[\w-]{1,40}-hook|merge-hold)\.cjs/i.test(text) && text.includes('SessionStart')));
}

// PowerShell shows a value that stands alone, or a part of it, and runs none unless the line calls one or starts another shell.
const CALLS = /(?:^|[\s;|{(])[&.]\s*["'(]?[$@]|\b(?:pwsh|powershell|iex|invoke\w*|start\w*|create)\b/i;
const shownBy = (line, shell) => { const calls = CALLS.test(line); return value => !calls && (shell === 'powershell' ? /^\$\w+(?:\.\w+|\[.*)?$/.test(value) : /^\$_\.\w+$/.test(value) && line.includes(`${value}(`)); };

const places = new HostLaunches({ commandsOf: (text, shell, unread, how) => scriptCommands(text, readingContext(shell, how)), segmentOf: command => command.words, spelledOut: text => [text] });

function lineMayLand(input, line, shell) {
  if (/[\^\r]/.test(line) && /merge|push/i.test(line.replace(/["'^\r]/g, ''))) return true;
  if (spellingReadings(line).some(reading => OWN_SETTINGS.test(reading) || IN_CODE.test(reading)) || IN_CODE.test(line)) return true;
  const commands = scriptCommands(line, scriptContext(input)); const shows = shownBy(line, shell);
  if (commands.some(command => mayLand(command, shows))) return true;
  if ((line.match(/(?<![\w.-])(?:(?:ba|z|da|k)?sh|pwsh|powershell|cmd)(?=\s)/gi) ?? []).length > MOST_SHELLS) return true;
  if (shell !== 'powershell' && places.unreadScript(line, shell)) return true;
  const alwaysRefused = alwaysRefusedApi(() => 'main');
  return (/\bapi\b/i.test(line) && alwaysRefused(line)) || mayHoldUnreadLanding(line, { commands, shell, alwaysRefused });
}

// The answer of a hook whose merge hold gave none: { deny }, or null for a call that may run. `shellTools` holds the names of the
// app's shell tools, and `host` is the app's name, as the hold gets it.
function standIn(input, shellTools, host = null) {
  if (!shellTools.has(input?.tool_name)) return null;
  const line = lineOf(input); const shell = shellOf(input, host);
  const refusal = new ToolkitFolder().refusal(input, shell === 'powershell') || (feedsStart(line) && REFUSALS.feed) || (lineMayLand(input, line, shell) && MERGE_CHECK_FAILED);
  return refusal ? { deny: `Toolkit: ${refusal}` } : null;
}

module.exports = Object.freeze({ standIn });
