'use strict';

// Reads the pushes and new pull requests in one shell command line, for the checks that judge them:
// force pushes, evidence-store pushes, pushes to the default branch and credentials in what is sent
// (toolkit-attribution-guard.cjs, toolkit-merge-hold.cjs). It runs nothing and reads no file.
//
// It is a closed reader. It knows a small stated set of command shapes, and a line that names `git`
// with `push`, or `gh pr create` (or `new`), and is not wholly inside that set is refused with the plain
// form to use. Nothing is read "as far as possible" and passed, so a new shape is refused until a rule
// here and a test row add it. Any error while reading refuses too.
//
// Read: plain, quoted and backslash-escaped words and $'...' with no escape; `git -C <folder>`, harmless
// `-c` settings and --no-pager before push; newlines, `;`, `&&`, `||`, pipes, comments and simple
// redirections; NAME=value, export NAME=value and PowerShell $name = 'value' at the latest value;
// `cd <folder>`; $(...) up to three deep, as text that is not known; here-documents with a plain end
// word that are quoted or hold no $, backtick or backslash.
// Refused: everything else. The reasons are the refuse() calls below.
//
// Text that only names a push (a message, a note, a script being written) is data. It may be printed,
// searched or stored by a listed program and by nothing else, and from then on only listed programs may
// run in that line. Words and here-documents that spell out a `git push` are still judged as one, read
// the open way (openText), because the checks have always refused them where the push would be.
//
// Shells: 'posix' reads as bash and 'powershell' as PowerShell. For any other value the shell is not
// known, so the line must be readable both ways and the pushes of both readings are judged. Only bash
// and PowerShell are covered; zsh, which some hosts run as their Bash tool, was not tested.
//
// A variable's value and the folder are used only while every step since they were set is one known to
// leave them alone (PushReader.forget). After any other step they are not known, and a push that needs
// them is refused.
//
// Limits: 1 MB of text with every value put in, three nested $(...), folders of 4,096 characters. One
// pass, so time grows with the length of the line.
//
// Not covered, because these checks stop mistakes and not a person set on getting round them:
// - a script or program that runs git itself (`bash deploy.sh`, node, python, make, npm);
// - a git alias, hook or setting that was there before, and a hook file written by hand;
// - a computed word in a line that never says push (`git pu*h`);
// - `git send-pack`;
// - which URLs a remote name pushes to: the judges read that from git's settings.
// A push inside $(...) is refused whatever the variable that takes its output is used for.

const { SHELLS, absoluteShellPath, assignVariable, assignmentOf, braceBudget, commandWord, folderWord, mentions, runsProgram, shellCommands, shellPath } = require('./toolkit-shell-call.cjs');

const MAX_TEXT_CHARS = 1024 * 1024;
const MAX_SUBSTITUTION_DEPTH = 3;
const MAX_OPEN_TEXT_DEPTH = 2;
// No real folder is longer, and a path that grows with every `cd a` would make each step cost more.
const MAX_FOLDER_CHARS = 4096;
// Pushes times git commands: each push is judged with the git commands before it.
const MAX_PUSH_STEPS = 1000 * 1000;
// Each join copies the line once.
const MAX_JOINS = 1000;

// ---- the screens: which lines are read at all --------------------------------------------------

const GIT = /\bgit\b/i;
const GIT_OR_GH = /\b(?:git|gh)\b/i;
const PUSH = /(?<![\w./\\-])push(?![\w./\\-])/i;
// `gh pr create` or `gh pr new` with up to four options, each with its value, between the words.
const GH_OPTIONS = '(?:--?[\\w%-]+(?:=\\S*)?\\s+(?:[^\\s-]\\S*\\s+)?){0,4}';
const CREATE = new RegExp(`\\bgh(?:\\.exe)?\\s+${GH_OPTIONS}pr\\s+${GH_OPTIONS}(?:create|new)(?![\\w./\\\\-])`, 'i');
// A `\n` written as an escape (printf, $'...') parts words as the newline it stands for.
const withoutEscapes = (text) => text.replace(/\\[abefnrtv]/g, ' ');
const says = (pattern, text) => mentions(pattern, text) || (text.includes('\\') && mentions(pattern, withoutEscapes(text)))
  // Git Bash drops a carriage return and bash a NUL, so `pu\rsh` is `push` there.
  || (/[\r\0]/.test(text) && says(pattern, text.replace(/[\r\0]/g, '')));
const namesPush = (text) => says(PUSH, text) && says(GIT, text);
const namesCreate = (text) => says(CREATE, text);
// Whether a command line names a push or a new pull request, in any spelling a shell joins.
const namesOutgoing = (text) => namesPush(text) || namesCreate(text);

// ---- what the set holds ------------------------------------------------------------------------

// Variables that change which program, folder, repository, remote or settings a later command uses, or
// how bash reads the rest of the line. Git and gh run the editor and browser ones as commands.
const STEERING = /^(?:PATH|PATHEXT|EDITOR|VISUAL|BROWSER|LESSOPEN|LESSCLOSE|POSIXLY_CORRECT|ENV|IFS|CDPATH|SHELLOPTS|HOME|HOMEDRIVE|HOMEPATH|USERPROFILE|XDG_CONFIG_HOME|BASH.*|LD_.*|DYLD_.*|PS[A-Z0-9].*|GIT_(?!TERMINAL_PROMPT$|PAGER$).*|GH_(?!PAGER$|PROMPT_DISABLED$|NO_UPDATE_NOTIFIER$).*)$/i;
// Variables the shell itself changes, so a value set here is not the value read later.
const SHELL_OWNED = /^(?:_|S?RANDOM|SECONDS|LINENO|EPOCH\w+|OLDPWD|PWD|COLUMNS|LINES|DIRSTACK|GROUPS|FUNCNAME|PIPESTATUS|REPLY|OPT\w+|E?UID|PPID|HIST\w+|COMP_\w+|COPROC|MAPFILE|HOSTNAME|HOSTTYPE|MACHTYPE|OSTYPE|SHLVL)$/;
const POWERSHELL_OWNED = /^(?:_|args|input|matches|error|host|home|pid|pwd|psitem|this|true|false|null|event\w*|sender|lastexitcode|executioncontext|shellid|stacktrace|nestedpromptlevel|myinvocation|foreach|switch|profile|ofs|is\w+)$/i;
// Bash words that change how the rest of the line is read or run, or set variables unseen.
const BASH_REFUSED = new Set(('. source eval exec alias unalias declare typeset local readonly shopt unset trap enable hash read mapfile readarray '
  + 'pushd popd dirs builtin command let getopts bind complete compgen compopt caller bg fg jobs kill disown suspend fc history logout return break continue shift times ulimit umask '
  + 'if then else elif fi for while until do done case esac select function time coproc in [[ ]] { } !').split(' '));
const POWERSHELL_REFUSED = /^(?:foreach|for|while|if|else|elseif|switch|do|until|try|catch|finally|function|filter|return|param|begin|process|end|trap|throw|break|continue|data|class|enum|using|workflow|configuration|(?:set|new|import)-alias|[sn]al|ipal|(?:set|new|clear|remove)-variable|set|[sncr]v|clv|(?:set|clear|rename|move)-item|si|cli|rni|ren|new-psdrive|ndr|mount|import-module|ipmo|invoke-expression|iex|invoke-command|icm)$/i;
// PowerShell's common parameters that write a variable, and its variable-like drives.
const POWERSHELL_SETS = /^(?:-(?:[eiopw]v|(?:out|error|warning|information|pipeline)v\w*)(?::.*)?|(?:.*\\)?(?:variable|env|alias|function):.*)$/is;
const POWERSHELL_FOLDER = /^(?:cd|chdir|sl|set-location|push-location|pushd|pop-location|popd|[a-z]:|cd(?:\.\.|\\|~))$/i;
// Programs a word holding push text may be given to: they print, search, copy or store it, or are
// languages of their own that Toolkit has never read into.
const LISTED = new Set(('echo printf grep rg cat head tail wc sort uniq cut tr jq ls gh git node python python3 npm npx diff cmp tee sed awk test [ cd rm cp mv mkdir '
  + 'stat file curl touch true false pwd : sleep dirname basename realpath export set').split(' '));
const POWERSHELL_LISTED = /^(?:write-(?:output|host)|select-string|get-content|gc|select-object|where-object|sort-object|out-null|out-file|out-string|set-content|add-content|set-location|sl|test-path|copy-item|remove-item|new-item|get-childitem|measure-object)$/i;
// PowerShell cmdlets that read or print, so they leave the line's variables and folder alone. Any other may
// be given a variable's name (`-SessionVariable b`), write one as if it were a file (`variable:b`) or move
// the folder, and a script may do all three.
const POWERSHELL_READS = /^(?:write-(?:output|host|error|warning|verbose)|select-(?:string|object)|(?:where|sort|measure|compare|foreach|group)-object|get-(?!variable|psbreakpoint)[a-z]+|test-path|(?:split|join|resolve)-path|out-(?:null|string|host|default)|format-(?:table|list|wide)|convert(?:to|from)-json|start-sleep)$/i;
// PowerShell's own short names for those others, in both its versions. A short name that is not here is a
// reading one or a program, which cannot change the line's variables or folder.
const POWERSHELL_WRITES = /^(?:ac|asnp|clc|clp|cnsn|copy|cpi?|cpp|curl|dbp|del|dnsn|ebp|epal|epcsv|epsn|erase|etsn|exsn|gbp|gv|ihy|ii|ipcsv|ipsn|irm|iwmi|iwr|md|mi|mkdir|move|mp|mv|ni|nmo|nsn|r|rbp|rcjb|rcsn|rd|rdr|ri|rjb|rm|rmdir|rmo|rnp|rp|rsn|rsnp|rujb|rwmi|sajb|saps|sasv|sbp|sc|shcm|sp|spjb|spps|spsv|start|sujb|swmi|tee|trcm|wget)$/i;
// A word that cannot name a variable as a file: an exact one is looked at itself (POWERSHELL_SETS), and any
// other starts as a path on a disk and is no list.
const namesNoVariable = (word) => word.known || (/^(?:[a-z]:|\.{1,2})?[\\/]/i.test(word.text.slice(0, word.sure)) && !word.text.includes(','));
// A `%n` in a printf format writes a variable. `%%` is a percent sign.
const writesCount = (format) => /%[^A-Za-z%(]*[hlLjzt]*n/.test(format.replace(/%%/g, ''));
// The git commands a word holding push text may be given to: none runs its arguments.
const GIT_LISTED = new Set(('stash log diff show add commit grep status checkout switch fetch rm mv ls-files ls-tree ls-remote cat-file blame restore branch merge tag rev-parse rev-list reset '
  + 'apply worktree clone init diff-tree merge-base check-ignore check-attr hash-object archive describe shortlog reflog cherry-pick revert pull remote config symbolic-ref').split(' '));
const PLAIN_NAME = /^[A-Za-z][\w-]*$/;
// git commands and options that run a command or a script.
const GIT_RUNS = /^(?:bisect|submodule|filter-branch|difftool|mergetool|hook|maintenance|for-each-repo|subtree)$/;
const GIT_RUN_OPTION = /^--(?:exe|ext|upl|recei|open|templ)/;
const GIT_RUN_LETTER = { rebase: /^-x/, clone: /^-u/, grep: /^-O/ };
// git options and `-c` settings that change nothing about what or where a push sends.
const GIT_PLAIN_OPTION = /^(?:-P|--(?:no-pager|no-optional-locks|literal-pathspecs))$/;
const GIT_PLAIN_SETTING = /^(?:core\.(?:quotepath|autocrlf|longpaths|safecrlf)|core\.pager=(?:cat)?$|user\.(?:name|email)|color\.ui|advice\.[a-z]+|commit\.gpgsign|merge\.(?:renames|conflictstyle)|diff\.(?:renames|renamelimit|algorithm|context|noprefix|mnemonicprefix|colormoved)|gc\.auto|init\.defaultbranch)(?:=|$)/i;
const CONFIG_READ = /^(?:--(?:get(?:-all|-regexp|-urlmatch|-color|-colorbool)?|list)|-l)$/;
const CONFIG_WRITE = /^--(?:add|unset(?:-all)?|replace-all|rename-section|remove-section|edit)$|^-e$/;
const REMOTE_READ = /^(?:-v|--verbose|show|get-url|update|prune)$/;
const UPSTREAM_CHANGE = /^(?:-u.*|--set-upstream-to.*|--unset-upstream|--edit-description)$/;
// A word that is one single-quoted text, in which neither shell puts anything.
const SINGLE_QUOTED = /^(?:-\w+|--message=)?'[^']*'$/;
// How `git commit` takes its message (-m, -F), and its other options that leave the message alone. Any other may change it.
const MESSAGE_OPTION = /^(?:-[aqnvio]*([mF])|--(message|file)(?:=|$))/;
const COMMIT_PLAIN = /^(?:-[aqnvio]+|-[uS].*|--(?:all|quiet|verbose|no-verify|amend|no-edit|allow-empty(?:-message)?|only|include|reset-author|(?:no-)?gpg-sign|(?:gpg-sign|author|date|cleanup)=.*))$/s;
// A word that is all one `"$(cat <<'EOF' ...)"`, with the text of its here-document.
const DOCUMENT_WORD = /^(?:-\w+|--message=)?"\$\([ \t\n]*cat[ \t]+<<-?[ \t]*(['"]?)([\w-]+)\1[ \t]*\n((?:(?![ \t]*\2[ \t]*\n)[^\n]*\n)*)\t*\2\s*\)"$/;
// The few programs and git commands that surely write no file; any other may have, so a file a later commit names is not read.
const STILL = /^(?:cd|echo|cat|head|tail|grep|wc|cut)$/;
const GIT_STILL = /^(?:add|stage|commit|push|fetch|status|rev-parse|ls-files|ls-remote|branch|tag|config|remote|diff|log|show)$/;
// gh's pull request options whose value is free text, so a quoted value Toolkit cannot work out is fine.
const FREE_TEXT = /^(?:-[tbFlarmpT]|--(?:title|body|body-file|label|assignee|reviewer|milestone|project|template|recover))$/;
const FREE_TEXT_JOINED = /^--(?:title|body|body-file|label|assignee|reviewer|milestone|project|template|recover)=/;

// White space a shell may or may not part words at, outside quotes.
const ODD_SPACE = /[^\S \t\n]|[\0\u0085]/;
const WORD_END = /[ \t\n;|&)]/;

// Everything words hold, for names(): what they are and, where that is not known, how they are written.
const spoken = (words) => words.map((word) => (word.known ? word.text : `${word.text} ${word.source}`)).join(' ');

class Unreadable extends Error {}
const refuse = (reason) => { throw new Unreadable(reason); };

// The folder a word leads to from `folder`.
function folderFrom(folder, word) {
  const to = shellPath(folder, word);
  return to.length > MAX_FOLDER_CHARS ? refuse('a folder path that is too long (over 4,096 characters)') : to;
}

const plainForm = 'Run the push on its own in one of these forms: `git push -u origin <branch>` or `git -C <folder> push origin <branch>`, with the branch written out (`git push origin HEAD` pushes the current branch). For a pull request, run `gh pr create --title "<title>" --body-file <file>` on its own. If this line pushes nothing, split it, or write the loop to a script file and run that.';
const unreadableMessage = (reason) => `Toolkit could not work out exactly what the push or pull request in this command line would send, because of ${reason}, so it refused the whole line. ${plainForm}`;

// ---- the open reading of stored text -----------------------------------------------------------

// Words without their redirections (`2>&1`, `> out.log`, `feat>out.log`).
function withoutRedirections(words) {
  const kept = [];
  let target = false;
  for (const word of words) {
    if (target) { target = false; continue; }
    const found = /^(.*?)((?:>>?|<<<|<<-?|<>?|>\|)(?:&(?:\d+|-)?)?)(.*)$/s.exec(word);
    if (!found) { kept.push(word); continue; }
    target = !found[3] && !/&(?:\d+|-)$/.test(found[2]);
    if (found[1] && !/^(?:\d+|&|\*)$/.test(found[1])) kept.push(found[1]);
  }
  return kept;
}

// The git command or new pull request that stored words spell out, wherever in them the program is
// named, as an entry (PushReader), or null.
function openEntry(words, place) {
  const at = words.findIndex((word) => runsProgram(word, 'git') || runsProgram(word, 'gh'));
  if (at === -1) return null;
  let folder = place.folder;
  let confirmed = place.confirmed;
  if (runsProgram(words[at], 'gh')) {
    const rest = words.slice(at + 1).filter((word) => word !== '--%');
    return commandWord(rest[0] ?? '') === 'pr' && /^(?:create|new)$/.test(commandWord(rest[1] ?? '')) ? { kind: 'pullRequest', stored: true, folder, confirmed, args: rest.slice(2) } : null;
  }
  // A repository named beside the folder is one no judge here reads.
  let elsewhere = words.slice(0, at).some((word) => /^GIT_DIR=/i.test(word));
  for (let index = at + 1; index < words.length; index += 1) {
    const word = words[index];
    const named = /^(?:-C|--work-tree)$/.test(word) ? words[++index] : /^(?:-C|--work-tree=)(.+)$/s.exec(word)?.[1];
    if (named) { folder = folderFrom(folder, named); confirmed ||= absoluteShellPath(named); continue; }
    if (named !== undefined) continue;
    if (/^--git-dir(?:=|$)/.test(word)) elsewhere = true;
    if (/^(?:-c|--git-dir|--namespace|--config-env|--super-prefix)$/.test(word)) { index += 1; continue; }
    if (word.startsWith('-')) continue;
    const sub = commandWord(word);
    if (sub === 'push' && elsewhere) refuse('a git folder named apart from the working folder in a stored push');
    return { kind: 'git', stored: true, folder, confirmed, sub, args: words.slice(index + 1) };
  }
  return null;
}

// The entries that text nothing in this line runs spells out as commands: a here-document's body, or
// a script given to a shell. Read with every quoting its own shell may use, so it is never read more
// narrowly than a check that does not know which shell will run it. `braces` holds a brace budget for each
// quoting, which every stored text of a command line shares, so many small scripts cannot each spend a
// whole one and a text read in two quotings is not refused at half its length.
const braceBudgets = (text) => ({ plain: braceBudget(text), spans: braceBudget(text), powershell: braceBudget(text) });
function openText(text, place, { shell, braces }, depth = 0) {
  if (!says(GIT_OR_GH, text)) return [];
  const quotings = [{ braces: braces.plain }];
  if (text.includes('`')) quotings.push({ backtickSpans: true, braces: braces.spans });
  if (shell !== 'posix' && /[\\`]/.test(text)) quotings.push({ powershell: true, braces: braces.powershell });
  return quotings.flatMap((quoting) => {
    const entries = [];
    const variables = new Map();
    const here = { ...place };
    for (const command of shellCommands(text, quoting)) {
      const assigned = assignmentOf(command.words);
      if (assigned) { assignVariable(variables, assigned); continue; }
      const words = withoutRedirections(command.words.map((word) => folderWord(word, variables, shell)));
      if (!words.length) continue;
      if (/^(?:cd|pushd|chdir|set-location|sl|push-location)$/i.test(words[0])) {
        const target = words.slice(1).filter((word) => !word.startsWith('-') && !/^\/d$/i.test(word)).pop();
        if (target) { here.folder = folderFrom(here.folder, target); here.confirmed ||= absoluteShellPath(target); }
        continue;
      }
      const entry = openEntry(words, here);
      if (entry) entries.push(entry);
      if (depth < MAX_OPEN_TEXT_DEPTH && SHELLS.test(words[0])) for (const word of words.slice(1)) if (/\s/.test(word)) entries.push(...openText(word, here, { shell: null, braces }, depth + 1));
    }
    return entries;
  });
}

// ---- the closed reader -------------------------------------------------------------------------

// One reading of one command line. `entries` then holds, in the order they run:
//   { kind: 'git', folder, confirmed, sub, args }         every git command, pushes included
//   { kind: 'pullRequest', folder, confirmed, args }      every `gh pr create`
// `stored: true` marks one spelled out in text that this line only prints, searches or stores.
// `confirmed` is false while the folder rests on a starting folder the host did not confirm. The words
// of a push are exact; a word of another git command that is not known is given as far as it is.
class PushReader {
  constructor(text, { powershell = false, shell = null, folder = process.cwd(), confirmed = true, whole = false } = {}) {
    this.text = powershell ? text.replace(/\r\n/g, '\n') : text;
    this.at = 0;
    this.powershell = powershell;
    this.shell = shell;
    this.braces = braceBudgets(text);
    this.entries = [];
    // With `whole` the line is read to its end whatever it names, and each command is kept (readCommands).
    this.whole = whole;
    this.commands = [];
    // Where the line is now: its folder, or not `known` after a move Toolkit cannot follow.
    this.place = { folder, confirmed, known: true };
    // The variables whose latest value is certain. One that is not here is not known.
    this.values = new Map();
    // The length of every value put in so far, which counts toward the limit as if it were typed.
    this.expanded = 0;
    // Old values to put back when a bash $(...) ends, since a subshell changes nothing outside it.
    this.undo = [];
    // How often a value changed or stopped being certain, and whether the current pipeline's own words did it.
    this.shifts = 0;
    this.shifting = false;
    // What a `&&` may have skipped: variable names, and whether the folder moved.
    this.skippable = new Set();
    this.skippableMove = false;
    this.joiner = '';
    this.depth = 0;
    this.quotedDepth = 0;
    this.documents = [];
    // Up to where join() has dropped line breaks, and how often it did.
    this.joinedTo = 0;
    this.joins = 0;
    // A program that could run a here-document of the current line has been given the line.
    this.unlisted = false;
    // Push text was printed or stored, so from here only listed programs may run.
    this.said = false;
    // Push text was put in a variable.
    this.held = false;
    // Git's settings or remotes were changed.
    this.settings = false;
    // Whether a step so far may have changed a file, and the last file written as a here-document: { file, document }.
    this.stirred = false;
    this.saved = null;
    this.push = namesPush(this.text);
    this.create = namesCreate(this.text);
    this.last = Math.max(this.text.toLowerCase().lastIndexOf('push'), ...(this.create ? ['create', 'new'].map((word) => this.text.lastIndexOf(word)) : []));
  }

  read() {
    if (this.text.length > MAX_TEXT_CHARS) refuse('its length (over 1 MB)');
    if (this.text.includes('\0')) refuse('a NUL character');
    this.list(false);
    const sends = this.entries.filter(({ kind, sub }) => kind === 'pullRequest' || sub === 'push').length;
    if (sends * this.entries.length > MAX_PUSH_STEPS) refuse('more pushes and git commands than Toolkit reads in one line');
    return this.entries;
  }

  // Whether text names a push or a new pull request, in a line that holds one.
  names(text) { return (this.push && says(PUSH, text)) || (this.create && namesCreate(text)); }

  // ---- lists and pipelines

  peek(ahead = 0) { return this.text[this.at + ahead]; }

  // The match of a sticky pattern here, or null; the match is not consumed.
  match(pattern) { pattern.lastIndex = this.at; return pattern.exec(this.text); }

  blanks() {
    for (;;) {
      const char = this.peek();
      if (char === ' ' || char === '\t') this.at += 1;
      else if (char === '\\' && this.peek(1) === '\n' && !this.powershell) { this.joinedLine(); this.at += 2; } else break;
    }
    if (ODD_SPACE.test(this.peek() ?? ' ')) refuse('an unusual white-space character');
  }

  // Bash drops a backslash and the line break after it before it reads anything, so `$F\` + line break + `X`
  // is `$FX`. This is the one place that drops them inside words: from here to the next blank, quote mark,
  // bracket or operator, before any of that is read. (blanks() passes the ones between words.)
  join() {
    if (this.powershell || this.at < this.joinedTo) return;
    const piece = this.match(/(?:[^\s\\'"`();|&<>]|\\[^])*/y)[0];
    const whole = piece.replace(/\\([^])/g, (pair, next) => (next === '\n' ? '' : pair));
    if (whole !== piece) {
      this.joinedLine();
      this.joins += 1;
      if (this.joins > MAX_JOINS) refuse('more words parted by a backslash and a line break than Toolkit reads in one line');
      this.text = this.text.slice(0, this.at) + whole + this.text.slice(this.at + piece.length);
    }
    this.joinedTo = this.at + whole.length;
  }

  // A newline inside a word or joined by a backslash, while a here-document waits for its body.
  joinedLine() { if (this.documents.length) refuse('a line break inside a command that starts a here-document'); }

  comment() {
    const from = this.at;
    while (this.peek() !== undefined && this.peek() !== '\n') this.at += 1;
    if (/[\r\u0085\u2028\u2029]/.test(this.text.slice(from, this.at))) refuse('an unusual white-space character');
  }

  list(inner) {
    for (;;) {
      this.blanks();
      const char = this.peek();
      if (char === undefined) {
        if (inner) refuse('a $( that is not closed');
        if (this.documents.length) refuse('a here-document that is not closed');
        return;
      }
      if (char === '\n') { this.at += 1; this.bodies(); continue; }
      if (char === ';') { if (this.peek(1) === ';') refuse('`;;`'); this.at += 1; continue; }
      if (char === '#') { this.comment(); continue; }
      if (inner && char === ')') {
        if (this.documents.length) refuse('a here-document that is not closed');
        this.at += 1;
        return;
      }
      if (!inner && this.finished()) return;
      this.joiner = this.pipeline();
      if (this.joiner !== '&&') this.settle();
    }
  }

  // Whether nothing from here on can push: no push text was stored, and the rest names none.
  finished() {
    if (this.whole || this.said || this.documents.length || this.at <= this.last) return false;
    if (!namesOutgoing(`git ${this.text.slice(this.at)}`)) return true;
    this.last = Infinity;
    return false;
  }

  // Once a chain ends, or `||` takes its other side, what a `&&` may have skipped is not known.
  settle() {
    for (const name of this.skippable) this.setValue(name, null);
    this.skippable.clear();
    if (this.skippableMove) this.place = { ...this.place, known: false };
    this.skippableMove = false;
  }

  // Sets a variable to a value this step is certain to leave in it, or to null for one that is not known.
  setValue(name, value) {
    const owned = this.powershell ? POWERSHELL_OWNED : SHELL_OWNED;
    // A $(...) is a shell of its own in bash. In PowerShell it runs in the line's, whenever that word is read.
    if (this.depth && !this.powershell) this.undo.push([name, this.values.get(name)]);
    if (typeof value !== 'string' || this.joiner === '||' || owned.test(name) || (this.depth && this.powershell)) this.values.delete(name);
    else this.values.set(name, value);
    if (this.joiner === '&&') this.skippable.add(name);
    this.shifts += 1;
  }

  // The one rule for values and the folder: each is the latest only while every step since is one known to
  // leave it alone. After any other step nothing is certain, so a push that needs one is refused.
  forget({ folder = false } = {}) {
    for (const name of [...this.values.keys()]) this.setValue(name, null);
    if (folder) this.place = { ...this.place, known: false };
  }

  // Whether a command, named '' when it is a file run by its path, is known to leave every variable alone,
  // apart from those it plainly sets. Bash's own commands that do not are refused (BASH_REFUSED, builtin()),
  // and other programs cannot change them.
  leavesValues(name, words) {
    if (this.powershell) return POWERSHELL_FOLDER.test(name) || (/^\w[\w.]*$/.test(name) && !/\.psm?1$/i.test(name) ? !POWERSHELL_WRITES.test(name) : POWERSHELL_READS.test(name)) || (this.listed(name) && name !== 'curl' && words.every(namesNoVariable));
    if (name === 'printf') { const format = words[words[1]?.text === '--' ? 2 : 1]; return !format || (format.known && !writesCount(format.text)); }
    // `[ $x ]` is `[ -v a[B=5] ]` when $x holds that. A number or an exit code cannot.
    if (name === '[' || name === 'test') return words.every((word) => word.known || word.quoted || /^\$[?#]$/.test(word.source));
    return true;
  }

  // One pipeline; returns the `&&` or `||` after it, or ''.
  pipeline() {
    const stages = [];
    const before = this.shifts;
    let joiner = '';
    for (;;) {
      this.blanks();
      stages.push(this.simple());
      this.blanks();
      const pair = `${this.peek() ?? ''}${this.peek(1) ?? ''}`;
      if (pair === '||' || pair === '&&') { joiner = pair; this.at += 2; this.lineBreak(); break; }
      if (pair === '|&') refuse('`|&`');
      if (pair[0] === '&') refuse(this.powershell ? '`&`' : 'a background `&`');
      if (pair[0] !== '|') break;
      this.at += 1;
      this.lineBreak();
    }
    if (this.powershell && (joiner || this.joiner) && stages.some((command) => command.assigns)) refuse('a PowerShell value set inside a `&&` or `||` chain');
    this.shifting = this.shifts !== before && this.powershell;
    let document = false;
    for (const command of stages) {
      document ||= command.documents > 0;
      this.run(command, { piped: stages.length > 1, document });
      if (this.whole) this.commands.push({ ...command, to: this.folder(command.words[command.settings + 1]) });
      // A value set in front of a command is that command's own, but stays for some (`B=x export B`).
      if (command.words.length > command.settings) for (const name of command.names) this.setValue(name, null);
    }
    return joiner;
  }

  // The line break allowed after a `|`, `&&` or `||`.
  lineBreak() { this.blanks(); if (this.peek() === '\n') { this.at += 1; this.bodies(); this.blanks(); } }

  // ---- words

  // One simple command: { words, documents, assigns }, its redirections read and dropped.
  simple() {
    // `mayFail`: it opens a file, and a command whose redirection fails does not run.
    const command = { words: [], opened: [], documents: 0, input: null, into: null, assigns: null, settings: 0, names: new Set(), mayFail: false };
    let redirected = false;
    const assigned = this.powershell && this.match(/\$(env:)?([A-Za-z_]\w*)[ \t]*=(?!=)[ \t]*/iy);
    if (assigned) {
      if (assigned[1] && STEERING.test(assigned[2])) refuse('a setting that changes what git runs or reads');
      this.at += assigned[0].length;
      command.assigns = { name: assigned[2].toLowerCase(), environment: Boolean(assigned[1]) };
    }
    for (;;) {
      this.blanks();
      const char = this.peek();
      if (char === undefined || char === '\n' || char === ';' || char === '|') break;
      if (char === ')') { if (this.depth) break; refuse('a `)` with no opening'); }
      if (char === '(') refuse('a group in parentheses');
      if (char === '#') { this.comment(); break; }
      if (char === '&') {
        if (this.peek(1) !== '>' || this.powershell) break;
        this.at += 1;
      }
      this.join();
      if (!this.powershell && this.match(/\{[^\s{}]+\}[<>]/y)) refuse('a file number kept in a variable');
      if (this.match(this.powershell ? /[1-6*]?>/y : /\d*[<>]/y)) { this.redirection(command); redirected = true; continue; }
      const word = this.word(command);
      if (!this.powershell && command.words.length === command.settings && /^[A-Za-z_]\w*\+?=/.test(word.text)) {
        if (!word.setting) refuse('a NAME=value whose name is not written plainly');
        command.settings += 1;
        command.names.add(word.setting);
      }
      command.words.push(word);
    }
    if (!command.words.length && !redirected) refuse(this.powershell && this.peek() === '&' && this.peek(1) !== '&' ? '`&`' : command.assigns ? 'a PowerShell value that is not a quoted word' : 'an operator with no command beside it');
    return command;
  }

  redirection(command) {
    const operator = this.match(/(?:\d*|\*)(<<-?|<>|<|>>|>)/y);
    this.at += operator[0].length;
    if (operator[1][0] === '<') command.input = null;
    if (/[<>(]/.test(this.peek() ?? '')) refuse('a here-string or process substitution');
    if (operator[1].startsWith('<<')) {
      this.blanks();
      const end = this.match(/(?:'(\w[\w-]*)'|"(\w[\w-]*)"|(\w[\w-]*))(?=[ \t\n;|&)<>]|$)/y);
      if (!end) refuse('a here-document whose end word is not a plain word');
      this.at += end[0].length;
      const document = { end: end[1] ?? end[2] ?? end[3], quoted: end[3] === undefined, tabs: operator[1] === '<<-', silent: this.quotedDepth > 0 };
      this.documents.push(document);
      if (/^0?</.test(operator[0])) command.input = document;
      command.documents += 1;
      return;
    }
    if (this.peek() === '&') {
      const copied = this.match(this.powershell ? /&1(?=[ \t\n;|)]|$)/y : /&(?:\d+|-)(?=[ \t\n;|&)]|$)/y);
      if (!copied) refuse('an unusual redirection');
      this.at += copied[0].length;
      return;
    }
    if (this.peek() === '|') refuse('`>|`');
    this.blanks();
    if (this.powershell && !/[\w.\\/~$'"-]/.test(this.peek() ?? '')) refuse('an unusual redirection');
    const file = this.word(command);
    if (file.known ? file.text === '/dev/null' : this.powershell && /^\$null$/i.test(file.source)) return;
    command.mayFail = true;
    command.opened.push(file);
    command.into = /^1?>$/.test(operator[0]) ? file : null;
    // PowerShell can write a variable as if it were a file.
    if (this.powershell && POWERSHELL_SETS.test(file.text)) refuse('a PowerShell command that writes a variable');
    if (this.powershell && !file.known) this.forget();
  }

  // The bodies of the here-documents this line started.
  bodies() {
    for (const document of this.documents.splice(0)) {
      const from = this.at;
      let to = from;
      for (;;) {
        if (this.at >= this.text.length) refuse('a here-document that is not closed');
        to = this.at;
        let end = this.text.indexOf('\n', this.at);
        if (end === -1) end = this.text.length;
        const raw = this.text.slice(this.at, end);
        this.at = Math.min(end + 1, this.text.length);
        const line = document.tabs ? raw.replace(/^\t+/, '') : raw;
        if (line === document.end) break;
        // Inside $(...) bash also ends a body at a line that only starts with the end word.
        if (line.trim().startsWith(document.end)) refuse('a here-document line that looks like its end word');
      }
      const body = document.text = this.text.slice(from, to);
      if (!document.quoted && /[$`\\]/.test(body)) refuse('a here-document that the shell expands (quote its end word)');
      if (this.names(body)) {
        if (this.unlisted) refuse('a here-document with push text given to a program that may run it');
        this.said = true;
      }
      if (!document.silent) this.entries.push(...openText(body, this.place, this));
    }
    this.unlisted = false;
  }

  // One word: { text, known, quoted, string, tilde, variable, setting, sure, source, drive, open }. `open` marks
  // one that holds a value the reader does not know, which is not in `text`. `known` says
  // the shell passes exactly `text`, `source` is the word as written; `sure` is how much of the start of `text` is certain when it does not, a quoted piece
  // that holds a value left out, and `start` that start with what stands in the piece before the value. `tilde` marks an
  // unquoted `~` the shell may expand, `variable` a word that is only a variable, and `setting` the name
  // of an unquoted NAME=value. `quoted` says part of it is quoted, `string` that it starts with a quote.
  // `drive` is an unquoted `C:\a\b` as written, where the shell is not known.
  word(command) {
    this.join();
    const from = this.at;
    const word = { text: '', known: true, quoted: false, string: /["']/.test(this.peek() ?? ''), tilde: false, variable: false, setting: this.match(/([A-Za-z_]\w*)\+?=/y)?.[1] ?? null, sure: 0 };
    const alone = WORD_END.test(this.peek(1) ?? ' ');
    let brace = false;
    const unsure = () => { if (word.known) word.sure = word.text.length; word.known = false; };
    const quote = (text) => { word.text += text; word.quoted = true; };
    const expanded = (part) => {
      if (!part.known) { if (word.known) word.start = word.text + (part.start ?? ''); unsure(); word.open = true; }
      word.text += part.text;
    };
    for (;;) {
      this.join();
      const char = this.peek();
      if (char === undefined || WORD_END.test(char)) break;
      if (char === '<' || char === '>') { if (this.powershell) refuse('a `>` inside a word'); break; }
      if (ODD_SPACE.test(char)) refuse('an unusual white-space character');
      if (char === '(') refuse('a `(` inside a word');
      if (char === '`') refuse('a backtick');
      // PowerShell reads `.'a'` and `.$a` as two words.
      if (this.powershell && word.text === '.' && /['"$]/.test(char)) refuse('text joined to a quoted word or a variable in PowerShell');
      // It passes `-a$b` and `:a$b` as those four characters, whatever $b holds.
      if (this.powershell && /['"$]/.test(char) && /^(?:-[^-]|:.)/.test(word.text)) refuse('a quoted piece or a variable inside a PowerShell option or label');
      if (char === "'" || char === '"') {
        const first = this.at === from;
        if (char === "'") quote(this.singleQuoted());
        else { expanded(this.doubleQuoted(command)); word.quoted = true; }
        // PowerShell ends a word that starts with a quote at its closing quote: 'a'b is two words.
        if (this.powershell && first && !WORD_END.test(this.peek() ?? ' ')) refuse('text joined to a quoted word in PowerShell');
        continue;
      }
      if (char === '$') {
        const opening = !this.powershell && this.match(/\$'/y);
        if (opening) { this.at += 1; const text = this.singleQuoted(); if (text.includes('\\')) refuse("an escape inside $'...'"); quote(text); continue; }
        const part = this.dollar(command, false);
        // Bash parts an unquoted value at spaces and expands its wildcards; PowerShell passes it whole.
        if (part.known && !this.powershell && /[\s*?[\\]/.test(part.text)) part.known = false;
        expanded(part);
        continue;
      }
      if (this.powershell) {
        if (/[\u2013-\u2015\u2018-\u201e]/.test(char)) refuse('a typographic quote or dash');
        if (char === '@' && this.at === from) refuse('a PowerShell `@`');
        if (char === '{' || char === '}') refuse('a PowerShell script block');
        if (char === ',') unsure();
      } else if (char === '\\') {
        const next = this.peek(1);
        if (next === undefined) refuse('a backslash at the end');
        quote(next);
        this.at += 2;
        continue;
      }
      if (char === '{') { if (!word.text) unsure(); brace = true; }
      if (brace && (char === ',' || (char === '.' && this.peek(1) === '.'))) refuse('a brace list');
      if (char === '~' && /^[=:]?$/.test(word.text.slice(-1))) word.tilde = true;
      if (/[*?]/.test(char) || (/[[\]]/.test(char) && !alone)) unsure();
      word.text += char;
      this.at += 1;
    }
    if (this.at === from) refuse('an operator with no command beside it');
    // PowerShell also takes `-''-%` for its word that ends the reading of a line.
    if (this.powershell && word.text === '--%') refuse('`--%`');
    // An empty variable outside quotes is no word at all.
    if (!word.text && !word.quoted) unsure();
    word.source = this.text.slice(from, this.at);
    if (word.known) word.sure = word.text.length;
    if (this.shell !== 'posix') word.drive = /^[A-Za-z]:(?:\\[\w.~-]+)+\\?$/.exec(this.text.slice(from, this.at))?.[0];
    word.variable = /^\$(?:\w+|\{\w+\}|env:\w+|[?$^])$/i.test(this.text.slice(from, this.at));
    return word;
  }

  singleQuoted() {
    const end = this.text.indexOf("'", this.at + 1);
    if (end === -1) refuse('a quote that is not closed');
    const text = this.text.slice(this.at + 1, end);
    if (this.powershell && (/[\u2018-\u201b]/.test(text) || this.text[end + 1] === "'")) refuse('a quote mark inside a quoted PowerShell word');
    if (text.includes('\n')) this.joinedLine();
    if (text.includes('\r')) refuse('an unusual white-space character');
    this.at = end + 1;
    return text;
  }

  doubleQuoted(command) {
    let text = '';
    let known = true;
    let start = '';
    this.at += 1;
    for (;;) {
      this.join();
      const char = this.peek();
      if (char === undefined) refuse('a quote that is not closed');
      if (char === '`') refuse('a backtick');
      if (char === '\n') this.joinedLine();
      // Git Bash drops a carriage return even here.
      if (char === '\r') refuse('an unusual white-space character');
      if (this.powershell && /[\u201c-\u201e]/.test(char)) refuse('a typographic quote or dash');
      if (char === '"') {
        this.at += 1;
        if (this.powershell && this.peek() === '"') refuse('a quote mark inside a quoted PowerShell word');
        return { text, known, start };
      }
      if (char === '\\' && !this.powershell && '"$`\\'.includes(this.peek(1) ?? ' ')) {
        text += this.peek(1);
        this.at += 2;
        continue;
      }
      if (char === '$') {
        this.quotedDepth += 1;
        const part = this.dollar(command, true);
        this.quotedDepth -= 1;
        if (known && !part.known) start = text;
        text += part.text;
        known &&= part.known;
        continue;
      }
      text += char;
      this.at += 1;
    }
  }

  // A `$` form as { text, known }: a variable, a $(...) or a plain dollar sign.
  dollar(command, quoted) {
    const unknown = { text: '', known: false };
    if (this.match(/\$\(\(/y)) refuse('`$((`');
    if (this.match(/\$\(/y)) { this.substitution(); return unknown; }
    const variable = this.match(/\$(?:\{(\w+)\}|(env:\w+)|([A-Za-z_]\w*)|[?!#$@*0-9-])/iy);
    if (variable) {
      const name = variable[1] || variable[3];
      if (variable[2] && !this.powershell) { this.at += 4; return unknown; }
      this.at += variable[0].length;
      const next = this.peek() ?? '';
      if (/[^\0-\x7f]/.test(next) || (this.powershell && !variable[1] && next === '?')) refuse('a variable name that is not plain letters, digits and _');
      if (this.powershell && ((!variable[1] && next === ':') || (!quoted && /[.[=]/.test(next)))) refuse('a PowerShell property, index, scope or `=` on a variable');
      // A value set earlier in this same command is not the one read here.
      if (!name || command.names.has(name)) return unknown;
      const value = this.values.get(this.powershell ? name.toLowerCase() : name);
      if (typeof value !== 'string') return unknown;
      this.expanded += value.length;
      if (this.expanded > MAX_TEXT_CHARS) refuse('its length with every value put in (over 1 MB)');
      return { text: value, known: true };
    }
    if (this.powershell && this.peek(1) === '^') { this.at += 2; return unknown; }
    const plain = this.powershell ? quoted && /\$(?=[\s"/.,;)-])/y : quoted ? /\$(?![\w{([])/y : /\$(?=[\s/.,:;|&)]|$)/y;
    if (plain && this.match(plain)) { this.at += 1; return { text: '$', known: true }; }
    return refuse('a `$` form other than $NAME, ${NAME} and $(...)');
  }

  // $(...): the same set, in its own folder, values and here-documents. A push in it is refused.
  substitution() {
    if (this.depth >= MAX_SUBSTITUTION_DEPTH) refuse('$(...) nested more than three deep');
    if (this.documents.length) refuse('a $(...) after the start of a here-document');
    const outer = { place: this.place, documents: this.documents, unlisted: this.unlisted, joiner: this.joiner, skippable: this.skippable, skippableMove: this.skippableMove, quotedDepth: this.quotedDepth };
    const mark = this.undo.length;
    Object.assign(this, { documents: [], unlisted: false, joiner: '', skippable: new Set(), skippableMove: false });
    this.at += 2;
    this.depth += 1;
    this.list(true);
    this.depth -= 1;
    const moved = this.place !== outer.place;
    for (const [name, value] of this.undo.splice(mark).reverse()) { if (value === undefined) this.values.delete(name); else this.values.set(name, value); }
    Object.assign(this, outer);
    if (this.powershell && moved) this.place = { ...this.place, known: false };
  }

  // ---- commands

  listed(name) { return LISTED.has(name) || (this.powershell && POWERSHELL_LISTED.test(name)); }

  run(command, { piped, document }) {
    let { words } = command;
    const certain = !piped && !command.mayFail;
    if (command.opened.length) this.stir();
    if (command.assigns) {
      if (this.assign(command, certain)) return;
    } else if (this.powershell && (words[0]?.variable || (words[0]?.string && !/^(?:git|gh)(?:\.exe)?$/i.test(words[0].text)))) {
      // A value on its own, printed or piped on.
      if (words.length > 1) refuse('a PowerShell expression');
      if (this.names(spoken(words))) this.said = true;
      return;
    }
    const env = words.slice(0, command.settings);
    words = words.slice(command.settings);
    for (const word of env) {
      const [start, name, plus] = /^(\w+)(\+?)=/.exec(word.text);
      if (STEERING.test(name)) refuse('a setting that changes what git runs or reads');
      if (!words.length) this.setValue(name, word.known && !word.tilde && certain && !plus ? word.text.slice(start.length) : null);
    }
    if (env.length && this.names(spoken(env))) {
      if (words.length) refuse('push text in a setting for another command');
      this.said = true;
      this.held = true;
    }
    if (!words.length) return;
    const [head] = words;
    if (!head.known || !head.text) refuse('a command name that is worked out when the line runs');
    const name = head.text.replace(/^.*[\\/]/s, '').replace(/\.exe$/i, '');
    const byPath = name !== head.text.replace(/\.exe$/i, '');
    if (this.powershell && /^\w+=/.test(head.text)) refuse('NAME=value, which PowerShell runs as a command');
    if (this.powershell ? !/^[A-Za-z][\w.:~\\/-]*$/.test(head.text) || POWERSHELL_REFUSED.test(head.text) : BASH_REFUSED.has(head.text)) refuse('a shell word that changes how the rest of the line runs (a loop, condition, function, `eval` and the like)');
    if (this.powershell && !/^(?:git|gh)$/i.test(name) && words.some((word) => POWERSHELL_SETS.test(word.text) || (/^tee(?:-object)?$/i.test(name) && /^-v/i.test(word.text)))) refuse('a PowerShell command that writes a variable');
    const unsettles = !this.leavesValues(byPath && !/^(?:git|gh|node)$/i.test(name) ? '' : name, words);
    if (unsettles) this.forget({ folder: this.powershell && !this.listed(name) });
    if (!/^git$/i.test(name) && (byPath || !(STILL.test(name) || (this.powershell && (POWERSHELL_READS.test(name) || POWERSHELL_FOLDER.test(name)))))) this.stir();
    if (head.text === 'cat' && words.length === 1 && command.input && command.into && command.opened.length === 1 && !piped && !this.depth && !this.joiner) {
      this.saved = { file: this.fileNamed(command.into, this.place), document: command.input };
    }
    const listed = this.listed(name) && (!byPath || /^(?:git|gh|node)$/i.test(name));
    if (!listed || (document && /^git$/i.test(name) && !this.message(words))) {
      if (this.said) refuse('a program that runs after push text was printed or stored');
      if (this.documents.length) this.unlisted = true;
    }
    if (/^git$/i.test(name)) { this.git(words, command, document); return; }
    if (/^gh$/i.test(name)) { this.gh(words); return; }
    if (!this.powershell && this.builtin(head.text, words, certain)) return;
    if (this.powershell ? POWERSHELL_FOLDER.test(head.text) : head.text === 'cd') this.move(words, piped, certain);
    if (this.names(spoken(words))) {
      if (!listed) refuse('push text given to a program that may run it');
      this.said = true;
    }
    this.stored(words.map((word) => word.text));
  }

  // The git commands that a command's own words spell out, or that a script handed to a shell holds.
  stored(words) {
    const place = { folder: this.place.folder, confirmed: this.place.known && this.place.confirmed };
    const entry = openEntry(withoutRedirections(words), place);
    if (entry) this.entries.push(entry);
    if (SHELLS.test(words[0])) for (const word of words.slice(1)) if (/\s/.test(word)) this.entries.push(...openText(word, place, { shell: null, braces: this.braces }, 1));
  }

  // A PowerShell `$name = ...`: true when its right side is a value, false when it is a command.
  assign({ assigns, words }, certain) {
    const [value] = words;
    const literal = words.length === 1 && certain && value.known && value.string;
    if (!assigns.environment) this.setValue(assigns.name, literal ? value.text : null);
    if (words.length > 1 && (value.string || value.variable)) refuse('a PowerShell expression');
    if (!value.string && !value.variable && !/^-?\d/.test(value.text)) return false;
    if (this.names(spoken(words))) {
      if (assigns.environment) refuse('push text in a variable that other programs read');
      this.said = true;
    }
    return true;
  }

  // Bash's own commands that set values: true when the command needs no more reading.
  builtin(name, words, certain) {
    if (name === 'export') {
      for (const word of words.slice(1)) {
        const set = /^([A-Za-z_]\w*)(=?)/.exec(word.text.slice(0, word.sure));
        if (!set || (!set[2] && set[0] !== word.text)) refuse('an `export` that is not NAME or NAME=value');
        if (STEERING.test(set[1])) refuse('a setting that changes what git runs or reads');
        const value = set[2] ? word.text.slice(set[0].length) : this.values.get(set[1]);
        if (this.names(value ?? '') || (this.held && !(set[2] ? word.known : value !== undefined))) refuse('push text in a variable that other programs read');
        if (set[2]) this.setValue(set[1], word.known && !word.tilde && certain ? value : null);
      }
      if (this.names(spoken(words))) this.said = true;
      return true;
    }
    if (name === 'set') {
      if (!words.slice(1).every((word) => word.known && /^(?:[-+][euxo]+|pipefail)$/.test(word.text))) refuse('a `set` that changes how the line runs');
      return true;
    }
    if (name === 'printf' && words.length > 1 && (!words[1].sure || /^-v/.test(words[1].text))) refuse('a `printf` that may write a variable');
    if (name === 'wait' && !words.slice(1).every((word) => word.known && /^(?:-[nf]+|\d+)$/.test(word.text))) refuse('a `wait` that may write a variable');
    // A name with a subscript is worked out as arithmetic, which can set values and run commands: in
    // `[ -v 'a[...]' ]`, whatever word turns out to be the -v, and in what a printf `%n` writes to.
    if (name === '[' || name === 'test') {
      const text = words.slice(1).map((word) => (word.known ? word.text : `$${word.text}`)).join(' ');
      if (/(?:^|[\s$])-v\s+(?!(?:[A-Za-z_]\w*|\]|-[ao])(?:\s|$))|(?:^|\s)\$\S*\s+\$?[A-Za-z_]\w*\[/.test(text) || (this.held && words.some((word) => !word.known))) refuse('a test that works out a variable name');
    }
    if (name === 'printf' && !this.leavesValues(name, words) && this.names(spoken(words.slice(words[1].text === '--' ? 3 : 2)))) refuse('push text given to a program that may run it');
    return false;
  }

  // cd and its PowerShell kin. A folder that cannot be followed leaves the place not known.
  move(words, piped, certain) {
    if (piped && !this.powershell) return;
    const [, to] = words;
    const followed = certain && words.length === 2 && this.joiner !== '||' && /^(?:cd|chdir|sl|set-location|push-location|pushd)$/i.test(words[0].text)
      && this.folder(to) !== null && !/^[-+]/.test(to.text) && !(this.powershell && /[*?[\]]/.test(to.text));
    if (this.joiner === '&&') this.skippableMove = true;
    if (!followed) { this.place = { ...this.place, known: false }; return; }
    const named = this.folder(to);
    const absolute = absoluteShellPath(named);
    this.place = { folder: folderFrom(this.place.folder, named), confirmed: this.place.confirmed || absolute, known: this.place.known || absolute };
  }

  // A folder word's text, or null when the shell's folder is not known from it. Bash drops the backslashes
  // of an unquoted `C:\a\b` and then finds no such folder, so only PowerShell's reading of it can push.
  folder(word) { return word?.drive ? word.drive : word?.known && (this.powershell || word.tilde === word.text.startsWith('~')) ? word.text : null; }

  // Where a command runs: here, or the -C folder. Not known refuses when the command sends something.
  locate(folder) {
    const named = folder ? this.folder(folder) : '';
    if (named === null) return { known: false, folder: this.place.folder, confirmed: false };
    const absolute = absoluteShellPath(named);
    const known = this.place.known || absolute;
    return { known, folder: named ? folderFrom(this.place.folder, named) : this.place.folder, confirmed: known && (this.place.confirmed || absolute) };
  }

  // `git commit` or `git tag`, in any folder: a here-document given to one is its message, unless the
  // line changed the settings, which name the editor and hooks that could run it.
  message(words) {
    const texts = words.slice(1, 4).map((word) => (word.known ? word.text : ''));
    return !this.settings && /^(?:commit|tag)$/.test(texts[0] === '-C' ? texts[2] : texts[0]);
  }

  git(words, command, document) {
    let at = 1;
    let folder = null;
    let option = false;
    let setting = false;
    const given = [];
    for (; at < words.length && (words[at].text.startsWith('-') || !words[at].sure); at += 1) {
      const word = words[at];
      if (!word.known) refuse('a git command or option that is worked out when the line runs');
      if (word.text === '-C' && !folder) { at += 1; folder = words[at]; if (!folder) return; } else if (word.text === '-c') {
        at += 1;
        if (!words[at]) return;
        given.push(words[at]);
        setting ||= !words[at].known || !GIT_PLAIN_SETTING.test(words[at].text);
      } else if (!GIT_PLAIN_OPTION.test(word.text)) option = true;
    }
    const sub = words[at];
    if (!sub) return;
    if (!sub.known) refuse('a git command or option that is worked out when the line runs');
    if (!PLAIN_NAME.test(sub.text)) refuse('a git command name that is not a plain word');
    const args = words.slice(at + 1);
    const place = this.locate(folder);
    const entry = { kind: 'git', folder: place.folder, confirmed: place.confirmed, sub: sub.text, args: args.map((word) => word.text) };
    if (option) refuse('a git option before the command other than `-C <folder>`, harmless `-c` settings and `--no-pager`');
    if (sub.text === 'commit') entry.message = this.commitMessage(args, command, place);
    if (setting || !(GIT_STILL.test(sub.text) || (/^(?:checkout|switch)$/.test(sub.text) && args.length === 2 && /^-[bc]$/.test(args[0].text))) || args.some(({ text }) => text.startsWith('--ou'))) this.stir();
    // The new files `git add` may take, when that is certain: with -u none, with names alone those.
    if (/^(?:add|stage)$/.test(sub.text)) entry.paths = args.some(({ text }) => /^(?:-u|--update)$/.test(text)) ? [] : args.every((word) => word.known && !word.tilde && /^[^-]/.test(word.text)) ? entry.args : null;
    if (sub.text === 'push') {
      if (setting) refuse('a `-c` setting that may change the push');
      if (this.settings) refuse('a change to git settings or remotes before the push in the same line');
      if (this.depth) refuse('a push inside $(...)');
      if (document) refuse('a here-document given to a push');
      if (this.shifting) refuse('a value set inside the same command as the push');
      if (!place.known) refuse('a folder that is worked out when the line runs');
      for (const word of args) if (!this.exact(word)) refuse('a push word that is worked out when the line runs');
      this.entries.push(entry);
      return;
    }
    // `git stash push` pushes nothing to a remote.
    const own = sub.text === 'stash' && entry.args[0] === 'push' ? 1 : 0;
    const said = this.names(spoken([...given, ...args.slice(own)]));
    const runs = GIT_RUNS.test(sub.text) || entry.args.some((word) => GIT_RUN_OPTION.test(word) || GIT_RUN_LETTER[sub.text]?.test(word));
    if (said && (setting || this.settings || runs || !GIT_LISTED.has(sub.text))) refuse('push text given to a git command that may run it');
    if (this.said && runs) refuse('a program that runs after push text was printed or stored');
    this.changes(sub.text, args, said);
    if (said) this.said = true;
    this.entries.push(entry);
  }

  stir() { this.stirred = true; this.saved = null; }

  // The full path a word names from a place, or null when it is not certain.
  fileNamed(word, place) {
    const name = this.folder(word);
    return name && (place.known || absoluteShellPath(name)) ? folderFrom(place.folder, name) : null;
  }

  // What a `git commit` takes its message from: [{ text }, { file } or { kept }] for text in the line with nothing put in later, a
  // here-document, a file no earlier step may have changed, or what git keeps for --no-edit; for anything else, why it is not read.
  commitMessage(args, command, place) {
    const parts = [];
    for (let at = 0; at < args.length; at += 1) {
      const word = args[at];
      if (word.known && word.text === '--') { args = args.slice(0, at); break; }
      const option = MESSAGE_OPTION.exec(word.known ? word.text : word.text.slice(0, word.sure));
      if (!option) {
        if (/^--(?:author|date|cleanup)$/.test(word.text)) at += 1;
        else if (!word.known || (word.text[0] === '-' && !COMMIT_PLAIN.test(word.text))) return 'it has an option or a word Toolkit does not read';
        continue;
      }
      const attached = !word.known || word.text !== option[0] || option[0].endsWith('=');
      const value = attached ? { ...word, text: word.text.slice(option[0].length) } : args[at += 1];
      if (!value) return 'its option names no message';
      if (/^m/.test(option[1] ?? option[2])) {
        if (value.known && !value.tilde && (!value.source.includes('$') || SINGLE_QUOTED.test(value.source)) && !(this.powershell && value.text.includes('"'))) parts.push({ text: value.text });
        else if (DOCUMENT_WORD.test(value.source)) parts.push({ text: DOCUMENT_WORD.exec(value.source)[3] });
        else return 'a program or a variable puts text in it when the command runs';
      } else if (value.known && value.text === '-') {
        if (!command.input) return 'another program or a file hands it over when the command runs';
        parts.push(command.input);
      } else {
        const file = attached && value.tilde ? null : this.fileNamed(value, place);
        if (file && file === this.saved?.file) parts.push(this.saved.document);
        else if (!file) return 'the name or the folder of its file is not certain';
        else if (this.stirred) return 'an earlier step of this command may write its file';
        else parts.push({ file, loose: !place.confirmed && !this.fileNamed(value, { ...place, known: false }) });
      }
    }
    if (parts.length) return parts;
    const has = (name) => args.some(({ text }) => text === name);
    if (!has('--no-edit')) return 'it stands nowhere in the command';
    if (this.stirred || this.entries.some(({ sub }) => sub === 'commit')) return 'an earlier step of this command may change the message git keeps';
    return [{ kept: has('--amend') ? 'HEAD' : 'MERGE_MSG', loose: !place.confirmed }];
  }

  // Whether the shell passes a push word exactly as read. Windows PowerShell also splits a word at a
  // quote mark inside it, drops an empty one and parts `-a.b` in two.
  exact(word) {
    if (!word.known || word.tilde || /[\0-\x1f\x7f]/.test(word.text)) return false;
    return !this.powershell || (word.text !== '' && !/"|\s.*\\$|^-[^-\s]\S*[.:]/s.test(word.text));
  }

  // Notes a change to git's settings, remotes or upstream, which a later push would follow.
  changes(sub, args, said) {
    const texts = args.map((word) => word.text);
    if (sub === 'config') {
      const plain = args.filter((word) => !word.text.startsWith('-'));
      const key = plain[0]?.known ? plain[0].text : '';
      const read = texts.some((text) => CONFIG_READ.test(text)) || /^(?:get|list)$/.test(key) || (key && plain.length === 1 && !texts.some((text) => CONFIG_WRITE.test(text)));
      if (read) return;
      if (said) refuse('push text written to git settings');
      if (!/^user\.(?:name|email)$/i.test(key)) this.settings = true;
    }
    if (sub === 'remote' && texts.length && !REMOTE_READ.test(texts[0])) this.settings = true;
    if (sub === 'branch' && texts.some((text) => UPSTREAM_CHANGE.test(text))) this.settings = true;
  }

  gh(words) {
    const given = [];
    let at = 1;
    // gh reads its options before, between and after the words `pr create`.
    const next = () => {
      for (; at < words.length && (words[at].text.startsWith('-') || !words[at].sure); at += 1) {
        if (!words[at].known) refuse('a gh command that is worked out when the line runs');
        given.push(words[at]);
        if (/^(?:-R|--repo|--hostname)$/.test(words[at].text) && words[at + 1]) given.push(words[at += 1]);
      }
      const word = words[at];
      if (word && !word.known) refuse('a gh command that is worked out when the line runs');
      if (word && !PLAIN_NAME.test(word.text)) refuse('a gh command name that is not a plain word');
      at += 1;
      return word?.text;
    };
    const noun = next();
    if (noun === 'alias' || noun === 'extension') refuse('a gh alias or extension command');
    const create = noun === 'pr' && /^(?:create|new)$/.test(next() ?? '');
    const args = create ? [...given, ...words.slice(at)] : words.slice(1);
    if (this.names(spoken(args))) this.said = true;
    if (!create) return;
    args.forEach((word, index) => {
      if (word.known) return;
      const free = FREE_TEXT.test(args[index - 1]?.known ? args[index - 1].text : '') || FREE_TEXT_JOINED.test(word.text.slice(0, word.sure));
      if (!word.quoted || !free) refuse('a pull request branch, base, repository or option that is worked out when the line runs, or an unquoted value');
    });
    if (!this.place.known) refuse('a folder that is worked out when the line runs');
    this.entries.push({ kind: 'pullRequest', folder: this.place.folder, confirmed: this.place.confirmed, args: args.map((word) => word.text) });
  }
}

// Refuses a git or gh line that no screen says names a push but whose words, joined, spell one
// (`git {pu,x}sh`). The screens test whole text; this reads each command's words.
function hiddenOutgoing(text, place, shell) {
  if (openText(text, place, { shell, braces: braceBudgets(text) }).some(({ kind, sub }) => kind === 'pullRequest' || sub === 'push')) refuse('a command name spelled in pieces');
}

// What a command line sends, as the shell that runs it reads it: { readings, refusal }. `readings` holds
// one list of entries (PushReader) for each shell that may run the line, none when it names no push and
// no new pull request. `refusal` is the message when the line is not wholly inside the stated set.
// `shell` is 'posix', 'powershell' or anything else for one that is not known, `folder` where the line
// starts, and `confirmed` whether the host said so.
function readPushes(command, { folder, confirmed = true, shell = null } = {}) {
  const text = String(command || '');
  const place = { folder: folder || process.cwd(), confirmed };
  const named = namesOutgoing(text);
  if (!named && (text.length > MAX_TEXT_CHARS || !says(GIT_OR_GH, text))) return { readings: [], refusal: '' };
  try {
    if (!named) { hiddenOutgoing(text, place, shell); return { readings: [], refusal: '' }; }
    const shells = shell === 'posix' ? [false] : shell === 'powershell' ? [true] : [false, true];
    return { readings: shells.map((powershell) => new PushReader(text, { powershell, shell, ...place }).read()), refusal: '' };
  } catch (error) {
    return { readings: [], refusal: unreadableMessage(error instanceof Unreadable ? error.message : error?.code === 'SHELL_BRACE_LIMIT' ? 'brace lists that are too many or too deep to read' : error?.code === 'SHELL_READ_STUCK' ? 'a place its reader could not get past' : 'an error while reading it') };
  }
}

// Every command of a line, for a check that asks what the line only reads or saves
// (toolkit-plain-reads.cjs): one list for each shell that may run it, or null when the line is not wholly
// inside the stated set in every one of them. A command is as simple() and word() give it, with
// `opened`, the files its redirections name, and `to`, its first argument as a folder, null when that is not certain.
function readCommands(command, { folder, shell = null } = {}) {
  const shells = shell === 'posix' ? [false] : shell === 'powershell' ? [true] : [false, true];
  try {
    return shells.map((powershell) => {
      const reader = new PushReader(String(command || ''), { powershell, shell, folder: folder || process.cwd(), whole: true });
      reader.read();
      return reader.commands;
    });
  } catch { return null; }
}

module.exports = Object.freeze({ readCommands, readPushes });
