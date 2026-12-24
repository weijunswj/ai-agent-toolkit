'use strict';

// What a setup run does after its questions. The managed copy waits until its questions are on screen,
// or until it has said there are none, and may write from then on. So from there nothing stops it for the
// size of its output, and a step that fails is reported as that: setup may already have made changes,
// which step it was, and the reason the step gave.

const os = require('node:os');
const { StringDecoder } = require('node:string_decoder');
const { PATTERNS } = require('../../skills/secure-ci-cd/scripts/secret-patterns.cjs');

const PAUSED = 23; // setup waits for an answer
const ACTION_REQUIRED = 24; // setup finished, and a person must do something
const STEP_FAILED = 'SETUP_STEP_FAILED';
const LINE_MAX = 8000; // longer than any command setup prints
const SHOWN_MAX = 40; // reports, warnings, or lines under a report

const AFTER = Object.freeze({
  questions: 'after the questions',
  refresh: 'after the refresh kept your current answers',
  'nothing-to-change': 'after setup found no setting to change',
});
const MAY_HAVE_CHANGED = 'Setup may already have made changes.';

// ---- what may be shown ---------------------------------------------------------------------------

const HIDDEN = '<hidden>';
const VALUE = String.raw`(?:"[^"\r\n]*"?|'[^'\r\n]*'?|[^\s"',;&)]+)`;
const NAMES = String.raw`api-?_?key|access-?_?key|private-?_?key|_key|token|secret|passw(?:or)?d|pwd|credentials?|signature`;
const SECRETS = Object.freeze([
  [/-----BEGIN [A-Z ]{0,40}PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z ]{0,40}-----|$)/g, HIDDEN],
  // The sign-in part of a web address, also when the password holds "@" or "/".
  [/\b([a-z][a-z0-9+.-]{0,20}:\/\/)(?:[^\s/"<>:]*:(?!\d+(?:\/|$))[^\s"<>]*@|[^\s/"<>]+@)/gi, `$1${HIDDEN}@`],
  // A header that carries a key, to the end of its line.
  [/\b((?:proxy-)?authorization|(?:set-)?cookie)(["']?\s*[:=]\s*)[^\r\n]+/gi, `$1$2${HIDDEN}`],
  // name=value, "name": "value" and --name value, where the name says it is a key, token or password.
  [new RegExp(String.raw`(?<![\w-])([\w-]{0,60}(?:${NAMES})[\w-]{0,60}["']?\s*[:=]\s*)(?:(?:bearer|basic|token)\s+)?${VALUE}`, 'gi'), `$1${HIDDEN}`],
  [new RegExp(String.raw`(?<![\w-])(--?(?:password|passwd|pass|token|api-?key|secret|client-secret|auth-token)\s+)${VALUE}`, 'gi'), `$1${HIDDEN}`],
  [/\b((?:bearer|basic)\s+)[A-Za-z0-9._~+/=-]{8,}/gi, `$1${HIDDEN}`],
  ...PATTERNS.filter((pattern) => !pattern.next).map((pattern) => [pattern.regex, HIDDEN]),
  // The same providers' keys at a length the shared list does not name.
  [/\b(?:sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{8,}|github_pat_\w{8,}|glpat-[\w-]{8,}|xox[a-z]-[A-Za-z0-9-]{8,}|(?:AKIA|ASIA)[0-9A-Z]{12,}|npm_[A-Za-z0-9]{16,}|eyJ[\w-]{8,}(?:\.[\w-]+){1,2})/g, HIDDEN],
]);

const literal = (text) => text.replace(/[.*+?^$|()[\]{}\\]/g, '\\$&');

// The home folder in each way a program writes it: either slash, doubled backslashes, Git Bash's /c/.
function homePattern(home) {
  const parts = String(home || '').split(/[\\/]+/).filter(Boolean);
  if (parts.length < 2) return null; // a drive or "/" alone would match every path
  const drive = /^([a-z]):$/i.exec(parts[0])?.[1];
  const start = drive ? String.raw`(?<!\w)(?:${drive}:|/(?:mnt/)?${drive})` : String.raw`(?<![\w.-])[\\/]${literal(parts[0])}`;
  return String.raw`${start}[\\/]+${parts.slice(1).map(literal).join(String.raw`[\\/]+`)}(?![\w-]|\.\w)`;
}

// Keys, passwords and the home folder leave the text. Line breaks, commit ids and commands stay, and a
// command still runs: PowerShell and Bash both open $HOME, inside double quotes only.
function screen(text, home = os.homedir()) {
  let shown = String(text).replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
  for (const [pattern, to] of SECRETS) shown = shown.replace(pattern, to);
  const at = homePattern(home);
  if (!at) return shown;
  return shown.replace(new RegExp(String.raw`'${at}([^'"$\r\n\x60]*)'`, 'gi'), (all, rest) => `"$HOME${rest}"`)
    .replace(new RegExp(at, 'gi'), () => '$HOME');
}

// ---- reading the output as it comes --------------------------------------------------------------

// Whole lines from chunks. A longer line keeps its start, up to its last whole word, so no key is cut in two.
class Lines {
  #decoder = new StringDecoder('utf8'); #line = ''; #long = false; #read;
  constructor(read) { this.#read = read; }

  push(chunk) {
    this.#decoder.write(chunk).split('\n').forEach((part, index) => {
      if (index) this.#give();
      this.#long = this.#long || this.#line.length + part.length > LINE_MAX;
      this.#line = (this.#line + part).slice(0, LINE_MAX);
    });
  }

  end() { if (this.#line) this.#give(); }

  #give() {
    this.#read(this.#long ? `${this.#line.replace(/\S*$/, '')}[cut]` : this.#line.replace(/\r$/, ''));
    this.#line = '';
    this.#long = false;
  }
}

// Whether one of the words came by, also split over two chunks, without keeping the output.
class Finder {
  #words; #keep; #carry = Buffer.alloc(0); found = false;
  constructor(words) {
    this.#words = words.map((word) => Buffer.from(word));
    this.#keep = Math.max(...this.#words.map((word) => word.length)) - 1;
  }

  push(chunk) {
    const text = Buffer.concat([this.#carry, chunk]);
    this.found = this.found || this.#words.some((word) => text.includes(word));
    this.#carry = Buffer.from(text.subarray(Math.max(0, text.length - this.#keep)));
  }
}

// ---- the outcome ---------------------------------------------------------------------------------

// The message is a fixed sentence. What the step said is in details, so none of its words can turn a
// failure into a pause (reportSetupError).
class SetupStepError extends Error {
  constructor(message, details = '') {
    super(message);
    this.name = 'SetupStepError';
    this.code = STEP_FAILED;
    this.details = details;
  }
}

class WorkAfterQuestions {
  #kind; #home; #out; #err; #finders;
  #step = ''; #reports = []; #reportsLeftOut = 0; #open = null; #warnings = []; #unshown = 0; #inputBroke = false;

  // kind: how the questions ended (AFTER). before: the output up to then. refused: words that a run which
  // said it has no questions may not print.
  constructor({ kind, before, refused, home }) {
    this.#kind = kind;
    this.#home = home;
    this.#out = new Lines((line) => { this.#step = /^==> (.+)/.exec(line)?.[1] || this.#step; });
    this.#err = new Lines((line) => this.#errorLine(line));
    this.#finders = kind === 'questions' ? [] : [new Finder(refused), new Finder(refused)];
    this.stdout(before.stdout);
    this.stderr(before.stderr);
    // A failure setup went on from before its questions is not why a later step failed.
    this.#unshown += this.#reports.reduce((count, report) => count + 1 + report.more.length, 0);
    this.#step = '';
    this.#reports = [];
    this.#open = null;
  }

  stdout(chunk) { this.#out.push(chunk); this.#finders[0]?.push(chunk); }
  stderr(chunk) { this.#err.push(chunk); this.#finders[1]?.push(chunk); }
  inputBroke() { this.#inputBroke = true; }

  #errorLine(line) {
    const [, label, text] = /^(FAIL|SETUP PAUSED|WARN(?:ING)?): (.*)/.exec(line) || [];
    if (!label) {
      if (/^Question bank pause is intentional\./.test(line)) this.#open = null;
      else if (this.#open && this.#open.more.length < SHOWN_MAX) this.#open.more.push(line);
      else if (line.trim()) this.#unshown += 1;
      return;
    }
    // Only the last report keeps the lines under it: text between two can be another program's.
    if (this.#open) this.#unshown += this.#open.more.splice(0).filter((under) => under.trim()).length;
    this.#open = null;
    if (label.startsWith('WARN')) {
      if (this.#warnings.length < SHOWN_MAX) this.#warnings.push(line);
      else this.#unshown += 1;
      return;
    }
    this.#open = { label, text, more: [] };
    this.#reports.push(this.#open);
    // The first and the last are kept: a step's own line can stand before those of a helper it quotes.
    if (this.#reports.length > SHOWN_MAX) {
      this.#reports.splice(SHOWN_MAX / 2, 1);
      this.#reportsLeftOut += 1;
    }
  }

  // Every failure line, and the lines under the last one when they are setup's own.
  #said(own) {
    const lines = this.#reports.map((report) => report.text);
    if (this.#reportsLeftOut) lines.splice(SHOWN_MAX / 2, 0, `[${this.#reportsLeftOut} more failure lines not shown]`);
    const under = this.#reports.at(-1)?.more || [];
    if (own) lines.push(...under);
    else this.#unshown += under.filter((line) => line.trim()).length;
    return lines.join('\n').trimEnd();
  }

  #details(status) {
    // Setup ends 1 or 23 with its own words last. Any other end can leave another program's text there.
    const own = status === 1 || status === PAUSED;
    const said = this.#said(own);
    return screen([
      this.#step && `Last step started: ${this.#step}`,
      this.#inputBroke && 'The answers sent to setup broke off before their end.',
      own && said ? `Reason: ${said}` : `Setup gave no reason${Number.isInteger(status) ? ` (exit code ${status})` : ''}.`,
      !own && said && `Failures printed before it ended:\n${said}`,
    ].filter(Boolean).join('\n'), this.#home);
  }

  #waitsForAnswer(status) {
    const [report, ...others] = this.#reports;
    return this.#kind === 'questions' && status === PAUSED && !others.length && report?.label === 'SETUP PAUSED'
      && report.text.startsWith('Setup question bank requires ');
  }

  // How the run ended. failure: what to throw, or null. notes: what to print first.
  end(status, signal) {
    this.#out.end();
    this.#err.end();
    const notes = this.#warnings.map((line) => screen(line, this.#home));
    const finished = !signal && (status === 0 || status === ACTION_REQUIRED);
    const stopped = (message, details = this.#details(signal ? null : status)) => new SetupStepError(`${message} ${MAY_HAVE_CHANGED}`, details);
    let failure = null;
    if (this.#finders.some((finder) => finder.found)) {
      failure = stopped('Managed setup printed setup questions after its control receipt said there were none.', finished ? '' : undefined);
    } else if (signal) {
      failure = stopped(`Setup was stopped ${AFTER[this.#kind]}, before it finished.`);
    } else if (this.#waitsForAnswer(status)) {
      notes.push('SETUP PAUSED: Managed setup displayed the complete question bank and requires additional approved answers.');
    } else if (this.#kind === 'questions' && status === PAUSED) {
      notes.push(`SETUP PAUSED: Setup stopped ${AFTER.questions}, before it finished. ${MAY_HAVE_CHANGED}\n${this.#details(status)}`);
    } else if (!finished) {
      failure = stopped(`A setup step failed ${AFTER[this.#kind]}.`);
    }
    if (finished && this.#reports.length) notes.push(screen(`Setup went on to its end after a step reported:\n${this.#said(false)}`, this.#home));
    if (this.#unshown) notes.push(`Not shown: ${this.#unshown} other line${this.#unshown === 1 ? '' : 's'} of setup's error output, which can hold private details.`);
    return { failure, notes: notes.map((note) => `${note}\n`).join('') };
  }
}

// ---- the end of a setup run ----------------------------------------------------------------------

const PAUSES = /Setup question bank requires|must be one of|requires a path answer|requires a helper-count answer|require the exact approval answer|Selected helper setting remains unapplied/;

// Prints why setup stopped and returns its exit code, for both files setup can be started from. A failed
// command that quotes a pause is a failure. An unapplied helper setting names its own next step, so no
// answer is said to be missing.
function reportSetupError(error, write = console.error) {
  const { message } = error;
  const pause = error.code === STEP_FAILED ? null : PAUSES.exec(message);
  if (!pause || message.slice(0, pause.index).includes(' failed with exit code ')) {
    write([`FAIL: ${message}`, error.code === STEP_FAILED && error.details].filter(Boolean).join('\n'));
    return 1;
  }
  write(`SETUP PAUSED: ${message}`);
  if (!pause[0].startsWith('Selected helper')) {
    write('Question bank pause is intentional. Ask the user for the missing setup answers; do not rerun with --yes-recommended unless the user explicitly requested recommended defaults.');
  }
  return PAUSED;
}

module.exports = { WorkAfterQuestions, SetupStepError, reportSetupError, screen };
