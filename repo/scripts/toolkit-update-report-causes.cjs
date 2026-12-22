'use strict';

// What an update report says first, and which problems it has already shown.
//
// CAUSES is the one table of everything that can need action: what happened and what to do, in words for
// the person whose computer it is. The report's top and the session line are both built from it, so they
// cannot drift. Each sentence claims only what the code has done by then, and none holds a raw error, a
// commit or an internal name: those stay in the details.
//
// OpenProblems remembers the problems still open on this computer, so a report opens once per problem.
// Every app's session starts share that record. A start closes a problem only on proof that it got to
// that step itself and found it passed (lookedAt): a step it skipped, or one that was offline, busy or
// threw, proves nothing, so an unsolved problem never opens a second report.

const crypto = require('node:crypto');

// Every error the repository update can stop on, in the order the update meets them. READERS_BUSY is no
// problem: another session start was reading Toolkit's files, and the update runs at the next one.
const REPO_ERRORS = Object.freeze({
  NOT_CONFIGURED: 'repo_path not configured',
  PATH_MISSING: 'repo_path does not exist',
  NOT_GIT: 'not a git repo',
  REMOTE_MISSING: 'origin remote missing',
  REMOTE_MISMATCH: 'remote mismatch',
  DIRTY: 'dirty working tree',
  SWITCH_FAILED: 'branch switch failed',
  FETCH_FAILED: 'fetch failed',
  NOT_FAST_FORWARD: 'not fast-forward',
  MERGE_FAILED: 'fast-forward failed',
  READERS_BUSY: 'readers busy'
});
// A git step stopped at its limit stops the update under a status of its own. It can be any of those steps, so it
// comes after them all: it proves none of them passed (anyStep), and only an update that got past them closes it.
const GIT_OUT_OF_TIME = 'git-out-of-time';
// The update's last steps stop under a status of their own. A step that ran out of time comes before the same step
// failing: one that failed did finish.
const LAST_STEPS = Object.freeze(['validation-out-of-time', 'validation-failed', 'sync-out-of-time', 'sync-delegation-failed']);
const FAILED_REPO_STATUSES = Object.freeze(['skipped', GIT_OUT_OF_TIME, ...LAST_STEPS]);
const FINISHED_REPO_STATUSES = Object.freeze(['up-to-date', 'updated']);

const SETUP_STEP = 'Say "setup toolkit" in {app}.';
const SEE_CHECK = 'see Install check below';
const NEXT_START = 'Nothing now. Toolkit tries again at the next start.';
const LESS_BUSY = 'Close the programs you are not using, then start a new session.';
const KEEPS_STOPPING = 'a check reached its time limit at every start: look for what keeps this computer busy, then for a check that no longer finishes';

// How long a check may keep running out of time before a person has to act: this many starts in a row, over at
// least this long. A busy spell passes by itself, and several sessions may start within one.
const PATIENCE = Object.freeze({ starts: 3, ms: 60 * 60 * 1000 });

// In the order they lead a report. {app} is the app whose session start ran.
//   happened  one plain sentence
//   todo      the person's own step, before the line to paste to their AI agent
//   hint      the technical next step, for the details
//   errors    the repository errors the row covers
//   shared    every app checks the same thing, so it is one problem for all of them
//   quiet     Toolkit retries it by itself, so it never opens a report that another problem is in
//   failure   the step only ran out of time, so nothing is known to be wrong: the row for that same step
//             failing. It opens no report and asks for nobody until PATIENCE is spent
//   again     that row's words once PATIENCE is spent, when it is a problem for a person
//   anyStep   it may have stopped at any of the update's steps it covers, so it proves none of them passed
const CAUSES = Object.freeze([
  { id: 'install-check', happened: 'Toolkit could not check its own installation.', hint: SEE_CHECK },
  { id: 'install-check-out-of-time', failure: 'install-check', happened: "Toolkit's check of its own installation ran out of time, as it can on a busy computer.", todo: NEXT_START, hint: `none yet, ${SEE_CHECK}`,
    again: { happened: "Toolkit's check of its own installation keeps running out of time.", todo: LESS_BUSY, hint: KEEPS_STOPPING } },
  { id: 'plugin', happened: 'Toolkit is not set up correctly in {app}, so its safety checks may be off.', hint: SEE_CHECK },
  { id: 'update-record', happened: "Toolkit's record of its own updates cannot be read or does not match this copy.", hint: SEE_CHECK },
  { id: 'helpers', happened: 'Some old Toolkit files could not be removed.', hint: SEE_CHECK },
  { id: 'global-rules', happened: "Toolkit's rules for {app} need a look.", hint: SEE_CHECK },
  { id: 'depth', happened: 'Your {app} settings need a fix.', hint: SEE_CHECK },
  { id: 'env', happened: "Toolkit's saved keys need a look.", hint: SEE_CHECK },
  { id: 'antigravity-skills', happened: 'Toolkit could not refresh its skills in Antigravity.', todo: 'Close Antigravity, then start a new session.', hint: SEE_CHECK, shared: true },
  { id: 'dirty', errors: [REPO_ERRORS.DIRTY], happened: 'Toolkit did not update, because files in its own folder were changed.',
    hint: 'the configured Toolkit source checkout{folder} has uncommitted changes, so startup updates stay skipped until it is clean: commit or stash them there, or run `setup toolkit` to use a dedicated clean `main` checkout' },
  { id: 'fetch-failed', errors: [REPO_ERRORS.FETCH_FAILED], happened: 'Toolkit could not check for updates.', todo: 'Check your internet connection. Toolkit tries again at the next start.' },
  { id: 'folder', errors: [REPO_ERRORS.NOT_CONFIGURED, REPO_ERRORS.PATH_MISSING, REPO_ERRORS.NOT_GIT, REPO_ERRORS.REMOTE_MISSING, REPO_ERRORS.REMOTE_MISMATCH, REPO_ERRORS.SWITCH_FAILED],
    happened: 'Toolkit did not update, because its own folder is missing or not set up the way it expects.' },
  { id: 'diverged', errors: [REPO_ERRORS.NOT_FAST_FORWARD], happened: 'Toolkit did not update, because its own folder does not match the published version.',
    hint: 'the configured Toolkit source checkout{folder} could not be moved on to the published version (`not fast-forward`): show the user any commits only that checkout has, and keep them unless the user says they can go' },
  { id: 'apply-failed', errors: [REPO_ERRORS.MERGE_FAILED], happened: 'Toolkit found an update but could not apply it.' },
  { id: GIT_OUT_OF_TIME, failure: 'repo-other', anyStep: true,
    happened: "Toolkit's update ran out of time, as it can on a busy computer, so it did not finish updating.", todo: NEXT_START,
    hint: 'none yet: a git step of the update reached its time limit before it finished, and the next start runs it again',
    again: { happened: "Toolkit's update keeps running out of time, so it cannot finish updating.", todo: `Check your internet connection. ${LESS_BUSY}`,
      hint: 'a git step reached its time limit at every start: look for a slow or broken connection and for what keeps this computer busy' } },
  // The files have moved by now, or nothing was new: either way the check stopped the run.
  { id: 'validation-out-of-time', failure: 'validation-failed', happened: "Toolkit's checks on its own files ran out of time, as they can on a busy computer, so it did not finish updating.", todo: NEXT_START,
    hint: 'none yet: a check of the updated files reached its time limit before it finished, and the next start runs it again',
    again: { happened: "Toolkit's checks on its own files keep running out of time, so it cannot finish updating.", todo: LESS_BUSY, hint: KEEPS_STOPPING } },
  { id: 'validation-failed', happened: "Toolkit's checks on its own files did not pass, so it did not finish updating.", hint: 'check hook-light validation' },
  { id: 'sync-out-of-time', failure: 'sync-delegation-failed', happened: "Toolkit's own folder is up to date, but the last step of its update ran out of time, as it can on a busy computer.", todo: NEXT_START,
    hint: 'none yet: the hub sync from the updated checkout reached its time limit before it finished, and the next start runs it again',
    again: { happened: "Toolkit's own folder is up to date, but the last step of its update keeps running out of time.", todo: LESS_BUSY,
      hint: 'the hub sync reached its time limit at every start: look for what keeps this computer busy, then for a sync that no longer finishes' } },
  { id: 'sync-delegation-failed', happened: "Toolkit's own folder is up to date, but the last step of its update did not finish.", hint: 'check the hub sync from the updated checkout' },
  { id: 'repo-other', happened: "Toolkit's update did not finish." },
  { id: 'copy-stale-retry', happened: '{app} still uses an older Toolkit copy.', todo: NEXT_START, hint: '{app} auto-refresh is enabled and will retry on the next hook run', quiet: true },
  { id: 'copy-stale', happened: '{app} still uses an older Toolkit copy.', todo: SETUP_STEP, hint: 'enable {app} plugin auto-refresh in setup, or run `setup toolkit`' },
  { id: 'copy-out-of-time', failure: 'copy-refresh-failed', happened: "Toolkit ran out of time while it updated its copy in {app}, as it can on a busy computer.", todo: NEXT_START,
    hint: 'none yet: a check of the trusted files, or the {app} setup helper, reached its time limit before it finished, and the next start runs it again',
    again: { happened: 'Toolkit keeps running out of time while it updates its copy in {app}.', todo: LESS_BUSY,
      hint: 'a check of the trusted files, or the {app} setup helper, reached its time limit at every start: look for what keeps this computer busy, then for a step that no longer finishes' } },
  { id: 'copy-refresh-failed', happened: 'Toolkit could not update its copy in {app}.', todo: SETUP_STEP, hint: 'run `setup toolkit` to refresh the {app} plugin cache manually' },
  { id: 'other', happened: 'Toolkit needs a look.', hint: SEE_CHECK }
].map(Object.freeze));
const ORDER = new Map(CAUSES.map((row, index) => [row.id, index]));

const MORE = 'There is more than one problem; the details list them all.';
const NOT_CHECKED = 'This start ran out of time before it could check that again.';
const digest = (parts) => crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 16);

// One key per cause. A cause that covers several errors has one key per error, so a second failure there
// is a new problem. An error's own words end where a name, number or path starts: those differ at every start.
function updateKey(status, error) {
  const row = status !== 'skipped' ? CAUSES[ORDER.get(status)] : CAUSES.find((entry) => entry.errors?.includes(error)) || CAUSES[ORDER.get('repo-other')];
  const single = status !== 'skipped' || row.errors?.length === 1;
  return { id: row.id, key: `update:${row.id}${single ? '' : `:${digest([error.split(/['"`\d\\/]/)[0].trim()])}`}` };
}
const againKey = (key) => `${key}:again`;
const UPDATE_STEPS = Object.freeze([...Object.values(REPO_ERRORS).filter((error) => error !== REPO_ERRORS.READERS_BUSY).map((error) => updateKey('skipped', error)),
  ...[GIT_OUT_OF_TIME, ...LAST_STEPS].map((status) => updateKey(status, ''))].flatMap(({ id, key }) => (CAUSES[ORDER.get(id)].failure ? [key, againKey(key)] : [key])));
const checkKey = (id, app) => `${CAUSES[ORDER.get(id)]?.shared ? '' : `${app}:`}check:${id}`;
const copyKey = (id, app) => `${app}:copy:${id}`;

function repoProblem(repo = {}) {
  const error = String(repo.error || '');
  if (!FAILED_REPO_STATUSES.includes(repo.status)) return null;
  if (repo.status === 'skipped' && (!error || error === REPO_ERRORS.READERS_BUSY)) return null;
  // The commit the run stopped at, not where it began: a second start begins where the first one ended.
  return { ...updateKey(repo.status, error), facts: [repo.status, error, repo.toCommit || ''] };
}

function checkProblems(check, app) {
  if (check?.status !== 'action-required') return [];
  if (check.outOfTime) return [{ id: 'install-check-out-of-time', key: checkKey('install-check-out-of-time', app), facts: [] }];
  const failing = (check.checks || []).filter((entry) => entry.status === 'action-required');
  if (!failing.length) return [{ id: 'install-check', key: checkKey('install-check', app), facts: check.actions || [] }];
  return failing.map((entry) => {
    return { id: ORDER.has(entry.id) ? entry.id : 'other', key: checkKey(entry.id || 'other', app), facts: [entry.summary || '', entry.action || ''] };
  });
}

// A start that only compared the copy meets a refresh failure that is still open again: it learned nothing
// new about it (no facts), and "nothing now" would be wrong while a person has to act.
function copyProblem(copy = {}, app, retries, isOpen) {
  const failed = copyKey('copy-refresh-failed', app);
  if (copy.status === 'stale' && retries && isOpen(failed)) return { id: 'copy-refresh-failed', key: failed, facts: null };
  const id = { stale: retries ? 'copy-stale-retry' : 'copy-stale', 'refresh-failed': 'copy-refresh-failed', 'refresh-out-of-time': 'copy-out-of-time' }[copy.status];
  return id ? { id, key: copyKey(id, app), facts: copy.errors || [] } : null;
}

// A check that ran out of time, as the problem it is now. Once PATIENCE is spent it is a problem of its own,
// so its report opens; `follows` is the one it takes the count of starts over from.
function outOfTimeProblem(problem, open, now) {
  if (!CAUSES[ORDER.get(problem.id)].failure) return problem;
  const again = againKey(problem.key);
  if (open.has(again) || open.patienceSpent(problem.key, now)) return { ...problem, key: again, follows: problem.key };
  return { ...problem, waits: true };
}

// The problems a start whose check ran out of time never got to look at again, so "nothing now" would be wrong:
// every open one that needs a person, in this app, in both apps or in the update. It learned nothing new about
// them (no facts).
function heldProblems(found, context, app, open) {
  if (!found.some((problem) => CAUSES[ORDER.get(problem.id)].failure)) return [];
  const keys = new Set(found.map((problem) => problem.key));
  const looked = lookedAt(context, app);
  return open.keys().filter((key) => !keys.has(key) && !looked(key)).map((key) => {
    const [, owner = '', kind, name, rest] = /^(?:([^:]+):)??(update|check|copy):([^:]+)(?::(.+))?$/.exec(key) || [];
    const id = ORDER.has(name) ? name : 'other';
    const again = kind && againKey('') === `:${rest}`;
    const needsPerson = kind && (!owner || owner === app) && !CAUSES[ORDER.get(id)].quiet && (again || !CAUSES[ORDER.get(id)].failure);
    return needsPerson ? { id, key, facts: null, again, held: true } : null;
  }).filter(Boolean);
}

// Every problem a run found or left open behind a check that ran out of time, in table order: { id, key, facts,
// follows, waits, held, happened, todo, hint, quiet }. `key` is the same problem at every later start, in either
// app; `facts` is a digest of its technical detail, or null when this run has none of its own; `waits` says it
// only ran out of time, so nobody has to act yet; `held` says this run did not look at it again.
// `open` holds the problems already on record, `now` is the time of this run.
// `exists` says whether a report file is still on disk.
function problemsIn({ repo, nativePluginCache, installCheck }, { app = '', appName = 'your AI app', retries = false, folder = '', open = new OpenProblems(), now = '', exists = () => true } = {}) {
  const fill = (text) => text.replaceAll('{app}', () => appName).replaceAll('{folder}', () => folder);
  const found = [...checkProblems(installCheck, app), repoProblem(repo), copyProblem(nativePluginCache, app, retries, (key) => open.has(key))].filter(Boolean)
    .map((problem) => outOfTimeProblem(problem, open, now));
  return [...found, ...heldProblems(found, { repo, nativePluginCache, installCheck }, app, open)]
    .sort((left, right) => ORDER.get(left.id) - ORDER.get(right.id))
    .map(({ id, key, facts, follows = '', waits = false, held = false, again = Boolean(follows) }) => {
      const row = again ? CAUSES[ORDER.get(id)].again : CAUSES[ORDER.get(id)];
      const hint = row.hint ? fill(row.hint) : `check: ${repo?.error}`;
      return Object.freeze({ id, key, facts: facts && digest(facts), follows, waits, held, happened: fill(row.happened), todo: row.todo ? fill(row.todo) : '',
        hint: held ? `${fill(row.happened)} ${NOT_CHECKED} ${heldDetails(open, key, exists)}` : hint, quiet: waits || row.quiet === true });
    });
}

// Where a held problem's details are. A report deleted by hand is named as gone, never as where to read them: the
// next start that checks the problem writes them again.
function heldDetails(open, key, exists) {
  const name = open.reportName(key);
  return exists(open.reportPath(key)) ? `Its details were written to ${name}, in this folder`
    : `Its details were in ${name}, which is gone; the next start that checks it writes them again`;
}

// One session start's own checks, in the install check's result shape. A check is added only once it
// really looked: its entry, or null when there is nothing to say. One that was skipped, busy or threw is
// not added, so it closes nothing. `looked` names them, because a check with nothing to say has no entry.
class InstallChecks {
  #checks = []; #looked = ['install-check'];

  add(id, entry = null) {
    this.#looked.push(id);
    if (entry) this.#checks.push(entry);
    return this;
  }

  result() {
    const status = ['action-required', 'restart-required'].find((worst) => this.#checks.some((entry) => entry.status === worst)) || 'passed';
    return { status, checks: this.#checks, looked: this.#looked,
      actions: this.#checks.filter((entry) => entry.status !== 'passed' && entry.action).map((entry) => entry.action) };
  }
}

// The one rule for closing a problem, as a test on its key: this run got to that step and found it passed.
//   update  every step before the one it stopped at, all of them when it finished; an error outside the
//           list, a git step out of time (it may be any of them), or another session reading the files, proves none
//   copy    the app runs a current copy; comparing an old one proves nothing about its refresh
//   checks  the ones that say they looked
// A problem the run found again is never asked about (OpenProblems.solved).
function lookedAt({ repo, nativePluginCache, installCheck }, app) {
  const stop = repoProblem(repo);
  const stopped = CAUSES[ORDER.get(stop?.id)]?.anyStep ? 0 : UPDATE_STEPS.indexOf(stop?.key);
  // A check that looked also finished in time.
  const finishedIds = (id) => [id, ...CAUSES.filter((row) => row.failure === id).flatMap((row) => [row.id, againKey(row.id)])];
  const passed = new Set([...UPDATE_STEPS.slice(0, Math.max(stopped, 0)), ...(installCheck?.looked || []).flatMap(finishedIds).map((id) => checkKey(id, app))]);
  const finished = FINISHED_REPO_STATUSES.includes(repo?.status);
  const copyCurrent = ['fresh', 'refreshed'].includes(nativePluginCache?.status);
  return (key) => passed.has(key) || (finished && key.startsWith('update:')) || (copyCurrent && key.startsWith(copyKey('', app)));
}

// The problems still open, by key: { facts, path, since, sessions }, where path is the newest report that
// holds the problem's present facts. Stored in the hub state as `open_action_report`.
class OpenProblems {
  #open = new Map();

  constructor(stored) {
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return;
    for (const [key, value] of Object.entries(stored)) {
      if (!value || typeof value !== 'object' || typeof value.path !== 'string' || !value.path) continue;
      this.#open.set(key, {
        facts: String(value.facts || ''),
        path: value.path,
        since: typeof value.since === 'string' && Number.isFinite(Date.parse(value.since)) ? value.since : '',
        sessions: Number.isSafeInteger(value.sessions) && value.sessions > 0 ? value.sessions : 1
      });
    }
  }

  // What to store, or null when nothing is open.
  value() { return this.#open.size ? Object.fromEntries(this.#open) : null; }
  paths() { return [...new Set([...this.#open.values()].map((entry) => entry.path))]; }

  has(key) { return this.#open.has(key); }
  keys() { return [...this.#open.keys()]; }
  reportPath(key) { return this.#open.get(key).path; }
  reportName(key) { return this.reportPath(key).split(/[\\/]/).at(-1); }
  anyUpdate() { return [...this.#open.keys()].some((key) => key.startsWith('update:')); }

  // The open problems a run looked at and did not find again.
  solved(problems, looked) {
    const found = new Set(problems.map((problem) => problem.key));
    return [...this.#open.keys()].filter((key) => looked(key) && !found.has(key));
  }

  close(keys) { for (const key of keys) this.#open.delete(key); }

  // Whether one more start that meets this problem spends PATIENCE.
  patienceSpent(key, now) {
    const entry = this.#open.get(key);
    return Boolean(entry) && entry.sessions + 1 >= PATIENCE.starts && Date.parse(now) - (Date.parse(entry.since) || 0) >= PATIENCE.ms;
  }

  // A report opens for a problem nobody was shown yet, unless all that is new retries by itself. While a check
  // that ran out of time waits for its retry, nothing else that retries by itself opens one either.
  opensFor(problems) {
    const fresh = problems.filter((problem) => !this.#open.has(problem.key));
    return fresh.some((problem) => !problem.quiet) || (fresh.length > 0 && problems.every((problem) => problem.quiet && !problem.waits));
  }

  // The problems whose present facts are in no report on disk.
  unwritten(problems, exists) {
    return problems.filter((problem) => {
      const entry = this.#open.get(problem.key);
      return !entry || (problem.facts !== null && entry.facts !== problem.facts) || !exists(entry.path);
    });
  }

  // The order they lead in: what needs a person, a check that waits for its retry, then what else retries by
  // itself; in each the newest problem, so a second report never opens with the first one's words, then table order.
  ranked(problems, now) {
    const since = (problem) => Date.parse(this.#open.get(problem.key)?.since || now) || 0;
    const turn = (problem) => (problem.waits ? 1 : problem.quiet ? 2 : 0);
    return [...problems].sort((left, right) => turn(left) - turn(right) || since(right) - since(left));
  }

  // One more session start that met these problems; `written` are the ones in the report at `path`. A problem this
  // run has no facts of its own for (it did not look at it again) keeps the report that holds its details, also
  // when that file is gone, so the next start that looks writes them again.
  meet(problems, { now, written = [], path = '' }) {
    for (const problem of problems) {
      const entry = this.#open.get(problem.key) || this.#open.get(problem.follows);
      this.#open.delete(problem.follows);
      this.#open.set(problem.key, { facts: problem.facts ?? entry.facts, path: written.includes(problem) && problem.facts !== null ? path : entry.path,
        since: entry?.since || now, sessions: (entry?.sessions || 0) + 1 });
    }
  }

  // What the session line says about the leading problem. One this start did not look at again comes first, so a
  // check that ran out of time never takes its place; the line then names its own report and the others in words.
  // While that report is gone (deleted by hand) the line names `written`, the report this start wrote; the record
  // keeps the old path.
  notice(problems, { written = '', exists = () => true } = {}) {
    const held = problems.find((problem) => problem.held);
    const lead = held || problems[0];
    const { since, sessions } = this.#open.get(lead.key);
    const stored = this.reportPath(lead.key);
    const path = written && !exists(stored) ? written : stored;
    const rest = held ? [NOT_CHECKED, ...problems.filter((problem) => problem !== held && !problem.quiet).map((problem) => problem.happened)]
      : problems.slice(1, 2).map(() => MORE);
    const cause = [lead.happened, lead.todo, ...rest].filter(Boolean).join(' ').replace(/\.$/, '');
    return { path, since, sessions, cause, waits: lead.waits };
  }
}

// What a run that needs no action did, in one sentence.
function successText({ repo = {}, nativePluginCache = {} }, { appName = 'your AI app' } = {}) {
  if (repo.status === 'updated') return 'Toolkit updated itself.';
  if (repo.externalAdvanceDetected) return 'Toolkit had already been updated before this start.';
  if (nativePluginCache.status === 'refreshed') return `Toolkit updated its copy in ${appName}.`;
  if (repo.branchSwitchedFrom) return 'Toolkit put its own folder back on the version it follows.';
  return 'Toolkit brought its own files on this computer up to date.';
}

// The report's first lines, for a person reading plain text. A report opens once per problem, so a
// failure with a step of the person's own still gives the line to paste for when that step is not enough.
function reportTop({ problems, success, reportPath }) {
  const [lead, ...rest] = problems;
  if (!lead) return [`What happened: ${success}`, '', 'What to do: Nothing.'];
  if (lead.waits) return [`What happened: ${lead.happened}${rest.length ? ` ${MORE}` : ''}`, '', `What to do: ${lead.todo}`];
  const step = !lead.todo ? ['What to do: Paste this line to your AI agent:']
    : [`What to do: ${lead.todo}`, '', `${rest.some((problem) => !problem.todo) ? 'For the rest' : 'If that does not help'}, paste this line to your AI agent:`];
  return [`What happened: ${lead.happened}${rest.length ? ` ${MORE}` : ''}`, '', ...step, '',
    `Toolkit's update needs a look. Read ${reportPath}, fix what it says, and ask me before removing any files or commits, or changing anything outside Toolkit.`];
}

module.exports = Object.freeze({ InstallChecks, OpenProblems, REPO_ERRORS, lookedAt, problemsIn, reportTop, successText });
