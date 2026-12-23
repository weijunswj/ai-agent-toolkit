'use strict';

// The no-force-push branch ruleset a Toolkit-governed (ENABLED) GitHub repository must carry:
// an active repository or organisation ruleset that targets branches, includes `~ALL`, excludes
// exactly Dependabot's own branches, and has a `non_fast_forward` rule. The check also names every
// other ruleset that still blocks force pushes on Dependabot's branches. Only github.com
// repositories can carry one; any other host reports `not-applicable`. A private repository on
// GitHub Free cannot have rulesets at all (GitHub answers 403 "Upgrade to GitHub Pro"): that is
// `not-enforceable`, never `present`, and the local guard is the only protection there.
//
// Read-only. The default reader asks the GitHub REST API through the signed-in `gh` CLI
// (GET /repos/{owner}/{repo}/rulesets, then each ruleset by id, then the rules for Dependabot's sample
// branch); when `gh` is missing, signed out or refused, the result is `unverified`, never `present`.
// Adding the ruleset is a GitHub write that only `ghRulesetCreator` makes, and repairing an older one
// is a write only `ghDependabotExclusionWriter` makes; only toolkit-governance-migration.cjs calls
// them: under the owner's yes there, or, for Toolkit's own rulesets only, in the post-merge finish a
// visibility change runs. They need a local session signed in to GitHub. The same holds for the
// keep-programme-state ruleset below.

const childProcess = require('node:child_process');

const { resolvePathExecutable } = require('./claude-process-launch.cjs');
const governance = require('./toolkit-governance-state.cjs');

const GH_TIMEOUT_MS = 15000;
const MAX_OUTPUT = 1024 * 1024;

const RULESET_NAME = 'Toolkit: no force pushes';

// Dependabot rebases and recreates its pull requests by force-pushing its own branches, so the
// ruleset leaves those out; covered, every update fails as "branch is protected". GitHub matches with
// fnmatch and FNM_PATHNAME: `dependabot/**` covers one level only and misses a real branch such as
// dependabot/npm_and_yarn/lib-1.2, while `dependabot/**/*` covers every depth (both read back from
// GitHub's own rules/branches endpoint, 15 December 2026).
const DEPENDABOT_BRANCHES = 'refs/heads/dependabot/**/*';
// A branch named as Dependabot names its own. GitHub's rules for a branch answer for any name, existing
// or not, from every ruleset that applies (the organisation's too), so the check asks for this one
// rather than matching each ruleset's patterns itself.
const DEPENDABOT_SAMPLE_BRANCH = 'dependabot/npm_and_yarn/example-package-1.2.3';

const excluded = ruleset => ruleset.conditions.ref_name.exclude;
const excludesNothing = ruleset => excluded(ruleset).length === 0;
const excludesOnlyDependabot = ruleset => excluded(ruleset).length === 1 && excluded(ruleset)[0] === DEPENDABOT_BRANCHES;
// An active branch ruleset with readable conditions and a rule of `type`.
const activeBranchRule = (ruleset, type) => Boolean(ruleset
  && ruleset.enforcement === 'active'
  && ruleset.target === 'branch'
  && ruleset.conditions && ruleset.conditions.ref_name
  && Array.isArray(ruleset.conditions.ref_name.include)
  && Array.isArray(ruleset.conditions.ref_name.exclude)
  && Array.isArray(ruleset.rules) && ruleset.rules.some(rule => rule && rule.type === type));
const blocksForcePushes = ruleset => activeBranchRule(ruleset, 'non_fast_forward') && ruleset.conditions.ref_name.include.includes('~ALL');

// One-time repair: the shape Toolkit added before it left Dependabot's branches out (every branch, no
// exclusions), held by the repository itself, never an organisation's, which this repository cannot
// change. Remove it, `old-shape`, ghDependabotExclusionWriter and their callers once every governed
// repository's check reads `present`.
const oldShape = ruleset => blocksForcePushes(ruleset) && excludesNothing(ruleset)
  && ruleset.source_type === 'Repository' && Number.isInteger(ruleset.id) && typeof ruleset.name === 'string';

// Each ruleset, other than one in `old`, whose rules for Dependabot's sample branch (`dependabotRules`, as
// GET /repos/{owner}/{repo}/rules/branches/{branch} returns them) block force pushes there: { id, name,
// source_type, source }, with the name from the read rulesets (null when not among them). The failure this
// prevents: the check read `present` beside an organisation's ruleset of the old shape, or the
// repository's own every-branch ruleset that leaves out other branches, while either still stopped
// Dependabot updating its pull requests, and named neither.
function dependabotBlockers(rulesets, dependabotRules, old) {
  const blockers = new Map();
  for (const rule of dependabotRules) {
    if (!rule || rule.type !== 'non_fast_forward' || !Number.isInteger(rule.ruleset_id) || old.some(entry => entry.id === rule.ruleset_id) || blockers.has(rule.ruleset_id)) continue;
    const read = rulesets.find(ruleset => ruleset && ruleset.id === rule.ruleset_id);
    blockers.set(rule.ruleset_id, Object.freeze({
      id: rule.ruleset_id,
      name: read && typeof read.name === 'string' ? read.name : null,
      source_type: typeof rule.ruleset_source_type === 'string' ? rule.ruleset_source_type : null,
      source: typeof rule.ruleset_source === 'string' ? rule.ruleset_source : null,
    }));
  }
  return Object.freeze([...blockers.values()]);
}

// How a blocking ruleset is named to the owner: its name and whose it is.
function blockerName(entry) {
  const named = entry.name ? `the "${entry.name}" ruleset` : `ruleset ${entry.id}`;
  const whose = entry.source_type === 'Organization' ? ` of the ${entry.source || 'organisation'} organisation`
    : entry.source_type === 'Enterprise' ? ` of the ${entry.source || 'enterprise'} enterprise` : '';
  return `${named}${whose}`;
}

// The verdict over fully read rulesets (each as GET /repos/{owner}/{repo}/rulesets/{id} returns it) and
// the rules GitHub applies to Dependabot's sample branch (`dependabotRules`); without those rules the
// verdict is `unverified`, never `present`. `old-shape` carries each ruleset to repair as `old`:
// { id, name, toolkit } where toolkit says it is Toolkit's own by name, and any other is the
// repository's own, changed only as shown to the owner. GitHub applies every ruleset at once, so one old
// shape still stops Dependabot beside a new one. `present`, `missing` and `old-shape` also carry
// `blocked_by`: every other ruleset that still blocks force pushes on Dependabot's branches
// (dependabotBlockers), which Toolkit never changes.
function rulesetVerdict(rulesets, dependabotRules) {
  if (!Array.isArray(dependabotRules)) return Object.freeze({ status: 'unverified', reason: 'dependabot-branch-rules-unread', bypass: null });
  const all = Array.isArray(rulesets) ? rulesets : [];
  const old = all.filter(oldShape).map(ruleset => Object.freeze({ id: ruleset.id, name: ruleset.name, toolkit: ruleset.name === RULESET_NAME }));
  const blocked_by = dependabotBlockers(all, dependabotRules, old);
  if (old.length) return Object.freeze({ status: 'old-shape', reason: 'ruleset-blocks-dependabot', bypass: null, old: Object.freeze(old), blocked_by });
  const qualifying = all.filter(ruleset => blocksForcePushes(ruleset) && excludesOnlyDependabot(ruleset));
  if (qualifying.length === 0) return Object.freeze({ status: 'missing', reason: 'no-active-all-branch-non-fast-forward-ruleset', bypass: null, blocked_by });
  // bypass_actors is returned only to callers with write access to the ruleset.
  const bypassKnown = qualifying.every(ruleset => Array.isArray(ruleset.bypass_actors));
  const noBypass = qualifying.some(ruleset => Array.isArray(ruleset.bypass_actors) && ruleset.bypass_actors.length === 0);
  return Object.freeze({ status: 'present', reason: null, bypass: noBypass ? 'none' : bypassKnown ? 'allowed' : 'not-visible', blocked_by });
}

// The ruleset Toolkit adds: active, every branch but Dependabot's own, no bypass, non_fast_forward only.
function noForcePushRulesetBody() {
  return {
    name: RULESET_NAME,
    target: 'branch',
    enforcement: 'active',
    bypass_actors: [],
    conditions: { ref_name: { include: ['~ALL'], exclude: [DEPENDABOT_BRANCHES] } },
    rules: [{ type: 'non_fast_forward' }],
  };
}


// Whether a write that failed is known to have changed nothing. Every other failure (no answer in time, a server error, an
// answer that cannot be read) may have gone through, so it is read back, and said to be unknown where that does not settle
// it. The failure this prevents: a ruleset GitHub took, whose answer ran out of time, was said to be nothing written.
const REFUSALS = new Set(['forbidden', 'plan-has-no-rulesets', 'plan-has-no-protection', 'not-on-plan', 'refused-by-policy', 'ruleset-changed', 'repository-not-visible', 'not-visible', 'not-found', 'issues-off']);
const untouched = done => done?.untouched ?? REFUSALS.has(done?.reason);

// A `gh api` call that failed: { ok: false, reason }, with `untouched` on a write (`-X`) where its reason alone does not
// say it: true where GitHub refused it (the status `gh` ends with is 4xx, but no timeout) or `gh` never started (no
// `result`), else false.
function ghFailure(args, reason, result = null) {
  const status = Number([...`${result?.stdout || ''}${result?.stderr || ''}`.matchAll(/\bHTTP (\d{3})\b/g)].at(-1)?.[1]);
  const known = !result || result.error?.code === 'ENOENT' || (!result.error && status >= 400 && status < 500 && status !== 408);
  return { ok: false, reason, ...(args.includes('-X') && known !== REFUSALS.has(reason) ? { untouched: known } : {}) };
}

function ghJson(args, spawn, input = null) {
  let result;
  try {
    result = spawn(resolvePathExecutable('gh'), ['api', ...args], {
      encoding: 'utf8', timeout: GH_TIMEOUT_MS, maxBuffer: MAX_OUTPUT, windowsHide: true, shell: false,
      ...(input === null ? {} : { input }),
    });
  } catch {
    return ghFailure(args, 'gh-unavailable');
  }
  if (!result || result.error) return ghFailure(args, 'gh-unavailable', result || { error: {} });
  if (result.status !== 0) {
    const stderr = String(result.stderr || '') + String(result.stdout || '');
    if (/HTTP 403/.test(stderr) && /upgrade to github pro|make this repository public/i.test(stderr)) return { ok: false, reason: 'plan-has-no-rulesets' };
    // A 403 that is not a rate limit is a refusal for this account (for example not an admin).
    if (/HTTP 403/.test(stderr) && !/rate limit/i.test(stderr)) return ghFailure(args, 'forbidden', result);
    return ghFailure(args, /HTTP 404/.test(stderr) ? 'repository-not-visible' : 'gh-request-failed', result);
  }
  try { return { ok: true, value: JSON.parse(result.stdout) }; } catch { return { ok: false, reason: 'gh-output-invalid' }; }
}

// Reads every branch ruleset that applies to `slug` ("owner/name"), and the rules GitHub applies to
// Dependabot's sample branch. { ok, rulesets, dependabotRules } or { ok: false, reason }.
function ghRulesetReader(slug, { spawn = childProcess.spawnSync } = {}) {
  const list = ghJson([`repos/${slug}/rulesets?includes_parents=true&targets=branch&per_page=100`], spawn);
  if (!list.ok) return list;
  if (!Array.isArray(list.value)) return { ok: false, reason: 'gh-output-invalid' };
  const rulesets = [];
  for (const entry of list.value) {
    if (!entry || !Number.isInteger(entry.id)) return { ok: false, reason: 'gh-output-invalid' };
    const detail = ghJson([`repos/${slug}/rulesets/${entry.id}`], spawn);
    if (!detail.ok) return detail;
    rulesets.push(detail.value);
  }
  const branchRules = ghJson([`repos/${slug}/rules/branches/${DEPENDABOT_SAMPLE_BRANCH}?per_page=100`], spawn);
  if (!branchRules.ok) return branchRules;
  if (!Array.isArray(branchRules.value)) return { ok: false, reason: 'gh-output-invalid' };
  return { ok: true, rulesets, dependabotRules: branchRules.value };
}

// Creates the ruleset on `slug` ("owner/name"). { ok: true, id } or { ok: false, reason }.
function ghRulesetCreator(slug, { spawn = childProcess.spawnSync } = {}) {
  const created = ghJson(['-X', 'POST', `repos/${slug}/rulesets`, '--input', '-'], spawn, JSON.stringify(noForcePushRulesetBody()));
  if (!created.ok) return created;
  return created.value && Number.isInteger(created.value.id) ? { ok: true, id: created.value.id } : { ok: false, reason: 'gh-output-invalid' };
}

// Repairs the shown old-shape ruleset `entry` ({ id, name }, from rulesetVerdict) on `slug`: reads it,
// refuses when it is no longer that ruleset in that shape (ruleset-changed), sends only its branch
// conditions with Dependabot's branches left out, then reads it back: the exclusion holds, and its
// name, target, enforcement, rules, included branches and bypass list are as they were. Nothing else
// about the ruleset is written. { ok: true } or { ok: false, reason }.
function ghDependabotExclusionWriter(slug, entry, { spawn = childProcess.spawnSync } = {}) {
  const endpoint = `repos/${slug}/rulesets/${entry.id}`;
  const before = ghJson([endpoint], spawn);
  if (!before.ok) return { ...before, untouched: true };
  const ruleset = before.value;
  if (!oldShape(ruleset) || ruleset.id !== entry.id || ruleset.name !== entry.name) return { ok: false, reason: 'ruleset-changed' };
  const conditions = { ...ruleset.conditions, ref_name: { ...ruleset.conditions.ref_name, exclude: [DEPENDABOT_BRANCHES] } };
  const written = ghJson(['-X', 'PUT', endpoint, '--input', '-'], spawn, JSON.stringify({ conditions }));
  if (untouched(written)) return written;
  const after = ghJson([endpoint], spawn);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const holds = after.ok && blocksForcePushes(after.value) && excludesOnlyDependabot(after.value)
    && same(after.value.conditions.ref_name.include, ruleset.conditions.ref_name.include)
    && ['name', 'target', 'enforcement', 'rules', 'bypass_actors'].every(key => same(after.value[key], ruleset[key]));
  return holds ? { ok: true } : written.ok ? { ok: false, reason: 'not-read-back' } : written;
}

// { status: present | old-shape | missing | not-enforceable | unverified | not-applicable, reason, bypass } for the repository
// at `root`, with `old` and `blocked_by` as rulesetVerdict says. `reader(slug)` is injectable for tests.
function noForcePushRuleset(root, { reader = ghRulesetReader } = {}) {
  return readVerdict(root, reader, read => rulesetVerdict(read.rulesets, read.dependabotRules));
}

function readVerdict(root, reader, verdict) {
  let identity;
  try { identity = governance.readIdentity(root); } catch { return Object.freeze({ status: 'unverified', reason: 'identity-unreadable', bypass: null }); }
  if (governance.UNREADABLE_REPOSITORY.includes(identity.reason)) return Object.freeze({ status: 'unverified', reason: 'identity-unreadable', bypass: null });
  const slug = identity.valid ? governance.remoteSlug(identity.remote) : null;
  if (!identity.valid || identity.remote.host !== 'github.com' || !slug) {
    return Object.freeze({ status: 'not-applicable', reason: 'not-a-github-repository', bypass: null });
  }
  let read;
  try { read = reader(slug); } catch { read = { ok: false, reason: 'reader-failed' }; }
  if (read && read.ok === false && read.reason === 'plan-has-no-rulesets') return Object.freeze({ status: 'not-enforceable', reason: 'plan-has-no-rulesets', bypass: null });
  if (!read || read.ok !== true) return Object.freeze({ status: 'unverified', reason: (read && read.reason) || 'reader-failed', bypass: null });
  return verdict(read);
}

// The second ruleset, for a repository whose merged binding keeps its programme state on the public
// state branch: nobody, Toolkit included, can delete that branch. Force pushes to it are already
// blocked by the no-force-push ruleset above. Added only by `toolkit governance migrate`, within its
// one Enter for all of its GitHub changes; never on a repository without the state branch in its binding.
const STATE_BRANCH = 'DO-NOT-DELETE-IF-TOOLKIT-GOVERNANCE-IS-ENABLED';
const KEEP_STATE_RULESET_NAME = 'Toolkit: keep programme state';

function keepStateRulesetBody() {
  return {
    name: KEEP_STATE_RULESET_NAME,
    target: 'branch',
    enforcement: 'active',
    bypass_actors: [],
    conditions: { ref_name: { include: [`refs/heads/${STATE_BRANCH}`], exclude: [] } },
    rules: [{ type: 'deletion' }],
  };
}

// present when an active branch ruleset covers the state branch (by name or every branch), excludes
// nothing but Dependabot's branches, has a `deletion` rule and lets nobody bypass it. One whose bypass list is not visible to
// this account is present with bypass `not-visible`; one with bypass actors does not count.
function keepStateVerdict(rulesets) {
  const covering = (Array.isArray(rulesets) ? rulesets : []).filter(ruleset => activeBranchRule(ruleset, 'deletion')
    && (ruleset.conditions.ref_name.include.includes(`refs/heads/${STATE_BRANCH}`) || ruleset.conditions.ref_name.include.includes('~ALL'))
    && (excludesNothing(ruleset) || excludesOnlyDependabot(ruleset)));
  if (covering.some(ruleset => Array.isArray(ruleset.bypass_actors) && ruleset.bypass_actors.length === 0)) return Object.freeze({ status: 'present', reason: null, bypass: 'none' });
  if (covering.some(ruleset => !Array.isArray(ruleset.bypass_actors))) return Object.freeze({ status: 'present', reason: null, bypass: 'not-visible' });
  return Object.freeze({ status: 'missing', reason: covering.length ? 'state-branch-deletion-ruleset-allows-bypass' : 'no-active-state-branch-deletion-ruleset', bypass: covering.length ? 'allowed' : null });
}

function keepStateRuleset(root, { reader = ghRulesetReader } = {}) {
  return readVerdict(root, reader, read => keepStateVerdict(read.rulesets));
}

function ghKeepStateRulesetCreator(slug, { spawn = childProcess.spawnSync } = {}) {
  const created = ghJson(['-X', 'POST', `repos/${slug}/rulesets`, '--input', '-'], spawn, JSON.stringify(keepStateRulesetBody()));
  if (!created.ok) return created;
  return created.value && Number.isInteger(created.value.id) ? { ok: true, id: created.value.id } : { ok: false, reason: 'gh-output-invalid' };
}

module.exports = Object.freeze({ RULESET_NAME, DEPENDABOT_BRANCHES, DEPENDABOT_SAMPLE_BRANCH, blockerName, ghFailure, ghJson, untouched, ghDependabotExclusionWriter, rulesetVerdict, noForcePushRulesetBody, ghRulesetReader, ghRulesetCreator, noForcePushRuleset,
  KEEP_STATE_RULESET_NAME, STATE_BRANCH, keepStateRulesetBody, keepStateVerdict, keepStateRuleset, ghKeepStateRulesetCreator });
