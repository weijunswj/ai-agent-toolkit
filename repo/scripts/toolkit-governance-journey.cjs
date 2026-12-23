'use strict';

// Governance setup, one step at a time. `toolkit governance` in a repository that is not governed
// shows only the step that is not done yet, as "Step N of 7: <name>": what the step is, the one thing
// the owner does (a question in the owner's question shape, or "Running"), and, once it reads back,
// its done line.
// The next step starts only after this one is done. The failure this prevents: setup printed every
// question at once, read "2A 2A 3A" (an answer that never answered the first question) as a yes, and
// made a store, a parent issue and a pull request the owner had to close.
//
//   1. GitHub governance        yes / later / no (where it is off already: yes / no)
//   2. Evidence store           use it / another repository (owner/name) / no store
//   3. Auto-merge               yes / no (task pull requests, merge trains and Dependabot)
//   4. Setup pull request       Toolkit makes it with the answers above; the owner approves its merge
//   5. Protection and security  runs on its own after the merge
//   6. Toolkit permissions      one command the owner runs
//   7. Governance App           one command the owner runs; setup ends when the parent is drawn
//
// Each card step reads its answer with its own default-deny reader: only that step's choices, their
// letters, or a letter after the card's own number (its question's 1, or the step number in its heading,
// such as 1A or 2A at step 2). Anything else, an answer to
// another step or to several steps included, is refused with nothing written and the same step asked
// again. The answers given so far are kept per repository on this computer (JourneyRecords), so a
// step that stops never asks the earlier ones again.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { ownerFormat } = require('./toolkit-owner-format.cjs');
const governanceApp = require('./toolkit-governance-app.cjs');
const { userStateDirectory } = require('./toolkit-user-state.cjs');

const STEPS = Object.freeze([
  Object.freeze({ number: 1, key: 'governance', title: 'GitHub governance' }),
  Object.freeze({ number: 2, key: 'store', title: 'Evidence store' }),
  Object.freeze({ number: 3, key: 'auto-merge', title: 'Auto-merge' }),
  Object.freeze({ number: 4, key: 'pull-request', title: 'Setup pull request' }),
  Object.freeze({ number: 5, key: 'protection', title: 'Protection and security' }),
  Object.freeze({ number: 6, key: 'permissions', title: 'Toolkit permissions' }),
  Object.freeze({ number: 7, key: 'app', title: 'Governance App' }),
]);
const TOTAL = STEPS.length;
const STEP = Object.freeze(Object.fromEntries(STEPS.map(step => [step.key, step])));
const STORE_NAME = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
// An answer is a few words: anything longer is not one, and is never scanned.
const MAX_ANSWER = 200;
const LETTERS = 'ABC';

class AnswerError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AnswerError';
    this.code = 'ANSWER_UNREAD';
  }
}

// What a plain yes to a card chooses, and that the card marks it as its pick: the first choice of each, whose question asks
// for that one (toolkit-governance-later-words.cjs `plain`).
function pickOf(step, options) {
  const pick = choices(step.key, options).find(choice => choice.recommended);
  return pick ? { chosen: { value: pick.value }, marked: true } : null;
}

function heading(step) { return `**Step ${step.number} of ${TOTAL}: ${step.title}**`; }

// The choices a card step offers, in the order shown (A, B, C), best first: each with the words its
// reply may use, its short reason and, on the first, the recommended mark. `disabled` is governance
// already off on the default branch, where step 1 asks whether to turn it back on. The order and the
// words are what replies are read by, so a choice never moves letter.
function choices(key, { disabled = false } = {}) {
  if (key === 'governance') {
    return disabled
      ? [{ value: 'yes', label: 'Yes', recommended: true, reason: 'one setup pull request turns it back on, and only after you merge it.', words: ['yes', 'y', 'turn it back on', 'turn it on'] },
        { value: 'no', label: 'No', reason: 'governance stays off, and nothing changes.', words: ['no', 'n', 'keep it off'] }]
      : [{ value: 'yes', label: 'Yes', recommended: true, reason: 'setup goes on one step at a time: the evidence store, task auto-merge, then the setup pull request for you to merge.', words: ['yes', 'y', 'turn it on'] },
        { value: 'later', label: 'Later', reason: 'nothing is written, and Toolkit asks again next session.', words: ['later', 'not now'] },
        { value: 'no', label: 'No', reason: 'governance stays off in this clone only, and nothing goes to GitHub.', words: ['no', 'n'] }];
  }
  if (key === 'store') {
    return [{ value: 'use', label: 'Use it', recommended: true, reason: 'records go to the suggested private repository.', words: ['use it', 'use'] },
      { value: 'another', label: 'Another repository (type owner/name)', reason: 'records go to a private repository of yours that you name.', words: [] },
      { value: 'none', label: 'No store (governance stays off)', reason: 'setup stops here, and nothing is made.', words: ['no store', 'none'] }];
  }
  if (key === 'auto-merge') {
    return [{ value: 'on', label: 'Yes', recommended: true, reason: 'a reviewed task pull request with green checks lands on its own in a merge train, a patch or minor Dependabot update merges once its checks pass, and you get a notice after.', words: ['yes', 'y', 'on', 'turn it on'] },
      { value: 'off', label: 'No', reason: 'each one waits for your approval.', words: ['no', 'n', 'off'] }];
  }
  // Asked only when setup resumes at step 4 (the answer to step 3 makes the pull request at once).
  if (key === 'pull-request') {
    return [{ value: 'yes', label: 'Yes', recommended: true, reason: 'Toolkit makes it now; it turns governance on only after you merge it.', words: ['yes', 'y'] },
      { value: 'no', label: 'Not now', reason: 'nothing is made, and your answers are kept.', words: ['no', 'n', 'not now', 'later'] }];
  }
  // The turn-off cards (toolkit-governance-turnoff.cjs): its pull request, the same after that pull
  // request closed unmerged, and the Governance App.
  if (key === 'off-pr') {
    return [{ value: 'off', label: 'Turn off', recommended: true, reason: 'Toolkit\'s rulesets come off, then one pull request for you to merge deletes the programme file and each Toolkit file you have not changed.', words: ['turn off', 'turn it off', 'off'] },
      { value: 'keep', label: 'Keep on', reason: 'nothing changes.', words: ['keep on', 'keep it on', 'keep'] }];
  }
  if (key === 'off-closed') {
    return [{ value: 'keep', label: 'Keep on (put them back)', recommended: true, reason: 'Toolkit puts its rulesets back, and governance stays on.', words: ['keep on', 'keep it on', 'keep', 'put them back'] },
      { value: 'off', label: 'Turn off (a new pull request)', reason: 'Toolkit opens a new turn-off pull request for you to merge.', words: ['turn off', 'turn it off', 'off'] }];
  }
  if (key === 'off-app') {
    return [{ value: 'keep', label: 'Keep it', recommended: true, reason: 'nothing changes, and setting governance up again needs no new App step.', words: ['keep it', 'keep'] },
      { value: 'remove', label: 'Remove it', reason: 'Toolkit takes this repository off the App and deletes its variable and secret.', words: ['remove it', 'remove'] }];
  }
  return [];
}

// A card's question, in the owner's question shape (toolkit-owner-format.cjs): a numbered, bold
// question, then one nested bullet per choice with its reason.
function choiceLine(question, list) {
  return ownerFormat.questionText({ text: question, choices: list });
}

// The number a card prints before its one question (toolkit-owner-format.cjs questionLines numbers a
// lone question 1), so every card step reads its own question's number with a letter.
const CARD_QUESTION = 1;

// The owner's answer to one card step: { value, store? }. `step` is the step shown now. Only that
// step's choices count: its plain words, its letters (A to C, as many as it offers), or a letter after
// the card's own number: its question's 1 (1A, 1 A, 1. A) or its heading's step number (2A at step 2).
// Any other number names another step's card and is refused, so an answer meant for one step never
// lands on another (owner rerun 2 Dec 2026: step 2 showed "1. Question", and 1A was refused as step 1's).
// Another repository needs its owner/name, after the letter or alone.
function parseStep(step, text, { disabled = false } = {}) {
  const list = choices(step.key, { disabled });
  if (!list.length) throw new AnswerError(`Step ${step.number} takes no answer.`);
  const said = String(text ?? '');
  if (said.length > MAX_ANSWER) throw new AnswerError('The answer is too long to be read as one.');
  const body = said.trim().replace(/[.!]+$/, '').trim();
  if (!body) throw new AnswerError('The answer is empty.');
  // Plain characters only: a look-alike letter or an invisible character is not an answer.
  if (!/^[\x20-\x7e]+$/.test(body)) throw new AnswerError(`"${body.slice(0, 40)}" is not one of this step's answers.`);
  const lower = body.toLowerCase().replace(/\s+/g, ' ');
  const offered = `Step ${step.number} takes ${list.map((choice, index) => `${LETTERS[index]} (${choice.label.replace(/ \(.*\)$/, '')})`).join(', ')}.`;
  for (const choice of list) if (choice.words.includes(lower)) return { value: choice.value };
  // A letter, alone or after the card's own number (with the dot it is printed with or not): A, 1A,
  // 1 A, 1. A, 2A at step 2; another store after it.
  const lettered = /^(?:(\d)(?: ?\. ?| )?)?([a-z])(?: (\S+))?$/.exec(lower);
  if (lettered) {
    const number = lettered[1] === undefined ? null : Number(lettered[1]);
    if (number === 0) throw new AnswerError(`"${body}" is not one of this step's answers. ${offered}`);
    if (number !== null && number !== CARD_QUESTION && number !== step.number) throw new AnswerError(`"${body}" answers step ${number}, but this is step ${step.number}. ${offered}`);
    const choice = list[LETTERS.toLowerCase().indexOf(lettered[2])];
    if (!choice) throw new AnswerError(`"${body}" is not one of this step's answers. ${offered}`);
    if (lettered[3] !== undefined) {
      // One answer per step: only "Another repository" takes a word after its letter, the store.
      if (choice.value !== 'another') throw new AnswerError(`"${body}" is not one of this step's answers. ${offered}`);
      return storeAnswer(body.split(/\s+/).pop(), step);
    }
    if (choice.value === 'another') throw new AnswerError('"Another repository" needs its name as owner/name, such as you/TRANSPORT-project.');
    return { value: choice.value };
  }
  if (step.key === 'store') {
    const named = /^(?:another(?: repository)?:? |use |store:? )?([^\s]+)$/i.exec(body);
    if (named && STORE_NAME.test(named[1])) return storeAnswer(named[1], step);
  }
  throw new AnswerError(`"${body.slice(0, 60)}" is not one of this step's answers. ${offered}`);
}

function storeAnswer(name, step) {
  if (!STORE_NAME.test(name)) throw new AnswerError(`"${name}" is not a repository name; step ${step.number} needs owner/name, such as you/TRANSPORT-project.`);
  return { value: 'another', store: name };
}

// The parts one card shows: its heading, at most one short line on what it is, at most one short rule that
// holds whichever choice is made (`rule`, or null), its question block (toolkit-owner-format.cjs), and last
// what the owner does next (INT-TK421-1738 point 8).
function cardParts(head, intro, question, list, rule = null) {
  return [head, ...(intro ? [intro] : []), ...(rule ? [rule] : []), choiceLine(question, list), '', ownerFormat.nextLine(`answer ${[...LETTERS].slice(0, list.length - 1).join(', ')} or ${LETTERS[list.length - 1]}`)];
}

// The lines one card step shows (cardParts).
// `facts`: { slug, disabled, store: { repository, folder, exists } | null, publicRepo }.
function cardLines(step, facts = {}) {
  const slug = facts.slug || 'this repository';
  if (step.key === 'governance') {
    return facts.disabled
      ? cardParts(heading(step), `Governance is off for ${slug}.`, `Turn GitHub governance back on for ${slug}?`, choices('governance', { disabled: true }))
      : cardParts(heading(step), `Toolkit keeps tasks, decisions and review evidence for ${slug} on GitHub, the same on every computer.`, `Turn on GitHub governance for ${slug}?`, choices('governance'));
  }
  if (step.key === 'store') {
    const store = facts.store || {};
    return cardParts(heading(step), 'The evidence store is a private repository that keeps programme records, plans and reviews apart from your code.',
      `Use ${store.repository}, folder ${store.folder} (${store.exists ? 'already there' : 'Toolkit creates it'}), as the evidence store?`, choices('store'),
      facts.publicRepo ? 'This repository is public: its programme file names the store, never its contents.' : null);
  }
  if (step.key === 'auto-merge') {
    return cardParts(heading(step), null, 'Turn on auto-merge for task pull requests, merge trains and Dependabot?', choices('auto-merge'), 'Setup, hooks and CI changes always wait for you.');
  }
  if (step.key === 'pull-request') {
    return cardParts(heading(step), `Toolkit makes one pull request for ${slug} with your answers to steps 1 to 3.`, 'Make the setup pull request now?', choices('pull-request'));
  }
  throw new Error(`Step ${step.number} has no card.`);
}

// Step 4 once its pull request is made: what merging it does and what step 5 then turns on without
// asking again (said before the owner approves the merge), then that it is waiting. `pull` is
// { url, parent, checks: [names], sweep (the pull request adds the personal data guard, so step 5 runs its
// first report-only sweep) }.
function pullRequestLines(pull, { slug = 'this repository' } = {}) {
  // Check names come from GitHub, so each is quoted: one named "Build. Test" reads as a name, never a sentence.
  const checks = pull.checks?.length ? ` (required: ${pull.checks.map(name => `"${name}"`).join(', ')})` : '';
  // Short bold-labelled points (INT-TK421-1481), never one paragraph.
  return [heading(STEP['pull-request']), ...ownerFormat.pointLines({ points: [
    { label: 'Pull request', text: `${pull.url} turns governance on for ${slug}: the programme file, parent issue #${pull.parent} and Toolkit's checks${checks}.` },
    { label: 'After the merge', text: `step 5 turns on branch protection, a no-force-push ruleset and the free security settings, and files a task for your controller for each CI weakness it finds. ${pull.sweep ? 'It also runs one report-only personal data sweep of what is already there, and changes no credentials or deployment.' : 'It changes no credentials or deployment.'}` },
  ] }),
    'Running: waiting for its checks, then Toolkit\'s merge card asks you.'];
}

// Step 4 read back as merged.
function mergedLines(commit) {
  return [heading(STEP['pull-request']), `Done: merged at ${String(commit || '').slice(0, 7)}. Governance is on.`];
}

// Step 5 from the post-merge finish's outcome (toolkit-governance-migration.cjs finish): { lines, done }.
// Only a setting the owner must change stops it; a setting that waits for the controller's CI fix, and
// what GitHub Free cannot enforce, are said in the done line. `parent` is the parent issue number.
const OWNER_STEP = /^(?:change by hand|GitHub refused)/;
function protectionLines(outcome, { parent = null } = {}) {
  const head = [heading(STEP.protection), 'Toolkit sets default-branch protection, a ruleset that blocks force pushes and the free dependency and security settings, then reads each back.'];
  if (outcome.result === 'not-ready') return { done: false, running: true, lines: [...head, runningLine('the setup pull request is merged, but this computer has not read it back yet')] };
  if (outcome.result !== 'done') return { done: false, lines: [...head, stoppedLine(`a setting did not read back (${outcome.reason || 'GitHub could not be written'})`, 'say toolkit governance to try again')] };
  const owner = (outcome.held || []).find(item => OWNER_STEP.test(String(item.step || '')));
  if (owner) return { done: false, lines: [...head, stoppedLine(owner.name, `${String(owner.step).replace(/ Then say refresh governance[^.]*\.?$/, '')} Then say toolkit governance`)] };
  // What is on and what GitHub Free leaves off, from the same split the final table reads (protectionFacts),
  // so step 5 never says "on" beside a Disabled row.
  // A setting held without an owner step (waiting for the controller's CI fix, for example) is said as
  // waiting, as the table shows it, never as on.
  const facts = protectionFacts(outcome);
  const held = [...facts.rulesHeld, ...facts.securityHeld];
  const waiting = held.length ? `${listed(held)} (${held.length === 1 ? 'waits' : 'wait'}, as the table shows)` : '';
  const offFree = facts.rulesOff.length ? `${listed(facts.rulesOff)} (GitHub Free cannot enforce ${facts.rulesOff.length === 1 ? 'it' : 'them'} on a private repository)` : '';
  const said = facts.free
    ? `Done: ${facts.securityOn.length ? 'security settings on and read back' : 'nothing else to turn on'}${waiting ? `, except ${waiting}` : ''}. Branch protection and rulesets are off: GitHub Free cannot enforce them on a private repository, so Toolkit's local guards stand in.`
    : offFree || waiting ? `Done: on and read back, except ${[offFree, waiting].filter(Boolean).join(' and ')}.` : 'Done: on and read back.';
  const tasks = (outcome.controller || []).length;
  const filed = tasks ? ownerFormat.pointLines({ points: [{ label: 'Controller tasks', text: `${tasks} ${tasks === 1 ? 'fix' : 'fixes'} in this repository's CI ${tasks === 1 ? 'is' : 'are'} filed for your controller${Number.isSafeInteger(parent) ? ` under #${parent}` : ''}.` }] }) : [];
  return { done: true, lines: [...head, said, ...filed] };
}

// The protection and security settings a finish turned on, left unavailable or held, split the one way
// step 5 and the final table (toolkit-governance-summary.cjs finishRows) both read them. `free` is a
// plan with no rule GitHub can enforce here: every rule unavailable, none on or held.
function protectionFacts(finish) {
  // The finish's own outcome holds { name, step } entries where its record holds names: read the name
  // either way, so both callers split the same settings (the failure it prevents: step 5 never saw a
  // held setting the table showed as waiting).
  const names = list => (list || []).map(item => (typeof item === 'string' ? item : String(item?.name ?? '')));
  const on = names(finish?.on), unavailable = names(finish?.unavailable), held = names(finish?.held);
  const isRule = name => /protection|ruleset/.test(name);
  const isSecurity = name => /security/.test(name);
  const facts = { rulesOn: on.filter(isRule), rulesOff: unavailable.filter(isRule), rulesHeld: held.filter(isRule), securityOn: on.filter(isSecurity), securityHeld: held.filter(isSecurity) };
  return { ...facts, free: facts.rulesOff.length > 0 && !facts.rulesOn.length && !facts.rulesHeld.length };
}
const listed = items => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items[0] || '');

// Step 6 from the permissions read (toolkit-permissions.cjs permissionsState, the read the summary's
// row uses too): { done, lines }. `permissions` is { checked, missing, stale, app, repo, update (the
// one command) }, its counts covering the computer block and, where governance is on, this
// repository's block (`repo`, its own counts); `cloud` is a cloud session, which has no computer part;
// `shown` says the step was shown before, so a reply of done that did not read back says "Not done yet".
function permissionsLines(permissions, { cloud = false, shown = false } = {}) {
  const head = heading(STEP.permissions);
  const app = permissions?.app || 'this app';
  if (cloud) return { done: true, lines: [head, 'Done: a cloud session has no computer part to set.'] };
  if (!permissions?.checked) return { done: true, lines: [head, 'Done: they could not be checked on this computer; say toolkit permissions to see them.'] };
  const repo = permissions.repo || null;
  const places = repo ? 'on this computer and in this repository' : 'on this computer';
  const left = (permissions.missing || 0) + (permissions.stale || 0);
  if (!left) return { done: true, lines: [head, `Done: ${shown ? '' : 'already '}up to date for ${app} ${places}.`] };
  if (shown) return { done: false, lines: [head, `Not done yet: ${left} ${left === 1 ? 'line is' : 'lines are'} still missing or old.`, '', ownerFormat.nextLine('run the command above, then say done')] };
  const lines = count => `${count} ${count === 1 ? 'line' : 'lines'}`;
  // Where the lines go, each place named only when it has some.
  const here = repo ? (repo.missing || 0) + (repo.stale || 0) : 0;
  const there = left - here;
  const what = !repo ? `on this computer without asking each time: ${lines(left)} for ${app}`
    : `without asking each time: ${lines(there || here)} for ${app} ${there ? 'on this computer' : 'in this repository'}${there && here ? ` and ${lines(here)} in this repository` : ''}`;
  return { done: false, lines: [head, `Lets agents run Toolkit's own commands ${what}; your own lines stay.`,
    '```powershell', permissions.update, '```', '', ownerFormat.nextLine('run the command above in PowerShell, check the changes, press Enter, then say done')] };
}

// Step 7 from the governance App's read (toolkit-governance-app.cjs appState): { done, lines } while the
// App is not set up, or is set up but GitHub would refuse it (`blocked`); `command` is the one App setup
// command.
function appLines(app, { command, shown = false } = {}) {
  const head = heading(STEP.app);
  const found = part => app?.[part] === 'found';
  if (found('variable') && found('secret')) {
    const stopped = governanceApp.accessProblem(app.access);
    return stopped ? { done: false, blocked: true, lines: [head, ...githubSteps(stopped.problem, stopped.steps)] } : { done: true, lines: [] };
  }
  if (!app || app.variable === 'unverified' || app.secret === 'unverified') return { done: false, lines: [head, stoppedLine('GitHub could not be read just now, so the App was not checked', 'say done again in a moment')] };
  if (shown) {
    const missing = ['variable', 'secret'].filter(part => !found(part)).map(part => `its ${part}`);
    return { done: false, lines: [head, `Not done yet: the App's setup is not finished on GitHub (${missing.join(' and ')} not found).`, '', ownerFormat.nextLine('run the command above, then say done')] };
  }
  return { done: false, lines: [head, 'Lets the cloud workflows keep the parent issue and records in step from GitHub, with no computer on.',
    '```powershell', command, '```', '', ownerFormat.nextLine('run the command above in PowerShell, press Enter, click Create and Install on GitHub, then say done')] };
}

// A stop whose fix is the owner's own steps on GitHub's pages, in order.
function githubSteps(problem, steps) {
  return [stopped(problem), ...steps.map((step, index) => `${index + 1}. ${governanceApp.sentence(step)}`),
    '', ownerFormat.nextLine(`${steps.length === 1 ? 'do the step above' : 'do the steps above in order'} on GitHub, then say done`)];
}

// Why the App's permissions were not compared, and where to look; [] when they were.
const unreadAccessLines = app => (governanceApp.accessUnread(app?.access) || []).map(governanceApp.sentence);

// A first sweep GitHub refused because the App's installation lacks a permission (its run linked).
function refusedLines(app, run) {
  return githubSteps(`GitHub refused the first sweep's sign-in, because the App's installation has not accepted every permission Toolkit asks for${run?.url ? ` (${run.url})` : ''}`, governanceApp.refusedSteps(app?.access));
}

// Step 7 while the first sweep runs, and once a finished sweep left the parent undrawn (its run linked).
function sweepLines(parent, run = null) {
  if (!run) return [runningLine(`the first sweep is drawing parent issue #${parent}`)];
  const where = run.url ? ` (${run.url})` : '';
  return [stoppedLine(run.missing ? `no sweep run started in ${SWEEP_WAIT_MINUTES} minutes, so parent issue #${parent} was not drawn` : `the first sweep finished${run.conclusion ? ` (${run.conclusion})` : ''} without drawing parent issue #${parent}${where}`,
    run.missing ? 'say toolkit governance to start it again' : 'open that run, fix what its warning names, then say toolkit governance to start it again')];
}
// How long setup waits for the first sweep's run to be listed before it starts another, and how long
// one wait on a running step lasts (toolkit-governance.cjs setup --wait).
const SWEEP_WAIT_MINUTES = 15;

// A step that is still running (INT-TK421-1482): the owner is told Toolkit waits by itself, never to say
// the command again. The agent starts the one bounded wait its Agents line names.
function runningLine(what) { return `Running: ${String(what).replace(/\.$/, '')}. Toolkit waits for it, up to ${SWEEP_WAIT_MINUTES} minutes, and carries on.`; }

// The parent's first catalogue from the tasks step 5 filed, in the programme's own shape: each task once
// (two weaknesses can share one task). None has a queue number: the first controller gives each one.
function parentOutcomes(tasks, parent) {
  const { newOutcome } = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
  return [...new Set((tasks || []).map(task => task.issue))].map(issue => newOutcome({ issue, parent }));
}

// The mark of the status block on a parent page (its digest), or null when the page has none.
function drawnBlock(body) { return /<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN STATE [^>]*sha256=([0-9a-f]{12}) -->/.exec(String(body || ''))?.[1] || null; }

// Whether a page whose status block did not change is up to date all the same, once this setup's sweep
// finished with success: it shows no newer parent revision than the stored record (`stored`, programme.cjs
// ownerParentHolder), no open finding says the sweep held the page (damaged markers, a held layout or its size),
// and it lists every task setup filed (`tasks`). The sweep keeps its other holds (a page a newer Toolkit
// drew, archive moves that wait) in its run report only, and a held page leaves setup's new tasks out.
function pageSettled(body, parent, stored, tasks = []) {
  const shown = require('../../skills/github-program-reconciler/scripts/programme-state.cjs').shownRevisions(body).parent;
  return Boolean(shown && stored && shown.issue === parent && shown.revision <= stored.revision && stored.page_held === false
    && (tasks || []).every(task => shown.children.has(task.issue)));
}

// Why a programme command stopped: [why, fix], from its code and error text, where `again` is what the
// owner says to run it again (say toolkit governance). Only what can pass on its own later says to try
// again. The text is never shown, since it can name the evidence store or a folder on this computer:
// only a refused record's failing check is, and only when it is made of plain words and numbers.
// Setup's step 7 and the DONE WHEN conversion say their stops with it.
const LATER = Object.freeze({
  PASS_RUNNING: 'another programme pass is running on this computer',
  STATE_CONFLICT: 'another run changed it at the same time',
  STATE_READBACK_MISMATCH: 'GitHub did not show it back as written',
  GH_FAILED: 'a GitHub request failed',
});
const ACCESS = Object.freeze({
  GH_AUTH: ['GitHub did not accept the sign-in on this computer', 'sign in to GitHub\'s command line tool again'],
  STATE_STORE_UNVERIFIED: ['the evidence store could not be used from this computer', 'check that the store is private and that this account can write to it'],
  GOVERNANCE_NOT_READY: ['a part of the governance setup is missing', 'start a new chat in this repository, do the step Toolkit names there'],
  STORE_NOT_PRIVATE: ['the evidence store is not private', 'make the store private again'],
  STORE_ARCHIVED: ['the evidence store is archived, so GitHub keeps it read-only', 'unarchive the store on GitHub (its Settings page, at the bottom)'],
  STORE_MISSING: ['the evidence store or its branch was not found, or this account cannot see it', 'check on GitHub that the store named in the programme file exists and that this account can write to it'],
  STORE_BRANCH_RULE: ['a branch rule on the evidence store refuses direct writes', 'let this account write to the store\'s branch directly (the store\'s Settings, then Rules or Branches)'],
  STORE_WRITE_REFUSED: ['GitHub refused this account\'s write to the evidence store', 'check that this account can write to the store'],
});
function commandStopped({ code = null, message = '' } = {}, again, { unanswered = 'the programme command gave no answer' } = {}) {
  const known = typeof code === 'string' && /^[A-Z][A-Z_]{2,40}$/.test(code) ? code : null;
  const coded = why => `${why}${known ? ` (${known})` : ''}`;
  if (!known) return [unanswered, `${again} again in a moment`];
  if (Object.hasOwn(LATER, known)) return [coded(LATER[known]), `${again} again in a moment`];
  if (Object.hasOwn(ACCESS, known)) return [coded(ACCESS[known][0]), `${ACCESS[known][1]}, then ${again}`];
  const check = known === 'STATE_INVALID' ? failingCheck(message) : null;
  const why = known !== 'STATE_INVALID' ? 'Toolkit refused it' : `Toolkit's own check refused the record${check ? `, because ${check}` : ''}`;
  return [coded(why), `say setup toolkit to update Toolkit, then ${again}; if it stops here again, report this line as a Toolkit fault, since trying again will not help`];
}

// Whether commandStopped has its own words for this code (a retry that can pass, or the owner's access).
const knownStop = code => Object.hasOwn(LATER, code) || Object.hasOwn(ACCESS, code);

// Step 7 stopped at the parent's programme state: [the failing thing, the fix].
function parentStopped(action, answer = {}) {
  if (action === 'read' && (!answer.code || answer.code === 'GH_FAILED')) return ['GitHub could not be read just now, so the parent state was not checked', 'say toolkit governance again in a moment'];
  const [why, fix] = commandStopped(answer, 'say toolkit governance');
  return [`the parent's programme state could not be ${action === 'read' ? 'read' : 'written'}: ${why}`, fix];
}

// The failing check of a refused record, with its list positions said as tasks, or null.
function failingCheck(message) {
  const found = /The (?:parent|child) state document(?: for #\d+)? is invalid: (.{1,200}?)\. If a newer Toolkit wrote it/.exec(String(message || ''))?.[1];
  if (!found || !/^[A-Za-z0-9 ,:;#'()_.[\]-]+$/.test(found)) return null;
  return found.replace(/^outcomes\[(\d+)\](\.?)/, (_, at, field) => `task ${Number(at) + 1} in its list${field ? ': ' : ''}`).replace(/^outcome (\d+): /, 'task #$1: ');
}

// Step 7's done line, once the first sweep drew the parent page.
function drawnLine(parent) { return `Done: the App is set up and the first sweep drew parent issue #${parent}.`; }

// The done line of a card step, from the answer it took.
function doneLine(step, answer, facts = {}) {
  if (step.key === 'governance') return 'Done: yes. It turns on when the setup pull request merges in step 4.';
  if (step.key === 'store') return `Done: ${answer.created ? 'Toolkit created ' : ''}${answer.store || facts.store?.repository}${answer.created ? '. It' : ''} is private and this computer can write to it.`;
  if (step.key === 'auto-merge') return `Done: ${answer.value}. It applies when the setup pull request merges.`;
  throw new Error(`Step ${step.number} has no done line.`);
}

// A step that stopped: the one failing thing, then, last and bold, the one fix.
const stopped = thing => `Stopped: ${String(thing).replace(/\.$/, '')}.`;
function stoppedLine(thing, fix) { return [stopped(thing), '', ownerFormat.nextLine(fix)].join('\n'); }

// What binds an answer to the step it answers: the repository, the step and the exact text shown.
// An answer to a step that was shown differently, or to another step, never applies.
function stepReference(repositoryId, step, lines) {
  const digest = crypto.createHash('sha256').update(JSON.stringify(['journey', String(repositoryId || ''), step.key, lines])).digest('hex');
  return require('./toolkit-question-bank.cjs').bankReferenceFromIdentity(digest);
}

// ---- the answers kept on this computer ----------------------------------------------------------

const RECORDS_BASENAME = 'governance-journey.v1.json';
const RECORDS_SCHEMA = 'toolkit.governance-journey.v1';
const MAX_RECORDS = 32;
const VALUES = Object.freeze({ governance: ['yes'], task_auto_merge: ['on', 'off'], protection: ['done'] });
const SHOWN = Object.freeze(['permissions', 'permissions-done', 'app']);

// One record per repository id: { governance: 'yes', store: { repository, named, created }, task_auto_merge,
// merged (the setup pull request's merge commit, read back), protection ('done' once step 5 read back),
// tasks (the controller's CI tasks step 5 filed: { issue }), shown (step 6, step 6's done line and step 7, each shown once),
// old_block (the status block on the parent page before step 7's first sweep, 'none' without one, 'unread' when the
// page could not be read), old_run (GitHub's time of the newest sweep run before the one step 7 started),
// sweep_started (when step 7 started the first sweep, an ISO time), at }. The record is forgotten once
// the parent reads back drawn, when governance is turned off, and when it reads off after the merge. Never a token, a path outside user state, or any text GitHub returned. An unreadable or
// damaged file reads as no answers, so the steps are asked again rather than guessed.
class JourneyRecords {
  #file; #now;

  constructor({ registryOptions = {}, now = () => new Date() } = {}) {
    this.#file = path.join(userStateDirectory(registryOptions), RECORDS_BASENAME);
    this.#now = now;
  }

  #read() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.#file, 'utf8'));
      if (parsed && parsed.schema === RECORDS_SCHEMA && parsed.repositories && typeof parsed.repositories === 'object' && !Array.isArray(parsed.repositories)) return parsed;
    } catch { /* none yet, or unreadable */ }
    return { schema: RECORDS_SCHEMA, repositories: {} };
  }

  #write(data) {
    const entries = Object.entries(data.repositories).sort((a, b) => String(b[1].at).localeCompare(String(a[1].at))).slice(0, MAX_RECORDS);
    const text = `${JSON.stringify({ schema: RECORDS_SCHEMA, repositories: Object.fromEntries(entries) }, null, 2)}\n`;
    fs.mkdirSync(path.dirname(this.#file), { recursive: true });
    const temp = `${this.#file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try { fs.writeFileSync(temp, text, { mode: 0o600 }); fs.renameSync(temp, this.#file); } finally { fs.rmSync(temp, { force: true }); }
  }

  // The answers kept for this repository, checked field by field; anything malformed is left out.
  answers(repositoryId) {
    if (typeof repositoryId !== 'string' || !repositoryId) return {};
    const entry = this.#read().repositories[repositoryId];
    if (!entry || typeof entry !== 'object') return {};
    const out = {};
    if (VALUES.governance.includes(entry.governance)) out.governance = entry.governance;
    if (entry.store && typeof entry.store === 'object' && STORE_NAME.test(String(entry.store.repository))) out.store = { repository: entry.store.repository, named: entry.store.named === true, created: entry.store.created === true };
    if (VALUES.task_auto_merge.includes(entry.task_auto_merge)) out.task_auto_merge = entry.task_auto_merge;
    if (/^[0-9a-f]{40}$/.test(String(entry.merged || ''))) out.merged = entry.merged;
    if (VALUES.protection.includes(entry.protection)) out.protection = entry.protection;
    if (Array.isArray(entry.shown)) out.shown = SHOWN.filter(step => entry.shown.includes(step));
    if (Array.isArray(entry.tasks)) out.tasks = entry.tasks.filter(task => task && Number.isSafeInteger(task.issue) && task.issue > 0).slice(0, 50).map(task => ({ issue: task.issue }));
    if (/^(?:[0-9a-f]{12}|none|unread)$/.test(String(entry.old_block || ''))) out.old_block = entry.old_block;
    for (const time of ['old_run', 'sweep_started']) if (typeof entry[time] === 'string' && Number.isFinite(Date.parse(entry[time]))) out[time] = entry[time];
    return out;
  }

  // Keeps one more answer: { governance } | { store } | { task_auto_merge }.
  keep(repositoryId, change) {
    if (typeof repositoryId !== 'string' || !repositoryId) return false;
    const data = this.#read();
    data.repositories[repositoryId] = { ...this.answers(repositoryId), ...change, at: this.#now().toISOString() };
    this.#write(data);
    return true;
  }

  // This record's clock: the time now as an ISO string, and how long ago an ISO time was (Infinity when unreadable).
  stamp() { return this.#now().toISOString(); }
  since(iso) { const at = Date.parse(iso || ''); return Number.isFinite(at) ? this.#now().getTime() - at : Infinity; }

  // Whether a setup run kept an answer for this repository within the last `windowMs`: the session-start
  // background finish leaves the repository to that run, which runs the finish itself at step 5.
  active(repositoryId, windowMs) {
    if (typeof repositoryId !== 'string' || !repositoryId) return false;
    const entry = this.#read().repositories[repositoryId];
    const at = Date.parse(entry?.at || '');
    return Number.isFinite(at) && this.#now().getTime() - at < windowMs && this.answers(repositoryId).governance === 'yes';
  }

  // Forgets this repository's answers (governance stays off, or the owner said no).
  forget(repositoryId) {
    const data = this.#read();
    if (!Object.hasOwn(data.repositories, repositoryId)) return;
    delete data.repositories[repositoryId];
    this.#write(data);
  }
}

// ---- the journey --------------------------------------------------------------------------------

// Which step is current, from the answers kept and what this run read. `facts`: { agreed (the owner
// said yes to the session-start question in this run), storeAsked (step 2 applies: this turn-on needs
// a store, where no prepared programme file names one) }. Steps 1 to 3 are done once
// answered; after them comes step 4, the setup pull request (read back by its own owner).
function currentStep(answers, { agreed = false, storeAsked = true } = {}) {
  if (answers.governance !== 'yes' && !agreed) return STEP.governance;
  if (storeAsked && !answers.store) return STEP.store;
  if (!answers.task_auto_merge) return STEP['auto-merge'];
  return STEP['pull-request'];
}

// ---- owner text ---------------------------------------------------------------------------------

// What owner-facing lines must never carry: text meant for the agent, a gh command, a file list, a
// second table, or a line of prose over two sentences (INT-TK421-1481: short bold-labelled bullets,
// never large text blocks). Returns the problems found ([] when clean). The steps' tests run every
// output through it.
function ownerTextProblems(text) {
  const all = String(text).split(/\r?\n/);
  // The one Agents line ends what the owner reads.
  const end = all.findIndex(line => /^Agents:/.test(line));
  const lines = end === -1 ? all : all.slice(0, end);
  const problems = [];
  for (const line of lines) {
    if (/\bthe owner\b|^Show |\bAgents:|for you alone/i.test(line)) problems.push(`agent text: ${line}`);
    if (/(?:^|[\s`(])gh\s+(?:api|pr|repo|secret|variable|issue|auth)\b/.test(line)) problems.push(`gh command: ${line}`);
    if (/It holds: |(?:\.github\/[^\s,]+,\s*){2,}/.test(line)) problems.push(`file list: ${line}`);
  }
  for (const line of ownerFormat.longLines(lines.join('\n'))) problems.push(`long text: ${line}`);
  const tables = lines.filter(line => /^\|\s*#\s*\|\s*What\s*\|/.test(line)).length;
  if (tables > 1) problems.push(`${tables} tables`);
  return problems;
}

module.exports = Object.freeze({
  STEPS, STEP, TOTAL, STORE_NAME, AnswerError, JourneyRecords, RECORDS_BASENAME,
  SWEEP_WAIT_MINUTES, appLines, cardLines, cardParts, choices, commandStopped, currentStep, knownStop, doneLine, drawnBlock, drawnLine, heading, mergedLines, parentOutcomes, parentStopped, permissionsLines, ownerTextProblems, pageSettled, parseStep, pickOf, protectionFacts, protectionLines, pullRequestLines, refusedLines, runningLine, stepReference, stoppedLine, sweepLines, unreadAccessLines,
});
