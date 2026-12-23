'use strict';

// Two required parts of a governed repository that Toolkit checks itself (INT-TK421-1360): the
// governance GitHub App and the evidence store. A governed session start names a missing one in one
// line for the agent to pass on, so the owner hears about it without asking.
//
// - Governance App: missing (GitHub lists neither its variable nor its secret) or partly set up. The
//   governance jobs on GitHub (such as the cloud Programme Sweep) do nothing without it.
// - Evidence store: the store the merged programme file names cannot be found, is not private, or
//   cannot be written with this computer's GitHub sign-in. Programme state lives there, so every
//   programme write refuses until it is usable; the line says so.
// Where the readiness hold applies (toolkit-governance-ready.cjs reads these saved results), either one
// missing holds programme records, gate records and task auto-merge, and the session start names it
// in its held block instead of these lines (deps.partsInBlock); elsewhere the lines stay warnings.
// - Repository settings (INT-TK421-1378): the settings governance needs, read as the governance check
//   reads them (toolkit-governance-conformance.cjs settingsReads): the no-force-push ruleset, the
//   default branch's required checks, merge methods and up-to-date rule, and the dependency and
//   security settings. Drift gets one line naming what drifted and the exact step, which the owner
//   says yes to once; agents never change them unasked. A setting that could not be read says nothing.
//
// GitHub is read at most once a day per repository, in a background process this file starts, so a
// session start never waits on the network; the line reads the last result. While a part was missing,
// unusable or unreadable it is read again after an hour, so a fix made on GitHub ends its line within
// the hour, and the governance bank saves its own reads (recordRead), so a fix the owner then sees in
// the bank ends it at once. GitHub that could not be read is unknown and says nothing, never missing.
// The file holds repository ids, names, states and times only. Offline and test runs start nothing
// unless deps.startCheck is given; any failure drops the lines.
//
// - Rows not read (INT-TK421-1527): the parts a governance summary on this computer could not read
//   (recordUnread: its table showed what Toolkit's records hold for them). Each session start here names
//   them to the agent, which finds out why and fixes it, and the controller's turn-end check lists them
//   (unreadOf), until a later read: the next summary, or this background check for the App, the store
//   and the settings. Never dropped by a read that failed again.
// - Workflows refused at start: a Toolkit cloud workflow (sweep, gate, guards, plain-text check) whose
//   newest run for some event GitHub stopped before any job started (startup_failure, such as GitHub's
//   default policy blocking pull_request_target on public repositories). One line names the workflow,
//   the event, since when and the run, for the agent to fix at the root. A run of that event that starts
//   again ends it, and so does the workflow's file on the default branch no longer triggering on that
//   event (a trigger that moved never runs on the old event again); a read that failed keeps the last
//   result.
// - Workflow lines that alone leave default-branch protection unconfirmed (toolkit-governance-protection.cjs
//   workflowCause): one line names each file and line to fix, so nobody checks the sign-in or the network
//   for them. A read that finds none ends it; a read that failed keeps the last result.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { managedScript, userStateDirectory } = require('./toolkit-user-state.cjs');

const SCHEMA = 'toolkit.governance-parts.v1';
const BASENAME = 'governance-parts.v1.json';
const FRESH_MS = 24 * 60 * 60 * 1000;
const RETRY_MS = 60 * 60 * 1000;
const MAX_ENTRIES = 32;
// The summary rows that can go unread (toolkit-governance-summary.cjs summaryRows), at most this many kept.
const UNREAD_KEYS = Object.freeze(['governance', 'task-auto-merge', 'store', 'permissions', 'app', 'protection', 'security', 'lanes', 'parent', 'workflows', 'guards', 'done-when']);
const MAX_UNREAD = UNREAD_KEYS.length;
const MAX_OWED = 16;
const STORE_STATES = Object.freeze(['usable', 'missing', 'not-private', 'read-only', 'unverified']);
const APP_STATES = Object.freeze(['found', 'missing', 'unverified']);
const START_FAILURE = 'startup_failure';
const MAX_START_FAILURES = 8;
// What is wrong with a store that cannot be used, as the session line and the bank's store row say it.
const STORE_WHY = Object.freeze({ missing: 'cannot be found with this computer\'s GitHub sign-in', 'not-private': 'is not private', 'read-only': 'cannot be written with this computer\'s GitHub sign-in' });
// Its one fix, the same in the session line and the bank's store row.
const ANOTHER = 'or say change store and the controller sets up another with you';
const STORE_STEP = Object.freeze({ missing: `sign in to GitHub on this computer with an account that can see it, ${ANOTHER}`,
  'not-private': `make it private again on GitHub, ${ANOTHER}`, 'read-only': `give this computer's GitHub account write access to it, ${ANOTHER}` });
// The settings drift the line names, by the governance check's finding id: what drifted. Only these ids
// are saved.
const SETTINGS = Object.freeze({
  RULESET_NO_FORCE_PUSH_MISSING: 'no ruleset blocks force pushes',
  RULESET_BLOCKS_DEPENDABOT: 'the ruleset that blocks force pushes also stops Dependabot updating its pull requests',
  RULESET_OTHER_BLOCKS_DEPENDABOT: 'another ruleset stops Dependabot updating its pull requests',
  PROTECTION_CHECKS_MISMATCH: 'the required checks differ from the programme file',
  PROTECTION_CHECK_UNPINNED: 'a required check is not pinned to GitHub Actions',
  PROTECTION_MERGE_METHODS: 'merge methods other than merge commits are allowed',
  PROTECTION_UP_TO_DATE: 'branches need not be up to date before merging',
  SECURITY_DEPENDABOT_ALERTS: 'Dependabot alerts are off',
  SECURITY_DEPENDABOT_UPDATES: 'Dependabot security updates are off',
  SECURITY_VERSION_UPDATES: 'Dependabot version updates miss a package ecosystem',
  SECURITY_SECRET_SCANNING: 'secret scanning or push protection is off',
  SECURITY_CODE_SCANNING: 'CodeQL code scanning is not set up',
  SECURITY_PRIVATE_REPORTING: 'private vulnerability reporting is off',
  SECURITY_AUTO_MERGE: 'Dependabot auto-merge is not fully set up',
  WORKFLOWS_SWITCHED_OFF: 'a Toolkit workflow is switched off on GitHub',
});

function fileOf(registryOptions = {}) { return path.join(userStateDirectory(registryOptions), BASENAME); }

function read(registryOptions) {
  try {
    const parsed = JSON.parse(fs.readFileSync(fileOf(registryOptions), 'utf8'));
    if (parsed && parsed.schema === SCHEMA && parsed.repositories && typeof parsed.repositories === 'object' && !Array.isArray(parsed.repositories)) return parsed;
  } catch { /* none yet, or unreadable: start empty */ }
  return { schema: SCHEMA, repositories: {} };
}

function write(registryOptions, value) {
  const file = fileOf(registryOptions);
  const at = entry => String(entry.checked_at || entry.started_at || '');
  const entries = Object.entries(value.repositories).sort((a, b) => at(b[1]).localeCompare(at(a[1]))).slice(0, MAX_ENTRIES);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try { fs.writeFileSync(temp, `${JSON.stringify({ schema: SCHEMA, repositories: Object.fromEntries(entries) }, null, 2)}\n`, { mode: 0o600 }); fs.renameSync(temp, file); }
  finally { fs.rmSync(temp, { force: true }); }
}

// A change that returns the entry it was given writes nothing, so a session start that claims no check
// never overwrites a result saved meanwhile.
function update(registryOptions, repositoryId, change) {
  const value = read(registryOptions);
  const current = value.repositories[repositoryId] || null;
  const next = change(current);
  if (next === current) return current;
  if (next) value.repositories[repositoryId] = next; else delete value.repositories[repositoryId];
  write(registryOptions, value);
  return next;
}

// What GitHub says about the store: { state } of STORE_STATES, with the reason when unverified. A 404
// is "missing": the store does not exist, or this computer's sign-in cannot see it; either way it
// cannot be used from here.
function storeState(store, { reader = require('./toolkit-governance-app.cjs').ghReader } = {}) {
  if (typeof store !== 'string' || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(store)) return { state: 'unverified', reason: 'no store named' };
  let got;
  try { got = reader([`repos/${store}`]); } catch { got = { ok: false, reason: 'reader-failed' }; }
  if (!got || got.ok !== true) return got && got.reason === 'repository-not-visible' ? { state: 'missing' } : { state: 'unverified', reason: (got && got.reason) || 'no answer' };
  const repo = got.value || {};
  if (repo.private !== true) return repo.private === false ? { state: 'not-private' } : { state: 'unverified', reason: 'no visibility in the answer' };
  if (!repo.permissions || typeof repo.permissions.push !== 'boolean') return { state: 'unverified', reason: 'no permissions in the answer' };
  return repo.permissions.push ? { state: 'usable' } : { state: 'read-only' };
}

const unknown = app => app.variable === 'unverified' || app.secret === 'unverified';

// Keeps only the known shape, so nothing else read from GitHub is ever saved.
function cleanApp(app) {
  if (!app || !APP_STATES.includes(app.variable) || !APP_STATES.includes(app.secret)) return null;
  return { variable: app.variable, secret: app.secret, ...(app.reason ? { reason: String(app.reason).slice(0, 60) } : {}) };
}
function cleanStore(repository, store) {
  if (!store || !STORE_STATES.includes(store.state) || typeof repository !== 'string') return null;
  return { repository, state: store.state, ...(store.reason ? { reason: String(store.reason).slice(0, 60) } : {}) };
}
// The parent's programme state as read: { state: 'present' | 'missing' }, or null.
const cleanParent = parent => (parent && (parent.state === 'present' || parent.state === 'missing') ? { state: parent.state } : null);
// { drift: [known ids], unread, fix } from the settings findings (or a saved entry); null when there are
// none. `fix` (kept only beside drift from a read with nothing unread) says whether the governance summary asks its
// settings question for that read (`fix` with findings, the saved entry's own otherwise); without it the
// session-start note promises no yes.
function cleanSettings(settings, fix = null) {
  if (!settings) return null;
  const findings = Array.isArray(settings) ? settings : null;
  const drift = findings ? findings.filter(item => item && item.severity === 'drift' && SETTINGS[item.id]).map(item => item.id)
    : Array.isArray(settings.drift) ? settings.drift.filter(id => typeof id === 'string' && SETTINGS[id]) : null;
  if (!drift) return null;
  const unread = findings ? findings.some(item => item && item.severity === 'unverified') : settings.unread === true;
  const asked = findings ? fix : settings.fix;
  return { drift: [...new Set(drift)], unread, ...(drift.length && !unread && typeof asked === 'boolean' ? { fix: asked } : {}) };
}

// The kept list of rows not read: [{ key, why }] with known keys, or null for none.
function cleanUnread(list) {
  if (!Array.isArray(list)) return null;
  const kept = [];
  for (const item of list) {
    if (!item || !UNREAD_KEYS.includes(item.key) || kept.some(entry => entry.key === item.key)) continue;
    kept.push({ key: item.key, why: String(item.why || 'not read').slice(0, 120) });
  }
  return kept.length ? kept.slice(0, MAX_UNREAD) : null;
}

// An entry with the rows a read answered taken off its unread list (and its since time with the last one).
function withRead(entry, keys) {
  const left = (cleanUnread(entry?.unread) || []).filter(item => !keys.includes(item.key));
  if (!entry || !entry.unread) return entry;
  const { unread: _unread, unread_since: _since, ...rest } = entry;
  return left.length ? { ...rest, unread: left, unread_since: entry.unread_since } : rest;
}

// The Toolkit's own workflow files in a governed repository: its cloud workflows and the plain-text check.
function toolkitWorkflowFiles() {
  const { DEFAULT_FILES } = require('./toolkit-cloud-workflows.cjs');
  return [...new Set([...DEFAULT_FILES.filter(file => WORKFLOW_FILE.test(file)), '.github/workflows/plain-text.yml'])];
}
const WORKFLOW_FILE = /^\.github\/workflows\/[A-Za-z0-9_.-]+\.ya?ml$/;

// The Toolkit workflows GitHub refused at start on `slug`: [{ file, event, since, url }], where the
// newest finished run of that event is a startup failure (since: the oldest of that unbroken run of
// them, among the last 30 runs), or null when GitHub could not be read. Reads the workflow list once and
// the runs of the Toolkit's own workflows the repository has.
function startFailures(slug, { reader = require('./toolkit-governance-app.cjs').ghReader, files = toolkitWorkflowFiles() } = {}) {
  const ask = url => { try { const got = reader([url]); return got && got.ok === true ? got.value : null; } catch { return null; } };
  const listed = ask(`repos/${slug}/actions/workflows?per_page=100`);
  if (!listed || !Array.isArray(listed.workflows) || listed.total_count > listed.workflows.length) return null;
  const found = [];
  for (const workflow of listed.workflows.filter(item => item && files.includes(item.path) && Number.isSafeInteger(item.id))) {
    const runs = ask(`repos/${slug}/actions/workflows/${workflow.id}/runs?per_page=30`);
    if (!runs || !Array.isArray(runs.workflow_runs)) return null;
    const byEvent = new Map();
    for (const run of runs.workflow_runs) {
      if (!run || run.status !== 'completed' || typeof run.event !== 'string') continue;
      if (!byEvent.has(run.event)) byEvent.set(run.event, []);
      byEvent.get(run.event).push(run);
    }
    const refused = [...byEvent].filter(([, list]) => list[0].conclusion === START_FAILURE);
    if (!refused.length) continue;
    // An event the workflow's file on the default branch no longer triggers on (a trigger that moved,
    // as the sweep gate's did) never runs again, so its last refused run would stay the newest: the
    // file is read, and only when something was refused. GitHub still lists a workflow whose file is
    // gone, and a file that is gone (404) triggers nothing. A file that cannot be read or parsed leaves
    // that workflow alone unknown, so its refusals stay named; the other workflows are judged as usual.
    let read = null;
    try { read = reader([`repos/${slug}/contents/${workflow.path.split('/').map(encodeURIComponent).join('/')}`]); } catch { read = null; }
    if (read && read.ok === false && read.reason === 'repository-not-visible') continue;
    const file = read && read.ok === true ? read.value : null;
    const triggers = file && file.encoding === 'base64' && typeof file.content === 'string' ? workflowTriggers(Buffer.from(file.content, 'base64').toString('utf8')) : null;
    for (const [event, list] of refused) {
      if (triggers && !triggers.has(event)) continue;
      let since = list[0];
      for (const run of list) { if (run.conclusion !== START_FAILURE) break; since = run; }
      found.push({ file: workflow.path, event, since: since.created_at, url: list[0].html_url });
    }
  }
  return cleanStart(found, slug);
}

// The events a workflow file's `on:` names, as a Set, or null when it cannot be read: a single event,
// a [list], or a block of event keys (or - items) one level in.
function workflowTriggers(text) {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  const at = lines.findIndex(line => /^(?:on|"on"|'on'):/.test(line));
  if (at < 0) return null;
  const inline = lines[at].replace(/^[^:]+:/, '').replace(/\s#.*$/, '').trim();
  if (inline) {
    const names = inline.replace(/^\[|\]$/g, '').split(',').map(name => name.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
    return names.every(name => /^[a-z_]+$/.test(name)) && names.length ? new Set(names) : null;
  }
  const events = new Set();
  let indent = null;
  for (const line of lines.slice(at + 1)) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    if (!/^\s/.test(line)) break;
    const lead = /^(\s*)/.exec(line)[1].length;
    if (indent === null) indent = lead;
    if (lead !== indent) continue;
    const name = /^\s*(?:- )?([a-z_]+)\s*(?::.*)?$/.exec(line)?.[1];
    if (!name) return null;
    events.add(name);
  }
  return events.size ? events : null;
}

// Keeps only the known shape, with a run link on this repository: [] for none, null when not a list.
function cleanStart(list, slug = null) {
  if (!Array.isArray(list)) return null;
  const kept = [];
  for (const item of list) {
    if (!item || !WORKFLOW_FILE.test(String(item.file)) || !/^[a-z_]{1,40}$/.test(String(item.event)) || !Number.isFinite(Date.parse(item.since || ''))) continue;
    const url = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/actions\/runs\/\d+$/.exec(String(item.url || ''));
    if (!url || (slug && url[1].toLowerCase() !== slug.toLowerCase())) continue;
    kept.push({ file: item.file, event: item.event, since: new Date(Date.parse(item.since)).toISOString().replace('.000Z', 'Z'), url: item.url });
  }
  return kept.slice(0, MAX_START_FAILURES);
}

// The workflow lines that alone keep protection unconfirmed, as a settings read (`reads`,
// toolkit-governance-conformance.cjs) found them: [] for none, undefined where protection was not read.
const MAX_CAUSES = 4;
function workflowCauseOf(reads) {
  const result = reads?.protectionResult;
  if (!result) return undefined;
  return require('./toolkit-governance-protection.cjs').workflowCause(result) || (result.status === 'unverified' ? undefined : []);
}
const cleanCause = list => (Array.isArray(list) ? list.filter(line => typeof line === 'string' && line.startsWith('.github/workflows/')).slice(0, MAX_CAUSES).map(line => line.replace(/[^ -~]+/g, ' ').slice(0, 240)) : null);

// Saves a result of the background check, unread parts included (they are read again after an hour).
// `settings` is the governance check's settings findings, and `settingsFix` whether the governance
// summary asks its settings question for them; `workflowCause` is workflowCauseOf. A part GitHub answered for leaves the rows not read.
function record(registryOptions, repositoryId, { app = null, store = null, storeRepository = null, settings = null, settingsFix = null, parent = null, start = null, workflowCause = undefined } = {}, { now = new Date() } = {}) {
  if (typeof repositoryId !== 'string' || !repositoryId) return null;
  const saved = { app: cleanApp(app), store: cleanStore(storeRepository, store), settings: cleanSettings(settings, settingsFix), parent: cleanParent(parent), start_failures: cleanStart(start), workflow_cause: cleanCause(workflowCause) };
  if (!saved.app && !saved.store && !saved.settings && !saved.parent && !saved.start_failures && !saved.workflow_cause) return null;
  const read = [...(saved.app && !unknown(saved.app) ? ['app'] : []), ...(saved.store && saved.store.state !== 'unverified' ? ['store'] : []),
    ...(saved.settings && !saved.settings.unread ? ['governance', 'task-auto-merge', 'protection', 'security'] : [])];
  return update(registryOptions, repositoryId, entry => withRead({ ...(entry || {}), ...Object.fromEntries(Object.entries(saved).filter(([, value]) => value)), checked_at: now.toISOString() }, read));
}

// Saves the rows a governance summary could not read, replacing the last list: an empty list clears
// it. `repository` is the owner/name the turn-end check finds it by. Kept since the first summary that
// found any of them unread.
function recordUnread(registryOptions, repositoryId, unread, { repository = null, now = new Date() } = {}) {
  if (typeof repositoryId !== 'string' || !repositoryId) return null;
  const kept = cleanUnread(unread);
  return update(registryOptions, repositoryId, entry => {
    if (!kept) return entry?.unread ? withRead(entry, UNREAD_KEYS) : entry;
    const since = entry?.unread && Number.isFinite(Date.parse(entry.unread_since || '')) ? entry.unread_since : now.toISOString();
    return { ...(entry || {}), ...(typeof repository === 'string' && repository ? { repository } : {}), unread: kept, unread_since: since };
  });
}

// The rows not read for owner/name `repository`, for the controller's turn-end check:
// { unread: [{ key, why }], since } or null. Local read only; any failure is null.
function unreadOf(registryOptions, repository) {
  try {
    const wanted = String(repository || '').toLowerCase();
    if (!wanted) return null;
    for (const entry of Object.values(read(registryOptions).repositories)) {
      const unread = entry && String(entry.repository || '').toLowerCase() === wanted ? cleanUnread(entry.unread) : null;
      if (unread) return { unread, since: typeof entry.unread_since === 'string' ? entry.unread_since : null };
    }
  } catch { /* nothing saved, or unreadable */ }
  return null;
}

// The kept list of items the governance table hands to the repository's controller: [{ label, who }]
// (label as the table numbers the row, who as it says it, task numbers included), or null for none.
function cleanOwed(list) {
  if (!Array.isArray(list)) return null;
  const kept = [];
  for (const item of list) {
    if (!item || typeof item.label !== 'string' || !item.label || typeof item.who !== 'string' || kept.some(entry => entry.label === item.label)) continue;
    kept.push({ label: item.label.slice(0, 80), who: item.who.slice(0, 160) });
  }
  return kept.length ? kept.slice(0, MAX_OWED) : null;
}

// Saves the items a governance summary handed to the controller (summary standing().controller), replacing
// the last list, so the controller's turn-end check names each until the table reads its row current
// (#1808 row 132: the table's words alone were read and passed over). `unread` are the row labels this
// summary could not read: their saved items stay, since a read that failed never says a row is current.
function recordOwed(registryOptions, repositoryId, owed, { repository = null, unread = [], now = new Date() } = {}) {
  if (typeof repositoryId !== 'string' || !repositoryId) return null;
  return update(registryOptions, repositoryId, entry => {
    const held = (cleanOwed(entry?.owed) || []).filter(item => unread.includes(item.label));
    const next = cleanOwed([...(cleanOwed(owed) || []), ...held]);
    if (!next) {
      if (!entry?.owed) return entry;
      const { owed: _owed, owed_since: _since, ...rest } = entry;
      return rest;
    }
    const since = entry?.owed && Number.isFinite(Date.parse(entry.owed_since || '')) ? entry.owed_since : now.toISOString();
    return { ...(entry || {}), ...(typeof repository === 'string' && repository ? { repository } : {}), owed: next, owed_since: since };
  });
}

// The controller's items for owner/name `repository`, for its turn-end check: { owed: [{ label, who }],
// since } or null. Local read only; any failure is null.
function owedOf(registryOptions, repository) {
  try {
    const wanted = String(repository || '').toLowerCase();
    if (!wanted) return null;
    for (const entry of Object.values(read(registryOptions).repositories)) {
      const owed = entry && String(entry.repository || '').toLowerCase() === wanted ? cleanOwed(entry.owed) : null;
      if (owed) return { owed, since: typeof entry.owed_since === 'string' ? entry.owed_since : null };
    }
  } catch { /* nothing saved, or unreadable */ }
  return null;
}

// The owner's yes answers that still stand (toolkit-governance-standing.cjs StandingYes), by kind ('settings',
// 'update' or 'copies'): { of, parts }, hashes of exactly what was offered. A yes is kept until any part of it
// is done or the offer changes; null removes it. Only an answer the owner gave, checked as every answer is,
// records one. Returns the entry, or null where there is no repository.
const YES_KINDS = Object.freeze(['settings', 'update', 'copies']);
const YES_HASH = /^[0-9a-f]{16}$/;
const cleanYes = yes => (yes && YES_HASH.test(String(yes.of)) && Number.isFinite(Date.parse(yes.at || '')) && yes.parts && typeof yes.parts === 'object' && Object.values(yes.parts).every(value => YES_HASH.test(String(value)))
  ? { of: yes.of, parts: yes.parts, words: typeof yes.words === 'string' ? yes.words : null, ...(yes.asked === true ? { asked: true } : {}), at: yes.at } : null);
function recordYes(registryOptions, repositoryId, kind, yes, { now = new Date() } = {}) {
  if (typeof repositoryId !== 'string' || !repositoryId || !YES_KINDS.includes(kind)) return null;
  const kept = yes && cleanYes({ ...yes, at: now.toISOString() });
  return update(registryOptions, repositoryId, entry => {
    const { [kind]: before, ...others } = entry?.yes || {};
    if (!kept && !before) return entry;
    const { yes: _yes, ...rest } = entry || {};
    const all = { ...others, ...(kept ? { [kind]: kept } : {}) };
    return { ...rest, ...(Object.keys(all).length ? { yes: all } : {}) };
  });
}

// The yes of `kind` saved for the repository with `repositoryId`: { of, parts, words, at } or null. Local read
// only; any failure is null, so nothing is taken as yes that cannot be read. `words` is the mark it was given
// under (toolkit-governance-words.cjs), and `asked` is there while the owner is asked whether it still goes ahead.
function yesOf(registryOptions, repositoryId, kind) {
  try { return cleanYes(read(registryOptions).repositories[repositoryId]?.yes?.[kind]); } catch { return null; }
}

// What the owner's yeses wrote for a repository in the last day (toolkit-governance-standing.cjs StandingYes), the oldest
// first: [{ at, what, undo }], in the words the owner reads.
const MAX_WROTE = 8, WROTE_MS = 24 * 60 * 60 * 1000;
const cleanWrote = (list, now) => (Array.isArray(list) ? list : []).filter(entry => entry && Date.parse(entry.at || '') > now.getTime() - WROTE_MS && [entry.what, entry.undo].every(text => typeof text === 'string'))
  .map(({ at, what, undo }) => ({ at, what: what.slice(0, 600), undo: undo.slice(0, 800) })).slice(-MAX_WROTE);
function recordWrote(registryOptions, repositoryId, { what, undo }, { now = new Date() } = {}) {
  return update(registryOptions, repositoryId, entry => ({ ...(entry || {}), wrote: cleanWrote([...(entry?.wrote || []), { at: now.toISOString(), what, undo }], now) }));
}
function wroteOf(registryOptions, repositoryId, { now = new Date() } = {}) { return cleanWrote(read(registryOptions).repositories[repositoryId]?.wrote, now); }

// The lanes paused for governance work (toolkit-owed-check-paused.cjs): [{ issue, for, because, at }], the oldest first.
const MAX_PAUSED = 8;
const cleanPaused = list => (Array.isArray(list) ? list : []).filter(entry => entry && [entry.issue, entry.for].every(issue => Number.isSafeInteger(issue) && issue > 0) && typeof entry.because === 'string' && Number.isFinite(Date.parse(entry.at || '')))
  .map(entry => ({ issue: entry.issue, for: entry.for, because: entry.because.slice(0, 160), at: entry.at })).slice(-MAX_PAUSED);
function recordPaused(registryOptions, repositoryId, list, { repository }) {
  const kept = cleanPaused(list);
  return update(registryOptions, repositoryId, entry => {
    const { paused: _paused, ...rest } = entry || {};
    return { ...rest, repository, ...(kept.length ? { paused: kept } : {}) };
  });
}

// The paused lanes of owner/name `repository`, [] for none or an unreadable record. Local read only.
function pausedOf(registryOptions, repository) {
  const wanted = String(repository || '').toLowerCase();
  const entry = wanted ? Object.values(read(registryOptions).repositories).find(item => item && String(item.repository || '').toLowerCase() === wanted && item.paused) : null;
  return cleanPaused(entry?.paused);
}

// The table last shown to the owner for the repository (toolkit-governance-standing.cjs LastShown): { table, at },
// `table` a hash of every part of it.
function recordShown(registryOptions, repositoryId, table, { now = new Date() } = {}) {
  return update(registryOptions, repositoryId, entry => ({ ...(entry || {}), shown: { table, at: now.toISOString() } }));
}
function shownOf(registryOptions, repositoryId) {
  try {
    const shown = read(registryOptions).repositories[repositoryId]?.shown;
    return shown && YES_HASH.test(String(shown.table)) && Number.isFinite(Date.parse(shown.at || '')) ? { table: shown.table, at: shown.at } : null;
  } catch { return null; }
}

// The settings as the governance summary reads them: { findings, fix, cause } (`fix`: whether it asks its settings
// question; `cause`: workflowCauseOf).
function summarySettings(state, registryOptions) {
  const keepsState = Boolean(require('./toolkit-governance-state.cjs').mergedBinding(state.root, registryOptions)?.state);
  const reads = require('./toolkit-governance-conformance.cjs').summaryReads(state, registryOptions, { keepsState });
  return { findings: reads.findings, fix: Boolean(require('./toolkit-governance-summary.cjs').settingsRows(reads).fix), cause: workflowCauseOf(reads) };
}

// The background check: reads the parts and the settings for the repository checked out at `root` and
// saves them. `settings(state)` gives { findings, fix, cause } (by default read from GitHub as the governance
// summary reads them).
function check(root, { registryOptions = {}, reader, now = new Date(), settings = state => summarySettings(state, registryOptions) } = {}) {
  const governance = require('./toolkit-governance-state.cjs');
  const state = governance.governanceState(root, registryOptions);
  if (state.state !== 'ENABLED' || !state.repository_id || !state.repository) return null;
  const storeRepository = governance.bindingStoreRepository(state.root, registryOptions);
  const app = require('./toolkit-governance-app.cjs').presence(state.repository, reader ? { reader } : {});
  const store = storeRepository ? storeState(storeRepository, reader ? { reader } : {}) : null;
  let found = null;
  try { found = settings(state); } catch { found = null; }
  const start = registryOptions.offline === true ? null : startFailures(state.repository, reader ? { reader } : {});
  return record(registryOptions, state.repository_id, { app, store, storeRepository, settings: found?.findings || null, settingsFix: found?.fix ?? null, start, workflowCause: found?.cause }, { now });
}

// Saves the governance bank's own reads: only the parts GitHub answered, so a bank read that could not
// reach GitHub never clears a saved missing or unusable part.
function recordRead(registryOptions, repositoryId, { app = null, store = null, storeRepository = null } = {}, options = {}) {
  return record(registryOptions, repositoryId, { app: app && !unknown(app) ? app : null, store: store && store.state !== 'unverified' ? store : null, storeRepository }, options);
}

function startCheck(root) {
  const child = spawn(process.execPath, [__filename, 'check'], { cwd: root, detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => {});
  child.unref();
}

// The last saved state of `store` for the governance bank's store row: { state, checked_at }, or null
// when none is saved for that store. Local read only.
function savedStore(registryOptions, repositoryId, store) {
  try {
    const entry = read(registryOptions).repositories[repositoryId];
    const kept = entry && cleanStore(entry.store?.repository, entry.store);
    return kept && kept.repository === store ? { state: kept.state, checked_at: entry.checked_at || null } : null;
  } catch { return null; }
}

// The last saved App, store, settings and parent results for the readiness check (toolkit-governance-ready.cjs)
// and the governance summary, each kept only in its known shape: { app, store, settings, parent, checked_at },
// or null when none is saved. Local read only.
function saved(registryOptions, repositoryId) {
  try {
    if (typeof repositoryId !== 'string' || !repositoryId) return null;
    const repositories = read(registryOptions).repositories;
    const entry = Object.hasOwn(repositories, repositoryId) ? repositories[repositoryId] : null;
    if (!entry || typeof entry !== 'object') return null;
    return { app: cleanApp(entry.app), store: cleanStore(entry.store?.repository, entry.store), settings: cleanSettings(entry.settings), parent: cleanParent(entry.parent), checked_at: typeof entry.checked_at === 'string' ? entry.checked_at : null };
  } catch { return null; }
}

// The session-start lines for an ENABLED repository: the last result, then a background check when it
// is due. `store` is the store the merged programme file names now; a result for another store is
// not shown and is checked again.
function sessionLines(state, registryOptions = {}, deps = {}) {
  try {
    if (state?.state !== 'ENABLED' || state.programme_records_bind !== true || !state.repository_id || !state.root) return [];
    const now = deps.now ? new Date(deps.now()) : new Date();
    const store = deps.store !== undefined ? deps.store : require('./toolkit-governance-state.cjs').bindingStoreRepository(state.root, registryOptions);
    const entry = read(registryOptions).repositories[state.repository_id] || null;
    const lines = [];
    // While governance is held (toolkit-governance-ready.cjs), the App and store lines are in the held
    // block the session start leads with, so they are counted here but not given twice.
    let inBlock = 0;
    const partLine = line => { if (deps.partsInBlock === true) inBlock += 1; else lines.push(line); };
    const app = entry && cleanApp(entry.app);
    const slug = state.repository || 'this repository';
    if (app && !unknown(app) && app.variable === 'missing' && app.secret === 'missing') {
      partLine(`Toolkit governance: the Governance App is not set up on ${slug} (GitHub lists neither its variable nor its secret), so the governance jobs on GitHub (such as the cloud sweep) do nothing; everything else, this computer's own refresh included, still works. In your first reply, tell the user once, in one line, that saying \`refresh governance\` gives the one line that sets it up; nothing waits on it.`);
    } else if (app && !unknown(app) && (app.variable === 'missing' || app.secret === 'missing')) {
      partLine(`Toolkit governance: the Governance App is only partly set up on ${slug} (variable ${app.variable}, secret ${app.secret}), so the governance jobs on GitHub (such as the cloud sweep) do nothing. In your first reply, tell the user once, in one line, that saying \`refresh governance\` shows how to finish it; nothing waits on it.`);
    }
    const kept = entry && entry.store && entry.store.repository === store ? entry.store : null;
    const why = STORE_WHY[kept?.state];
    if (why) {
      partLine(`Toolkit governance: the evidence store ${store} named in the programme file ${why}, so programme records and evidence cannot be saved and every governance step that writes them stops until it is fixed. In your first reply, tell the user once, in one line, what is wrong and the fix: ${STORE_STEP[kept.state]}.`);
    }
    const settings = entry && cleanSettings(entry.settings);
    if (settings && settings.drift.length) {
      // One route for every kind of drift: the governance summary asks one question for what Toolkit can fix,
      // and only a reply to it is recorded, so the agent shows that question at once where the read saw it
      // asked. The failures this prevents: the line also offered a yes for `toolkit governance security`,
      // the agent sent that yes to the open summary as an answer, and it was refused (owner decision
      // INT-TK421-1574, SQAG, 5 December 2026); then it promised a yes where the summary asked nothing,
      // since the drift waited on the controller's fix; then the agent asked in its own words first, and the
      // owner had to say yes twice (automation, 17 December 2026).
      const step = settings.fix === true
        ? `Once you have done what the user asked, run node "${managedScript('toolkit-governance.cjs')}" setup in this repository and end your first reply with its output as its Agents line says: it asks one question for what Toolkit can fix, and their yes to that question fixes it (they run no command). Never ask about this in your own words first, since only a reply to that question counts, and never change these settings without that yes. In a chat another session started, only say in one line what drifted. Nothing waits on it.`
        : 'In your first reply, tell the user once, in one line, what drifted and that refresh governance shows who it waits on, and ask them nothing about it: refresh governance asks its own question only when Toolkit can fix it now. Never change these settings yourself.';
      lines.push(`Toolkit governance: ${slug}'s settings have drifted from what governance needs: ${settings.drift.map(id => SETTINGS[id]).join('; ')}. ${step}`);
    }
    // Protection unconfirmed only because of these workflow lines: named, so nobody checks the sign-in or the
    // network for them (SQAG takeover review A1, 18 December 2026).
    const cause = entry && cleanCause(entry.workflow_cause);
    if (cause && cause.length) {
      lines.push(`Toolkit governance: Toolkit cannot confirm default-branch protection on ${slug} because of the repository's own workflow files: ${cause.join('; ')}. The GitHub sign-in and the network are fine, so check neither. This is for you, the agent: rewrite ${cause.length === 1 ? 'that line' : 'those lines'} in plain block YAML with the same meaning, in a pull request, then say toolkit governance to read it again.`);
    }
    // Toolkit workflows GitHub refused at start: the agent's to fix at the root.
    const refused = entry && cleanStart(entry.start_failures);
    if (refused && refused.length) {
      const named = refused.map(item => `${path.posix.basename(item.file)} on ${slug} for ${item.event} runs since ${item.since.slice(0, 16)}Z (${item.url})`);
      lines.push(`Toolkit governance: GitHub refused to start ${named.join('; and ')}: GitHub stopped each run before any job started, so ${refused.length === 1 ? 'that workflow does' : 'those workflows do'} nothing for those events. This is for you, the agent: open the run, read the reason GitHub gives there (an Actions policy, a repository setting or a workflow error), and fix it at the root; tell the user only a step that is truly theirs, in one plain line.`);
    }
    // Rows a summary here could not read: named until a read takes them off (INT-TK421-1527).
    const notRead = entry && cleanUnread(entry.unread);
    if (notRead) {
      const names = notRead.map(item => require('./toolkit-governance-table.cjs').NAME[item.key] || item.key);
      lines.push(`Toolkit governance: toolkit governance could not read ${names.join(', ')} on ${slug}${entry.unread_since ? ` (since ${String(entry.unread_since).slice(0, 16)}Z)` : ''}: ${[...new Set(notRead.map(item => item.why))].join('; ')}. Its table says NOT READ for ${notRead.length === 1 ? 'it' : 'them'}, with what Toolkit's own records hold. This is for you, the agent: find out why and fix it (the GitHub sign-in with gh auth status, the network, the app's settings file), then say toolkit governance to read ${notRead.length === 1 ? 'it' : 'them'} again; tell the user only a step that is truly theirs, in one plain line.`);
    }
    const checkedAt = Date.parse(entry?.checked_at || '');
    const unread = !app || unknown(app) || (store && (!kept || kept.state === 'unverified')) || Boolean(notRead);
    // A missing or unusable part (it has a line) is read again after an hour too: the owner may be fixing it.
    const notReady = lines.length + inBlock > 0;
    // A result for a store the programme file no longer names is checked again at once.
    const moved = Boolean(store && entry?.store && entry.store.repository !== store);
    const due = moved || !Number.isFinite(checkedAt) || now.getTime() - checkedAt >= (unread || notReady ? RETRY_MS : FRESH_MS);
    const offline = (deps.environment || process.env).TOOLKIT_GOVERNANCE_OFFLINE === '1' || registryOptions.testOnly === true;
    if (due && (deps.startCheck || !offline)) {
      // Claimed here, so sessions starting together start one check.
      let claimed = false;
      update(registryOptions, state.repository_id, current => {
        const started = Date.parse(current?.started_at || '');
        if (Number.isFinite(started) && now.getTime() - started < RETRY_MS) return current;
        claimed = true;
        return { ...(current || {}), started_at: now.toISOString() };
      });
      if (claimed) (deps.startCheck || startCheck)(state.root);
    }
    return lines;
  } catch { return []; }
}

function main(argv = process.argv.slice(2)) {
  if (argv[0] !== 'check' || argv.length !== 1) return 2;
  try { check(process.cwd()); } catch { /* the next due session start tries again */ }
  return 0;
}

// Exports first: the readiness module and this file require each other through the state module.
module.exports = Object.freeze({ SCHEMA, BASENAME, STORE_STEP, STORE_WHY, UNREAD_KEYS, check, owedOf, pausedOf, record, recordOwed, recordPaused, recordRead, recordShown, recordUnread, recordWrote, recordYes, saved, savedStore, sessionLines, shownOf, startCheck, startFailures, storeState, unreadOf, workflowTriggers, wroteOf, yesOf, workflowCauseOf });

if (require.main === module) process.exitCode = main();
