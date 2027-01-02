'use strict';

// Executor checkpoint journals. An executor session the controller assigned to a gate binds once
// (`programme.cjs bind`), then writes only its own journal: on `bind`, on `programme.cjs checkpoint`,
// and from the host's turn-end (`Stop`) hook. The journal is evidence, not state: only the
// controller's reconcile reads it into the child document.
//
// The hook path never blocks a turn and never prints to stdout. A session without a local binding, or
// a repository without `.github/toolkit-programme.json`, returns before any git, gh or network call.

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ProgrammeError, resolveExecutable } = require('./resolve-executable.cjs');

const BINDING_SCHEMA = 'toolkit.programme-session-binding.v1';
const ERRORS_LIMIT = 20;
const HOOK_DEADLINE_MS = 20000;
const CALL_TIMEOUT_MS = 8000;
const SHA40 = /^[0-9a-f]{40}$/;
const RETURN_KEYS = ['return_id', 'verdict_requested', 'at_head', 'next_action', 'blockers'];
const RETURN_BLOCK = /```toolkit-return[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```/;

// Only a hash of the host session ID is stored or used in a file name.
function sessionHash(sessionId) {
  const value = String(sessionId ?? '').trim();
  if (!value) throw new ProgrammeError('USAGE', 'A session ID is needed (--session <this session\'s own id>).');
  return crypto.createHash('sha256').update(value).digest('hex').slice(0, 16);
}

function sessionsDir(deps = {}) {
  return deps.sessionsDir || path.join(deps.home || os.homedir(), '.ai-agent-toolkit', 'user-state', 'programme-sessions');
}

function bindingFile(hash, deps) { return path.join(sessionsDir(deps), `${hash}.json`); }
function errorsFile(hash, deps) { return path.join(sessionsDir(deps), `${hash}.errors.json`); }

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); }
  catch { return null; }
}

function writeJsonAtomically(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temp, file);
}

function readLocalBinding(hash, deps = {}) {
  const binding = readJson(bindingFile(hash, deps));
  if (!binding || binding.schema !== BINDING_SCHEMA || binding.session_hash !== hash) return null;
  return binding;
}

function writeLocalBinding(binding, deps = {}) {
  writeJsonAtomically(bindingFile(binding.session_hash, deps), { schema: BINDING_SCHEMA, ...binding });
}

// The failures of a chat that nothing has ended yet, one for each piece of work it was on: `pending` the newest, `earlier`
// the others. Each keeps whose turn it was, as the chat may be bound to other work by now, and how many `turns` failed.
function readErrors(hash, deps = {}) {
  const value = readJson(errorsFile(hash, deps));
  const list = part => (Array.isArray(part) ? part : []);
  return { pending: value?.pending || null, earlier: list(value?.earlier), recent: list(value?.recent) };
}
const openErrors = ({ pending, earlier }) => (pending ? [pending, ...earlier] : earlier);
const saveErrors = (hash, [pending = null, ...earlier], recent, deps) => writeJsonAtomically(errorsFile(hash, deps), { pending, ...(earlier.length ? { earlier } : {}), recent: recent.slice(-ERRORS_LIMIT) });

const workKey = ({ repository, issue, assignment }) => `${String(repository).toLowerCase()}|${issue}|${assignment ?? ''}`;

// Whose turn a kept failure was. One an older Toolkit kept names no task: it was the chat's present work only when the
// chat was bound to it by then, else `issue` is null and only the controller's word ends it. This reading goes once
// `show --session` prints no failure without its `issue` on any computer; none is written that way now.
function workOf(error, binding) {
  if (!error.issue && !(Date.parse(binding.bound_at) <= Date.parse(error.at))) return { repository: binding.repository, repo_root: binding.repo_root, issue: null, assignment: null };
  const { repository, issue, assignment } = error.issue ? error : binding;
  // In the chat's present folder, else (another repository's) where it was then.
  const here = String(repository).toLowerCase() === String(binding.repository).toLowerCase();
  return { repository, repo_root: here ? binding.repo_root : error.repo_root, issue, assignment: assignment ?? null };
}

const sameReturn = (a, b) => Boolean(a && b) && a.id === b.id && a.at_head === b.at_head;

// A failure is kept locally; the next journal write of the same work carries its code so the controller sees it, and
// `show --session` lists the recent ones. The message never holds a secret: it is the error code's text.
// `lost` are queued turns of one piece of work that were not written: the failure is theirs, whatever the chat is on now.
// `entry` is the return the turn gave, where its block could be read and its id was free; `why` what kept its block out.
function recordError(hash, code, message, deps = {}, { lost = null, entry: given = null, why = null } = {}) {
  try {
    const errors = readErrors(hash, deps);
    const open = openErrors(errors);
    const binding = readLocalBinding(hash, deps) || {};
    const { repository, repo_root, issue, assignment } = { ...binding, ...(validWork(lost?.[0]) ? lost[0] : {}) };
    const before = open.find(error => workKey(workOf(error, binding)) === workKey({ repository, issue, assignment }));
    // Each open failure has a time of its own, which its name holds, so a word for one never ends another.
    const at = new Date(Math.max(Date.parse(now(deps)), ...open.map(error => Date.parse(error.at) + 1 || 0))).toISOString();
    const entry = { code: /^[A-Z][A-Z0-9_]{0,63}$/.test(String(code)) ? code : 'CHECKPOINT_FAILED', at, message: String(message || '').slice(0, 300) };
    // A turn that fails in two ways (`deps.turn`) is one turn. An older Toolkit's failure counts none, and stays so.
    const again = !lost && before && deps.turn && before.turn === deps.turn;
    const more = lost ? lost.length : again ? 0 : 1;
    const turns = before ? before.turns && before.turns + more : more;
    // The one return that is lost, known only while one turn failed and each way it failed names the same.
    const gave = lost?.length === 1 && validQueueItem(lost[0]) ? lost[0].entry : given;
    const named = gave ? { id: gave.return_id, at_head: gave.at_head ?? null } : null;
    const returned = !before || (again && sameReturn(before.returned, named)) ? named : null;
    saveErrors(hash, [{ code: entry.code, at, repository, repo_root, issue, assignment, turns, turn: lost ? before?.turn : deps.turn, returned, ...(why ? { why: why.slice(0, 300) } : {}) }, ...open.filter(error => error !== before)], [...errors.recent, entry], deps);
  } catch { /* the hook never fails because its error log could not be written */ }
}

// Ends the failure of the time `at` alone; a `reason` stays in the recent ones. False: it is still there, or a newer one
// of its work is, and is reported again next time.
function clearPending(hash, at, deps = {}, reason = null) {
  const errors = readErrors(hash, deps);
  const open = openErrors(errors);
  if (!open.some(error => error.at === at)) return false;
  const settled = reason === null ? [] : [{ code: 'SETTLED', at: now(deps), message: String(reason).slice(0, 300) }];
  try { saveErrors(hash, open.filter(error => error.at !== at), [...errors.recent, ...settled], deps); return true; } catch { return false; }
}

function now(deps) { return (deps.now || (() => new Date().toISOString()))(); }

// Local git facts for the bound checkout; never a network call.
function collectFacts(repoRoot, deps = {}) {
  const run = deps.run || spawnSync;
  const gitPath = deps.gitPath || resolveExecutable('git');
  const git = args => {
    const result = run(gitPath, ['-C', repoRoot, ...args], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
    return result && !result.error && result.status === 0 ? String(result.stdout || '').trim() : null;
  };
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']);
  const head = git(['rev-parse', 'HEAD']);
  const tree = git(['rev-parse', 'HEAD^{tree}']);
  const status = git(['status', '--porcelain=v1', '--untracked-files=normal']);
  const counts = git(['rev-list', '--left-right', '--count', '@{upstream}...HEAD']);
  const [behind, ahead] = counts && /^\d+\s+\d+$/.test(counts) ? counts.split(/\s+/).map(Number) : [null, null];
  return {
    branch: branch && branch !== 'HEAD' ? branch : null,
    head: SHA40.test(head || '') ? head : null,
    tree: SHA40.test(tree || '') ? tree : null,
    dirty: status === null ? null : status.length > 0,
    ahead, behind,
  };
}

// The executor's typed return, from the last ```toolkit-return block its final message shows as one of its own: one
// inside another code block, a comment or a quote is somebody's old one or a sample, and is no return and no error.
//   return_id: g1-r2
//   verdict_requested: ACCEPT        (one of programme-state.cjs REQUESTED_VERDICTS and no word more, or none)
//   at_head: <full 40-character SHA>
//   next_action: one line
//   blockers: first; second
// A line more, `name: value` with a name of one word, is passed over (#1808 row 445: 171 of 920 builders' returns had one, as
// `pr:` or `tier:`), beside all five of these only, and it changes none of them. Refused: a name given twice, one of the five in
// another spelling, and a line with no such name or set in deeper than the first, which may go on with the line above it. `why` says
// what was wrong in a refused one, never with its own words.
function parseReturnBlock(message) {
  if (typeof message !== 'string' || !message.includes('```toolkit-return')) return { entry: null, error: null, why: null };
  const refused = why => ({ entry: null, error: 'RETURN_BLOCK_INVALID', why });
  const own = require('./github-page.cjs').readPage(message).lines.filter(line => line.text.includes('```toolkit-return') && !(line.sure && (line.kind === 'code' || line.hidden || line.quote)));
  const blocks = own.filter(line => line.kind === 'mark').map(line => RETURN_BLOCK.exec(message.slice(line.start))).filter(found => found?.index <= found?.input.indexOf('\n'));
  // One it shows in another way, as below a raw tag, is said to be unreadable.
  if (!blocks.length) return own.length ? refused('it does not stand as a closed code block of its own') : { entry: null, error: null, why: null };
  const fields = {};
  const names = new Set();
  const lines = blocks.at(-1)[1].split(/\r?\n/).filter(line => line.trim());
  for (const line of lines) {
    const [, indent, label, value] = /^(\s*)([A-Za-z][\w-]*)\s*:\s*(?!\s)(.*?)(?:$|(?<!\s)\s*$)/.exec(line) || [];
    const name = label?.toLowerCase().replaceAll('-', '_');
    const own = RETURN_KEYS.includes(label);
    if (names.has(name)) return refused(`${RETURN_KEYS.includes(name) ? name : 'a name that is none of the five'} is given twice`);
    if (!label || (!own && indent.length > lines[0].search(/\S/))) return refused('a line of it is no `name: value` line of its own');
    names.add(name);
    if (own) fields[label] = value;
  }
  const missing = RETURN_KEYS.find(key => !Object.hasOwn(fields, key));
  if (names.size > Object.keys(fields).length && missing) return refused(`${missing} is missing, or spelled another way, beside a line that is none of the five`);
  const verdict = !fields.verdict_requested || /^none$/i.test(fields.verdict_requested) ? null : fields.verdict_requested.toUpperCase();
  const entry = {
    return_id: fields.return_id || '',
    verdict_requested: verdict,
    at_head: fields.at_head ? fields.at_head.toLowerCase() : null,
    next_action: fields.next_action || null,
    blockers: (fields.blockers || '').split(';').map(item => item.trim()).filter(item => item && !/^none$/i.test(item)),
  };
  const problem = returnProblem(entry);
  return problem ? refused(problem) : { entry, error: null, why: null };
}

// What is wrong with a return, opening on its field, or null: the journal's own check, in the words of who writes the block.
function returnProblem(entry) {
  const state = require('./programme-state.cjs');
  const probe = { schema: state.SCHEMA.journal, repository: 'probe/probe', issue: 1, assignment: 'probe', session_hash: '0'.repeat(16),
    completion_mode: 'native', route: null, seq: 1, checkpoint: null, returns: [entry], last_error: null };
  return state.validateJournal(probe)[0]?.replace('returns[0].', '').replace(/ or null$/, ' or none, with no word more') ?? null;
}

// The controller reads a failure from the journal, which holds its code and time alone: the code of a refused return names the
// field, or the min_toolkit it waits for, and journalWhy says what counts there. Null for any other code.
const journalCode = ({ code, why }) => (part => (part ? `${code}_${part.toUpperCase()}` : code))([...RETURN_KEYS, 'min_toolkit'].find(key => why?.startsWith(key)));
function journalWhy(code) {
  const part = /^RETURN_BLOCK_INVALID_(.+)$/.exec(code)?.[1].toLowerCase();
  if (part === 'min_toolkit') return 'min_toolkit is below the first release that reads what it requests';
  return RETURN_KEYS.includes(part) ? returnProblem({ return_id: 'r', verdict_requested: null, at_head: null, next_action: null, blockers: [], [part]: '' }) : null;
}

function newJournal({ repository, issue, assignment, hash, route, facts = null }) {
  const state = require('./programme-state.cjs');
  return { schema: state.SCHEMA.journal, repository, issue, assignment, session_hash: hash, completion_mode: 'native', route: route || null,
    seq: 1, checkpoint: facts, returns: [], last_error: null };
}

// The next journal, or null when nothing but time would change. A return ID is kept once; the same
// ID with different content is refused (RETURN_ID_REUSED) and the earlier one stays.
function nextJournal(previous, { facts, entry = null, lastError = null, route = undefined }) {
  // Stored journals have sorted keys; compare canonical text so key order never counts as a change.
  const { canonical } = require('./programme-state.cjs');
  const same = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
  const next = JSON.parse(JSON.stringify(previous));
  delete next.volatile;
  let error = null;
  if (facts) next.checkpoint = facts;
  if (route !== undefined && route !== null) next.route = route;
  if (entry) {
    const existing = next.returns.find(item => item.return_id === entry.return_id);
    if (!existing) next.returns = [...next.returns, entry].slice(-20);
    else if (!same(existing, entry)) error = 'RETURN_ID_REUSED';
  }
  if (lastError) next.last_error = lastError;
  const strip = doc => { const copy = { ...doc }; delete copy.volatile; delete copy.seq; return copy; };
  if (same(strip(next), strip(previous))) return { doc: null, error };
  next.seq = previous.seq + 1;
  return { doc: next, error };
}

// A transport whose calls stop at the hook's deadline, each with a short timeout.
function deadlineTransport(deps) {
  if (deps.transport) return deps.transport;
  const state = require('./programme-state.cjs');
  const deadline = deps.deadline || (Date.now() + HOOK_DEADLINE_MS);
  const run = deps.run || spawnSync;
  const transport = new state.GitHubTransport({ ghPath: deps.ghPath || resolveExecutable('gh'), run: (file, args, options) => {
    const remaining = deadline - Date.now();
    if (remaining < 1000) return { error: new Error('the checkpoint deadline passed') };
    return run(file, args, { ...options, timeout: Math.min(CALL_TIMEOUT_MS, remaining) });
  } });
  return transport;
}

// Whether the repository's GitHub governance is ENABLED with programme records in force (a fresh read of
// the binding merged on the default branch). A state that
// cannot be read, or a copy without the state module, counts as off. `deps.governanceState` is for tests.
function githubGovernanceOn(repoRoot, deps = {}) {
  const current = governanceStateOf(repoRoot, deps);
  return Boolean(current) && current.state === 'ENABLED' && current.programme_records_bind === true;
}

// The governance state for the repository, or null when it cannot be read (counts as off).
function governanceStateOf(repoRoot, deps = {}) {
  try {
    const read = deps.governanceState || require('../../../repo/scripts/toolkit-governance-state.cjs').governanceState;
    return read(repoRoot);
  } catch { return null; }
}

// 'queue' while the repository's setup is not complete (toolkit-governance-ready.cjs), else null. A
// copy without the module, or a read that fails, holds nothing. `deps.readiness(state)` is for tests.
function readinessHolds(current, deps = {}) {
  try {
    const ready = require('../../../repo/scripts/toolkit-governance-ready.cjs');
    return ready.holdFor('checkpoint', deps.readiness ? deps.readiness(current) : ready.readiness(current));
  } catch { return null; }
}

// ---- offline queue ----------------------------------------------------------------------------------
//
// When governance is on but records cannot be written yet (the merged binding was last read over 24
// hours ago or not at all, GitHub cannot be reached, or a part of the setup is gone), the turn's facts and return block are kept in
// a queue next to the session binding, in Toolkit's own user-state, never the repository. The next
// turn end where records bind and the store answers applies them in order before its own (the
// journal's return IDs make a replay idempotent) and deletes the queue. Governance confirmed off
// (DISABLED, by the merged binding or the user's answer) deletes the queue without replaying it.

const QUEUE_SCHEMA = 'toolkit.programme-checkpoint-queue.v1';
const QUEUE_LIMIT = 200;
const QUEUE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function queueFile(hash, deps) { return path.join(sessionsDir(deps), `${hash}.queued.json`); }

// The queued entries still inside the bounds, oldest first; dropped ones are noted once.
function readQueue(hash, deps = {}) { return loadQueue(hash, deps).entries; }

// A queued turn as `queueEntry` writes it: its time, repository, issue and assignment, and facts and a
// return entry a journal would accept. Anything else (a hand edit) is skipped, never replayed.
const validWork = item => typeof item?.repository === 'string' && Number.isSafeInteger(item.issue) && item.issue >= 1 && typeof item.assignment === 'string' && Boolean(item.assignment);
function validQueueItem(item) {
  if (!validWork(item) || typeof item.at !== 'string' || Number.isNaN(Date.parse(item.at))) return false;
  const state = require('./programme-state.cjs');
  const probe = { schema: state.SCHEMA.journal, repository: 'probe/probe', issue: 1, assignment: 'probe', session_hash: '0'.repeat(16),
    completion_mode: 'native', route: null, seq: 1, checkpoint: item.facts ?? null, returns: item.entry ? [item.entry] : [], last_error: null };
  return state.validateJournal(probe).length === 0;
}

// A dropped or skipped turn's key for its once-only note: its time and assignment.
const queueKey = item => `${typeof item?.at === 'string' ? item.at : ''}|${typeof item?.assignment === 'string' ? item.assignment : ''}`;

// { entries, expired, invalid, noted }: the valid entries inside seven days, the older and the
// unusable ones, and the keys already noted.
function loadQueue(hash, deps = {}) {
  const doc = readJson(queueFile(hash, deps));
  if (!doc || doc.schema !== QUEUE_SCHEMA || !Array.isArray(doc.entries)) return { entries: [], expired: [], invalid: [], noted: new Set() };
  const now = deps.now ? Date.parse(deps.now()) : Date.now();
  const invalid = doc.entries.filter(item => !validQueueItem(item));
  const valid = doc.entries.filter(validQueueItem);
  const entries = valid.filter(item => now - Date.parse(item.at) <= QUEUE_MAX_AGE_MS);
  return { entries, expired: valid.filter(item => !entries.includes(item)), invalid, noted: new Set(Array.isArray(doc.noted) ? doc.noted.filter(key => typeof key === 'string') : []) };
}

// One failure for each piece of work whose queued turns were not written. A damaged entry that names none counts as the
// chat's present work.
function recordLost(hash, code, items, message, deps) {
  const keyOf = item => workKey(validWork(item) ? item : {});
  for (const key of new Set(items.map(keyOf))) {
    const lost = items.filter(item => keyOf(item) === key);
    recordError(hash, code, message(lost), deps, { lost });
  }
}

// Notes the turns in `items` not noted before, and remembers them in the queue file, so a write that keeps failing never
// repeats it.
function noteOnce(hash, loaded, items, code, message, deps) {
  const fresh = items.filter(item => !loaded.noted.has(queueKey(item)));
  if (!fresh.length) return;
  recordLost(hash, code, fresh, message, deps);
  for (const item of fresh) loaded.noted.add(queueKey(item));
  try {
    const doc = readJson(queueFile(hash, deps));
    if (doc && doc.schema === QUEUE_SCHEMA && Array.isArray(doc.entries)) writeJsonAtomically(queueFile(hash, deps), { ...doc, noted: [...loaded.noted].slice(-QUEUE_LIMIT * 2) });
  } catch { /* noted again next time */ }
}

const plural = (count, one, many) => `${count} queued turn${count === 1 ? ` ${one}` : `s ${many}`}`;

// Notes turns that aged out of the queue unwritten, and unusable entries, once each.
function noteDropped(hash, loaded, deps) {
  noteOnce(hash, loaded, loaded.expired, 'QUEUE_EXPIRED', fresh => `${plural(fresh.length, 'was', 'were')} older than seven days and dropped unwritten.`, deps);
  noteOnce(hash, loaded, loaded.invalid, 'QUEUE_ENTRY_INVALID', fresh => `${plural(fresh.length, 'could not be read and was', 'could not be read and were')} skipped (queued at ${fresh.map(item => (typeof item?.at === 'string' ? item.at.slice(0, 40) : 'an unknown time')).join(', ')}).`, deps);
}

function queueEntry(hash, item, deps = {}) {
  const loaded = loadQueue(hash, deps);
  noteDropped(hash, loaded, deps);
  const entries = [...loaded.entries, item];
  const kept = entries.slice(-QUEUE_LIMIT);
  recordLost(hash, 'QUEUE_FULL', entries.slice(0, -QUEUE_LIMIT), lost => `The offline queue keeps the newest ${QUEUE_LIMIT} turns; ${lost.length} older one was dropped.`, deps);
  // Only notes for turns still queued are kept.
  const noted = [...loaded.noted].filter(key => kept.some(entry => queueKey(entry) === key));
  writeJsonAtomically(queueFile(hash, deps), { schema: QUEUE_SCHEMA, entries: kept, ...(noted.length ? { noted } : {}) });
  return kept.length;
}

function discardQueue(hash, deps = {}) {
  const had = fs.existsSync(queueFile(hash, deps));
  fs.rmSync(queueFile(hash, deps), { force: true });
  return had;
}

// A store call that failed because GitHub could not be reached (no HTTP status, gh could not run, or
// a server error), as opposed to a refusal the queue must not paper over.
function unreachable(error) {
  if (!error || error.code !== 'GH_FAILED') return false;
  const status = error.details && typeof error.details.status === 'number' ? error.details.status : null;
  return status === null || status >= 500;
}

// The binding merged on the default branch, from this computer's cache, or null. `deps.mergedBinding`
// is for tests.
function mergedBindingOf(repoRoot, deps = {}) {
  try {
    const read = deps.mergedBinding || require('../../../repo/scripts/toolkit-governance-state.cjs').mergedBinding;
    return read(repoRoot) || null;
  } catch { return null; }
}

// One checkpoint for a bound session. Returns { outcome, ... } and throws only for a programme error
// the caller records. `UNBOUND` means no binding for this session or repository: nothing else ran.
// `QUEUED` means the turn was kept in the offline queue (see above).
function runCheckpoint({ sessionId, message = null }, given = {}) {
  const deps = { turn: crypto.randomUUID(), ...given };
  const hash = sessionHash(sessionId);
  const local = readLocalBinding(hash, deps);
  if (!local) return { outcome: 'UNBOUND' };
  const state = require('./programme-state.cjs');
  if (!local.repo_root || !fs.existsSync(path.join(local.repo_root, state.BINDING_FILE))) return { outcome: 'UNBOUND' };
  const current = governanceStateOf(local.repo_root, deps);
  const parsed = parseReturnBlock(message);
  const sayRefused = () => { if (parsed.error) recordError(hash, parsed.error, `The toolkit-return block could not be read, so it was not recorded: ${parsed.why}.`, deps, { why: parsed.why }); };
  const queueTurn = () => {
    sayRefused();
    const facts = collectFacts(local.repo_root, deps);
    // Each turn names the repository, issue and assignment it belongs to; a replay skips any other.
    const queued = queueEntry(hash, { at: deps.now ? deps.now() : new Date().toISOString(), repository: String(local.repository).toLowerCase(), repo_root: local.repo_root, issue: local.issue, assignment: local.assignment, facts, entry: parsed.entry }, deps);
    return { outcome: 'QUEUED', queued, error: parsed.error };
  };
  if (!current || current.state !== 'ENABLED' || current.programme_records_bind !== true) {
    // Confirmed off: what was queued is never written.
    if (current && current.state === 'DISABLED') return { outcome: 'GOVERNANCE_OFF', discarded: discardQueue(hash, deps) };
    // On, with the governed rules in force, but the merged binding is not freshly read: keep the turn.
    if (current && current.state === 'ENABLED' && current.governed_rules_bind === true) return queueTurn();
    return { outcome: 'GOVERNANCE_OFF' };
  }
  // While a part of the setup is gone (toolkit-governance-ready.cjs), the turn is kept and replayed
  // once setup is complete. Unknown parts never hold.
  if (readinessHolds(current, deps) === 'queue') return queueTurn();
  // Only the binding merged on the default branch names the store; a working-tree copy never does.
  const binding = mergedBindingOf(local.repo_root, deps);
  if (!binding) return { outcome: 'GOVERNANCE_OFF' };
  if (binding.repository.toLowerCase() !== String(local.repository).toLowerCase()) {
    throw new ProgrammeError('BINDING_MOVED', 'The repository binding no longer names the repository this session was bound in; bind again.');
  }
  const store = new state.STORE_BACKENDS[binding.store.kind]({ transport: deadlineTransport(deps), store: binding.store, now: deps.now });
  const name = `${local.assignment}--${hash}.json`;
  let read;
  try { read = store.readJournal(local.issue, name); } catch (error) {
    if (unreachable(error)) return queueTurn();
    throw error;
  }
  const { doc: previous, sha } = read;
  if (!previous) throw new ProgrammeError('JOURNAL_MISSING', `The journal for assignment ${local.assignment} is missing from the store; bind again.`);
  sayRefused();
  // A request older copies refuse waits for the binding's min_toolkit (readers first): until then the
  // return is not recorded, this turn's or a queued one's, and the error says why.
  const readers = require('./programme-readers.cjs');
  const waits = entry => (since => Boolean(since) && !readers.readersReady(binding, since))(readers.verdictReadersSince(entry?.verdict_requested));
  const allowed = entry => (waits(entry) ? null : entry || null);
  const facts = collectFacts(local.repo_root, deps);
  // Queued turns first, in order, then this one, folded into one journal write.
  const loaded = loadQueue(hash, deps);
  noteDropped(hash, loaded, deps);
  // Only turns queued for this binding replay here; a turn from before a rebind is dropped with a note.
  const belongs = item => item.repository === String(local.repository).toLowerCase() && item.issue === local.issue && item.assignment === local.assignment;
  const queued = loaded.entries.filter(belongs);
  noteOnce(hash, loaded, loaded.entries.filter(item => !belongs(item)), 'QUEUE_SKIPPED', fresh => `${plural(fresh.length, 'belonged', 'belonged')} to another repository, issue or assignment and ${fresh.length === 1 ? 'was' : 'were'} not written.`, deps);
  const hadQueue = loaded.entries.length || loaded.expired.length || loaded.invalid.length;
  const held = [...queued.map(item => item.entry), parsed.entry].filter(waits);
  if (held.length) {
    const asks = [...new Set(held.map(({ verdict_requested: asked }) => `requests ${asked}, which Toolkit copies before ${readers.verdictReadersSince(asked)} cannot read`))].join(' and ');
    recordError(hash, 'RETURN_BLOCK_INVALID', `The toolkit-return block ${asks}, and the repository's min_toolkit is below it, so the return was not recorded; report it in the thread for the controller's return --record.`, deps, { entry: held.length === 1 ? held[0] : null, why: `min_toolkit is too low: it ${asks}` });
  }
  // Only a failure of the work this journal is for is told in it, and ended by it.
  const pending = openErrors(readErrors(hash, deps)).find(error => workKey(workOf(error, local)) === workKey(local));
  let next = previous;
  let changed = false;
  let lastIdError = null;
  for (const item of [...queued, { facts, entry: parsed.entry, lastError: pending && { code: journalCode(pending), at: pending.at } }]) {
    const step = nextJournal(next, { facts: item.facts, entry: allowed(item.entry), lastError: item.lastError || null });
    if (step.error) lastIdError = step.error;
    if (step.doc) { next = step.doc; changed = true; }
  }
  // seq moves only when the content does: a replay that ends where it started writes nothing.
  const content = doc => { const copy = { ...doc }; delete copy.seq; delete copy.volatile; return JSON.stringify(require('./programme-state.cjs').canonical(copy)); };
  if (changed && content(next) === content(previous)) changed = false;
  if (changed) next = { ...next, seq: previous.seq + 1 };
  if (lastIdError) recordError(hash, lastIdError, 'A return ID was reused with different content; the first one stays.', deps);
  if (!changed) {
    if (hadQueue) discardQueue(hash, deps);
    return { outcome: 'NOOP', journal: name, error: parsed.error || (held.length ? 'RETURN_BLOCK_INVALID' : null) || lastIdError };
  }
  let result;
  try { result = store.writeJournal(local.issue, name, next, { sha, previous }); } catch (error) {
    if (unreachable(error)) return queueTurn();
    throw error;
  }
  if (pending) clearPending(hash, pending.at, deps);
  // Deleted only now, after the write was confirmed; a failed write above keeps the queue.
  if (hadQueue) discardQueue(hash, deps);
  return { outcome: result.outcome, journal: name, seq: result.doc.seq, replayed: queued.length, error: parsed.error || (held.length ? 'RETURN_BLOCK_INVALID' : null) || lastIdError };
}

// Every session bound on this computer, whatever its checkout. Reads local files only.
function localBindings(deps = {}) {
  let names = [];
  try { names = fs.readdirSync(sessionsDir(deps)); } catch { return []; }
  return names.map(name => /^([0-9a-f]{16})\.json$/.exec(name)).filter(Boolean).map(([, hash]) => readLocalBinding(hash, deps)).filter(binding => binding && binding.repo_root);
}

const samePath = (a, b) => {
  const norm = value => path.resolve(String(value || ''));
  return process.platform === 'win32' ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b);
};

// The sessions bound on this computer in the checkout at `root`: [{ hash, binding, errors, queue }].
function localSessionsFor(root, deps = {}) {
  return localBindings(deps).filter(binding => samePath(binding.repo_root, root))
    .map(binding => ({ hash: binding.session_hash, binding, errors: readErrors(binding.session_hash, deps), queue: loadQueue(binding.session_hash, deps).entries }));
}

// The turn-end records of this computer's chats that failed, one for each piece of work. `name` holds the chat and the
// failure's time, so a word given for one failure never ends another (programme-failed-records.cjs says what ends one);
// `whose` is what a line about it says, and `byHand` whether a return the controller records can end it: only `returned`,
// that very turn's own, as another says nothing of what was lost.
const FAILED_RECORD = /^record-[0-9a-f]{16}-\d{0,20}$/;
const failedRecords = (deps = {}) => localBindings(deps).flatMap(binding => openErrors(readErrors(binding.session_hash, deps)).map(error => {
  const [{ code, at, turns, returned = null, why = null }, hash, work] = [error, binding.session_hash, workOf(error, binding)];
  const task = work.issue ? `#${work.issue}, assignment ${work.assignment || '(none)'}` : `a task it does not name (its chat is on #${binding.issue} now)`;
  const others = turns > 1 ? `, after ${turns - 1} other failed turn${turns > 2 ? 's' : ''} there` : '';
  return { name: `record-${hash}-${String(at ?? '').replace(/\D/g, '').slice(0, 20)}`, hash, ...work, code, why, at, returned, whose: `${task}, at ${String(at).slice(0, 16)}Z${others}`,
    byHand: returned ? `Its own return, ${returned.id} ${returned.at_head ? `at ${returned.at_head.slice(0, 7)}` : 'with no head'}, recorded by hand ends the line.` : 'It is not known which return was lost, so none recorded by hand ends the line.' };
}));
const failedRecordsAt = (root, deps = {}) => failedRecords(deps).filter(entry => samePath(entry.repo_root, root));

// Turns waiting in this computer's offline queues for the checkout at `root`: { count, oldest }.
function queueSummary(root, deps = {}) {
  const entries = localSessionsFor(root, deps).flatMap(session => session.queue);
  const oldest = entries.map(item => item.at).sort()[0] || null;
  return { count: entries.length, oldest };
}

// Deletes this computer's offline queues for the checkout at `root` (governance confirmed off).
function discardQueuesFor(root, deps = {}) {
  let discarded = 0;
  for (const session of localSessionsFor(root, deps)) if (discardQueue(session.hash, deps)) discarded += 1;
  return discarded;
}

// The Stop hook entry: never throws, never prints, records any failure locally.
function runHook(input, deps = {}) {
  const sessionId = typeof input?.session_id === 'string' ? input.session_id : '';
  if (!sessionId.trim()) return { outcome: 'UNBOUND' };
  let hash;
  try { hash = sessionHash(sessionId); } catch { return { outcome: 'UNBOUND' }; }
  if (!fs.existsSync(bindingFile(hash, deps))) return { outcome: 'UNBOUND' };
  const turn = crypto.randomUUID();
  let entry = null;
  try {
    const message = typeof input.last_assistant_message === 'string' ? input.last_assistant_message : null;
    ({ entry } = parseReturnBlock(message));
    return runCheckpoint({ sessionId, message }, { deadline: Date.now() + HOOK_DEADLINE_MS, turn, ...deps });
  } catch (error) {
    recordError(hash, error.code || 'CHECKPOINT_FAILED', error.message, { turn, ...deps }, { entry });
    return { outcome: 'FAILED', code: error.code || 'CHECKPOINT_FAILED' };
  }
}

module.exports = Object.freeze({
  BINDING_SCHEMA, HOOK_DEADLINE_MS, sessionHash, sessionsDir, bindingFile, errorsFile, readLocalBinding, writeLocalBinding,
  readErrors, recordError, sameReturn, clearPending, collectFacts, parseReturnBlock, journalWhy, newJournal, nextJournal, runCheckpoint, runHook, githubGovernanceOn,
  queueFile, readQueue, QUEUE_LIMIT, QUEUE_MAX_AGE_MS, localBindings, localSessionsFor, FAILED_RECORD, failedRecords, failedRecordsAt, queueSummary, discardQueuesFor,
});
