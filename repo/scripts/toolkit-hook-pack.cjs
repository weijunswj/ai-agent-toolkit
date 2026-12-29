#!/usr/bin/env node
'use strict';

// The hook test pack: one list of tool calls every hook change must keep deciding the same way, run
// the way the installed hosts start the hooks. Rows live in repo/tests/hook-pack/corpus/<family>.json
// (format: repo/tests/hook-pack/README.md). For each row the runner:
//   - builds the row's fixture (a plain folder, or a repository that is governed, undecided or has no
//     GitHub remote, with commits, extra working trees, staged files and a transcript) in its own temp
//     folder, with its own home, so no row reads the real user's state or another row's;
//   - reads the hooks.json of each host the row names from a temporary copy of the plugin, matches
//     the payload against the real matchers, expands ${CLAUDE_PLUGIN_ROOT} or ${PLUGIN_ROOT} to that
//     copy and starts every matching command as its own process through a shell, with the payload on
//     stdin. On Windows the Codex commands are the installed ones setup writes (the PowerShell
//     launcher with `; exit $LASTEXITCODE`), run as Codex runs them;
//   - reads the decision the host would act on (exit code, stdout JSON, and for Claude Code the
//     hook's onFailure setting) and checks it, and that no fixture file changed, against the row.
// A row with status `known-bad` records a bug its lane has not fixed yet: the runner expects it to
// still fail and reports it when it starts passing, so its lane flips it to `pass` in the fix.
// One older than 30 days without an `issue` number fails the run (agedKnownBad); one whose issue is
// closed fails `check-issues` (closedIssueRows), which CI runs with its own token.
//
// Usage:
//   node repo/scripts/toolkit-hook-pack.cjs run [--suite <kind>] [--family <name>[,<name>...]] (or <name>+<name>) [--rows <id,...>]
//        [--host claude|codex] [--against <commit>] [--budget-seconds <n>] [--concurrency <n>]
//   node repo/scripts/toolkit-hook-pack.cjs check-expectations [--base <ref>] [--body-file <file>]
//   node repo/scripts/toolkit-hook-pack.cjs check-issues [--repo <owner/name>] (else GITHUB_REPOSITORY)
//   node repo/scripts/toolkit-hook-pack.cjs validate
// `--against <commit>` is the revert proof: it runs rows against the plugin as it was at that commit
// (by default the rows that commit's corpus does not have) and passes only when every one fails there for a
// reason a busy computer could not have made (`unheard` below).
// `check-expectations` compares the corpus with the base (DIFF_BASE in CI): a row removed, an
// `expect` changed or a row lowered from `pass` to `known-bad` needs a line naming the row under the
// pull request body's "Pack changes" heading (PR_BODY in CI).

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { GitBash } = require('./toolkit-git-bash.cjs');
const { removeHeld } = require('./toolkit-held-remove.cjs');
const { KNOWN_BAD_DAYS, agedKnownBad, closedIssueRows, githubIssue } = require('./toolkit-hook-pack-known-bad.cjs');
const { LATE, STOPPED, failureOf, readAnswer, readingOf, whyUnsure } = require('./toolkit-hook-pack-ends.cjs');
const { contextProblems, expectErrors, failedHookProblem, refusedForTime, unheardHooks, ownerMessageProblems, expectationChanges, explainedRows, fillPins, pinValue } = require('./toolkit-hook-pack-expectations.cjs');
const { GIT_SHAPES } = require('./toolkit-hook-pack-git-shapes.cjs');
const { failureKind, revertReport, scoreboard } = require('./toolkit-hook-pack-report.cjs');
const { SampleRepositories } = require('./toolkit-hook-pack-samples.cjs');
const { HookStarter, startShellsFirst } = require('./toolkit-hook-pack-starter.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const CORPUS_REL = 'repo/tests/hook-pack/corpus';
const SCHEMA = 'toolkit-hook-pack/v1';
const HOSTS = Object.freeze(['claude', 'codex']);
const KINDS = Object.freeze(['benign', 'hostile', 'fault', 'update', 'state', 'parity']);
const EVENTS = Object.freeze(['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionDenied', 'UserPromptSubmit', 'SessionStart', 'Stop']);
// The fixture's Claude desktop session (fixture.desktop_sessions): this session's own file and the
// host-session variable the app sets.
const DESKTOP_SELF = 'local_00000000-0000-4000-8000-000000000001';
const STATUSES = Object.freeze(['pass', 'known-bad']);
const FAULTS = Object.freeze(['deleted-plugin-root', 'remove-file', 'throw-module', 'empty-module', 'zero-file', 'stall-module', 'end-module', 'bad-json', 'empty-input', 'next-release']);
// The line a next-release copy adds to its governed rules, so a row can see which copy's rules it got.
const NEXT_RELEASE_LINE = 'Hook pack next release: this line exists only in the moved copy.';
const GOVERNANCE = Object.freeze(['enabled', 'disabled', 'undecided', 'none']);
// The repository's task auto-merge switch in the fixture's merged binding: on, on but read over a day
// ago, off, not set (the upgrade), not set with older per-app On answers planted, and a version 1 binding.
const PR_UAT = Object.freeze({ valid: 'UAT: NOT_REQUIRED (fixture)', missing: 'Refs #1', invalid: 'UAT: NOT_REQUIRED' });
const TASK_AUTO_MERGE = Object.freeze(['after-gates', 'after-gates-stale', 'off', 'unset', 'legacy-on', 'v1']);
// The gate role a Toolkit launcher marks a gate run with (TOOLKIT_GATE_ROLE).
const GATE_ROLES = Object.freeze(['G0', 'G1', 'G2']);
// What the controller's turn-end live landing read finds on GitHub (#landingFixture).
const LANDINGS = Object.freeze(['ready', 'ready_held', 'ready_owner', 'fail', 'pass_mediums', 'moved', 'moved_bumped', 'ready_main_red', 'unreadable', 'ready_login_unread', 'ready_their_stacked_train', 'ready_ejected', 'ready_failed_by_hand', 'ready_checks_late', 'ready_private_member', 'ready_writer_unread', 'moved_guard_fix', 'moved_guard_swap', 'moved_guard_removed', 'moved_large_patch', 'moved_long_file', 'moved_note_wording', 'moved_note_heading']);
const POSTCONDITIONS = Object.freeze(['no-local-decision-write']);
// The session id every row's hook calls carry (unless the payload sets one).
const HOOK_SESSION_ID = 'hook-pack';
const HOST_SESSIONS = Object.freeze(['matching', 'mismatching', 'empty']);
const ROW_KEYS = new Set(['id', 'source', 'kind', 'hosts', 'event', 'payload', 'fixture', 'fault', 'expect', 'expect_by_host', 'status', 'known_bad_on', 'lane', 'added', 'issue', 'note', 'steps', 'host_session', 'postcondition', 'fixture_may_write']);
const ID = /^[A-Z][A-Za-z0-9._-]*$/;
// The plugin content the hooks can reach: both host manifests, the scripts and contracts, the skill scripts
// the hook modules load, and the CHANGELOG every installed copy ships (the turn-end check's neededRelease).
const PLUGIN_PATHS = Object.freeze(['.claude-plugin', '.codex-plugin', 'repo/scripts', 'repo/contracts', 'repo/docs/CHANGELOG.md', 'skills', 'package.json']);
const SLOW_COMPUTER = path.join(ROOT, 'repo', 'tests', 'support', 'slow-computer.cjs').replace(/\\/g, '/');
const HOOKS_JSON = Object.freeze({ claude: '.claude-plugin/hooks/hooks.json', codex: '.codex-plugin/hooks/hooks.json' });
const ROOT_VARIABLE = Object.freeze({ claude: '${CLAUDE_PLUGIN_ROOT}', codex: '${PLUGIN_ROOT}' });
// Each hook keeps its own timeout, as the hosts do, on a stall-module row too: a hook that runs a
// module as its own timed process (the push check) answers within its own timeout, so a shorter wait
// would stop it before it decides. A command hook that names none gets the time its host documents
// for that event, and no hook gets more than its host allows a plugin hook on that event, such as a
// session end (repo/tests/hook-pack/host-timeouts.json); a host the file does not list fails.
let hostTimeouts = null;
function hookTimeoutMs(host, event, hook) {
  hostTimeouts ??= JSON.parse(fs.readFileSync(path.join(ROOT, 'repo', 'tests', 'hook-pack', 'host-timeouts.json'), 'utf8')).hosts;
  const known = Object.hasOwn(hostTimeouts, host) ? hostTimeouts[host] : null;
  const ms = hook.timeout ? hook.timeout * 1000 : known && (Object.hasOwn(known.lowered_ms, event) ? known.lowered_ms[event] : known.default_ms);
  if (!Number.isInteger(ms) || ms < 1) throw new Error(`repo/tests/hook-pack/host-timeouts.json gives no default timeout for ${host} ${event}.`);
  const cap = known && Object.hasOwn(known.capped_ms, event) ? known.capped_ms[event] : Infinity;
  return Math.min(ms, cap);
}
// The pack runs in its own CI job; a few rows at a time keeps each hook near its real speed.
const DEFAULT_CONCURRENCY = Math.max(1, Math.min(6, Math.floor(os.availableParallelism() / 2)));
// Built from pieces at run time, so no credential-shaped text sits in the repository.
const fakeCredential = () => ['gh', 'p_', 'A1b2C3d4E5f6G7h8'.repeat(2), 'Q9r0'].join('');
// The model a stack-registry route pins, in the registry's spelling (`{pin-model:...}`; the placeholders are
// filled by fillPins in toolkit-hook-pack-expectations.cjs). An unknown route throws.
const pinnedModel = (profile, member) => pinValue(require('./toolkit-gate-route.cjs').loadRegistry(), profile, member);

class UsageError extends Error {}

// ---- Corpus ----

function corpusDir(root = ROOT) { return path.join(root, ...CORPUS_REL.split('/')); }

function parseCorpusFile(text, name) {
  let data;
  try { data = JSON.parse(text); } catch (error) { return { errors: [`${name}: not JSON (${error.message})`], rows: [] }; }
  const errors = [];
  if (!data || data.schema !== SCHEMA) errors.push(`${name}: schema must be ${SCHEMA}`);
  const family = path.basename(name, '.json');
  if (data?.family !== family) errors.push(`${name}: family must be "${family}" (the file name)`);
  if (!Array.isArray(data?.rows)) return { errors: [...errors, `${name}: rows must be a list`], rows: [] };
  data.rows.forEach((row, index) => errors.push(...rowErrors(row).map(error => `${name} row ${row?.id || index}: ${error}`)));
  return { errors, rows: data.rows.map(row => ({ ...row, family })) };
}

function rowErrors(row) {
  const errors = [];
  if (!row || typeof row !== 'object' || Array.isArray(row)) return ['must be an object'];
  for (const key of Object.keys(row)) if (!ROW_KEYS.has(key)) errors.push(`unknown key ${key}`);
  if (typeof row.id !== 'string' || !ID.test(row.id)) errors.push('id must start with a capital letter and use letters, digits, dot, dash or underscore');
  if (typeof row.source !== 'string' || !row.source.trim()) errors.push('source must say where the row came from');
  if (!KINDS.includes(row.kind)) errors.push(`kind must be one of ${KINDS.join(', ')}`);
  if (!Array.isArray(row.hosts) || !row.hosts.length || row.hosts.some(host => !HOSTS.includes(host)) || new Set(row.hosts).size !== row.hosts.length) errors.push('hosts must list claude, codex or both');
  if (row.event !== undefined && !EVENTS.includes(row.event)) errors.push(`event must be one of ${EVENTS.join(', ')}`);
  if (row.host_session !== undefined && !HOST_SESSIONS.includes(row.host_session)) errors.push(`host_session must be one of ${HOST_SESSIONS.join(', ')}, or omitted for an absent variable`);
  if (!row.payload || typeof row.payload !== 'object' || Array.isArray(row.payload)) errors.push('payload must be the tool call object the host sends');
  errors.push(...expectErrors(row.expect, 'expect'));
  if (row.expect_by_host !== undefined) {
    if (!row.expect_by_host || typeof row.expect_by_host !== 'object') errors.push('expect_by_host must be an object');
    else for (const [host, expect] of Object.entries(row.expect_by_host)) {
      if (!row.hosts?.includes(host)) errors.push(`expect_by_host names ${host}, which the row does not run on`);
      errors.push(...expectErrors(expect, `expect_by_host.${host}`));
    }
    if (typeof row.note !== 'string' || !row.note.trim()) errors.push('a row whose hosts decide differently needs a note saying why');
  }
  if (!STATUSES.includes(row.status)) errors.push(`status must be ${STATUSES.join(' or ')}`);
  if (row.postcondition !== undefined && !POSTCONDITIONS.includes(row.postcondition)) errors.push('unknown postcondition');
  // The files a row's hooks are meant to write in the fixture: only Toolkit's own files in the clone's git
  // folder (a clone's own governance no); any other change to the fixture is still a problem.
  if (row.fixture_may_write !== undefined && (!Array.isArray(row.fixture_may_write) || !row.fixture_may_write.length || row.fixture_may_write.some(name => typeof name !== 'string' || !/^\.git\/toolkit\/[a-z0-9][a-z0-9.-]*$/.test(name)))) errors.push('fixture_may_write lists only files under .git/toolkit/');
  if (row.status === 'known-bad') {
    if (typeof row.lane !== 'string' || !row.lane.trim()) errors.push('a known-bad row names the lane that fixes it');
    if (typeof row.added !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.added)) errors.push('a known-bad row gives the date it was added (YYYY-MM-DD)');
    if (row.known_bad_on !== undefined && (!Array.isArray(row.known_bad_on) || !row.known_bad_on.length || row.known_bad_on.some(host => !row.hosts?.includes(host)))) errors.push('known_bad_on lists some of the row\'s hosts');
    if (row.issue !== undefined && (!Number.isInteger(row.issue) || row.issue < 1)) errors.push('issue is the number of the issue that tracks a known-bad row');
  } else if (row.known_bad_on !== undefined || row.lane !== undefined || row.added !== undefined || row.issue !== undefined) errors.push('only a known-bad row has known_bad_on, lane, added or issue');
  if (row.fault !== undefined) {
    if (!FAULTS.includes(row.fault?.type)) errors.push(`fault.type must be one of ${FAULTS.join(', ')}`);
    else if (['remove-file', 'empty-module', 'zero-file'].includes(row.fault.type)) {
      if (typeof row.fault.file !== 'string' || !/^repo\/(?:scripts|contracts\/[a-z-]+)\/[A-Za-z0-9._-]+$/.test(row.fault.file)) errors.push('this fault names a file under repo/scripts or in a folder of repo/contracts');
    } else if (['throw-module', 'stall-module', 'end-module'].includes(row.fault.type) && (typeof row.fault.file !== 'string' || !/^repo\/scripts\/[A-Za-z0-9._-]+$/.test(row.fault.file))) errors.push('this fault names a file under repo/scripts');
    if (row.fault?.late !== undefined && (row.fault.type !== 'stall-module' || typeof row.fault.late?.script !== 'string' || !Number.isInteger(row.fault.late.ms) || row.fault.late.ms < 1 || row.fault.late.ms > 115000)) errors.push('fault.late goes with stall-module: { script, ms }, with ms from 1 to 115000');
  }
  errors.push(...fixtureErrors(row.fixture));
  if (row.steps !== undefined) {
    if (!Array.isArray(row.steps) || row.steps.length < 1 || row.steps.length > 24) errors.push('steps must list 1 to 24 preceding hook events');
    else row.steps.forEach((step, index) => {
      if (!step || typeof step !== 'object' || Array.isArray(step)) { errors.push(`step ${index + 1} must be an object`); return; }
      for (const key of Object.keys(step)) if (!['event', 'payload', 'expect', 'expect_by_host', 'note', 'host_session', 'desktop_self', 'transcript_after', 'reopens', 'runs_out_of_time'].includes(key)) errors.push(`step ${index + 1} has unknown key ${key}`);
      if (step.desktop_self !== undefined && (!step.desktop_self || typeof step.desktop_self !== 'object' || Array.isArray(step.desktop_self) || row.fixture?.desktop_self === undefined)) errors.push(`step ${index + 1}: desktop_self must be an object of fields, in a row whose fixture has desktop_self`);
      errors.push(...require(path.join(ROOT, 'repo', 'tests', 'support', 'hook-pack-reopened-tasks.cjs')).reopenErrors(step.reopens, row.fixture, index + 1));
      if (step.runs_out_of_time !== undefined && (step.runs_out_of_time !== true || !row.fixture?.landing_read_ms || step.expect?.decision !== 'deny')) errors.push(`step ${index + 1}: runs_out_of_time is true, on a step refused beside landing_read_ms`);
      if (step.transcript_after !== undefined && (!Array.isArray(step.transcript_after) || !step.transcript_after.length || step.transcript_after.some(entry => !entry || typeof entry !== 'object' || Array.isArray(entry)))) errors.push(`step ${index + 1}: transcript_after lists transcript entries`);
      const candidate = { id: row.id, source: row.source, hosts: row.hosts, kind: row.kind, status: 'pass',
        event: step.event, payload: step.payload, expect: step.expect, expect_by_host: step.expect_by_host, note: step.note, host_session: step.host_session };
      errors.push(...rowErrors(candidate).map(error => `step ${index + 1}: ${error}`));
    });
  }
  return errors;
}

const EVIDENCE_BINDINGS = ['fresh', 'stale'];
const EVIDENCE_METADATA = ['verified', 'public', 'wrong-head'];

const desktopSessionId = index => `local_00000000-0000-4000-8000-${String(index + 2).padStart(12, '0')}`;

const buildChecks = () => require(path.join(ROOT, 'repo', 'tests', 'support', 'build-checks.cjs'));
const unsavedWork = () => require(path.join(ROOT, 'repo', 'tests', 'support', 'unsaved-work-pack.cjs'));
function fixtureErrors(fixture) {
  if (fixture === undefined) return [];
  if (!fixture || typeof fixture !== 'object' || Array.isArray(fixture)) return ['fixture must be an object'];
  const errors = [];
  for (const key of Object.keys(fixture)) if (!['repo', 'unsaved_work', 'transcript', 'files', 'controller_notes', 'owner_session', 'gate_role', 'evidence_merge', 'slow_proposal', 'issue_closure', 'closure_cloud', 'closure_delay_ms', 'start_delay_ms', 'crashed_update', 'closure_transport', 'bank_open', 'attention_net', 'attention_holder', 'attention_owner_steps', 'desktop_sessions', 'gate_records', 'entrypoint', 'governance_parts', 'slow_ci', 'desktop_self', 'owed_check_aged_hours', 'owed_check_memory', 'landing', 'agent_uats', 'agent_uats_read_hours_ago', 'builders', 'side_transcripts', 'parent_live', 'waits', 'lanes', 'gate_chats', 'train_bump_files', 'transcript_older_mb', 'toolkit_link', 'ready_pulls', 'misplaced_class', 'over_size', 'landing_read_ms', 'main_org_workflow', 'closing_reads', 'desktop_folder', 'build_checks', 'kept_steps'].includes(key)) errors.push(`fixture has unknown key ${key}`);
  if (fixture.gate_chats !== undefined && fixture.gate_chats !== 'unreadable' && (!Array.isArray(fixture.gate_chats) || !fixture.repo
    || fixture.gate_chats.some(entry => !entry || typeof entry !== 'object' || typeof entry.chat !== 'string' || !['G0', 'G1', 'G2'].includes(entry.gate)
      || (entry.state !== undefined && !require(path.join(ROOT, 'repo', 'scripts', 'toolkit-gate-chats.cjs')).STATES.includes(entry.state)) || [entry.head, entry.branch, entry.plan].filter(value => value !== undefined).length > 1
      || Object.keys(entry).some(key => !['chat', 'gate', 'state', 'head', 'branch', 'plan', 'broken'].includes(key))))) errors.push('fixture.gate_chats is unreadable, or a list of { chat, gate, state?, head|branch|plan?, broken? } with a repository');
  if (fixture.owed_check_aged_hours !== undefined && (!fixture.repo || fixture.repo.governance !== 'enabled' || typeof fixture.owed_check_aged_hours !== 'number'
    || !(fixture.owed_check_aged_hours > 0) || fixture.owed_check_aged_hours > 24 * 30)) errors.push('fixture.owed_check_aged_hours needs an enabled repository and a number of hours above 0, at most 720');
  if (fixture.owed_check_memory !== undefined && (fixture.repo?.governance !== 'enabled' || !fixture.owed_check_memory || typeof fixture.owed_check_memory !== 'object'
    || Object.keys(fixture.owed_check_memory).some(key => !['wind_down', 'dropped', 'starts'].includes(key)))) errors.push('fixture.owed_check_memory needs an enabled repository and any of wind_down, dropped and starts');
  if (fixture.slow_ci !== undefined && !['shards', 'lopsided', 'both'].includes(fixture.slow_ci)) errors.push('fixture.slow_ci is shards, lopsided or both: a daily slow-CI result not shown yet');
  if (fixture.agent_uats !== undefined && (!Array.isArray(fixture.attention_net) || !(fixture.agent_uats === 'not-recorded' || (Array.isArray(fixture.agent_uats) && fixture.agent_uats.every(entry => entry && Number.isInteger(entry.issue) && entry.issue > 0 && (entry.pr === undefined || (Number.isInteger(entry.pr) && entry.pr > 0)) && Object.keys(entry).every(key => ['issue', 'pr'].includes(key))))))) errors.push('fixture.agent_uats needs attention_net, and is not-recorded or entries { issue, pr? }');
  if (fixture.builders !== undefined && (!Array.isArray(fixture.attention_net) || !Array.isArray(fixture.builders) || !Array.isArray(fixture.desktop_sessions)
    || fixture.builders.some(entry => !entry || !Number.isInteger(entry.issue) || entry.issue < 1 || !Number.isInteger(entry.pr) || entry.pr < 1
      || !Number.isInteger(entry.desktop_session) || entry.desktop_session < 0 || entry.desktop_session >= fixture.desktop_sessions.length || Object.keys(entry).some(key => !['issue', 'pr', 'desktop_session'].includes(key))))) errors.push('fixture.builders needs attention_net and desktop_sessions, and entries { issue, pr, desktop_session (an index into desktop_sessions) }');
  if (fixture.waits !== undefined && (!Array.isArray(fixture.attention_net) || fixture.landing !== undefined || !Array.isArray(fixture.waits) || !fixture.waits.length
    || fixture.waits.some(entry => !entry || !Number.isInteger(entry.issue) || entry.issue < 1 || Object.keys(entry).some(key => !['issue', 'on'].includes(key)) || !Array.isArray(entry.on) || !entry.on.length
      || entry.on.some(wait => !wait || !['task', 'pr'].includes(wait.kind) || !Number.isInteger(wait.number) || wait.number < 1 || typeof wait.cleared !== 'boolean' || (wait.own !== undefined && (wait.own !== true || wait.kind !== 'pr'))
        || Object.keys(wait).some(key => !['kind', 'number', 'cleared', 'own'].includes(key))))))
    errors.push('fixture.waits needs attention_net and no landing, and entries { issue, on: [{ kind: task|pr, number, cleared, own? }] }: tasks waiting only on a close or a merge, and what the live read finds');
  errors.push(...buildChecks().packErrors(fixture), ...unsavedWork().packErrors(fixture), ...require(path.join(ROOT, 'repo', 'tests', 'support', 'controller-notes-answers.cjs')).packErrors(fixture));
  if (fixture.agent_uats_read_hours_ago !== undefined && (!Array.isArray(fixture.agent_uats) || typeof fixture.agent_uats_read_hours_ago !== 'number'
    || !(fixture.agent_uats_read_hours_ago > 0) || fixture.agent_uats_read_hours_ago > 24 * 30)) errors.push('fixture.agent_uats_read_hours_ago needs an agent_uats list and a number of hours above 0, at most 720');
  const issues = list => Array.isArray(list) && list.every(issue => Number.isInteger(issue) && issue > 0) && new Set(list).size === list.length;
  // `lanes.live` takes the settings writer's own range (#1467 row 109), so validate never passes a value it refuses.
  const settings = require('./toolkit-controller-settings.cjs');
  if (fixture.lanes !== undefined && (!Array.isArray(fixture.attention_net) || !fixture.lanes || typeof fixture.lanes !== 'object' || !Number.isInteger(fixture.lanes.in_use) || fixture.lanes.in_use < 0
    || !issues(fixture.lanes.picks?.map?.(entry => entry?.issue ?? entry)) || fixture.lanes.picks.some(entry => typeof entry === 'object' && (Object.keys(entry).sort().join() !== 'issue,owed' || entry.owed !== true)) || !Array.isArray(fixture.lanes.builds) || !issues(fixture.lanes.builds.map(entry => entry?.issue ?? entry)) || fixture.lanes.builds.some(entry => typeof entry === 'object' && (Object.keys(entry).sort().join() !== 'hours_ago,issue' || !(entry.hours_ago > 0))) || Object.keys(fixture.lanes).some(key => !['in_use', 'picks', 'builds', 'blocked', 'working', 'live'].includes(key)) || (fixture.lanes.blocked !== undefined && !issues(fixture.lanes.blocked))
    || (fixture.lanes.working !== undefined && (!Array.isArray(fixture.lanes.working) || fixture.lanes.working.some(entry => !Number.isInteger(entry?.issue) || typeof entry.session !== 'string' || !(entry.queue === undefined || (Number.isInteger(entry.queue) && entry.queue >= 1)) || Object.keys(entry).some(key => !['issue', 'session', 'queue', 'frees'].includes(key)) || !(entry.frees === undefined || entry.frees === false || typeof entry.frees === 'string')))) || (fixture.lanes.live !== undefined && (fixture.repo?.governance !== 'enabled' || !(Number.isInteger(fixture.lanes.live) && fixture.lanes.live >= 1 && fixture.lanes.live <= settings.MAX_LANES))))) {
    errors.push(`fixture.lanes needs attention_net, and is { in_use, picks: [issue or { issue, owed: true }], builds: [issue or { issue, hours_ago }], blocked?: [issue], working?: [{ issue, session, queue?, frees? }], live? }: the lanes part of the attention cache, its picks in the order they are taken (owed: an earlier start skipped the task with no chat to open), the builds (handed out that many hours ago, else at a time not known), the tasks another open task blocks and the chats with live work (not given: not known); live, in an enabled repository, is this computer's live lanes, 1 to ${settings.MAX_LANES}`);
  }
  errors.push(...require(path.join(ROOT, 'repo', 'tests', 'support', 'landing-facts.cjs')).packErrors(fixture, LANDINGS));
  if (fixture.desktop_self !== undefined && (!fixture.desktop_self || typeof fixture.desktop_self !== 'object' || Array.isArray(fixture.desktop_self))) errors.push('fixture.desktop_self must be an object of fields for this session\'s own desktop file');
  else if (fixture.desktop_folder !== undefined && (fixture.desktop_folder !== 'app' || (fixture.desktop_self === undefined && fixture.desktop_sessions === undefined))) errors.push('fixture.desktop_folder is "app", beside desktop_self or desktop_sessions');
  if (fixture.governance_parts !== undefined && (!fixture.repo || fixture.repo.governance !== 'enabled' || !fixture.governance_parts || typeof fixture.governance_parts !== 'object' || Array.isArray(fixture.governance_parts)
    || Object.keys(fixture.governance_parts).some(key => !['app', 'store', 'owed', 'paused', 'closed'].includes(key)) || (fixture.governance_parts.closed !== undefined && !(issues(fixture.governance_parts.closed) && fixture.lanes))
    || (fixture.governance_parts.paused !== undefined && (!Array.isArray(fixture.governance_parts.paused) || fixture.governance_parts.paused.some(item => !issues([item?.issue, item?.for]) || typeof item.because !== 'string' || !item.because))) || (fixture.governance_parts.owed !== undefined && (!Array.isArray(fixture.governance_parts.owed) || !fixture.governance_parts.owed.length || fixture.governance_parts.owed.length > 8 || fixture.governance_parts.owed.some(item => typeof item?.label !== 'string' || !item.label || typeof item.who !== 'string' || Object.keys(item).some(key => !['label', 'who'].includes(key)))))
    || (fixture.governance_parts.app !== undefined && !['missing', 'found'].includes(fixture.governance_parts.app))
    || (fixture.governance_parts.store !== undefined && !['usable', 'missing'].includes(fixture.governance_parts.store)))) errors.push('fixture.governance_parts needs an enabled repository and { app?: missing|found, store?: usable|missing, owed?: [{ label, who }] (1 to 8), paused?: [{ issue, for, because }], closed?: [issue] (with lanes) }');
  if (fixture.parent_live !== undefined && (!Array.isArray(fixture.attention_net) || !Array.isArray(fixture.parent_live)
    || fixture.parent_live.some(entry => !entry || typeof entry !== 'object' || !Object.hasOwn(require(path.join(ROOT, 'skills', 'github-program-reconciler', 'scripts', 'programme-state.cjs')).FINDING_CODES, entry.code)
      || !['new', 'acknowledged', 'resolved', 'disposed'].includes(entry.state) || typeof entry.age_hours !== 'number' || entry.age_hours < 0 || Object.keys(entry).some(key => !['code', 'state', 'age_hours', 'issue', 'kind'].includes(key))))) errors.push('fixture.parent_live needs attention_net, and entries { code (a known finding code), state, age_hours, issue?, kind? }: the findings, open or answered, a live read finds on the parent');
  if (fixture.attention_net !== undefined && (!fixture.repo || fixture.repo.governance !== 'enabled' || !Array.isArray(fixture.attention_net)
    || fixture.attention_net.some(entry => !entry || typeof entry !== 'object' || !/^[A-Z][A-Z_]{0,39}$/.test(String(entry.code)) || !['new', 'acknowledged'].includes(entry.state)
      || typeof entry.age_hours !== 'number' || entry.age_hours < 0 || (entry.owner_next !== undefined && (entry.state !== 'acknowledged' || typeof entry.owner_next !== 'string' || !entry.owner_next))
      || Object.keys(entry).some(key => !['code', 'state', 'age_hours', 'issue', 'kind', 'owner_next'].includes(key))))) errors.push('fixture.attention_net needs an enabled repository and entries { code, state, age_hours, issue?, kind?, owner_next? (an acknowledged one\'s owner step) }');
  if (fixture.attention_owner_steps !== undefined && (!fixture.repo || fixture.repo.governance !== 'enabled' || !Array.isArray(fixture.attention_owner_steps)
    || fixture.attention_owner_steps.some(entry => !entry || typeof entry !== 'object' || !Number.isInteger(entry.issue) || !['decision', 'uat', 'close_ok'].includes(entry.kind)
      || (entry.merge !== undefined && !(entry.merge === true && entry.kind === 'decision'))
      || Object.keys(entry).some(key => !['issue', 'kind', 'merge', 'pr', 'needs'].includes(key))))) errors.push('fixture.attention_owner_steps needs an enabled repository and entries { issue, kind: decision|uat|close_ok, merge?: true on a decision, pr?, needs? }');
  if (fixture.kept_steps !== undefined && (!Array.isArray(fixture.attention_net) || !Array.isArray(fixture.kept_steps) || !fixture.kept_steps.length
    || fixture.kept_steps.some(entry => typeof entry?.step !== 'string' || !['undefined', 'boolean'].includes(typeof entry.held)
      || Object.keys(entry).some(key => !['step', 'held'].includes(key))))) errors.push('fixture.kept_steps needs attention_net and entries { step, held? }: owner steps Toolkit 3.348 kept');
  // Who holds the parent in the attention cache, as the refresh records it (one of its known kinds).
  if (fixture.attention_holder !== undefined && (!fixture.repo || fixture.repo.governance !== 'enabled' || !['setup', 'controller', 'unheld'].includes(fixture.attention_holder))) errors.push('fixture.attention_holder needs an enabled repository and is setup, controller or unheld');
  if (fixture.gate_records !== undefined && (!fixture.repo || fixture.repo.governance !== 'enabled' || !Array.isArray(fixture.gate_records)
    || fixture.gate_records.some(entry => !entry || typeof entry !== 'object' || !Number.isInteger(entry.issue) || typeof entry.assignment !== 'string'
      || (entry.host === null ? entry.session !== undefined : typeof entry.session !== 'string')
      || (entry.minutes_ago !== undefined && (!Number.isInteger(entry.minutes_ago) || entry.minutes_ago < 0 || entry.minutes_ago > 43200))
      || Object.keys(entry).some(key => !['issue', 'assignment', 'session', 'closed', 'host', 'minutes_ago'].includes(key))))) errors.push('fixture.gate_records needs an enabled repository and entries { issue, assignment, session, closed?, minutes_ago? } or { issue, assignment, host: null, closed?, minutes_ago? }');
  if (fixture.entrypoint !== undefined && (typeof fixture.entrypoint !== 'string' || !/^[a-z0-9_-]+$/.test(fixture.entrypoint))) errors.push('fixture.entrypoint is the name of a Claude Code entry point');
  if (fixture.desktop_sessions !== undefined && (!Array.isArray(fixture.desktop_sessions) || fixture.desktop_sessions.some(entry => !entry || typeof entry !== 'object' || Array.isArray(entry)))) errors.push('fixture.desktop_sessions must list session file objects');
  if (fixture.closure_cloud !== undefined && typeof fixture.closure_cloud !== 'boolean') errors.push('closure_cloud must be boolean');
  if (fixture.closure_delay_ms !== undefined && (!Number.isInteger(fixture.closure_delay_ms) || fixture.closure_delay_ms < 1 || fixture.closure_delay_ms > 60000)) errors.push('closure_delay_ms must be bounded');
  if (fixture.start_delay_ms !== undefined && (!Number.isInteger(fixture.start_delay_ms) || fixture.start_delay_ms < 1 || fixture.start_delay_ms > 5000)) errors.push('start_delay_ms must be bounded');
  if (fixture.closure_transport !== undefined && !['missing', 'signed-out'].includes(fixture.closure_transport)) errors.push('closure_transport must name an isolated failure');
  if (fixture.issue_closure !== undefined && (!['open-child', 'closed-child', 'nested-open', 'unavailable', 'target-pr', 'missing-gone', 'retained-title', 'train-members', 'train-carried', 'train-carried-diverged', 'train-ejected', 'train-sibling', 'train-sibling-row', 'owner-test-recorded', 'owner-test-unrecorded', 'owner-test-outsider', 'owner-test-edited', 'owner-test-reverted', 'owner-test-reverted-unmerged', 'rows-left', ...rowsTable().KINDS, 'merging-train-two-closes'].includes(fixture.issue_closure) || !fixture.repo)) errors.push('fixture.issue_closure needs a repository and a supported native child state');
  if (fixture.train_bump_files !== undefined && (!/^train-/.test(String(fixture.issue_closure)) || !Array.isArray(fixture.train_bump_files) || !fixture.train_bump_files.length
    || fixture.train_bump_files.some(entry => !entry || typeof entry.filename !== 'string' || entry.status !== 'modified' || typeof entry.patch !== 'string'
      || Object.keys(entry).some(key => !['filename', 'status', 'patch'].includes(key))))) errors.push('fixture.train_bump_files needs a train issue_closure and entries { filename, status: modified, patch }: the other files the train\'s bump commit changes');
  if (fixture.slow_proposal !== undefined && (fixture.slow_proposal !== true || fixture.repo?.governance !== 'undecided')) errors.push('fixture.slow_proposal needs an undecided repository');
  if (fixture.evidence_merge !== undefined) {
    const spec = fixture.evidence_merge;
    if (!spec || typeof spec !== 'object' || Array.isArray(spec)
      || Object.keys(spec).some(key => !['from', 'binding', 'metadata'].includes(key))
      || !['store', 'parent'].includes(spec.from) || !EVIDENCE_BINDINGS.includes(spec.binding || 'fresh')
      || !EVIDENCE_METADATA.includes(spec.metadata || 'verified') || !fixture.repo
      || (spec.from === 'parent' ? fixture.repo.governance !== 'enabled'
        : fixture.repo.governance !== 'undecided' || fixture.repo.name !== 'evidence' || fixture.repo.owner !== undefined)) errors.push('fixture.evidence_merge needs a parent or evidence store repository, a supported binding and metadata result');
  }
  if (fixture.owner_session !== undefined && fixture.owner_session !== true) errors.push('fixture.owner_session is true or left out');
  if (fixture.bank_open !== undefined && (![true, 'used', 'late', 'table'].includes(fixture.bank_open) || fixture.owner_session !== true || fixture.repo?.governance !== 'enabled')) errors.push('fixture.bank_open needs owner_session and an enabled repository, and is true, used, late (shown 45 minutes ago), table (late, and it asked nothing) or left out');
  if (fixture.gate_role !== undefined && !GATE_ROLES.includes(fixture.gate_role)) errors.push(`fixture.gate_role is one of ${GATE_ROLES.join(', ')}`);
  const repo = fixture.repo;
  if (repo !== undefined) {
    if (!repo || typeof repo !== 'object') errors.push('fixture.repo must be an object');
    else {
      for (const key of Object.keys(repo)) if (!['governance', 'name', 'owner', 'commits', 'worktrees', 'nested_worktrees', 'staged', 'branch', 'task_auto_merge', 'cached_binding_store', 'legacy_answer', 'binding_status', 'can_write', 'remote_main', 'remotes', 'min_toolkit', 'toolkit_refresh', 'origin_copies', 'proof_receipt', 'damaged', 'git_shape', 'cached_refresh_error', 'pr_opener', 'pr_uat', 'signed_in', 'own_train', 'held_packages', 'always_ask'].includes(key)) errors.push(`fixture.repo has unknown key ${key}`);
      if (repo.damaged !== undefined && (!['config', 'head'].includes(repo.damaged) || repo.governance !== 'enabled')) errors.push('fixture.repo.damaged needs governance enabled and is config or head');
      if (repo.git_shape !== undefined && (!Object.hasOwn(GIT_SHAPES, repo.git_shape) || repo.governance !== 'enabled' || repo.damaged !== undefined)) errors.push(`fixture.repo.git_shape needs governance enabled, no damaged, and is one of ${Object.keys(GIT_SHAPES).join(', ')}`);
      if (repo.cached_refresh_error !== undefined && (typeof repo.cached_refresh_error !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(repo.cached_refresh_error) || repo.governance !== 'enabled')) errors.push('fixture.repo.cached_refresh_error needs governance enabled and is a refresh failure code');
      if (repo.origin_copies !== undefined && (repo.origin_copies !== true || repo.governance !== 'enabled')) errors.push('fixture.repo.origin_copies needs governance enabled and is true or left out');
      if (repo.toolkit_refresh !== undefined && (!['proved', 'edited'].includes(repo.toolkit_refresh) || repo.task_auto_merge === undefined)) errors.push('fixture.repo.toolkit_refresh needs task_auto_merge and is proved or edited');
      if (repo.proof_receipt !== undefined && (repo.proof_receipt !== true || repo.toolkit_refresh !== 'proved')) errors.push('fixture.repo.proof_receipt needs toolkit_refresh proved and is true or left out');
      errors.push(...require(path.join(ROOT, 'repo', 'tests', 'support', 'hook-pack-remotes.cjs')).remoteProblems(repo));
      if (repo.can_write !== undefined && (repo.can_write !== false || repo.governance !== 'undecided')) errors.push('fixture.repo.can_write needs governance undecided and is false or left out');
      if (repo.owner !== undefined && (repo.governance !== 'undecided' || !/^[A-Za-z0-9-]+$/.test(repo.owner))) errors.push('fixture.repo.owner needs governance undecided and is a plain owner name');
      if (repo.cached_binding_store !== undefined && (repo.cached_binding_store !== true || repo.governance !== 'undecided')) errors.push('fixture.repo.cached_binding_store needs governance undecided and is true or left out');
      if (repo.nested_worktrees !== undefined && (!Array.isArray(repo.nested_worktrees) || repo.nested_worktrees.some(tree => !tree || !/^[a-z0-9-]+$/.test(tree.branch || '')
        || (tree.commits !== undefined && (!Array.isArray(tree.commits) || tree.commits.some(commit => !commit || typeof commit.files !== 'object')))))) errors.push('fixture.repo.nested_worktrees lists { branch, commits } objects');
      if (repo.pr_opener !== undefined && (repo.task_auto_merge === undefined || typeof repo.pr_opener !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}(?:\[bot\])?$/.test(repo.pr_opener))) errors.push('fixture.repo.pr_opener needs task_auto_merge and is a GitHub login');
      if (repo.pr_uat !== undefined && (repo.task_auto_merge === undefined || !Object.hasOwn(PR_UAT, repo.pr_uat))) errors.push(`fixture.repo.pr_uat needs task_auto_merge and is one of ${Object.keys(PR_UAT).join(', ')}`); if (repo.held_packages !== undefined && (repo.task_auto_merge === undefined || !Array.isArray(repo.held_packages) || !repo.held_packages.length || repo.held_packages.some(name => typeof name !== 'string' || !/^[A-Za-z0-9@][A-Za-z0-9@/._~:-]{0,213}$/.test(name)))) errors.push('fixture.repo.held_packages needs task_auto_merge and lists package names');
      if (repo.always_ask !== undefined && (repo.task_auto_merge === undefined || !Array.isArray(repo.always_ask?.list) || typeof repo.always_ask.read !== 'boolean')) errors.push('fixture.repo.always_ask needs task_auto_merge and is { list, read }');
      if (repo.signed_in !== undefined && (repo.task_auto_merge === undefined || repo.signed_in !== 'unread')) errors.push('fixture.repo.signed_in needs task_auto_merge and is unread or left out');
      if (repo.own_train !== undefined && (repo.task_auto_merge === undefined || repo.governance !== 'enabled' || !require(path.join(ROOT, 'repo', 'tests', 'support', 'hook-pack-own-train.cjs')).KINDS.includes(repo.own_train))) errors.push('fixture.repo.own_train needs governance enabled and task_auto_merge, and names one of its train kinds');
      if (repo.task_auto_merge !== undefined && (repo.governance !== 'enabled' || !TASK_AUTO_MERGE.includes(repo.task_auto_merge))) errors.push(`fixture.repo.task_auto_merge needs governance enabled and is one of ${TASK_AUTO_MERGE.join(', ')}`);
      if (repo.min_toolkit !== undefined && (repo.governance !== 'enabled' || typeof repo.min_toolkit !== 'string' || !(/^\d+\.\d+\.\d+$/.test(repo.min_toolkit) || repo.min_toolkit === 'flagged'))) errors.push('fixture.repo.min_toolkit needs governance enabled and is a MAJOR.MINOR.PATCH version or flagged');
      if (repo.legacy_answer !== undefined && !['yes', 'no', 'damaged'].includes(repo.legacy_answer)) errors.push('legacy_answer must be yes, no or damaged');
      if (repo.binding_status !== undefined && repo.binding_status !== 'unavailable') errors.push('binding_status must be unavailable');
      if (!GOVERNANCE.includes(repo.governance)) errors.push(`fixture.repo.governance must be one of ${GOVERNANCE.join(', ')}`);
      if (repo.name !== undefined && !/^[A-Za-z0-9._-]+$/.test(repo.name)) errors.push('fixture.repo.name must be a plain repository name');
      if (repo.commits !== undefined && (!Array.isArray(repo.commits) || repo.commits.some(commit => !commit || typeof commit.files !== 'object'))) errors.push('fixture.repo.commits lists { files, message } objects');
      if (repo.worktrees !== undefined && (!Array.isArray(repo.worktrees) || repo.worktrees.some(name => !/^[a-z0-9-]+$/.test(name)))) errors.push('fixture.repo.worktrees lists branch names');
    }
  }
  if (fixture.transcript !== undefined && !Array.isArray(fixture.transcript)) errors.push('fixture.transcript lists transcript entries');
  if (fixture.side_transcripts !== undefined && (!fixture.side_transcripts || typeof fixture.side_transcripts !== 'object' || Array.isArray(fixture.side_transcripts)
    || Object.entries(fixture.side_transcripts).some(([id, rows]) => !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)
      || !Array.isArray(rows) || rows.some(row => !row || typeof row !== 'object' || Array.isArray(row))))) errors.push('fixture.side_transcripts maps CLI session ids to their transcript entries');
  if (fixture.files !== undefined && (typeof fixture.files !== 'object' || Array.isArray(fixture.files))) errors.push('fixture.files maps paths in the working folder to their text');
  if (fixture.crashed_update !== undefined && (fixture.crashed_update !== true || fixture.repo?.governance !== 'enabled')) errors.push('fixture.crashed_update needs an enabled repository and is true or left out');
  if (fixture.toolkit_link !== undefined && (typeof fixture.toolkit_link !== 'string' || !/^[A-Za-z0-9._-]+$/.test(fixture.toolkit_link) || ['home', 'work', 'trees', 'home-as-built'].includes(fixture.toolkit_link))) errors.push('fixture.toolkit_link is a plain name beside the fixture home');
  return errors;
}

// Every corpus file of a root (or of a commit), with the problems found and the rows.
function loadCorpus({ root = ROOT, readFiles } = {}) {
  const files = readFiles ? readFiles() : fs.readdirSync(corpusDir(root)).filter(name => name.endsWith('.json')).sort()
    .map(name => ({ name, text: fs.readFileSync(path.join(corpusDir(root), name), 'utf8') }));
  const errors = [], rows = [];
  for (const file of files) {
    const parsed = parseCorpusFile(file.text, file.name);
    errors.push(...parsed.errors); rows.push(...parsed.rows);
  }
  const seen = new Set();
  for (const row of rows) { if (seen.has(row.id)) errors.push(`row id ${row.id} is used twice`); seen.add(row.id); }
  return { errors, rows };
}

function checkIssues(options, out = process.stdout, readIssue = githubIssue) {
  const corpus = loadCorpus();
  if (corpus.errors.length) { out.write(`Hook pack corpus problems:\n${corpus.errors.map(error => `  ${error}`).join('\n')}\n`); return 1; }
  const repository = options.repo || process.env.GITHUB_REPOSITORY || '';
  if (!REPOSITORY.test(repository)) throw new UsageError('--repo is owner/name (or set GITHUB_REPOSITORY).');
  const named = corpus.rows.filter(row => row.status === 'known-bad' && row.issue !== undefined);
  if (!named.length) { out.write('Hook pack: no known-bad row names an issue.\n'); return 0; }
  const problems = closedIssueRows(named, number => readIssue(number, repository));
  if (!problems.length) { out.write(`Hook pack: every known-bad row that names an issue names an open one (${named.length} row(s)).\n`); return 0; }
  out.write(`Hook pack known-bad rows whose issue is not open:\n${problems.map(problem => `  ${problem}`).join('\n')}\n`);
  return 1;
}
const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

// The corpus as it was at a commit (no rows when the commit has no pack yet).
function corpusAt(commit, root = ROOT) {
  const list = spawnSync('git', ['-C', root, 'ls-tree', '--name-only', `${commit}:${CORPUS_REL}`], { encoding: 'utf8', windowsHide: true });
  if (list.status !== 0) {
    const exists = spawnSync('git', ['-C', root, 'cat-file', '-e', `${commit}^{commit}`], { windowsHide: true });
    if (exists.status !== 0) throw new UsageError(`${commit} is not a commit in this repository.`);
    return { errors: [], rows: [] };
  }
  const names = list.stdout.split('\n').filter(name => name.endsWith('.json'));
  return loadCorpus({ readFiles: () => names.map(name => ({ name, text: git(root, ['show', `${commit}:${CORPUS_REL}/${name}`]) })) });
}
// The stack registry at a commit, for reading its rows' pin placeholders, or null where it has none.
function registryAt(commit, root = ROOT) {
  const shown = spawnSync('git', ['-C', root, 'show', `${commit}:repo/contracts/controller-kernel/stack-registry-v3.json`], { encoding: 'utf8', windowsHide: true });
  return shown.status === 0 ? JSON.parse(shown.stdout) : null;
}

// ---- Hook selection ----

// Claude Code and Codex read a matcher the same way: none, empty or "*" matches every call; a plain
// list of names (letters, digits, underscore and |) matches those names exactly; anything else is a
// regular expression tested against the tool name.
function matches(matcher, value) {
  if (matcher === undefined || matcher === null || matcher === '' || matcher === '*') return true;
  if (/^[A-Za-z0-9_|]+$/.test(matcher)) return matcher.split('|').includes(value);
  return new RegExp(matcher).test(value);
}

// The hooks a host starts for one call: [{ command, timeout, onFailure }] in file order.
function selectHooks(hooksFile, event, toolName) {
  const groups = hooksFile?.hooks?.[event] || [];
  const target = ['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionDenied', 'SessionStart'].includes(event) ? toolName : undefined;
  return groups.filter(group => target === undefined || matches(group.matcher, target))
    .flatMap(group => (group.hooks || []).filter(hook => hook.type === 'command'));
}

// The command text the host runs for a hook, with the plugin root written in.
function hostCommand(host, hook, pluginRoot, platform = process.platform) {
  const text = host === 'codex' && platform === 'win32' && hook.commandWindows ? hook.commandWindows : hook.command;
  const rootText = platform === 'win32' ? pluginRoot.replace(/\\/g, '/') : pluginRoot;
  return text.split(ROOT_VARIABLE[host]).join(rootText);
}

// The hooks.json a host reads from a plugin copy. Codex on Windows reads the installed copy setup
// writes, with the PowerShell launcher as each Toolkit hook's commandWindows.
function hostHooks(host, pluginRoot, platform = process.platform) {
  const hooks = JSON.parse(fs.readFileSync(path.join(pluginRoot, ...HOOKS_JSON[host].split('/')), 'utf8').replace(/^\uFEFF/, ''));
  if (host !== 'codex' || platform !== 'win32') return hooks;
  const setup = require(path.join(pluginRoot, 'repo', 'scripts', 'setup-codex-toolkit-plugin.cjs'));
  return setup.renderInstalledWindowsHooks(hooks, setup.defaultWindowsPowerShellPath());
}

// How a host starts a hook command: Codex on Windows through PowerShell -Command (its session shell),
// Claude Code on Windows through Git Bash, both through sh elsewhere.
function shellFor(host, platform = process.platform) {
  if (platform !== 'win32') return { file: '/bin/sh', args: command => ['-c', command] };
  if (host === 'codex') {
    const systemRoot = process.env.SystemRoot || process.env.SYSTEMROOT || 'C:\\Windows';
    return { file: path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), args: command => ['-NoProfile', '-NonInteractive', '-Command', command] };
  }
  return { file: gitBash(), args: command => ['-c', command] };
}

let gitBashPath;
function gitBash() {
  gitBashPath ||= new GitBash().find().bash;
  if (!gitBashPath) throw new Error('The hook pack needs Git Bash on Windows to start Claude Code hooks the way Claude Code does.');
  return gitBashPath;
}

// The decision a host acts on from one hook process: { decision, reason } where reason names the
// hook (and `:failure` when the host blocked because the hook itself failed), and `failed` names it and how when
// it gave no whole answer (toolkit-hook-pack-ends.cjs), whatever the host then does.
function hookDecision(host, hook, result, event = 'PreToolUse') {
  const name = scriptName(hook.command);
  const how = failureOf(result, event, host, hook.command);
  // On every way out, whatever the answer decides.
  const fault = how ? { failed: `${name} (${how})` } : {};
  const output = result.status === 0 ? readAnswer(host, event, result).output : null;
  const denied = output && (output.hookSpecificOutput?.permissionDecision === 'deny' || output.decision === 'block' || output.continue === false);
  if (denied || (result.status === 2 && readingOf(host).refusesByCode(event, result.stderr))) return { decision: 'deny', reason: name, ...fault, text: String(output?.hookSpecificOutput?.permissionDecisionReason || output?.reason || result.stderr || '').trim() };
  // Exit 0 with an ask: the host shows its permission prompt to the person instead of running the call.
  if (result.status === 0 && output?.hookSpecificOutput?.permissionDecision === 'ask') return { decision: 'ask', reason: name, ...fault, text: String(output.hookSpecificOutput.permissionDecisionReason || '').trim() };
  // Exit 0 with an allow: the host skips its permission prompt for this call (its own deny and ask
  // rules still apply). `granted` tells that apart from a hook that says nothing.
  if (result.status === 0 && output?.hookSpecificOutput?.permissionDecision === 'allow') return { decision: 'allow', granted: true, reason: name, ...fault };
  if (result.status === 0) return how ? { decision: 'allow', ...fault, text: (result.stderr || result.stdout).trim() } : { decision: 'allow' };
  // Any other exit, a signal or a stop at the timeout: Claude Code blocks only where the hook says
  // onFailure: block; Codex blocks only on exit 2.
  if (host === 'claude' && hook.onFailure === 'block') return { decision: 'deny', reason: `${name}:failure`, ...fault };
  return { decision: 'allow', ...fault, text: result.stderr.trim() };
}

function scriptName(command) {
  const match = /([A-Za-z0-9._-]+)\.(?:cjs|ps1)"/.exec(command || '');
  return match ? match[1] : 'hook';
}

// One call's decisions from several hooks, as the call gets them: deny first, then ask, then allow.
// reason and text come from the winning deny or ask.
function combineDecisions(decisions) {
  const winner = decisions.find(entry => entry.decision === 'deny') || decisions.find(entry => entry.decision === 'ask');
  return {
    decision: winner ? winner.decision : 'allow',
    reason: winner?.reason,
    text: winner ? winner.text : decisions.find(entry => entry.failed)?.text,
    failed: decisions.filter(entry => entry.failed).map(entry => entry.failed),
    granted: !winner && decisions.some(entry => entry.granted),
  };
}

// Read only the surface delivered as context by each host, never stderr diagnostics.
function hookContext(host, event, result) {
  const { output, text: plain } = readAnswer(host, event, result);
  if (result.status !== 0 || !['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionDenied', 'Stop'].includes(event)) return '';
  // Claude Code acts on one answer to a refusal by its auto mode: retry, which tells the agent it may
  // try the call again (its other output never reaches the agent). A row checks it as the context `retry`.
  if (event === 'PermissionDenied') return output?.hookSpecificOutput?.retry === true ? 'retry' : '';
  // A Stop row checks the text a turn end shows the owner, or the reason a stop hands the agent to go on with.
  if (event === 'Stop') {
    const text = output?.decision === 'block' ? output.reason : output?.systemMessage;
    return typeof text === 'string' ? text : '';
  }
  // Codex takes plain text at a session start or a prompt as context; Toolkit's hooks send prompt and after-tool
  // context as JSON on both hosts.
  if (plain !== null) return plain;
  const text = output?.hookSpecificOutput?.additionalContext;
  return typeof text === 'string' ? text : '';
}

// What a call's hooks said together, from each one's process: [{ hook, result }] in the order the host starts them.
// `late` are the hooks whose time or memory ran out, or may have, each with why (whyUnsure): [{ name, why }]. `refusals`
// are the hooks that gave the call's refusal or question, each with the same `why`, or null: by the refusal's own text,
// or, for a hook refused because it failed, by how it ended and what it printed.
function readCall(host, event, ended) {
  const names = ended.map(({ hook }) => scriptName(hook.command));
  const decisions = ended.map(({ hook, result }) => hookDecision(host, hook, result, event));
  const call = combineDecisions(decisions);
  const why = ({ reason, text }, result) => (!reason.endsWith(':failure') ? whyUnsure({ stdout: '', stderr: text }) : failureOf(result, event, host) === STOPPED ? LATE : whyUnsure(result));
  return {
    ...call,
    refusals: call.decision === 'allow' ? [] : decisions.flatMap((entry, index) => (entry.decision === call.decision ? [{ hook: entry.reason, why: why(entry, ended[index].result) }] : [])),
    context: ended.map(({ result }) => hookContext(host, event, result)).join('\n'),
    late: names.map((name, index) => ({ name, why: whyUnsure(ended[index].result) })).filter(entry => entry.why),
    // A host shows nothing of a hook it stopped.
    problems: ended.flatMap(({ result }, index) => (result.status === null ? [] : ownerMessageProblems(host, names[index], readAnswer(host, event, result).output))),
  };
}

// ---- Plugin copies ----

class PluginRoots {
  #base; #dir; #faulted = new Map();
  constructor(dir, { against } = {}) {
    this.#dir = dir;
    this.#base = path.join(dir, 'plugin');
    if (against) checkoutAt(against, this.#base); else copyCurrent(this.#base);
    // Setup records the Node it found for the Windows PowerShell launchers; the installed copy has it.
    fs.writeFileSync(path.join(this.#base, '.codex-plugin', 'session-start-runtime.json'), `${JSON.stringify({ schema: 1, node_path: process.execPath }, null, 2)}\n`);
  }
  get base() { return this.#base; }
  // A plugin copy with one fault applied, built once per fault and shared by its rows.
  forFault(fault) {
    if (!fault) return this.#base;
    if (fault.type === 'deleted-plugin-root') return path.join(this.#dir, 'deleted-version');
    if (fault.type === 'next-release') return this.#nextRelease();
    if (!['remove-file', 'throw-module', 'empty-module', 'zero-file', 'stall-module', 'end-module'].includes(fault.type)) return this.#base;
    const key = `${fault.type}:${fault.file}`;
    if (this.#faulted.has(key)) return this.#faulted.get(key);
    const copy = path.join(this.#dir, `fault-${this.#faulted.size + 1}`);
    fs.cpSync(this.#base, copy, { recursive: true });
    const file = path.join(copy, ...fault.file.split('/'));
    if (fault.type === 'remove-file') fs.rmSync(file, { force: true });
    else if (fault.type === 'throw-module') fs.writeFileSync(file, "'use strict';\nthrow new Error('hook pack fault: this module throws when loaded');\n");
    // The process ends at once with no answer, as Node ends one that runs out of memory.
    else if (fault.type === 'end-module') fs.writeFileSync(file, "'use strict';\nprocess.abort(); // hook pack fault: this module ends the process\n");
    // A 0-byte file, as a module can look while an update rewrites it: it loads with no exports.
    else if (fault.type === 'empty-module') fs.writeFileSync(file, '');
    // Its length kept and every byte zero, as a power cut can leave a file whose text never reached the disk.
    else if (fault.type === 'zero-file') fs.writeFileSync(file, Buffer.alloc(fs.statSync(file).size));
    else fs.writeFileSync(file, "'use strict';\nfor (;;) { /* hook pack fault: this module never finishes loading */ }\n");
    this.#faulted.set(key, copy);
    return copy;
  }
  // The plugin as the next release ships it, as an update leaves it in place mid-chat: one patch
  // version on, with one more line in its governed rules.
  #nextRelease() {
    if (this.#faulted.has('next-release')) return this.#faulted.get('next-release');
    const copy = path.join(this.#dir, 'next-release');
    fs.cpSync(this.#base, copy, { recursive: true });
    const versionFile = path.join(copy, 'repo', 'contracts', 'toolkit-local-bridge', 'version.json');
    const version = JSON.parse(fs.readFileSync(versionFile, 'utf8'));
    fs.writeFileSync(versionFile, `${JSON.stringify({ ...version, version: String(version.version).replace(/(\d+)$/, number => String(Number(number) + 1)) }, null, 2)}\n`);
    const rulesFile = path.join(copy, 'repo', 'contracts', 'agent-rules', 'toolkit-governed-rules.md');
    fs.writeFileSync(rulesFile, `${fs.readFileSync(rulesFile, 'utf8').trimEnd()}\n\n${NEXT_RELEASE_LINE}\n`);
    this.#faulted.set('next-release', copy);
    return copy;
  }
}

function copyCurrent(dest) {
  for (const rel of PLUGIN_PATHS) {
    const from = path.join(ROOT, ...rel.split('/'));
    if (fs.existsSync(from)) fs.cpSync(from, path.join(dest, ...rel.split('/')), { recursive: true, filter: source => path.basename(source) !== 'node_modules' });
  }
}

// The plugin files as they were at a commit, through a temporary index so the checkout's own index
// and working tree are never touched.
function checkoutAt(commit, dest) {
  const index = path.join(path.dirname(dest), 'against.index');
  const env = { ...process.env, GIT_INDEX_FILE: index };
  const read = spawnSync('git', ['-C', ROOT, 'read-tree', commit], { env, encoding: 'utf8', windowsHide: true });
  if (read.status !== 0) throw new UsageError(`Could not read ${commit}: ${read.stderr.trim()}`);
  const files = spawnSync('git', ['-C', ROOT, 'ls-files', '-z', '--', ...PLUGIN_PATHS], { env, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 }).stdout;
  const prefix = dest.replace(/\\/g, '/') + '/';
  const out = spawnSync('git', ['-C', ROOT, 'checkout-index', `--prefix=${prefix}`, '-z', '--stdin'], { env, input: files, encoding: 'utf8', windowsHide: true });
  if (out.status !== 0) throw new Error(`Could not write the plugin files of ${commit}: ${out.stderr.trim()}`);
}

// ---- Fixtures ----

function git(cwd, args, options = {}) {
  const result = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024, ...options });
  if (result.status !== 0) throw new Error(`git ${args[0]} failed: ${(result.stderr || '').trim()}`);
  return result.stdout;
}

const transcripts = () => require(path.join(ROOT, 'repo', 'tests', 'hook-pack', 'long-transcript.cjs'));
const rowsTable = () => require(path.join(ROOT, 'repo', 'tests', 'hook-pack', 'rows-table.cjs'));
class Fixture {
  #pluginRoot; #samples; // the plugin copy the row's hooks run from, for a fixture value read from it; the run's sample repositories
  constructor(dir, spec = {}, { pluginRoot = null, samples = new SampleRepositories() } = {}) {
    this.#pluginRoot = pluginRoot; this.#samples = samples;
    this.dir = dir;
    this.home = path.join(dir, 'home');
    this.desktopSessions = path.join(spec.desktop_folder !== 'app' ? path.join(this.home, 'AppData', 'Local', 'Claude-Data', 'claude_fixture') : process.platform === 'win32' ? path.join(this.home, 'AppData', 'Roaming', 'Claude') : process.platform === 'darwin' ? path.join(this.home, 'Library', 'Application Support', 'Claude') : path.join(this.home, '.config', 'Claude'), 'claude-code-sessions', 'a', 'b');
    this.work = path.join(dir, 'work');
    this.trees = path.join(dir, 'trees');
    this.transcript = path.join(this.home, '.claude', 'projects', 'hook-pack', '11111111-1111-4111-8111-111111111111.jsonl');
    for (const folder of [this.home, this.work, path.dirname(this.transcript)]) fs.mkdirSync(folder, { recursive: true });
    fs.mkdirSync(path.join(this.home, '.powershell-cache'), { recursive: true });
    fs.writeFileSync(path.join(this.home, '.gitconfig'), '[user]\n\tname = Fixture Author\n\temail = fixture@example.test\n[commit]\n\tgpgsign = false\n[init]\n\tdefaultBranch = main\n[core]\n\tfsmonitor = false\n');
    this.env = hookEnvironment(this.home);
    if (spec.closure_cloud) this.env.CLAUDE_CODE_REMOTE = 'true';
    // Plain-folder CLI fixtures still have gh's default repository, without reading host config.
    if (!spec.repo && !spec.evidence_merge) this.env.GH_REPO = 'toolkit-test-fixture/fixture';
    // A session a Toolkit launcher started for a gate carries its role.
    if (spec.gate_role) this.env.TOOLKIT_GATE_ROLE = spec.gate_role;
    if (spec.repo) this.#repo(spec.repo);
    if (spec.repo?.legacy_answer) {
      const file = path.join(this.home, '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, spec.repo.legacy_answer === 'damaged' ? '{damaged' : fs.readFileSync(path.join(ROOT, 'repo', 'tests', 'fixtures', 'governance-legacy-' + spec.repo.legacy_answer + '.json')));
    }
    if (spec.evidence_merge) this.#evidenceMerge(spec.evidence_merge);
    else this.#githubFixture({ ...this.#accountFixture(spec), ...this.#closureFixture(spec), ...this.#landingFixture(spec), ...this.#parentFixture(spec), ...this.#waitsFixture(spec), ...buildChecks().answers(spec.build_checks, ago => this.#now(ago)), ...this.#lanesFixture(spec) }, spec.slow_proposal === true, spec);
    // The live landing read at a controller's turn end, and the live parent re-check before a stop, read
    // GitHub only where governance reads are on.
    // A fresh attention cache (below) and a slow-CI check done just now keep the turn end from starting a
    // background refresh or check meanwhile (each would hold the fixture folder open).
    if (spec.landing || spec.parent_live || spec.waits || spec.build_checks || spec.lanes || spec.controller_notes) {
      delete this.env.TOOLKIT_GOVERNANCE_OFFLINE;
      const { SlowCiRecord } = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-slow-ci.cjs'));
      if (!spec.slow_ci && !new SlowCiRecord({ registryOptions: { userHome: this.home, testOnly: true }, now: () => this.#now() }).record(this.work, { items: [] })) {
        throw new Error('the fixture slow-CI check could not be saved');
      }
    }
    // Open net findings, the owner steps and who holds the parent in this computer's attention cache, as
    // `programme.cjs attention` and refresh write it: every part is there, empty where the fixture names none, so
    // a turn end has no unread part to list.
    const attended = [spec.attention_net, spec.attention_owner_steps, spec.attention_holder, spec.landing, spec.parent_live, spec.waits, spec.lanes].some(Boolean);
    if (attended) {
      const repository = `toolkit-test-fixture/hook-pack-${spec.repo.name || 'fixture'}`;
      const cache = require(path.join(ROOT, 'skills', 'github-program-reconciler', 'scripts', 'programme-attention-cache.cjs'));
      // With a parent a live read finds, each entry carries its own finding id, as programme.cjs writes the
      // cache from that parent, so the re-check matches them (a cached entry the parent does not hold stays).
      const state = require(path.join(ROOT, 'skills', 'github-program-reconciler', 'scripts', 'programme-state.cjs'));
      const idOf = (entry, index) => (spec.parent_live ? state.findingId(state.FINDING_CODES[entry.code].source, entry.code, entry.issue ?? null, null, entry.kind ?? null)
        : crypto.createHash('sha256').update(`${index}|${entry.code}`).digest('hex').slice(0, 12));
      const net = (spec.attention_net || []).map((entry, index) => ({ id: idOf(entry, index), code: entry.code,
        issue: entry.issue ?? null, kind: entry.kind ?? null, state: entry.state, changed_at: this.#now(entry.age_hours * 3600000).toISOString(), due: null, ...(entry.owner_next ? { owner_next: entry.owner_next } : {}) }));
      // The owed agent UATs not started, as programme.cjs attention writes them (at one fixed head), or
      // none; not-recorded is a cache an older Toolkit wrote, with no such list.
      const agentUats = spec.agent_uats === 'not-recorded' ? undefined : (spec.agent_uats || []).map(entry => ({ issue: entry.issue, at_head: 'c'.repeat(40), pr: entry.pr ?? null }));
      // The open pull requests' builders: each names a fixture desktop session by its index.
      const builders = (spec.builders || []).map(entry => ({ issue: entry.issue, pr: entry.pr, builder: cache.gateSessionHash(desktopSessionId(entry.desktop_session)), at: this.#now(9 * 3600000).toISOString() }));
      const ownerSteps = (spec.attention_owner_steps || []).map(entry => ({ issue: entry.issue, kind: entry.kind, ...(entry.merge ? { merge: true } : {}), pr: entry.pr ?? null, at_head: null, needs: entry.kind === 'uat' ? entry.needs ?? null : null }));
      // The tasks waiting only on a close or a merge (none unless given); an older Toolkit's cache has none.
      const waits = (spec.waits || []).map(entry => ({ issue: entry.issue, on: entry.on.map(wait => ({ kind: wait.kind, number: wait.number, ...(wait.own ? { own: true } : {}) })) }));
      // The lanes part (none unless given): the picks in order and the builds, each tracking no pull request.
      const named = spec.lanes || { in_use: 0, picks: [], builds: [] };
      const lanes = { in_use: named.in_use, picks: named.picks.map(entry => ({ issue: entry.issue ?? entry, pr: null, ...(entry.owed ? { owed: true } : {}) })), chores: { items: [], count: 0 }, held: [],
        builds: named.builds.map(entry => ({ issue: entry.issue ?? entry, pr: null, since: entry.hours_ago ? this.#now(entry.hours_ago * 3600000).toISOString() : null, fix: null })), blocked: (named.blocked || []).map(issue => ({ issue, pr: null, on: [issue + 1000] })), ...(named.working ? { working: named.working.map(entry => ({ issue: entry.issue, session: cache.gateSessionHash(entry.session), queue: entry.queue ?? null, ...(entry.frees === undefined ? {} : { frees: entry.frees }) })) } : {}) };
      cache.writeCache(repository, { complete: true, net, ownerSteps, ...(agentUats ? { agentUats, waits } : {}), builders, lanes, holder: spec.attention_holder || null, heldLandings: this.#heldLandings(spec) }, { home: this.home });
      // Owner steps as Toolkit 3.348 kept them, with no word on whose words they hold.
      if (spec.kept_steps) {
        const folder = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-numbered-files.cjs')).NumberedFiles.folderOf(repository, 'steps', this.home);
        fs.mkdirSync(folder, { recursive: true });
        spec.kept_steps.forEach(({ step, held }, at) => fs.writeFileSync(path.join(folder, `N${at + 1}.json`), JSON.stringify({ schema: 'toolkit.owner-step.v1', title: step.split(': ')[0], step, asked_at: this.#now().toISOString(), ...(held ? { held } : {}) })));
      }
      // A fresh cache whose agent-UAT list was read earlier, as an ack or dispose leaves it (they rewrite
      // the findings and keep the list as it was read).
      if (spec.agent_uats_read_hours_ago !== undefined) {
        const file = cache.cacheFile(repository, { home: this.home });
        const value = JSON.parse(fs.readFileSync(file, 'utf8'));
        fs.writeFileSync(file, JSON.stringify({ ...value, agent_uats_as_of: this.#now(spec.agent_uats_read_hours_ago * 3600000).toISOString() }));
      }
    }
    // `lanes.live`: this computer's live lanes (its controller settings file, as the tests write it), which the free-lane check counts against; 9, the default, unless given.
    if (spec.lanes ? spec.lanes.live !== undefined : attended) require(path.join(ROOT, 'repo', 'tests', 'support', 'lane-settings.cjs')).laneSettingsHome({ live: spec.lanes?.live, registryOptions: { userHome: this.home, testOnly: true },
      repository: `toolkit-test-fixture/hook-pack-${spec.repo.name || 'fixture'}`, repositoryId: require(path.join(ROOT, 'repo', 'scripts', 'toolkit-governance-state.cjs')).governanceState(this.work, { userHome: this.home, testOnly: true }).repository_id });
    unsavedWork().write(spec.unsaved_work, { work: this.work, home: this.home, repository: `toolkit-test-fixture/hook-pack-${spec.repo?.name || 'fixture'}`, session: HOOK_SESSION_ID,
      now: ago => this.#now(ago), git: (args, env) => git(this.work, args, { env: { ...this.env, ...env } }) });
    // Gate sessions programme.cjs accepted from this computer, as `gate-session` leaves them.
    if (spec.gate_records) {
      const repository = `toolkit-test-fixture/hook-pack-${spec.repo.name || 'fixture'}`;
      const cache = require(path.join(ROOT, 'skills', 'github-program-reconciler', 'scripts', 'programme-attention-cache.cjs'));
      for (const { minutes_ago: minutes, ...entry } of spec.gate_records) cache.writeGateSession(repository, entry, { home: this.home, now: () => this.#now((minutes || 0) * 60000).toISOString() });
    }
    // This computer's gate chat records, as toolkit-gate-chats.cjs writes them: `self` is this session's
    // own chat, `broken` a record file that cannot be read; `unreadable` puts a file where the folder goes.
    if (spec.gate_chats) {
      const chats = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-gate-chats.cjs'));
      const directory = path.join(this.home, '.ai-agent-toolkit', 'user-state');
      fs.mkdirSync(directory, { recursive: true });
      if (spec.gate_chats === 'unreadable') fs.writeFileSync(path.join(directory, 'gate-chats'), 'not a folder\n');
      else {
        const store = new chats.GateChats({ directory, now: () => this.#now().getTime() });
        for (const entry of spec.gate_chats) {
          const id = entry.chat === 'self' ? HOOK_SESSION_ID : entry.chat;
          const hash = chats.chatHash(id);
          if (entry.broken) { fs.mkdirSync(store.folder, { recursive: true }); fs.writeFileSync(store.fileOf(hash), '{'); continue; }
          const tie = entry.head ? { head: entry.head } : entry.plan ? { plan: entry.plan }
            : entry.branch ? { repo: chats.branchTarget({ kind: 'push', folder: this.work, remote: 'origin', destinations: [entry.branch] }).repo, branch: entry.branch } : null;
          store.write({ schema: chats.SCHEMA, hash, id, gate: entry.gate, job: null, state: entry.state || 'open', opened_at: this.#now().toISOString(), ...(tie ? { tie } : {}), ...(entry.state === 'lost' ? { lost_reason: 'the fixture marked it lost' } : {}) });
        }
      }
    }
    // The last background check of the Governance App and the evidence store, as
    // toolkit-governance-parts.cjs saves it, for the enabled fixture's merged binding.
    if (spec.governance_parts) {
      const scripts = path.join(ROOT, 'repo', 'scripts');
      const registryOptions = { registryPath: path.join(this.home, '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json'), testOnly: true };
      const state = require(path.join(scripts, 'toolkit-governance-state.cjs')).governanceState(this.work, registryOptions);
      const store = 'toolkit-test-fixture/store';
      const { app, store: storeState } = spec.governance_parts;
      const saved = require(path.join(scripts, 'toolkit-governance-parts.cjs')).record(registryOptions, state.repository_id, {
        app: app ? { variable: app, secret: app } : null, store: storeState ? { state: storeState } : null, storeRepository: store,
      }, { now: this.#now() });
      if ((!saved && (app || storeState)) || (spec.governance_parts.owed && !require(path.join(scripts, 'toolkit-governance-parts.cjs')).recordOwed(registryOptions, state.repository_id, spec.governance_parts.owed, { repository: `toolkit-test-fixture/hook-pack-${spec.repo.name || 'fixture'}`, now: this.#now() }))) throw new Error('the fixture governance parts could not be saved');
      if (spec.governance_parts.paused) require(path.join(scripts, 'toolkit-governance-parts.cjs')).recordPaused(registryOptions, state.repository_id, spec.governance_parts.paused.map(item => ({ ...item, at: this.#now().toISOString() })), { repository: `toolkit-test-fixture/hook-pack-${spec.repo.name || 'fixture'}` });
    }
    // A daily slow-CI result this computer has not shown yet (toolkit-slow-ci.cjs), checked just now,
    // so no background check is due.
    if (spec.slow_ci) {
      const { SlowCiRecord } = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-slow-ci.cjs'));
      const findings = {
        shards: { level: 'GAP', check: 'speed.shards', facts: { job: 'CI / Validate app', seconds: 2880, shards: 5, tests: 142 } },
        lopsided: { level: 'GAP', check: 'speed.shards-lopsided', facts: { slow: 'CI / Tests (1)', slow_seconds: 900, fast: 'CI / Tests (2)', fast_seconds: 300 } },
      };
      const items = spec.slow_ci === 'both' ? Object.values(findings) : [findings[spec.slow_ci]];
      if (!new SlowCiRecord({ registryOptions: { userHome: this.home, testOnly: true }, now: () => this.#now() }).record(this.work, { items })) throw new Error('the fixture slow-CI result could not be saved');
    }
    // The Claude Code entry point the session runs in, as the host names it.
    if (spec.entrypoint) this.env.CLAUDE_CODE_ENTRYPOINT = spec.entrypoint;
    // The Claude desktop app's session files: this session's own, and each listed one it started
    // (spawnedFrom names this session unless the entry sets its own).
    if (spec.desktop_sessions || spec.desktop_self) {
      const folder = this.desktopSessions;
      fs.mkdirSync(folder, { recursive: true });
      this.desktopSelf(spec.desktop_self || {});
      (spec.desktop_sessions || []).forEach((entry, index) => {
        const sessionId = desktopSessionId(index);
        // A field given as "{minutes_ago:N}" is that many minutes before now, in milliseconds.
        const fields = Object.fromEntries(Object.entries(entry).map(([key, value]) => {
          const ago = typeof value === 'string' && /^\{minutes_ago:(\d{1,5})\}$/.exec(value);
          return [key, ago ? this.#now(Number(ago[1]) * 60000).getTime() : value];
        }));
        fs.writeFileSync(path.join(folder, `${sessionId}.json`), JSON.stringify({ sessionId, spawnedFrom: { sessionId: DESKTOP_SELF, title: `Fixture side session ${index + 1}` }, ...fields }));
      });
      this.env.CLAUDE_CODE_HOST_SESSION_ID = DESKTOP_SELF;
    }
    if (spec.slow_proposal) {
      const { GovernanceProposals } = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-governance-proposal.cjs'));
      const repository = `toolkit-test-fixture/${spec.repo.name || 'fixture'}`;
      new GovernanceProposals({ registryOptions: { userHome: this.home, testOnly: true }, transport: { list: () => [{
        repository, number: 1, head: this.head, answer: 'no', state: 'open', url: `https://github.com/${repository}/pull/1`,
      }] } }).refresh(this.work);
      delete this.env.TOOLKIT_GOVERNANCE_OFFLINE;
    }
    if (spec.owner_session) this.#ownerSession();
    if (spec.bank_open) this.#bankOpen(spec.bank_open);
    this.#files(this.work, spec.files || {});
    // The marker an update that crashed an hour ago left, its number now this pack's own program.
    if (spec.crashed_update) {
      const marker = path.join(this.home, '.ai-agent-toolkit', 'update.tree-moving'), hourAgo = this.#now(3600000);
      fs.writeFileSync(marker, JSON.stringify({ pid: process.pid, process_started: process.platform === 'linux' ? 'another-start/1' : hourAgo.getTime() - 86400000 * 400 }));
      fs.utimesSync(marker, hourAgo, hourAgo);
    }
    // A link beside the home folder to its Toolkit folder, so a call can reach that folder by a path that
    // never names it (`~/../<name>`).
    if (spec.toolkit_link) {
      const toolkit = path.join(this.home, '.ai-agent-toolkit');
      fs.mkdirSync(toolkit, { recursive: true });
      fs.symlinkSync(toolkit, path.join(this.dir, spec.toolkit_link), process.platform === 'win32' ? 'junction' : 'dir');
    }
    if (spec.transcript || spec.transcript_older_mb !== undefined) transcripts().writeTranscript(this.transcript, spec.transcript?.map(entry => this.#transcriptLine(entry)), { olderMb: spec.transcript_older_mb, olderAt: this.#now(48 * 3600000) });
    // Side sessions' own transcripts, in another project folder beside this session's (a worktree has its
    // own).
    if (spec.side_transcripts) {
      const folder = path.join(path.dirname(path.dirname(this.transcript)), 'hook-pack-side');
      for (const [id, rows] of Object.entries(spec.side_transcripts)) transcripts().appendLines(path.join(folder, `${id}.jsonl`), rows.map(row => this.#transcriptLine(row)));
    }
  }

  // One entry of this session's transcript or a side session's own, as its line.
  #transcriptLine(entry) { return JSON.stringify(this.expand(transcripts().dated(entry, ms => this.#now(ms)))); }

  // Entries the app adds to this session's transcript after a step's hooks ran (a step's transcript_after).
  appendTranscript(entries) { transcripts().appendLines(this.transcript, entries.map(entry => this.#transcriptLine(entry))); }

  // This session's own desktop app session file, with these fields added, such as spawnedFrom for a
  // side session or the Rewind fields the app adds mid-chat (a step's desktop_self writes it again).
  desktopSelf(fields) {
    const folder = this.desktopSessions;
    fs.writeFileSync(path.join(folder, `${DESKTOP_SELF}.json`), JSON.stringify({ sessionId: DESKTOP_SELF, isArchived: false, createdAt: this.#now(86400000).getTime(), ...fields }));
  }

  // Windows can hold a file for a moment after its process ends, so retry before failing the row.
  remove() { removeHeld(this.dir, { what: 'the hook pack fixture' }); }

  #git(cwd, args) { return git(cwd, args, { env: this.env }); }

  // hookEnvironment drops the caller's test clock injection. Fixture timestamps must use the
  // same system clock as the hook processes, even during CI's clock-ahead run.
  #now(ageMs = 0) { return new Date(Math.round(performance.timeOrigin + performance.now()) - ageMs); }

  #files(folder, files) {
    for (const [name, text] of Object.entries(files)) {
      const file = path.join(folder, ...name.split('/'));
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, this.expand(text));
    }
  }

  #repo(spec) {
    const name = spec.name || 'fixture';
    // These steps write to the repository themselves, by the row's own folder, so theirs is built each time.
    const own = spec.toolkit_refresh || spec.proof_receipt || spec.origin_copies || spec.own_train;
    const sample = this.#samples.open(own ? null : JSON.stringify(this.expand(spec)), this.work, args => this.#git(this.work, args));
    if (['enabled', 'disabled'].includes(spec.governance)) {
      const support = require(path.join(ROOT, 'repo', 'tests', 'toolkit-governed-fixture-support.cjs'));
      support.makeGoverned(this.work, `hook-pack-${name}`, { home: this.home, now: this.#now(), isCopy: sample.isCopy });
      if (spec.governance === 'disabled') support.recordMerged(this.work, { home: this.home, text: JSON.stringify({
        schema: 'toolkit.programme-binding.v2', repository: `toolkit-test-fixture/hook-pack-${name}`, governance: 'disabled',
      }), now: this.#now() });
      if (spec.task_auto_merge || spec.min_toolkit) this.#enabledBinding(`toolkit-test-fixture/hook-pack-${name}`, spec, support);
      if (spec.cached_refresh_error) this.#cachedRefreshError(spec.cached_refresh_error);
    } else {
      sample.git(['init', '--quiet']);
      if (spec.governance === 'undecided') {
        sample.git(['remote', 'add', 'origin', `https://github.com/${spec.owner || 'toolkit-test-fixture'}/${name}.git`]);
        if (spec.binding_status !== 'unavailable') require(path.join(ROOT, 'repo', 'tests', 'toolkit-governed-fixture-support.cjs')).recordAbsent(this.work, { home: this.home, now: this.#now() });
        if (spec.can_write === false) {
          const { GovernanceProposals } = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-governance-proposal.cjs'));
          new GovernanceProposals({ registryOptions: { userHome: this.home, testOnly: true }, transport: { canWrite: () => false, list: () => [] } }).refresh(this.work);
        }
      }
      if (spec.cached_binding_store) this.#bindingNamingStore(`toolkit-test-fixture/${name}`);
    }
    // Under task auto-merge, the first commit is this folder's copy of the remote's default
    // branch, so the merge hold's scope check reads the later commits as the pull request.
    sample.commit({ branch: spec.branch || 'main', commits: spec.commits || [{ files: { 'README.md': 'fixture\n' }, message: 'base' }], write: files => this.#files(this.work, files), mainAtFirst: Boolean(spec.task_auto_merge) });
    if (spec.toolkit_refresh) this.#toolkitRefresh(spec.toolkit_refresh);
    if (spec.proof_receipt) this.#proofReceipt();
    if (spec.origin_copies) this.#originCopies();
    if (spec.own_train) this.ownTrain = require(path.join(ROOT, 'repo', 'tests', 'support', 'hook-pack-own-train.cjs')).boardOwnTrain(spec.own_train, { repository: `toolkit-test-fixture/hook-pack-${name}`, branch: spec.branch || 'main', git: args => this.#git(this.work, args), write: files => this.#files(this.work, files) });
    this.head = sample.head();
    if (spec.remote_main && !sample.isCopy) require(path.join(ROOT, 'repo', 'tests', 'support', 'hook-pack-remotes.cjs')).addRemotes(spec, { name, head: this.head, git: args => this.#git(this.work, args) });
    sample.keep();
    for (const branch of spec.worktrees || []) this.#git(this.work, ['worktree', 'add', '--quiet', '-b', branch, path.join(this.trees, branch)]);
    // Lane worktrees nested in the working folder's ignored .tmp/, as a controller's checkout has
    // them, each with its own commits.
    if (spec.nested_worktrees?.length) fs.appendFileSync(path.join(this.work, '.git', 'info', 'exclude'), '.tmp/\n');
    for (const tree of spec.nested_worktrees || []) {
      const folder = path.join(this.work, '.tmp', 'worktrees', tree.branch);
      this.#git(this.work, ['worktree', 'add', '--quiet', '-b', tree.branch, folder]);
      for (const commit of tree.commits || []) {
        this.#files(folder, commit.files);
        this.#git(folder, ['add', '-A']);
        this.#git(folder, ['commit', '--quiet', '-m', commit.message || 'fixture commit']);
      }
    }
    if (spec.staged) { this.#files(this.work, spec.staged); this.#git(this.work, ['add', '-A']); }
    // A power cut's damage, last, so every step above still ran git: .git/config as 49 KB of zero bytes, or HEAD as 41.
    if (spec.damaged === 'config') fs.writeFileSync(path.join(this.work, '.git', 'config'), Buffer.alloc(49 * 1024));
    if (spec.damaged === 'head') fs.writeFileSync(path.join(this.work, '.git', 'HEAD'), Buffer.alloc(41));
    if (spec.git_shape) GIT_SHAPES[spec.git_shape](path.join(this.work, '.git'));
  }

  // Marks the good read just made with a later refresh's failure `code`, as refreshBindingCache does.
  #cachedRefreshError(code) {
    const [governance, cache] = ['state', 'binding'].map(name => require(path.join(ROOT, 'repo', 'scripts', `toolkit-governance-${name}.cjs`)));
    const folder = governance.userStateDirectory({ userHome: this.home, testOnly: true });
    const entry = cache.readBindingCache(governance.readIdentity(this.work), folder);
    if (!entry) throw new Error('fixture.repo.cached_refresh_error found no cached read to mark');
    cache.writeCache(folder, { ...entry, refresh_error: code, refresh_error_at: this.#now().toISOString() });
  }

  // Another governed repository on this computer whose cached programme binding (the copy a refresh
  // writes) names `store` as its evidence store, under the same owner.
  #bindingNamingStore(store) {
    const support = require(path.join(ROOT, 'repo', 'tests', 'toolkit-governed-fixture-support.cjs'));
    const owner = support.makeGoverned(path.join(this.dir, 'binding-owner'), 'hook-pack-binding-owner', { home: this.home });
    const text = `${JSON.stringify({
      schema: 'toolkit.programme-binding.v1', repository: 'toolkit-test-fixture/hook-pack-binding-owner', parent_issue: 1, record_prefix: 'INT-FX', writer_prefix: 'FX',
      store: { kind: 'github', repository: store, branch: 'main', path: 'state/' }, required_checks: ['validate'],
    }, null, 2)}\n`;
    support.recordMerged(owner, { home: this.home, text, now: this.#now() });
    return owner;
  }

  // Test-only transport at the process boundary. The real GitHubTransport still parses a gh HTTP
  // response, but the isolated preload intercepts its executable. No fixture can contact GitHub.
  #evidenceMerge(spec) {
    const support = require(path.join(ROOT, 'repo', 'tests', 'toolkit-governed-fixture-support.cjs'));
    const store = 'toolkit-test-fixture/evidence';
    const parent = spec.from === 'parent' ? this.work : this.#bindingNamingStore(store);
    const file = path.join(parent, '.github', 'toolkit-programme.json');
    const binding = JSON.parse(fs.readFileSync(file, 'utf8'));
    binding.store.repository = store;
    const text = JSON.stringify(binding);
    fs.writeFileSync(file, text);
    support.recordMerged(parent, { home: this.home, text, now: this.#now(spec.binding === 'stale' ? 25 * 60 * 60 * 1000 : 0) });
    const repo = { full_name: store, private: true, permissions: { push: true }, default_branch: 'main' };
    const pr = { number: 5, title: 'Evidence update', body: '', commits: 0, base: { repo: { full_name: store }, ref: 'main' }, head: { sha: this.head } };
    if (spec.metadata === 'public') repo.private = false;
    if (spec.metadata === 'wrong-head') pr.head.sha = 'f'.repeat(40);
    this.#githubFixture({ [`repos/${store}`]: repo, [`repos/${store}/pulls/5`]: pr, [`repos/${store}/pulls/5/commits?per_page=100&page=1`]: [] });
  }

  // Who is signed in for task auto-merge: fixture-owner, or a 502 with `repo.signed_in` unread; later fixtures' answers win.
  #accountFixture(spec) { return spec.repo?.task_auto_merge ? { ...require(path.join(ROOT, 'repo', 'tests', 'support', 'hook-pack-own-train.cjs')).accountAnswers(spec.repo, args => this.#git(this.work, args)), ...this.ownTrain } : {}; }

  #closureFixture(spec) {
    if (!spec.issue_closure || spec.issue_closure === 'unavailable') return {};
    if (spec.issue_closure === 'merging-train-two-closes') return this.#mergingTrainFixture(spec);
    const repository = `toolkit-test-fixture/${spec.repo.name || 'fixture'}`;
    const issue = (number, state) => ({ number, state, url: `https://api.github.com/repos/${repository}/issues/${number}` });
    const parent = issue(1, 'open');
    const child = issue(2, ['open-child', 'retained-title'].includes(spec.issue_closure) ? 'open' : 'closed');
    const result = {};
    for (const row of [parent, child, issue(3, 'open')]) {
      result[`repos/${repository}/issues/${row.number}`] = row;
      result[`repos/${repository}/issues/${row.number}/sub_issues?per_page=100&page=1`] = row.number === 1 ? [child] : row.number === 2 && spec.issue_closure === 'nested-open' ? [issue(3, 'open')] : [];
      // Referenced by no pull request, unless a kind below says otherwise.
      result[`repos/${repository}/issues/${row.number}/timeline?per_page=100&page=1`] = [];
    }
    result[`repos/${repository}/pulls/7`] = { number: 7, title: 'Update', body: 'Refs #1', head: { sha: this.head }, commits: 0 };
    result[`repos/${repository}/pulls/7/commits?per_page=100&page=1`] = [];
    if (spec.issue_closure === 'target-pr') result[`repos/${repository}/issues/9`] = { number: 9, state: 'open', pull_request: {} };
    if (spec.issue_closure === 'missing-gone') result[`repos/${repository}/issues/999`] = { fixtureStatus: 410 };
    if (spec.issue_closure === 'retained-title') result[`repos/${repository}/pulls/7`].title = 'Closes #1';
    // Issue 1 (its child closed) keeps an unticked DONE WHEN row 2 (INT-TK421-1673).
    if (spec.issue_closure === 'rows-left') {
      parent.body = ['## DONE WHEN', '', '- [x] the first row', '- [ ] the second row', ''].join('\n');
    }
    if (rowsTable().KINDS.includes(spec.issue_closure)) {
      Object.assign(parent, { body: rowsTable().page(spec.issue_closure), user: { login: 'fixture-owner', type: 'User' }, author_association: 'OWNER' });
      Object.assign(result, rowsTable().reads(spec.issue_closure, repository));
    }
    if (/^train-/.test(spec.issue_closure)) Object.assign(result, this.#mergedTrainFixture(repository, spec.issue_closure.replace(/^train-/, ''), spec.train_bump_files || []));
    if (/^owner-test-/.test(spec.issue_closure)) Object.assign(result, this.#ownerTestFixture(repository, spec.issue_closure.replace(/^owner-test-/, '')));
    return result;
  }

  // The merge rows' own repository: pull request #5 is a merge train whose body closes issue 1 (its one
  // child, #2, closed) and issue 3 (no children), both open and referenced by nothing merged. Its merge
  // check reads 11 times: the pull request, its commits, each issue, its sub-issues and its timeline,
  // the child and its sub-issues, and the pull request again.
  #mergingTrainFixture(spec) {
    const repository = `toolkit-test-fixture/hook-pack-${spec.repo.name || 'fixture'}`;
    const issue = (number, state) => ({ number, state, url: `https://api.github.com/repos/${repository}/issues/${number}` });
    const body = ['## Merge train', '', '| Member | Reviewed head | Tier | Bump | Review |', '|---|---|---|---|---|',
      `| #21 | \`${'2'.repeat(40)}\` | NORMAL | patch | G2 PASS |`, `| #22 | \`${'3'.repeat(40)}\` | NORMAL | patch | G2 PASS |`, '',
      'Tier: NORMAL', 'Bump: patch', 'UAT: NOT_REQUIRED (internal)', '', 'Closes #1 (member #21)', 'Closes #3 (member #22)'].join('\n');
    const result = {
      [`repos/${repository}/pulls/5`]: { number: 5, title: 'Merge train: bump patch for #21, #22', body, head: { sha: this.head }, commits: 0 },
      [`repos/${repository}/pulls/5/commits?per_page=100&page=1`]: [],
    };
    for (const [row, children] of [[issue(1, 'open'), [issue(2, 'closed')]], [issue(2, 'closed'), []], [issue(3, 'open'), []]]) {
      result[`repos/${repository}/issues/${row.number}`] = row;
      result[`repos/${repository}/issues/${row.number}/sub_issues?per_page=100&page=1`] = children;
      result[`repos/${repository}/issues/${row.number}/timeline?per_page=100&page=1`] = [];
    }
    return result;
  }

  // Issue 1 (its child closed) is referenced by merged PR #30, whose UAT line still waits on the
  // owner's test. Its comments hold the owner's pass for #30 after the merge (`recorded`), nothing
  // (`unrecorded`), the same record from an account that cannot write to the repository (`outsider`),
  // or the owner's record edited after it was posted (`edited`), which never releases. With `reverted` the record says
  // merged PR #31 took #30 back, and #31 did; with `reverted-unmerged` #31 is not merged.
  #ownerTestFixture(repository, kind) {
    const merged = '2026-11-12T10:00:00Z';
    const record = { id: 7000000001, user: { login: kind === 'outsider' ? 'passer-by' : 'fixture-owner', type: 'User' }, author_association: kind === 'outsider' ? 'NONE' : 'OWNER',
      body: `OWNER-UAT-RESULT: PR #30 ${/^reverted/.test(kind) ? 'REVERTED by #31' : 'PASSED'}\n---\nThe owner's OK.`, created_at: '2026-11-13T10:00:00Z', updated_at: kind === 'edited' ? '2026-11-13T11:00:00Z' : '2026-11-13T10:00:00Z' };
    const pull = (number, body, merged_at) => ({ [`repos/${repository}/pulls/${number}`]: { number, body, merged_at, changed_files: 1, base: { ref: 'main', repo: { default_branch: 'main' } } },
      [`repos/${repository}/pulls/${number}/files?per_page=100&page=1`]: [{ filename: 'app.js', status: 'modified', patch: number === 31 ? '@@ -1 +1 @@\n-b\n+a' : '@@ -1 +1 @@\n-a\n+b' }] });
    return {
      ...(/^reverted/.test(kind) ? { ...pull(30, 'Refs #1', merged), ...pull(31, 'Reverts #30', kind === 'reverted' ? '2026-11-12T12:00:00Z' : null), [`repos/${repository}/issues/31/timeline?per_page=100&page=1`]: [] } : {}),
      [`repos/${repository}/issues/1/timeline?per_page=100&page=1`]: [{ event: 'cross-referenced', source: { issue: { number: 30, body: 'Refs #1\n\nUAT: OWNER_TEST_NEEDED (try it)',
        repository_url: `https://api.github.com/repos/${repository}`, pull_request: { merged_at: merged } } } }],
      [`repos/${repository}/issues/1/comments?since=${merged}&per_page=100&page=1`]: kind === 'unrecorded' ? [] : [record],
    };
  }

  // Issue 1 (its child closed) is referenced by merged train #20, whose UAT line waits on member #22,
  // and by its member #21, which owes nothing. The train's commits board #21 and #22 and end in a
  // version-only bump (`members`); with `sibling`, #22's boarding is instead a merge of a branch main
  // never held, and with `sibling-row` the table also lists that branch's head as row #23, a pull
  // request GitHub does not show merged. With `ejected` the train is `members` and its `### Ejected`
  // table lists #24, which never boarded, references issue 1 too and owes nothing by its own UAT line.
  // With `carried` the train is `members` and its table also lists #25, carried inside #22's head (the
  // cell build writes), which references issue 1 and owes nothing; with `carried-diverged` #22's head
  // does not hold #25's.
  // `bumpFiles` (fixture.train_bump_files) are other files the bump commit changes, such as a readers
  // gate moved to the new release, as `bump-version.cjs --next` does on a branch that set one.
  #mergedTrainFixture(repository, kind, bumpFiles) {
    const sibling = !['members', 'ejected', 'carried', 'carried-diverged'].includes(kind);
    const carried = kind.startsWith('carried');
    const sha = digit => digit.repeat(40);
    const [main, head21, head22, other, board21, board22, bump, landed, head24] = ['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(sha);
    const head25 = sha('a');
    const second = sibling ? other : head22;
    const body = ['## Merge train', '', '| Member | Reviewed head | Tier | Bump | Review |', '|---|---|---|---|---|',
      `| #21 | \`${head21}\` | NORMAL | patch | G2 PASS |`, `| #22 | \`${head22}\` | NORMAL | patch | G2 PASS |`,
      ...(kind === 'sibling-row' ? [`| #23 | \`${other}\` | NORMAL | patch | G2 PASS |`] : []),
      ...(carried ? [`| #25 | \`${head25}\` | NORMAL | patch | G2 PASS (carried by #22: its head holds #25's) |`] : []), '',
      'Tier: NORMAL', 'Bump: patch', "UAT: OWNER_TEST_NEEDED (each member's own test after the merge: #22)", '', 'Refs #1 (member #21, UAT: NOT_REQUIRED)',
      ...(kind === 'ejected' ? ['', '### Ejected', '', 'These did not board.', '', '| Pull request | Head | Reason | Next step |', '|---|---|---|---|',
        `| #24 | \`${head24}\` | already on the train base | land it on its own |`] : [])].join('\n');
    const reference = (number, text, merged_at) => ({ event: 'cross-referenced', source: { issue: { number, body: text, repository_url: `https://api.github.com/repos/${repository}`, pull_request: { merged_at } } } });
    const commit = (id, parents, message) => ({ sha: id, parents: parents.map(parent => ({ sha: parent })), commit: { message } });
    const added = name => [{ filename: `src/${name}.js`, status: 'added', patch: '@@ -0,0 +1 @@\n+module.exports = 1;' }];
    return {
      [`repos/${repository}/issues/1/timeline?per_page=100&page=1`]: [reference(20, body, '2026-11-12T10:00:00Z'), reference(21, 'Refs #1\n\nUAT: NOT_REQUIRED (internal)', '2026-11-12T10:00:02Z'),
        ...(kind === 'ejected' ? [reference(24, 'Refs #1\n\nUAT: NOT_REQUIRED (internal)', '2026-11-12T10:00:02Z')] : []),
        ...(carried ? [reference(25, 'Refs #1\n\nUAT: NOT_REQUIRED (internal)', '2026-11-12T10:00:02Z')] : [])],
      [`repos/${repository}/pulls/20`]: { number: 20, title: 'Merge train', body, merged: true, head: { sha: bump }, merge_commit_sha: landed, commits: 5 },
      [`repos/${repository}/pulls/21`]: { number: 21, title: 'Member', body: '', merged: true, head: { sha: head21 }, commits: 1 },
      [`repos/${repository}/pulls/22`]: { number: 22, title: 'Member', body: '', merged: true, head: { sha: head22 }, commits: 1 },
      [`repos/${repository}/pulls/24`]: { number: 24, title: 'Ejected', body: '', merged: true, head: { sha: head24 }, commits: 1 },
      [`repos/${repository}/pulls/25`]: { number: 25, title: 'Carried', body: '', merged: true, head: { sha: head25 }, commits: 1 },
      [`repos/${repository}/pulls/23`]: { number: 23, title: 'Sibling', body: '', merged: false, head: { sha: other }, commits: 1 },
      [`repos/${repository}/commits/${landed}`]: { sha: landed, parents: [{ sha: main }, { sha: bump }] },
      [`repos/${repository}/pulls/20/commits?per_page=100&page=1`]: [commit(head21, [main], 'member 21'), commit(second, [main], 'member 22'),
        commit(board21, [main, head21], 'Merge train: board #21'), commit(board22, [board21, second], 'Merge train: board #22'), commit(bump, [board22], 'Merge train: bump patch for #21, #22')],
      [`repos/${repository}/commits/${board21}`]: { sha: board21, files: added('member-21') },
      [`repos/${repository}/commits/${board22}`]: { sha: board22, files: added('member-22') },
      [`repos/${repository}/commits/${bump}`]: { sha: bump, files: [{ filename: 'repo/contracts/toolkit-local-bridge/version.json', status: 'modified',
        patch: '@@ -1,3 +1,3 @@\n {\n-  "version": "3.1.0",\n+  "version": "3.1.1",\n   "name": "x"' }, ...bumpFiles] },
      // As GitHub answers: the train's branch holds every head it merged, and main holds only itself.
      [`repos/${repository}/compare/${head21}...${bump}?per_page=1`]: { status: 'ahead' },
      [`repos/${repository}/compare/${other}...${main}?per_page=1`]: { status: 'diverged' },
      [`repos/${repository}/compare/${head25}...${head22}?per_page=1`]: { status: kind === 'carried' ? 'ahead' : 'diverged' },
    };
  }

  // The parent document a live read finds (the owed check's re-check before a stop): `parent_live`'s
  // findings, open or answered, each under its own finding id, in a parent document the state store serves.
  #parentFixture(spec) {
    if (!spec.parent_live) return {};
    const state = require(path.join(ROOT, 'skills', 'github-program-reconciler', 'scripts', 'programme-state.cjs'));
    const attention = spec.parent_live.map(entry => {
      const source = state.FINDING_CODES[entry.code].source;
      const at = this.#now(entry.age_hours * 3600000).toISOString();
      return { id: state.findingId(source, entry.code, entry.issue ?? null, null, entry.kind ?? null), source, code: entry.code, issue: entry.issue ?? null, head: null,
        state: entry.state, first_seen: at, changed_at: at, ...(entry.kind ? { kind: entry.kind } : {}) };
    });
    const repository = `toolkit-test-fixture/hook-pack-${spec.repo.name || 'fixture'}`;
    const doc = { ...state.newParent({ repository, parentIssue: 1 }), attention };
    return { 'repos/toolkit-test-fixture/store/contents/state/parent-1.json?ref=main': { sha: 'e'.repeat(40), encoding: 'base64', content: Buffer.from(JSON.stringify(doc)).toString('base64') },
      // With no landing fixture the landing read finds no open pull request, signed in as the fixture's owner.
      ...(spec.landing ? {} : { user: { login: 'fixture-owner' }, [`repos/${repository}/pulls?state=open&per_page=100&sort=updated&direction=desc&page=1`]: [] }) };
  }

  // With lanes or controller notes and no landing fixture, the landing read finds no open pull request (signed in as the
  // fixture's owner), so the open task work is the cached builds alone.
  #lanesFixture(spec) {
    if (!(spec.lanes || spec.controller_notes) || spec.landing) return {};
    return { user: { login: 'fixture-owner' }, [`repos/toolkit-test-fixture/hook-pack-${spec.repo.name || 'fixture'}/pulls?state=open&per_page=100&sort=updated&direction=desc&page=1`]: [] };
  }

  // What the controller's turn-end state reads find: each `waits` prerequisite's issue closed or open, its pull
  // request merged or not, as `cleared` says, and each `governance_parts.closed` task closed.
  #waitsFixture(spec) {
    const closed = spec.governance_parts?.closed || [];
    if (!spec.waits && !closed.length) return {};
    const repository = Object.fromEntries(closed.map(issue => [`t${issue}`, { state: 'CLOSED' }]));
    for (const wait of (spec.waits || []).flatMap(entry => entry.on)) {
      if (wait.kind === 'task') repository[`t${wait.number}`] = { state: wait.cleared ? 'CLOSED' : 'OPEN' };
      else repository[`p${wait.number}`] = { merged: wait.cleared };
    }
    return { graphql: { data: { repository } } };
  }

  // The cache's held landings: `ready_held` is `ready` with that pull request's LAND_DUE disposed at
  // its head (held on purpose), as attention writes it.
  #heldLandings(spec) { return spec.landing === 'ready_held' ? [{ pr: 2, head: 'a'.repeat(40) }] : []; }

  // What the live landing read (programme-state.cjs landingDue) finds: `ready` is one open pull request,
  // #2, with a G2 PASS for its head and green checks while main's checks are done (so it should merge alone now);
  // `ready_held` is the same; `ready_owner` has a RISKY PASS and file (it waits only for the owner's merge card);
  // `fail` has a FAIL there; `pass_mediums` a round-1 PASS listing `Lows: 0`, `Mediums: 1` and its Finding line (a
  // fix owed); `moved` has its PASS at the head before and one commit since changing the PR's own file (a delta
  // review owed); `moved_bumped` that commit changing only the version file; `ready_main_red` is `ready` with
  // main's validate run failed at its head (main red); `unreadable` answers nothing.
  // The signed-in account (`user`) is the one that opened #2 and wrote its verdict: only our own account's
  // pull requests and verdicts are judged (own-account.cjs). `ready_login_unread` is `ready` with that
  // login read unanswered; in `ready_failed_by_hand` validate also failed in a run started by hand, which only the whole list (`whole`) holds, and `ready_checks_late` has that list unanswered. In `ready_private_member` GitHub calls the verdict's author a contributor and its permission says admin, and in `ready_writer_unread` that permission is unanswered. `ready_their_stacked_train` adds #3, another account's stacked train, and `ready_ejected` our own that ejected #2 (tests/support/hook-pack-open-train.cjs), and the `moved_guard_`, `moved_large_` and `moved_long_` ones move #2 by a main merge alone, and the `moved_note_` ones by one commit on its own changelog note (tests/support/hook-pack-main-merge.cjs).
  #landingFixture(spec) {
    if (!LANDINGS.includes(spec.landing) || spec.landing === 'unreadable') return {};
    // Every verdict carries its count lines and findings block (review-cap.cjs reads a count-less one as invalid).
    const extra = spec.landing === 'pass_mediums' ? '\nLows: 0\nMediums: 1\nFinding: M1 kind=real family=fixture' : '\nLows: 0\nMediums: 0';
    const repository = `toolkit-test-fixture/hook-pack-${spec.repo.name || 'fixture'}`;
    const head = 'a'.repeat(40);
    const moved = /^moved/.test(spec.landing), privately = ['ready_private_member', 'ready_writer_unread'].includes(spec.landing);
    const reviewed = moved ? 'b'.repeat(40) : head;
    const since = [spec.landing === 'moved_bumped' ? { filename: 'repo/contracts/toolkit-local-bridge/version.json', status: 'modified', patch: '@@ -1,3 +1,3 @@\n {\n-  "version": "3.1.0",\n+  "version": "3.1.1",\n   "name": "x"' }
      : { filename: 'src/change.js', status: 'modified', patch: '@@ -1,1 +1,1 @@\n-const a = 1;\n+const a = 2;' }];
    // A GitHub Actions run of validate.yml, as the strict check reader needs it: run id, app and the
    // workflow file and event that made it.
    const green = [{ __typename: 'CheckRun', databaseId: 1, name: 'validate', status: 'COMPLETED', conclusion: 'SUCCESS', completedAt: this.#now(3600000).toISOString(),
      checkSuite: { app: { databaseId: 15368 }, workflowRun: { event: 'pull_request', file: { path: '.github/workflows/validate.yml' } } }, isRequired: true }];
    // The default branch's workflow folder, which the read folds in: validate.yml holds the one job named
    // validate, so only its runs can pass the check.
    const validate = 'name: CI\non:\n  pull_request:\n  push:\n    branches: [main]\njobs:\n  validate:\n    runs-on: ubuntu-latest\n    steps:\n      - run: node --version\n';
    const defaultWorkflows = { __typename: 'Tree', entries: [{ name: 'validate.yml', type: 'blob', mode: 0o100644,
      object: { byteSize: Buffer.byteLength(validate), isBinary: false, isTruncated: false, text: validate } }] };
    return require(path.join(ROOT, 'repo', 'tests', 'support', 'hook-pack-main-merge.cjs')).withMainMerge(spec.landing, repository, { reviewed, head }, require(path.join(ROOT, 'repo', 'tests', 'support', 'hook-pack-open-train.cjs')).withOpenTrain(spec.landing, repository, green, {
      ...(spec.landing === 'ready_login_unread' ? {} : { user: { login: 'fixture-owner' } }),
      ...(spec.landing === 'ready_private_member' ? { [`repos/${repository}/collaborators/fixture-owner/permission`]: { permission: 'admin', user: { login: 'fixture-owner', type: 'User' } } } : {}),
      [`repos/${repository}/pulls?state=open&per_page=100&sort=updated&direction=desc&page=1`]: [{ number: 2, title: 'Fixture change', body: 'Refs #1', draft: false, state: 'open',
        created_at: this.#now(7200000).toISOString(), updated_at: this.#now(3600000).toISOString(), head: { ref: 'fixture-change', sha: head, repo: { full_name: repository } },
        base: { ref: 'main', repo: { full_name: repository } }, user: { login: 'fixture-owner' }, merged_at: null, merge_commit_sha: null }],
      ...(spec.landing === 'ready_checks_late' ? {} : { whole: { [head]: [...green, ...(spec.landing === 'ready_failed_by_hand' ? [{ ...green[0], databaseId: 2, conclusion: 'FAILURE', checkSuite: { ...green[0].checkSuite, workflowRun: { ...green[0].checkSuite.workflowRun, event: 'workflow_dispatch' } } }] : [])], ['f'.repeat(40)]: green } }),
      graphql: { data: { repository: { defaultWorkflows,
        defaultBranchRef: { name: 'main', target: { oid: 'f'.repeat(40), committedDate: this.#now(24 * 3600000).toISOString(), statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes: spec.landing === 'ready_main_red' ? [{ ...green[0], conclusion: 'FAILURE' }] : green } } } },
        p2: { number: 2, isDraft: false, headRefOid: head, headRefName: 'fixture-change', baseRefName: 'main', files: { pageInfo: { hasNextPage: false }, nodes: [{ path: spec.landing === 'ready_owner' ? 'repo/scripts/change.cjs' : 'src/change.js' }] },
          comments: { nodes: [{ body: `Toolkit-G2: ${spec.landing === 'fail' ? 'FAIL' : 'PASS'} ${reviewed} tier=${spec.landing === 'ready_owner' ? 'RISKY' : 'NORMAL'}\nRoute: host-verified opus-5.6/xhigh pin=owner-claude/opus${extra}`, author: { login: 'fixture-owner' }, authorAssociation: privately ? 'CONTRIBUTOR' : 'OWNER', createdAt: this.#now(1800000).toISOString(), updatedAt: this.#now(1800000).toISOString() }] },
          commits: { nodes: [{ commit: { oid: head, statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes: green } } } }] } },
      } } },
      // The finder's carry read (programme-owner-steps.cjs carryReader): one commit since the reviewed head.
      ...(moved ? { [`repos/${repository}/compare/${reviewed}...${head}`]: { status: 'ahead', total_commits: 1, commits: [{ sha: head, parents: [{ sha: reviewed }] }] },
        [`repos/${repository}/commits/${head}`]: { sha: head, files: since } } : {}),
    }));
  }

  #githubFixture(responses, slowProposal = false, spec = {}) {
    const bin = path.join(this.dir, 'fake-github');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, process.platform === 'win32' ? 'gh.exe' : 'gh'), '');
    const slow = path.join(bin, 'slow.cjs');
    if (slowProposal) fs.writeFileSync(slow, 'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15000);');
    const preload = path.join(bin, 'transport.cjs');
    // A slow computer: the governance hook's process waits this long before it loads, as a busy runner
    // starts it late. Only that process waits, never the node processes it starts.
    const slowStart = spec.start_delay_ms ? `if (/toolkit-governance-hook\\.cjs$/.test(process.argv[1] || '')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${spec.start_delay_ms});\n` : '';
    fs.writeFileSync(preload, `${slowStart}const cp = require('node:child_process');
const original = cp.spawnSync;
const responses = ${JSON.stringify(responses)}, landing = ${JSON.stringify(require(path.join(ROOT, 'repo', 'tests', 'support', 'landing-facts.cjs')).packGh(bin, spec, { work: this.work, home: this.home, head: this.head, now: this.#now() }))};
if (landing.slowMs || landing.closing) require(landing.support).holdClock();
cp.spawnSync = function(file, args, options) {
  if (!/^gh(?:\\.exe)?$/i.test(require('node:path').basename(file))) return original(file, args, options);
  if (${JSON.stringify(spec.closure_transport)} === 'signed-out') return { status: 4, stdout: '', stderr: 'isolated signed-out gh' };
  if (${JSON.stringify(spec.closure_transport)} === 'missing') return { error: Object.assign(new Error('gh unavailable'), {code:'ENOENT'}) };
  if (${spec.closure_delay_ms || 0}) {
    const delay = Math.min(${spec.closure_delay_ms || 0}, options.timeout);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delay);
    if (delay < ${spec.closure_delay_ms || 0}) return { error: Object.assign(new Error('ETIMEDOUT'), {code:'ETIMEDOUT'}) };
  }
  const given = (${slowProposal}) ? original(process.execPath, [${JSON.stringify(slow)}, ...args], options) : require(landing.support).packAnswer({ ...landing, whole: responses.whole }, args, options); if (given) return given;
  let body = args[0] === 'api' && (args[3] === 'GET' || (args[3] === 'POST' && args[4] === 'graphql')) && responses[args[4]];
  // Authority-only rows have a PR without closing references. Explicit closure fixtures override these safe PR facts; all unspecified issue and repository reads still fail.
  if (!body && args[0] === 'api' && args[3] === 'GET') {
    const pr = /^repos\\/[^/]+\\/[^/]+\\/pulls\\/(\\d+)$/.exec(args[4]);
    if (pr) body = { number: Number(pr[1]), title: 'Fixture change', body: ${JSON.stringify(PR_UAT[spec.repo?.pr_uat || 'valid'])}, commits: 0, head: { sha: ${JSON.stringify(this.head || 'a'.repeat(40))} }, user: { login: ${JSON.stringify(spec.repo?.pr_opener || 'fixture-owner')}, type: ${JSON.stringify(/\[bot\]$/.test(spec.repo?.pr_opener || '') ? 'Bot' : 'User')} } };
    else if (/^repos\\/[^/]+\\/[^/]+\\/pulls\\/\\d+\\/commits\\?/.test(args[4])) body = [];
  }
  const status = body?.fixtureStatus || (body ? 200 : 404);
  return {status: status === 200 ? 0 : 1, stdout: 'HTTP/2.0 ' + status + '\\n\\n' + JSON.stringify(body || {}), stderr: ''};
};
`);
    this.env.PATH = `${bin}${path.delimiter}${this.env.PATH || this.env.Path || ''}`;
    delete this.env.Path;
    const quotedPreload = preload.replace(/[\\"]/g, (char) => `\\${char}`);
    this.env.NODE_OPTIONS = [this.env.NODE_OPTIONS, `--require "${quotedPreload}"`].filter(Boolean).join(' ');
  }

  // A Toolkit refresh pull request's head on top of the fixture's commits, as `--refresh-pr` makes it:
  // every copy the refresh renders at a Toolkit commit, in one commit whose message names that commit.
  // The Toolkit checkout the copy proof reads is the home's managed checkout (where a plugin copy finds
  // it): a git folder sharing this checkout's objects, its origin the Toolkit, with a commit of HEAD's files
  // on its origin/main. `edited` changes one byte of one copy, so the proof fails.
  #toolkitRefresh(kind) {
    const { managed, named } = this.#managedToolkit();
    const workflows = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-cloud-workflows.cjs'));
    const refresh = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-cloud-workflows-refresh.cjs'));
    workflows.apply(workflows.plan({ repo: this.work, root: managed, commit: named }));
    if (kind === 'edited') fs.appendFileSync(path.join(this.work, '.github', 'workflows', 'toolkit-programme-sweep-gate.yml'), ' ');
    this.#git(this.work, ['add', '-A']);
    this.#git(this.work, ['commit', '--quiet', '-m', refresh.TITLE, '-m', `Toolkit commit: ${named}`]);
  }

  // The home's managed Toolkit checkout (where a plugin copy finds a git Toolkit to render from): a git
  // folder sharing this checkout's objects, its origin the Toolkit, with one commit of its own on its main
  // and origin/main. That commit holds HEAD's files and has no parent, so the pack also runs in a checkout
  // that holds only the commit it runs, as in CI. { managed, named }.
  #managedToolkit() {
    const managed = path.join(this.home, '.ai-agent-toolkit', 'source', 'ai-agent-toolkit');
    if (!fs.existsSync(path.join(managed, '.git'))) {
      fs.mkdirSync(managed, { recursive: true });
      this.#git(managed, ['init', '--quiet']);
      fs.writeFileSync(path.join(managed, '.git', 'objects', 'info', 'alternates'), `${path.resolve(ROOT, this.#git(ROOT, ['rev-parse', '--git-path', 'objects']).trim())}\n`);
      this.#git(managed, ['remote', 'add', 'origin', 'https://github.com/weijunswj/ai-agent-toolkit.git']);
      const own = this.#git(managed, ['commit-tree', this.#git(ROOT, ['rev-parse', 'HEAD^{tree}']).trim(), '-m', 'main']).trim();
      this.#git(managed, ['update-ref', 'refs/remotes/origin/main', own]);
      this.#git(managed, ['update-ref', 'refs/heads/main', own]);
      this.#git(managed, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
    }
    return { managed, named: this.#git(managed, ['rev-parse', 'refs/heads/main']).trim() };
  }

  // The proof `--land-refresh` stores when it proves the refresh head (toolkit-copies-receipt.cjs), run
  // as it runs on this computer: the home's user-state folder, the managed Toolkit checkout, and origin's
  // default branch as this folder last fetched it. A proof that does not pass is a broken fixture.
  #proofReceipt() {
    const scripts = path.join(ROOT, 'repo', 'scripts');
    const { RefreshProof } = require(path.join(scripts, 'toolkit-copies-proof.cjs'));
    const { ProofReceipts } = require(path.join(scripts, 'toolkit-copies-receipt.cjs'));
    const governance = require(path.join(scripts, 'toolkit-governance-state.cjs'));
    const registryOptions = { userHome: this.home, testOnly: true };
    const head = this.#git(this.work, ['rev-parse', 'HEAD']).trim();
    const base = this.#git(this.work, ['rev-parse', 'refs/remotes/origin/main']).trim();
    const proof = new RefreshProof({ root: this.work, toolkitRoot: this.#managedToolkit().managed, receipts: new ProofReceipts({ registryOptions, now: () => this.#now().getTime() }),
      governance: folder => governance.governanceState(folder, registryOptions) }).prove(base, head);
    if (!proof.proved) throw new Error(`fixture.repo.proof_receipt: the copy proof did not pass: ${proof.reason}`);
  }

  // Origin's default branch ahead of the working folder: one commit on top of the fixture's head
  // carrying every Toolkit copy, current, on refs/remotes/origin/main only, as this computer's binding
  // read last fetched it (the merged read records that commit); the working folder stays behind,
  // without the copies.
  #originCopies() {
    const { managed, named } = this.#managedToolkit();
    const workflows = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-cloud-workflows.cjs'));
    const start = this.#git(this.work, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
    this.#git(this.work, ['checkout', '--quiet', '-b', 'pack-origin-ahead']);
    workflows.apply(workflows.plan({ repo: this.work, root: managed, commit: named }));
    this.#git(this.work, ['add', '-A']);
    this.#git(this.work, ['commit', '--quiet', '-m', 'origin: Toolkit copies']);
    const ahead = this.#git(this.work, ['rev-parse', 'HEAD']).trim();
    this.#git(this.work, ['checkout', '--quiet', start]);
    this.#git(this.work, ['branch', '--quiet', '-D', 'pack-origin-ahead']);
    this.#git(this.work, ['update-ref', 'refs/remotes/origin/main', ahead]);
    require(path.join(ROOT, 'repo', 'tests', 'toolkit-governed-fixture-support.cjs')).recordMerged(this.work, { home: this.home, commit: ahead, now: this.#now() });
  }

  // A fresh enabled binding carrying the repository's switch (task_prs) and min_toolkit as the fixture
  // gives them, in this fixture's home. legacy-on and v1 also plant the per-app On answers older Toolkit
  // versions saved: they grant nothing. min_toolkit `flagged` is the plugin copy's newest release older copies
  // must update to; with a switch beside it, the binding holds the Dependabot members that answer derives; held_packages is its dependency_updates.hold.
  // always_ask puts its `list` in the default branch's file, and in this computer's last read of it only with `read`.
  #enabledBinding(slug, { task_auto_merge: answer, min_toolkit: givenMinToolkit, held_packages: held, always_ask: ask }, support) {
    const v1 = answer === 'v1';
    const switchValue = answer === 'off' ? 'off' : ['after-gates', 'after-gates-stale'].includes(answer) ? 'after-gates' : null;
    const minToolkit = givenMinToolkit === 'flagged' ? this.#flaggedRelease() : givenMinToolkit;
    const dependencies = givenMinToolkit && switchValue ? require(path.join(ROOT, 'repo', 'scripts', 'toolkit-governance-state.cjs')).autoMergeChanges(switchValue === 'after-gates').dependency_updates : null;
    const text = `${JSON.stringify(v1 ? {
      schema: 'toolkit.programme-binding.v1', repository: slug, parent_issue: 1, record_prefix: 'INT-FX', writer_prefix: 'FX',
      store: { kind: 'github', repository: 'toolkit-test-fixture/store', branch: 'main', path: 'state/' },
      required_checks: ['validate'],
    } : {
      schema: 'toolkit.programme-binding.v2', repository: slug, governance: 'enabled',
      parents: [{ issue: 1, record_prefix: 'INT-FX', writer_prefix: 'FX' }],
      store: { kind: 'github', repository: 'toolkit-test-fixture/store', branch: 'main', path: 'state/' },
      required_checks: ['validate'],
      ...(switchValue ? { task_prs: { auto_merge: switchValue } } : {}),
      ...(dependencies || held ? { dependency_updates: { ...dependencies, ...(held ? { hold: held } : {}) } } : {}),
      ...(minToolkit ? { min_toolkit: minToolkit } : {}),
    }, null, 2)}
`;
    const asking = ask && JSON.parse(text);
    if (ask) asking.task_prs.ask_owner = ask.list;
    const live = ask ? `${JSON.stringify(asking, null, 2)}\n` : text;
    fs.writeFileSync(path.join(this.work, '.github', 'toolkit-programme.json'), live);
    if (answer === 'legacy-on' || v1) {
      for (const host of ['codex', 'claude-code']) fs.writeFileSync(path.join(this.home, '.ai-agent-toolkit', 'user-state', `task-auto-merge.${host}.v1.json`),
        `${JSON.stringify({ schema: 'toolkit.task-auto-merge-preferences.v1', host, value: 'after-gates' }, null, 2)}\n`);
    }
    // A stale read is one over a day old, as when this computer has not reached GitHub since.
    support.recordMerged(this.work, { home: this.home, text: ask?.read ? live : text, now: this.#now(answer === 'after-gates-stale' ? 25 * 60 * 60 * 1000 : 0) });
  }

  // The plugin copy's newest release older copies must update to (its CHANGELOG); none fails the row.
  #flaggedRelease() {
    const changelog = path.join(this.#pluginRoot || ROOT, 'repo', 'docs', 'CHANGELOG.md');
    const release = fs.existsSync(changelog) ? require(path.join(ROOT, 'repo', 'scripts', 'toolkit-readers-first.cjs')).readersFirstRelease(fs.readFileSync(changelog, 'utf8')) : null;
    if (!release) throw new Error('fixture.repo.min_toolkit flagged: the plugin copy\'s CHANGELOG names no release older copies must update to');
    return release;
  }

  // The session-start mark of a session the user opened (not resumed, not launched by another).
  #ownerSession() {
    const registryPath = path.join(this.home, '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json');
    require(path.join(ROOT, 'repo', 'scripts', 'toolkit-governance-gate.cjs')).startSession({ session_id: 'hook-pack', source: 'startup', cwd: this.work }, { registryOptions: { registryPath, testOnly: true }, environment: {} });
  }

  // A governance question bank this session was shown and has not answered, as `setup` notes it.
  // `used`: an answer to that bank was already used, and it was noted again for the next own message.
  #bankOpen(mode) {
    const registryOptions = { registryPath: path.join(this.home, '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json'), testOnly: true };
    const scripts = path.join(ROOT, 'repo', 'scripts');
    const state = require(path.join(scripts, 'toolkit-governance-state.cjs')).governanceState(this.work, registryOptions);
    const epochs = new (require(path.join(scripts, 'toolkit-governance-gate.cjs')).SessionEpochs)({ registryOptions });
    const { BankTickets } = require(path.join(scripts, 'toolkit-governance-bank.cjs'));
    const noted = new BankTickets({ registryOptions, now: () => this.#now(mode === 'late' || mode === 'table' ? 45 * 60000 : 0) }).shown('hook-pack', { epoch: epochs.get('hook-pack'), repositoryMark: epochs.repository(state.repository_id),
      repositoryId: state.repository_id, root: state.root, bankReference: 'ABCD-EFGH-JKMN-PQRS', used: mode === 'used', overWhen: mode === 'table' ? 'shown' : null });
    if (!noted) throw new Error('the fixture bank could not be noted');
  }

  // Writes the fixture's paths and stack-registry pins (fillPins) into a payload or transcript value. A
  // payload also gets {plugin}, the plugin copy its hooks run from, so a row can name Toolkit's own script
  // as the hooks see it.
  expand(value, plugin) {
    if (typeof value === 'string') {
      if (plugin !== undefined) value = value.replaceAll('{plugin}', plugin);
      // The repeated text writes a brace as \{ or \} (in JSON: \\{ and \\}).
      value = value.replace(/\{repeat:(\d{1,7}):((?:\\[{}]|[^{}])*)\}/g, (_, count, text) => text.replace(/\\([{}])/g, '$1').repeat(Number(count)));
      if (value.includes('{pin-')) value = fillPins(value, require('./toolkit-gate-route.cjs').loadRegistry());
      return value.replaceAll('{work}', this.work).replaceAll('{home}', this.home).replaceAll('{dir}', this.dir)
        .replaceAll('{trees}', this.trees).replaceAll('{transcript}', this.transcript).replaceAll('{credential}', fakeCredential())
        .replaceAll('{head7}', (this.head || '').slice(0,7)).replaceAll('{headUpper}', (this.head || '').toUpperCase()).replaceAll('{head}', this.head || '').replaceAll('{now}', this.#now().toISOString());
    }
    if (Array.isArray(value)) return value.map(item => this.expand(item, plugin));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key.includes('{') ? this.expand(key, plugin) : key, this.expand(item, plugin)]));
    return value;
  }

  // Every file and folder the hooks could change, with its hash. The index and lock files git
  // rewrites when it only reads are left out.
  // The turn-end owed check's memory for this row's session, its last stop moved back `hours`, as if
  // that long passed since (one with no stop time keeps none), and with the row's own fields in it. A session with no
  // memory gets none.
  changeOwedCheck({ owed_check_aged_hours: hours, owed_check_memory: fields = {} }) {
    const hash = require(path.join(ROOT, 'skills', 'github-program-reconciler', 'scripts', 'programme-checkpoint.cjs')).sessionHash(HOOK_SESSION_ID);
    const file = path.join(this.home, '.ai-agent-toolkit', 'user-state', 'owed-check', `${hash}.json`);
    if (!fs.existsSync(file)) return;
    const memory = JSON.parse(fs.readFileSync(file, 'utf8'));
    const aged = hours && Number.isSafeInteger(memory.stopped_at) ? { stopped_at: memory.stopped_at - Math.round(hours * 3600000) } : {};
    fs.writeFileSync(file, `${JSON.stringify({ ...memory, ...fields, ...aged })}\n`);
  }

  snapshot() {
    const result = {};
    for (const top of [this.work, this.trees]) {
      if (!fs.existsSync(top)) continue;
      const walk = folder => {
        for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
          const file = path.join(folder, entry.name), name = path.relative(this.dir, file).replace(/\\/g, '/');
          if (/(^|\/)\.git\/(?:index|.*\.lock)$/.test(name) || /\/\.git\/worktrees\/[^/]+\/index$/.test(name)) continue;
          if (entry.isDirectory()) { result[name] = 'directory'; walk(file); } else result[name] = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
        }
      };
      walk(top);
    }
    return result;
  }
}

// The hook processes' environment: this process's, without host, Toolkit, git or CI settings that
// would change what a hook decides, with the fixture's home and git identity.
function hookEnvironment(home) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (/^(?:TOOLKIT_|CLAUDE|CODEX|ANTHROPIC|OPENAI|GIT_|GH_|GITHUB_|CI$|RUNNER_|NODE_OPTIONS$|PSModuleAnalysisCachePath$)/i.test(key)) continue;
    env[key] = value;
  }
  return {
    ...env, TOOLKIT_GOVERNANCE_OFFLINE: '1', HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local'), XDG_CONFIG_HOME: path.join(home, '.config'),
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'), CODEX_HOME: path.join(home, '.codex'),
    // Keep PowerShell's own module cache out of work/Microsoft on Windows.
    // The fixture-write guard still checks every file in the working tree.
    PSModuleAnalysisCachePath: path.join(home, '.powershell-cache', 'ModuleAnalysisCache'),
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(home, '.gitconfig'), GIT_TERMINAL_PROMPT: '0',
  };
}

// ---- Running ----

// One row on each of its hosts, one fixture between them: [{ host, observed }], where observed is
// { decision, reason, problems[] }. The fixture's home is put back as it was built before each host,
// so what one host's hooks record there never reaches the other's.
async function runRow(row, hosts, { roots, scratch, start, samples }) {
  const fixture = new Fixture(fs.mkdtempSync(path.join(scratch, `${row.id}-`)), row.fixture, { pluginRoot: roots.base, samples });
  const pristine = path.join(fixture.dir, 'home-as-built');
  if (hosts.length > 1) fs.cpSync(fixture.home, pristine, { recursive: true });
  const results = [];
  try {
    for (const [index, host] of hosts.entries()) {
      if (index) {
        fs.rmSync(fixture.home, { recursive: true, force: true }); fs.cpSync(pristine, fixture.home, { recursive: true });
        // What the last host's hooks were meant to write in the fixture goes too, so each host starts the same.
        for (const name of row.fixture_may_write || []) fs.rmSync(path.join(fixture.work, ...name.split('/')), { force: true });
      }
      let observed;
      try { observed = await runOnHost(row, host, fixture, roots, start); } catch (error) { observed = { decision: 'error', problems: [`the runner failed: ${error.message}`], failed: [] }; }
      results.push({ host, observed });
    }
  } finally {
    fixture.remove();
  }
  return results;
}

// `start` runs one hook process (HookStarter; tests record what each hook is given).
async function runOnHost(row, host, fixture, roots, start) {
  // Every event uses the real host matcher and process, sharing only this row's isolated home.
  // A mismatch in an earlier step fails the row, even if the final merge happens to be refused.
  // A hook whose time ran out in a step may have left out what a later call reads, so it counts for the whole row.
  const late = [], forTime = [];
  for (const [index, step] of (row.steps || []).entries()) {
    // The app's record of this chat changing before this step (its Rewind adds fields mid-chat).
    if (step.desktop_self) fixture.desktopSelf(step.desktop_self);
    // A next-release row's earlier steps run on the release as installed; only its final event runs
    // after the move.
    const observed = await runOnHost({ ...row, steps: undefined, expect_by_host: undefined, host_session: undefined, ...(row.fault?.type === 'next-release' ? { fault: undefined } : {}), ...step }, host, fixture, roots, start);
    late.push(...observed.late);
    if (!meets(step, host, observed)) return { ...observed, problems: [`sequence step ${index + 1} did not meet its expectation: ${failureKind(step, host, observed)}`], unheard: unheard(step, host, { ...observed, late }) };
    forTime.push(...refusedForTime({ fault: row.fault, ...step }, host, observed).map(entry => ({ ...entry, name: `${entry.name} (step ${index + 1})` })));
    if (step.runs_out_of_time && !observed.late.some(({ why }) => why === LATE)) return { ...observed, problems: [`sequence step ${index + 1} did not run out of time, though the row says it does`], unheard: unheard(step, host, { ...observed, late }) };
    if (step.transcript_after) fixture.appendTranscript(step.transcript_after);
    if (step.reopens) require(path.join(ROOT, 'repo', 'tests', 'support', 'hook-pack-reopened-tasks.cjs')).reopen(fixture.dir, step.reopens);
    if (row.fixture?.owed_check_aged_hours || row.fixture?.owed_check_memory) fixture.changeOwedCheck(row.fixture);
  }
  const pluginRoot = roots.forFault(row.fault);
  const event = row.event || 'PreToolUse';
  const payload = { session_id: HOOK_SESSION_ID, transcript_path: fixture.transcript, cwd: fixture.work, hook_event_name: event, ...fixture.expand(row.payload, pluginRoot) };
  const input = row.fault?.type === 'bad-json' ? '{broken' : row.fault?.type === 'empty-input' ? '{}' : JSON.stringify(payload);
  const hooks = selectHooks(hostHooks(host, roots.base), event, event === 'SessionStart' ? payload.source : payload.tool_name);
  const shell = shellFor(host);
  // Every Claude Code hook process carries CLAUDE_CODE_CHILD_SESSION, so no row may depend on its absence.
  const env = { ...fixture.env, ...(host === 'claude' ? { CLAUDE_PLUGIN_ROOT: pluginRoot, CLAUDE_PROJECT_DIR: fixture.work, CLAUDE_CODE_CHILD_SESSION: '1' } : { PLUGIN_ROOT: pluginRoot }) };
  // Event-local fixture values only: no real session variable is read or carried between steps.
  if (row.host_session !== undefined) env.TOOLKIT_HOST_SESSION = row.host_session === 'matching' ? payload.session_id : row.host_session === 'empty' ? '' : 'different-fixture-session';
  // One hook's process is this much older than it is, so its own time limit comes without the wait.
  if (row.fault?.late) Object.assign(env, { SLOW_ONLY: row.fault.late.script, SLOW_LATE_MS: String(row.fault.late.ms), NODE_OPTIONS: [env.NODE_OPTIONS, `--require "${SLOW_COMPUTER}"`].filter(Boolean).join(' ') });
  const decisionFile = path.join(fixture.home, '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json');
  const oldDecision = fs.existsSync(decisionFile) ? fs.readFileSync(decisionFile, 'utf8') : null;
  const before = fixture.snapshot();
  const ended = [];
  for (const hook of hooks) {
    const result = await start({ file: shell.file, args: shell.args(hostCommand(host, hook, pluginRoot)), input, env, cwd: fixture.work, timeout: hookTimeoutMs(host, event, hook) });
    ended.push({ hook, result });
  }
  const call = readCall(host, event, ended);
  const problems = call.problems;
  if (row.postcondition === 'no-local-decision-write' && (fs.existsSync(decisionFile) ? fs.readFileSync(decisionFile, 'utf8') : null) !== oldDecision) problems.push('a local governance decision was written');
  const after = fixture.snapshot();
  const meant = (row.fixture_may_write || []).map(name => `work/${name}`);
  const isMeant = file => meant.some(name => name === file || name.startsWith(`${file}/`));
  const changedFiles = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(file => before[file] !== after[file] && !isMeant(file));
  if (changedFiles.length) problems.push(`a fixture file changed: ${changedFiles.join(', ')}`);
  if (!hooks.length) problems.push(`no ${host} hook matches this call`);
  return { ...call, forTime, late: [...new Map([...late, ...call.late].map(entry => [entry.name, entry])).values()] };
}

// Whether an observed result meets a row's expectation on a host.
function meets(row, host, observed) {
  const expect = row.expect_by_host?.[host] || row.expect;
  if (observed.problems.length) return false;
  // A hook that crashed, was stopped at its timeout or gave half an answer gave none (#2249 rows 12 and 15), and
  // one that fails open also shows the person a hook error line (#1467 row 74).
  if (failedHookProblem(expect, observed.failed)) return false;
  if (contextProblems(expect, observed.context).length) return false;
  if (observed.decision !== expect.decision) return false;
  if (expect.granted !== undefined && observed.granted !== expect.granted) return false;
  // A refusal only because a hook itself failed (onFailure: block) proves nothing about what the
  // hooks decide, so it meets a row only when the row names it.
  if (expect.reason === undefined) return !observed.reason?.endsWith(':failure');
  return expect.reason === observed.reason;
}

// The hooks that leave a result unknown (unheardHooks). A busy computer stops a hook that is right, or makes it refuse
// because its time ran out; its real refusal, question or text is then missing and a later hook may answer otherwise,
// so run --against proves nothing by such a result.
function unheard(row, host, observed) {
  return unheardHooks(row.expect_by_host?.[host] || row.expect, observed);
}

async function pool(items, concurrency, work) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => { while (next < items.length) { const index = next++; results[index] = await work(items[index]); } };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

function selectRows(rows, options) {
  let selected = rows;
  if (options.rows) {
    const wanted = new Set(options.rows);
    for (const id of wanted) if (!rows.some(row => row.id === id)) throw new UsageError(`No row ${id} in the pack.`);
    selected = selected.filter(row => wanted.has(row.id));
  }
  if (options.suite) selected = selected.filter(row => row.kind === options.suite);
  if (options.family) {
    // A list joined by commas or + runs several families in one process, so CI can group the
    // Windows families (the workflow uses +, which needs no quoting in YAML or PowerShell).
    const families = new Set(options.family.split(/[,+]/));
    for (const family of families) if (!rows.some(row => row.family === family)) throw new UsageError(`No family ${family} in the pack.`);
    selected = selected.filter(row => families.has(row.family));
  }
  return selected;
}

async function run(options, out = process.stdout) {
  const clock = options.clock || Date.now;
  const started = clock();
  const corpus = loadCorpus();
  if (corpus.errors.length) { out.write(`Hook pack corpus problems:\n${corpus.errors.map(error => `  ${error}`).join('\n')}\n`); return 1; }
  let rows = selectRows(corpus.rows, options);
  // Checked after the options, so a usage error still exits 2. The CI hook-pack jobs use the real
  // clock (their red is the signal); tests pass a fixed clock through main's third argument.
  const aged = agedKnownBad(corpus.rows, options.now ?? Date.now());
  if (aged.length) { out.write(`Hook pack known-bad rows past their time:\n${aged.map(error => `  ${error}`).join('\n')}\n`); return 1; }
  if (options.against && !options.rows) {
    const old = new Set(corpusAt(options.against).rows.map(row => row.id));
    rows = rows.filter(row => !old.has(row.id));
  }
  const hostsOf = row => row.hosts.filter(host => !options.host || host === options.host);
  if (!rows.some(row => hostsOf(row).length)) { out.write('No hook pack rows were selected, so nothing was proved.\n'); return 1; }
  const scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'hook-pack-')));
  const starter = new HookStarter();
  const start = options.start || (hook => starter.start(hook));
  try {
    const roots = new PluginRoots(scratch, { against: options.against });
    const samples = new SampleRepositories(path.join(scratch, 'samples'));
    // Past its budget the run names the rows still running, so a stalled row shows in the log.
    const running = new Set();
    const watchdog = options.budgetSeconds ? setTimeout(() => out.write(`Still running after ${options.budgetSeconds} s: ${[...running].join(', ')}\n`), options.budgetSeconds * 1000) : null;
    watchdog?.unref();
    const concurrency = options.concurrency || DEFAULT_CONCURRENCY;
    // Each family's own seconds (its rows' times added up), so CI can group families by measured time.
    const familySeconds = new Map();
    await startShellsFirst(rows, { hostsOf, shellOf: shellFor, start, out, clock });
    const perRow = await pool(rows, concurrency, async row => {
      const hosts = hostsOf(row);
      let outcomes;
      running.add(row.id);
      const rowStarted = clock();
      try { outcomes = await runRow(row, hosts, { roots, scratch, start, samples }); } catch (error) { outcomes = hosts.map(host => ({ host, observed: { decision: 'error', problems: [`the runner failed: ${error.message}`], failed: [] } })); }
      familySeconds.set(row.family, (familySeconds.get(row.family) || 0) + (clock() - rowStarted) / 1000);
      if (options.verbose) out.write(`row outcome ${row.id}: ${JSON.stringify(outcomes)}\n`);
      running.delete(row.id);
      return outcomes.map(({ host, observed }) => ({ row, host, observed, met: meets(row, host, observed), forTime: [...(observed.forTime || []), ...refusedForTime(row, host, observed)], unheard: observed.unheard || unheard(row, host, observed) }));
    });
    if (watchdog) clearTimeout(watchdog);
    const results = perRow.flat();
    const seconds = (clock() - started) / 1000;
    return options.against ? revertReport(results, options.against, seconds, out, options.verbose) : scoreboard(results, seconds, { ...options, concurrency, familySeconds, annotate: process.env.GITHUB_ACTIONS === 'true' }, out);
  } finally {
    await starter.close();
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

// ---- Expectation changes ----

function checkExpectations(options, out = process.stdout) {
  const head = loadCorpus();
  if (head.errors.length) { out.write(`Hook pack corpus problems:\n${head.errors.map(error => `  ${error}`).join('\n')}\n`); return 1; }
  const base = options.base || process.env.DIFF_BASE || git(ROOT, ['merge-base', 'HEAD', 'origin/main']).trim();
  if (/^0+$/.test(base)) { out.write('No base commit to compare the hook pack with (a new branch); nothing to check.\n'); return 0; }
  const changes = expectationChanges(corpusAt(base).rows, head.rows, registryAt(base));
  if (!changes.length) { out.write(`Hook pack: no row was removed, lowered or changed since ${base.slice(0, 7)}.\n`); return 0; }
  const enforce = options.bodyFile !== undefined || process.env.GITHUB_EVENT_NAME === 'pull_request';
  const body = options.bodyFile !== undefined ? fs.readFileSync(options.bodyFile, 'utf8') : process.env.PR_BODY || '';
  const explained = explainedRows(body);
  const missing = changes.filter(change => !explained.has(change.id));
  for (const change of changes) out.write(`${explained.has(change.id) ? 'explained' : 'UNEXPLAINED'} ${change.id}: ${change.change}\n`);
  if (!missing.length) return 0;
  if (!enforce) { out.write('Outside a pull request these are only listed; a pull request must explain each under a "Pack changes" heading.\n'); return 0; }
  out.write('Add a line for each row above under a "## Pack changes" heading in the pull request body: `<row id>: <why it changed>`.\n');
  return 1;
}

// ---- Command line ----

function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (!['run', 'check-expectations', 'check-issues', 'validate'].includes(command)) throw new UsageError('Usage: toolkit-hook-pack.cjs run|check-expectations|check-issues|validate [options]');
  const options = { command };
  const verboseAt = rest.indexOf('--verbose');
  if (verboseAt !== -1) { options.verbose = true; rest.splice(verboseAt, 1); }
  const valued = { '--suite': 'suite', '--family': 'family', '--rows': 'rows', '--host': 'host', '--against': 'against', '--budget-seconds': 'budgetSeconds', '--concurrency': 'concurrency', '--base': 'base', '--body-file': 'bodyFile', '--repo': 'repo' };
  for (let index = 0; index < rest.length; index += 1) {
    const key = valued[rest[index]];
    if (!key || index + 1 >= rest.length) throw new UsageError(`Unknown or incomplete option ${rest[index]}.`);
    options[key] = rest[++index];
  }
  if (options.rows) options.rows = options.rows.split(',').filter(Boolean);
  if (options.suite && !KINDS.includes(options.suite)) throw new UsageError(`--suite is one of ${KINDS.join(', ')}.`);
  if (options.host && !HOSTS.includes(options.host)) throw new UsageError('--host is claude or codex.');
  for (const key of ['budgetSeconds', 'concurrency']) if (options[key] !== undefined) {
    options[key] = Number(options[key]);
    if (!Number.isInteger(options[key]) || options[key] < 1) throw new UsageError(`--${key === 'budgetSeconds' ? 'budget-seconds' : 'concurrency'} is a whole number above 0.`);
  }
  for (const key of ['against', 'base']) {
    if (options[key] !== undefined && !/^[A-Za-z0-9_][A-Za-z0-9._\/~^-]*$/.test(options[key])) throw new UsageError(`--${key} names a commit (a name or SHA that does not start with "-").`);
  }
  return options;
}

// The third argument is for tests: a clock, an issue reader and a hook process starter (runOnHost).
async function main(argv = process.argv.slice(2), out = process.stdout, { now, readIssue, start, clock } = {}) {
  let options;
  try { options = parseArgs(argv); } catch (error) { out.write(`${error.message}\n`); return 2; }
  if (now !== undefined) options.now = now;
  if (start !== undefined) options.start = start;
  if (clock !== undefined) options.clock = clock;
  try {
    if (options.command === 'validate') {
      const corpus = loadCorpus();
      out.write(corpus.errors.length ? `${corpus.errors.join('\n')}\n` : `Hook pack corpus: ${corpus.rows.length} row(s), no problems.\n`);
      return corpus.errors.length ? 1 : 0;
    }
    if (options.command === 'check-expectations') return checkExpectations(options, out);
    if (options.command === 'check-issues') return checkIssues(options, out, readIssue);
    return await run(options, out);
  } catch (error) {
    out.write(`${error instanceof UsageError ? '' : 'The hook pack could not run: '}${error.message}\n`);
    return error instanceof UsageError ? 2 : 1;
  }
}

if (require.main === module) {
  // A run that ends before its own answer (something ended the program early) is never a pass.
  let answered = false;
  process.on('exit', () => {
    if (answered) return;
    process.exitCode = 1;
    process.stdout.write('The hook pack ended before every case had its answer, so nothing was proved.\n');
  });
  main().then(code => { answered = true; process.exitCode = code; });
}

module.exports = Object.freeze({
  CORPUS_REL, FAULTS, HOSTS, KINDS, KNOWN_BAD_DAYS, SCHEMA,
  Fixture, agedKnownBad, closedIssueRows, expectationChanges, hookTimeoutMs, selectRows, explainedRows, combineDecisions, hookDecision, hookContext, contextProblems, failureKind, hostCommand, loadCorpus, main, matches, meets, parseArgs, parseCorpusFile, pinnedModel, readCall, rowErrors, selectHooks, unheard,
});
