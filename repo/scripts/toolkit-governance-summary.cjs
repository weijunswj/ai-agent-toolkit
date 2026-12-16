'use strict';

// The governance summary (INT-TK421-1386): what `toolkit governance` shows in a governed repository,
// the guided setup's last step included. One top line (on and ready, or how many steps are left and
// what is held), the owner's steps left with their commands in PowerShell blocks (Toolkit permissions
// first, then the GitHub App), and one settings table. Changes after setup are said in words: turn off
// governance, task auto-merge on or off, change store.
//
// The failure this prevents: the old bank showed a governed repository as a table of codes to answer
// (1.2=B), listed the owner's own permission lines as raw commands, and never said in one place what
// was set up and what was still missing.
//
// The table is the owner's design (toolkit-governance-table.cjs). It does not list everything that
// comes with governance: a part beyond the owner's rows shows only while it needs something.

const fenced = command => ['```powershell', command, '```'];
const { ownerFormat } = require('./toolkit-owner-format.cjs');
const { DOES, NAME, TABLE_HEADER, MANDATORY, cell, status, choiceRow, mandatoryRow, tableLines, autoMergeRow, proposalTable } = require('./toolkit-governance-table.cjs');
const listed = items => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items[0] || '');

// The cloud workflows and guards a governed repository carries, by the file that shows each one.
const WORKFLOW_FILES = Object.freeze([
  { name: 'programme sweep', file: '.github/workflows/toolkit-programme-sweep.yml', main: true },
  { name: 'sweep gate', file: '.github/workflows/toolkit-programme-sweep-gate.yml', main: true },
  { name: 'personal data sweep', file: () => require('./toolkit-cloud-workflows-copied.cjs').SWEEP_WORKFLOW },
  { name: 'dependency auto-merge', file: () => require('./toolkit-governance-security.cjs').WORKFLOW_REL },
]);
const PLAIN_TEXT_INSTALL = 'install-plain-text-check.cjs --workflow, in the secure-ci-cd skill';
const GUARD_FILES = Object.freeze([
  { name: 'plain-text check', file: '.github/workflows/plain-text.yml', installer: true },
  { name: 'personal data guard', file: () => require('./toolkit-cloud-workflows-copied.cjs').COPIED_FILES['personal-data-guard'][0] },
]);
const fileOf = entry => (typeof entry.file === 'function' ? entry.file() : entry.file);

// A Toolkit pull request the summary names for the owner to merge (a programme file update, or
// Toolkit's refresh pull request) goes to its merge summary and Toolkit's merge card in the same chat
// once its checks pass. The failure this prevents (owner UAT, 4 December): refresh governance named an
// update pull request and stopped, so it waited unmerged until the owner found it on GitHub.
const CARD_HERE = 'its checks run first, then Toolkit\'s merge card asks you here';
// An update the controller lands under task auto-merge (update.open.lands) is no merge for the chat.
function namedMerge(facts) {
  const pull = facts.update?.refresh || (facts.update?.open?.lands ? null : facts.update?.open) || null;
  return pull && Number.isSafeInteger(pull.number) && pull.number > 0 && typeof pull.url === 'string' ? { number: pull.number, url: pull.url } : null;
}

// The files under .github at the merged commit the binding was read from, or null when they cannot be
// read. The refresh fetched that commit into the default branch's tracking ref, so this is local only.
// git runs as the binding reader runs it: from its PATH location, never a git.exe in the repository.
function mergedFiles(root, commit, { runGit = require('./toolkit-governance-binding.cjs').defaultRunGit } = {}) {
  if (typeof root !== 'string' || !/^[0-9a-f]{40}$/i.test(String(commit || ''))) return null;
  try {
    const result = runGit(['-c', 'core.quotePath=false', 'ls-tree', '-r', '--name-only', commit, '--', '.github'], { cwd: root, timeout: 10000 });
    if (result.status !== 0) return null;
    return new Set(String(result.stdout).split(/\r?\n/).filter(Boolean));
  } catch { return null; }
}

// Whether the plain-text check's settings at the merged commit name a baseline that is there, by the
// refresh's own rule (toolkit-cloud-workflows-refresh.cjs namedBaseline): true, false (no settings, or
// settings naming a missing baseline or one outside the repository), or null when the commit cannot be
// read. Only true lets the Guards step name the refresh for a missing plain-text check, since only then
// does the refresh add it (missingPlainText). Otherwise the step is the plain-text installer, which is
// always true: it keeps settings and a baseline that are there and makes the starting baseline, which
// needs a scan of the whole repository, where there is none.
function plainTextReady(root, commit, { runGit = require('./toolkit-governance-binding.cjs').defaultRunGit } = {}) {
  if (typeof root !== 'string' || !/^[0-9a-f]{40}$/i.test(String(commit || ''))) return null;
  try {
    const settings = runGit(['show', `${commit}:.github/plain-text.json`], { cwd: root, timeout: 10000 });
    if (settings.status !== 0) return false;
    const baseline = require('./toolkit-cloud-workflows-refresh.cjs').namedBaseline(String(settings.stdout));
    if (!baseline) return false;
    return runGit(['cat-file', '-e', `${commit}:${baseline}`], { cwd: root, timeout: 10000 }).status === 0;
  } catch { return null; }
}

// ---- the programme file update ------------------------------------------------------------------
// An older governed programme file can sit behind what this Toolkit needs: a min_toolkit below the
// setup hold (toolkit-governance-ready.cjs HOLD_FROM), so a missing part never holds there, or
// required_checks without the checks the default branch already requires or Toolkit's own checks.
// The failure this prevents: the owner was told to edit required_checks by hand, and min_toolkit was
// only ever written by the instruction-copies cleanup, at a version below the hold.

// The checks GitHub requires on the default branch, from a protection read
// (toolkit-governance-protection.cjs ghProtectionReader): its rulesets and classic protection. A plan
// without branch protection requires none; any other read that failed is null (not known).
function branchRequiredChecks(read) {
  if (!read || typeof read !== 'object') return null;
  if (read.ok !== true) return read.reason === 'plan-has-no-protection' ? [] : null;
  const found = new Set();
  for (const rule of Array.isArray(read.rules) ? read.rules : []) {
    if (rule && rule.type === 'required_status_checks' && Array.isArray(rule.parameters?.required_status_checks)) {
      for (const check of rule.parameters.required_status_checks) if (check && typeof check.context === 'string' && check.context) found.add(check.context);
    }
  }
  for (const check of Array.isArray(read.classic?.checks) ? read.classic.checks : []) if (check && typeof check.context === 'string' && check.context) found.add(check.context);
  return [...found].sort();
}

// Toolkit's own checks (plain-text, personal-data) whose workflow the merged commit defines, read
// through the binding reader's git runner, as mergedFiles is. Unreadable files add none.
function mergedOwnChecks(root, commit, { runGit = require('./toolkit-governance-binding.cjs').defaultRunGit } = {}) {
  if (typeof root !== 'string' || !/^[0-9a-f]{40}$/i.test(String(commit || ''))) return [];
  const { OWN_CHECKS, withOwnChecks } = require('./toolkit-governance-proposal.cjs');
  const files = {};
  for (const entry of OWN_CHECKS) {
    try {
      const shown = runGit(['show', `${commit}:${entry.file}`], { cwd: root, timeout: 10000 });
      if (shown.status === 0) files[entry.file] = String(shown.stdout);
    } catch { /* not read: that check is not added */ }
  }
  return withOwnChecks([], files);
}

// What one programme file pull request would change, or null when it is in step: { min_toolkit:
// { from, to } | null, required_checks (the whole new list), added, branchUnread }. min_toolkit moves
// up to the newest release older copies must update to (toolkit-readers-first.cjs neededRelease: the
// newest release at or below the running one whose CHANGELOG entry says so), never down and never past
// the running release; one target for this summary, the turn-end check, programme-update and first
// setup (owner decisions INT-TK421-1542, 1549). A release without that section opens no update. The
// repository's own checks all stay, in their order, and the missing ones follow sorted. `branchChecks`
// null means the default branch's protection could not be read, so only Toolkit's own checks can be
// added. `keyReadable` is false where the file has no min_toolkit and the repository's pinned sweep
// copies might not know the key (toolkit-governance-cleanup.cjs): adding it there would stop the
// programme board, so it waits. `needed` is the target the caller already read (tests pass a fixture
// CHANGELOG's); one that is not a release at or below `running` gives `running`, the rule before the
// section existed. The failure this prevents: every governed repository got one programme file pull
// request per Toolkit release, patches included, though min_toolkit only has to move for readers first.
function programmeUpdate({ binding, running, branchChecks = null, ownChecks = [], keyReadable = true, needed }) {
  if (!binding || binding.governance !== 'enabled') return null;
  const dependencyUpdates = dependencyBehind(binding);
  const { compareVersions } = require('./toolkit-version.cjs');
  const at = value => /^\d+\.\d+\.\d+$/.test(String(value || ''));
  const current = at(binding.min_toolkit) ? binding.min_toolkit : null;
  let minToolkit = null;
  try {
    const wanted = needed === undefined && at(running) ? require('./toolkit-readers-first.cjs').neededRelease(running) : needed;
    const target = at(wanted) && compareVersions(wanted, running) <= 0 ? wanted : running;
    if (at(running) && (current || keyReadable) && (!current || compareVersions(current, target) < 0)) minToolkit = { from: current, to: target };
  } catch { minToolkit = null; }
  const kept = Array.isArray(binding.required_checks) ? binding.required_checks : [];
  const added = [...new Set([...(branchChecks || []), ...(ownChecks || [])])].filter(check => typeof check === 'string' && check && !kept.includes(check)).sort();
  if (!minToolkit && !added.length && !dependencyUpdates) return null;
  return { min_toolkit: minToolkit, required_checks: [...kept, ...added], added, branchUnread: branchChecks === null, ...(dependencyUpdates ? { dependency_updates: dependencyUpdates } : {}) };
}

// The Dependabot members the programme file needs so its auto-merge answer covers Dependabot too
// (owner decision INT-TK421-1511), or null when it already does or the answer is not given yet (an
// unanswered auto-merge is the owner's to answer, never derived). A key every version 2 reader knows.
// The failure this prevents: a repository with task auto-merge on whose Dependabot pull requests
// waited for ever, because its programme file predates the one answer and never named Dependabot.
function dependencyBehind(binding) {
  const task = binding?.task_prs?.auto_merge;
  if (task !== 'after-gates' && task !== 'off') return null;
  const governance = require('./toolkit-governance-state.cjs');
  const { dependency_updates: wanted } = governance.autoMergeChanges(task === 'after-gates', binding);
  return governance.holdsSwitchChanges(binding, { dependency_updates: wanted }) ? null : wanted;
}

// What the update changes, in words: the pull request's own wording (the proposal module, which the
// hooks load, so it never loads this one).
const updateWords = update => require('./toolkit-governance-proposal.cjs').updateWords(update);

// The programme file with the update applied, in its own layout (indent, line endings, byte order
// mark), so the pull request shows only the changed lines; a layout it cannot follow is written out
// whole. A retired key (programme-state.cjs) goes in the same change, as switches do.
function programmeUpdateText(mergedText, binding, update) {
  const util = require('node:util');
  const programme = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
  const governance = require('./toolkit-governance-state.cjs');
  const text = programme.withoutRetiredKeysText(String(mergedText));
  const changes = update.dependency_updates ? { dependency_updates: update.dependency_updates } : null;
  const expected = { ...governance.withSwitchChanges(programme.withoutRetiredKeys(binding), changes), required_checks: update.required_checks, ...(update.min_toolkit ? { min_toolkit: update.min_toolkit.to } : {}) };
  const bom = text.startsWith('﻿') ? '﻿' : '';
  let edited = text.slice(bom.length);
  const checks = /("required_checks"\s*:\s*)\[[^[\]]*\]/g;
  if ((edited.match(checks) || []).length === 1) edited = edited.replace(checks, `$1[${update.required_checks.map(check => JSON.stringify(check)).join(', ')}]`);
  else edited = null;
  if (edited !== null && update.min_toolkit) {
    if (Object.hasOwn(binding, 'min_toolkit')) edited = edited.replace(/("min_toolkit"\s*:\s*)"[^"]*"/, `$1"${update.min_toolkit.to}"`);
    else {
      const close = edited.lastIndexOf('}');
      const head = edited.slice(0, close).replace(/\s+$/, '');
      const newline = edited.includes('\r\n') ? '\r\n' : '\n';
      const indent = /\n([ \t]+)"/.exec(head)?.[1];
      edited = indent === undefined ? `${head}, "min_toolkit": "${update.min_toolkit.to}"${edited.slice(head.length)}` : `${head},${newline}${indent}"min_toolkit": "${update.min_toolkit.to}"${edited.slice(head.length)}`;
    }
  }
  if (edited !== null && changes) edited = governance.switchChangesText(edited, binding, changes);
  let same = false;
  try { same = edited !== null && util.isDeepStrictEqual(JSON.parse(edited), expected); } catch { same = false; }
  return same ? `${bom}${edited}` : `${JSON.stringify(expected, null, 2)}\n`;
}

// The cloud workflow and guard files in place: { state (the words), on and missing (names) }. Some
// parts on reads "<n> OF <m> ON - Missing: <parts>" (owner wording); none on, "NOT SET UP - Missing: <parts>".
function presenceRow(entries, files, { defaultBranch = null } = {}) {
  if (!files) return { state: 'Not read', missing: [], on: [] };
  const wanted = entries.filter(entry => !entry.main || defaultBranch === 'main');
  const on = wanted.filter(entry => files.has(fileOf(entry))).map(entry => entry.name);
  const missing = wanted.filter(entry => !files.has(fileOf(entry))).map(entry => entry.name);
  const state = missing.length ? status(on.length ? `${on.length} OF ${wanted.length} ON` : 'NOT SET UP', `Missing: ${listed(missing)}`) : 'ON';
  return { state, missing, on };
}

// Branch protection and rulesets, and the security settings, where GitHub was not read for this
// summary (an offline run, or a merged programme file read that is not fresh): from the post-merge
// finish's record (toolkit-governance-finish.cjs), else the background check's drift, else not
// checked, saying why (`unread`).
function finishRows(finish, drift, unread = 'GitHub was not read') {
  // The same split step 5 says (toolkit-governance-journey.cjs protectionFacts), so the two never disagree.
  const { rulesOn, rulesOff, rulesHeld, securityOn, securityHeld, free: allOff } = require('./toolkit-governance-journey.cjs').protectionFacts(finish);
  const rulesDrift = (drift || []).filter(id => /^(?:RULESET|PROTECTION)_/.test(id));
  const securityDrift = (drift || []).filter(id => /^SECURITY_/.test(id));
  let protection, security, free = false;
  // Where each part's words come from, for the summary's "not read just now" (none: nothing recorded).
  const recordOf = {};
  if (finish && (rulesOn.length || rulesOff.length || rulesHeld.length)) {
    free = allOff;
    recordOf.protection = 'per the turn-on record';
    protection = free ? 'Not available on GitHub Free (private)'
      : [rulesOn.length ? `On: ${listed(rulesOn)}` : '', rulesOff.length ? `Not available on GitHub Free: ${listed(rulesOff)}` : '', rulesHeld.length ? `Waiting for you: ${listed(rulesHeld)}` : ''].filter(Boolean).join('. ');
  } else {
    if (rulesDrift.length) recordOf.protection = 'per the last background check';
    protection = rulesDrift.length ? `Drift found (${rulesDrift.length}); refresh governance shows it once it can read GitHub` : `Not checked here yet: ${unread}`;
  }
  if (finish && (securityOn.length || securityHeld.length)) {
    recordOf.security = 'per the turn-on record';
    security = [securityOn.length ? `On: ${listed(securityOn)}` : '', securityHeld.length ? `Waiting for you: ${listed(securityHeld)}` : ''].filter(Boolean).join('. ');
  } else {
    if (securityDrift.length) recordOf.security = 'per the last background check';
    security = securityDrift.length ? `Drift found (${securityDrift.length}); refresh governance shows it once it can read GitHub` : `Not checked here yet: ${unread}`;
  }
  return { protection, free, security, fix: null, recordOf };
}

// ---- the GitHub settings, read for the summary ------------------------------------------------
// The failure this prevents: in a repository governed before this Toolkit, the protection and security
// rows came only from a turn-on's finish record, so they said "Not checked here yet" for ever and
// refresh governance never offered to fix drift on GitHub (squash and rebase merges allowed beside an
// active ruleset).

// Why GitHub could not be read, in plain words, by the readers' reason codes.
const UNREAD_WHY = Object.freeze({
  'gh-unavailable': 'the GitHub CLI could not run',
  forbidden: 'GitHub refused this computer\'s sign-in, which needs admin rights there',
  'not-visible': 'GitHub does not show it to this computer\'s sign-in',
  'repository-not-visible': 'GitHub does not show it to this computer\'s sign-in',
  'classic-protection-not-visible': 'classic branch protection is shown to repository admins only',
  'gh-request-failed': 'the GitHub request failed',
  'gh-output-invalid': 'GitHub gave an answer Toolkit could not read',
  'reader-failed': 'the read failed',
  'identity-unreadable': 'this repository\'s identity could not be read',
  offline: 'Toolkit ran offline',
  'visibility-unreadable': 'GitHub did not say whether the repository is public',
});
const unreadWhy = reason => UNREAD_WHY[reason] || String(reason || 'no answer');

// Where on GitHub the owner changes what only they can change: plain settings steps, never a command.
// The failure this prevents: the result told the owner to run Toolkit's migrate command in their own
// terminal (SQAG, 28 November 2026).
const WHERE = Object.freeze({
  protection: 'Where on GitHub: the repository\'s Settings, then Rules, then Rulesets, for required checks, merge methods and up-to-date branches; Settings, then General, under Pull Requests, for the merge buttons',
  security: 'Where on GitHub: the repository\'s Settings, then the security settings in its sidebar (Advanced Security, or Code security on some accounts), for scanning and Dependabot; Settings, then General, under Pull Requests, for auto-merge',
});

// The rows from the live reads (`reads`: conformance.settingsReads's rulesetResult, protectionResult
// and securityResult, and keepState, the programme state ruleset's verdict where the merged programme
// file keeps state, else null; branchRead, the default branch's protection read, where the programme
// file lists no required checks, else null): each part On, drifted (what differs), Not available on GitHub Free,
// Waiting for you (a change only the owner can make) or Not checked here yet (GitHub could not be read,
// with why). `fix` lists what one yes changes, the same writes a turn-on's post-merge finish makes
// (toolkit-governance-migration.cjs finish), or is null when nothing drifted that Toolkit fixes.
// `controller` is each weakness listed for the repository's controller ({ kind, check, file, detail }),
// for the summary to file as its task (withTasks).
function settingsRows(reads) {
  const { protectionOffer, workflowNotes: workflowsOf, workflowFindings } = require('./toolkit-governance-migration.cjs');
  const rulesets = require('./toolkit-governance-ruleset.cjs');
  const protection = require('./toolkit-governance-protection.cjs');
  const security = require('./toolkit-governance-security.cjs');
  const changes = [];
  const ownRulesets = [];
  const dependabotRulesets = [];
  const rules = { on: [], drift: [], free: [], waiting: [], controller: [], unread: [], held: [] };
  const findings = [];
  // The checks a held setting waits on: the controller's task for each names what it waits for.
  const heldChecks = [];
  const rulesetPart = (result, { on, missing, change }) => {
    if (!result || result.status === 'not-applicable') return;
    if (result.status === 'present') rules.on.push(on);
    else if (result.status === 'not-enforceable') rules.free.push(on);
    else if (result.status === 'missing') { rules.drift.push(missing); changes.push(change); }
    else if (result.status === 'old-shape') {
      // Each one named, the repository's own included: the yes changes exactly the ones shown.
      for (const entry of result.old) {
        rules.drift.push(`the "${entry.name}" ruleset stops Dependabot updating its own pull requests`);
        changes.push(`leaves Dependabot's own branches out of ${entry.toolkit ? 'the' : 'the repository\'s own'} "${entry.name}" ruleset, so Dependabot can update its pull requests (every other branch stays covered)`);
        if (!entry.toolkit) dependabotRulesets.push({ id: entry.id, name: entry.name });
      }
    }
    else rules.unread.push({ name: on, why: unreadWhy(result.reason) });
  };
  rulesetPart(reads.rulesetResult, { on: 'the no-force-push ruleset', missing: 'no ruleset blocks force pushes', change: `adds the "${rulesets.RULESET_NAME}" ruleset (every branch but Dependabot's own, no bypass)` });
  rulesetPart(reads.keepState, { on: 'the ruleset that keeps the programme state branch', missing: 'no ruleset keeps the programme state branch', change: `adds the "${rulesets.KEEP_STATE_RULESET_NAME}" ruleset (that branch only, no deletion, no bypass)` });
  const branch = reads.protectionResult;
  const name = 'default-branch protection';
  // Whether this yes adds Toolkit's ruleset on the default branch, for the security settings below.
  let protectionInYes = false;
  // Whether protection waits only for the controller's workflow fix (nothing in it is the owner's by
  // hand), as the finish holds it; then dependency auto-merge waiting on it is the controller's too.
  let protectionForController = false;
  // Whether protection waits on a step of the owner's, listed above the security settings.
  let protectionForOwner = false;
  // Why else dependency auto-merge waits on protection: GitHub Free cannot enforce it, it was not read,
  // or it is on and only this working tree's required checks are not merged yet.
  let protectionCause = null;
  if (!branch) { rules.unread.push({ name, why: 'the programme file\'s required checks could not be read' }); protectionCause = 'unread'; }
  else if (branch.status === 'not-applicable') { /* not a github.com repository: nothing to show */ }
  else if (branch.status === 'not-enforceable') { rules.free.push(name); protectionCause = 'free'; }
  else if (branch.reason === 'binding-has-no-required-checks') {
    // As the finish says it: where GitHub cannot enforce rulesets at all, it is named with them.
    if (rules.free.length && !rules.on.length) { rules.free.push(name); protectionCause = 'free'; }
    else {
      // The merge settings are still read (`branchRead`, the default branch's protection read), so
      // squash or rebase merges show here before Toolkit's ruleset can be offered.
      const merge = reads.branchRead?.ok === true ? Object.entries(protection.settingsVerdict([], reads.branchRead))
        .filter(([id, check]) => ['P5', 'P6'].includes(id) && check.status === 'drift').flatMap(([, check]) => check.details) : [];
      protectionForOwner = true;
      rules.waiting.push(merge.length
        ? `${name}: ${merge.join('; ')}. Toolkit's ruleset fixes this once the programme file lists required checks (the programme file update adds them); then refresh governance offers it`
        : `${name}: the programme file lists no required checks yet, so there is nothing for it to require`);
    }
  } else if (branch.reason === 'identity-unreadable') { rules.unread.push({ name, why: unreadWhy(branch.reason) }); protectionCause = 'unread'; }
  else if (branch.status === 'conformant') { rules.on.push(name); protectionCause = 'on'; }
  else {
    const unreadCheck = protection.SETTINGS_CHECKS.map(id => branch.checks[id]).find(check => check && check.status === 'unverified');
    const offer = protectionOffer(branch);
    const settingsDrift = protection.SETTINGS_CHECKS.flatMap(id => (branch.checks[id]?.status === 'drift' ? branch.checks[id].details : []));
    // A problem in the repository's own workflow files is the controller's, in a pull request.
    const workflowNotes = workflowsOf(branch);
    // The repository's own ruleset changes governance needs (owner decision INT-TK421-1398): in the
    // same one yes, each with its before and after.
    const own = !unreadCheck && Array.isArray(branch.own_rulesets) ? branch.own_rulesets : [];
    for (const entry of own) { changes.push(protection.ownRulesetWords(entry)); ownRulesets.push(entry); }
    if (unreadCheck) { rules.unread.push({ name, why: unreadWhy(unreadCheck.details[0]) }); protectionCause = 'unread'; }
    else if (offer.offered) {
      protectionInYes = true;
      rules.drift.push(...settingsDrift);
      // Written after the own ruleset change, only where that change leaves it needed (governance review, 28 November 2026).
      const stillNeeded = own.length ? ` where still needed after the change to the repository's own ${own.length === 1 ? 'ruleset' : 'rulesets'}` : '';
      changes.push(`${branch.toolkit_ruleset ? 'updates' : 'adds'} the "${protection.RULESET_NAME}" ruleset on the default branch${stillNeeded} (pull requests only, the programme file's required checks pinned to GitHub Actions, branches up to date before merging, merge commits only, nobody can bypass it)`);
      rules.controller.push(...workflowNotes);
      findings.push(...workflowFindings(branch));
    } else {
      // What the own ruleset changes fix is drift the yes fixes; the rest stays the owner's.
      const after = own.length && branch.own_after ? { ...branch.checks, ...branch.own_after } : branch.checks;
      // A required check no job produces waits for the controller's fix (requiring it now would block
      // every merge): neither drift the yes fixes nor a by-hand step.
      const waiting = offer.fixes ? [...offer.unproduced, ...offer.silent] : [];
      const waits = detail => waiting.some(check => detail.startsWith(`"${check}" `));
      const left = protection.SETTINGS_CHECKS.flatMap(id => (after[id]?.status === 'drift' ? after[id].details : [])).filter(detail => !waits(detail));
      rules.drift.push(...settingsDrift.filter(detail => !left.includes(detail) && !waits(detail)));
      // Each line says one thing: a setting to change by hand, a workflow for the controller, or why
      // Toolkit's ruleset is not offered.
      rules.waiting.push(...left.map(detail => `${name}, change by hand: ${detail}`));
      // The workflow problems count as the controller's fix too (INT-TK421-1574, SQAG, 5 December 2026:
      // a required job that can be skipped was all protection lacked).
      protectionForController = (waiting.length > 0 || workflowNotes.length > 0) && !left.length;
      protectionForOwner = left.length > 0;
      rules.controller.push(...workflowNotes);
      findings.push(...workflowFindings(branch));
      if (offer.fixes) heldChecks.push(...offer.unproduced, ...offer.silent);
      // Why Toolkit's ruleset waits is a note under the items, not a step counted as the owner's.
      if (offer.fixes && offer.unproduced.length) rules.held.push(`${name}: Toolkit's ruleset is not offered while no workflow job produces ${offer.unproduced.map(check => `"${check}"`).join(', ')}, since requiring it would block every merge`);
      if (offer.fixes && offer.silent.length) rules.held.push(`${name}: Toolkit's ruleset is not offered while ${offer.silent.map(check => `"${check}"`).join(', ')} does not report on every pull request, since requiring it would block those merges`);
      if (!left.length && !workflowNotes.length && !own.length && !(offer.fixes && (offer.unproduced.length || offer.silent.length))) rules.waiting.push(`${name}, check by hand: it is not confirmed`);
      if (left.length) rules.where = WHERE.protection;
    }
  }
  const secure = { on: [], drift: [], free: [], waiting: [], controller: [], unread: [], held: [] };
  // Dependency auto-merge where GitHub Free cannot protect the default branch: S7 not on the plan, or
  // waiting only on that protection (PR 1889 G2 round 2 L5).
  const FREE_AUTO_MERGE = 'dependency auto-merge, which needs default-branch protection';
  const result = reads.securityResult;
  const settingsName = 'the dependency and security settings';
  if (!result) secure.unread.push({ name: settingsName, why: 'the programme file is not in this working tree' });
  else if (result.status === 'not-applicable') { /* not a github.com repository */ }
  else if (!result.fixes) secure.unread.push({ name: settingsName, why: unreadWhy(result.unread || result.reason) });
  else if (result.status === 'conformant') {
    secure.on.push('the free dependency and security settings');
    if (result.checks?.S7?.status === 'not-on-plan') secure.free.push(FREE_AUTO_MERGE);
  } else {
    // A step Toolkit can make is named once, as its question: when this yes adds Toolkit's ruleset, the
    // finish writes it first and then turns on allow auto-merge, so what waits only on that protection is
    // drift the same yes fixes, never a step by hand. Red before (owner UAT, 4 December): question 1
    // added the ruleset while this row listed the same protection to change by hand.
    const [noAutoMerge, unprotected] = security.PROTECTION_WAITS;
    const s7 = result.checks?.S7;
    const waitsOnProtection = s7?.status === 'drift' ? s7.details.filter(detail => security.PROTECTION_WAITS.includes(detail)) : [];
    const follows = protectionInYes ? waitsOnProtection : [];
    const files = security.repositoryFileFindings(result);
    const fileNotes = files.map(finding => finding.detail);
    // Dependabot auto-merge waiting on protection is said once, as whose that protection is, and allow
    // auto-merge is never a step by hand: this yes turns it on where protection is in place, else Toolkit
    // turns it on once it is (owner decision INT-TK421-1574). As the finish says it (securityLeft): where
    // protection waits only for the controller's workflow fix, so does auto-merge. Red before (PR 1584 G2
    // L5, then SQAG on 5 December 2026): "Waiting for you: change by hand" for both lines.
    const inYes = follows.length ? follows : result.fixes.allow_auto_merge ? [noAutoMerge] : [];
    const protectionWaits = waitsOnProtection.filter(detail => !inYes.includes(detail));
    // Red before (G2 round 1, g2-1546-s4 L1): "Waiting for you: ... until default-branch protection is in
    // place" on GitHub Free, with protection unread, and with protection on but the checks not merged.
    // On GitHub Free, S7 drift is said as not available whatever its lines, so a workflow line alone (the
    // file missing or an older copy) keeps it (PR 1966 G2 round 1 L1: only the workflow drift showed).
    if (protectionCause === 'free' && s7?.status === 'drift') secure.free.push(FREE_AUTO_MERGE);
    if (protectionWaits.length) {
      const then = protectionWaits.includes(noAutoMerge) ? ', then Toolkit turns on allow auto-merge' : '';
      if (protectionCause === 'free') { /* named above */ }
      else if (protectionCause === 'unread') secure.unread.push({ name: 'dependency auto-merge, which waits on default-branch protection', why: null });
      else if (protectionCause === 'on') secure.held.push(`dependency auto-merge waits until the required checks in this working tree's programme file are merged${then}`);
      else if (protectionForController && protectionWaits.includes(unprotected)) secure.held.push(`dependency auto-merge: ${unprotected}; it waits until your controller's workflow fix above has landed${then}`);
      else secure.waiting.push(`dependency auto-merge waits until default-branch protection is ${protectionForOwner ? 'set (its step is above)' : 'in place'}${then}`);
    }
    const byHand = security.byHandNotes(result).filter(note => !waitsOnProtection.includes(note));
    secure.controller.push(...fileNotes);
    findings.push(...files);
    for (const check of Object.values(result.checks || {})) {
      if (check.status === 'drift') secure.drift.push(...check.details.filter(detail => !byHand.includes(detail) && !fileNotes.includes(detail) && !protectionWaits.includes(detail)));
      else if (check.status === 'not-on-plan') secure.free.push(...(check === s7 ? [FREE_AUTO_MERGE] : check.details));
      else if (check.status === 'unverified' && check.by_hand === true) byHand.push(...check.details);
      else if (check.status === 'unverified') secure.unread.push({ name: check.details.join('; '), why: null });
    }
    secure.waiting.push(...byHand.map(note => `change by hand: ${note}`));
    if (byHand.length) secure.where = WHERE.security;
    const turnOn = Object.entries(result.fixes).filter(([, wanted]) => wanted).map(([setting]) => security.SETTING_LABELS[setting] || setting);
    if (turnOn.length) changes.push(`turns on ${listed(turnOn)}`);
    const written = [result.files?.dependabot ? security.DEPENDABOT_REL : null, result.files?.workflow ? security.WORKFLOW_REL : null].filter(Boolean);
    if (written.length) changes.push(`writes ${listed(written)} into this working tree, for your controller to commit through a pull request`);
    if (follows.includes(noAutoMerge)) changes.push(`turns on ${security.SETTING_LABELS.allow_auto_merge} once the default-branch protection reads back, as Dependabot auto-merge needs`);
    if (!secure.drift.length && !secure.waiting.length && !secure.controller.length && !secure.unread.length && !secure.held.length) secure.on.push('the free dependency and security settings');
  }
  // The yes also files each weakness listed for the controller as its task, once (owner decision
  // INT-TK421-1399): an approval names every effect.
  if (changes.length && (rules.controller.length || secure.controller.length)) changes.push(FILES_TASKS);
  const free = rules.free.length > 0 && !rules.on.length && !rules.drift.length && !rules.waiting.length && !rules.controller.length && !rules.unread.length;
  const protectionPart = free ? { state: 'Not available on GitHub Free (private)', items: [] } : partState(rules);
  const securityPart = partState(secure);
  return {
    protection: protectionPart.state,
    free,
    security: securityPart.state,
    details: { protection: protectionPart.items, security: securityPart.items },
    fix: changes.length ? { changes, ...(ownRulesets.length ? { own_rulesets: ownRulesets } : {}), ...(dependabotRulesets.length ? { dependabot_rulesets: dependabotRulesets } : {}) } : null,
    controller: [...new Map(findings.map(finding => [finding.detail, finding])).values()],
    waits: heldChecks,
  };
}

// The settings rows with each line for the controller naming its task: filed, already open, or why it
// was not filed (`filed`: [{ note, task }], GovernanceMaintenance.fileWeaknesses). Only the text the
// owner reads gets these words: what was shown is compared without them, since the same weakness reads
// "filed" once and "already filed" after (governance bank parts).
// The failure this prevents: SQAG's summary said "Your controller fixes this in a pull request" for a
// skippable required job, and nothing was filed, because filing ran only after a settings yes (G-5).
// `tasks` says the first task a held setting waits on ({ first: number or null }, the first in the queue)
// and how many weaknesses were not filed ({ unfiled }), for the controller tasks row and the protection row.
function withTasks(settings, filed) {
  if (!settings?.details || !Array.isArray(filed) || !filed.length) return settings;
  const named = new Map(filed.map(entry => [controllerLine(entry.note), controllerLine(entry)]));
  const name = items => (items || []).map(item => named.get(item) || item);
  const taskOf = new Map(filed.map(entry => [entry.note, entry.task]));
  const waited = (settings.waits || []).map(check => {
    const finding = (settings.controller || []).find(item => item.check === check);
    return finding ? taskOf.get(finding.detail)?.number : undefined;
  }).filter(Number.isSafeInteger);
  const tasks = { first: waited.length ? waited[0] : null, unfiled: filed.filter(entry => entry.task?.state === 'not-filed').length };
  return { ...settings, details: { protection: name(settings.details.protection), security: name(settings.details.security) }, tasks };
}

// What the yes question and the turn-on's after-merge list say about filing the controller's tasks.
// Shown after the summary has filed what it lists, so it names only what is not filed yet (governance review, 28 November 2026).
const FILES_TASKS = 'files each weakness listed for your controller that is not filed yet, once, as a task under the programme parent issue, linked as a sub-issue';

// One row's state from its parts: { state, items }. The table cell stays short, each state with its
// count in a fixed order; the items are the short list shown under the table, one line each, ending
// with where on GitHub to change what only the owner can (`where`). All on is just On, and every
// part unread for the same one reason is said once, in the cell.
// The failure this prevents: SQAG's protection cell held about 12 clauses (owner UAT, 28 November 2026).
// A change to the repository's own workflow files, handed to its controller as one line, said as the
// post-merge finish says it.
const { controllerLine, heldLine } = require('./toolkit-governance-finish.cjs');
// The cell's pointer to the items under the table; the short table after a yes has none.
const LISTED_BELOW = ', listed below';

function partState({ on, drift, free, waiting, controller = [], unread, held = [], where = null }) {
  const whys = [...new Set(unread.map(item => item.why))];
  if (on.length && !drift.length && !free.length && !waiting.length && !controller.length && !unread.length && !held.length) return { state: 'On', items: [] };
  if (unread.length && whys.length === 1 && whys[0] && !on.length && !drift.length && !free.length && !waiting.length && !controller.length) return { state: `Not checked here yet: GitHub could not be read (${whys[0]})`, items: [] };
  const groups = [
    ['On', on.length, on.length ? [`On: ${listed(on)}`] : []],
    ['Drift', drift.length, drift.map(item => `Drift: ${item}`)],
    ['Not available on GitHub Free', free.length, free.map(item => `Not available on GitHub Free: ${item}`)],
    ['Waiting for you', waiting.length, waiting.map(item => `Waiting for you: ${item}`)],
    ['For your controller', controller.length, controller.map(controllerLine)],
    ['Not checked here yet', unread.length, unread.map(item => `Not checked here yet: ${item.why ? `${item.name} (${item.why})` : item.name}`)],
  ].filter(([, count]) => count > 0);
  // Only what waits for the controller's fix: counted in the cell, so it never reads as nothing to check.
  if (!groups.length && held.length) groups.push(["Held for your controller's fix", held.length, []]);
  if (!groups.length) return { state: 'Nothing to check', items: [] };
  const items = [...groups.flatMap(([, , lines]) => lines), ...held.map(item => `Held for your controller's fix: ${item}`), ...(where ? [where] : [])];
  return { state: `${groups.map(([label, count]) => `${label}: ${count} ${count === 1 ? 'item' : 'items'}`).join('; ')}${LISTED_BELOW}`, items };
}

// What the owner's yes did (GovernanceMaintenance.finish's outcome), short: what changed, each once
// and read back; then what is left, each with who acts (the repository's controller for its own code
// or CI, in a pull request; the owner only for GitHub settings only they can change; Toolkit for a
// retry). The step log stays in the run's private record, never here.
// The failure this prevents: after the owner's yes in SQAG (28 November 2026) the result was about 20
// raw lines, with one CI line three times under "change by hand" and "Waiting for you".
function fixResultLines(outcome) {
  if (!outcome || outcome.result === 'not-ready') return ['GitHub settings: not changed, because the programme file is not merged and read back here. Nothing was written.'];
  const changed = [...new Set(outcome.changed || [])];
  const unconfirmed = [...new Set(outcome.unconfirmed || [])];
  const left = [...new Set([
    ...(outcome.controller || []).map(controllerLine),
    ...(outcome.files?.length ? [`Your controller commits ${listed(outcome.files)} through a pull request: Toolkit wrote ${outcome.files.length > 1 ? 'them' : 'it'} in this working tree.`] : []),
    ...(outcome.held || []).map(heldLine),
    ...(outcome.result !== 'done' ? [`Not confirmed yet: ${outcome.reason || 'GitHub could not be written'}. Say refresh governance to try again, or toolkit governance to see what is left.`] : []),
  ])];
  const bullet = item => `- ${item.charAt(0).toUpperCase()}${item.slice(1)}`;
  const lines = [
    ...(changed.length ? ['**Changed and read back:**', ...changed.map(bullet)] : []),
    ...(unconfirmed.length ? [...(changed.length ? [''] : []), '**Written, not confirmed yet:**', ...unconfirmed.map(bullet)] : []),
  ];
  if (!lines.length) lines.push('**Nothing was changed on GitHub.**');
  if (outcome.unavailable?.length) lines.push('', `Not available on GitHub Free, so nothing was written for ${outcome.unavailable.length > 1 ? 'them' : 'it'}: ${listed(outcome.unavailable)}.`);
  if (left.length) lines.push('', '**Left to do:**', ...left.map(item => `- ${item}`));
  return lines;
}

// The line setup's last output ends with: the cloud workflow copies run Toolkit main unless the
// repository's TOOLKIT_REF variable pins them (toolkit-cloud-workflows-render.cjs), which no question asks.
const TOOLKIT_REF_LINE = 'The cloud workflows run Toolkit main; to hold this repository on one Toolkit commit, set its TOOLKIT_REF repository variable to that commit.';

// The table setup shows once at its end, after step 7 drew the parent: every row, then how to change one.
function renderFinalTable(facts) {
  const { rows } = summaryRows(facts);
  return [`**Governance is set up for ${facts.repository}.**`, '', ...tableLines(rows.map(row => [row[0], row[1], String(row[2]).endsWith(LISTED_BELOW) ? String(row[2]).slice(0, -LISTED_BELOW.length) : row[2], row[3], row[4]])),
    ...controllerLines(facts.controller), '',
    CHANGE_LATER, '', TOOLKIT_REF_LINE];
}

const CHANGE_LATER = 'To change something later, say: turn off governance, task auto-merge on or off, or change store.';

// The one line a yes to the GitHub settings shows for its two rows, in place of a second table: the
// rows' status now, as toolkit-governance.cjs #fixSettings prints it.
const SETTINGS_PARTS = [NAME.protection, NAME.security];
function settingsStatusLine(facts) {
  const statuses = summaryRows(facts).rows.filter(([part]) => SETTINGS_PARTS.includes(part)).map(([part, , state]) => `${part} ${state.split(' - ')[0]}`);
  return `Status now: ${statuses.join('; ')}.`;
}

// The rows and steps for one governed repository. `facts`:
//   repository, defaultBranch, store { repository, state } (state from the store check, or null),
//   parents [issue numbers], task { auto_merge, merge_train }, requiredChecks [names],
//   settings (settingsRows from this summary's live GitHub reads, or null where GitHub was not read),
//   unread (why GitHub was not read then), finish (the finish record's on/unavailable/held, or null),
//   drift (settings drift ids, or null),
//   files (Set of .github paths at the merged commit, or null),
//   permissions ({ checked, app, wanted, missing, stale, other, update }), app ({ variable, secret }
//   presence, or null), appCommand (the App setup line), copies ({ files } or null), stale (why the
//   merged programme file read is not fresh, or null), doneWhen (the DONE WHEN backfill's dry run:
//   { pages, missing } issue numbers, { unread: true }, or null for no row).
function summaryRows(facts) {
  const rows = [];
  const steps = [];
  // The parts whose live state could not be read here: { key, why }. Each row shows what Toolkit's own
  // records hold, then the words NOT_READ, and the run raises the list, each with why, to its agent
  // (a run offline by design, facts.offline, raises nothing: nothing failed)
  // (unreadAgentLine; toolkit-governance-parts.cjs keeps it for each session start until it is read).
  const unread = [];
  const recorded = (key, record, why, word = 'ON') => {
    if (!facts.offline) unread.push({ key, why });
    return status(word, `${record}; ${NOT_READ}`);
  };
  const task = facts.task || {};
  rows.push(choiceRow('governance', true), autoMergeRow(task));
  const store = facts.store || {};
  const storeWhy = require('./toolkit-governance-parts.cjs').STORE_WHY[store.state];
  // A saved state (store.saved: the last background check, when GitHub did not answer now) is shown as
  // that record, raised, and gives no step: no read showed it now.
  const storeAt = store.saved && store.checked_at ? ` ${String(store.checked_at).slice(0, 10)}` : '';
  if (!store.repository) steps.push({ part: NAME.store, text: 'The programme file names no evidence store. Say change store in your controller chat, and it sets one up with you.' });
  else if (storeWhy && !store.saved) steps.push({ part: NAME.store, text: `${store.repository} ${storeWhy}: ${require('./toolkit-governance-parts.cjs').STORE_STEP[store.state]}.` });
  rows.push(mandatoryRow('store', !store.repository ? status('NOT SET UP', 'the programme file names none')
    : store.saved && (store.state === 'usable' || storeWhy) ? recorded('store', `${store.repository}${storeWhy ? ` ${storeWhy}` : ''}, last read${storeAt}`, 'GitHub did not answer for it', store.state === 'usable' ? 'ON' : 'NOT SET UP')
    : store.state === 'usable' ? status('ON', store.repository)
    : storeWhy ? status('NOT SET UP', `${store.repository} ${storeWhy}`) : recorded('store', store.repository, 'GitHub did not answer for it'), 'B. Change Location'));
  // The permissions and App steps come after the settings step, though their rows come first.
  const later = [];
  const permissions = facts.permissions || {};
  const appName = permissions.app || 'this app';
  const permissionsWords = DOES.permissions(permissions.app || 'Toolkit');
  if (permissions.checked) {
    const missing = permissions.missing || 0, stale = permissions.stale || 0;
    const outdated = missing > 0 || stale > 0;
    const waiting = [missing ? `${missing} to add` : '', stale ? `${stale} old to update` : ''].filter(Boolean).join(', ');
    // The counts cover this repository's own block too whenever governance is on (permissions.repo).
    const places = permissions.repo ? 'this computer and this repository' : 'this computer';
    rows.push(mandatoryRow('permissions', outdated ? status('OUT OF DATE', `${waiting} (${places})`) : 'UPDATED', '-', permissionsWords));
    if (outdated && permissions.update) {
      const own = Number.isInteger(permissions.other) && permissions.other > 0 ? `; your ${permissions.other} own ${permissions.other === 1 ? 'line stays' : 'lines stay'} as ${permissions.other === 1 ? 'it is' : 'they are'}` : '';
      later.push({ part: `${NAME.permissions} (${appName}, ${places})`, row: NAME.permissions, text: `Lets agents run Toolkit's own commands without asking each time: it adds ${missing} Toolkit ${missing === 1 ? 'line' : 'lines'}${stale ? ` and updates ${stale} old ${stale === 1 ? 'one' : 'ones'}` : ''}${own}. Run it in PowerShell; it shows the changes and waits for Enter.`, command: permissions.update });
    }
  } else rows.push(mandatoryRow('permissions', recorded('permissions', 'added with governance', `${appName}'s settings were not found on this computer`), '-', permissionsWords));
  const app = facts.app;
  const appSet = app && app.variable === 'found' && app.secret === 'found';
  const appUnread = !app || app.variable === 'unverified' || app.secret === 'unverified';
  // An App that is set up may still lack a permission Toolkit's list gained later (toolkit-governance-app.cjs access).
  const { accessProblem, accessUnread } = require('./toolkit-governance-app.cjs');
  const appStopped = appSet ? accessProblem(app.access) : null;
  const appOn = !appStopped ? (appSet && accessUnread(app.access) ? status('ON', 'its permissions could not be read') : 'ON') : status('OUT OF DATE', 'GitHub refuses its sign-in');
  if (appStopped) later.push({ part: NAME.app, text: `${appStopped.problem[0].toUpperCase()}${appStopped.problem.slice(1)}. On GitHub, ${appStopped.steps.join('; then ')}.` });
  rows.push(mandatoryRow('app', appSet ? appOn : appUnread ? appRecorded(facts.appSaved, (record, word) => recorded('app', record, unreadWhy(app?.reason || 'gh-request-failed'), word))
    : app.variable === 'missing' && app.secret === 'missing' ? 'NOT SET UP' : status('NOT SET UP', 'partly set up')));
  if (!appSet && !appUnread && facts.appCommand) {
    later.push({ part: NAME.app, text: `Lets the cloud workflows act on GitHub. Run it in PowerShell, press Enter when it asks, then click Create and Install on GitHub.`, command: facts.appCommand });
  }
  const parents = facts.parents || [];
  // A parent with no programme state yet (facts.controller null) is not drawn by the sweep.
  const listedParents = parents.map(issue => `#${issue}`).join(', ');
  if (parents.length && facts.controller === null) steps.push({ part: NAME.parent, text: `${listedParents} has no programme state yet, so the sweep cannot draw it. Say toolkit governance to finish setup, which writes it.` });
  // The programme file update: a pull request already waiting is the step; else the question below.
  // One the controller lands under task auto-merge is listed for it under the table instead.
  const update = facts.update;
  const controllerItems = [];
  if (update?.open && update.refresh) {
    const checks = update.refresh.checks;
    steps.push({ part: 'Programme file', text: `An update waits in ${update.open.url}, but Toolkit's refresh pull request ${update.refresh.url} adds the ${listed(checks)} ${checks.length === 1 ? 'check' : 'checks'}, which that update does not list. The refresh pull request comes first (${CARD_HERE}); then tell your agent to close the update and say toolkit governance, so one update covers ${checks.length === 1 ? 'it' : 'them'} too.` });
  } else if (update?.open?.lands) controllerItems.push(`For your controller: the update in ${update.open.url} only raises min_toolkit, so with task auto-merge on your controller ${update.open.behind > 0 ? `first brings it up to date with ${update.open.base || 'main'} (it is ${update.open.behind} commit${update.open.behind === 1 ? '' : 's'} behind), then ` : ''}lands it once its checks pass, with one notice to you after. Nothing waits for you.`);
  else if (update?.open) steps.push({ part: 'Programme file', text: `An update waits in ${update.open.url}: ${CARD_HERE}.` });
  else if (update?.refresh) {
    const checks = update.refresh.checks;
    steps.push({ part: 'Programme file', text: `It is behind this Toolkit, and Toolkit's refresh pull request ${update.refresh.url} adds the ${listed(checks)} ${checks.length === 1 ? 'check' : 'checks'}: ${CARD_HERE}. Once it has merged, one pull request brings the programme file up to date, with ${checks.length === 1 ? 'that check' : 'those checks'} included.` });
  }
  else if (update?.offer) steps.push({ part: 'Programme file', text: `It is behind this Toolkit: one pull request ${updateWords(update.offer)}${update.offer.branchUnread && (update.offer.added.length || update.offer.min_toolkit) ? " (the default branch's required checks could not be read, so only Toolkit's own are added)" : ''}. Answer question 1 below.` });
  const finish = facts.settings || finishRows(facts.finish, facts.drift, facts.unread || undefined);
  // A part not read here at all shows what the programme file records: governance on sets it up.
  // A part drawn from a saved record (the turn-on record or the last background check, finish.recordOf)
  // is shown as that record and raised, never as read now (INT-TK421-1527).
  const settingsCell = (key, cell) => {
    const why = unreadOnly(cell);
    if (why) return recorded(key, 'per the programme file', why);
    const record = finish.recordOf?.[key];
    if (!record) return cell;
    const [, word = cell, detail = ''] = /^(.*?) - (.*)$/.exec(String(cell)) || [];
    return recorded(key, detail ? `${detail}, ${record}` : record, facts.unread || 'GitHub was not read', word);
  };
  if (finish.protection !== 'Nothing to check') rows.push(mandatoryRow('protection', settingsCell('protection', protectionCell(finish))));
  if (finish.security !== 'Nothing to check') rows.push(mandatoryRow('security', settingsCell('security', isAllOn(finish.security) ? 'ON' : settingsWord(finish.security))));
  // Some items read and some not: the row lists them, and the part is raised too.
  for (const [key, state] of [['protection', finish.protection], ['security', finish.security]]) {
    if (!facts.offline && !unread.some(entry => entry.key === key) && /(^|; )Not checked here yet/.test(String(state))) unread.push({ key, why: 'some of it could not be read from GitHub' });
  }
  // What the short cells count, listed under the table.
  const details = [[NAME.protection, finish.details?.protection || []], [NAME.security, finish.details?.security || []], ['Programme file', controllerItems]].filter(([, items]) => items.length);
  // Settings drift Toolkit fixes: asked after the programme file update, when that is asked too.
  if (finish.fix) steps.push({ part: 'GitHub settings', text: `They have drifted from what governance needs, as the table shows, and one yes fixes them the way a turn-on sets them up. Answer question ${questionNumbers(facts).fix} below.` });
  steps.push(...later);
  // The controller's live lanes, from this computer's controller settings file, where it has one.
  if (facts.liveLanes === 'uncapped') rows.push(mandatoryRow('lanes', status('ON', 'no cap'), 'B. Change'));
  else if (Number.isSafeInteger(facts.liveLanes) && facts.liveLanes > 0) rows.push(mandatoryRow('lanes', status('ON', facts.liveLanesDefault ? `${facts.liveLanes} (Toolkit's default until a takeover makes the file here)` : String(facts.liveLanes)), 'B. Change'));
  else if (facts.liveLanes === 'unreadable') rows.push(mandatoryRow('lanes', status('NOT AVAILABLE', 'the file here is not readable'), 'B. Change'));
  // The parts below show only while they need something.
  // A programme file with no parent, or no required checks and no update that adds some: no Toolkit
  // command changes it, so the step is the controller's programme file pull request.
  if (!parents.length) {
    rows.push(mandatoryRow('parent', 'NOT SET UP'));
    steps.push({ part: NAME.parent, row: NAME.parent, text: 'The programme file names no parent issue. Tell your controller, which prepares the programme file pull request that adds one for you to merge.' });
  }
  else if (facts.controller === null) rows.push(mandatoryRow('parent', status('NOT SET UP', `${listedParents}: no programme state yet`)));
  const checks = facts.requiredChecks || [];
  if (!checks.length) {
    rows.push(mandatoryRow('checks', status('NOT SET UP', 'none listed')));
    if (!update?.offer?.added?.length && !update?.open && !update?.refresh) steps.push({ part: NAME.checks, row: NAME.checks, text: 'The programme file lists no required checks. Tell your controller, which prepares the programme file pull request that lists them for you to merge.' });
  }
  for (const [key, entries, options] of [['workflows', WORKFLOW_FILES, { defaultBranch: facts.defaultBranch }], ['guards', GUARD_FILES, {}]]) {
    const present = presenceRow(entries, facts.files, options);
    if (present.state === 'Not read') rows.push(mandatoryRow(key, recorded(key, 'copied by setup', 'the merged commit could not be read here')));
    else if (!present.missing.length) rows.push(mandatoryRow(key, 'ON'));
    else {
      rows.push(mandatoryRow(key, present.state));
      // Every row that is not ON names its step: Toolkit's refresh pull request adds the missing copies,
      // except a plain-text check with no settings or baseline yet, which the plain-text installer adds.
      const installer = entries.filter(entry => entry.installer && present.missing.includes(entry.name) && facts.plainTextReady !== true).map(entry => entry.name);
      const refreshed = present.missing.filter(name => !installer.includes(name));
      const texts = [];
      if (refreshed.length) {
        const what = `The ${listed(refreshed)} ${refreshed.length === 1 ? 'is' : 'are'} missing on the default branch.`;
        const it = refreshed.length === 1 ? 'it' : 'them';
        texts.push(update?.refresh ? `${what} Toolkit's refresh pull request ${update.refresh.url} adds ${it}: ${CARD_HERE}.`
          : `${what} Your agent opens Toolkit's refresh pull request, which adds ${it}; merge it, then say toolkit governance.`);
      }
      if (installer.length) texts.push(`The ${listed(installer)} is missing on the default branch. Your agent runs Toolkit's plain-text installer on a branch (${PLAIN_TEXT_INSTALL}), which adds it with any settings and starting baseline it lacks, and opens its pull request; merge it, then say toolkit governance.`);
      steps.push({ part: NAME[key], row: NAME[key], text: texts.join(' ') });
    }
  }
  // The controller's tasks for the CI weaknesses show only while one is not filed yet; the filed ones
  // are named in the lines under the table.
  const controllers = (facts.settings?.controller || []).length;
  const tasks = facts.settings?.tasks || {};
  if (controllers && tasks.unfiled) {
    const count = `${controllers} ${controllers === 1 ? 'task' : 'tasks'}`;
    rows.push(mandatoryRow('controller-tasks', status('OUT OF DATE', `${count}${parents.length ? ` under #${parents[0]}` : ' for your controller'}; ${tasks.unfiled} not filed yet`)));
  }
  // The copies older setups left: cleaned on the owner's word, or held or stopped with the reason.
  const copies = facts.copies;
  if (copies && copies.files > 0) {
    const left = `${copies.files} ${copies.files === 1 ? 'file' : 'files'} left`;
    rows.push(mandatoryRow('copies', status('OUT OF DATE', copies.held ? `${left}, cleanup held. Not removed yet: ${copies.held}. ${copies.step}`
      : copies.refused ? `${left}, cleanup cannot run. Not removed yet: ${copies.refused}` : `${left}; say clean up copies`)));
  }
  // The DONE WHEN backfill's dry run (toolkit-governance-done-when.cjs): converted on the owner's word.
  const doneWhen = facts.doneWhen;
  if (doneWhen) {
    const issues = numbers => numbers.map(number => `#${number}`).join(', ');
    const pages = doneWhen.pages || [], missing = doneWhen.missing || [];
    if (doneWhen.unread) rows.push(mandatoryRow('done-when', recorded('done-when', 'kept by the sweep', 'the task pages could not be read')));
    else if (pages.length || missing.length) {
      rows.push(mandatoryRow('done-when', status('OUT OF DATE', [pages.length ? `${pages.length} ${pages.length === 1 ? 'page has' : 'pages have'} plain rows (${issues(pages)})${rowConversionOffered(facts) ? '; say convert done-when rows' : ', for your controller to convert'}` : '',
        ...(missing.length ? [`${missing.length} without rows for the controller to write (${issues(missing)})`] : [])].filter(Boolean).join('; '))));
    }
  }
  // What waits for the owner: each step, each "Waiting for you" setting, the copies cleanup and the DONE WHEN
  // pages. The top line counts these, so it never says ready beside one (the controller's tasks do not count).
  const waiting = [
    ...steps.map(step => step.row || step.part),
    ...details.flatMap(([part, items]) => items.filter(item => item.startsWith('Waiting for you')).map(() => part)),
    ...(copies && copies.files > 0 ? [NAME.copies] : []),
    ...(rowConversionOffered(facts) ? [NAME['done-when']] : []),
  ];
  return { rows, steps, details, waiting, unread };
}

// A row read nowhere live says so after the value Toolkit's records hold (INT-TK421-1527): never a
// status word of its own, never shown as read.
const NOT_READ = 'not read just now';

// The App row when GitHub could not be read: this computer's last read of it, where one is saved
// (toolkit-governance-parts.cjs saved: { app, checked_at }), else the programme file's record: governance
// on asks for it (never NOT SET UP, which no read showed). raise(record, word).
function appRecorded(saved, raise) {
  const app = saved?.app;
  const at = saved?.checked_at ? ` ${String(saved.checked_at).slice(0, 10)}` : '';
  if (app && app.variable === 'found' && app.secret === 'found') return raise(`last read${at}`, 'ON');
  if (app && app.variable === 'missing' && app.secret === 'missing') return raise(`last read${at}`, 'NOT SET UP');
  if (app && (app.variable === 'missing' || app.secret === 'missing')) return raise(`partly, last read${at}`, 'NOT SET UP');
  return raise('per the programme file', 'ON');
}

// Why a settings cell was read nowhere (all of it "Not checked here yet", which settingsWord marks), or
// null when any of it was read.
function unreadOnly(cell) {
  const text = String(cell);
  const head = `${UNREAD_MARK} - `;
  if (!text.startsWith(head)) return null;
  const why = text.slice(head.length);
  const inner = /^GitHub could not be read \((.*)\)$/.exec(why);
  return inner ? inner[1] : why;
}

// The run's words to its own agent, added to its Agents line, while any row was not read
// (INT-TK421-1527): the agent finds out why and fixes it, and asks the owner only for a step that is
// truly theirs.
function unreadAgentLine(unread) {
  if (!unread?.length) return null;
  const parts = [...new Set(unread.map(entry => NAME[entry.key] || entry.key))];
  const whys = [...new Set(unread.map(entry => entry.why))];
  return `Also: Toolkit could not read ${listed(parts)} just now (${whys.join('; ')}), so ${parts.length === 1 ? 'its row shows' : 'their rows show'} what Toolkit's own records hold, not a live read. Find out why and fix it yourself (the GitHub sign-in with gh auth status, the network, the app's settings file); ask the owner only for a step that is truly theirs, as a plain ask. Then run this command again to read them; until they are read, each session start here names them.`;
}

// The controller is not a part of the setup, so it has no table row: under the table, one Next line
// while the parent has programme state and no controller holds it (the failure it prevents: a final
// table that read Controller Disabled, as if setup had left a part off, owner test 30 Nov 2026).
// `parent` is the parent document (programme.cjs ownerParentHolder): undefined where it is not read here,
// null with no parent state yet (setup is not finished, and the Parent issue step says so), else
// { holder, epoch }. 'toolkit-setup' is the reserved setup holder (programme-state.cjs SETUP_HOLDER), which
// counts as no controller.
const NEXT_CONTROLLER = 'Next: type controller takeover in a new chat.';
function controllerLines(parent) {
  return parent && typeof parent === 'object' && !realHolder(parent.holder) ? ['', NEXT_CONTROLLER] : [];
}
const realHolder = holder => typeof holder === 'string' && holder !== '' && holder !== 'toolkit-setup';

// Whether the owner is offered the DONE WHEN backfill: pages with plain rows to convert, and no real
// controller holding the parent (facts.controller is the parent document's { holder, epoch }, or null or
// undefined). Under one, the pages its refresh draws are its own, and the sweep's
// DONE_WHEN_ROWS_MISSING finding already asks it (setup in a second chat never changes what a
// working controller holds). No holder yet, the setup-only holder or a holder not read here: offered.
function rowConversionOffered(facts) {
  const doneWhen = facts?.doneWhen;
  return Boolean(doneWhen && !doneWhen.unread && (doneWhen.pages || []).length) && !realHolder(facts.controller?.holder);
}

// A settings state reads fully On (one count, or a single On line) with nothing to change, read or waiting.
const isAllOn = state => /^On(?::|$)/.test(String(state)) && !/Drift|Waiting for you|For your controller|Not available on GitHub Free|Not checked here yet/.test(String(state));

// A part read nowhere: summaryRows shows what the records hold in its place (settingsCell), so this
// mark never reaches the table.
const UNREAD_MARK = 'UNREAD';

// A settings row's Status from its part state (partState): UNREAD_MARK where all of it is unread, NOT
// AVAILABLE where GitHub Free is all that stops it, else OUT OF DATE, each with the state after it.
function settingsWord(state) {
  const text = String(state);
  const one = /^(Not checked here yet|Not available on GitHub Free)(?:: | )([^;]*)$/.exec(text);
  if (one) return status(one[1] === 'Not checked here yet' ? UNREAD_MARK : 'NOT AVAILABLE', one[2].replace(/^\((.*)\)$/, '$1'));
  return status('OUT OF DATE', text);
}

// Branch protection's Status: NOT AVAILABLE on GitHub Free, where the local guards stand in; ON; the
// task it waits on (when only a controller's task holds it); else the reason it is not on.
function protectionCell(finish) {
  if (finish.free) return status('NOT AVAILABLE', 'GitHub Free (private): local guards stand in');
  if (isAllOn(finish.protection)) return 'ON';
  const first = finish.tasks?.first;
  if (first && !/(^|; )(Drift|Waiting for you|Not checked here yet|Not available on GitHub Free)/.test(finish.protection)) return status('OUT OF DATE', `waits for task #${first} (first in the queue)`);
  return settingsWord(finish.protection);
}

// What the summary shows, part by part, for naming what changed when a reply comes after it did
// (toolkit-governance-bank.cjs shownParts): [[part name, what it showed]], each table row with its
// listed details and its step, then the programme file and GitHub settings with their step and question.
function summaryParts(facts) {
  const { rows, steps, details } = summaryRows(facts);
  const parts = new Map(rows.map(([part, , state]) => [part, { state, listed: (details.find(([name]) => name === part) || [null, []])[1] }]));
  const add = (part, key, value) => parts.set(part, { ...(parts.get(part) || {}), [key]: value });
  for (const step of steps) add(step.row || step.part, 'step', step.text);
  add('Programme file', 'question', facts.update?.offer && !facts.update.open ? facts.update.offer : null);
  add('GitHub settings', 'question', facts.settings?.fix || null);
  return [...parts];
}

// The questions the summary asks, numbered in order: the programme file update, then the settings fix.
function questionNumbers(facts) {
  const update = Boolean(facts.update?.offer && !facts.update.open);
  const fix = Boolean(facts.settings?.fix);
  return { update: update ? 1 : null, fix: fix ? (update ? 2 : 1) : null };
}

// The owner's steps as the summary shows them: each a bold-labelled point, then its command.
function stepLines(steps, { after = false } = {}) {
  const it = steps.filter(step => step.command).length === 1 ? 'it' : 'them';
  return [
    ...steps.flatMap(step => [...ownerFormat.pointLines({ points: [{ label: step.part, text: step.text }] }), '', ...(step.command ? [...fenced(step.command), ''] : [])]),
    ...(steps.some(step => step.command) ? [after ? `When you have run ${it}, say toolkit governance.` : `Say done when you have run ${it}.`, ''] : []),
  ];
}

// The reply after an answer restates every step still left, from the facts as that answer leaves them.
// A question still open is asked by the summary, with its own reply ticket, so its step says to ask
// for it. The failure this prevents (owner UAT, 4 December): the reply named only what the answer did,
// and the steps still left went unsaid until the owner asked again.
function stepsLeftLines(facts) {
  const { steps } = summaryRows(facts);
  if (!steps.length) return ['Nothing else is left.'];
  const asked = steps.map(step => ({ ...step, text: step.text.replace(/ Answer question \d below\.$/, ' Say toolkit governance, and the summary asks it.') }));
  return ['**Still left:**', ...stepLines(asked, { after: true })].filter((line, index, all) => !(line === '' && index === all.length - 1));
}

// The owner-facing summary. `held` is whether governance actions are held until setup is complete
// (toolkit-governance-ready.cjs: the merged programme file asks for the hold and a part is gone).
function renderSummary(facts, { held = false } = {}) {
  const { rows, steps, details, waiting } = summaryRows(facts);
  const top = waiting.length
    ? `**Governance: on, not ready: ${waiting.length} ${waiting.length === 1 ? 'step' : 'steps'} left.**${held ? ' Programme records, gate records and task auto-merge are held until then.' : ''}`
    : '**Governance: on and ready.**';
  return [
    top,
    ...(waiting.length ? [`Waiting for you: ${listed([...new Set(waiting)])}.`] : []),
    '',
    ...stepLines(steps),
    ...tableLines(rows),
    ...controllerLines(facts.controller),
    '',
    ...details.flatMap(([part, items]) => [`**${part}:**`, ...items.map(item => `- ${item}`), '']),
    ...(facts.stale ? [`GitHub could not be read just now (${facts.stale}), so the programme file values are the ones this computer last read.`, ''] : []),
    CHANGE_LATER,
    // In the owner's question shape (toolkit-owner-format.cjs); parseChange reads the replies.
    ...(questionNumbers(facts).update ? ['', ...ownerFormat.questionLines({ number: questionNumbers(facts).update, text: 'Bring the programme file up to date?', choices: [
      { label: 'Yes', recommended: true, reason: `one pull request ${updateWords(facts.update.offer)}. Nothing else changes, and it applies only after you merge it.` },
      { label: 'No', reason: 'nothing is written, and Toolkit asks again next time.' },
    ] })] : []),
    ...(questionNumbers(facts).fix ? ['', ...ownerFormat.questionLines({ number: questionNumbers(facts).fix, text: 'Fix the drifted GitHub settings?', choices: [
      { label: 'Yes', recommended: true, reason: `Toolkit ${listed(facts.settings.fix.changes)}, then reads each one back. Nothing else changes.` },
      { label: 'No', reason: 'nothing is written, and Toolkit asks again next time.' },
    ] })] : []),
  ].join('\n');
}

// A change the owner asked for in words after the summary: { governance: 'off' } | { taskAutoMerge }
// | { changeStore: true } | { cleanCopies: true } | { convertRows: true } | { update: 'yes' | 'no' }
// | { fix: 'yes' | 'no' }, or an AnswerError. `copies`, `rows`, `update` and `fix` say whether the
// summary offers the cleanup, the DONE WHEN backfill, the programme file update and the settings fix.
// Their questions are numbered as questionNumbers numbers them; with two open, an answer names its
// number, one at a time.
function parseChange(text, { copies = false, rows = false, update = false, fix = false } = {}) {
  const { AnswerError } = require('./toolkit-governance-journey.cjs');
  const questions = [update ? 'update' : null, fix ? 'fix' : null].filter(Boolean);
  const asked = questions.length === 2 ? ', or answer question 1 or 2 with A or B, one at a time (for example 2A)' : questions.length ? ', or answer question 1 with A or B' : '';
  const said = String(text ?? '').trim();
  const refused = () => new AnswerError(`This was not read as a change: "${said.slice(0, 60)}". Say turn off governance, task auto-merge on or off, or change store${asked}.`);
  // Plain characters only, as the step reader reads them (toolkit-governance-journey.cjs parseStep): a
  // look-alike letter, an invisible character or a line break is not a change.
  if (said.length > 200 || !/^[\x20-\x7e]+$/.test(said)) throw refused();
  const lower = said.replace(/[.!]+$/, '').toLowerCase().replace(/ +/g, ' ');
  if (/^(?:turn (?:it )?off governance|turn governance off|governance off)$/.test(lower)) return { governance: 'off' };
  const merge = /^(?:turn )?(?:task )?auto[ -]?merge(?: with merge trains?)? ?(?:=|:)? ?(on|off|yes|no)$/.exec(lower) || /^turn (on|off) (?:task )?auto[ -]?merge$/.exec(lower);
  if (merge) return { taskAutoMerge: ['on', 'yes'].includes(merge[1]) ? 'on' : 'off' };
  if (/^change (?:the )?store$/.test(lower)) return { changeStore: true };
  if (copies && /^clean ?up (?:the )?(?:instruction )?copies$/.test(lower)) return { cleanCopies: true };
  if (rows && /^convert (?:the )?done[ -]?when rows$/.test(lower)) return { convertRows: true };
  // A letter after its question's number as printed (1A, 1 A, 1. A, 2.b), or alone with one question open.
  const numbered = /^(\d)(?: ?\. ?| )?(?:(a)(?:\W+yes)?|b(?:\W+no)?)$/.exec(lower);
  if (numbered && questions[Number(numbered[1]) - 1]) return { [questions[Number(numbered[1]) - 1]]: numbered[2] ? 'yes' : 'no' };
  const bare = /^(?:(a)(?:\W+yes)?|(yes)|b(?:\W+no)?|no)$/.exec(lower);
  if (bare && questions.length === 1) return { [questions[0]]: bare[1] || bare[2] ? 'yes' : 'no' };
  if (update && /^(?:update|bring) (?:the )?programme file(?: up to date)?$/.test(lower)) return { update: 'yes' };
  if (fix && /^fix (?:the )?(?:drifted )?(?:github )?settings$/.test(lower)) return { fix: 'yes' };
  throw refused();
}

module.exports = Object.freeze({ namedMerge, stepsLeftLines, NOT_READ, unreadAgentLine, DOES, FILES_TASKS, TABLE_HEADER, TOOLKIT_REF_LINE, proposalTable, tableLines, WHERE, branchRequiredChecks, summaryParts, finishRows, fixResultLines, mergedFiles, mergedOwnChecks, plainTextReady, parseChange, programmeUpdate, programmeUpdateText, questionNumbers, renderFinalTable, renderSummary, rowConversionOffered, settingsRows, settingsStatusLine, summaryRows, updateWords, withTasks });
