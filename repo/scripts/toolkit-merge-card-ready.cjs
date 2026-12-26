#!/usr/bin/env node
'use strict';

// Merge card readiness: whether the merge thread may post the owner's merge card now, and, after the
// tap, whether nothing on the pull request changed since. An owner tap is used up by one merge
// attempt. A body or title edit after the tap starts a required Validate run, GitHub refuses the
// merge while it runs, and the refused attempt spends the tap, so the owner has to tap again. This
// check puts every body fix before the card:
//
//   node repo/scripts/toolkit-merge-card-ready.cjs --repo <owner/name> --pr <n> --head <full SHA> [--body-sha <sha256>] [--json]
//
// It reads the pull request through `gh api` (REST), then:
//   - the head must still be --head and the pull request open;
//   - the body's UAT line must let it merge (toolkit-auto-merge-eligible.cjs's own reader, on the
//     body GitHub has now, with the merge scope read from local git, so fetch the head first). A
//     merge-rule scope is no reason to wait: that is what the card is for;
//   - the folder must be a clone of --repo whose merged programme binding is enabled: the required
//     checks come from that binding, so a clone of another repository, or a repository that is not
//     governed, cannot judge the card (exit 2; outside a governed repository read `gh pr checks` and ask);
//   - every required check the merged programme binding lists must read GREEN at that head, judged by
//     the reader every Toolkit merge path shares (required-checks.cjs: only a GitHub Actions run from
//     the check's own workflow file on the default branch can pass it, every workflow and event that
//     runs it must pass on its newest run, another app or a commit status can only fail or hold it,
//     and a list cut short is never green). A body or title
//     edit starts a new run on the same head, so an edit made after the last green run shows here as
//     a check still running. A binding that lists no required check is never ready;
//   - with --body-sha (the sha256 this check printed when the card was posted), the body must be
//     unchanged since. Run it again with that value just before merging on the tap.
//
// Exit 0: ready (post the card, or merge on the tap). Exit 1: wait, with every reason named. Exit 2:
// bad arguments; the folder is not a governed clone of --repo; or GitHub, git or the merged binding
// could not be read (a refused workflow-runs read names the Actions (read) permission the sign-in needs). It grants no merge authority: the tap, the
// merge hold and the repository's rules decide that. It loads Node's own modules, the eligibility
// check beside it and the shared check reader, and the governance state and protection readers on
// first use.

const crypto = require('node:crypto');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { askOf, eligibilityOf, uatVerdict } = require(path.join(__dirname, 'toolkit-auto-merge-eligible.cjs'));
const requiredChecks = require(path.join(__dirname, '..', '..', 'skills', 'github-program-reconciler', 'scripts', 'required-checks.cjs'));

const SHA = /^[0-9a-f]{40}$/;
const BODY_SHA = /^[0-9a-f]{64}$/;
const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const USAGE = 'Usage: node repo/scripts/toolkit-merge-card-ready.cjs --repo <owner/name> --pr <n> --head <full SHA> [--body-sha <sha256>] [--json]\n';

class ReadError extends Error {}
// This folder cannot judge the card: its repository is not governed, or is not --repo.
class NotApplicable extends Error {}

// One REST GET through `gh api`. A failed read keeps GitHub's status and message from gh's stderr on
// `error.answer` (never printed), so a rate limit is told from a refused read (required-checks.cjs).
function ghApi(route) {
  const result = spawnSync('gh', ['api', route], { encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  if (result.error || result.status !== 0) {
    const stderr = String(result.stderr || '').trim();
    throw Object.defineProperty(new ReadError(`GitHub could not be read for ${route.split('?')[0]}`), 'answer', { value: { status: Number(/HTTP (\d{3})/.exec(stderr)?.[1]) || null, message: stderr } });
  }
  try { return JSON.parse(result.stdout); } catch { throw new ReadError(`GitHub's answer for ${route.split('?')[0]} was not JSON`); }
}

// The folder's merged programme binding: its repository (which must match the folder's origin),
// required checks and each check's own workflow file at the default-branch commit the binding was read
// from (`producers`, null when git cannot read it here); null when the repository is not governed (no
// binding, a disabled one, or no github.com origin); throws when this computer cannot read it.
function mergedBinding(cwd) {
  const state = require(path.join(__dirname, 'toolkit-governance-state.cjs'));
  const read = state.mergedBindingRead(cwd);
  if (read.binding) {
    const root = state.findGitRoot(cwd);
    const producers = root ? require(path.join(__dirname, 'toolkit-governance-protection.cjs')).defaultBranchProducers(root, read.commit, read.binding.required_checks) : null;
    return { repository: read.binding.repository, required: read.binding.required_checks, producers };
  }
  if (['none', 'disabled', 'no-origin', 'other-host'].includes(read.status)) return null;
  throw new Error(`merged binding ${read.status}`);
}

const bodySha = body => crypto.createHash('sha256').update(String(body), 'utf8').digest('hex');

// Why each required check that is not green holds the card, one reason a check.
function checkReasons(read) {
  const reasons = [];
  if (read.reason === 'NO_REQUIRED_CHECKS') reasons.push('the merged programme binding lists no required check, so nothing shows this head passes CI: set the required checks (refresh governance), then run this check again');
  else if (read.reason === 'PRODUCERS_UNREADABLE') reasons.push('the default branch\'s workflow files could not be read here (git at the commit the merged binding was read from), so no check reads green: run toolkit-governance.cjs status online, then run this check again');
  else if (read.reason) reasons.push(`the checks at this head could not be read in full (${read.reason}): run this check again`);
  for (const name of read.failing) reasons.push(`${name} failed at this head: fix that first`);
  for (const name of read.pending) reasons.push(`${name} is still running at this head: a body, title or branch change starts a new run; wait for it to go green, then run this check again`);
  for (const name of read.missing) reasons.push(`${name} has no GitHub Actions run from its own workflow file on this head yet: wait for it to start and go green`);
  for (const name of read.unknown) reasons.push(`${name} has a run whose app, workflow or event cannot be read at this head: run this check again`);
  return reasons;
}

// The facts and every reason to wait. `github` answers a REST route with parsed JSON; `scope` reads
// the merge scope from git (null when the commits are not here); `binding` gives the folder's merged
// binding ({ repository, required, producers }, or null when the repository is not governed).
function check({ repository, number, head, expectedBodySha = null }, { github = ghApi, cwd = process.cwd(), scope = eligibilityOf, binding = mergedBinding } = {}) {
  let bound;
  try { bound = binding(cwd); } catch { throw new ReadError('the merged programme binding could not be read here: run toolkit-governance.cjs status online, then run the check again'); }
  if (!bound) throw new NotApplicable(`this folder's repository is not governed, so it has no required-check list to judge ${repository}#${number} by. Outside a governed repository, read \`gh pr checks ${number}\` and ask the merge question once the checks pass`);
  if (String(bound.repository).toLowerCase() !== repository.toLowerCase()) throw new NotApplicable(`--repo names ${repository}, but this folder is a clone of ${bound.repository}, and only its own binding lists its required checks. Run the check from a clone of ${repository}`);
  const names = bound.required;
  const pr = github(`repos/${repository}/pulls/${number}`);
  const reasons = [];
  if (pr?.state !== 'open' || pr?.merged) reasons.push(`the pull request is ${pr?.merged ? 'merged' : String(pr?.state || 'unknown')}, not open`);
  const liveHead = pr?.head?.sha;
  if (liveHead !== head) reasons.push(`the head moved to ${String(liveHead || 'unknown').slice(0, 12)}: review that head, then run this check for it`);
  const body = typeof pr?.body === 'string' ? pr.body : '';
  const sha = bodySha(body);
  if (expectedBodySha && sha !== expectedBodySha) reasons.push('the body changed since the card was posted: the tap is stale; withdraw that card, wait for the new Validate run to go green, run this check again, then post a fresh card');
  const uat = uatVerdict(body);
  if (!uat.mergeable) reasons.push(`the body's UAT line does not let it merge (${uat.problem || uat.state}): fix the line now, before any card, then wait for the new Validate run to go green and run this check again`);
  const base = pr?.base?.sha;
  const merge = SHA.test(base || '') ? scope(cwd, base, head) : null;
  if (!merge) throw new ReadError('the merge scope could not be read from git: fetch the pull request head and its base, then run the check again');
  let contexts;
  try { contexts = requiredChecks.readRest(github, repository, head); } catch (error) {
    if (error.code === requiredChecks.RUNS_REFUSED_CODE) throw new ReadError(error.message.replace(/\.$/, ''));
    throw error;
  }
  const read = requiredChecks.evaluate({ head, rollupOid: head, contexts: contexts.contexts, complete: contexts.complete, required: names, producers: bound.producers });
  reasons.push(...checkReasons(read));
  const checks = { state: read.state, required: names, failing: read.failing, pending: read.pending, missing: read.missing, unknown: read.unknown };
  // Under an always-ask list, what of it this pull request touches; the merge check adds what a train's members bring.
  return { ready: reasons.length === 0, head, body_sha: sha, uat: uat.state, merge_rules: !merge.eligible, ...(merge.ask ? { asked: askOf(merge, body).lines } : {}), checks, reasons };
}

function main(argv, { stdout = process.stdout, stderr = process.stderr, ...deps } = {}) {
  const value = name => { const at = argv.indexOf(name); return at >= 0 ? argv[at + 1] : undefined; };
  const repository = value('--repo');
  const number = Number(value('--pr'));
  const head = value('--head');
  const expectedBodySha = value('--body-sha') || null;
  if (!REPOSITORY.test(repository || '') || !Number.isSafeInteger(number) || number < 1 || !SHA.test(head || '')
    || (argv.includes('--body-sha') && !BODY_SHA.test(expectedBodySha || ''))) { stderr.write(USAGE); return 2; }
  let result;
  try { result = check({ repository, number, head, expectedBodySha }, deps); } catch (error) {
    if (error instanceof NotApplicable) { stderr.write(`Merge card check does not apply here: ${error.message}.\n`); return 2; }
    if (!(error instanceof ReadError)) throw error;
    stderr.write(`Merge card check could not finish: ${error.message}. Nothing is ready until it does.\n`);
    return 2;
  }
  const green = `every required check (${result.checks.required.join(', ')}) is green`;
  if (argv.includes('--json')) stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  else if (result.ready) {
    stdout.write(expectedBodySha
      ? `Ready to merge on the tap: head ${head} and the body are unchanged since the card, and ${green}.\n`
      : `Ready for the merge card: Merge ${repository}#${number} at ${head}? ${green[0].toUpperCase()}${green.slice(1)} and the UAT line is ${result.uat}.\n`
        + `Body sha256 ${result.body_sha}. From the card until it lands, edit nothing on this pull request (body, title or branch); just before merging on the tap, run this check again with --body-sha ${result.body_sha}.\n`);
    if (result.asked?.length) stdout.write(`Why you are asked: ${result.asked.join('; ')}.\n`);
  } else stdout.write(`Not ready for ${expectedBodySha ? 'the merge' : 'the merge card'}:\n${result.reasons.map(reason => `- ${reason}`).join('\n')}\n`);
  return result.ready ? 0 : 1;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = Object.freeze({ bodySha, check, main, NotApplicable, ReadError });
