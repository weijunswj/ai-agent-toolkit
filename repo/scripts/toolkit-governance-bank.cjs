'use strict';

// What `toolkit governance` (also `setup governance` and `refresh governance`) reads about one
// repository, and how the owner's reply to it is taken. The setup steps
// (toolkit-governance-journey.cjs) and the governance summary (toolkit-governance-summary.cjs) show it;
// this module keeps the parts both reuse: the rows Toolkit reads (governanceBankSpecs, whose reference
// binds a reply to what was shown) and the one-use reply tickets.
//
// Only the owner answers (owner decision of 28 Oct: the agent reads what the user means, Toolkit only
// checks it is the user's own reply):
//   1. Showing the questions or the summary notes, in Toolkit's private user state, that this run of
//      this session was shown <reference> for this repository (BankTickets.shown).
//   2. The UserPromptSubmit hook gives the owner's next own message in that run a one-use ticket bound
//      to the session, the run, the repository and the reference (BankTickets.issue); the PostToolUse
//      hook does the same for their tap on a question card the app chose to show. A launched session,
//      a relayed or scheduled prompt, a repeated Projects delivery or a reply after another session
//      started in the repository gets none.
//   3. The agent sends the reply it read with that ticket: `toolkit-governance.cjs setup --answers
//      "<reference>: 1A" --ticket <ticket>`. The command spends the ticket (BankTickets.take)
//      and writes or prepares nothing without it. The tool gate lets only that exact command through.
//      In Claude Code the ticket also points at the message it came from: the app's own record of who sent
//      a message is written only after the hook, so it is read when the ticket is spent or the next message
//      comes (toolkit-message-sender.cjs). A message the owner did not send spends nothing: the
//      question goes back to waiting for them.
//   4. The questions are shown once. A reply that cannot be used gets a short line, and an answer that
//      was used gets what it did; either way the command notes the same questions again for the run
//      (BankTickets.rearm), so the owner's next own reply gets a new one-use ticket the same way.
// A pull request it prepares still decides nothing until the owner merges it.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const governance = require('./toolkit-governance-state.cjs');
const bank = require('./toolkit-question-bank.cjs');
const { managedScript } = require('./toolkit-user-state.cjs');
const { notOwner, refusal, sayOnce } = require('./toolkit-message-sender.cjs');
const { UnheardReply } = require('./toolkit-governance-unheard.cjs');
const { OwnerWords, REMOVE_QUESTION } = require('./toolkit-governance-words.cjs');
const quotedPath = at => { try { return require('./toolkit-printed-path.cjs').quotedPath(at); } catch { return `"${at}"`; } };

const BANK_HOST = 'governance';
// What a yes to Turn on also covers: the settings Toolkit adds on its own after the merge
// (toolkit-governance-finish.cjs), and what the personal data check its pull request adds lets through.
const AFTER_MERGE = `After the merge, Toolkit also turns on, without asking again: ${require('./toolkit-governance-finish.cjs').WHAT}. Where the pull request adds the personal data check, that check lets images and fonts through without reading them and names each one; any other file it cannot read fails until its path is listed.`;
const TICKETS_BASENAME = 'governance-bank-tickets.v1.json';
const TICKETS_SCHEMA = 'toolkit.governance-bank-tickets.v1';
const MAX_AGE_MS = 30 * 60 * 1000;
// A note or ticket too old to use is kept this long, only so a late reply is told why it did not count.
const LATE_MS = 24 * 60 * 60 * 1000;
const MAX_SESSIONS = 32;
const TICKET = /^[0-9a-f]{32}$/;
const SENDER_REFUSED = 'BANK_TICKET_SENDER_REFUSED';
const EPOCH = /^[0-9a-f]{32}$/;
const OWN_SCRIPT = path.join(__dirname, 'toolkit-governance.cjs');
// The script the agent is told to run: the managed checkout's when there is one, else this copy's.
const script = () => managedScript('toolkit-governance.cjs');
const BOUND = 'Bound in the merged programme file';
const SET_IN = 'Set in the programme file';
// The evidence store's other choice: the controller sets up a new store with the owner. No command moves
// a store yet, so nothing is promised to move, and no answer moves anything.
const STORE_MOVE = 'Change location: say change store, and the controller sets up the new store with you; nothing moves on this answer';
const GOVERNANCE_REF = '1.1';
const APP_NAMES_ON_GITHUB = (({ variable, secret }) => `the ${variable} variable and the ${secret} secret`)(require('./toolkit-governance-app.cjs').APP);

// The app each permission row belongs to; every app keeps its own permission lines.
const APP_NAMES = Object.freeze({ claude: 'Claude Code', codex: 'Codex' });

const STATE_LABEL = Object.freeze({ ENABLED: 'On', DISABLED: 'Off', UNDECIDED: 'Not decided' });

// ---- the rows -----------------------------------------------------------------------------------

// `change` says how the owner changes or stops something already set; it follows the text. A status
// row says what the answer does by default, so its words are bound (`bound_text`): an answer to a bank
// whose status rows changed since it was shown is refused, never applied to defaults the owner did not see.
// A row with no text says only its current value. `bound` marks a row the merged programme file binds.
function statusRow({ id, section, title, current, text = '', change = '', bound = '' }) {
  if (change) text = `${text}. ${change}`;
  return {
    ...(bound ? { bound } : {}),
    id, key: id, section, title, whatThisControls: title, report_only: true, bound_text: text ? `${current}. ${text}` : current,
    currentState: { effectiveBehavior: current, verification: 'state-derived' },
    recommendation: null, choices: [], recommended_text: text, afterApplying: '',
    availability: { status: 'available', condition: 'Shown for information.' },
    description: title, current, current_short: current,
    recommended: '', recommended_outcome: text, recommendation_reason: 'Nothing to answer.',
  };
}

// The rows for one repository. `state` is the governance state, `task` the merged switch ('after-gates',
// 'off' or 'unset'), `merged` the merged binding (or null), `permissions` { missing, checked }, and
// `adoption` what turning governance on would make in a repository that is not prepared yet
// (toolkit-governance-adopt.cjs adoptionPlan; null when it is prepared or already on), `train` the
// merged merge trains switch ('on' or 'off'), `mergedRead` the one read `merged` and `train` come
// from (toolkit-governance-state.cjs mergedBindingRead: { fresh, refresh_error }, or null; a stale
// one is said on the bound line), `app` the governance App's variable and secret on GitHub
// (toolkit-governance-app.cjs presence; null when not read), and `copies` the instruction copies the
// cleanup route would remove ({ files, held?, step?, refused? }: `held` is why the pinned sweep copies
// hold the cleanup and `step` what clears it, `refused` why the programme file stops it; null when not
// read).
//
// These rows are what Toolkit read, as data: the reference that binds a reply to what was shown is
// built from them. Neither shows them as a table.
function governanceBankSpecs({ state, task = 'unset', train = 'off', merged = null, mergedRead = null, permissions = { checked: false, missing: 0 }, adoption = null, app = null, copies = null, storeCheck = null }) {
  // Only a state read from the merged binding has words here; any other (GitHub could not be read)
  // gets the CLI's line to type it again, never a bank.
  if (!Object.hasOwn(STATE_LABEL, String(state.state))) throw new Error(`The governance bank cannot show the state ${state.state}.`);
  const section = `Governance for ${state.repository || path.basename(state.root || '') || 'this repository'}`;
  const decided = state.state === 'ENABLED' || state.state === 'DISABLED';
  const governed = state.state === 'ENABLED';
  const appSet = app && app.variable === 'found' && app.secret === 'found';
  const appStop = `To stop using it, delete ${APP_NAMES_ON_GITHUB} under Settings, Secrets and variables, Actions on GitHub; governance works without it`;
  const specs = [];
  if (decided) {
    // The App's removal steps wait in this row's explain text, so its status line stays short.
    specs.push({ ...(appSet ? { explain_more: [`**Governance App:** ${appStop}.`] } : {}), ...bank.resolvedQuestion({
      id: 'governance', key: 'governance', section, title: 'GitHub governance',
      whatThisControls: 'Whether Toolkit runs GitHub governance here: programme issues, decision records and an evidence store.',
      current: STATE_LABEL[state.state],
      currentChoice: governed ? 'on' : 'off',
      recommendation: { value: 'keep', outcome: 'Governance stays as merged.', reason: 'Nothing needs to change.' },
      choices: [
        bank.wizardChoice('keep', 'Keep current', 'Governance stays as merged.'),
        bank.wizardChoice('on', 'Turn on', `Toolkit prepares one pull request that turns governance on. It applies only after you merge it. ${AFTER_MERGE}`),
        bank.wizardChoice('off', 'Turn off', 'Toolkit prepares one pull request that turns governance off. It applies only after you merge it. The evidence store, parent issue and required checks stay as they are, but governance stops using them.'),
      ],
    }) });
  } else {
    // Not decided yet: the turn-on card asked, so any answer here turns governance on; the reply line
    // says once how to keep it off (no store).
    specs.push({ ...statusRow({ id: 'governance', section, title: 'GitHub governance', current: STATE_LABEL[state.state],
      text: 'Your answer turns it on: Toolkit prepares one pull request, and it applies only after you merge it' }), turns_on: true });
  }
  // Task auto-merge is On only while governance is On, or in the same answer that turns it on.
  const on = task === 'after-gates';
  const turnsOn = !decided;
  specs.push(bank.resolvedQuestion({
    id: 'task-auto-merge', key: 'taskAutoMerge', section, title: 'Task auto-merge with merge train',
    whatThisControls: 'Whether finished task pull requests merge once their review, checks and testing pass, several at a time in one merge train, and patch or minor Dependabot updates merge once their checks pass. It applies only while governance is on.',
    current: governed ? `${on ? 'On' : 'Off'}${merged && train !== 'on' ? ', merge trains off' : ''}` : 'Off (needs governance)',
    currentChoice: governed ? (on ? 'on' : 'off') : '',
    recommendation: { value: 'keep', outcome: 'Task auto-merge stays as it is.', reason: 'Nothing needs to change.' },
    choices: governed ? [
      bank.wizardChoice('keep', 'Keep current', 'Task auto-merge stays as it is.'),
      bank.wizardChoice('on', 'On', 'Finished task pull requests merge once their gates pass.'),
      bank.wizardChoice('off', 'Off', 'Every pull request waits for your typed merge.'),
    ] : [
      bank.wizardChoice('keep', 'Keep current', turnsOn ? 'Task auto-merge starts off: every pull request waits for your typed merge.' : 'Task auto-merge stays off.'),
      bank.wizardChoice('on', turnsOn ? 'On' : 'On (needs governance on)', turnsOn ? 'The turn-on pull request sets it on: finished task pull requests merge once their gates pass.' : 'Only together with turning governance on in the same answer; the same pull request sets it.'),
    ],
  }));
  if (adoption && adoption.blocked) {
    // The search's own reason is for the logs, not the owner: an answer makes nothing until it works.
    specs.push(statusRow({ id: 'setup-pieces', section, title: 'Store and parent issue', current: 'Not checked yet', text: 'GitHub could not be read just now, so Toolkit asks about them once it can, and an answer now makes nothing. Type toolkit governance again in a moment' }));
  } else if (adoption) {
    // The store is this repository's own private TRANSPORT-<name>, found or created; another one only
    // when the owner names it, and no store keeps governance off.
    specs.push(statusRow({ id: 'evidence-store', section, title: 'Evidence store', current: adoption.store_name,
      text: adoption.found_store ? `Found: your private GitHub repository ${adoption.found_store}, used for programme records and evidence` : `None yet: Toolkit creates the private GitHub repository ${adoption.store.repository} when governance turns on, for programme records and evidence`,
      change: 'To use another private repository of yours, add store=<owner/name> to your reply' }));
    specs.push(statusRow({ id: 'parent-issue', section, title: 'Parent issue', current: adoption.parent.create ? 'None yet' : `#${adoption.parent.issue}`, text: adoption.parent.create ? 'Toolkit opens one when governance turns on' : 'Reused when governance turns on' }));
    // The turn-on adds Toolkit's own checks (plain-text, personal-data) to these itself (withOwnChecks).
    specs.push(statusRow({ id: 'required-checks', section, title: 'Required checks', current: adoption.checks.length ? adoption.checks.join(', ') : 'None yet', text: adoption.checks.length ? 'Taken from what the default branch already enforces; the turn-on adds Toolkit\'s own checks' : 'The turn-on requires Toolkit\'s own checks' }));
    // Said before the answer, so turning on never stops afterwards to ask about it.
    if (adoption.visibility === 'public') specs.push(statusRow({ id: 'visibility', section, title: 'Repository visibility', current: 'Public', text: 'The programme file names your private evidence store (its name only, never its contents) and the parent issue is public. The store stays private' }));
  }
  if (governed && merged) {
    const parents = merged.parents || [];
    const checks = merged.required_checks;
    // The bank's own read of the store, else its last background check (toolkit-governance-parts.cjs):
    // one that cannot be used is not ready; none, or one GitHub could not read, keeps the row as the
    // programme file sets it.
    const parts = require('./toolkit-governance-parts.cjs');
    const broken = parts.STORE_WHY[storeCheck?.state];
    specs.push({ ...statusRow({ id: 'evidence-store', section, title: 'Evidence store', current: merged.store.repository,
      text: broken ? `${SET_IN}, but at the last check it ${broken}, so programme records and evidence cannot be saved` : SET_IN, bound: `evidence store ${merged.store.repository}` }),
    required: broken ? { ready: false, step: parts.STORE_STEP[storeCheck.state] } : { ready: true }, other: STORE_MOVE });
    if (parents.length) specs.push(statusRow({ id: 'parent-issue', section, title: 'Parent issue', current: parents.map(parent => `#${parent.issue}`).join(', '), text: BOUND,
      bound: `${parents.length === 1 ? 'parent' : 'parents'} ${parents.map(parent => `#${parent.issue}`).join(', ')}` }));
    specs.push(statusRow({ id: 'required-checks', section, title: 'Required checks', current: checks.length ? checks.join(', ') : 'none listed', text: BOUND,
      bound: checks.length ? `${checks.length === 1 ? 'required check' : 'required checks'} ${checks.join(', ')}` : 'no required checks' }));
  } else if (governed) {
    // The store row stays in the table, unknown, so the top line counts it.
    specs.push({ ...statusRow({ id: 'evidence-store', section, title: 'Evidence store', current: 'Not read', text: 'The programme file that holds it could not be read just now' }), required: { ready: null } });
    specs.push(statusRow({ id: 'programme-file', section, title: 'Programme file', current: 'Could not be read',
      text: `This computer could not read the merged .github/toolkit-programme.json just now${mergedRead?.refresh_error ? ` (${mergedRead.refresh_error})` : ''}, so what it sets is not shown. Type toolkit governance again in a moment` }));
  }
  // A failed read of GitHub keeps the merged values and marks them stale; the bound line says so.
  if (mergedRead && !mergedRead.fresh) for (const spec of specs) if (spec.bound) spec.stale = mergedRead.refresh_error || 'no fresh read';
  // The governance App: the owner runs its setup command; Toolkit never makes the App or saves its key.
  // While governance is on, or turns on with this answer, the result gives that command by default.
  // Its removal steps are in the governance row's explain text where there is one.
  // GitHub that could not be read leaves the App unknown, never missing (presence says unverified).
  const appStopped = appSet ? require('./toolkit-governance-app.cjs').accessProblem(app.access) : null;
  const appUnknown = app && !appSet && (app.variable === 'unverified' || app.secret === 'unverified');
  const appPart = app && !appSet && !appUnknown && (app.variable === 'found' || app.secret === 'found');
  const appNone = app && app.variable === 'missing' && app.secret === 'missing';
  if (appSet || appPart) {
    specs.push({ ...statusRow({ id: 'governance-app', section, title: 'Governance App', current: appStopped ? `Set up, but ${appStopped.problem}` : appSet ? 'Set up' : 'Partly set up',
      text: !appSet ? 'the governance check shows how to finish or replace it' : decided ? `Say "explain ${GOVERNANCE_REF}" for how to stop using it` : appStop }),
    required: appStopped ? { ready: false, step: `on GitHub, ${appStopped.steps.join('; then ')}` } : appSet ? { ready: true } : { ready: false, step: 'finish it as the governance check shows' } });
  } else if (governed && (appUnknown || !app)) {
    specs.push({ ...statusRow({ id: 'governance-app', section, title: 'Governance App', current: app ? `GitHub could not be read (${app.reason || 'no answer'})` : 'Not checked',
      text: 'Toolkit checks it again next time; nothing is set up from this answer' }), required: { ready: null } });
  } else if (state.state === 'DISABLED') {
    // Turning governance back on gives the same one line as a first turn-on; staying off gives none.
    specs.push({ ...statusRow({ id: 'governance-app', section, title: 'Governance App', current: app && app.variable === 'missing' && app.secret === 'missing' ? 'Not set up' : 'Not checked',
      text: 'Nothing is made while governance is off. If your answer turns it back on, Toolkit then gives you one line to paste into PowerShell (it refuses to run under an agent, so the App\'s private key never passes through one): press Enter when it asks, then click Create and Install on GitHub' }), app_setup: true });
  } else {
    specs.push({ ...statusRow({ id: 'governance-app', section, title: 'Governance App', current: app && app.variable === 'missing' && app.secret === 'missing' ? 'Not set up' : 'Not checked',
      text: 'After your answer, Toolkit gives you one line to paste into PowerShell (it refuses to run under an agent, so the App\'s private key never passes through one): press Enter when it asks, then click Create and Install on GitHub. Governance works without it, but its jobs on GitHub need it to open pull requests' }), app_setup: true,
    required: appNone ? { ready: false, step: 'paste the one line Toolkit gives after your answer' } : { ready: null } });
  }
  // The instruction copies older setups left: removed by default with any answer that keeps governance
  // on (toolkit-governance-cleanup.cjs), in the working tree; the owner commits them and merges one PR.
  const left = copies ? `${copies.files} ${copies.files === 1 ? 'file' : 'files'} left` : '';
  if (governed && copies && copies.files > 0 && copies.held) {
    specs.push(statusRow({ id: 'instruction-copies', section, title: 'Toolkit instruction copies', current: `${left}, cleanup held`, text: `Not removed yet: ${copies.held}. ${copies.step}` }));
  } else if (governed && copies && copies.files > 0 && copies.refused) {
    specs.push(statusRow({ id: 'instruction-copies', section, title: 'Toolkit instruction copies', current: `${left}, cleanup cannot run`, text: `Not removed yet: ${copies.refused}` }));
  } else if (governed && copies && copies.files > 0) {
    specs.push({ ...statusRow({ id: 'instruction-copies', section, title: 'Toolkit instruction copies', current: `${left} (Toolkit default: clean up)`,
      text: 'Older setups copied the governed rules, playbooks and shims here, and sometimes CI workflow copies Toolkit has since retired; the installed Toolkit now gives sessions these rules. Your answer removes them in the working tree, keeping everything of yours, and sets min_toolkit in the programme file; you commit them and merge the one pull request. An answer that turns governance off keeps them' }), copies_clean: true });
  }
  const appName = APP_NAMES[permissions.host] || 'this app';
  const missing = permissions.checked ? permissions.missing : null;
  const stale = permissions.checked ? permissions.stale || 0 : 0;
  const outdated = missing !== null && (missing > 0 || stale > 0);
  // Other lines (not Toolkit's) are counted and reviewed here but never block ready: each stays unless
  // the owner names it in the review.
  const other = permissions.checked && Number.isInteger(permissions.other) && permissions.other > 0 ? permissions.other : 0;
  const otherText = other ? `. Other lines: ${other} to review` : '';
  specs.push({ ...statusRow({ id: 'permission-blocks', section, title: `Toolkit permissions (${appName})`,
    current: missing === null ? 'Not checked' : `Toolkit lines: ${outdated ? [missing ? `${missing} missing` : '', stale ? `${stale} old` : ''].filter(Boolean).join(', ') : 'up to date'}${otherText}`,
    text: outdated ? `After your answer, Toolkit lists every permission line and gives you one command to run yourself that brings ${appName}'s Toolkit permission lines up to date; it shows what changes, backs the files up and waits for you to press Enter${other ? '. Other lines stay unless you pick them from the list' : ''}`
      : missing === null ? 'They could not be checked here; setup toolkit checks them'
        : other ? 'Say review permissions to see them; nothing changes unless you pick lines' : '' }), permissions_update: outdated,
    other: outdated ? 'Leave: do not run the command' : '', required: missing === null ? { ready: null } : outdated ? { ready: false, step: 'run the one command Toolkit gives after your answer' } : { ready: true } });
  return bank.withPresentationMetadata(specs, BANK_HOST);
}

function bankReference(specs) { return specs[0]?.presentation.bank_reference || ''; }

// What the agent is told after every output that follows an answer: the owner sees Toolkit's own lines
// as printed and nothing else, so the questions are never shown again in reply to an answer.
// A command above is the owner's to run (permissions, the governance App), in Toolkit's own code block
// so the app shows it as typed; it is shown, never run.
const agentsAfterAnswer = () => 'Agents: this line is for you alone. Show the owner the lines above exactly as printed, code blocks from Toolkit included, leaving out this line, then stop. Add nothing, add no code block of your own, and never run a command above yourself. If their next own message comes back with a Toolkit ticket, send it as that ticket says.';

// After the answer that prepared the setup pull request: the agent carries the setup through in the
// same turn. The merge goes through Toolkit's merge hold, so the owner's own approval (its merge card,
// or their typed merge line) is what lands it; the finish then sets up what needs the merged files, and
// the summary gives the owner's two commands and the table. Checks still running are waited for, never
// asked about: an agent that found them running asked its own merge question (28 November 2026).
const agentsAfterTurnOn = number => `Agents: this line is for you alone. Show the owner the lines above exactly as printed, leaving out this line. Then, in this same turn: wait for the checks of pull request #${number} in one wait, in the background where your app has one (gh pr checks ${number} --watch --interval 30), and ask the owner nothing meanwhile. When they pass, merge it with gh pr merge ${number} --merge and do what Toolkit's merge hold says: the owner approves the merge there, never you. After it has merged, run node ${quotedPath(script())} setup and show its output as printed: it reads the merge back and runs step 5. Only if a check fails, the merge is refused for a reason other than Toolkit's merge card, or the owner does not approve, tell them in one line and stop. Never merge any other way, and never run a command shown to the owner.`;

// After the turn-off pull request was opened (toolkit-governance-turnoff.cjs): its checks, its merge
// through the merge hold, then the App step.
const agentsAfterTurnOff = number => `Agents: this line is for you alone. Show the owner the lines above exactly as printed, leaving out this line. Then, in this same turn: wait for the checks of pull request #${number} in one wait, in the background where your app has one (gh pr checks ${number} --watch --interval 30), and ask the owner nothing meanwhile. When they pass, or gh reports no checks (Toolkit's own workflows were its only ones, and the pull request deletes them), merge it with gh pr merge ${number} --merge and do what Toolkit's merge hold says: the owner approves the merge there, never you. After it has merged, run node ${quotedPath(script())} off and show its output as printed: it reads the merge back and shows step 2. Only if a check fails, the merge is refused for a reason other than Toolkit's merge card, or the owner does not approve, tell them in one line and stop. Never merge any other way, and never run a command shown to the owner.`;

// A Toolkit pull request named for the owner to merge (a programme file update, Toolkit's refresh pull
// request, an auto-merge switch): in the same turn the agent waits for its checks, posts the merge
// summary and runs the merge through Toolkit's merge hold, whose card is the owner's approval, then
// shows setup again. `ticket` is how an answer in words comes back.
const agentsMerge = (number, ticket) => `Agents: this line is for you alone. Show the owner the lines above exactly as printed, code blocks from Toolkit included, leaving out this line. Then, in this same turn: wait for the checks of pull request #${number} in one wait, in the background where your app has one (gh pr checks ${number} --watch --interval 30), and ask the owner nothing meanwhile. When they pass, post its merge summary, merge it with gh pr merge ${number} --merge and do what Toolkit's merge hold says: the owner approves the merge there, never you. After it has merged, run node ${quotedPath(script())} setup and show its output as printed. Only if a check fails, the merge is refused for a reason other than Toolkit's merge card, or the owner does not approve, tell them in one line and stop. Never merge any other way, and never run a command shown to the owner. ${ticket}`;
const MERGE_TICKET = Object.freeze({ summary: 'A change they ask for in words comes back with a one-use ticket: send it as that ticket says.', answer: 'If their next own message comes back with a Toolkit ticket, send it as that ticket says.' });

// Under a setup step that reads Running (INT-TK421-1482): the agent waits for it once, in the
// background, and shows the result, so the owner never types the command again to see it.
const agentsWait = () => `Agents: this line is for you alone. Show the owner the lines above exactly as printed, leaving out this line. Then, in this same turn, run node ${quotedPath(script())} setup --wait once, in the background where your app has one, and ask the owner nothing meanwhile: it waits for this step by itself, up to ${require('./toolkit-governance-journey.cjs').SWEEP_WAIT_MINUTES} minutes, and prints the result. Show that result as printed and follow its own Agents line. Never start a second wait for the same step, and never run a command shown to the owner.`;

// Under an answer kept because a read it needs did not finish (KeptAnswers, toolkit-governance-words.cjs): the agent waits in the
// background, and the answer is used by itself, so the owner never says it again, or asked about then (`asks`).
const agentsHeld = (asks = false) => `Agents: this line is for you alone. Show the owner the lines above exactly as printed, leaving out this line. Then, in this same turn, run node ${quotedPath(script())} setup --wait once, in the background where your app has one, and ask the owner nothing meanwhile: it reads again by itself, up to ${require('./toolkit-governance-journey.cjs').SWEEP_WAIT_MINUTES} minutes, and ${asks ? 'then asks the owner whether the kept answer still goes ahead' : 'uses the kept answer once nothing shown has changed'}. Show its result as printed and follow its own Agents line. Where a wait you started for it still runs, start no second one. If their next own message comes back with a Toolkit ticket, send it as that ticket says.`;

// Under the question whether an earlier answer still goes ahead (toolkit-governance-later-words.cjs).
const agentsStill = () => `Agents: this line is for you alone. Put the question above in your closing message as printed, leaving out this line, and end your turn; how it shows (text, a card or the end-of-turn box) is the app's choice. The reply, typed or tapped, comes back to you with a one-use ticket: send it as that ticket says. Never answer for them. ${unheard()}`;

// A prompt check the host stopped or never started cannot say so itself, so the agent is told beforehand
// what a reply that comes with nothing from Toolkit means.
const unheard = () => `If their reply comes with no Toolkit line, Toolkit's check did not run for it: tell them in one line that it was not recorded, then run node ${quotedPath(script())} setup and show its output again.`;

// Under a setup step (toolkit-governance-journey.cjs).
const agentsJourney = () => `Agents: this line is for you alone. Put the step above in your closing message as printed, leaving out this line, and end your turn; how its question shows (text, a card or the end-of-turn box) is the app's choice. The reply, typed or tapped, comes back to you with a one-use ticket: send it as that ticket says. Never answer for them, and never show the step again after they reply, unless Toolkit says to. ${unheard()}`;

// Under the governance summary (toolkit-governance-summary.cjs).
const agentsSummary = () => `Agents: this line is for you alone. Show the owner the lines above exactly as printed, code blocks from Toolkit included, leaving out this line, then stop. Never run a command above yourself. When the owner says they have run them, run node ${quotedPath(script())} setup again and show its output. A change they ask for in words comes back with a one-use ticket: send it as that ticket says. ${unheard()}`;

// ---- reply tickets ------------------------------------------------------------------------------

function hash(ticket) { return crypto.createHash('sha256').update(String(ticket)).digest('hex'); }

// What the owner was shown, part by part: [[part name, what it showed]] as { part name: short hash }.
// The failure this prevents: an answer dropped because what Toolkit showed had changed said only that
// something changed, never what (owner UAT in SQAG, 28 November 2026).
const PART_HASH = /^[0-9a-f]{12}$/;
const MAX_PARTS = 40;
function shownParts(entries) {
  const out = {};
  for (const [name, value] of entries.slice(0, MAX_PARTS)) out[String(name).slice(0, 120)] = crypto.createHash('sha256').update(JSON.stringify(value ?? null)).digest('hex').slice(0, 12);
  return out;
}
function validParts(parts) {
  return Boolean(parts) && typeof parts === 'object' && !Array.isArray(parts) && Object.keys(parts).length <= MAX_PARTS && Object.values(parts).every(value => typeof value === 'string' && PART_HASH.test(value));
}
// The part names whose content differs between what was shown and what stands now, in the order
// shown now, then the ones that are gone; [] when the note has no parts (an older Toolkit wrote it).
function changedParts(before, now) {
  if (!validParts(before) || !validParts(now)) return [];
  return [...Object.keys(now).filter(name => before[name] !== now[name]), ...Object.keys(before).filter(name => !Object.hasOwn(now, name))];
}

// When what a note shows asks nothing any more: 'shown', a table that asked no question, or 'enabled', a step of turning
// governance on, once it is on. A note without the mark, as an older Toolkit wrote it, asks.
const OVER_WHEN = Object.freeze(['shown', 'enabled']);
// Whether a note (`entry`) asks nothing now. `stateOf()` reads the governance state here; one that cannot be read, or that
// is another repository's, settles nothing. The failure it prevents: a table shown in the night asked nothing, yet it counted
// as an open question, so the owner's "A" to the one question they had was held back (#1808 row 369).
function overNow(entry, stateOf) {
  if (entry?.over_when !== 'enabled') return entry?.over_when === 'shown';
  try { const state = stateOf(); return state.state === 'ENABLED' && state.repository_id === entry.repository_id; } catch { return false; }
}

class BankTickets {
  #file; #now; #words;

  constructor({ registryOptions = {}, now = () => new Date() } = {}) {
    this.#file = path.join(governance.userStateDirectory(registryOptions), TICKETS_BASENAME);
    this.#words = new OwnerWords({ folder: path.dirname(this.#file), now });
    this.#now = now;
  }

  // Unreadable or damaged state holds: nothing is shown as answerable and no ticket is given, until the
  // prompt check that found it damaged clears it (clearDamaged). A file an older Toolkit wrote has no
  // `agreed` or `asked` record; each reads as none.
  #read() {
    let text;
    try { text = fs.readFileSync(this.#file, 'utf8'); } catch (error) {
      if (error && error.code === 'ENOENT') return { schema: TICKETS_SCHEMA, shown: {}, tickets: {}, agreed: {}, asked: {} };
      throw Object.assign(new Error('BANK_TICKETS_UNREADABLE'), { code: 'BANK_TICKETS_UNREADABLE' });
    }
    let parsed = null;
    try { parsed = JSON.parse(text); } catch { parsed = null; }
    const map = value => value && typeof value === 'object' && !Array.isArray(value);
    if (!parsed || parsed.schema !== TICKETS_SCHEMA || !['shown', 'tickets'].every(name => map(parsed[name])) || !['agreed', 'asked'].every(name => parsed[name] === undefined || map(parsed[name]))) {
      throw Object.assign(new Error('BANK_TICKETS_MALFORMED'), { code: 'BANK_TICKETS_MALFORMED' });
    }
    return { ...parsed, agreed: parsed.agreed || {}, asked: parsed.asked || {} };
  }

  #fresh(entry, age = MAX_AGE_MS) {
    return Boolean(entry) && typeof entry === 'object' && Date.parse(entry.at) >= this.#now().getTime() - age && EPOCH.test(String(entry.epoch));
  }

  #save(data) {
    const keep = (record, age) => Object.fromEntries(Object.entries(record).filter(([, entry]) => this.#fresh(entry, age))
      .sort((a, b) => String(b[1].at).localeCompare(String(a[1].at))).slice(0, MAX_SESSIONS));
    const text = `${JSON.stringify({ schema: TICKETS_SCHEMA, shown: keep(data.shown, LATE_MS), tickets: keep(data.tickets, LATE_MS), agreed: keep(data.agreed), asked: keep(data.asked, LATE_MS) })}\n`;
    fs.mkdirSync(path.dirname(this.#file), { recursive: true });
    const temp = `${this.#file}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    try {
      fs.writeFileSync(temp, text, { mode: 0o600 });
      fs.renameSync(temp, this.#file);
      if (fs.readFileSync(this.#file, 'utf8') !== text) throw Object.assign(new Error('BANK_TICKETS_READBACK'), { code: 'BANK_TICKETS_READBACK' });
    } finally {
      fs.rmSync(temp, { force: true });
    }
  }

  // Notes that this run of the session was shown these questions (or the summary). A newer note
  // replaces an older one and drops any live ticket of the session, so a ticket always answers what
  // was shown last. `used` notes that an answer to it was already used. `parts` ({ part name: short
  // hash }, see shownParts) lets a reply to something that changed since name what changed. `read` ({ mark, at }) is from
  // when it was read, so a reply is told what other answers wrote since (toolkit-governance-written.cjs). `overWhen` says
  // when it asks nothing any more (overNow).
  shown(sessionId, { epoch, repositoryMark = null, repositoryId, root, bankReference: reference, used = false, parts = null, read = null, overWhen = null }) {
    if (typeof sessionId !== 'string' || sessionId === '' || !EPOCH.test(String(epoch))) return false;
    const data = this.#read();
    data.shown[sessionId] = {
      epoch, repository_mark: repositoryMark, repository_id: repositoryId, root, bank_reference: reference, ...(validParts(parts) ? { shown_parts: parts } : {}), ...(used ? { used: true } : {}), ...(OVER_WHEN.includes(overWhen) ? { over_when: overWhen } : {}),
      read: read || { mark: this.#words.mark(repositoryId), at: this.#now().toISOString() }, at: this.#now().toISOString(),
    };
    delete data.tickets[sessionId];
    delete data.asked[sessionId];
    this.#save(data);
    return true;
  }

  // Notes the owner's own yes to the session-start governance question (PromptHold, from their reply
  // with its ticket), so the guided setup that follows in this run leaves that question out. It
  // answers nothing itself: the owner's reply to the remaining questions still comes with a ticket.
  agree(sessionId, { epoch, repositoryMark = null, repositoryId }) {
    if (typeof sessionId !== 'string' || sessionId === '' || !EPOCH.test(String(epoch)) || typeof repositoryId !== 'string' || !repositoryId) return false;
    const data = this.#read();
    data.agreed[sessionId] = { epoch, repository_mark: repositoryMark, repository_id: repositoryId, at: this.#now().toISOString() };
    this.#save(data);
    return true;
  }

  // Whether the owner said yes in this run, for this repository, with no other session started in it since.
  agreedFor(sessionId, { epoch, repositoryMark = null, repositoryId }) {
    const data = this.#read();
    const entry = typeof sessionId === 'string' && Object.hasOwn(data.agreed, sessionId) ? data.agreed[sessionId] : null;
    return this.#fresh(entry) && entry.epoch === epoch && entry.repository_id === repositoryId && (entry.repository_mark ?? null) === (repositoryMark ?? null);
  }

  // Whether this run (this chat, `epoch`) was last shown, open or answered and within the day a late reply
  // is still told about, these same questions (`reference`) with every part as it stands now (`parts`, as
  // shown() takes them: hashes by part name). A note with no parts, or any part changed, added or gone, is not
  // the same. Read only.
  sameAsShown(sessionId, epoch, reference, parts) {
    const data = this.#read();
    const of = record => (typeof sessionId === 'string' && Object.hasOwn(record, sessionId) && this.#fresh(record[sessionId], LATE_MS) ? record[sessionId] : null);
    const entry = of(data.shown) || of(data.tickets);
    if (!entry || entry.epoch !== epoch || entry.bank_reference !== reference || !validParts(parts) || !validParts(entry.shown_parts)) return false;
    const names = Object.keys(parts);
    return names.length === Object.keys(entry.shown_parts).length && names.every(name => entry.shown_parts[name] === parts[name]);
  }

  // What this run was shown and not yet replied to, or null. Read only.
  pendingFor(sessionId, epoch) {
    const data = this.#read();
    const entry = typeof sessionId === 'string' && Object.hasOwn(data.shown, sessionId) ? data.shown[sessionId] : null;
    return this.#fresh(entry) && entry.epoch === epoch ? entry : null;
  }

  // What the owner's next reply in this session would meet: { state, entry, done }, state being 'waits' (it gets
  // the ticket), 'reopened' (shown in an earlier run of the chat), 'late' (shown over half an hour ago),
  // 'answered' (an earlier message got the ticket and it is not used yet) or 'none'. `done` says an earlier
  // message was already taken as the reply: its answer was used, or its ticket ended. Read only; throws when the
  // note cannot be read.
  standing(sessionId, epoch) {
    const data = this.#read();
    const of = record => (typeof sessionId === 'string' && Object.hasOwn(record, sessionId) && this.#fresh(record[sessionId], LATE_MS) ? record[sessionId] : null);
    const shown = of(data.shown), entry = shown || of(data.tickets);
    if (!entry) return { state: 'none', entry: null, done: false };
    const state = entry.epoch !== epoch ? 'reopened' : !this.#fresh(entry) ? 'late' : shown ? 'waits' : 'answered';
    return { state, entry, noted: Boolean(shown), done: entry.used === true || (!shown && state !== 'answered') };
  }

  // Removes a note file whose content is damaged, so the questions can be shown and answered again: it holds
  // only half-hour notes and tickets, and losing them grants nothing. A file that only could not be read now
  // is left as it is.
  clearDamaged() {
    try { this.#read(); } catch (error) { if (error.code === 'BANK_TICKETS_MALFORMED') fs.rmSync(this.#file, { force: true }); }
  }

  // Whether this run has questions waiting for the owner's reply or a live ticket.
  live(sessionId, epoch) {
    const data = this.#read();
    const ticket = typeof sessionId === 'string' && Object.hasOwn(data.tickets, sessionId) ? data.tickets[sessionId] : null;
    return this.pendingFor(sessionId, epoch) !== null || (this.#fresh(ticket) && ticket.epoch === epoch);
  }

  // Whether the agent is still to be told `why` the reply `sender` points at did not count: each reason is
  // said once per question, and once more for the first message that reads like an answer (`answers`).
  tell(sessionId, why, sender = null, answers = false) {
    const data = this.#read();
    const entry = [data.shown, data.tickets].filter(record => Object.hasOwn(record, sessionId)).map(record => record[sessionId])[0];
    if (!entry) return false;
    const { first, told } = sayOnce(entry.told, why, sender, this.#now().getTime(), answers);
    entry.told = told;
    this.#save(data);
    return first;
  }

  // Turns the shown note into a ticket for the reply that just arrived: the note is spent, so only
  // the first own reply after it gets one. `sender` points at the message (toolkit-message-sender.cjs),
  // where the host records who sent it. Returns the ticket, or null. `late` takes a note shown over half an
  // hour ago (within the day a late reply is still heard): the answer command reads GitHub again and uses
  // the answer only if what was shown is unchanged, as for any answer (#1546 row 160). The ticket carries the
  // mark the answer is given under (OwnerWords), so what the owner says after it is known when it is used.
  issue(sessionId, epoch, sender = null, { late = false } = {}) {
    const data = this.#read();
    const entry = Object.hasOwn(data.shown, sessionId) ? data.shown[sessionId] : null;
    if (!this.#fresh(entry, late ? LATE_MS : MAX_AGE_MS) || entry.epoch !== epoch) return null;
    const ticket = crypto.randomBytes(16).toString('hex');
    delete data.shown[sessionId];
    data.tickets[sessionId] = { hash: hash(ticket), epoch, repository_mark: entry.repository_mark ?? null, repository_id: entry.repository_id, root: entry.root, bank_reference: entry.bank_reference, ...(validParts(entry.shown_parts) ? { shown_parts: entry.shown_parts } : {}), ...(entry.used === true ? { used: true } : {}), ...(entry.over_when ? { over_when: entry.over_when } : {}), ...(sender ? { sender } : {}), read: entry.read, words: this.#words.mark(entry.repository_id), shown_at: entry.at, at: this.#now().toISOString() };
    this.#save(data);
    return ticket;
  }

  // Puts the question a live ticket of this session was given for back to waiting, with the time it was
  // shown: the ticket's message was not the owner's own.
  #putBack(sessionId) {
    const data = this.#read();
    const { hash: _hash, sender: _sender, words: _words, shown_at: shownAt, at, told: _told, ...question } = data.tickets[sessionId];
    data.shown[sessionId] = { ...question, at: shownAt || at };
    delete data.tickets[sessionId];
    this.#save(data);
  }

  // Before the next message is read: a ticket an earlier message got and that is not the owner's own goes, so
  // the owner's reply gets its own, or the reason it cannot. Never waits for a record that may still be on its way.
  settle(sessionId) {
    const data = this.#read();
    const entry = typeof sessionId === 'string' && Object.hasOwn(data.tickets, sessionId) ? data.tickets[sessionId] : null;
    if (!this.#fresh(entry, LATE_MS)) return;
    if (notOwner(entry.sender, this.#now().getTime())) this.#putBack(sessionId);
  }

  // After the owner's reply was sent with its ticket (`entry`, from take), notes the same questions
  // again for the same run, repository mark and repository, so the owner's next own reply answers them
  // the same way, with a new one-use ticket, and they are not shown again. `bankReference` names what
  // that reply now answers. `used` is true once an answer was used, and stays true for the replies after it. `overWhen`
  // stays only while the reference does: another one may ask something new.
  rearm(sessionId, entry, { bankReference: reference, used = false, parts = null, read = entry?.read, overWhen = null }) {
    if (!entry || typeof entry !== 'object') return false;
    return this.shown(sessionId, { epoch: entry.epoch, repositoryMark: entry.repository_mark ?? null, repositoryId: entry.repository_id, root: entry.root, bankReference: reference, used: used || entry.used === true, parts, read, overWhen: overWhen || (reference === entry.bank_reference ? entry.over_when : null) });
  }

  // Notes that the owner asked for the questions or the table in this run (they typed toolkit governance), so the
  // next showing is in full, whatever another chat showed. What the chat was shown before ends with it, unless
  // the app's own note hides who typed it (`keep`).
  ask(sessionId, epoch, { keep = false } = {}) {
    if (typeof sessionId !== 'string' || sessionId === '' || !EPOCH.test(String(epoch))) return;
    const data = this.#read();
    if (!keep) { delete data.shown[sessionId]; delete data.tickets[sessionId]; }
    data.asked[sessionId] = { epoch, at: this.#now().toISOString() };
    this.#save(data);
  }

  // Whether the owner asked for it in this chat and was not shown it yet. Read only.
  askedFor(sessionId) {
    const { asked } = this.#read();
    return Object.hasOwn(asked, sessionId) && this.#fresh(asked[sessionId], LATE_MS);
  }

  // Ends the shown note without a ticket (the reply could not count).
  drop(sessionId) {
    const data = this.#read();
    if (!Object.hasOwn(data.shown, sessionId) && !Object.hasOwn(data.tickets, sessionId)) return;
    delete data.shown[sessionId];
    delete data.tickets[sessionId];
    this.#save(data);
  }

  // The live ticket entry of this session, without spending it, or null.
  peek(ticket, sessionId) {
    if (!TICKET.test(String(ticket)) || typeof sessionId !== 'string' || sessionId === '') return null;
    const data = this.#read();
    const entry = Object.hasOwn(data.tickets, sessionId) ? data.tickets[sessionId] : null;
    return this.#fresh(entry) && entry.hash === hash(ticket) ? entry : null;
  }

  // Spends the ticket of this session and run; returns its entry, or null. A ticket that cannot be
  // removed is not used. One whose message is not the owner's own is refused with what to tell the agent
  // (SENDER_REFUSED), and its question waits on.
  take(ticket, sessionId, epoch) {
    const entry = this.peek(ticket, sessionId);
    if (!entry || entry.epoch !== epoch) return null;
    const why = refusal(entry.sender, { nowMs: this.#now().getTime() });
    if (why) {
      this.#putBack(sessionId);
      throw Object.assign(new Error(UNHEARD_REPLY.refused(why, entry)), { code: SENDER_REFUSED });
    }
    const data = this.#read();
    delete data.tickets[sessionId];
    this.#save(data);
    return this.peek(ticket, sessionId) === null ? entry : null;
  }
}

// Said of a message the app put its own note in front of: who sent it is read when the command runs.
const BEHIND_NOTE = 'the message above, after the note the app put in front of it, reads as the user\'s own reply; Toolkit checks the app\'s record that they sent it when the command below runs.';

// What the agent is told with the owner's reply to the governance questions or summary. Toolkit, not
// the agent, checks the reply: anything that may answer is sent as it is, and the command prints what
// was wrong. `card` is the owner's tap on a question card the app chose to show (question and the
// labels they picked), or null for their typed message above.
function bankTicketContext(entry, ticket, card = null, behind = false, late = false) {
  const what = card ? `the user answered a question card: ${card}.` : behind ? BEHIND_NOTE : 'the user\'s message above is their own reply.';
  if (entry.repository_id === REMOVE_QUESTION) return removeTicketContext(entry, ticket, what);
  return [
    ...(late ? ['Toolkit governance: this reply came more than 30 minutes after the questions were shown, so Toolkit reads GitHub again and uses it only if nothing it showed has changed; anything changed is shown as it stands now, with nothing written.'] : []),
    entry.used === true
      ? `Toolkit governance: ${what} It is their first since their earlier governance answer was used; that answer is done, not open. It may ask for a change, or be ordinary work. Read what they mean first.`
      : `Toolkit governance: ${what} It is their first since Toolkit's governance questions were shown or Toolkit asked them to reply again. It may answer them, or be ordinary work. Read what they mean first.`,
    '- If it may answer them in any way: where their meaning is plain, put it as the one answer for the step shown, as its card letters it, such as A, or B you/TRANSPORT-project for another store, or, after setup, as turn off governance, task auto-merge on, task auto-merge off or change store. Send anything else exactly as given, leaving out only quotes, $, % and backticks. Tell them "Sending: <answer>" and run exactly this once, with it in place of ANSWER:',
    `  node ${quotedPath(script())} setup --answers "${entry.bank_reference}: ANSWER" --ticket ${ticket}`,
    '- Toolkit checks it and prints what was wrong or what it did; do what its Agents line says. Never show the questions again yourself and never ask them to reply in another form.',
    `- If they say they have run the commands (done), record nothing: run node ${quotedPath(script())} setup and show its output. If it is clearly about something else, record nothing and carry on.`,
    'The ticket works once, only in this session, and only for these questions. Never act as the user: never answer for them or change their answer.',
  ].join('\n');
}

// Whether a shell command is exactly the answer command with a live ticket of this session.
// The script must be Toolkit's own path as written, and the line holds nothing a shell expands and
// no curly quote, which PowerShell reads as a quote and so could end the answer early.
const BANK_COMMAND = /^[ \t]*(?:&[ \t]*)?node(?:\.exe)?[ \t]+(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s"']+))[ \t]+setup[ \t]+--answers[ \t]+"([^"\r\n]{1,400})"[ \t]+--ticket[ \t]+([0-9a-f]{32})[ \t]*$/;
// The script is this copy's or the managed checkout's (the one the ticket context names), exactly.
function sameScript(written, own = OWN_SCRIPT, managed = script()) {
  const same = known => (process.platform === 'win32'
    ? written.replace(/\//g, '\\').toLowerCase() === known.replace(/\//g, '\\').toLowerCase()
    : written === known);
  return same(own) || same(managed);
}
function bankTicketCommand(text, sessionId, tickets) {
  const command = String(text || '');
  if (/[$`%‘-‟]/.test(command)) return false;
  const match = BANK_COMMAND.exec(command);
  if (!match || typeof sessionId !== 'string' || sessionId === '') return false;
  if (!sameScript(match[1] ?? match[2] ?? match[3])) return false;
  try { return tickets.peek(match[5], sessionId) !== null; } catch { return false; }
}

// ---- remove toolkit's turn-off question -------------------------------------------------------------

// `remove toolkit` (toolkit-remove.cjs) asks Turn governance off first? for the repositories its plan
// lists as governed. Its plan notes that question the same way, under this name in place of a
// repository's id, so the owner's next own reply gets the one-use ticket its turn-off needs: an agent's
// turn-off without one removes no ruleset and opens no pull request.
// How the reference of the question Still go ahead? starts (toolkit-governance-replies.cjs ChatReplies.ask).
const STILL_PREFIX = 'still-';
const UNHEARD_REPLY = new UnheardReply({ managedScript, removeQuestion: REMOVE_QUESTION });
const OWN_REMOVE_SCRIPT = path.join(__dirname, 'toolkit-remove.cjs');
const removeScript = () => managedScript('toolkit-remove.cjs');

// What binds a reply to the plan it answers: the plan code and the governed repositories listed.
function removeReference(code, repositories) {
  const digest = crypto.createHash('sha256').update(JSON.stringify([REMOVE_QUESTION, String(code), [...repositories].sort()])).digest('hex');
  return bank.bankReferenceFromIdentity(digest);
}

function removeTicketContext(entry, ticket, what) {
  return [
    `Toolkit removal: ${what} It is their first since the remove toolkit list asked Turn governance off first?. It may answer that, answer the removal itself, or be ordinary work. Read what they mean first.`,
    ...(entry.bank_reference.startsWith(STILL_PREFIX) ? ['- Toolkit asked them last whether an earlier answer still goes ahead (Still go ahead?): if it answers that, put it as A (yes) or B (no), in place of ANSWER in the command below.'] : []),
    `- If it answers Turn governance off first?: put it as A (turn off all), C (keep all on), or B with the owner/name of each repository they chose, such as B example-owner/example-repo. Tell them "Sending: <answer>" and run exactly this once, with --app and --confirm as the plan's own agent steps gave them and the answer in place of ANSWER:`,
    `  node ${quotedPath(removeScript())} turn-off --app <app> --confirm <plan code> --answers "${entry.bank_reference}: ANSWER" --ticket ${ticket}`,
    '- Toolkit checks it and prints what it did; do what its Agents line says. If it is clearly about something else, run nothing with the ticket and carry on.',
    'The ticket works once, only in this session, and only for this list. Never act as the user: never answer for them or change their answer.',
  ].join('\n');
}

// Whether a shell command is exactly the turn-off command with a live remove ticket of this session.
const REMOVE_COMMAND = /^[ \t]*(?:&[ \t]*)?node(?:\.exe)?[ \t]+(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s"']+))[ \t]+turn-off[ \t]+--app[ \t]+(?:codex|claude-code|all)[ \t]+--confirm[ \t]+[a-f0-9]{64}[ \t]+--answers[ \t]+"([^"\r\n]{1,400})"[ \t]+--ticket[ \t]+([0-9a-f]{32})[ \t]*$/;
// Any run of the remove script's turn-off (its first word; apply's --turn-off is another thing).
const REMOVE_TURN_OFF = /toolkit-remove\b[^\r\n]*?(?<![-\w/.])turn-off(?=$|[\s"'])/i;
function removeTicketCommand(text, sessionId, tickets) {
  const command = String(text || '');
  if (/[$`%‘-‟]/.test(command)) return false;
  const match = REMOVE_COMMAND.exec(command);
  if (!match || typeof sessionId !== 'string' || sessionId === '') return false;
  if (!sameScript(match[1] ?? match[2] ?? match[3], OWN_REMOVE_SCRIPT, removeScript())) return false;
  try { return tickets.peek(match[5], sessionId)?.repository_id === REMOVE_QUESTION; } catch { return false; }
}

module.exports = Object.freeze({
  overNow, APP_NAMES, BANK_HOST, BEHIND_NOTE, REMOVE_QUESTION, REMOVE_TURN_OFF, SENDER_REFUSED, STILL_PREFIX, TICKETS_BASENAME, UNHEARD_REPLY, BankTickets, governanceBankSpecs, bankReference, shownParts, changedParts,
  agentsAfterAnswer, agentsAfterTurnOff, agentsAfterTurnOn, agentsHeld, agentsJourney, agentsMerge, MERGE_TICKET, agentsStill, agentsSummary, agentsWait, bankTicketContext, bankTicketCommand, removeReference, removeTicketCommand,
});
