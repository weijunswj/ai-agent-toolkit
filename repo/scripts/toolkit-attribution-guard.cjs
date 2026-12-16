'use strict';

// Refuses shell commands that would put AI attribution into a commit or a pull request: a
// Co-Authored-By trailer naming Claude or Anthropic, a Claude-Session trailer (: or =), a claude.ai session
// link, or a "Generated with Claude Code" footer. It looks only at `git commit` and `gh pr create` (or
// its alias `gh pr new`) / `gh pr edit` / `gh pr merge`, in the command text and in a message or body file the command names. Ordinary text
// that merely mentions Claude passes. Used by the Claude Code PreToolUse hook and the Codex helper hook.
//
// It also refuses force pushes (--force, -f, --force-with-lease, --mirror or a +refspec) in a
// Toolkit-governed (GitHub governance ENABLED, or the working-tree binding says enabled) or personal-data-guarded
// repository and to an evidence store (a TRANSPORT-* repository), since they rewrite history. Skipped
// commit and push checks (--no-verify, core.hooksPath) are a written rule, not a hook: CI is the
// backstop. This is best effort: CI and branch rules are the backstop. Not covered:
// GIT_CONFIG_* environment variables, remote.*.push or remote.*.mirror settings, git aliases, scripts and programs that run git themselves,
// a cd that is not its own command in the same line, and commands nested more than two shells deep.
// For store pushes, also not covered: a `GIT_DIR` or `GIT_COMMON_DIR` set by an earlier statement
// (`export`, `$env:`), a `GIT_COMMON_DIR=` prefix on the same command, `--work-tree` with a relative
// `--git-dir` (either order), a remote set only in a worktree's config.worktree or in a file the
// config includes (include.path), and a url.<store>.pushInsteadOf rewrite of another remote.
//
// It refuses any raw `git push` to an evidence store that an enabled merged binding cached on this
// computer names (a delete included, a dry run excepted): store work goes through toolkit-store.cjs,
// which checks the store itself. With no cached binding the push is not judged here.
//
// Last, a `git push` or `gh pr create` that passed those checks is refused when what it would send
// carries a credential (toolkit-push-check.cjs), including what a `git commit`
// earlier in the same command could add. A push whose folder cannot be found is refused. A push or new
// pull request the step could not check (git missing, too slow, a setting unreadable, no base branch,
// or the check itself missing, throwing or never finishing) is refused too, on every host, with the
// cause and the way through (outgoingRefusal): a credential that leaves cannot be taken back. The check
// runs in its own node process with a time limit, so one that hangs is stopped and still refuses.
// Folders are read as the shell reads them (toolkit-shell-call.cjs shellPath). For a Codex call that
// names no folder, the push check finds the working tree itself or refuses. The same gaps apply.
//
// The force-push, store-push and credential checks read a line with a backtick two bash ways, the
// span kept whole as bash runs it and the backtick as an escape (quotings). Where PowerShell may run
// the command (Claude Code's PowerShell tool, any Codex shell call), they also read a line with a
// backslash or a backtick as PowerShell quotes it, and PowerShell's unquoted stop-parsing word `--%`
// is dropped first. Those readings take the line as it is written, here-document bodies included, so
// a push anywhere outside quotes is judged. A second pass (readLine) can only add refusals: it reads
// what runs inside the line as a command line of its own (each command substitution, quoted or not,
// each backtick span, each here-document), and refuses a push or new pull request whose branch, commit
// or remote a substitution, a variable or a PowerShell group fills in, since it cannot be checked,
// except a substitution that prints the current branch (CURRENT_BRANCH_COMMAND) where git runs in the
// shell's own folder.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { STORE_PUSH_MESSAGE, SHELLS, ShellCall, braceBudget, absoluteShellPath, githubSlug, assignVariable, assignmentOf, folderWord, commandWord, mentions, plainGitLine, readDocuments, runsProgram, shellCommands, shellOf, shellPath, shellReadings, spellingReadings, substitutionEnd } = require('./toolkit-shell-call.cjs');

const MESSAGE = 'Remove the AI attribution trailers, session links and generated footers, then retry.';
const ATTRIBUTION_PATTERNS = Object.freeze([
  /https?:\/\/claude\.ai\/(?:code\/)?(?:session|chat)[^\s"'`)]*/i,
  /Generated with \[?Claude Code/i
]);
const GIT_VALUE_OPTIONS = new Set(['-c', '-C', '--git-dir', '--work-tree', '--namespace', '--config-env', '--super-prefix']);
const MAX_COMMAND_CHARS = 1024 * 1024;
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_DIRECTORY_OPTIONS = 64;
const DIRECTORY_LIMIT = `This shell command exceeds the attribution check's ${MAX_DIRECTORY_OPTIONS} git -C options per command. Split it into smaller commands and retry.`;
const MAX_FILE_OPTIONS = 64;
const FILE_LIMIT = `This shell command exceeds the attribution check's ${MAX_FILE_OPTIONS} file options per command or unpaired file options across the text. Split it into smaller commands and retry.`;
// Retain the old file screen when shell syntax prevents pairing an option with its command.
const FILE_OPTIONS = /(?:^|\s)(?:-F(?:=|\s+)?|--file(?:=|\s+)|--body-file(?:=|\s+))("[^"]+"|'[^']+'|[^\s"']+)/g;

// One word scan, without retrying the remainder of a line for every occurrence of git.
// Raw text deliberately includes wrappers, substitutions, here-documents and here-strings, and is
// also read as the shell spells its words (spellingReadings: gi\t commit, g\h pr create). A quoted
// '--%' stays an argument that gh refuses, so those readings do not take it for the stop-parsing word.
const QUOTED_STOP_PARSING = /(["'])--%\1/g;
function commitOrPr(text) {
  return rawCommitOrPr(text) || spellingReadings(text.replace(QUOTED_STOP_PARSING, '$1-$1')).some(rawCommitOrPr);
}
function rawCommitOrPr(text) {
  let git = false;
  for (const [word] of text.matchAll(/\bgit\b|\bcommit\b|[\n;&|]/g)) {
    if (word === 'git') git = true;
    else if (word === 'commit') { if (git) return true; }
    else git = false;
  }
  return /\bgh\s+(?:--%\s+)*pr\s+(?:create|new|edit|merge)\b/.test(text);
}

// PowerShell's stop-parsing word, `--%` unquoted, hands the rest of the line to the program as it is,
// so `gh --% pr create` still runs `gh pr create`. The word is dropped before a command is read, the
// way the closure reader drops it (toolkit-shell-call.cjs); a quoted '--%' stays an argument that gh refuses.
function withoutStopParsing(current, text) {
  const keep = current.words.map((word, index) => !(word === '--%' && text.startsWith('--%', current.offsets[index])));
  if (keep.every(Boolean)) return current;
  const kept = (list) => list.filter((_, index) => keep[index]);
  return { ...current, words: kept(current.words), offsets: kept(current.offsets), expanding: kept(current.expanding) };
}

// A word as written at `start` in `text`: its raw text up to the first separator outside quotes, the
// way shellCommands ends it, and where its first unquoted `<` or `>` is (-1 for none).
function rawWord(text, start, powershell, spans = !powershell, substitutions = false) {
  let quote = '';
  let cut = -1;
  let index = start;
  let redirectAt = -1;
  for (; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];
    // The bash reading keeps a backtick span whole (shellCommands backtickSpans), and the second
    // pass a `$(...)` (shellCommands substitutions).
    if (spans && quote !== "'" && char === '`') {
      for (index += 1; index < text.length && text[index] !== '`'; index += 1) if (text[index] === '\\') index += 1;
      continue;
    }
    if (substitutions && quote !== "'" && char === '$' && next === '(') {
      const end = substitutionEnd(text, index, powershell);
      index = end < 0 ? text.length : end;
      continue;
    }
    if (quote !== "'" && ((char === '\\' && !powershell) || char === '`') && next) { index += 1; continue; }
    if (quote) {
      if (char === quote && quote === "'" && next === "'") index += 1;
      else if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'") { quote = char; continue; }
    if (/\s/.test(char) || ';|()'.includes(char)) break;
    // A word's first `&` (a call operator, `&>out.log`) and one right after an unescaped `<` or `>`
    // (`2>&1`) are its own; after an escaped `\>` it ends the word, as shellCommands reads it (#1467 row 115).
    if (char === '&' && (next === '&' || (index > start && redirectAt !== index - 1))) break;
    if (char === '<' || char === '>') { redirectAt = index; if (cut === -1) cut = index - start; }
  }
  return { raw: text.slice(start, index), cut };
}

// A redirection operator as a word starts it (after an optional file number, `&` or `*`): with its
// target attached (`2>&1`, `>out.log`), or alone, its target then the next word (`> out.log`).
const REDIRECT = /^(?:>>?|<<<|<<-?|<>?|>\|)(?:&(?:\d+|-)?)?/;

// One command as the shell runs it, its redirections dropped (#1467 row 68). A redirection is never a
// program's word (`git push origin feat 2>&1` pushes feat, and a word read as a branch or remote made
// the credential and store checks read nothing). shellCommands has already ended the command at a lone
// `&` and split a glued `&>` into its own word. Only unquoted operators count: `'2>&1'` is the
// program's own word. Returns the command, or none when only redirections were left, as a list.
function withoutRedirections(current, text, powershell, spans = !powershell, substitutions = false) {
  const words = []; const offsets = []; const expanding = [];
  let target = false;
  // A brace expansion gives several words one offset: a redirection, or its target, read there is
  // read once and drops them all.
  let readAt = null;
  const keep = (word, at, index) => { words.push(word); offsets.push(at); expanding.push(current.expanding?.[index]); };
  current.words.forEach((word, index) => {
    const at = current.offsets[index];
    if (at === readAt) return;
    const { raw, cut } = rawWord(text, at, powershell, spans, substitutions);
    if (target) { target = false; readAt = at; return; }
    const operator = cut === -1 ? null : REDIRECT.exec(raw.slice(cut));
    if (!operator) { keep(word, at, index); return; }
    readAt = at;
    // Alone (`>`, `2>`, `>&`), its target is the next word; `2>&1` and `>&-` name none.
    target = cut + operator[0].length === raw.length && !/&(?:\d+|-)$/.test(operator[0]);
    const before = raw.slice(0, cut);
    if (!before || /^(?:\d+|&|\*)$/.test(before)) return;
    // The words written right before the redirection (`feat>out.log`), read as the shell reads them;
    // their substitutions are already on `current`.
    for (const own of shellCommands(before, { powershell, backtickSpans: spans, substitutions })) for (const piece of own.words) keep(piece, at, index);
  });
  // A command of redirections alone still runs its substitutions (`>$(git push)`).
  if (!words.length && !current.substitutions) return [];
  return [{ ...current, words, offsets, expanding }];
}

// Command substitutions and here-documents nest at most this deep in one command line, since each
// level is read again: deeper, the line cannot be read (NEST_LIMIT) and is refused where it may push,
// instead of a hostile line running the reader out of stack or time.
const MAX_NEST = 8;
const NEST_LIMIT = `Toolkit could not read this shell command: its command substitutions ($(...) or backticks) or here-documents nest more than ${MAX_NEST} deep, so it was refused. Run the inner commands on their own.`;
const nestLimit = () => Object.assign(new Error(NEST_LIMIT), { code: 'SHELL_NEST_LIMIT' });
// The reader errors that mean the command cannot be read, so a call that may commit, push or open a
// pull request is refused (attributionDecision), never let through unread.
const READ_LIMITS = new Set(['SHELL_BRACE_LIMIT', 'SHELL_NEST_LIMIT']);

// What one top-level read has already read of the scripts inside a line (readLine), so each is read
// once for the same folder, shell, reading, level and earlier steps, however many readings of the
// lines around it find it: otherwise each level of nested here-documents or substitutions is read
// again under every reading of the level above, and the time grows with the readings to the power
// of the depth. `stepsId` numbers a list of earlier steps (outgoingChanges `preceding`) so equal
// lists get equal numbers, read on from where it last read that list, since a list only grows.
class NestedReads {
  #results = new Map(); #children = new Map(); #lists = new WeakMap(); #next = 1;
  // Each here-document body stands in the text around it as a word of its own (`keeper`), the same word
  // for the same body at the same place among its like in a line, so each reading of that line gives
  // the same text to read further.
  #words = new Map(); #bodies = new Map();
  keeper() {
    const seen = new Map();
    return (body) => {
      const nth = (seen.get(body) || 0) + 1; seen.set(body, nth);
      const key = `${nth}\0${body}`;
      if (!this.#words.has(key)) { const word = `__toolkit_body_${this.#words.size}__`; this.#words.set(key, word); this.#bodies.set(word, body); }
      return this.#words.get(key);
    };
  }
  bodyWords(text) { return (text.match(/__toolkit_body_\d+__/g) || []).filter((word) => this.#bodies.has(word)); }
  body(word) { return this.#bodies.get(word); }
  get(key) { return this.#results.get(key); }
  set(key, value) { this.#results.set(key, value); return value; }
  stepsId(steps) {
    let { length, id } = this.#lists.get(steps) || { length: 0, id: 0 };
    if (length > steps.length) { length = 0; id = 0; }
    for (; length < steps.length; length += 1) {
      const key = `${id}\0${JSON.stringify(steps[length])}`;
      if (!this.#children.has(key)) this.#children.set(key, this.#next++);
      id = this.#children.get(key);
    }
    this.#lists.set(steps, { length, id });
    return id;
  }
}

// The second pass, beside the line as it is written: `read` gets a NestedReads and can only add to what
// the first pass found. A failure of its own takes nothing from that, except a read limit, which refuses.
function secondPass(read, none) {
  try { return read(new NestedReads()); } catch (error) { if (READ_LIMITS.has(error?.code)) throw error; return none; }
}

// A word of a git or gh command that is only a document's text, after an option name or not:
// `"$(cat <<'EOF' ...)"`, `--body="$(cat <<'EOF' ...)"` or a PowerShell here-string.
const DOCUMENT_TEXT = /^[\w-]*=?\$\((\s*cat\s+<<(__toolkit_body_\d+__)\s*)\)$|^(__toolkit_body_\d+__)$/;
const runsGitOrGh = ({ words }) => { const program = words.find((word) => !/^\w+=/.test(word)) ?? ''; return runsProgram(program, 'git') || runsProgram(program, 'gh'); };

// One reading of a command line as the push checks read it: `commands`, its commands with their
// redirections dropped, and `scripts`, the command lines found inside it. The first pass (`reads` null)
// reads the line as it is written and finds no scripts. The second takes each here-document's body out,
// lists on each command the text of its own command substitutions (`substitutions`), and gives as
// scripts the bodies outside those and the substitutions in a body that expands. The text of a git or
// gh argument (DOCUMENT_TEXT) is not read again: the first pass has it inside its quotes.
function readLine(text, powershell, spans, budget, reads) {
  const { source, nested } = reads ? readDocuments(text, { powershell, braces: budget, keepBody: reads.keeper() }) : { source: text, nested: [] };
  const substitutions = Boolean(reads);
  const commands = shellCommands(source, { powershell, backtickSpans: spans, substitutions, braces: budget }).flatMap((command) => withoutRedirections(command, source, powershell, spans, substitutions));
  if (!reads) return { commands, scripts: [] };
  const left = new Set(reads.bodyWords(source));
  for (const command of commands) {
    for (const found of runsGitOrGh(command) ? command.words.map((word) => DOCUMENT_TEXT.exec(word)).filter(Boolean) : []) {
      left.delete(found[2] ?? found[3]);
      if (found[1]) command.substitutions = command.substitutions.filter((inner) => inner !== found[1]);
    }
    for (const inner of command.substitutions || []) for (const word of reads.bodyWords(inner)) left.delete(word);
  }
  return { commands, scripts: [...nested.map((script) => (typeof script === 'string' ? script : script.text)), ...[...left].map((word) => reads.body(word))] };
}

// The readings a command line is read with: 'bash', 'bash-plain' or 'powershell'. Bash and PowerShell
// split words the same way except at a backslash, which escapes the next character in bash and is plain
// text in PowerShell, so `echo "a\" ; git push --force` hides the push from bash but runs it in
// PowerShell. The 'bash' reading keeps a backtick span whole as one word, as bash runs it (so
// `> \`echo push.log\`` is one redirection target, #1467 row 112); a line with a backtick is also read
// 'bash-plain', the backtick escaping the next character, because the span reading cannot see a command
// inside the span or tell an ANSI-C `$'...'` quote apart, so a push it would hide is still read (PR 2089
// G2 M1). `quoting` 'posix' (Claude Code's Bash tool, or a script a POSIX shell runs) reads it as bash
// only; 'powershell' as PowerShell only; null, where PowerShell may run it (Claude Code's PowerShell
// tool, a Codex call), reads a line with a backslash or a backtick as PowerShell too. A check refuses
// when any reading does. A single reading's own name reads it that way alone.
function quotings(text, quoting) {
  if (['bash', 'bash-plain', 'powershell'].includes(quoting)) return [quoting];
  const bash = text.includes('`') ? ['bash', 'bash-plain'] : ['bash'];
  if (quoting === 'posix') return bash;
  return /[\\`]/.test(text) ? [...bash, 'powershell'] : bash;
}

// The quoting of a script a shell word hands on (bash -c "..."): a POSIX shell reads it as bash, eval
// the way the line around it was read, and any other shell (PowerShell, cmd) both ways.
function nestedQuoting(program, powershell) {
  if (/(?:^|[\\/])(?:bash|sh|zsh|dash|ksh)(?:\.exe)?$/i.test(program)) return 'posix';
  if (/^eval$/i.test(program)) return powershell ? 'powershell' : 'posix';
  return null;
}
// The quoting a check starts from for the shell the host names (shellOf, shellReadings).
const startQuoting = (shell) => (shell === 'posix' ? 'posix' : null);

function trailerStart(line, name) {
  let start = line.indexOf(name);
  while (start !== -1) {
    let end = start + name.length;
    while (line[end] === ' ' || line[end] === '\t') end += 1;
    if (line[end] === ':' || line[end] === '=') return start;
    start = line.indexOf(name, end);
  }
  return -1;
}

function hasAttribution(text) {
  const value = String(text || '');
  const trailer = value.toLowerCase().split('\n').some((line) => {
    if (trailerStart(line, 'claude-session') !== -1) return true;
    const start = trailerStart(line, 'co-authored-by');
    // A trailer naming Claude or an anthropic.com address; this is text matching, not URL checking.
    return start !== -1 && /claude|anthropic\.com/.test(line.slice(start));
  });
  return trailer || ATTRIBUTION_PATTERNS.some((pattern) => pattern.test(value));
}

// The commands of one line with each whole-word variable an earlier command assigned a literal to
// read as its value, and a leading home variable as `~` (toolkit-shell-call.cjs folderWord), the way
// the merge hold reads them. The assignments themselves are dropped, but not their substitutions
// (`v=$(git push)` runs the push). A word read as a literal value no longer expands.
function withVariables(commands, shell = null) {
  const variables = new Map();
  const result = [];
  for (const current of commands) {
    const assigned = assignmentOf(current.words);
    if (assigned) {
      assignVariable(variables, assigned);
      if (current.substitutions) result.push({ ...current, words: [], offsets: [], expanding: [] });
      continue;
    }
    const words = current.words.map((word) => folderWord(word, variables, shell));
    const expanding = words.map((word, index) => (word === current.words[index] ? Boolean(current.expanding?.[index]) : /[$`]/.test(word)));
    result.push({ ...current, words, expanding });
  }
  return result;
}

// The force-push check reads location commands by their last non-option folder word. -Path and
// -LiteralPath name the following word, while flags such as -P, -L, /d and -PassThru do not.
const LOCATION_COMMAND = /^(?:cd|pushd|chdir|set-location|sl|push-location)$/i;
function locationTarget(words) {
  return words.slice(1).filter((word) => !word.startsWith('-') && !/^\/d$/i.test(word)).pop() || '';
}

// Find the relevant subcommand after git's global options. Each -C is relative to the previous
// folder, while gh always uses the base folder. Option values cannot be mistaken for subcommands.
// The program and subcommand words are read as the shell runs them (runsProgram, commandWord).
// gh's pull request verbs that carry a title or body; `new` is gh's own alias of `create`.
const PR_MESSAGE_VERBS = ['create', 'new', 'edit', 'merge'];
function messageCommand({ words, offsets }, root) {
  const start = words.findIndex((word) => runsProgram(word, 'git') || runsProgram(word, 'gh'));
  if (start === -1) return null;
  if (runsProgram(words[start], 'gh')) {
    return commandWord(words[start + 1] ?? '') === 'pr' && PR_MESSAGE_VERBS.includes(commandWord(words[start + 2] ?? ''))
      ? { base: root, git: false, words: words.slice(start + 3), offsets: offsets.slice(start + 3) } : null;
  }
  let base = root;
  let directories = 0;
  for (let index = start + 1; index < words.length; index += 1) {
    const word = words[index];
    if (GIT_VALUE_OPTIONS.has(word)) {
      const value = words[++index];
      if (value === undefined) return null;
      if (word === '-C') {
        if (++directories > MAX_DIRECTORY_OPTIONS) return { refusal: DIRECTORY_LIMIT };
        if (value) base = shellPath(base, value);
      }
    } else if (word.startsWith('-C') && word.length > 2) {
      if (++directories > MAX_DIRECTORY_OPTIONS) return { refusal: DIRECTORY_LIMIT };
      base = shellPath(base, word.slice(2));
    } else if (!word.startsWith('-')) return commandWord(word) === 'commit' ? { base, git: true, words: words.slice(index + 1), offsets: offsets.slice(index + 1) } : null;
    // Other global options, including --option=value and attached -c values, occupy one word.
  }
  return null;
}

function namedFiles({ words, offsets, git }) {
  const files = [];
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    const offset = offsets[index];
    if (word === '--') break;
    let raw; let fileOption = false;
    if (word === '--file' || word === '--body-file' || (!git && word === '-F')) {
      fileOption = true; raw = words[++index];
    } else if (word.startsWith('--file=')) { fileOption = true; raw = word.slice(7); }
    else if (word.startsWith('--body-file=')) { fileOption = true; raw = word.slice(12); }
    else if (!git && word.startsWith('-F')) { fileOption = true; raw = word.slice(word[2] === '=' ? 3 : 2); }
    else if (git && word.startsWith('-') && !word.startsWith('--')) {
      for (let letter = 1; letter < word.length; letter += 1) {
        if (!'mFcCt'.includes(word[letter])) continue;
        const value = word.slice(letter + 1) || words[++index];
        if (word[letter] === 'F') {
          fileOption = true; raw = value;
          // Retain the existing -F=file spelling too.
          if (raw?.startsWith('=')) raw = raw.slice(1);
        }
        break;
      }
    }
    if (fileOption) {
      files.push({ raw, offset });
      if (files.length > MAX_FILE_OPTIONS) return { refusal: FILE_LIMIT };
    }
  }
  return { files };
}

function readSmallFile(file) {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return '';
    return fs.readFileSync(file, 'utf8');
  } catch { return ''; }
}

// Cache both resolution and inspection for one call, including missing and oversized files.
class AttributionFileScreen {
  constructor(readFile = readSmallFile) {
    this.readFile = readFile;
    this.resolved = new Map();
    this.checked = new Map();
  }

  hasAttribution(base, raw) {
    if (!raw || raw === '-') return false;
    if (!this.resolved.has(base)) this.resolved.set(base, new Map());
    const paths = this.resolved.get(base);
    if (!paths.has(raw)) paths.set(raw, shellPath(base, raw));
    const file = paths.get(raw);
    if (!this.checked.has(file)) this.checked.set(file, hasAttribution(this.readFile(file)));
    return this.checked.get(file);
  }
}

// Returns the refusal reason, or '' when the command may run.
function attributionRefusal(command, cwd) {
  const text = String(command || '');
  if (text.length > MAX_COMMAND_CHARS) return `This shell command exceeds the attribution check's ${MAX_COMMAND_CHARS}-character limit. Split it into smaller commands and retry.`;
  const rawCommand = commitOrPr(text);
  if (rawCommand && hasAttribution(text)) return MESSAGE;
  const root = cwd || process.cwd();
  const commands = shellCommands(text).map((current) => messageCommand(withoutStopParsing(current, text), root)).filter(Boolean);
  if (commands.some((current) => current.refusal)) return DIRECTORY_LIMIT;
  if (!rawCommand && !commands.length) return '';
  if (hasAttribution(text)) return MESSAGE;
  const paired = new Set();
  const screen = new AttributionFileScreen();
  for (const current of commands) {
    const result = namedFiles(current);
    if (result.refusal) return result.refusal;
    for (const { raw, offset } of result.files) {
      paired.add(offset);
      if (screen.hasAttribution(current.base, raw)) return MESSAGE;
    }
  }
  // The legacy -C interpretation is retained only for unpaired files. Always check the base
  // folder too: a wrapper or an unmatched quote must not silently disable file screening.
  const legacyDirectory = /\bgit\s+-C\s+("[^"]+"|'[^']+'|\S+)/.exec(text)?.[1]?.replace(/^["']|["']$/g, '');
  const bases = legacyDirectory ? [root, shellPath(root, legacyDirectory)] : [root];
  let unpaired = 0;
  for (const match of text.matchAll(FILE_OPTIONS)) {
    const offset = match.index + (/\s/.test(match[0][0]) ? 1 : 0);
    if (paired.has(offset)) continue;
    if (++unpaired > MAX_FILE_OPTIONS) return FILE_LIMIT;
    const raw = match[1].replace(/^["']|["']$/g, '');
    if (raw === '-') continue;
    for (const base of bases) if (screen.hasAttribution(base, raw)) return MESSAGE;
  }
  return '';
}

const FORCE_MESSAGE = 'This command force-pushes (--force, -f, --force-with-lease, --mirror or a +refspec). Toolkit-governed repositories and evidence stores keep their history: push a new commit or a merge commit instead, or push to a new branch.';
const PUSH_VALUE_LETTERS = 'o';
const PUSH_VALUE_OPTIONS = new Set(['--repo', '--receive-pack', '--exec', '--push-option']);

// The program word git: a path to git, or git spelled with marks a shell removes that the shell reader
// keeps (g\it, $'git', $'\x67it', /usr/bin/gi\t, PowerShell's other quote marks in a bash reading; it
// has already removed ASCII quotes, joined line continuations and expanded braces, as in g"it" and
// {git,push}). gitCommand reads the subcommand the same way (pu\sh), since no git subcommand holds a
// mark (commandWord). Other words keep them: an accepted gap (hook design playbook).
const gitWord = (word) => runsProgram(word, 'git');

// git's global options and its subcommand, with the folder the command runs in. `absolute` says
// whether a -C or --work-tree folder that stands on its own set that folder.
function gitCommand({ words, expanding = [] }, root) {
  const start = words.findIndex(gitWord);
  if (start === -1) return null;
  let base = root;
  let absolute = false;
  let directories = 0;
  // GIT_DIR= set for this one command, or --git-dir: the repository it runs on (read by the store check).
  let gitDir = null;
  for (const word of words.slice(0, start)) if (/^GIT_DIR=/.test(word)) gitDir = word.slice(8);
  for (let index = start + 1; index < words.length; index += 1) {
    const word = words[index];
    if (word === '--git-dir' || word.startsWith('--git-dir=')) {
      const value = word === '--git-dir' ? words[++index] : word.slice(10);
      if (value === undefined) return null;
      gitDir = value;
    } else if (word === '-c' || word === '--config-env') index += 1;
    else if (word.startsWith('--config-env=') || (word.startsWith('-c') && word.length > 2)) continue;
    else if (word === '-C' || word.startsWith('-C')) {
      const value = word === '-C' ? words[++index] : word.slice(2);
      if (value === undefined) return null;
      if (++directories > MAX_DIRECTORY_OPTIONS) return { refusal: DIRECTORY_LIMIT };
      if (value) { base = shellPath(base, value); absolute ||= absoluteShellPath(value); }
    } else if (word === '--work-tree' || word.startsWith('--work-tree=')) {
      const value = word === '--work-tree' ? words[++index] : word.slice(12);
      if (value) { base = shellPath(base, value); absolute ||= absoluteShellPath(value); }
    } else if (GIT_VALUE_OPTIONS.has(word)) index += 1;
    else if (!word.startsWith('-')) return { base, absolute, sub: commandWord(word), args: words.slice(index + 1), expanding: expanding.slice(index + 1), ...(gitDir ? { gitDir: shellPath(base, gitDir) } : {}) };
  }
  return { base, absolute, sub: null, args: [] };
}

// Whether a push rewrites history on the remote: --force and its abbreviations, -f in a
// short-option bundle, --force-with-lease, --mirror, or a refspec that starts with +.
function forcePush({ sub, args }) {
  if (sub !== 'push') return false;
  let positional = 0;
  for (let index = 0; index < args.length; index += 1) {
    const word = args[index];
    if (word === '--') { positional = Infinity; continue; }
    if (positional !== Infinity && word.startsWith('--')) {
      if (word.startsWith('--force') || (word.length >= 5 && '--force'.startsWith(word)) || word === '--mirror') return true;
      if (PUSH_VALUE_OPTIONS.has(word)) index += 1;
      continue;
    }
    if (positional !== Infinity && word.startsWith('-') && word.length > 1) {
      for (let letter = 1; letter < word.length; letter += 1) {
        if (word[letter] === 'f') return true;
        if (PUSH_VALUE_LETTERS.includes(word[letter])) { if (letter === word.length - 1) index += 1; break; }
      }
      continue;
    }
    // The first word after the options is the remote; the rest are refspecs.
    if (positional++ > 0 && word.startsWith('+')) return true;
  }
  return false;
}

// A git folder's config text. A linked worktree's own git folder (.git/worktrees/<name>) has none:
// its commondir file names the main repository's git folder, whose config it shares.
function gitDirConfig(gitDir) {
  const common = readSmallFile(path.join(gitDir, 'commondir')).trim();
  return readSmallFile(path.join(common ? path.resolve(gitDir, common) : gitDir, 'config'));
}

// The repository's git config text, also for a worktree whose .git is a file.
function gitConfigText(root) {
  const dotGit = path.join(root, '.git');
  let gitDir = dotGit;
  try {
    if (fs.statSync(dotGit).isFile()) gitDir = path.resolve(root, readSmallFile(dotGit).replace(/^gitdir:\s*/, '').trim());
  } catch { return ''; }
  return gitDirConfig(gitDir);
}

// An evidence store by its repository name: a remote URL ending in TRANSPORT-<name>.
const STORE_URL = /(?:^|[/:])transport-[\w.-]+?(?:\.git)?\/?$/i;
function storeUrl(url) { return STORE_URL.test(String(url || '').trim()); }

// Whether the repository's GitHub governance state is ENABLED (setup finished or not), or ERROR (a
// merged binding that cannot be used never quietly drops protection). A state that cannot be read, or
// a copy without the state module, counts as not enabled here; the working-tree binding and
// guard-config checks below still apply.
function governanceEnabled(root, registryOptions) {
  try { return ['ENABLED', 'ERROR'].includes(require('./toolkit-governance-state.cjs').governanceState(root, registryOptions).state); } catch { return false; }
}

// Whether the working-tree programme binding says governance is enabled, even if the rest of it does
// not parse: governed repositories no longer carry a rules block, so the binding is the file signal
// that keeps one protected while its governance state cannot be read.
const BINDING_ENABLED = /"governance"\s*:\s*"enabled"/;
function bindingSaysEnabled(root) {
  return BINDING_ENABLED.test(readSmallFile(path.join(root, '.github', 'toolkit-programme.json')));
}

// What protects the repository a folder is in: `checked` when the nearest folder with a .git entry
// carries the guard config or a working-tree binding that says enabled, or its GitHub governance is
// ENABLED, `store` when one of its remotes is an evidence store.
function repositoryKind(folder, cache, registryOptions = {}) {
  if (cache.has(folder)) return cache.get(folder);
  let answer = { checked: false, store: false };
  const current = repositoryRoot(folder);
  if (current) {
    answer = {
      checked: fs.existsSync(path.join(current, '.github', 'personal-data-guard.json'))
        || bindingSaysEnabled(current)
        || governanceEnabled(current, registryOptions),
      store: [...gitConfigText(current).matchAll(/^\s*url\s*=\s*(.+)$/gim)].some((match) => storeUrl(match[1])),
    };
  }
  cache.set(folder, answer);
  return answer;
}

// The nearest folder at or above `folder` with a .git entry, or null.
function repositoryRoot(folder) {
  for (let current = folder, depth = 0; depth < 64; depth += 1) {
    if (fs.existsSync(path.join(current, '.git'))) return current;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

// Returns the refusal reason, or '' when the command may run. A quoted command handed to a
// shell (bash -c "...", pwsh -Command "...") is read too, up to two levels deep.
// `registryOptions` is for tests (the governance decisions file to read).
// `shell` is the shell the command runs in when the host says (shellOf), else null.
function forceRefusal(command, cwd, depth = 0, registryOptions = {}, shell = null) {
  const cache = new Map();
  return eachGitCommand(command, cwd, depth, shell, startQuoting(shell), (git) => {
    if (!forcePush(git)) return '';
    const kind = repositoryKind(git.base, cache, registryOptions);
    const target = git.args.find((word) => !word.startsWith('-'));
    return kind.checked || kind.store || storeUrl(target) ? FORCE_MESSAGE : '';
  });
}

// Calls `judge(git)` for each git command in a shell command line, with the folder it runs in, and
// returns the first refusal (a git -C limit refusal included), or ''. A cd earlier in the same line
// moves the folder; a quoted command handed to a shell is read too, up to two levels deep. The line is
// read with each of its quotings (quotings). `braces` is the brace budget a nested read shares with the
// line around it (braceBudget); each top-level reading has its own. The second pass (`reads`) also reads
// what runs inside the line (readLine) the same way, in the folder it runs in: a here-document's script
// first, then each command's substitutions before the command; `nest` counts those levels (MAX_NEST).
function eachGitCommand(command, cwd, depth, shell, quoting, judge) {
  const read = (reads) => gitCommandsIn(command, cwd, depth, shell, quoting, judge, null, 0, reads);
  return read(null) || secondPass(read, '');
}
function gitCommandsIn(command, cwd, depth, shell, quoting, judge, braces, nest, reads) {
  const text = String(command || '');
  if (text.length > MAX_COMMAND_CHARS || !(mentions(/\bgit\b/i, text) || reads?.bodyWords(text).length)) return '';
  if (nest > MAX_NEST) throw nestLimit();
  const readings = quotings(text, quoting);
  if (readings.length > 1) {
    for (const reading of readings) {
      const refused = gitCommandsIn(text, cwd, depth, shell, reading, judge, braces, nest, reads);
      if (refused) return refused;
    }
    return '';
  }
  const powershell = readings[0] === 'powershell';
  const spans = readings[0] === 'bash';
  const budget = braces || braceBudget(text);
  let root = cwd || process.cwd();
  const { commands, scripts } = readLine(text, powershell, spans, budget, reads);
  const inner = (script, innerShell, innerQuoting) => {
    const key = [nest, depth, root, innerShell, innerQuoting, script].join('\0');
    return reads.get(key) ?? reads.set(key, gitCommandsIn(script, root, depth, innerShell, innerQuoting, judge, budget, nest + 1, reads));
  };
  for (const script of scripts) {
    const refused = inner(script, null, null);
    if (refused) return refused;
  }
  for (const current of withVariables(commands, shell)) {
    for (const script of current.substitutions || []) {
      const refused = inner(script, shell, readings[0]);
      if (refused) return refused;
    }
    if (LOCATION_COMMAND.test(current.words[0])) {
      const target = locationTarget(current.words);
      if (target) root = shellPath(root, target);
      continue;
    }
    const git = gitCommand(current, root);
    if (git?.refusal) return git.refusal;
    const refused = git && git.sub ? judge(git) : '';
    if (refused) return refused;
    if (depth < 2 && SHELLS.test(current.words[0])) {
      for (const word of current.words.slice(1)) {
        if (/\s/.test(word) && mentions(/\bgit\b/i, word)) {
          const nested = gitCommandsIn(word, root, depth + 1, null, nestedQuoting(current.words[0], powershell), judge, budget, nest, reads);
          if (nested) return nested;
        }
      }
    }
  }
  return '';
}

// ---- raw pushes to a bound evidence store ------------------------------------------------------

// STORE_PUSH_MESSAGE and githubSlug live in toolkit-shell-call.cjs, shared with the merge hold.

// The url and pushurl values of each remote in the repository's own config, by remote name.
function remoteUrls(configText) {
  const remotes = new Map();
  let name = null;
  for (const line of configText.split(/\r?\n/)) {
    const section = /^\s*\[\s*([^\s\]"]+)(?:\s+"((?:[^"\\]|\\.)*)")?\s*\]/.exec(line);
    if (section) { name = section[1].toLowerCase() === 'remote' && section[2] !== undefined ? section[2] : null; continue; }
    const value = name !== null && /^\s*(?:url|pushurl)\s*=\s*(.+?)\s*$/i.exec(line);
    if (value) remotes.set(name, [...(remotes.get(name) || []), value[1].replace(/^"(.*)"$/, '$1')]);
  }
  return remotes;
}

// Where a push may go: the first word after its options (a remote name or URL) and --repo's value.
// git takes the word when both are given; both are judged, so either one naming a store refuses.
function pushRemoteWords(args) {
  const found = [];
  let positional = false;
  for (let index = 0; index < args.length; index += 1) {
    const word = args[index];
    if (word === '--') { if (!positional && args[index + 1]) found.push(args[index + 1]); break; }
    if (word === '--repo') { if (args[index + 1]) found.push(args[index + 1]); index += 1; continue; }
    if (word.startsWith('--repo=')) { found.push(word.slice(7)); continue; }
    if (PUSH_VALUE_OPTIONS.has(word) || word === '-o') { index += 1; continue; }
    if (!word.startsWith('-') && !positional) { positional = true; found.push(word); }
  }
  return found;
}
const dryRunPush = (args) => args.some((word) => word === '--dry-run' || (/^-[A-Za-z]+$/.test(word) && word.includes('n') && !word.includes('o')));

// The evidence stores (lower-case owner/name) named by an enabled merged binding cached on this
// computer, at any freshness. None when the cache cannot be read: the push then runs as before.
function boundStores(registryOptions = {}) {
  try { return require('./toolkit-governance-state.cjs').evidenceStoreRepositories(registryOptions).stores; } catch { return new Set(); }
}

// Refuses a git push (a delete or a push of any branch included, a dry run excepted) whose target is
// an evidence store bound on this computer: the named remote's url and pushurl, a URL given in its
// place (--repo included), or every remote of the repository when none is named; --git-dir and a
// GIT_DIR= prefix name the repository read. Only bound stores count, so a
// computer or container with no cached binding behaves as before. Reads git config files only.
function storePushRefusal(command, cwd, depth = 0, registryOptions = {}, shell = null) {
  let stores = null;
  return eachGitCommand(command, cwd, depth, shell, startQuoting(shell), (git) => {
    if (git.sub !== 'push' || dryRunPush(git.args)) return '';
    stores ||= boundStores(registryOptions);
    if (!stores.size) return '';
    const words = pushRemoteWords(git.args);
    // --git-dir or GIT_DIR names the repository itself: its config, else the working folder's.
    let config = '';
    if (git.gitDir) config = gitDirConfig(git.gitDir) || gitConfigText(git.gitDir) || gitConfigText(path.dirname(git.gitDir));
    else { const root = repositoryRoot(git.base); config = root ? gitConfigText(root) : ''; }
    const remotes = remoteUrls(config);
    const urls = words.length ? words.flatMap((word) => remotes.get(word) || [word]) : [...remotes.values()].flat();
    return urls.some((url) => stores.has(githubSlug(url))) ? STORE_PUSH_MESSAGE : '';
  });
}

// The value of a gh option given as `--name value`, `--name=value`, `-X value` or `-Xvalue`, with the
// index of the word that holds it (-1 when absent): { value, at }.
function ghOptionAt(words, long, short) {
  let value = ''; let at = -1;
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    if (word === long || word === short) { at = index + 1; value = words[++index] || ''; }
    else if (word.startsWith(`${long}=`)) { at = index; value = word.slice(long.length + 1); }
    else if (word.startsWith(short) && word.length > 2) { at = index; value = word.slice(2); }
  }
  return { value, at };
}
const ghOption = (words, long, short) => ghOptionAt(words, long, short).value;

// A word that prints the branch HEAD is on (`$(git branch --show-current)`, in backticks too, or the
// rev-parse and symbolic-ref forms): the one computed push word the checks read, as HEAD.
const CURRENT_BRANCH_COMMAND = /^\s*git\s+(?:branch\s+--show-current|rev-parse\s+--abbrev-ref\s+HEAD|symbolic-ref\s+--short\s+HEAD)\s*$/;
const currentBranch = (word) => { const inner = /^\$\(([^()]*)\)$|^`([^`]*)`$/.exec(word); return Boolean(inner) && CURRENT_BRANCH_COMMAND.test(inner[1] ?? inner[2]); };

// `gh pr create` (or its alias `gh pr new`) with its base branch (--base or -B) and the branch it
// proposes (--head or -H, `owner:branch` read as `branch`), or null. `detail` adds the repository it
// names (--repo or -R). A --head a substitution or variable fills in is `unreadable` (a current-branch
// one reads as HEAD).
function pullRequestCreate({ words, expanding = [] }, root, detail = false) {
  const start = words.findIndex((word) => runsProgram(word, 'gh'));
  if (start === -1 || commandWord(words[start + 1] ?? '') !== 'pr' || !['create', 'new'].includes(commandWord(words[start + 2] ?? ''))) return null;
  const rest = words.slice(start + 3);
  if (rest.includes('--dry-run')) return null;
  const given = ghOptionAt(rest, '--head', '-H');
  const computed = given.at >= 0 && Boolean(expanding[start + 3 + given.at]);
  const head = computed ? '' : given.value.replace(/^[^:]*:/, '');
  const unreadable = computed && !currentBranch(given.value);
  return { folder: root, pullRequest: true, base: ghOption(rest, '--base', '-B'), sources: head ? [head] : [], ...(unreadable ? { unreadable } : {}), ...(detail ? { repo: ghOption(rest, '--repo', '-R') } : {}) };
}

// What a `git push` sends: { remote, sources } from its remote and the local side of each refspec,
// or null when it only deletes. No refspec means the current branch; --all and --tags read every
// branch or tag. `detail` adds `destinations` (the remote side of each refspec) and `all` (--all,
// --branches or --mirror). A word a substitution or variable fills in (`expanding`, aligned with
// `args`) may be any branch, commit, remote or option, so the push is `unreadable`; a current-branch
// substitution (currentBranch) is read as HEAD only where git runs in the shell's own folder
// (`ownFolder`), since the shell runs it there: after -C, --git-dir or --work-tree it may name another
// folder's branch.
function pushTarget(args, folder, detail = false, expanding = [], ownFolder = true) {
  if (args.some((word) => word === '--delete' || word === '-d')) return null;
  // A dry run (`--dry-run`, `-n`, or `n` in a short-option bundle without the value-taking `o`) sends nothing.
  if (args.some((word) => word === '--dry-run' || (/^-[A-Za-z]+$/.test(word) && word.includes('n') && !word.includes('o')))) return null;
  let unreadable = false;
  args = args.map((word, index) => {
    if (!expanding[index]) return word;
    if (ownFolder && currentBranch(word)) return 'HEAD';
    unreadable = true; return word;
  });
  const positional = []; const sources = []; const destinations = [];
  let all = false;
  for (let index = 0; index < args.length; index += 1) {
    const word = args[index];
    if (word === '--') { positional.push(...args.slice(index + 1)); break; }
    if (word === '--all' || word === '--branches') { sources.push('--branches'); all = true; } else if (word === '--mirror') all = true;
    else if (word === '--tags') sources.push('--tags');
    else if (PUSH_VALUE_OPTIONS.has(word) || word === '-o') index += 1;
    else if (!word.startsWith('-')) positional.push(word);
  }
  const [remote, ...refspecs] = positional;
  let deletes = 0;
  for (let index = 0; index < refspecs.length; index += 1) {
    let spec = refspecs[index].replace(/^\+/, '');
    if (spec === 'tag' && refspecs[index + 1]) spec = `refs/tags/${refspecs[++index]}`;
    const source = spec.includes(':') ? spec.slice(0, spec.indexOf(':')) : spec;
    if (source) { sources.push(source); destinations.push(spec.includes(':') ? spec.slice(spec.indexOf(':') + 1) || source : source); } else deletes += 1;
  }
  if (deletes && !sources.length && !unreadable) return null;
  return { folder, remote: remote || '', sources, ...(unreadable ? { unreadable } : {}), ...(detail ? { destinations, all } : {}) };
}

// git commands that change what a later push in the same command line sends: commits, the adds
// before them, and the history commands the push check refuses before a push.
const COMMIT_STEPS = new Set(['add', 'stage', 'commit', 'merge', 'cherry-pick', 'revert', 'am', 'rebase']);
// git commands that can make or move the branch a later push in the same command line sends.
const BRANCH_STEPS = new Set(['checkout', 'switch', 'branch', 'worktree']);
// git commands that leave HEAD, the index and the branches as they were; any other earlier step may
// move them before an unconfirmed-folder push, so it is kept as `other`.
const READ_STEPS = new Set(['status', 'log', 'diff', 'show', 'fetch', 'push', 'rev-parse', 'ls-files', 'ls-remote', 'describe']);
// Whether a git step is a plain read: on READ_STEPS, except a fetch that writes a local branch (a
// refspec after the repository with `:` or --update-head-ok), and `config` with only a read option.
function readStep({ sub, args }) {
  if (sub === 'config') return args.some((word) => /^(?:--get(?:-all|-regexp|-urlmatch)?|--list|-l)$/.test(word));
  if (sub === 'fetch') {
    const valueOptions = new Set(['--upload-pack', '--depth', '--deepen', '--shallow-since', '--shallow-exclude', '--negotiation-tip', '-j', '--jobs', '--filter', '--server-option', '-o', '--refmap', '--recurse-submodules-default', '--submodule-prefix']);
    let repository = false;
    let positional = false;
    for (let index = 0; index < args.length; index += 1) {
      const word = args[index];
      if (!positional && (word === '-u' || word === '--update-head-ok')) return false;
      if (!positional && word === '--') { positional = true; continue; }
      if (!positional && valueOptions.has(word)) { index += 1; continue; }
      if (!positional && word.startsWith('-')) continue;
      if (!repository) repository = true;
      else if (word.includes(':')) return false;
    }
    return true;
  }
  return READ_STEPS.has(sub);
}

// The branch a git step creates and its start point ({ name, start }, `HEAD` when none is named):
// `checkout -b|-B <name> [<start>]`, `switch -c|-C <name> [<start>]`, `branch <name> [<start>]` with
// no options, and `worktree add -b|-B <name> <path> [<start>]`. Anything else is null.
function branchCreated(sub, args) {
  const positional = (list) => list.filter((word) => !word.startsWith('-'));
  const after = (flags) => {
    const at = args.findIndex((word) => flags.includes(word));
    return at === -1 || !args[at + 1] ? null : { name: args[at + 1], rest: [...args.slice(0, at), ...args.slice(at + 2)] };
  };
  if (sub === 'checkout' || sub === 'switch') {
    const found = after(sub === 'checkout' ? ['-b', '-B'] : ['-c', '-C', '--create', '--force-create']);
    return found ? { name: found.name, start: positional(found.rest)[0] || 'HEAD' } : null;
  }
  if (sub === 'branch') {
    const words = positional(args);
    return words.length === args.length && words.length >= 1 && words.length <= 2 ? { name: words[0], start: words[1] || 'HEAD' } : null;
  }
  if (sub === 'worktree' && args[0] === 'add') {
    const found = after(['-b', '-B']);
    return found ? { name: found.name, start: positional(found.rest.slice(1))[1] || 'HEAD' } : null;
  }
  return null;
}

// What a push or a new pull request sends, for each one in a command line, with the same cd,
// git -C and nested-shell reading as the force-push check: push and pull-request targets as
// toolkit-push-check.cjs reads them. A push that only deletes sends nothing to check. Each target
// carries `preceding`, the git steps earlier in the same command line ({ folder, sub }, in order),
// because the check runs before any of them.
//
// `confirmed` false says the starting folder may not be where the command runs (a Codex call that
// named no folder). A `cd`, `pushd` or `Set-Location` to a folder that stands on its own, or a git -C
// or --work-tree one, confirms the folder from there on; a relative one keeps the state. Each push,
// pull request and preceding step read from a folder not confirmed carries `folderConfirmed: false`.
// An unconfirmed push also carries `plainGit`: only a single plain git command can check HEAD in
// every reachable working tree; no other command may run alongside it.
//
// `quoting` is the quotings to read the line with (quotings; bash only by default). With two, each
// reading starts from its own copy of `preceding`, and the steps either adds go on for the rest of the
// line around it. `detail` adds each target's destinations and named repository (pushTarget,
// pullRequestCreate). The second pass (`reads`) also reads what runs inside the line (readLine) the same
// way and in order, so its commits count for a push after it; `nest` counts those levels (MAX_NEST).
// Only the second pass marks a target `unreadable`; a target both passes find is given once.
function outgoingChanges(command, cwd, depth = 0, preceding = [], confirmed = true, shell = null, quoting = 'posix', detail = false) {
  const read = (reads) => outgoingIn(command, cwd, depth, preceding.slice(), confirmed, shell, quoting, detail, null, 0, reads);
  const found = read(null);
  const seen = new Set(found.map((target) => JSON.stringify(target)));
  return [...found, ...secondPass(read, []).filter((target) => !seen.has(JSON.stringify(target)))];
}
function outgoingIn(command, cwd, depth, preceding, confirmed, shell, quoting, detail, braces, nest, reads) {
  const text = String(command || '');
  const found = [];
  if (text.length > MAX_COMMAND_CHARS || !(mentions(/\b(?:git|gh)\b/i, text) || reads?.bodyWords(text).length)) return found;
  if (nest > MAX_NEST) throw nestLimit();
  const readings = quotings(text, quoting);
  if (readings.length > 1) {
    // The steps every reading adds, each once, in the order first read (keyed, so a line of many
    // steps is merged in linear time).
    const added = new Map();
    for (const reading of readings) {
      const own = preceding.slice();
      found.push(...outgoingIn(text, cwd, depth, own, confirmed, shell, reading, detail, braces, nest, reads));
      for (const step of own.slice(preceding.length)) {
        const key = JSON.stringify(step);
        if (!added.has(key)) added.set(key, step);
      }
    }
    preceding.push(...added.values());
    return found;
  }
  const powershell = readings[0] === 'powershell';
  const spans = readings[0] === 'bash';
  const plainGit = depth === 0 && nest === 0 && plainGitLine(text);
  const budget = braces || braceBudget(text);
  let root = cwd || process.cwd();
  const withPreceding = (target) => (preceding.length ? { ...target, preceding: preceding.slice() } : target);
  const marked = (entry, known) => (known ? entry : { ...entry, folderConfirmed: false });
  const { commands, scripts } = readLine(text, powershell, spans, budget, reads);
  // A script read before with the same earlier steps adds the same targets and steps again.
  const inner = (script, innerShell, innerQuoting) => {
    const key = [nest, depth, root, confirmed, detail, innerShell, innerQuoting, reads.stepsId(preceding), script].join('\0');
    let cached = reads.get(key);
    if (!cached) {
      const before = preceding.length;
      cached = reads.set(key, { found: outgoingIn(script, root, depth, preceding, confirmed, innerShell, innerQuoting, detail, budget, nest + 1, reads), steps: preceding.slice(before) });
    } else preceding.push(...cached.steps);
    found.push(...cached.found);
  };
  for (const script of scripts) inner(script, null, null);
  for (const read of withVariables(commands, shell)) {
    for (const script of read.substitutions || []) inner(script, shell, readings[0]);
    const current = withoutStopParsing(read, text);
    if (/^(?:cd|pushd|set-location|sl)$/i.test(current.words[0]) && current.words.length === 2) {
      root = shellPath(root, current.words[1]);
      confirmed ||= absoluteShellPath(current.words[1]);
      continue;
    }
    const git = gitCommand(current, root);
    const known = confirmed || Boolean(git?.absolute);
    const push = git && !git.refusal && git.sub === 'push' ? pushTarget(git.args, git.base, detail, reads ? git.expanding : [], git.base === root && !git.gitDir) : null;
    // A push or new pull request cut by an opening parenthesis takes the group's value as its next
    // argument in PowerShell (`git push origin (echo other)`, `@(...)`), which is not read; in bash it
    // does not run at all.
    if (reads && push && current.opensGroup) push.unreadable = true;
    if (push) found.push(withPreceding(marked(known ? push : { ...push, plainGit }, known)));
    if (git && !git.refusal && COMMIT_STEPS.has(git.sub)) preceding.push(marked({ folder: git.base, sub: git.sub }, known));
    if (git && !git.refusal && BRANCH_STEPS.has(git.sub)) {
      const created = branchCreated(git.sub, git.args);
      preceding.push(marked(created ? { folder: git.base, sub: 'create', ...created } : { folder: git.base, sub: git.sub }, known));
    }
    if (git && !git.refusal && !COMMIT_STEPS.has(git.sub) && !BRANCH_STEPS.has(git.sub) && !readStep(git)) {
      preceding.push(marked({ folder: git.base, sub: 'other' }, known));
    }
    const pullRequest = pullRequestCreate(reads ? current : { words: current.words }, root, detail);
    if (reads && pullRequest && current.opensGroup) pullRequest.unreadable = true;
    if (pullRequest) found.push(withPreceding(marked(pullRequest, confirmed)));
    if (depth < 2 && SHELLS.test(current.words[0])) {
      for (const word of current.words.slice(1)) {
        if (/\s/.test(word) && mentions(/\b(?:git|gh)\b/i, word)) found.push(...outgoingIn(word, root, depth + 1, preceding, confirmed, null, nestedQuoting(current.words[0], powershell), detail, budget, nest, reads));
      }
    }
  }
  return found;
}

// Every push and new pull request in a command line with its destinations, read as the credential
// check reads them (each shell reading, each target once): the gate chat check ties a builder to its
// branch with it (toolkit-gate-route.cjs).
function outgoingTargets(command, cwd, shell = null) {
  const seen = new Set();
  return shellReadings(shell).flatMap((reading) => outgoingChanges(command, cwd, 0, [], true, reading, startQuoting(shell), true)).filter((target) => {
    const key = JSON.stringify(target);
    return !seen.has(key) && seen.add(key);
  });
}

// The push check's time budget for one command line: toolkit-push-check.cjs BUDGET_MS, written out
// because reading it here would load that module in the hook's own process (a test keeps them equal).
const PUSH_BUDGET_MS = 30000;
// The time the push check's own process gets beyond its budget to start and load.
const PUSH_START_MS = 5000;
const PUSH_CHILD_FLAG = '--push-check-child';
const UNCHECKED_WAY = 'Fix that cause, then retry: for a branch, commit, remote or option that a command substitution or a variable fills in, write it out (a branch name, or HEAD); for a check that took too long or read too much, push fewer new commits at a time (an older commit first, for example `git push origin <older commit>:<branch>`); with no base branch found, run `git fetch origin` or name `--base`; for an unreadable setting, fix the file it names; when git was not found or could not run, run `setup toolkit`, as also when the check could not start, load, answer or finish (it repairs the Toolkit plugin).';
const uncheckedRefusal = (cause) => `Toolkit could not check this push or pull request for credentials (${cause}), so it refused it.\n${UNCHECKED_WAY}`;
const UNREADABLE_TARGET = 'a command substitution or a variable fills in what it sends, and Toolkit does not run it to find out';

// The push check of each target, in order, sharing one deadline that starts at the first check;
// it stops at the first refusal. Each result is { refusal } or { unchecked: cause } or {}; an
// unreadable target (pushTarget, pullRequestCreate) is unchecked without a check. The push
// check's own process runs this; `check(target, { deadline })` replaces the push check in tests.
function checkTargets(targets, { budgetMs = PUSH_BUDGET_MS, check = (target, options) => require('./toolkit-push-check.cjs').checkOutgoing(target, options) } = {}) {
  const results = [];
  let deadline;
  for (const target of targets) {
    if (target.unreadable) { results.push({ unchecked: UNREADABLE_TARGET }); continue; }
    deadline ??= Date.now() + budgetMs;
    let result;
    try { result = check(target, { deadline }) || {}; } catch { result = { unchecked: 'the check could not load' }; }
    results.push(result);
    if (result.refusal) break;
  }
  return results;
}

// A result list from the push check's own process, or null when it is not one: each entry an object
// whose refusal or unchecked, when present, is text.
function childResults(stdout) {
  let results;
  try { results = JSON.parse(stdout); } catch { return null; }
  const valid = Array.isArray(results) && results.length > 0 && results.every((entry) => entry && typeof entry === 'object' && !Array.isArray(entry)
    && ['refusal', 'unchecked'].every((key) => entry[key] === undefined || typeof entry[key] === 'string'));
  return valid ? results : null;
}

// Runs checkTargets in its own node process (this file, started with PUSH_CHILD_FLAG), stopped at the
// budget plus PUSH_START_MS. A check that throws or is missing exits without an answer; one that never
// finishes loading would block this process for good, so only a separate process can be stopped. On
// Windows a git the stopped process had started runs on to its own end. Costs one node start per
// command line that pushes or opens a pull request.
function checkInOwnProcess(targets, { budgetMs = PUSH_BUDGET_MS, spawn = spawnSync } = {}) {
  const timeout = budgetMs + PUSH_START_MS;
  const result = spawn(process.execPath, [__filename, PUSH_CHILD_FLAG], {
    input: JSON.stringify({ budgetMs, targets }), encoding: 'utf8', timeout, killSignal: 'SIGKILL', windowsHide: true, maxBuffer: MAX_COMMAND_CHARS * 4,
  }) || {};
  if (result.error?.code === 'ETIMEDOUT' || (result.status === null && result.signal)) return [{ unchecked: `it did not finish within ${Math.round(timeout / 1000)} seconds` }];
  if (result.error) return [{ unchecked: `the check could not start (${result.error.code || 'error'})` }];
  if (result.status !== 0) return [{ unchecked: 'the check could not load' }];
  return childResults(String(result.stdout || '')) || [{ unchecked: 'the check gave no answer Toolkit could read' }];
}

// Returns the refusal reason for a push or new pull request that carries a credential
// (toolkit-push-check.cjs) or that the check could not check, or ''. A credential found wins; else
// the first cause it could not check refuses, naming the cause and the way through. Every target of
// one command line shares one time budget (30 seconds, or `budgetMs` in tests). The check runs in its
// own process (checkInOwnProcess; `spawn` is for tests); `check(target, { deadline })` runs a stand-in
// in this process instead (tests). `folderConfirmed` false says `cwd` may not be where the command
// runs (outgoingChanges).
function outgoingRefusal(command, cwd, { budgetMs = PUSH_BUDGET_MS, folderConfirmed = true, shell = null, check, spawn } = {}) {
  let targets;
  // An unknown shell gives the targets of every reading (shellReadings); each is checked once.
  // A read limit refuses the whole call (attributionDecision); other read failures leave the targets unread.
  try { targets = shellReadings(shell).flatMap((reading) => outgoingChanges(command, cwd, 0, [], folderConfirmed, reading, startQuoting(shell))); } catch (error) { if (READ_LIMITS.has(error?.code)) throw error; return ''; }
  const seen = new Set();
  targets = targets.filter((target) => { const key = JSON.stringify(target); if (seen.has(key)) return false; seen.add(key); return true; });
  if (!targets.length) return '';
  const results = check ? checkTargets(targets, { budgetMs, check }) : checkInOwnProcess(targets, { budgetMs, spawn });
  const refused = results.find((result) => result.refusal);
  if (refused) return refused.refusal;
  const unchecked = results.find((result) => result.unchecked);
  return unchecked ? uncheckedRefusal(unchecked.unchecked) : '';
}

// The push check's own process: reads { budgetMs, targets } on stdin and writes checkTargets' results.
function pushCheckChild() {
  const { budgetMs, targets } = JSON.parse(fs.readFileSync(0, 'utf8'));
  process.stdout.write(JSON.stringify(checkTargets(targets, { budgetMs })));
}

// A PreToolUse decision for a shell tool call, in the shape Claude Code and Codex both read. The
// hooks call it for shell calls only, so the call is read as one whatever its tool name. Every check
// reads the same text and judges the folder the command runs in (toolkit-shell-call.cjs).
// `options` is for the push check: tests set its budget or stand-ins (outgoingRefusal).
// `sessionFolderOnly` is for a host whose top-level `cwd` is the chat's folder, which may not be where
// the command runs (Codex): for a call that names no folder of its own, the push check then finds the
// folder itself or refuses (toolkit-push-check.cjs).
// A command whose brace expansions spend the shell reader's budget (BRACE_LIMIT in
// toolkit-shell-call.cjs), or whose substitutions nest too deep (NEST_LIMIT), cannot be read: it is
// refused with that reason where it names git or gh, as written or as the shell may spell it
// (mentions), since every check here judges a git or gh command.
function attributionDecision(input, options = {}) {
  try { return readDecision(input, options); } catch (error) {
    if (!READ_LIMITS.has(error?.code)) throw error;
    if (!mentions(/\b(?:git|gh)\b/i, ShellCall.from(input, { shell: true }).text)) return {};
    return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: error.message } };
  }
}
function readDecision(input, options) {
  const call = ShellCall.from(input, { shell: true });
  const command = call.text;
  const folderConfirmed = !(options.sessionFolderOnly && !call.folders.length);
  // `options.host` is set by the hook entry point ('claude' or 'codex'), never read from the payload.
  const shell = shellOf(input, options.host);
  const reason = call.refusal() || (command && (attributionRefusal(command, call.folder) || shellReadings(shell).map((reading) => forceRefusal(command, call.folder, 0, {}, reading) || storePushRefusal(command, call.folder, 0, {}, reading)).find(Boolean) || outgoingRefusal(command, call.folder, { ...options, folderConfirmed, shell })));
  return reason ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } } : {};
}

if (require.main === module && process.argv[2] === PUSH_CHILD_FLAG) pushCheckChild();

module.exports = Object.freeze({ ATTRIBUTION_PATTERNS, FORCE_MESSAGE, MESSAGE, PUSH_BUDGET_MS, STORE_PUSH_MESSAGE, storePushRefusal, attributionDecision, attributionRefusal, forceRefusal, hasAttribution, outgoingChanges, outgoingRefusal, outgoingTargets, repositoryKind });
