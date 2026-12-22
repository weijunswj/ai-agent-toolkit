'use strict';

// Whether a review PASS at one head still holds at a later head of the same pull request, and what a
// short resolution review has to read when it does not quite (#1030, INT-TK421-1647 and -1649). It only
// reads GitHub (REST, through `gh api`) and prints:
//
//   node repo/scripts/toolkit-merge-resolution.cjs --from <PASS head> --to <head> [--repo <owner/name>] [--json]
//
// The answer is the programme's carry reader's (programme-owner-steps.cjs carryReader resolution), the one
// the merge train finder and the turn-end owed check judge a moved head by:
//   - CARRY: every commit since is a version-only bump, new words in its own changelog note or a main merge that is clean, generated-only or fixed
//     by hand to exactly both sides' changes, each at its own place; the PASS stands, no review;
//   - SHORT: the same, except that some files fixed by hand hold lines that differ from that; a short
//     resolution review checks only the lines listed, each run with its line number in the merge and the
//     line before and after it (brief and verdict carry the class line printed);
//   - FULL: anything else (a commit of its own, an edit outside the conflicts, a merge of a branch that is
//     not main, too many lines to list): a full delta review;
//   - UNKNOWN: a read failed or came back cut short, or a file named here is one it cannot judge: a full delta review.
// Exit 0 with an answer, 2 when the arguments or the repository cannot be read.

const { spawnSync } = require('node:child_process');
const { carryReader } = require('../../skills/github-program-reconciler/scripts/programme-owner-steps.cjs');

const SHA40 = /^[0-9a-f]{40}$/;
const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

// `gh api` as the carry reader's transport: { status, json }, status 0 for a read that failed.
function ghTransport(spawn = spawnSync) {
  return { request: (method, endpoint) => {
    const result = spawn('gh', ['api', '--method', method, endpoint], { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    if (result.error || result.status !== 0) return { status: /HTTP 404/.test(String(result.stderr || '')) ? 404 : 0, json: null };
    try { return { status: 200, json: JSON.parse(result.stdout) }; } catch { return { status: 0, json: null }; }
  } };
}

// The class line a short resolution review's brief and verdict carry (g2-verdict.cjs resolutionFrom).
const classLine = from => `Review class: merge-resolution from=${from}`;

// The files an UNKNOWN answer could not judge, as words for a reason line, or ''.
const unjudged = ({ cannot = [] }) => (cannot.length ? `: ${cannot.map(entry => `${entry.file} (${entry.why})`).join(', ')}` : '');

// The answer as text for the agent that asked.
function describe(answer, from, to) {
  const { verdict, files = [] } = answer;
  const [a, b] = [from.slice(0, 12), to.slice(0, 12)];
  if (verdict === 'CARRY') return `CARRY: the PASS at ${a} stands at ${b}: every commit since is a version bump, new words in its own changelog note or a main merge whose conflicts, if any, keep both sides' changes in place. No review.`;
  if (verdict === 'FULL') return `FULL: ${b} needs a full delta review from ${a}: a commit since is more than a version bump or a main merge whose conflict fixes alone differ, or the lines to check are too many for a short review.`;
  if (verdict === 'UNKNOWN') return `UNKNOWN: the commits from ${a} to ${b} could not be read in full${unjudged(answer)}. So ${b} needs a full delta review.`;
  const out = [`SHORT: ${b} needs a short resolution review of only these lines, \`-\` dropped and \`+\` added, shown between the lines around them (each keeps the pull request's intent on main and drops or loosens nothing main added). Brief and verdict both carry this line, the verdict in its header and nowhere else:`, classLine(from)];
  for (const entry of files) out.push('', `${entry.file} (merge ${entry.merge.slice(0, 12)}):`, ...entry.lines.map(line => `  ${line}`));
  return out.join('\n');
}

function repositoryOf(spawn) {
  const result = spawn('gh', ['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner'], { encoding: 'utf8', windowsHide: true });
  const name = String(result.stdout || '').trim();
  return result.error || result.status !== 0 || !REPOSITORY.test(name) ? null : name;
}

// { code, text, json }; `transport` and `spawn` only for tests.
function run(argv, { transport = null, spawn = spawnSync } = {}) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === '--json') { args.json = true; continue; }
    if (!['--from', '--to', '--repo'].includes(flag) || index + 1 >= argv.length) return { code: 2, text: `unknown or incomplete argument ${flag}. Usage: toolkit-merge-resolution.cjs --from <PASS head> --to <head> [--repo <owner/name>] [--json]` };
    args[flag.slice(2)] = argv[index += 1];
  }
  if (!SHA40.test(args.from || '') || !SHA40.test(args.to || '')) return { code: 2, text: '--from and --to each take a full 40-character lowercase commit SHA.' };
  const repository = args.repo ?? repositoryOf(spawn);
  if (!REPOSITORY.test(repository || '')) return { code: 2, text: args.repo ? `--repo ${args.repo} is not <owner>/<name>.` : 'could not read this folder\'s GitHub repository: pass --repo <owner>/<name>.' };
  const answer = carryReader({ repository, transport: transport || ghTransport(spawn) }).resolution(args.from, args.to);
  const json = { from: args.from, to: args.to, ...answer, ...(answer.verdict === 'SHORT' ? { class_line: classLine(args.from) } : {}) };
  return { code: 0, json, text: args.json ? JSON.stringify(json, null, 2) : describe(answer, args.from, args.to) };
}

if (require.main === module) {
  const result = run(process.argv.slice(2));
  (result.code === 0 ? process.stdout : process.stderr).write(`${result.text}\n`);
  process.exitCode = result.code;
}

module.exports = Object.freeze({ classLine, describe, ghTransport, run, unjudged });
