#!/usr/bin/env node
'use strict';

// Task auto-merge check: whether a pull request may merge on the owner's standing answer (the
// app-local setup answer). It reads two things. The scope: a pull request that changes the merge
// rules themselves waits for the owner's typed merge whatever that answer says. The UAT verdict: the
// one line in the pull request body that says whether the owner must test it. The scope is read from
// the pull request's commits through git, so the controller runs it on the merge head before a merge
// and the merge hold (toolkit-merge-hold.cjs) runs both halves on this computer before letting a merge with
// no typed approval through (the UAT line as GitHub has it then, toolkit-standing-merge.cjs). In the Toolkit repository the scope half also walks the hook
// load graph (toolkit-hook-graph.cjs) at the merge base, the base tip and the head; the full check also reads whether the repository's
// governance setup is complete (toolkit-governance-ready.cjs) and waits while it is not.
//
//   node repo/scripts/toolkit-auto-merge-eligible.cjs --base <commit|origin/default-branch> --head <commit> --body-file <file|-> [--json]
//   node repo/scripts/toolkit-auto-merge-eligible.cjs --base <commit|origin/default-branch> --head <commit> --scope-only [--json]
//
// --body-file is the pull request body as GitHub has it now, saved by whoever runs the check (`gh pr
// view N --json body --jq .body`, or a connector read), or - for standard input. --scope-only reads
// the scope alone and grants no merge readiness; with neither, the check refuses to answer.
// On Windows, pipe the body straight in (`gh pr view N --json body --jq .body | node ... --body-file -`)
// or save it as UTF-8. Windows PowerShell 5.1 writes `> file` as UTF-16 with a byte order mark, which
// is read too; a body that is not text this check reads exits 2 and is never called a missing line.
// A copy of this check from before the UAT line ignores --body-file and can answer yes on scope
// alone: only a yes that names the UAT verdict counts.
//
// Exit 0: auto-merge may go ahead once the other gate conditions hold. Exit 1: it waits, with every
// reason named together (a missing or invalid verdict; each merge-rule path). Exit 2: the commits or
// the body could not be read, or the call names no mode (also waits).
//
// The UAT verdict is exactly one hand-written line at the start of a line:
//   UAT: NOT_REQUIRED (why the owner has nothing to try)
//   UAT: OWNER_TEST_NEEDED (the one thing the owner tries)
//   UAT: PASSED (the owner's OK: a link or a date)
// No line is never read as NOT_REQUIRED, and neither is a tier, a label or a green check. A missing
// or invalid line goes back to the gate that owns the pull request; it is not a question for the
// owner. OWNER_TEST_NEEDED merges too: the owner tests the installed build after the merge, and the
// task stays open, linked with Refs, until they pass it. Only the owner's own answer turns
// OWNER_TEST_NEEDED into PASSED. Lines in code fences,
// quotes and HTML comments that start a line are never read as the verdict (see uatVerdict for the
// whole subset). The line is evidence for this check, never merge authority.
//
// The merge-authority list, each for the failure it prevents: a pull request that loosens the
// rules for whether and how merges happen would otherwise merge itself on those looser rules.
//   - the programme binding, its schema and its reader: they bound governance scope;
//   - the merge hold, its helpers and this check: they enforce it on this computer;
//   - the merge train and its finder: land names the route that merges without the owner's card,
//     and the finder sets the member tiers that route reads;
//   - the controller, global and gate rules, and the Approvals section of the Projects controller
//     skill: they say when a controller may merge;
//   - CI workflows: they decide what "every required check is green" means;
//   - the permission-line pin test: a new command, subcommand or flag on a pasted line fails it,
//     so that change waits for the owner (a changed check behind an existing flag relies on review);
//   - a major version bump: a breaking release would go out unseen.
//   - the source-watch notice report: a notice pull request closes unmerged once triaged, so one
//     with a UAT line must still never merge on the standing answer.
//   - an update of a package the programme binding holds (`dependency_updates.hold`, heldUpdates
//     below): the binding keeps that package for the owner's merge, so a bump of it must never land
//     on the standing answer (a held acorn update merged that way on 21 December 2026).
// Hooks, setup, governance and the preference reader/writer also wait for a typed merge:
// changing the enforcement or setup path must never authorise that same change. In the Toolkit
// repository that includes every file a host hook entry loads or starts, found from the real load
// graph (hookReach below) rather than a list of names: a module two requires deep from a hook would
// otherwise merge itself unseen (PR 1721). The graph is walked at the merge base and at the head and
// the two are joined, so a require added or removed in the same pull request still counts; a graph
// that cannot be followed (an undeclared dynamic load, an unreadable scope file, a git failure, the
// deadline) makes the whole pull request wait.
// A change that only moves version stamps (a managed block's toolkit=<version>, a "Version:
// <date>.<n>" line, a "version" or BRIDGE_VERSION value), as the release bump at merge time does,
// does not count. Neither does a programme binding change whose only change is min_toolkit moving up
// (Toolkit releases several times a day): both ends read as JSON objects, min_toolkit is a plain
// release number at both ends and higher at the head, and every other member reads the same. A raise
// only asks more of every Toolkit copy, so it loosens no merge rule; any other binding change, a
// min_toolkit first set or removed included, still waits. The rest of the gate conditions (review, CI,
// one merge at a time, no open FAIL) are the controller's to check; see the gate rules' task
// auto-merge section.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { asDrawn, readPage, withoutComments } = require('../../skills/github-program-reconciler/scripts/github-page.cjs');
const { AskList, LIST_FILE, OwnerAsk, repeatsMember } = require('../../skills/github-program-reconciler/scripts/owner-ask.cjs');

// Any repository.
const GENERAL = Object.freeze([
  [/^\.github\/toolkit-programme\.json$/, 'the programme binding'],
  [/^\.github\/ai-agent-toolkit-programme\.json$/, 'the programme binding'],
  [/^\.github\/workflows\//, 'a CI workflow'],
  [/^(?:\.(?:claude|codex)-plugin\/)?hooks\/hooks\.json$/, 'a host hook manifest'],
  [/^repo\/scripts\/[^/]*-hook\.(?:cjs|ps1)$/, 'a host hook entrypoint'],
  // SessionStart commands do not use the -hook suffix. Keep these in step with both host manifests;
  // the eligibility tests also check Codex's installed PowerShell launchers.
  [/^repo\/scripts\/toolkit-local-bridge\.cjs$/, 'a host hook entrypoint'],
  [/^repo\/scripts\/toolkit-codex-session-start\.(?:cjs|ps1)$/, 'a host hook entrypoint'],
]);

// The Toolkit repository's own merge rules (applied when the diff's repository is the Toolkit: it
// has the global rules source).
const TOOLKIT = Object.freeze([
  [/^(?:repo\/scripts\/toolkit-(?:issue-closure|closing-read)|skills\/github-program-reconciler\/scripts\/issue-closure)\.cjs$/, 'the issue closure guard'],
  [/^repo\/contracts\/toolkit-local-bridge\/(?:claude|codex)-plugin\/hooks\/hooks\.json$/, 'a host hook manifest source'],
  [/^repo\/contracts\/agent-rules\/(?:global|gate|toolkit-governed)-rules\.md$/, 'the agent rules on merging'],
  [/^repo\/CONTROLLER\.md$/, 'the controller rules'],
  [/^repo\/controller\//, 'the controller rules'],
  [/^repo\/docs\/agent-playbooks\/controller-takeover\.md$/, 'the controller rules'],
  [/^repo\/scripts\/setup-[^/]+\.cjs$/, 'setup and its host bank helpers'],
  [/^repo\/scripts\/toolkit-governance(?:-[^/]+)?\.cjs$/, 'governance runtime and state'],
  [/^repo\/scripts\/toolkit-(?:repository-identity|user-state)\.cjs$/, 'governance identity and operational state'],
  [/^repo\/scripts\/toolkit-(?:permissions(?:-[a-z]+)?|cleanup|store)\.cjs$/, 'the permission blocks and the commands they allow'],
  [/^repo\/scripts\/toolkit-(?:remove|remove-parts|commands)\.cjs$/, 'remove toolkit and the typed Toolkit commands'],
  [/^repo\/tests\/toolkit-permissions\.test\.cjs$/, 'the test that pins what the pasted permission lines allow'],
  [/^(?:repo\/docs\/agent-playbooks|skills\/toolkit-playbooks)\/safety-gates\.md$/, 'approval rules'],
  [/^repo\/contracts\/programme-state\//, 'the programme binding schema'],
  [/^skills\/github-program-reconciler\/scripts\/programme-state\.cjs$/, 'the programme binding reader'],
  [/^repo\/scripts\/toolkit-merge-hold\.cjs$/, 'the merge hold'],
  [/^repo\/scripts\/toolkit-(?:shell-call|push-reader|push-destinations|folder-screen|merge-stand-in|typed-approval)\.cjs$/, 'the merge hold'],
  [/^repo\/scripts\/toolkit-auto-merge-eligible\.cjs$/, 'this merge-scope check'],
  [/^repo\/scripts\/toolkit-merge-train\.cjs$/, 'the merge train, which names the auto-merge route'],
  [/^repo\/scripts\/toolkit-lone-landing\.cjs$/, 'the lone landing check the merge hold and the version bump read'],
  [/^repo\/scripts\/toolkit-standing-merge\.cjs$/, 'the merge hold\'s check of the pull request a standing answer merges'],
  [/^repo\/scripts\/toolkit-merge-retry\.cjs$/, 'the one retry after GitHub refuses a merge, which gives its used approval back'],
  [/^repo\/scripts\/toolkit-train-owner\.cjs$/, 'the check that tells the merge hold which merge trains wait for the owner'],
  [/^skills\/github-program-reconciler\/scripts\/owner-ask\.cjs$/, 'the rule for when auto-merge asks the owner'],
  [/^repo\/scripts\/toolkit-(?:owner-ask|landing-owner)\.cjs$/, 'the rule for when auto-merge asks the owner'],
  [/^repo\/scripts\/toolkit-merge-train-finder\.cjs$/, 'the merge train finder, which sets the member tiers the auto-merge route reads'],
  [/^skills\/github-program-reconciler\/scripts\/own-account\.cjs$/, 'the own-account check, which decides whose pull requests the merge train boards and lands'],
  [/^repo\/scripts\/toolkit-merge-train-regen\.cjs$/, 'the merge train\'s list of generated files it rebuilds instead of ejecting a member'],
  [/^repo\/scripts\/toolkit-merge-train-steps\.cjs$/, 'the merge train\'s printed steps, which name its rebuild and replace route'],
  [/^repo\/scripts\/toolkit-merge-train-closing\.cjs$/, 'the merge train\'s check of closing words it would carry to main'],
  [/^repo\/scripts\/toolkit-merge-train-catchup\.cjs$/, 'the merge train\'s catch-up, which rewrites its one version bump'],
  [/^repo\/scripts\/toolkit-merge-train-replace\.cjs$/, 'the merge train step that closes the train pull request it replaces'],
  [/^repo\/scripts\/toolkit-merge-train-move\.cjs$/, 'the merge train step that moves its branch and writes its manifest together'],
  [/^repo\/scripts\/toolkit-merge-train-stack\.cjs$/, 'the merge train\'s judge of a stacked train from the train below it'],
  [/^repo\/scripts\/toolkit-rebump-(?:prs|report)\.cjs$/, 'the re-bump scripts that run with the push key'],
  [/^repo\/scripts\/toolkit-rebump-action\.sh$/, 'the re-bump scripts that run with the push key'],
  [/^repo\/source-watch\/reviews\//, 'a source-watch notice report, which closes unmerged once triaged and never merges'],
  [/^repo\/contracts\/hooks\/hook-scope\.json$/, 'the hook scope file, which names the hook entries and their declared loads'],
  [/^repo\/scripts\/toolkit-hook-graph\.cjs$/, 'the hook load graph reader'],
]);

// Files where only one section is on the list: [pattern, heading, why]. The file counts only when
// the text from that heading to the next heading of the same level changes.
const SECTIONS = Object.freeze([
  [/^repo\/contracts\/claude-projects\/web-controller-projects\/SKILL\.md$/, '## Approvals', 'the Projects controller skill\'s Approvals section'],
]);

const TOOLKIT_MARKER = 'repo/contracts/agent-rules/global-rules.md';
const VERSION_FILES = Object.freeze(['repo/contracts/toolkit-local-bridge/version.json', 'package.json']);
const SEMVER = /^(\d+)\.\d+\.\d+(?:[-+].*)?$/;

// Version stamps the release bump moves, blanked so a bump-only change compares equal.
function withoutStamps(text) {
  return String(text)
    .replace(/(\stoolkit=)\d+\.\d+\.\d+(?=\s)/g, '$1*')
    .replace(/^(Version: )\d{4}-\d{2}-\d{2}\.\d+$/gm, '$1*')
    .replace(/^(\s*"version":\s*")\d+\.\d+\.\d+(",?)$/gm, '$1*$2')
    .replace(/^(const BRIDGE_VERSION = ')\d+\.\d+\.\d+(';)$/gm, '$1*$2');
}

// The programme binding's two file names (GENERAL's first two rules).
const BINDING_FILES = Object.freeze(['.github/toolkit-programme.json', '.github/ai-agent-toolkit-programme.json']);
const RELEASE = /^(\d{1,9})\.(\d{1,9})\.(\d{1,9})$/;

// { from, to } when the binding text `after` differs from `before` only by min_toolkit moving up, else
// null. Compared as JSON, as every reader reads the file, so a new layout or member order is no change.
// The raise must also be one Toolkit has released: no higher than `running`, which is by default the
// newest of this copy's release and the managed checkout's (newestRelease), and the file within the
// readers' size limit. A binding asking for more than any release reads as an error on every computer. A member named twice in one object fails it: the parse keeps the last, so a repeated
// member hides from this comparison while git still merges its text and can undo a later change. A
// copy without the version or binding module finds no raise, so the change keeps the card.
function minToolkitRaise(before, after, { running, userHome } = {}) {
  let version;
  let limit;
  try { version = require('./toolkit-version.cjs'); limit = require('./toolkit-governance-binding.cjs').BINDING_READ_LIMIT; } catch { return null; }
  const read = text => {
    if (!(Buffer.byteLength(String(text)) <= limit)) return null;
    const body = String(text).replace(/^﻿/, '');
    let value;
    try { value = JSON.parse(body); } catch { return null; }
    return value && typeof value === 'object' && !Array.isArray(value) && !repeatsMember(body) ? value : null;
  };
  const was = read(before);
  const now = read(after);
  if (!was || !now) return null;
  const from = RELEASE.exec(typeof was.min_toolkit === 'string' ? was.min_toolkit : '');
  const to = RELEASE.exec(typeof now.min_toolkit === 'string' ? now.min_toolkit : '');
  if (!from || !to || version.compareVersions(now.min_toolkit, was.min_toolkit) !== 1) return null;
  let ceiling;
  try { ceiling = running ?? newestRelease(version, userHome); } catch { return null; }
  if (!version.SEMVER.test(String(ceiling)) || version.compareVersions(now.min_toolkit, ceiling) === 1) return null;
  const { min_toolkit: _was, ...wasRest } = was;
  const { min_toolkit: _now, ...nowRest } = now;
  return sameJson(wasRest, nowRest) ? { from: was.min_toolkit, to: now.min_toolkit } : null;
}

// The newest Toolkit release on this computer: this copy's, or the managed checkout's where that is
// newer (the checkout the bridge keeps current, as recorded in ~/.ai-agent-toolkit/current/state.json).
// The copy an app runs its hooks from can trail that checkout, and the programme file update raises
// min_toolkit to the checkout's release, so a ceiling of this copy's release alone refused the update's
// raise as a merge-rules change (PR 1774, 4 December 2026). `userHome` is for tests.
function newestRelease(version, userHome) {
  const own = version.readToolkitVersion();
  let managed = null;
  try { managed = version.readToolkitVersion(require('./toolkit-user-state.cjs').managedToolkitFile(version.VERSION_REL_PATH, userHome ? { userHome } : {})); } catch { managed = null; }
  return managed && version.compareVersions(managed, own) === 1 ? managed : own;
}

// Whether two parsed JSON values read the same, object members in any order.
function sameJson(a, b) {
  const canonical = value => (Array.isArray(value) ? value.map(canonical)
    : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value);
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

// The [pattern, why] rules for the Toolkit repository or any other.
function rulesFor(toolkit) { return toolkit ? [...GENERAL, ...TOOLKIT] : GENERAL; }
function sectionsFor(toolkit) { return toolkit ? SECTIONS : []; }

// The text of one section (its heading line to the next heading of the same or a higher level), or
// null when the file has no such heading.
function sectionOf(text, heading) {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex(line => line.trimEnd() === heading);
  if (start < 0) return null;
  const level = /^#+/.exec(heading)[0].length;
  let end = start + 1;
  while (end < lines.length && !(/^#+\s/.test(lines[end]) && /^#+/.exec(lines[end])[0].length <= level)) end += 1;
  return lines.slice(start, end).join('\n');
}

// The verdict for a pull request: { eligible, reasons: [{ path, why }] }. `files` are the changed
// paths (forward slashes); `toolkit` applies the Toolkit's own list; `stampOnly` lists changed paths
// whose only change is version stamps; `sectionChanged` lists changed paths whose listed section
// changed (or that were added or deleted); `versions` maps a version file to { before, after };
// `raised` lists the binding files whose only change is min_toolkit moving up, as { path, from, to }.
// `held` lists the reasons heldUpdates gives, each { path, why, held: true }, added as they are.
// A raise lands with no card only alone: when those files are the whole change, they are returned as
// `min_toolkit_raised` so the notice after the merge can name it; beside any other file each still
// waits as the programme binding. `hookModules` maps a changed path a host hook loads or starts to its
// chain from the hook entry, and `hookData` a changed data file the scope file lists as read by a
// module a hook reaches (data_reads, not ordinary) to its chain through that module; `hookGraph` is
// { problem, path } when that graph could not be followed.
function eligibility({ files, toolkit = false, stampOnly = [], sectionChanged = [], versions = {}, raised: found = [], hookModules = {}, hookData = {}, hookGraph = null, held = [] }) {
  const raised = found.length && files.every(file => found.some(entry => entry.path === file)) ? found : [];
  const rules = rulesFor(toolkit);
  const sections = sectionsFor(toolkit);
  const reasons = [];
  for (const file of files) {
    if (stampOnly.includes(file) || raised.some(entry => entry.path === file)) continue;
    const hit = rules.find(([pattern]) => pattern.test(file));
    if (hit) { reasons.push({ path: file, why: hit[1] }); continue; }
    if (Object.hasOwn(hookModules, file)) { reasons.push({ path: file, why: `a module a host hook loads or starts (${hookModules[file]})` }); continue; }
    if (Object.hasOwn(hookData, file)) { reasons.push({ path: file, why: `a data file a host hook module reads (${hookData[file]})` }); continue; }
    const section = sections.find(([pattern]) => pattern.test(file));
    if (section && sectionChanged.includes(file)) reasons.push({ path: file, why: section[2] });
  }
  if (hookGraph) reasons.push({ path: hookGraph.path || HOOK_SCOPE, why: `the hook load graph could not be followed: ${hookGraph.problem}` });
  reasons.push(...held);
  for (const [file, { before, after }] of Object.entries(versions)) {
    const from = SEMVER.exec(String(before || ''));
    const to = SEMVER.exec(String(after || ''));
    if (from && to && Number(to[1]) > Number(from[1])) reasons.push({ path: file, why: `a major version bump (${before} to ${after})` });
  }
  return { eligible: reasons.length === 0, reasons, ...(raised.length ? { min_toolkit_raised: raised } : {}) };
}

function git(cwd, args) {
  const run = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  return run.status === 0 ? run.stdout : null;
}

function versionOf(text) {
  if (typeof text !== 'string') return null;
  try { return JSON.parse(text).version || null; } catch { return null; }
}

const HOOK_SCOPE = 'repo/contracts/hooks/hook-scope.json';

const HOOK_GRAPH = 'repo/scripts/toolkit-hook-graph.cjs';

// The paths that differ between two commits' trees (`blobs`, a toolkit-hook-graph.cjs GitBlobs), as
// `git diff --no-renames --name-only` lists them and in its order: an entry added, deleted, or with
// another mode or object (a link or a submodule included).
function changedPaths(blobs, from, to) {
  const before = blobs.entries(from);
  const after = blobs.entries(to);
  const differs = rel => before.get(rel)?.mode !== after.get(rel)?.mode || before.get(rel)?.id !== after.get(rel)?.id;
  return [...new Set([...before.keys(), ...after.keys()])].filter(differs).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
}

// Every file a host hook entry loads or starts at any of the commits (toolkit-hook-graph.cjs
// ownerReach), as { reached, data }: Maps of path -> chain text, `data` holding the data files the
// scope file lists as read (data_reads, not ordinary). Both are empty when no commit has the hook
// scope file, as in a governed repository. { problem, path } when the graph could not be followed:
// fail closed. The texts come from `blobs` (a GitBlobs whose deadline, the merge hold's clock, stops
// the walk; past it the scope is unknown).
function hookReach(graphs, blobs, commits) {
  const ends = [];
  try {
    for (const commit of commits) ends.push(graphs.ownerReach(new graphs.CommitReader({ blobs, commit })));
  } catch (error) { return { problem: error instanceof graphs.GraphError ? error.message : 'the walk failed unexpectedly', path: error?.file || HOOK_SCOPE }; }
  if (ends.every(end => end === null)) return { reached: new Map(), data: new Map() };
  if (ends.some(end => end === null)) return { problem: `${HOOK_SCOPE} is missing at one end of the pull request or at its base tip`, path: HOOK_SCOPE };
  const reached = new Map();
  const data = new Map();
  const short = chain => chain.map(rel => rel.slice(rel.lastIndexOf('/') + 1)).join(' -> ');
  // The head's chain first: it is what merges.
  for (const end of [...ends].reverse()) {
    for (const [rel, chain] of end.reached) if (!reached.has(rel)) reached.set(rel, short(chain));
    for (const [rel, chain] of end.reads) if (!data.has(rel)) data.set(rel, short(chain));
  }
  return { reached, data };
}

const SHA = /^[0-9a-f]{7,64}$/i;

// The verdict for the pull request from `base` to `head` (commit IDs) in the repository at `cwd`, or null
// when git cannot read it or `base` already holds `head` (no change would show). `userHome` is for tests (minToolkitRaise); `deadline` (a performance.now() time)
// bounds the hook graph walk (hookReach), which past it makes the pull request wait.
// A git process costs most of the time on a busy Windows computer, and the merge hold runs this
// inside a hook call: one merge base, one tree listing per commit (the changed paths and the marker
// come from the trees) and one batch read of every text the check compares or the walk reads.
function eligibilityOf(cwd, base, head, { userHome, deadline = Infinity } = {}) {
  if (!SHA.test(String(base)) || !SHA.test(String(head))) return null;
  let graphs;
  try { graphs = require('./toolkit-hook-graph.cjs'); } catch { return { eligible: false, reasons: [{ path: HOOK_GRAPH, why: 'the hook load graph reader could not load' }] }; }
  // Compared from the merge base, as `git diff base...head` is; a file added or deleted is never
  // stamp-only, and its listed section always counts as changed.
  const from = (git(cwd, ['merge-base', base, head]) || '').trim();
  if (!/^[0-9a-f]{40,64}$/.test(from) || from.startsWith(String(head).toLowerCase())) return null;
  const tip = from.startsWith(String(base).toLowerCase()) ? from : base;
  // Listed before the walk's clock starts, as the diff was.
  const blobs = new graphs.GitBlobs({ cwd });
  let files;
  let toolkit;
  try {
    files = changedPaths(blobs, from, head);
    // At either end, so a pull request that deletes the marker still gets the list.
    toolkit = [tip, head].some(commit => blobs.entries(commit).has(TOOLKIT_MARKER));
  } catch { return null; }
  const changed = new Set(files);
  // The graph at the merge base, the base branch tip and the head: a pull request behind its base
  // still waits on a module the base branch has since started loading from a hook.
  const graphEnds = tip === from ? [from, head] : [from, tip, head];
  if (toolkit) blobs.until(deadline);
  // One batch: each changed file at the merge base and the head, the version files at the base tip
  // and the head, the programme binding at every end, and in the Toolkit repository every file hook
  // code may load at each end.
  const wanted = (rel, commit) => (changed.has(rel) && (commit === from || commit === head))
    || (VERSION_FILES.includes(rel) && (commit === tip || commit === head)) || BINDING_FILES.includes(rel) || (toolkit && graphs.LIKELY_LOADED(rel));
  try { blobs.prefetch([...new Set([...graphEnds, tip])], wanted); } catch { /* the walk fails closed below, and texts are read one by one */ }
  const reach = toolkit ? hookReach(graphs, blobs, graphEnds) : { reached: new Map(), data: new Map() };
  const pick = map => (map ? Object.fromEntries(files.filter(file => map.has(file)).map(file => [file, map.get(file)])) : {});
  const hookModules = pick(reach.reached);
  const hookData = pick(reach.data);
  // The batch's texts, else (past the deadline) git show.
  const at = (commit, file) => {
    try { return blobs.textsAt(commit, [file]).get(file); } catch { return git(cwd, ['show', `${commit}:${file}`]); }
  };
  const versions = {};
  for (const file of VERSION_FILES) if (changed.has(file)) versions[file] = { before: versionOf(at(tip, file)), after: versionOf(at(head, file)) };
  const ends = file => [at(from, file), at(head, file)];
  const stampOnly = files.filter(file => Object.hasOwn(hookModules, file) || Object.hasOwn(hookData, file) || rulesFor(toolkit).some(([pattern]) => pattern.test(file))).filter(file => {
    const [before, after] = ends(file);
    return before !== null && after !== null && withoutStamps(before) === withoutStamps(after);
  });
  const sectionChanged = [];
  for (const file of files) {
    const section = sectionsFor(toolkit).find(([pattern]) => pattern.test(file));
    if (!section) continue;
    const [before, after] = ends(file);
    if (before === null || after === null) { sectionChanged.push(file); continue; }
    const was = sectionOf(before, section[1]);
    const now = sectionOf(after, section[1]);
    if (was === null || now === null || withoutStamps(was) !== withoutStamps(now)) sectionChanged.push(file);
  }
  const raised = files.filter(file => BINDING_FILES.includes(file)).flatMap(file => {
    const [before, after] = ends(file);
    const raise = before !== null && after !== null ? minToolkitRaise(before, after, { userHome }) : null;
    return raise ? [{ path: file, ...raise }] : [];
  });
  const held = heldUpdates(files, { lists: [...new Set([from, tip, head])].flatMap(commit => BINDING_FILES.map(file => at(commit, file))), ends, changedLines: file => changedLines(cwd, from, head, file) });
  const scope = eligibility({ files, toolkit, stampOnly, sectionChanged, versions, raised, hookModules, hookData, hookGraph: reach.reached ? null : reach, held });
  // The repository's always-ask list as its default branch has it (owner-ask.cjs): a copy in the pull request decides
  // nothing. Without one the scope says nothing of it.
  const list = blobs.entries(tip).has(LIST_FILE) ? AskList.read(at(tip, LIST_FILE) ?? undefined) : AskList.none();
  if (list.rule === 'none') return scope;
  const hits = scope.min_toolkit_raised ? [] : listedHits(list, files, ends, sameMode(blobs, from, head));
  return { ...scope, ask: { list, hits: outgrown({ list, hits, there: blobs.entries(head), renames: () => renamed(cwd, from, head) }) } };
}

const sameMode = (blobs, from, head) => file => blobs.entries(from).get(file)?.mode === blobs.entries(head).get(file)?.mode;

// The listed files a pull request changes, as [{ entry, path }], each under every entry that covers it. `ends(file)`
// gives a file's text before and after, and `kept(file)` says whether it is still the same kind of file (sameMode); one
// where only version stamps changed is skipped, as on the merge-authority list.
function listedHits(list, files, ends, kept) {
  return files.flatMap(file => {
    const entries = list.covering(file);
    if (!entries.length) return [];
    const [before, after] = ends(file);
    const stampsOnly = typeof before === 'string' && typeof after === 'string' && before !== after && kept(file) && withoutStamps(before) === withoutStamps(after);
    return stampsOnly ? [] : entries.map(entry => ({ entry, path: file }));
  });
}

// The same for `files` changed between two commits, their texts read here by `deadline` (performance.now). It is given to
// the always-ask reader of a pull request's own changes (toolkit-owner-ask.cjs GitFacts).
function listedAt(cwd, { from, head, files, list, deadline }) {
  const { GitBlobs } = require('./toolkit-hook-graph.cjs');
  const blobs = new GitBlobs({ cwd, deadline });
  const [before, after] = [from, head].map(commit => blobs.textsAt(commit, files));
  return listedHits(list, files, file => [before.get(file), after.get(file)], sameMode(blobs, from, head));
}

// The same hits, a listed file that is gone at the head also saying where it went when no entry covers the new name,
// and whether its entry covers no file once this lands. The failure this prevents: a listed file is renamed, that merge
// asks, and every later change to it lands unseen.
function outgrown({ list, hits, there, renames }) {
  const gone = hits.filter(hit => !there.has(hit.path));
  if (!gone.length) return hits;
  const now = renames();
  const empty = new Set(list.empty([...there.keys()]));
  return hits.map(hit => {
    if (!gone.includes(hit)) return hit;
    const moved = now.get(hit.path);
    return { ...hit, ...(moved && !list.covering(moved).length ? { moved } : {}), ...(empty.has(hit.entry) ? { empty: true } : {}) };
  });
}

// Each file git reads as renamed between two commits: Map old name -> new name.
function renamed(cwd, from, head) {
  const parts = (git(cwd, ['diff', '--name-status', '-z', '--find-renames', '--diff-filter=R', from, head]) || '').split('\0');
  const found = new Map();
  for (let at = 0; at + 2 < parts.length; at += 3) found.set(parts[at + 1], parts[at + 2]);
  return found;
}

// What a scope's list asks for by path, and by the words in a pull request's description where it is given.
function askOf(scope, body = '') {
  if (!scope.ask) return new OwnerAsk('none', []);
  return OwnerAsk.judge({ list: scope.ask.list, pulls: [{ hits: scope.ask.hits, words: scope.ask.list.said(body) }] });
}

// Why a scope waits for the owner, as the merge check says it of a pull request: { why, first }, `first` being a step
// that comes before asking (or null). Null where nothing in it waits.
function scopeWaits(scope) {
  const listed = askOf(scope);
  if (scope.eligible && !listed.asks) return null;
  const what = scope.reasons.every(entry => entry.held) ? 'updates a package the programme binding holds for the user\'s merge' : 'changes the merge rules';
  const rules = scope.reasons.map(entry => `${entry.path}: ${entry.why}`).join('; ');
  return { why: [...(scope.eligible ? [] : [`${what} (${rules})${scope.proof ? ` and is not a proved Toolkit refresh (${scope.proof})` : ''}`]),
    ...(listed.asks ? [`is one this repository's always-ask list asks for (${listed.lines.join('; ')})`] : [])].join(' and '), first: listed.reasons.map(entry => entry.first).find(Boolean) ?? null };
}

// Dependency manifests and lock files, by name, of the ecosystems Dependabot updates in governed
// repositories (npm, pip, Go, Cargo, Bundler, Composer, Docker). GitHub Actions updates change CI
// workflows, which wait already. Accepted gap: other ecosystems' files are not read for held packages.
// A held package name: the binding reader's own pattern (programme-state.cjs HELD_PACKAGE, which a test
// holds equal), kept here so this check loads nothing beyond its read-only modules.
const HELD_NAME = /^[A-Za-z0-9@][A-Za-z0-9@\/._~:-]{0,213}$/;
const DEPENDENCY_FILE = /(?:^|\/)(?:package\.json|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lock|requirements[^/]*\.(?:txt|in)|Pipfile|Pipfile\.lock|pyproject\.toml|poetry\.lock|uv\.lock|setup\.py|setup\.cfg|go\.mod|go\.sum|Cargo\.toml|Cargo\.lock|Gemfile|Gemfile\.lock|[^/]+\.gemspec|composer\.json|composer\.lock|Dockerfile(?:\.[^/]*)?|[^/]+\.dockerfile)$/;
// The held packages of one programme binding text, read as the dependency auto-merge workflow reads
// them: { names } in lower case (none when there is no binding, no dependency_updates or no hold), or
// { unreadable: true } when the binding or its list does not read, which holds every update.
function heldList(text) {
  if (typeof text !== 'string') return { names: [] };
  let binding;
  try { binding = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { return { unreadable: true }; }
  if (!binding || typeof binding !== 'object' || Array.isArray(binding)) return { unreadable: true };
  const updates = binding.dependency_updates;
  if (updates === undefined || updates === null) return { names: [] };
  if (typeof updates !== 'object' || Array.isArray(updates)) return { unreadable: true };
  if (!Object.hasOwn(updates, 'hold')) return { names: [] };
  const { hold } = updates;
  return Array.isArray(hold) && hold.every(name => typeof name === 'string' && HELD_NAME.test(name)) ? { names: hold.map(name => name.toLowerCase()) } : { unreadable: true };
}

// Whether `line` names package `name` (lower case) as a whole name, in any letter case: not inside a
// longer name such as acorn-walk, while `"acorn":`, `/acorn/-/acorn-8.19.2.tgz`, `acorn@8.19.2` and
// `acorn==1.0` all name acorn. A scoped name that ends in a held name also counts (leans to waiting).
function namesPackage(line, name) {
  const at = line.toLowerCase();
  for (let index = at.indexOf(name); index >= 0; index = at.indexOf(name, index + 1)) {
    if (!/[a-z0-9._-]/.test(at[index - 1] || '') && !/[a-z0-9._-]/.test(at[index + name.length] || '')) return true;
  }
  return false;
}

// Python's own dependency files. Python reads a package name with each run of -, _ and . as one -, in any letter case
// (typing_extensions is typing-extensions), so their lines and the held names are compared in that form.
const PYTHON_FILE = /(?:^|\/)(?:requirements[^/]*\.(?:txt|in)|Pipfile|Pipfile\.lock|pyproject\.toml|poetry\.lock|uv\.lock|setup\.py|setup\.cfg)$/;
const pythonName = text => text.toLowerCase().replace(/[-_.]+/g, '-');
// A string escape in JSON, TOML or YAML (`"\u0061corn"` is acorn), read as what it stands for before names are matched.
// An escaped letter or digit (\n, a Windows path's \acorn) stays as written, as it was read before, so no name it showed
// is lost; a code past Unicode's last stays too.
const ESCAPE = /\\(?:u([0-9A-Fa-f]{4})|U([0-9A-Fa-f]{8})|x([0-9A-Fa-f]{2})|([\s\S]))/g;
function unescaped(line) {
  if (!line.includes('\\')) return line;
  return line.replace(ESCAPE, (all, four, eight, two, other) => {
    if (other !== undefined) return /[A-Za-z0-9]/.test(other) ? all : other;
    const code = parseInt(four || eight || two, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
}

const indentOf = line => /^[ \t]*/.exec(line)[0].length;
const NAME_KEY = /^[ \t]*(?:"name"[ \t]*:|name[ \t]*=)/;

// For each line of `lines`, the lines that say which entry it belongs to: its parents by indentation
// (`"node_modules/acorn": {` above a changed `"version"` line in a lock file) and the `name` key above
// it at its own indentation with no blank line between (`name = "acorn"` in a Cargo or Poetry lock
// block). Read in one pass, so a large lock file costs its length once.
function entryOwners(lines) {
  const parent = new Array(lines.length).fill(-1);
  const named = new Array(lines.length).fill(-1);
  const stack = [];
  let run = 0;
  lines.forEach((line, index) => {
    if (line.trim() === '') { run += 1; return; }
    const depth = indentOf(line);
    while (stack.length && stack.at(-1).depth > depth) stack.pop();
    const sibling = stack.length && stack.at(-1).depth === depth ? stack.pop() : null;
    parent[index] = stack.length ? stack.at(-1).index : -1;
    named[index] = NAME_KEY.test(line) ? index : sibling && sibling.run === run ? sibling.named : -1;
    stack.push({ depth, index, named: named[index], run });
  });
  return index => {
    const owners = [lines[index]];
    if (named[index] >= 0 && named[index] !== index) owners.push(lines[named[index]]);
    for (let up = parent[index]; up >= 0; up = parent[up]) owners.push(lines[up]);
    return owners;
  };
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

// The changed line numbers (from 0) of `file` between two commits, [before, after], from git's own
// line diff with no context; null when git cannot give it or it shows no changed line. The path is a
// literal pathspec, so a name holding a wildcard means only itself.
function changedLines(cwd, from, head, file) {
  const out = git(cwd, ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '--no-relative', '-U0', '--inter-hunk-context=0', from, head, '--', `:(literal)${file}`]);
  if (out === null) return null;
  const sides = [[], []];
  for (const line of out.split('\n')) {
    const hunk = HUNK.exec(line);
    if (!hunk) continue;
    [[hunk[1], hunk[2]], [hunk[3], hunk[4]]].forEach(([start, count], side) => {
      for (let offset = 0; offset < (count === undefined ? 1 : Number(count)); offset += 1) sides[side].push(Number(start) - 1 + offset);
    });
  }
  return sides[0].length || sides[1].length ? sides : null;
}

// The reasons a pull request changing `files` updates a package the programme binding holds, each
// { path, why, held: true }. `lists` are the binding texts at the merge base, the base tip and the
// head (null where there is none): a package held at any of them counts, and a binding that does not
// read holds every dependency file, as the dependency auto-merge workflow holds every update then.
// A dependency file counts when a line it adds or removes, or the entry such a line belongs to
// (entryOwners), names a held package; `ends(file)` gives its texts at the merge base and the head and
// `changedLines(file)` its changed lines. A file whose changes cannot be read waits too.
function heldUpdates(files, { lists, ends, changedLines: lines }) {
  const dependencies = files.filter(file => DEPENDENCY_FILE.test(file));
  if (!dependencies.length) return [];
  const read = lists.map(heldList);
  if (read.some(list => list.unreadable)) return dependencies.map(path => ({ path, why: 'a dependency file, while the programme binding\'s held-package list (dependency_updates.hold) does not read, so every dependency update waits for the owner\'s merge', held: true }));
  const names = [...new Set(read.flatMap(list => list.names))];
  if (!names.length) return [];
  const reasons = [];
  for (const file of dependencies) {
    const changed = lines(file);
    const texts = ends(file).map(text => (typeof text === 'string' ? text.split('\n').map(line => unescaped(line.replace(/\r$/, ''))) : []));
    const python = PYTHON_FILE.test(file);
    const spelt = names.map(name => [python ? pythonName(name) : name, name]);
    if (!changed || changed.some((side, end) => side.some(index => index >= texts[end].length))) {
      reasons.push({ path: file, why: 'a dependency file whose changes could not be read for the packages the programme binding holds (dependency_updates.hold)', held: true });
      continue;
    }
    const found = new Set();
    changed.forEach((side, end) => {
      const owners = entryOwners(texts[end]);
      for (const index of side) for (const line of owners(index)) {
        const read = python ? pythonName(line) : line;
        for (const [form, name] of spelt) if (namesPackage(read, form)) found.add(name);
      }
    });
    if (found.size) reasons.push({ path: file, why: `an update of ${[...found].sort().join(', ')}, a package the programme binding holds for the owner's merge (dependency_updates.hold)`, held: true });
  }
  return reasons;
}

// The commit a ref names in the repository at `cwd` (a ref such as refs/remotes/origin/main), or
// null when git cannot resolve it.
function commitOf(cwd, ref) {
  if (!/^[\w./-]+$/.test(String(ref)) || String(ref).startsWith('-')) return null;
  const sha = (git(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]) || '').trim();
  return /^[0-9a-f]{40,64}$/.test(sha) ? sha : null;
}

// Origin's default branch as this clone records it, read as the merge hold reads it: the branch origin/HEAD
// names, else main or master; null when none is here.
function defaultBranch(cwd) {
  const named = (git(cwd, ['rev-parse', '--verify', '--quiet', '--symbolic-full-name', 'refs/remotes/origin/HEAD']) || '').trim().replace(/^refs\/remotes\/origin\//, '');
  return named || ['main', 'master'].find(name => commitOf(cwd, `refs/remotes/origin/${name}`)) || null;
}

// The command line's --base as a commit ID: one given as such, or origin/<default branch>, the form
// Toolkit's landing steps print, read as this folder's copy of that branch, which is what the merge hold
// reads. { commit } or { problem }. No other name counts: the pull request's own branch, here or on origin,
// already holds its commits, so a change to the merge rules would not show, and git itself would pick a tag
// or a local branch called origin/<branch> before origin's.
function commandBase(cwd, base) {
  if (SHA.test(base)) return { commit: base };
  const branch = /^origin\/([\w./-]+)$/.exec(base)?.[1];
  if (!branch) return { problem: `--base ${base} is neither a commit ID nor origin/<branch>.` };
  const twin = [`refs/tags/${base}`, `refs/heads/${base}`].find(ref => commitOf(cwd, ref));
  if (twin) return { problem: `${base} names more than one thing here: ${twin} has the same name as origin's branch. Give --base as a commit ID.` };
  const commit = commitOf(cwd, `refs/remotes/${base}`);
  if (!commit) return { problem: `${base} is not on this computer. Run git fetch origin ${branch}:refs/remotes/${base}` };
  const main = defaultBranch(cwd);
  return branch === main ? { commit } : { problem: `${base} is not origin's default branch, which this computer has as ${main || 'unknown'}. Give --base as origin/${main || '<default branch>'}; if the default branch changed on GitHub, run git remote set-head origin --auto first.` };
}

// Whether `base` already holds `head`. Then every change is in the base and none would show.
const holdsHead = (cwd, base, head) => SHA.test(head) && git(cwd, ['merge-base', '--is-ancestor', head, base]) !== null;

// Why the changes from `base` (a commit ID) to `head` were not read, with what fixes it.
function unreadReason(cwd, base, head) {
  if (!SHA.test(head)) return `--head ${head} is not a commit ID: give the pull request's full commit ID.`;
  for (const [name, commit] of [['base', base], ['head', head]]) {
    if (commitOf(cwd, commit)) continue;
    return commit.length < 40 ? `--${name} ${commit} names no single commit on this computer: give its full commit ID.` : `The ${name} commit is not on this computer. Run git fetch origin ${commit}`;
  }
  if (holdsHead(cwd, base, head)) return 'The base already holds the head, so no change can be read: give the default branch, as origin/<default branch>, for a pull request that is not merged yet.';
  if ((git(cwd, ['rev-parse', '--is-shallow-repository']) || '').trim() === 'true') return 'This clone is shallow, so the two share no commit here. Run git fetch --unshallow origin';
  return 'Git could not compare the base and the head: check that both are in this repository.';
}

// The UAT verdict in a pull request body: { state, detail, problem, ready, mergeable }. `state` is
// absent, invalid, NOT_REQUIRED, OWNER_TEST_NEEDED or PASSED; `detail` is the text in brackets;
// `problem` says what is wrong with an invalid line (or that an absent body was empty); `ready` is
// true only for NOT_REQUIRED and PASSED (nothing is owed by the owner); `mergeable` adds
// OWNER_TEST_NEEDED, whose owner test runs after the merge.
//
// The reader is default-deny over a small subset of what GitHub draws. It reads lines the way
// GitHub's Markdown does (LF, CRLF and a lone CR end a line; one leading byte order mark is
// dropped) and sets aside only what GitHub certainly does not show as a line of the description's
// own text: fenced code, quotes, and HTML comments that start a line. Everything else that looks
// like a UAT line counts as one, so it makes the verdict invalid rather than being skipped:
//   - a line dressed as a bullet, a numbered item, a heading, bold or italic, in another letter
//     case, or indented;
//   - a line with invisible characters, other kinds of space, look-alike letters or full-width
//     forms in or before the word (compared after Unicode compatibility folding, accents dropped);
//   - a line after any other break character (NEL, LS, PS, vertical tab, form feed);
//   - a line inside an HTML comment that starts in the middle of a line, where a reader and
//     GitHub can disagree about what is hidden.
// Toolkit's generated marker blocks are read like any other text; only the generated task status
// line (`- UAT: <state>; review: <state>`) inside one is set aside.
// Accepted gaps, each leaning to a refusal or left to the reviewer who confirms the line: a UAT
// statement written as a table cell, inline code or inside other HTML is not counted;
// look-alike letters outside the small list below are not folded; a quoted or fenced UAT line is
// visible on the page but never read.
const UAT_STATES = Object.freeze(['NOT_REQUIRED', 'OWNER_TEST_NEEDED', 'PASSED']);
const UAT_FORMAT = 'UAT: NOT_REQUIRED (reason), UAT: OWNER_TEST_NEEDED (what the owner tries) or UAT: PASSED (the owner\'s OK)';
const MAX_BODY_BYTES = 512 * 1024;
const MAX_UAT_DETAIL = 500;
const FENCE_LINE = /^ {0,3}(`{3,}(?!`)|~{3,}(?!~))(.*)$/;
const MARKER_LINE = /^ {0,3}<!--\s*AI-AGENT-TOOLKIT:[^>]*?:(BEGIN|END)\b/;
const GENERATED_STATUS = /^- UAT: [^;]*; review: /;
// Break characters GitHub does not end a line at, but a terminal or another reader may.
const OTHER_BREAKS = /[\u0085\u2028\u2029\u000b\u000c]/;
// Letters that draw like U, A or T.
const LOOK_ALIKES = Object.freeze({ '\u0410': 'A', '\u0430': 'a', '\u0391': 'A', '\u03b1': 'a', '\u0422': 'T', '\u03a4': 'T', '\u0442': 't', '\u03c4': 't', '\u054d': 'U', '\u222a': 'U', '\u03c5': 'u', '\u057d': 'u' });
const LOOK_ALIKE = new RegExp(`[${Object.keys(LOOK_ALIKES).join('')}]`, 'g');
const UAT_CANDIDATE = /^ *(?:(?:[-*+]|#{1,6}|\d{1,9}[.)]) +)*(?:\*\*|__|\*|_)?uat(?:\*\*|__|\*|_)? *:/i;

// Whether a piece of a line tries to be the verdict, however it is dressed. Other kinds of space
// are tried both as a space and as nothing, since some draw as a gap and some as none.
const ODD_SPACE = /(?! )[\p{Z}\s]/gu;
function looksLikeUat(piece) {
  const plain = gap => piece.replace(ODD_SPACE, gap).normalize('NFKD').replace(ODD_SPACE, gap).replace(/[\p{C}\p{M}]/gu, '')
    .replace(LOOK_ALIKE, letter => LOOK_ALIKES[letter]);
  return UAT_CANDIDATE.test(plain(' ')) || UAT_CANDIDATE.test(plain(''));
}

function uatVerdict(body) {
  const verdict = (state, detail = null, problem = null) => {
    const ready = state === 'NOT_REQUIRED' || state === 'PASSED';
    return { state, detail, problem, ready, mergeable: ready || state === 'OWNER_TEST_NEEDED' };
  };
  if (typeof body !== 'string') return verdict('absent');
  const text = body.startsWith('\ufeff') ? body.slice(1) : body;
  if (text.trim() === '') return verdict('absent', null, 'the pull request body is empty');
  const candidates = [];
  let fence = null; // the opening fence run while inside fenced code
  let comment = null; // 'block' (starts a line: hidden) or 'inline' (starts mid-line: unsure)
  let marker = false;
  // Whether a piece of a line ends inside an HTML comment it opened.
  const leftOpen = piece => piece.lastIndexOf('<!--') > piece.lastIndexOf('-->');
  const page = readPage(body);
  const { lines: drawn, unsure: doubt } = page;
  const taken = new Set(); // the lines read below
  for (const [index, line] of text.split(/\r\n|\r|\n/).entries()) {
    if (fence) {
      const close = FENCE_LINE.exec(line);
      if (close && close[1][0] === fence[0] && close[1].length >= fence.length && close[2].trim() === '') fence = null;
      continue;
    }
    let read = line; // the part of the line a reader may see
    let unsure = false;
    if (comment === 'inline') {
      unsure = true;
      if (line.includes('-->') && !leftOpen(line)) comment = null;
    } else if (comment === 'block') {
      const end = line.indexOf('-->');
      if (end < 0) continue;
      comment = null;
      // Text after the comment's end, on the same line, is shown.
      read = line.slice(end + 3);
      if (read.trim() === '') continue;
      unsure = true;
      if (leftOpen(read)) comment = 'inline';
    } else {
      const open = FENCE_LINE.exec(line);
      // A backtick fence whose info string holds a backtick is not a fence to GitHub.
      if (open && !(open[1][0] === '`' && open[2].includes('`'))) { fence = open[1]; continue; }
      if (/^ {0,3}>/.test(line)) continue;
      const at = line.indexOf('<!--');
      if (at >= 0 && /^ {0,3}<!--/.test(line)) {
        const mark = MARKER_LINE.exec(line);
        if (mark) marker = mark[1] === 'BEGIN';
        const end = line.indexOf('-->', at + 4);
        if (end < 0) { comment = 'block'; continue; }
        read = line.slice(end + 3);
        if (read.trim() === '') continue;
        unsure = true;
        if (leftOpen(read)) comment = 'inline';
      } else if (at >= 0) {
        unsure = true;
        if (leftOpen(line)) comment = 'inline';
      }
    }
    taken.add(index);
    if (marker && !unsure && GENERATED_STATUS.test(line)) continue;
    for (const piece of read.split(OTHER_BREAKS)) if (looksLikeUat(piece)) candidates.push({ line: line.trimEnd(), unsure, at: drawn[index] });
  }
  // A line set aside above that GitHub shows all the same (a fence that ended with its list item, a comment ended by
  // `--!>`) counts as well.
  drawn.forEach((line, index) => {
    if (taken.has(index) || line.hidden || line.kind === 'code' || (line.quote && !line.lazy)) return;
    if (line.shown.split(OTHER_BREAKS).some(looksLikeUat)) candidates.push({ line: line.text.trimEnd(), unsure: true, at: line });
  });
  if (candidates.length === 0) return verdict('absent');
  if (candidates.length > 1) return verdict('invalid', null, `the body has more than one UAT line (${candidates.length}); keep exactly one`);
  const { line, unsure, at } = candidates[0];
  if (unsure) return verdict('invalid', null, 'the UAT line sits beside or inside an HTML comment that starts in the middle of a line; put the line on its own, outside any comment');
  if (doubt) return verdict('invalid', null, `GitHub may draw the body in another way (line ${doubt.line + 1}: ${doubt.why}), so its UAT line cannot be read; mend that line`);
  // Invisible, control and odd space characters could hide a second line or redraw this report.
  if (/[\p{C}\p{Zl}\p{Zp}]/u.test(line) || /[^\S ]/.test(line)) return verdict('invalid', null, `the line holds an invisible character, a tab or an unusual space; retype it with plain characters as ${UAT_FORMAT}`);
  if (!line.startsWith('UAT: ')) return verdict('invalid', null, `write it at the start of a line, with no bullet or bold, as ${UAT_FORMAT}`);
  if (at.hidden || at.quote || at.odd || at.code || at.footnote || at.kind === 'code' || page.wrapped(page.lines.indexOf(at))) return verdict('invalid', null, 'GitHub may not draw the UAT line as plain text of the body (it stands in a quote, a footnote, code, other HTML, or a link or struck-out text over several lines); put a blank line above it, on its own');
  const parts = /^UAT: (\S+)(.*)$/.exec(line);
  if (!parts || !UAT_STATES.includes(parts[1])) return verdict('invalid', null, 'the verdict must be NOT_REQUIRED, OWNER_TEST_NEEDED or PASSED, in capitals');
  const detail = /^ \((.*)\)$/.exec(parts[2]);
  const reason = detail ? detail[1].trim() : '';
  if (!reason || reason.length > MAX_UAT_DETAIL) return verdict('invalid', null, `give the reason in brackets right after the verdict, up to ${MAX_UAT_DETAIL} characters and nothing after it: ${UAT_FORMAT}`);
  return verdict(parts[1], reason);
}

// The body's agent UAT line, as the pull request body check and the merge train read it: exactly one
// `Agent UAT: <state> (<evidence>)` line GitHub draws as the body's own text (github-page.cjs). It is `passed` only
// as `Agent UAT: PASSED` at the start of its line, with evidence in brackets that shows some text (showsText: the
// template's `<evidence>` renders as `()`), in a body GitHub certainly draws so. Default-deny: every other line
// the page shows that reads as an Agent UAT line counts too, however it is dressed (indented, a bullet, a heading,
// bold, another letter case, a link, an emoji or a picture before it, a character reference or an escape in it, after a tag
// or another break character, in a table, under a raw `<del>`, `<pre>` or `<blockquote>`). A line dressed in any way counts
// only when a word for a state follows (STATE_WORD, or a count that failed): bodies describe the runs in bullets of their
// own (`- Agent UAT: 9/9 runs`). A line with no colon, or with a name between the label and the colon (`Agent UAT on
// Windows:`), counts only when it says it failed. A failure told later in a line is not read. A plain line set over a rule counts whatever
// its word. Code, a comment's text and a quote's `>` lines do not count; a plain line GitHub draws inside the quote above
// it counts once another line shows.
// `count` is how many lines count, `state` the one line's state, `evidence` its trimmed bracket text, `line` the
// line rebuilt as `Agent UAT: <state> (<evidence>)` and `has` what a refusal says the body holds ("none", a count
// with each line that counts only because it stands inside a quote, the one line's state, or why the body cannot be
// read). The merge check itself does not read this line.
const AGENT_UAT = /^Agent UAT:[ \t]*(\S+)(?:[ \t]+\((.*)\))?[ \t]*$/;
const STATE_WORD = /^(?:pass|fail|pend|owed|block|not\b|requir|partial|red\b|stop|held|skip|unfinished|incomplete|error|broke|crash|abort|time[ds]?[ -]?out)/i;
const FAILING = '(?:fail(?:s|ed|ure|ures|ing)?|err(?:or|ors|ored)|incomplete|unfinished|broken?|blocked|crash(?:es|ed)?|abort(?:s|ed)?|time[ds]?[ -]?out|red)(?![\\p{L}\\p{N}])';
const FAILED_WORD = new RegExp(`^${FAILING}`, 'iu');
// `3 of 12 FAILED`, `2/9 runs failed`.
const FAILED_COUNT = new RegExp(`^0*[1-9]\\d{0,6}(?: *(?:of|out of|/) *\\d{1,7})? +(?:\\p{L}{1,20} +)?${FAILING}`, 'iu');

// What a piece of a line says as drawn: links by their words, pictures and emoji names at its start gone.
const drawnWords = piece => asDrawn(piece.replace(/!\[[^[\]]*\]\([^()]*\)/g, ' ').replace(/\[([^[\]]*)\](?:\([^()]*\)|\[[^[\]]*\])/g, '$1'))
  .normalize('NFKC').replace(ODD_SPACE, ' ').replace(/[\p{C}\p{M}]/gu, '');
// The text from its first letter or number on, past marks and emoji names (`:x:`).
function fromWords(text) {
  for (let left = text; ;) {
    const name = /^[^\p{L}\p{N}]*?:([a-z0-9_+-]{1,40}):/u.exec(left);
    if (!name || STATE_WORD.test(name[1])) return left.replace(/^[^\p{L}\p{N}]+/u, '');
    left = left.slice(name[0].length);
  }
}

// The state a piece of a line gives as an Agent UAT line, or null when it is none. `dressed` when it stands in a list item.
function agentState(piece, dressed) {
  const said = drawnWords(piece);
  let text = fromWords(said);
  text = fromWords(text.replace(/^\d{1,9}[.)](?= )/, ''));
  const label = /^agent[^\p{L}\p{N}]*uat(?![\p{L}\p{N}])/iu.exec(text);
  if (!label) return null;
  const rest = text.slice(label[0].length), state = fromWords(rest.replace(/^([^\p{L}\p{N}(]*)\([^()]*\)/u, '$1'));
  if (/^[*_~`]* *:/.test(rest)) {
    const plain = !dressed && /^ *agent +uat:/i.test(said);
    return plain || STATE_WORD.test(state) || FAILED_COUNT.test(state) ? state : null;
  }
  // No colon straight after the label: a name may stand before one.
  const named = /^[^:.;!?]{0,60}:/.exec(rest);
  return [state, named ? fromWords(rest.slice(named[0].length)) : ''].find(words => FAILED_WORD.test(words) || FAILED_COUNT.test(words)) ?? null;
}

// Whether bracket text shows anything on GitHub. Raw HTML it draws as nothing is taken out: an open or
// closing tag as CommonMark reads one (an `<img>` with a source draws a picture, so it stays), a
// processing instruction, a declaration and CDATA. An autolink (`<https://...>`, an email address) or
// `<1>` is no tag and draws as text. Character references for spaces and invisible characters
// (`&nbsp;`, `&#8203;`) are read as what they draw. A link draws only its words, so its address never counts
// (`[](url)` and `[[]()]()` draw nothing), and a picture counts only with a source. What is left must hold a
// character that draws something: not a space, a control, a format character (a zero-width space) or a mark
// alone. Accepted gaps, each leaning to a refusal: a backslash-escaped `<` and a tag or a link in inline code read
// as a hidden tag or a link; `[ ][name]` reads as a link though no such name may be defined; a quoted attribute
// value holding `<` is no tag here, so that tag reads as text.
const ATTRIBUTE = '[ \\t]+[A-Za-z_:][A-Za-z0-9_.:-]*(?:[ \\t]*=[ \\t]*(?:[^ \\t"\'=<>`]+|\'[^\'<]*\'|"[^"<]*"))?';
const HIDDEN_HTML = new RegExp(`<(?![Ii][Mm][Gg](?:${ATTRIBUTE})*?[ \\t]+[Ss][Rr][Cc][ \\t]*=)[A-Za-z][A-Za-z0-9-]*(?:${ATTRIBUTE})*[ \\t]*\\/?>|<\\/[A-Za-z][A-Za-z0-9-]*[ \\t]*>|<\\?[^<]*?\\?>|<![A-Za-z][^<>]*>|<!\\[CDATA\\[[^<]*?\\]\\]>`, 'g');
const DRAWN = /[^\s\p{Z}\p{C}\p{M}\u115f\u1160\u2800\u3164\uffa0]/u;
// A link's target, `(address "title")` or `[name]`, as it stands after the link's closing bracket.
const TARGET = '(?:\\(((?:[^()"\'\\\\<]|\\\\.|"[^"]*"|\'[^\']*\'|<[^<>]*>|\\((?:[^()\\\\]|\\\\.)*\\))*)\\)|\\[[^[\\]]*\\])';
const PICTURE = new RegExp(`!\\[[^[\\]]*\\]${TARGET}`, 'g'), LINK_TARGET = new RegExp(`\\]${TARGET}`, 'g');
function showsText(bracket) {
  const text = bracket.replace(HIDDEN_HTML, '');
  const words = text.replace(PICTURE, (whole, source) => (/^[^\s"'(<]/.test((source || '').trim()) ? 'picture' : '')).replace(LINK_TARGET, ']');
  // Once a link or picture is taken out, the brackets left are its own, not text.
  return DRAWN.test(asDrawn(words === text ? text : words.replace(/!?\[|\]/g, '')));
}

function agentUatVerdict(body) {
  const page = readPage(typeof body === 'string' ? body : '');
  const found = [], quoted = [];
  for (const line of page.lines) {
    if (line.hidden || line.kind === 'code' || line.kind === 'mark') continue;
    const parts = [line.item ? line.item.text : line.parts[0], ...line.parts.slice(1)];
    // In a table the state may stand in the next cell.
    const table = line.kind === 'table', pairs = table ? parts.slice(1).map((part, at) => `${parts[at]} | ${part}`) : [];
    for (const piece of [...parts.flatMap(part => part.split(OTHER_BREAKS)), ...pairs]) {
      const state = agentState(piece, Boolean(line.item));
      if (state === null) continue;
      if (!line.quote || line.odd) found.push({ line, state });
      else if (line.lazy) quoted.push(line);
      if (table) break;
    }
  }
  // A line a quote holds counts once another shows, so a quote never turns two lines into one.
  const count = found.length + (found.length ? quoted.length : 0);
  const refused = (has, state = null) => ({ passed: false, count, state, evidence: null, line: null, has });
  if (page.unsure) return refused(`a body GitHub may draw in another way, ${page.doubtFrom()}`);
  if (count !== 1) {
    const inside = found.length ? quoted.map(line => page.lines.indexOf(line) + 1) : [];
    return refused(!count ? 'none' : `${count}${inside.length ? `, as GitHub draws line${inside.length === 1 ? '' : 's'} ${inside.join(', ')} inside the quote above: start ${inside.length === 1 ? 'it' : 'each'} with > so it does not count, or remove it` : ''}`);
  }
  const [{ line, state: dressed }] = found;
  // The line as written, less a comment that begins and ends on it.
  const written = AGENT_UAT.exec(withoutComments(line.text));
  if (!written || line.odd || line.code || line.footnote || line.kind === 'table' || page.wrapped(page.lines.indexOf(line))) return refused(`Agent UAT: ${dressed.split(' ')[0].replace(/(?<![*_~`])[*_~`]+$/, '').slice(0, 40)}, not on a plain line as Agent UAT: PASSED (<evidence>)`, dressed);
  const [, state, bracket] = written;
  // Whether any text shows (a test, not a clean-up: the line keeps its text as written).
  const evidence = bracket && showsText(bracket) ? bracket.trim() : null;
  return { passed: state === 'PASSED' && evidence !== null, count: 1, state, evidence,
    line: evidence === null ? `Agent UAT: ${state}` : `Agent UAT: ${state} (${evidence})`, has: `Agent UAT: ${state}${evidence === null ? ' with no evidence' : ''}` };
}

// Text from the bytes of a saved pull request body, or null when they are not text this check
// reads. UTF-8 with or without a byte order mark, and UTF-16 with one (what Windows PowerShell 5.1
// writes for `> file`), are read. UTF-32, UTF-16 with no mark, NUL bytes and bytes that are not
// valid UTF-8 are refused, so a wrongly saved body is never reported as a missing line.
function decodeBody(raw) {
  if (!Buffer.isBuffer(raw) || raw.length > MAX_BODY_BYTES) return null;
  const starts = (...bytes) => bytes.every((byte, index) => raw[index] === byte);
  let text;
  try {
    if (starts(0xff, 0xfe, 0x00, 0x00) || starts(0x00, 0x00, 0xfe, 0xff)) return null;
    if (starts(0xff, 0xfe) || starts(0xfe, 0xff)) {
      if (raw.length % 2 !== 0) return null;
      text = new TextDecoder(starts(0xff, 0xfe) ? 'utf-16le' : 'utf-16be', { fatal: true, ignoreBOM: true }).decode(raw);
    } else {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw);
    }
  } catch { return null; }
  return text.includes('\u0000') ? null : text;
}

// The pull request body from a file, or from standard input for "-"; null when it cannot be read.
function readBody(file, cwd, stdin) {
  try {
    return decodeBody(file === '-' ? (typeof stdin === 'string' ? Buffer.from(stdin, 'utf8') : Buffer.isBuffer(stdin) ? stdin : fs.readFileSync(0)) : fs.readFileSync(path.resolve(cwd, file)));
  } catch { return null; }
}

const USAGE = 'Usage: node repo/scripts/toolkit-auto-merge-eligible.cjs --base <commit|origin/default-branch> --head <commit> --body-file <file|-> [--json]\n'
  + '   or: node repo/scripts/toolkit-auto-merge-eligible.cjs --base <commit|origin/default-branch> --head <commit> --scope-only [--json]\n'
  + '--body-file is the pull request body, read for its UAT line. --scope-only reads the merge scope alone and grants no merge readiness.\n'
  + 'With --json, "ready" is the answer; "eligible" is the merge scope alone; "uat.mergeable" says whether the UAT line lets it merge, and "uat.ready" whether the owner owes nothing (false for an owner test after the merge).\n';
const SCOPE_WAITS = 'Waits for the owner\'s typed merge: this pull request changes the merge rules.';
const HELD_WAITS = 'Waits for the owner\'s typed merge: this pull request updates a package the programme binding holds.';
const LIST_WAITS = 'Waits for the owner\'s typed merge: this repository\'s always-ask list asks for it.';
// This check is given the commits and the description alone, so its yes says what it did not read.
const LIST_YES = ' This repository has an always-ask list, so the merge check still reads on GitHub the pull request\'s own reviews, and the description and reviews of any pull request merged into it: a review must stand at this head, and none of them may name an entry.';

// The lines for a verdict that cannot merge, or [] when it can.
function uatLines(uat) {
  if (uat.state === 'absent') return [`Missing UAT verdict: ${uat.problem || 'the pull request body has no UAT line'}. The gate that owns this pull request adds exactly one: ${UAT_FORMAT}. This is not a question for the owner.`];
  if (uat.state === 'invalid') return [`UAT verdict invalid: ${uat.problem}. The gate that owns this pull request corrects the line. This is not a question for the owner.`];
  return [];
}

// What happens after the merge for an owner test, or '' when none is owed.
const AFTER_MERGE = uat => (uat.state === 'OWNER_TEST_NEEDED'
  ? ` Owner test after the merge: ${uat.detail}. The owner tests the installed build; at the merge the controller records UAT PENDING on every linked issue, kept on Refs and open until their OK; then it changes the line to UAT: PASSED (their OK).`
  : '');

// The one notice after the merge for a min_toolkit raise, or ''.
const RAISED_NOTICE = scope => (scope.min_toolkit_raised || []).map(entry => ` After the merge, tell the owner once that the programme file's min_toolkit moved from ${entry.from} to ${entry.to}.`).join('');

function main(argv, { cwd = process.cwd(), stdout = process.stdout, stderr = process.stderr, stdin } = {}) {
  const value = name => { const at = argv.indexOf(name); return at >= 0 ? argv[at + 1] : undefined; };
  const json = argv.includes('--json');
  const scopeOnly = argv.includes('--scope-only');
  const withBody = argv.includes('--body-file');
  const bodyFile = value('--body-file');
  const base = value('--base');
  const head = value('--head');
  if (!base || !head || scopeOnly === withBody || (withBody && (!bodyFile || (bodyFile !== '-' && bodyFile.startsWith('--'))))) { stderr.write(USAGE); return 2; }
  const from = commandBase(cwd, base);
  const scope = from.commit ? eligibilityOf(cwd, from.commit, head) : null;
  if (!scope) { stderr.write(`The pull request's changes could not be read from git, so nothing was decided about its merge.\n${from.problem || unreadReason(cwd, from.commit, head)}\nFix that, then run this check again before any merge.\n`); return 2; }
  // The list's answer is printed as `owner_ask`, and only where the repository has one.
  const { ask: listed, ...plain } = scope;
  const printed = ask => ({ ...plain, ...(listed ? { owner_ask: ask } : {}) });
  const linesFor = ask => [...(scope.eligible ? [] : [scope.reasons.every(entry => entry.held) ? HELD_WAITS : SCOPE_WAITS, ...scope.reasons.map(entry => `- ${entry.path}: ${entry.why}`)]),
    ...(ask.asks ? [LIST_WAITS, ...ask.lines.map(line => `- ${line}`)] : [])];
  if (scopeOnly) {
    const ask = askOf(scope);
    const scopeLines = linesFor(ask);
    if (json) stdout.write(`${JSON.stringify(printed(ask), null, 2)}\n`);
    else if (!scopeLines.length) stdout.write('Scope only: nothing here changes the merge rules. The UAT verdict was not read, so this grants no merge readiness; run the check with --body-file.\n');
    else stdout.write(`${scopeLines.join('\n')}\nScope only: the UAT verdict was not read.\n`);
    return scopeLines.length ? 1 : 0;
  }
  const body = readBody(bodyFile, cwd, stdin);
  if (body === null) { stderr.write('The pull request body could not be read as text, so its UAT verdict is unknown: the file is missing, too long, or not UTF-8 (UTF-16 is read only with its byte order mark). Pipe the body straight in with --body-file -, or save it as UTF-8, and run the check again.\n'); return 2; }
  const uat = uatVerdict(body);
  const held = setupHeld(cwd);
  const save = onlySaved(cwd, head);
  const ask = askOf(scope, body);
  const scopeLines = linesFor(ask);
  const ready = !scopeLines.length && uat.mergeable && !held && !save;
  if (json) stdout.write(`${JSON.stringify({ ...printed(ask), uat, ...(held ? { governance_held: held } : {}), ...(save ? { no_checks_asked: true } : {}), ready }, null, 2)}\n`);
  else if (ready) stdout.write(`Auto-merge: yes. Nothing here changes the merge rules and the UAT verdict is ${uat.state} (${uat.detail}), so it merges once the other gate conditions hold.${listed ? LIST_YES : ''}${AFTER_MERGE(uat)}${RAISED_NOTICE(scope)}\n`);
  else stdout.write(`${[...(held ? [held] : []), ...(save ? ['Waits: the last commit is a save that asks GitHub for no checks (or its message could not be read). Push an ordinary commit so they run.'] : []), ...uatLines(uat), ...scopeLines, ...(scopeLines.length ? [AFTER_MERGE(uat).trim()].filter(Boolean) : [])].join('\n')}\n`);
  return ready ? 0 : 1;
}

// Whether the head is only a builder's save, which asks GitHub for no checks (toolkit-unsaved-work.cjs). One whose message
// git cannot give, or a copy without that reader, waits too.
function onlySaved(cwd, head) {
  const message = git(cwd, ['show', '-s', '--no-show-signature', '--format=%B', head]);
  try { return message === null || require('../../skills/github-program-reconciler/scripts/required-checks.cjs').skipsChecks(message); } catch { return true; }
}

// The line that keeps standing task auto-merge waiting while the repository's governance setup is not
// complete (toolkit-governance-ready.cjs), or null. A copy without that module, or a read that fails,
// holds nothing (unknown never holds); the owner's own merge is never held.
function setupHeld(cwd) {
  let ready;
  try { ready = require('./toolkit-governance-ready.cjs'); } catch { return null; }
  try {
    const { result } = ready.readinessAt(cwd);
    return ready.holdFor('task-auto-merge', result) === 'refuse' ? ready.heldLine(result, 'task auto-merge') : null;
  } catch { return null; }
}

// Exports first: the readiness read can reach this file again through a require cycle.
module.exports = Object.freeze({ GENERAL, HELD_NAME, SECTIONS, TOOLKIT, UAT_STATES, agentUatVerdict, askOf, commitOf, eligibility, eligibilityOf, heldUpdates, listedAt, main, minToolkitRaise, scopeWaits, sectionOf, uatVerdict, withoutStamps });

if (require.main === module) process.exitCode = main(process.argv.slice(2));
