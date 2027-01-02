#!/usr/bin/env node
'use strict';

// Merge retry: what to do when GitHub refuses a merge. A refusal that gives a reason is acted on, never
// tried again. A refusal with no reason is tried once more, at the same head, before the owner is asked:
// on 17 Dec 2026 GitHub refused a merge although every check had passed, the owner was sent to look, and
// their own click worked about 15 minutes later. This command only reads GitHub; it never merges. The
// caller runs the merge it names, through the merge hold like any other.
//
//   node repo/scripts/toolkit-merge-retry.cjs --pr <n> --head <full SHA> --refusal <file> [--repo <owner/name>] [--live <file>] [--json]
//
// --refusal is a file holding what the refused merge printed, as it was. The steps:
//   1. The words must read as GitHub's own answer to a merge. Anything else (Toolkit's merge hold, another
//      hook, the app's permission check, the person saying no, a command that never reached GitHub) is
//      never tried again.
//   2. Words that name a reason (REASONS) are that reason.
//   3. It reads the pull request and its checks at the head: merged, closed, a draft, a moved head, a
//      conflict, behind its base, an approval GitHub waits for, or a check that failed, runs or never ran
//      is the reason.
//   4. With no reason anywhere it waits five minutes and reads both again.
//   5. Still no reason: it names the same merge command, once for each head (kept for a day with the merge
//      approvals). The approval the refused merge used counts once more for that head (the merge hold's
//      MergeApprovals.tryAgain). A second refusal goes to the owner, with GitHub's words.
// A read that fails or runs out of time decides nothing: it says so, and the same command is run again. A
// second such run in a row for the same head goes to the owner with GitHub's words (kept with the approvals).
//
// --live reads GitHub facts from a JSON file instead of `gh`, read again on each read:
//   { "<pr>": { "state": "OPEN", "isDraft": false, "headRefOid": "<sha>", "baseRefName": "main",
//               "mergeable": "MERGEABLE", "mergeStateStatus": "CLEAN", "reviewDecision": "" },
//     "checks": { "<sha>": [ <check run> ] }, "workflow_runs": { "<sha>": [ <workflow run> ] }, "statuses": { "<sha>": [ <status> ] } }
// (check runs, workflow runs and statuses as toolkit-merge-train-finder.cjs reads them).
//
// Exit 0: run the merge it names, once. Exit 1: do not merge; it says why and what comes next. Exit 2:
// nothing was decided (a failed read or bad arguments): fix what it names and run it again.

const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const governance = require('./toolkit-governance-state.cjs');
const finder = require('./toolkit-merge-train-finder.cjs');
const { judge } = require('./toolkit-landed-check.cjs');
const { LandingCommands } = require('./toolkit-landing-commands.cjs');

const SHA = /^[0-9a-f]{40}$/;
const SLUG = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*)\/[A-Za-z0-9._-]+$/;
const WAIT_MS = 5 * 60 * 1000;
// One read of GitHub. Reads take a second or two; a computer at full load starts `gh` tens of seconds late.
const READ_MS = 3 * 60 * 1000;
const MAX_WORDS = 64 * 1024;
const PULL_FIELDS = 'state,isDraft,headRefOid,baseRefName,mergeable,mergeStateStatus,reviewDecision';

// Who refused. GITHUB: gh's and the API's own forms of a merge GitHub answered no to. OTHERS: words only
// Toolkit's hooks, another hook or the app write, which stand over GITHUB, since a refusal may quote the command.
const GITHUB = /\(mergePullRequest\)|\bpull request (?:\S*#\d+ )?is not mergeable\b|\bHTTP [45]\d\d\b[^\n]*\bgithub\.com\/|\/pulls\/\d+\/merge: [45]\d\d\b/i;
const OTHERS = /\bToolkit: |\bmerge (?:hold|card|guard)\b|\bhook (?:error|denied|blocked|refused)|\b(?:Pre|Post)ToolUse\b|\bpermission\b[^\n]*\b(?:denied|declined|rejected|not granted)\b|\bauto[- ]mode\b|\buser (?:doesn't|does not|rejected|declined|denied)\b/i;
// What bringing the base into a passed pull request takes (#1030 row 113): its head moves, and nobody said that this can
// cost a review. The finder judges whether the PASS carries, as it does for the landing.
const updateStep = (base, pr) => `bring ${base} into it and wait for its checks. That moves its head, so a delta review follows unless the merge train's find says its PASS carries (${new LandingCommands().train('find', `--pr ${pr}`)}); gh pr update-branch ${pr} makes a plain merge, and its --rebase makes new commits that no PASS carries over. For a merge train run its catchup instead (${new LandingCommands().train('catchup', '--manifest <its manifest> --branch <its branch>')}) and push it`;
// A reason in GitHub's words, and what comes next for it (a function takes the pull request's number).
const REASONS = Object.freeze([
  [/\bstatus checks?\b|\bchecks? (?:\S+ ){0,4}(?:fail|expected|pending|in progress|not (?:passed|completed))/i, 'a check', 'get that check green first'],
  [/\bconflict|\bcannot be cleanly created\b/i, 'a conflict', 'resolve it on the branch'],
  [/\bhead (?:branch|ref|sha|commit) (?:was|has been) (?:modified|changed|updated)\b|\bhead sha\b|\bexpected head\b/i, 'a moved head', 'the new head needs its own review and checks, and the owner\'s approval of it'],
  [/\bapproving review|\bapproval\b|\breviews? (?:is |are )?required\b|\brequires? review\b|\bchanges (?:were )?requested\b|\bcode owner/i, 'a missing approval', 'get that approval first'],
  [/\bnot up[- ]to[- ]date\b|\bout[- ]of[- ]date\b|\bbehind the base\b/i, 'a branch behind its base', pr => updateStep('the base', pr)],
  [/\bdraft\b/i, 'a draft', 'mark it ready first'],
  [/\bconversations?\b/i, 'an unresolved conversation', 'resolve it first'],
  [/\bmerge queue\b/i, 'a merge queue', 'this repository lands through GitHub\'s merge queue'],
  [/^(?![^]*\brate limit)[^]*(?:\bHTTP 40[13]\b|: 40[13]\b)|\bmust have admin\b|\bnot accessible by\b|\bdoes not have (?:the correct )?permission/i, 'the sign-in\'s rights', 'the signed-in GitHub account may not make this merge'],
]);

class MergeRetryError extends Error {
  constructor(message) { super(message); this.code = 2; }
}

// `gh` with a time limit, so a read that never answers is a failed read and not a wait for ever.
function boundedSpawn(program, args, { limitMs = READ_MS, ...options } = {}) {
  const result = spawnSync(program, args, { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024, ...options, timeout: limitMs });
  if (result.error?.code === 'ETIMEDOUT') throw new Error(`the read ran out of time after ${limitMs / 60000} minutes`);
  return result;
}

class GitHubReader {
  constructor(repository, { spawn = boundedSpawn } = {}) { this.repository = repository; this.spawn = spawn; }
  pull(number) {
    const result = this.spawn('gh', ['pr', 'view', String(number), '--repo', this.repository, '--json', PULL_FIELDS]);
    if (result.error || result.status !== 0) throw new Error(result.error ? result.error.message : (result.stderr || '').trim() || 'gh pr view failed');
    return JSON.parse(result.stdout);
  }
  checks(sha) { return finder.readCommitChecks(this.repository, sha, this.spawn); }
}

// The same facts from a --live file, read again on each call so a test can move them between the two reads.
class LiveReader {
  constructor(file) { this.file = file; }
  #facts() { return JSON.parse(fs.readFileSync(this.file, 'utf8')); }
  pull(number) {
    const entry = this.#facts()[String(number)];
    if (!entry) throw new Error(`--live has no entry for #${number}`);
    return entry;
  }
  checks(sha) { return finder.liveChecks(this.#facts(), sha); }
}

// One line of GitHub's words, short enough for a message to the owner.
const oneLine = words => words.replace(/\s+/g, ' ').trim().slice(0, 500);

// What the words alone say: { github } whether GitHub wrote them, with { reason, next } where they name one.
function readWords(words, pr) {
  // A repository's own name or address is no reason (owner/draft-tool#12).
  const plain = words.replace(/https?:\/\/\S+|\S*#\d+/g, ' ');
  if (OTHERS.test(plain) || !GITHUB.test(words)) return { github: false };
  const named = REASONS.find(([pattern]) => pattern.test(plain));
  return { github: true, reason: named ? named[1] : null, next: named ? (typeof named[2] === 'function' ? named[2](pr) : named[2]) : null };
}

// Reads a refused merge and decides whether it is tried once more. The reader (GitHubReader or LiveReader),
// the approvals store, the clock and the sleep are passed in, so a test runs the wait without waiting.
class MergeRetry {
  constructor({ reader, approvals, repository, required = [], producers = null, now = () => Date.now(), sleep = ms => new Promise(done => setTimeout(done, ms)) }) {
    Object.assign(this, { reader, approvals, repository, required, producers, now, sleep });
  }

  // A read that gives no answer decides nothing once; a second in a row for the same head goes to the owner, so a
  // computer whose reads keep failing never loops the retry with the owner unaware (MergeApprovals.unreadBefore).
  async run({ pr, head, words }) {
    const result = await this.#decide({ pr, head, words });
    const unread = result.state === 'unread';
    if (!this.approvals.unreadBefore(this.repository, pr, head, unread) || !unread) return result;
    return this.#owner(pr, head, `"${oneLine(words)}"`, result, { twice: true });
  }

  async #decide({ pr, head, words }) {
    const said = readWords(words, pr);
    const quote = `"${oneLine(words)}"`;
    if (!said.github) return this.#stop('not-github', `these words do not read as GitHub refusing the merge, so it is not tried again: ${quote}. A refusal by Toolkit's merge hold, another hook or the app is never retried this way: do what it says`);
    if (said.reason) return this.#stop('named', `GitHub named the reason for refusing #${pr}, ${said.reason}, so it is not tried again as it is: ${said.next}. GitHub said: ${quote}`);
    const tried = this.approvals.triedAgain(this.repository, pr, head);
    const first = this.#reason(pr, head);
    // The owner is told either way once the retry is used: a failed read never keeps that from them.
    if (tried && (!first || first.state === 'unread')) return this.#owner(pr, head, quote, first);
    if (first) return first;
    await this.sleep(WAIT_MS);
    const second = this.#reason(pr, head, { settled: true });
    if (second) return second;
    const { noted, approval } = this.approvals.tryAgain(this.repository, pr, head);
    if (!noted) return this.#owner(pr, head, quote, null);
    return this.#result('retry', 0, `GitHub gave no reason for refusing #${pr}, and ${WAIT_MS / 60000} minutes later it is still open at ${head.slice(0, 12)} with no failing check, conflict or missing approval. Run exactly this once more, alone, in this repository's folder: ${LandingCommands.merge(pr, head)}${approval ? ' (the approval the refused merge used counts once more, for this head only)' : ''}. If GitHub refuses it again, save its new words and run this command again: it gives what to tell the owner`);
  }

  // Why #pr cannot merge at `head` as GitHub has it now, as a finished result, or null. `settled`: GitHub has had
  // the wait to work out whether it conflicts, so not knowing yet is a read that gave no answer.
  #reason(pr, head, { settled = false } = {}) {
    const named = (state, text) => this.#stop(state, `#${pr} ${text}`);
    let pull;
    let checks;
    try {
      pull = this.reader.pull(pr);
      if (!SHA.test(String(pull?.headRefOid || '')) || !['OPEN', 'CLOSED', 'MERGED'].includes(pull.state)) throw new Error('GitHub\'s answer names no state or head');
      if (pull.state === 'MERGED') return named('merged', 'has merged after all: carry on with the steps after its merge, starting with the landed check');
      if (pull.state === 'CLOSED') return named('closed', 'is closed, so it is not tried again');
      if (pull.headRefOid !== head) return named('moved', `is at ${pull.headRefOid.slice(0, 12)} now, not ${head.slice(0, 12)}, so it is not tried again: the new head needs its own review and checks, and the owner's approval of it`);
      checks = judge(this.reader.checks(head), this.required, { now: this.now(), producers: this.producers });
    } catch (error) {
      return this.#unread(pr, error.message);
    }
    const state = String(pull.mergeStateStatus || '').toUpperCase();
    const mergeable = String(pull.mergeable || '').toUpperCase();
    const review = String(pull.reviewDecision || '').toUpperCase();
    if (pull.isDraft || state === 'DRAFT') return named('named', 'is a draft: mark it ready first');
    if (mergeable === 'CONFLICTING' || state === 'DIRTY') return named('named', `conflicts with ${pull.baseRefName}: resolve it on the branch`);
    if (state === 'BEHIND') return named('named', `is behind ${pull.baseRefName}: ${updateStep(pull.baseRefName, pr)}`);
    if (review === 'REVIEW_REQUIRED' || review === 'CHANGES_REQUESTED') return named('named', `waits for ${review === 'REVIEW_REQUIRED' ? 'an approving review' : 'a reviewer who asked for changes'} on GitHub: get that approval first`);
    if (checks.failed.length) return named('named', `has a failed check at ${head.slice(0, 12)} (${checks.failed.join(', ')}): fix it first`);
    if (checks.running.length) return named('named', `has a check still running at ${head.slice(0, 12)} (${checks.running.join(', ')}): merge once it passes`);
    if (checks.not_run.length) return named('named', `has a required check with no run at ${head.slice(0, 12)} (${checks.not_run.join(', ')}): get it to run first`);
    if (checks.unread.length) return this.#unread(pr, `no result could be read for ${checks.unread.join(', ')}${this.producers instanceof Map ? '' : ': the default branch\'s workflow files could not be read here, so run toolkit-governance.cjs status online first'}`);
    if (settled && mergeable !== 'MERGEABLE') return this.#unread(pr, 'GitHub has not worked out yet whether it conflicts');
    return null;
  }

  #owner(pr, head, quote, unread, { twice = false } = {}) {
    const why = twice ? `#${pr} at ${head.slice(0, 12)} could not be read twice in a row (${oneLine(unread.why)}), so the merge is not tried again from here` : `GitHub refused #${pr} at ${head.slice(0, 12)} again after the one retry, so it is not tried a third time`;
    return this.#stop('owner', `${why}. Tell the owner now, with GitHub's own words: ${quote}.${unread ? ' Say too that the pull request could not be read just now, so its state is not known.' : ' Nothing on the pull request explains it.'} The owner decides what happens next`);
  }

  #unread(pr, why) { return { ...this.#result('unread', 2, `#${pr} could not be read in full (${oneLine(why)}), so nothing was decided: run this command again before any merge (a second read like this goes to the owner)`), why }; }

  #stop(state, summary) { return this.#result(state, 1, summary); }

  #result(state, exit, summary) { return { ok: exit === 0, state, exit, summary }; }
}

function parseArgs(argv) {
  const options = { json: false };
  const takes = new Set(['--pr', '--head', '--refusal', '--repo', '--live']);
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--json') { options.json = true; continue; }
    if (!takes.has(arg) || index + 1 >= argv.length) throw new MergeRetryError(`unknown or incomplete argument: ${arg}`);
    options[arg.slice(2)] = argv[++index];
  }
  if (!/^[1-9]\d*$/.test(String(options.pr || ''))) throw new MergeRetryError('--pr must be the pull request number');
  options.pr = Number(options.pr);
  options.head = String(options.head || '').toLowerCase();
  if (!SHA.test(options.head)) throw new MergeRetryError('--head must be the full 40-character commit the refused merge named');
  if (!options.refusal) throw new MergeRetryError('--refusal must be a file holding what the refused merge printed');
  if (options.repo !== undefined && !SLUG.test(options.repo)) throw new MergeRetryError('--repo must be owner/name');
  return options;
}

function wordsOf(file) {
  let words;
  try { words = fs.readFileSync(file, 'utf8').slice(0, MAX_WORDS); } catch (error) { throw new MergeRetryError(`the --refusal file could not be read (${error.code || error.message}): save what the refused merge printed to a file and name it`); }
  if (!words.trim()) throw new MergeRetryError('the --refusal file is empty: save what the refused merge printed to it, as it was');
  return words;
}

// `registryOptions` is only for tests (an isolated Toolkit user-state folder); `clock` lets a test run the
// wait without waiting, and `reader` one that is not a file.
async function run(argv, cwd = process.cwd(), { registryOptions = {}, clock = {}, reader } = {}) {
  const options = parseArgs(argv);
  const repository = options.repo || governance.remoteSlug(governance.readIdentity(cwd).remote);
  if (!repository) throw new MergeRetryError('this folder has no github.com repository: pass --repo owner/name');
  const words = wordsOf(options.refusal);
  const required = governance.mergedBinding(cwd, registryOptions)?.required_checks || [];
  const producers = required.length ? require('./toolkit-governance-protection.cjs').mergedProducers(cwd, required, registryOptions) : null;
  const { MergeApprovals } = require('./toolkit-merge-hold.cjs');
  return new MergeRetry({
    reader: reader || (options.live ? new LiveReader(options.live) : new GitHubReader(repository)),
    approvals: new MergeApprovals({ registryOptions }),
    repository, required: [...required], producers, ...clock,
  }).run({ pr: options.pr, head: options.head, words });
}

if (require.main === module) {
  const json = process.argv.includes('--json');
  run(process.argv.slice(2)).then(result => {
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : `${result.summary}\n`);
    process.exitCode = result.exit;
  }, error => {
    if (json) process.stdout.write(`${JSON.stringify({ ok: false, error: error.message }, null, 2)}\n`);
    else process.stderr.write(`${error.message}\n`);
    process.exitCode = 2;
  });
}

module.exports = { GitHubReader, boundedSpawn, run };
