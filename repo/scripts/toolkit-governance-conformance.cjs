'use strict';

// The governance check (`toolkit-governance.cjs check`): a read-only conformance report for one repository. It never
// writes anything. Exit codes: 0 conformant, 1 drift, incomplete materials or a decision still
// pending, 2 the state could not be read, 3 unverified (no drift, but an online GitHub read could not
// confirm a setting; the report names the repository admin's step).
//
// It reports the governance state, the governed block (missing, legacy, edited by hand or older
// than this Toolkit's source), the programme binding, the no-force-push branch ruleset an ENABLED
// GitHub repository must carry (asked of GitHub through `gh`; `--offline` skips it and an
// unreachable GitHub reports it unverified, which never counts as present or as drift), the
// default-branch protection the binding's required checks need (toolkit-governance-protection.cjs:
// required checks match and are pinned, one job produces each and cannot be masked, merge commits
// only), the dependency and security settings (toolkit-governance-security.cjs: Dependabot alerts,
// security and version updates, secret scanning, push protection, CodeQL, private vulnerability
// reporting, and auto-merge only where the binding allows it and the default branch is protected),
// whether the repository carries a current plain-text check, and whether the governance question hook is
// active on each host. Enforcement never counts as active unless a host really runs the hook:
// hosts without plugin hooks (cloud sessions, Claude Projects threads) and OpenCode are
// `unsupported`.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const governance = require('./toolkit-governance-state.cjs');
const ruleset = require('./toolkit-governance-ruleset.cjs');
const protection = require('./toolkit-governance-protection.cjs');
const security = require('./toolkit-governance-security.cjs');
const governanceApp = require('./toolkit-governance-app.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const GOVERNED_SOURCE_REL = 'repo/contracts/agent-rules/toolkit-governed-rules.md';
const VERSION_REL = 'repo/contracts/toolkit-local-bridge/version.json';
const QUESTION_HOOK = 'toolkit-governance-hook';
// Each host's hook file and the script its UserPromptSubmit entry must run. Codex's question hook runs
// the helper hook script, so it shares that hook's installed Windows launcher.
const HOST_HOOK_FILES = Object.freeze({
  claude_code: Object.freeze({ parts: ['.claude-plugin', 'hooks', 'hooks.json'], script: `${QUESTION_HOOK}.cjs`, reason: 'installed-state-not-checked' }),
  codex: Object.freeze({ parts: ['.codex-plugin', 'hooks', 'hooks.json'], script: 'toolkit-codex-helper-hook.cjs', reason: 'runs-once-you-trust-the-plugin-hooks' }),
});

// The governed block this Toolkit copy would install now.
function expectedGovernedBlock(root = ROOT) {
  const version = JSON.parse(fs.readFileSync(path.join(root, ...VERSION_REL.split('/')), 'utf8')).version;
  const body = fs.readFileSync(path.join(root, ...GOVERNED_SOURCE_REL.split('/')), 'utf8');
  return { source: GOVERNED_SOURCE_REL, name: governance.GOVERNED_BLOCK, version, body };
}

// Whether this Toolkit copy ships the prompt-submit question hook for a host. A host whose hook files
// carry no question hook reports `inactive`; a shipped hook is not yet proof that it is installed
// and trusted on this computer.
function enforcementStatus(root = ROOT) {
  const hosts = {};
  for (const [host, spec] of Object.entries(HOST_HOOK_FILES)) {
    let shipped = false;
    try {
      const config = JSON.parse(fs.readFileSync(path.join(root, ...spec.parts), 'utf8'));
      const entries = config && config.hooks && Array.isArray(config.hooks.UserPromptSubmit) ? config.hooks.UserPromptSubmit : [];
      shipped = JSON.stringify(entries).includes(spec.script);
    } catch { shipped = false; }
    hosts[host] = shipped
      ? { status: 'shipped', reason: spec.reason }
      : { status: 'inactive', reason: 'question-hook-not-shipped' };
  }
  hosts.opencode = { status: 'unsupported', reason: 'no-prompt-blocking-mechanism' };
  hosts.cloud_and_projects = { status: 'unsupported', reason: 'not-enforced-in-cloud-sessions' };
  return hosts;
}

function finding(id, severity, message) { return Object.freeze({ id, severity, message }); }

// Reads only. Options pass through to the state reader (registry location in tests) and may set
// `toolkitRoot` for the source comparison, `offline: true` to skip the GitHub reads, and
// `rulesetReader`, `protectionReader` and `securityReader` (tests).
function checkConformance(cwd, options = {}) {
  const toolkitRoot = options.toolkitRoot || ROOT;
  let state;
  try {
    state = governance.governanceState(cwd, options);
  } catch (error) {
    return report(2, null, [finding('STATE_ERROR', 'error', `The governance state could not be read (${error && error.code ? error.code : 'unexpected error'}).`)], toolkitRoot);
  }
  const findings = [];
  if (state.state === 'UNAVAILABLE') {
    findings.push(finding('GOVERNANCE_UNAVAILABLE', 'unverified', "Couldn't check governance. Ordinary work continues with global rules; no governance effects or standing task auto-merge until it can be checked."));
    return report(2, state, findings, toolkitRoot);
  }
  if (state.rule === 'ERROR') {
    findings.push(finding('STATE_ERROR', 'error', `The governance state could not be read (${state.error_code}); ordinary work continues without governance effects.`));
    return report(2, state, findings, toolkitRoot);
  }
  if (state.rule === 'E1') {
    findings.push(finding('STATE_ERROR', 'error', `The governance state could not be read: ${governance.unreadableRepositoryText(state.reason)}. Restore that file from a good copy; ordinary work continues, but governed records, gate admission and finality hold.`));
    return report(2, state, findings, toolkitRoot);
  }
  if (state.rule === 'R1') {
    findings.push(finding('NOT_A_REPOSITORY', 'info', 'Not inside a git repository: GitHub governance is DISABLED automatically, and the global rules and coding gates apply.'));
    return report(0, state, findings, toolkitRoot);
  }
  if (state.rule === 'R8') {
    findings.push(finding('NOT_GITHUB', 'info', 'This repository is not on github.com, so GitHub governance is DISABLED automatically: the global rules and coding gates apply.'));
    return report(0, state, findings, toolkitRoot);
  }
  if (state.state === 'ERROR') {
    findings.push(finding('MERGED_BINDING_INVALID', 'error', `The programme binding merged on the default branch cannot be used (${state.merged.problems.join(', ') || 'unreadable'}). Ordinary work continues; governed records, gate admission and finality hold until a pull request fixes it.`));
    return report(2, state, findings, toolkitRoot);
  }
  if (state.state === 'UNDECIDED') {
    const pending = new (require('./toolkit-governance-proposal.cjs').GovernanceProposals)({ registryOptions: options }).pending(cwd);
    if (['read-only', 'unavailable'].includes(pending?.kind)) return report(pending.kind === 'read-only' ? 0 : 2, state,
      [finding(pending.kind === 'read-only' ? 'READ_ONLY_ACCOUNT' : 'GOVERNANCE_UNAVAILABLE', pending.kind === 'read-only' ? 'info' : 'unverified', pending.text)], toolkitRoot);
    findings.push(finding('DECISION_PENDING', 'drift', pending?.text || 'No governance decision is merged on the default branch. Say toolkit governance and answer its three setup questions in chat; the pull request it prepares decides once you merge it.'));
  }
  if (state.state === 'DISABLED') {
    if (state.rule === 'M2') findings.push(finding('REPOSITORY_DISABLED', 'info', 'The binding merged on the default branch sets governance to disabled; only an owner-merged pull request turns it back on.'));
    if (state.rule === 'M2') findings.push(...appFindings(state, options));
    if (state.rule === 'M2') findings.push(...cloudWorkflowLeftovers(state));
    if (state.rule === 'S1') findings.push(finding('EVIDENCE_STORE', 'info', 'This repository is an evidence store a programme binding names: agent-managed, never governed, and never asked about.'));
    if (state.rule === 'R1s') findings.push(finding('SCRATCH_CLONE', 'info', "This repository is a scratch clone in another repository's ignored .tmp folder: never governed, and never asked about."));
    if (state.materials.governed_block) findings.push(finding('GOVERNED_BLOCK_IGNORED', 'info', state.rule === 'M2' ? 'Governance is disabled for this repository, so the governed block in AGENTS.md is not followed.' : ['S1', 'R1s'].includes(state.rule) ? 'This repository is not governed, so the governed block in AGENTS.md is not followed.' : 'You disabled Toolkit governance here, so the governed block in AGENTS.md is not followed.'));
    return report(0, state, findings, toolkitRoot);
  }
  if (state.materials.binding_present && state.materials.binding_problems.length) {
    findings.push(finding('BINDING_INVALID', 'drift', `The working tree's programme binding is invalid: ${state.materials.binding_problems.join(', ')}.`));
  }
  if (state.notes.includes('binding-belongs-to-other-repository')) findings.push(finding('BINDING_FOREIGN', 'drift', `The default branch's programme binding belongs to ${state.merged.foreign_repository}, so it does not apply here.`));
  if (state.notes.includes('merged-binding-stale')) findings.push(finding('MERGED_BINDING_STALE', 'drift', `The last read of the merged binding is over 24 hours old, so governed records, gate admission and finality hold; run \`${governance.governanceCommand('status')}\` online.`));
  if (state.notes.includes('binding-v2-migration-offered')) findings.push(finding('BINDING_V1', 'info', 'The merged binding is version 1; the next setup pull request moves it to version 2.'));
  // No repository needs a governed block: the installed Toolkit gives an ENABLED repository's sessions
  // the governed rules, and elsewhere they do not apply. One still there is a leftover copy in every
  // state, never something to refresh.
  if (state.materials.governed_block) findings.push(...leftoverBlockFindings(state.root, toolkitRoot, state.state === 'ENABLED'));
  if (state.state === 'ENABLED') findings.push(...plainTextFindings(state.root, toolkitRoot));
  const { rulesetResult, protectionResult, securityResult, findings: settings } = state.state === 'ENABLED' ? settingsReads(state, options, toolkitRoot) : { rulesetResult: null, protectionResult: null, securityResult: null, findings: [] };
  findings.push(...settings);
  if (state.state === 'ENABLED' && state.materials.binding && state.merged && state.merged.status === 'enabled') findings.push(taskMergeSettingFinding(state.root, options));
  if (state.state === 'ENABLED' && state.materials.binding) findings.push(...appFindings(state, options));
  if (state.state === 'ENABLED' && state.materials.binding) findings.push(...cloudWorkflowFindings(state, toolkitRoot, options), ...cloudSweepReachFindings(state, options));
  const drift = findings.some(entry => entry.severity === 'drift');
  // An online run whose GitHub reads could not confirm a setting is not conformant: it is unverified
  // (exit 3) until a repository admin re-runs the check signed in. An offline or test run chose not to
  // read, so its unverified items keep exit 0.
  return report(drift ? 1 : unverifiedExit(findings, options), state, findings, toolkitRoot, rulesetResult, protectionResult, securityResult, cloudJobsGuide(state, toolkitRoot));
}

// The repository settings an ENABLED repository needs, read from GitHub: the no-force-push ruleset,
// the default branch's protection (required checks match the binding and are pinned, merge commits
// only, up to date before merging) and the dependency and security settings. The governance check and
// the daily background read (toolkit-governance-parts.cjs) both read them here.
// { rulesetResult, protectionResult, securityResult, findings }.
function settingsReads(state, options = {}, toolkitRoot = ROOT) {
  const findings = [];
  const rulesetResult = options.offline === true
    ? Object.freeze({ status: 'not-checked', reason: 'offline', bypass: null })
    : ruleset.noForcePushRuleset(state.root, options.rulesetReader ? { reader: options.rulesetReader } : {});
  findings.push(...rulesetFindings(rulesetResult));
  let protectionResult = null;
  const requiredChecks = state.materials?.binding ? governance.bindingRequiredChecks(state.root, options) : null;
  if (requiredChecks) {
    protectionResult = protection.defaultBranchProtection(state.root, {
      requiredChecks,
      commit: state.merged?.commit,
      offline: options.offline === true,
      ...(options.protectionReader ? { reader: options.protectionReader } : {}),
    });
    findings.push(...protectionFindings(protectionResult));
  }
  let securityResult = null;
  if (state.materials?.binding) {
    securityResult = security.dependencySecurity(state.root, {
      offline: options.offline === true,
      protectionResult,
      commit: state.merged?.commit,
      toolkitRoot,
      ...(options.securityReader ? { reader: options.securityReader } : {}),
    });
    findings.push(...securityFindings(securityResult));
  }
  return { rulesetResult, protectionResult, securityResult, findings };
}

// The same reads with what the governance summary's settings rows also need
// (toolkit-governance-summary.cjs settingsRows): the ruleset that keeps the programme state branch,
// where the merged programme file keeps one (`keepsState`), and the default branch's own protection
// read where the binding names no required check. The summary and the background read
// (toolkit-governance-parts.cjs) both read them here, so the drift they save says whether the summary
// asks its settings question; and whether GitHub runs Toolkit's workflows here
// (toolkit-governance-workflows.cjs). The failure this prevents (G2 round 1, g2-1546-s4 M1): the session-start
// note promised the owner a yes that the summary then refused, since it asked nothing.
function summaryReads(state, options = {}, { keepsState = false } = {}) {
  const reads = settingsReads(state, options);
  const online = options.offline !== true;
  reads.keepState = keepsState && online ? ruleset.keepStateRuleset(state.root, options.rulesetReader ? { reader: options.rulesetReader } : {}) : null;
  reads.branchRead = online && reads.protectionResult?.reason === 'binding-has-no-required-checks' && state.repository ? (options.protectionReader || protection.ghProtectionReader)(state.repository) : null;
  reads.workflows = online && state.repository && (options.workflowReader || options.testOnly !== true)
    ? require('./toolkit-governance-workflows.cjs').workflowState(state.repository, options.workflowReader ? { reader: options.workflowReader } : { ghJson: ruleset.ghJson }) : null;
  if (reads.workflows?.unread) reads.findings.push(finding('WORKFLOWS_UNVERIFIED', 'unverified', `Whether GitHub runs Toolkit's workflows here could not be checked (${reads.workflows.unread}).`));
  else if (reads.workflows && (!reads.workflows.actions || reads.workflows.off.length)) reads.findings.push(finding('WORKFLOWS_SWITCHED_OFF', 'drift', `GitHub has ${reads.workflows.actions ? reads.workflows.off.map(entry => entry.file).join(', ') : 'GitHub Actions'} switched off, so nothing runs there. Refresh governance asks one question for what Toolkit can fix now.`));
  return reads;
}

// The governance GitHub App: set up while governance is on, nothing left behind once it is off. Read
// only (names of the repository's variables and secrets, and what an App that is set up may do); a
// missing App never counts as drift, but one GitHub would refuse to sign in does.
function appFindings(state, options) {
  let slug = null;
  try { const identity = governance.readIdentity(state.root); slug = identity.valid ? governance.remoteSlug(identity.remote) : null; } catch { slug = null; }
  if (!slug) return [];
  const read = { reader: options.appReader || governanceApp.ghReader,
    offline: options.offline === true || (!options.appReader && (options.testOnly === true || process.env.TOOLKIT_GOVERNANCE_OFFLINE === '1')) };
  const appState = governanceApp.appState(slug, read);
  const others = governance.enabledRepositories(options).filter(name => name.toLowerCase() !== slug.toLowerCase());
  const found = governanceApp.appFinding(state.state, slug, governance.bindingStoreRepository(state.root, options), appState, others);
  return found ? [found] : [];
}

// Report the repository's own switch; governance never asks or drafts an answer here.
function taskMergeSettingFinding(root, options) {
  const answer = governance.taskAutoMerge(root, options);
  const on = answer.auto_merge === 'after-gates';
  if (answer.reason === 'no-switch-set') return finding('TASK_AUTO_MERGE_UNSET', 'info', governance.TASK_SWITCH_UPGRADE_LINE);
  return finding(on ? 'TASK_AUTO_MERGE_ON' : 'TASK_AUTO_MERGE_OFF', 'info',
    `Task auto-merge: ${on ? 'on' : 'off'} (${answer.reason}). It is this repository's task_prs.auto_merge in the merged binding; say refresh governance to see or change it. Governance, hooks, setup and merge-rule changes still wait for the owner's typed merge.`);
}

function rulesetFindings(result) {
  return [...rulesetStatusFindings(result), ...dependabotBlockerFindings(result)];
}

// Every other ruleset that still blocks force pushes on Dependabot's branches, named, beside whatever the
// no-force-push ruleset itself reads as. Toolkit never changes one of these.
function dependabotBlockerFindings(result) {
  const blockers = Array.isArray(result.blocked_by) ? result.blocked_by : [];
  if (!blockers.length) return [];
  const named = blockers.map(ruleset.blockerName).join(', ');
  return [finding('RULESET_OTHER_BLOCKS_DEPENDABOT', 'drift', `${named.charAt(0).toUpperCase()}${named.slice(1)} still ${blockers.length === 1 ? 'blocks' : 'block'} force pushes on Dependabot's own branches, so Dependabot cannot rebase or recreate its pull requests. Toolkit does not change ${blockers.length === 1 ? 'it' : 'them'}: leave ${ruleset.DEPENDABOT_BRANCHES} out of ${blockers.length === 1 ? 'it' : 'each'} on GitHub, or ask whoever owns ${blockers.length === 1 ? 'it' : 'them'}.`)];
}

function rulesetStatusFindings(result) {
  if (result.status === 'missing') return [finding('RULESET_NO_FORCE_PUSH_MISSING', 'drift', 'This governed repository has no active branch ruleset blocking force pushes on all branches but Dependabot\'s own (non_fast_forward on ~ALL). The one-time migration offers to add it, with your approval.')];
  if (result.status === 'old-shape') return [finding('RULESET_BLOCKS_DEPENDABOT', 'drift', `The ruleset that blocks force pushes (${result.old.map(entry => `"${entry.name}"`).join(', ')}) covers Dependabot's own branches too, so Dependabot cannot rebase or recreate its pull requests. Refresh governance offers to leave those branches out.`)];
  if (result.status === 'present' && result.bypass === 'allowed') return [finding('RULESET_BYPASS_ALLOWED', 'info', 'The no-force-push ruleset is present but lists bypass actors, who can still force-push.')];
  if (result.status === 'present' && result.bypass === 'not-visible') return [finding('RULESET_BYPASS_NOT_VISIBLE', 'info', 'The no-force-push ruleset is present; its bypass list is visible only with write access.')];
  if (result.status === 'not-enforceable') return [finding('RULESET_NOT_ENFORCEABLE', 'info', 'GitHub cannot enforce a no-force-push ruleset here (a private repository on GitHub Free has no rulesets or branch protection), so nothing server-side blocks force pushes. Toolkit\'s local force-push guard is the fallback.')];
  if (result.status === 'unverified') return [finding('RULESET_UNVERIFIED', 'unverified', `The no-force-push ruleset could not be checked (${result.reason}); sign in with \`gh auth login\` and run the check again.`)];
  if (result.status === 'not-applicable') return [finding('RULESET_NOT_APPLICABLE', 'info', 'The no-force-push ruleset applies to GitHub repositories only; this one is hosted elsewhere.')];
  if (result.status === 'not-checked') return [finding('RULESET_NOT_CHECKED', 'unverified', 'The no-force-push ruleset was not checked (offline).')];
  return [];
}

// Every governed repository carries the plain-text check (secure-ci-cd), installed with the governed
// materials through a pull request; the Toolkit's own repository too. A repository may switch it off only
// with a recorded reason (`off_reason` in its settings).
function plainTextFindings(repoRoot, toolkitRoot) {
  let installer;
  try { installer = require(path.join(toolkitRoot, 'skills', 'secure-ci-cd', 'scripts', 'install-plain-text-check.cjs')); }
  catch { return [finding('PLAIN_TEXT_CHECK_NOT_CHECKED', 'info', 'This Toolkit copy has no plain-text check to compare with.')]; }
  let settings = null;
  try { settings = JSON.parse(fs.readFileSync(path.join(repoRoot, installer.CONFIG_PATH), 'utf8').replace(/^\uFEFF/, '')); }
  catch (error) {
    if (error && error.code === 'ENOENT') return [finding('PLAIN_TEXT_CHECK_MISSING', 'drift', 'This governed repository has no plain-text check (.github/plain-text.json). A rules refresh installs it through a pull request.')];
    return [finding('PLAIN_TEXT_CHECK_DRIFT', 'drift', 'The plain-text check settings (.github/plain-text.json) could not be read; fix the file through a pull request.')];
  }
  if (settings && typeof settings.off_reason === 'string' && settings.off_reason.trim()) {
    return [finding('PLAIN_TEXT_CHECK_OFF', 'info', `The plain-text check is switched off here, with a recorded reason: ${settings.off_reason.trim()}`)];
  }
  const problems = installer.drift(repoRoot);
  return problems.length
    ? [finding('PLAIN_TEXT_CHECK_DRIFT', 'drift', `The plain-text check is out of date (${problems.join('; ')}); a rules refresh updates it through a pull request.`)]
    : [];
}

const PROTECTION_FINDINGS = Object.freeze({
  P1: ['PROTECTION_CHECKS_MISMATCH', 'The default branch must require exactly the checks in the programme binding'],
  P2: ['PROTECTION_CHECK_UNPINNED', 'Each required check must be pinned to GitHub Actions, or a job of another app or a status of that name can satisfy it'],
  P3: ['PROTECTION_PRODUCER', 'Exactly one workflow job must produce each required check'],
  P4: ['PROTECTION_MASKING', 'A required check must run on every pull request and must not pass while a job it waits for failed'],
  P5: ['PROTECTION_MERGE_METHODS', 'The default branch must allow merge commits only'],
  P6: ['PROTECTION_UP_TO_DATE', 'The default branch must require branches to be up to date before merging'],
  P7: ['PROTECTION_ONE_RUN', 'A required check\'s workflow must run once per commit: on pull requests, the merge queue and pushes to the default branch only'],
});

function protectionFindings(result) {
  if (result.status === 'not-applicable') return [];
  if (result.status === 'not-enforceable') return [finding('PROTECTION_NOT_ENFORCEABLE', 'info', 'GitHub cannot protect the default branch here (a private repository on GitHub Free has no rulesets or branch protection).')];
  if (result.reason === 'binding-has-no-required-checks') return [finding('PROTECTION_UNVERIFIED', 'unverified', 'The programme binding names no required checks, so default-branch protection was not checked.')];
  if (result.reason === 'identity-unreadable') return [finding('PROTECTION_UNVERIFIED', 'unverified', 'Default-branch protection could not be checked (the repository identity is unreadable).')];
  const out = [];
  for (const [id, [code, rule]] of Object.entries(PROTECTION_FINDINGS)) {
    const check = result.checks[id];
    if (!check || check.status === 'ok') continue;
    if (check.status === 'drift') {
      const fix = protection.SETTINGS_CHECKS.includes(id) ? ' The one-time migration offers a Toolkit ruleset for this, with your approval; a rule in another ruleset is changed by hand.' : ' Fix the workflow through a pull request.';
      out.push(finding(code, 'drift', `${rule}: ${check.details.join('; ')}.${fix}`));
    } else if (check.status === 'not-checked') {
      out.push(finding(`${code}_NOT_CHECKED`, 'unverified', `${rule}: not checked (offline).`));
    } else if (check.status === 'unverified') {
      out.push(finding(`${code}_UNVERIFIED`, 'unverified', `${rule}: could not be confirmed (${check.details.join('; ')}).${protection.SETTINGS_CHECKS.includes(id) ? ' Sign in with `gh auth login` as a repository admin and run the check again.' : ''}`));
    }
  }
  return out;
}

const SECURITY_FINDINGS = Object.freeze({
  S1: ['SECURITY_DEPENDABOT_ALERTS', 'Dependabot alerts must be on'],
  S2: ['SECURITY_DEPENDABOT_UPDATES', 'Dependabot security updates must be on'],
  S3: ['SECURITY_VERSION_UPDATES', 'Dependabot version updates must cover every package ecosystem in the repository'],
  S4: ['SECURITY_SECRET_SCANNING', 'Secret scanning and push protection must be on'],
  S5: ['SECURITY_CODE_SCANNING', 'CodeQL code scanning must be set up'],
  S6: ['SECURITY_PRIVATE_REPORTING', 'Private vulnerability reporting must be on'],
  S7: ['SECURITY_AUTO_MERGE', 'Dependabot auto-merge needs the workflow, the repository setting and a protected default branch'],
});

function securityFindings(result) {
  if (result.status === 'not-applicable') return [];
  if (result.reason === 'identity-unreadable') return [finding('SECURITY_UNVERIFIED', 'unverified', 'Dependency and security settings could not be checked (the repository identity is unreadable).')];
  const out = [];
  for (const [id, [code, rule]] of Object.entries(SECURITY_FINDINGS)) {
    const check = result.checks[id];
    if (!check || check.status === 'ok' || check.status === 'not-applicable') continue;
    if (check.status === 'drift') {
      const fix = id === 'S3' && result.files && !result.files.dependabot ? ' Add the missing entries to the existing file through a pull request.'
        : id === 'S7' ? ' Refresh governance shows who it waits on and asks one question for what Toolkit can fix now; a binding change goes through a pull request.'
            : ' On by default under governance: `toolkit governance security` turns on what the GitHub plan allows.';
      out.push(finding(code, 'drift', `${rule}: ${check.details.join('; ')}.${fix}`));
    } else if (check.status === 'not-on-plan') {
      out.push(finding(`${code}_NOT_ON_PLAN`, 'info', `${rule}: ${check.details.join('; ')}, so it is not required here.`));
    } else if (check.status === 'not-checked') {
      out.push(finding(`${code}_NOT_CHECKED`, 'unverified', `${rule}: not checked (offline).`));
    } else {
      out.push(finding(`${code}_UNVERIFIED`, 'unverified', `${rule}: could not be confirmed (${check.details.join('; ')}). Sign in with \`gh auth login\` as a repository admin and run the check again.`));
    }
  }
  return out;
}

// A governed block (or the older GLOBAL-AGENTS.MD-TEMPLATE block) an older setup left in AGENTS.md.
// In an ENABLED repository its sessions follow the rules the installed Toolkit gives them, so the block
// is removed by pull request once every app that works in the repository runs this Toolkit version;
// until then it does no harm. Before governance is on the block is not followed, and the cleanup is
// offered once it is. Broken markers still block that removal.
function leftoverBlockFindings(repoRoot, toolkitRoot, enabled) {
  const materials = governance.readGovernedBlock(repoRoot);
  if (!materials.present) return [];
  const out = [];
  if (materials.marker_errors > 0) out.push(finding('MARKERS_BROKEN', 'drift', 'The Toolkit markers in AGENTS.md are broken; fix them before the leftover governed block can be removed.'));
  const which = materials.legacy ? 'the old GLOBAL-AGENTS.MD-TEMPLATE block' : 'a governed block';
  if (!enabled) {
    out.push(finding('GOVERNED_BLOCK_LEFTOVER', 'info', `AGENTS.md still carries ${which} from an older setup. It is a leftover copy and is not followed: governance is not on here, so its rules do not apply. Removing it is the owner's choice; once governance is on, \`refresh governance\` offers the cleanup.`));
    return out;
  }
  let version = 'this';
  try { version = expectedGovernedBlock(toolkitRoot).version; } catch { /* the note still stands */ }
  out.push(finding('GOVERNED_BLOCK_LEFTOVER', 'info', `AGENTS.md still carries ${which}. The installed Toolkit now gives sessions the governed rules, so the block is a leftover copy: remove it by pull request once every app working here runs Toolkit ${version} or later (toolkit-governance-cleanup.cjs previews and makes the changes).`));
  return out;
}

// The default cloud workflows a governed repository carries (DEFAULT_CLOUD_WORKFLOWS in
// toolkit-cloud-workflows.cjs) and its vendored plain-text check. A missing or hand-edited copy, or
// someone else's file in its place, is drift; an older copy is only noted, since every refresh updates
// it. The Toolkit's own checkout runs its own files and is skipped.
// Whether a rules refresh from this Toolkit checkout moves a copy pinned to `pin` forward: true only
// when the checkout's HEAD is on origin/main and already contains the pin. A newer pin (another
// computer refreshed from a later main) or a checkout off main would roll the copy back, or the
// refresh refuses: false. 'shallow' when the checkout is on main but is a shallow clone (cloud
// sessions clone 50 commits deep), whose history may just stop before the pin. Three git reads at
// most per pin, local only.
function pinDirection(toolkitRoot, head) {
  const git = args => { const run = spawnSync('git', args, { cwd: toolkitRoot, encoding: 'utf8', windowsHide: true, shell: false }); return !run.error && run.status === 0 ? String(run.stdout || '').trim() : null; };
  let onMain;
  let shallow;
  return pin => {
    if (!/^[0-9a-f]{40}$/.test(String(pin || '')) || !/^[0-9a-f]{40}$/.test(String(head || ''))) return false;
    if (onMain === undefined) onMain = git(['merge-base', '--is-ancestor', head, 'refs/remotes/origin/main']) !== null;
    if (!onMain) return false;
    if (git(['merge-base', '--is-ancestor', pin, head]) !== null) return true;
    if (shallow === undefined) shallow = git(['rev-parse', '--is-shallow-repository']) === 'true';
    return shallow ? 'shallow' : false;
  };
}

function cloudWorkflowFindings(state, toolkitRoot, options = {}) {
  // From a plugin copy (no git) the check renders from the managed Toolkit checkout, with its own
  // installer, as the turn-on and the rules refresh do.
  if (!options.toolkitRoot) toolkitRoot = require('./toolkit-cloud-workflows.cjs').sourceRoot({ self: toolkitRoot });
  const workflows = require('./toolkit-cloud-workflows.cjs').installerAt(toolkitRoot);
  // The copies are judged on origin's default branch: its head as this computer's binding read last
  // fetched it (state.merged), read from the checkout's git objects into a scratch folder with no
  // network read. Never the working tree: a checkout behind origin, on another branch or with local
  // changes would otherwise name copies as missing that the repository has, and send a controller to
  // open a needless refresh pull request. With no fetched head, or one the checkout lacks, nothing is
  // named.
  const fetched = state.merged || {};
  if (!/^[0-9a-f]{40}$/.test(String(fetched.commit || '')) || !/^[A-Za-z0-9_][A-Za-z0-9._/-]{0,199}$/.test(String(fetched.default_branch || ''))) {
    return [finding('CLOUD_WORKFLOWS_UNCHECKED', 'info', 'The Toolkit copies could not be checked: origin\'s default branch has not been read on this computer yet; run toolkit-governance.cjs status online, then check again.')];
  }
  const refresher = require('./toolkit-cloud-workflows-refresh.cjs');
  let files;
  try { files = new refresher.BranchSnapshot(state.root, fetched.commit, fetched.default_branch, { fetch: false }).write(); } catch (error) {
    return [finding('CLOUD_WORKFLOWS_UNCHECKED', 'info', `The Toolkit copies could not be checked: ${error.name === 'RefreshError' ? error.message : 'origin\'s default branch could not be read from this checkout.'}`)];
  }
  try { return copyFindings({ state, files, branch: fetched.default_branch, toolkitRoot, workflows, refresher, options }); } finally { fs.rmSync(files, { recursive: true, force: true }); }
}

// The findings for the default branch's files at `files` (cloudWorkflowFindings's snapshot).
function copyFindings({ state, files, branch, toolkitRoot, workflows, refresher, options }) {
  let result;
  let head = null;
  try {
    // The check compares with this checkout's own commit; only an install needs it to be on main.
    head = options.cloudWorkflowsCommit || workflows.toolkitHead(toolkitRoot);
    result = workflows.plan({ repo: files, root: toolkitRoot, commit: head, defaultBranch: branch });
  } catch (error) {
    return [finding('CLOUD_WORKFLOWS_UNCHECKED', 'info', `The cloud workflows could not be checked: ${error.name === 'InstallError' ? error.message : 'the Toolkit copy could not render them.'}`)];
  }
  const out = [];
  const direction = pinDirection(toolkitRoot, head);
  // Every row a refresh changes (rendered or copied; missing, edited or outdated; the vendored
  // plain-text check) carries its file, state, pin and whether a refresh from this checkout moves it
  // forward, for the session-start note (toolkit-governance-gate.cjs stalePinLines). A copy that names
  // no Toolkit commit (missing, or copied as it is) cannot be rolled back. Someone else's file in a
  // copy's place carries none: a refresh never writes over it.
  const refresh = row => (row.state === 'unmanaged' ? {} : { file: row.file, state: row.state, pin: row.toolkit || null, pinned: Boolean(row.pinned), head, refreshable: row.toolkit ? direction(row.toolkit) : true });
  for (const row of result.rows) {
    // A held row's workflow clashes with a file Toolkit did not write, which its own row reports.
    if (row.state === 'current' || row.held) continue;
    if (row.state === 'outdated' && row.kind === 'copied') out.push(Object.freeze({ ...finding('CLOUD_WORKFLOW_OUTDATED', 'info', `${row.file} ${row.why ? 'holds a setting no guard reads any more' : 'is an older Toolkit copy'}; \`toolkit-cloud-workflows.cjs --repo <checkout> --refresh-pr\` opens its refresh pull request.`), ...refresh(row) }));
    else if (row.state === 'outdated') out.push(Object.freeze({ ...finding('CLOUD_WORKFLOW_OUTDATED', 'info', `${row.file} differs from what a refresh writes now (${row.pinned ? 'it is pinned to one older Toolkit commit' : 'the Toolkit\'s workflow layout, an action pin or the CI workflow it follows'}); \`toolkit-cloud-workflows.cjs --repo <checkout> --refresh-pr\` opens its refresh pull request.`), ...refresh(row) }));
    else out.push(Object.freeze({ ...finding('CLOUD_WORKFLOW_DRIFT', 'drift', `${row.file} is ${row.state === 'missing' ? 'missing' : row.state === 'edited' ? 'edited by hand' : 'not a Toolkit copy'}, so ${row.consequence}. ${row.state === 'unmanaged' ? 'Move it aside in a pull request, then refresh the repository rules.' : 'Refresh the repository rules to fix it.'}`), ...refresh(row) }));
  }
  // The vendored plain-text check, compared with the check at the same Toolkit commit as the refresh does
  // (an older one is also PLAIN_TEXT_CHECK_DRIFT above, against this Toolkit copy's own files).
  const vendored = refresher.vendoredCheck({ target: files, root: toolkitRoot, commit: head });
  if (vendored?.state === 'outdated') out.push(Object.freeze({ ...finding('PLAIN_TEXT_CHECK_COPY_OUTDATED', 'info', `${vendored.file} is an older Toolkit copy; \`toolkit-cloud-workflows.cjs --repo <checkout> --refresh-pr\` opens its refresh pull request.`), ...refresh({ file: vendored.file, state: 'outdated' }) }));
  // A default branch other than main: the sweep cannot run there, so it is not expected.
  for (const row of result.not_copied || []) if (row.id.startsWith('programme-sweep')) out.push(finding('CLOUD_WORKFLOWS_UNCHECKED', 'info', `The ${row.id} workflow is not expected here: ${row.reason}.`));
  // A retired Toolkit file still here (the shard copies and list): the refresh pull request removes it,
  // so it counts as a stale copy for the session-start line. It names no Toolkit commit, so a refresh
  // never rolls it back.
  for (const row of result.retired || []) out.push(Object.freeze({ ...finding('CLOUD_WORKFLOW_RETIRED', 'info', `${row.file} is a retired Toolkit file (${row.why}); \`toolkit-cloud-workflows.cjs --repo <checkout> --refresh-pr\` opens the pull request that removes it.`), ...refresh({ file: row.file, state: 'retired' }) }));
  return out;
}

// Record 808: a governed repository the cloud sweep skips gets one line here. Toolkit no longer sweeps
// from a computer, so nothing else runs its pass: state on a public branch, or an evidence store under
// another owner (one governance App cannot reach it). Reported as info with the fix; never a drift.
// Setup names the same reasons for every governed repository this computer knows.
function cloudSweepSkipReason(binding) {
  if (!binding) return null;
  if (binding.state) return { code: 'CLOUD_SWEEP_PUBLIC_STATE', why: 'its programme state is on a public branch', fix: 'Move the state to a private evidence store (say toolkit store)' };
  const owner = String(binding.repository || '').split('/')[0].toLowerCase();
  const store = String(binding.store?.repository || '');
  if (owner && store && store.split('/')[0].toLowerCase() !== owner) return { code: 'CLOUD_SWEEP_FOREIGN_STORE', why: `its evidence store ${store} belongs to another owner, so one governance App cannot reach it`, fix: "Move the store under this repository's owner" };
  return null;
}

function cloudSweepReachFindings(state, options = {}) {
  const reason = cloudSweepSkipReason((options.mergedBinding || governance.mergedBinding)(state.root, options));
  if (!reason) return [];
  return [finding(reason.code, 'info', `The cloud sweep skips this repository: ${reason.why}. ${reason.fix}; until then nothing sweeps this repository, so run ${require('./toolkit-user-state.cjs').programmeCommand('refresh')} by hand.`)];
}

// Toolkit workflow copies left in a repository whose merged binding turns governance off: the sweep
// and its gate, and the retired test shards and Shard Timings copies. The pull request that turns governance
// off removes them; a copy still here means it was made before that, or by hand. Only a file starting
// with the Toolkit's rendered-copy marker counts, found by that marker wherever the test shards copy's
// list put it. Report only, never a drift.
function cloudWorkflowLeftovers(state) {
  const workflows = require('./toolkit-cloud-workflows.cjs');
  const left = workflows.markedCopies(state.root).map(row => row.file);
  return left.length ? [finding('CLOUD_WORKFLOW_LEFT_OVER', 'info', `Governance is off, but the Toolkit's cloud workflow copies are still here: ${left.join(', ')}. Remove them in a pull request; they do nothing for governance while it is off.`)] : [];
}

// The cloud jobs guide from the contract: each job and the tokens it mints from the governance App. `held` lists the workflow files
// on origin's default branch as this computer last fetched it, null when they could not be read, so no job is shown that cannot run here.
function cloudJobsGuide(state, toolkitRoot) {
  if (state?.state !== 'ENABLED' || !fs.existsSync(path.join(toolkitRoot, 'repo/contracts/cloud-jobs.json'))) return null;
  return { ...require('./toolkit-cloud-jobs.cjs').buildCloudJobsGuide({ root: toolkitRoot }), held: heldWorkflows(state) };
}

function heldWorkflows(state) {
  const commit = String(state.merged?.commit || '');
  if (!/^[0-9a-f]{40}$/.test(commit)) return null;
  // Local objects only: a partial clone never fetches for this.
  const run = spawnSync('git', ['ls-tree', '-z', '--name-only', '--full-tree', commit, '--', '.github/workflows/'], { cwd: state.root, env: { ...process.env, GIT_NO_LAZY_FETCH: '1' }, encoding: 'utf8', windowsHide: true, shell: false });
  return run.error || run.status !== 0 ? null : run.stdout.split('\0').filter(Boolean);
}

function unverifiedExit(findings, options = {}, environment = process.env) {
  const offline = options.offline === true || options.testOnly === true || environment.TOOLKIT_GOVERNANCE_OFFLINE === '1';
  return !offline && findings.some(entry => entry.severity === 'unverified') ? 3 : 0;
}

const UNVERIFIED_STEP = 'A repository admin signs in with `gh auth login` and runs the governance check (`toolkit-governance.cjs check`) again; until then nothing here counts as conformant.';

function report(exitCode, state, findings, toolkitRoot, rulesetResult = null, protectionResult = null, securityResult = null, cloudJobs = null) {
  const code = exitCode === 2 ? 2 : (findings.some(entry => entry.severity === 'drift') ? 1 : exitCode);
  return Object.freeze({
    schema: 'toolkit.governance-conformance.v1',
    exit_code: code,
    status: code === 0 ? 'conformant' : code === 1 ? 'drift' : code === 3 ? 'unverified' : 'error',
    ...(code === 3 ? { next_step: UNVERIFIED_STEP } : {}),
    state,
    findings: Object.freeze([...findings]),
    no_force_push_ruleset: rulesetResult,
    default_branch_protection: protectionResult,
    dependency_security: securityResult,
    cloud_jobs: cloudJobs,
    enforcement: enforcementStatus(toolkitRoot),
  });
}

module.exports = Object.freeze({ checkConformance, cloudWorkflowFindings, cloudSweepReachFindings, cloudSweepSkipReason, enforcementStatus, expectedGovernedBlock, settingsReads, summaryReads, unverifiedExit, report, QUESTION_HOOK });
