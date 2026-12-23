#!/usr/bin/env node
'use strict';

// Governance comes only from the programme file merged on origin's default branch.
// enable/disable capture a terminal answer and prepare the same proposal as the host gate.
// publish is available to the assigned agent only with a live pending owner-answer receipt.
const path = require('node:path');
const { detectAgentHost } = require('./agent-host-markers.cjs');
const readline = require('node:readline');
const ownerTerminal = require('./owner-terminal.cjs');
const { AGENT_SHELL_MARKERS } = require('./agent-shell-markers.cjs');

const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const util = require('node:util');
const { GovernanceProposals, GitHubProposalTransport, BANK_ONLY, PROPOSAL_ERRORS, adoptionNotReady, publishStopped, publishError } = require('./toolkit-governance-proposal.cjs');
const governance = require('./toolkit-governance-state.cjs');
const { withoutRetiredKeys, withoutRetiredKeysText } = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const conformance = require('./toolkit-governance-conformance.cjs');
const gate = require('./toolkit-governance-gate.cjs');
const discovery = require('./toolkit-governance-discovery.cjs');
const bindingCache = require('./toolkit-governance-binding.cjs');
const protection = require('./toolkit-governance-protection.cjs');
const security = require('./toolkit-governance-security.cjs');
const hookCapability = require('./toolkit-hook-capability.cjs');
const governanceApp = require('./toolkit-governance-app.cjs');
const governanceBank = require('./toolkit-governance-bank.cjs');
const journey = require('./toolkit-governance-journey.cjs');
const { ownerFormat } = require('./toolkit-owner-format.cjs');
const turnoff = require('./toolkit-governance-turnoff.cjs');
const { AnswerError } = journey;
const summary = require('./toolkit-governance-summary.cjs');
const takeoverCheck = require('./toolkit-governance-takeover.cjs');
const { AnswerCheck, SAID_OFF, noLine, placed, unsureLine } = require('./toolkit-governance-later-words.cjs');
const { CHOSEN_PART, ChatReplies, MERGED_SETTINGS, REFERENCE_PREFIX, answered, changedLead, heldLines, notTold, saidIn } = require('./toolkit-governance-replies.cjs');
const { StandingYes, settled, writtenLines } = require('./toolkit-governance-standing.cjs');
const cleanupRoute = require('./toolkit-governance-cleanup.cjs');
const { mergedUpdate, ProgrammeUpdateWriter, UPDATE_LANDS, RAISE_LANDS, RAISE_LANDS_OWNER } = require('./toolkit-governance-update.cjs');
const { LiveLanes, MAX_LANES } = require('./toolkit-governance-lanes.cjs');
const adopt = require('./toolkit-governance-adopt.cjs');
const { GovernanceMaintenance, appendRunRecord } = require('./toolkit-governance-migration.cjs');
const finishing = require('./toolkit-governance-finish.cjs');
const { FirstInstallSweep } = require('./toolkit-governance-first-sweep.cjs');
const { DoneWhenBackfillStep } = require('./toolkit-governance-done-when.cjs');
const { managedToolkitFile } = require('./toolkit-user-state.cjs');

const CMD = subcommand => `\`${governance.governanceCommand(subcommand)}\``;
const { stateLabel: label, stateLines: describe, UNREADABLE_STEP } = governance;
const { copiesRow } = cleanupRoute;
// The visibilities GitHub gives a repository.
const VISIBILITIES = Object.freeze(['public', 'private', 'internal']);
const COMMANDS = Object.freeze(['status', 'discover', 'enable', 'disable', 'check', 'publish', 'security', 'migrate', 'setup', 'refresh', 'finish', 'off', 'programme-update', 'visibility', 'takeover-check']);
// The exit code that means "the questions or summary are shown; stop and wait for the owner's reply",
// as in setup toolkit. A shown step is finished, not a failure: the app would label any other exit Failed.
const BANK_SHOWN = 0;
// How many replies the owner's own terminal reads for one set of questions before it stops with nothing written.
const TERMINAL_TRIES = 5;
// Setup asked for when the merged binding could not be read just now reads it once more, with a longer
// limit for each git step than the first read had (a slow fetch or a lock held by another git process).
const BANK_REREAD_TIMEOUT_MS = 3 * bindingCache.GIT_TIMEOUT_MS;
// When even that read fails: the owner gets a plain line to type the command again, never a status.
const BANK_UNREAD = 'Toolkit governance could not be shown: a read ran out of time on this computer (as when it is busy) or failed, so the settings merged for this repository could not be confirmed. Nothing changed.';
const BANK_UNREAD_AGENTS = 'Agents: this line is for you alone. Show the owner the lines above exactly as printed, leaving out this line, then stop. Run no other governance command, and never show a status or check in place of it.';
// Causes that stay until someone changes this computer's or repository's settings: the unread line
// names them, so the owner is not told to retry something a retry cannot fix.
const LASTING_REFRESH_CAUSES = Object.freeze(['remote-redirected', 'shell-setting-refused', 'config-unreadable', 'git-not-started', 'hooks-unguarded', 'cache-unwritable']);
function bankUnreadLine(error, detail = null, answered = false) {
  if (answered) return `Nothing changed, and this answer was not used: the settings merged for this repository could not be read: ${bindingCache.refreshReason(error, detail)}. This does not clear on its own: fix that, then type toolkit governance again.`;
  if (!LASTING_REFRESH_CAUSES.includes(error)) return `${BANK_UNREAD}\n\n${ownerFormat.nextLine('type toolkit governance again in a moment')}`;
  return `Toolkit governance could not be shown because the settings merged for this repository could not be read: ${bindingCache.refreshReason(error, detail)}. Nothing changed, and this does not clear on its own.\n\n${ownerFormat.nextLine('fix that, then type toolkit governance again')}`;
}
const CLOUD_BANK = `This is a cloud session, where Toolkit cannot check that a reply is the owner's own, so an answer in this chat cannot be recorded. Answer from a Remote Control session on your computer, or run ${CMD('setup')} in your own terminal.`;
// The line after a reply that could not be used, asking for the reply again.
const NOT_NOTED = `Toolkit could not note this for this session (its session-start hook did not mark it, or its user-state folder could not be written), so a reply in chat cannot be recorded. Start a new session and say toolkit governance there, or run ${CMD('setup')} in your own terminal.`;
const REPLY_AGAIN = 'Reply again with one answer for this step.';
// After an answer that was already used, a reply that is not one (a bare ok or thanks) loses nothing.
const ANSWER_USED = 'Your earlier answer was already used, and this reply changes nothing. Nothing more was written.';
const LOCAL_NO_LINE = governance.LOCAL_NO_LINE;
const CHANGE_ANOTHER = summary.CHANGE_LATER;
// A plain word that answers only the first time: yes, no or later on its own.
const PLAIN_WORD = /^\s*(?:yes|y|no|later|not now)\s*[.!]*\s*$/i;
const ALIASES = Object.freeze({ decline: 'disable' });
// How often setup --wait looks at a running step again.
const WAIT_INTERVAL_MS = 60000;

const USAGE = `Usage: ${governance.governanceCommand('<status|discover|enable|disable|publish|security> [--json]')}\n`
  + `       ${governance.governanceCommand('check [--json] [--offline]')}\n`
  + `       ${governance.governanceCommand('publish --run <pending receipt>')}\n`
  + `       ${governance.governanceCommand('<setup|refresh> [--json]')} (setup one step at a time, or the summary where governance is on; refresh is the same)\n`
  + `       ${governance.governanceCommand('setup --wait')} (an agent's one background wait on a setup step that reads Running: up to ${journey.SWEEP_WAIT_MINUTES} minutes, then its result)\n`
  + `       ${governance.governanceCommand('setup --answers "<reference>: <answer>" --ticket <owner reply ticket>')}\n`
  + `       ${governance.governanceCommand('off')} (turn governance off one card at a time; its answers come back through setup --answers)\n`
  + `       ${governance.governanceCommand('migrate [--root <folder>]...')} (protection/security maintenance only; no local decisions)\n`
  + `       ${governance.governanceCommand('finish')} (right after the setup pull request merges; a later session start runs it otherwise)\n`
  + `       ${governance.governanceCommand('programme-update')} (the controller, when its turn-end check says the programme file is behind: prepares the update pull request with no question)\n`
  + `       ${governance.governanceCommand('visibility [--expect public|private|internal] [--json]')} (the controller, when the sweep reports a visibility change: writes what the visibility allows, each read back, with no question)\n`
  + `       ${governance.governanceCommand('takeover-check [--file-tasks]')} (the controller takeover's read of every table row, or, where governance is off, of whether off is real; JSON; it writes nothing to GitHub, but --file-tasks, for a takeover that has claimed, files each CI weakness as the controller's task)\n`;

// How the owner undoes a pull request their yes made (StandingYes.wrote).
const CLOSE_IT = 'close that pull request without merging it';
class GovernanceCliError extends Error {
  constructor(message, exitCode = 2) {
    super(message);
    this.name = 'GovernanceCliError';
    this.exitCode = exitCode;
  }
}

// The opening words for a prepared update: a new pull request, or the open one brought up to date.
const preparedWords = (prepared, update) => (update.raise ? `Brought the open update ${prepared.url} up to this Toolkit` : `Prepared ${prepared.url}`);

class ToolkitGovernanceCli {
  #replies; #proposals; #proposalsLive; #pullOutcome; #stdout; #stderr; #ask; #confirm; #interactive; #cwd; #registryOptions; #discoveryGh; #refresh; #rulesetReader; #rulesetCreator; #dependabotExclusionWriter; #stateRulesetCreator; #protectionReader; #protectionWriter; #ownRulesetWriter; #securityReader; #securityWriter; #securityFileWriter; #hookReader; #queueReader; #appReader; #switchTransport; #permissionsChecker; #environment; #adoptionWriter; #plainTextInstaller; #firstSweep; #weaknessTasks; #copiesReader; #doneWhen; #parentHolder; #parentSeed; #sweepStarter; #sweepRunReader; #finishedSweepReader; #sweepRefusal; #parentPageReader; #offRulesets; #appRemover; #waitClock; #waiting = false; #workflowReader; #workflowWriter; #settingsMaker; #offReaders; #running;

  // `ask(question)` resolves to the typed line; `interactive` says whether a person is at a
  // terminal. `registryOptions` ({ registryPath, testOnly: true }), `rulesetReader`,
  // `rulesetCreator`, `dependabotExclusionWriter`, `stateRulesetCreator`, `protectionReader`, `protectionWriter`, `ownRulesetWriter`, `securityReader`, `securityWriter` and
  // `securityFileWriter` are only for tests, as are `discoveryGh` (discovery's GitHub reader) and
  // `refresh` (the merged-binding refresh `status` runs first), `hookReader` (the Hooks: lines) and
  // `queueReader` (the offline queue count for a repository root) and `appReader` (the governance App
  // presence reads) and `cloudWorkflows` (the cloud sweep copy render a yes proposal carries).
  // `permissionsChecker` (root => { checked, missing }) and `environment` (the host session id the bank
  // ticket is bound to) are for tests too, as are `firstSweep` (the finish's first-install sweep),
  // `copiesReader` (version => the release identity check's read of this computer's Toolkit copies) and
  // `doneWhenBackfill` ((root, { apply }) => the DONE WHEN backfill's result, toolkit-governance-done-when.cjs).
  constructor({ stdout = process.stdout, stderr = process.stderr, ask = terminalAsk, confirm = null, interactive = isInteractiveTerminal(), cwd = process.cwd(), registryOptions = {}, discoveryGh = null, refresh = null, rulesetReader = null, rulesetCreator = null, dependabotExclusionWriter = null, stateRulesetCreator = null, protectionReader = null, protectionWriter = null, ownRulesetWriter = null, securityReader = null, securityWriter = null, securityFileWriter = null, hookReader = null, queueReader = null, proposalTransport = null, appReader = null , cloudWorkflows = null, switchTransport = null, permissionsChecker = null, environment = process.env, adoptionWriter = null, plainTextInstaller = null, firstSweep = null, weaknessTasks = null, copiesReader = null, doneWhenBackfill = null, parentHolder = null, parentSeed = null, sweepStarter = null, sweepRunReader = null, finishedSweepReader = null, sweepRefusal = null, parentPageReader = null, offRulesets = null, appRemover = null, waitClock = null, workflowReader = null, workflowWriter = null, settingsMaker = null, offReaders = {} } = {}) {
    const pulls = proposalTransport || (registryOptions.testOnly || process.env.TOOLKIT_GOVERNANCE_OFFLINE === '1' ? null : new GitHubProposalTransport());
    this.#proposals = new GovernanceProposals({ registryOptions, ...(cloudWorkflows ? { cloudWorkflows } : {}), transport: pulls });
    // The turn-on pull request's outcome, read before a post-merge finish (offline and in tests: unread).
    this.#pullOutcome = pulls && typeof pulls.outcome === 'function' ? (repository, number) => pulls.outcome(repository, number) : null;
    // Whether the open governance pull requests can be read again (a test passes its own transport).
    this.#proposalsLive = Boolean(proposalTransport) || !(registryOptions.testOnly || process.env.TOOLKIT_GOVERNANCE_OFFLINE === '1');
    this.#stdout = stdout;
    this.#stderr = stderr;
    this.#ask = ask;
    // `confirm(effect)` resolves true only on the owner's fresh Enter (owner-terminal.cjs).
    this.#confirm = confirm || (effect => ownerTerminal.pressEnter(effect, { environment }));
    this.#interactive = interactive === true;
    this.#cwd = cwd;
    this.#registryOptions = registryOptions;
    this.#discoveryGh = discoveryGh;
    this.#refresh = refresh || ((cwd, budget) => governance.refreshMergedBinding(cwd, registryOptions, budget));
    this.#rulesetReader = rulesetReader;
    this.#rulesetCreator = rulesetCreator;
    this.#dependabotExclusionWriter = dependabotExclusionWriter;
    this.#stateRulesetCreator = stateRulesetCreator;
    this.#protectionReader = protectionReader;
    this.#protectionWriter = protectionWriter;
    this.#ownRulesetWriter = ownRulesetWriter;
    this.#securityReader = securityReader;
    this.#securityWriter = securityWriter;
    this.#securityFileWriter = securityFileWriter;
    this.#firstSweep = firstSweep;
    // Files the CI weaknesses the summary shows, and a settings fix or finish finds, as the controller's
    // tasks; none where GitHub is not written (offline and test runs).
    this.#weaknessTasks = weaknessTasks || (registryOptions.testOnly || process.env.TOOLKIT_GOVERNANCE_OFFLINE === '1' ? null : new (require('./toolkit-governance-weakness.cjs').WeaknessTasks)());
    this.#hookReader = hookReader || (() => hookCapability.hookCapability());
    this.#appReader = appReader;
    this.#switchTransport = switchTransport || (registryOptions.testOnly || process.env.TOOLKIT_GOVERNANCE_OFFLINE === '1' ? null : new GitHubProposalTransport());
    this.#permissionsChecker = permissionsChecker || (root => require('./toolkit-permissions-cli.cjs').permissionsWithReview(root));
    this.#environment = environment || {};
    this.#replies = new ChatReplies({ registryOptions, session: this.#environment.TOOLKIT_HOST_SESSION || this.#environment.CODEX_THREAD_ID, cloud: this.#environment.CLAUDE_CODE_REMOTE === 'true' });
    this.#later = new AnswerCheck({ replies: this.#replies, yes: state => this.#yes(state), print: lines => this.#print(false, {}, lines), expected: error => error instanceof GovernanceCliError });
    this.#adoptionWriter = adoptionWriter || (registryOptions.testOnly || process.env.TOOLKIT_GOVERNANCE_OFFLINE === '1' ? null : new adopt.GitHubAdoptionWriter());
    this.#plainTextInstaller = plainTextInstaller;
    this.#doneWhen = new DoneWhenBackfillStep({ registryOptions, backfill: doneWhenBackfill || (registryOptions.testOnly || process.env.TOOLKIT_GOVERNANCE_OFFLINE === '1' ? null
      : (root, options) => require('../../skills/github-program-reconciler/scripts/programme.cjs').ownerDoneWhenBackfill(root, options)) });
    // Who holds the parent document, for the summary's Controller row; not read offline or in tests without one.
    this.#parentHolder = parentHolder || (registryOptions.testOnly || process.env.TOOLKIT_GOVERNANCE_OFFLINE === '1' ? null
      : root => require('../../skills/github-program-reconciler/scripts/programme.cjs').ownerParentHolder(root));
    // Whether GitHub runs Toolkit's workflows, and the switch that turns one on (toolkit-governance-workflows.cjs).
    this.#workflowReader = workflowReader;
    this.#workflowWriter = workflowWriter;
    // What GitHub still holds where governance is off (toolkit-governance-takeover.cjs offCheck); a test passes its own.
    this.#offReaders = offReaders;
    // Makes this computer's controller settings file where there is none, as a takeover does, before the
    // owner's own change to it; not offline or in tests without one.
    this.#settingsMaker = settingsMaker || (registryOptions.testOnly || process.env.TOOLKIT_GOVERNANCE_OFFLINE === '1' ? null
      : root => require('../../skills/github-program-reconciler/scripts/programme.cjs').ownerSettings(root));
    // Setup step 7's writes and reads on GitHub (toolkit-governance-steps.cjs); none offline or in tests without them.
    const live = !(registryOptions.testOnly || process.env.TOOLKIT_GOVERNANCE_OFFLINE === '1');
    const steps = live ? require('./toolkit-governance-steps.cjs') : null;
    this.#parentSeed = parentSeed || (steps ? steps.seedParent : null);
    this.#sweepStarter = sweepStarter || (steps ? steps.startSweep : null);
    this.#sweepRunReader = sweepRunReader || (steps ? steps.lastSweepRun : null);
    this.#finishedSweepReader = finishedSweepReader || (steps ? steps.lastFinishedSweep : null);
    this.#sweepRefusal = sweepRefusal || (steps ? steps.sweepRefusedPermission : null);
    // The turn-off's GitHub writes (toolkit-governance-turnoff.cjs); none offline or in tests without them.
    this.#offRulesets = offRulesets || (live ? turnoff.ghRulesets : null);
    this.#appRemover = appRemover || (live ? slug => turnoff.removeApp(slug) : null);
    this.#parentPageReader = parentPageReader || (steps ? steps.parentBody : null);
    this.#queueReader = queueReader || (root => require('../../skills/github-program-reconciler/scripts/programme-checkpoint.cjs').queueSummary(root));
    // The clock `setup --wait` waits by: { now (ms), sleep (ms => Promise) }; a test passes its own.
    this.#waitClock = waitClock || { now: () => Date.now(), sleep: ms => new Promise(resolve => { setTimeout(resolve, ms); }) };
    // The Toolkit copies on this computer against a release (toolkit-release-identity.cjs); read only.
    this.#copiesReader = copiesReader || (version => new (require('./toolkit-release-identity.cjs').ReleaseIdentityCheck)({ environment: this.#environment }).check({ minVersion: version }));
  }

  // Which Toolkit copies on this computer run this release, and that other computers and cloud sessions
  // cannot be read: said beside every switch proposal, so the owner is never handed that check.
  #copiesLine() {
    const version = governance.toolkitRelease();
    let result = null;
    try { result = version ? this.#copiesReader(version) : null; } catch { result = null; }
    return governance.toolkitCopiesLine(result, version);
  }

  async main(argv) {
    const args = [...argv];
    const json = args.includes('--json');
    const offline = args.includes('--offline');
    let rest = args.filter(arg => arg !== '--json' && arg !== '--offline');
    let requestedRun = null;
    let answers = null;
    let ticket = null;
    let wait = false;
    if (rest.length === 2 && rest[0] === 'setup' && rest[1] === '--wait' && !json) { wait = true; rest = ['setup']; }
    if (['setup', 'refresh'].includes(rest[0]) && rest.length === 5 && rest[1] === '--answers' && rest[3] === '--ticket') {
      answers = String(rest[2]);
      ticket = String(rest[4]);
      if (!/^[a-f0-9]{32}$/.test(ticket) || json) { this.#stderr.write(USAGE); return 2; }
      rest = [rest[0]];
    }
    let expected = null;
    if (rest[0] === 'visibility' && rest.length === 3 && rest[1] === '--expect' && VISIBILITIES.includes(rest[2])) {
      expected = rest[2]; rest = ['visibility'];
    }
    if (rest[0] === 'publish' && rest.length === 3 && rest[1] === '--run' && /^[a-f0-9]{32}$/.test(rest[2])) {
      requestedRun = rest[2]; rest = ['publish'];
    }
    let fileTasks = false;
    if (rest.length === 2 && rest[0] === 'takeover-check' && rest[1] === '--file-tasks') { fileTasks = true; rest = ['takeover-check']; }
    const command = ALIASES[rest[0]] || rest[0];
    const roots = [];
    if (command === 'migrate') {
      for (let index = 1; index < rest.length; index += 2) {
        if (rest[index] !== '--root' || !rest[index + 1]) { this.#stderr.write(USAGE); return 2; }
        roots.push(path.resolve(this.#cwd, rest[index + 1]));
      }
    }
    if (!COMMANDS.includes(command) || (command !== 'migrate' && rest.length !== 1) || (offline && command !== 'check') || (json && command === 'migrate')) {
      this.#stderr.write(USAGE);
      return 2;
    }
    try {
      if (command === 'migrate') return await new GovernanceMaintenance({
        stdout: this.#stdout, confirm: this.#confirm, interactive: this.#interactive, registryOptions: this.#registryOptions,
        rulesetReader: this.#rulesetReader, rulesetCreator: this.#rulesetCreator, dependabotExclusionWriter: this.#dependabotExclusionWriter, stateRulesetCreator: this.#stateRulesetCreator,
        protectionReader: this.#protectionReader, protectionWriter: this.#protectionWriter,
        securityReader: this.#securityReader, securityWriter: this.#securityWriter, securityFileWriter: this.#securityFileWriter, entered: given => this.#later.entered(given),
      }).run(roots.length ? roots : [this.#cwd]);
      if (command === 'status') return this.#status(json);
      if (command === 'discover') return this.#discover(json);
      if (command === 'check') return this.#check(json, offline);
      if (command === 'security') return this.#security(json);
      if (command === 'finish') return await this.#finish(json);
      if (command === 'publish') return await this.#publishPending(json, requestedRun);
      if (command === 'off') return await this.#offCommand(json);
      if (command === 'programme-update') return this.#programmeUpdateCommand(json);
      if (command === 'takeover-check') return this.#takeoverCheck({ file: fileTasks });
      if (command === 'visibility') return await this.#visibility(json, expected);
      if (command === 'setup' || command === 'refresh') {
        this.#turnOnNumber = null;
        this.#turnOffNumber = null;
        this.#mergeNumber = null;
        this.#heldEnd = null;
        const code = wait ? await this.#waitForStep() : await this.#bank(json, answers, ticket);
        // Every output that follows an answer ends with the one Agents line: after the answer that
        // prepared the setup pull request, the steps that carry the setup through.
        if (this.#answered || this.#heldEnd || this.#later.asking) this.#stdout.write(`\n${['kept', 'asks'].includes(this.#heldEnd) ? governanceBank.agentsHeld(this.#heldEnd === 'asks') : this.#later.asking ? governanceBank.agentsStill() : this.#turnOnNumber ? governanceBank.agentsAfterTurnOn(this.#turnOnNumber) : this.#turnOffNumber ? governanceBank.agentsAfterTurnOff(this.#turnOffNumber) : this.#mergeNumber ? governanceBank.agentsMerge(this.#mergeNumber, governanceBank.MERGE_TICKET.answer) : governanceBank.agentsAfterAnswer()}\n`);
        return code;
      }
      return await this.#decide(command, json);
    } catch (error) {
      const [text, code] = PROPOSAL_ERRORS[error.code] ? [PROPOSAL_ERRORS[error.code], 2]
        : error.code === 'PROPOSAL_ADOPTION_INCOMPLETE' ? [adoptionNotReady(error), 2]
          : error instanceof GovernanceCliError ? [error.message, error.exitCode]
            : [`Toolkit governance stopped because of an unexpected problem (${error?.name || 'Error'}${error?.code ? ` ${error.code}` : ''}). The operation did not finish or could not be verified, so read back its result before retrying.`, 2];
      this.#stderr.write(`${text}\n${answers !== null ? `\n${governanceBank.agentsAfterAnswer()}\n` : ''}`);
      return code;
    }
  }

  #state() { return governance.governanceState(this.#cwd, this.#registryOptions); }

  #print(json, value, lines) {
    this.#stdout.write(json ? `${JSON.stringify(value, null, 2)}\n` : `${lines.join('\n')}\n`);
  }

  #status(json) {
    let refresh = this.#refresh(this.#cwd) || {};
    // Each git call of the read gets GIT_TIMEOUT_MS, and the fetch of a large default branch can come
    // close to it on a busy computer: a read that ran out of time is read once more with the bank's
    // longer budget, so one slow fetch does not hold every programme command for a day.
    if (refresh.refreshed === false && refresh.error === 'read-timed-out') refresh = this.#refresh(this.#cwd, { timeout: BANK_REREAD_TIMEOUT_MS }) || {};
    const state = this.#state();
    if (state.state === 'UNDECIDED' && this.#registryOptions.testOnly !== true && process.env.TOOLKIT_GOVERNANCE_OFFLINE !== '1') this.#proposals.refresh(this.#cwd);
    if (state.merged?.fresh && ['M1', 'M2'].includes(state.rule)) this.#proposals.settle(this.#cwd, state);
    // Why the merged binding was not read just now, in plain words (nothing to say when it was, or
    // when the repository is not a github.com one).
    const reason = refresh.refreshed === false ? bindingCache.refreshReason(refresh.error, refresh) : null;
    const lines = describe(state);
    const pending = state.state === 'UNDECIDED' ? this.#proposals.pending(this.#cwd) : null;
    if (pending) lines.push(pending.text);
    if (reason) lines.push(`Refresh held: ${reason}. The last read on this computer is kept.`);
    const task = state.state === 'ENABLED' && state.root ? this.#taskSwitch(state.root) : null;
    if (task) lines.push(...task.lines);
    // A chat Toolkit's hooks did not reach (hooks off or untrusted, a host without hooks) gets
    // the line that names the file's path here. A copy missing its rules file is named as broken, as a
    // session start in the same install says, never as a path that is not there.
    const governedPath = state.state === 'ENABLED' ? managedToolkitFile('repo/contracts/agent-rules/toolkit-governed-rules.md') : null;
    const governedRules = governedPath && fs.existsSync(governedPath) ? governedPath : null;
    if (governedRules) lines.push(`Governed rules: ${governedRules}. Toolkit's hooks give them to each new chat, at its start or with its first message; where no hook ran, read this file.`);
    else if (governedPath) lines.push('Governed rules: this Toolkit copy has no governed rules file. Run `setup toolkit` to repair the plugin; until then hold programme records, gate admission and finality.');
    let hooks = null;
    try { hooks = this.#hookReader(); } catch { hooks = null; }
    if (hooks) lines.push(...hookCapability.describeHooks(hooks));
    else lines.push('Hooks: could not be checked on this computer.');
    let queue = null;
    try { queue = state.root ? this.#queueReader(state.root) : null; } catch { queue = null; }
    if (queue && queue.count > 0) lines.push(`Queue: ${queue.count} turn${queue.count === 1 ? '' : 's'} waiting (oldest ${String(queue.oldest).slice(0, 10)}); they are written at the next turn end that can reach GitHub, and dropped unwritten after seven days.`);
    const extra = { ...(governedRules ? { governed_rules: governedRules } : governedPath ? { governed_rules_missing: true } : {}), ...(task ? { task_auto_merge: task.value } : {}), ...(pending ? { pending } : {}), ...(reason ? { refresh: { refreshed: false, reason: refresh.error, ...(refresh.error === 'shell-setting-refused' && refresh.refused_key ? { refused_key: refresh.refused_key, refused_more: refresh.refused_more } : {}) } } : {}), ...(hooks ? { hooks: hooks.hosts } : {}), ...(queue ? { queue } : {}) };
    this.#print(json, { ...state, ...extra }, lines);
    return state.rule === 'ERROR' || state.state === 'ERROR' ? 2 : 0;
  }

  #discovery() { return new discovery.GovernanceDiscovery({ registryOptions: this.#registryOptions, ...(this.#discoveryGh ? { gh: this.#discoveryGh } : {}) }); }

  #discover(json) {
    const result = this.#discovery().discover(this.#cwd);
    this.#print(json, result, discovery.describeDiscovery(result));
    return result.status === 'error' ? 2 : 0;
  }

  #check(json, offline) {
    const options = { host: detectAgentHost(), ...this.#registryOptions, offline };
    if (this.#rulesetReader) options.rulesetReader = this.#rulesetReader;
    if (this.#protectionReader) options.protectionReader = this.#protectionReader;
    if (this.#securityReader) options.securityReader = this.#securityReader;
    const result = conformance.checkConformance(this.#cwd, options);
    const unverified = result.findings.filter(entry => entry.severity === 'unverified').length;
    const lines = [`Conformance: ${result.status}${unverified ? ` (${unverified} item${unverified === 1 ? '' : 's'} unverified)` : ''}`];
    if (result.state) lines.push(`State: ${label(result.state)}`);
    for (const entry of result.findings) lines.push(`- ${entry.severity}: ${entry.message}`);
    if (result.next_step) lines.push(`Next step: ${result.next_step}`);
    if (result.no_force_push_ruleset) lines.push(`No-force-push ruleset: ${result.no_force_push_ruleset.status}`);
    if (result.default_branch_protection) lines.push(`Default-branch protection: ${result.default_branch_protection.status}`);
    if (result.dependency_security) lines.push(`Dependency and security settings: ${result.dependency_security.status}`);
    if (result.cloud_jobs) {
      lines.push(...require('./toolkit-cloud-jobs.cjs').guideLines(result.cloud_jobs));
    }
    lines.push('Governance question hook:');
    for (const [host, status] of Object.entries(result.enforcement)) lines.push(`- ${host}: ${status.status} (${status.reason})`);
    this.#print(json, result, lines);
    return result.exit_code;
  }

  // The free settings are on by default for a governed repository, so this asks nothing; nothing
  // that needs billing is turned on. Auto-merge follows the binding merged on the default branch,
  // never the working tree.
  // GitHub unreadable, before or after, is exit 2, never "already on" or "read back". Every change
  // is recorded with what GitHub showed before.
  #security(json) {
    const state = this.#state();
    if (state.rule === 'ERROR') throw new GovernanceCliError(`The governance state could not be read (${state.error_code}).`);
    if (state.state !== 'ENABLED' || !state.materials || !state.materials.binding) {
      this.#print(json, { state: state.state, writes: 0 }, [`Nothing changed. Toolkit turns on dependency and security settings only in a governed repository with a programme binding; this one is ${label(state)}.`]);
      return 1;
    }
    if (!state.programme_records_bind) {
      this.#print(json, { state: state.state, writes: 0 }, [`Nothing changed: ${governance.recordsHeldText(state)}; run ${CMD('status')} online first.`]);
      return 1;
    }
    const protectionOptions = this.#protectionReader ? { reader: this.#protectionReader } : {};
    const requiredChecks = governance.bindingRequiredChecks(state.root, this.#registryOptions);
    const read = () => security.dependencySecurity(state.root, {
      commit: state.merged?.commit,
      protectionResult: requiredChecks ? protection.defaultBranchProtection(state.root, { requiredChecks, commit: state.merged?.commit, ...protectionOptions }) : null,
      ...(this.#securityReader ? { reader: this.#securityReader } : {}),
    });
    const before = read();
    if (before.status === 'not-applicable') {
      this.#print(json, { state: state.state, writes: 0 }, ['Nothing changed. This repository is not on github.com.']);
      return 1;
    }
    const outcome = security.applySecurity(state.root, before, {
      ...(this.#securityWriter ? { writer: this.#securityWriter } : {}),
      ...(this.#securityFileWriter ? { fileWriter: this.#securityFileWriter } : {}),
      reread: read,
    });
    const lines = security.describeOutcome(before.slug, state.root, before, outcome);
    if (outcome.result === 'nothing' && before.status === 'conformant') lines.push(`${before.slug}: every dependency and security setting Toolkit manages is already on.`);
    if (outcome.result !== 'nothing') {
      appendRunRecord(this.#registryOptions, { at: new Date().toISOString(), command: 'security', securities: [{ repository_id: state.repository_id, prior: outcome.prior, settings: outcome.settings, files: outcome.files, result: outcome.result }] });
    }
    this.#print(json, { status: before.status, outcome }, lines);
    return ['failed', 'unverified'].includes(outcome.result) || before.status === 'unverified' ? 2 : 0;
  }

  // The controller's step for the sweep's VISIBILITY_CHANGED finding: read the repository's visibility
  // again, then run the post-merge finish's own writes (rulesets, default-branch protection, the free
  // dependency and security settings), each read back, with no question. They write only what GitHub
  // offers at the visibility read now, and never the repository's own rulesets. `expected` (--expect) is
  // the visibility the finding named: a different read writes nothing.
  // The failure this prevents: a repository made public kept no secret scanning, push protection, CodeQL
  // or no-force-push ruleset until the owner ran setup again.
  async #visibility(json, expected) {
    const state = this.#state();
    if (state.rule === 'ERROR') throw new GovernanceCliError(`The governance state could not be read (${state.error_code}).`);
    if (state.state !== 'ENABLED' || !state.materials || !state.materials.binding) {
      this.#print(json, { state: state.state, writes: 0 }, [`Nothing changed. Toolkit applies settings for a visibility change only in a governed repository with a programme binding; this one is ${label(state)}.`]);
      return 1;
    }
    if (!state.programme_records_bind) {
      this.#print(json, { state: state.state, writes: 0 }, [`Nothing changed: ${governance.recordsHeldText(state)}; run ${CMD('status')} online first.`]);
      return 1;
    }
    let read = null;
    try { read = security.dependencySecurity(state.root, this.#securityReader ? { reader: this.#securityReader } : {}); } catch { read = null; }
    if (read?.status === 'not-applicable') {
      this.#print(json, { writes: 0 }, ['Nothing changed. This repository is not on github.com.']);
      return 1;
    }
    const visibility = VISIBILITIES.includes(read?.visibility) ? read.visibility : null;
    if (!visibility) {
      this.#print(json, { writes: 0 }, ['Nothing changed: GitHub did not say this repository\'s visibility just now, so nothing was written. Run this again.']);
      return 2;
    }
    if (expected && expected !== visibility) {
      this.#print(json, { visibility, expected, writes: 0 }, [`Nothing changed: ${read.slug} is ${visibility} on GitHub now, not ${expected}. Nothing was written; the next sweep pass reports what it reads.`]);
      return 1;
    }
    const outcome = await this.#maintenance({ write: () => true }, null).finish(state.root, { sweep: false });
    this.#print(json, { visibility, outcome }, [`${read.slug} is ${visibility} on GitHub.`, ...summary.fixResultLines(outcome)]);
    return outcome.result === 'done' ? 0 : 2;
  }

  // The post-merge finish of a bank turn-on (toolkit-governance-finish.cjs). It acts only on a
  // repository the bank noted as finish pending, once its enabled binding is merged and read back;
  // otherwise it changes nothing.
  async #finish(json) {
    // Run right after the setup pull request merges, so the merged programme file is read first.
    try { this.#refresh(this.#cwd); } catch { /* the state below says whether it was read back */ }
    const state = this.#state();
    const entry = state.repository_id ? finishing.entryFor(this.#registryOptions, state.repository_id) : null;
    if (!entry || entry.status !== 'pending') {
      this.#print(json, { result: 'nothing' }, ['Nothing to finish here: no governance turn-on from the guided setup is waiting for its post-merge setup.']);
      return 0;
    }
    // A mark whose turn-on pull request closed without merging is cleared, never finished: governance
    // turned on some other way did not come from that yes.
    if (Number.isInteger(entry.proposal) && state.repository && this.#pullOutcome) {
      let outcome = null;
      try { outcome = this.#pullOutcome(state.repository, entry.proposal); } catch { outcome = null; }
      if (outcome === 'closed') {
        finishing.clear(this.#registryOptions, state.repository_id);
        this.#print(json, { result: 'cleared' }, [`Nothing finished: the governance turn-on pull request #${entry.proposal} was closed without merging, so its post-merge setup was dropped. Run ${CMD('check')} to see this repository's settings.`]);
        return 0;
      }
    }
    const lock = finishing.claim(this.#registryOptions, state.repository_id);
    if (!lock) {
      finishing.touch(this.#registryOptions, state.repository_id);
      this.#print(json, { result: 'running' }, ['Another governance setup run is already working here. Nothing more was started.']);
      return 0;
    }
    try { return await this.#finishLocked(json, state); } finally { lock.release(); }
  }

  async #finishLocked(json, state) {
    // The step log goes only to the run's private record: the result line is what the owner reads.
    const outcome = await this.#maintenance({ write: () => true }, this.#firstSweep || (this.#registryOptions.testOnly === true || process.env.TOOLKIT_GOVERNANCE_OFFLINE === '1' ? null : new FirstInstallSweep())).finish(state.root || this.#cwd, { sweep: finishing.entryFor(this.#registryOptions, state.repository_id)?.first_sweep === true });
    if (outcome.result === 'not-ready') {
      finishing.touch(this.#registryOptions, state.repository_id);
      this.#print(json, { result: 'not-ready' }, ['Not finished yet: the turn-on pull request is not merged and read back here. Nothing was changed; the next session tries again.']);
      return 0;
    }
    const recorded = finishing.record(this.#registryOptions, state.repository_id, outcome);
    this.#print(json, { result: outcome.result, on: outcome.on, unavailable: outcome.unavailable, held: outcome.held, controller: outcome.controller }, [recorded?.line || '', ...(recorded?.notes || [])]);
    return outcome.result === 'done' ? 0 : 2;
  }

  // `publish`: an agent publishes the answer recorded for the run named or for this session; it records nothing itself.
  async #publishPending(json, requestedRun) {
    const pending = this.#proposals.pending(this.#cwd, { sessionId: this.#replies.session, epoch: this.#replies.epoch() });
    const run = requestedRun || (pending?.kind === 'preparing' ? pending.run : null);
    if (!run) throw new GovernanceCliError(pending?.text || 'No pending owner answer for this run. Ask the owner in this chat; an agent cannot answer for them.');
    // A recorded no (an earlier Toolkit's receipt) goes the one off route: kept in this clone where
    // nothing is decided, or Toolkit's rulesets first and the one turn-off pull request where it is on.
    if (this.#proposals.answerFor(this.#cwd, run) !== 'no') return this.#publish(json, run);
    // Only a live receipt goes on: an expired one changes nothing on GitHub.
    this.#proposals.prepare(this.#cwd, run);
    return this.#offUnless(json, this.#proposals.wordsFor(this.#cwd, run), state => (state.state === 'ENABLED' ? this.#offPullRequest(state, { json, failures: this.#stderr, run }) : this.#prepareOff({ json, failures: this.#stderr })));
  }

  // A turn-off under a no from a receipt or the owner's own `disable`: whatever they said since `mark` stops it.
  async #offUnless(json, mark, work) {
    const state = this.#state();
    this.#given = mark;
    const { result, more } = await this.#later.under(state, { mark, ...SAID_OFF }, () => work(state));
    if (more) this.#print(json, { state: state.state, writes: 0, error: 'owner-said-more' }, [unsureLine(more, 'Type toolkit governance off to be asked again.')]);
    return more ? 1 : result;
  }

  // Publication uses only a live receipt from an accepted owner answer.
  // `switches` are what the owner's auto-merge answer sets (governance.autoMergeChanges), or null.
  // `bank` is true only when the guided setup publishes its own answer: a yes from anywhere else (an
  // agent's publish --run) is refused, so no turn-on pull request is ever built by hand.
  // `app` is 'keep' from the guided setup (the summary after the merge gives the App line), or null outside it.
  #publish(json, run, switches = null, adopted = null, bank = false, app = null) {
    if (!bank && this.#proposals.answerFor(this.#cwd, run) === 'yes') throw new GovernanceCliError(`${BANK_ONLY} Run ${CMD('setup')} and show the owner its questions; build nothing by hand. Nothing was written.`);
    let binding = adopted ? adopted.binding : null;
    if (!adopted) try { binding = JSON.parse(fs.readFileSync(path.join(this.#cwd, governance.BINDING_FILE), 'utf8')); } catch { /* prepare explains missing adoption */ }
    // setup governance asks the switch with yes; it joins the same proposal, never a local file.
    if (switches && binding && typeof binding === 'object') binding = governance.withSwitchChanges(binding, switches);
    const result = this.#proposals.publish(this.#cwd, run, binding, bank, bank ? this.#rendered : null, () => this.#later.beforeWrite());
    // A bank turn-on is finished after its merge: protection, rulesets and security settings.
    if (bank && result.proposal?.answer === 'yes') {
      try { finishing.markPending(this.#registryOptions, this.#state().repository_id, { proposal: result.proposal.number, firstSweep: result.added ? result.added.includes('personal-data-guard') : null }); } catch { /* the owner can run migrate */ }
    }
    const turnOn = bank && result.proposal?.answer === 'yes';
    if (turnOn) this.#turnOnNumber = Number.isSafeInteger(result.proposal.number) ? result.proposal.number : null;
    // Setup step 4: the pull request and what its merge does, with one line only when a Toolkit copy on
    // this computer is too old to read the programme file it adds.
    if (result.proposal?.answer === 'no') {
      this.#offPublished = result.proposal;
      this.#print(json, result, [turnoff.heading(turnoff.STEPS.pr), turnoff.runningLine(result.proposal.url), ...turnoff.keptLines(result.kept || [])]);
      return 0;
    }
    const stepLines = turnOn ? [...journey.pullRequestLines({ url: result.proposal.url, parent: result.parent, checks: result.requiredChecks || [], sweep: Boolean(result.added?.includes('personal-data-guard')) }, { slug: result.proposal.repository }), ...(result.notes || []), ...this.#tooOldLine()] : null;
    this.#print(json, result, [...(stepLines || [result.text]), ...(result.warning ? [result.warning] : []), ...(switches && !turnOn ? [governance.taskSwitchVersionLine(), this.#copiesLine()] : []), ...this.#appLines(result.proposal, binding, app)]);
    return 0;
  }

  // One line when a Toolkit copy on this computer is older than this release, so it reads a governed
  // repository as ERROR until it updates; nothing otherwise.
  #tooOldLine() {
    const version = governance.toolkitRelease();
    let result = null;
    try { result = version ? this.#copiesReader(version) : null; } catch { result = null; }
    const old = Array.isArray(result?.copies) && result.copies.some(copy => copy.state === 'not-delivered');
    return old ? [`A Toolkit copy older than ${version} on this computer reads this repository as ERROR until it updates.`] : [];
  }

  // How the governance App's variable and secret are read.
  #appRead() {
    return { reader: this.#appReader || governanceApp.ghReader,
      offline: !this.#appReader && (this.#registryOptions.testOnly === true || process.env.TOOLKIT_GOVERNANCE_OFFLINE === '1') };
  }

  // The governance App steps that follow a published turn-on (a turn-off has its own App card). A yes
  // from the bank already covered the App: its status row said what is set, and the owner's setup
  // command follows the bank's other steps when it is needed, so nothing more is said here.
  #appLines(proposal, binding, app = null) {
    if (app === 'setup' || app === 'keep') return [];
    return governanceApp.setupLines(proposal.repository, binding?.store?.repository || null, governanceApp.appState(proposal.repository, this.#appRead()));
  }

  // The repository's task auto-merge switch, as merged and read back on this computer. Once it is
  // read back, the old per-app answers of earlier Toolkit versions are removed (never before).
  #taskSwitch(root) {
    const answer = governance.taskAutoMerge(root, this.#registryOptions);
    if (!answer.fresh) return { value: 'off', answer, removed: [], lines: ['Task auto-merge: off until the merged binding is read again online.'] };
    const removed = governance.retireLegacyTaskAnswers(root, this.#registryOptions);
    const lines = [answer.answered ? `Task auto-merge: ${answer.auto_merge === 'after-gates' ? 'on (finished task pull requests merge once their gates pass)' : 'off (every pull request waits for a typed merge)'}.` : governance.TASK_SWITCH_UPGRADE_LINE];
    if (removed.length) lines.push(`Removed the old per-app task auto-merge answers on this computer (${removed.join(', ')}); the repository's switch replaces them.`);
    return { value: answer.answered ? answer.auto_merge : 'unset', answer, removed, lines };
  }

  // One binding pull request that sets the owner's auto-merge answer (`on`) and changes nothing else,
  // built from the exact merged text; null when the merged binding already holds every value.
  #prepareSwitch(root, on) {
    const identity = governance.readIdentity(root);
    const entry = bindingCache.readBindingCache(identity, governance.userStateDirectory(this.#registryOptions));
    let parsed;
    try { parsed = JSON.parse(String(entry?.text).replace(/^\uFEFF/, '')); } catch { parsed = null; }
    if (!parsed || parsed.schema !== 'toolkit.programme-binding.v2' || parsed.governance !== 'enabled') throw new GovernanceCliError('The merged binding is not an enabled version 2 binding, so the switch cannot be set yet. Nothing was written.');
    const changes = governance.autoMergeChanges(on, parsed);
    if (governance.holdsSwitchChanges(parsed, changes)) return null;
    if (!this.#switchTransport) throw new GovernanceCliError('GitHub cannot be reached from here, so no pull request was prepared. Nothing was written.');
    const kept = withoutRetired(entry.text, parsed);
    const proposal = governance.withSwitchChanges(kept.binding, changes);
    if (governance.bindingProblems(proposal, identity).length) throw new GovernanceCliError('The changed binding would not be valid, so no pull request was prepared. Nothing was written.');
    this.#later.beforeWrite();
    try {
      return this.#switchTransport.publishSwitch(proposal.repository, entry.text, switchText(kept.text, kept.binding, changes), changes);
    } catch (error) {
      throw new GovernanceCliError(error.code === 'SWITCH_BASE_CHANGED'
        ? `The binding on the default branch changed since this computer read it. Run ${CMD('status')}, then ask again; nothing was written.`
        : `The switch pull request could not be prepared (${error.code || 'unavailable'}). Check GitHub access and open pull requests before retrying.`);
    }
  }

  // `toolkit governance` (`setup governance`, `refresh governance`): setup one step at a time where
  // governance is not on (toolkit-governance-journey.cjs), the summary where it is (toolkit-governance-summary.cjs).
  // Shown, it notes them for this run so the owner's next own reply gets a one-use ticket
  // (toolkit-governance-bank.cjs), and exits BANK_SHOWN. With --answers and that ticket it applies the
  // owner's answer: at most one governance pull request. In the owner's own terminal it shows them and
  // reads the reply there.
  async #bank(json, answers, ticket) {
    const { state, refreshed, unread } = this.#freshState();
    if (state.rule === 'E1') throw new GovernanceCliError(`The governance state could not be read: ${governance.unreadableRepositoryText(state.reason)}. ${UNREADABLE_STEP} Nothing was written.`);
    if (state.rule === 'ERROR' || state.state === 'ERROR') throw new GovernanceCliError(`The governance state could not be read (${state.error_code || 'ERROR'}). Nothing was written.`);
    if (['R1', 'R8', 'S1', 'R1s'].includes(state.rule)) {
      this.#print(json, { state: state.state, writes: 0 }, ['GitHub governance is off automatically here; there is nothing to set up.', ...describe(state).slice(2)]);
      return 0;
    }
    // Still unread: no bank and no governed write from an old read. The bank's own line asks the owner
    // to type it again; an answer is kept for a later read, except where the cause stays until it is fixed.
    const cause = unread && refreshed.refreshed === false ? refreshed.error : null;
    const lasting = LASTING_REFRESH_CAUSES.includes(cause);
    let entry = null, instead = false;
    this.#answered = answers !== null;
    if (answers !== null && !lasting) {
      ({ entry, answers, instead } = this.#later.replied(state, this.#taken(state, ticket), answers));
      if (entry === false) return 0;
    }
    if (unread) {
      if (entry && !instead) return this.#hold(entry, answers, MERGED_SETTINGS);
      const held = !json && !lasting ? this.#replies.kept(state.repository_id) : null;
      if (held) return this.#stillHeld(held, MERGED_SETTINGS);
      this.#print(json, { state: state.state, writes: 0 }, answers === null ? [bankUnreadLine(cause, refreshed), '', BANK_UNREAD_AGENTS] : [bankUnreadLine(cause, refreshed, true)]);
      return 1;
    }
    // let: an answer whose first read did not match what was shown reads once more (below).
    let { view, found, reference, referenceOf, parts, specs } = this.#readView(state);
    // Words that are no answer to the table either leave the earlier answer as it was, so that question is put again.
    if (instead && !placed(view, answers)) answers = null;
    this.#answered = answers !== null;
    if (answers === null) {
      // A row not read is read once more before anything is shown, as a takeover's check does (#1546
      // row 159: "Your agent finds out why and reads them again" was shown and never done).
      if (view.kind === 'summary' && view.standing().unread.length) ({ view, found, reference, referenceOf, parts, specs } = this.#readView(state));
      const held = json ? null : this.#replies.kept(state.repository_id);
      if (held) {
        const unsure = notTold(held, { view, reference, parts });
        if (unsure) return this.#stillHeld(held, unsure);
        // An answer this run cannot take off the record is never used: it could be used twice.
        const taken = this.#replies.claim(state.repository_id);
        if (!taken && this.#replies.kept(state.repository_id)) return this.#stillHeld(held, 'the record of your answer');
        this.#heldEnd = 'used';
        if (!taken) { this.#print(false, {}, ['Another run of Toolkit on this computer just took your earlier answer, so this one did nothing.']); return BANK_SHOWN; }
        if (taken.bank_reference !== reference) return this.#changedSince(state, { view, reference, parts }, taken);
        return await this.#useAnswer(state, { view, found, reference, parts }, taken, taken.answer, ['The read works now and nothing Toolkit showed has changed, so your earlier answer is used:', '']);
      }
      if (!json && view.kind === 'summary' && view.due.length && !this.#replies.cloud) {
        if (await this.#later.agreed(state, { view, reference, referenceOf, parts })) return BANK_SHOWN;
        this.#mergeNumber = null;
        ({ view, found, reference, referenceOf, parts, specs } = this.#readView(state));
      }
      if (json) { this.#print(true, { state: state.state, bank_reference: reference, questions: specs }, []); return BANK_SHOWN; }
      if (view.waits) this.#print(false, {}, [view.waits, '']);
      if (view.kind === 'line') { this.#print(false, {}, [...view.lines, '', view.agents || BANK_UNREAD_AGENTS]); return view.code; }
      if (view.kind !== 'journey-run') return this.#askOwner(view, state, reference, parts, found);
      // Setup's last step ends with the summary, whose questions are asked as at any other showing.
      const code = await this.#runSteps(state, view);
      const last = this.#nextView;
      this.#nextView = null;
      return code === 0 && last ? this.#askOwner(last, state, referenceOf(last), governanceBank.shownParts(last.parts), found) : code;
    }
    // A row this read could not make though the one shown could (on a computer at full load, a read that ran
    // out of time) is read once more, and never counts as a change: the answer is kept, never used on the
    // half-read table (SQAG takeover review A2: answers were refused over and over as "changed").
    ({ view, found, reference, parts } = answered(entry, { view, found, reference, referenceOf, parts }));
    if (notTold(entry, { view, reference, parts })) ({ view, found, reference, parts } = answered(entry, this.#readView(state)));
    const unsure = notTold(entry, { view, reference, parts });
    if (unsure) return this.#hold(entry, answers, unsure);
    if (view.kind === 'line' || view.kind === 'journey-run') {
      this.#print(false, {}, [...(view.lines || ['Setup is carrying on with its own steps here, which take no answer: say toolkit governance to see them.']), 'The answer was not used.']);
      return 0;
    }
    if (entry.bank_reference !== reference) return this.#changedSince(state, { view, reference, parts }, entry);
    return await this.#useAnswer(state, { view, found, reference, parts }, entry, answers);
  }

  // The entry of the owner's live reply ticket, which this spends. Throws where there is none.
  #taken(state, ticket) {
    if (this.#replies.cloud) throw new GovernanceCliError(`${CLOUD_BANK} Nothing was written.`);
    let entry;
    try { entry = this.#replies.take(ticket, state.repository_id); } catch (error) { throw new GovernanceCliError(error.message); }
    if (!entry) throw new GovernanceCliError('No live reply ticket from the owner for this session and repository, so nothing was written. The owner can type toolkit governance to see the questions again. An agent cannot answer for the owner.');
    return entry;
  }

  // Keeps the owner's answer because a read it needs (`what`) did not finish: not used, not refused, and open
  // for a new answer to what was shown. Whether Toolkit says it will ask is kept with it, so the later run does the same.
  #hold(entry, answer, what) {
    const held = { ...entry, answer, asks: this.#later.asksFirst({ ...entry, answer }) };
    if (this.#replies.keep(held, answer)) return this.#stillHeld(held, what, false);
    this.#print(false, {}, [`A read of ${what} ran out of time on this computer or failed, and Toolkit could not keep the answer (its user-state folder could not be written), so it was not used and nothing was written. Type toolkit governance again in a moment.`]);
    return 1;
  }

  // Says the kept answer still waits; setup --wait then reads again by itself (#waitForStep).
  #stillHeld(entry, what, again = true) {
    const asks = this.#later.asksFirst(entry); this.#heldEnd = asks ? 'asks' : 'kept';
    this.#replies.reopen(entry);
    this.#running = { step: 0, head: heldLines(what, { again: true })[0], late: `a read still did not finish on this computer after ${journey.SWEEP_WAIT_MINUTES} minutes`, fix: `say toolkit governance in a while: your answer is still kept${asks ? ', and Toolkit asks you then whether it still goes ahead' : ' and is used then if nothing has changed'}` };
    this.#print(false, {}, heldLines(what, { again, asks }));
    return BANK_SHOWN;
  }

  // What was shown changed since (another session, or GitHub): the answer is not used, what changed is named
  // where the note says, with what their yes elsewhere wrote, and what stands now is shown in its place, open for the
  // owner's next reply.
  #changedSince(state, { view, reference, parts }, entry) {
    const written = writtenLines(this.#yes(state).wroteSince(entry.shown_at || entry.at), 'Since Toolkit showed it');
    if (written.length) this.#print(false, {}, [...written, '']);
    const lead = changedLead(entry, parts);
    if (!view.show) { this.#print(false, {}, [lead, '', ...(view.lines || ['Say toolkit governance to see setup\'s next step.'])]); return BANK_SHOWN; }
    if (view.kind === 'summary') this.#replies.tableShown(state, reference, parts);
    return this.#again(entry, reference, [`${lead} Here it is as it stands now:`, '', view.show()], view.kind === 'summary' ? CHANGE_ANOTHER : REPLY_AGAIN, parts);
  }

  // The owner's answer to exactly what stands now, parsed and applied. Shown once: a reply that cannot be used
  // gets a short line, and the same run waits for the owner's next own reply (BankTickets.rearm). `lead` is said first
  // where the answer is used.
  async #useAnswer(state, { view, found, reference, parts }, entry, answers, lead = null) {
    const again = (lines, reply) => this.#again(entry, reference, lines, reply, parts);
    const answer = answers.replace(REFERENCE_PREFIX, '');
    this.#given = entry.words ?? null;
    // After an answer was used, a plain yes, no or later meant for something else is never read as a
    // second one (a stray yes after "later" once made the store, parent issue and pull request).
    if (entry.used === true && PLAIN_WORD.test(answer)) return again([ANSWER_USED], view.kind === 'summary' ? CHANGE_ANOTHER : REPLY_AGAIN);
    let chosen;
    try { chosen = view.parse(answer); }
    catch (error) {
      if (!(error instanceof AnswerError)) throw error;
      // After a used answer, a reply that is not one (a bare ok) is not a lost answer.
      if (entry.used === true) return again([ANSWER_USED], CHANGE_ANOTHER);
      return again([`${error.message} Nothing was written.`], view.kind === 'summary' ? CHANGE_ANOTHER : REPLY_AGAIN);
    }
    // Open after an answer too, so the owner's next own reply (another change) gets a new one-use
    // ticket and its own line, never a spent ticket. An answer that did what it said is noted as used.
    // A setup step that led to the next one notes that one fresh, so the next reply answers it.
    let code = null, more = null;
    this.#replies.drop();
    try {
      ({ result: code = null, more = null } = await this.#later.under(state, { mark: entry.words ?? null, chosen, parse: view.parse, first: saidIn({ answer }), to: [reference, entry.bank_reference, entry.question], asked: entry.question, confirmed: entry.confirmed, waits: entry.asks || undefined, sender: entry.sender, plain: view.plain }, () => {
        if (lead) this.#print(false, {}, lead);
        return this.#applyView(view, state, chosen, found);
      }));
      // Nothing was written: a clear no ends the answer, and anything else is asked about once.
      if (more?.no) return again([noLine(more)], view.kind === 'summary' ? CHANGE_ANOTHER : 'Say toolkit governance to see this step again.');
      return more ? this.#later.ask(more, { entry: { ...entry, bank_reference: reference, shown_parts: parts }, answer }, chosen) : code;
    } finally {
      const next = more ? null : this.#nextView;
      this.#nextView = null;
      if (next && code === 0) this.#replies.next(entry, next.reference, next.parts);
      else if (code === 0 && view.kind === 'summary') {
        // What this answer changed is not a change since: the summary is read again and, where it
        // moved, shown again, and the owner's next reply answers it (SQAG takeover review A2: applying
        // 1A changed the ruleset, and the next answer was refused as "changed").
        let now = { reference, parts };
        try {
          const after = this.#readView(state);
          // After a no, what it took back is asked at the next showing, not at once.
          if (after.view.kind === 'summary' && after.reference !== reference && !Object.values(chosen).includes('no')) {
            this.#print(false, {}, ['', 'With that change, here it is as it stands now:', '', after.view.show()]);
            this.#replies.tableShown(state, after.reference, after.parts);
            now = after;
          }
        } catch { /* the owner can type toolkit governance */ }
        this.#replies.rearm(entry, { bankReference: now.reference, used: true, parts: now.parts });
      } else if (!more) this.#replies.rearm(entry, { bankReference: reference, used: code === 0, parts });
    }
  }

  // The governance state from a read made now: { state, refreshed, unread }. Unread: an enabled binding read
  // too long ago, or no read at all (UNAVAILABLE), where nothing can say whether governance is decided. One
  // failed read is often a moment's network or git trouble, so it is read once more.
  // `live`: a programme file read earlier is not enough, so a first read that failed is made again too.
  #freshState({ live = false } = {}) {
    const unread = read => read.state === 'UNAVAILABLE' || (read.state === 'ENABLED' && !read.programme_records_bind);
    let refreshed = this.#refresh(this.#cwd) || {};
    let state = this.#state();
    if (unread(state) || (live && refreshed.refreshed === false)) {
      refreshed = this.#refresh(this.#cwd, { timeout: BANK_REREAD_TIMEOUT_MS }) || {};
      state = this.#state();
    }
    return { state, refreshed, unread: unread(state) };
  }

  // Everything the setup step or the summary is drawn from, read now: the view, what the discovery found,
  // and the reference and parts that bind an answer to what was shown.
  #readView(state) {
    // The open governance pull requests are read again first, so one closed outside Toolkit no longer
    // reads as pending (it would hold the turn-on with a misleading "not ready" line). A merged file that
    // turns governance off is turned on the same way, so an open turn-on is found there too.
    if ((state.state === 'UNDECIDED' || state.rule === 'M2') && this.#proposalsLive) this.#proposals.refresh(this.#cwd);
    // Every row that shows what the merged binding sets comes from this one read: other sessions
    // refresh the same cache, and a read of theirs that fails marks it stale between two reads of ours
    // (that once showed merge trains Off for a binding that has them on). The bank says when it is stale.
    const read = state.state === 'ENABLED' && state.root ? governance.mergedBindingRead(state.root, this.#registryOptions) : null;
    const merged = read ? read.binding : null;
    const switches = governance.mergedSwitches(merged);
    // #taskSwitch also retires the old per-app answers once the switch reads back fresh.
    const task = read ? { ...this.#taskSwitch(state.root), value: merged ? switches.task : 'off' } : null;
    let permissions = { checked: false, missing: 0 };
    try { permissions = this.#permissionsChecker(state.root) || permissions; } catch { /* shown as not checked */ }
    // A repository that is not on and not prepared: what turning on would make (store, parent, checks).
    let found = null;
    if (state.state !== 'ENABLED' && state.root && !adopt.adoptionPrepared(state.root)) {
      try { found = this.#discovery().discover(this.#cwd); } catch { found = { status: 'unavailable', reason: 'the search failed' }; }
    }
    const adoption = found ? adopt.adoptionPlan(found) : null;
    // The App row reads its variable and secret wherever governance is on or can be turned on (again) here,
    // and, where it is on, whether an App that is set up holds every permission Toolkit asks for now.
    const app = state.repository ? governanceApp[state.state === 'ENABLED' ? 'appState' : 'presence'](state.repository, this.#appRead()) : null;
    const copies = state.state === 'ENABLED' && state.root ? this.#cleanup(state.root, false) : null;
    const doneWhen = state.state === 'ENABLED' ? this.#doneWhen.facts(state) : null;
    // The store, read as the App is; where GitHub could not answer, its last background check. Both
    // reads GitHub answered are saved (toolkit-governance-parts.cjs), so a part the owner fixed and sees
    // here as ready no longer gets its session-start line.
    const storeCheck = merged?.store?.repository ? this.#storeCheck(state, merged.store.repository, app) : null;
    const specs = governanceBank.governanceBankSpecs({ state, task: task ? task.value : 'unset', train: switches.train, merged, mergedRead: read, permissions, adoption, app, copies: copiesRow(copies), storeCheck });
    // What the owner sees: the setup step not done yet where governance is not on, the summary where it is,
    // or one line where neither can be shown yet.
    const view = this.#view({ state, specs, adoption, found, merged, read, switches, permissions, app, storeCheck, copies, doneWhen });
    // The programme file update offered is part of what was shown: a yes to one offer never applies to another.
    const shownReference = governanceBank.bankReference(specs);
    // The questions offered are part of what was shown: a yes to one offer (a programme file update,
    // a settings fix for the drift read then) never applies to another.
    // A setup step's reference binds an answer to that step as shown (toolkit-governance-journey.cjs).
    const referenceOf = shown => shown.reference || (shown.update?.offer || shown.fix
      ? require('./toolkit-question-bank.cjs').bankReferenceFromIdentity(crypto.createHash('sha256').update(JSON.stringify([shownReference, shown.update?.offer || null, shown.update?.open?.url || null, shown.fix || null, ...(shown.update?.raise ? [shown.update.raise.url] : [])])).digest('hex'))
      : shownReference);
    const reference = referenceOf(view);
    const parts = governanceBank.shownParts(view.parts || []);
    return { view, found, reference, referenceOf, parts, specs };
  }

  // Shows a view and takes the owner's reply: in their own terminal here, else noted for their next reply.
  async #askOwner(view, state, reference, parts, found) {
    const asks = this.#interactive && !this.#waiting;
    const refused = asks ? this.#agentShell() : null;
    // An agent's shell is never the owner's terminal, whatever terminal it has: the questions are
    // shown as in any chat, and only the owner's own reply can answer them.
    if (refused) this.#stderr.write(`Toolkit: no answer is read in this terminal, because ${refused.stopped}\n`);
    if (refused || !asks) return this.#showBank(view, state, reference, parts);
    // In the owner's own terminal: shown once, then a reply that cannot be used gets one line, up
    // to TERMINAL_TRIES replies; an empty reply ends it. A setup step that leads to the next one
    // shows it and reads its reply the same way.
    let current = view;
    this.#stdout.write(`${current.show()}\n`);
    for (let tries = 1; ; tries += 1) {
      const reply = tries > TERMINAL_TRIES ? '' : String(await this.#ask(current.kind === 'summary' ? 'A change, or Enter for none: ' : 'Your answer: ')).trim();
      if (reply) this.#given = this.#replies.typed(reply, state.repository_id, current.reference || reference);
      if (!reply) { this.#print(false, {}, ['Nothing was written.']); return current.kind === 'summary' ? 0 : 1; }
      let chosen;
      try { chosen = current.parse(reply); }
      catch (error) {
        if (!(error instanceof AnswerError)) throw error;
        this.#print(false, {}, [`${error.message} Nothing was written. ${current.kind === 'summary' ? CHANGE_ANOTHER : REPLY_AGAIN}`]);
        continue;
      }
      const { result: code, more } = await this.#later.under(state, { mark: this.#given, chosen, parse: current.parse, first: reply, to: [current.reference || reference] }, () => this.#applyView(current, state, chosen, found));
      if (more) {
        this.#print(false, {}, [more.no ? noLine(more) : unsureLine(more, 'To go ahead, type your answer again.')]);
        continue;
      }
      const next = this.#nextView;
      this.#nextView = null;
      if (code !== 0 || !next) return code;
      current = next;
      tries = 0;
    }
  }

  // The setup step not done yet, the summary, or one line: { kind, show, agents, parse } or { kind: 'line',
  // lines, code }. `show()` gives the text the owner is shown; for the summary, the first call files
  // each weakness it lists, so only code that prints the text calls it, never a spread, a JSON dump or
  // a log of the view (governance review, 28 November 2026).
  #view({ state, specs, adoption, found, merged, read, switches, permissions, app, storeCheck, copies, doneWhen = null }) {
    // A turn-off in progress (toolkit-governance-turnoff.cjs) is carried on before anything else.
    const off = this.#offView(state, app);
    if (off) return off;
    if (state.state === 'ENABLED') {
      // The parent document, read once for the Controller row, the readiness parent part and setup.
      const parentDoc = this.#controllerFact(state);
      this.#saveParent(state, parentDoc);
      // A setup run that made the setup pull request carries on at step 4 (read back) until the parent is
      // drawn. A repository governed before setup wrote the parent state (no setup answers here, no parent
      // document) carries on at step 5, or step 6 once its finish is done, so step 7 writes it.
      let answers = new journey.JourneyRecords({ registryOptions: this.#registryOptions }).answers(state.repository_id);
      let seed = false;
      if (!answers.governance && parentDoc === null && (merged?.parents || []).length) {
        let finish = null;
        try { finish = finishing.entryFor(this.#registryOptions, state.repository_id); } catch { finish = null; }
        answers = { governance: 'yes', task_auto_merge: switches.task === 'after-gates' ? 'on' : 'off', ...(state.merged?.commit ? { merged: state.merged.commit } : {}), ...(finish && finish.result !== 'done' ? {} : { protection: 'done' }) };
        seed = true;
      }
      if (answers.governance === 'yes' && answers.task_auto_merge) {
        return { kind: 'journey-run', answers, seed, permissions: { ...permissions, app: permissions.app || governanceBank.APP_NAMES[permissions.host] }, app,
          appCommand: state.repository ? governanceApp.setupCommand(state.repository, merged?.store?.repository || null) : null,
          finished: () => this.#summaryView({ state, merged, read, copies, finished: true, facts: { ...this.#summaryFacts({ state, specs, merged, read, switches, permissions, app, storeCheck, copies }), doneWhen } }) };
      }
      return this.#summaryView({ state, merged, read, copies, facts: { ...this.#summaryFacts({ state, specs, merged, read, switches, permissions, app, storeCheck, copies, controller: parentDoc }), doneWhen } });
    }
    // The search's own reason is for the logs, not the owner: nothing can be set up until it works.
    if (adoption && adoption.blocked) return { kind: 'line', code: 1, lines: ['GitHub could not be read just now, so Toolkit cannot find or suggest the evidence store and parent issue yet, and the setup questions are not shown. Nothing changed.', '', ownerFormat.nextLine('type toolkit governance again in a moment')] };
    if (found && found.status === 'pending') return { kind: 'line', code: 0, lines: [String(found.reason).replace(/^Toolkit: /, ''), 'Nothing was written.', '', ownerFormat.nextLine('merge it, or close it and type toolkit governance to answer again')] };
    return this.#journeyView(state, adoption);
  }

  // The governance summary as a view (#view), from the `facts` read for it; `finished` is setup's last step.
  // `asked` is the view as it reads with nothing taken as agreed yet, for an answer to the table that asked it.
  #summaryView({ state, merged, read, copies, facts, finished = false, asked: plain = null }) {
    // An owner's yes stands for the same offer until it is done or changes (#1546 row 162: SQAG's owner was
    // asked the same fix again after saying yes): it is not asked again but done under that yes (#bank).
    const before = facts, agreed = plain ? { facts, kinds: plain, waits: null } : settled(this.#yes(state), facts, { root: state.root, copies });
    ({ facts } = agreed);
    const { kinds } = agreed;
    // What to do now under those yeses, in #bank.
    const runs = { settings: () => this.#fixSettings(state, before.settings.fix), update: () => this.#applyChange(state, { update: 'yes', agreed: true }, before.update), copies: () => this.#applyChange(state, { cleanCopies: true, agreed: true }) };
    const due = plain ? [] : kinds.filter(kind => kind !== 'settings' || !agreed.waits).map(kind => ({ kind, run: runs[kind] }));
    let held = false;
    try { const result = require('./toolkit-governance-ready.cjs').readiness(state, this.#registryOptions); held = result.applies && !result.ready; } catch { held = false; }
    // The summary's text, made once, when a run first shows it to the owner: it files each weakness
    // it lists for the repository's controller as a child task (owner decision INT-TK421-1399), once,
    // and a task still open is named again. A run that shows no summary (a --json read, an answer
    // that shows nothing) never makes it, so it files nothing, and neither does a takeover's check that
    // claims nothing (`file` false).
    let text = null;
    let shownFacts = null;
    const shown = ({ file = true } = {}) => {
      if (text !== null) return text;
      const weaknesses = state.root ? facts.settings?.controller || [] : [];
      const filed = weaknesses.length ? this.#maintenance({ write: () => true }, null).fileWeaknesses({ root: state.root, slug: state.repository }, weaknesses, { file }) : [];
      shownFacts = { ...facts, settings: summary.withTasks(facts.settings, filed) };
      this.#recordOwed(state, shownFacts);
      text = summary.renderSummary(shownFacts, { held, finished });
      return text;
    };
    // The same summary as one line, made as the table would be (its tasks filed and named), for a table
    // this chat was already shown unchanged (#1546 row 159).
    const unchanged = at => { shown(); return summary.unchangedLine(shownFacts, at); };
    const cleanable = Boolean(copies && copies.ok && copiesRow(copies)?.files > 0);
    const asked = summary.questionNumbers(facts);
    // A plain yes is one to the only question open, which marks Yes as its pick.
    const open = ['update', 'fix'].filter(name => asked[name]), plainly = open.length === 1 ? { chosen: { [open[0]]: 'yes' }, marked: true } : null;
    const fix = facts.settings?.fix || null;
    // The settings as they stand after a yes, in one line: the GitHub settings read again (the table is shown once).
    const table = () => {
      const reread = this.#settingsRows(state, merged, read, this.#protectionReader || protection.ghProtectionReader);
      return [summary.settingsStatusLine({ ...facts, settings: reread.rows, unread: reread.unread })];
    };
    const named = summary.namedMerge(facts);
    const agents = [named ? governanceBank.agentsMerge(named.number, governanceBank.MERGE_TICKET.summary) : governanceBank.agentsSummary(), this.#unreadRows(state, facts)].filter(Boolean).join(' ');
    // The steps still left once an answer is applied, from the facts as that answer leaves them.
    const left = (adjust = value => value) => summary.stepsLeftLines(adjust(facts));
    return { kind: 'summary', plain: plainly, kinds, due, waits: agreed.waits, asked: plain || !kinds.length ? null : () => this.#summaryView({ state, merged, read, copies, finished, facts: before, asked: kinds }), show: shown, unchanged, parts: [...summary.summaryParts(facts), [CHOSEN_PART, merged || null]], agents, update: facts.update, fix, fixParts: facts.settings?.fixParts, table, left, standing: () => summary.standing(facts), parse: reply => summary.parseChange(reply, { table: summary.summaryRows(facts).rows, copies: cleanable && !facts.copies?.agreed, rows: summary.rowConversionOffered(facts), update: Boolean(asked.update), fix: Boolean(asked.fix), agreed: kinds }) };
  }

  // The setup step that is not done yet (toolkit-governance-journey.cjs), from the answers this
  // computer kept and what this run read: { kind: 'journey', step, answers, facts, lines, reference,
  // parts, agents, parse }. Step 4 asks only when setup resumes there (a step 3 answer makes it at
  // once). The store is asked wherever this turn-on needs one, after a turn-off too; a programme file
  // prepared in the working tree already names it.
  #journeyView(state, adoption) {
    const records = new journey.JourneyRecords({ registryOptions: this.#registryOptions });
    const disabled = state.state === 'DISABLED';
    // Answers from a setup whose pull request merged, read while governance is off, belong to a setup
    // since turned off: setup starts again at step 1.
    if (disabled && records.answers(state.repository_id).merged) records.forget(state.repository_id);
    const answers = records.answers(state.repository_id);
    const [owner, name] = String(state.repository || '/').split('/');
    const facts = { slug: state.repository, disabled, publicRepo: adoption?.visibility === 'public',
      store: adoption ? { repository: adoption.store.repository, folder: `state/${owner}/${name}/`, exists: Boolean(adoption.found_store) } : null };
    const step = journey.currentStep(answers, { agreed: state.state === 'UNDECIDED' && this.#agreed(state), storeAsked: Boolean(adoption) });
    const lines = journey.cardLines(step, facts);
    const text = lines.join('\n');
    return { kind: 'journey', step, answers, facts, lines, show: () => text, parts: [[step.title, lines]],
      reference: journey.stepReference(state.repository_id, step, lines), agents: governanceBank.agentsJourney(),
      plain: journey.pickOf(step, { disabled }), parse: reply => journey.parseStep(step, reply, { disabled }) };
  }

  // The owner's answer to the step shown, applied: the answer kept, the step's own effect (the store
  // made or checked at step 2), its done line, then the next step in the same output. Step 4 (the
  // setup pull request) follows step 3 at once. One setup run at a time per repository on this
  // computer: a second session's answer meanwhile writes nothing.
  async #applyJourney(view, state, chosen, found) {
    const step = view.step;
    const id = state.repository_id;
    const records = new journey.JourneyRecords({ registryOptions: this.#registryOptions });
    const lock = finishing.claim(this.#registryOptions, id);
    if (!lock) { this.#print(false, {}, ['Another governance setup run is working here. Nothing was written.']); return 0; }
    try {
      let done;
      if (step.key === 'governance') {
        if (chosen.value === 'later') { this.#print(false, {}, ['Later: nothing was written, and governance stays off. Toolkit asks again next session.']); return 0; }
        if (chosen.value === 'no') {
          records.forget(id);
          if (view.facts.disabled) { this.#print(false, {}, ['Kept off. Nothing changed.']); return 0; }
          return this.#prepareOff();
        }
        records.keep(id, { governance: 'yes' });
        done = journey.doneLine(step, chosen);
      } else if (step.key === 'store') {
        if (chosen.value === 'none') {
          records.forget(id);
          this.#print(false, {}, ['No store: governance needs one, so it stays off. Nothing was made, and Toolkit asks again next session.']);
          return 0;
        }
        const made = [];
        const store = this.#journeyStore(state, found, chosen, made);
        if (!store) return 2;
        records.keep(id, { governance: 'yes', store: { repository: store, named: Boolean(chosen.store), created: made.length > 0 } });
        done = journey.doneLine(step, { store, created: made.length > 0 });
      } else if (step.key === 'pull-request') {
        // Setup resumed at step 4: the owner's yes makes the pull request with the answers kept.
        if (chosen.value === 'no') { this.#print(false, {}, ['Not now: nothing was made, and your answers are kept. Say toolkit governance when you want the setup pull request.']); return 0; }
        return this.#setupPullRequest(state, found);
      } else {
        records.keep(id, { governance: 'yes', task_auto_merge: chosen.value });
        done = journey.doneLine(step, chosen);
      }
      this.#print(false, {}, [done]);
      const next = this.#journeyView(state, found ? adopt.adoptionPlan(found) : null);
      if (next.step.key !== 'pull-request') {
        this.#print(false, {}, ['', next.show()]);
        this.#nextView = next;
        return 0;
      }
      this.#print(false, {}, ['']);
      return this.#setupPullRequest(state, found);
    } finally { lock.release(); }
  }

  // Step 2's effect: the store the answer picked, made or checked now and read back as a private store
  // this computer can write; its repository, or null after the stopped line. `made` gets what it made.
  #journeyStore(state, found, chosen, made) {
    const plan = found ? adopt.adoptionPlan(found, { store: chosen.store || null }) : null;
    if (!plan || plan.blocked) { this.#print(false, {}, [journey.stoppedLine('GitHub could not be read just now, so the store was not checked', 'say toolkit governance again in a moment')]); return null; }
    const problem = adopt.storeProblem(plan);
    if (problem) { this.#print(false, {}, [journey.stoppedLine(problem, 'name a separate private repository you can write to')]); return null; }
    if (!this.#adoptionWriter) { this.#print(false, {}, [journey.stoppedLine('GitHub cannot be written from here', 'say toolkit governance where gh is signed in')]); return null; }
    this.#later.beforeWrite();
    try { return adopt.ensureStore(plan, this.#adoptionWriter, made); } catch (error) {
      if (!(error instanceof adopt.AdoptError)) throw error;
      this.#print(false, {}, [journey.stoppedLine(error.message, chosen.store ? 'name a private repository of yours that this computer can write to, or say use it' : 'say toolkit governance again once that is fixed')]);
      return null;
    }
  }

  // Steps 4 to 7 after the setup pull request merged, each only once the one before reads back done:
  // step 4 read back (said once); step 5, the post-merge finish (toolkit-governance-migration.cjs), in
  // the foreground under the setup lock, so the session-start background finish leaves it to this run;
  // step 6, Toolkit permissions, read back; step 7, the governance App, read back, then the parent drawn
  // (#drawParent). Setup never appoints or names a controller. Returns the exit code.
  async #runSteps(state, view) {
    const id = state.repository_id;
    const records = new journey.JourneyRecords({ registryOptions: this.#registryOptions });
    let answers = view.answers;
    if (view.seed) records.keep(id, answers);
    if (!answers.merged && state.merged?.commit) {
      records.keep(id, { merged: state.merged.commit });
      // Governance is on now: this clone's own earlier no (rule L1) has nothing left to say.
      if (state.root) { try { governance.forgetLocalNo(state.root); } catch { /* the merged file wins over it anyway */ } }
      this.#print(false, {}, [...journey.mergedLines(state.merged.commit), '']);
    }
    const parent = governance.mergedBinding(state.root, this.#registryOptions)?.parents?.[0]?.issue ?? null;
    if (answers.protection !== 'done') {
      const lock = finishing.claim(this.#registryOptions, id);
      if (!lock) {
        const head = journey.heading(journey.STEP.protection);
        this.#running = { step: 5, head, late: `another governance setup run was still working here after ${journey.SWEEP_WAIT_MINUTES} minutes`, fix: 'say toolkit governance once it ends' };
        this.#print(false, {}, [head, journey.runningLine('another governance setup run is working here'), '', governanceBank.agentsWait()]);
        return 0;
      }
      let step;
      let outcome;
      try {
        const entry = finishing.entryFor(this.#registryOptions, id);
        const sweep = this.#firstSweep || (this.#registryOptions.testOnly === true || process.env.TOOLKIT_GOVERNANCE_OFFLINE === '1' ? null : new FirstInstallSweep());
        outcome = await this.#maintenance({ write: () => true }, sweep).finish(state.root || this.#cwd, { sweep: entry?.first_sweep === true });
        if (outcome.result !== 'not-ready' && entry) finishing.record(this.#registryOptions, id, outcome, { shown: true });
        step = journey.protectionLines(outcome, { parent });
        // The controller's tasks step 5 filed, the ones a held setting waits for marked first, for the parent
        // step 7 writes. One the controller moved under another issue stays out, so the sweep leaves it there.
        const tasks = (outcome.controller || []).filter(item => Number.isSafeInteger(item.task?.number) && !Number.isSafeInteger(item.task.under)).map(item => ({ issue: item.task.number }));
        if (step.done) records.keep(id, { protection: 'done', tasks });
      } finally { lock.release(); }
      this.#print(false, {}, [...step.lines, '']);
      if (step.running) {
        this.#running = { step: 5, head: journey.heading(journey.STEP.protection), late: `the setup pull request's merge was still not read back here after ${journey.SWEEP_WAIT_MINUTES} minutes`, fix: 'say toolkit governance again in a moment' };
        this.#print(false, {}, [governanceBank.agentsWait()]);
        return 0;
      }
      if (!step.done) { this.#print(false, {}, [governanceBank.agentsAfterAnswer()]); return 2; }
      answers = records.answers(id);
    }
    // Step 6: read back each time; shown once, then "Not done yet" after a done that did not read back.
    const six = journey.permissionsLines(view.permissions, { cloud: this.#replies.cloud, shown: (answers.shown || []).includes('permissions') });
    if (!six.done) {
      records.keep(id, { shown: [...new Set([...(answers.shown || []).filter(step => step !== 'permissions-done'), 'permissions'])] });
      this.#print(false, {}, [...six.lines, '', governanceBank.agentsSummary()]);
      return 0;
    }
    // Said once, as the run passes it: steps never jump from 5 to 7 (owner test 30 Nov 2026). Later runs start
    // at step 7, whatever it stopped on.
    if (!(answers.shown || []).includes('permissions-done')) {
      this.#print(false, {}, [...six.lines, '']);
      records.keep(id, { shown: [...(answers.shown || []), 'permissions-done'] });
      answers = records.answers(id);
    }
    // Step 7: the App read back with every permission Toolkit asks for, then the parent drawn. An App that
    // GitHub would refuse stops here with the owner's steps, and a sweep it already failed is forgotten, so
    // the next run after the owner's steps starts a fresh one (a permission added to Toolkit's list after the
    // App was made once let setup reach the first sweep, which then failed).
    const seven = journey.appLines(view.app, { command: view.appCommand, shown: (answers.shown || []).includes('app') });
    if (!seven.done) {
      if (seven.blocked) records.keep(id, { sweep_started: undefined });
      else if (!(answers.shown || []).includes('app')) records.keep(id, { shown: [...new Set([...(answers.shown || []), 'app'])] });
      this.#print(false, {}, [...seven.lines, '', governanceBank.agentsSummary()]);
      return 0;
    }
    return this.#drawParent(state, records, records.answers(id), parent, view);
  }

  // setup --wait (INT-TK421-1482): the one bounded background wait an agent starts when a step reads
  // Running. It runs setup again once a minute, showing nothing meanwhile, while a pass shows only that
  // same step still Running. The first pass that shows anything else (the step done, a later step, a
  // question, the summary, or a later step now Running) is printed as it stands and ends the wait, so
  // every step setup passed reaches the owner and a later Running step gets its own wait from that
  // output's Agents line (the failure it prevents: a wait that ran on through step 5 into step 7 threw
  // away step 5's done line and step 6). One limit, SWEEP_WAIT_MINUTES from the start: a step still
  // running then ends the wait with its stop line, never a second wait for it.
  async #waitForStep() {
    this.#waiting = true;
    const out = this.#stdout;
    const deadline = this.#waitClock.now() + journey.SWEEP_WAIT_MINUTES * 60000;
    let step = null;
    for (;;) {
      let buffer = '';
      this.#running = null;
      this.#heldEnd = null;
      this.#stdout = { write: text => { buffer += text; return true; } };
      let code;
      try { code = await this.#bank(false, null, null); } finally { this.#stdout = out; }
      const running = this.#running;
      this.#running = null;
      const shown = [...buffer.matchAll(/^\*\*Step (\d) of \d+: /gm)].map(match => Number(match[1]));
      const same = running && shown.every(number => number === running.step) && (step === null || running.step === step);
      if (!same) { out.write(buffer); return code; }
      step = running.step;
      const now = this.#waitClock.now();
      if (now >= deadline) {
        this.#heldEnd = null;
        out.write(`${[running.head, journey.stoppedLine(running.late, running.fix), '', governanceBank.agentsAfterAnswer()].join('\n')}\n`);
        return 2;
      }
      await this.#waitClock.sleep(Math.min(WAIT_INTERVAL_MS, deadline - now));
    }
  }

  // Step 7 once the App reads back: the parent's programme state written once, only where none exists,
  // under setup's reserved holder (programme.cjs init-parent --apply --setup), with the controller's tasks
  // step 5 filed (those a held setting waits for first); a parent any controller holds is left as it is.
  // Then the first sweep started, and the parent page read back as drawn. Drawn: the one final table, and
  // this repository's setup answers forgotten (the summary shows from then on). A sweep that finished
  // without drawing the parent, or none listed within the wait, stops with its run and starts again on
  // the next run.
  #drawParent(state, records, answers, parent, view) {
    const id = state.repository_id;
    const head = journey.heading(journey.STEP.app);
    const stop = (thing, fix) => { this.#print(false, {}, [head, journey.stoppedLine(thing, fix), '', governanceBank.agentsAfterAnswer()]); return 2; };
    if (!Number.isSafeInteger(parent) || !this.#parentHolder || !this.#parentSeed || !this.#sweepStarter || !this.#sweepRunReader || !this.#parentPageReader) return stop('GitHub cannot be read or written from here, so the parent was not drawn', 'say toolkit governance where gh is signed in');
    let found;
    try { found = this.#parentHolder(state.root); } catch (error) { return stop(...journey.parentStopped('read', { code: error?.code, message: error?.message })); }
    const page = () => { try { return this.#parentPageReader(state.repository, parent); } catch { return null; } };
    const lastRun = () => { try { return this.#sweepRunReader(state.repository); } catch { return null; } };
    if (found === null) {
      const outcomes = journey.parentOutcomes(answers.tasks, parent);
      let seeded;
      try { seeded = this.#parentSeed(state.root, { outcomes }); } catch { seeded = null; }
      if (!seeded?.ok && seeded?.code !== 'STATE_EXISTS') return stop(...journey.parentStopped('write', seeded || {}));
    }
    this.#saveParent(state, { holder: found?.holder ?? null });
    // A parent a controller holds is that controller's: nothing is written or started for it, only read.
    const holder = found?.holder;
    const controllerHolds = typeof holder === 'string' && holder !== require('../../skills/github-program-reconciler/scripts/programme-state.cjs').SETUP_HOLDER;
    // Drawn: the page shows another status block than before this setup's first sweep. The same tasks draw
    // the same block again, so a block that did not change is settled by this setup's finished run instead:
    // without that, nothing would ever end the wait.
    const drawn = () => { const now = journey.drawnBlock(page()); return now !== null && now !== answers.old_block && answers.old_block !== 'unread'; };
    const settled = () => { try { return journey.pageSettled(page(), parent, this.#parentHolder(state.root), answers.tasks); } catch { return false; } };
    let startedNow = false;
    if (!controllerHolds && !answers.sweep_started) {
      // What the page shows, and GitHub's newest run, before this setup's sweep: neither is this setup's. The
      // page is noted once, before the first sweep, so a drawing that lands late still reads as one.
      if (!answers.old_block) { const body = page(); answers.old_block = body === null ? 'unread' : journey.drawnBlock(body) || 'none'; }
      const earlier = lastRun()?.created_at;
      let started;
      try { started = this.#sweepStarter(state.repository); } catch { started = null; }
      if (started?.ok !== true) return stop(`the first sweep could not be started: ${started?.why || 'the start gave no answer'}`, started?.fix || 'say toolkit governance again in a moment');
      records.keep(id, { sweep_started: records.stamp(), old_block: answers.old_block, old_run: earlier });
      startedNow = true;
    }
    if (!drawn()) {
      const running = (run = null) => {
        const where = run?.url ? ` (${run.url})` : '';
        this.#running = { step: 7, head, late: `the first sweep was still drawing parent issue #${parent} after ${journey.SWEEP_WAIT_MINUTES} minutes${where}`, fix: where ? 'open that run, then say toolkit governance once it ends' : 'say toolkit governance again' };
        this.#print(false, {}, [head, ...journey.unreadAccessLines(view.app), ...journey.sweepLines(parent), '', governanceBank.agentsWait()]);
        return 0;
      };
      if (startedNow || controllerHolds) return running();
      // The newest sweep run since setup started it: still going, finished without drawing, or none yet.
      // It is told from older runs by GitHub's own times; by this computer's clock only where none was listed.
      const run = lastRun();
      const ours = run && (answers.old_run ? Date.parse(run.created_at) > Date.parse(answers.old_run) : Date.parse(run.created_at) >= Date.parse(answers.sweep_started) - 60000);
      if (ours && run.status !== 'completed') return running(run);
      if (!ours && records.since(answers.sweep_started) < journey.SWEEP_WAIT_MINUTES * 60000) return running();
      if (ours && (drawn() || (run.conclusion === 'success' && settled()))) return this.#drawnTable(state, records, parent, view, head);
      // Finished undrawn, or no run listed in the wait: say why, and start a fresh sweep next time.
      records.keep(id, { sweep_started: undefined });
      // GitHub's own reason, where it refused the App for a permission: the one proof a personal account gives.
      let refused = false;
      if (ours && run.conclusion === 'failure' && this.#sweepRefusal) { try { refused = this.#sweepRefusal(state.repository, run) === true; } catch { refused = false; } }
      if (refused) { this.#print(false, {}, [head, ...journey.refusedLines(view.app, run), '', governanceBank.agentsSummary()]); return 2; }
      this.#print(false, {}, [head, ...journey.unreadAccessLines(view.app), ...journey.sweepLines(parent, ours ? run : { missing: true }), '', governanceBank.agentsAfterAnswer()]);
      return 2;
    }
    return this.#drawnTable(state, records, parent, view, head);
  }

  // Step 7 read back drawn: the setup answers forgotten, and the summary next (#bank), which asks its own
  // questions, so setup never ends on drift its next showing would offer to fix (INT-TK421-1738 point 9).
  #drawnTable(state, records, parent, view, head) {
    records.forget(state.repository_id);
    this.#nextView = view.finished();
    this.#print(false, {}, [head, journey.drawnLine(parent), '']);
    return 0;
  }

  // The rows this table could not read (INT-TK421-1527): saved for this repository where governance is
  // on, so each session start here and the controller's turn end name them until a read takes them off
  // (toolkit-governance-parts.cjs recordUnread; a table with none clears them), and the run's own words
  // to its agent for its Agents line, or null when every row was read. A run offline by design read
  // nothing, so it leaves the saved rows as they are.
  #unreadRows(state, facts) {
    const { unread } = summary.summaryRows(facts);
    if (state.state === 'ENABLED' && state.repository_id && !facts.offline) {
      try { require('./toolkit-governance-parts.cjs').recordUnread(this.#registryOptions, state.repository_id, unread, { repository: state.repository }); } catch { /* not saved: this run's line still raises it */ }
    }
    return summary.unreadAgentLine(unread);
  }

  // The items a shown table hands to the controller, with the tasks it filed for them: saved for this
  // repository where governance is on, so the controller's turn end names each until a table reads its
  // row current (#1808 row 132: the table's words alone were read and passed over); a row this table
  // could not read keeps its item. A run offline by design read nothing and leaves them as they are.
  #recordOwed(state, facts) {
    if (state.state !== 'ENABLED' || !state.repository_id || facts.offline) return;
    try {
      const standing = summary.standing(facts);
      require('./toolkit-governance-parts.cjs').recordOwed(this.#registryOptions, state.repository_id, standing.controller, { repository: state.repository, unread: standing.unread });
    } catch { /* not saved: the table still names them */ }
  }

  // The readiness parent part (toolkit-governance-ready.cjs), saved from a read of the parent document:
  // present once one exists, missing with none; a read that failed saves nothing.
  #saveParent(state, parentDoc) {
    if (parentDoc === undefined || !state.repository_id) return;
    try { require('./toolkit-governance-parts.cjs').record(this.#registryOptions, state.repository_id, { parent: { state: parentDoc === null ? 'missing' : 'present' } }); } catch { /* the readiness part stays unknown */ }
  }
  // Step 4: the one setup pull request, made with the answers kept for steps 1 to 3.
  #setupPullRequest(state, found) {
    const answers = new journey.JourneyRecords({ registryOptions: this.#registryOptions }).answers(state.repository_id);
    return this.#applyBank(state, { governance: 'on', taskAutoMerge: answers.task_auto_merge || 'off', store: answers.store?.named ? answers.store.repository : null }, found);
  }

  // Whether the owner said yes to the session-start governance question in this run (PromptHold notes it).
  #agreed(state) { return this.#replies.agreed(state.repository_id); }

  // What the summary shows, from this one read of the merged programme file and the local records.
  #summaryFacts({ state, specs, merged, read, switches, permissions, app, storeCheck, copies, controller = this.#controllerFact(state) }) {
    let finish = null;
    try { finish = finishing.entryFor(this.#registryOptions, state.repository_id)?.parts || null; } catch { finish = null; }
    let drift = null;
    try { drift = require('./toolkit-governance-parts.cjs').saved(this.#registryOptions, state.repository_id)?.settings?.drift || null; } catch { drift = null; }
    const store = merged?.store?.repository || null;
    // One read of the default branch's protection per summary, shared by the settings rows and the
    // programme file update.
    let protectionRead;
    const readProtection = slug => {
      if (protectionRead === undefined || protectionRead.slug !== slug) protectionRead = { slug, value: (this.#protectionReader || protection.ghProtectionReader)(slug) };
      return protectionRead.value;
    };
    const settings = this.#settingsRows(state, merged, read, readProtection);
    let appSaved = null;
    try { appSaved = require('./toolkit-governance-parts.cjs').saved(this.#registryOptions, state.repository_id); } catch { appSaved = null; }
    return {
      repository: state.repository,
      defaultBranch: state.merged?.default_branch || null,
      store: store ? { repository: store, state: storeCheck?.state || null, ...(storeCheck?.saved ? { saved: true, checked_at: storeCheck.checked_at || null } : {}) } : null,
      parents: (merged?.parents || []).map(parent => parent.issue),
      task: { auto_merge: switches.task, merge_train: switches.train, ...(merged ? { dependency: merged.dependency_updates?.auto_merge === 'patch-minor' ? 'patch-minor' : 'off' } : {}) },
      requiredChecks: merged?.required_checks || [],
      settings: settings.rows, unread: settings.unread, partly: settings.partly === true, finish, drift,
      files: this.#mergedFiles(state),
      // Whether a refresh adds a missing plain-text check here: its settings name a baseline that is there.
      plainTextReady: summary.plainTextReady(state.root, state.merged?.commit),
      permissions: { ...permissions, app: permissions.app || governanceBank.APP_NAMES[permissions.host] },
      app,
      // This computer's last read of the App, for its row when GitHub cannot be read now.
      appSaved,
      // A run offline by design raises no row as unread: an offline or test run given no GitHub
      // settings reader, so its settings are not read by design (as #settingsRows decides).
      offline: !this.#rulesetReader && (this.#registryOptions.testOnly === true || process.env.TOOLKIT_GOVERNANCE_OFFLINE === '1'),
      appCommand: state.repository ? governanceApp.setupCommand(state.repository, store) : null,
      copies: copiesRow(copies),
      stale: read && !read.fresh ? read.refresh_error || 'no fresh read' : null,
      update: this.#programmeUpdate(state, merged, read, readProtection),
      controller,
      // The parent document could not be read here, though it is read in this run.
      controllerUnread: controller === undefined && Boolean(this.#parentHolder && state.root),
      // The newest finished cloud sweep, the proof the App signs in where GitHub does not show its permissions.
      sweep: this.#sweepProof(state, app),
      liveLanes: this.#lanes().read(state), maxLanes: MAX_LANES,
    };
  }

  #programmeUpdate(state, merged, read, readProtection = this.#protectionReader || protection.ghProtectionReader) {
    return mergedUpdate(state, merged, read, { registryOptions: this.#registryOptions, readProtection, protectionGiven: Boolean(this.#protectionReader), switchTransport: this.#switchTransport });
  }

  #sweepProof(state, app) {
    if (!this.#finishedSweepReader || !state.repository || app?.variable !== 'found' || app?.secret !== 'found' || app.access?.state === 'complete') return null;
    try { return this.#finishedSweepReader(state.repository); } catch { return { ok: false }; }
  }

  #lanes() { return new LiveLanes({ registryOptions: this.#registryOptions, environment: this.#environment, settingsMaker: this.#settingsMaker }); }

  // The parent document for the Controller row (programme.cjs ownerParentHolder): { holder, epoch }, null when
  // there is no parent document yet, undefined when it is not read here (offline, tests, or a read that failed).
  #controllerFact(state) {
    if (!this.#parentHolder || !state.root) return undefined;
    try { return this.#parentHolder(state.root); } catch { return undefined; }
  }

  // Branch protection and rulesets, merge settings and the security settings, read from GitHub for
  // the summary as the governance check reads them (toolkit-governance-conformance.cjs settingsReads),
  // plus the programme state ruleset where the merged programme file keeps state. Read only: nothing
  // is written here. { rows } (toolkit-governance-summary.cjs settingsRows), or { rows: null, unread }
  // where GitHub is not read (an offline or test run without readers, or a merged programme file read
  // that is not fresh). A read GitHub answered in full is saved for the session-start drift line
  // (toolkit-governance-parts.cjs); one with any part unread is not, so it never clears saved drift.
  #settingsRows(state, merged, read, readProtection) {
    const readers = Boolean(this.#rulesetReader && this.#protectionReader && this.#securityReader);
    if (!readers && (this.#registryOptions.testOnly === true || process.env.TOOLKIT_GOVERNANCE_OFFLINE === '1')) return { rows: null, unread: 'this run does not read GitHub' };
    if (!merged || !read?.fresh || !state.root) return { rows: null, unread: 'GitHub could not be read just now' };
    let reads;
    try {
      reads = conformance.summaryReads(state, { ...this.#registryOptions, rulesetReader: this.#rulesetReader || undefined, protectionReader: readProtection, securityReader: this.#securityReader || undefined, workflowReader: this.#workflowReader || undefined }, { keepsState: Boolean(merged.state) });
    } catch { return { rows: null, unread: 'the read failed' }; }
    const rows = summary.settingsRows(reads);
    // Saved with whether this summary asks its settings question, so the session-start note promises
    // the owner's yes only where it is asked.
    const full = !reads.findings.some(item => item.severity === 'unverified');
    const parts = require('./toolkit-governance-parts.cjs');
    try { parts.record(this.#registryOptions, state.repository_id, { ...(full ? { settings: reads.findings, settingsFix: Boolean(rows.fix) } : {}), workflowCause: parts.workflowCauseOf(reads) }); } catch { /* not saved: the background check catches up */ }
    if (full) {
      // A yes covers one pending fix: a full read with nothing to fix spends it, so drift coming back later is asked again.
      if (!rows.fix) this.#yes(state).spend('settings');
    }
    this.#yes(state).settle(reads);
    return { rows, unread: null, partly: !full };
  }

  // The owner's yes to the settings fix: the post-merge finish's own writes (rulesets, default-branch
  // protection, the free dependency and security settings), each read back, with no first personal
  // data sweep. The answer only reaches here when what the summary showed is unchanged, so it covers
  // exactly the changes it listed. The owner sees the short result (what changed, then what is left
  // and who acts), then the summary's table read again; the step log goes only to the run's private
  // record (toolkit-governance-migration.cjs).
  async #fixSettings(state, fix, table = null) {
    if (!fix) {
      this.#print(false, {}, ['The GitHub settings no longer differ from what governance needs. Nothing was written.']);
      return 0;
    }
    // The repository's own ruleset changes go only as shown: the yes reached here only because what
    // was shown is unchanged (owner decision INT-TK421-1398).
    const outcome = await this.#maintenance({ write: () => true }, null).finish(state.root || this.#cwd, { sweep: false, ownRulesets: fix.own_rulesets || [], dependabotRulesets: fix.dependabot_rulesets || [], switchedOff: fix.workflows || [] });
    // Anything written and read back spends the yes: what is left is a smaller fix, asked as that.
    if (outcome.changed?.length) this.#yes(state).spend('settings');
    const wrote = [...(outcome.changed || []), ...(outcome.unconfirmed || [])], ruleset = item => /\bruleset\b/.test(item);
    if (wrote.length) this.#yes(state).wrote(wrote.join('; '), `change it back on GitHub. ${[wrote.some(ruleset) ? summary.WHERE.protection : null, wrote.every(ruleset) ? null : summary.WHERE.security].filter(Boolean).join('. ')}`);
    let after = null;
    if (outcome.result !== 'not-ready' && table) {
      try { after = table(); } catch { after = ['The summary table could not be read again just now; say toolkit governance to see it.']; }
    }
    this.#print(false, {}, [...summary.fixResultLines(outcome), ...(after ? ['', ...after] : [])]);
    return outcome.result === 'done' ? 0 : 2;
  }

  #yes(state) { return new StandingYes({ registryOptions: this.#registryOptions, repositoryId: state.repository_id, given: this.#given }); }

  // The mark the answer being applied was given under (toolkit-governance-words.cjs), the one check in front of every
  // write under an answer (toolkit-governance-later-words.cjs), and whether this run's output follows an answer.
  #given = null; #later; #answered = false;

  // The settings writer the post-merge finish and the summary's settings fix share (migrate asks its own
  // question in the owner's terminal, so it builds its own).
  #maintenance(stdout, firstSweep) {
    return new GovernanceMaintenance({
      stdout, confirm: async () => false, interactive: true, registryOptions: this.#registryOptions,
      rulesetReader: this.#rulesetReader, rulesetCreator: this.#rulesetCreator, dependabotExclusionWriter: this.#dependabotExclusionWriter, stateRulesetCreator: this.#stateRulesetCreator,
      protectionReader: this.#protectionReader, protectionWriter: this.#protectionWriter, ownRulesetWriter: this.#ownRulesetWriter,
      securityReader: this.#securityReader, securityWriter: this.#securityWriter, securityFileWriter: this.#securityFileWriter,
      workflowReader: this.#workflowReader, workflowWriter: this.#workflowWriter, firstSweep, weaknessTasks: this.#weaknessTasks, beforeWrite: () => this.#later.beforeWrite(),
    });
  }

  // The controller's step when its turn-end check says the programme file is behind this Toolkit
  // (toolkit-owed-check-governance.cjs programmeBehind, INT-TK421-1531): the programme file update, prepared
  // with no question, since it holds only what Toolkit derives (min_toolkit moved to the newest release
  // older copies must update to, the required checks, Dependabot following the auto-merge answer); the
  // owner merges it with the merge
  // card, except one that only raises min_toolkit, which task auto-merge lands with one notice after
  // (toolkit-auto-merge-eligible.cjs minToolkitRaise, the merge hold's own rule). An owner choice never answered is not written here: the controller asks it once.
  // The failure this prevents: a repository whose programme file fell behind a release waited for the
  // owner to type toolkit governance and answer a question about a value nobody chooses.
  #programmeUpdateCommand(json) {
    this.#refresh(this.#cwd);
    const state = this.#state();
    if (state.state !== 'ENABLED' || !state.root || !state.repository) throw new GovernanceCliError('Governance is not on in this repository, so there is no programme file to update. Nothing was written.');
    const read = governance.mergedBindingRead(state.root, this.#registryOptions);
    if (!read?.fresh || !read.binding) throw new GovernanceCliError('The merged programme file could not be read fresh, so nothing was prepared. Run this again.');
    const update = this.#programmeUpdate(state, read.binding, read);
    const done = (result, lines) => { this.#print(json, { result, ...(update?.open ? { url: update.open.url } : {}) }, lines); return 0; };
    if (!update) return done('current', ['The programme file already holds what this Toolkit sets. Nothing was written.']);
    if (update.open) {
      // An update behind its base branch is brought up to date first, so it is never named ready while
      // GitHub would refuse its merge; its checks then run again at the new head.
      if (update.open.behind > 0) return done('open', [`A programme file update is already open: ${update.open.url}. Nothing else was prepared. ${this.#updateWriter().bringUpToDate(state.repository, update.open)}`]);
      // A compare that could not be read (null) is never taken as level.
      if (update.open.behind === null) return done('open', [`A programme file update is already open: ${update.open.url}. Nothing else was prepared. Whether it is behind ${update.open.base || 'its base branch'} was not checked, because GitHub's compare could not be read, so it is not named ready: run this again.`]);
      return done('open', [`A programme file update is already open: ${update.open.url}. Nothing else was prepared. ${UPDATE_LANDS(update.open)}`]);
    }
    if (!update.offer) return done('waiting', [`The programme file update waits for Toolkit's refresh pull request ${update.refresh.url}, which adds ${update.refresh.checks.join(', ')}. Nothing was written.`]);
    const prepared = this.#updateWriter().prepare(state.root, update.offer, update.raise);
    this.#print(json, { result: update.raise ? 'raised' : 'prepared', url: prepared.url }, [`${preparedWords(prepared, update)}: it ${summary.updateWords(update.offer)}, and changes nothing else. ${prepared.raise_only ? RAISE_LANDS(prepared) : 'The owner merges it with the merge card.'}`]);
    return 0;
  }

  #updateWriter() {
    return new ProgrammeUpdateWriter({ registryOptions: this.#registryOptions, transport: this.#switchTransport, refuse: message => new GovernanceCliError(message), status: CMD('status'), beforeWrite: () => this.#later.beforeWrite() });
  }

  // The answer applied: a setup step, or a change after setup.
  #applyView(view, state, chosen, found) {
    if (view.kind === 'summary') return this.#applyChange(state, chosen, view.update, view.fix, view.table, view.left, view.fixParts);
    if (view.kind === 'off') return this.#applyOff(view, state, chosen);
    return this.#applyJourney(view, state, chosen, found);
  }

  // A reply that could not be used: its lines and the one reply line, and the same questions noted
  // again for this run so the owner's next own reply answers them.
  #again(entry, reference, lines, reply = REPLY_AGAIN, parts = null) {
    const noted = this.#replies.rearm(entry, { bankReference: reference, parts });
    this.#print(false, {}, [...lines, noted ? reply : 'Toolkit could not keep this open for another reply (its user-state folder could not be written). Type toolkit governance to see it again.']);
    return BANK_SHOWN;
  }

  // The setup step an answer led to in this run, shown after its done line: the owner's next own reply
  // answers it (noted fresh for the run, so a plain yes at step 3 is not taken for a used answer).
  #nextView = null;
  // The number of the setup pull request published in this run, for the Agents line that carries the
  // setup through its merge (main).
  #turnOnNumber = null;
  // The number of the turn-off pull request published in this run, for its Agents line (main), and the
  // pull request itself (#offPullRequest keeps where it stands).
  #turnOffNumber = null;
  // The Toolkit pull request an answer after setup prepared or named, for its Agents line: its merge
  // card follows in the same chat (main).
  #mergeNumber = null;
  // 'kept': this run kept the owner's answer for a later read ('asks': and asks about it then); 'used': it used one kept before (main's Agents line).
  #heldEnd = null;
  #offPublished = null;
  // The scratch folder outside the checkout a turn-on renders its missing CI files into, for its
  // one pull request; removed when the answer is done. Never the owner's checkout.
  #rendered = null;

  // The .github files at the merged commit this computer read the programme file from (summary rows).
  #mergedFiles(state) {
    return summary.mergedFiles(state.root, state.merged?.commit);
  }

  // The cleanup route (toolkit-governance-cleanup.cjs), reading governance the way this command does.
  // A preview writes nothing; it never runs git. The catch is the last resort for a failure the route
  // does not report itself, such as a file it could not write.
  #cleanup(root, write) {
    try {
      return cleanupRoute.run({ root, write, governance: { readIdentity: governance.readIdentity, governanceState: dir => governance.governanceState(dir, this.#registryOptions) } });
    } catch (error) {
      return { ok: false, unread: `the check stopped (${error.code || error.name || 'Error'})`, changes: [], lines: [write
        ? `The instruction copies could not be cleaned up (${error.code || error.message}). Check the working tree with git status before committing anything.`
        : `The instruction copies could not be checked (${error.code || error.message}).`] };
    }
  }

  // Prints the setup step or the summary and notes it for this run, so the owner's next own
  // reply (typed, or tapped on a card the app chose to show) can answer them.
  // A summary the owner was already shown, unchanged, is one line naming what is owed and by whom (#1546 row
  // 159: the same table shown again and again was read past). In the chat that showed it, it stays open for the
  // owner's reply as shown; in another chat it takes no answer, but what the owner says under it counts.
  #showBank(view, state, reference, parts = null) {
    if (this.#replies.cloud) {
      this.#stdout.write(`${view.show()}\n\n${CLOUD_BANK}\n`);
      return BANK_SHOWN;
    }
    const seen = view.kind === 'summary' ? this.#replies.seen(state, reference, parts) : null;
    if (seen?.chat === 'another') {
      this.#replies.lineShown(state.repository_id);
      this.#stdout.write(`${view.unchanged(seen.at)}\n\n${view.agents}\n`);
      return BANK_SHOWN;
    }
    const noted = this.#replies.note(state, reference, parts);
    this.#stdout.write(`${seen ? view.unchanged() : view.show()}\n\n${view.agents}\n`);
    if (!noted) this.#stdout.write(`\n${NOT_NOTED}\n`);
    else if (view.kind === 'summary') this.#replies.tableShown(state, reference, parts);
    return BANK_SHOWN;
  }

  // What a controller takeover says about governance here (toolkit-governance-takeover.cjs): one line of JSON.
  // On: every table row read live as `toolkit governance` reads it, once more where a row was not read; with
  // anything to say, the table and its own questions, noted for the owner's reply as any showing of them is.
  // Off: only whether off is real. Nothing is changed and no setup is offered or carried on. Only the takeover
  // that has just claimed (`--file-tasks`) files a workflow weakness as the controller's task, as `toolkit
  // governance` does; any other run writes nothing to GitHub and names the tasks already open.
  #takeoverCheck({ file }) {
    const { state, refreshed, unread } = this.#freshState({ live: true });
    const print = value => { this.#stdout.write(`${JSON.stringify(value)}\n`); return 0; };
    if (state.state !== 'ENABLED') return print(takeoverCheck.offCheck(state, { unread, ...this.#offReaders }));
    // A programme file read earlier still binds, but it is not a read made now.
    if (unread || refreshed.refreshed === false) return print(takeoverCheck.notRead('the programme file on GitHub could not be read just now'));
    let read = this.#readView(state);
    if (read.view.kind === 'summary' && read.view.standing().unread.length) read = this.#readView(state);
    const { view, reference, parts } = read;
    if (view.kind !== 'summary') return print(takeoverCheck.unfinished());
    const standing = view.standing();
    if (takeoverCheck.inOrder(standing)) return print(takeoverCheck.fine());
    // A table another chat was already shown unchanged is its one line here too (#showBank).
    const cloud = this.#replies.cloud, table = view.show({ file }), seen = cloud ? null : this.#replies.seen(state, reference, parts), another = seen?.chat === 'another';
    const noted = !cloud && !another && this.#replies.note(state, reference, parts);
    if (another) this.#replies.lineShown(state.repository_id);
    if (noted) this.#replies.tableShown(state, reference, parts);
    return print(takeoverCheck.behind(standing, { text: another ? view.unchanged(seen.at) : table, agents: view.agents, answer: cloud ? CLOUD_BANK : noted || another ? null : NOT_NOTED }));
  }

  #storeCheck(state, store, app) {
    const parts = require('./toolkit-governance-parts.cjs');
    const read = this.#appRead();
    let live = null;
    try { live = read.offline ? null : parts.storeState(store, { reader: read.reader }); } catch { live = null; }
    if (state.state === 'ENABLED') {
      try { parts.recordRead(this.#registryOptions, state.repository_id, { app, store: live, storeRepository: store }); } catch { /* not saved: the background check catches up */ }
    }
    if (live && live.state !== 'unverified') return live;
    // The last background check, marked as saved: its row says when it was read and is raised, never
    // shown as read now.
    const saved = parts.savedStore(this.#registryOptions, state.repository_id, store);
    return saved ? { ...saved, saved: true } : null;
  }

  // A change the owner asked for after setup, in words (toolkit-governance-summary.cjs parseChange): at
  // most one pull request, which applies only after the owner merges it.
  // After an answer to one of the summary's questions or the auto-merge switch, the reply restates every
  // step still left (`left`, from the view), and a Toolkit pull request it prepared or named goes to its
  // merge card (#mergeNumber).
  #applyChange(state, chosen, update = null, fix = null, table = null, left = null, fixParts = {}) {
    if (chosen.governance === 'off') return this.#askOff(state);
    const stillLeft = adjust => (left ? ['', ...left(adjust)] : []);
    const without = key => facts => ({ ...facts, ...(key === 'fix' ? { settings: facts.settings ? { ...facts.settings, fix: null } : facts.settings } : { update: null }) });
    const numbered = pull => (Number.isSafeInteger(pull?.number) && pull.number > 0 ? pull.number : null);
    if (chosen.fix === 'no') {
      this.#yes(state).spend('settings');
      this.#print(false, {}, ['GitHub settings: not changed. Nothing was written; Toolkit asks again next time.', ...stillLeft(without('fix'))]);
      return 0;
    }
    if (chosen.fix === 'yes') {
      if (fix) this.#yes(state).say('settings', fix, fixParts);
      return Promise.resolve(this.#fixSettings(state, fix, table)).then(code => {
        if (left) this.#print(false, {}, stillLeft(without('fix')));
        return code;
      });
    }
    if (chosen.update === 'no') {
      this.#yes(state).spend('update');
      this.#print(false, {}, ['Programme file: not updated. Nothing was written; Toolkit asks again next time.', ...stillLeft(without('update'))]);
      return 0;
    }
    if (chosen.update === 'yes') {
      if (!update?.offer || update.open) {
        this.#mergeNumber = update?.open?.lands ? null : numbered(update?.open);
        this.#print(false, {}, [update?.open ? `A programme file update is already open: ${update.open.url}. Nothing else was prepared.` : 'The programme file is already up to date. Nothing was written.', ...stillLeft()]);
        return 0;
      }
      // The yes stands until the update is prepared, so a run GitHub could not finish is not asked again.
      if (!chosen.agreed) this.#yes(state).say('update', [update.offer, update.raise?.url || null]);
      const prepared = this.#updateWriter().prepare(state.root, update.offer, update.raise);
      this.#yes(state).spend('update');
      this.#yes(state).wrote(`a pull request for the programme file update, ${prepared.url}`, CLOSE_IT);
      const lands = Boolean(prepared.raise_only && update.task_auto_merge);
      this.#mergeNumber = lands ? null : numbered(prepared);
      const opened = { number: prepared.number, url: prepared.url, ...(lands ? { lands: true } : {}) };
      this.#print(false, {}, [`${preparedWords(prepared, update)}: it ${summary.updateWords(update.offer)}, and changes nothing else. ${lands ? RAISE_LANDS_OWNER : 'It applies only after you merge it.'}`, ...stillLeft(facts => ({ ...facts, update: { offer: null, open: opened } }))]);
      return 0;
    }
    if (chosen.liveLanes) {
      this.#later.beforeWrite();
      const set = this.#lanes().set(state, chosen);
      this.#print(false, {}, [set.line]);
      return set.ok ? 0 : 2;
    }
    if (chosen.kept) {
      this.#print(false, {}, [`${chosen.kept} stays as it is. Nothing changed.`]);
      return 0;
    }
    if (chosen.changeStore) {
      this.#print(false, {}, ['A new evidence store is set up with the controller. Nothing changed here.', '', ownerFormat.nextLine('say change store in your controller chat, and it sets up the new store with you')]);
      return 0;
    }
    if (chosen.convertRows) {
      const converted = this.#doneWhen.apply(state, () => this.#later.beforeWrite());
      this.#print(false, {}, converted.lines);
      return converted.ok ? 0 : 1;
    }
    if (chosen.cleanCopies === 'no') {
      this.#yes(state).spend('copies');
      this.#print(false, {}, ['Toolkit instruction copies: not removed. Nothing was written.']);
      return 0;
    }
    if (chosen.cleanCopies) {
      const found = this.#cleanup(state.root, false);
      if (found.ok && !chosen.agreed) this.#yes(state).say('copies', [state.root, found.offer]);
      this.#later.beforeWrite();
      const cleaned = this.#cleanup(state.root, true);
      if (cleaned.ok) this.#yes(state).spend('copies');
      if (cleaned.changes.length) this.#yes(state).wrote(`Toolkit's instruction copies removed in ${state.root} (${cleaned.changes.map(({ file }) => file).join(', ')})`, 'in that folder, put them back with git restore before they are committed');
      this.#print(false, {}, cleaned.lines);
      return cleaned.ok ? 0 : 1;
    }
    if (chosen.taskAutoMerge) {
      // One answer sets all three: task pull requests, merge trains and Dependabot patch and minor updates.
      const prepared = this.#prepareSwitch(state.root, chosen.taskAutoMerge === 'on');
      if (!prepared) {
        this.#print(false, {}, [`Auto-merge is already ${chosen.taskAutoMerge} for task pull requests, merge trains and Dependabot. Nothing changed.`]);
        return 0;
      }
      this.#mergeNumber = numbered(prepared);
      this.#yes(state).wrote(`a pull request that sets auto-merge ${chosen.taskAutoMerge}, ${prepared.url}`, CLOSE_IT);
      this.#print(false, {}, [`Prepared ${prepared.url}: it sets auto-merge ${chosen.taskAutoMerge} for task pull requests, merge trains and Dependabot patch and minor updates, and changes nothing else. It applies only after you merge it.`, governance.taskSwitchVersionLine(), this.#copiesLine(), ...stillLeft(facts => ({ ...facts, merge: prepared.url }))]);
      return 0;
    }
    this.#print(false, {}, ['Nothing changed.']);
    return 0;
  }

  // Setup step 4 where governance is not on: the one turn-on pull request, with the answers to steps
  // 1 to 3. The owner's commands (Toolkit permissions, the Governance App) come after the merge.
  #applyBank(state, chosen, found = null) {
    let code = 0;
    // The auto-merge answer: task pull requests, merge trains and Dependabot, all in the one turn-on pull request.
    const enabling = governance.autoMergeChanges(chosen.taskAutoMerge === 'on');
    if (found?.status === 'pending') {
      // A governance pull request is already open: it is the one to merge or close, never a second.
      const open = this.#proposals.pending(this.#cwd)?.proposals || [];
      this.#print(false, {}, [open.length
        ? `A governance pull request is already open, so no second one was prepared: ${open.map(item => `${item.url} (turns governance ${item.answer === 'yes' ? 'on' : 'off'})`).join(', ')}. Merge it, or close it and type toolkit governance to answer again; nothing was written, and the rest of this answer was not used.`
        : `${String(found.reason).replace(/^Toolkit: /, '')} Nothing was written.`]);
      return open.length ? 0 : 2;
    }
    const plan = found ? adopt.adoptionPlan(found, { store: chosen.store || null }) : null;
    if (chosen.store && !(plan && !plan.blocked)) {
      this.#print(false, {}, [`The store ${chosen.store} was not used, because ${plan?.blocked ? 'GitHub could not be read just now' : 'the programme file in the working tree already names the store'}. Nothing was written.`]);
      return 2;
    }
    if (plan && plan.blocked) this.#print(false, {}, ['GitHub could not be read just now, so the evidence store and parent issue could not be found or made.']);
    // A store that cannot be used is refused before anything is written here.
    const problem = plan && !plan.blocked ? adopt.storeProblem(plan) : null;
    if (problem) { this.#adoptStopped(problem, []); return 2; }
    this.#rendered = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-turn-on-'));
    try {
      code = plan && !plan.blocked ? this.#adoptAndPropose(state, plan, enabling, 'keep')
        : !found && adopt.adoptionPrepared(state.root) ? this.#preparedAndPropose(state, enabling, 'keep') : this.#prepareOn(enabling, null, 'keep');
    } finally {
      fs.rmSync(this.#rendered, { recursive: true, force: true });
      this.#rendered = null;
    }
    return code;
  }

  // A fresh repository: make the store and parent issue that are missing, add the CI checks, then the
  // one turn-on pull request (toolkit-governance-adopt.cjs).
  #adoptAndPropose(state, plan, switches, app = null) {
    if (!this.#adoptionWriter) {
      this.#print(false, {}, ['GitHub cannot be written from here, so nothing was made. Run toolkit governance again where gh is signed in.']);
      return 2;
    }
    let adopted;
    this.#later.beforeWrite();
    try {
      adopted = adopt.adopt({ root: state.root, into: this.#rendered, plan, writer: this.#adoptionWriter, switches, ...(this.#plainTextInstaller ? { plainText: into => this.#plainTextInstaller(state.root, into) } : {}) });
    } catch (error) {
      if (!(error instanceof adopt.AdoptError)) throw error;
      this.#adoptStopped(error.message, error.made);
      return 2;
    }
    // Step 4's lines name the parent issue it made; the files it adds stay in the pull request.
    return this.#prepareOn(switches, adopted, app);
  }

  // Why the turn-on stopped, what it already made (the store from setup step 2 included) and how to
  // answer again.
  #adoptStopped(message, made) {
    const store = new journey.JourneyRecords({ registryOptions: this.#registryOptions }).answers(this.#state().repository_id).store;
    if (store?.created && !made.some(item => item.includes(store.repository))) made = [`private evidence store ${store.repository}`, ...made];
    this.#print(false, {}, [`${message} No pull request was prepared.`,
      made.length ? `Already made, and reused when you answer again: ${made.join(', ')}.` : 'Nothing was made on GitHub.',
      '', ownerFormat.nextLine('once the cause is fixed, type toolkit governance and answer again')]);
  }

  // A repository whose programme file is prepared in the working tree: the same CI checks as a fresh
  // one, then the one turn-on pull request.
  #preparedAndPropose(state, switches, app = null) {
    let ready;
    try {
      ready = adopt.prepared({ root: state.root, into: this.#rendered, ...(this.#plainTextInstaller ? { plainText: into => this.#plainTextInstaller(state.root, into) } : {}) });
    } catch (error) {
      if (!(error instanceof adopt.AdoptError)) throw error;
      this.#print(false, {}, [`${error.message} No pull request was prepared.`]);
      return 2;
    }
    return this.#prepareOn(switches, ready, app);
  }

  // The turn-on pull request from the owner's bank answer (the ticket or the owner's own terminal is the
  // proof); it applies only after the owner merges it. `adopted` carries the binding for a fresh repository.
  #prepareOn(switches, adopted = null, app = null) {
    const before = this.#state();
    if (before.merged?.fresh && before.rule === 'M1') {
      this.#print(false, {}, ['Already ' + before.state.toLowerCase() + ' on the default branch. Nothing was written.']);
      return 0;
    }
    this.#later.beforeWrite();
    const sessionId = 'bank-' + crypto.randomBytes(16).toString('hex'), epoch = crypto.randomBytes(16).toString('hex');
    const request = this.#proposals.request(this.#cwd, 'yes', { sessionId, epoch });
    try { return this.#publish(false, request.run, switches, adopted, true, app); }
    catch (error) {
      this.#print(false, {}, [publishError(error)]);
      return 2;
    }
  }

  // The owner's no from the bank or their own terminal: recorded for one run of its own, then the one off
  // route. Governance already off on the default branch is said once, with nothing written; `heading` says
  // on stderr what is about to be turned off, only where something is.
  #prepareOff({ json = false, failures = this.#stdout, heading = '' } = {}) {
    const before = this.#state();
    // A turn-off ends this computer's setup answers for the repository: a later setup starts at step 1.
    if (before.repository_id) { try { new journey.JourneyRecords({ registryOptions: this.#registryOptions }).forget(before.repository_id); } catch { /* none kept */ } }
    if (before.merged?.fresh && ['M2', 'L1'].includes(before.rule)) {
      this.#print(json, { state: before.state, writes: 0 }, [before.rule === 'L1' ? 'Already off in this copy of the repository. Nothing was written.' : 'Already ' + before.state.toLowerCase() + ' on the default branch. Nothing was written.']);
      return 0;
    }
    // No programme file on the default branch: the no is kept in this copy of the repository only, and
    // nothing is written to GitHub or added to the repository (rules L7, L13).
    if (before.merged?.fresh && before.rule === 'R7') {
      try { governance.writeLocalNo(before.root || this.#cwd); } catch (error) {
        this.#print(json, { state: before.state, writes: 0, error: error.code || 'unwritten' }, [`Your no could not be kept in this copy of the repository (${error.code || 'unwritten'}), so nothing changed. Say it again in a moment.`]);
        return 2;
      }
      this.#print(json, { state: 'DISABLED', writes: 0, kept: 'local' }, [LOCAL_NO_LINE]);
      return 0;
    }
    // Only a repository that reads as on has anything to turn off; anything else is said, not guessed.
    if (before.state !== 'ENABLED') {
      this.#print(json, { state: before.state, writes: 0 }, ['GitHub could not be read just now, so Toolkit cannot tell whether governance is on here. Nothing changed; say it again in a moment.']);
      return 1;
    }
    if (heading) this.#stderr.write(`${heading}\n`);
    return this.#offPullRequest(before, { json, failures });
  }

  // The owner's Turn off: Toolkit's own rulesets removed and read back gone (so the pull request that
  // deletes the workflows behind their required checks can merge), then the one turn-off pull request.
  // `run` is a no already recorded for one run (publish --run); otherwise this answer records its own.
  #offPullRequest(state, { json = false, failures = this.#stdout, run = null } = {}) {
    const head = turnoff.heading(turnoff.STEPS.pr);
    const stop = (thing, fix) => {
      if (json) this.#print(true, { writes: 0, error: thing }, []);
      else failures.write(`${[head, journey.stoppedLine(thing, fix)].join('\n')}\n`);
      return 2;
    };
    if (!state.repository) return stop('this repository is not on GitHub', 'run it in a GitHub repository');
    if (!this.#offRulesets) return stop('GitHub cannot be written from here, so nothing was turned off', 'say toolkit governance off where gh is signed in');
    const sessionId = 'owner-' + crypto.randomBytes(16).toString('hex'), epoch = crypto.randomBytes(16).toString('hex');
    const answer = run || this.#proposals.request(this.#cwd, 'no', { sessionId, epoch, words: this.#given }).run;
    // What would stop the pull request stops the turn-off first, while nothing has changed on GitHub.
    try {
      this.#proposals.preflightOff(this.#cwd);
      // The reads can end the receipt (its pull request closed): it must still be live.
      this.#proposals.prepare(this.#cwd, answer);
    } catch (error) { return this.#offFailed(json, answer, error, failures); }
    const removed = turnoff.removeRulesets(state.repository, this.#offRulesets, () => this.#later.beforeWrite());
    // GitHub Free has no rulesets on a private repository: there are none to remove.
    const bare = removed.removed?.length > 0;
    if (bare) this.#unprotected(state);
    const wrote = url => this.#yes(state).wrote([bare ? 'Toolkit\'s rulesets taken off' : null, url ? `the turn-off pull request ${url}` : null].filter(Boolean).join(', and '),
      [url ? CLOSE_IT : null, bare ? 'say toolkit governance, which offers to put the rulesets back' : null].filter(Boolean).join(', then '));
    if (!removed.ok && removed.reason !== 'plan-has-no-rulesets') {
      if (bare) wrote(null);
      return stop(`Toolkit's rulesets could not be removed (${removed.reason})`, 'check that this account administers the repository, then say toolkit governance off again');
    }
    this.#offPublished = null;
    const code = this.#turnOff(json, answer, failures);
    const published = this.#offPublished;
    if (code === 0 && published && state.repository_id) {
      new turnoff.TurnOffRecords({ registryOptions: this.#registryOptions }).set(state.repository_id, { stage: 'pr', pr: published.number, url: published.url });
      wrote(published.url);
      this.#turnOffNumber = Number.isSafeInteger(published.number) ? published.number : null;
    } else if (bare) wrote(null);
    return code;
  }

  // Toolkit's rulesets came off: with no turn-off pull request after that, the next run's card says so and offers to put
  // them back.
  #unprotected(state) {
    if (state.repository_id) new turnoff.TurnOffRecords({ registryOptions: this.#registryOptions }).set(state.repository_id, { stage: 'unprotected' });
  }

  // The summary's "turn off governance" and `off`: the turn-off card, noted for the owner's next reply.
  #askOff(state) {
    new turnoff.TurnOffRecords({ registryOptions: this.#registryOptions }).set(state.repository_id, { stage: 'asked' });
    const next = this.#offView(state, null);
    if (!next) return 0;
    this.#print(false, {}, [next.show()]);
    this.#nextView = next;
    return 0;
  }

  // `off`: the turn-off card where governance is on, step 1 of the setup where nothing is decided, one
  // line where it is already off; a turn-off already under way carries on (#view).
  async #offCommand(json) {
    const state = this.#state();
    const records = new turnoff.TurnOffRecords({ registryOptions: this.#registryOptions });
    if (state.repository_id && !records.get(state.repository_id)) {
      if (state.state === 'DISABLED') {
        this.#print(json, { state: state.state, writes: 0 }, [`Governance is already off for ${state.repository || 'this repository'}. Nothing changed.`]);
        return 0;
      }
      if (state.state === 'ENABLED') records.set(state.repository_id, { stage: 'asked' });
    }
    return this.#bank(json, null, null);
  }

  // The turn-off card or line for a turn-off under way here, or null. Reads where it stands: the card
  // asked; its pull request open, merged (this clone keeps its no, then the App card) or closed unmerged
  // (protection is off: put it back, or a new pull request); the App card, or its done line.
  #offView(state, app) {
    if (!state.repository_id) return null;
    const records = new turnoff.TurnOffRecords({ registryOptions: this.#registryOptions });
    const record = records.get(state.repository_id);
    if (!record) return null;
    const slug = state.repository || 'this repository';
    const card = (step, lines, before = []) => {
      const text = [...before, ...lines].join('\n');
      return { kind: 'off', step, lines, show: () => text, parts: [[`Turn off governance: ${step.title}`, lines]],
        reference: turnoff.stepReference(state.repository_id, step, lines), agents: governanceBank.agentsJourney(),
        plain: journey.pickOf(step), parse: reply => journey.parseStep(step, reply) };
    };
    const line = (lines, code = 0) => ({ kind: 'line', code, lines, agents: governanceBank.agentsAfterAnswer() });
    if (record.stage === 'asked') {
      if (state.state !== 'ENABLED') { records.forget(state.repository_id); return null; }
      return card(turnoff.STEPS.pr, turnoff.cardLines(turnoff.STEPS.pr, { slug }));
    }
    if (record.stage === 'unprotected') {
      if (state.state !== 'ENABLED') { records.forget(state.repository_id); return null; }
      return card(turnoff.STEPS.closed, turnoff.cardLines(turnoff.STEPS.closed, { slug }));
    }
    if (record.stage === 'pr') {
      let outcome = null;
      try { outcome = this.#pullOutcome ? this.#pullOutcome(state.repository, record.pr) : null; } catch { outcome = null; }
      const head = turnoff.heading(turnoff.STEPS.pr);
      if (outcome === 'open') return { ...line([head, turnoff.runningLine(record.url || `pull request #${record.pr}`)]), agents: governanceBank.agentsAfterTurnOff(record.pr) };
      if (outcome === 'closed') return card(turnoff.STEPS.closed, turnoff.cardLines(turnoff.STEPS.closed, { slug, url: record.url }));
      if (outcome !== 'merged') return line([head, journey.stoppedLine('GitHub could not be read just now, so the turn-off pull request was not checked', 'say toolkit governance off again in a moment')], 1);
      // Merged: read back only once the default branch reads off (no programme file, or an older disabled one).
      if (!state.merged?.fresh || !['R7', 'L1', 'M2'].includes(state.rule)) return line([head, journey.stoppedLine('the default branch does not read as off yet', 'say toolkit governance off again in a moment')], 1);
      try { governance.writeLocalNo(state.root || this.#cwd); } catch { /* asked once again next session; governance is off */ }
      records.set(state.repository_id, { stage: 'app' });
      return this.#offAppView(state, records, [head, turnoff.mergedLine(), ''], app, card, line);
    }
    return this.#offAppView(state, records, [], app, card, line);
  }

  // Step 2: the App card while its variable or secret is there, else its one done line.
  #offAppView(state, records, before, app, card, line) {
    const slug = state.repository || 'this repository';
    const head = turnoff.heading(turnoff.STEPS.app);
    const found = app || (state.repository ? governanceApp.presence(state.repository, this.#appRead()) : null);
    if (!found || found.variable === 'unverified' || found.secret === 'unverified') return line([...before, head, journey.stoppedLine('GitHub could not be read just now, so the App was not checked', 'say toolkit governance off again in a moment')], 1);
    if (found.variable === 'missing' && found.secret === 'missing') {
      records.forget(state.repository_id);
      return line([...before, head, `Done: no App on ${slug}.`]);
    }
    return card(turnoff.STEPS.app, turnoff.cardLines(turnoff.STEPS.app, { slug }), before);
  }

  // The owner's answer to a turn-off card.
  async #applyOff(view, state, chosen) {
    const records = new turnoff.TurnOffRecords({ registryOptions: this.#registryOptions });
    const key = view.step.key;
    if (key === 'off-pr') {
      if (chosen.value === 'keep') { records.forget(state.repository_id); this.#print(false, {}, ['Kept on. Nothing changed.']); return 0; }
      return this.#offPullRequest(state);
    }
    if (key === 'off-closed') {
      if (chosen.value === 'off') return this.#offPullRequest(state);
      // Keep on: the finish puts Toolkit's rulesets back, as it set them up.
      const lock = finishing.claim(this.#registryOptions, state.repository_id);
      if (!lock) { this.#print(false, {}, ['Another governance setup run is working here. Nothing was written.']); return 1; }
      let outcome;
      try { outcome = await this.#maintenance({ write: () => true }, null).finish(state.root || this.#cwd, { sweep: false }); } finally { lock.release(); }
      if (outcome.result !== 'done') {
        this.#print(false, {}, [journey.stoppedLine(`Toolkit's rulesets could not be put back (${outcome.reason || 'not finished'})`, 'say toolkit governance off again in a moment')]);
        return 2;
      }
      records.forget(state.repository_id);
      this.#print(false, {}, ['Done: Toolkit\'s rulesets are back on. Governance stays on.']);
      return 0;
    }
    if (chosen.value === 'keep') { records.forget(state.repository_id); this.#print(false, {}, ['Done: kept.']); return 0; }
    if (!this.#appRemover || !state.repository) { this.#print(false, {}, [journey.stoppedLine('GitHub cannot be written from here, so the App was not removed', 'say toolkit governance off where gh is signed in')]); return 2; }
    let removed;
    this.#later.beforeWrite();
    try { removed = this.#appRemover(state.repository); } catch { removed = { ok: false, reason: 'the App could not be removed' }; }
    if (!removed.ok) { this.#print(false, {}, [journey.stoppedLine(removed.reason || 'the App could not be removed', 'check that this account administers the repository, then say toolkit governance off again')]); return 2; }
    records.forget(state.repository_id);
    const url = removed.installation === 'removed' ? null : turnoff.installationsUrl(state.repository, governanceApp.ownerType(state.repository, this.#appRead()));
    this.#print(false, {}, [turnoff.removedAppLine(removed.installation, url, state.repository)]);
    return 0;
  }

  // The one route that turns governance off: the bank's Turn off, the owner's own terminal and a recorded no
  // (publish) each make the same one off pull request, say the same, and fail the same way: on stderr, or with the
  // bank's other lines on stdout.
  #turnOff(json, run, failures = this.#stderr) {
    try { return this.#publish(json, run); }
    catch (error) { return this.#offFailed(json, run, error, failures); }
  }

  // A turn-off that GitHub stopped. Only where GitHub could not be read or written is the same recorded no
  // published later as it is; an unexpected error keeps its name (main).
  #offFailed(json, run, error, failures) {
    if (!publishStopped(error)) throw error;
    const retry = !PROPOSAL_ERRORS[error.code];
    const lines = [publishError(error), ...(retry ? [`The owner's no stays pending for this run: once GitHub can be read, run ${CMD(`publish --run ${run}`)} to publish it.`] : [])];
    if (json) this.#print(true, { pending: retry, run, error: error.code }, lines);
    else failures.write(`${lines.join('\n')}\n`);
    return 2;
  }

  // Why an answer typed here would not be the owner's: a coding agent started this shell (the marker is
  // named), or null. Every terminal route that takes the owner's answer asks it first (#decide, #bank);
  // migrate's Enter reads only owner-terminal.cjs's own list, which has no mark of a Terminal panel tab
  // (agent-shell-markers.cjs says why an agent still cannot answer it there).
  #agentShell() {
    return ownerTerminal.refusal({ environment: this.#environment, tty: { stdin: true, stdout: true }, markers: AGENT_SHELL_MARKERS });
  }

  async #decide(command, json) {
    const before = this.#state();
    if (before.rule === 'R1' && command === 'enable') throw new GovernanceCliError('This folder is not inside a git repository, so GitHub governance is DISABLED automatically. Nothing was written.');
    if (['R1', 'R8', 'S1', 'R1s'].includes(before.rule)) {
      if (command === 'enable') throw new GovernanceCliError(before.rule === 'S1' ? 'This repository is an evidence store named by a programme binding, so governance cannot be enabled here.' : before.rule === 'R1s' ? 'This repository is a scratch clone, so governance cannot be enabled here.' : 'GitHub governance works only for github.com repositories. Nothing was written.');
      this.#print(json, { state: before.state, writes: 0 }, ['GitHub governance is off automatically here; there is nothing to decide.']);
      return 0;
    }
    if (!this.#interactive) throw new GovernanceCliError('No answer was recorded. Ask the owner in this chat; an agent cannot answer for them.');
    const refused = this.#agentShell();
    if (refused) throw new GovernanceCliError(`No answer was recorded: ${refused.stopped} Next: ${refused.next}`);
    // Yes in the owner's own terminal opens the full governance question bank there, the one route
    // that turns governance on.
    if (command === 'enable') return this.#bank(json, null, null);
    // No in the owner's own terminal is the answer itself, as the card's No is: no second Enter, and the
    // same off pull request through the same route (#turnOff).
    const heading = ownerTerminal.facts([['Turns off', 'repository governance, on every computer'], ['Applies', 'only after the owner merges the pull request']]);
    return this.#offUnless(json, this.#replies.words.mark(before.repository_id), () => this.#prepareOff({ json, failures: this.#stderr, heading }));
  }
}

// The merged binding (text and parsed) without its retired keys, in its own layout, so a switch pull
// request drops a carried key in the same diff and changes nothing else.
function withoutRetired(mergedText, parsed) {
  return { text: withoutRetiredKeysText(mergedText), binding: withoutRetiredKeys(parsed) };
}

// The merged binding text with only the switches changed, so the owner's diff shows only that: each
// existing value is replaced in place inside its own section, a member a section does not hold yet
// goes at the end of that (flat) section, and a section the binding lacks goes before the top-level
// closing brace, in its layout. `changes` is { section: { member: value } } (governance.autoMergeChanges).
// The result must parse to the merged binding plus the switches; anything else is rendered whole.
function switchText(mergedText, parsed, changes) {
  const text = String(mergedText).replace(/^\uFEFF/, '');
  const expected = governance.withSwitchChanges(parsed, changes);
  const edited = governance.switchChangesText(text, parsed, changes);
  let same = false;
  try { same = edited !== null && util.isDeepStrictEqual(JSON.parse(edited), expected); } catch { same = false; }
  return same ? edited : `${JSON.stringify(expected, null, 2)}\n`;
}

function isInteractiveTerminal() {
  return Boolean(process.stdin.isTTY && process.stderr.isTTY);
}

function terminalAsk(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stderr, terminal: true });
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}

if (require.main === module) {
  new ToolkitGovernanceCli().main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}

module.exports = Object.freeze({ ToolkitGovernanceCli, COMMANDS, BANK_SHOWN });
