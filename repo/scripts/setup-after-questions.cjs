'use strict';

// What a setup run does after its questions. The managed copy waits until its questions are on screen,
// or until it has said there are none, and may write from then on. So from there nothing stops it for the
// size of its output, and a step that fails is reported as that: setup may already have made changes,
// which step it was, and the reason the step gave.

const os = require('node:os');
const { StringDecoder } = require('node:string_decoder');
const { HIDDEN, hideSecrets } = require('./toolkit-secret-words.cjs');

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

const literal = (text) => text.replace(/[.*+?^$|()[\]{}\\]/g, '\\$&');

// The home folder in each way a program writes it: either slash, doubled backslashes, the /c/ of Git Bash,
// WSL and Cygwin, and a file address (%20 for a space).
function homePattern(home) {
  const parts = String(home || '').split(/[\\/]+/).filter(Boolean);
  if (parts.length < 2) return null; // a drive or "/" alone would match every path
  const drive = /^([a-z]):$/i.exec(parts[0])?.[1];
  const start = drive ? String.raw`(?<!\w)(?:${drive}:|/(?:mnt/|cygdrive/)?${drive})` : String.raw`(?<![\w.-])[\\/]${literal(parts[0])}`;
  const either = (part) => `(?:${literal(part)}|${literal(encodeURIComponent(part))})`;
  return String.raw`${start}[\\/]+${parts.slice(1).map(either).join(String.raw`[\\/]+`)}(?![\w-]|\.\w)`;
}

// Windows' short name for the home folder (Users\SOMEON~1). It may be another person's, so it is hidden and
// never becomes $HOME.
function shortHomePattern(home) {
  const [name, above] = String(home || '').split(/[\\/]+/).filter(Boolean).reverse();
  return above && new RegExp(String.raw`(${literal(above)}[\\/]+)${literal(name.replace(/[ .]/g, '').slice(0, 6))}~\d(?!\w)`, 'gi');
}

// The home folder leaves the text as well. Line breaks, commit ids and commands stay, and a command still runs:
// PowerShell and Bash both open $HOME, inside double quotes only.
function screen(text, home = os.homedir()) {
  const shown = hideSecrets(text);
  const at = homePattern(home);
  if (!at) return shown;
  return shown.replace(shortHomePattern(home), `$1${HIDDEN}`)
    .replace(new RegExp(String.raw`'${at}([^'"$\r\n\x60]*)'`, 'gi'), (all, rest) => `"$HOME${rest}"`)
    .replace(new RegExp(at, 'gi'), () => '$HOME');
}

// ---- reading the output as it comes --------------------------------------------------------------

// What a program may write before the first word of a line: a byte order mark and colour codes.
const MARKS = /\ufeff|\u001b\[[0-9;:?]*[A-Za-z]/g;
const LABELLED = /^(FAIL|SETUP PAUSED): (.*)/;
const WARNING = /^WARN(?:ING)?: /;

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
    this.#read(this.#long ? `${/^.*\s/s.exec(this.#line)?.[0] || ''}[cut]` : this.#line.replace(/\r$/, ''));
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

// Setup ends 1 or 23 with its own words last. Any other end can leave another program's text there.
const endsInOwnWords = (status) => status === 1 || status === PAUSED;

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
    this.#close();
    this.#unshown += this.#reports.reduce((count, report) => count + 1 + report.more.length, 0);
    this.#step = '';
    this.#reports = [];
  }

  stdout(chunk) { this.#out.push(chunk); this.#finders[0]?.push(chunk); }
  stderr(chunk) { this.#err.push(chunk); this.#finders[1]?.push(chunk); }
  inputBroke() { this.#inputBroke = true; }

  #errorLine(raw) {
    const line = raw.replace(MARKS, '');
    const [, label, text] = LABELLED.exec(line) || [];
    if (label) this.#report({ label, text, more: [] });
    else if (WARNING.test(line)) this.#warning(line);
    else if (/^Question bank pause is intentional\./.test(line)) this.#open = null;
    else if (this.#open && this.#open.more.length < SHOWN_MAX) this.#open.more.push(line);
    else if (line.trim()) this.#unshown += 1;
  }

  #report(report) {
    this.#close();
    this.#open = report;
    this.#reports.push(report);
    // The first and the last are kept: a step's own line can stand before those of a helper it quotes.
    if (this.#reports.length > SHOWN_MAX) {
      this.#reports.splice(SHOWN_MAX / 2, 1);
      this.#reportsLeftOut += 1;
    }
  }

  // A warning under a report can be a line that the report quotes, so it stays there until the end tells (#close).
  #warning(line) {
    if (this.#open && this.#open.more.length < SHOWN_MAX) this.#open.more.push(line);
    else if (this.#warnings.length < SHOWN_MAX) this.#warnings.push(line);
    else this.#unshown += 1;
  }

  // Only the last report of a run that ends with setup's own words keeps the lines under it: text between two can be
  // another program's. A warning among them is one of its own then.
  #close() {
    const under = this.#open?.more.splice(0) || [];
    this.#open = null;
    for (const line of under) {
      if (WARNING.test(line)) this.#warning(line);
      else if (line.trim()) this.#unshown += 1;
    }
  }

  // Every failure line, and the lines under the last one when they are setup's own.
  #said(own) {
    const lines = this.#reports.map((report) => report.text);
    if (this.#reportsLeftOut) lines.splice(SHOWN_MAX / 2, 0, `[${this.#reportsLeftOut} more failure lines not shown]`);
    return [...lines, ...(own && this.#reports.at(-1)?.more || [])].join('\n').trimEnd();
  }

  #details(status) {
    const own = endsInOwnWords(status);
    const said = this.#said(own);
    return screen([
      this.#step && `Last step started: ${this.#step}`,
      this.#inputBroke && 'The answers sent to setup broke off before their end.',
      own && said ? `Reason: ${said}` : `Setup gave no reason${Number.isInteger(status) ? ` (exit code ${status})` : ''}.`,
      !own && said && `Failures printed before it ended:\n${said}`,
    ].filter(Boolean).join('\n'), this.#home);
  }

  // What was wrong with the answer (answerIn), when only that ended the run. Setup reads the answer before
  // its first step, so once a step has started the same words are about something else.
  #answer(status) {
    const [report, ...others] = this.#reports;
    if (this.#kind !== 'questions' || others.length || !report || this.#step) return '';
    const answer = answerIn(report.text);
    const ended = { missing: [PAUSED, 'SETUP PAUSED'], refused: [1, 'FAIL'] }[answer] || [];
    return ended[0] === status && ended[1] === report.label ? answer : '';
  }

  // How the run ended. failure: what to throw, or null. notes: what to print first.
  end(status, signal) {
    this.#out.end();
    this.#err.end();
    if (signal || !endsInOwnWords(status)) this.#close();
    const notes = this.#warnings.map((line) => screen(line, this.#home));
    const finished = !signal && (status === 0 || status === ACTION_REQUIRED);
    const stopped = (message, details = this.#details(signal ? null : status)) => new SetupStepError(`${message} ${MAY_HAVE_CHANGED}`, details);
    const answer = signal ? '' : this.#answer(status);
    let failure = null;
    if (this.#finders.some((finder) => finder.found)) {
      failure = stopped('Managed setup printed setup questions after its control receipt said there were none.', finished ? '' : undefined);
    } else if (signal) {
      failure = stopped(`Setup was stopped ${AFTER[this.#kind]}, before it finished.`);
    } else if (answer === 'missing') {
      notes.push(`SETUP PAUSED: Managed setup displayed the complete question bank and requires additional approved answers.\n${this.#details(status)}`);
    } else if (answer === 'refused') {
      failure = new SetupStepError('Setup did not accept the answer, and had not started any step. Ask the user for a new answer.', this.#details(status));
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

const UNAPPLIED = /Selected helper setting remains unapplied/;
const MISSING = /Setup question bank requires|must be one of|requires a path answer|requires a helper-count answer|require the exact approval answer/;
const REFUSED = /question bank (?:reference|(?:changed-only )?answer|row \S+ is already set)|question bank received unexpected|etup answers require the displayed|Setup did not read that change|That choice needs a value|need your Enter at the RAM prompt|requires a positive day-count answer|requires a (?:positive|non-negative) integer|cannot limit helpers to zero|setup input exceeded the bounded transport limit|update source cannot be preserved/;

// What setup's own words say of the answers: 'missing' (setup waits for one), 'refused' (it cannot take the one
// it got), 'unapplied' (a helper setting, which names its own next step) or ''. Words that setup quotes from a
// failed command are that command's.
function answerIn(message) {
  const [own] = String(message).split('\n')[0].split(' failed with exit code ');
  if (UNAPPLIED.test(own)) return 'unapplied';
  if (MISSING.test(own)) return 'missing';
  return REFUSED.test(own) ? 'refused' : '';
}

// Prints why setup stopped and returns its exit code, for both files setup can be started from. The message can hold
// a failed command's own words, and no parent setup hides a key in them when this run has none.
function reportSetupError(error, write = console.error) {
  const { message } = error;
  // Another program can have left a line without its end. The parent setup takes a report only from the start of a line.
  if (Number(process.env.AI_AGENT_TOOLKIT_MANAGED_DELEGATION_DEPTH || 0) > 0) write('');
  const answer = error.code === STEP_FAILED ? '' : answerIn(message);
  if (answer !== 'missing' && answer !== 'unapplied') {
    write(hideSecrets([`FAIL: ${message}`, error.code === STEP_FAILED && error.details].filter(Boolean).join('\n')));
    return 1;
  }
  write(hideSecrets(`SETUP PAUSED: ${message}`));
  if (answer === 'missing') {
    write('Question bank pause is intentional. Ask the user for the missing setup answers; do not rerun with --yes-recommended unless the user explicitly requested recommended defaults.');
  }
  return PAUSED;
}

module.exports = { WorkAfterQuestions, SetupStepError, reportSetupError, screen };
