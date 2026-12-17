'use strict';

// Whether a governed repository's open Toolkit refresh pull request may land now under its task
// auto-merge switch: `toolkit-cloud-workflows.cjs --repo <dir> --land-refresh`. The controller runs it
// at a turn end or session start that sees the refresh pull request open; the cloud sweep never does.
// It never merges, pushes or writes to GitHub: like the merge train's `land`, it names the pull
// request, its head and the exact merge command, and the controller runs that command, which the merge
// hold checks again (the copy proof included). After the merge the controller posts the line it
// gives, once.
//
// The route, in the order checked (the closure matrix its tests hold, toolkit-copies-carry.test.cjs):
//   none      nothing to land: not governed (the Toolkit's own repository is judged like any other), or
//             no open refresh pull request;
//   hold      try again at a later turn: the merged binding was not read in the last 24 hours, or a
//             GitHub read, the repository's owner, the pull request's head or the named Toolkit
//             commit cannot be read here;
//   owner     the owner's typed merge, with the reason: task auto-merge is off, the repository's
//             TOOLKIT_REF (or its organization's, shared with it) pins it to one Toolkit commit, or the copy proof fails (a byte differs, a
//             path a refresh does not write, a Toolkit commit not on main, the owner's settings);
//   wait      a required check is still running: land at a later turn, nothing to ask;
//   attention a required check failed or has no GitHub Actions run from its own workflow file: the
//             controller finds out why (a copy
//             that breaks CI needs a person) and tells the owner only if it cannot route it;
//   land      every condition holds: run `gh pr merge N --merge --match-head-commit <full head>` from
//             the repository's folder, then post its owner line (the notice).
// The checks are judged by the reader every merge path shares (required-checks.cjs): only a GitHub
// Actions run from the check's own workflow file on the default branch can pass it, every workflow and
// event that runs it must pass on its newest run, and skipped or neutral never passes. A check list cut
// short, a run it cannot place or default-branch workflows git cannot read here holds.
// The owner's `hold N` and "no other merge running" stay the controller's to check (gate rules, Task
// auto-merge); a G2 verdict is not needed, since the copy proof stands in for it (a scripted carry).
//
// Exit codes: 0 land, 1 any other route (one line says why), 2 bad arguments.

const path = require('node:path');
const { spawnSync } = require('node:child_process');

const requiredChecks = require('../../skills/github-program-reconciler/scripts/required-checks.cjs');

const SHA = /^[0-9a-f]{40}$/;

function fetchBranches(root, branches) {
  const result = spawnSync('git', ['fetch', '--quiet', '--no-tags', 'origin', ...branches.map(branch => `+refs/heads/${branch}:refs/remotes/origin/${branch}`)], { cwd: root, encoding: 'utf8', windowsHide: true, shell: false, timeout: 120000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  return !result.error && result.status === 0;
}

class RefreshLanding {
  #root;
  #github;
  #registryOptions;
  #proof;
  #fetchBranches;
  #refresh;

  // `github(endpoint, { missing })` reads GitHub with the person's own login; `registryOptions` say
  // where this computer's governance reads are (the repository's state, its task auto-merge answer and
  // its merged binding's required checks); `proof(root)` gives a copy proof (toolkit-copies-proof.cjs);
  // `fetch` (called with the root and branch names) fetches origin's branches into their remote-tracking refs.
  constructor({ root, registryOptions = {}, github = null, proof = null, fetch = fetchBranches }) {
    this.#root = root;
    this.#registryOptions = registryOptions;
    this.#refresh = require('./toolkit-cloud-workflows-refresh.cjs');
    this.#github = github || this.#refresh.ghApi;
    const state = require('./toolkit-governance-state.cjs');
    // The proof stores a receipt when it proves, so the merge hold agrees on the same head without rendering again.
    this.#proof = proof || (target => new (require('./toolkit-copies-proof.cjs').RefreshProof)({ root: target, receipts: new (require('./toolkit-copies-receipt.cjs').ProofReceipts)({ registryOptions }), governance: folder => state.governanceState(folder, registryOptions) }));
    this.#fetchBranches = fetch;
  }

  // { route, line, pr?, head?, merge?, owner_line? }. With an open refresh pull request, `owner_line` is
  // the bold line that ends the controller's message to the owner (the controller principles' Plain owner
  // posts): which pull request, what it brings and what happens next; for `land`, to post after the merge.
  decide() {
    const done = (route, line, extra = {}) => ({ route, line, ...extra });
    const workflows = require('./toolkit-cloud-workflows.cjs');
    let state;
    const reads = require('./toolkit-governance-state.cjs');
    try { state = reads.governanceState(this.#root, this.#registryOptions); } catch { state = null; }
    if (!state || state.state === 'UNAVAILABLE') return done('hold', 'Governance could not be checked here; try again at a later turn.');
    if (state.state !== 'ENABLED') return done('none', 'This repository is not governed, so it carries no Toolkit copies to land.');
    if (state.governed_effects_hold || state.notes?.includes('could-not-check-governance')) return done('hold', 'The merged programme binding was not read in the last 24 hours; run toolkit-governance.cjs status online, then try again.');
    const repository = state.repository;
    const branch = state.merged?.default_branch;
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(String(repository || '')) || !/^[A-Za-z0-9_][A-Za-z0-9._/-]{0,199}$/.test(String(branch || ''))) return done('hold', 'The repository or its default branch could not be read here; run toolkit-governance.cjs status online, then try again.');
    let open, pin, read;
    try {
      open = (this.#github(`repos/${repository}/pulls?state=open&head=${encodeURIComponent(`${repository.split('/')[0]}:${this.#refresh.BRANCH}`)}&per_page=10`) || [])
        .filter(pr => pr.head?.ref === this.#refresh.BRANCH && pr.base?.ref === branch && pr.head?.repo?.full_name?.toLowerCase() === repository.toLowerCase());
    } catch { return done('hold', 'GitHub could not be read; try again at a later turn.'); }
    if (!open.length) return done('none', `${repository} has no open Toolkit refresh pull request.`);
    const pr = open[0];
    const head = pr.head?.sha;
    if (!SHA.test(String(head || ''))) return done('hold', `Pull request #${pr.number}'s head could not be read; try again at a later turn.`);
    const facts = { pr: pr.number, head };
    const said = (route, line, next, extra = {}) => done(route, line, { ...facts, ...extra, owner_line: `**Toolkit refresh pull request ${repository}#${pr.number}: brings its Toolkit copies${extra.files ? ` (${extra.files.join(', ')})` : ''} up to Toolkit main; ${next}.**` });
    const later = 'the controller checks it again at a later turn';
    const answer = reads.taskAutoMerge(this.#root, this.#registryOptions);
    if (answer?.auto_merge !== 'after-gates' || answer?.fresh !== true) return said('owner', `Task auto-merge is off for ${repository}, so refresh pull request #${pr.number} waits for the owner's typed merge.`, 'it needs your merge, since task auto-merge is off here');
    try { pin = this.#github(`repos/${repository}/actions/variables/TOOLKIT_REF`, { missing: true }); } catch { return said('hold', 'The repository\'s TOOLKIT_REF variable could not be read; try again at a later turn.', later); }
    if (pin) return said('owner', `${repository} holds its Toolkit copies on one Toolkit commit (its TOOLKIT_REF variable is set), so refresh pull request #${pr.number} waits for the owner's typed merge.`, 'it needs your merge, since a TOOLKIT_REF variable holds this repository on one Toolkit commit');
    // The copies' `vars.TOOLKIT_REF` also reads an organization's variable shared with the repository
    // (they name no environment, so no environment variable applies). A user's repository has none, and
    // GitHub refuses that read there, so it is read for an organization's repository only.
    const ownerType = pr.head?.repo?.owner?.type;
    if (ownerType !== 'User' && ownerType !== 'Organization') return said('hold', `Who owns ${repository} could not be read; try again at a later turn.`, later);
    if (ownerType === 'Organization') {
      const shared = this.#organizationPin(repository);
      if (shared === null) return said('hold', 'The organization variables shared with the repository could not be read in full; try again at a later turn.', later);
      if (shared) return said('owner', `${repository} holds its Toolkit copies on one Toolkit commit (its organization's TOOLKIT_REF variable is shared with it), so refresh pull request #${pr.number} waits for the owner's typed merge.`, 'it needs your merge, since a TOOLKIT_REF variable holds this repository on one Toolkit commit');
    }
    if (!this.#fetchBranches(this.#root, [branch, this.#refresh.BRANCH])) return said('hold', `The pull request's head and ${branch} could not be fetched here; try again at a later turn.`, later);
    const base = spawnSync('git', ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}^{commit}`], { cwd: this.#root, encoding: 'utf8', windowsHide: true }).stdout?.trim();
    if (!SHA.test(String(base || ''))) return said('hold', `${branch} could not be read here after the fetch; try again at a later turn.`, later);
    const proof = this.#proof(this.#root).prove(base, head);
    if (!proof.proved) return said(proof.hold ? 'hold' : 'owner', `Refresh pull request #${pr.number} is not proved, so it ${proof.hold ? 'waits for a later turn' : 'waits for the owner\'s typed merge'}: ${proof.reason}.`, proof.hold ? later : 'it needs your merge, since not every file is proved to be Toolkit\'s own render');
    const required = this.#requiredChecks();
    if (!required) return said('hold', 'The merged binding\'s required checks could not be read here; try again at a later turn.', later, { files: proof.files });
    // With no required check listed, nothing shows the copies pass this repository's CI.
    if (!required.length) return said('attention', `Refresh pull request #${pr.number}: the merged binding lists no required check, so nothing shows the copies pass this repository's CI. Controller: set the required checks (refresh governance) or run its merge, which the merge hold asks the owner about.`, 'no required check shows it passes this repository\'s CI, so the controller sets them or asks for your merge', { files: proof.files });
    try {
      // Every page of check runs and workflow runs (a busy head holds more than one page of 100), up to ten.
      const checks = requiredChecks.readRest(this.#github, repository, head);
      // Each required check passes only from its own workflow file on the default branch (required-checks.cjs).
      const producers = require('./toolkit-governance-protection.cjs').mergedProducers(this.#root, required, this.#registryOptions);
      read = requiredChecks.evaluate({ head, rollupOid: head, required, contexts: checks.contexts, complete: checks.complete, producers });
    } catch (error) {
      // A refused workflow-runs read is the gh sign-in's missing permission: say so, since every later turn holds alike.
      const why = error.code === requiredChecks.RUNS_REFUSED_CODE ? ` ${requiredChecks.RUNS_REFUSED}` : '';
      return said('hold', `The pull request's checks could not be read;${why} try again at a later turn.`, later, { files: proof.files });
    }
    if (read.reason === 'PRODUCERS_UNREADABLE') return said('hold', `The default branch's workflow files could not be read here (git at the commit the merged binding was read from), so no check at ${head.slice(0, 7)} reads green; run toolkit-governance.cjs status online, then try again.`, later, { files: proof.files });
    if (read.reason) return said('hold', `The pull request's checks at ${head.slice(0, 7)} could not be read in full; try again at a later turn.`, later, { files: proof.files });
    const failed = [...read.failing, ...read.missing].sort();
    if (failed.length) return said('attention', `Refresh pull request #${pr.number}: ${failed.map(name => `${name} ${read.missing.includes(name) ? 'has no GitHub Actions run from its own workflow file' : 'failed'}`).join(', ')} at ${head.slice(0, 7)}. Controller: find out why (gh pr checks ${pr.number}); a Toolkit copy that breaks this repository's CI needs a person, so tell the owner only if you cannot route it.`, `${failed.join(', ')} ${failed.length === 1 ? 'is' : 'are'} not green, so the controller is finding out why`, { files: proof.files });
    const running = read.pending;
    if (running.length) return said('wait', `Refresh pull request #${pr.number} is proved; ${running.join(', ')} ${running.length === 1 ? 'is' : 'are'} still running at ${head.slice(0, 7)}. Land it at a later turn once green; nothing to ask.`, `it lands on its own once ${running.join(', ')} ${running.length === 1 ? 'is' : 'are'} green, with a notice after`, { files: proof.files });
    if (read.state !== 'GREEN') return said('hold', `Refresh pull request #${pr.number}: ${read.unknown.join(', ')} could not be placed at ${head.slice(0, 7)} (a run whose app, workflow or event is unreadable); try again at a later turn.`, later, { files: proof.files });
    const merge = `gh pr merge ${pr.number} --merge --match-head-commit ${head}`;
    const short = proof.commit.slice(0, 7);
    return done('land', `Refresh pull request #${pr.number} is proved (every file is Toolkit commit ${short}'s render, on Toolkit main) and green at ${head.slice(0, 7)}. Unless the owner said hold ${pr.number} or another merge is running here, run from this repository's folder: ${merge}`, {
      ...facts, merge, commit: proof.commit, files: proof.files, repository,
      owner_line: `**Landed ${repository}#${pr.number}: its Toolkit copies (${proof.files.join(', ')}) now match Toolkit main at ${short}, under this repository's task auto-merge. To undo it, revert that merge in a pull request; to hold this repository on one Toolkit commit, set its TOOLKIT_REF variable; to stop automatic landings, merge an Off switch (refresh governance).**`,
    });
  }

  // Whether an organization variable named TOOLKIT_REF is shared with `repository`: true, false, or null
  // when a page cannot be read or there are more pages than it reads (30 variables to a page).
  #organizationPin(repository) {
    try {
      for (let page = 1; page <= 10; page += 1) {
        const read = this.#github(`repos/${repository}/actions/organization-variables?per_page=30&page=${page}`) || {};
        const variables = Array.isArray(read.variables) ? read.variables : null;
        if (!variables) return null;
        if (variables.some(variable => String(variable?.name || '').toUpperCase() === 'TOOLKIT_REF')) return true;
        if (variables.length < 30) return false;
      }
    } catch { return null; }
    return null;
  }

  #requiredChecks() {
    try { return require('./toolkit-governance-state.cjs').mergedBinding(this.#root, this.#registryOptions)?.required_checks || null; } catch { return null; }
  }
}

// The one fallback for `land` (#827, owner option A): the merge hold tells Claude Code "allow" for the
// exact merge it checked, but if the app still refuses it before the hold answers (its auto mode), the
// owner's tap on Toolkit's merge card for that head approves it. The card's exact input comes from the
// merge hold, so the tap counts there.
function cardFallback(result) {
  const card = require('./toolkit-merge-hold.cjs').mergeCard(result.repository, result.pr, result.head);
  return `In Claude Code, if the app refuses that merge before Toolkit's merge hold answers, call AskUserQuestion once with exactly this input (Toolkit's merge card), then run the same merge after Toolkit says the tap was recorded; ask nothing else: ${JSON.stringify(card)}`;
}

// GitHub's own refusal with no reason is tried once more before the owner hears of it (LandingCommands.refused).
function refusedStep(result) {
  const { LandingCommands } = require('./toolkit-landing-commands.cjs');
  const step = new LandingCommands().refused(result.pr, result.head);
  return `${step[0].toUpperCase()}${step.slice(1)}.`;
}

// Runs the decision for `--land-refresh`: { code, line, result }.
function landRefresh({ repo, ...dependencies }) {
  const result = new RefreshLanding({ root: path.resolve(repo), ...dependencies }).decide();
  const label = result.route === 'land' ? 'After the merge, end your message to the owner with this line, on its own' : 'End your message to the owner with this line, on its own';
  const lines = [result.line, ...(result.route === 'land' ? [cardFallback(result), refusedStep(result)] : []), ...(result.owner_line ? [`${label}: ${result.owner_line}`] : [])];
  return { code: result.route === 'land' ? 0 : 1, line: lines.join('\n'), result };
}

module.exports = Object.freeze({ RefreshLanding, landRefresh });
