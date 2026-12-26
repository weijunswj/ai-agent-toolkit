'use strict';

// The governance summary (INT-TK421-1386): what `toolkit governance` shows in a governed repository,
// the guided setup's last step included: one top line (on and ready, or how many steps are left and what is
// held), one settings table, what is still outdated with who fixes each item, then everything the owner has
// to do: the steps left with their commands in PowerShell blocks (Toolkit permissions first, then the GitHub
// App), the questions one yes answers, and last, in bold, what they do next. A row is changed by its number ("change 1.7")
// or in words: turn off governance, task auto-merge on or off, change store.
//
// The failure this prevents: the old bank showed a governed repository as a table of codes to answer
// (1.2=B), listed the owner's own permission lines as raw commands, and never said in one place what
// was set up and what was still missing.
//
// The table is the owner's design (toolkit-governance-table.cjs). It does not list everything that
// comes with governance: a part beyond the owner's rows shows only while it needs something.

const fenced = command => ['```powershell', command, '```'];
const { ownerFormat } = require('./toolkit-owner-format.cjs');
const { DOES, NAME, NUMBER, TABLE_HEADER, NOT_READ, CURRENT, status, wordOf, outdated, choiceRow, tableRow, tableLines, autoMergeRow, proposalTable } = require('./toolkit-governance-table.cjs');
const { WORKFLOW_FILES, GUARD_FILES, FILES } = require('./toolkit-governance-workflows.cjs');
const listed = items => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items[0] || '');

const PLAIN_TEXT_INSTALL = 'install-plain-text-check.cjs --workflow, in the secure-ci-cd skill';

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

// The cloud workflow and guard files on the default branch, and whether GitHub runs each one (`live`:
// toolkit-governance-workflows.cjs workflowState): { state (the words), on, missing, off and unlisted
// (names) }. ON only when every one is there and GitHub runs it. Some on reads "<n> OF <m> ON - Missing:
// <parts>" (owner wording); none on, "NOT SET UP - Missing: <parts>" or "OFF - ...". `live` null or unread
// leaves the state null: the files alone never say ON.
function presenceRow(entries, files, live, { defaultBranch = null } = {}) {
  const none = { state: null, missing: [], on: [], off: [], unlisted: [] };
  if (!files) return none;
  const wanted = entries.filter(entry => !entry.main || defaultBranch === 'main').map(entry => ({ name: entry.name, file: entry.file }));
  const names = list => list.map(entry => entry.name);
  const there = wanted.filter(entry => files.has(entry.file));
  const missing = names(wanted.filter(entry => !files.has(entry.file)));
  if (!live || live.unread) return { ...none, missing };
  const isOff = entry => !live.actions || live.off.some(item => item.file === entry.file);
  const on = names(there.filter(entry => !isOff(entry) && live.active.has(entry.file)));
  const off = names(there.filter(isOff));
  const unlisted = names(there.filter(entry => !isOff(entry) && !live.active.has(entry.file)));
  if (on.length === wanted.length) return { ...none, state: 'ON', on };
  const why = [missing.length ? `Missing: ${listed(missing)}` : '', !live.actions && there.length ? 'GitHub Actions is switched off here' : off.length ? `Switched off on GitHub: ${listed(off)}` : '', unlisted.length ? `GitHub does not run yet: ${listed(unlisted)}` : ''].filter(Boolean).join('; ');
  return { state: status(on.length ? `${on.length} OF ${wanted.length} ON` : there.length ? 'OFF' : 'NOT SET UP', why), missing, on, off, unlisted };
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
  security: 'Where on GitHub: the repository\'s Settings, then the security settings in its sidebar (Advanced Security, or Code security on some accounts), for scanning and Dependabot; Settings, then General, under Pull Requests, for auto-merge and deleting merged branches',
  actions: 'Where on GitHub: the repository\'s Actions tab, then the workflow in the list on the left, then its menu (three dots), then Disable workflow',
});

// The rows from the live reads (`reads`: conformance.settingsReads's rulesetResult, protectionResult
// and securityResult, and keepState, the programme state ruleset's verdict where the merged programme
// file keeps state, else null; branchRead, the default branch's protection read, where the programme
// file lists no required checks, else null; workflows, whether GitHub runs Toolkit's workflows): each part On, drifted (what differs), Not available on GitHub Free,
// Waiting for you (a change only the owner can make) or Not checked here yet (GitHub could not be read,
// with why). `fix` lists what one yes changes, the same writes a turn-on's post-merge finish makes
// (toolkit-governance-migration.cjs finish), or is null when nothing drifted that Toolkit fixes.
// `controller` is each weakness listed for the repository's controller ({ kind, check, file, detail }),
// for the summary to file as its task (withTasks). `autoMerge` is what GitHub says about the saved
// auto-merge choice (toolkit-governance-table.cjs autoMergeRow), and `left` who fixes what is left of each
// part ({ yes, notes (the controller's), owner, held, unread }), for the outdated list.
function settingsRows(reads) {
  const { protectionOffer, workflowNotes: workflowsOf, workflowFindings } = require('./toolkit-governance-migration.cjs');
  const rulesets = require('./toolkit-governance-ruleset.cjs');
  const protection = require('./toolkit-governance-protection.cjs');
  const security = require('./toolkit-governance-security.cjs');
  const changes = [];
  // What each part of the fix changes, by the part's name, so a yes to the fix is spent once any part of it
  // reads back in place (toolkit-governance-standing.cjs inPlace, which reads these names).
  const fixParts = {};
  const offerPart = (part, change) => { changes.push(change); fixParts[part] = change; };
  const ownRulesets = [];
  const dependabotRulesets = [];
  const rules = { on: [], drift: [], free: [], waiting: [], after: [], controller: [], unread: [], held: [] };
  const findings = [];
  // The checks a held setting waits on: the controller's task for each names what it waits for.
  const heldChecks = [];
  const rulesetPart = (result, { key, on, missing, change }) => {
    if (!result || result.status === 'not-applicable') return;
    if (result.status === 'present') rules.on.push(on);
    else if (result.status === 'not-enforceable') rules.free.push(on);
    else if (result.status === 'missing') { rules.drift.push(missing); offerPart(`ruleset:${key}`, change); }
    else if (result.status === 'old-shape') {
      // Each one named, the repository's own included: the yes changes exactly the ones shown.
      for (const entry of result.old) {
        rules.drift.push(`the "${entry.name}" ruleset stops Dependabot updating its own pull requests`);
        offerPart(`ruleset:old-${entry.id}`, `leaves Dependabot's own branches out of ${entry.toolkit ? 'the' : 'the repository\'s own'} "${entry.name}" ruleset, so Dependabot can update its pull requests (every other branch stays covered)`);
        if (!entry.toolkit) dependabotRulesets.push({ id: entry.id, name: entry.name });
      }
    }
    else rules.unread.push({ name: on, why: unreadWhy(result.reason) });
    // Another ruleset that still stops Dependabot is the owner's (or its organisation's) to change.
    for (const entry of Array.isArray(result.blocked_by) ? result.blocked_by : []) {
      rules.waiting.push(`${rulesets.blockerName(entry)} stops Dependabot updating its own pull requests, change by hand: leave ${rulesets.DEPENDABOT_BRANCHES} out of it`);
      rules.where = WHERE.protection;
    }
  };
  rulesetPart(reads.rulesetResult, { key: 'no-force-push', on: 'the no-force-push ruleset', missing: 'no ruleset blocks force pushes', change: `adds the "${rulesets.RULESET_NAME}" ruleset (every branch but Dependabot's own, no bypass)` });
  rulesetPart(reads.keepState, { key: 'keep-state', on: 'the ruleset that keeps the programme state branch', missing: 'no ruleset keeps the programme state branch', change: `adds the "${rulesets.KEEP_STATE_RULESET_NAME}" ruleset (that branch only, no deletion, no bypass)` });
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
  // or it is on but was checked against required checks that have changed on GitHub since.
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
      // The programme file's own step or question adds the checks, so nothing here is for the owner on GitHub.
      rules.after.push(merge.length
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
    for (const entry of own) { offerPart(`own:${entry.id}`, protection.ownRulesetWords(entry)); ownRulesets.push(entry); }
    if (unreadCheck) { rules.unread.push({ name, why: unreadWhy(unreadCheck.details[0]) }); protectionCause = 'unread'; }
    else if (offer.offered) {
      protectionInYes = true;
      rules.drift.push(...settingsDrift);
      // Written after the own ruleset change, only where that change leaves it needed (governance review, 28 November 2026).
      const stillNeeded = own.length ? ` where still needed after the change to the repository's own ${own.length === 1 ? 'ruleset' : 'rulesets'}` : '';
      offerPart('protection:default-branch', `${branch.toolkit_ruleset ? 'updates' : 'adds'} the "${protection.RULESET_NAME}" ruleset on the default branch${stillNeeded} (pull requests only, the programme file's required checks pinned to GitHub Actions, branches up to date before merging, merge commits only, nobody can bypass it)`);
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
  const secure = { on: [], drift: [], free: [], waiting: [], after: [], controller: [], unread: [], held: [] };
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
      else if (protectionCause === 'on') secure.unread.push({ name: `dependency auto-merge (${security.CHECKS_CHANGED})`, why: null });
      else if (protectionForController && protectionWaits.includes(unprotected)) secure.held.push(`dependency auto-merge: ${unprotected}; it waits until your controller's workflow fix above has landed${then}`);
      else (rules.after.length ? secure.after : secure.waiting).push(`dependency auto-merge waits until default-branch protection is ${protectionForOwner ? 'set (its step is above)' : 'in place'}${then}`);
    }
    const byHand = security.byHandNotes(result).filter(note => !waitsOnProtection.includes(note));
    secure.controller.push(...fileNotes);
    findings.push(...files);
    for (const check of Object.values(result.checks || {})) {
      if (check.status === 'drift') secure.drift.push(...check.details.filter(detail => !byHand.includes(detail) && !fileNotes.includes(detail) && !protectionWaits.includes(detail)));
      else if (check.status === 'not-on-plan') secure.free.push(...(check === s7 ? [FREE_AUTO_MERGE] : check.details));
      else if (check.status === 'unverified' && check.by_hand === true) byHand.push(...check.details);
      // Protection unconfirmed only because of the repository's own workflow files (S7's cause, which
      // names each file and line): the controller's fix above, never "not read", which sent agents to
      // check the sign-in and the network (SQAG takeover review A1, 18 December 2026).
      else if (check.status === 'unverified' && check === s7 && Array.isArray(s7.cause)) secure.held.push(`${check.details.join('; ')}; it waits until your controller's workflow fix has landed`);
      else if (check.status === 'unverified') secure.unread.push({ name: check.details.join('; '), why: null });
    }
    secure.waiting.push(...byHand.map(note => `change by hand: ${note}`));
    if (byHand.length) secure.where = WHERE.security;
    const turnedOn = Object.entries(result.fixes).filter(([, wanted]) => wanted).map(([setting]) => setting);
    const turnOn = turnedOn.map(setting => security.SETTING_LABELS[setting] || setting);
    for (const setting of turnedOn) fixParts[`security:${setting}`] = setting;
    if (turnOn.length) changes.push(`turns on ${listed(turnOn)}`);
    const written = [result.files?.dependabot ? security.DEPENDABOT_REL : null, result.files?.workflow ? security.WORKFLOW_REL : null].filter(Boolean);
    if (written.length) offerPart('files:working-tree', `writes ${listed(written)} into this working tree, for your controller to commit through a pull request`);
    if (follows.includes(noAutoMerge)) offerPart('security:allow_auto_merge', `turns on ${security.SETTING_LABELS.allow_auto_merge} once the default-branch protection reads back, as Dependabot auto-merge needs`);
    if (!secure.drift.length && !secure.waiting.length && !secure.after.length && !secure.controller.length && !secure.unread.length && !secure.held.length) secure.on.push('the free dependency and security settings');
  }
  // Toolkit's workflows GitHub has switched off: the same yes switches each one on.
  const switchedOff = reads.workflows?.off || [];
  for (const entry of switchedOff) fixParts[`workflow:${entry.file}`] = entry.name;
  if (switchedOff.length) changes.push(`switches ${listed(switchedOff.map(entry => `the ${entry.name} workflow`))} back on at GitHub`);
  // The yes also files each weakness listed for the controller as its task, once (owner decision
  // INT-TK421-1399): an approval names every effect.
  if (changes.length && (rules.controller.length || secure.controller.length)) changes.push(FILES_TASKS);
  const leftOf = part => ({ yes: part.drift.length > 0 && changes.length > 0, notes: part.controller, owner: part.waiting.length > 0, after: Boolean(part.after?.length), held: part.held.length > 0, unread: part.unread.length > 0 });
  const free = rules.free.length > 0 && !rules.on.length && !rules.drift.length && !rules.waiting.length && !rules.after.length && !rules.controller.length && !rules.unread.length;
  const protectionPart = free ? { state: 'Not available on GitHub Free (private)', items: [] } : partState(rules);
  const securityPart = partState(secure);
  return {
    protection: protectionPart.state,
    free,
    security: securityPart.state,
    details: { protection: protectionPart.items, security: securityPart.items },
    left: { protection: leftOf(rules), security: leftOf(secure) },
    autoMerge: autoMergeLive(result, protectionCause, protectionInYes, reads.workflows),
    workflows: reads.workflows || null,
    fix: changes.length ? { changes, ...(switchedOff.length ? { workflows: switchedOff } : {}), ...(ownRulesets.length ? { own_rulesets: ownRulesets } : {}), ...(dependabotRulesets.length ? { dependabot_rulesets: dependabotRulesets } : {}) } : null,
    fixParts,
    controller: [...new Map(findings.map(finding => [finding.detail, finding])).values()],
    waits: heldChecks,
  };
}

// Who fixes a switched-off GitHub Actions, and a workflow GitHub does not list yet, in every row they stop.
const ACTIONS_WHO = 'you, with the GitHub Actions step below';
const LISTS_LATER = 'GitHub, which lists a new workflow shortly after its merge';

// What GitHub says about the saved auto-merge choice: { state: 'on' | 'off' | 'free' | 'unread', why, allowed }
// from the security settings read (S7: the workflow file, GitHub's setting and the protection it needs) and
// from whether GitHub runs that workflow, the same read the Cloud workflows row shows. The failure this
// prevents: this row said ON while that one said the dependency auto-merge workflow was switched off.
// Where it is off, `who` names who fixes each cause: 'yes' (the settings question), 'waits' (it follows
// branch protection), 'controller', 'actions' (the GitHub Actions step) or 'github' (a workflow just merged).
// `unread` is why the workflow list was not read beside a cause that was.
const AUTO_MERGE_WORKFLOW = WORKFLOW_FILES.filter(entry => entry.file === FILES.dependencyAutoMerge);
function autoMergeLive(result, protectionCause, protectionInYes, runs) {
  const said = autoMergeSettings(result, protectionCause, protectionInYes);
  // Nothing merges through the workflow on GitHub Free, and an unread setting is already said as unread.
  if (said.state === 'free' || said.state === 'unread') return said;
  const run = presenceRow(AUTO_MERGE_WORKFLOW, new Set([FILES.dependencyAutoMerge]), runs);
  if (run.state === null) {
    const unread = `GitHub was not read (${unreadWhy(runs?.unread)})`;
    return said.state === 'off' ? { ...said, unread } : { ...said, state: 'unread', why: unread };
  }
  // GitHub lists no workflow whose file is missing, which the settings read already names.
  if (run.state === 'ON' || (run.unlisted.length && said.state === 'off')) return said;
  const who = !runs.actions ? 'actions' : run.off.length ? 'yes' : 'github';
  const cause = !runs.actions ? 'GitHub Actions is switched off here' : run.off.length ? `switched off on GitHub: ${listed(run.off)}` : `GitHub does not run yet: ${listed(run.unlisted)}`;
  return { ...said, state: 'off', why: [said.why, cause].filter(Boolean).join('; '), who: [...new Set([...(said.who || []), who])] };
}
function autoMergeSettings(result, protectionCause, protectionInYes) {
  const security = require('./toolkit-governance-security.cjs');
  const s7 = result?.checks?.S7;
  const read = result?.settings?.allow_auto_merge;
  const allowed = typeof read === 'boolean' ? read : null;
  // Read, but protection is unconfirmed only because of the repository's own workflow files: it
  // follows the protection row, which names them (SQAG takeover review A1).
  if (result?.fixes && s7?.status === 'unverified' && Array.isArray(s7.cause)) return { state: 'off', why: s7.details.join('; '), allowed, who: ['waits'] };
  if (!result || result.status === 'not-applicable' || !result.fixes || !s7 || s7.status === 'unverified' || s7.status === 'not-checked') {
    return { state: 'unread', why: `GitHub was not read (${unreadWhy(result?.unread || result?.reason || (s7 && s7.details[0]))})`, allowed };
  }
  if (s7.status === 'not-on-plan' || (s7.status === 'drift' && protectionCause === 'free')) return { state: 'free', why: null, allowed };
  if (s7.status !== 'drift') return { state: 'on', why: null, allowed };
  const said = { [security.PROTECTION_WAITS[0]]: 'GitHub does not allow auto-merge' };
  const waits = s7.details.some(detail => security.PROTECTION_WAITS.includes(detail));
  const yes = result.fixes.allow_auto_merge || result.files?.workflow || (protectionInYes && waits);
  return { state: 'off', why: s7.details.map(detail => said[detail] || detail).join('; '), allowed, who: [yes ? 'yes' : waits ? 'waits' : 'controller'] };
}

// The settings rows with each line for the controller naming its task: filed, already open, or why it
// was not filed (`filed`: [{ note, task }], GovernanceMaintenance.fileWeaknesses). Only the text the
// owner reads gets these words: what was shown is compared without them, since the same weakness reads
// "filed" once and "already filed" after (governance bank parts).
// The failure this prevents: SQAG's summary said "Your controller fixes this in a pull request" for a
// skippable required job, and nothing was filed, because filing ran only after a settings yes (G-5).
// `tasks` says the first task a held setting waits on ({ first: number or null })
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
  const left = Object.fromEntries(Object.entries(settings.left || {}).map(([key, part]) => [key, { ...part, tasks: [...new Set(part.notes.map(note => taskOf.get(note)?.number).filter(Number.isSafeInteger))] }]));
  return { ...settings, left, details: { protection: name(settings.details.protection), security: name(settings.details.security) }, tasks };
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

function partState({ on, drift, free, waiting, after = [], controller = [], unread, held = [], where = null }) {
  const whys = [...new Set(unread.map(item => item.why))];
  if (on.length && !drift.length && !free.length && !waiting.length && !after.length && !controller.length && !unread.length && !held.length) return { state: 'On', items: [] };
  if (unread.length && whys.length === 1 && whys[0] && !on.length && !drift.length && !free.length && !waiting.length && !after.length && !controller.length) return { state: `Not checked here yet: GitHub could not be read (${whys[0]})`, items: [] };
  const groups = [
    ['On', on.length, on.length ? [`On: ${listed(on)}`] : []],
    ['Drift', drift.length, drift.map(item => `Drift: ${item}`)],
    ['Not available on GitHub Free', free.length, free.map(item => `Not available on GitHub Free: ${item}`)],
    ['Waiting for you', waiting.length, waiting.map(item => `Waiting for you: ${item}`)],
    ['Waiting for the programme file', after.length, after.map(item => `Waiting for the programme file: ${item}`)],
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
  const unsure = [...new Set(outcome.unsure || [])];
  const left = [...new Set([
    ...(outcome.controller || []).map(controllerLine),
    ...(outcome.files?.length ? [`Your controller commits ${listed(outcome.files)} through a pull request: Toolkit wrote ${outcome.files.length > 1 ? 'them' : 'it'} in this working tree.`] : []),
    ...(outcome.held || []).map(heldLine),
    ...(outcome.result !== 'done' ? [`Not confirmed yet: ${outcome.reason || 'GitHub could not be written'}. Say refresh governance to try again, or toolkit governance to see what is left.`] : []),
  ])];
  const bullet = item => `- ${item.charAt(0).toUpperCase()}${item.slice(1)}`;
  const lines = [['**Changed and read back:**', changed], ['**Written, not confirmed yet:**', unconfirmed], ['**Tried, with no clear answer, so each may or may not be done:**', unsure]]
    .filter(([, items]) => items.length).flatMap(([head, items], index) => [...(index ? [''] : []), head, ...items.map(bullet)]);
  if (!lines.length) lines.push('**Nothing was changed on GitHub.**');
  if (outcome.unavailable?.length) lines.push('', `Not available on GitHub Free, so nothing was written for ${outcome.unavailable.length > 1 ? 'them' : 'it'}: ${listed(outcome.unavailable)}.`);
  if (left.length) lines.push('', '**Left to do:**', ...left.map(item => `- ${item}`));
  return lines;
}

// The one line a yes to the GitHub settings shows for its two rows, in place of a second table: the
// rows' status now, as toolkit-governance.cjs #fixSettings prints it.
const SETTINGS_PARTS = ['protection', 'security'];
function settingsStatusLine(facts) {
  const statuses = summaryRows(facts).rows.filter(row => SETTINGS_PARTS.includes(row.key)).map(row => `${row.what} ${wordOf(row.status)}`);
  return `Status now: ${statuses.join('; ')}.`;
}

// The rows and steps for one governed repository. `facts`:
//   repository, defaultBranch, store { repository, state } (state from the store check, or null),
//   parents [issue numbers], task { auto_merge, merge_train, ask (the always-ask list's words, or null) }, requiredChecks [names],
//   settings (settingsRows from this summary's live GitHub reads, or null where GitHub was not read),
//   unread (why GitHub was not read then), finish (the finish record's on/unavailable/held, or null),
//   drift (settings drift ids, or null),
//   files (Set of .github paths at the merged commit, or null),
//   permissions ({ checked, app, wanted, missing, stale, other, update }), app ({ variable, secret, access }
//   or null), sweep (the newest finished cloud sweep: { ok, run }, or null where it was not asked for),
//   appCommand (the App setup line), copies ({ files } or { unread }, or null),
//   now (the time, for tests), stale (why the merged programme file read is not fresh, or null), doneWhen (the
//   DONE WHEN backfill's dry run: { pages, missing } issue numbers, { unread: true }, or null for no row),
//   controller and controllerUnread (the parent document, or that its read failed), liveLanes and maxLanes
//   (toolkit-governance-lanes.cjs).
// Each row is a table row (toolkit-governance-table.cjs) with `who` ([who fixes it], for one that is not
// CURRENT) and `change` (what its number changes, changeByNumber). A step is { part, row, text, command, next }:
// `next` is the owner's action in the bold Next line, or null where something else asks them (a question,
// or Toolkit's merge card).
function summaryRows(facts) {
  const rows = [];
  const steps = [];
  // The parts whose live state could not be read here: { key, why }. Such a row reads NOT READ, with what
  // Toolkit's own records hold after it, never ON. The run raises the list, each with why, to its agent
  // (unreadAgentLine; toolkit-governance-parts.cjs keeps it for each session start until it is read). A run
  // offline by design (facts.offline) raises nothing: nothing failed.
  const unread = [];
  const raise = (key, why) => { if (!facts.offline) unread.push({ key, why }); };
  const notRead = (key, record, why) => { raise(key, why); return status(NOT_READ, record); };
  // A row that is fine has no step, so its number says so instead (changeByNumber).
  const stepSay = (row, say) => (outdated(row) ? { say } : {});
  const add = (row, { who = [], change = null } = {}) => rows.push({ ...row, who: outdated(row) ? who.filter(Boolean) : [], change: change || {} });
  const step = (entry, next = `do the ${entry.part} step above`) => steps.push({ ...entry, next });
  const questions = questionNumbers(facts);
  const yesTo = number => `your yes to question ${number}`;
  const taskNames = numbers => `your controller, ${numbers.length === 1 ? 'task' : 'tasks'} ${listed(numbers.map(number => `#${number}`))}`;
  const settings = facts.settings;
  const unreadSettings = facts.unread || 'GitHub was not read';

  // Read from the programme file on GitHub's default branch, which decides it on every computer.
  add(choiceRow('governance', true, facts.stale ? { word: NOT_READ, detail: 'ON in the programme file this computer last read' } : {}), { change: { b: { governance: 'off' } } });
  if (facts.stale) raise('governance', facts.stale);

  const task = facts.task || {};
  const live = settings?.autoMerge || { state: 'unread', why: unreadSettings };
  const merges = autoMergeRow(task, live);
  const on = task.auto_merge === 'after-gates';
  const drifted = wordOf(merges.status) === 'OUT OF DATE';
  if (wordOf(merges.status) === NOT_READ) raise('task-auto-merge', live.why);
  else if (drifted && live.unread) raise('task-auto-merge', live.unread);
  const mergeWho = { yes: questions.fix ? yesTo(questions.fix) : 'your controller, in a pull request', waits: `it follows ${NUMBER.protection} ${NAME.protection}`, controller: 'your controller, in a pull request', actions: ACTIONS_WHO, github: LISTS_LATER };
  add(merges, {
    who: [...new Set(drifted ? (live.who || ['controller']).map(who => mergeWho[who]) : []), drifted ? ''
      : facts.update?.offer?.dependency_updates && questions.update ? yesTo(questions.update) : `you: say change ${NUMBER['task-auto-merge']}`],
    change: { b: { taskAutoMerge: on ? 'off' : 'on' }, ...(outdated(merges) && !drifted && wordOf(merges.status) !== NOT_READ ? { a: { taskAutoMerge: on ? 'on' : 'off' } } : {}) },
  });

  const store = facts.store || {};
  const parts = require('./toolkit-governance-parts.cjs');
  const storeWhy = parts.STORE_WHY[store.state];
  // A saved state (store.saved: the last background check, when GitHub did not answer now) is shown as
  // that record, raised, and gives no step: no read showed it now.
  const storeAt = store.saved && store.checked_at ? ` ${String(store.checked_at).slice(0, 10)}` : '';
  if (!store.repository) step({ part: NAME.store, text: 'The programme file names no evidence store. Say change store in your controller chat, and it sets one up with you.' }, 'say change store in your controller chat');
  else if (storeWhy && !store.saved) step({ part: NAME.store, text: `${store.repository} ${storeWhy}: ${parts.STORE_STEP[store.state]}.` });
  add(tableRow('store', !store.repository ? status('NOT SET UP', 'the programme file names none')
    : store.saved && (store.state === 'usable' || storeWhy) ? notRead('store', `${store.repository} ${storeWhy || 'was usable'}, last read${storeAt}`, 'GitHub did not answer for it')
    : store.state === 'usable' ? status('ON', store.repository)
    : storeWhy ? status('NOT SET UP', `${store.repository} ${storeWhy}`) : notRead('store', store.repository, 'GitHub did not answer for it'), { other: 'B. Change Location' }),
  { who: ['you, with the step below'], change: { b: { changeStore: true } } });

  // The permissions and App steps come after the settings step, though their rows come first.
  const later = [];
  const permissions = facts.permissions || {};
  const appName = permissions.app || 'this app';
  const permissionsFor = { does: permissions.app || 'Toolkit' };
  if (permissions.checked) {
    const missing = permissions.missing || 0, stale = permissions.stale || 0;
    const behind = missing > 0 || stale > 0;
    const waiting = [missing ? `${missing} to add` : '', stale ? `${stale} old to update` : ''].filter(Boolean).join(', ');
    // The counts cover this repository's own block too whenever governance is on (permissions.repo).
    const places = permissions.repo ? 'this computer and this repository' : 'this computer';
    const row = tableRow('permissions', behind ? status('OUT OF DATE', `${waiting} (${places})`) : 'UPDATED', permissionsFor);
    add(row, { who: ['you, with the command below'], change: stepSay(row, 'run the command its step shows, then say done') });
    if (behind && permissions.update) {
      const own = Number.isInteger(permissions.other) && permissions.other > 0 ? `; your ${permissions.other} own ${permissions.other === 1 ? 'line stays' : 'lines stay'} as ${permissions.other === 1 ? 'it is' : 'they are'}` : '';
      later.push({ part: `${NAME.permissions} (${appName}, ${places})`, row: NAME.permissions, text: `Lets agents run Toolkit's own commands without asking each time: it adds ${missing} Toolkit ${missing === 1 ? 'line' : 'lines'}${stale ? ` and updates ${stale} old ${stale === 1 ? 'one' : 'ones'}` : ''}${own}. Run it in PowerShell; it shows the changes and waits for Enter.`, command: permissions.update });
    }
  } else add(tableRow('permissions', notRead('permissions', 'its settings were not found here', `${appName}'s settings were not found on this computer`), permissionsFor));

  const app = facts.app;
  const appSet = app && app.variable === 'found' && app.secret === 'found';
  const appUnread = !app || app.variable === 'unverified' || app.secret === 'unverified';
  const appStopped = appSet ? require('./toolkit-governance-app.cjs').accessProblem(app.access) : null;
  if (appStopped) later.push({ part: NAME.app, text: `${appStopped.problem[0].toUpperCase()}${appStopped.problem.slice(1)}. On GitHub, ${appStopped.steps.join('; then ')}.`, next: `do the ${NAME.app} step above on GitHub` });
  const appRow = tableRow('app', appSet ? (appStopped ? status('OUT OF DATE', 'GitHub refuses its sign-in') : appSignIn(app, facts.sweep, (record, why) => notRead('app', record, why), facts.now))
    : appUnread ? notRead('app', appRecorded(facts.appSaved), unreadWhy(app?.reason || 'gh-request-failed'))
    : status('NOT SET UP', app.variable === 'missing' && app.secret === 'missing' ? null : 'partly set up'));
  add(appRow, { who: [`you, with the ${appStopped ? 'step' : 'command'} below`], change: wordOf(appRow.status) === NOT_READ ? {} : stepSay(appRow, 'do its step under the table, then say done') });
  if (!appSet && !appUnread && facts.appCommand) {
    later.push({ part: NAME.app, text: 'Lets the cloud workflows act on GitHub. Run it in PowerShell, press Enter when it asks, then click Create and Install on GitHub.', command: facts.appCommand });
  }

  const parents = facts.parents || [];
  // A parent with no programme state yet (facts.controller null) is not drawn by the sweep.
  const listedParents = parents.map(issue => `#${issue}`).join(', ');
  if (parents.length && facts.controller === null) step({ part: NAME.parent, text: `${listedParents} has no programme state yet, so the sweep cannot draw it. Say toolkit governance to finish setup, which writes it.` }, 'say toolkit governance to finish setup');
  // The programme file update: a pull request already waiting is the step; else the question below.
  // One the controller lands under task auto-merge is listed for it under the table instead.
  const update = facts.update;
  const controllerItems = [];
  // Who brings the programme file up to date: it has no row, so the outdated list names it on its own.
  let updateWho = null;
  if (update?.open && update.refresh) {
    const checks = update.refresh.checks;
    updateWho = 'you, on Toolkit\'s merge card';
    step({ part: 'Programme file', text: `An update waits in ${update.open.url}, but Toolkit's refresh pull request ${update.refresh.url} adds the ${listed(checks)} ${checks.length === 1 ? 'check' : 'checks'}, which that update does not list. The refresh pull request comes first (${CARD_HERE}); then tell your agent to close the update and say toolkit governance, so one update covers ${checks.length === 1 ? 'it' : 'them'} too.` }, null);
  } else if (update?.open?.lands) {
    updateWho = 'your controller, which lands the open update';
    controllerItems.push(`For your controller: the update in ${update.open.url} only raises min_toolkit, so with task auto-merge on your controller ${update.open.behind > 0 ? `first brings it up to date with ${update.open.base || 'main'} (it is ${update.open.behind} commit${update.open.behind === 1 ? '' : 's'} behind), then ` : update.open.behind === null ? `first checks again whether it is behind ${update.open.base || 'main'} (GitHub's compare could not be read just now), then ` : ''}lands it once its checks pass, with one notice to you after. Nothing waits for you.`);
  } else if (update?.open) {
    updateWho = 'you, on Toolkit\'s merge card';
    step({ part: 'Programme file', text: `An update waits in ${update.open.url}: ${CARD_HERE}.` }, null);
  } else if (update?.refresh) {
    const checks = update.refresh.checks;
    updateWho = 'you, on Toolkit\'s merge card';
    step({ part: 'Programme file', text: `It is behind this Toolkit, and Toolkit's refresh pull request ${update.refresh.url} adds the ${listed(checks)} ${checks.length === 1 ? 'check' : 'checks'}: ${CARD_HERE}. Once it has merged, one pull request brings the programme file up to date, with ${checks.length === 1 ? 'that check' : 'those checks'} included.` }, null);
  } else if (update?.agreed) {
    updateWho = 'your agent, under your earlier yes';
    controllerItems.push(`It is behind this Toolkit. ${AGREED}`);
  } else if (update?.offer) {
    updateWho = yesTo(questions.update);
    step({ part: 'Programme file', text: `It is behind this Toolkit: one pull request ${updateWords(update.offer)}${update.offer.branchUnread && (update.offer.added.length || update.offer.min_toolkit) ? " (the default branch's required checks could not be read, so only Toolkit's own are added)" : ''}. Answer question ${questions.update} below.` }, null);
  }

  const finish = settings || finishRows(facts.finish, facts.drift, facts.unread || undefined);
  // Who fixes what is left of one settings part (settingsRows `left`, with the filed tasks' numbers).
  const whoFixes = key => {
    const left = settings?.left?.[key];
    if (!left) return ['your agent, which reads it again'];
    return [left.yes && questions.fix ? yesTo(questions.fix) : '', left.notes.length ? (left.tasks?.length ? taskNames(left.tasks) : 'your controller, in a pull request')
      : left.held ? (finish.tasks?.first ? taskNames([finish.tasks.first]) : 'your controller, whose fix it waits for') : '',
    left.owner ? 'you, on GitHub, as listed below' : '', left.after ? 'Toolkit, once the programme file lists the required checks' : '', left.unread ? 'your agent, which reads the rest again' : ''];
  };
  // A part not read here at all, or drawn from a saved record (the turn-on record or the last background
  // check, finish.recordOf), reads NOT READ with that record after it (INT-TK421-1738 point 10).
  const settingsCell = (key, said) => {
    const why = unreadOnly(said);
    if (why) return notRead(key, 'nothing on record here yet', why);
    const record = finish.recordOf?.[key];
    if (!record) return said;
    const [, word = said, detail = ''] = /^(.*?) - (.*)$/.exec(String(said)) || [];
    return notRead(key, `${word === NOT_READ ? 'read in part' : word} ${record}${detail ? `: ${detail}` : ''}`, unreadSettings);
  };
  const change = questions.fix ? { say: `answer question ${questions.fix} for what Toolkit can fix` } : {};
  if (finish.protection !== 'Nothing to check') add(tableRow('protection', settingsCell('protection', protectionCell(finish))), { who: whoFixes('protection'), change });
  if (finish.security !== 'Nothing to check') add(tableRow('security', settingsCell('security', isAllOn(finish.security) ? 'ON' : settingsWord(finish.security))), { who: whoFixes('security'), change });
  // Some items read and some not: the row lists them, and the part is raised too.
  for (const [key, state] of [['protection', finish.protection], ['security', finish.security]]) {
    if (!unread.some(entry => entry.key === key) && /(^|; )Not checked here yet/.test(String(state))) raise(key, 'some of it could not be read from GitHub');
  }
  // What the short cells count, listed under the table.
  // With auto-merge on: what always asks the owner here, or the offer to name it.
  const asks = !on || task.ask === undefined ? [] : [task.ask ? `Always asks you first: ${listed(task.ask.map(words => `"${words}"`))}. Say change the always-ask list in your controller chat to change it.`
    : 'No always-ask list yet. You can name the few things that should always wait for your OK, in your own words; everything else that passed its review then lands with no question. Say always-ask list in your controller chat, and it drafts one with you.'];
  const details = [[NAME['task-auto-merge'], asks], [NAME.protection, finish.details?.protection || []], [NAME.security, finish.details?.security || []], ['Programme file', controllerItems]].filter(([, items]) => items.length);
  // Settings drift Toolkit fixes: asked after the programme file update, when that is asked too.
  if (finish.fix) step({ part: 'GitHub settings', text: `They have drifted from what governance needs, as the table shows, and one yes fixes them the way a turn-on sets them up. Answer question ${questions.fix} below.` }, null);
  for (const entry of later) step(entry, entry.next ?? null);

  // The live lane cap, the most pull request cycles running at once (1 to 9), from this computer's controller settings
  // file (toolkit-controller-settings.cjs; Toolkit's default, 9, while there is none). The controller's start check
  // reads this same setting.
  const lanesRow = (text, other) => tableRow('lanes', text, { other, does: require('../../skills/github-program-reconciler/scripts/landing-route.cjs').OPEN_PR_CAP });
  if (Number.isSafeInteger(facts.liveLanes) && facts.liveLanes > 0) add(lanesRow(status('ON', String(facts.liveLanes)), 'B. SET A NUMBER'), { change: { lanes: facts.maxLanes, say: lanesNumber(facts.maxLanes) } });
  else if (facts.liveLanes === 'unreadable') add(lanesRow(notRead('lanes', 'the controller settings file here cannot be used', 'this computer\'s controller settings file cannot be used'), '-'), { change: { say: 'the controller settings file on this computer cannot be used, and Toolkit never replaces it; tell your agent to look at it' } });

  // The parts below show only while they need something.
  // A programme file with no parent, or no required checks and no update that adds some: no Toolkit
  // command changes it, so the step is the controller's programme file pull request.
  const TELL = 'tell your controller';
  if (!parents.length) {
    add(tableRow('parent', 'NOT SET UP'), { who: ['your controller, in a pull request'], change: { say: TELL } });
    step({ part: NAME.parent, row: NAME.parent, text: 'The programme file names no parent issue. Tell your controller, which prepares the programme file pull request that adds one for you to merge.' }, `tell your controller about ${NUMBER.parent} ${NAME.parent}`);
  } else if (facts.controller === null) add(tableRow('parent', status('NOT SET UP', `${listedParents}: no programme state yet`)), { who: ['you: say toolkit governance'], change: { say: 'say toolkit governance, which finishes setup' } });
  else if (facts.controllerUnread) add(tableRow('parent', notRead('parent', listedParents, 'the parent issue\'s programme state could not be read')));
  const checks = facts.requiredChecks || [];
  if (!checks.length) {
    const coming = Boolean(update?.offer?.added?.length || update?.open || update?.refresh);
    add(tableRow('checks', status('NOT SET UP', 'none listed')), { who: [coming ? updateWho : 'your controller, in a pull request'], change: { say: coming ? 'the programme file update adds them' : TELL } });
    if (!coming) step({ part: NAME.checks, row: NAME.checks, text: 'The programme file lists no required checks. Tell your controller, which prepares the programme file pull request that lists them for you to merge.' }, `tell your controller about ${NUMBER.checks} ${NAME.checks}`);
  }
  let actionsOff = false;
  for (const [key, entries, options] of [['workflows', WORKFLOW_FILES, { defaultBranch: facts.defaultBranch }], ['guards', GUARD_FILES, {}]]) {
    const runs = settings ? settings.workflows : null;
    if (!facts.files) { add(tableRow(key, notRead(key, 'the files were not read here', 'the merged commit could not be read here'))); continue; }
    const present = presenceRow(entries, facts.files, runs, options);
    // GitHub not read for the workflows themselves: the files alone never read ON.
    const why = present.state === null ? (runs?.unread ? unreadWhy(runs.unread) : unreadSettings) : null;
    if (why && !present.missing.length) { add(tableRow(key, notRead(key, 'the files are there, but not read as running', why))); continue; }
    if (why) raise(key, why);
    const who = [present.missing.length ? 'your agent, in a pull request you merge' : '', runs?.actions === false ? ACTIONS_WHO : present.off.length && questions.fix ? yesTo(questions.fix) : '',
      present.unlisted.length ? LISTS_LATER : ''];
    const row = tableRow(key, present.state || status('OUT OF DATE', `Missing: ${listed(present.missing)}`), { behind: wordOf(present.state || '') === 'OFF' });
    add(row, { who, change: present.off.length && runs?.actions !== false ? change : present.missing.length || runs?.actions === false ? stepSay(row, 'do its step under the table') : present.unlisted.length ? { say: 'GitHub lists a new workflow shortly after its merge, so look again in a few minutes' } : {} });
    if (runs?.actions === false) actionsOff = true;
    if (present.missing.length) {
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
      for (const text of texts) step({ part: NAME[key], row: NAME[key], text }, update?.refresh && !installer.length ? null : { add: NAME[key].toLowerCase() });
    }
  }
  if (actionsOff) step({ part: 'GitHub Actions', row: NAME.workflows, text: 'It is switched off for this repository, so no Toolkit workflow or guard runs. On GitHub, open the repository\'s Settings, then Actions, then General, allow actions and select Save; then say toolkit governance.' }, 'switch GitHub Actions on, as the step above says');
  // The controller's tasks for the CI weaknesses show only while one is not filed yet; the filed ones
  // are named in the lines under the table.
  const controllers = (settings?.controller || []).length;
  const tasks = settings?.tasks || {};
  if (controllers && tasks.unfiled) {
    const count = `${controllers} ${controllers === 1 ? 'task' : 'tasks'}`;
    add(tableRow('controller-tasks', status('OUT OF DATE', `${count}${parents.length ? ` under #${parents[0]}` : ' for your controller'}; ${tasks.unfiled} not filed yet`)), { who: ['your agent, which files them the next time this runs'], change: { say: 'nothing here is yours to change; your agent files them' } });
  }
  // The copies older setups left: cleaned on the owner's word, or held or stopped with the reason.
  const copies = facts.copies;
  if (copies?.unread) add(tableRow('copies', notRead('copies', 'the files here could not be checked', copies.unread)));
  if (copies && copies.files > 0) {
    const left = `${copies.files} ${copies.files === 1 ? 'file' : 'files'} left`;
    const held = copies.held || copies.refused;
    add(tableRow('copies', status('OUT OF DATE', copies.held ? `${left}, cleanup held. Not removed yet: ${copies.held}. ${copies.step}`
      : copies.refused ? `${left}, cleanup cannot run. Not removed yet: ${copies.refused}` : copies.agreed ? `${left}. ${AGREED}` : `${left}; say clean up copies`)),
    { who: [held ? 'your agent, once the reason it shows is gone' : copies.agreed ? 'your agent, under your earlier yes' : 'you: say clean up copies'], change: held ? { say: 'the cleanup cannot run yet, for the reason its row shows' } : { a: { cleanCopies: true } } });
  }
  // The DONE WHEN backfill's dry run (toolkit-governance-done-when.cjs): converted on the owner's word.
  const doneWhen = facts.doneWhen;
  const offered = rowConversionOffered(facts);
  if (doneWhen) {
    const issues = numbers => numbers.map(number => `#${number}`).join(', ');
    const pages = doneWhen.pages || [], missing = doneWhen.missing || [];
    if (doneWhen.unread) add(tableRow('done-when', notRead('done-when', 'the task pages could not be read', 'the task pages could not be read')));
    else if (pages.length || missing.length) {
      add(tableRow('done-when', status('OUT OF DATE', [pages.length ? `${pages.length} ${pages.length === 1 ? 'page has' : 'pages have'} plain rows (${issues(pages)})${offered ? '; say convert done-when rows' : ', for your controller to convert'}` : '',
        ...(missing.length ? [`${missing.length} without rows for the controller to write (${issues(missing)})`] : [])].filter(Boolean).join('; '))),
      { who: [offered ? 'you: say convert done-when rows' : '', missing.length || !offered ? 'your controller' : ''], change: offered ? { a: { convertRows: true } } : { say: 'your controller writes these rows' } });
    }
  }
  // What waits for the owner: each step, each "Waiting for you" setting, the copies cleanup and the DONE WHEN
  // pages. The top line counts these, so it never says ready beside one (the controller's tasks do not count).
  const byHand = details.flatMap(([part, items]) => items.filter(item => item.startsWith('Waiting for you')).map(() => part));
  // One entry a name, so the count is the number of things named beside it.
  const waiting = [...new Set([
    ...steps.map(entry => entry.row || entry.part),
    ...byHand,
    ...(copies && copies.files > 0 && !copies.agreed ? [NAME.copies] : []),
    ...(offered ? [NAME['done-when']] : []),
  ])];
  const says = [...(byHand.length ? [`make the GitHub changes listed under ${listed([...new Set(byHand)])}`] : []),
    ...(copies && copies.files > 0 && !copies.held && !copies.refused && !copies.agreed ? ['say clean up copies'] : []), ...(offered ? ['say convert done-when rows'] : [])];
  return { rows, steps, details, waiting, unread, says, updateWho };
}

// `max` is the highest count the settings file takes (facts.maxLanes).
const lanesNumber = max => `say how many, from 1 to ${max}, for example change ${NUMBER.lanes} to 3`;

// The App row where its variable and secret are there: ON only once something shows it can sign in, its
// permissions as GitHub lists them, or, where GitHub never shows those to this sign-in (a personal
// account), the newest cloud sweep that finished, with its date: a sweep signs in as the App. `sweep` is
// { ok, run } (toolkit-governance-steps.cjs lastFinishedSweep). Else notRead(record, why). The failures this
// prevents: "no cloud sweep has signed in yet" while one was running, or when the list was not read, and ON
// from a sweep of any age.
// The programme sweep runs every day, so one older than this shows nothing about now.
const SWEEP_PROOF_DAYS = 3;
function appSignIn(app, sweep, notRead, now = Date.now()) {
  if (app.access?.state === 'complete') return 'ON';
  const [why = 'GitHub was not read for them'] = require('./toolkit-governance-app.cjs').accessUnread(app.access) || [];
  if (sweep?.ok !== true) return notRead('set up, but its cloud sweeps could not be read', `${why}, and the list of its cloud sweeps could not be read`);
  const { run } = sweep;
  if (!run) return notRead('set up, but no cloud sweep has finished yet', why);
  const on = `on ${run.created_at.slice(0, 10)}`;
  if (run.conclusion !== 'success') return notRead(`set up, but its last cloud sweep, ${on}, ended ${run.conclusion || 'without a result'}`, why);
  if (!(now - Date.parse(run.created_at) <= SWEEP_PROOF_DAYS * 86400000)) return notRead(`set up, but its last cloud sweep signed in ${on}, more than ${SWEEP_PROOF_DAYS} days ago`, `${why}, and no cloud sweep has finished since ${on.slice(3)}, though one runs every day`);
  return status('ON', `its last cloud sweep signed in ${on}`);
}

// What this computer last read of the App, where GitHub could not be read now (toolkit-governance-parts.cjs
// saved: { app, checked_at }).
function appRecorded(saved) {
  const app = saved?.app;
  const at = saved?.checked_at ? ` on ${String(saved.checked_at).slice(0, 10)}` : '';
  if (!app || app.variable === 'unverified' || app.secret === 'unverified') return 'nothing on record here yet';
  const set = ['variable', 'secret'].filter(part => app[part] === 'found').length;
  return `${['it was not set up', 'it was partly set up', 'it was set up'][set]} when last read${at}`;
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
  return `Also: Toolkit could not read ${listed(parts)} just now (${whys.join('; ')}), so ${parts.length === 1 ? 'its row says' : 'their rows say'} what was not read, with what Toolkit's own records hold. Find out why and fix it yourself (the GitHub sign-in with gh auth status, the network, the app's settings file); ask the owner only for a step that is truly theirs, as a plain ask. Then run this command again to read them; until they are read, each session start here names them.`;
}

// Whether the next step is to appoint a controller: the parent has programme state and no controller holds
// it (the failure it prevents: a final table that read Controller Disabled, as if setup had left a part off,
// owner test 30 Nov 2026). `parent` is the parent document (programme.cjs ownerParentHolder): undefined where
// it is not read here, null with no parent state yet (setup is not finished, and the Parent issue step says
// so), else { holder, epoch }. 'toolkit-setup' is the reserved setup holder (programme-state.cjs
// SETUP_HOLDER), which counts as no controller.
const NEXT_CONTROLLER = 'type controller takeover in a new chat';
const needsController = parent => Boolean(parent && typeof parent === 'object' && !realHolder(parent.holder));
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
// AVAILABLE where GitHub Free is all that stops it, ON where that is all that is left beside what is on,
// NOT READ where nothing read was behind but some of it was not read, else OUT OF DATE, each with the state
// after it.
function settingsWord(state) {
  const text = String(state);
  const one = /^(Not checked here yet|Not available on GitHub Free)(?:: | )([^;]*)$/.exec(text);
  if (one) return status(one[1] === 'Not checked here yet' ? UNREAD_MARK : 'NOT AVAILABLE', one[2].replace(/^\((.*)\)$/, '$1'));
  if (/^(?:On: [^;]*; )?(?:Not available on GitHub Free: [^;]*; )?Not checked here yet: [^;]*$/.test(text)) return status(NOT_READ, text);
  return status(/^On: [^;]*; Not available on GitHub Free: [^;]*$/.test(text) ? 'ON' : 'OUT OF DATE', text);
}

// Branch protection's Status: NOT AVAILABLE on GitHub Free, where the local guards stand in; ON; the
// task it waits on (when only a controller's task holds it); else the reason it is not on.
function protectionCell(finish) {
  if (finish.free) return status('NOT AVAILABLE', 'GitHub Free (private): local guards stand in');
  if (isAllOn(finish.protection)) return 'ON';
  const first = finish.tasks?.first;
  if (first && !/(^|; )(Drift|Waiting for you|Not checked here yet|Not available on GitHub Free)/.test(finish.protection)) return status('OUT OF DATE', `waits for task #${first}`);
  return settingsWord(finish.protection);
}

// What the summary shows, part by part, for naming what changed when a reply comes after it did
// (toolkit-governance-bank.cjs shownParts): [[part name, what it showed]], each table row with its
// listed details and its step, then the programme file and GitHub settings with their step and question,
// then UNREAD_PART: the rows the read behind it could not make, so a reply can tell a read that failed
// since from a change in what was read.
const UNREAD_PART = 'Rows not read';
function summaryParts(facts) {
  const { rows, steps, details } = summaryRows(facts);
  const parts = new Map(rows.map(row => [row.what, { state: row.status, listed: (details.find(([name]) => name === row.what) || [null, []])[1] }]));
  const add = (part, key, value) => parts.set(part, { ...(parts.get(part) || {}), [key]: value });
  for (const step of steps) add(step.row || step.part, 'step', step.text);
  add('Programme file', 'question', facts.update?.offer && !facts.update.open ? facts.update.offer : null);
  add('GitHub settings', 'question', facts.settings?.fix || null);
  return [...parts, [UNREAD_PART, standing(facts).unread]];
}

// The questions the summary asks, numbered in order: the programme file update, then the settings fix.
function questionNumbers(facts) {
  const update = Boolean(facts.update?.offer && !facts.update.open);
  const fix = Boolean(facts.settings?.fix);
  return { update: update ? 1 : null, fix: fix ? (update ? 2 : 1) : null };
}

// The owner's steps as the summary shows them: each a bold-labelled point, then its command.
const stepLines = steps => steps.flatMap(step => [...ownerFormat.pointLines({ points: [{ label: step.part, text: step.text }] }), '', ...(step.command ? [...fenced(step.command), ''] : [])]);

// What the owner does next, as one bold line, the last thing on the screen (INT-TK421-1738 point 8): the
// commands, the other steps, the questions, the takeover, in that order; [] when nothing is theirs.
// `after` is a reply to an answer, where a question still open is asked by the next showing; `facts.merge` is
// the pull request that answer opened.
function nextLines(facts, { after = false } = {}) {
  const { steps, says } = summaryRows(facts);
  const commands = steps.filter(step => step.command).length;
  const asked = Object.values(questionNumbers(facts)).filter(Boolean);
  const own = steps.filter(step => !step.command && step.next).map(step => step.next);
  const adds = [...new Set(own.map(next => next.add).filter(Boolean))];
  const actions = [
    ...(facts.merge ? [`merge ${facts.merge}`] : []),
    ...(commands ? [`run the ${commands === 1 ? 'command' : `${commands} commands`} above in PowerShell, then say ${after ? 'toolkit governance' : 'done'}`] : []),
    ...(adds.length ? [`tell your agent to add the missing ${listed(adds)}`] : []),
    ...new Set(own.filter(next => !next.add)),
    ...says,
    ...(!asked.length ? [] : after ? ['say toolkit governance, and answer its question'] : [asked.length === 1 ? 'answer question 1 above with 1A or 1B' : 'answer questions 1 and 2 above, one at a time, for example 1A']),
    ...(needsController(facts.controller) ? [NEXT_CONTROLLER] : []),
  ];
  return actions.length ? [ownerFormat.nextLine(actions.join('; then '))] : [];
}

// Whether anything is still outdated, and who fixes each item (INT-TK421-1738 points 6 and 9): the owner's
// yes by its question, or the controller's task by number. What was not read is said apart, never as fine.
function outdatedLines(facts) {
  const { rows, updateWho } = summaryRows(facts);
  const unread = rows.filter(row => wordOf(row.status) === NOT_READ);
  const left = [...rows.filter(row => outdated(row) && !unread.includes(row))
    .map(row => ({ label: `${row.number} ${row.what}`, text: `${(row.who.length ? row.who : ['your controller']).join('; ')}.` })),
  ...(updateWho ? [{ label: 'Programme file', text: `${updateWho}.` }] : [])];
  return [
    ...(left.length ? ownerFormat.pointLines({ heading: `Still outdated: ${left.length}, each with who fixes it`, points: left }) : [unread.length ? 'Nothing that was read is outdated.' : 'Nothing is outdated.']),
    ...(unread.length ? [`Not read just now, so not known: ${listed(unread.map(row => `${row.number} ${row.what}`))}. Your agent finds out why and reads ${unread.length === 1 ? 'it' : 'them'} again.`] : []),
    'A new chat in this repository says so when one goes out of date.', '',
  ];
}

// How the table stands, for a caller that has to say it in its own words (a controller takeover): the rows
// not read, in part included, the ones outdated with who fixes each, and whether a question or a step of the
// owner's is open.
function standing(facts) {
  const { rows, steps, says, updateWho, unread: raised } = summaryRows(facts);
  const named = row => `${row.number} ${row.what}`;
  const unread = rows.filter(row => wordOf(row.status) === NOT_READ || raised.some(entry => entry.key === row.key));
  const who = row => (row.who.length ? row.who : ['your controller']);
  const left = [...rows.filter(row => outdated(row) && wordOf(row.status) !== NOT_READ).map(row => ({ label: named(row), who: who(row) })), ...(updateWho ? [{ label: 'Programme file', who: [updateWho] }] : [])];
  return { unread: unread.map(named), outdated: left, owner: Boolean(steps.length || says.length || Object.values(questionNumbers(facts)).some(Boolean)),
    controller: left.filter(item => item.who.some(text => text.startsWith('your controller'))).map(item => ({ label: item.label, who: item.who.filter(text => text.startsWith('your controller')).join('; ') })) };
}

// The summary in one line, for a table unchanged since it was shown in this chat (#1546 row 159): what is
// owed and by whom (the controller's with their tasks, the owner's, the agent's) and why rows were not
// read. The failure this prevents: SQAG's controller was shown the same table many times and acted on none.
function unchangedLine(facts, at = null) {
  const now = standing(facts);
  const { unread } = summaryRows(facts);
  const owner = now.outdated.filter(item => item.who.some(text => /^(you\b|your yes\b)/.test(text || '')));
  const agent = now.outdated.filter(item => !owner.includes(item) && !now.controller.some(entry => entry.label === item.label) && item.who.some(text => /^your agent\b/.test(text || '')));
  const tasks = [...new Set(now.controller.flatMap(item => item.who.match(/#\d+/g) || []))];
  const owed = [
    now.controller.length ? `${now.controller.length} owed by your controller (${tasks.length ? tasks.join(', ') : now.controller.map(item => item.label).join(', ')})` : '',
    owner.length ? `${owner.length} waiting for you (${owner.map(item => item.label).join(', ')})` : '',
    agent.length ? `${agent.length} for your agent (${agent.map(item => item.label).join(', ')})` : '',
    now.unread.length ? `${now.unread.length} not read (${[...new Set(unread.map(entry => entry.why).filter(Boolean))].join('; ') || now.unread.join(', ')})` : '',
  ].filter(Boolean);
  return `Governance here is as ${at ? `last shown to you in another chat (${String(at).slice(0, 10)})` : 'shown earlier in this chat'}, so the table is not shown again: ${owed.length ? owed.join('; ') : 'nothing owed'}. Say toolkit governance to see the table.`;
}

// The reply after an answer restates every step still left, from the facts as that answer leaves them.
// A question still open is asked by the summary, with its own reply ticket, so its step says to ask
// for it. The failure this prevents (owner UAT, 4 December): the reply named only what the answer did,
// and the steps still left went unsaid until the owner asked again.
function stepsLeftLines(facts) {
  const { steps } = summaryRows(facts);
  if (!steps.length) return ['Nothing else is left.', ...(facts.merge ? ['', ...nextLines(facts, { after: true })] : [])];
  const asked = steps.map(step => ({ ...step, text: step.text.replace(/ Answer question \d below\.$/, ' Say toolkit governance, and the summary asks it.') }));
  const lines = ['**Still left:**', ...stepLines(asked), ...nextLines(facts, { after: true })];
  return lines.at(-1) === '' ? lines.slice(0, -1) : lines;
}

// Said where an offer the owner already said yes to is still not done.
const AGREED = 'Your earlier yes stands, so Toolkit does it the next time this runs and does not ask again';
const CHANGE_LATER = `To change something later, say change and the row's number, for example change ${NUMBER.lanes}. Plain words work too: turn off governance, task auto-merge on or off, or change store.`;

// The owner-facing summary. `held` is whether governance actions are held until setup is complete
// (toolkit-governance-ready.cjs: the merged programme file asks for the hold and a part is gone).
// `finished` is setup's last step, which ends with this same text under its own first line: setup is never
// called finished while a step here is still the owner's (INT-TK421-1738 point 9: it said done while its own
// next showing offered a yes that changed a setting).
function renderSummary(facts, { held = false, finished = false } = {}) {
  const { rows, steps, details, waiting } = summaryRows(facts);
  const left = `${waiting.length} ${waiting.length === 1 ? 'step' : 'steps'} left`;
  // A part that was not read is never called ready.
  const blind = rows.some(row => wordOf(row.status) === NOT_READ);
  // Nor is one that is out of date where nothing waits for the owner, such as one the controller fixes.
  const old = standing(facts).outdated.length;
  const short = [...(old ? [`${old} ${old === 1 ? 'part is' : 'parts are'} still outdated`] : []), ...(blind ? ['not every part could be read just now'] : [])].join(', and ');
  const top = finished ? (waiting.length ? `**Governance is on for ${facts.repository}, but setup is not finished: ${left}.**` : short ? `**Governance is on for ${facts.repository}, but ${short}.**` : `**Governance is set up for ${facts.repository}.**`)
    : waiting.length ? `**Governance: on, not ready: ${left}.**${held ? ' Programme records, gate records and task auto-merge are held until then.' : ''}`
    : short ? `**Governance: on, but ${short}.**` : '**Governance: on and ready.**';
  const numbers = questionNumbers(facts);
  const next = nextLines(facts);
  // The table comes right under the status line, and everything the owner has to do is the last thing shown,
  // commands included (owner, 17 December 2026: with the step above the table they did not see it was theirs).
  const byOwner = item => item.startsWith('Waiting for you') || Object.values(WHERE).includes(item);
  const itemLines = own => details.map(([part, items]) => [part, items.filter(item => byOwner(item) === own)]).filter(([, items]) => items.length)
    .flatMap(([part, items]) => [`**${part}:**`, ...items.map(item => `- ${item}`), '']);
  const theirs = [...stepLines(steps), ...itemLines(true)].slice(0, -1);
  return [
    top,
    '',
    ...tableLines(rows),
    '',
    ...itemLines(false),
    ...(facts.stale ? [`GitHub could not be read just now (${facts.stale}), so the programme file values are the ones this computer last read.`, ''] : []),
    ...outdatedLines(facts),
    CHANGE_LATER,
    ...(waiting.length ? ['', `Waiting for you: ${listed(waiting)}.`] : []),
    ...(theirs.length ? ['', ...theirs] : []),
    // In the owner's question shape (toolkit-owner-format.cjs); parseChange reads the replies.
    ...(numbers.update ? ['', ...ownerFormat.questionLines({ number: numbers.update, text: 'Bring the programme file up to date?', choices: [
      { label: 'Yes', recommended: true, reason: `one pull request ${updateWords(facts.update.offer)}. Nothing else changes, and it applies only after you merge it.` },
      { label: 'No', reason: 'nothing is written, and Toolkit asks again next time.' },
    ] })] : []),
    ...(numbers.fix ? ['', ...ownerFormat.questionLines({ number: numbers.fix, text: 'Fix the drifted GitHub settings?', choices: [
      { label: 'Yes', recommended: true, reason: `Toolkit ${listed(facts.settings.fix.changes)}, then reads each one back. Nothing else changes.` },
      { label: 'No', reason: 'nothing is written, and Toolkit asks again next time.' },
    ] })] : []),
    ...(next.length ? ['', ...next] : []),
  ].join('\n');
}

// What naming a row by its number asks for ("change 1.7", "1.7 B", "1.7 to 3"): the same change its words
// ask for, or a plain refusal. `rows` are the rows shown. A number with no row, a row not shown now, a
// choice the row does not offer and a row that is fine as it is are each said as that; a row a question or a
// step covers points to it. Returns null where the text names no row.
function changeByNumber(said, rows, refuse) {
  const named = /^(change )?(?:row )?(\d{1,3}(?:\.\d{1,3})*)\.?(?: ?[:=] ?| |$)(?:to )?(.*)$/.exec(said) || /^(change )?(?:row )?(\d{1,3}(?:\.\d{1,3})*)([ab])$/.exec(said);
  if (!named) return null;
  const [, asks, number, words] = named;
  const rest = words || null;
  // A whole number alone or with a letter is a question's answer: only "change 1" names row 1.
  if (!asks && !number.includes('.')) return null;
  const key = Object.keys(NUMBER).find(entry => NUMBER[entry] === number);
  if (!key) throw refuse(`There is no row ${number} in the table.`);
  const name = `Row ${number} (${NAME[key]})`;
  const row = rows.find(entry => entry.key === key);
  if (!row) throw refuse(`${name} is not shown, because nothing about it needs a change now.`);
  const { a = null, b = null, say = null, lanes = 0 } = row.change || {};
  const fine = row.recommended === CURRENT;
  const point = () => refuse(say ? `${name}: ${say}.` : `${name} has nothing to change${fine ? ': it is fine as it is' : ' by its number now'}.`);
  if (lanes && rest && !/^[ab]$/.test(rest)) {
    const count = /^\d{1,3}$/.test(rest) ? Number(rest) : 0;
    if (count >= 1 && count <= lanes) return { liveLanes: count };
    throw refuse(`${name}: ${lanesNumber(lanes)}; there is no no-cap value.`);
  }
  if (say && !a && !b && !lanes) throw point();
  if (key === 'task-auto-merge' && /^(?:on|off)$/.test(rest || '')) return { taskAutoMerge: rest };
  if (key === 'governance' && rest === 'off') return b;
  if (rest && !/^[ab]$/.test(rest)) throw refuse(`${name} does not take "${rest.slice(0, 40)}".`);
  if (rest === 'a') {
    if (a) return a;
    if (fine) return { kept: name };
    throw point();
  }
  if (rest === 'b' && row.other === '-') throw refuse(`${name} offers no B.`);
  const chosen = rest === 'b' ? b : a || b;
  if (chosen) return chosen;
  throw point();
}

// A change the owner asked for after the summary, in words or by a row's number: { governance: 'off' } |
// { taskAutoMerge } | { changeStore: true } | { liveLanes: 1 to 9, said } | { cleanCopies: true } |
// { convertRows: true } | { kept: row } | { update: 'yes' | 'no' } | { fix: 'yes' | 'no' }, or an
// AnswerError. `table` is the rows shown; `copies`, `rows`, `update` and `fix` say whether the summary offers
// the cleanup, the DONE WHEN backfill, the programme file update and the settings fix. Its questions are
// numbered as questionNumbers numbers them; with two open, an answer names its number, one at a time. A
// whole number with a letter (1A) answers its question while one is open; a row number has a dot, or
// "change" before it. A no to what was offered, or to one of `agreed` (the offers an earlier yes covers), may name it
// in words: { cleanCopies: 'no' } for the cleanup.
function parseChange(text, { table = [], copies = false, rows = false, update = false, fix = false, agreed = [] } = {}) {
  const { AnswerError } = require('./toolkit-governance-journey.cjs');
  const questions = [update ? 'update' : null, fix ? 'fix' : null].filter(Boolean);
  const asked = questions.length === 2 ? ' To answer, say question 1 or 2 with A or B, one at a time (for example 2A).' : questions.length ? ' To answer, say 1A or 1B.' : '';
  const said = String(text ?? '').trim();
  const refused = () => new AnswerError(`This was not read as a change: "${said.slice(0, 60)}".${asked}`);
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
  const back = /^(?:do not|don't|stop|cancel)(?: (?:fix|fixing|change|changing|update|updating|bring|clean|cleaning|remove|removing)(?: up)?)?(?: the| my yes to the)? (?:(programme file)(?: update| up to date)?|((?:drifted )?(?:github )?settings(?: fix)?)|(?:instruction )?copies(?: cleanup)?)$/.exec(lower);
  if (back?.[1] && (update || agreed.includes('update'))) return { update: 'no' };
  if (back?.[2] && (fix || agreed.includes('settings'))) return { fix: 'no' };
  if (back && !back[1] && !back[2] && (copies || agreed.includes('copies'))) return { cleanCopies: 'no' };
  if (update && /^(?:update|bring) (?:the )?programme file(?: up to date)?$/.test(lower)) return { update: 'yes' };
  if (fix && /^fix (?:the )?(?:drifted )?(?:github )?settings$/.test(lower)) return { fix: 'yes' };
  const lanes = /^(?:change )?(?:the )?live lanes(?: to| =|:)? (.+)$/.exec(lower);
  const byNumber = changeByNumber(lanes ? `${NUMBER.lanes} ${lanes[1]}` : lower, table, message => new AnswerError(message));
  // The settings file keeps the owner's own words beside the value.
  if (byNumber) return byNumber.liveLanes ? { ...byNumber, said } : byNumber;
  throw refused();
}

module.exports = Object.freeze({ CHANGE_LATER, namedMerge, stepsLeftLines, standing, unchangedLine, NOT_READ, UNREAD_PART, unreadAgentLine, DOES, FILES_TASKS, TABLE_HEADER, proposalTable, tableLines, WHERE, branchRequiredChecks, summaryParts, finishRows, fixResultLines, mergedFiles, mergedOwnChecks, plainTextReady, parseChange, programmeUpdate, programmeUpdateText, questionNumbers, renderSummary, rowConversionOffered, settingsRows, settingsStatusLine, summaryRows, updateWords, withTasks });
