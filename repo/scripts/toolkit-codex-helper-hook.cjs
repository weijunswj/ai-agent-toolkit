#!/usr/bin/env node
'use strict';
const fs = require('node:fs');

// The decision modules load inside the guarded path, so a missing or broken module
// denies with the blocking exit status instead of crashing as a non-blocking failure.
const spawnNames = () => require('./toolkit-v3-native-helper-adapter-codex.cjs');

// Helper-launch enforcement applies in a Toolkit gate run: a session a Toolkit launcher started
// (launcher marker), the same rule the Claude hook uses. Elsewhere, governed repositories included,
// the hook makes no helper decision, since the rules let the main session start subagents outside
// gate work. Helper depth on Codex stays instruction-level: PreToolUse carries no caller-agent identity.
const LAUNCHER_MARKERS = ['TOOLKIT_GATE_ROLE', 'TOOLKIT_NATIVE_HELPER_BINDING', 'TOOLKIT_CLAUDE_TASK_PROFILE_SHA256'];
function governance(input, environment = process.env) {
  try { return require('./toolkit-governed-repo.cjs').governedRepo(input?.cwd, environment); }
  // Without the predicate, gate only when a launcher marker says this is a gate run.
  catch { return { governed: LAUNCHER_MARKERS.some(name => Boolean(environment[name])), root: null, gate_role: environment.TOOLKIT_GATE_ROLE || null }; }
}
function gateRun(environment = process.env) { return LAUNCHER_MARKERS.some(name => Boolean(environment[name])); }
function governed(input, environment = process.env) { return governance(input, environment).governed; }

// Governance: the same script is Codex's UserPromptSubmit hook, so it shares the helper
// hook's installed Windows launcher. In an undecided repository the governance question is attached
// once per session and nothing is held (toolkit-governance-gate.cjs); everywhere, an agent may not
// answer the governance question for the user. The gate loads inside the guarded path like the adapter.
const gate = () => require('./toolkit-governance-gate.cjs');
// The gate's never-act line, spelled out here because the gate module may be what failed to load.
const NEVER_OWNER = 'Never act as the user: do not answer the governance question yourself, start a session or script to answer it, or click a confirmation through a UI or computer use.';
// Inside a git repository? Used after a failure, so it must work without the gate module: a missing
// module still holds inside a repository (fail closed) and makes no decision elsewhere.
function insideRepository(cwd) {
  try { return gate().insideRepository(cwd); } catch { /* the plain walk below */ }
  try {
    let current = require('node:path').resolve(typeof cwd === 'string' && cwd ? cwd : process.cwd());
    for (;;) {
      if (fs.existsSync(require('node:path').join(current, '.git'))) return true;
      const parent = require('node:path').dirname(current);
      if (parent === current) return false;
      current = parent;
    }
  } catch { return true; }
}
// A plain git read of this repository (toolkit-plain-git-read.cjs, which also refuses Toolkit's own
// folder and its user-state, as the working checks do) in one of Codex's shell tools still runs when a
// check failed to load, so the agent can look at what is wrong. Its command is one string; a folder
// it names (workdir, cwd) is the chat's folder or one inside it; a shell it names is bash, sh,
// PowerShell or cmd.exe, the shells the reader's subset is written for. Anything else, or a reader
// that cannot load either, keeps the hold.
const PLAIN_READ_TOOLS = new Set(['Bash', 'exec_command', 'shell', 'local_shell']);
const PLAIN_READ_SHELLS = /^(?:bash|sh|powershell|pwsh|cmd)(?:\.exe)?$/i;
function plainRead(input) {
  try {
    const args = input && PLAIN_READ_TOOLS.has(input.tool_name) ? input.tool_input : null;
    if (!args || typeof args !== 'object' || typeof input.cwd !== 'string' || !input.cwd) return false;
    const present = field => args[field] !== undefined && args[field] !== null;
    const commands = ['command', 'cmd'].filter(present);
    if (commands.length !== 1) return false;
    if (present('shell') && !(typeof args.shell === 'string' && PLAIN_READ_SHELLS.test(require('node:path').win32.basename(args.shell)))) return false;
    const path = require('node:path');
    const base = path.resolve(input.cwd);
    const folders = [base];
    for (const field of ['workdir', 'cwd']) {
      if (!present(field)) continue;
      if (typeof args[field] !== 'string') return false;
      const folder = path.resolve(base, args[field]);
      const inside = path.relative(base, folder);
      if (inside.startsWith('..') || path.isAbsolute(inside)) return false;
      folders.push(folder);
    }
    return require('./toolkit-plain-git-read.cjs').plainGitRead(args[commands[0]], { folders });
  } catch { return false; }
}
function promptEvent(input) {
  return input?.hook_event_name === 'UserPromptSubmit' || (typeof input?.prompt === 'string' && !input?.tool_name);
}

// Native hook names: `spawn_agent` (V1 `multi_agent` and the default namespace), the `Agent`
// alias, and the flattened V2 `multi_agent_v2` name `<namespace>spawn_agent` for any host-valid
// namespace, hyphenated ones included (`collaborationspawn_agent`, `multi-agentspawn_agent`).
// One deadline per call, shared by the merge hold's and closure guard's GitHub reads: a merge with
// several closing issues reads GitHub one call after another at about 1 s each. Codex stops this hook
// at its 120 s timeout (hooks.json), so the hook answers first; a call that reads no GitHub returns at once.
const CODEX_DEADLINE_MS = 90000;
async function decide(input, environment = process.env, { transport } = {}) {
  const deadline = require('node:perf_hooks').performance.now() + CODEX_DEADLINE_MS;
  // scopeProofs: one merge scope (a refresh's copy proof included) per call, shared by both passes.
  // bashMayBePowershell: Codex's Bash tool may run PowerShell on Windows.
  const shared = { deadline, transport, evidenceResponses: new Map(), scopeProofs: new Map(), host: 'codex', bashMayBePowershell: true };
  let governanceDenial;
  try { governanceDenial = new (gate().ToolGate)().decide(input || {}); } catch {
    governanceDenial = insideRepository(input?.cwd) && !plainRead(input) ? { deny: `Toolkit: the governance check failed, so nothing runs in this repository until it works again. ${NEVER_OWNER}` } : null;
  }
  if (governanceDenial) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: governanceDenial.deny } };
  // Merges: the merge hold, a tripwire that waits for the user's own "merge N" (toolkit-merge-hold.cjs), in every folder.
  const mergeDenial = mergeDecision(input, { ...shared, consume: false });
  if (mergeDenial) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: mergeDenial.deny } };
  // Shell commands, under any of the shell tool names Codex may report: refuse AI attribution in
  // commits and pull requests, force pushes, and pushes that carry a credential or could not be checked.
  // Codex's top-level cwd is the chat's folder, which may not be where a call with no workdir runs.
  if (require('./toolkit-shell-call.cjs').ShellCall.isShellTool(input?.tool_name)) {
    const attribution = require('./toolkit-attribution-guard.cjs').attributionDecision(input, { sessionFolderOnly: true });
    if (attribution?.hookSpecificOutput?.permissionDecision === 'deny') return attribution;
  }
  let closure;
  try { closure = require('./toolkit-issue-closure.cjs').issueClosureDecision(input, shared); }
  catch {
    try { if (require('./toolkit-shell-call.cjs').closureWriteCandidate(input, shared)) closure = { deny: 'Toolkit: the issue closure check is unavailable, so this GitHub write is refused. Run setup toolkit to repair the plugin, then retry.' }; }
    catch { closure = { deny: 'Toolkit: executable command reader is unavailable. Run setup toolkit to repair the plugin.' }; }
  }
  if (closure) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: closure.deny } };
  const finalMergeDenial = mergeDecision(input, shared);
  if (finalMergeDenial) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: finalMergeDenial.deny } };
  if (require('./toolkit-shell-call.cjs').ShellCall.isShellTool(input?.tool_name)) return {};
  if (!gateRun(environment)) return {};
  const state = governance(input, environment);
  if (!state.governed) return {};
  if (!spawnNames().isCodexSpawnRequest(input?.tool_name)) return {};
  // No helper launches: the Toolkit helper presets and the stack's helper routes are retired, and
  // Codex does not have the subagent cost check yet, so a Codex gate run does the work itself
  // (owner pick 2A on #1466).
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: CODEX_GATE_NO_HELPERS } };
}
const CODEX_GATE_NO_HELPERS = 'Toolkit: Codex gate runs start no helpers yet; do the work in this session.';

// The merge hold's decision, failing closed for a call that may merge when the module cannot run.
// When it cannot even load, a call plainRead proves a plain git read neither merges nor pushes, so its
// words or folder (`git log -- merge-notes.md`) do not hold it.
function mergeDecision(input, options = {}) {
  try { return require('./toolkit-merge-hold.cjs').decide(input || {}, { host: 'codex', loneLanding: (...args) => require('./toolkit-lone-landing.cjs').hookCheck(...args), reviews: () => require('./toolkit-merge-train-finder.cjs'), closingReads: (...args) => require('./toolkit-closing-read.cjs').closingRead(...args), ...options }); } catch {
    let mayMerge = true;
    try { mayMerge = require('./toolkit-merge-hold.cjs').mayMerge(input || {}); } catch { mayMerge = !plainRead(input) && mentionsMergeOrPush(input); }
    return mayMerge || hidesLanding(input) ? { deny: 'Toolkit: the merge check failed, so this merge or push is refused. Retry it; if this repeats, run `setup toolkit` to repair the Toolkit plugin.' } : folderStandIn(input);
  }
}
// The merge hold gave no answer, so the owner of the folder rule is asked for its own (toolkit-folder-screen.cjs); when that
// file cannot load either, each shell call but a plain git read is refused.
function folderStandIn(input) {
  try { return require('./toolkit-folder-screen.cjs').standIn(input, SHELL_TOOL_NAMES); } catch { return SHELL_TOOL_NAMES.has(input?.tool_name) && !plainRead(input) ? { deny: FOLDER_CHECK_DAMAGED } : null; }
}
const FOLDER_CHECK_DAMAGED = 'Toolkit: files of the check on Toolkit\'s own folder are missing or damaged, so the command was not run. Nothing is known to be wrong with the command: run it again once. If it is held again, repair Toolkit: update or reinstall its plugin in this app.';

// The screen when the merge hold cannot load: the call's text names merge or push, as written or as
// the shell may spell its words (spellingReadings in toolkit-shell-call.cjs, written out here because
// that module may be what failed): `git pu"sh"`, `git pus$'\x68'` and `git pu{sh,}` run git push.
const SPELLING_MARKS = /["'`\\$\u2018-\u201e]/g;
const LINE_CONTINUATION = /[\\`](?:\r?\n|(?:\\r)?\\n)/g;
const CHARACTER_ESCAPE = /\\(?:x([0-9A-Fa-f]{1,2})|u([0-9A-Fa-f]{1,4})|U([0-9A-Fa-f]{1,8})|([0-7]{1,3}))/g;
const BRACE_SEQUENCE = /^(?:(-?\d{1,9})\.\.(-?\d{1,9})|([A-Za-z])\.\.([A-Za-z]))(?:\.\.(-?\d{1,9}))?$/;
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
function spellingReadings(text) {
  const spelled = String(text).replace(LINE_CONTINUATION, '').replace(CHARACTER_ESCAPE, (match, hex, short, long, octal) => {
    const code = octal === undefined ? parseInt(hex ?? short ?? long, 16) : parseInt(octal, 8);
    return code <= 0x10ffff ? String.fromCodePoint(code) : '';
  }).replace(SPELLING_MARKS, '');
  const readings = [String(text).replace(SPELLING_MARKS, ''), spelled];
  if (spelled.includes('{')) readings.push(braceReading(spelled, ' '), braceReading(spelled, ''));
  return readings;
}
// A landing with neither word in it counts too: a repository sync, GitHub's merge queue, a write to a branch's
// ref (FILLED_REF where it is filled in), and gh given its words by xargs or parallel (fedGh).
const LANDS = /merge|push|\brepo[^\S\n][^;|&\n]{0,200}\bsync\b|\bgit\/refs\/heads\/|\b(?:updateRefs?|enqueuePullRequest)\b/i;
// The words xargs or parallel gives gh stand nowhere in the text, so any gh on its line counts. On a later line (a
// script of `sh -c`) a gh counts unless its own words, past its repository and host, are written out whole, so under an
// xargs line `gh pr view 5`, `gh -R o/a issue list` and `gh --version` pass, and `gh pr me{} 5` and `gh alias {}` do
// not. Every repeat here is bounded, so the read stays linear.
const GH_OPTIONS = '(?:\\s{1,64}(?:-R\\s{0,64}=?|--(?:repo|hostname)(?:=|\\s{1,64}))[^\\s=-]\\S{0,200}){0,4}';
const GH_WORD = '[a-z][a-z-]{0,64}(?![\\w\\x01$`{%!*?[-])';
// An API write on such a line whose filled-in part may make it a merge: its whole path (gh api -X PUT {}), a pull
// request's number or last word (pulls/5/{}), or part of a word right after the repository (repos/o/a/me{}). A query may
// follow the path, and gh reads a method in any letters.
const API_WORDS = '[^;|&\\n]{0,200}';
const API_METHOD = `${API_WORDS}\\s(?:-i{0,4}X|--method)[\\s="'\\\\]{0,4}`;
const WORD_END = '["\'\\\\]{0,4}(?=[\\s;|&)}?#]|$)';
const FED_PULL = `${API_WORDS}pulls/(?:[\\w.-]{0,64}\\x01[\\w.{}\\x01-]{0,66}|[\\w.{}\\x01-]{1,66}/m?[erg]{0,3}\\x01[\\w{}\\x01]{0,66})${WORD_END}`;
const FED_BRANCH = `${API_WORDS}repos/[^\\s/]{1,100}/[^\\s/]{1,100}/(?:m[a-z-]{0,13}\\x01[\\w{}-]{0,66}|\\x01s)${WORD_END}`;
const FED_PATH = `(?!${API_WORDS}\\brepos(?:itories)?/)${API_WORDS}\\s["'\\\\]{0,4}(?:https?:/{1,2}[^\\s/]{1,64})?/?(?:\\x01[\\w{}]{0,66}){1,4}${WORD_END}`;
const FED_API = `(?=${API_WORDS}\\x01)(?:(?=${API_METHOD}[Pp][Uu][Tt]\\b)${FED_PATH}|(?=${API_METHOD}(?:[Pp][Uu][Tt]\\b|\\x01)|${API_WORDS}\\s\\x01\\w{0,64}\\s)(?:${FED_PULL}|${FED_BRANCH})|(?=${API_METHOD}[Pp][Oo][Ss][Tt]\\b|${API_WORDS}\\s-[fF])${FED_BRANCH})`;
// What the shell fills in by its own words ($@, $*) or a substitution, as one mark, so the patterns above read it.
const filled = (text) => text.replace(/\x01(?:[@*#?!-]|\([^()\n]{0,200}\))/g, '\x01');
const PLAIN_GH = new RegExp(`${GH_OPTIONS}\\s{1,64}(?:(?!(?:pr|repo|alias)\\b|api\\b${FED_API})${GH_WORD}|(?:pr|repo)${GH_OPTIONS}\\s{1,64}${GH_WORD}|alias\\s{1,64}(?!import\\b)${GH_WORD}(?![^;|&\\n]{0,200}[\\x01{%])|--(?:version|help)\\b)`, 'y');
function fedGh(text) {
  let fedFrom = -1; let sameLine = false;
  for (const { 0: found, index } of text.matchAll(/\b(?:xargs|parallel|[gG][hH])\b|[;|&\n]/g)) {
    if (/^[xp]/.test(found)) { fedFrom = index + found.length; sameLine = true; }
    else if (found === '\n') sameLine = false;
    else if (/^[;|&]/.test(found)) fedFrom = -1;
    else if (fedFrom >= 0 && index - fedFrom <= 200) { PLAIN_GH.lastIndex = index + 2; if (sameLine || !PLAIN_GH.test(text)) return true; }
  }
  return false;
}
// The name xargs or parallel puts its input in, when it is not {} (-I X, -iX, --replace=X).
const FED_NAME = /\b(?:xargs|parallel)(?:\s{1,16}-[\w-]{1,32}(?:=\S{0,64}|\s{1,16}\d{1,9})?){0,8}?\s{1,16}-(?:\w{0,16}[IJ]\s{0,16}|i|-replace=)([\w%@]{1,64})/;
const named = (text) => { const name = FED_NAME.exec(text)?.[1]; return name ? text.replace(new RegExp(`(?<!-)${name}`, 'g'), '\x01') : text; };
// The screen reads the call as JSON, where a line break, a return and a tab are a backslash and a letter: the text
// with them as line ends and a blank, so the word after one stands by itself (`mutation {\n updateRef(...)`).
const brokenLines = (text) => text.replace(/\\\\(?:\\r)?\\n/g, '').replace(/\\([nrt])/g, (match, letter) => (letter === 't' ? ' ' : '\n'));
// The same ref write with any part of its path filled in (`git/refs/$R`, `$G/refs/$H/main`) or of its GraphQL
// field's name (`${M}Ref(input: ...)`), \x01 standing where the shell or find's {} fills in. Each counts only beside an
// API call's own words, and a path only beside a write's, so `cat .git/refs/$B` passes, and `ls "$D/heads/"` with an API read.
const FILLED_REF = /\bgit\/(?:refs\/)?[\w.-]{0,64}[\x01%]|\/git[\x01%]|\/git\/refs\/heads\b|(?:\x01[\w{}:.[\]@*]{0,66}|[%)}])\/(?:(?:refs\/)?heads[/\x01%]|refs(?:\/[\w.-]{0,64})?[\x01%])/i;
// A method that writes, or one that is filled in (`$O` before the path may be `-X PATCH`), or a field.
const API_WRITE = /\s-i{0,4}(?:[fF]|X(?!["'\s=]{0,4}(?:GET|HEAD|DELETE)\b))|\s--(?:method|(?:raw-)?field|input)\b|\b(?:PATCH|POST|PUT)\b|\bapi\s[^;|&\n]{0,200}\x01[\w{}:.[\]@*]{0,66}\s+\/?(?:repos(?:itories)?\/|\x01[\w{}:.[\]@*]{0,66}\/)/;
const FILLED_FIELD = /\x01(?:\{\w{1,64}\}|\w{1,64})\w{0,80}\s{0,20}\(/;
const landsIn = (text) => LANDS.test(text) || (/\bapi\b/i.test(text) && FILLED_REF.test(text) && API_WRITE.test(text)) || (/\bgraphql\b/i.test(text) && /\bmutation\b/.test(text) && FILLED_FIELD.test(text));
function mentionsMergeOrPush(input) {
  let text;
  try { text = JSON.stringify(input || {}); } catch { return true; }
  // The spelling readings drop the marks of what the shell fills in, so they also read the text with those kept.
  const spelled = (one) => [one, ...spellingReadings(one), ...spellingReadings(one.replace(/\$(?=[\w{(@*#?!])|`|\{\}/g, '\x01'))];
  // A backtick with no command after it closes a pair, so in x=`gh pr list` the word list is whole.
  const lined = spelled(brokenLines(text).replace(/`(?![\w$./(~])/g, ' '));
  lined.push(...lined.map(named));
  if (lined.some((one) => fedGh(one) || fedGh(filled(one)))) return true;
  const readings = [...new Set([...spelled(text), ...lined])];
  // GitHub decodes a path's percent escapes (`git/refs/heads%2Fmain`) and reads a doubled slash as one.
  const paths = readings.flatMap((reading) => [reading, reading.replace(/%([2-7][0-9A-Fa-f])/g, (match, hex) => String.fromCharCode(parseInt(hex, 16)))]);
  return [...new Set(paths)].some((reading) => landsIn(reading.replace(/\/{2,}/g, '/')));
}
// What a call hides from the words above, while the merge hold is broken: a shell call that reaches GitHub, pushes or starts a
// program or a shell with a part that cannot be read (\x01: a value, a substitution, what xargs gives) is held, since that part may
// be the merge or the push. So is an encoded script, and a session or a hook of Toolkit's started with settings of the line's own.
const PLAIN_GIT = /(?:\s{1,64}(?:-C\s{1,64}[^\s-]\S*|--?(?!c\b|config-env|exec-path)[a-z][^\s\x01]*)){0,8}\s{1,64}(?!(?:config|submodule|rebase|bisect|filter-branch)\b)[a-z][a-z-]*(?![\w\x01{%*?[])/y;
const UNREAD_PROGRAM = /^\s*(?:(?:do|then|else|env|exec|command|sudo|nohup|time|[({!])\s+|\w+=\S*\s+)*[\w./~-]{0,64}\x01(?![\w:.{}[\]]*\s*[-+]?=)|\x01\(\s*\x01|\b(?:xargs|parallel)(?:\s+-\S+(?:\s+\d+)?){0,16}\s+\x01/;
const UNREAD_SCRIPT = /(?<![\w.-])(?:(?:(?:ba|z|da|k)?sh|pwsh|powershell|cmd|eval|iex|invoke-expression)(?:\.exe)?(?:\s+[-/][^\s\x01]*){0,16}\s*(?:$|[<(]|[\w./~-]{0,64}\x01)|(?:node|python\d?|perl|ruby)(?:\.exe)?(?:\s+-)?\s*$)/i;
const OWN_SETTINGS = /\benv\s[^;|&\n]{0,200}(?:claude|codex|toolkit-)|(?:^|[\s;&|])\w{1,64}=[^\n]{0,400}toolkit-(?:merge-hold|governance-hook|codex-helper-hook|codex-session-start)\b/i;
const encoded = (text) => /\b(?:pwsh|powershell)\b/i.test(text) && /\s[\p{Pd}/]e(?:c|n[a-z]*)(?=[\s:]|$)/iu.test(text);
const texts = (value) => (typeof value === 'string' ? value : value && typeof value === 'object' ? Object.values(value).map(texts).join(Array.isArray(value) ? ' ' : '\n') : '');
function hidesLanding(input) {
  if (!SHELL_TOOL_NAMES.has(input?.tool_name)) return false;
  const text = texts(input.tool_input);
  // cmd.exe drops a caret and takes a command that is joined to its /c, and Git Bash drops a return.
  if (/[\^\r]|\bcmd(?:\.exe)?\s[^\n]{0,200}\/[ck]\w/i.test(text) && landsIn(text.replace(/["'^\r]/g, ''))) return true;
  const marked = text.replace(/\$(?!HOME\b|\{HOME\})(?=[\w{(@*#?!])|`(?=[\w$./(~])|\{\}|\{(?=[^{}\s]{0,200},)|%(?=\w{1,64}%)|(?<=\s)@(?=\w)/g, '\x01');
  return [...new Set(spellingReadings(marked).flatMap((one) => [one, named(one)]).map((one) => filled(one).replace(/\s-[IJ]\s*\x01/g, ' -I')))].some((reading) => {
    if (encoded(reading) || OWN_SETTINGS.test(reading) || /(?:^|[;|{(\n])\s{0,64}&\s{0,64}\(/.test(reading) || (/\bapi\.github\.com\b/i.test(reading) && reading.includes('\x01'))) return true;
    let before = '';
    return reading.split(/([;|&\n])/).some((part, at) => {
      if (at % 2) { before = part; return false; }
      const unread = part.lastIndexOf('\x01'); const fed = part.search(/\b(?:xargs|parallel)\b/);
      if (unread >= 0 && UNREAD_PROGRAM.test(part)) return true;
      const script = UNREAD_SCRIPT.exec(part)?.[0];
      if (script && (/[\x01<(]$/.test(script) || ((before === '|' || fed >= 0) && !/\s-\w*c(?:ommand)?\s*$/i.test(script)))) return true;
      // An API write whose path has such a part.
      if (unread >= 0 && /\bapi\b/i.test(part) && API_WRITE.test(part) && part.split(/\s+/).some((word) => { const [way] = word.split('=', 1); return way.includes('/') && way.includes('\x01'); })) return true;
      for (const { 0: found, index } of part.matchAll(/(?<![\w.-])(?:git|gh|hub)(?:\.exe)?(?=\s|$)/gi)) {
        const from = index + found.length; const plain = /^git/i.test(found) ? PLAIN_GIT : PLAIN_GH;
        if (unread < from && (fed < 0 || fed > index)) continue;
        plain.lastIndex = from; const next = part.slice(from, from + 400);
        if (!plain.test(part) || (/^\s+api\b/.test(next) && !/^\s+api\s+\/?[a-z]|\s\/?repos(?:itories)?\/|\sgraphql\b/.test(next))) return true;
      }
      return false;
    });
  });
}

// How Codex's session log keeps what this chat showed, for the reader of its newest Needs you list (toolkit-numbered-approval.cjs).
const shownIn = (file) => ({ file, textOf: ({ type, payload }) => {
  if (type !== 'response_item' || payload?.type !== 'message' || payload.role !== 'assistant') return null;
  return Array.isArray(payload.content) ? payload.content.filter((part) => part?.type === 'output_text').map((part) => String(part.text)).join('\n') : undefined;
} });

// The UserPromptSubmit decision: { block: reason } or { context } or {}.
function decidePrompt(input, environment = process.env) {
  let approvalNote = '';
  try {
    // The host is this entry point's own (Codex), never a payload field; Codex reconnects record nothing.
    const { count, listNote = '' } = require('./toolkit-merge-hold.cjs').recordPromptNote(input || {}, { environment, host: 'codex', shown: shownIn(input?.transcript_path) });
    approvalNote = [count ? `Toolkit recorded ${count} explicit merge approval(s).` : '', listNote].filter(Boolean).join('\n');
  } catch { approvalNote = 'Toolkit could not record merge approvals from this message. A later merge still needs an unused recorded approval.'; }
  const decision = new (gate().PromptHold)({ environment }).decide({ cwd: input?.cwd, prompt: input?.prompt, sessionId: gate().sessionIdOf(input) });
  if (decision.action === 'block') return { block: [decision.reason, approvalNote].filter(Boolean).join('\n') };
  // A typed Toolkit command, read by intent, gets its one line (toolkit-commands.cjs), unless the gate
  // read this message itself (the governance question, a reply to it): the gate comes first.
  const context = [decision.context, approvalNote, decision.context ? '' : commandLine(input?.prompt)].filter(Boolean).join('\n');
  return context ? { context } : {};
}

// The typed command's line is advice only: if it cannot be read, the message passes without it.
function commandLine(prompt) {
  try { return require('./toolkit-commands.cjs').promptContext(prompt); } catch { return ''; }
}

const PROMPT_FAILED = `Toolkit: the governance check failed, so your message was held and not sent. If this keeps happening, open Codex in a folder outside any git repository and say \`setup toolkit\` to repair the installed hooks. ${NEVER_OWNER}`;
function holdPrompt(reason) {
  process.stdout.write(JSON.stringify({ decision: 'block', reason }) + '\n');
  process.stderr.write(`${reason}\n`);
  process.exitCode = 2;
}
// After a failure, a prompt is held inside a git repository (or when that cannot be told) only.
function promptFailure(input) {
  if (insideRepository(input?.cwd)) holdPrompt(PROMPT_FAILED);
}

const HELD = `Toolkit helper guard failed. ${NEVER_OWNER}`;
function deny(reason) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }) + '\n');
  // Blocking exit status, with the reason on stderr, for hosts that honour exit 2.
  process.stderr.write(`${reason}\n`);
  process.exitCode = 2;
}

// A check that never finishes loading (the shell reader, the attribution guard, the merge hold or
// another module decide loads) would hold this process until Codex stops it at its 120-second timeout
// and runs the call. So a call the quick screens flag as a commit, a push, a pull request command or a
// merge, read from the raw tool input with no other module loaded, is decided in this script's own node
// process (CHILD_FLAG) with time limits (decideInOwnProcess): one that has not loaded its checks within
// LOAD_MS, or not answered within ANSWER_MS, is stopped and the call refused, a plain git read excepted.
// Every other call is decided in this process, as before (owner pick 6A on #1005). One node start per
// flagged call.
const CHILD_FLAG = '--decide-child';
const LOAD_MS = 20000;
// Under the 120-second hook timeout, which counts from the start of this process, as this does; with room for the 90-second
// GitHub deadline (CODEX_DEADLINE_MS).
const ANSWER_MS = 110000;
// The shell reader's shell tool names (toolkit-shell-call.cjs SHELL_TOOL_NAMES) that reach this hook
// (hooks.json), written out because that module may be what stalls: `mcp__terminal__run_in_terminal`
// comes through the mcp__ matcher; Claude Code's Monitor reaches none.
const SHELL_TOOL_NAMES = new Set(['Bash', 'PowerShell', 'mcp__terminal__run_in_terminal', 'exec_command', 'shell', 'local_shell']);
// `git ... commit`, `git ... push`, `gh ... pr ... create|new|edit|merge` (with options such as `-R` or
// `--%` between the words; the gh word with or without `.exe`, after a path, quoted) and any gh call the
// merge hold reads for a merge (`gh ... merge`, `gh api`, `gh repo sync`, `gh alias`: its own failure
// screen, mayMerge), in any letter case, as written or as the shell may spell them (spellingReadings
// below). A program word and its subcommand are looked for apart, in any order, so a screen stays linear
// in the command's length (a long run of `git` words cost one pass from each when they had to come in order).
const FLAGGED = [
  (text) => /\bgit\b/i.test(text) && /\b(?:commit|push)\b/i.test(text),
  (text) => /\bgh\b/i.test(text) && /\bpr\b/i.test(text) && /\b(?:create|new|edit|merge)\b/i.test(text),
  (text) => /\bgh\b/i.test(text) && /\b(?:merge|sync|alias|api)\b/i.test(text),
];
// The merge hold's other merge routes, written out as in toolkit-merge-hold.cjs because that module may
// be what stalls: a connector's merge or auto-merge tool (CONNECTOR_MERGE), and a tool that delivers
// text as a future user prompt (PROMPT_TOOLS) whose input mentions merge, which could plant an approval.
const CONNECTOR_MERGE = /^mcp__.+?[_-](?:merge[_-]?pull[_-]?request|enable[_-]?(?:pr[_-]?|pull[_-]?request[_-]?)?auto[_-]?merge)$/i;
const PROMPT_TOOLS = new Set([
  'mcp__ccd_session__start_session', 'mcp__ccd_session__hand_off_to_session', 'mcp__ccd_session__move_to_cloud', 'mcp__ccd_session_mgmt__send_message', 'SendMessage',
  'ScheduleWakeup', 'CronCreate', 'RemoteTrigger', 'mcp__scheduled-tasks__create_scheduled_task', 'mcp__scheduled-tasks__update_scheduled_task',
]);
// The merge hold's other refusals and the issue closure check's routes, written out as in their
// modules because those may be what stalls (Claude Code's governance hook refuses them when it fails).
// Each test reads one fact on its own, so a screen stays linear in the command's length. Never
// narrower than the merge hold: tests compare the screen with it on a list of calls it refuses.
const HOLD_ROUTES = [
  // Toolkit's own folder; ownFolder asks the rule itself about each call.
  (text) => /\.ai-agent-toolkit/i.test(text),
  // A folder move or GH_REPO: the merge hold follows each move to see where the command runs.
  (text) => /(?:^|[\s;&|(){}<>!])(?:cd|pushd|chdir|set-location|sl|push-location)(?=$|[\s;&|(){}<>])|\bGH_REPO\s*=/i.test(text),
  // A command that names Toolkit's hook scripts, which could feed them an event (HOOK_FEED).
  (text) => /toolkit-(?:merge-hold|governance-hook|codex-helper-hook|codex-session-start)/i.test(text),
  // A Claude or Codex launch that mentions merging or runs env, which can empty its environment.
  (text) => /claude|codex/i.test(text) && /merge|\benv\b/i.test(text),
  // An encoded PowerShell command: pwsh or powershell, and an option PowerShell reads as -EncodedCommand,
  // ended as the shell ends a word (a space, a quote, `:` or one of `; | & ( ) < >`).
  (text) => /\b(?:pwsh|powershell)\b/i.test(text) && /(?:^|[\s'"])[\p{Pd}/](?:ec|e(?:n(?:c(?:o(?:d(?:e(?:d(?:c(?:o(?:m(?:m(?:a(?:n(?:d)?)?)?)?)?)?)?)?)?)?)?)?)?)(?=$|[\s'":;|&()<>])/iu.test(text),
  // A landing whose words are printed on lines of their own (`printf "pr\nmerge\n5" | xargs gh`).
  (text) => LANDING_WORD.test(text) && /\bgh\b/i.test(text),
  // More nested shells than the merge hold reads (a brace group may repeat one), and a merge or push it
  // cannot read: nested in another shell, behind brace groups that may spend its brace budget, or too long.
  // The merge hold counts a runner's script again where the outer command also holds it (twice at most),
  // and reads all the words after an eval-family word, and after PowerShell's or cmd's script option,
  // again, so it counts at most 2 * runners * 2^rereads.
  (text) => {
    const runners = (text.match(RUNNER_WORDS) || []).length;
    const rereads = (text.match(REREAD_WORDS) || []).length;
    const braced = braceGroup(text);
    return 2 * runners * 2 ** Math.min(rereads, 5) > MOST_RUNNERS || (runners > 0 && braced) || (/merge|push/i.test(text) && (runners > 0 || braced || text.length > MAX_COMMAND_CHARS));
  },
  // The issue closure check's shell routes beside FLAGGED's: gh issue close, and a gh command whose words
  // it cannot read (a variable, `@` splatting, a parenthesised expression or a backtick), which it refuses.
  (text) => /\bgh\b/i.test(text) && ((/\bissue\b/i.test(text) && /\bclose\b/i.test(text)) || /[$@(`]/.test(text)),
  // A gh command the closure check builds from pieces, as its own marks read them (toolkit-shell-call.cjs
  // GH_PIECES, SCRIPT_FROM_TEXT, placementMayRunGh): a script block or Invoke-Expression text that may hold
  // gh's pieces, and a shell script's positional parameter beside a g, h or gh word or glued to g or h
  // (`bash -c '$0$1 issue close 5' g h`).
  (text) => (SCRIPT_FROM_TEXT.test(text) || /\b(?:iex|invoke-expression)\b/i.test(text)) && GH_PIECES.test(text),
  (text) => POSITIONAL.test(text) && (/g\$|\$\{?[0-9@*]\}?h/i.test(text) || GH_PIECE_WORD.test(text)),
];
const LANDING_WORD = /(?:\b|\\[nrt])(?:merge|sync|api|alias)(?![\w.-])/i;
// A landing with a word filled in (`gh pr $V`, `$G pr merge`, `& ('g'+'h') pr merge`, `cat words | xargs gh pr`)
// or another name for gh (`hub pr merge 5`, `hub repo sync`, `hub api ...`). One spelling may show a word and
// another keep the mark beside it (`g"h" pr $V`), so each fact is looked for in all of the text's readings. A
// redirection's & or | (`pr <&0 merge`) ends no command.
function filledLanding(readings) {
  const some = (pattern) => readings.some((reading) => pattern.test(reading));
  if (some(/\b(?:xargs|parallel)\b/) && some(/\bgh\b/i) && some(/\b(?:pr|repo|api|alias)\b/i)) return true;
  if (some(/\brepo\s[^;|&\n]{0,200}\bsync\b/i) || (some(/\bapi\s/i) && some(/\brepos(?:itories)?\/|\bgraphql\b/i))) return true;
  return (/[$@(`%!]/.test(readings[0]) && (some(/\bgh\b/i) || (some(LANDING_WORD) && some(/\b(?:pr|repo|api|alias)(?![\w.-])/i)))) || readings.some((reading) => /\bpr\s[^;|&\n]{0,200}\bmerge\b/i.test(reading.replace(/[<>][&|]|&>/g, '>')));
}
const RUNNER_WORDS = /\b(?:bash|sh|zsh|dash|ksh|pwsh|powershell|cmd|eval|iex|invoke-expression)\b/gi;
const REREAD_WORDS = /\b(?:eval|iex|invoke-expression|pwsh|powershell|cmd)\b/gi;
const GH_PIECES = /\bgh\b|\b(?:issue|pr|api)\b|\[char\]|['"]g['"]/i;
const SCRIPT_FROM_TEXT = /scriptblock\]\s*::\s*create\b|\binvokecommand\s*\.\s*(?:invokescript|newscriptblock)\b/i;
const POSITIONAL = /\$\{?[0-9@*]/;
const GH_PIECE_WORD = /(?:^|[\s;&|()<>'"`])(?:[^\s;&|()<>'"`]*[\\/])?(?:g|gh|h)(?:\.exe)?(?=$|[\s;&|()<>'"`])/i;
const MOST_RUNNERS = 16;
const MAX_COMMAND_CHARS = 1024 * 1024;
// Whether the text holds a brace group with a comma or `..` in it, read in one pass.
function braceGroup(text) {
  const open = [];
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at];
    if (char === '{') open.push(false);
    else if (open.length && (char === ',' || (char === '.' && text[at + 1] === '.'))) open[open.length - 1] = true;
    else if (char === '}' && open.length && open.pop()) return true;
  }
  return false;
}
// The most the shell reader's brace expansion (toolkit-shell-call.cjs braceWords) could spend reading
// the text as bash splits it into words, in one pass: per word with brace groups, 2 * (groups + 1) *
// (each group's alternatives multiplied, a sequence counted as its 64-item cap) * (word length + 1).
// That bounds it, since a word gives at most that many strings, each no longer than the word and paid
// for twice (built and scanned). Quoted and backslash-escaped braces are not expanded, as in bash, but a
// `$(...)` or backtick span is a command of its own, also inside double quotes (`"$(echo {a,b})"`), and
// the word around it goes on after it. A `#` at a word's start opens a comment, whose quote marks and
// brackets mean nothing, but cmd.exe has no comments. So the cost is the highest over the readings with
// spans as text and as commands, with comments read and skipped, with the bodies of heredocs and PowerShell
// here-strings read and taken out, and the reading the shell reader itself makes (readerTexts, readerCost).
// Where the shell may be cmd.exe the reader first joins each line that ends in a caret with the next, so a
// command with such a line is read both ways.
// A command whose words may spend more than half the reader's brace budget floor (braceBudget's 65,536,
// with the rest of the budget left for the words without groups) may be refused by the merge hold or
// the closure check as unreadable, whatever its words, so it is flagged (BRACE_COST_LIMIT).
const BRACE_COST_LIMIT = 65536 / 2;
const SEQUENCE_ITEMS = 64;
const CARET_LINE_END = /\^\r?\n/g;
function braceCost(text) {
  const texts = /\^\r?\n/.test(text) ? [text, text.replace(CARET_LINE_END, ' ')] : [text];
  return Math.max(...texts.map(oneBraceCost));
}
function oneBraceCost(text) {
  const { source } = withoutDocuments(text);
  const spanReadings = /`|\$\(/.test(text) ? [false, true] : [false];
  const commentReadings = text.includes('#') ? [false, true] : [false];
  const readings = [...new Set([text, source])].flatMap((one) => spanReadings.flatMap((spans) => commentReadings.map((comments) => braceReadingCost(one, spans, comments))));
  return Math.max(...readings, readerCost(text));
}
// The shell reader's own steps (toolkit-shell-call.cjs), written out because that module may be what stalls.
// Each stays linear in the text, and a test compares the screen with what the real checks refuse.
const HEREDOC_OPENER = /<<(-?)[^\S\n]*(?:(['"])([^'"\n]+)\2|(\\?)([A-Za-z_][\w.-]*))/y;
const LINE_REST_BLANK = /\s*$/y;
// The first heredoc or here-string a line opens (documentOpening), or null. `state` holds the quote and the
// $(...) frames the lines before it left open. The rest of the line after an opener is never read, so a quote
// mark there opens nothing for the lines below.
function documentOpening(line, state) {
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (state.quote !== "'" && (char === '\\' || char === '`')) { i += 1; continue; }
    if (state.quote !== "'" && char === '$' && line[i + 1] === '(') { state.frames.push({ quote: state.quote, depth: 1 }); state.quote = ''; i += 1; continue; }
    if (state.quote) { if (char === state.quote) state.quote = ''; continue; }
    if (char === '#' && (i === 0 || /[\s;&|{}()]/.test(line[i - 1]))) return null;
    if (char === '@' && (line[i + 1] === "'" || line[i + 1] === '"')) {
      LINE_REST_BLANK.lastIndex = i + 2;
      if (LINE_REST_BLANK.test(line)) return { index: i, length: 2, marker: `${line[i + 1]}@`, tabbed: false, stand: "'d'" };
    }
    if (char === '<' && line[i + 1] === '<' && line[i - 1] !== '<' && line[i + 2] !== '<') {
      HEREDOC_OPENER.lastIndex = i;
      const doc = HEREDOC_OPENER.exec(line);
      if (doc) return { index: i, length: doc[0].length, marker: doc[3] ?? doc[5], tabbed: Boolean(doc[1]), stand: ' d ' };
    }
    if (char === "'" || char === '"') { state.quote = char; continue; }
    const frame = state.frames.at(-1);
    if (frame && char === '(') frame.depth += 1;
    if (frame && char === ')') { frame.depth -= 1; if (!frame.depth) state.quote = state.frames.pop().quote; }
  }
  return null;
}
// The text with each document that a later line ends taken out, with the lines that opened those and their bodies.
function withoutDocuments(text) {
  if (!/<<|@['"]/.test(text)) return { source: text, openers: [], bodies: [] };
  const lines = text.split(/\r?\n/);
  const untabbed = (line) => line.replace(/^\t+/, '');
  const last = new Map(); const lastUntabbed = new Map();
  lines.forEach((line, index) => { last.set(line, index); lastUntabbed.set(untabbed(line), index); });
  const state = { quote: '', frames: [] };
  const kept = []; const openers = []; const bodies = [];
  for (let n = 0; n < lines.length; n += 1) {
    const line = lines[n];
    const opened = documentOpening(line, state);
    if (!opened || ((opened.tabbed ? lastUntabbed : last).get(opened.marker) ?? -1) <= n) { kept.push(line); continue; }
    let end = n + 1;
    while ((opened.tabbed ? untabbed(lines[end]) : lines[end]) !== opened.marker) end += 1;
    openers.push(line.slice(0, opened.index) + opened.stand + line.slice(opened.index + opened.length));
    kept.push(openers.at(-1));
    bodies.push(lines.slice(n + 1, end).join('\n'));
    n = end;
  }
  return { source: kept.join('\n'), openers, bodies };
}
// The texts the reader splits into words (readScript): the command without its documents, comments, $(...) and
// backtick spans, each line that opens a document, then each span and document body as a text of its own, as
// deep as the reader goes.
const READER_DEPTH = 5;
function readerTexts(text) {
  const read = [];
  let level = [text];
  for (let depth = 0; level.length && depth < READER_DEPTH; depth += 1) {
    const inner = [];
    for (const one of level) {
      const { source, openers, bodies } = withoutDocuments(one);
      for (const body of bodies) inner.push(body);
      for (const line of openers) read.push(line);
      read.push(withoutSpans(source, inner));
    }
    level = inner.filter((one) => one.includes('{'));
  }
  return read;
}
const commentEnd = (text, at) => { const end = text.indexOf('\n', at); return end < 0 ? text.length : end; };
function withoutSpans(source, inner) {
  const kept = []; let from = 0; let quote = ''; let backticks = true;
  const replace = (at, to, by) => { kept.push(source.slice(from, at), by); from = to; };
  for (let at = 0; at < source.length; at += 1) {
    const char = source[at];
    if (quote === "'") { if (char === "'") quote = ''; continue; }
    if (char === '$' && source[at + 1] === '(') {
      const end = spanEnd(source, at + 2);
      if (end < 0) break;
      inner.push(source.slice(at + 2, end)); replace(at, end + 1, 'span'); at = end; continue;
    }
    if (char === '`' && backticks) {
      let end = at + 1;
      while (end < source.length && source[end] !== '`') end += source[end] === '\\' ? 2 : 1;
      if (end < source.length) { inner.push(source.slice(at + 1, end)); replace(at, end + 1, 'span'); at = end; continue; }
      backticks = false;
    }
    // A backtick that opens no span is an escape to the reader, as a backslash is.
    if (char === '\\' || char === '`') { at += 1; continue; }
    if (quote) { if (char === quote) quote = ''; continue; }
    if (char === "'" || char === '"') quote = char;
    else if (char === '#' && (at === 0 || /[\s;&|{}]/.test(source[at - 1]))) { const end = commentEnd(source, at); replace(at, end, ''); at = end - 1; }
  }
  kept.push(source.slice(from));
  return kept.join('');
}
// Where the `)` that ends a $(...) span stands, or -1. A `$(` inside quotes there opens nothing of its own.
function spanEnd(source, from) {
  let depth = 1; let quote = '';
  for (let at = from; at < source.length; at += 1) {
    const char = source[at];
    if (quote !== "'" && (char === '\\' || char === '`')) { at += 1; continue; }
    if (quote) { if (char === quote) quote = ''; continue; }
    if (char === "'" || char === '"') quote = char;
    else if (char === '#' && /[\s;&|{}()]/.test(source[at - 1])) at = commentEnd(source, at) - 1;
    else if (char === '(') depth += 1;
    else if (char === ')') { depth -= 1; if (!depth) return at; }
  }
  return -1;
}
// No cost when the reader's own words spend less than half its budget (braceBudget), else a cost past any limit.
function readerCost(text) {
  const braces = { left: 4 * text.length + BRACE_COST_LIMIT };
  try { for (const one of readerTexts(text)) spendBraces(one, braces); } catch { return Infinity; }
  return braces.left > 0 ? 0 : Infinity;
}
// Expands the braced words of one such text as the reader splits them (shellCommands): a word with one unquoted
// `{` has all its groups expanded, the quoted ones too, since its quote marks are gone by then, and `<` and `>`
// end no word.
function spendBraces(text, braces) {
  if (!text.includes('{')) return;
  let quote = ''; let began = false; let braced = false; let word = '';
  const endWord = () => { if (braced) braceWords(word, braces); word = ''; braced = false; began = false; };
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at]; const next = text[at + 1];
    if (quote !== "'" && next && (char === '`' || (char === '\\' && (quote ? '"\\$`\n' : ' \t\r\n"\'\\;&|()<>').includes(next)))) {
      if (next !== '\n') { word += next; began = true; }
      at += 1; continue;
    }
    if (quote) { if (char === quote) quote = ''; else word += char; continue; }
    if (char === "'" || char === '"') { quote = char; began = true; continue; }
    if (char === '#' && !began) { at = commentEnd(text, at) - 1; continue; }
    if (/[\s;|()]/.test(char) || (char === '&' && !/[<>]/.test(text[at - 1] || ''))) { endWord(); continue; }
    if (char === '{') braced = true;
    word += char; began = true;
  }
  endWord();
}
// Copies of the reader's brace expansion, which a test keeps the same.
const MAX_BRACE_WORDS = 64;
const braceLimit = () => new RangeError('The brace budget is spent.');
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
// The cost of one reading: `spans` reads each `$(...)` and backtick span as commands, and `comments` skips
// each comment, to its line's end or the backtick that ends the span it stands in.
function braceReadingCost(text, spans, comments) {
  let total = 0; let start = 0; let groups = 0; let product = 1; let quote = ''; let open = [];
  const endWord = (at) => {
    if (groups) total += 2 * (groups + 1) * product * (at - start + 1);
    groups = 0; product = 1; open = []; start = at + 1;
  };
  // The spans being read, innermost last: what ends each, its open parentheses, and the word it stands in.
  const inside = [];
  const enter = (end, at) => { inside.push({ end, parens: 0, start, groups, product, quote, open }); groups = 0; product = 1; quote = ''; open = []; start = at + 1; };
  const leave = (at) => { endWord(at); ({ start, groups, product, quote, open } = inside.pop()); };
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at];
    if (quote === "'") { if (char === "'") quote = ''; continue; }
    if (comments && char === '#' && !quote && at === start) {
      const inBackticks = inside.at(-1)?.end === '`';
      while (at + 1 < text.length && text[at + 1] !== '\n' && !(inBackticks && text[at + 1] === '`')) at += inBackticks && text[at + 1] === '\\' && text[at + 2] === '`' ? 2 : 1;
      continue;
    }
    if (spans && quote !== '$') {
      const span = inside.at(-1);
      if (char === '$' && text[at + 1] === '(') { at += 1; enter(')', at); continue; }
      if (char === '`') { if (span?.end === '`') leave(at); else enter('`', at); continue; }
      if (!quote && char === '(' && span) span.parens += 1;
      if (!quote && char === ')' && span?.end === ')') { if (span.parens) span.parens -= 1; else { leave(at); continue; } }
    }
    // A double-quoted string, and bash's $'...' quoting ($), take backslash escapes.
    if (quote) { if (char === '\\') at += 1; else if (char === (quote === '$' ? "'" : '"')) quote = ''; continue; }
    if (char === '\\') {
      // A line continuation at a word start is removed before the shell reads words, so with comments read
      // the word, and a comment, may start after it. (Before CRLF the backslash escapes the `\r` and the
      // `\n` ends the word, which leaves the same state.)
      if (comments && text[at + 1] === '\n' && at === start) { at += 1; start = at + 1; continue; }
      at += 1; continue;
    }
    if (char === "'" || char === '"') { quote = char; continue; }
    if (char === '$' && text[at + 1] === "'") { quote = '$'; at += 1; continue; }
    if (/[\s;&|()<>]/.test(char)) { endWord(at); continue; }
    if (char === '{') open.push({ commas: 0, sequence: false });
    else if (open.length && char === ',') open[open.length - 1].commas += 1;
    else if (open.length && char === '.' && text[at + 1] === '.') open[open.length - 1].sequence = true;
    else if (char === '}' && open.length) {
      const group = open.pop();
      if (group.commas) { groups += 1; product *= group.commas + 1; }
      else if (group.sequence) { groups += 1; product *= SEQUENCE_ITEMS; }
    }
  }
  while (inside.length) leave(text.length);
  endWord(text.length);
  return total;
}
// The issue closure check's connector routes: a pull request create or edit, an issue close and GraphQL.
const CLOSURE_TOOL = /(?:create|update|edit)_pull_request$|close_issue$|issue_write$|update_issue$|(?:^|__)(?:graphql|graphql_query|execute_graphql)$/i;
// Whether the rule on Toolkit's own folder refuses a shell call (toolkit-folder-screen.cjs). Such a call is decided in a
// process of its own too: a merge hold that ends this one, out of memory, would let the call run. When the file cannot
// load, each shell call is.
function ownFolder(input) {
  try { return Boolean(require('./toolkit-folder-screen.cjs').standIn(input, SHELL_TOOL_NAMES)); } catch { return true; }
}
// The string values of a tool input, joined by spaces: the words as the shell gets them, so a tab or a
// line break between two words reads as the space it is (the input's JSON text writes it as `\t` or
// `\n`, which no word screen reads as a space: `git<TAB>push`). `keys` adds each object key before its
// value, for a tool whose keys reach a reader too (a prompt tool's input: plantedApproval reads them).
function inputText(toolInput, { keys = false } = {}) {
  const parts = [];
  const pending = [toolInput];
  while (pending.length) {
    const value = pending.pop();
    if (typeof value === 'string') parts.push(value);
    else if (value && typeof value === 'object') {
      const items = keys && !Array.isArray(value) ? Object.entries(value).flat() : Object.values(value);
      for (let at = items.length - 1; at >= 0; at -= 1) pending.push(items[at]);
    }
  }
  return parts.join(' ');
}
function flagged(input) {
  if (promptEvent(input)) return false;
  const tool = String(input?.tool_name ?? '');
  if (CONNECTOR_MERGE.test(tool) || CLOSURE_TOOL.test(tool)) return true;
  const prompt = PROMPT_TOOLS.has(tool);
  if (!prompt && !SHELL_TOOL_NAMES.has(tool)) return false;
  let text;
  try { text = inputText(input.tool_input, { keys: prompt }); } catch { return true; }
  if (prompt) return /merge/i.test(text) || spellingReadings(text).some((reading) => /merge/i.test(reading));
  if (braceCost(text) > BRACE_COST_LIMIT) return true;
  // As written, as the shell may spell its words, and with cmd.exe's carets dropped (`.ai^-agent-toolkit`).
  const readings = [text, ...spellingReadings(text)];
  if (text.includes('^')) readings.push(text.replace(/\^/g, ''));
  return filledLanding(readings) || readings.some((reading) => FLAGGED.some((screen) => screen(reading)) || HOLD_ROUTES.some((route) => route(reading))) || hidesLanding(input) || ownFolder(input);
}
const stalledReason = (cause) => `Toolkit could not check this call (${cause}), so it refused it: its checks guard commits, pushes, pull requests, merges, issue closes, Toolkit's own folder and new coding-agent sessions. Retry it; if this repeats, do the same work in smaller commands, or open Codex in a folder outside any git repository and say \`setup toolkit\` to repair the installed hooks. ${NEVER_OWNER}`;

// Runs decide in this script's own node process: { output } from its answer, or { stalled: cause }
// when it did not load its checks within `loadMs`, did not answer by `answerMs` from this process's start, or gave no answer
// that can be read. The process writes `loaded` once its checks have loaded, then its answer as JSON.
function decideInOwnProcess(raw, { loadMs = LOAD_MS, answerMs = ANSWER_MS } = {}) {
  return new Promise((resolve) => {
    let child;
    try { child = require('node:child_process').spawn(process.execPath, [...process.execArgv, __filename, CHILD_FLAG], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }); }
    catch (error) { resolve({ stalled: `the check could not start (${error?.code || 'error'})` }); return; }
    let out = '';
    let settled = false;
    const finish = (result) => { if (settled) return; settled = true; clearTimeout(load); clearTimeout(answer); try { child.kill('SIGKILL'); } catch { /* already gone */ } resolve(result); };
    const load = setTimeout(() => finish({ stalled: `the check did not load within ${loadMs / 1000} seconds` }), loadMs);
    const answer = setTimeout(() => finish({ stalled: `the check did not finish within ${Math.round(answerMs / 1000)} seconds` }), Math.max(0, answerMs - performance.now()));
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { out += chunk; if (/^loaded\n/.test(out)) clearTimeout(load); });
    child.on('error', (error) => finish({ stalled: `the check could not start (${error?.code || 'error'})` }));
    child.on('close', () => {
      const lines = out.split('\n');
      let result = null;
      try { result = lines[0] === 'loaded' ? JSON.parse(lines[1]) : null; } catch { result = null; }
      finish(result && typeof result === 'object' && result.output && typeof result.output === 'object' ? { output: result.output } : { stalled: 'the check gave no answer Toolkit could read' });
    });
    child.stdin.on('error', () => { /* a process that ended early: its close settles it */ });
    child.stdin.end(raw);
  });
}

// The decision's own process: loads the modules decide uses (one that throws is decide's own failure
// case), says so, then writes decide's output as JSON; a check that failed while deciding holds the
// call, except a plain git read, as in main.
async function childMain(raw) {
  for (const load of [gate, () => require('./toolkit-merge-hold.cjs'), () => require('./toolkit-shell-call.cjs'), () => require('./toolkit-attribution-guard.cjs'), () => require('./toolkit-issue-closure.cjs')]) {
    try { load(); } catch { /* decide handles a module that cannot load */ }
  }
  process.stdout.write('loaded\n');
  const input = JSON.parse(raw);
  let output;
  try { output = await decide(input, process.env); } catch { output = plainRead(input) ? {} : { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: HELD } }; }
  process.stdout.write(`${JSON.stringify({ output: output || {} })}\n`);
}

async function main() {
  let raw;
  let input;
  try { raw = fs.readFileSync(0, 'utf8'); input = JSON.parse(raw); }
  catch {
    // Input that is not JSON could be any call, a push or a helper launch among them, so it is
    // refused in governed work and in a gate run, and left alone elsewhere.
    if (governed({})) return deny(`Toolkit could not read this tool call, so it cannot check it; retry it. ${NEVER_OWNER}`);
    return;
  }
  if (process.argv[2] === CHILD_FLAG) return childMain(raw);
  if (flagged(input)) {
    const result = await decideInOwnProcess(raw);
    if (result.stalled) return plainRead(input) ? undefined : deny(stalledReason(result.stalled));
    if (result.output?.hookSpecificOutput?.permissionDecision === 'deny') return deny(result.output.hookSpecificOutput.permissionDecisionReason);
    return;
  }
  if (promptEvent(input)) {
    let output;
    try { output = decidePrompt(input); } catch { return promptFailure(input); }
    if (output.block) return holdPrompt(output.block);
    if (output.context) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: output.context } }) + '\n');
    return;
  }
  let output;
  // A check that failed while deciding holds the call, except a plain git read.
  try { output = await decide(input, process.env); } catch { return plainRead(input) ? undefined : deny(HELD); }
  if (output?.hookSpecificOutput?.permissionDecision === 'deny') return deny(output.hookSpecificOutput.permissionDecisionReason);
  // Codex accepts no bare permissionDecision:allow (it records an unsupported-output
  // hook failure and continues). An admitted request is exit 0 with empty output.
}
if (require.main === module) main().catch(() => deny(HELD));
module.exports = { CODEX_DEADLINE_MS, CONNECTOR_MERGE, LOAD_MS, ANSWER_MS, PROMPT_TOOLS, SHELL_TOOL_NAMES, main, decide, decideInOwnProcess, decidePrompt, braceCost, flagged, mergeDecision, governed, inputText, promptEvent, NEVER_OWNER, PROMPT_FAILED };
