#!/usr/bin/env node
'use strict';

// Merge train: lands several reviewed pull requests with one version bump and one CI run.
// Each member boards at the exact head its review passed, as its own merge commit, so its
// commits and review stay its own. The train adds nothing else except one bump commit at the end,
// made by the repository's bump command, and `verify` proves that before CI and again before the
// merge. A member that does not merge cleanly is ejected, never hand-fixed, unless every conflicted file
// is one the train rebuilds (toolkit-merge-train-regen.cjs: README's contract marker lines, the
// published-surface baseline, playbook-history.json, repo/CONTROLLER.md's page hashes): then build and join
// rebuild them on the combined tree, commit the boarding merge with a Train-Regenerated trailer and record
// them under the member's "regenerated" (catchup its merge of main, under "catchups"), and verify and the
// fresh build replay that same rebuild. The script never
// merges or pushes, and writes to GitHub only to close the train pull request a rebuild replaced
// (close-replaced): `land` only checks, then names the train pull request and the
// exact head the merging agent may merge, by the repository's normal merge route.
//
//   node repo/scripts/toolkit-merge-train.cjs find   --out <file> [--pr <n,n,...>] [--next-train] [--live <file>] [--json]   (toolkit-merge-train-finder.cjs)
//   node repo/scripts/toolkit-merge-train.cjs build  --manifest <file> --branch <name> [--major] [--main <ref>] [--onto <ref> | --separate <reason>] [--replaces <train PR>] [--live <file>] [--out <file>] [--json]
//   node repo/scripts/toolkit-merge-train.cjs join   --manifest <train manifest> --add <find's manifest> [--main <ref>] [--out <file>] [--json]
//   node repo/scripts/toolkit-merge-train.cjs catchup --manifest <file> --branch <train branch> [--main <ref>] [--out <file>] [--json]
//   node repo/scripts/toolkit-merge-train.cjs verify --manifest <file> --head <ref> [--main <ref>] [--json]
//   node repo/scripts/toolkit-merge-train.cjs body   --manifest <file> [--json]
//   node repo/scripts/toolkit-merge-train.cjs split  --manifest <file> --out-prefix <path> [--json]
//   node repo/scripts/toolkit-merge-train.cjs eject  --manifest <file> --branch <train branch> --pr <member PR> --reason <text> [--main <ref>] [--out <file>] [--json]
//   node repo/scripts/toolkit-merge-train.cjs land   --manifest <file> --pr <train PR> --head <sha> [--main <ref>] [--live <file>] [--json]
//   node repo/scripts/toolkit-merge-train.cjs close-replaced --manifest <new train's manifest> --pr <new train PR> [--main <ref>] [--json]   (toolkit-merge-train-replace.cjs)
//   node repo/scripts/toolkit-merge-train.cjs load   [--json]
//
// load only reads: the open-PR cap's load (INT-TK421-1643), the very read `programme.cjs assign` refuses a
// new G1 build from (programme.cjs buildLoadOf, landing-route.cjs loadReport). It prints one line,
// `Open task work: <n> of 9 (...); new builds wait (...)` or `...; new builds may start`, then any ready PRs
// with the task each holds (only its own task's next build), and each with its `find --pr <n>` step; --json gives { ok, governance, count, cap, prs, builds,
// skipped, ready, held, wait, line, steps }. Where Toolkit's GitHub governance is off there is no cap: it says
// so (governance "off", wait false). A read that fails exits 2. find prints the same line as `load:`
// under its own result (with --live, only when the caller brings the programme read too); a load that
// could not be read there is named, and find goes on, since assign still refuses on its own read.
//
// The manifest (JSON) lists the members in the order they board:
//   { "repository": "owner/name",
//     "bump_command": "node repo/scripts/bump-version.cjs --next {level} --base {base}",   (optional)
//     "members": [ { "pr": 12, "head": "<40-hex SHA the review passed>", "g2": "<report link>",
//                    "tier": "LIGHT|NORMAL|RISKY",
//                    "uat": "UAT: NOT_REQUIRED (...)", "links": ["Closes #34"],
//                    "rows": ["Rows #34: 2, 3 (part)"]   (optional: the member's Rows lines for the tasks it links, which find copies),
//                    "agent_uat": "Agent UAT: PASSED (<evidence>)"   (an OWNER_TEST_NEEDED member's own line, which find copies from its body),
//                    "owner_ok": "<link to the owner's merge OK, typed or a merge card tap; RISKY members only>",
//                    "pack_changes": ["<row id>: <why>", ...]   (optional: the member's own "Pack changes" lines),
//                    "regenerated": ["README.md", ...]   (written by build and join: generated files its boarding rebuilt) } ],
//     "major": true,   (written by build --major: the owner chose a major release)
//     "onto": { "pr": 40, "branch": "<train branch>", "head": "<40-hex train head>" },   (optional: written by find, or by build for a train stacked by --onto)
//     "replaces": { "pr": 40, "branch": "<old train branch>", "head": "<40-hex>" },   (written by build --replaces, for close-replaced)
//     "carried": [ { <a member entry>, "by": <the member whose head holds it> } ],   (written by build and join)
//     "catchups": [ { "commit": "<merge of main>", "regenerated": ["README.md", ...] } ] }   (written by catchup: generated files it rebuilt)
// A carried pull request boards inside another member's head instead of by a merge of its own; GitHub
// marks it merged with the train, so it counts like a member in the tier, body lines and
// land's live checks, and leaves the train only by a rebuild (eject refuses it and its carrier).
// build and join take at most nine pull requests, carried ones included (landing-route.cjs TRAIN_CAP); body copies every member's pack_changes under one "## Pack changes".
// With an owner-test member, body writes one `Agent UAT: PASSED (#n: <evidence>; ...)` line naming each
// such member's own evidence, and refuses (exit 1) when one has no agent_uat, never claiming a pass.
// With no bump_command, a repository holding repo/scripts/bump-version.cjs uses the line above and
// any other repository takes no bump commit; "none" turns the bump off. The command runs without a
// shell, with {level} as the release level and {base} as the main commit. The level is never asked of a
// member: it is read from the changelog notes in the tree being bumped (toolkit-version-at-merge.cjs
// levelAt: an "### Added" section makes it minor, other notes patch, no notes no bump), or major where the
// owner chose that at the build. A repository with no bump command boards trains with nothing extra.
//
// build makes the train in a temporary worktree of its own and removes it after, so the checkout it is
// run from stays on its own branch with its files as they are; it refuses a --branch checked out in any
// worktree, that checkout included. It resets --branch to --onto (default
// --main, default origin/main), merges each member head, ejects one that conflicts, is already on
// main or on the train it stacks on, then runs the bump command and commits the result. A listed pull
// request whose head a boarded member's head holds (one that boarded earlier, or a later one that
// carries a member ejected for a conflict) boards as carried by the first such member. Before it
// builds, build reads the open pull requests (gh api, or --live in find's format); after boarding it refuses,
// leaving --branch as it was, while one it does not list, based on the default branch GitHub names, has its head inside a boarded or carried head and
// not on the train base (a stowaway GitHub would mark merged; an ejected candidate's is not), naming it and the find line with it added, or, for a rebuild of an open train (and at
// land), the step that boards it: find for it alone, add the entry it writes to the train's manifest,
// rebuild; an unreadable list refuses too. A pushed train branch only moves forward (a rebuild is no
// fast-forward, and a force push is refused), so build refuses a --branch an open train pull request
// is on, naming the rebuild on a new branch (<branch>-r2, -r3, ...) with --replaces <that train PR>:
// that build counts the replaced train (and trains stacked on it) as its own, keeps the manifest's
// "separate" reason, and names the steps that push the new branch, open its pull request and close the
// one it replaces (close-replaced, which closes nothing else). --onto another train's head combines new
// members while that train waits on CI: such a stacked train takes no bump and cannot land until
// the earlier train has merged. Trains stack by default: build takes the manifest's "onto" (find
// writes it while a train pull request is open) as --onto, at the exact head find saw, and prints the
// pull request base and the retarget line; a train stacked by --onto records the open train at that head as its "onto". A build on main reads the open train pull requests first
// (gh api, or --live in find's format) and refuses while any is open, other than the train it replaces
// and trains stacked on it, naming the train to stack onto; --separate "<reason>" builds on main
// beside it on purpose and records the reason in the manifest. Then catchup --branch <the stacked train's branch>, in a temporary
// worktree of its own like join, merges main in as one merge commit (no rebuild and no force-push), adds
// the one bump and moves the branch forward (a train with its bump on already takes a newer main the same way,
// its old bump reverted first: toolkit-merge-train-catchup.cjs); a main that does
// not merge cleanly is refused, never hand-fixed, unless every conflicted file is one the train rebuilds. A stacked train that ejected a member (its head is
// a recorded eject revert) still catches up; catchup drops the manifest's "stacked" and "onto". catchup
// refuses, leaving the train as it was, when the result would not equal a fresh build (below). --out writes the boarded manifest, with the
// ejected members and their reasons under "ejected", for catchup, verify, body and land.
//
// join adds the pull requests find wrote with "join" to that open train, without rewriting its branch, so
// the train keeps its branch and pull request and its CI runs again: in a temporary worktree at the
// train's head it reverts the train's bump (when it ends in one), merges each joiner at its reviewed
// head, then bumps once at the level of the notes on board, and moves the branch there (forward only, so the
// push needs no force). The bump revert is recorded under "rebumps", which verify accepts. A joiner that
// conflicts with the train outside the files it rebuilds is dropped and boards no train for now: every later train carries this one's
// content, so once this train lands its builder merges main into the joiner's branch and resolves the
// conflict there, and it boards the next train once find says the resolution carries or is reviewed
// (CONFLICT_PATH); when none joins, the train is left as it was. A joiner another joiner's head
// holds is carried, as in build, and is no failed boarding; one already on main is dropped. It refuses
// a joiner inside a member that boarded before the join (it names
// the step that boards it in a rebuild), or inside a member ejected after boarding (rebuild without that
// member), and, as build does, an open pull request a joiner holds that neither manifest lists (a row
// ejected before boarding is judged by its live head, as at land);
// a train that does not verify; a branch checked out in any worktree; a branch here that is not at the
// head find saw; and a result that would not equal a fresh build of every member on main. A stacked train
// (not caught up yet) is verified and compared from its onto head instead, as build made it, which must be
// on main or inside that open train's head; a stacked manifest with no onto refuses, naming catchup, as does an onto naming the train being joined.
// A train counts as stacked when its manifest says so (build's --out) or records an onto the train holds and
// has not caught up past (find's manifest, which a build with no --out leaves); join then writes "stacked".
// eject takes a boarded member off a train that is already pushed, without rewriting its history,
// so the train keeps its branch and pull request. In a temporary worktree of its own at --branch's head
// (refused while that branch is checked out anywhere), it adds revert commits on top: when the train ends in its bump, first a revert of that bump, then a revert
// of the member's boarding merge (`git revert -m 1`), then a fresh bump at the level of
// the notes left. A stacked train has no bump and is judged from the train below, as join judges it. It moves the member to "ejected" with its boarding merge and every revert it made, and
// writes the manifest back (or to --out). Only a result that holds moves the branch forward. It refuses, leaving the branch as it was, when a later
// member is built on the ejected one (its head holds the ejected head; verify refuses that too) or
// when a revert does not apply cleanly (a later member changes the same lines), or when the result
// would not equal a fresh build (below): the revert would also undo content main holds. The ejected pull
// request stays open: its commits are in the train, so GitHub would mark it merged if the train
// landed with its head at any commit the train holds; land refuses that until its branch moves on or
// it closes. It rejoins only a later train, after its branch merges main and reverts the eject
// revert, with a fresh review: each boarding revert carries Train-Eject-Head and Train-Eject-PR
// trailers, and build ejects (verify refuses) that same pull request while it holds the ejected head
// without a commit reverting that eject revert, and any other pull request that holds the ejected head
// without the eject revert itself (one built on the ejected branch would land without the change it
// was built on) while main's tree does not hold that change again; a branch made from main after the
// landing holds both, so it boards. A member that
// holds a listed pull request refused this way is ejected too. eject refuses a member that carries
// another, and a carried pull request: it leaves only with its carrier, by a rebuild.
//
// verify walks the train's first-parent commits after main (after its onto head for a stacked train, as join
// judges it; the result's stacked_on names that train, which it refuses until catchup) and refuses anything that is not a
// member merge or a main catch-up merge whose tree equals Git's own clean merge, or a last bump
// commit whose tree equals a fresh run of the bump command. A merge recorded with "regenerated" is
// accepted instead only when Git cannot merge it cleanly and a replay of its rebuild in a scratch tree
// rebuilds the same files to the same tree. Every member must board exactly once.
// A train that holds changelog notes must end in the bump that folds them. Each carried pull request's head must be inside its
// carrier's head; no member or carried pull request may already be on main; and no pull request build
// ejected without boarding may be inside a member's head (rebuild, so it boards as carried).
// It also accepts exactly the reverts recorded under "ejected": each must equal Git's own revert of
// an earlier train commit (an ejected member's boarding merge, or a bump that a later bump replaced),
// and every recorded revert must be there. Each bump is checked at the level of the notes it folded.
// Landing equivalence: whenever main is inside the train, the train's tree must equal a fresh build
// of its current members on main (each reviewed head merged in manifest order, then one bump unless
// the train is stacked). A revert keeps removing its content through later merges, so content that
// reached main by another route (the member landing alone, a pull request built on it, an identical
// change) would be deleted on landing; the check compares results, so no route needs listing. A
// difference, or a member that does not merge cleanly onto main, refuses: rebuild the train on main.
// The guarantee is for a merge onto the main it checked: land requires that main inside the train,
// and governance's up-to-date check (P6, toolkit-governance-protection.cjs) makes GitHub refuse the
// merge once main has moved, since a commit the train holds reaching main moves the merge base and
// lets an eject revert delete it.
// verify also reads every commit message the train carries to main: a closing word (close, fix, resolve and
// their forms, across a line break too) on a task no landing member's Closes, Fixes or Resolves line names
// refuses, naming the commit, its pull request, the lines and the step that works: a rebuild without that
// member, or its plain Closes line (ClosingWords). join refuses such a joiner, and eject such a member (its
// commits would stay); another member still ejects, and eject then names the rebuild in place of the push.
// It also lists every file two or more members change ("overlap") and the review the train needs:
// none when there is no overlap, else a delta review of the shared files.
// Trains run only where governance is ENABLED and the merged binding's merge train switch
// (`task_prs.merge_train`, no key meaning on) is on: find, build, catchup and land refuse otherwise, so
// each ready pull request merges alone. They refuse too while the governance setup is not complete
// (toolkit-governance-ready.cjs). verify, body, split and eject still check or unwind a train.
// land refuses a stacked train (naming catchup) or one not based on the default branch (stowaways count only pull requests based there), refuses while main's required checks are still running at main's head
// (the train takes joiners until they finish, then lands; a required check with no run there yet counts
// as running for ten minutes after main's head was committed; --live's "main_checks", "main_workflow_runs"
// and "main_statuses" list those (as find reads them) and "main_committed_at" that time, none listed and
// no time meaning none running), re-runs verify, requires main to be inside the train (else main moved:
// rebuild), every member's pull request open at its boarded head, the train pull request at --head, called ready to merge
// by GitHub too (readMergeState: it may require a check the binding does not list), with
// every required check the merged binding lists GREEN there (required-checks.cjs, the reader every
// merge path shares, each check passing only from its own workflow file at the commit the merged
// binding was read from; --live's "checks", "workflow_runs" and "statuses" for that SHA), and an owner OK
// for every RISKY member (where one is missing, `next` gives the exact next step). It re-reads each member's live body: a UAT line the auto-merge check calls
// missing or invalid refuses, and so does a manifest line weaker than the live one (the manifest says
// NOT_REQUIRED or PASSED while the body says OWNER_TEST_NEEDED), so a stale or hand-built manifest
// never drops an owner test; a stricter manifest line only keeps a test owed. An owner-test member also
// needs its agent_uat in the manifest and its Agent UAT: PASSED (<evidence>) line still in its live body
// (read as agentUatVerdict reads it), or land refuses. A closing word in a member's or the train's own
// live title or body on a task no member closes refuses too, as in verify's commit messages. Each carried pull request is checked as a
// member is, and an open pull request the train holds but does not list refuses, as at build, also
// one inside a member ejected after boarding, whose commits stay in the train under the eject revert,
// and one listed as ejected before boarding whose live head moved inside a member (the open list is
// read again, from --live's "pulls" when given). Then it names the pull
// request and head to merge, with its route: `auto` when
// the repository's task auto-merge switch is on, the train's scope and UAT line pass
// toolkit-auto-merge-eligible.cjs at the train head, no member is RISKY and the merge hold's own check of the
// pull request (toolkit-standing-merge.cjs) finds nothing that waits; else `owner` (a merge
// card), with the reasons. --live reads those pull request facts from a JSON file
// ({"<number>": {"state": "OPEN", "head": "<sha>", "body": "<live body>", "base": "<branch>", "title": "<title, optional>"}}, with "default_branch", "pulls" and "merge_states" in find's format) instead of `gh api`
// (REST); a member entry with no body is refused, never read as NOT_REQUIRED. A ready land says the
// merge step plainly (merge_step). Route owner, where the merge guard asks: the agent runs the named
// merge after giving its external effects, and the guard refuses it and shows its card (with task
// auto-merge on too for RISKY work, toolkit-train-owner.cjs); with no guard known to run, the agent asks
// first and runs it on the yes. The owner is never sent to click Merge on GitHub unless the guard cannot
// record the answer. It also
// lists the steps after the merge (merge_step itself starts the landed check, toolkit-landed-check.cjs: one
// background wait on main's push checks at the landed commit, a red main reported that turn): the closing stories for the train and each member, the sessions to
// archive (keeping those whose owner test is owed) and, for each worktree at the train or a member
// head, the `git worktree remove` and `git branch -d` lines (worktrees a host made are left to it).
//
// Exit 0: done or ready. Exit 1: refused, with every reason. Exit 2: bad arguments or unreadable input.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const governance = require('./toolkit-governance-state.cjs');
const autoMerge = require('./toolkit-auto-merge-eligible.cjs');
const { AskList, OwnerAsk } = require('../../skills/github-program-reconciler/scripts/owner-ask.cjs');
const finder = require('./toolkit-merge-train-finder.cjs');
const requiredChecks = require('../../skills/github-program-reconciler/scripts/required-checks.cjs');
const protection = require('./toolkit-governance-protection.cjs');
const closure = require('../../skills/github-program-reconciler/scripts/issue-closure.cjs');
const { ClosingWords, joinWithout, rebuildWithout } = require('./toolkit-merge-train-closing.cjs');
const residue = require('./workspace-residue-report.cjs');
const regen = require('./toolkit-merge-train-regen.cjs');
const { levelAt } = require('./toolkit-version-at-merge.cjs');
const { parseRowsLine } = require('../../skills/github-program-reconciler/scripts/programme-rows.cjs');

const SHA = /^[0-9a-f]{40}$/;
const TIERS = Object.freeze(['LIGHT', 'NORMAL', 'RISKY']);
const TOOLKIT_BUMP = 'node repo/scripts/bump-version.cjs --next {level} --base {base}';
const UAT_LINE = /^UAT: (NOT_REQUIRED|OWNER_TEST_NEEDED|PASSED)\b/;
const LINK_LINE = /^(Closes|Fixes|Resolves|Refs) #\d+$/;
// Trailer on each boarding revert eject makes: the head it ejected, so later trains can tell a
// rejoining member that has not restored its ejected change.
const EJECT_TRAILER = 'Train-Eject-Head';
const EJECT_PR_TRAILER = 'Train-Eject-PR';
// A train holds at most this many members; the next ready PRs board the next train (landing-route.cjs).
const { LandingCommands } = require('./toolkit-landing-commands.cjs'); // its steps' commands, by installed path
const commands = new LandingCommands();
// The steps the train prints, and why build or join leaves a pull request off.
const { CATCH_UP, CATCH_UP_FIRST, CONFLICT, CONFLICT_PATH, INSIDE, JOIN_CONFLICT, NO_AGENT_UAT, ON_MAIN, ON_STACKED, UNLISTED_BELOW, ejectedNext, mergeStateLine, rebuildLine, rebuildOf, rebuildStep, REBUILD_ON_MAIN, replaceSteps, stackSteps, standsOnReplaced, offBase, ownerOkStep } = require('./toolkit-merge-train-steps.cjs');
const stack = new (require('./toolkit-merge-train-stack.cjs').TrainStack)({ git, isAncestor, openTrains: finder.openTrains, fail: message => { throw new TrainError(message, 1); }, steps: require('./toolkit-merge-train-steps.cjs') });
const { TrainCatchup } = require('./toolkit-merge-train-catchup.cjs');
const { PullRequestCalls, TrainReplacement } = require('./toolkit-merge-train-replace.cjs');
const moveTrain = require('./toolkit-merge-train-move.cjs').trainMover(git);
const MAX_MEMBERS = require('../../skills/github-program-reconciler/scripts/landing-route.cjs').TRAIN_CAP;
const COMMANDS = Object.freeze(['find', 'build', 'join', 'catchup', 'verify', 'body', 'split', 'land', 'eject', 'close-replaced', 'load']);
// The commands that start, grow or land a train; the others only check or unwind one.
const SWITCHED = Object.freeze(['find', 'build', 'join', 'catchup', 'land', 'close-replaced']);

class TrainError extends Error {
  constructor(message, code = 2) { super(message); this.code = code; }
}

function git(cwd, args, { allowFail = false } = {}) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.error) throw new TrainError(`git could not run: ${result.error.message}`);
  if (result.status !== 0 && !allowFail) throw new TrainError(`git ${args.join(' ')} failed: ${(result.stderr || result.stdout).trim()}`);
  return { status: result.status, stdout: (result.stdout || '').trim(), stderr: (result.stderr || '').trim() };
}

const { plainRef } = finder; // a branch or ref name with no option, path or range trick in it

function safeRef(ref, name) {
  const problem = finder.refProblem(ref);
  if (problem) throw new TrainError(`${name} is not a plain ref: ${JSON.stringify(ref)} ${problem}`);
  return ref;
}

function resolve(cwd, ref, name) {
  const out = git(cwd, ['rev-parse', '--verify', '--quiet', `${safeRef(ref, name)}^{commit}`], { allowFail: true });
  if (out.status !== 0 || !SHA.test(out.stdout)) throw new TrainError(`${name} ${ref} is not a commit here; fetch it first`);
  return out.stdout;
}

function isAncestor(cwd, older, newer) {
  return git(cwd, ['merge-base', '--is-ancestor', older, newer], { allowFail: true }).status === 0;
}

// Git's own merge of two commits, without touching the work tree or index: the tree, or null on a conflict.
function cleanMergeTree(cwd, first, second) {
  const out = git(cwd, ['merge-tree', '--write-tree', '--no-messages', first, second], { allowFail: true });
  if (out.status !== 0) return null;
  const tree = out.stdout.split('\n')[0].trim();
  return SHA.test(tree) ? tree : null;
}

function readManifest(file) {
  let value;
  try {
    value = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
  } catch (error) {
    throw new TrainError(`manifest ${file} is not readable JSON: ${error.message}`);
  }
  return checkManifest(value);
}

function checkManifest(value) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.members) || value.members.length === 0) {
    throw new TrainError('the manifest needs a non-empty "members" list');
  }
  if (value.repository !== undefined && !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value.repository)) {
    throw new TrainError(`"repository" must be owner/name, found ${JSON.stringify(value.repository)}`);
  }
  if (value.bump_command !== undefined && (typeof value.bump_command !== 'string' || !value.bump_command.trim())) {
    throw new TrainError('"bump_command" must be a command line or "none"');
  }
  const seenPr = new Set();
  const seenHead = new Set();
  const checkEntry = (member, kind) => {
    const where = `${kind} ${JSON.stringify(member && member.pr)}`;
    if (!member || !Number.isInteger(member.pr) || member.pr <= 0) throw new TrainError(`${where}: "pr" must be a pull request number`);
    if (seenPr.has(member.pr)) throw new TrainError(`${where} is listed twice`);
    seenPr.add(member.pr);
    if (!SHA.test(member.head || '')) throw new TrainError(`${where}: "head" must be the full 40-character SHA its review passed`);
    if (seenHead.has(member.head)) throw new TrainError(`${where} shares its head with another member`);
    seenHead.add(member.head);
    if (typeof member.g2 !== 'string' || !member.g2.trim()) throw new TrainError(`${where}: "g2" must name its review PASS at that head`);
    if (!TIERS.includes(member.tier)) throw new TrainError(`${where}: "tier" must be ${TIERS.join(', ')}`);
    if (typeof member.uat !== 'string' || !UAT_LINE.test(member.uat.trim()) || member.uat.includes('\n')) {
      throw new TrainError(`${where}: "uat" must be its one UAT: line`);
    }
    if (member.agent_uat !== undefined && (typeof member.agent_uat !== 'string' || /[\r\n]/.test(member.agent_uat) || !autoMerge.agentUatVerdict(member.agent_uat).passed)) {
      throw new TrainError(`${where}: "agent_uat" must be its one Agent UAT: PASSED (<evidence>) line`);
    }
    if (member.links !== undefined && (!Array.isArray(member.links) || !member.links.every(line => typeof line === 'string' && LINK_LINE.test(line.trim())))) {
      throw new TrainError(`${where}: "links" lines must each be "Closes #n", "Fixes #n", "Resolves #n" or "Refs #n"`);
    }
    if (member.rows !== undefined) {
      const linked = new Set((member.links || []).map(line => Number(/#(\d+)/.exec(line)[1])));
      const tasks = new Set();
      const readable = line => {
        const parsed = typeof line === 'string' && !/[\r\n]/.test(line) ? parseRowsLine(line.trim()) : null;
        if (!parsed || parsed.task === null || !linked.has(parsed.task) || tasks.has(parsed.task)) return false;
        return tasks.add(parsed.task);
      };
      if (!Array.isArray(member.rows) || !member.rows.every(readable)) throw new TrainError(`${where}: "rows" must be the member's own Rows lines, one "Rows #<task>: ..." line for each task it links`);
    }
    if (member.pack_changes !== undefined && (!Array.isArray(member.pack_changes) || !member.pack_changes.every(line => typeof line === 'string' && line.trim() && !line.includes('\n')))) {
      throw new TrainError(`${where}: "pack_changes" must be the member's own "Pack changes" lines, one string each`);
    }
    if (member.owner_ok !== undefined && (typeof member.owner_ok !== 'string' || !member.owner_ok.trim())) {
      throw new TrainError(`${where}: "owner_ok" must link the owner's merge OK (typed, or a merge card tap)`);
    }
    checkRegenerated(member, where);
  };
  for (const member of value.members) checkEntry(member, 'member');
  const memberPrs = new Set(value.members.map(member => member.pr));
  // "carried" lists pull requests that board inside a member's head rather than by a merge of their own
  // (build writes them): each a full member entry plus "by", the member whose head holds it.
  if (value.carried !== undefined) {
    if (!Array.isArray(value.carried)) throw new TrainError('"carried" must be a list');
    for (const entry of value.carried) {
      checkEntry(entry, 'carried');
      if (!memberPrs.has(entry.by)) throw new TrainError(`carried ${entry.pr}: "by" must be the member whose head holds it`);
    }
  }
  for (const flag of ['stacked', 'major']) {
    if (value[flag] !== undefined && typeof value[flag] !== 'boolean') throw new TrainError(`"${flag}" must be true or false`);
  }
  for (const [key, what] of [['onto', 'the open train to stack onto'], ['replaces', 'the open train this one replaces']]) {
    const named = value[key];
    if (named !== undefined && (!named || !Number.isInteger(named.pr) || named.pr <= 0 || !SHA.test(named.head || '') || !plainRef(named.branch))) {
      throw new TrainError(`"${key}" must name ${what}: { "pr": <number>, "branch": "<plain ref>", "head": "<full SHA>" }`);
    }
  }
  if (value.separate !== undefined && (typeof value.separate !== 'string' || !value.separate.trim() || value.separate.includes('\n'))) {
    throw new TrainError('"separate" must be the one-line reason the train was built beside an open train');
  }
  if (value.join !== undefined) {
    const join = value.join;
    if (!join || !Number.isInteger(join.pr) || join.pr <= 0 || !SHA.test(join.head || '') || !plainRef(join.branch)) {
      throw new TrainError('"join" must name the open train to join: { "pr": <number>, "branch": "<plain ref>", "head": "<full SHA>" }');
    }
    if (value.onto !== undefined) throw new TrainError('a manifest either joins a train ("join") or starts one behind it ("onto"), not both');
  }
  checkEjected(value, memberPrs, new Set((value.carried || []).map(entry => entry.pr)));
  checkRebumps(value);
  checkCatchups(value);
  return value;
}

// "regenerated" (written by build and join on a boarded member, and kept by eject) lists the Toolkit-generated
// files its boarding merge rebuilt (toolkit-merge-train-regen.cjs), each from that module's fixed list.
function checkRegenerated(entry, where) {
  const problem = entry.regenerated === undefined ? null : regen.regeneratedProblem(entry.regenerated);
  if (problem) throw new TrainError(`${where}: ${problem}`);
}

// "catchups" (written by catchup) lists its merges of main that rebuilt such files, each with those files.
function checkCatchups(value) {
  if (value.catchups === undefined) return;
  if (!Array.isArray(value.catchups)) throw new TrainError('"catchups" must be a list');
  for (const entry of value.catchups) {
    if (!SHA.test(entry?.commit || '')) throw new TrainError('each "catchups" entry needs its merge "commit" as a full SHA');
    const problem = regen.regeneratedProblem(entry.regenerated);
    if (problem) throw new TrainError(`catch-up ${entry.commit.slice(0, 12)}: ${problem}`);
  }
}

// The pull requests the train lands: its members, then those carried inside a member's head.
const landing = manifest => [...manifest.members, ...(manifest.carried || [])];
// `entries` (members or ejected entries) with the pull requests carried by each.
const withCarried = (manifest, entries) => {
  const by = new Set(entries.map(entry => entry.pr));
  return [...entries, ...(manifest.carried || []).filter(entry => by.has(entry.by))];
};

// "rebumps" lists the bump reverts join made ([{ "commit", "of" }], full SHAs): to take a joiner after
// its bump, a train reverts that bump and bumps again once the joiner is on board.
function checkRebumps(value) {
  if (value.rebumps === undefined) return;
  if (!Array.isArray(value.rebumps)) throw new TrainError('"rebumps" must be a list');
  const seen = new Set();
  for (const revert of value.rebumps) {
    if (!revert || !SHA.test(revert.commit || '') || !SHA.test(revert.of || '')) throw new TrainError('each "rebumps" entry needs "commit" and "of" as full SHAs');
    if (seen.has(revert.commit) || seen.has(`of:${revert.of}`)) throw new TrainError(`rebump ${revert.commit.slice(0, 12)} is recorded twice`);
    seen.add(revert.commit);
    seen.add(`of:${revert.of}`);
  }
}

// Every revert the manifest records, as { commit, of, entry }: eject's (entry is the ejected member)
// and join's bump reverts (entry null).
function recordedReverts(manifest) {
  return [
    ...boardedThenEjected(manifest).flatMap(entry => entry.reverts.map(revert => ({ ...revert, entry }))),
    ...(manifest.rebumps || []).map(revert => ({ ...revert, entry: null })),
  ];
}

// "ejected" lists members that left the train: by build (no "merge") or by eject after boarding
// ("merge" is its boarding merge commit, "reverts" every revert commit eject added for it).
function checkEjected(value, memberPrs, carriedPrs) {
  if (value.ejected === undefined) return;
  if (!Array.isArray(value.ejected)) throw new TrainError('"ejected" must be a list');
  const seenCommit = new Set();
  for (const entry of value.ejected) {
    const where = `ejected ${JSON.stringify(entry && entry.pr)}`;
    if (!entry || !Number.isInteger(entry.pr) || entry.pr <= 0) throw new TrainError(`${where}: "pr" must be a pull request number`);
    if (carriedPrs.has(entry.pr)) throw new TrainError(`${where} is also carried: a pull request is either on the train or off it`);
    if (typeof entry.head !== 'string' || !entry.head) throw new TrainError(`${where}: "head" must name the head it was ejected at`);
    if (entry.merge === undefined && entry.reverts === undefined) continue;
    if (memberPrs.has(entry.pr)) throw new TrainError(`${where} left this train after boarding: it rejoins only a later train`);
    if (!SHA.test(entry.head)) throw new TrainError(`${where}: "head" must be a full SHA`);
    if (!SHA.test(entry.merge || '')) throw new TrainError(`${where}: "merge" must be its boarding merge commit as a full SHA`);
    if (!Array.isArray(entry.reverts) || !entry.reverts.length) throw new TrainError(`${where}: "reverts" must list the revert commits eject made`);
    for (const revert of entry.reverts) {
      if (!revert || !SHA.test(revert.commit || '') || !SHA.test(revert.of || '')) throw new TrainError(`${where}: each revert needs "commit" and "of" as full SHAs`);
      if (seenCommit.has(revert.commit) || seenCommit.has(`of:${revert.of}`)) throw new TrainError(`${where}: revert ${revert.commit.slice(0, 12)} is recorded twice`);
      seenCommit.add(revert.commit);
      seenCommit.add(`of:${revert.of}`);
    }
    if (!entry.reverts.some(revert => revert.of === entry.merge)) throw new TrainError(`${where}: no recorded revert undoes its boarding merge`);
    checkRegenerated(entry, where);
  }
}

// A member that left an earlier train after boarding has its old commits on `base`, reverted. Its
// branch must restore them (merge main, then revert the eject revert) before it boards again, or
// merging it brings only its new commits and silently leaves the ejected change reverted. Another
// pull request built on that ejected head has the same gap: merging it brings
// its own commits and leaves the change it was reviewed on reverted. Returns one reason per eject
// revert on `base` whose ejected head `head` holds: for this same pull request when `head` does not
// undo that revert, for any other when `head` does not hold the revert itself (a branch made from main
// after the landing holds both the ejected head and its revert, so it is not refused, and none is while
// `base` holds the ejected change again: reverting the eject revert there would change nothing).
function unrestoredEjects(cwd, base, head, pr) {
  const format = `--format=%H%x1f%(trailers:key=${EJECT_TRAILER},valueonly,separator=%x20)%x1f%(trailers:key=${EJECT_PR_TRAILER},valueonly,separator=%x20)`;
  const listed = git(cwd, ['log', format, '--grep', `^${EJECT_PR_TRAILER}: #[1-9][0-9]*$`, base]).stdout;
  const reasons = [];
  for (const line of listed.split('\n').filter(Boolean)) {
    const [revert, ejected, ejectedPr] = line.split('\x1f').map(part => part.trim());
    if (!SHA.test(revert || '') || !SHA.test(ejected || '') || !/^#[1-9][0-9]*$/.test(ejectedPr || '')) continue;
    if (!isAncestor(cwd, ejected, head)) continue;
    if (ejectedPr !== `#${pr}`) {
      // Where `base` holds the change (the ejected pull request later landed its revert of the eject
      // revert), it is there whatever this head holds. Proved by result, not by a commit message: Git's
      // own revert of the eject revert on `base` changes nothing only when `base` already holds the
      // change, so a restore that main later reverted again does not count (a conflict fails closed).
      const restoredOnBase = () => cleanRevertTree(cwd, revert, base) === git(cwd, ['rev-parse', `${base}^{tree}`]).stdout;
      if (!isAncestor(cwd, revert, head) && !restoredOnBase()) reasons.push(`it holds ${ejected.slice(0, 12)} of ${ejectedPr}, ejected from an earlier train by ${revert.slice(0, 12)}, without that eject revert, so it would land without the change it was built on: build it on main (merging main into its branch reverts that change there) and pass a fresh review`);
      continue;
    }
    const restored = git(cwd, ['log', '-1', '--format=%H', '--fixed-strings', '--grep', `This reverts commit ${revert}`, head]).stdout;
    if (!restored) reasons.push(`it holds ${ejected.slice(0, 12)}, ejected from an earlier train by ${revert.slice(0, 12)}, without restoring it: on its branch merge main, then git revert --no-edit ${revert}, and pass a fresh review`);
  }
  return reasons;
}

// Members that left the train after boarding, keyed by their ejected head.
function boardedThenEjected(manifest) {
  return (manifest.ejected || []).filter(entry => entry.merge);
}

// Git's own revert of `target` (its first parent as mainline) on top of `onto`: the tree, or null on a conflict.
function cleanRevertTree(cwd, target, onto) {
  const out = git(cwd, ['merge-tree', '--write-tree', '--no-messages', `--merge-base=${target}`, onto, `${target}^1`], { allowFail: true });
  if (out.status !== 0) return null;
  const tree = out.stdout.split('\n')[0].trim();
  return SHA.test(tree) ? tree : null;
}

function trainTier(members) {
  return members.reduce((top, member) => (TIERS.indexOf(member.tier) > TIERS.indexOf(top) ? member.tier : top), 'LIGHT');
}

// The bump the train's tree at `commit` needs against main at `base`: { level, argv }. argv is null where the
// repository has no bump command or the tree holds no changelog notes.
function trainBump(cwd, manifest, commit, base) {
  let line = manifest.bump_command;
  if (line === undefined) line = fs.existsSync(path.join(cwd, 'repo', 'scripts', 'bump-version.cjs')) ? TOOLKIT_BUMP : 'none';
  const notes = line.trim() === 'none' ? 'none' : levelAt(cwd, commit);
  if (notes === 'none') return { level: 'none', argv: null };
  const level = manifest.major ? 'major' : notes;
  return { level, argv: line.trim().split(/\s+/).map(part => part.replaceAll('{level}', level).replaceAll('{base}', base)) };
}

function runBump(cwd, argv) {
  const result = spawnSync(argv[0], argv.slice(1), { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  if (result.error || result.status !== 0) {
    throw new TrainError(`the bump command failed: ${result.error ? result.error.message : (result.stderr || result.stdout).trim()}`, 1);
  }
}

// Makes the train's one bump commit on `tree`'s HEAD, naming `entries`: the commit, or null where none is
// needed. A failed bump command throws, leaving the tree for its caller to drop or reset.
function commitBump(tree, manifest, main, entries) {
  const { level, argv } = trainBump(tree, manifest, 'HEAD', main);
  if (!argv) return null;
  runBump(tree, argv);
  git(tree, ['add', '--all']);
  if (git(tree, ['diff', '--cached', '--quiet'], { allowFail: true }).status === 0) return null;
  git(tree, ['commit', '--quiet', '--no-verify', '-m', `Merge train: bump ${level} for ${entries.map(entry => `#${entry.pr}`).join(', ')}`]);
  return git(tree, ['rev-parse', 'HEAD']).stdout;
}

function memberMessage(member) {
  return `Merge train: board #${member.pr} at ${member.head.slice(0, 12)}`;
}

// The one owner of a train's merges that build, join, catchup, verify and the fresh build share.
const merges = new regen.TrainMerges({ git, inScratchTree });

// The open pull requests (finder.openForBoarding), or the problem that refuses when they cannot be read (a
// train never guesses that none is inside it), another account opened one of `boarding`, or `onto` is
// no open train of ours at its current head (`ontoPr`: the train a manifest's onto names; a build's
// --replaces changes the step that refusal names).
function openPulls(cwd, manifest, options, command, boarding = [], onto = null, ontoPr = null) {
  try {
    return finder.openForBoarding(cwd, manifest.repository, options.live, boarding, onto, ontoPr, command === 'build' ? options.replaces ?? null : null);
  } catch (error) {
    return { problem: `could not read the open pull requests to check for unlisted ones inside the train (${error.message}): ${command} again online` };
  }
}

// Open pull requests the train would hold but does not list (stowaways): one whose head is inside one
// of `holders` (the members and carried pull requests whose heads the train merges, in order; at land
// also members ejected after boarding, marked `ejected`, whose commits stay in the train) and not
// inside `base` (main, or the train it stacks on, which answers for its own), based on the default branch
// GitHub names (`defaultBranch`, never --main, which may be a SHA: a pull request based on another branch
// stays open when the train lands; the read refuses when it is no branch name), other than a pull request
// `listed` (on the train, or ejected from it) and an open train. GitHub marks such a pull request merged
// when the train lands, though the body never counts it, so build, join and land refuse, naming it and
// the step that boards it: for a train not open yet, the find line with `aboard` (the train's pull
// requests) and it, then `again` (build, or join for a joiner: find with the joiners and it writes the
// join); for an open train (`rebuild`: its manifest file, the new branch and the train it replaces), find
// for it alone and a rebuild of that train with its entry added (rebuildStep), since find skips the
// members of an open train. One in `ejected` (land: a row the train ejected before it boarded, whose live head has moved
// inside a member) is named as listed as ejected. A head this repository does not hold is not inside
// any commit here.
function stowaways(cwd, { repository, defaultBranch, pulls }, base, holders, { listed, aboard, ejected = new Set(), rebuild = null, again = 'build' }) {
  const trains = new Set(finder.openTrains(pulls, repository).map(entry => entry.pr));
  // Every commit the holders bring that `base` lacks, in one read (a head not fetched here brings none).
  const inside = new Set(git(cwd, ['rev-list', '--ignore-missing', ...holders.map(entry => entry.head), `^${base}`]).stdout.split('\n').filter(Boolean));
  const found = [];
  for (const pull of pulls) {
    const head = pull && pull.head && pull.head.sha;
    if (!Number.isInteger(pull && pull.number) || listed.has(pull.number) || trains.has(pull.number) || !inside.has(head)) continue;
    // Based on another branch, it stays open when the train lands; one whose base is unreadable is kept.
    if (pull.base && typeof pull.base.ref === 'string' && pull.base.ref !== defaultBranch) continue;
    const holder = holders.find(entry => isAncestor(cwd, head, entry.head));
    if (holder.ejected) {
      found.push(`#${pull.number} is open and not on this train's manifest, but its head ${head.slice(0, 12)} is inside the train (ejected #${holder.pr}'s commits stay in it under the eject revert and hold it): GitHub would mark it merged when the train lands though its change is reverted. Close #${pull.number} or push its next commit first, or rebuild the train without #${holder.pr}`);
      continue;
    }
    const what = ejected.has(pull.number) ? `#${pull.number} is listed as ejected (it never boarded), but its live head` : `#${pull.number} is open and not on this train's manifest, but its head`;
    const said = `${what} ${head.slice(0, 12)} is inside the train (#${holder.pr}'s head holds it): GitHub would mark it merged when the train lands without the train counting it`;
    if (rebuild) {
      found.push(`${said}. To board it, ${rebuildStep(pull.number, rebuild.manifest, rebuild)}; or close #${pull.number} or push its next commit first`);
      continue;
    }
    const prs = [...new Set([...aboard, pull.number])].sort((a, b) => a - b).join(',');
    found.push(`${said}. Run find with it added (${commands.train('find', `--pr ${prs}`)}), then ${again} again; or move #${holder.pr} off it`);
  }
  return found;
}

// The pull requests a train pull request's body lists as on board (its member table, carried rows
// included; never the table of those it ejected), or null when `body` is no train body.
function listedOn(body) {
  return typeof body === 'string' ? (closure.mergeTrainMembers(body.split(/^### Ejected[ \t]*$/m)[0]) || null) : null;
}

function build(cwd, manifest, options) {
  const branch = safeRef(options.branch || '', '--branch');
  const count = landing(manifest).length; // carried count too: GitHub marks them merged with the train, as find counts them
  if (count > MAX_MEMBERS) throw new TrainError(`a train holds at most ${MAX_MEMBERS} pull requests, carried ones included; this manifest lists ${count}: board the rest on the next train`, 1);
  // The train is made in a temporary worktree (makeTrain), never in the caller's checkout, so the
  // branch must not be checked out anywhere: git would refuse to move it there, or move it under that
  // checkout's files.
  const here = fs.realpathSync(git(cwd, ['rev-parse', '--show-toplevel']).stdout);
  const holder = git(cwd, ['worktree', 'list', '--porcelain']).stdout.split('\n\n')
    .map(block => ({ tree: (block.match(/^worktree (.+)$/m) || [])[1], ref: (block.match(/^branch (.+)$/m) || [])[1] }))
    .find(entry => entry.ref === `refs/heads/${branch}` && entry.tree && fs.existsSync(entry.tree));
  if (holder && fs.realpathSync(holder.tree) === here) throw new TrainError(`${branch} is checked out here; switch this checkout to another branch first (build makes the train in a temporary worktree of its own and leaves this checkout as it is)`);
  if (holder) throw new TrainError(`${branch} is checked out in another worktree (${holder.tree}); pick another branch or free that checkout first`);
  const main = resolve(cwd, options.main, '--main');
  // A rebuild that replaces an open train keeps the reason that train was built beside another one.
  const separate = options.separate !== undefined ? String(options.separate).trim() : (options.replaces !== undefined && !options.onto && manifest.separate) || null;
  if (options.separate !== undefined && (!separate || separate.includes('\n'))) throw new TrainError('--separate must say in one line why this train builds on main beside an open train');
  if (separate && options.onto) throw new TrainError('--separate builds on main beside the open trains; drop --onto');
  const { onto, train: under } = ontoOf(cwd, manifest, main, options, separate);
  if (!isAncestor(cwd, main, onto)) throw new TrainError('--onto must contain main; rebuild the earlier train on main first');
  const stacked = onto !== main;
  const refuse = problems => ({ ok: false, branch, main, onto, stacked, boarded: [], ejected: [], problems });
  const { open, problem } = openPulls(cwd, manifest, options, 'build', [[landing(manifest).map(member => member.pr), '']], stacked ? onto : null, under ? under.pr : null);
  if (problem) return refuse([problem]);
  const trains = finder.openTrains(open.pulls, open.repository);
  // An open train's pushed branch only moves forward (a rebuild is no fast-forward, and a force push is
  // refused), so it is rebuilt on a new branch whose pull request replaces it (--replaces).
  const same = trains.find(entry => entry.branch === branch);
  if (same) return refuse([`train #${same.pr} is open on ${branch}, and a pushed train branch only moves forward (a rebuild is no fast-forward, and a force push is refused), so rebuild it on a new branch: ${rebuildLine(options.manifest, rebuildOf(same))}; build then names the steps that open the new train pull request and close #${same.pr}`]);
  const replaced = options.replaces === undefined ? null : trains.find(entry => entry.pr === options.replaces) || null;
  if (options.replaces !== undefined && !replaced) return refuse([`#${options.replaces} is no open train pull request here, so there is nothing to replace: drop --replaces, or run find again`]);
  const theirs = replaced && finder.replaceProblem(open, replaced, listedOn(open.pulls.find(pull => pull.number === replaced.pr).body), landing(manifest).map(entry => entry.pr));
  if (theirs) return refuse([theirs]);
  if (replaced && stacked && [replaced, ...finder.stackedOn(trains, replaced.branch)].some(entry => entry.head === onto)) return refuse([standsOnReplaced(replaced.pr)]);
  if (!stacked && !separate) {
    const beside = finder.trainsBeside(open, branch, replaced);
    if (beside.length) return refuse(beside);
  }
  let taken;
  try { taken = finder.branchTaken(open, branch); } catch (error) { taken = `whether ${branch} is free on GitHub could not be read (${error.message}): build again online`; }
  if (taken) return refuse([taken]);
  // A carried pull request from an earlier build boards again as a candidate after the members. What an
  // earlier build rebuilt is judged again by this one's merges.
  const candidates = landing(manifest).map(({ by, regenerated, ...entry }) => entry);
  // Rows listed as ejected are not candidates: one still open inside a boarded candidate is a stowaway, re-judged by find.
  const listed = new Set(candidates.map(entry => entry.pr));
  // Rebuilding an open train (--replaces): find skips that train's members, so the step printed for an
  // unlisted pull request is this rebuild again with its entry added; after it, push, open and close.
  const replace = replaced ? { rebuild: { manifest: options.manifest, branch, replaces: replaced.pr }, replaced, above: finder.stackedOn(trains, replaced.branch) } : null;
  // A stacked build reads which pull requests the train below lists, so one inside that train but not
  // on its list is never told it lands with it (that train's land refuses it).
  const below = under ? listedOn((open.pulls.find(pull => pull && pull.number === under.pr) || {}).body) : null;
  // A train built on main drops a stale "onto"; the reason a train runs beside an open one stays with it.
  manifest = { ...manifest, members: candidates };
  delete manifest.carried;
  delete manifest.catchups;
  delete manifest.rebumps; // a join's bump reverts are not on a rebuilt train, and verify looks for each
  if (!stacked) delete manifest.onto;
  // The train this build replaces, as it is now: the one pull request close-replaced may close.
  if (replaced) manifest.replaces = { pr: replaced.pr, branch: replaced.branch, head: replaced.head };
  else delete manifest.replaces;
  // Stacked by --onto, it records the open train of ours at that head as its onto, as find does, for join.
  const at = stacked && !manifest.onto ? trains.find(entry => entry.head === onto && plainRef(entry.branch)) : null;
  if (at) manifest.onto = { pr: at.pr, branch: at.branch, head: onto };
  const base = under || manifest.onto || null; // named by --onto, its pull request lines are printed too
  if (separate) manifest.separate = separate;
  return inScratchTree(cwd, onto, tree => makeTrain(cwd, tree, { manifest, options, branch, main, onto, stacked, separate, under: base, below, replace, unlisted: { open, listed, rebuild: replace && replace.rebuild } }));
}

// The train, built detached at `onto` in `tree` (a temporary worktree of `cwd`): members merged, `unlisted` open PRs
// sought in boarded and carried heads only (any found refuses, --branch untouched), bump committed, --branch set last.
function makeTrain(cwd, tree, { manifest, options, branch, main, onto, stacked, separate, under, below = null, replace = null, unlisted }) {
  const boarded = [];
  const ejected = [];
  // A listed pull request that may not board (its head is not here, or it holds an ejected change it
  // does not restore) can ride in no other member's head either: such a member would land it.
  const fetched = member => git(tree, ['rev-parse', '--verify', '--quiet', `${member.head}^{commit}`], { allowFail: true }).status === 0;
  const refused = new Map(manifest.members.filter(member => fetched(member) && !isAncestor(tree, member.head, onto))
    .map(member => [member, unrestoredEjects(cwd, onto, member.head, member.pr)]).filter(([, reasons]) => reasons.length));
  for (const member of manifest.members) {
    if (!fetched(member)) { ejected.push({ ...member, reason: 'head not fetched here' }); continue; }
    if (isAncestor(tree, member.head, main)) { ejected.push({ ...member, reason: ON_MAIN }); continue; }
    if (isAncestor(tree, member.head, onto)) { ejected.push({ ...member, reason: below && !below.includes(member.pr) ? UNLISTED_BELOW : ON_STACKED }); continue; }
    if (refused.has(member)) { ejected.push({ ...member, reason: refused.get(member).join('; ') }); continue; }
    const holds = [...refused.keys()].find(other => other !== member && isAncestor(tree, other.head, member.head));
    if (holds) { ejected.push({ ...member, reason: `it holds #${holds.pr}, which cannot board (${refused.get(holds)[0]})` }); continue; }
    // Inside a member that boarded before it: carried by that member (moved below).
    if (isAncestor(tree, member.head, 'HEAD')) { ejected.push({ ...member, reason: INSIDE }); continue; }
    // A conflict only in files the train rebuilds boards with them rebuilt; any other conflict ejects.
    const merged = merges.merge(tree, member.head, memberMessage(member));
    if (!merged.ok) {
      ejected.push({ ...member, reason: CONFLICT(merged.why) });
      continue;
    }
    boarded.push(merged.regenerated ? { ...member, regenerated: merged.regenerated } : member);
  }
  // A listed pull request left off (inside an earlier member, or ejected for a conflict) whose head a
  // boarded member holds lands with the train all the same: GitHub marks it merged. It boards as
  // carried by the first such member, counted in the bump, the body and land.
  const carried = [];
  for (const entry of [...ejected]) {
    if (entry.reason !== INSIDE && !entry.reason.startsWith('conflicts with the train')) continue;
    const by = boarded.find(member => isAncestor(tree, entry.head, member.head));
    if (!by) continue;
    const { reason, ...rest } = entry;
    carried.push({ ...rest, by: by.pr });
    ejected.splice(ejected.indexOf(entry), 1);
  }
  const aboard = new Set([...boarded, ...carried].map(entry => entry.pr));
  const holders = manifest.members.filter(member => aboard.has(member.pr)); // manifest order: a refusal names the first holder
  const found = holders.length ? stowaways(cwd, unlisted.open, onto, holders, { listed: unlisted.listed, aboard, rebuild: unlisted.rebuild }) : [];
  if (found.length) return { ok: false, branch, main, onto, stacked, boarded: [], ejected: [], problems: found };
  const out = { ...manifest, ...(options.major ? { major: true } : {}), members: boarded, ...(carried.length ? { carried } : {}), ejected: ejected.map(({ pr, head: sha, reason }) => ({ pr, head: sha, reason })), stacked: stacked || undefined };
  const save = () => moveTrain(cwd, branch, git(tree, ['rev-parse', 'HEAD']).stdout, out, options.out);
  let bump = null;
  const { level } = trainBump(tree, out, 'HEAD', main);
  if (boarded.length && !stacked) {
    try {
      bump = commitBump(tree, out, main, [...boarded, ...carried]);
    } catch (error) {
      git(tree, ['reset', '--quiet', '--hard', 'HEAD'], { allowFail: true });
      git(tree, ['clean', '--quiet', '-fd'], { allowFail: true });
      save();
      return {
        ok: false, branch, head: git(tree, ['rev-parse', 'HEAD']).stdout, main, onto, stacked, level, bump: null,
        boarded: boarded.map(member => member.pr), ejected: out.ejected, next: ejectedNext(out.ejected, under),
        problems: [`${error.message}; a member that already carries its own version bump must hold main's version before it boards`],
      };
    }
  }
  save();
  const head = git(tree, ['rev-parse', 'HEAD']).stdout;
  return {
    ok: boarded.length > 0, branch, head, main, onto, stacked, level, bump, boarded: boarded.map(member => member.pr), carried: carried.map(entry => entry.pr), ejected: out.ejected,
    ...(separate ? { separate } : {}), ...(replace ? { replaces: replace.replaced.pr } : {}), next: ejectedNext(out.ejected, under),
    steps: boarded.length ? [...(replace ? replaceSteps(replace.replaced, branch, { stacked, above: replace.above, defaultBranch: unlisted.open.defaultBranch, manifest: options.out || options.manifest }) : []), ...(under ? stackSteps(under, branch, unlisted.open.defaultBranch, options) : [])] : [],
  };
}

// The commit a build starts from: --onto, else the manifest's "onto" train head (find wrote it),
// else main. --separate always builds on main. { onto, train } where train is the manifest's entry.
function ontoOf(cwd, manifest, main, options, separate) {
  if (separate || !manifest.onto) return { onto: resolve(cwd, options.onto || options.main, '--onto'), train: null };
  const train = manifest.onto;
  const here = git(cwd, ['rev-parse', '--verify', '--quiet', `${train.head}^{commit}`], { allowFail: true });
  if (here.status !== 0) throw new TrainError(`train #${train.pr}'s head ${train.head.slice(0, 12)} is not here: git fetch origin ${train.branch}, then build again`);
  if (options.onto && resolve(cwd, options.onto, '--onto') !== train.head) {
    throw new TrainError(`--onto and the manifest's onto (train #${train.pr} at ${train.head.slice(0, 12)}) disagree: drop one`);
  }
  if (!isAncestor(cwd, main, train.head)) {
    throw new TrainError(`train #${train.pr} at ${train.head.slice(0, 12)} does not contain main: if it landed, run find again; if it is still open (stacked on a train that landed), catch it up first (catchup --branch ${train.branch}), then run find again`, 1);
  }
  return { onto: train.head, train };
}

// Whether `branch` is checked out in any worktree of `cwd`'s repository: the worktree, or null.
function checkedOut(cwd, branch) {
  return git(cwd, ['worktree', 'list', '--porcelain']).stdout.split('\n\n')
    .map(block => ({ tree: (block.match(/^worktree (.+)$/m) || [])[1], ref: (block.match(/^branch (.+)$/m) || [])[1] }))
    .find(entry => entry.ref === `refs/heads/${branch}` && entry.tree && fs.existsSync(entry.tree)) || null;
}

// This computer's record of failed boardings, which find reads (toolkit-merge-train-finder.cjs).
const failures = options => new finder.BoardingFailures(options.registryOptions || {});
// The line every other computer reads (landing-route.cjs failedBoardings): posted as a comment on the
// train pull request at once, since its body is not edited while its CI runs.
const ejectedComment = (pr, head, reason) => `Ejected: #${pr} at ${String(head || '').slice(0, 12) || 'unknown'} (${String(reason || 'no reason recorded').replace(/[\r\n]+/g, ' ').slice(0, 200)}); this train takes no more joiners.`;

function join(cwd, manifest, options) {
  if (!options.add) throw new TrainError('--add is required: the manifest find wrote for the pull requests that join');
  const add = readManifest(options.add);
  if (!add.join) throw new TrainError(`${options.add} has no "join": find writes it while the last train in the queue takes joiners`);
  const branch = safeRef(add.join.branch, 'join.branch');
  if (manifest.repository && add.repository && manifest.repository.toLowerCase() !== add.repository.toLowerCase()) throw new TrainError('--add is for another repository than the train');
  const aboard = new Set(landing(manifest).map(member => member.pr));
  const joiners = add.members.filter(member => !aboard.has(member.pr)).map(({ regenerated, ...member }) => member);
  if (!joiners.length) throw new TrainError('every pull request in --add is already on this train', 1);
  if (aboard.size + joiners.length > MAX_MEMBERS) throw new TrainError(`a train holds at most ${MAX_MEMBERS} pull requests, carried ones included; this one has ${aboard.size}: the rest start the next train (find --next-train)`, 1);
  const holder = checkedOut(cwd, branch);
  if (holder) throw new TrainError(`${branch} is checked out in ${holder.tree}; switch that checkout to another branch first (join works in a temporary worktree of its own)`);
  const start = resolve(cwd, add.join.head, 'join.head');
  const local = git(cwd, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`], { allowFail: true });
  if (local.status === 0 && local.stdout !== start) throw new TrainError(`${branch} here is at ${local.stdout.slice(0, 12)}, not the head find saw (${start.slice(0, 12)}): fetch it and run find again`, 1);
  const main = resolve(cwd, options.main, '--main');
  // A stacked train is judged from the train under it, as build made it (from main its commits read as foreign),
  // and the manifest join writes says it is stacked, for catchup and land.
  manifest = stack.judged(cwd, manifest, main, start);
  const base = stack.base(cwd, manifest, main, { pr: add.join.pr, branch });
  const checked = verify(cwd, manifest, { main: base, head: start, stackedNoBump: true });
  if (!checked.ok && base === main && !isAncestor(cwd, main, start)) return { ok: false, branch, head: start, main, problems: [`nothing joined: ${CATCH_UP_FIRST(branch, options)}`, ...checked.problems] };
  if (!checked.ok) return { ok: false, branch, head: start, main, problems: ['the train does not verify at the head find saw, so nothing joined', ...checked.problems] };
  // An open pull request a joiner holds but neither manifest lists would land unseen with the train.
  const { open, problem } = openPulls(cwd, manifest, options, 'join', [[[add.join.pr], 'train'], [joiners.map(member => member.pr), '']]);
  if (problem) return { ok: false, branch, head: start, main, problems: [problem] };
  const below = base === main ? null : stack.belowProblem(cwd, manifest, open, main, add.join);
  if (below) return { ok: false, branch, head: start, main, problems: ['nothing joined', below] };
  // Listed, as at land: the train's rows, the joiners and members ejected after boarding. A row the train
  // ejected before it boarded is judged by its live head, so one moved inside a joiner is refused here.
  const before = new Set((manifest.ejected || []).filter(entry => !entry.merge).map(entry => entry.pr));
  const listed = new Set([...aboard, ...joiners.map(member => member.pr), ...boardedThenEjected(manifest).map(entry => entry.pr)]);
  // A stowaway inside a joiner boards by joining with it: find with the joiners and it writes the join.
  const unlisted = stowaways(cwd, open, start, joiners, { listed, aboard: new Set([...aboard, ...joiners.map(member => member.pr)]), ejected: before, again: 'join' });
  if (unlisted.length) return { ok: false, branch, head: start, main, problems: ['nothing joined', ...unlisted] };
  // A joiner inside a member that boarded before this join is already in the train, so joining it would
  // merge nothing: the train is rebuilt with it listed instead (rebuildStep: find skips the open train's members). One
  // inside a member ejected after boarding sits under that eject revert: the train is rebuilt without
  // that member, and then it joins the new train. Either rebuild goes on a new branch (rebuildOf).
  const ejectedEarlier = boardedThenEjected(manifest);
  const rebuild = rebuildOf({ pr: add.join.pr, branch });
  const inEarlier = joiners.flatMap(member => {
    if (isAncestor(cwd, member.head, main)) return [];
    const by = manifest.members.find(entry => isAncestor(cwd, member.head, entry.head));
    if (by) return [`#${member.pr} is inside #${by.pr}, which boarded before this join, so it cannot join this train. To board it, ${rebuildStep(member.pr, options.manifest, rebuild)}`];
    const ejected = ejectedEarlier.find(entry => isAncestor(cwd, member.head, entry.head));
    return ejected ? [`#${member.pr} is inside ejected #${ejected.pr}, whose commits stay in the train under the eject revert, so it cannot join this train: rebuild the train without #${ejected.pr} on a new branch (${rebuildLine(options.manifest, rebuild)}), follow build's steps to open that train's pull request and close #${rebuild.replaces}, then run find for #${member.pr} again and join it to the new train`] : [];
  });
  if (inEarlier.length) return { ok: false, branch, head: start, main, problems: ['nothing joined', ...inEarlier] };
  return inScratchTree(cwd, start, tree => {
    const commits = git(tree, ['rev-list', '--first-parent', '--parents', '-n', '1', 'HEAD']).stdout.split(/\s+/);
    const recorded = new Set(recordedReverts(manifest).map(revert => revert.commit));
    const bumped = commits.length === 2 && !recorded.has(commits[0]) && !isAncestor(tree, commits[0], main) ? commits[0] : null;
    const made = [];
    if (bumped) {
      if (git(tree, ['-c', 'rerere.enabled=false', 'revert', '--no-commit', bumped], { allowFail: true }).status !== 0) {
        return { ok: false, branch, head: start, main, problems: ['the train\'s bump does not revert cleanly, so nothing joined; rebuild the train on main with every member'] };
      }
      git(tree, ['commit', '--quiet', '--no-verify', '--allow-empty', '-m', `Merge train: revert the bump to take ${joiners.map(member => `#${member.pr}`).join(', ')} on board`]);
      made.push({ commit: git(tree, ['rev-parse', 'HEAD']).stdout, of: bumped });
    }
    const joined = [];
    const dropped = [];
    const fetched = member => git(tree, ['rev-parse', '--verify', '--quiet', `${member.head}^{commit}`], { allowFail: true }).status === 0;
    // As in build: a joiner that may not board rides in no other joiner's head either.
    const refused = new Map(joiners.filter(member => fetched(member) && !isAncestor(tree, member.head, start))
      .map(member => [member, unrestoredEjects(cwd, start, member.head, member.pr)]).filter(([, reasons]) => reasons.length));
    for (const member of joiners) {
      if (!fetched(member)) { dropped.push({ ...member, reason: 'head not fetched here' }); continue; }
      if (isAncestor(tree, member.head, main)) { dropped.push({ ...member, reason: ON_MAIN }); continue; }
      if (refused.has(member)) { dropped.push({ ...member, reason: refused.get(member).join('; ') }); continue; }
      const holds = [...refused.keys()].find(other => other !== member && isAncestor(tree, other.head, member.head));
      if (holds) { dropped.push({ ...member, reason: `it holds #${holds.pr}, which cannot board (${refused.get(holds)[0]})` }); continue; }
      if (isAncestor(tree, member.head, 'HEAD')) { dropped.push({ ...member, reason: INSIDE }); continue; }
      const merged = merges.merge(tree, member.head, memberMessage(member));
      if (!merged.ok) { dropped.push({ ...member, reason: JOIN_CONFLICT, why: merged.why }); continue; }
      joined.push(merged.regenerated ? { ...member, regenerated: merged.regenerated } : member);
    }
    // A joiner inside an earlier joiner's head, or dropped for a conflict while a later joiner holds it,
    // lands with the train all the same: it is carried by the first joiner that holds it, as in build
    // (one inside an earlier member was refused above). One inside the train but no joiner's head is on
    // the train this one stacks on.
    const carried = [];
    for (const entry of [...dropped]) {
      if (entry.reason !== INSIDE && entry.reason !== JOIN_CONFLICT) continue;
      const by = joined.find(member => isAncestor(tree, entry.head, member.head));
      if (!by) { if (entry.reason === INSIDE) entry.reason = ON_STACKED; continue; }
      const { reason, why, ...rest } = entry;
      carried.push({ ...rest, by: by.pr });
      dropped.splice(dropped.indexOf(entry), 1);
    }
    const nextFor = entries => entries.map(entry => (entry.reason === JOIN_CONFLICT
      ? `#${entry.pr} conflicts with train ${branch}${entry.why}, so it is dropped and boards no train for now: ${CONFLICT_PATH(entry.pr)}`
      : `#${entry.pr}: ${entry.reason}`));
    // A joiner dropped for conflicting is a failed boarding: the train takes no more joiners from now on
    // (the owner's rule). It is recorded here at once for find, and in the manifest, so the train body
    // (from body) carries it for every other reader.
    const conflicts = dropped.filter(entry => entry.reason === JOIN_CONFLICT);
    const unsaved = conflicts.filter(entry => !failures(options).record(manifest.repository, branch, entry)).map(entry => `#${entry.pr}`);
    const closedStep = conflicts.length ? [`train ${branch} takes no more joiners: ${unsaved.length ? `this computer could not record that for find (${unsaved.join(', ')}), so ` : ''}post ${conflicts.map(entry => `"${ejectedComment(entry.pr, entry.head, JOIN_CONFLICT)}"`).join(' and ')} as a comment on the train pull request now, so find and attention on every computer see it (a comment does not restart its CI), and update its body from body once no CI runs (it lists the dropped joiner under Ejected); the next ready pull requests start the next train behind it`] : [];
    if (!joined.length && !carried.length) {
      const dropRows = dropped.map(({ pr, head: sha, reason }) => ({ pr, head: sha, reason }));
      const known = new Set((manifest.ejected || []).map(row => `${row.pr}:${row.head}`));
      const fresh = dropRows.filter(row => row.reason === JOIN_CONFLICT && !known.has(`${row.pr}:${row.head}`));
      if (fresh.length) fs.writeFileSync(options.out || options.manifest, `${JSON.stringify({ ...manifest, ejected: [...(manifest.ejected || []), ...fresh] }, null, 2)}\n`);
      return { ok: false, branch, head: start, main, joined: [], dropped: dropRows, problems: ['no pull request joined, so the train branch is left as it was'], next: [...nextFor(dropped), ...closedStep] };
    }
    const members = [...manifest.members, ...joined];
    const allCarried = [...(manifest.carried || []), ...carried];
    let bump = null;
    if (!manifest.stacked) {
      try { bump = commitBump(tree, manifest, main, [...members, ...allCarried]); } catch (error) { return { ok: false, branch, head: start, main, problems: [`${error.message}; nothing joined`] }; }
    }
    const head = git(tree, ['rev-parse', 'HEAD']).stdout;
    const out = { ...manifest, members, ...(allCarried.length ? { carried: allCarried } : {}), rebumps: [...(manifest.rebumps || []), ...made], ...(dropped.length ? { ejected: [...(manifest.ejected || []), ...dropped.map(({ pr, head: sha, reason }) => ({ pr, head: sha, reason }))] } : {}) };
    if (!out.rebumps.length) delete out.rebumps;
    const unequal = isAncestor(cwd, base, head) ? landingEquivalence(cwd, out, base, head) : [];
    if (unequal.length) return { ok: false, branch, head: start, main, problems: ['nothing joined', ...unequal] };
    const stray = commitClosings(cwd, out, base, head, { without: held => joinWithout(held, joiners) });
    if (stray.length) return { ok: false, branch, head: start, main, problems: ['nothing joined', ...stray.map(entry => entry.problem)] };
    moveTrain(cwd, branch, head, out, options.out || options.manifest);
    return {
      ok: true, branch, head, main, joined: joined.map(member => member.pr), carried: carried.map(entry => entry.pr), dropped: dropped.map(({ pr, head: sha, reason }) => ({ pr, head: sha, reason })), bump, reverts: made,
      next: [manifest.stacked
        ? `push ${branch} (no force: it only moved forward), then wait for CI; update the train pull request body from body. It stacks on train #${manifest.onto.pr}: once that lands, catchup gives it its bump, then verify`
        : `push ${branch} (no force: it only moved forward), run verify, then wait for CI; update the train pull request body from body`, ...nextFor(dropped), ...closedStep],
    };
  });
}

// The train branch catchup and eject work on: --branch, checked out in no worktree, at its head here.
// They work in a temporary worktree of their own (inScratchTree) and move the branch forward only once
// the result holds, so the checkout they run from stays on its own branch with its files as they are,
// and a refusal leaves the branch as it was.
function trainBranch(cwd, options, command) {
  if (!options.branch) throw new TrainError(`--branch is required: the train branch ${command} works on`);
  const branch = safeRef(options.branch, '--branch');
  const holder = checkedOut(cwd, branch);
  if (holder) throw new TrainError(`${branch} is checked out in ${holder.tree}; switch that checkout to another branch first (${command} works in a temporary worktree of its own)`);
  const start = git(cwd, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`], { allowFail: true });
  if (start.status !== 0 || !SHA.test(start.stdout)) throw new TrainError(`${branch} is not a branch here; fetch it first (git fetch origin ${branch}:${branch})`);
  return { branch, start: start.stdout };
}

// Brings main into a train on its branch (toolkit-merge-train-catchup.cjs).
const catchup = (cwd, manifest, options) => new TrainCatchup({ git, resolve, isAncestor, inScratchTree, cleanMergeTree, commitBump, landing, landingEquivalence, merges, moveTrain, recordedReverts, trainBranch, trainBump, verify,
  rebuildHint: REBUILD_ON_MAIN, fail: message => { throw new TrainError(message, 1); } }).run(cwd, manifest, options);

function eject(cwd, manifest, options) {
  if (!Number.isInteger(options.pr) || options.pr <= 0) throw new TrainError('--pr must be the member pull request to eject');
  const reason = String(options.reason || '').trim();
  if (!reason || reason.includes('\n')) throw new TrainError('--reason must say in one line why the member leaves the train');
  const { branch, start } = trainBranch(cwd, options, 'eject');
  const carriedBy = (manifest.carried || []).find(entry => entry.pr === options.pr);
  if (carriedBy) throw new TrainError(`#${options.pr} is carried by #${carriedBy.by} (#${carriedBy.by}'s head holds it), so it leaves only with its carrier: rebuild the train without #${carriedBy.by} and #${options.pr}`, 1);
  const member = manifest.members.find(entry => entry.pr === options.pr);
  if (!member) throw new TrainError(`#${options.pr} is not a member of this train`, 1);
  // Reverting a carrier's boarding would take its carried pull requests off too, which GitHub would
  // still mark merged with the train: a carried pull request leaves only by a rebuild.
  const carries = (manifest.carried || []).filter(entry => entry.by === member.pr).map(entry => `#${entry.pr}`);
  if (carries.length) {
    return { ok: false, pr: options.pr, head: start, problems: [`#${member.pr} carries ${carries.join(', ')} (its head holds ${carries.length > 1 ? 'theirs' : `${carries[0]}'s`}), and a carried pull request leaves only with its carrier: rebuild the train without #${member.pr} and ${carries.join(' and ')}`] };
  }
  const remaining = manifest.members.filter(entry => entry !== member);
  const dependants = remaining.filter(entry => isAncestor(cwd, member.head, entry.head)).map(entry => `#${entry.pr}`);
  if (dependants.length) {
    return { ok: false, pr: options.pr, head: start, problems: [`${dependants.join(', ')} ${dependants.length > 1 ? 'are' : 'is'} built on #${member.pr}: a later member builds on it, so eject that member first`] };
  }
  if (!remaining.length) throw new TrainError(`#${options.pr} is the train's last member: close the train pull request instead`, 1);
  const main = resolve(cwd, options.main, '--main');
  // A stacked train is judged from the train below, as join judges it (task 1030 row 144): from main that
  // train's commits read as foreign. `base` is main for any other train.
  manifest = stack.judged(cwd, manifest, main, start);
  const base = stack.base(cwd, manifest, main, null, 'eject');
  // A stray closing word of another member does not hold this eject up: the steps it gives name it.
  const checked = verify(cwd, manifest, { main: base, head: start, stackedNoBump: true, strayClosings: true });
  if (!checked.ok) return { ok: false, pr: options.pr, head: start, main, problems: [`${branch} does not verify as this train, so nothing was ejected`, ...checked.problems] };
  const stays = commitClosings(cwd, manifest, base, start, { closers: withCarried(manifest, remaining), finished: false }).filter(entry => entry.pr === member.pr);
  if (stays.length) return { ok: false, pr: options.pr, head: start, main, problems: [`an eject reverts #${member.pr}'s change but leaves its commits in the train, and their closing words with them, so nothing was ejected`, ...stays.map(entry => entry.problem)] };
  const commits = git(cwd, ['rev-list', '--first-parent', '--reverse', '--parents', `${base}..${start}`]).stdout.split('\n').map(line => line.trim().split(/\s+/));
  const board = commits.find(([, , second]) => second === member.head)[0];
  const recorded = new Set(recordedReverts(manifest).map(revert => revert.commit));
  const [lastCommit, ...lastParents] = commits[commits.length - 1];
  const bump = lastParents.length === 1 && !recorded.has(lastCommit) ? lastCommit : null;
  return inScratchTree(cwd, start, tree => {
    const made = [];
    // A refusal moves nothing: the branch stays at `start` and the scratch worktree goes.
    const undo = (...problems) => ({ ok: false, pr: options.pr, head: start, main, problems });
    const revert = (target, mainline, message) => {
      const args = ['-c', 'rerere.enabled=false', 'revert', '--no-commit', ...(mainline ? ['-m', '1'] : []), target];
      if (git(tree, args, { allowFail: true }).status !== 0) return false;
      git(tree, ['commit', '--quiet', '--no-verify', '--allow-empty', '-m', message]);
      made.push({ commit: git(tree, ['rev-parse', 'HEAD']).stdout, of: target });
      return true;
    };
    // The bump is reverted first: it folded the member's notes, so the member cannot be reverted under it.
    if (bump && !revert(bump, false, `Merge train: eject #${member.pr}, revert the bump to re-bump without it`)) {
      return undo('the bump does not revert cleanly; rebuild the train instead');
    }
    if (!revert(board, true, `Merge train: eject #${member.pr} (${reason})\n\n${EJECT_TRAILER}: ${member.head}\n${EJECT_PR_TRAILER}: #${member.pr}`)) {
      return undo(`#${member.pr}'s boarding does not revert cleanly: a later member changes the same lines, so eject that member first`);
    }
    let rebump = null;
    if (bump) {
      try { rebump = commitBump(tree, manifest, main, withCarried(manifest, remaining)); } catch (error) { return undo(`${error.message}; nothing was ejected`); }
    }
    // Checked only while main (or the train below) is inside the train: otherwise main moved, and verify and land refuse anyway.
    const head = git(tree, ['rev-parse', 'HEAD']).stdout;
    const unequal = isAncestor(cwd, base, head) ? landingEquivalence(cwd, { ...manifest, members: remaining }, base, head) : [];
    if (unequal.length) return undo('nothing was ejected', ...unequal);
    const boardRevert = made.find(entry => entry.of === board).commit;
    const out = {
      ...manifest,
      members: remaining,
      // A rebuilt boarding keeps its record, so verify still replays the merge the reverts undo.
      ejected: [...(manifest.ejected || []), { pr: member.pr, head: member.head, reason, merge: board, reverts: made, ...(member.regenerated ? { regenerated: member.regenerated } : {}) }],
    };
    moveTrain(cwd, branch, head, out, options.out || options.manifest);
    // The member is off the train now, so this eject cannot run again: verify checks what is left (task 1030 row 124).
    const again = `run ${commands.train('verify', `--manifest "${path.resolve(cwd, options.out || options.manifest).replace(/\\/g, '/')}" --head ${head} --main ${options.main}`)}`;
    const stray = commitClosings(cwd, out, base, head, { again });
    // An ejected member is a failed boarding: the train takes no more joiners, recorded at once for find.
    const recorded = failures(options).record(manifest.repository, branch, { ...member, reason });
    const comment = ejectedComment(member.pr, member.head, reason);
    return {
      ok: true,
      pr: member.pr,
      closed: `${recorded ? `train ${branch} takes no more joiners from now on (recorded for find on this computer)`
        : `train ${branch} takes no more joiners, but this computer could not record that for find: run find with --next-train until the comment below is posted`}; post "${comment}" as a comment on the train pull request now, so find and attention on every computer see it (a comment does not restart its CI); the train body says so once updated after CI`,
      comment,
      head,
      main,
      reverts: made,
      bump: rebump,
      members: remaining.map(entry => entry.pr),
      next: stray.length ? [`do not push ${branch}: verify refuses it as it stands: ${stray.map(entry => entry.problem).join('; ')}`]
        : [`push ${branch} (no force), ${manifest.stacked ? `then wait for CI; it stacks on train #${manifest.onto.pr}: once that lands, catchup gives it its bump, then verify` : 'run verify and wait for CI'}; #${member.pr} stays open and must move off ${member.head.slice(0, 12)} or close before the train lands`],
      rejoin: `after this train lands, on #${member.pr}'s branch: merge main, then git revert --no-edit ${boardRevert}, fix it and pass a fresh review; it boards a later train`,
    };
  });
}

// Runs `work` in a scratch worktree detached at `commit`, then removes it.
function inScratchTree(cwd, commit, work) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'merge-train-'));
  const tree = path.join(scratch, 'tree');
  try {
    git(cwd, ['worktree', 'add', '--quiet', '--detach', tree, commit]);
    try {
      return work(tree);
    } finally {
      git(cwd, ['worktree', 'remove', '--force', tree], { allowFail: true });
      git(cwd, ['worktree', 'prune'], { allowFail: true });
    }
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

function reproducesBump(cwd, manifest, commit, parent, main) {
  const { argv } = trainBump(cwd, manifest, parent, main);
  if (!argv) return 'the train has no bump to make, so a plain commit is not allowed';
  try {
    return inScratchTree(cwd, parent, tree => {
      runBump(tree, argv);
      git(tree, ['add', '--all']);
      const made = git(tree, ['write-tree']).stdout;
      const recorded = git(cwd, ['rev-parse', `${commit}^{tree}`]).stdout;
      return made === recorded ? '' : 'the last commit differs from a fresh run of the bump command';
    });
  } catch (error) {
    return error instanceof TrainError ? error.message : String(error);
  }
}

// The tree of a fresh build of the current members on `main`: each reviewed head merged in manifest
// order (the order the train boarded them), with generated files rebuilt as build rebuilds them, then,
// with `bump`, one bump at the level of its notes against main. A member that does not merge onto main that way is
// named instead.
function freshBuildTree(cwd, manifest, main, bump) {
  try {
    return inScratchTree(cwd, main, tree => {
      for (const member of manifest.members) {
        const merged = merges.replay(tree, member.head, memberMessage(member));
        if (!merged.ok) return { tree: null, reason: `#${member.pr} does not merge cleanly onto main${merged.why}` };
      }
      const { argv } = bump ? trainBump(tree, manifest, 'HEAD', main) : {};
      if (argv) { runBump(tree, argv); git(tree, ['add', '--all']); }
      return { tree: git(tree, ['write-tree']).stdout };
    });
  } catch (error) {
    return { tree: null, reason: error.message };
  }
}

// Landing equivalence (see the header): the problems, or none when `head`'s tree equals a fresh
// build of the members on `main`. A stacked train has no bump until catchup, so its build takes none.
function landingEquivalence(cwd, manifest, main, head, bump = !manifest.stacked) {
  const fresh = freshBuildTree(cwd, manifest, main, bump);
  if (!fresh.tree) return [`a fresh build of the members on main fails (${fresh.reason}): rebuild the train on main`];
  const actual = git(cwd, ['rev-parse', `${head}^{tree}`]).stdout;
  if (fresh.tree === actual) return [];
  const files = git(cwd, ['diff-tree', '-r', '--name-only', fresh.tree, actual]).stdout.split('\n').filter(Boolean);
  return [`the train differs from a fresh build of its members on main (${files.slice(0, 5).join(', ')}${files.length > 5 ? ', ...' : ''}): landing it would not equal merging those members on main, so it could undo merged work; rebuild the train on main`];
}

function verify(cwd, manifest, options) {
  const main = resolve(cwd, options.main, '--main');
  const head = resolve(cwd, options.head || '', '--head');
  const problems = [];
  const byHead = new Map(manifest.members.map(member => [member.head, member]));
  const left = boardedThenEjected(manifest);
  const leftByHead = new Map(left.map(entry => [entry.head, entry]));
  const catchups = new Map((manifest.catchups || []).map(entry => [entry.commit, entry.regenerated]));
  const reverts = new Map(recordedReverts(manifest).map(revert => [revert.commit, revert]));
  const undone = new Set([...reverts.values()].map(revert => revert.of));
  const seen = new Map();
  const listed = git(cwd, ['rev-list', '--first-parent', '--reverse', '--parents', `${main}..${head}`]).stdout;
  const commits = listed ? listed.split('\n').map(line => line.trim().split(/\s+/)) : [];
  if (!commits.length) problems.push('the train holds nothing that main does not');
  const position = new Map(commits.map(([commit], index) => [commit, index]));
  const onBoard = new Map(); // boarding merge commit -> member or ejected entry, while it is not reverted
  const plain = []; // bump commits, by index
  const reverted = new Set();
  const seenReverts = new Set();
  commits.forEach(([commit, ...parents], index) => {
    const short = commit.slice(0, 12);
    if (parents.length === 2) {
      const [first, second] = parents;
      const member = byHead.get(second) || leftByHead.get(second);
      if (!member && !isAncestor(cwd, second, main)) {
        problems.push(`${short} merges ${second.slice(0, 12)}, which is neither a member's reviewed head nor main`);
        return;
      }
      if (member) {
        if (seen.has(member.pr)) problems.push(`#${member.pr} boards twice`);
        seen.set(member.pr, commit);
        onBoard.set(commit, member);
        if (leftByHead.has(second) && member.merge !== commit) problems.push(`${short} boards ejected #${member.pr}, but its recorded boarding merge is ${member.merge.slice(0, 12)}`);
      }
      const clean = cleanMergeTree(cwd, first, second);
      const recorded = member ? member.regenerated : catchups.get(commit);
      if (recorded) problems.push(...merges.problems(cwd, commit, [first, second], { what: member ? `#${member.pr}` : 'the catch-up with main', recorded, clean, catchUp: !member }));
      else if (!clean) problems.push(`${short} is a merge Git cannot make cleanly: a hand-resolved conflict is not allowed`);
      else if (clean !== git(cwd, ['rev-parse', `${commit}^{tree}`]).stdout) problems.push(`${short} differs from Git's own clean merge: the merge was edited`);
      return;
    }
    if (parents.length > 2) { problems.push(`${short} merges more than two commits at once`); return; }
    const revert = reverts.get(commit);
    if (revert) {
      seenReverts.add(commit);
      const where = position.get(revert.of);
      if (where === undefined || where >= index) { problems.push(`${short} reverts ${revert.of.slice(0, 12)}, which is not an earlier commit of this train`); return; }
      if (reverted.has(revert.of)) { problems.push(`${short} reverts ${revert.of.slice(0, 12)} a second time`); return; }
      const target = onBoard.get(revert.of);
      if (target && target !== revert.entry) { problems.push(revert.entry ? `${short} reverts the boarding of #${target.pr}, but the revert is recorded for #${revert.entry.pr}` : `${short} reverts the boarding of #${target.pr}, but it is recorded as a bump revert`); return; }
      if (!target && !plain.includes(where)) { problems.push(`${short} reverts ${revert.of.slice(0, 12)}, which is neither a boarding merge nor a bump`); return; }
      reverted.add(revert.of);
      onBoard.delete(revert.of);
      const clean = cleanRevertTree(cwd, revert.of, parents[0]);
      if (!clean) problems.push(`${short} is a revert Git cannot make cleanly: a hand-resolved revert is not allowed`);
      else if (clean !== git(cwd, ['rev-parse', `${commit}^{tree}`]).stdout) problems.push(`${short} differs from Git's own revert of ${revert.of.slice(0, 12)}: the revert was edited`);
      return;
    }
    plain.push(index);
    // A bump the train reverted later was made on the main it held then, which a catch-up may have moved past.
    const on = undone.has(commit) ? git(cwd, ['merge-base', main, commit]).stdout : main;
    const reason = reproducesBump(cwd, manifest, commit, parents[0], on);
    if (reason) problems.push(`${short}: ${reason}`);
  });
  const last = commits.length - 1;
  for (const index of plain) {
    if (index !== last && !reverted.has(commits[index][0])) {
      problems.push(`${commits[index][0].slice(0, 12)} is a commit of its own inside the train: only member merges, recorded eject reverts and one last bump commit are allowed`);
    }
  }
  for (const member of manifest.members) {
    if (!seen.has(member.pr)) problems.push(`#${member.pr} at ${member.head.slice(0, 12)} is not on the train`);
    for (const reason of unrestoredEjects(cwd, main, member.head, member.pr)) problems.push(`#${member.pr}: ${reason}`);
    for (const entry of left) {
      if (isAncestor(cwd, entry.head, member.head)) problems.push(`#${member.pr} is built on ejected #${entry.pr}: it cannot land without the change it was reviewed on; eject it too`);
    }
  }
  // A carried pull request boards inside its carrier's head: never on
  // main, never by a merge of its own (a merge of its head is refused above as no member's).
  for (const entry of manifest.carried || []) {
    const by = manifest.members.find(member => member.pr === entry.by);
    if (!isAncestor(cwd, entry.head, by.head)) problems.push(`#${entry.pr} is listed as carried by #${entry.by}, but #${entry.by}'s head does not hold it: rebuild the train`);
    for (const reason of unrestoredEjects(cwd, main, entry.head, entry.pr)) problems.push(`#${entry.pr}: ${reason}`);
  }
  for (const entry of landing(manifest)) {
    if (isAncestor(cwd, entry.head, main)) problems.push(`#${entry.pr} is already on main: drop it from this train and rebuild it`);
  }
  // A pull request build ejected (never boarded) that a member's head holds lands with the train anyway.
  for (const entry of (manifest.ejected || []).filter(row => !row.merge && SHA.test(row.head || '') && !isAncestor(cwd, row.head, main))) {
    const by = manifest.members.find(member => isAncestor(cwd, entry.head, member.head));
    if (by) problems.push(`ejected #${entry.pr} is inside the train (#${by.pr}'s head holds it): GitHub would mark it merged when the train lands; rebuild the train, which boards it as carried`);
  }
  for (const revert of manifest.rebumps || []) {
    if (!seenReverts.has(revert.commit)) problems.push(`recorded bump revert ${revert.commit.slice(0, 12)} is not on the train`);
  }
  for (const entry of left) {
    if (!reverted.has(entry.merge)) problems.push(`ejected #${entry.pr}: its boarding merge ${entry.merge.slice(0, 12)} is not reverted on the train`);
    for (const revert of entry.reverts) {
      if (!seenReverts.has(revert.commit)) problems.push(`ejected #${entry.pr}: recorded revert ${revert.commit.slice(0, 12)} is not on the train`);
    }
  }
  // A train that holds changelog notes must end in their bump, stacked or not: a stacked train runs catchup
  // first. A train that ends in a member merge, a catch-up merge or an eject revert has none.
  // eject's own pre-check (stackedNoBump) lets a stacked train through: it has no bump until catchup.
  const bumped = plain.includes(last);
  const { level, argv } = trainBump(cwd, manifest, bumped ? commits[last][1] : head, main);
  if (commits.length && !bumped && argv && !(options.stackedNoBump && manifest.stacked)) {
    problems.push('the train has no bump commit: build it on main, or run catchup on a stacked train, before verify');
  }
  if (commits.length && isAncestor(cwd, main, head)) problems.push(...landingEquivalence(cwd, manifest, main, head));
  if (commits.length && !options.strayClosings) problems.push(...commitClosings(cwd, manifest, main, head).map(entry => entry.problem));
  const overlap = memberOverlap(cwd, manifest.members, main);
  const review = overlap.length ? 'delta review of the shared files' : 'none: verify and green CI suffice';
  return { ok: problems.length === 0, head, main, members: manifest.members.map(member => member.pr), carried: (manifest.carried || []).map(entry => entry.pr), level, overlap, review, problems };
}

// verify as the command runs it (TrainStack verified).
const verifyTrain = (cwd, manifest, options) => stack.verified(cwd, manifest, options, { verify, resolve });

// Files that two or more members change, each counted from where that member left main. A train
// with none needs no review of its own once verify passes and CI is green; shared files get a
// short delta review, because each member's review saw only its own change to them. A file the train
// rebuilds counts only for a change outside what its generator writes (toolkit-merge-train-regen.cjs):
// the sources it is built from are listed as shared in its place.
function memberOverlap(cwd, members, main) {
  const owners = new Map();
  for (const member of members) {
    const base = git(cwd, ['merge-base', main, member.head]).stdout;
    const listed = git(cwd, ['diff', '--name-only', '-z', '--no-renames', base, member.head]).stdout;
    for (const file of listed.split('\0').filter(Boolean)) {
      if (!merges.changesHandWritten(cwd, file, base, member.head)) continue;
      owners.set(file, [...(owners.get(file) || []), member.pr]);
    }
  }
  return [...owners].filter(([, prs]) => prs.length > 1).map(([file, prs]) => ({ file, members: prs })).sort((a, b) => a.file.localeCompare(b.file));
}

// Every commit message the train would carry to main, read for closing words (toolkit-merge-train-closing.cjs):
// { pr, problem } each. `closers` are the pull requests whose Closes lines count, `again` the step that checks one added.
function commitClosings(cwd, manifest, main, head, { closers = landing(manifest), without = held => rebuildWithout(held, landing(manifest)), finished, again } = {}) {
  // A carried pull request's own commits are also inside its carrier's head: it is named first, as their author.
  const aboard = [...(manifest.carried || []), ...manifest.members, ...boardedThenEjected(manifest).map(entry => ({ ...entry, ejected: true }))];
  const commits = git(cwd, ['log', '--format=%x1e%H%x00%B', `${main}..${head}`]).stdout.split('\x1e').filter(Boolean)
    .map(record => { const [sha, message = ''] = record.split('\0'); return { sha: sha.trim(), message }; });
  return new ClosingWords(manifest.repository, closers).commits(commits, { aboard, holds: (sha, held) => isAncestor(cwd, sha, held), without, finished, again });
}

// The manifest's ejected rows as plain table cells (a pull request number, a full SHA, a fixed reason).
function ejectedRows(manifest) {
  if (!Array.isArray(manifest.ejected)) return [];
  return manifest.ejected.filter(row => row && Number.isInteger(row.pr) && row.pr > 0)
    .map(row => ({ pr: row.pr, head: SHA.test(row.head || '') ? row.head : 'unknown', reason: String(row.reason || 'no reason recorded').replace(/[|\r\n`]/g, ' ').slice(0, 300) }));
}

const ownerTest = member => /^UAT: OWNER_TEST_NEEDED\b/.test(member.uat.trim());

// One `Rows #<task>:` line for each task the members' Rows lines name (PR 1935 G2 M2), in task order with
// its rows in row order: a row any member settles whole is whole, else `(part)`; `none` only where no member
// names a row. A task where one member takes a row back `(undo)` that another builds gets no line, so a
// closing word on it is refused and those members land on their own.
function trainRowsLines(members) {
  const tasks = new Map();
  for (const member of members) for (const line of member.rows || []) {
    const parsed = parseRowsLine(line.trim());
    const items = tasks.get(parsed.task) || new Map();
    for (const item of parsed.items) items.set(item.id, [...(items.get(item.id) || []), item.kind]);
    tasks.set(parsed.task, items);
  }
  return [...tasks].sort((a, b) => a[0] - b[0]).flatMap(([task, items]) => {
    const ids = [...items].sort((a, b) => a[0] - b[0]);
    if (ids.some(([, kinds]) => kinds.includes('undo') && kinds.some(kind => kind !== 'undo'))) return [];
    return [`Rows #${task}: ${ids.length ? ids.map(([id, kinds]) => (kinds.includes('done') ? `${id}` : `${id} (${kinds[0]})`)).join(', ') : 'none'}`];
  });
}

// A carried pull request counts in the body like a member: its
// table row, tier, link lines, Rows lines, UAT and Agent UAT lines and pack changes, since
// GitHub marks it merged with the train.
function body(manifest) {
  const members = landing(manifest);
  const carried = manifest.carried || [];
  const tests = members.filter(ownerTest);
  // The Agent UAT line says PASSED only from each owner-test member's own line, naming its evidence.
  const missing = tests.find(member => member.agent_uat === undefined);
  if (missing) throw new TrainError(NO_AGENT_UAT(missing.pr), 1);
  const agentLine = tests.length
    ? `Agent UAT: PASSED (${tests.map(member => `#${member.pr}: ${autoMerge.agentUatVerdict(member.agent_uat).evidence}`).join('; ')})`
    : null;
  const uat = tests.length
    ? `UAT: OWNER_TEST_NEEDED (each member's own test after the merge: ${tests.map(member => `#${member.pr}`).join(', ')})`
    : `UAT: NOT_REQUIRED (no member needs an owner test: ${members.map(member => `#${member.pr}`).join(', ')})`;
  // Merges whose conflicts were only in Toolkit-generated files, which the train rebuilt.
  const rebuilt = [...manifest.members.filter(member => member.regenerated).map(member => [`#${member.pr}`, member.regenerated]),
    ...(manifest.catchups || []).map(entry => ['catch-up with main', entry.regenerated])];
  const lines = [
    '## Merge train',
    '',
    `Lands ${members.length} reviewed pull requests in one CI run. Each member boarded at the exact head its review passed; the train adds only its own merge commits and, where their changelog notes call for a release, one version bump commit.`,
    ...carried.flatMap(entry => ['', `#${entry.pr} boarded inside #${entry.by}'s head (carried): GitHub marks it merged with the train, so it counts here like a member.`]),
    '',
    '| Member | Reviewed head | Tier | Review |',
    '|---|---|---|---|',
    ...members.map(member => `| #${member.pr} | \`${member.head}\` | ${member.tier} | ${member.g2}${member.by ? ` (carried by #${member.by}: its head holds #${member.pr}'s)` : ''} |`),
    '',
    ...(rebuilt.length ? [
      `Rebuilt files: ${rebuilt.map(([what, files]) => `${what}: ${files.join(', ')}`).join('; ')} (Toolkit-generated: the train rebuilt them from the combined sources).`,
      '',
    ] : []),
    ...boardedThenEjected(manifest).flatMap(entry => [
      `Ejected: #${entry.pr} at \`${entry.head.slice(0, 12)}\` (${entry.reason || 'no reason recorded'}); its boarding is reverted by \`${entry.reverts.find(revert => revert.of === entry.merge).commit.slice(0, 12)}\`, so it does not land with this train.`,
      '',
    ]),
    `Tier: ${trainTier(members)}`,
    uat,
    // The body check asks an owner-test body for its agent UAT line.
    ...(agentLine ? [agentLine] : []),
    '',
    // A Closes line would close its issue before the owner's test, which the issue-closure guard
    // refuses; on such a train it becomes Refs, and the member's own Closes line closes the issue
    // when the train lands, since GitHub treats the member as merged.
    // Each link line names its member and that member's own UAT state, so the issue-closure guard
    // and a reader can tell which member answers for the issue.
    ...members.flatMap(member => {
      const note = `member #${member.pr}, UAT: ${UAT_LINE.exec(member.uat.trim())[1]}`;
      return (member.links || []).map(line => line.trim()).map(line => (tests.length && !/^Refs /.test(line)
        ? `Refs ${line.replace(/^\S+ /, '')} (${note}; closed by #${member.pr}'s own closing line when the train lands)`
        : `${line} (${note})`));
    }),
    // The members' Rows lines, so the closing check reads the train's Closes lines as it reads each member's.
    ...trainRowsLines(members).flatMap((line, index) => (index ? [line] : ['', line])),
  ];
  // Members that left after boarding have their own Ejected: line above; this table is for those that never boarded.
  const ejected = ejectedRows({ ejected: (manifest.ejected || []).filter(row => !(row && row.merge)) });
  if (ejected.length) {
    lines.push('', '### Ejected', '', 'These did not board. The merging agent lands each on its own or rejoins it to the next train; none is left behind.', '',
      '| Pull request | Head | Reason | Next step |', '|---|---|---|---|',
      ...ejected.map(row => `| #${row.pr} | \`${row.head}\` | ${row.reason} | ${ejectedNext([row])[0].replace(/^#\d+: /, '').replace(/ \(.*\)$/, '')} |`));
  }
  // Hook-pack rows a member changed stay explained on the train, or the pack check fails it.
  const pack = members.flatMap(member => (member.pack_changes || []).map(line => line.trim()));
  if (pack.length) lines.push('', '## Pack changes', '', ...pack);
  while (lines[lines.length - 1] === '') lines.pop();
  return `${lines.join('\n')}\n`;
}

function split(manifest, prefix) {
  if (manifest.members.length < 2) throw new TrainError('a train of one member cannot split; that member is the culprit', 1);
  const half = Math.ceil(manifest.members.length / 2);
  const halves = [manifest.members.slice(0, half), manifest.members.slice(half)];
  const files = halves.map((members, index) => {
    const file = `${prefix}-${index === 0 ? 'a' : 'b'}.json`;
    // A carried pull request goes with the member that carries it.
    const carried = withCarried(manifest, members).slice(members.length);
    fs.writeFileSync(file, `${JSON.stringify({ ...manifest, members, carried: carried.length ? carried : undefined, ejected: undefined }, null, 2)}\n`);
    return { file, members: members.map(member => member.pr) };
  });
  return { ok: true, halves: files };
}

// A pull request as land reads it, { state, head, body, base, title, branch }: --live's entry for it, or GitHub's REST answer.
function livePr(repository, number, liveFile) {
  if (liveFile) {
    const facts = JSON.parse(fs.readFileSync(liveFile, 'utf8'))[String(number)];
    if (!facts) throw new TrainError(`--live has no entry for #${number}`);
    return { state: facts.state, head: facts.head, body: facts.body, base: facts.base, title: facts.title, branch: facts.branch };
  }
  if (!repository) throw new TrainError('land needs "repository" in the manifest to read pull requests');
  // REST, not `gh pr view`: some hosts (cloud sessions among them) refuse GitHub's GraphQL API.
  const result = spawnSync('gh', ['api', `repos/${repository}/pulls/${number}`], { encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  if (result.error || result.status !== 0) throw new TrainError(`could not read #${number}: ${result.error ? result.error.message : (result.stderr || '').trim()}`);
  const value = JSON.parse(result.stdout);
  return { state: value.merged ? 'MERGED' : String(value.state || '').toUpperCase(), head: value.head && value.head.sha, body: typeof value.body === 'string' ? value.body : '', base: value.base && value.base.ref, title: typeof value.title === 'string' ? value.title : '', branch: value.head?.ref };
}

// The check contexts at `sha` (required-checks.cjs): --live's "checks", "workflow_runs" and "statuses"
// for that SHA (its "main_checks", "main_workflow_runs" and "main_statuses" for main's head, `sha`
// null), else GitHub's (REST). { contexts }, with contexts null when they cannot be read and `refused`
// set when GitHub refused the workflow runs (the sign-in lacks the Actions (read) permission).
function commitChecks(manifest, sha, options, main = false) {
  try {
    if (options.live) return { contexts: finder.liveChecks(JSON.parse(fs.readFileSync(options.live, 'utf8')), main ? null : sha) };
    return { contexts: manifest.repository ? finder.readCommitChecks(manifest.repository, sha) : null };
  } catch (error) { return { contexts: null, refused: error.code === requiredChecks.RUNS_REFUSED_CODE }; }
}

// Why the checks at `sha` could not be read, for a refusal line.
const unreadChecks = read => (read.refused ? requiredChecks.RUNS_REFUSED.replace(/\.$/, '') : 'read them again');

const requiredChecksOf = (cwd, options) => governance.mergedBinding(cwd, options.registryOptions || {})?.required_checks || [];

// Whether main's CI is still running at `main`: { state: 'running', 'done' or 'unread', why } (why: what
// to do when unread). Required checks: the merged binding's (all when none), each from its own default-branch
// workflow file (finder mainRunning); --live's "main_committed_at" stands in for the commit's own time.
function mainCiState(cwd, manifest, main, options) {
  let committedAt;
  if (options.live) committedAt = JSON.parse(fs.readFileSync(options.live, 'utf8')).main_committed_at || null;
  else {
    const time = git(cwd, ['show', '-s', '--format=%cI', main], { allowFail: true });
    if (time.status !== 0 || !Number.isFinite(Date.parse(time.stdout))) return { state: 'unread', why: 'read them again' };
    committedAt = time.stdout;
  }
  const read = commitChecks(manifest, main, options, true);
  if (!read.contexts) return { state: 'unread', why: unreadChecks(read) };
  const required = requiredChecksOf(cwd, options);
  const producers = required.length ? protection.mergedProducers(cwd, required, options.registryOptions || {}) : null;
  return { state: finder.mainRunning(read.contexts, required, { committedAt, producers }) ? 'running' : 'done' };
}

// Why the train pull request's own required checks at `head` do not allow the merge, or null: every
// check the merged binding lists must read GREEN there (required-checks.cjs), so a red, running,
// missing or unreadable check refuses even where GitHub enforces nothing.
function trainChecksProblem(cwd, manifest, head, options) {
  const required = requiredChecksOf(cwd, options);
  if (!required.length) return 'the merged binding lists no required check, so nothing shows the train passes CI: set the required checks (refresh governance), then land';
  const checks = commitChecks(manifest, head, options);
  if (!checks.contexts) return `the train pull request's checks at ${head.slice(0, 12)} could not be read: ${unreadChecks(checks)}, then land`;
  // Each required check passes only from its own workflow file on the default branch (required-checks.cjs).
  const producers = protection.mergedProducers(cwd, required, options.registryOptions || {});
  const read = requiredChecks.evaluate({ head, rollupOid: head, contexts: checks.contexts, required, producers });
  if (read.state === 'GREEN') return null;
  if (read.reason === 'PRODUCERS_UNREADABLE') return `the default branch's workflow files could not be read here (git at the commit the merged binding was read from), so no required check reads green at ${head.slice(0, 12)}: run refresh governance, then land`;
  const parts = [['failed', read.failing], ['still running', read.pending], ['with no GitHub Actions run from its own workflow file', read.missing], ['unreadable', read.unknown]]
    .filter(([, names]) => names.length).map(([word, names]) => `${names.join(', ')} ${word}`);
  return `the train pull request's required checks are not green at ${head.slice(0, 12)} (${parts.join('; ')}): land once they are green`;
}

// The member's live UAT line, judged by the auto-merge check, against the line its manifest
// carries into the train body. Strictness: OWNER_TEST_NEEDED above NOT_REQUIRED and PASSED.
function memberUatProblem(member, facts) {
  if (typeof facts.body !== 'string') throw new TrainError(`--live has no body for #${member.pr}: land reads each member's live UAT line and never takes a missing one as NOT_REQUIRED`);
  const live = autoMerge.uatVerdict(facts.body);
  if (live.state === 'absent') return `#${member.pr}: UAT verdict missing in its live body${live.problem ? ` (${live.problem})` : ''}: add its UAT: line, then rebuild the manifest from find`;
  if (!live.mergeable) return `#${member.pr}: UAT verdict invalid: ${live.problem}; fix the line, then rebuild the manifest from find`;
  const recorded = UAT_LINE.exec(member.uat.trim())[1];
  if (live.state === 'OWNER_TEST_NEEDED' && recorded !== 'OWNER_TEST_NEEDED') {
    return `#${member.pr}: the manifest records UAT ${recorded}, weaker than its live OWNER_TEST_NEEDED: rebuild the manifest from find so the owner's test stays owed`;
  }
  // An owner-test member's Agent UAT: PASSED line, which the train body names: in the manifest, and still
  // in its live body (a line removed after find is weaker, as a UAT line would be).
  if (recorded === 'OWNER_TEST_NEEDED') {
    if (member.agent_uat === undefined) return `#${member.pr}: owes an owner test, but the manifest records no Agent UAT: PASSED line for it: rebuild the manifest from find, which reads its line`;
    const agent = autoMerge.agentUatVerdict(facts.body);
    if (!agent.passed) return `#${member.pr}: its live body has no Agent UAT: PASSED (<evidence>) line (has ${agent.has}), though the manifest records one: put the line back, or rebuild the manifest from find`;
    if (agent.line !== autoMerge.agentUatVerdict(member.agent_uat).line) return `#${member.pr}: its live Agent UAT: PASSED line names other evidence than the manifest records, so the train body would name old evidence: copy its live line into the manifest's agent_uat for #${member.pr}, then update the train pull request body from body`;
  }
  return null;
}

function land(cwd, manifest, options) {
  if (!Number.isInteger(options.pr) || options.pr <= 0) throw new TrainError('--pr must be the train pull request number');
  if (!SHA.test(options.head || '')) throw new TrainError('--head must be the train pull request head as a full SHA');
  // A stacked train never lands; its step is catchup, never a rebuild. It is judged from the train below while
  // that train's head is inside it (from main its commits read as foreign), so the other problems are its own.
  const main = resolve(cwd, options.main, '--main');
  const judged = stack.judged(cwd, manifest, main, resolve(cwd, options.head, '--head'));
  const below = judged.stacked && judged.onto && isAncestor(cwd, judged.onto.head, options.head) ? judged.onto.head : main;
  const checked = verify(cwd, judged, { ...options, main: below });
  const problems = [...checked.problems, ...(judged.stacked ? [stack.steps.stackedLine(judged.onto, true)] : [])];
  const mainCi = mainCiState(cwd, manifest, main, options);
  if (mainCi.state !== 'done') problems.push(mainCi.state === 'running'
    ? `main's required checks are still running at ${main.slice(0, 12)}: the train takes joiners until they finish (find, then join), then lands`
    : `main's checks at ${main.slice(0, 12)} could not be read: ${mainCi.why}, then land`);
  const moved = !judged.stacked && !isAncestor(cwd, main, checked.head);
  if (moved) problems.push(`main moved since the train was built: ${CATCH_UP(options)}; land once its CI passes at the new head`);
  const train = livePr(manifest.repository, options.pr, options.live);
  if (train.state !== 'OPEN') problems.push(`the train pull request #${options.pr} is ${train.state}`);
  if (train.head !== options.head) problems.push(`the train pull request head is ${String(train.head).slice(0, 12)}, not ${options.head.slice(0, 12)}`);
  const checksProblem = trainChecksProblem(cwd, manifest, options.head, options);
  if (checksProblem) problems.push(checksProblem);
  else {
    // The merged binding may not list every check GitHub requires, so GitHub's own answer counts too.
    const state = options.live ? new finder.LiveFacts(options.live).mergeState(options.pr) : finder.readMergeState(manifest.repository, options.pr);
    if (!finder.MERGES.includes(state) && !(moved && ['behind', 'dirty'].includes(state))) problems.push(mergeStateLine(state, { pr: options.pr, head: options.head, branch: train.branch, repository: manifest.repository }, options));
  }
  // A carried pull request is checked as a member is: GitHub marks it
  // merged with the train.
  const words = new ClosingWords(manifest.repository, landing(manifest));
  const owner = new LandingOwner({ cwd, manifest, main: checked.main, options });
  for (const member of landing(manifest)) {
    const facts = livePr(manifest.repository, member.pr, options.live);
    if (facts.state !== 'OPEN') problems.push(`#${member.pr} is ${facts.state}`);
    if (facts.head !== member.head) {
      problems.push(member.by ? `#${member.pr} (carried by #${member.by}) moved to ${String(facts.head).slice(0, 12)} after boarding: rebuild the train once its review passes the new head`
        : `#${member.pr} moved to ${String(facts.head).slice(0, 12)} after boarding: eject it until its review passes the new head`);
    }
    if (!owner.listed && member.tier === 'RISKY' && !member.owner_ok) problems.push(`#${member.pr} is RISKY and has no owner merge OK recorded`);
    const uat = memberUatProblem(member, facts);
    if (uat) problems.push(uat);
    problems.push(...words.live(member.pr, facts));
  }
  problems.push(...words.live(null, train));
  // An ejected member's commits stay in the train, reverted: GitHub marks its pull request merged
  // when the train lands if its live head is any commit the train holds.
  for (const entry of boardedThenEjected(manifest)) {
    const facts = livePr(manifest.repository, entry.pr, options.live);
    if (facts.state === 'OPEN' && SHA.test(facts.head || '') && isAncestor(cwd, facts.head, options.head)) {
      problems.push(`ejected #${entry.pr} is still open at ${facts.head.slice(0, 12)}, which the train carries: GitHub would mark it merged; push its next commit or close it first`);
    }
  }
  // Any other open pull request the train holds and does not list would be marked merged too.
  const { open, problem } = openPulls(cwd, manifest, options, 'land');
  const aboard = new Set(landing(manifest).map(entry => entry.pr));
  if (problem) problems.push(problem);
  else {
    problems.push(...offBase(options.pr, train.base, open.defaultBranch));
    // Listed means on the train (members, carried) or ejected after boarding (checked above). A row the
    // train ejected before it boarded is judged by its live head: one moved inside a member lands
    // uncounted, so it refuses like an unlisted one. The step rebuilds this train's manifest on a new branch.
    const before = new Set((manifest.ejected || []).filter(entry => !entry.merge).map(entry => entry.pr));
    const branch = (open.pulls.find(pull => pull && pull.number === options.pr) || {}).head?.ref || null;
    problems.push(...stowaways(cwd, open, checked.main, [...landing(manifest), ...boardedThenEjected(manifest).map(entry => ({ pr: entry.pr, head: entry.head, ejected: true }))],
      { listed: new Set([...aboard, ...boardedThenEjected(manifest).map(entry => entry.pr)]), aboard, ejected: before, rebuild: { manifest: options.manifest, ...rebuildOf({ pr: options.pr, branch }) } }));
  }
  // Under an always-ask list (owner-ask.cjs) each member that asks by itself needs the owner's OK, whatever its tier.
  const asking = !owner.listed ? landing(manifest).filter(member => member.tier === 'RISKY').map(member => member.pr) : problem ? [] : owner.asking({ open, train });
  const noOk = landing(manifest).filter(member => asking.includes(member.pr) && !member.owner_ok).map(member => member.pr);
  if (owner.listed) for (const number of noOk) problems.push(`#${number} asks for the owner and has no owner merge OK recorded: ${owner.why(number).join('; ')}`);
  const route = problems.length ? {} : owner.route({ open, train });
  const merge = problems.length ? null : { repository: manifest.repository || '', pr: options.pr, head: options.head, method: 'merge commit', ...route };
  const card = noOk.length && manifest.repository ? require('./toolkit-merge-hold.cjs').mergeCard(manifest.repository, options.pr, options.head) : null;
  return {
    ok: problems.length === 0,
    pr: options.pr,
    head: options.head,
    members: checked.members,
    carried: checked.carried,
    problems,
    merge,
    ...(merge ? { merge_step: mergeStep(merge) } : {}),
    ...(noOk.length ? { next: [ownerOkStep({ card, pr: options.pr, head: options.head, manifest: options.manifest, members: noOk, risky: !owner.listed, blocked: problems.length > noOk.length })] } : {}),
    steps: problems.length ? [] : afterLanding(cwd, manifest, options),
  };
}

// The merge itself, said plainly. Route owner: the merge guard's own ask is the one ask, so the agent
// runs the exact merge and follows the refusal (it asks for a train by its members with task auto-merge on
// too, toolkit-train-owner.cjs). Where no guard is known to run, the agent asks first and runs the merge on
// the owner's yes. The owner is never sent to click Merge on GitHub,
// except where the guard cannot record the answer, and then the agent says why.
function mergeStep(merge) {
  // The exact shape the merge hold and the owner's auto mode rule allow: no --repo, alone, in this folder.
  const command = `${LandingCommands.merge(merge.pr, merge.head)} (alone, in this repository's folder)`;
  const check = landedCheck(merge.pr);
  const refused = commands.refused(merge.pr, merge.head);
  if (merge.route === 'auto') return `run ${command} with no ask, then ${check}, and post one short notice once it reports: what landed, main's push checks result, its effect and how to undo it; ${refused}`;
  const step = `Where a merge guard is known to run, give its external effects, then run it yourself with no question of your own: the guard refuses it and asks the owner with its card (else the typed line it names). With no guard known to run, ask the owner "Merge PR ${merge.pr}?" with its external effects and run it yourself on their yes`;
  return `the merge is ${command}. ${step}. Never tell the owner to click Merge on GitHub: only where the guard cannot record their answer, say why and ask them to merge it there at ${merge.head.slice(0, 12)}. Once it has merged, ${check}; ${refused}`;
}

// The landed check (toolkit-landed-check.cjs) after a merge: main's push checks at the landed commit, in
// one background wait, with a red main reported the same turn before anything else lands on it.
function landedCheck(pr) {
  return `start ${commands.node('toolkit-landed-check.cjs', `--pr ${pr} --wait 45`)} as one background wait (it reads main's push checks at the landed commit) and report a red main this turn, naming the failing jobs it names, before the next train or merge lands on it`;
}

// The owed steps once the train has merged (the landed check is started by the merge step, merge_step),
// so stories and clean-up are not forgotten: the closing
// story on the train and each member, the sessions to archive, and the worktrees and branches left
// at the train or a member head. It only prints lines; it removes nothing.
function afterLanding(cwd, manifest, options) {
  const lands = landing(manifest);
  const all = lands.map(member => `#${member.pr}`);
  const owed = lands.filter(member => /^UAT: OWNER_TEST_NEEDED\b/.test(member.uat.trim())).map(member => `#${member.pr}`);
  const done = all.filter(pr => !owed.includes(pr));
  // Each owner-test member owes its agent UAT the moment it lands (gate rules, UAT): its start is a
  // landing step, recorded on its tasks, so the controller's turn end stops until it is (owed check).
  const tasksOf = member => [...new Set((member.links || []).map(line => /#(\d+)/.exec(line)).filter(Boolean).map(match => `#${match[1]}`))];
  const agentUat = owed.length
    ? [...lands.filter(member => owed.includes(`#${member.pr}`)).map(member => {
      const tasks = tasksOf(member);
      return `agent UAT owed: #${member.pr}${tasks.length ? ` (task ${tasks.join(', ')})` : ''}: start it in its own lane now, in parallel with the gate lane, with the line Agent UAT: #<task> at <the head its UAT is recorded at> in its brief, then record STARTED on ${tasks.length ? 'each task' : 'its task'}: ${commands.programme('update --issue <n> --patch <file>')} with private.agent_uat state STARTED at the head its UAT is recorded at; the landing is not done until it is recorded`;
    }), ...(done.length ? [`agent UAT: none owed: ${done.join(', ')}`] : [])]
    : ['agent UAT: none owed'];
  const steps = [
    `closing stories, once GitHub shows the merge: on train #${options.pr} and on each member (${all.join(', ')}), ${commands.programme('closing-comment --pr <n> --body-file <story file> --dry-run')}, then the same without --dry-run (closing-comments playbook)`,
    ...agentUat,
    owed.length
      ? `sessions: archive this train's lane${done.length ? ` and the finished gate sessions of ${done.join(', ')}` : ''}; keep ${owed.join(', ')}'s until the owner test passes`
      : `sessions: archive this train's lane and the finished gate sessions of ${all.join(', ')}`,
  ];
  return [...steps, ...worktreeSteps(cwd, new Set([options.head, ...lands.map(member => member.head)]))];
}

// The remove lines for each linked worktree whose commit is the train or a member head. Run from the
// primary checkout once the merge is in; `git worktree remove` and `git branch -d` refuse unsaved or
// unmerged work by themselves. Worktrees a host made are left to the host.
function worktreeSteps(cwd, heads) {
  const listed = git(cwd, ['worktree', 'list', '--porcelain'], { allowFail: true });
  if (listed.status !== 0) return ['worktrees: could not list them here; check the lane worktrees by hand'];
  const [primary, ...linked] = residue.parseWorktrees(listed.stdout);
  if (!primary) return [];
  const lines = [];
  for (const entry of linked) {
    if (!heads.has(entry.head)) continue;
    const place = residue.placeOf(entry.path, primary.path);
    if (place === 'Claude Code' || place === 'Codex') { lines.push(`worktree ${entry.path}: made by ${place}, left to its own clean-up`); continue; }
    lines.push(`worktree: git -C "${primary.path}" worktree remove "${entry.path}"`);
    if (entry.branch && !['main', 'master'].includes(entry.branch)) lines.push(`branch: git -C "${primary.path}" branch -d ${entry.branch}`);
  }
  return lines;
}

// Who lands this train: `auto` on the repository's task auto-merge switch, or `owner` (a merge card), with every
// reason, by the one rule for when auto-merge asks the owner (owner-ask.cjs). With the switch on, the merge hold's own
// check of the pull request (toolkit-standing-merge.cjs) answers on the same facts, so `auto` is never printed where
// the hold will ask. With no always-ask list on the default branch, RISKY members keep the owner gate even with an OK
// recorded; with one, a member asks by the list, and so needs its OK, whatever its tier.
class LandingOwner {
  #cwd; #manifest; #main; #options; #answer; #scope; #standing = null; #ask = null;

  constructor({ cwd, manifest, main, options }) {
    this.#cwd = cwd;
    this.#manifest = manifest;
    this.#main = main;
    this.#options = options;
    this.#answer = governance.taskAutoMerge(cwd, options.registryOptions || {});
    this.#scope = autoMerge.eligibilityOf(cwd, main, options.head);
  }

  // Whether the default branch has an always-ask list (one that does not read included) and task auto-merge is on.
  get listed() { return this.#answer.auto_merge === 'after-gates' && Boolean(this.#scope?.ask); }

  // The members that ask by themselves, and why each does.
  asking({ open, train }) { return this.#asks({ open, train }).members; }
  why(number) { return this.#ask.reasons.filter(entry => entry.member === number).map(entry => entry.why); }

  route({ open, train }) {
    const scope = this.#scope;
    const uat = autoMerge.uatVerdict(body(this.#manifest));
    const risky = this.listed ? [] : landing(this.#manifest).filter(member => member.tier === 'RISKY').map(member => member.pr);
    const rule = facts => OwnerAsk.judge({ list: AskList.none(), ...facts }).lines;
    // Plus what only a train can lack: a readable scope, a mergeable UAT line.
    const reasons = [...rule({ autoMerge: this.#answer.auto_merge, autoMergeReason: this.#answer.reason, always: scope ? scope.reasons : [] }),
      ...(this.listed ? autoMerge.askOf(scope).lines : []),
      ...(scope ? [] : ['the train scope could not be read']),
      ...(uat.mergeable ? [] : [`the train UAT line is ${uat.state}${uat.problem ? ` (${uat.problem})` : ''}`]),
      ...rule({ risky })];
    if (this.#answer.auto_merge === 'after-gates') reasons.push(...this.#standingMerge(open).reasons(...this.#landing({ open, train })).map(entry => entry.why));
    return { route: reasons.length ? 'owner' : 'auto', route_reasons: reasons };
  }

  // A list that does not read asks for every member (owner-ask.cjs).
  #asks({ open, train }) {
    return (this.#ask ??= this.#standingMerge(open).ask(...this.#landing({ open, train }))
      || OwnerAsk.judge({ list: this.#scope.ask.list, pulls: landing(this.#manifest).map(member => ({ member: member.pr })) }));
  }

  #landing({ open, train }) {
    const { pr, head } = this.#options;
    return [{ repository: open.repository, pr, sha: head }, { number: pr, user: open.pulls.find(pull => pull?.number === pr)?.user, body: train.body }];
  }

  #standingMerge(open) {
    if (this.#standing) return this.#standing;
    const { StandingMerge } = require('./toolkit-standing-merge.cjs');
    const { GitHubTransport } = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
    const { resolveExecutable } = require('../../skills/github-program-reconciler/scripts/resolve-executable.cjs');
    const [cwd, main, { live }] = [this.#cwd, this.#main, this.#options];
    const transport = () => new GitHubTransport({ ghPath: resolveExecutable('gh', { cwd }) });
    return (this.#standing = new StandingMerge({ standing: { repository: open.repository, root: cwd, base: () => main, scope: () => this.#scope }, account: open.viewer, transport, uatVerdict: autoMerge.uatVerdict,
      facts: live ? liveTrainFacts(live, main, open.pulls) : null }));
  }
}

// A --live file's answers to what the train check asks GitHub (toolkit-train-owner.cjs GitHubTrainFacts).
function liveTrainFacts(file, main, pulls) {
  const live = new finder.LiveFacts(file);
  const comments = numbers => new Map(numbers.map(number => [number, live.comments(number)]));
  return { comments, pull: number => pulls.find(pull => pull.number === number) || null, carries: (one, other) => live.carries(one, other), resolution: (one, other) => live.resolution(one, other), issueBody: number => live.issueBody(number), read: numbers => ({ main, open: pulls.map(pull => ({ number: pull.number, head: pull.head?.sha })), comments: comments(numbers) }) };
}

// Refuses a command that starts, grows or lands a train unless merge trains are on here.
function requireTrains(cwd, options) {
  const state = governance.mergeTrain(cwd, options.registryOptions || {});
  if (state.on) {
    // While a part of the governance setup is gone (toolkit-governance-ready.cjs), trains wait; the
    // owner's own merge of each pull request does not. Unknown parts never hold.
    let held = null;
    try {
      const ready = require('./toolkit-governance-ready.cjs');
      const { result } = ready.readinessAt(cwd, options.registryOptions || {});
      if (ready.holdFor('merge-train', result) === 'refuse') held = ready.heldLine(result, 'this merge train');
    } catch { held = null; }
    if (held) throw new TrainError(`${held} Merge each ready pull request alone with the owner's merge.`, 1);
    return;
  }
  // Off by the merged binding (governance off or undecided, or the switch off): each PR merges alone.
  // Anything else (a stale or missing read, an unreadable repository) may only need a fresh read.
  const decided = ['repository-off'].includes(state.reason) || ['DISABLED', 'UNDECIDED'].includes(governance.governanceState(cwd, options.registryOptions || {}).state);
  throw new TrainError(decided
    ? `merge trains are off here (${state.reason}): they run only while governance is enabled and task_prs.merge_train is not off. Merge each ready pull request alone.`
    : `merge trains could not be confirmed on here (${state.reason}): read it again online with ${governance.governanceCommand('status')}, then retry.`, 1);
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (!COMMANDS.includes(command)) throw new TrainError(`usage: toolkit-merge-train.cjs <${COMMANDS.join('|')}> --manifest <file> ...`);
  const options = { command, main: 'origin/main', json: false };
  const takes = new Set(['--manifest', '--branch', '--main', '--onto', '--out', '--head', '--out-prefix', '--pr', '--live', '--reason', '--separate', '--add', '--replaces']);
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];
    if (arg === '--json') { options.json = true; continue; }
    if (arg === '--next-train' && command === 'find') { options.nextTrain = true; continue; }
    if (arg === '--major' && command === 'build') { options.major = true; continue; }
    if (!takes.has(arg) || index + 1 >= rest.length) throw new TrainError(`unknown or incomplete argument: ${arg}`);
    const key = arg.slice(2).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    options[key] = rest[++index];
  }
  if (!options.manifest && !['find', 'load'].includes(command)) throw new TrainError('--manifest is required');
  // find takes the pull requests to consider (the owner-approved members); the other commands one number.
  if (options.pr !== undefined && command === 'find') {
    const named = String(options.pr).split(',').map(part => part.trim());
    if (!named.every(part => /^[1-9]\d*$/.test(part)) || new Set(named).size !== named.length) {
      throw new TrainError('--pr for find takes pull request numbers separated by commas, each once, for example --pr 12,34');
    }
    options.prs = named.map(Number);
    delete options.pr;
  } else if (options.pr !== undefined) options.pr = /^\d+$/.test(options.pr) ? Number(options.pr) : -1;
  if (options.replaces !== undefined && (command !== 'build' || !/^[1-9]\d*$/.test(options.replaces))) throw new TrainError('--replaces takes, for build only, the number of the open train pull request this build rebuilds');
  if (options.replaces !== undefined) options.replaces = Number(options.replaces);
  if (command === 'load' && Object.keys(options).some(key => !['command', 'main', 'json'].includes(key))) throw new TrainError('load takes only --json');
  return options;
}

// The open-PR cap's load for the checkout at `cwd` (programme.cjs buildLoadOf): { governance: 'on', ...loadReport },
// or { governance: 'off', wait: false, line } where Toolkit's GitHub governance is off (DISABLED or
// UNDECIDED, as requireTrains decides), since no cap holds there. Governance that is ENABLED but whose
// merged binding read is stale or incomplete is no "off": assign refuses there, so the load is unknown and
// this throws, naming the governance status step; ERROR governance throws too, naming that step without the
// stale-read reason, which is not its cause. Any other read that fails throws, naming why.
// `programmeDeps` is only for tests (programme.cjs openContext's).
function readLoad(cwd, options) {
  const programme = require('../../skills/github-program-reconciler/scripts/programme.cjs');
  try {
    return { governance: 'on', ...programme.buildLoadOf(cwd, options.programmeDeps || {}) };
  } catch (error) {
    if (error.code === 'GITHUB_GOVERNANCE_OFF' && ['DISABLED', 'UNDECIDED'].includes(error.details?.governance)) {
      return { governance: 'off', wait: false, line: "Open task work: no open-PR cap here, since Toolkit's GitHub governance is off; new builds may start" };
    }
    // Only ENABLED governance waits on a fresh binding read; any other state (ERROR: an invalid merged binding,
    // or one that asks for a newer Toolkit) has a reason the status step names.
    if (error.code === 'GITHUB_GOVERNANCE_OFF' && error.details?.governance === 'ENABLED') {
      throw new TrainError(`governance is ENABLED here but programme commands cannot run yet (the merged binding read is stale or incomplete), so the open-PR cap's load is unknown and assign refuses new builds: read it again online with ${governance.governanceCommand('status')}, then retry`);
    }
    if (error.code === 'GITHUB_GOVERNANCE_OFF') {
      throw new TrainError(`governance is ${error.details?.governance || 'not readable'} here, so programme commands cannot run and the open-PR cap's load is unknown; assign refuses new builds: run ${governance.governanceCommand('status')} to see why (such as an invalid merged binding, or one that asks for a newer Toolkit), fix that, then retry`);
    }
    throw new TrainError(`the open PRs and task states could not be read (${error.code || error.message}), so the open-PR cap's load is unknown; run it again`);
  }
}

// find's load line, under its own result. With --live the other facts come from a file, so the load is
// read only when the caller brings the programme read too. A load that cannot be read is named, never
// guessed, and find goes on: assign makes the same read itself before any build starts.
function findLoad(cwd, options) {
  if (options.live && !options.programmeDeps) return {};
  try { return { load: readLoad(cwd, options).line }; } catch (error) { return { load: `not read: ${error.message}` }; }
}

// `registryOptions`, `programmeDeps` and `pullCalls` are only for tests (an isolated Toolkit user-state folder, the
// programme read's GitHub and store, and what stands in for close-replaced's calls to GitHub).
function run(argv, cwd = process.cwd(), { registryOptions, programmeDeps, pullCalls } = {}) {
  const options = { ...parseArgs(argv), ...(registryOptions ? { registryOptions } : {}), ...(programmeDeps ? { programmeDeps } : {}), ...(pullCalls ? { pullCalls } : {}) };
  if (options.command === 'load') return { ok: true, command: 'load', ...readLoad(cwd, options) };
  if (SWITCHED.includes(options.command)) requireTrains(cwd, options);
  if (options.command === 'find') {
    let found;
    try { found = finder.find(cwd, options, MAX_MEMBERS); } catch (error) { throw new TrainError(error.message); }
    return { ...found, ...findLoad(cwd, options) };
  }
  const manifest = readManifest(options.manifest);
  if (options.command === 'build') return build(cwd, manifest, options);
  if (options.command === 'join') return join(cwd, manifest, options);
  if (options.command === 'catchup') return catchup(cwd, manifest, options);
  if (options.command === 'verify') return verifyTrain(cwd, manifest, options);
  if (options.command === 'body') return { ok: true, body: body(manifest) };
  if (options.command === 'split') {
    if (!options.outPrefix) throw new TrainError('--out-prefix is required');
    return split(manifest, options.outPrefix);
  }
  if (options.command === 'eject') return eject(cwd, manifest, options);
  if (options.command === 'close-replaced') return closeReplaced(cwd, manifest, options);
  return land(cwd, manifest, options);
}

// Closes the open train pull request this manifest's train replaces, and no other (toolkit-merge-train-replace.cjs).
function closeReplaced(cwd, manifest, options) {
  if (!Number.isInteger(options.pr) || options.pr <= 0) throw new TrainError('--pr must be the new train pull request number');
  if (!manifest.repository) throw new TrainError('close-replaced needs "repository" in the manifest');
  if (options.live && !options.pullCalls) throw new TrainError('close-replaced closes a pull request on GitHub, so it reads GitHub itself: drop --live');
  const facts = options.live ? new finder.LiveFacts(options.live, manifest.repository) : new finder.GitHubFacts(manifest.repository, { batch: true });
  const survey = new finder.LandingSurvey(cwd, { facts, maxMembers: MAX_MEMBERS, registryOptions: options.registryOptions });
  return new TrainReplacement({ train: { git, isAncestor, landing, resolve, stack, stackedOn: finder.stackedOn, verify }, calls: options.pullCalls || new PullRequestCalls(manifest.repository) }).run(cwd, manifest, options, survey);
}

// A result as the command prints it without --json.
function render(result) {
  if (result.body) return result.body;
  if (result.command === 'load') return `${[result.line, ...(result.steps || []).map(step => `- ${step}`)].join('\n')}\n`;
  const lines = [result.ok ? 'OK' : 'REFUSED'];
  for (const [key, value] of Object.entries(result)) {
    if (key === 'ok' || key === 'problems' || key === 'next' || key === 'steps' || key === 'merge_step' || value === undefined) continue;
    lines.push(`${key}: ${typeof value === 'object' ? JSON.stringify(value) : value}`);
  }
  if (result.merge_step) lines.push(`Merge step: ${result.merge_step}`);
  for (const problem of result.problems || []) lines.push(`- ${problem}`);
  // build's next lines are the owed steps for the members it ejected; every other command's are its next steps.
  if ((result.next || []).length) lines.push(Array.isArray(result.ejected) && !('written' in result) ? 'Ejected, still owed:' : 'Next:', ...result.next.map(line => `- ${line}`));
  if ((result.steps || []).length) lines.push(result.merge ? 'After the merge:' : 'Next steps:', ...result.steps.map(line => `- ${line}`));
  return `${lines.join('\n')}\n`;
}

if (require.main === module) {
  const json = process.argv.includes('--json');
  try {
    const result = run(process.argv.slice(2));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : render(result));
    process.exitCode = result.ok ? 0 : 1;
  } catch (error) {
    const code = error instanceof TrainError ? error.code : 2;
    if (json) process.stdout.write(`${JSON.stringify({ ok: false, error: error.message }, null, 2)}\n`);
    else process.stderr.write(`toolkit-merge-train: ${error.message}\n`);
    process.exitCode = code;
  }
}

module.exports = { MAX_MEMBERS, TOOLKIT_BUMP, TrainError, body, build, catchup, checkManifest, eject, ejectedNext, join, land, render, run, split, trainTier, verify };
